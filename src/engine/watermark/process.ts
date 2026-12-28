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
  computeRingLumaStats,
  type StarAlphaMask,
  type SparkleDetectionResult,
  type StarFinishMode,
  type WatermarkPresetHint,
} from './star-alpha'
import {
  cleanFrameWithHybridPipeline,
  validateCleanedRoi,
  type ResidualQaResult,
} from './temporal-engine'
import {
  detectBoundedRoiWatermark,
  type BoundedRoiDetectionResult,
  type BoundedMarkTypeHint,
  type NormalizedBox,
} from './bounded-roi'
import { inpaintMaskedRegion, CRIMINISI_MAX_ACTIVE_PIXELS } from './masked-inpaint'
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
  /** When false (default), manual regions isolate the exact mark silhouette inside the box. */
  manualFullBox?: boolean
  /** Optional manual mark type hint ('auto' | 'text-logo' | 'corner-sparkle'). */
  markTypeHint?: BoundedMarkTypeHint
  /** Optional corner hint for guided/preset detection. */
  corner?: 'bottom-right' | 'bottom-left' | 'auto'
  /** Optional preset hint for guided detection. */
  presetHint?: WatermarkPresetHint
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

async function cleanMaskedRoiViaWorker(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  roiX: number,
  roiY: number,
  roiW: number,
  roiH: number,
  binaryMask: Uint8Array,
  extraRegions: WatermarkRegion[],
  method: InpaintMethod,
): Promise<Uint8ClampedArray> {
  const id = `mroi_${jobSeq++}`
  const maskCopy = new Uint8Array(binaryMask)
  const res = await runWorkerRequest(
    {
      type: 'clean-masked-roi',
      id,
      width,
      height,
      pixels,
      roiX,
      roiY,
      roiW,
      roiH,
      binaryMask: maskCopy,
      extraRegions,
      method,
    },
    [pixels.buffer, maskCopy.buffer],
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
  presetHint?: WatermarkPresetHint,
  relaxedGuided = false,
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
      const res = await runWorkerRequest(
        { type: 'detect-star', id, width, height, pixels: copy, corner, presetHint, relaxedGuided },
        [copy.buffer],
      )
      throwIfCancelled(cancelToken)
      if (res.type === 'detect-star:done') return { detection: res.result, route: 'worker' }
    } catch (err) {
      if (err instanceof Error && err.name === 'CancelledError') throw err
    }
  }
  return {
    detection: detectImageSparkle({ data: imageData.data, width, height }, corner, presetHint, relaxedGuided),
    route: 'main',
  }
}

/**
 * Closed-area precision watermark silhouette detection (`Manual` mode) off-thread
 * with synchronous fallback. Works on both images and sampled video frames.
 */
export async function detectBoundedRoiOffscreen(
  source: ImageBitmap,
  region: NormalizedBox,
  cancelToken?: CancelToken,
  markTypeHint?: BoundedMarkTypeHint,
): Promise<{ detection: BoundedRoiDetectionResult; route: 'worker' | 'main' }> {
  throwIfCancelled(cancelToken)
  const width = source.width
  const height = source.height
  const canvas =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(width, height)
      : Object.assign(document.createElement('canvas'), { width, height })
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | null
  if (!ctx) {
    return {
      detection: { detected: false, mask: null, isOpaque: false, coverageRatio: 0, reason: 'Canvas unavailable' },
      route: 'main',
    }
  }
  ctx.drawImage(source, 0, 0)
  const imageData = ctx.getImageData(0, 0, width, height)
  const w = getWorker()
  if (w && width * height > 250_000) {
    try {
      const id = `broi_${jobSeq++}`
      const copy = new Uint8ClampedArray(imageData.data)
      const res = await runWorkerRequest(
        { type: 'detect-bounded-roi', id, width, height, pixels: copy, region, markTypeHint },
        [copy.buffer],
      )
      throwIfCancelled(cancelToken)
      if (res.type === 'detect-bounded-roi:done') return { detection: res.result, route: 'worker' }
    } catch (err) {
      if (err instanceof Error && err.name === 'CancelledError') throw err
    }
  }
  return {
    detection: detectBoundedRoiWatermark({ data: imageData.data, width, height }, region, { markTypeHint }),
    route: 'main',
  }
}

