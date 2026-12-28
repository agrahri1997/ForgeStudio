/**
 * Video export pipeline — bounded-memory, cancellable, verified.
 *
 * Video: frame-by-frame decode (mediabunny CanvasSink at exact source
 * timestamps) -> composite (video-frame.ts, same code as preview) ->
 * CanvasSource encode (WebCodecs) -> mux (MP4/WebM).
 *
 * Audio: windowed streaming mixdown (10 s windows) via OfflineAudioContext,
 * decoded segment-by-segment — never a full-timeline buffer in memory.
 *
 * Output: disk-streamed via the File System Access API when available
 * (see output.ts), otherwise a bounded in-memory buffer with explicit
 * limits. Never promises unlimited sizes; never silently drops audio.
 */
import {
  Input,
  Output,
  Mp4InputFormat,
  WebMInputFormat,
  WaveInputFormat,
  OggInputFormat,
  Mp3InputFormat,
  Mp4OutputFormat,
  WebMOutputFormat,
  BlobSource,
  CanvasSource,
  AudioBufferSource,
  CanvasSink,
  AudioBufferSink,
  canEncodeVideo,
  canEncodeAudio,
  Quality,
  type QualityLevel,
} from 'mediabunny'
import type { Project, VideoDoc } from '@/engine/projects/schema'
import { clipDuration, clipStart, totalDuration, frameCount, frameTime } from './timeline-model'
import { drawVideoFrame, type FrameSource, type VideoFrameProcessRegion } from './video-frame'
import { applyInpaintToRegion } from '@/engine/watermark/inpaint-core'
import { buildAdjustedStarMask, type StarAlphaMask, type StarFinishMode } from '@/engine/watermark/star-alpha'
import {
  TemporalFramePropagator,
  WatermarkQaAggregator,
  type WatermarkQaAggregate,
} from '@/engine/watermark/temporal-engine'
import { detectBoundedRoiWatermark } from '@/engine/watermark/bounded-roi'
import { inpaintMaskedRegion } from '@/engine/watermark/masked-inpaint'
import {
  recommendedVideoBitrateBps,
  upscaleImageTiled2x,
  type VideoUpscaleMode,
} from '@/engine/render/video-upscaler'
import type { InpaintMethod } from '@/engine/watermark/types'
import type { VideoEncodeTarget } from '@/engine/capabilities'
import { clamp, throwIfCancelled, CancelledError, type CancelToken } from '@/shared/utils'
import { openDiskSink, openMemorySink, DEFAULT_MEMORY_CAP, type OutputSink, UserCancelledError } from './output'
import { verifyOutput, verifyOutputFile } from './verify'
import { StreamingLoudnessMeter, StreamingTruePeakLimiter } from '@/engine/audio/dsp'

export interface ExportOutputSpec {
  /** Disk-streamed export (File System Access API). */
  mode: 'disk' | 'memory'
  /** Required for disk mode: pre-picked file handle from the save dialog. */
  handle?: FileSystemFileHandle
  /** Memory mode cap in bytes (default 512 MB). */
  maxBufferBytes?: number
}

export interface VideoExportOptions {
  target: VideoEncodeTarget
  quality: QualityLevel
  width: number
  height: number
  fps: number
  includeAudio: boolean
  audioQuality: QualityLevel
  cancelToken: CancelToken
  /** Where the encoded bytes go (default: bounded in-memory). */
  output?: ExportOutputSpec
  onProgress: (p: { phase: 'prepare' | 'video' | 'audio' | 'finalize' | 'verify'; ratio: number; detail?: string }) => void
  /** Called with approximate bytes written so far. */
  onBytes?: (bytes: number) => void
  /** Optional calibrated optical star mask (from detect/calibrateVideoSparkle). */
  starMask?: StarAlphaMask | null
  /** Optional strength multiplier for starMask cleanup. */
  starStrength?: number
  /** Optical reverse-blending finish mode ('balanced' | 'optical' | 'textured' | 'smooth'). */
  starFinish?: StarFinishMode
  /** Heal pre-burned negative-polarity dark stars strictly inside silhouette (default true). */
  healDarkMarks?: boolean
  /** Optional local WebGPU/WebGL2 2x super-resolution upscale mode. */
  upscaleMode?: VideoUpscaleMode
  /** Throttled live preview callback called during export encoding (~12 fps). */
  onPreviewFrame?: (canvas: HTMLCanvasElement | OffscreenCanvas, timeSec: number, frameIdx: number, totalFrames: number) => void
}

