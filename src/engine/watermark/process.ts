/**
 * Watermark Studio processing API (D6 rewrite): image batch cleanup and
 * live-preview inpainting genuinely routed through the Web Worker.
 *
 * - The worker (`watermark.worker.ts`) performs the pixel math off the UI
 *   thread, with zero-copy transfers in both directions.
 * - On worker failure the batch falls back ONCE to the main thread and says
 *   so in the result (`route: 'main-fallback'`) — never silently.
 * - Small previews (< 2 MP) stay synchronous: the round trip is not worth it.
 */
import { inpaintRegions, estimateConfidence, type RawImageData } from './inpaint-core'
import type { InpaintMethod } from './types'
import type { WatermarkRegion } from '@/engine/projects/schema'
import { throwIfCancelled, type CancelToken } from '@/shared/utils'
import type { InpaintRequest, InpaintResponse } from './worker-protocol'

export interface ImageCleanupResult {
  blob: Blob
  width: number
  height: number
  confidence: number
  confidenceNote: string
  elapsedMs: number
  /** Which path actually did the pixel work — surfaced in the UI honestly. */
  route: 'worker' | 'main-fallback'
}

export interface ImageCleanupOptions {
  regions: WatermarkRegion[]
  method: InpaintMethod
  format: 'png' | 'jpeg' | 'webp'
  quality: number
  cancelToken: CancelToken
  onProgress?: (ratio: number, detail: string) => void
}

/* ------------------------------ Worker plumbing ----------------------------- */

let worker: Worker | null = null
let workerBroken = false

function getWorker(): Worker | null {
  if (workerBroken) return null
  if (worker) return worker
  if (typeof Worker === 'undefined') return null
  try {
    worker = new Worker(new URL('../../workers/watermark.worker.ts', import.meta.url), { type: 'module' })
    return worker
  } catch {
    workerBroken = true
    return null
  }
}

let jobSeq = 1

/** One inpaint job through the worker; transfers pixels both ways. */
function inpaintViaWorker(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  regions: WatermarkRegion[],
  method: InpaintMethod,
): Promise<Uint8ClampedArray> {
  const w = getWorker()
  if (!w) return Promise.reject(new Error('worker unavailable'))
  const id = `wm_${jobSeq++}`
  return new Promise((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      cleanup()
      workerBroken = true
      try {
        worker?.terminate()
      } catch {
        /* ignore */
      }
      worker = null
      reject(new Error('watermark worker timed out'))
    }, 60_000)
    const onMessage = (ev: MessageEvent<InpaintResponse>) => {
      if (ev.data.id !== id || settled) return
      settled = true
      cleanup()
      if (ev.data.type === 'inpaint:done') resolve(ev.data.pixels)
      else reject(new Error(ev.data.message))
    }
    const failWorker = (reason: string) => {
      if (settled) return
      settled = true
      cleanup()
      workerBroken = true
      try {
        worker?.terminate()
      } catch {
        /* ignore */
      }
      worker = null
      reject(new Error(reason))
    }
    const onError = () => failWorker('watermark worker crashed')
    const onMessageError = () => failWorker('watermark worker message error')
    const cleanup = () => {
      clearTimeout(timer)
      w.removeEventListener('message', onMessage)
      w.removeEventListener('error', onError)
      w.removeEventListener('messageerror', onMessageError)
    }
    w.addEventListener('message', onMessage)
    w.addEventListener('error', onError)
    w.addEventListener('messageerror', onMessageError)
    const req: InpaintRequest = { type: 'inpaint', id, width, height, pixels, regions, method }
    // pixels.buffer is TRANSFERRED (zero-copy): the caller's view detaches.
    // On failure the caller re-reads from its canvas (see processImage).
    w.postMessage(req, [pixels.buffer])
  })
}

/* -------------------------------- Batch path -------------------------------- */

