import { useEffect, useMemo, useRef, useState } from 'react'
import { useAppStore } from '@/app/app-store'
import type { Project, VideoDoc } from '@/engine/projects/schema'
import { clipAt, VIDEO_ASPECTS, frameCount } from '@/engine/video/timeline-model'
import { drawVideoFrame, type FrameSource } from '@/engine/video/video-frame'
import type { StarAlphaMask, StarFinishMode } from '@/engine/watermark/star-alpha'
import { exportVideo, ExportError, preflightExport, type VideoExportResult, type PreflightResult } from '@/engine/video/export'
import { UPSCALE_OPTIONS, recommendedVideoBitrateBps, type VideoUpscaleMode } from '@/engine/render/video-upscaler'
import { runPreExportQualityGate } from '@/engine/qa/quality-gate'
import { pickSaveFile, supportsDiskExport, UserCancelledError } from '@/engine/video/output'
import { getAssetBlob } from '@/engine/projects/io'
import { ENCODE_TARGETS, type VideoEncodeTarget, type MediaCapabilities } from '@/engine/capabilities'
import { formatDuration, formatBytes, downloadBlob, safeFilename, baseName, CancelledError } from '@/shared/utils'
import { Button, Select, Switch, Field, Dialog, Progress, ForgeSocialCallout } from '@/design-system/components'
import { Download, ShieldCheck, Sparkles } from 'lucide-react'
import type { QualityLevel } from 'mediabunny'
import { getVideoEl, seekVideo } from './preview-media'