export interface VideoExportResult {
  /** In-memory result (memory mode). Null in disk mode. */
  blob: Blob | null
  /** Saved file handle (disk mode). Null in memory mode. */
  handle: FileSystemFileHandle | null
  mode: 'disk' | 'memory'
  filename: string
  bytes: number
  duration: number
  frameCount: number
  width: number
  height: number
  fps: number
  videoCodec: string
  audioCodec: string | null
  /** Aggregate per-frame Residual QA telemetry when watermark cleanup ran. */
  watermarkQa?: WatermarkQaAggregate
  /** Active upscaler backend label when AI/Edge-SR upscale ran. */
  upscaleBackend?: string
}

const TARGET_CODEC: Record<VideoEncodeTarget, { container: 'mp4' | 'webm'; video: 'avc' | 'vp9' | 'vp8' | 'av1' | 'hevc' }> = {
  'mp4-avc': { container: 'mp4', video: 'avc' },
  'mp4-hevc': { container: 'mp4', video: 'hevc' },
  'webm-vp9': { container: 'webm', video: 'vp9' },
  'webm-vp8': { container: 'webm', video: 'vp8' },
  'webm-av1': { container: 'webm', video: 'av1' },
}

export class ExportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ExportError'
  }
}

/** Pre-flight: verify the requested export is actually possible. */
export interface PreflightResult {
  videoOk: boolean
  audioOk: boolean
  audioReason?: string
  audioCodec: 'aac' | 'opus' | null
  /** True when MP4 audio silently falls back to Opus because AAC is unavailable. */
  audioSubstituted: boolean
}
export async function preflightExport(
  options: Pick<VideoExportOptions, 'target' | 'width' | 'height' | 'fps' | 'quality' | 'includeAudio' | 'audioQuality'>,
): Promise<PreflightResult> {
  const codec = TARGET_CODEC[options.target]
  // NOTE: canEncodeVideo REQUIRES a Quality instance for the quality option —
  // passing the bare string throws (and would silently disable every format).
  const videoOk = await canEncodeVideo(codec.video, {
    width: options.width,
    height: options.height,
    frameRate: options.fps,
    quality: new Quality(options.quality),
  }).catch(() => false)
  let audioOk = false
  let audioReason: string | undefined
  let audioCodec: 'aac' | 'opus' | null = null
  let audioSubstituted = false
  if (options.includeAudio) {
    const aac = await canEncodeAudio('aac').catch(() => false)
    if (codec.container === 'mp4') {
      // Opus-in-MP4 is legal and mediabunny writes it, but it is a substitute:
      // the UI must say so explicitly (see export dialog).
      audioSubstituted = !aac && (await canEncodeAudio('opus').catch(() => false))
      audioCodec = aac ? 'aac' : audioSubstituted ? 'opus' : null
    } else {
      audioCodec = (await canEncodeAudio('opus').catch(() => false)) ? 'opus' : null
    }
    audioOk = audioCodec !== null
    if (!audioOk) audioReason = 'No usable audio encoder is available in this browser.'
  }
  return { videoOk, audioOk, audioReason, audioCodec, audioSubstituted }
}