/** Process a single image locally. The source blob is never modified. */
export async function processImage(
  source: Blob,
  options: ImageCleanupOptions,
): Promise<ImageCleanupResult> {
  const t0 = performance.now()
  throwIfCancelled(options.cancelToken)
  const bitmap = await createImageBitmap(source)
  try {
    const width = bitmap.width
    const height = bitmap.height
    const canvas =
      typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(width, height)
        : Object.assign(document.createElement('canvas'), { width, height })
    const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | null
    if (!ctx) throw new Error('Could not create the processing canvas.')
    ctx.drawImage(bitmap, 0, 0)
    options.onProgress?.(0.25, 'Reconstructing region…')
    let imageData = ctx.getImageData(0, 0, width, height)

    // Confidence from the FIRST region's surroundings (representative).
    const first = options.regions[0]
    let confidence = 0.5
    let confidenceNote = ''
    if (first) {
      const est = estimateConfidence(
        { data: imageData.data, width, height },
        { x: first.x * width, y: first.y * height, w: first.w * width, h: first.h * height },
      )
      confidence = est.confidence
      confidenceNote = est.note
    }

    let route: ImageCleanupResult['route'] = 'worker'
    const w = getWorker()
    if (w) {
      try {
        const done = await inpaintViaWorker(imageData.data, width, height, options.regions, options.method)
        imageData = new ImageData(new Uint8ClampedArray(done.buffer as ArrayBuffer), width, height)
      } catch (err) {
        // Honest recovery: re-read the canvas (the buffer was transferred
        // away), then one main-thread pass — reported per file.
        console.warn('[watermark] worker failed, falling back on the main thread:', err)
        route = 'main-fallback'
        imageData = ctx.getImageData(0, 0, width, height)
        applySync()
      }
    } else {
      route = 'main-fallback'
      applySync()
    }

    function applySync() {
      const pixelRegions = options.regions.map((r) => ({
        x: r.x * width,
        y: r.y * height,
        w: r.w * width,
        h: r.h * height,
        feather: r.feather * width,
      }))
      inpaintRegions({ data: imageData.data, width, height } as RawImageData, pixelRegions, options.method)
    }

    ctx.putImageData(imageData, 0, 0)
    options.onProgress?.(0.85, 'Encoding & verifying…')

    const mime = options.format === 'png' ? 'image/png' : options.format === 'jpeg' ? 'image/jpeg' : 'image/webp'
    let blob: Blob | null
    if (canvas instanceof OffscreenCanvas) {
      blob = await canvas.convertToBlob({ type: mime, quality: options.quality })
    } else {
      blob = await new Promise<Blob | null>((res) => canvas.toBlob((b) => res(b), mime, options.quality))
    }
    if (!blob) throw new Error('The browser failed to encode the processed image.')

    // Verification: re-decode and confirm dimensions are preserved.
    const verifyBitmap = await createImageBitmap(blob)
    const okDims = verifyBitmap.width === width && verifyBitmap.height === height
    verifyBitmap.close()
    if (!okDims) throw new Error('Verification failed: output dimensions differ from the source.')

    return {
      blob,
      width,
      height,
      confidence,
      confidenceNote,
      elapsedMs: performance.now() - t0,
      route,
    }
  } finally {
    bitmap.close()
  }
}

export interface BatchItem {
  id: string
  name: string
  blob: Blob
}

export interface BatchResult {
  id: string
  name: string
  ok: boolean
  error?: string
  result?: ImageCleanupResult
}

/** Batch process images sequentially with progress and cancellation. */
export async function processImageBatch(
  items: BatchItem[],
  options: Omit<ImageCleanupOptions, 'onProgress'> & { onProgress?: (done: number, total: number, currentName: string) => void },
): Promise<BatchResult[]> {
  const results: BatchResult[] = []
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!
    throwIfCancelled(options.cancelToken)
    try {
      const result = await processImage(item.blob, {
        ...options,
        onProgress: (_r, detail) => options.onProgress?.(i, items.length, detail),
      })
      results.push({ id: item.id, name: item.name, ok: true, result })
    } catch (err) {
      if (err instanceof Error && err.name === 'CancelledError') throw err
      results.push({
        id: item.id,
        name: item.name,
        ok: false,
        error: err instanceof Error ? err.message : 'Processing failed',
      })
    }
    options.onProgress?.(i + 1, items.length, item.name)
  }
  return results
}

/* ------------------------------ Live preview path ---------------------------- */

/**
 * Inpaint a full-resolution preview canvas. Routes through the worker when
 * the image is large enough for the round trip to pay off (> 2 MP);
 * small previews stay synchronous (faster than a worker round trip).
 */
export async function inpaintPreview(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  regions: WatermarkRegion[],
  method: InpaintMethod,
  cancelToken?: CancelToken,
): Promise<'worker' | 'main'> {
  if (regions.length === 0) return 'main'
  throwIfCancelled(cancelToken)
  let imageData = ctx.getImageData(0, 0, width, height)
  const bigEnough = width * height > 2_000_000
  const w = bigEnough ? getWorker() : null
  if (w) {
    try {
      const done = await inpaintViaWorker(imageData.data, width, height, regions, method)
      throwIfCancelled(cancelToken)
      ctx.putImageData(new ImageData(new Uint8ClampedArray(done.buffer as ArrayBuffer), width, height), 0, 0)
      return 'worker'
    } catch (err) {
      if (err instanceof Error && err.name === 'CancelledError') throw err
      console.warn('[watermark] preview worker failed; using the main thread:', err)
      imageData = ctx.getImageData(0, 0, width, height)
    }
  }
  throwIfCancelled(cancelToken)
  const pixelRegions = regions.map((r) => ({
    x: r.x * width,
    y: r.y * height,
    w: r.w * width,
    h: r.h * height,
    feather: r.feather * width,
  }))
  inpaintRegions({ data: imageData.data, width, height } as RawImageData, pixelRegions, method)
  ctx.putImageData(imageData, 0, 0)
  return 'main'
}
