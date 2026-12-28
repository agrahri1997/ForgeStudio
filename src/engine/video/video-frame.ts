/**
 * Video frame compositor — the single renderer used by BOTH live preview
 * and export, guaranteeing preview/export parity by construction.
 */
import type { VideoDoc, VideoClip, Overlay, Caption } from '@/engine/projects/schema'
import { clipAt, clipOpacityAt, activeOverlays, activeCaptions, safeAreas } from './timeline-model'
import { roundRect } from '@/engine/image/render'
import { type StarAlphaMask, type StarFinishMode } from '@/engine/watermark/star-alpha'
import {
  cleanFrameWithHybridPipeline,
  type HybridCleanupOutcome,
  type TemporalFramePropagator,
} from '@/engine/watermark/temporal-engine'
import { evaluateSpringZoomAt } from '@/engine/scene/graph'

export type FrameSource = CanvasImageSource & {
  width: number
  height: number
  videoWidth?: number
  videoHeight?: number
}
export type VideoFrameProcessRegion = (
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  feather: number,
  regionIndex: number,
) => void

export interface DrawFrameOptions {
  /** Show safe-area guides (preview only, never exported). */
  showSafeAreas?: boolean
  /** Watermark cleanup regions to apply (normalized 0..1). */
  watermarkRegions?: { x: number; y: number; w: number; h: number; feather: number }[]
  /** Function that processes a region of the canvas (inpainting). */
  processRegion?: VideoFrameProcessRegion
  /** Precision optical star-mask removal (applied strictly on star patch pixels). */
  starMask?: {
    mask: StarAlphaMask
    strength: number
    finish?: StarFinishMode
    /** Enable Stage 1 per-frame presence gate + dark-underflow guard + Stage 3 residual QA (default true). */
    presenceGate?: boolean
    /** Heal pre-burned negative-polarity dark stars strictly inside silhouette (default true on video). */
    healDarkMarks?: boolean
    frameIdx?: number
    propagator?: TemporalFramePropagator
    prevCleaned?: { data: Uint8ClampedArray; width: number; height: number }
    onQaOutcome?: (outcome: HybridCleanupOutcome) => void
  } | null
  /** Show action/title safe guides label */
  isPreview?: boolean
}

/**
 * Draw the composed video frame at timeline time `t`.
 * `resolveFrame` must return a source frame (canvas/video element) for the
 * given clip at the given SOURCE media time, or null if not yet available.
 */