export async function exportVideo(
  project: Project,
  getAssetBlob: (assetId: string) => Promise<Blob | undefined>,
  options: VideoExportOptions,
): Promise<VideoExportResult> {
  const doc = project.videoDoc
  if (!doc) throw new ExportError('Project has no video document.')
  if (doc.clips.length === 0) throw new ExportError('The timeline is empty — add at least one clip before exporting.')
  if (
    options.width <= 0 ||
    options.height <= 0 ||
    options.width > 7680 ||
    options.height > 7680 ||
    options.width * options.height > 7680 * 4320 ||
    doc.width * doc.height > 7680 * 4320
  ) {
    throw new ExportError('Output resolution exceeds the 8K safety limit.')
  }

  const duration = totalDuration(doc.clips)
  if (duration <= 0) throw new ExportError('Timeline duration is zero.')
  if (duration > 30 * 60) throw new ExportError('Exports are limited to 30 minutes in this version to avoid resource exhaustion.')

  const spec = TARGET_CODEC[options.target]
  const upscaleMode: VideoUpscaleMode = options.upscaleMode ?? 'off'
  const upscaleFactor = upscaleMode === 'off' ? 1 : 2
  const baseW = options.width
  const baseH = options.height
  const W = baseW * upscaleFactor
  const H = baseH * upscaleFactor
  if (W > 7680 || H > 7680 || W * H > 7680 * 4320) {
    throw new ExportError(`Upscaled output (${W}×${H}) exceeds the 8K safety limit. Choose a smaller base resolution or turn upscale off.`)
  }
  const fps = options.fps
  const frames = frameCount(duration, fps)

  const preflight = await preflightExport({ ...options, width: W, height: H })
  throwIfCancelled(options.cancelToken)
  if (!preflight.videoOk) {
    throw new ExportError(
      `This browser cannot encode ${spec.video.toUpperCase()} video at ${W}×${H}. Try a different format or smaller resolution.`,
    )
  }
  let audioCodec: 'aac' | 'opus' | null = null
  if (options.includeAudio) {
    if (!preflight.audioOk || !preflight.audioCodec) {
      throw new ExportError(
        `${preflight.audioReason ?? 'No audio encoder available.'} Exporting without audio instead requires you to turn audio off explicitly — audio is never dropped silently.`,
      )
    }
    audioCodec = preflight.audioCodec
  }

  /* ---------------- Setup inputs (one per unique asset) ---------------- */
  options.onProgress({ phase: 'prepare', ratio: 0, detail: 'Opening media…' })
  const inputs = new Map<string, Input>()
  const videoSinks = new Map<string, CanvasSink>()
  const audioSinks = new Map<string, AudioBufferSink>()
  let sink: OutputSink | null = null // output sink; aborted on any failure path
  let output: Output | null = null
  try {
    for (const clip of doc.clips) {
      if (!inputs.has(clip.assetId)) {
        const blob = await getAssetBlob(clip.assetId)
        if (!blob) throw new ExportError('A source media file is missing from local storage. Re-import it.')
        const input = new Input({
          formats: [new Mp4InputFormat(), new WebMInputFormat()],
          source: new BlobSource(blob),
        })
        const track = await input.getPrimaryVideoTrack()
        if (!track) throw new ExportError('A timeline clip has no decodable video track.')
        if (!(await track.canDecode().catch(() => false))) {
          throw new ExportError('A timeline clip uses a codec this browser cannot decode.')
        }
        const display = { width: await track.getDisplayWidth(), height: await track.getDisplayHeight() }
        // Downscale at decode time when the source is much larger than output.
        // Only `width` is provided: the sink then derives the height from the
        // source aspect ratio (CanvasSink requires `fit` if BOTH are given).
        const maxSide = Math.max(W, H) * 1.5
        const sinkW = Math.min(display.width, Math.round(maxSide))
        videoSinks.set(clip.assetId, new CanvasSink(track, { width: sinkW }))
        inputs.set(clip.assetId, input)
      }
    }
    if (audioCodec) {
      const assetIds = new Set<string>()
      for (const c of doc.clips) if (!c.muted && c.volume > 0) assetIds.add(c.assetId)
      for (const a of doc.audioClips) if (!a.muted && a.volume > 0) assetIds.add(a.assetId)
      for (const assetId of assetIds) {
        if (audioSinks.has(assetId)) continue
        if (!inputs.has(assetId)) {
          const blob = await getAssetBlob(assetId)
          if (!blob) continue
          // Audio-only assets may live in WAV/OGG/MP3 containers (not MP4/WebM).
          const input = new Input({
            formats: [new Mp4InputFormat(), new WebMInputFormat(), new WaveInputFormat(), new OggInputFormat(), new Mp3InputFormat()],
            source: new BlobSource(blob),
          })
          inputs.set(assetId, input)
        }
        const input = inputs.get(assetId)!
        const audioTrack = await input.getPrimaryAudioTrack()
        if (audioTrack && (await audioTrack.canDecode().catch(() => false))) {
          audioSinks.set(assetId, new AudioBufferSink(audioTrack))
        }
      }
    }

    /* ---------------- Output + targets ---------------- */
    const canvas = new OffscreenCanvas(W, H)
    const ctx = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D | null
    if (!ctx) throw new ExportError('Could not create the rendering canvas.')
    const workCanvas = upscaleFactor === 2 ? new OffscreenCanvas(baseW, baseH) : canvas
    const workCtx = upscaleFactor === 2 ? (workCanvas.getContext('2d') as OffscreenCanvasRenderingContext2D | null) : ctx
    if (!workCtx) throw new ExportError('Could not create the compositing canvas.')

    const format = spec.container === 'mp4' ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat()
    const mime = spec.container === 'mp4' ? 'video/mp4' : 'video/webm'

    // Disk-streamed when a handle was picked; bounded memory otherwise.
    // The in-memory cap is honest (512 MB default), not a fantasy 2 GB.
    if (options.output?.mode === 'disk') {
      if (!options.output.handle) throw new ExportError('Disk export requires a save-file handle (pick a file first).')
      sink = await openDiskSink(options.output.handle, options.onBytes)
    } else {
      sink = openMemorySink(mime, options.output?.maxBufferBytes ?? DEFAULT_MEMORY_CAP, options.onBytes)
    }
    output = new Output({ format, target: sink.target })
    const scaledBitrate = recommendedVideoBitrateBps(W, H, fps, options.quality)
    const canvasSource = new CanvasSource(canvas, {
      codec: spec.video,
      quality: new Quality(options.quality),
      ...(upscaleFactor === 2
        ? {
            onEncoderConfig: (cfg: VideoEncoderConfig) => {
              cfg.bitrate = Math.max(cfg.bitrate ?? 0, scaledBitrate)
            },
          }
        : {}),
    })
    output.addVideoTrack(canvasSource, { frameRate: fps })

    let audioSource: AudioBufferSource | null = null
    if (audioCodec) {
      audioSource = new AudioBufferSource(
        { codec: audioCodec, quality: new Quality(options.audioQuality) },
        { startTimestamp: 0 },
      )
      output.addAudioTrack(audioSource)
    }

    /* ---------------- Watermark regions (optional) ---------------- */
    const wm = project.watermarkDoc
    const wmEnabled = wm && project.kind === 'watermark' && wm.mode === 'video' && wm.authorizedAt != null
    const wmRegions =
      wmEnabled && wm.regions.length > 0 && wm.detectionMode === 'manual'
        ? wm.regions.map((r) => ({ x: r.x, y: r.y, w: r.w, h: r.h, feather: r.feather }))
        : undefined
    let scaledStarMask: { mask: StarAlphaMask; strength: number; finish?: StarFinishMode } | null = null
    if (wmEnabled && options.starMask) {
      const m = options.starMask
      const scaleX = baseW / Math.max(1, doc.width)
      const scaleY = baseH / Math.max(1, doc.height)
      const maskForTarget =
        Math.abs(scaleX - 1) < 0.005 && Math.abs(scaleY - 1) < 0.005
          ? m
          : buildAdjustedStarMask(
              m,
              {
                dx: m.cx * (scaleX - 1),
                dy: m.cy * (scaleY - 1),
                scale: 0.5 * (scaleX + scaleY),
              },
              baseW,
              baseH,
            )
      scaledStarMask = { mask: maskForTarget, strength: options.starStrength ?? 1, finish: options.starFinish }
    }
    const inpaintMethod: InpaintMethod = wm ? wm.method : 'diffusion'
    const temporalPropagator = new TemporalFramePropagator({ windowRadius: 4, sceneCutThreshold: 28 })
    const qaAggregator = new WatermarkQaAggregator()
    let prevCleanedPatch: { data: Uint8ClampedArray; width: number; height: number } | undefined
    let lastUpscaleBackend: string | undefined

    let processRegion:
      | ((c: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, x: number, y: number, w: number, h: number, feather: number, regionIndex: number) => void)
      | undefined
    if (wmRegions) {
      // Scene-cut aware temporal smoothing + closed-area precision silhouette detection (unless full-box toggle is set)
      const prevFills = new Map<number, ImageData>()
      const prevFrameThumbs = new Map<number, Uint8ClampedArray>()
      processRegion = (c, x, y, w, h, feather, regionIndex) => {
        const useFullBox = Boolean(wm?.manualFullBox)
        const curRegion = c.getImageData(x, y, w, h)
        if (!useFullBox) {
          const detected = detectBoundedRoiWatermark(
            { data: curRegion.data, width: w, height: h },
            { x: 0, y: 0, w: 1, h: 1 },
            { markTypeHint: wm?.markTypeHint },
          )
          if (detected.detected && detected.mask) {
            const prevFull = prevFills.get(regionIndex)
            let isCut = false
            if (prevFull && prevFull.width === w && prevFull.height === h) {
              let sad = 0
              for (let i = 0; i < prevFull.data.length; i += 16) {
                sad += Math.abs(prevFull.data[i]! - curRegion.data[i]!)
              }
              isCut = sad / Math.max(1, prevFull.data.length / 16) > 32
            }
            if (isCut) prevFills.delete(regionIndex)
            if (detected.binaryMask && detected.markKind !== 'star-alpha') {
              inpaintMaskedRegion(
                { data: curRegion.data, width: w, height: h },
                0,
                0,
                w,
                h,
                detected.binaryMask,
                inpaintMethod,
              )
              c.putImageData(curRegion, x, y)
            } else {
              c.putImageData(curRegion, x, y)
              applyInpaintToRegion(
                c,
                x + detected.mask.x,
                y + detected.mask.y,
                detected.mask.w,
                detected.mask.h,
                Math.min(feather, 2),
                inpaintMethod,
                wm?.temporalSmoothing && !isCut ? prevFills.get(regionIndex) : undefined,
              )
            }
            if (wm?.temporalSmoothing) {
              prevFills.set(regionIndex, c.getImageData(x, y, w, h))
            }
            return
          }
        }
        // Reset temporal buffer automatically across scene cuts per region (zero cross-region pollution)
        const prevFrameThumb = prevFrameThumbs.get(regionIndex)
        let cutDetected = false
        if (prevFrameThumb && prevFrameThumb.length === curRegion.data.length) {
          let sad = 0
          for (let i = 0; i < prevFrameThumb.length; i += 16) {
            sad += Math.abs(prevFrameThumb[i]! - curRegion.data[i]!)
          }
          cutDetected = sad / Math.max(1, prevFrameThumb.length / 16) > 32
        }
        prevFrameThumbs.set(regionIndex, new Uint8ClampedArray(curRegion.data))
        if (cutDetected) prevFills.delete(regionIndex)
        const prev = prevFills.get(regionIndex)
        applyInpaintToRegion(c, x, y, w, h, feather, inpaintMethod, wm?.temporalSmoothing && !cutDetected ? prev : undefined)
        if (wm?.temporalSmoothing) {
          prevFills.set(regionIndex, c.getImageData(x, y, w, h))
        }
      }
    }

    /* ---------------- Frame-accurate video pass ---------------- */
    throwIfCancelled(options.cancelToken)
    await output.start()
    let framesDone = 0
    const renderDoc: VideoDoc = baseW === doc.width && baseH === doc.height ? doc : { ...doc, width: baseW, height: baseH }

    for (let clipIndex = 0; clipIndex < doc.clips.length; clipIndex++) {
      const clip = doc.clips[clipIndex]!
      const startsAt = clipStart(doc.clips, clipIndex)
      const clipDur = clipDuration(clip)
      const firstFrame = Math.ceil(startsAt * fps - 1e-9)
      const lastFrame = Math.min(frames - 1, Math.ceil((startsAt + clipDur) * fps - 1e-9) - (Math.abs((startsAt + clipDur) * fps - Math.round((startsAt + clipDur) * fps)) < 1e-9 ? 1 : 0))
      const videoSink = videoSinks.get(clip.assetId)
      if (!videoSink) throw new ExportError('Missing decoder for a clip.')

      const sourceTimes: number[] = []
      for (let f = firstFrame; f <= lastFrame; f++) {
        const t = frameTime(f, fps)
        sourceTimes.push(clip.inPoint + (t - startsAt))
      }
      if (sourceTimes.length === 0) continue

      let frameIdx = firstFrame
      let lastClipFrame: FrameSource | null = null
      for await (const wrapped of videoSink.canvasesAtTimestamps(sourceTimes)) {
        throwIfCancelled(options.cancelToken)
        if (wrapped !== null) {
          lastClipFrame = wrapped.canvas as unknown as FrameSource
        }
        const t = frameTime(frameIdx, fps)
        drawVideoFrame(
          workCtx,
          renderDoc,
          t,
          (_c, _sourceTime) => lastClipFrame,
          {
            watermarkRegions: wmRegions,
            processRegion: processRegion as VideoFrameProcessRegion,
            starMask: scaledStarMask
              ? {
                  ...scaledStarMask,
                  presenceGate: true,
                  healDarkMarks: options.healDarkMarks ?? wm?.healDarkMarks ?? true,
                  frameIdx,
                  propagator: temporalPropagator,
                  prevCleaned: prevCleanedPatch,
                  onQaOutcome: (outcome) => qaAggregator.record(outcome),
                }
              : null,
          },
        )
        if (scaledStarMask) {
          const halo = 8
          const hx0 = Math.max(0, scaledStarMask.mask.x - halo)
          const hy0 = Math.max(0, scaledStarMask.mask.y - halo)
          const hx1 = Math.min(baseW, scaledStarMask.mask.x + scaledStarMask.mask.w + halo)
          const hy1 = Math.min(baseH, scaledStarMask.mask.y + scaledStarMask.mask.h + halo)
          if (hx1 > hx0 && hy1 > hy0) {
            const p = workCtx.getImageData(hx0, hy0, hx1 - hx0, hy1 - hy0)
            prevCleanedPatch = { data: new Uint8ClampedArray(p.data), width: p.width, height: p.height }
          }
        }
        if (upscaleFactor === 2 && upscaleMode !== 'off') {
          const rawIn = workCtx.getImageData(0, 0, baseW, baseH)
          const up = await upscaleImageTiled2x(
            { width: baseW, height: baseH, data: rawIn.data },
            { mode: upscaleMode, cancelToken: options.cancelToken },
          )
          lastUpscaleBackend = `${up.backendUsed}/${up.engineLabel}`
          ctx.putImageData(
            new ImageData(up.imageData.data as Uint8ClampedArray<ArrayBuffer>, up.imageData.width, up.imageData.height),
            0,
            0,
          )
        }
        if (options.onPreviewFrame && (frameIdx === firstFrame || frameIdx % 2 === 0 || framesDone === frames - 1)) {
          options.onPreviewFrame(canvas, t, framesDone + 1, frames)
        }
        await canvasSource.add(t, 1 / fps)
        framesDone++
        options.onProgress({
          phase: 'video',
          ratio: framesDone / Math.max(1, frames),
          detail: `Frame ${framesDone}/${frames}${lastUpscaleBackend ? ` · ${lastUpscaleBackend}` : ''}`,
        })
        frameIdx++
      }
    }

    /* ---------------- Audio pass (windowed mixdown) ---------------- */
    if (audioSource && audioCodec) {
      await mixAudioWindows(audioSource, doc, audioSinks, options, duration)
    }

    /* ---------------- Finalize + verify ---------------- */
    options.onProgress({ phase: 'finalize', ratio: 1, detail: 'Writing file…' })
    throwIfCancelled(options.cancelToken) // last checkpoint before commit
    await output.finalize()

    options.onProgress({ phase: 'verify', ratio: 1, detail: 'Verifying output…' })
    if (sink.mode === 'disk') {
      const closed = await sink.finish()
      const file = await closed.handle.getFile()
      const verified = await verifyOutputFile(file, { expectedDuration: duration })
      if (!verified.ok) {
        // The file on disk is bad: do not leave a corrupt file behind.
        await sink.abort()
        throw new ExportError(`Export verification failed: ${verified.reason}. The partial file was not kept.`)
      }
      return {
        blob: null,
        handle: closed.handle,
        mode: 'disk',
        filename: closed.handle.name || 'forgestudio-export',
        bytes: closed.bytes,
        duration,
        frameCount: frames,
        width: W,
        height: H,
        fps,
        videoCodec: spec.video,
        audioCodec,
        watermarkQa: scaledStarMask ? qaAggregator.summary() : undefined,
        upscaleBackend: lastUpscaleBackend,
      }
    }

    const closed = await sink.finish()
    const verified = await verifyOutput(closed.blob, { expectedDuration: duration })
    if (!verified.ok) {
      await sink.abort()
      throw new ExportError(`Export verification failed: ${verified.reason}. The file was not delivered.`)
    }
    return {
      blob: closed.blob,
      handle: null,
      mode: 'memory',
      filename: '',
      bytes: closed.bytes,
      duration,
      frameCount: frames,
      width: W,
      height: H,
      fps,
      videoCodec: spec.video,
      audioCodec,
      watermarkQa: scaledStarMask ? qaAggregator.summary() : undefined,
      upscaleBackend: lastUpscaleBackend,
    }
  } catch (err) {
    // Cancellation and errors must clean up every resource, in order:
    // encoder/muxer cancel first, output sink abort (may remove partial file), then inputs.
    if (output) {
      try {
        await (output as unknown as { cancel?: () => Promise<void> }).cancel?.()
      } catch {
        /* best effort */
      }
    }
    if (sink) {
      try {
        await sink.abort()
      } catch {
        /* best effort */
      }
    }
    for (const input of inputs.values()) {
      try {
        input.dispose?.()
      } catch {
        /* ignore */
      }
    }
    if (err instanceof CancelledError) throw err
    if (err instanceof UserCancelledError) throw err
    if (err instanceof ExportError) throw err
    throw new ExportError(err instanceof Error ? err.message : 'Video export failed unexpectedly.')
  } finally {
    for (const input of inputs.values()) {
      try {
        input.dispose?.()
      } catch {
        /* ignore */
      }
    }
  }
}