/**
 * Sample evenly spaced corner ROIs (`~28% x 28%`) from a video file using
 * mediabunny `CanvasSink`, scanning BOTH `bottom-right` and `bottom-left`
 * corners when `corner === 'auto'`, and calibrating the static sparkle with
 * temporal median empirical alpha in the Web Worker.
 */
export async function detectVideoSparkleOffscreen(
  videoBlob: Blob,
  durationSec: number,
  width: number,
  height: number,
  cancelToken?: CancelToken,
  corner: 'bottom-right' | 'bottom-left' | 'auto' = 'auto',
  presetHint?: WatermarkPresetHint,
): Promise<{ detection: SparkleDetectionResult; route: 'worker' | 'main' }> {
  throwIfCancelled(cancelToken)
  const roiW = Math.min(width, Math.max(48, Math.ceil(width * 0.28)) & ~1)
  const roiH = Math.min(height, Math.max(48, Math.ceil(height * 0.28)) & ~1)
  const roiY = Math.max(0, (height - roiH) & ~1)
  const dur = Math.max(0.2, durationSec || 5)
  const sampleCount = 12
  const timestamps = Array.from({ length: sampleCount }, (_, i) =>
    Math.min(Math.max(0.05, (dur * (i + 0.5)) / sampleCount), Math.max(0.05, dur - 0.05)),
  )

  const cornersToScan: readonly ('bottom-right' | 'bottom-left')[] =
    corner === 'bottom-right' || corner === 'bottom-left'
      ? [corner]
      : presetHint === 'bottom-left'
        ? ['bottom-left']
        : ['bottom-right', 'bottom-left']

  const cornerBuffers = new Map<'bottom-right' | 'bottom-left', Uint8ClampedArray[]>()
  for (const c of cornersToScan) cornerBuffers.set(c, [])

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
        for (const c of cornersToScan) {
          const roiX = c === 'bottom-right' ? Math.max(0, (width - roiW) & ~1) : 0
          cornerCtx.clearRect(0, 0, roiW, roiH)
          cornerCtx.drawImage(wrapped.canvas, roiX, roiY, roiW, roiH, 0, 0, roiW, roiH)
          const id = cornerCtx.getImageData(0, 0, roiW, roiH)
          cornerBuffers.get(c)!.push(new Uint8ClampedArray(id.data))
        }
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

  let best: { detection: SparkleDetectionResult; route: 'worker' | 'main' } = {
    detection: { detected: false, mask: null, elapsedMs: 0, reason: 'No static corner sparkle detected across video samples.' },
    route: 'main',
  }

  for (const c of cornersToScan) {
    const frames = cornerBuffers.get(c) ?? []
    if (frames.length === 0) continue
    const roiX = c === 'bottom-right' ? Math.max(0, (width - roiW) & ~1) : 0
    const w = getWorker()
    let cur: { detection: SparkleDetectionResult; route: 'worker' | 'main' } | null = null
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
            corner: c,
            presetHint,
          },
          transfers,
        )
        throwIfCancelled(cancelToken)
        if (res.type === 'calibrate-video-star:done') {
          cur = { detection: res.result, route: 'worker' }
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'CancelledError') throw err
      }
    }
    if (!cur) {
      cur = {
        detection: calibrateVideoSparkle({
          frames: frames.map((data) => ({ data, width: roiW, height: roiH })),
          roiOffsetX: roiX,
          roiOffsetY: roiY,
          fullWidth: width,
          fullHeight: height,
          corner: c,
          presetHint,
        }),
        route: 'main',
      }
    }
    if (
      cur.detection.detected &&
      (!best.detection.detected ||
        (cur.detection.mask?.confidence ?? 0) > (best.detection.mask?.confidence ?? 0))
    ) {
      best = cur
      // High-confidence hit in bottom-right -> return immediately
      if (corner === 'auto' && c === 'bottom-right' && (cur.detection.mask?.confidence ?? 0) >= 0.85) {
        return best
      }
    }
  }
  return best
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
      const det = await detectImageSparkleOffscreen(bitmap, options.cancelToken, options.corner ?? 'auto', options.presetHint)
      if (det.detection.detected && det.detection.mask) activeMask = det.detection.mask
    }
    const strength = options.starStrength ?? 1
    let manualSilhouetteMask: StarAlphaMask | null = null
    let manualBinaryMask: Uint8Array | null = null
    let manualMarkKind: BoundedRoiDetectionResult['markKind']
    if (!activeMask && options.regions.length > 0 && !options.manualFullBox) {
      const firstReg = options.regions[0]!
      const detRoi = await detectBoundedRoiOffscreen(
        bitmap,
        { x: firstReg.x, y: firstReg.y, w: firstReg.w, h: firstReg.h },
        options.cancelToken,
        options.markTypeHint,
      )
      if (detRoi.detection.detected && detRoi.detection.mask) {
        manualSilhouetteMask = detRoi.detection.mask
        manualBinaryMask = detRoi.detection.binaryMask ?? null
        manualMarkKind = detRoi.detection.markKind
      }
    }
    const useMaskedTextInpaint =
      !activeMask && !!manualSilhouetteMask && !!manualBinaryMask && manualMarkKind !== 'star-alpha'
    const effectiveMask = useMaskedTextInpaint ? null : activeMask ?? manualSilhouetteMask
    const primaryActiveCount = manualBinaryMask
      ? manualBinaryMask.reduce((acc, v) => acc + (v > 0 ? 1 : 0), 0)
      : 0
    const primaryUsedCriminisi =
      useMaskedTextInpaint && options.method === 'patch' && primaryActiveCount <= CRIMINISI_MAX_ACTIVE_PIXELS

    const first = options.regions[0]
    let confidence = activeMask ? activeMask.confidence : manualSilhouetteMask ? manualSilhouetteMask.confidence : 0.5
    let confidenceNote = activeMask
      ? `Optical reverse alpha (${Math.round(activeMask.confidence * 100)}% fit, zero smear outside star silhouette).`
      : useMaskedTextInpaint
        ? `Text/logo mask · ${primaryUsedCriminisi ? 'Criminisi exemplar' : 'Masked diffusion'}${options.method === 'patch' && !primaryUsedCriminisi ? ' (mask > 45K px fallback)' : ''} (surrounding texture untouched).`
        : manualSilhouetteMask
          ? `Closed-area silhouette detection (${Math.round(manualSilhouetteMask.confidence * 100)}% fit, surrounding texture untouched).`
          : ''
    if (!activeMask && !manualSilhouetteMask && first) {
      const est = estimateConfidence(
        { data: imageData.data, width, height },
        { x: first.x * width, y: first.y * height, w: first.w * width, h: first.h * height },
      )
      confidence = est.confidence
      confidenceNote = est.note
    }

    const extraRegs = manualSilhouetteMask ? options.regions.slice(1) : options.regions
    // Multi-region manual silhouette detection (prevents regions #2/#3 from falling back to blurry boxes)
    const extraMaskedRois: Array<{ x: number; y: number; w: number; h: number; binaryMask: Uint8Array }> = []
    const extraRawRegs: WatermarkRegion[] = []
    if (!activeMask && !options.manualFullBox && manualSilhouetteMask && extraRegs.length > 0) {
      for (const r of extraRegs) {
        const detExtra = await detectBoundedRoiOffscreen(
          bitmap,
          { x: r.x, y: r.y, w: r.w, h: r.h },
          options.cancelToken,
          options.markTypeHint,
        )
        if (detExtra.detection.detected && detExtra.detection.mask && detExtra.detection.binaryMask) {
          extraMaskedRois.push({
            x: detExtra.detection.mask.x,
            y: detExtra.detection.mask.y,
            w: detExtra.detection.mask.w,
            h: detExtra.detection.mask.h,
            binaryMask: detExtra.detection.binaryMask,
          })
        } else {
          extraRawRegs.push(r)
        }
      }
    } else {
      extraRawRegs.push(...extraRegs)
    }

    const pixelRegions = () =>
      extraRawRegs.map((r) => ({
        x: r.x * width,
        y: r.y * height,
        w: r.w * width,
        h: r.h * height,
        feather: r.feather * width,
      }))

    const applySync = () => {
      const raw: RawImageData = { data: imageData.data, width, height }
      if (useMaskedTextInpaint && manualSilhouetteMask && manualBinaryMask) {
        inpaintMaskedRegion(
          raw,
          manualSilhouetteMask.x,
          manualSilhouetteMask.y,
          manualSilhouetteMask.w,
          manualSilhouetteMask.h,
          manualBinaryMask,
          options.method,
        )
      } else if (effectiveMask) {
        cleanFrameWithHybridPipeline(raw, effectiveMask, {
          strength,
          finish: options.starFinish ?? (manualSilhouetteMask ? 'balanced' : undefined),
          isVideo: false,
        })
      }
      for (const ex of extraMaskedRois) {
        inpaintMaskedRegion(raw, ex.x, ex.y, ex.w, ex.h, ex.binaryMask, options.method)
      }
      if (extraRawRegs.length > 0) inpaintRegions(raw, pixelRegions(), options.method)
    }

    let route: ImageCleanupResult['route'] = 'worker'
    const w = getWorker()
    if (w) {
      try {
        let pixelsBuf: Uint8ClampedArray = imageData.data
        if (useMaskedTextInpaint && manualSilhouetteMask && manualBinaryMask) {
          pixelsBuf = await cleanMaskedRoiViaWorker(
            pixelsBuf,
            width,
            height,
            manualSilhouetteMask.x,
            manualSilhouetteMask.y,
            manualSilhouetteMask.w,
            manualSilhouetteMask.h,
            manualBinaryMask,
            extraMaskedRois.length === 0 ? extraRawRegs : [],
            options.method,
          )
        } else if (effectiveMask) {
          pixelsBuf = await cleanStarViaWorker(
            pixelsBuf,
            width,
            height,
            effectiveMask,
            strength,
            extraMaskedRois.length === 0 ? extraRawRegs : [],
            options.method,
            options.starFinish ?? (manualSilhouetteMask ? 'balanced' : undefined),
          )
        } else {
          pixelsBuf = await inpaintViaWorker(pixelsBuf, width, height, options.regions, options.method)
        }
        if (extraMaskedRois.length > 0) {
          for (let ei = 0; ei < extraMaskedRois.length; ei++) {
            const ex = extraMaskedRois[ei]!
            const isLast = ei === extraMaskedRois.length - 1
            pixelsBuf = await cleanMaskedRoiViaWorker(
              pixelsBuf,
              width,
              height,
              ex.x,
              ex.y,
              ex.w,
              ex.h,
              ex.binaryMask,
              isLast ? extraRawRegs : [],
              options.method,
            )
          }
        }
        imageData = new ImageData(new Uint8ClampedArray(pixelsBuf.buffer as ArrayBuffer), width, height)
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

export type ExecutedCleanupMode =
  | 'none'
  | 'optical-alpha'
  | 'masked-criminisi'
  | 'masked-diffusion'
  | 'full-box-patch'
  | 'full-box-diffusion'

/**
 * Clean a full-resolution preview canvas (star-alpha, masked text/logo Criminisi/diffusion,
 * or full-box manual regions). Routes through the worker when > 250K/2MP so UI stays smooth.
 */
export async function inpaintPreview(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  regions: WatermarkRegion[],
  method: InpaintMethod,
  cancelToken?: CancelToken,
  starOpt?: { mask: StarAlphaMask; strength?: number; finish?: StarFinishMode; isVideo?: boolean; healDarkMarks?: boolean } | null,
  manualFullBox = false,
  markTypeHint?: BoundedMarkTypeHint,
): Promise<{ route: 'worker' | 'main'; qa?: ResidualQaResult; bypassed?: boolean; executedMode: ExecutedCleanupMode }> {
  if (!starOpt && regions.length === 0) return { route: 'main', executedMode: 'none' }
  throwIfCancelled(cancelToken)
  let imageData = ctx.getImageData(0, 0, width, height)
  const strength = starOpt?.strength ?? 1
  let manualSilhouette: StarAlphaMask | null = null
  let manualBinaryMask: Uint8Array | null = null
  let manualMarkKind: BoundedRoiDetectionResult['markKind']
  if (!starOpt && regions.length > 0 && !manualFullBox) {
    const first = regions[0]!
    const roiBox: NormalizedBox = { x: first.x, y: first.y, w: first.w, h: first.h }
    const detWorker = width * height > 250_000 ? getWorker() : null
    if (detWorker) {
      try {
        const id = `broi_${jobSeq++}`
        const copy = new Uint8ClampedArray(imageData.data)
        const res = await runWorkerRequest(
          { type: 'detect-bounded-roi', id, width, height, pixels: copy, region: roiBox, markTypeHint },
          [copy.buffer],
        )
        throwIfCancelled(cancelToken)
        if (res.type === 'detect-bounded-roi:done' && res.result.detected && res.result.mask) {
          manualSilhouette = res.result.mask
          manualBinaryMask = res.result.binaryMask ?? null
          manualMarkKind = res.result.markKind
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'CancelledError') throw err
        const det = detectBoundedRoiWatermark({ data: imageData.data, width, height }, roiBox, { markTypeHint })
        if (det.detected && det.mask) {
          manualSilhouette = det.mask
          manualBinaryMask = det.binaryMask ?? null
          manualMarkKind = det.markKind
        }
      }
    } else {
      const det = detectBoundedRoiWatermark({ data: imageData.data, width, height }, roiBox, { markTypeHint })
      if (det.detected && det.mask) {
        manualSilhouette = det.mask
        manualBinaryMask = det.binaryMask ?? null
        manualMarkKind = det.markKind
      }
    }
  }
  const useMaskedTextInpaint =
    !starOpt && !!manualSilhouette && !!manualBinaryMask && manualMarkKind !== 'star-alpha'
  const activeMask = useMaskedTextInpaint ? null : starOpt?.mask ?? manualSilhouette
  const extraRegions = manualSilhouette ? regions.slice(1) : regions
  const activeMaskCount = manualBinaryMask ? manualBinaryMask.reduce((acc, v) => acc + (v > 0 ? 1 : 0), 0) : 0
  const executedMode: ExecutedCleanupMode = useMaskedTextInpaint
    ? method === 'patch' && activeMaskCount <= CRIMINISI_MAX_ACTIVE_PIXELS
      ? 'masked-criminisi'
      : 'masked-diffusion'
    : activeMask
      ? 'optical-alpha'
      : method === 'patch'
        ? 'full-box-patch'
        : 'full-box-diffusion'

  // On video frames with a star mask, always run Stage 1 presence gate + Stage 3 residual QA on main
  if (starOpt?.isVideo && activeMask) {
    const raw: RawImageData = { data: imageData.data, width, height }
    const outcome = cleanFrameWithHybridPipeline(raw, activeMask, {
      strength,
      finish: starOpt.finish,
      isVideo: true,
      healDarkMarks: starOpt.healDarkMarks ?? true,
    })
    if (extraRegions.length > 0) {
      inpaintRegions(
        raw,
        extraRegions.map((r) => ({ x: r.x * width, y: r.y * height, w: r.w * width, h: r.h * height, feather: r.feather * width })),
        method,
      )
    }
    ctx.putImageData(imageData, 0, 0)
    return { route: 'main', qa: outcome.qa, bypassed: outcome.bypassed, executedMode }
  }

  // Always prefer worker for 'patch' (Criminisi) mode to avoid UI stalls even on <=250K px images,
  // or when >250K px masked text/logo or >2MP generic inpainting runs.
  const bigEnough = useMaskedTextInpaint
    ? method === 'patch' || width * height > 250_000
    : width * height > 2_000_000
  const w = bigEnough ? getWorker() : null
  // Detect silhouettes for any extra manual regions when primary uses masked inpainting
  const extraMaskedRois: Array<{ x: number; y: number; w: number; h: number; binaryMask: Uint8Array }> = []
  const extraRawRegs: WatermarkRegion[] = []
  if (!starOpt && !manualFullBox && manualSilhouette && extraRegions.length > 0) {
    for (const r of extraRegions) {
      const det = detectBoundedRoiWatermark(
        { data: imageData.data, width, height },
        { x: r.x, y: r.y, w: r.w, h: r.h },
        { markTypeHint },
      )
      if (det.detected && det.mask && det.binaryMask) {
        extraMaskedRois.push({ x: det.mask.x, y: det.mask.y, w: det.mask.w, h: det.mask.h, binaryMask: det.binaryMask })
      } else {
        extraRawRegs.push(r)
      }
    }
  } else {
    extraRawRegs.push(...extraRegions)
  }

  if (w) {
    try {
      let done =
        useMaskedTextInpaint && manualSilhouette && manualBinaryMask
          ? await cleanMaskedRoiViaWorker(
              imageData.data,
              width,
              height,
              manualSilhouette.x,
              manualSilhouette.y,
              manualSilhouette.w,
              manualSilhouette.h,
              manualBinaryMask,
              extraMaskedRois.length === 0 ? extraRawRegs : [],
              method,
            )
          : activeMask
            ? await cleanStarViaWorker(
                imageData.data,
                width,
                height,
                activeMask,
                strength,
                extraMaskedRois.length === 0 ? extraRawRegs : [],
                method,
                starOpt?.finish ?? (manualSilhouette ? 'balanced' : undefined),
              )
            : await inpaintViaWorker(imageData.data, width, height, regions, method)
      for (let ei = 0; ei < extraMaskedRois.length; ei++) {
        const ex = extraMaskedRois[ei]!
        const isLast = ei === extraMaskedRois.length - 1
        done = await cleanMaskedRoiViaWorker(
          done,
          width,
          height,
          ex.x,
          ex.y,
          ex.w,
          ex.h,
          ex.binaryMask,
          isLast ? extraRawRegs : [],
          method,
        )
      }
      throwIfCancelled(cancelToken)
      const outData = new ImageData(new Uint8ClampedArray(done.buffer as ArrayBuffer), width, height)
      ctx.putImageData(outData, 0, 0)
      const qa = activeMask ? validateCleanedRoi({ data: outData.data, width, height }, activeMask, { strength }) : undefined
      return { route: 'worker', qa, executedMode }
    } catch (err) {
      if (err instanceof Error && err.name === 'CancelledError') throw err
      console.warn('[watermark] preview worker failed; using the main thread:', err)
      imageData = ctx.getImageData(0, 0, width, height)
    }
  }
  throwIfCancelled(cancelToken)
  const raw: RawImageData = { data: imageData.data, width, height }
  let qa: ResidualQaResult | undefined
  if (useMaskedTextInpaint && manualSilhouette && manualBinaryMask) {
    inpaintMaskedRegion(
      raw,
      manualSilhouette.x,
      manualSilhouette.y,
      manualSilhouette.w,
      manualSilhouette.h,
      manualBinaryMask,
      method,
    )
  } else if (activeMask) {
    const ring = computeRingLumaStats(raw, activeMask, strength)
    removeWithAlphaMap(raw, activeMask, strength, starOpt?.finish ?? (manualSilhouette ? 'balanced' : undefined), {
      ringFloorLuma: ring.floorLuma,
      disableRimOnDark: ring.isDarkScene,
    })
    qa = validateCleanedRoi(raw, activeMask, { strength })
  }
  for (const ex of extraMaskedRois) {
    inpaintMaskedRegion(raw, ex.x, ex.y, ex.w, ex.h, ex.binaryMask, method)
  }
  if (extraRawRegs.length > 0) {
    const pixelRegions = extraRawRegs.map((r) => ({
      x: r.x * width,
      y: r.y * height,
      w: r.w * width,
      h: r.h * height,
      feather: r.feather * width,
    }))
    inpaintRegions(raw, pixelRegions, method)
  }
  ctx.putImageData(imageData, 0, 0)
  return { route: 'main', qa, executedMode }
}