export function drawVideoFrame(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  doc: VideoDoc,
  t: number,
  resolveFrame: (clip: VideoClip, sourceTime: number) => FrameSource | null,
  opts: DrawFrameOptions = {},
): void {
  const W = doc.width
  const H = doc.height
  ctx.clearRect(0, 0, W, H)
  ctx.fillStyle = doc.background
  ctx.fillRect(0, 0, W, H)

  const at = clipAt(doc.clips, t)
  if (at) {
    const sourceTime = at.clip.inPoint + (t - at.startsAt)
    const frame = resolveFrame(at.clip, sourceTime)
    if (frame) {
      const opacity = clipOpacityAt(at.clip, t - at.startsAt)
      const zoom = evaluateSpringZoomAt(doc.springZoomKeyframes, t)
      ctx.save()
      ctx.globalAlpha = opacity
      if (zoom.scale > 1.0005) {
        const zfx = W * zoom.focusX
        const zfy = H * zoom.focusY
        ctx.translate(zfx, zfy)
        ctx.scale(zoom.scale, zoom.scale)
        ctx.translate(-zfx, -zfy)
      }
      // Transform: center + offset + scale + rotation
      const cx = W / 2 + at.clip.offsetX * W
      const cy = H / 2 + at.clip.offsetY * H
      ctx.translate(cx, cy)
      ctx.rotate((at.clip.rotation * Math.PI) / 180)
      ctx.scale(at.clip.scale, at.clip.scale)
      const fw = frame.videoWidth && frame.videoWidth > 0 ? frame.videoWidth : frame.width
      const fh = frame.videoHeight && frame.videoHeight > 0 ? frame.videoHeight : frame.height
      if (fw > 0 && fh > 0) {
        const dw = W
        const dh = (fh / fw) * W
        ctx.drawImage(frame, -dw / 2, -dh / 2, dw, dh)
      }
      ctx.restore()
    } else if (opts.isPreview) {
      // Frame not ready — show subtle placeholder
      ctx.fillStyle = 'rgba(128,128,128,0.15)'
      ctx.fillRect(0, 0, W, H)
    }
  }

  // Precision 3-stage hybrid optical star-mask removal (zero smear outside silhouette, zero black-star burn-in)
  if (opts.starMask && opts.starMask.mask.w > 0 && opts.starMask.mask.h > 0) {
    const { mask, strength, finish, presenceGate = true, healDarkMarks = true, frameIdx = 0, propagator, prevCleaned, onQaOutcome } = opts.starMask
    const mx0 = Math.max(0, Math.min(W, mask.x))
    const my0 = Math.max(0, Math.min(H, mask.y))
    const mx1 = Math.max(mx0, Math.min(W, mask.x + mask.w))
    const my1 = Math.max(my0, Math.min(H, mask.y + mask.h))
    const mw = mx1 - mx0
    const mh = my1 - my0
    if (mw > 0 && mh > 0) {
      // Extract ROI with an 8px clean context halo so presence gate, ring floor & temporal matching work accurately
      const halo = 8
      const hx0 = Math.max(0, mx0 - halo)
      const hy0 = Math.max(0, my0 - halo)
      const hx1 = Math.min(W, mx1 + halo)
      const hy1 = Math.min(H, my1 + halo)
      const hw = hx1 - hx0
      const hh = hy1 - hy0
      const patch = ctx.getImageData(hx0, hy0, hw, hh)
      let localAlpha = mask.alpha
      if (mw !== mask.w || mh !== mask.h || mx0 !== mask.x || my0 !== mask.y) {
        localAlpha = new Float32Array(mw * mh)
        for (let py = 0; py < mh; py++) {
          const sy = my0 + py - mask.y
          for (let px = 0; px < mw; px++) {
            const sx = mx0 + px - mask.x
            localAlpha[py * mw + px] = mask.alpha[sy * mask.w + sx] ?? 0
          }
        }
      }
      const outcome = cleanFrameWithHybridPipeline(
        { data: patch.data, width: hw, height: hh },
        {
          ...mask,
          x: mx0 - hx0,
          y: my0 - hy0,
          w: mw,
          h: mh,
          cx: mask.cx - hx0,
          cy: mask.cy - hy0,
          alpha: localAlpha,
        },
        {
          strength,
          finish,
          isVideo: presenceGate,
          healDarkMarks,
          frameIdx,
          propagator,
          prevCleaned: prevCleaned && prevCleaned.width === hw && prevCleaned.height === hh ? prevCleaned : undefined,
        },
      )
      onQaOutcome?.(outcome)
      ctx.putImageData(patch, hx0, hy0)
    }
  }

  // Manual watermark cleanup regions (applied before overlays so overlays stay crisp)
  if (opts.watermarkRegions && opts.processRegion) {
    for (let ri = 0; ri < opts.watermarkRegions.length; ri++) {
      const r = opts.watermarkRegions[ri]!
      const x = Math.round(r.x * W)
      const y = Math.round(r.y * H)
      const w = Math.round(r.w * W)
      const h = Math.round(r.h * H)
      if (w > 0 && h > 0) opts.processRegion(ctx, x, y, w, h, r.feather * W, ri)
    }
  }

  // Overlays (titles / callouts)
  for (const o of activeOverlays(doc.overlays, t)) {
    drawOverlay(ctx, o, W, H)
  }

  // Captions (burned in, bottom-centered)
  const caps = activeCaptions(doc.captions, t)
  if (caps.length > 0) {
    drawCaption(ctx, caps[caps.length - 1]!, W, H)
  }

  // Safe-area guides (preview only)
  if (opts.showSafeAreas) {
    const areas = safeAreas()
    ctx.save()
    ctx.strokeStyle = 'rgba(224, 138, 107, 0.9)'
    ctx.setLineDash([8, 6])
    ctx.lineWidth = 2
    strokeFracRect(ctx, areas.title, W, H)
    strokeFracRect(ctx, areas.action, W, H)
    ctx.setLineDash([])
    ctx.fillStyle = 'rgba(224, 138, 107, 0.9)'
    ctx.font = '12px ui-sans-serif, system-ui, sans-serif'
    ctx.textBaseline = 'bottom'
    ctx.textAlign = 'left'
    ctx.fillText('title safe', areas.title.x * W + 4, areas.title.y * H + 14)
    ctx.fillText('action safe', areas.action.x * W + 4, areas.action.y * H + 14)
    ctx.restore()
  }
}