/* ------------------------------ Audio mixdown ------------------------------ */

const AUDIO_WINDOW = 10 // seconds

async function renderAudioWindow(
  doc: VideoDoc,
  audioSinks: Map<string, AudioBufferSink>,
  winStart: number,
  winDur: number,
  channels: number,
  sampleRate: number,
): Promise<{ rendered: AudioBuffer; scheduled: boolean }> {
  const offline = new OfflineAudioContext(channels, Math.ceil(winDur * sampleRate), sampleRate)
  let scheduled = false

  let start = 0
  for (const clip of doc.clips) {
    const dur = clipDuration(clip)
    const clipEnd = start + dur
    if (clipEnd <= winStart || start >= winStart + winDur || clip.muted || clip.volume <= 0) {
      start = clipEnd
      continue
    }
    const sink = audioSinks.get(clip.assetId)
    if (sink) {
      const overlapStart = Math.max(clip.inPoint, clip.inPoint + (winStart - start))
      const overlapEnd = Math.min(clip.outPoint, clip.inPoint + (winStart + winDur - start))
      if (overlapEnd > overlapStart) {
        const segment = await decodeAudioSegment(sink, overlapStart, overlapEnd)
        if (segment) {
          scheduleSegment(
            offline,
            segment,
            { volume: clip.volume, fadeIn: clip.fadeIn, fadeOut: clip.fadeOut, muted: clip.muted, clipDur: dur },
            start,
            winStart,
            overlapStart,
            overlapEnd,
            clip.inPoint,
          )
          scheduled = true
        }
      }
    }
    start = clipEnd
  }

  for (const a of doc.audioClips) {
    if (a.muted || a.volume <= 0) continue
    const dur = a.outPoint - a.inPoint
    if (a.offset + dur <= winStart || a.offset >= winStart + winDur) continue
    const sink = audioSinks.get(a.assetId)
    if (!sink) continue
    const overlapStart = Math.max(a.inPoint, a.inPoint + (winStart - a.offset))
    const overlapEnd = Math.min(a.outPoint, a.inPoint + (winStart + winDur - a.offset))
    if (overlapEnd <= overlapStart) continue
    const segment = await decodeAudioSegment(sink, overlapStart, overlapEnd)
    if (segment) {
      scheduleSegment(
        offline,
        segment,
        { volume: a.volume, fadeIn: a.fadeIn, fadeOut: a.fadeOut, muted: a.muted, clipDur: dur },
        a.offset,
        winStart,
        overlapStart,
        overlapEnd,
        a.inPoint,
      )
      scheduled = true
    }
  }

  const rendered = await offline.startRendering()
  return { rendered, scheduled }
}

