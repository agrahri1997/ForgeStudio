/**
 * Watermark Studio processing API: optical sparkle detection, temporal video
 * calibration, reverse alpha blending, and manual region batch/preview cleanup
 * routed cleanly through the Web Worker with honest fallback telemetry.
 */
import {
  Input,
  BlobSource,
  CanvasSink,
  ALL_FORMATS,
} from 'mediabunny'
import { inpaintRegions, estimateConfidence, type RawImageData } from './inpaint-core'
import {
  detectImageSparkle,
  calibrateVideoSparkle,
  removeWithAlphaMap,
  type StarAlphaMask,
  type SparkleDetectionResult,
  type StarFinishMode,
} from './star-alpha'
import type { InpaintMethod } from './types'
import type { WatermarkRegion } from '@/engine/projects/schema'
import { throwIfCancelled, type CancelToken } from '@/shared/utils'
import type { WatermarkWorkerRequest, WatermarkWorkerResponse } from './worker-protocol'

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
  /** Pre-detected star mask for single/consistent resolution cleanup. */
  starMask?: StarAlphaMask | null
  /** Optical strength multiplier in [0.25, 1.65] (default 1). */
  starStrength?: number
  /** Optical finish preset applied when starMask or autoDetectStar cleans the mark. */
  starFinish?: StarFinishMode
  /** When true, auto-detect each image's own corner sparkle if no manual regions override it. */
  autoDetectStar?: boolean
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

function runWorkerRequest(req: WatermarkWorkerRequest, transfer: Transferable[]): Promise<WatermarkWorkerResponse> {
  const w = getWorker()
  if (!w) return Promise.reject(new Error('worker unavailable'))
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

    const onMessage = (ev: MessageEvent<WatermarkWorkerResponse>) => {
      if (ev.data.id !== req.id || settled) return
      settled = true
      cleanup()
      if (ev.data.type === 'inpaint:error') reject(new Error(ev.data.message))
      else resolve(ev.data)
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
    w.postMessage(req, transfer)
  })
}

async function inpaintViaWorker(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  regions: WatermarkRegion[],
  method: InpaintMethod,
): Promise<Uint8ClampedArray> {
  const id = `wm_${jobSeq++}`
  const res = await runWorkerRequest({ type: 'inpaint', id, width, height, pixels, regions, method }, [pixels.buffer])
  if (res.type !== 'inpaint:done') throw new Error('Unexpected worker response')
  return res.pixels
}

async function cleanStarViaWorker(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  mask: StarAlphaMask,
  strength: number,
  extraRegions: WatermarkRegion[],
  method: InpaintMethod,
  finish?: StarFinishMode,
): Promise<Uint8ClampedArray> {
  const id = `wm_${jobSeq++}`
  // Transfer only pixels zero-copy; clone/copy the tiny ~19 KB mask matte so caller's UI mask never detaches.
  const res = await runWorkerRequest(
    {
      type: 'clean-star',
      id,
      width,
      height,
      pixels,
      mask: { ...mask, alpha: new Float32Array(mask.alpha) },
      strength,
      finish,
      extraRegions,
      method,
    },
    [pixels.buffer],
  )
  if (res.type !== 'inpaint:done') throw new Error('Unexpected worker response')
  return res.pixels
}

/* --------------------- Optical sparkle detection helpers -------------------- */

/** Detect a corner sparkle off the main thread when available, falling back synchronously. */
export async function detectImageSparkleOffscreen(
  source: ImageBitmap,
  cancelToken?: CancelToken,
  corner: 'bottom-right' | 'bottom-left' | 'auto' = 'auto',
): Promise<{ detection: SparkleDetectionResult; route: 'worker' | 'main' }> {
  throwIfCancelled(cancelToken)
  const width = source.width
  const height = source.height
  const canvas =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(width, height)
      : Object.assign(document.createElement('canvas'), { width, height })
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | null
  if (!ctx) return { detection: { detected: false, mask: null, elapsedMs: 0, reason: 'Canvas unavailable' }, route: 'main' }
  ctx.drawImage(source, 0, 0)
  const imageData = ctx.getImageData(0, 0, width, height)
  const w = getWorker()
  if (w && width * height > 250_000) {
    try {
      const id = `det_${jobSeq++}`
      const copy = new Uint8ClampedArray(imageData.data)
      const res = await runWorkerRequest({ type: 'detect-star', id, width, height, pixels: copy, corner }, [copy.buffer])
      throwIfCancelled(cancelToken)
      if (res.type === 'detect-star:done') return { detection: res.result, route: 'worker' }
    } catch (err) {
      if (err instanceof Error && err.name === 'CancelledError') throw err
    }
  }
  return {
    detection: detectImageSparkle({ data: imageData.data, width, height }, corner),
    route: 'main',
  }
}