export function VideoExportDialog({
  project,
  doc,
  capabilities,
  duration,
  onClose,
  starMask,
  starStrength,
  starFinish,
  onPreviewFrame,
  onCompleted,
  defaultUpscaleMode = 'off',
}: {
  project: Project
  doc: VideoDoc
  capabilities: MediaCapabilities | null
  duration: number
  onClose: () => void
  starMask?: StarAlphaMask | null
  starStrength?: number
  starFinish?: StarFinishMode
  defaultUpscaleMode?: VideoUpscaleMode
  onPreviewFrame?: (canvas: HTMLCanvasElement | OffscreenCanvas, timeSec: number, frameIdx: number, totalFrames: number) => void
  onCompleted?: (result: VideoExportResult, target: VideoEncodeTarget) => void
}) {
  const toast = useAppStore((s) => s.toast)
  const [target, setTarget] = useState<VideoEncodeTarget>('mp4-avc')
  const [quality, setQuality] = useState<QualityLevel>('high')
  const [upscaleMode, setUpscaleMode] = useState<VideoUpscaleMode>(defaultUpscaleMode)
  const [includeAudio, setIncludeAudio] = useState(true)
  const [preset, setPreset] = useState(`${doc.width}x${doc.height}`)
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState(0)
  const [phase, setPhase] = useState('')
  const [bytesSoFar, setBytesSoFar] = useState(0)
  const [result, setResult] = useState<VideoExportResult | null>(null)
  const [savedTo, setSavedTo] = useState('')
  const cancelRef = useRef<{ cancelled: boolean; reason?: string }>({ cancelled: false })
  const canDisk = supportsDiskExport()
  const [diskMode, setDiskMode] = useState(canDisk)

  const presets = useMemo(
    () => [
      { id: `${doc.width}x${doc.height}`, label: `Canvas (${doc.width}×${doc.height})`, w: doc.width, h: doc.height },
      ...VIDEO_ASPECTS.filter((a) => a.w !== doc.width || a.h !== doc.height).map((a) => ({
        id: `${a.w}x${a.h}`,
        label: `${a.label} (${a.w}×${a.h})`,
        w: a.w,
        h: a.h,
      })),
    ],
    [doc.width, doc.height],
  )

  const chosen = presets.find((p) => p.id === preset) ?? presets[0]!
  const outScale = upscaleMode === 'off' ? 1 : 2
  const outW = chosen.w * outScale
  const outH = chosen.h * outScale
  const bitrateMbps = (recommendedVideoBitrateBps(outW, outH, doc.fps, quality) / 1_000_000).toFixed(1)

  const [audioInfo, setAudioInfo] = useState<PreflightResult | null>(null)
  const [qa, setQa] = useState(() => runPreExportQualityGate(doc))

  useEffect(() => {
    if (duration <= 0) return
    let cancelled = false
    const c = document.createElement('canvas')
    c.width = 64
    c.height = 36
    const ctx = c.getContext('2d')
    if (!ctx) return
    void (async () => {
      const savedTimes = new Map<HTMLVideoElement, number>()
      const sampleFrames: Uint8ClampedArray[] = []
      try {
        for (const frac of [0.1, 0.5, 0.9]) {
          if (cancelled) return
          const t = duration * frac
          const at = clipAt(doc.clips, t)
          let source: FrameSource | null = null
          if (at) {
            const el = await getVideoEl(at.clip.assetId)
            if (el) {
              if (!savedTimes.has(el)) savedTimes.set(el, el.currentTime)
              source = await seekVideo(el, at.clip.inPoint + (t - at.startsAt))
            }
          }
          if (cancelled) return
          drawVideoFrame(ctx, { ...doc, width: 64, height: 36 }, t, () => source)
          sampleFrames.push(ctx.getImageData(0, 0, 64, 36).data)
        }
        if (!cancelled) {
          setQa(runPreExportQualityGate(doc, { sampleFrames }))
        }
      } finally {
        for (const [el, prevTime] of savedTimes) {
          void seekVideo(el, prevTime)
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [doc, duration])

  useEffect(() => {
    let alive = true
    void preflightExport({
      target,
      quality,
      width: outW,
      height: outH,
      fps: doc.fps,
      includeAudio,
      audioQuality: 'high',
    }).then((r) => {
      if (alive) setAudioInfo(r)
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chosen recomputes with preset
  }, [target, quality, preset, upscaleMode, includeAudio, doc.fps])

  useEffect(() => {
    if (!capabilities) return
    const best = ENCODE_TARGETS.find((t) => capabilities.videoEncoders[t.id])
    if (best && !capabilities.videoEncoders[target]) {
      const t = window.setTimeout(() => setTarget(best.id), 0)
      return () => window.clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capabilities])

  const run = async () => {
    setRunning(true)
    setProgress(0)
    setResult(null)
    setSavedTo('')
    setBytesSoFar(0)
    cancelRef.current = { cancelled: false }
    try {
      let output: Parameters<typeof exportVideo>[2]['output']
      if (diskMode && canDisk) {
        const mime = target.startsWith('mp4') ? 'video/mp4' : 'video/webm'
        const ext = target.startsWith('mp4') ? 'mp4' : 'webm'
        const suggested = `${safeFilename(baseName(project.name))}-${chosen.w}x${chosen.h}.${ext}`
        try {
          const handle = await pickSaveFile(suggested, mime)
          if (handle) output = { mode: 'disk', handle }
          else {
            toast('info', 'Save-file picker unavailable here — exporting in-browser instead (512 MB cap).')
            output = { mode: 'memory' }
          }
        } catch (err) {
          if (err instanceof UserCancelledError) {
            toast('info', 'Save cancelled — nothing was written.')
            return
          }
          throw err
        }
      }
      const res = await exportVideo(project, (assetId) => getAssetBlob(assetId), {
        target,
        quality,
        width: chosen.w,
        height: chosen.h,
        fps: doc.fps,
        includeAudio,
        audioQuality: 'high',
        starMask,
        starStrength,
        starFinish,
        upscaleMode,
        onPreviewFrame,
        cancelToken: cancelRef.current,
        output,
        onProgress: (p) => {
          setProgress(p.ratio)
          setPhase(p.detail ?? p.phase)
        },
        onBytes: (b) => setBytesSoFar(b),
      })
      setResult(res)
      onCompleted?.(res, target)
      if (res.mode === 'disk' && res.handle) {
        setSavedTo(res.handle.name || 'file')
        toast('success', `Saved to ${res.handle.name || 'file'} and verified.`, 'The file was re-opened after writing; container, tracks and duration were checked.')
      } else {
        toast('success', 'Video exported and verified.', 'Container, tracks and duration were re-checked after encoding.')
      }
    } catch (err) {
      if (err instanceof CancelledError) {
        toast('info', 'Export cancelled. The partial file was discarded.')
      } else {
        toast('error', err instanceof ExportError ? err.message : 'Video export failed unexpectedly.')
      }
    } finally {
      setRunning(false)
    }
  }

  const targetOptions = ENCODE_TARGETS.map((t) => ({
    value: t.id,
    label: t.label + (capabilities && !capabilities.videoEncoders[t.id] ? ' — unavailable' : ''),
    disabled: capabilities ? !capabilities.videoEncoders[t.id] : false,
  }))

  return (
    <Dialog
      open
      onOpenChange={() => {
        if (!running) onClose()
      }}
      title="Export video"
      description="Frames are composited with the same code as the preview, then verified after writing."
      wide
      footer={
        running ? (
          <>
            <Button
              variant="ghost"
              onClick={() => {
                cancelRef.current.cancelled = true
                cancelRef.current.reason = 'Cancelled by user'
              }}
            >
              Cancel
            </Button>
            <Button variant="primary" disabled>
              <Sparkles size={13} aria-hidden /> {phase}
            </Button>
          </>
        ) : result ? (
          <>
            <Button variant="ghost" onClick={onClose}>
              Close
            </Button>
            {result.mode === 'memory' && result.blob ? (
              <Button
                variant="primary"
                onClick={() => {
                  if (!result.blob) return
                  const name =
                    safeFilename(baseName(project.name)) + `-${result.width}x${result.height}.${target.startsWith('mp4') ? 'mp4' : 'webm'}`
                  downloadBlob(result.blob, name)
                }}
              >
                <Download size={13} aria-hidden /> Save file ({formatBytes(result.bytes)})
              </Button>
            ) : (
              <Button variant="primary" onClick={onClose}>
                <Download size={13} aria-hidden /> Done — saved to disk
              </Button>
            )}
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void run()} disabled={!capabilities?.videoEncoders[target]}>
              <Download size={13} aria-hidden /> {diskMode && canDisk ? 'Pick file & export' : 'Start export'}
            </Button>
          </>
        )
      }
    >
      {running ? (
        <div>
          <Progress value={progress} ariaLabel="Export progress" />
          <p className="text-muted mt-2 text-sm">
            {phase} — {Math.round(progress * 100)}%{bytesSoFar > 0 ? ` · ${formatBytes(bytesSoFar)} written` : ''}
          </p>
          <p className="hint mt-1">Cancelling is safe — the partial file is discarded and nothing broken is delivered.</p>
        </div>
      ) : result ? (
        <div className="flex flex-col gap-2 text-sm">
          <p className="status-success font-medium">
            {result.mode === 'disk' ? `✓ Saved as “${savedTo}” and verified.` : '✓ Verified export.'}{' '}
            {result.videoCodec.toUpperCase()} video{result.audioCodec ? ` + ${result.audioCodec.toUpperCase()} audio` : ''},{' '}
            {formatDuration(result.duration)}, {result.frameCount} frames, {result.width}×{result.height}, {formatBytes(result.bytes)}.
          </p>
          {result.watermarkQa ? (
            <p className="hint" data-testid="export-watermark-qa">
              Watermark Residual QA: <strong>{result.watermarkQa.avgScore}/100</strong> ({result.watermarkQa.cleanFrames}/{result.watermarkQa.framesEvaluated} clean · {result.watermarkQa.bypassedFrames} bypassed · {result.watermarkQa.escalatedFrames} escalated · {result.watermarkQa.burnInRiskFrames} burn-in risk)
            </p>
          ) : null}
          {result.upscaleBackend ? (
            <p className="hint">Upscaler backend: <span className="font-mono">{result.upscaleBackend}</span></p>
          ) : null}
          <p className="hint">The file was re-opened and decoded after writing to confirm it is valid.</p>
          <ForgeSocialCallout />
        </div>
      ) : (
        <div>
          <Field label="Format">
            <Select value={target} onValueChange={setTarget} options={targetOptions} ariaLabel="Export format" />
          </Field>
          <p className="hint -mt-2 mb-3">{ENCODE_TARGETS.find((t) => t.id === target)?.description}</p>
          <Field label="Resolution">
            <Select value={preset} onValueChange={setPreset} options={presets.map((p) => ({ value: p.id, label: p.label }))} ariaLabel="Export resolution" />
          </Field>
          <Field label="Local AI / Edge-SR Upscale (No API key · 100% local)">
            <Select<VideoUpscaleMode>
              value={upscaleMode}
              onValueChange={setUpscaleMode}
              ariaLabel="Video upscale mode"
              options={UPSCALE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
            />
          </Field>
          {upscaleMode !== 'off' ? (
            <p className="hint -mt-2 mb-3" data-testid="video-upscale-local-note">
              <strong className="status-success">No API key required</strong> · Runs on your GPU (WebGPU/WGSL with WebGL2/CPU fallback). Output: <strong>{outW}×{outH}</strong> · target ~{bitrateMbps} Mbps. {UPSCALE_OPTIONS.find((o) => o.value === upscaleMode)?.description}
            </p>
          ) : (
            <p className="hint -mt-2 mb-3">
              100% local · No API key required · Uses WebGPU/WGSL with WebGL2/CPU fallback when enabled.
            </p>
          )}
          <Field label="Quality">
            <Select<QualityLevel>
              value={quality}
              onValueChange={(q) => setQuality(q)}
              ariaLabel="Export quality"
              options={[
                { value: 'very-high', label: 'Very high — largest files' },
                { value: 'high', label: 'High — recommended' },
                { value: 'medium', label: 'Medium' },
                { value: 'low', label: 'Low — smallest files' },
              ]}
            />
          </Field>
          <div className="inspector-row">
            <label>Include audio</label>
            <Switch checked={includeAudio} onCheckedChange={setIncludeAudio} ariaLabel="Include audio" />
          </div>
          {includeAudio ? (
            audioInfo?.audioSubstituted && target.startsWith('mp4') ? (
              <p className="mt-1 text-xs" style={{ color: 'var(--warning)' }}>
                Audio: Opus — this browser cannot encode AAC, so the MP4 will carry Opus audio instead. Most modern players
                handle it; if you need maximum player compatibility, choose WebM (Opus) or turn audio off explicitly.
              </p>
            ) : audioInfo && !audioInfo.audioOk ? (
              <p className="status-danger mt-1 text-xs">
                Audio: none available — this browser has no usable audio encoder. Turn audio off explicitly, or the export
                will stop with an error (audio is never dropped silently).
              </p>
            ) : (
              <p className="mt-1 hint">Audio: {audioInfo?.audioCodec?.toUpperCase() ?? '…'} — encoded on this device.</p>
            )
          ) : null}
          {canDisk ? (
            <div className="inspector-row mt-3">
              <label>Save directly to file (disk streaming)</label>
              <Switch checked={diskMode} onCheckedChange={setDiskMode} ariaLabel="Save directly to file" />
            </div>
          ) : (
            <p className="hint mt-3">
              This browser cannot save directly to disk, so the in-browser download is capped at 512 MB — longer or
              higher-resolution exports need a Chromium-based browser for disk streaming.
            </p>
          )}
          <p className="hint mt-2">
            {frameCount(duration, doc.fps)} frames · {formatDuration(duration)}. All encoding happens on this device.
          </p>
          <div
            data-testid="pre-export-qa"
            data-qa-passed={String(qa.passed)}
            className="border-edge mt-2 flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs"
          >
            <ShieldCheck size={14} style={{ color: qa.passed ? 'var(--success)' : 'var(--warning)' }} aria-hidden />
            <span>
              Pre-Export QA: {qa.checks.filter((c) => c.passed).length}/{qa.checks.length} checks passed
              {doc.audioProfile ? ` · Loudness ${doc.audioProfile.targetLufs} LUFS` : ''}
            </span>
          </div>
        </div>
      )}
    </Dialog>
  )
}