async function mixAudioWindows(
  audioSource: AudioBufferSource,
  doc: VideoDoc,
  audioSinks: Map<string, AudioBufferSink>,
  options: VideoExportOptions,
  duration: number,
): Promise<void> {
  const sampleRate = 48000
  const channels = 2
  const windows = Math.ceil(duration / AUDIO_WINDOW)
  let hasAnyAudio = false

  // Pass 1 (only when BS.1770 normalization is enabled): stream program loudness O(1) RAM
  let globalGainLin = 1
  if (doc.audioProfile) {
    const meter = new StreamingLoudnessMeter(sampleRate)
    let pass1Scheduled = false
    for (let w = 0; w < windows; w++) {
      throwIfCancelled(options.cancelToken)
      const winStart = w * AUDIO_WINDOW
      const winDur = Math.min(AUDIO_WINDOW, duration - winStart)
      if (winDur <= 0) break
      const { rendered, scheduled } = await renderAudioWindow(doc, audioSinks, winStart, winDur, channels, sampleRate)
      if (scheduled) {
        pass1Scheduled = true
        meter.push(Array.from({ length: rendered.numberOfChannels }, (_, c) => rendered.getChannelData(c)))
      }
    }
    if (pass1Scheduled) {
      const measured = meter.finalize()
      if (Number.isFinite(measured.integratedLufs) && measured.integratedLufs >= -65) {
        const gainDb = clamp(doc.audioProfile.targetLufs - measured.integratedLufs, -24, 24)
        globalGainLin = Math.pow(10, gainDb / 20)
      }
    }
  }

  const limiter = doc.audioProfile
    ? new StreamingTruePeakLimiter(sampleRate, doc.audioProfile.maxTruePeakDbtp)
    : null

  for (let w = 0; w < windows; w++) {
    throwIfCancelled(options.cancelToken)
    const winStart = w * AUDIO_WINDOW
    const winDur = Math.min(AUDIO_WINDOW, duration - winStart)
    if (winDur <= 0) break
    options.onProgress({
      phase: 'audio',
      ratio: w / windows,
      detail: `Mixing audio ${w + 1}/${windows}`,
    })

    const { rendered, scheduled } = await renderAudioWindow(doc, audioSinks, winStart, winDur, channels, sampleRate)
    if (!scheduled) {
      silenceBuffer(rendered)
    } else {
      hasAnyAudio = true
      if (limiter) {
        const chans = Array.from({ length: rendered.numberOfChannels }, (_, c) => new Float32Array(rendered.getChannelData(c)))
        limiter.processWindow(chans, globalGainLin)
        for (let c = 0; c < rendered.numberOfChannels; c++) rendered.getChannelData(c).set(chans[c]!)
      }
    }
    await audioSource.add(rendered)
  }

  if (!hasAnyAudio && doc.clips.length > 0) {
    // All clips muted — the audio track is silent; that is a user choice,
    // not silent dropping.
  }
}

