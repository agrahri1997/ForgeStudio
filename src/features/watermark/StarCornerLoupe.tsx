/**
 * Watermark Studio precision UI helpers:
 * - 4× Corner Magnifier Loupe (pixel-nearest Original vs. Cleaned inspection)
 * - Analytical 4-pointed star contour painter & SVG pulse indicator
 * - Synchronized Original vs. Cleaned side-by-side / split video player
 */
import { useEffect, useRef, useState } from 'react'
import type { WatermarkRegion } from '@/engine/projects/schema'
import type { StarAlphaMask } from '@/engine/watermark/star-alpha'
import type { ResidualQaResult } from '@/engine/watermark/temporal-engine'
import { clamp, formatDuration } from '@/shared/utils'
import { Slider, Button } from '@/design-system/components'
import { Play, Pause, Volume2, VolumeX, ZoomIn, ShieldCheck, AlertTriangle } from 'lucide-react'

/** Build normalized perimeter points for an astroid `(|dx|/rx)^exp + (|dy|/ry)^exp = 1`. */
export function buildStarPerimeterPoints(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  exponent: number,
  steps = 72,
): Array<[number, number]> {
  const pts: Array<[number, number]> = []
  const invP = 1 / Math.max(0.25, exponent)
  for (let i = 0; i < steps; i++) {
    const theta = (i / steps) * Math.PI * 2
    const c = Math.cos(theta)
    const s = Math.sin(theta)
    const x = cx + Math.sign(c) * Math.pow(Math.abs(c), invP) * rx
    const y = cy + Math.sign(s) * Math.pow(Math.abs(s), invP) * ry
    pts.push([x, y])
  }
  return pts
}

/** Paint a subtle, exact astroid silhouette around the detected corner sparkle. */
export function drawStarContourOverlay(
  ctx: CanvasRenderingContext2D,
  mask: StarAlphaMask,
  fullW: number,
  fullH: number,
): void {
  const pts = buildStarPerimeterPoints(mask.cx, mask.cy, mask.radius, mask.radius, mask.exponent, 80)
  if (pts.length === 0) return
  ctx.save()
  ctx.beginPath()
  ctx.moveTo(pts[0]![0], pts[0]![1])
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i]![0], pts[i]![1])
  ctx.closePath()
  ctx.fillStyle = 'rgba(228, 124, 85, 0.14)'
  ctx.fill()
  ctx.lineWidth = Math.max(2, fullW / 460)
  ctx.strokeStyle = '#e47c55'
  ctx.stroke()

  // Subtle corner framing ticks (strictly visual reticle, never blurs underlying mark)
  const pad = Math.max(6, Math.round(mask.radius * 0.25))
  const bx = clamp(mask.cx - mask.radius - pad, 0, fullW - 1)
  const by = clamp(mask.cy - mask.radius - pad, 0, fullH - 1)
  const bw = Math.min(fullW - bx, mask.radius * 2 + pad * 2)
  const bh = Math.min(fullH - by, mask.radius * 2 + pad * 2)
  ctx.setLineDash([4, 4])
  ctx.lineWidth = Math.max(1.2, fullW / 700)
  ctx.strokeStyle = 'rgba(228, 124, 85, 0.72)'
  ctx.strokeRect(bx, by, bw, bh)
  ctx.restore()
}