function strokeFracRect(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, r: { x: number; y: number; w: number; h: number }, W: number, H: number): void {
  ctx.strokeRect(r.x * W, r.y * H, r.w * W, r.h * H)
}

function drawOverlay(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, o: Overlay, W: number, H: number): void {
  const x = o.x * W
  const fontSize = o.fontSize
  ctx.save()
  ctx.font = `${o.bold ? '700' : '500'} ${fontSize}px ui-sans-serif, system-ui, sans-serif`
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  const maxW = o.maxWidth * W
  const words = o.text.split(/\s+/)
  const lines: string[] = []
  let current = ''
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word
    if (ctx.measureText(candidate).width <= maxW || !current) current = candidate
    else {
      lines.push(current)
      current = word
    }
  }
  if (current) lines.push(current)
  const lineH = fontSize * 1.25
  const widest = Math.max(1, ...lines.map((l) => ctx.measureText(l).width))
  const padX = fontSize * 0.5
  const padY = fontSize * 0.3
  let drawX = x
  if (o.align === 'center') drawX = x - widest / 2
  else if (o.align === 'right') drawX = x - widest
  // Vertical position is a fraction of canvas HEIGHT (not width — placement
  // must not depend on the aspect ratio).
  const y = o.y * H
  if (o.background) {
    ctx.fillStyle = o.background
    roundRect(ctx, drawX - padX, y - padY, widest + padX * 2, lines.length * lineH + padY * 2, 8)
    ctx.fill()
  }
  ctx.fillStyle = o.color
  lines.forEach((line, i) => {
    let lx = drawX
    if (o.align === 'center') lx = x - ctx.measureText(line).width / 2
    else if (o.align === 'right') lx = x - ctx.measureText(line).width
    ctx.fillText(line, lx, y + i * lineH + lineH / 2 - padY)
  })
  ctx.restore()
}

function drawCaption(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, c: Caption, W: number, H: number): void {
  const fontSize = Math.round(H * 0.045)
  ctx.save()
  ctx.font = `700 ${fontSize}px ui-sans-serif, system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const maxW = W * 0.8
  const words = c.text.split(/\s+/)
  const lines: string[] = []
  let current = ''
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word
    if (ctx.measureText(candidate).width <= maxW || !current) current = candidate
    else {
      lines.push(current)
      current = word
    }
  }
  if (current) lines.push(current)
  const lineH = fontSize * 1.3
  const blockH = lines.length * lineH
  const bottom = H - H * 0.06
  const top = bottom - blockH
  lines.forEach((line, i) => {
    const y = top + i * lineH + lineH / 2
    ctx.lineWidth = fontSize * 0.14
    ctx.strokeStyle = 'rgba(0,0,0,0.85)'
    ctx.lineJoin = 'round'
    ctx.strokeText(line, W / 2, y)
    ctx.fillStyle = '#ffffff'
    ctx.fillText(line, W / 2, y)
  })
  ctx.restore()
}

/** Estimate the frame's letterboxed content rect (for fit-to-canvas previews). */
export function contentRect(doc: VideoDoc): { x: number; y: number; w: number; h: number } {
  return { x: 0, y: 0, w: doc.width, h: doc.height }
}

export function previewScale(doc: VideoDoc, viewportW: number, viewportH: number): number {
  return Math.min(viewportW / doc.width, viewportH / doc.height)
}
