/**
 * Watermark Studio — authorized visible-mark cleanup for images and videos.
 *
 * Authorization gate: the user must confirm they own the rights to the media
 * before any processing (stored in the project doc as authorizedAt).
 * The engine is a deterministic classical reconstruction (inpaint-core.ts) —
 * an ESTIMATE, not an exact reversal; limitations are shown in the UI.
 *
 * This module does NOT remove invisible provenance signals (SynthID, C2PA);
 * see the note in the Info panel — pixel edits cannot clear those.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useProjectStore } from '@/app/project-store'
import { useAppStore } from '@/app/app-store'
import { ensureStudioProject } from '@/app/ensure-project'
import type { WatermarkDoc, WatermarkRegion } from '@/engine/projects/schema'
import { REGION_PRESETS, regionFromPreset, manualRegion, type RegionPreset } from '@/engine/watermark/regions'
import { processImageBatch, inpaintPreview, type BatchResult } from '@/engine/watermark/process'
import { getAssetBlob } from '@/engine/projects/io'
import { getSourceBitmap, decodeVideoPreviewFrame } from '@/engine/media/bitmap-cache'
import { makeClip, totalDuration } from '@/engine/video/timeline-model'
import { VideoExportDialog } from '@/features/video-editor/VideoStudio'
import { useImportFiles } from '@/features/import/use-import'
import type { InpaintMethod } from '@/engine/watermark/types'
import { uid, clamp, formatBytes, downloadBlob, safeFilename, baseName, CancelledError } from '@/shared/utils'
import { Button, Tooltip, Slider, Switch, Field, Dialog, Progress, ConfirmDialog, Select, ForgeSocialCallout } from '@/design-system/components'
import {
  Eraser,
  Upload,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Copy,
  Download,
  Sparkles,
  ScanSearch,
  Info,
  SquareDashedMousePointer,
  Image as ImageIcon,
  Film,
  GripVertical,
} from 'lucide-react'

export function WatermarkStudio() {
  const project = useProjectStore((s) => s.project)
  const mutate = useProjectStore((s) => s.mutate)
  const mutateSilently = useProjectStore((s) => s.mutateSilently)
  const commitSnapshot = useProjectStore((s) => s.commitSnapshot)
  const capabilities = useAppStore((s) => s.capabilities)
  const toast = useAppStore((s) => s.toast)
  const { importAndToast, importing } = useImportFiles()

  const [selectedRegionId, setSelectedRegionId] = useState<string | null>(null)
  const [confirmAuthorize, setConfirmAuthorize] = useState(false)
  const [confirmModeSwitch, setConfirmModeSwitch] = useState<'image' | 'video' | null>(null)
  const [pendingMode, setPendingMode] = useState<'image' | 'video'>('image')
  const [compareMode, setCompareMode] = useState<'split' | 'side-by-side' | 'original' | 'result'>('split')
  const [splitPct, setSplitPct] = useState(50)
  const [videoTime, setVideoTime] = useState(0)
  const [mobileRamDismissed, setMobileRamDismissed] = useState(false)
  const [results, setResults] = useState<BatchResult[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [batchProgress, setBatchProgress] = useState(0)
  const [videoExportOpen, setVideoExportOpen] = useState(false)
  const cancelRef = useRef<{ cancelled: boolean; reason?: string }>({ cancelled: false })
  const importInputRef = useRef<HTMLInputElement>(null)
  const splitFrameRef = useRef<HTMLDivElement>(null)
  const splitDraggingRef = useRef(false)

  const sourceCanvasRef = useRef<HTMLCanvasElement>(null)
  const resultCanvasRef = useRef<HTMLCanvasElement>(null)

  const activeProject = project?.kind === 'watermark' ? project : null
  const doc = activeProject?.watermarkDoc ?? null
  const effectiveMode = doc?.mode ?? pendingMode
  const authorized = doc?.authorizedAt != null

  /* ------------------------- Doc mutation helpers ------------------------- */
  const editDoc = useCallback(
    (fn: (d: WatermarkDoc) => void, label: string) => {
      mutate(
        (draft) => {
          if (!draft.watermarkDoc) return
          fn(draft.watermarkDoc)
        },
        { label },
      )
    },
    [mutate],
  )

  const onImport = useCallback(
    async (files: File[]) => {
      const existing = useProjectStore.getState().project
      if (existing?.kind !== 'watermark') {
        await ensureStudioProject('watermark', { starter: 'watermark-cleanup', name: 'Watermark Studio' })
      }
      const summary = await importAndToast(files)
      const added = summary.imported.filter((a) => a.kind === 'image' || a.kind === 'video')
      if (added.length > 0) {
        const store = useProjectStore.getState()
        const curDoc = store.project?.watermarkDoc
        const targetMode = curDoc && curDoc.assetIds.length > 0 ? curDoc.mode : added[0]!.kind === 'video' ? 'video' : 'image'
        const compatible = added.filter((a) => (targetMode === 'video' ? a.kind === 'video' : a.kind === 'image'))
        if (compatible.length < added.length) {
          toast('warning', `Cannot mix image and video files in the same ${targetMode} Watermark Studio project.`)
        }
        if (compatible.length === 0) return
        setPendingMode(targetMode)
        if (!curDoc || curDoc.assetIds.length === 0) setVideoTime(0)

        mutate(
          (d) => {
            if (!d.watermarkDoc) {
              d.watermarkDoc = {
                mode: targetMode,
                assetIds: [],
                regions: [],
                method: 'diffusion',
                temporalSmoothing: true,
                authorizedAt: null,
              }
            }
            for (const a of compatible) {
              if (!d.watermarkDoc.assetIds.includes(a.id)) d.watermarkDoc.assetIds.push(a.id)
            }
            if (targetMode === 'video') {
              const firstVid = compatible[0]!
              if (!d.videoDoc) {
                d.videoDoc = {
                  clips: [makeClip(firstVid.id, firstVid.duration ?? 5)],
                  audioClips: [],
                  overlays: [],
                  captions: [],
                  width: firstVid.width ?? 1280,
                  height: firstVid.height ?? 720,
                  fps: 30,
                  background: '#000000',
                }
              } else if (d.videoDoc.clips.length === 0) {
                d.videoDoc.clips.push(makeClip(firstVid.id, firstVid.duration ?? 5))
                if (firstVid.width && firstVid.height) {
                  d.videoDoc.width = firstVid.width
                  d.videoDoc.height = firstVid.height
                }
              }
            }
          },
          { label: 'Add watermark media' },
        )
      }
    },
    [importAndToast, mutate, toast],
  )

  /* --------------------------- Region manipulation -------------------------- */
  const addPreset = useCallback(
    async (presetId: RegionPreset['id']) => {
      if (!doc || doc.assetIds.length === 0) return
      if (useProjectStore.getState().project?.kind !== 'watermark') {
        await ensureStudioProject('watermark', { starter: 'watermark-cleanup', name: 'Watermark Studio' })
      }
      const preset = REGION_PRESETS.find((p) => p.id === presetId)
      if (!preset) return
      const region = regionFromPreset(preset)
      editDoc(
        (d) => {
          if (d.regions.length >= 16) return
          d.regions.push(region)
        },
        'Add preset region',
      )
      setSelectedRegionId(region.id)
    },
    [doc, editDoc],
  )

  const addManual = useCallback(() => {
    const region = manualRegion()
    editDoc(
      (d) => {
        if (d.regions.length >= 16) return
        d.regions.push(region)
      },
      'Add manual region',
    )
    setSelectedRegionId(region.id)
  }, [editDoc])

  const updateRegion = useCallback(
    (id: string, patch: Partial<WatermarkRegion>, label = 'Adjust region') => {
      editDoc(
        (d) => {
          const r = d.regions.find((x) => x.id === id)
          if (!r) return
          Object.assign(r, patch)
        },
        label,
      )
    },
    [editDoc],
  )

  const removeRegion = useCallback(
    (id: string) => {
      editDoc(
        (d) => {
          d.regions = d.regions.filter((x) => x.id !== id)
        },
        'Remove region',
      )
      if (selectedRegionId === id) setSelectedRegionId(null)
    },
    [editDoc, selectedRegionId],
  )

  const duplicateRegion = useCallback(
    (id: string) => {
      editDoc(
        (d) => {
          if (d.regions.length >= 16) return
          const r = d.regions.find((x) => x.id === id)
          if (!r) return
          d.regions.push({ ...r, id: uid('wm'), x: clamp(r.x + 0.03, 0, 1 - r.w), y: clamp(r.y + 0.03, 0, 1 - r.h), preset: 'manual' })
        },
        'Duplicate region',
      )
    },
    [editDoc],
  )

  /* ------------------------------ Rendering ------------------------------- */
  const firstAssetId = doc?.assetIds[0] ?? null
  const firstAsset = activeProject?.assets.find((a) => a.id === firstAssetId)
  const [loadedMedia, setLoadedMedia] = useState<{ assetId: string; bitmap: ImageBitmap | null }>({
    assetId: '',
    bitmap: null,
  })
  const sourceBitmap = firstAssetId && loadedMedia.assetId === firstAssetId ? loadedMedia.bitmap : null
  const ownedBitmapRef = useRef<ImageBitmap | null>(null)

  useEffect(() => {
    return () => {
      if (ownedBitmapRef.current) {
        ownedBitmapRef.current.close()
        ownedBitmapRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    if (!firstAssetId) {
      if (ownedBitmapRef.current) {
        ownedBitmapRef.current.close()
        ownedBitmapRef.current = null
      }
      return
    }
    if (firstAsset?.kind === 'video') {
      const targetSec = videoTime > 0 ? videoTime : 0.05
      const timer = window.setTimeout(
        () => {
          void getAssetBlob(firstAssetId).then(async (blob) => {
            if (!blob || cancelled) {
              if (!cancelled) setLoadedMedia({ assetId: firstAssetId, bitmap: null })
              return
            }
            try {
              const decoded = await decodeVideoPreviewFrame(blob, targetSec)
              if (cancelled) {
                decoded.bitmap.close()
                return
              }
              if (ownedBitmapRef.current) ownedBitmapRef.current.close()
              ownedBitmapRef.current = decoded.bitmap
              setLoadedMedia({ assetId: firstAssetId, bitmap: decoded.bitmap })
            } catch {
              if (!cancelled) setLoadedMedia({ assetId: firstAssetId, bitmap: null })
            }
          })
        },
        videoTime === 0 ? 0 : 60,
      )
      return () => {
        cancelled = true
        window.clearTimeout(timer)
      }
    } else {
      if (ownedBitmapRef.current) {
        ownedBitmapRef.current.close()
        ownedBitmapRef.current = null
      }
      void getSourceBitmap(firstAssetId).then((bmp) => {
        if (!cancelled) setLoadedMedia({ assetId: firstAssetId, bitmap: bmp ?? null })
      })
      return () => {
        cancelled = true
      }
    }
  }, [firstAssetId, firstAsset?.kind, videoTime])

  /** Draw the original plus region overlays (mask editor view). */
  useEffect(() => {
    const canvas = sourceCanvasRef.current
    if (!canvas || !sourceBitmap) return
    canvas.width = sourceBitmap.width
    canvas.height = sourceBitmap.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(sourceBitmap, 0, 0)
    if (doc) {
      for (const r of doc.regions) {
        const x = r.x * canvas.width
        const y = r.y * canvas.height
        const w = r.w * canvas.width
        const h = r.h * canvas.height
        ctx.save()
        ctx.fillStyle = 'rgba(201, 111, 79, 0.25)'
        ctx.fillRect(x, y, w, h)
        ctx.strokeStyle = r.id === selectedRegionId ? '#c96f4f' : 'rgba(201, 111, 79, 0.8)'
        ctx.lineWidth = Math.max(2, canvas.width / 500)
        if (r.id === selectedRegionId) ctx.setLineDash([8, 4])
        ctx.strokeRect(x, y, w, h)
        // Corner resize handle indicator
        ctx.setLineDash([])
        const handleSize = Math.max(8, Math.round(canvas.width / 90))
        ctx.fillStyle = '#ffffff'
        ctx.strokeStyle = '#c96f4f'
        ctx.lineWidth = Math.max(1.5, canvas.width / 600)
        ctx.fillRect(x + w - handleSize / 2, y + h - handleSize / 2, handleSize, handleSize)
        ctx.strokeRect(x + w - handleSize / 2, y + h - handleSize / 2, handleSize, handleSize)
        ctx.restore()
      }
    }
  }, [sourceBitmap, doc, selectedRegionId, compareMode])

  /** Live result preview: inpainted off the UI thread when > 2 MP. Stale runs discarded via cancel token. */
  useEffect(() => {
    const canvas = resultCanvasRef.current
    if (!canvas || !sourceBitmap || !doc) return
    canvas.width = sourceBitmap.width
    canvas.height = sourceBitmap.height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return
    ctx.drawImage(sourceBitmap, 0, 0)
    if (doc.regions.length === 0) return
    const previewCancel = { cancelled: false, reason: 'Superseded by newer preview render' }
    void inpaintPreview(ctx, canvas.width, canvas.height, doc.regions, doc.method, previewCancel).catch(() => undefined)
    return () => {
      previewCancel.cancelled = true
    }
  }, [sourceBitmap, doc, compareMode])

  /* ------------------------- Drag region on canvas ------------------------- */
  const dragRef = useRef<{
    id: string
    mode: 'move' | 'resize'
    startX: number
    startY: number
    orig: WatermarkRegion
    beforeSnapshot: typeof project
    moved: boolean
  } | null>(null)

  const canvasPos = (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const canvas = e.currentTarget
    const rect = canvas.getBoundingClientRect()
    return {
      x: clamp((e.clientX - rect.left) / rect.width, 0, 1),
      y: clamp((e.clientY - rect.top) / rect.height, 0, 1),
    }
  }

  const onCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!doc || !activeProject) return
    const pos = canvasPos(e)
    e.currentTarget.setPointerCapture(e.pointerId)
    const hit = doc.regions.find((r) => {
      const hx = r.x + r.w
      const hy = r.y + r.h
      return Math.abs(pos.x - hx) < 0.03 && Math.abs(pos.y - hy) < 0.03
    })
    if (hit) {
      setSelectedRegionId(hit.id)
      dragRef.current = { id: hit.id, mode: 'resize', startX: pos.x, startY: pos.y, orig: { ...hit }, beforeSnapshot: structuredClone(activeProject), moved: false }
      return
    }
    const body = doc.regions.find((r) => pos.x >= r.x && pos.x <= r.x + r.w && pos.y >= r.y && pos.y <= r.y + r.h)
    if (body) {
      setSelectedRegionId(body.id)
      dragRef.current = { id: body.id, mode: 'move', startX: pos.x, startY: pos.y, orig: { ...body }, beforeSnapshot: structuredClone(activeProject), moved: false }
    }
  }

  const onCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current
    if (!drag) return
    const pos = canvasPos(e)
    const dx = pos.x - drag.startX
    const dy = pos.y - drag.startY
    drag.moved = true
    mutateSilently((d) => {
      const r = d.watermarkDoc?.regions.find((x) => x.id === drag.id)
      if (!r) return
      if (drag.mode === 'move') {
        r.x = clamp(drag.orig.x + dx, 0, 1 - drag.orig.w)
        r.y = clamp(drag.orig.y + dy, 0, 1 - drag.orig.h)
      } else {
        r.w = clamp(drag.orig.w + dx, 0.005, 1 - drag.orig.x)
        r.h = clamp(drag.orig.h + dy, 0.005, 1 - drag.orig.y)
      }
      r.preset = 'manual'
    })
  }

  const onCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current
    dragRef.current = null
    if (!drag || !drag.moved || !drag.beforeSnapshot) return
    const pos = canvasPos(e)
    const dx = pos.x - drag.startX
    const dy = pos.y - drag.startY
    commitSnapshot(drag.beforeSnapshot, (d) => {
      const r = d.watermarkDoc?.regions.find((x) => x.id === drag.id)
      if (!r) return
      if (drag.mode === 'move') {
        r.x = clamp(drag.orig.x + dx, 0, 1 - drag.orig.w)
        r.y = clamp(drag.orig.y + dy, 0, 1 - drag.orig.h)
      } else {
        r.w = clamp(drag.orig.w + dx, 0.005, 1 - drag.orig.x)
        r.h = clamp(drag.orig.h + dy, 0.005, 1 - drag.orig.y)
      }
      r.preset = 'manual'
    })
  }

  /* ------------------------------- Processing ------------------------------ */
  const assets = useMemo(() => activeProject?.assets ?? [], [activeProject?.assets])
  const runImageBatch = useCallback(async () => {
    // Read authorization from the live store: this runs right after the
    // confirm dialog flips authorizedAt, so the render-time `authorized`
    // closure would still be false.
    const live = useProjectStore.getState().project?.watermarkDoc
    if (!doc || !live?.authorizedAt) return
    cancelRef.current = { cancelled: false }
    setBatchProgress(0)
    setBusy('Processing…')
    setResults([])
    try {
      const items = []
      for (const assetId of doc.assetIds) {
        const blob = await getAssetBlob(assetId)
        if (blob) items.push({ id: assetId, name: assets.find((a) => a.id === assetId)?.name ?? assetId, blob })
      }
      const out = await processImageBatch(items, {
        regions: doc.regions,
        method: doc.method,
        format: 'png',
        quality: 0.95,
        cancelToken: cancelRef.current,
        onProgress: (done, total, currentName) => {
          setBatchProgress(done / Math.max(1, total))
          setBusy(`Processing ${done}/${total}: ${currentName}`)
        },
      })
      setResults(out)
      const okCount = out.filter((r) => r.ok).length
      toast(okCount === out.length ? 'success' : 'warning', `Processed ${okCount}/${out.length} image${out.length === 1 ? '' : 's'}.`)
    } catch (err) {
      if (err instanceof CancelledError) toast('info', 'Processing cancelled.')
      else toast('error', err instanceof Error ? err.message : 'Processing failed.')
    } finally {
      setBusy(null)
    }
  }, [doc, cancelRef, assets, toast])

  const saveResult = useCallback(
    (r: BatchResult) => {
      if (!r.result?.blob) return
      const name = `${safeFilename(baseName(r.name))}-cleaned.png`
      downloadBlob(r.result.blob, name)
    },
    [],
  )

  const mediaAssets = (activeProject?.assets ?? []).filter((a) => a.kind === 'image' || a.kind === 'video')
  const hasMedia = !!doc && mediaAssets.length > 0 && doc.assetIds.length > 0

  const handleModeSwitch = (target: 'image' | 'video') => {
    if (doc && doc.assetIds.length > 0 && target !== doc.mode) {
      setConfirmModeSwitch(target)
      return
    }
    setPendingMode(target)
  }

  // Lazily ensure videoDoc is ready for video cleanup export even if video was attached via Project Hub.
  const ensureVideoDocForExport = () => {
    if (!activeProject || !doc) return null
    const firstId = doc.assetIds[0]
    const vidAsset = activeProject.assets.find((a) => a.id === firstId && a.kind === 'video') ?? mediaAssets.find((a) => a.kind === 'video')
    if (activeProject.videoDoc && activeProject.videoDoc.clips.length > 0) return activeProject.videoDoc
    if (!vidAsset) return null
    const generated = {
      clips: [makeClip(vidAsset.id, vidAsset.duration ?? 5)],
      audioClips: [],
      overlays: [],
      captions: [],
      width: vidAsset.width ?? 1280,
      height: vidAsset.height ?? 720,
      fps: 30,
      background: '#000000',
    }
    mutate((d) => {
      if (!d.videoDoc) d.videoDoc = generated
    })
    return generated
  }

  const startCleanupAction = () => {
    if (!doc) return
    if (!authorized) {
      setConfirmAuthorize(true)
      return
    }
    if (doc.mode === 'video') {
      if (!ensureVideoDocForExport()) {
        toast('error', 'Import a video clip first before exporting cleaned video.')
        return
      }
      setVideoExportOpen(true)
    } else {
      void runImageBatch()
    }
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
        void onImport(files)
      }}
    >
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-1.5 border-b px-3 py-2" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
        <input
          ref={importInputRef}
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp,video/mp4,video/webm,.png,.jpg,.jpeg,.webp,.mp4,.webm"
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? [])
            e.target.value = ''
            if (files.length > 0) void onImport(files)
          }}
        />
        <div
          className="flex items-center rounded-lg border p-0.5"
          style={{ borderColor: 'var(--border)', background: 'var(--surface-muted)' }}
          role="group"
          aria-label="Watermark mode"
        >
          {(
            [
              ['image', ImageIcon, 'Images'],
              ['video', Film, 'Videos'],
            ] as const
          ).map(([mode, Icon, label]) => {
            const active = effectiveMode === mode
            return (
              <button
                key={mode}
                type="button"
                aria-pressed={active}
                onClick={() => handleModeSwitch(mode)}
                className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
                style={{
                  background: active ? 'var(--surface)' : 'transparent',
                  color: active ? 'var(--foreground)' : 'var(--muted-foreground)',
                  boxShadow: active ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                }}
              >
                <Icon size={13} aria-hidden />
                {label}
              </button>
            )
          })}
        </div>
        <Tooltip label="Import images or a video">
          <Button variant="outline" disabled={importing} onClick={() => importInputRef.current?.click()}>
            <Upload size={14} aria-hidden />
            <span className="hidden sm:inline">Import media</span>
          </Button>
        </Tooltip>
        <Tooltip label="Gemini image mark preset (bottom-right)">
          <Button variant="outline" small disabled={!hasMedia || (doc?.regions.length ?? 0) >= 16} onClick={() => void addPreset('gemini-image')}>
            <ScanSearch size={13} aria-hidden /> Gemini image mark
          </Button>
        </Tooltip>
        <Tooltip label="Veo / Flow video mark preset (bottom-right)">
          <Button variant="outline" small disabled={!hasMedia || (doc?.regions.length ?? 0) >= 16} onClick={() => void addPreset('gemini-video')}>
            <ScanSearch size={13} aria-hidden /> Veo video mark
          </Button>
        </Tooltip>
        <Tooltip label="Bottom-left corner mark preset">
          <Button variant="outline" small disabled={!hasMedia || (doc?.regions.length ?? 0) >= 16} onClick={() => void addPreset('bottom-left')}>
            <ScanSearch size={13} aria-hidden /> Bottom-left mark
          </Button>
        </Tooltip>
        <Button variant="outline" small onClick={addManual} disabled={!hasMedia || (doc?.regions.length ?? 0) >= 16}>
          <SquareDashedMousePointer size={13} aria-hidden /> Manual region
        </Button>
        <span className="mx-1 h-5 w-px" style={{ background: 'var(--border)' }} />
        <div className="flex flex-wrap items-center rounded-lg border" style={{ borderColor: 'var(--border)' }} role="group" aria-label="Compare mode">
          {(
            [
              ['split', 'Split'],
              ['side-by-side', 'Before / after'],
              ['original', 'Original'],
              ['result', 'Result'],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              aria-pressed={compareMode === mode}
              className="px-2 py-1 text-xs"
              style={{
                background: compareMode === mode ? 'var(--surface-hover)' : 'transparent',
                color: compareMode === mode ? 'var(--foreground)' : 'var(--muted-foreground)',
                fontWeight: compareMode === mode ? 600 : 400,
              }}
              onClick={() => setCompareMode(mode)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          {authorized ? (
            <span className="badge status-success">
              <ShieldCheck size={12} aria-hidden /> Authorized
            </span>
          ) : (
            <span className="badge status-warning">
              <ShieldAlert size={12} aria-hidden /> Authorization required
            </span>
          )}
          <Button variant="primary" onClick={startCleanupAction} disabled={!hasMedia || !doc || doc.regions.length === 0 || !!busy}>
            <Sparkles size={14} aria-hidden /> Clean {effectiveMode === 'image' ? 'images' : 'video'}
          </Button>
        </div>
      </div>

      {/* Mobile Video RAM Advisory (<768px) */}
      {effectiveMode === 'video' && !mobileRamDismissed ? (
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs md:hidden"
          style={{ background: 'var(--warning-muted-bg)', borderColor: 'var(--border)', color: 'var(--foreground)' }}
          role="note"
        >
          <span>
            <strong>Mobile memory advisory:</strong> Video watermark export decodes and re-encodes frames in browser RAM. Long or high-res videos may exceed mobile tab memory.
          </span>
          <Button variant="outline" small onClick={() => setMobileRamDismissed(true)}>
            Try anyway
          </Button>
        </div>
      ) : null}

      {/* Body */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
        {/* Canvas area */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col lg:overflow-hidden">
          {!hasMedia ? (
            <div className="flex flex-1 items-center justify-center p-4" style={{ background: 'var(--canvas-void)' }}>
              <div className="empty-state max-w-lg" style={{ background: 'var(--surface)' }}>
                <Eraser size={24} aria-hidden style={{ color: 'var(--accent)' }} />
                <p className="text-base font-semibold" style={{ color: 'var(--foreground)' }}>
                  Watermark Studio
                </p>
                <p className="text-sm">Import the images or video you have rights to, then place regions over the visible marks.</p>
                <Button variant="primary" disabled={importing} onClick={() => importInputRef.current?.click()}>
                  <Upload size={14} aria-hidden /> Import media
                </Button>
                <p className="hint">
                  {effectiveMode === 'video'
                    ? 'Videos mode: drop an MP4 or WebM video to inspect frames and export cleaned video locally.'
                    : 'Images mode: drop PNG, JPEG or WebP images — processed locally with Watermark Studio.'}
                </p>
              </div>
            </div>
          ) : (
            <>
              <div className="flex min-h-[220px] flex-1 flex-wrap items-center justify-center gap-4 overflow-auto p-4 lg:min-h-0" style={{ background: 'var(--canvas-void)' }}>
                {compareMode === 'split' ? (
                  <figure className="m-0 flex max-w-full flex-col items-center gap-2">
                    <div ref={splitFrameRef} className="relative inline-block max-w-full select-none">
                      <canvas
                        ref={resultCanvasRef}
                        className="block max-h-[56vh] max-w-full rounded-lg border-2 shadow-lg"
                        style={{ borderColor: 'var(--accent)' }}
                        onPointerDown={onCanvasPointerDown}
                        onPointerMove={onCanvasPointerMove}
                        onPointerUp={onCanvasPointerUp}
                        aria-label="Cleaned result preview"
                      />
                      <canvas
                        ref={sourceCanvasRef}
                        className="absolute inset-0 block h-full w-full rounded-lg border-2"
                        style={{ borderColor: 'var(--border)', clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
                        onPointerDown={onCanvasPointerDown}
                        onPointerMove={onCanvasPointerMove}
                        onPointerUp={onCanvasPointerUp}
                        aria-label="Region mask editor — drag regions, drag corners to resize"
                      />
                      <div
                        role="separator"
                        aria-orientation="vertical"
                        aria-label="Split comparison divider"
                        className="absolute inset-y-0 z-10 w-0.5 -translate-x-1/2 cursor-ew-resize touch-none"
                        style={{ left: `${splitPct}%`, background: 'var(--accent)' }}
                        onPointerDown={(e) => {
                          e.stopPropagation()
                          splitDraggingRef.current = true
                          e.currentTarget.setPointerCapture(e.pointerId)
                        }}
                        onPointerMove={(e) => {
                          if (!splitDraggingRef.current || !splitFrameRef.current) return
                          const rect = splitFrameRef.current.getBoundingClientRect()
                          if (rect.width <= 0) return
                          setSplitPct(clamp(Math.round(((e.clientX - rect.left) / rect.width) * 100), 0, 100))
                        }}
                        onPointerUp={() => {
                          splitDraggingRef.current = false
                        }}
                        onPointerCancel={() => {
                          splitDraggingRef.current = false
                        }}
                      >
                        <span
                          className="absolute left-1/2 top-1/2 flex h-7 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border shadow"
                          style={{ background: 'var(--surface)', borderColor: 'var(--accent)', color: 'var(--foreground)' }}
                          aria-hidden
                        >
                          <GripVertical size={12} />
                        </span>
                      </div>
                      <span
                        className="pointer-events-none absolute left-2 top-2 rounded px-1.5 py-0.5 text-[10px] font-medium shadow-sm"
                        style={{ background: 'var(--surface)', color: 'var(--foreground)', opacity: 0.92 }}
                      >
                        Original
                      </span>
                      <span
                        className="pointer-events-none absolute right-2 top-2 rounded px-1.5 py-0.5 text-[10px] font-medium shadow-sm"
                        style={{ background: 'var(--surface)', color: 'var(--foreground)', opacity: 0.92 }}
                      >
                        Result
                      </span>
                    </div>
                    <div className="flex w-full max-w-sm items-center gap-2.5">
                      <span className="shrink-0 text-[11px]" style={{ color: 'var(--muted-foreground)' }}>
                        Original {Math.round(splitPct)}%
                      </span>
                      <div className="min-w-0 flex-1">
                        <Slider
                          value={splitPct}
                          min={0}
                          max={100}
                          step={1}
                          ariaLabel="Before/after comparison split"
                          onValueChange={setSplitPct}
                        />
                      </div>
                      <span className="shrink-0 text-[11px]" style={{ color: 'var(--muted-foreground)' }}>
                        Result
                      </span>
                    </div>
                    <figcaption className="text-xs" style={{ color: 'var(--muted-foreground)' }}>
                      {doc.mode === 'video'
                        ? videoTime <= 0.1
                          ? 'First frame with regions — drag split bar or regions'
                          : `Frame at ${videoTime.toFixed(1)}s with regions — drag split bar or regions`
                        : 'Split comparison — drag divider to compare, drag regions to adjust'}
                    </figcaption>
                  </figure>
                ) : (
                  <>
                    {/* Original / mask editor */}
                    {compareMode !== 'result' ? (
                      <figure className="m-0 flex flex-col items-center gap-1">
                        <canvas
                          ref={sourceCanvasRef}
                          className="max-h-[56vh] max-w-full rounded-lg border-2 shadow-lg"
                          style={{ borderColor: 'var(--border)' }}
                          onPointerDown={onCanvasPointerDown}
                          onPointerMove={onCanvasPointerMove}
                          onPointerUp={onCanvasPointerUp}
                          aria-label="Region mask editor — drag regions, drag corners to resize"
                        />
                        <figcaption className="text-xs" style={{ color: 'var(--muted-foreground)' }}>
                          {doc.mode === 'image'
                            ? 'Original with regions'
                            : videoTime <= 0.1
                              ? 'First frame with regions'
                              : `Frame at ${videoTime.toFixed(1)}s with regions`}{' '}
                          — drag to move, corner to resize
                        </figcaption>
                      </figure>
                    ) : null}
                    {/* Result preview */}
                    {compareMode !== 'original' ? (
                      <figure className="m-0 flex flex-col items-center gap-1">
                        <canvas
                          ref={resultCanvasRef}
                          className="max-h-[56vh] max-w-full rounded-lg border-2 shadow-lg"
                          style={{ borderColor: 'var(--accent)' }}
                          aria-label="Cleaned result preview"
                        />
                        <figcaption className="text-xs" style={{ color: 'var(--muted-foreground)' }}>
                          Result preview ({doc.method === 'diffusion' ? 'diffusion' : 'patch match'})
                        </figcaption>
                      </figure>
                    ) : null}
                  </>
                )}
              </div>

              {/* Video frame scrubber */}
              {doc.mode === 'video' ? (
                <div className="flex shrink-0 items-center gap-3 border-t px-3 py-2" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
                  <span className="shrink-0 text-xs font-medium" style={{ color: 'var(--muted-foreground)' }}>
                    Frame scrubber
                  </span>
                  <div className="min-w-0 flex-1">
                    <Slider
                      value={videoTime}
                      min={0}
                      max={Math.max(0.1, firstAsset?.duration ?? 5)}
                      step={0.1}
                      ariaLabel="Video preview frame time"
                      onValueChange={setVideoTime}
                    />
                  </div>
                  <span className="shrink-0 font-mono text-xs tabular-nums" style={{ color: 'var(--muted-foreground)' }}>
                    {videoTime.toFixed(1)}s / {(firstAsset?.duration ?? 5).toFixed(1)}s
                  </span>
                </div>
              ) : null}
            </>
          )}

          {/* Batch results */}
          {results.length > 0 ? (
            <div className="shrink-0 border-t p-3" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
              <p className="section-title mb-2">Batch results</p>
              <ul className="flex flex-wrap gap-2">
                {results.map((r) => (
                  <li key={r.id} className="panel flex items-center gap-2 p-2">
                    {r.ok && r.result ? (
                      <>
                        <span className="max-w-40 truncate text-xs font-medium">{r.name}</span>
                        <span className="text-[10px]" style={{ color: 'var(--muted-foreground)' }}>
                          {formatBytes(r.result.blob.size)} · {Math.round(r.result.confidence * 100)}% conf. · {Math.round(r.result.elapsedMs)} ms · {r.result.route === 'worker' ? 'worker' : 'main thread'}
                        </span>
                        <Button variant="secondary" small onClick={() => saveResult(r)}>
                          <Download size={12} aria-hidden /> Save
                        </Button>
                      </>
                    ) : (
                      <span className="max-w-40 truncate text-xs status-danger" title={r.error}>
                        {r.name}: {r.error}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              {results.some((r) => r.ok && r.result) ? <ForgeSocialCallout /> : null}
            </div>
          ) : null}

          {/* Info / limitations */}
          <div className="shrink-0 border-t px-3 py-2" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
            <p className="flex items-start gap-1.5 text-[11px]" style={{ color: 'var(--muted-foreground)' }}>
              <Info size={12} aria-hidden className="mt-0.5 shrink-0" />
              <span>
                Reconstruction is a deterministic estimate — quality depends on the surrounding content, and results on busy backgrounds may look soft.
                This tool cannot remove invisible provenance signals (SynthID, C2PA); pixel edits do not clear them. Use only on media you have the rights to.
              </span>
            </p>
          </div>
        </div>

        {/* Inspector */}
        <aside className="w-full shrink-0 border-t lg:h-full lg:w-80 lg:overflow-y-auto lg:border-l lg:border-t-0" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
          <div className="p-3">
            {!doc ? (
              <div className="empty-state">
                <Eraser size={20} aria-hidden />
                <p className="text-sm">Import {effectiveMode === 'video' ? 'a video' : 'images'} to configure regions and reconstruction.</p>
                <p className="hint">Presets cover Gemini image marks, Veo / Flow video marks, and bottom-left marks.</p>
              </div>
            ) : (
              <>
                <p className="section-title mb-2">Regions ({doc.regions.length}/16)</p>
                {doc.regions.length === 0 ? (
                  <p className="hint mb-3">
                    Add a preset for common Gemini / Veo mark positions, or a manual region, then drag it over the mark. Zoom the page if you need finer control.
                  </p>
                ) : null}
                <ul className="mb-4 flex flex-col gap-1.5">
                  {doc.regions.map((r, i) => (
                    <li key={r.id} className="panel p-2" data-selected={r.id === selectedRegionId}>
                      <div className="flex items-center gap-1.5">
                        <button
                          className="min-w-0 flex-1 text-left"
                          onClick={() => setSelectedRegionId(r.id)}
                          style={{ color: r.id === selectedRegionId ? 'var(--foreground)' : 'var(--muted-foreground)', fontWeight: r.id === selectedRegionId ? 600 : 400 }}
                        >
                          Region {i + 1} · {r.preset === 'manual' ? 'manual' : r.preset}
                        </button>
                        <Tooltip label="Duplicate">
                          <Button variant="ghost" iconOnly small aria-label="Duplicate region" onClick={() => duplicateRegion(r.id)}>
                            <Copy size={12} />
                          </Button>
                        </Tooltip>
                        <Tooltip label="Remove">
                          <Button variant="ghost" iconOnly small aria-label="Remove region" onClick={() => removeRegion(r.id)}>
                            <Trash2 size={12} />
                          </Button>
                        </Tooltip>
                      </div>
                      {r.id === selectedRegionId ? (
                        <div className="mt-1">
                          <Field label={`X ${(r.x * 100).toFixed(1)}%`}>
                            <Slider value={r.x} min={0} max={1 - r.w} step={0.002} ariaLabel="Region X" onValueChange={(v) => updateRegion(r.id, { x: v, preset: 'manual' }, 'Move region')} />
                          </Field>
                          <Field label={`Y ${(r.y * 100).toFixed(1)}%`}>
                            <Slider value={r.y} min={0} max={1 - r.h} step={0.002} ariaLabel="Region Y" onValueChange={(v) => updateRegion(r.id, { y: v, preset: 'manual' }, 'Move region')} />
                          </Field>
                          <Field label={`Width ${(r.w * 100).toFixed(1)}%`}>
                            <Slider value={r.w} min={0.005} max={1 - r.x} step={0.002} ariaLabel="Region width" onValueChange={(v) => updateRegion(r.id, { w: v, preset: 'manual' }, 'Resize region')} />
                          </Field>
                          <Field label={`Height ${(r.h * 100).toFixed(1)}%`}>
                            <Slider value={r.h} min={0.005} max={1 - r.y} step={0.002} ariaLabel="Region height" onValueChange={(v) => updateRegion(r.id, { h: v, preset: 'manual' }, 'Resize region')} />
                          </Field>
                          <Field label={`Edge feather ${(r.feather * 100).toFixed(2)}%`}>
                            <Slider value={r.feather} min={0} max={0.05} step={0.001} ariaLabel="Region feather" onValueChange={(v) => updateRegion(r.id, { feather: v }, 'Feather region')} />
                          </Field>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>

                <p className="section-title mb-2">Method</p>
                <Field label="Reconstruction" hint="Diffusion blends the surroundings smoothly; patch copies matching texture blocks (sharper, slightly slower).">
                  <Select<InpaintMethod>
                    value={doc.method}
                    onValueChange={(m) => editDoc((d) => void (d.method = m), 'Change method')}
                    ariaLabel="Reconstruction method"
                    options={[
                      { value: 'diffusion', label: 'Diffusion — smooth' },
                      { value: 'patch', label: 'Patch match — textured' },
                    ]}
                  />
                </Field>

                {doc.mode === 'video' ? (
                  <div className="mt-3">
                    <p className="section-title mb-2">Video options</p>
                    <div className="inspector-row">
                      <label>Temporal smoothing</label>
                      <Switch
                        checked={doc.temporalSmoothing}
                        onCheckedChange={(v) =>
                          editDoc(
                            (d) => void (d.temporalSmoothing = v),
                            'Toggle temporal smoothing',
                          )
                        }
                        ariaLabel="Temporal smoothing"
                      />
                    </div>
                    <p className="hint mt-1">Blends each region toward the previous frame to suppress flicker when exporting video.</p>
                  </div>
                ) : null}

                <div className="mt-4">
                  <p className="section-title mb-2">Media in this project ({doc.assetIds.length})</p>
                  <ul className="flex flex-col gap-1">
                    {doc.assetIds.map((id) => {
                      const a = activeProject?.assets.find((x) => x.id === id)
                      return (
                        <li key={id} className="flex items-center gap-1.5 text-xs">
                          {a?.kind === 'video' ? <Film size={12} aria-hidden /> : <ImageIcon size={12} aria-hidden />}
                          <span className="min-w-0 flex-1 truncate">{a?.name ?? id}</span>
                          <Button
                            variant="ghost"
                            iconOnly
                            small
                            aria-label={`Remove ${a?.name ?? id}`}
                            onClick={() =>
                              mutate(
                                (d) => {
                                  if (!d.watermarkDoc) return
                                  const mode = d.watermarkDoc.mode
                                  const next = d.watermarkDoc.assetIds.filter((x) => x !== id)
                                  if (next.length === 0) {
                                    d.watermarkDoc = undefined
                                    if (mode === 'video') d.videoDoc = undefined
                                  } else {
                                    d.watermarkDoc.assetIds = next
                                    if (mode === 'video' && d.videoDoc) {
                                      d.videoDoc.clips = d.videoDoc.clips.filter((c) => c.assetId !== id)
                                      if (d.videoDoc.clips.length === 0) {
                                        const fallback = d.assets.find((x) => x.id === next[0])
                                        if (fallback) d.videoDoc.clips.push(makeClip(fallback.id, fallback.duration ?? 5))
                                      }
                                    }
                                  }
                                },
                                { label: 'Remove media' },
                              )
                            }
                          >
                            <Trash2 size={11} />
                          </Button>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              </>
            )}
          </div>
        </aside>
      </div>

      {/* Busy overlay */}
      {busy ? (
        <Dialog
          open
          onOpenChange={() => {
            cancelRef.current.cancelled = true
            cancelRef.current.reason = 'Cancelled by user'
          }}
          title="Cleaning images"
          description="Processing happens locally, one image at a time."
          footer={
            <Button
              variant="ghost"
              onClick={() => {
                cancelRef.current.cancelled = true
                cancelRef.current.reason = 'Cancelled by user'
              }}
            >
              Cancel
            </Button>
          }
        >
          <Progress value={batchProgress} ariaLabel="Processing progress" />
          <p className="mt-2 text-sm" style={{ color: 'var(--muted-foreground)' }}>
            {busy}
          </p>
        </Dialog>
      ) : null}

      {/* Video export dialog (for video cleanup mode) */}
      {videoExportOpen && activeProject?.videoDoc ? (
        <VideoExportDialog
          project={activeProject}
          doc={activeProject.videoDoc}
          capabilities={capabilities}
          duration={totalDuration(activeProject.videoDoc.clips)}
          onClose={() => setVideoExportOpen(false)}
        />
      ) : null}

      {/* Mode switch confirmation when media is loaded */}
      <ConfirmDialog
        open={confirmModeSwitch !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmModeSwitch(null)
        }}
        title={confirmModeSwitch === 'video' ? 'Switch to Videos mode?' : 'Switch to Images mode?'}
        message="Switching modes clears the currently loaded media and mark regions from this view. Continue?"
        confirmLabel="Switch mode"
        danger
        onConfirm={() => {
          if (!confirmModeSwitch) return
          const nextMode = confirmModeSwitch
          setConfirmModeSwitch(null)
          setPendingMode(nextMode)
          setResults([])
          setSelectedRegionId(null)
          setVideoTime(0)
          mutate(
            (d) => {
              d.watermarkDoc = undefined
              if (d.videoDoc) d.videoDoc = undefined
            },
            { label: 'Switch Watermark Studio mode' },
          )
        }}
      />

      {/* Authorization gate */}
      <ConfirmDialog
        open={confirmAuthorize}
        onOpenChange={setConfirmAuthorize}
        title="Confirm your rights to this media"
        message="I confirm I own this media or have the right to edit it, including removing visible marks. I understand reconstruction is an estimate and that invisible provenance signals (SynthID, C2PA) are not removed."
        confirmLabel="I have the rights — continue"
        onConfirm={() => {
          editDoc(
            (d) => void (d.authorizedAt = Date.now()),
            'Authorize Watermark Studio',
          )
          if (doc?.mode === 'video') {
            if (ensureVideoDocForExport()) setVideoExportOpen(true)
          } else {
            void runImageBatch()
          }
        }}
      />
    </div>
  )
}
