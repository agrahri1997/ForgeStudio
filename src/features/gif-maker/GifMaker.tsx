/**
 * GIF Maker — build animated GIFs from imported images or video frames.
 * Frames stream one at a time to the encoder worker (bounded memory),
 * with hard limits on size/duration/frames and verified output.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useProjectStore } from '@/app/project-store'
import { useAppStore } from '@/app/app-store'
import { ensureStudioProject } from '@/app/ensure-project'
import type { GifDoc } from '@/engine/projects/schema'
import { GifEncoderClient, planGif, GIF_LIMITS } from '@/engine/gif/encode'
import { getAssetBlob } from '@/engine/projects/io'
import { getSourceBitmap } from '@/engine/media/bitmap-cache'
import { useImportFiles } from '@/features/import/use-import'
import { verifyOutput } from '@/engine/video/verify'
import { formatBytes, downloadBlob, safeFilename, baseName, CancelledError } from '@/shared/utils'
import { Button, Slider, Switch, Field, Dialog, Progress, Select, ConfirmDialog, ForgeSocialCallout, MobileBottomSheet } from '@/design-system/components'
import {
  Film,
  Download,
  Trash2,
  ArrowLeft,
  ArrowRight,
  Video,
  Image as ImageIcon,
  Sparkles,
  Repeat,
  Timer,
  SlidersHorizontal,
} from 'lucide-react'

const GIF_SIZES = [
  { value: '480x270', label: '480×270 — README inline', w: 480, h: 270 },
  { value: '640x360', label: '640×360 — docs', w: 640, h: 360 },
  { value: '480x480', label: '480×480 — square', w: 480, h: 480 },
  { value: '320x180', label: '320×180 — tiny', w: 320, h: 180 },
]

export function GifMaker() {
  const project = useProjectStore((s) => s.project)
  const mutate = useProjectStore((s) => s.mutate)
  const toast = useAppStore((s) => s.toast)
  const { importFiles, importAndToast, importing } = useImportFiles()

  const [selectedFrame, setSelectedFrame] = useState<number | null>(null)
  const [frameRate, setFrameRate] = useState(10)
  const [exportOpen, setExportOpen] = useState(false)
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false)
  const [thumbUrls, setThumbUrls] = useState<Map<string, string>>(new Map())
  const imageInputRef = useRef<HTMLInputElement>(null)
  const videoInputRef = useRef<HTMLInputElement>(null)

  const activeProject = project?.kind === 'gif' ? project : null
  const doc = activeProject?.gifDoc ?? null

  /* ------------------------------ Doc helpers ------------------------------ */
  const editDoc = useCallback(
    (fn: (d: GifDoc) => void, label: string) => {
      mutate(
        (draft) => {
          if (!draft.gifDoc) return
          fn(draft.gifDoc)
        },
        { label },
      )
    },
    [mutate],
  )

  /* --------------------------- Thumbnail rendering -------------------------- */
  useEffect(() => {
    let cancelled = false
    const urls = new Map<string, string>()
    const load = async () => {
      if (!doc) return
      const seen = new Set<string>()
      for (const f of doc.frames) {
        if (seen.has(f.assetId)) continue
        seen.add(f.assetId)
        const bmp = await getSourceBitmap(f.assetId)
        if (!bmp || cancelled) continue
        const canvas = document.createElement('canvas')
        const scale = 96 / Math.max(bmp.width, bmp.height)
        canvas.width = Math.max(1, Math.round(bmp.width * scale))
        canvas.height = Math.max(1, Math.round(bmp.height * scale))
        canvas.getContext('2d')?.drawImage(bmp, 0, 0, canvas.width, canvas.height)
        urls.set(f.assetId, canvas.toDataURL('image/png'))
      }
      if (!cancelled) setThumbUrls(urls)
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [doc])

  /* ------------------------------- Importing ------------------------------- */
  const onImportImages = useCallback(
    async (files: File[]) => {
      const current = useProjectStore.getState().project
      if (!current || current.kind !== 'gif') {
        await ensureStudioProject('gif')
      }
      const summary = await importAndToast(files)
      const added = summary.imported.filter((a) => a.kind === 'image')
      if (added.length > 0) {
        const store = useProjectStore.getState()
        const kind = store.project?.kind
        if (kind === 'gif' && !store.project?.gifDoc) {
          // First import creates the GIF document (schema needs >=1 frame).
          mutate(
            (d) => {
              d.gifDoc = { frames: [], width: 640, height: 360, loop: true }
            },
            { label: 'Create GIF document' },
          )
        }
        const ready = useProjectStore.getState().project?.gifDoc
        if (ready) {
          editDoc(
            (d) => {
              for (const a of added) {
                if (d.frames.length >= GIF_LIMITS.maxFrames) break
                if (!d.frames.some((f) => f.assetId === a.id)) d.frames.push({ assetId: a.id, durationMs: 100 })
              }
            },
            'Add frames',
          )
        }
      }
    },
    [importAndToast, editDoc, mutate],
  )

  /* ---------------------- Extract frames from a video ---------------------- */
  const extractFrames = useCallback(
    async (file: File) => {
      const current = useProjectStore.getState().project
      if (!current || current.kind !== 'gif') {
        await ensureStudioProject('gif')
      }
      const summary = await importAndToast([file], { registerToProject: false })
      const videoAsset = summary.imported.find((a) => a.kind === 'video' && a.duration)
      if (!videoAsset) {
        toast('error', 'Could not use that video for frame extraction.')
        return
      }
      const blob = (await getAssetBlob(videoAsset.id)) ?? file
      const objUrl = URL.createObjectURL(blob)
      const el = document.createElement('video')
      el.src = objUrl
      el.muted = true
      try {
        await new Promise<void>((resolve) => {
          el.onloadeddata = () => resolve()
          el.onerror = () => resolve()
          setTimeout(() => resolve(), 6000)
        })
        if (el.readyState < 2 || !Number.isFinite(el.duration) || el.duration <= 0) {
          toast('error', 'Could not decode that video for frame extraction.')
          return
        }
        const existingFramesCount = useProjectStore.getState().project?.gifDoc?.frames.length ?? 0
        const duration = Math.min(el.duration, GIF_LIMITS.maxDurationMs / 1000)
        const count = Math.min(Math.round(duration * frameRate), GIF_LIMITS.maxFrames - existingFramesCount)
        if (count <= 0) {
          toast('warning', 'No room for more frames in this GIF.')
          return
        }
        const canvas = document.createElement('canvas')
        const scale = Math.min(1, GIF_LIMITS.maxSide / Math.max(el.videoWidth, el.videoHeight))
        canvas.width = Math.max(16, Math.round(el.videoWidth * scale))
        canvas.height = Math.max(16, Math.round(el.videoHeight * scale))
        const ctx = canvas.getContext('2d')
        if (!ctx) return
        const stepMs = Math.round(1000 / frameRate)
        const imported: { assetId: string; durationMs: number }[] = []
        for (let i = 0; i < count; i++) {
          const t = Math.min(el.duration - 0.01, (i * stepMs) / 1000)
          await new Promise<void>((resolve) => {
            const onSeek = () => {
              el.removeEventListener('seeked', onSeek)
              resolve()
            }
            el.addEventListener('seeked', onSeek)
            el.currentTime = t
            setTimeout(() => {
              el.removeEventListener('seeked', onSeek)
              resolve()
            }, 300)
          })
          ctx.drawImage(el, 0, 0, canvas.width, canvas.height)
          const pngBlob = await new Promise<Blob | null>((res) => canvas.toBlob((b) => res(b), 'image/png'))
          if (!pngBlob) continue
          const frameFile = new File([pngBlob], `${baseName(file.name)}-frame-${String(i).padStart(3, '0')}.png`, { type: 'image/png' })
          const res = await importFiles([frameFile], { registerToProject: false })
          const frameAsset = res.imported[0]
          if (frameAsset) imported.push({ assetId: frameAsset.id, durationMs: stepMs })
        }
        if (imported.length > 0) {
          mutate(
            (draft) => {
              if (!draft.gifDoc) {
                draft.gifDoc = { frames: [], width: 640, height: 360, loop: true }
              }
              for (const f of imported) {
                if (draft.gifDoc.frames.length >= GIF_LIMITS.maxFrames) break
                draft.gifDoc.frames.push(f)
              }
            },
            { label: 'Extract video frames' },
          )
          toast('success', `Extracted ${imported.length} frames at ${frameRate} fps.`)
        }
      } finally {
        el.pause()
        el.removeAttribute('src')
        el.load()
        URL.revokeObjectURL(objUrl)
      }
    },
    [importAndToast, importFiles, frameRate, mutate, toast],
  )

  /* ------------------------------ Frame edits ------------------------------ */
  const moveFrame = useCallback(
    (index: number, dir: -1 | 1) => {
      const to = index + dir
      editDoc(
        (d) => {
          if (to < 0 || to >= d.frames.length) return
          const f = d.frames[index]
          if (!f) return
          d.frames[index] = d.frames[to]!
          d.frames[to] = f
        },
        'Reorder frames',
      )
    },
    [editDoc],
  )

  const removeFrame = useCallback(
    (index: number) => {
      editDoc(
        (d) => {
          if (d.frames.length <= 1) return
          d.frames.splice(index, 1)
        },
        'Remove frame',
      )
      setSelectedFrame(null)
    },
    [editDoc],
  )

  const totalDurationMs = useMemo(() => (doc ? doc.frames.reduce((acc, f) => acc + f.durationMs, 0) : 0), [doc])
  const plan = useMemo(() => {
    if (!doc || doc.frames.length === 0) return null
    try {
      return planGif(doc.frames.map((f) => ({ delayMs: f.durationMs })), doc.width, doc.height)
    } catch (err) {
      return { error: err instanceof Error ? err.message : 'GIF exceeds limits' } as { error: string }
    }
  }, [doc])

  const hiddenInputs = (
    <>
      <input
        ref={imageInputRef}
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          e.target.value = ''
          if (files.length > 0) void onImportImages(files)
        }}
      />
      <input
        ref={videoInputRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void extractFrames(file)
        }}
      />
    </>
  )

  const handleDrop = (files: File[]) => {
    const imgs = files.filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(f.name))
    const vids = files.filter((f) => f.type.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(f.name))
    if (imgs.length > 0) void onImportImages(imgs)
    if (vids[0]) void extractFrames(vids[0])
  }

  const settingsBody = doc ? (
    <>
      <p className="section-title mb-2">GIF settings</p>
      <Field label={`Frame rate ${frameRate} fps (for extraction)`}>
        <Slider value={frameRate} min={2} max={24} step={1} ariaLabel="Frame rate" onValueChange={setFrameRate} />
      </Field>
      <Field label="Size">
        <Select
          value={`${doc.width}x${doc.height}`}
          onValueChange={(v) => {
            const preset = GIF_SIZES.find((g) => g.value === v)
            if (preset) editDoc((d) => { d.width = preset.w; d.height = preset.h }, 'Set GIF size')
          }}
          options={GIF_SIZES.map((g) => ({ value: g.value, label: g.label }))}
          ariaLabel="GIF size"
        />
      </Field>
      {selectedFrame !== null && doc.frames[selectedFrame] ? (
        <div className="mt-3">
          <p className="section-title mb-2">Frame #{selectedFrame + 1}</p>
          <Field label={`Duration ${doc.frames[selectedFrame]!.durationMs}ms`}>
            <Slider
              value={doc.frames[selectedFrame]!.durationMs}
              min={20}
              max={2000}
              step={20}
              ariaLabel="Frame duration"
              onValueChange={(v) =>
                editDoc((d) => {
                  const f = d.frames[selectedFrame!]
                  if (f) f.durationMs = v
                }, 'Frame duration')
              }
            />
          </Field>
        </div>
      ) : (
        <p className="hint mt-3">Select a frame in the strip to change duration or reorder.</p>
      )}
      <div className="mt-4">
        <p className="section-title mb-2">Limits</p>
        <ul className="flex list-none flex-col gap-1 text-xs" style={{ color: 'var(--muted-foreground)', padding: 0, margin: 0 }}>
          <li>· Max {GIF_LIMITS.maxFrames} frames, {GIF_LIMITS.maxSide}px, {GIF_LIMITS.maxDurationMs / 1000}s</li>
          <li>· Streamed in worker · verified before delivery</li>
        </ul>
      </div>
    </>
  ) : null

  if (!activeProject || !doc) {
    return (
      <div
        className="flex min-h-0 flex-1 items-center justify-center p-6"
        style={{ background: 'var(--canvas-void)' }}
        onDragOver={(e) => {
          if (e.dataTransfer?.types?.includes('Files')) e.preventDefault()
        }}
        onDrop={(e) => {
          const files = Array.from(e.dataTransfer?.files ?? [])
          if (files.length === 0) return
          e.preventDefault()
          handleDrop(files)
        }}
      >
        {hiddenInputs}
        <div className="panel flex w-full max-w-md flex-col items-center gap-3 rounded-xl p-6 text-center shadow-sm sm:p-8">
          <span className="flex h-12 w-12 items-center justify-center rounded-xl" style={{ background: 'var(--accent-soft)', color: 'var(--accent-ink)' }}>
            <Film size={22} aria-hidden />
          </span>
          <p className="text-lg font-semibold" style={{ color: 'var(--heading)' }}>
            Create an <span className="font-serif-italic" style={{ color: 'var(--accent-strong)' }}>animated GIF</span>
          </p>
          <p className="text-xs" style={{ color: 'var(--muted-foreground)' }}>
            Add images or extract frames from a video. Drag and drop works too.
          </p>
          <p className="hint tabular-nums">
            Max {GIF_LIMITS.maxFrames} frames, {GIF_LIMITS.maxSide}px side, {GIF_LIMITS.maxDurationMs / 1000}s.
          </p>
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
            <Button variant="primary" className="min-h-11" disabled={importing} onClick={() => imageInputRef.current?.click()}>
              <ImageIcon size={14} aria-hidden /> Add Images
            </Button>
            <Button variant="outline" className="min-h-11" disabled={importing} onClick={() => videoInputRef.current?.click()}>
              <Video size={14} aria-hidden /> From Video
            </Button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) e.preventDefault()
      }}
      onDrop={(e) => {
        const files = Array.from(e.dataTransfer?.files ?? [])
        if (files.length === 0) return
        e.preventDefault()
        handleDrop(files)
      }}
    >
      {hiddenInputs}
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-1.5 border-b px-3 py-2" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
        <Button variant="outline" small disabled={importing} onClick={() => imageInputRef.current?.click()}>
          <ImageIcon size={14} aria-hidden /> Add Images
        </Button>
        <Button variant="outline" small disabled={importing} onClick={() => videoInputRef.current?.click()}>
          <Video size={14} aria-hidden /> From Video
        </Button>
        <Button variant="outline" small className="lg:hidden" onClick={() => setMobileSheetOpen(true)}>
          <SlidersHorizontal size={14} aria-hidden /> Settings
        </Button>
        <span className="mx-1 hidden h-5 w-px sm:inline-block" style={{ background: 'var(--border)' }} />
        <div className="inspector-row">
          <label className="flex items-center gap-1.5 text-xs" style={{ color: 'var(--muted-foreground)' }}>
            <Timer size={12} aria-hidden /> Loop
          </label>
          <Switch checked={doc.loop} onCheckedChange={(v) => editDoc((d) => void (d.loop = v), 'Toggle loop')} ariaLabel="Loop GIF" />
        </div>
        <div className="ml-auto hidden items-center gap-2 lg:flex">
          {plan && 'error' in plan ? <span className="badge status-danger">{plan.error}</span> : null}
          {plan && !('error' in plan) && plan.warnings.length > 0 ? <span className="badge status-warning">{plan.warnings[0]}</span> : null}
          <Button variant="primary" onClick={() => setExportOpen(true)} disabled={doc.frames.length === 0 || (plan !== null && 'error' in plan)}>
            <Download size={14} aria-hidden /> Export GIF
          </Button>
        </div>
      </div>

      {/* Body */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Frame strip */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {doc.frames.length === 0 ? (
            <div className="empty-state m-6">
              <Film size={22} aria-hidden />
              <p className="text-sm">Add images or extract frames from a video to build an animated GIF.</p>
              <p className="hint">Perfect for README demos: keep it under ~10 s and 640 px wide for smooth playback everywhere.</p>
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4">
              <ol className="grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap sm:gap-3" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {doc.frames.map((f, i) => (
                  <li
                    key={`${f.assetId}-${i}`}
                    role="button"
                    tabIndex={0}
                    aria-pressed={i === selectedFrame}
                    className="panel relative sm:w-28"
                    data-selected={i === selectedFrame}
                    style={{ cursor: 'pointer' }}
                    onClick={() => setSelectedFrame(i === selectedFrame ? null : i)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setSelectedFrame(i === selectedFrame ? null : i)
                      }
                    }}
                  >
                    {thumbUrls.get(f.assetId) ? (
                      <img src={thumbUrls.get(f.assetId)!} alt={`Frame ${i + 1}`} className="h-24 w-full rounded-t-xl object-contain sm:h-20" style={{ background: 'var(--surface-muted)' }} />
                    ) : (
                      <div className="flex h-24 w-full items-center justify-center rounded-t-xl sm:h-20" style={{ background: 'var(--surface-muted)' }}>
                        <ImageIcon size={18} aria-hidden style={{ color: 'var(--muted-foreground)' }} />
                      </div>
                    )}
                    <div className="flex items-center justify-between px-2 py-1.5">
                      <span className="font-mono text-[11px] tabular-nums" style={{ color: i === selectedFrame ? 'var(--accent-ink)' : 'var(--muted-foreground)' }}>
                        #{i + 1} · {f.durationMs}ms
                      </span>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          )}

          {/* Touch-safe Frame Action Bar + Summary */}
          {selectedFrame !== null && doc.frames[selectedFrame] ? (
            <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-t px-3 py-1.5" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
              <span className="mr-1 text-xs font-semibold tabular-nums" style={{ color: 'var(--heading)' }}>
                Frame #{selectedFrame + 1}
              </span>
              <Button
                variant="outline"
                small
                className="min-h-11"
                aria-label="Move frame earlier"
                disabled={selectedFrame <= 0}
                onClick={() => moveFrame(selectedFrame, -1)}
              >
                <ArrowLeft size={14} aria-hidden /> Move Left
              </Button>
              <Button
                variant="outline"
                small
                className="min-h-11"
                aria-label="Move frame later"
                disabled={selectedFrame >= doc.frames.length - 1}
                onClick={() => moveFrame(selectedFrame, 1)}
              >
                <ArrowRight size={14} aria-hidden /> Move Right
              </Button>
              <Button variant="outline" small className="min-h-11 lg:hidden" onClick={() => setMobileSheetOpen(true)}>
                <Timer size={14} aria-hidden /> Duration
              </Button>
              <Button
                variant="danger"
                small
                className="min-h-11"
                aria-label="Remove frame"
                onClick={() => removeFrame(selectedFrame)}
              >
                <Trash2 size={14} aria-hidden /> Delete
              </Button>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-3 border-t px-3 py-2 text-xs tabular-nums" style={{ borderColor: 'var(--border)', background: 'var(--surface)', color: 'var(--muted-foreground)' }}>
            <Repeat size={12} aria-hidden />
            <span>
              {doc.frames.length}/{GIF_LIMITS.maxFrames} frames · {(totalDurationMs / 1000).toFixed(1)}s / {GIF_LIMITS.maxDurationMs / 1000}s · {doc.width}×{doc.height}
            </span>
            {doc.loop ? <span className="badge">loops forever</span> : <span className="badge">plays once</span>}
          </div>

          {/* Sticky Mobile Export GIF CTA (<lg) */}
          <div className="glass-dock shrink-0 border-t p-2.5 lg:hidden" style={{ borderColor: 'var(--border)' }}>
            <Button
              variant="primary"
              className="min-h-12 w-full"
              onClick={() => setExportOpen(true)}
              disabled={doc.frames.length === 0 || (plan !== null && 'error' in plan)}
            >
              <Download size={15} aria-hidden /> Export GIF ({doc.frames.length}f · {(totalDurationMs / 1000).toFixed(1)}s)
            </Button>
          </div>
        </div>

        {/* Desktop Inspector (lg+) */}
        <aside className="hidden w-80 shrink-0 border-l p-3 lg:block" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
          {settingsBody}
        </aside>
      </div>

      <MobileBottomSheet open={mobileSheetOpen} onOpenChange={setMobileSheetOpen} title="GIF & Frame Settings">
        {settingsBody}
      </MobileBottomSheet>

      {exportOpen && doc ? <GifExportDialog project={activeProject} doc={doc} onClose={() => setExportOpen(false)} /> : null}
    </div>
  )
}

/* ============================== Export dialog ============================== */

function GifExportDialog({
  project,
  doc,
  onClose,
}: {
  project: import('@/engine/projects/schema').Project
  doc: GifDoc
  onClose: () => void
}) {
  const toast = useAppStore((s) => s.toast)
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState(0)
  const [phase, setPhase] = useState('')
  const [resultBlob, setResultBlob] = useState<Blob | null>(null)
  const [resultBytes, setResultBytes] = useState(0)
  const [confirmBig, setConfirmBig] = useState(false)
  const clientRef = useRef<GifEncoderClient | null>(null)
  const cancelledRef = useRef(false)

  const resultUrl = useMemo(() => (resultBlob ? URL.createObjectURL(resultBlob) : null), [resultBlob])
  useEffect(() => {
    return () => {
      if (resultUrl) URL.revokeObjectURL(resultUrl)
    }
  }, [resultUrl])

  /* Pre-export estimate (D8): the user gets a clear message BEFORE attempting
   * an export that is likely to be heavy. Same model as planGif. */
  const estimatedBytes = doc.frames.length * doc.width * doc.height * 0.55
  const BIG_CONFIRM = 64 * 1024 * 1024
  const needsConfirm = estimatedBytes > BIG_CONFIRM

  const start = () => {
    if (needsConfirm) setConfirmBig(true)
    else void run()
  }

  const run = async () => {
    cancelledRef.current = false
    setRunning(true)
    setProgress(0)
    setResultBlob(null)
    const client = new GifEncoderClient()
    clientRef.current = client
    try {
      await client.init(doc.width, doc.height, doc.loop)
      for (let i = 0; i < doc.frames.length; i++) {
        if (cancelledRef.current) throw new CancelledError('Cancelled by user')
        const f = doc.frames[i]!
        const bmp = await getSourceBitmap(f.assetId)
        if (cancelledRef.current) throw new CancelledError('Cancelled by user')
        if (!bmp) throw new Error('A frame source is missing from local storage. Re-import it.')
        const canvas = document.createElement('canvas')
        // Letterbox-fit each frame into the GIF canvas (contain).
        const scale = Math.min(doc.width / bmp.width, doc.height / bmp.height)
        const w = Math.max(1, Math.round(bmp.width * scale))
        const h = Math.max(1, Math.round(bmp.height * scale))
        canvas.width = doc.width
        canvas.height = doc.height
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('Could not create the frame canvas.')
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, doc.width, doc.height)
        ctx.drawImage(bmp, Math.round((doc.width - w) / 2), Math.round((doc.height - h) / 2), w, h)
        const img = ctx.getImageData(0, 0, doc.width, doc.height)
        await client.addFrame({ rgba: img.data, width: doc.width, height: doc.height, delayMs: f.durationMs })
        setProgress((i + 1) / doc.frames.length)
        setPhase(`Encoding frame ${i + 1}/${doc.frames.length}`)
      }
      setPhase('Verifying…')
      const bytes = await client.finish()
      const blob = new Blob([bytes as BlobPart], { type: 'image/gif' })
      const verified = await verifyOutput(blob)
      if (!verified.ok) {
        throw new Error(`Verification failed: ${verified.reason ?? 'invalid GIF'}. The file was not delivered.`)
      }
      setResultBlob(blob)
      setResultBytes(blob.size)
      toast('success', 'GIF encoded and verified.', `${formatBytes(blob.size)} · ${doc.frames.length} frames`)
    } catch (err) {
      if (err instanceof CancelledError) toast('info', 'GIF export cancelled.')
      else {
        toast('error', err instanceof Error ? err.message : 'GIF export failed.')
        client.cancel()
      }
    } finally {
      setRunning(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={() => {
        if (!running) onClose()
      }}
      title="Export GIF"
      description="Frames are quantized and encoded in a worker, then the file is re-decoded to verify it."
      footer={
        running ? (
          <>
            <Button
              variant="ghost"
              onClick={() => {
                cancelledRef.current = true
                clientRef.current?.cancel()
              }}
            >
              Cancel
            </Button>
            <Button variant="primary" disabled>
              <Sparkles size={13} aria-hidden /> {phase}
            </Button>
          </>
        ) : resultBlob ? (
          <>
            <Button variant="ghost" onClick={onClose}>
              Close
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                const name = `${safeFilename(baseName(project.name))}.gif`
                downloadBlob(resultBlob, name)
              }}
            >
              <Download size={13} aria-hidden /> Save GIF ({formatBytes(resultBytes)})
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" onClick={start}>
              <Download size={13} aria-hidden /> {needsConfirm ? 'Review size & encode' : 'Start encode'}
            </Button>
          </>
        )
      }
    >
      {running ? (
        <div>
          <Progress value={progress} ariaLabel="GIF encoding progress" />
          <p className="mt-2 text-sm" style={{ color: 'var(--muted-foreground)' }}>
            {phase} — {Math.round(progress * 100)}%
          </p>
        </div>
      ) : resultBlob && resultUrl ? (
        <div className="flex flex-col gap-2">
          <img src={resultUrl} alt="GIF preview" className="max-h-72 self-center rounded-lg" />
          <p className="status-success text-sm">✓ Verified GIF — {doc.frames.length} frames, {doc.width}×{doc.height}, {formatBytes(resultBytes)}.</p>
          <ForgeSocialCallout />
        </div>
      ) : (
        <div className="text-sm" style={{ color: 'var(--muted-foreground)' }}>
          <p>
            {doc.frames.length} frames · {(doc.frames.reduce((a, f) => a + f.durationMs, 0) / 1000).toFixed(1)}s · {doc.width}×{doc.height} ·{' '}
            {doc.loop ? 'looping' : 'plays once'}. Encoding happens on this device.
          </p>
          <p className="mt-1" style={{ color: estimatedBytes > GIF_LIMITS.warnBytes ? 'var(--warning)' : undefined }}>
            Estimated size ~{formatBytes(estimatedBytes)}{estimatedBytes > GIF_LIMITS.warnBytes ? ' — large for a GIF; consider fewer frames or a smaller size.' : ''}
          </p>
        </div>
      )}
      <ConfirmDialog
        open={confirmBig}
        onOpenChange={setConfirmBig}
        title="This GIF is estimated at a large size"
        message={`~${formatBytes(estimatedBytes)} before encoding. Large GIFs load slowly, many platforms reject them, and encoding will use significant memory for a while. Continue anyway?`}
        confirmLabel="Encode anyway"
        onConfirm={() => {
          setConfirmBig(false)
          void run()
        }}
      />
    </Dialog>
  )
}