/**
 * Sample evenly spaced bottom-right corner ROIs (`~28% x 28%`) from a video file
 * using mediabunny `CanvasSink`, keeping peak RAM flat (`< 6 MB` total) and
 * calibrating the static corner sparkle in the Web Worker.
 */
export async function detectVideoSparkleOffscreen(
  videoBlob: Blob,
  durationSec: number,
  width: number,
  height: number,
  cancelToken?: CancelToken,
  corner: 'bottom-right' | 'bottom-left' = 'bottom-right',
): Promise<{ detection: SparkleDetectionResult; route: 'worker' | 'main' }> {
  throwIfCancelled(cancelToken)
  const roiW = Math.min(width, Math.max(48, Math.ceil(width * 0.28)) & ~1)
  const roiH = Math.min(height, Math.max(48, Math.ceil(height * 0.28)) & ~1)
  const roiX = corner === 'bottom-right' ? Math.max(0, (width - roiW) & ~1) : 0
  const roiY = Math.max(0, (height - roiH) & ~1)
  const dur = Math.max(0.2, durationSec || 5)
  const sampleCount = 10
  const timestamps = Array.from({ length: sampleCount }, (_, i) =>
    Math.min(Math.max(0.05, (dur * (i + 0.5)) / sampleCount), Math.max(0.05, dur - 0.05)),
  )

  const frames: Uint8ClampedArray[] = []
  const cornerCanvas =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(roiW, roiH)
      : Object.assign(document.createElement('canvas'), { width: roiW, height: roiH })
  const cornerCtx = cornerCanvas.getContext('2d', { willReadFrequently: true }) as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null

  if (!cornerCtx) {
    return { detection: { detected: false, mask: null, elapsedMs: 0, reason: 'Canvas unavailable' }, route: 'main' }
  }

  let input: Input | null = null
  try {
    input = new Input({
      source: new BlobSource(videoBlob),
      formats: ALL_FORMATS,
    })
    const track = await input.getPrimaryVideoTrack()
    if (track) {
      const sink = new CanvasSink(track, { width, height, fit: 'fill' })
      for await (const wrapped of sink.canvasesAtTimestamps(timestamps)) {
        throwIfCancelled(cancelToken)
        if (!wrapped?.canvas) continue
        cornerCtx.clearRect(0, 0, roiW, roiH)
        cornerCtx.drawImage(wrapped.canvas, roiX, roiY, roiW, roiH, 0, 0, roiW, roiH)
        const id = cornerCtx.getImageData(0, 0, roiW, roiH)
        frames.push(new Uint8ClampedArray(id.data))
      }
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'CancelledError') throw err
  } finally {
    try {
      input?.dispose()
    } catch {
      /* ignore */
    }
  }

  if (frames.length === 0) {
    return {
      detection: { detected: false, mask: null, elapsedMs: 0, reason: 'Could not sample video frames for detection.' },
      route: 'main',
    }
  }

  const w = getWorker()
  if (w) {
    try {
      const id = `cal_${jobSeq++}`
      const transfers = frames.map((f) => f.buffer)
      const res = await runWorkerRequest(
        {
          type: 'calibrate-video-star',
          id,
          fullWidth: width,
          fullHeight: height,
          roiOffsetX: roiX,
          roiOffsetY: roiY,
          frameWidth: roiW,
          frameHeight: roiH,
          frames,
        },
        transfers,
      )
      throwIfCancelled(cancelToken)
      if (res.type === 'calibrate-video-star:done') return { detection: res.result, route: 'worker' }
    } catch (err) {
      if (err instanceof Error && err.name === 'CancelledError') throw err
    }
  }

  // Fallback synchronous calibration using cloned buffers if worker failed before detaching
  return {
    detection: calibrateVideoSparkle({
      frames: frames.map((data) => ({ data, width: roiW, height: roiH })),
      roiOffsetX: roiX,
      roiOffsetY: roiY,
      fullWidth: width,
      fullHeight: height,
    }),
    route: 'main',
  }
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

    let activeMask = options.starMask ?? null
    if (!activeMask && options.autoDetectStar) {
      const det = await detectImageSparkleOffscreen(bitmap, options.cancelToken)
      if (det.detection.detected && det.detection.mask) activeMask = det.detection.mask
    }
    const strength = options.starStrength ?? 1

    const first = options.regions[0]
    let confidence = activeMask ? activeMask.confidence : 0.5
    let confidenceNote = activeMask
      ? `Optical reverse alpha (${Math.round(activeMask.confidence * 100)}% fit, zero smear outside star silhouette).`
      : ''
    if (!activeMask && first) {
      const est = estimateConfidence(
        { data: imageData.data, width, height },
        { x: first.x * width, y: first.y * height, w: first.w * width, h: first.h * height },
      )
      confidence = est.confidence
      confidenceNote = est.note
    }

    const pixelRegions = () =>
      options.regions.map((r) => ({
        x: r.x * width,
        y: r.y * height,
        w: r.w * width,
        h: r.h * height,
        feather: r.feather * width,
      }))

    const applySync = () => {
      const raw: RawImageData = { data: imageData.data, width, height }
      if (activeMask) removeWithAlphaMap(raw, activeMask, strength, options.starFinish)
      if (options.regions.length > 0) inpaintRegions(raw, pixelRegions(), options.method)
    }

    let route: ImageCleanupResult['route'] = 'worker'
    const w = getWorker()
    if (w) {
      try {
        const done = activeMask
          ? await cleanStarViaWorker(
              imageData.data,
              width,
              height,
              activeMask,
              strength,
              options.regions,
              options.method,
              options.starFinish,
            )
          : await inpaintViaWorker(imageData.data, width, height, options.regions, options.method)
        imageData = new ImageData(new Uint8ClampedArray(done.buffer as ArrayBuffer), width, height)
      } catch (err) {
        console.warn('[watermark] worker failed, falling back on the main thread:', err)
        route = 'main-fallback'
        imageData = ctx.getImageData(0, 0, width, height)
        applySync()
      }
    } else {
      route = 'main-fallback'
      applySync()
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
      // Only reuse the first image's fixed mask if processing 1 item or explicit non-auto regions;
      // for multi-image auto batch, let each image auto-detect if dimensions differ.
      const result = await processImage(item.blob, {
        ...options,
        starMask: i === 0 ? options.starMask : null,
        autoDetectStar: options.autoDetectStar ?? Boolean(options.starMask),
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
 * Clean a full-resolution preview canvas (star-alpha and/or manual regions).
 * Routes through the worker when > 2 MP so the UI thread stays responsive.
 */
export async function inpaintPreview(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  regions: WatermarkRegion[],
  method: InpaintMethod,
  cancelToken?: CancelToken,
  starOpt?: { mask: StarAlphaMask; strength?: number; finish?: StarFinishMode } | null,
): Promise<'worker' | 'main'> {
  if (!starOpt && regions.length === 0) return 'main'
  throwIfCancelled(cancelToken)
  let imageData = ctx.getImageData(0, 0, width, height)
  const bigEnough = width * height > 2_000_000
  const w = bigEnough ? getWorker() : null
  const strength = starOpt?.strength ?? 1
  if (w) {
    try {
      const done = starOpt
        ? await cleanStarViaWorker(
            imageData.data,
            width,
            height,
            starOpt.mask,
            strength,
            regions,
            method,
            starOpt.finish,
          )
        : await inpaintViaWorker(imageData.data, width, height, regions, method)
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
  const raw: RawImageData = { data: imageData.data, width, height }
  if (starOpt) removeWithAlphaMap(raw, starOpt.mask, strength, starOpt.finish)
  if (regions.length > 0) {
    const pixelRegions = regions.map((r) => ({
      x: r.x * width,
      y: r.y * height,
      w: r.w * width,
      h: r.h * height,
      feather: r.feather * width,
    }))
    inpaintRegions(raw, pixelRegions, method)
  }
  ctx.putImageData(imageData, 0, 0)
  return 'main'
}