interface GainEnvelope {
  volume: number
  fadeIn: number
  fadeOut: number
  muted: boolean
  clipDur: number
}

async function decodeAudioSegment(
  sink: AudioBufferSink,
  from: number,
  to: number,
): Promise<AudioBuffer | null> {
  const parts: AudioBuffer[] = []
  for await (const wrapped of sink.buffers(from, to)) {
    parts.push(wrapped.buffer)
  }
  if (parts.length === 0) return null
  if (parts.length === 1) return parts[0]!
  const totalLen = parts.reduce((acc, p) => acc + p.length, 0)
  const out = new AudioBuffer({
    length: totalLen,
    numberOfChannels: Math.max(...parts.map((p) => p.numberOfChannels)),
    sampleRate: parts[0]!.sampleRate,
  })
  for (let ch = 0; ch < out.numberOfChannels; ch++) {
    const channel = out.getChannelData(ch)
    let offset = 0
    for (const p of parts) {
      if (ch < p.numberOfChannels) {
        channel.set(p.getChannelData(ch), offset)
      }
      offset += p.length
    }
  }
  return out
}

function scheduleSegment(
  offline: OfflineAudioContext,
  segment: AudioBuffer,
  envelope: GainEnvelope,
  timelineStart: number,
  winStart: number,
  sourceOverlapStart: number,
  sourceOverlapEnd: number,
  clipInPoint: number,
): void {
  const node = offline.createBufferSource()
  node.buffer = segment
  const gain = offline.createGain()
  node.connect(gain).connect(offline.destination)

  const localStartInClip = sourceOverlapStart - clipInPoint // 0-based within clip
  const dur = sourceOverlapEnd - sourceOverlapStart
  const when = timelineStart + localStartInClip - winStart // start time within window

  // Gain envelope across the full clip, including exact fade-in/fade-out inflection boundaries
  gain.gain.setValueAtTime(clipGain(envelope, localStartInClip), Math.max(0, when))
  const localEnd = localStartInClip + dur
  const points = new Set<number>([localEnd])
  if (envelope.fadeIn > localStartInClip && envelope.fadeIn < localEnd) points.add(envelope.fadeIn)
  const fadeOutStart = envelope.clipDur - envelope.fadeOut
  if (fadeOutStart > localStartInClip && fadeOutStart < localEnd) points.add(fadeOutStart)
  const steps = 32
  for (let i = 1; i < steps; i++) {
    points.add(localStartInClip + (dur * i) / steps)
  }
  const sorted = [...points].sort((a, b) => a - b)
  const winLimit = offline.length / offline.sampleRate
  for (const lt of sorted) {
    const t = Math.max(0, when) + (lt - localStartInClip)
    if (t > winLimit) break
    gain.gain.linearRampToValueAtTime(clipGain(envelope, lt), t)
  }
  node.start(Math.max(0, when))
}

function clipGain(e: GainEnvelope, localTime: number): number {
  if (e.muted) return 0
  let g = e.volume
  if (e.fadeIn > 0 && localTime < e.fadeIn) g *= localTime / e.fadeIn
  if (e.fadeOut > 0 && localTime > e.clipDur - e.fadeOut) g *= Math.max(0, (e.clipDur - localTime) / e.fadeOut)
  return g
}

function silenceBuffer(buffer: AudioBuffer): void {
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    buffer.getChannelData(ch).fill(0)
  }
}