export function StarCornerLoupe({
  cleanSourceBitmap,
  resultCanvasRef,
  starMask,
  regions,
  fullW,
  fullH,
  refreshTick,
  qa,
  onNudge,
}: {
  cleanSourceBitmap: ImageBitmap | null
  resultCanvasRef: React.RefObject<HTMLCanvasElement | null>
  starMask: StarAlphaMask | null
  regions: WatermarkRegion[]
  fullW: number
  fullH: number
  refreshTick: number
  qa?: ResidualQaResult | null
  onNudge?: (dx: number, dy: number) => void
}) {
  const origZoomRef = useRef<HTMLCanvasElement>(null)
  const resZoomRef = useRef<HTMLCanvasElement>(null)
  const [customCenter, setCustomCenter] = useState<{ cx: number; cy: number } | null>(null)

  const box = (() => {
    if (fullW <= 0 || fullH <= 0) return { sx: 0, sy: 0, sw: 64, sh: 64, label: 'Corner 4×' }
    if (customCenter) {
      const span = Math.min(Math.min(fullW, fullH), Math.max(76, Math.round((starMask?.radius ?? 24) * 3.1)))
      const sx = clamp(Math.round(customCenter.cx - span / 2), 0, Math.max(0, fullW - span))
      const sy = clamp(Math.round(customCenter.cy - span / 2), 0, Math.max(0, fullH - span))
      return {
        sx,
        sy,
        sw: Math.min(span, fullW),
        sh: Math.min(span, fullH),
        label: `Custom focus (${Math.round(customCenter.cx)}, ${Math.round(customCenter.cy)})`,
      }
    }
    if (starMask) {
      const span = Math.min(Math.min(fullW, fullH), Math.max(76, Math.round(starMask.radius * 3.1)))
      const sx = clamp(Math.round(starMask.cx - span / 2), 0, Math.max(0, fullW - span))
      const sy = clamp(Math.round(starMask.cy - span / 2), 0, Math.max(0, fullH - span))
      return {
        sx,
        sy,
        sw: Math.min(span, fullW),
        sh: Math.min(span, fullH),
        label: `Detected mark (${Math.round(starMask.cx)}, ${Math.round(starMask.cy)})`,
      }
    }
    const r = regions[0]
    if (r) {
      const rw = Math.max(48, Math.round(r.w * fullW * 1.4))
      const rh = Math.max(48, Math.round(r.h * fullH * 1.4))
      const span = Math.min(Math.min(fullW, fullH), Math.max(rw, rh))
      const rcx = (r.x + r.w / 2) * fullW
      const rcy = (r.y + r.h / 2) * fullH
      const sx = clamp(Math.round(rcx - span / 2), 0, Math.max(0, fullW - span))
      const sy = clamp(Math.round(rcy - span / 2), 0, Math.max(0, fullH - span))
      return { sx, sy, sw: span, sh: span, label: 'Region 1 center' }
    }
    const span = Math.max(64, Math.round(Math.min(fullW, fullH) * 0.16))
    return {
      sx: Math.max(0, fullW - span),
      sy: Math.max(0, fullH - span),
      sw: Math.min(span, fullW),
      sh: Math.min(span, fullH),
      label: 'Bottom-right corner',
    }
  })()

  const handleLoupeClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const fx = (e.clientX - rect.left) / rect.width
    const fy = (e.clientY - rect.top) / rect.height
    setCustomCenter({ cx: box.sx + fx * box.sw, cy: box.sy + fy * box.sh })
  }

  useEffect(() => {
    const oCanvas = origZoomRef.current
    const rCanvas = resZoomRef.current
    const resSrc = resultCanvasRef.current
    if (!oCanvas || !rCanvas || !cleanSourceBitmap || !resSrc || box.sw <= 0 || box.sh <= 0) return

    const outSize = 176
    for (const [dst, src] of [
      [oCanvas, cleanSourceBitmap],
      [rCanvas, resSrc],
    ] as const) {
      dst.width = outSize
      dst.height = outSize
      const ctx = dst.getContext('2d')
      if (!ctx) continue
      ctx.imageSmoothingEnabled = false
      ctx.clearRect(0, 0, outSize, outSize)
      ctx.drawImage(src, box.sx, box.sy, box.sw, box.sh, 0, 0, outSize, outSize)
    }
  }, [cleanSourceBitmap, resultCanvasRef, box.sx, box.sy, box.sw, box.sh, refreshTick])

  const qaBadgeLabel = qa
    ? qa.passed
      ? `Clean · ${qa.score}/100`
      : qa.status === 'ghost'
        ? `Ghost · ${qa.score}/100`
        : qa.status === 'burn-in-risk'
          ? `Burn-in Risk · ${qa.score}/100`
          : `Residual · ${qa.score}/100`
    : null

  return (
    <div
      className="surface-bar flex shrink-0 flex-col gap-2 border-t px-3 py-2.5"
      aria-label="4× Corner magnifier loupe"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-fg inline-flex items-center gap-1.5 text-xs font-medium">
            <ZoomIn size={13} aria-hidden style={{ color: 'var(--accent)' }} />
            4× Corner Loupe — <span style={{ color: 'var(--muted-foreground)' }}>{box.label}</span>
          </span>
          {qa && qaBadgeLabel ? (
            <span
              data-testid="loupe-qa-badge"
              className={`badge inline-flex items-center gap-1 font-mono text-[11px] font-semibold ${
                qa.passed ? 'status-success' : qa.status === 'burn-in-risk' ? 'status-danger' : 'status-warning'
              }`}
              title={`NCC=${qa.residualNcc} · DarkDrop=${qa.darkUnderflowDrop} · Seam=${qa.sobelSeamScore}`}
            >
              {qa.passed ? <ShieldCheck size={11} aria-hidden /> : <AlertTriangle size={11} aria-hidden />}
              {qaBadgeLabel}
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {customCenter ? (
            <Button variant="ghost" small onClick={() => setCustomCenter(null)}>
              Reset focus
            </Button>
          ) : null}
          {onNudge ? (
            <div className="flex items-center gap-0.5" role="group" aria-label="Sub-pixel nudge">
              <Button variant="outline" small aria-label="Nudge left 0.5px" onClick={() => onNudge(-0.5, 0)}>←</Button>
              <Button variant="outline" small aria-label="Nudge up 0.5px" onClick={() => onNudge(0, -0.5)}>↑</Button>
              <Button variant="outline" small aria-label="Nudge down 0.5px" onClick={() => onNudge(0, 0.5)}>↓</Button>
              <Button variant="outline" small aria-label="Nudge right 0.5px" onClick={() => onNudge(0.5, 0)}>→</Button>
            </div>
          ) : null}
          <span className="text-muted font-mono text-[11px]">
            Crop {box.sw}×{box.sh}px @ ({box.sx}, {box.sy}) · Click to recenter
          </span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <figure className="m-0 flex flex-col items-center gap-1">
          <canvas
            ref={origZoomRef}
            onClick={handleLoupeClick}
            className="h-36 w-36 cursor-crosshair rounded-md border"
            style={{ borderColor: 'var(--border)', imageRendering: 'pixelated' }}
            aria-label="Original 4× corner crop"
          />
          <figcaption className="text-muted text-[11px]">
            Original (4×)
          </figcaption>
        </figure>
        <figure className="m-0 flex flex-col items-center gap-1">
          <canvas
            ref={resZoomRef}
            onClick={handleLoupeClick}
            className="h-36 w-36 cursor-crosshair rounded-md border-2"
            style={{ borderColor: 'var(--accent)', imageRendering: 'pixelated' }}
            aria-label="Cleaned result 4× corner crop"
          />
          <figcaption className="text-fg text-[11px] font-medium">
            Cleaned (4×)
          </figcaption>
        </figure>
      </div>
    </div>
  )
}

export function SyncedVideoComparePlayer({
  origUrl,
  cleanedUrl,
  compareMode,
  splitPct,
  onSplitChange,
  duration,
}: {
  origUrl: string
  cleanedUrl: string
  compareMode: 'split' | 'side-by-side' | 'original' | 'result'
  splitPct: number
  onSplitChange: (pct: number) => void
  duration: number
}) {
  const origRef = useRef<HTMLVideoElement>(null)
  const cleanRef = useRef<HTMLVideoElement>(null)
  const splitBoxRef = useRef<HTMLDivElement>(null)
  const splitDragRef = useRef(false)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(true)
  const [currentTime, setCurrentTime] = useState(0)
  const [videoDuration, setVideoDuration] = useState(duration)

  const syncSeek = (t: number) => {
    const safe = clamp(t, 0, Math.max(0.1, videoDuration))
    setCurrentTime(safe)
    if (origRef.current && Math.abs(origRef.current.currentTime - safe) > 0.04) {
      origRef.current.currentTime = safe
    }
    if (cleanRef.current && Math.abs(cleanRef.current.currentTime - safe) > 0.04) {
      cleanRef.current.currentTime = safe
    }
  }

  const togglePlay = async () => {
    const o = origRef.current
    const c = cleanRef.current
    if (playing) {
      o?.pause()
      c?.pause()
      setPlaying(false)
      return
    }
    if (o && c) {
      if (Math.abs(o.currentTime - c.currentTime) > 0.05) {
        c.currentTime = o.currentTime
      }
      await Promise.allSettled([o.play(), c.play()])
      setPlaying(true)
    } else if (c) {
      await c.play().catch(() => undefined)
      setPlaying(true)
    } else if (o) {
      await o.play().catch(() => undefined)
      setPlaying(true)
    }
  }

  useEffect(() => {
    const master = cleanRef.current ?? origRef.current
    if (!master) return
    const onTime = () => {
      setCurrentTime(master.currentTime)
      const o = origRef.current
      const c = cleanRef.current
      if (o && c && Math.abs(o.currentTime - c.currentTime) > 0.09) {
        o.currentTime = c.currentTime
      }
    }
    const onEnded = () => setPlaying(false)
    const onMeta = () => {
      if (Number.isFinite(master.duration) && master.duration > 0) setVideoDuration(master.duration)
    }
    master.addEventListener('timeupdate', onTime)
    master.addEventListener('ended', onEnded)
    master.addEventListener('loadedmetadata', onMeta)
    return () => {
      master.removeEventListener('timeupdate', onTime)
      master.removeEventListener('ended', onEnded)
      master.removeEventListener('loadedmetadata', onMeta)
    }
  }, [compareMode, origUrl, cleanedUrl])

  return (
    <div className="flex w-full flex-col items-center gap-3">
      {compareMode === 'split' ? (
        <div ref={splitBoxRef} className="relative inline-block max-w-full select-none">
          <video
            ref={cleanRef}
            src={cleanedUrl}
            muted={muted}
            playsInline
            className="border-accent block max-h-[52vh] max-w-full rounded-lg border-2 shadow-lg"
            aria-label="Cleaned video output"
          />
          <video
            ref={origRef}
            src={origUrl}
            muted
            playsInline
            className="absolute inset-0 block h-full w-full rounded-lg border-2 object-contain"
            style={{ borderColor: 'var(--border)', clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
            aria-label="Original source video"
          />
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Synced video split divider"
            className="absolute inset-y-0 z-10 w-0.5 -translate-x-1/2 cursor-ew-resize touch-none"
            style={{ left: `${splitPct}%`, background: 'var(--accent)' }}
            onPointerDown={(e) => {
              e.stopPropagation()
              splitDragRef.current = true
              e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onPointerMove={(e) => {
              if (!splitDragRef.current || !splitBoxRef.current) return
              const rect = splitBoxRef.current.getBoundingClientRect()
              if (rect.width <= 0) return
              onSplitChange(clamp(Math.round(((e.clientX - rect.left) / rect.width) * 100), 0, 100))
            }}
            onPointerUp={() => {
              splitDragRef.current = false
            }}
          />
          <span className="split-badge left-2 shadow-sm">Original</span>
          <span className="split-badge right-2 shadow-sm">Processed</span>
        </div>
      ) : (
        <div className="flex w-full flex-wrap items-center justify-center gap-4">
          {compareMode !== 'result' ? (
            <figure className="m-0 flex min-w-[260px] max-w-[48%] flex-1 flex-col items-center gap-1">
              <video
                ref={origRef}
                src={origUrl}
                muted={compareMode === 'original' ? muted : true}
                playsInline
                className="border-edge max-h-[48vh] w-full rounded-lg border-2 object-contain shadow-lg"
                aria-label="Original source video"
              />
              <figcaption className="text-muted text-xs">
                Original
              </figcaption>
            </figure>
          ) : null}
          {compareMode !== 'original' ? (
            <figure className="m-0 flex min-w-[260px] max-w-[48%] flex-1 flex-col items-center gap-1">
              <video
                ref={cleanRef}
                src={cleanedUrl}
                muted={muted}
                playsInline
                className="border-accent max-h-[48vh] w-full rounded-lg border-2 object-contain shadow-lg"
                aria-label="Processed cleaned video"
              />
              <figcaption className="text-fg text-xs font-medium">
                Processed (Verified)
              </figcaption>
            </figure>
          ) : null}
        </div>
      )}

      {/* Unified synced playback transport */}
      <div
        className="surface-bar flex w-full max-w-2xl items-center gap-2.5 rounded-lg border px-3 py-1.5"
      >
        <Button variant="secondary" small onClick={() => void togglePlay()} aria-label={playing ? 'Pause synced videos' : 'Play synced videos'}>
          {playing ? <Pause size={13} aria-hidden /> : <Play size={13} aria-hidden />}
          {playing ? 'Pause' : 'Play synced'}
        </Button>
        <div className="min-w-0 flex-1">
          <Slider
            value={currentTime}
            min={0}
            max={Math.max(0.1, videoDuration)}
            step={0.05}
            ariaLabel="Synchronized video scrubber"
            onValueChange={syncSeek}
          />
        </div>
        <span className="text-muted shrink-0 font-mono text-[11px] tabular-nums">
          {formatDuration(currentTime)} / {formatDuration(videoDuration)}
        </span>
        <Button variant="ghost" iconOnly small onClick={() => setMuted((m) => !m)} aria-label={muted ? 'Unmute audio' : 'Mute audio'}>
          {muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
        </Button>
      </div>
    </div>
  )
}
