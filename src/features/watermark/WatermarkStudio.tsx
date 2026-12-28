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
import { manualRegion, type RegionPreset } from '@/engine/watermark/regions'
import {
  detectImageSparkleOffscreen,
  detectVideoSparkleOffscreen,
  processImageBatch,
  inpaintPreview,
  type BatchResult,
  type ExecutedCleanupMode,
} from '@/engine/watermark/process'
import type { BoundedMarkTypeHint } from '@/engine/watermark/bounded-roi'
import {
  buildAdjustedStarMask,
  type StarAlphaMask,
  type StarAdjustment,
  type StarFinishMode,
} from '@/engine/watermark/star-alpha'
import type { ResidualQaResult } from '@/engine/watermark/temporal-engine'
import { exportVideo, ExportError, preflightExport, type VideoExportResult } from '@/engine/video/export'
import { UPSCALE_OPTIONS, type VideoUpscaleMode } from '@/engine/render/video-upscaler'
import { ENCODE_TARGETS, type VideoEncodeTarget } from '@/engine/capabilities'
import { getAssetBlob } from '@/engine/projects/io'
import { getSourceBitmap, decodeVideoPreviewFrame } from '@/engine/media/bitmap-cache'
import { makeClip, totalDuration } from '@/engine/video/timeline-model'
import { VideoExportDialog } from '@/features/video-editor/VideoExportDialog'
import { StarCornerLoupe, drawStarContourOverlay, SyncedVideoComparePlayer } from './StarCornerLoupe'
import { useImportFiles } from '@/features/import/use-import'
import { createSampleWatermarkImageFile, createSampleWatermarkVideoFile } from '@/features/import/sample-media'
import type { InpaintMethod } from '@/engine/watermark/types'
import { uid, clamp, formatBytes, downloadBlob, safeFilename, baseName, CancelledError } from '@/shared/utils'
import { Button, Tooltip, Slider, Switch, Field, Dialog, Progress, ConfirmDialog, Select, ForgeSocialCallout, MobileBottomSheet } from '@/design-system/components'
import {
  Eraser,
  Upload,
  AlertTriangle,
  ShieldCheck,
  Trash2,
  Copy,
  Download,
  Sparkles,
  Info,
  Crop,
  Image as ImageIcon,
  Film,
  ZoomIn,
  SlidersHorizontal,
  RotateCcw,
  X,
} from 'lucide-react'

const WM_PRESETS = [
  ['gemini-image', 'Gemini image mark', 'Gemini image mark preset'],
  ['gemini-video', 'Veo video mark', 'Veo / Flow video mark preset'],
  ['bottom-left', 'Bottom-left mark', 'Bottom-left mark preset'],
] as const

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
  const [showLoupe, setShowLoupe] = useState(false)
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false)
  const [previewTick, setPreviewTick] = useState(0)
  const [starCorner, setStarCorner] = useState<'bottom-right' | 'bottom-left'>('bottom-right')
  const [scanTrigger, setScanTrigger] = useState(0)
  const [previewQa, setPreviewQa] = useState<ResidualQaResult | null>(null)
  const [executedPreviewMode, setExecutedPreviewMode] = useState<ExecutedCleanupMode>('none')
  const [detectedStar, setDetectedStar] = useState<{
    assetId: string
    corner: 'bottom-right' | 'bottom-left' | 'auto'
    scanKey: number
    mask: StarAlphaMask | null
    reason?: string
    elapsedMs?: number
  }>({ assetId: '', corner: 'bottom-right', scanKey: -1, mask: null })
  const [liveVideo, setLiveVideo] = useState<{
    status: 'encoding' | 'done'
    progress: number
    phase: string
    origUrl?: string
    cleanedUrl?: string
    result?: VideoExportResult
    target?: VideoEncodeTarget
  } | null>(null)
  const [results, setResults] = useState<BatchResult[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [batchProgress, setBatchProgress] = useState(0)
  const [videoExportOpen, setVideoExportOpen] = useState(false)
  const cancelRef = useRef<{ cancelled: boolean; reason?: string }>({ cancelled: false })
  const liveCancelRef = useRef<{ cancelled: boolean; reason?: string }>({ cancelled: false })
  const liveUrlsRef = useRef<{ origUrl?: string; cleanedUrl?: string }>({})
  const importInputRef = useRef<HTMLInputElement>(null)
  const splitFrameRef = useRef<HTMLDivElement>(null)
  const splitDraggingRef = useRef(false)

  const sourceCanvasRef = useRef<HTMLCanvasElement>(null)
  const resultCanvasRef = useRef<HTMLCanvasElement>(null)

  const activeProject = project?.kind === 'watermark' ? project : null
  const doc = activeProject?.watermarkDoc ?? null
  const effectiveMode = doc?.mode ?? pendingMode
  const detectionMode = doc?.detectionMode ?? 'auto'
  const authorized = doc?.authorizedAt != null

  const clearLiveVideo = useCallback(() => {
    if (liveUrlsRef.current.origUrl) URL.revokeObjectURL(liveUrlsRef.current.origUrl)
    if (liveUrlsRef.current.cleanedUrl) URL.revokeObjectURL(liveUrlsRef.current.cleanedUrl)
    liveUrlsRef.current = {}
    setLiveVideo(null)
  }, [])

  useEffect(() => {
    void useAppStore.getState().initFullCapabilities().catch(() => undefined)
    return () => {
      if (liveUrlsRef.current.origUrl) URL.revokeObjectURL(liveUrlsRef.current.origUrl)
      if (liveUrlsRef.current.cleanedUrl) URL.revokeObjectURL(liveUrlsRef.current.cleanedUrl)
      liveUrlsRef.current = {}
    }
  }, [])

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
        if (!curDoc || curDoc.assetIds.length === 0) {
          setVideoTime(0)
          clearLiveVideo()
          setResults([])
          setCompareMode(targetMode === 'video' ? 'side-by-side' : 'split')
        }

        mutate(
          (d) => {
            if (!d.watermarkDoc) {
              d.watermarkDoc = {
                mode: targetMode,
                assetIds: [],
                regions: [],
                method: 'patch',
                temporalSmoothing: true,
                authorizedAt: null,
                detectionMode: 'auto',
                starAdjustment: { dx: 0, dy: 0, scale: 1, strength: 1 },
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
    [importAndToast, mutate, toast, clearLiveVideo],
  )

  const resetMedia = useCallback(() => {
    clearLiveVideo()
    setResults([])
    setSelectedRegionId(null)
    mutate(
      (d) => {
        d.watermarkDoc = undefined
        if (d.videoDoc) d.videoDoc = undefined
      },
      { label: 'Reset media' },
    )
  }, [clearLiveVideo, mutate])

  const handleTrySample = useCallback(async () => {
    try {
      const file =
        effectiveMode === 'video'
          ? await createSampleWatermarkVideoFile()
          : await createSampleWatermarkImageFile()
      await onImport([file])
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Failed to generate sample media')
    }
  }, [effectiveMode, onImport, toast])

  /* --------------------------- Region manipulation -------------------------- */
  const addPreset = useCallback(
    async (presetId: RegionPreset['id']) => {
      if (!doc || doc.assetIds.length === 0) return
      if (useProjectStore.getState().project?.kind !== 'watermark') {
        await ensureStudioProject('watermark', { starter: 'watermark-cleanup', name: 'Watermark Studio' })
      }
      const nextCorner: 'bottom-right' | 'bottom-left' = presetId === 'bottom-left' ? 'bottom-left' : 'bottom-right'
      clearLiveVideo()
      setStarCorner(nextCorner)
      editDoc(
        (d) => {
          d.detectionMode = 'guided'
          if (presetId === 'gemini-image' || presetId === 'gemini-video' || presetId === 'bottom-left') {
            d.activePreset = presetId
          }
          if (!d.starAdjustment) d.starAdjustment = { dx: 0, dy: 0, scale: 1, strength: 1 }
        },
        `Apply ${presetId} guided preset`,
      )
      setScanTrigger((n) => n + 1)
    },
    [doc, editDoc, clearLiveVideo],
  )

  const addManual = useCallback(() => {
    const region = manualRegion()
    clearLiveVideo()
    editDoc(
      (d) => {
        d.detectionMode = 'manual'
        if (d.regions.length >= 16) return
        d.regions.push(region)
      },
      'Add manual region',
    )
    setSelectedRegionId(region.id)
  }, [editDoc, clearLiveVideo])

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

  const activePreset = doc?.activePreset
  const effectiveCorner: 'bottom-right' | 'bottom-left' | 'auto' =
    detectionMode === 'guided' ? starCorner : 'auto'
  const imgDetectBitmap = firstAsset?.kind === 'image' ? sourceBitmap : null
  const isDetectingStar =
    detectionMode !== 'manual' &&
    !!firstAssetId &&
    !!firstAsset &&
    (firstAsset.kind === 'video' || !!imgDetectBitmap) &&
    (detectedStar.assetId !== firstAssetId ||
      detectedStar.corner !== effectiveCorner ||
      detectedStar.scanKey !== scanTrigger)

  /** Automatic optical sparkle detection (image single-frame or video multi-frame temporal solver). */
  useEffect(() => {
    if (!firstAssetId || !firstAsset || detectionMode === 'manual') return
    if (firstAsset.kind === 'image' && !imgDetectBitmap) return
    const detToken = { cancelled: false, reason: 'Superseded by newer scan' }
    let cancelled = false

    const applyDet = (res: { detected: boolean; mask: StarAlphaMask | null; reason?: string; elapsedMs?: number }) => {
      if (!cancelled) {
        setDetectedStar({
          assetId: firstAssetId,
          corner: effectiveCorner,
          scanKey: scanTrigger,
          mask: res.detected ? res.mask : null,
          reason: res.reason,
          elapsedMs: res.elapsedMs,
        })
      }
    }
    const onErr = (err: unknown) => {
      if (!cancelled && !(err instanceof CancelledError)) {
        applyDet({ detected: false, mask: null, reason: err instanceof Error ? err.message : 'Sparkle scan failed' })
      }
    }
    if (firstAsset.kind === 'video') {
      void getAssetBlob(firstAssetId).then(async (blob) => {
        if (!blob || cancelled) return
        try {
          const { detection } = await detectVideoSparkleOffscreen(
            blob,
            firstAsset.duration ?? 5,
            firstAsset.width ?? 1280,
            firstAsset.height ?? 720,
            detToken,
            effectiveCorner,
            activePreset,
          )
          applyDet(detection)
        } catch (err) {
          onErr(err)
        }
      })
    } else if (imgDetectBitmap) {
      void detectImageSparkleOffscreen(imgDetectBitmap, detToken, effectiveCorner, activePreset, detectionMode === 'guided')
        .then(({ detection }) => applyDet(detection))
        .catch(onErr)
    }

    return () => {
      cancelled = true
      detToken.cancelled = true
    }
  }, [firstAssetId, firstAsset, imgDetectBitmap, detectionMode, effectiveCorner, activePreset, scanTrigger])

  const starAdjustment: StarAdjustment = useMemo(
    () => doc?.starAdjustment ?? { dx: 0, dy: 0, scale: 1, strength: 1 },
    [doc?.starAdjustment],
  )
  const starStrength = starAdjustment.strength ?? 1
  const activeStarFinish: StarFinishMode = doc?.starFinish ?? (effectiveMode === 'video' ? 'balanced' : 'optical')
  const healDarkMarks = doc?.healDarkMarks ?? true
  const videoUpscaleMode: VideoUpscaleMode = doc?.videoUpscaleMode ?? 'off'
  const activeStarMask: StarAlphaMask | null = useMemo(() => {
    if (detectionMode === 'manual' || !firstAssetId || !detectedStar.mask || detectedStar.assetId !== firstAssetId) {
      return null
    }
    const fullW = sourceBitmap?.width ?? firstAsset?.width ?? 0
    const fullH = sourceBitmap?.height ?? firstAsset?.height ?? 0
    if (fullW <= 0 || fullH <= 0) return detectedStar.mask
    return buildAdjustedStarMask(detectedStar.mask, starAdjustment, fullW, fullH)
  }, [detectionMode, firstAssetId, detectedStar, sourceBitmap?.width, sourceBitmap?.height, firstAsset?.width, firstAsset?.height, starAdjustment])

  /** Draw the original plus exact star contour (or manual region boxes). */
  useEffect(() => {
    const canvas = sourceCanvasRef.current
    if (!canvas || !sourceBitmap) return
    canvas.width = sourceBitmap.width
    canvas.height = sourceBitmap.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(sourceBitmap, 0, 0)
    if (activeStarMask) {
      drawStarContourOverlay(ctx, activeStarMask, canvas.width, canvas.height)
    } else if (doc && detectionMode === 'manual') {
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
  }, [sourceBitmap, doc, selectedRegionId, compareMode, activeStarMask, detectionMode])

  /** Live result preview: optical star removal or worker inpaint. Skipped while live encoding owns resultCanvasRef. */
  useEffect(() => {
    if (liveVideo?.status === 'encoding') return
    const canvas = resultCanvasRef.current
    if (!canvas || !sourceBitmap || !doc) return
    canvas.width = sourceBitmap.width
    canvas.height = sourceBitmap.height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return
    ctx.drawImage(sourceBitmap, 0, 0)
    const manualRegions = detectionMode === 'manual' ? doc.regions : []
    if (!activeStarMask && manualRegions.length === 0) {
      const id = window.setTimeout(() => {
        setPreviewQa(null)
        setExecutedPreviewMode('none')
        setPreviewTick((t) => t + 1)
      }, 0)
      return () => window.clearTimeout(id)
    }
    const previewCancel = { cancelled: false, reason: 'Superseded by newer preview render' }
    void inpaintPreview(
      ctx,
      canvas.width,
      canvas.height,
      manualRegions,
      doc.method,
      previewCancel,
      activeStarMask
        ? { mask: activeStarMask, strength: starStrength, finish: activeStarFinish, isVideo: doc.mode === 'video', healDarkMarks }
        : null,
      Boolean(doc.manualFullBox),
      doc.markTypeHint,
    )
      .then((out) => {
        if (!previewCancel.cancelled) {
          setPreviewQa(out.qa ?? null)
          setExecutedPreviewMode(out.executedMode)
          setPreviewTick((t) => t + 1)
        }
      })
      .catch(() => undefined)
    return () => {
      previewCancel.cancelled = true
    }
  }, [sourceBitmap, doc, compareMode, activeStarMask, starStrength, activeStarFinish, healDarkMarks, detectionMode, liveVideo?.status])

  /* ------------------------- Drag region on canvas ------------------------- */
  const dragRef = useRef<{
    id: string
    mode: 'move' | 'resize' | 'draw'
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
      return
    }
    // Click-and-drag on empty canvas in Manual mode draws a new rectangular region immediately
    if (detectionMode === 'manual' && doc.regions.length < 16) {
      const before = structuredClone(activeProject)
      const drawn: WatermarkRegion = {
        id: uid('wm'),
        x: pos.x,
        y: pos.y,
        w: 0.005,
        h: 0.005,
        feather: 0.006,
        preset: 'manual',
      }
      mutateSilently((d) => {
        d.watermarkDoc?.regions.push(drawn)
      })
      setSelectedRegionId(drawn.id)
      dragRef.current = { id: drawn.id, mode: 'draw', startX: pos.x, startY: pos.y, orig: { ...drawn }, beforeSnapshot: before, moved: false }
    }
  }

  const applyDrag = (r: WatermarkRegion, drag: NonNullable<typeof dragRef.current>, dx: number, dy: number) => {
    if (drag.mode === 'move') {
      r.x = clamp(drag.orig.x + dx, 0, 1 - drag.orig.w)
      r.y = clamp(drag.orig.y + dy, 0, 1 - drag.orig.h)
    } else if (drag.mode === 'draw') {
      const x1 = clamp(drag.startX + dx, 0, 1)
      const y1 = clamp(drag.startY + dy, 0, 1)
      r.x = Math.min(drag.startX, x1)
      r.y = Math.min(drag.startY, y1)
      r.w = clamp(Math.abs(x1 - drag.startX), 0.005, 1 - r.x)
      r.h = clamp(Math.abs(y1 - drag.startY), 0.005, 1 - r.y)
    } else {
      r.w = clamp(drag.orig.w + dx, 0.005, 1 - drag.orig.x)
      r.h = clamp(drag.orig.h + dy, 0.005, 1 - drag.orig.y)
    }
    r.preset = 'manual'
  }

  const onCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current
    if (!drag) return
    const pos = canvasPos(e)
    drag.moved = true
    mutateSilently((d) => {
      const r = d.watermarkDoc?.regions.find((x) => x.id === drag.id)
      if (r) applyDrag(r, drag, pos.x - drag.startX, pos.y - drag.startY)
    })
  }

  const onCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current
    dragRef.current = null
    if (!drag || !drag.moved || !drag.beforeSnapshot) return
    const pos = canvasPos(e)
    commitSnapshot(drag.beforeSnapshot, (d) => {
      const r = d.watermarkDoc?.regions.find((x) => x.id === drag.id)
      if (r) applyDrag(r, drag, pos.x - drag.startX, pos.y - drag.startY)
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
        regions: doc.detectionMode === 'manual' ? doc.regions : [],
        method: doc.method,
        format: 'png',
        quality: 0.95,
        starMask: items.length === 1 ? activeStarMask : null,
        starStrength,
        starFinish: activeStarFinish,
        autoDetectStar: doc.detectionMode !== 'manual',
        manualFullBox: Boolean(doc.manualFullBox),
        markTypeHint: doc.markTypeHint,
        corner: effectiveCorner,
        presetHint: activePreset,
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
  }, [doc, cancelRef, assets, toast, activeStarMask, starStrength, activeStarFinish, effectiveCorner, activePreset])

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
  const ensureVideoDocForExport = useCallback(() => {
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
  }, [activeProject, doc, mediaAssets, mutate])

  const drawPreviewToResult = useCallback((canvas: HTMLCanvasElement | OffscreenCanvas) => {
    const dst = resultCanvasRef.current
    if (!dst) return
    if (dst.width !== canvas.width || dst.height !== canvas.height) {
      dst.width = canvas.width
      dst.height = canvas.height
    }
    const rctx = dst.getContext('2d')
    if (rctx) rctx.drawImage(canvas, 0, 0)
  }, [])

  const runLiveVideoClean = useCallback(async (overrideUpscaleMode?: VideoUpscaleMode) => {
    const vDoc = ensureVideoDocForExport()
    const liveProj = useProjectStore.getState().project
    const liveDoc = liveProj?.watermarkDoc
    if (!liveProj || !liveDoc?.authorizedAt) return
    if (!vDoc || vDoc.clips.length === 0) {
      toast('error', 'Import a video clip first before exporting cleaned video.')
      return
    }
    const chosenUpscale: VideoUpscaleMode = overrideUpscaleMode ?? liveDoc.videoUpscaleMode ?? 'off'
    const bestTarget = (ENCODE_TARGETS.find((t) => capabilities?.videoEncoders[t.id])?.id ?? 'mp4-avc') as VideoEncodeTarget
    const origBlob = firstAssetId ? await getAssetBlob(firstAssetId) : null
    if (!origBlob) {
      toast('error', 'Source video blob is unavailable.')
      return
    }

    clearLiveVideo()
    if (compareMode === 'original') setCompareMode('side-by-side')
    liveCancelRef.current = { cancelled: false }
    setLiveVideo({
      status: 'encoding',
      progress: 0.02,
      phase: chosenUpscale === 'off' ? 'Preparing encoder & cleaning frames…' : 'Cleaning & 2× upscaling frames locally…',
    })

    try {
      const outW = vDoc.width * (chosenUpscale === 'off' ? 1 : 2)
      const outH = vDoc.height * (chosenUpscale === 'off' ? 1 : 2)
      const pre = await preflightExport({
        target: bestTarget,
        quality: 'high',
        width: outW,
        height: outH,
        fps: vDoc.fps,
        includeAudio: true,
        audioQuality: 'high',
      })
      const res = await exportVideo(liveProj, (assetId) => getAssetBlob(assetId), {
        target: bestTarget,
        quality: 'high',
        width: vDoc.width,
        height: vDoc.height,
        fps: vDoc.fps,
        includeAudio: pre.audioOk,
        audioQuality: 'high',
        starMask: activeStarMask,
        starStrength,
        starFinish: activeStarFinish,
        healDarkMarks: liveDoc.healDarkMarks ?? true,
        upscaleMode: chosenUpscale,
        cancelToken: liveCancelRef.current,
        output: { mode: 'memory' },
        onProgress: (p) => {
          setLiveVideo((cur) => (cur ? { ...cur, progress: p.ratio, phase: p.detail ?? p.phase } : cur))
        },
        onPreviewFrame: drawPreviewToResult,
      })
      if (!res.blob) {
        clearLiveVideo()
        return
      }
      if (res.watermarkQa) {
        editDoc(
          (d) => {
            d.lastQaScore = res.watermarkQa!.avgScore
          },
          'Record watermark QA score',
        )
      }
      const origUrl = URL.createObjectURL(origBlob)
      const cleanedUrl = URL.createObjectURL(res.blob)
      liveUrlsRef.current = { origUrl, cleanedUrl }
      setLiveVideo({
        status: 'done',
        progress: 1,
        phase: 'Verified MP4 ready',
        origUrl,
        cleanedUrl,
        result: res,
        target: bestTarget,
      })
      toast('success', 'Cleaned video ready & verified.', 'Original and processed streams are synchronized for instant comparison.')
    } catch (err) {
      clearLiveVideo()
      if (err instanceof CancelledError) {
        toast('info', 'Video cleaning cancelled.')
      } else {
        toast('error', err instanceof ExportError ? err.message : err instanceof Error ? err.message : 'Video cleaning failed.')
      }
    }
  }, [activeStarMask, capabilities, clearLiveVideo, compareMode, drawPreviewToResult, editDoc, ensureVideoDocForExport, firstAssetId, starStrength, activeStarFinish, toast])

  const startCleanupAction = () => {
    if (!doc) return
    if (!authorized) {
      setConfirmAuthorize(true)
      return
    }
    if (doc.mode === 'video') {
      if (activeStarMask && detectionMode !== 'manual') {
        void runLiveVideoClean()
        return
      }
      if (!ensureVideoDocForExport()) {
        toast('error', 'Import a video clip first before exporting cleaned video.')
        return
      }
      setVideoExportOpen(true)
    } else {
      void runImageBatch()
    }
  }

  const canClean =
    hasMedia &&
    !!doc &&
    !busy &&
    liveVideo?.status !== 'encoding' &&
    (activeStarMask !== null || (detectionMode === 'manual' && doc.regions.length > 0))

  const inspectorBody = doc ? (
    <>
      <p className="section-title mb-2">Detection & cleanup mode</p>
      <div
        className="surface-muted-bar mb-3 grid grid-cols-3 rounded-lg border p-0.5"
        role="group"
        aria-label="Watermark detection mode"
      >
        {(
          [
            ['auto', 'Auto Detect'],
            ['guided', 'Guided'],
            ['manual', 'Manual'],
          ] as const
        ).map(([mode, label]) => {
          const active = detectionMode === mode
          return (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    editDoc(
                      (d) => {
                        d.detectionMode = mode
                        if (!d.starAdjustment) d.starAdjustment = { dx: 0, dy: 0, scale: 1, strength: 1 }
                      },
                      `Switch detection mode to ${label}`,
                    )
                  }
                  className="seg-btn transition-colors"
                >
                  {label}
                </button>
          )
        })}
      </div>

      {detectionMode !== 'manual' ? (
        <div className="panel mb-4 flex flex-col gap-2.5 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium">
              {detectionMode === 'guided' ? <SlidersHorizontal size={13} aria-hidden /> : <Sparkles size={13} aria-hidden />}
              {activeStarMask ? 'Corner sparkle locked' : isDetectingStar ? 'Scanning corners…' : 'Auto star detector'}
            </span>
            <Button
              variant="outline"
              small
              disabled={isDetectingStar}
              onClick={() => setScanTrigger((n) => n + 1)}
            >
              Re-scan
            </Button>
          </div>
          {activeStarMask ? (
            <p className="hint m-0">Reverse optical alpha keeps pixels outside the star intact.</p>
          ) : (
            <p className="hint m-0">For custom marks (timestamps, banners), switch to <strong>Manual</strong>.</p>
          )}

          {/* Cleanup Finish selector — exposed in both Auto Detect and Guided */}
          <div className="border-edge flex flex-col gap-1.5 border-t pt-2">
            <span className="text-fg text-[11px] font-medium">
              Cleanup Finish
            </span>
            <div
              className="surface-muted-bar grid grid-cols-2 gap-1 rounded-lg border p-0.5"
              role="group"
              aria-label="Cleanup Finish"
            >
              {(
                [
                  ['balanced', 'Balanced'],
                  ['optical', 'Optical'],
                  ['textured', 'Textured'],
                  ['smooth', 'Smooth'],
                ] as const
              ).map(([mode, label]) => {
                const active = activeStarFinish === mode
                return (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      editDoc(
                        (d) => {
                          d.starFinish = mode
                        },
                        `Change cleanup finish to ${label}`,
                      )
                    }
                    className="seg-btn transition-colors"
                  >
                    {label}
                  </button>
                )
              })}
            </div>
            <p className="hint m-0">
              {({
                balanced: 'Video default: reverse alpha + 2px rim polish.',
                optical: 'Image default: pure reverse alpha (0 outside delta).',
                textured: 'Reverse alpha + 3×3 patch blend on rim.',
                smooth: 'Reverse alpha + biharmonic blend for soft backgrounds.',
              } as const)[activeStarFinish]}
            </p>
          </div>

          {effectiveMode === 'video' ? (
            <div className="border-edge flex flex-col gap-2 border-t pt-2">
              <div className="inspector-row">
                <label>Heal pre-burned dark stars</label>
                <Switch
                  checked={healDarkMarks}
                  onCheckedChange={(v) =>
                    editDoc((d) => void (d.healDarkMarks = v), 'Toggle dark-star healing')
                  }
                  ariaLabel="Heal pre-burned dark stars"
                />
              </div>
              <p className="hint m-0 -mt-1">
                Detects baked dark 4-point marks (negative polarity) and repairs strictly inside the star silhouette.
              </p>
              <Field label="Local 2× Video Upscale">
                <Select<VideoUpscaleMode>
                  value={videoUpscaleMode}
                  onValueChange={(v) =>
                    editDoc((d) => void (d.videoUpscaleMode = v), 'Change watermark video upscale mode')
                  }
                  ariaLabel="Watermark video upscale mode"
                  options={UPSCALE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                />
              </Field>
              <p className="hint m-0 -mt-1" data-testid="wm-video-upscale-no-key">
                <strong className="status-success">No API key required</strong> · 100% local WGSL / WebGL2 / CPU fallback.
              </p>
            </div>
          ) : null}

          {detectionMode === 'guided' ? (
            <div className="border-edge flex flex-col gap-1 border-t pt-2">
              <Field label="Target corner">
                <Select<'bottom-right' | 'bottom-left'>
                  value={starCorner}
                  onValueChange={setStarCorner}
                  ariaLabel="Target sparkle corner"
                  options={[
                    { value: 'bottom-right', label: 'Bottom-right corner' },
                    { value: 'bottom-left', label: 'Bottom-left corner' },
                  ]}
                />
              </Field>
      {(
        [
          [`Strength (α) ${Math.round(starStrength * 100)}%`, starStrength, 0.5, 1.4, 0.02, 'Star strength', 'strength', 'Adjust star strength'],
          [`Size ${(starAdjustment.scale ?? 1).toFixed(2)}×`, starAdjustment.scale ?? 1, 0.75, 1.35, 0.02, 'Star scale', 'scale', 'Adjust star size'],
          [`Nudge X ${starAdjustment.dx ?? 0} px`, starAdjustment.dx ?? 0, -8, 8, 0.5, 'Nudge star X', 'dx', 'Nudge star X'],
          [`Nudge Y ${starAdjustment.dy ?? 0} px`, starAdjustment.dy ?? 0, -8, 8, 0.5, 'Nudge star Y', 'dy', 'Nudge star Y'],
        ] as const
      ).map(([l, v, mn, mx, st, ar, k, msg]) => (
        <Field key={k} label={l}>
          <Slider value={v} min={mn} max={mx} step={st} ariaLabel={ar} onValueChange={(nv) => editDoc((d) => { d.starAdjustment = { dx: 0, dy: 0, scale: 1, strength: 1, ...(d.starAdjustment ?? {}), [k]: nv } }, msg)} />
        </Field>
      ))}
              <Button
                variant="ghost"
                small
                onClick={() =>
                  editDoc((d) => {
                    d.starAdjustment = { dx: 0, dy: 0, scale: 1, strength: 1 }
                  }, 'Reset guided star adjustments')
                }
              >
                <RotateCcw size={12} aria-hidden /> Reset adjustments
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {detectionMode === 'manual' ? (
        <>
          <p className="section-title mb-2">Regions ({doc.regions.length}/16)</p>
          {doc.regions.length === 0 ? (
            <p className="hint mb-3">
              Add a preset for common Gemini / Veo mark positions, or a manual region, then drag it over the mark.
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
                    {(
                      [
                        [`X ${(r.x * 100).toFixed(1)}%`, r.x, 0, 1 - r.w, 0.002, 'Region X', 'x', 'Move region'],
                        [`Y ${(r.y * 100).toFixed(1)}%`, r.y, 0, 1 - r.h, 0.002, 'Region Y', 'y', 'Move region'],
                        [`Width ${(r.w * 100).toFixed(1)}%`, r.w, 0.005, 1 - r.x, 0.002, 'Region width', 'w', 'Resize region'],
                        [`Height ${(r.h * 100).toFixed(1)}%`, r.h, 0.005, 1 - r.y, 0.002, 'Region height', 'h', 'Resize region'],
                        [`Edge feather ${(r.feather * 100).toFixed(2)}%`, r.feather, 0, 0.05, 0.001, 'Region feather', 'feather', 'Feather region'],
                      ] as const
                    ).map(([label, value, min, max, step, aria, key, msg]) => (
                      <Field key={key} label={label}>
                        <Slider
                          value={value}
                          min={min}
                          max={max}
                          step={step}
                          ariaLabel={aria}
                          onValueChange={(v) => updateRegion(r.id, key === 'feather' ? { feather: v } : { [key]: v, preset: 'manual' }, msg)}
                        />
                      </Field>
                    ))}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>

          <div className="mb-3">
            <Field label="Mark type" hint="Auto detects text/logo vs corner sparkle. Use Text / Logo for wordmarks like ForgeStudio or channel bugs.">
              <Select<BoundedMarkTypeHint>
                value={doc.markTypeHint ?? 'auto'}
                onValueChange={(v) => editDoc((d) => void (d.markTypeHint = v), 'Change manual mark type')}
                ariaLabel="Manual mark type"
                options={[
                  { value: 'auto', label: 'Auto (text/logo vs sparkle)' },
                  { value: 'text-logo', label: 'Text / Logo (Criminisi or diffusion)' },
                  { value: 'corner-sparkle', label: 'Corner Sparkle (optical alpha)' },
                ]}
              />
            </Field>
          </div>

          <div className="mb-3">
            <div className="inspector-row">
              <label>Full box fill (opaque object)</label>
              <Switch
                checked={Boolean(doc.manualFullBox)}
                onCheckedChange={(v) =>
                  editDoc(
                    (d) => void (d.manualFullBox = v),
                    'Toggle full-box manual fill',
                  )
                }
                ariaLabel="Full box fill (opaque object)"
              />
            </div>
            <p className="hint mt-1">
              Off (default) isolates the exact watermark silhouette inside your closed box. Turn on to reconstruct the entire box.
            </p>
          </div>

          <p className="section-title mb-2">Method</p>
          <Field label="Reconstruction" hint="Patch match uses Criminisi edge-priority fill (best for text over roofs/edges); diffusion smooths flat skies.">
            <Select<InpaintMethod>
              value={doc.method}
              onValueChange={(m) => editDoc((d) => void (d.method = m), 'Change method')}
              ariaLabel="Reconstruction method"
              options={[
                { value: 'patch', label: 'Patch match — Criminisi edges (text default)' },
                { value: 'diffusion', label: 'Diffusion — smooth (flat skies)' },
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
              <p className="hint mt-1">Blends regions toward the previous frame to reduce flicker.</p>
            </div>
          ) : null}
        </>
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
                  onClick={() => {
                    clearLiveVideo()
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
                  }}
                >
                  <Trash2 size={11} />
                </Button>
              </li>
            )
          })}
        </ul>
      </div>
    </>
  ) : null

  const renderModeSwitch = (prominent = false) => (
    <div
      className={`border-edge flex items-center border ${prominent ? 'surface-bar rounded-xl p-1 shadow-xs' : 'surface-muted-bar rounded-lg p-0.5'}`}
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
            className={`inline-flex items-center gap-1.5 font-medium transition-colors ${prominent ? 'min-h-10 rounded-lg px-4 py-1.5 text-xs font-semibold' : 'rounded-md px-2.5 py-1 text-xs'}`}
            style={{
              background: active ? (prominent ? 'var(--primary)' : 'var(--surface)') : 'transparent',
              color: active ? (prominent ? 'var(--primary-foreground)' : 'var(--foreground)') : 'var(--muted-foreground)',
            }}
          >
            <Icon size={prominent ? 14 : 13} aria-hidden />
            {label}
          </button>
        )
      })}
    </div>
  )

  const renderCompareSwitch = (mobile = false) => (
    <div
      className={`border-edge flex items-center rounded-lg border ${mobile ? 'surface-muted-bar p-0.5' : 'flex-wrap'}`}
      role="group"
      aria-label="Compare mode"
    >
      {(mobile
        ? ([['split', 'Split'], ['original', 'Original'], ['result', 'Cleaned']] as const)
        : ([['split', 'Split'], ['side-by-side', 'Before / after'], ['original', 'Original'], ['result', 'Result']] as const)
      ).map(([mode, label]) => (
        <button
          key={mode}
          type="button"
          aria-pressed={compareMode === mode}
          onClick={() => setCompareMode(mode)}
          className={mobile ? 'seg-btn px-2.5' : 'px-2 py-1 text-xs'}
          style={mobile ? undefined : {
            background: compareMode === mode ? 'var(--surface-hover)' : 'transparent',
            color: compareMode === mode ? 'var(--foreground)' : 'var(--muted-foreground)',
            fontWeight: compareMode === mode ? 600 : undefined,
          }}
        >
          {label}
        </button>
      ))}
    </div>
  )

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

      {!hasMedia ? (
        /* Zero-State Stage: Single centered card, no toolbar controls or empty inspector */
        <div
          className="bg-canvas flex flex-1 flex-col items-center justify-center gap-4 overflow-y-auto p-4 sm:p-6"
        >
          {renderModeSwitch(true)}

          <div data-testid="watermark-empty-card" className="panel empty-card shadow-sm sm:p-8">
            <span className="empty-icon">
              <Eraser size={22} aria-hidden />
            </span>
            <h1 className="text-heading text-xl font-semibold tracking-tight sm:text-2xl">
              Remove visible marks <span className="text-accent-strong font-serif-italic">locally</span>
            </h1>
            <p className="text-sm text-muted">
              {effectiveMode === 'video'
                ? 'Import a video you have rights to clean — frames decode, clean, and re-encode 100% on your device.'
                : 'Import images you have rights to clean — auto corner-sparkle detection preserves underlying text and detail.'}
            </p>
            <div className="mt-1 flex w-full flex-col items-center justify-center gap-2 sm:w-auto sm:flex-row">
              <Button
                variant="primary"
                className="min-h-12 w-full sm:w-auto sm:px-6"
                disabled={importing}
                onClick={() => importInputRef.current?.click()}
              >
                <Upload size={16} aria-hidden /> {effectiveMode === 'video' ? 'Import Video' : 'Import Images'}
              </Button>
              <Button
                variant="outline"
                className="min-h-12 w-full sm:w-auto sm:px-5"
                disabled={importing}
                onClick={() => void handleTrySample()}
              >
                <Sparkles size={15} aria-hidden /> Try Sample
              </Button>
            </div>
            <p className="text-xs font-medium text-muted">
              Zero uploads · 4× Loupe · Lossless PNG
            </p>
          </div>
        </div>
      ) : (
        /* Active Workspace (Media Loaded) */
        <>
          {/* Mobile Slim Top Bar (<lg) */}
          <div className="surface-bar flex items-center justify-between gap-2 border-b px-3 py-1.5 lg:hidden">
            {renderCompareSwitch(true)}
            <div className="flex items-center gap-1.5">
              {activeStarMask && detectionMode !== 'manual' ? (
                <span
                  className="chip-accent rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums"
                >
                  {Math.round(activeStarMask.confidence * 100)}%
                </span>
              ) : null}
              <Button
                variant="ghost"
                iconOnly
                small
                aria-label="Reset watermark media"
                onClick={resetMedia}
              >
                <X size={15} aria-hidden />
              </Button>
            </div>
          </div>

          {/* Desktop Toolbar (lg+) */}
          <div className="surface-bar hidden flex-wrap items-center gap-1.5 border-b px-3 py-2 lg:flex">
            {renderModeSwitch()}
            <Tooltip label="Import images or a video">
              <Button variant="outline" disabled={importing} onClick={() => importInputRef.current?.click()}>
                <Upload size={14} aria-hidden />
                <span>Import media</span>
              </Button>
            </Tooltip>
            {WM_PRESETS.map(([id, label, tip]) => {
              const active = detectionMode === 'guided' && activePreset === id
              return (
                <Tooltip key={id} label={tip}>
                  <Button
                    variant={active ? 'secondary' : 'outline'}
                    small
                    aria-pressed={active}
                    onClick={() => void addPreset(id)}
                  >
                    <Sparkles size={13} aria-hidden /> {label}
                  </Button>
                </Tooltip>
              )
            })}
            <Button variant="outline" small onClick={addManual} disabled={(doc?.regions.length ?? 0) >= 16}>
              <Crop size={13} aria-hidden /> Manual region
            </Button>
            <Button
              variant={showLoupe ? 'secondary' : 'outline'}
              small
              aria-pressed={showLoupe}
              onClick={() => setShowLoupe((v) => !v)}
            >
              <ZoomIn size={13} aria-hidden /> 4× Corner loupe
            </Button>
            <span className="bg-edge mx-1 h-5 w-px" />
            {renderCompareSwitch(false)}
            <div className="ml-auto flex items-center gap-2">
              {authorized ? (
                <span className="badge status-success">
                  <ShieldCheck size={12} aria-hidden /> Authorized
                </span>
              ) : (
                <span className="badge status-warning">
                  <AlertTriangle size={12} aria-hidden /> Authorization required
                </span>
              )}
              <Tooltip label="Reset workspace">
                <Button variant="ghost" small aria-label="Reset watermark media" onClick={resetMedia}>
                  <RotateCcw size={13} aria-hidden /> Reset
                </Button>
              </Tooltip>
              <Button variant="primary" onClick={startCleanupAction} disabled={!canClean}>
                <Sparkles size={14} aria-hidden /> Clean {effectiveMode === 'image' ? 'images' : 'video'}
              </Button>
            </div>
          </div>

          {/* Auto-detect optical telemetry pill */}
          {detectionMode !== 'manual' ? (
            <div
              className="surface-muted-bar hidden flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-xs lg:flex"
            >
              {isDetectingStar ? (
                <span className="text-muted inline-flex items-center gap-2">
                  <span className="bg-accent inline-block h-2 w-2 rounded-full motion-safe:animate-pulse" />
                  Scanning for Gemini / Veo sparkle…
                </span>
              ) : activeStarMask ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-medium" style={{ background: 'var(--accent-strong)', color: 'var(--accent-foreground)' }}>
                    <span className="inline-block h-1.5 w-1.5 rounded-full bg-current motion-safe:animate-pulse" aria-hidden />
                    Gemini / Veo Mark Detected · <span className="tabular-nums">{Math.round(activeStarMask.confidence * 100)}%</span>
                  </span>
                  <span className="text-muted font-mono text-[11px] tabular-nums">
                    {activeStarMask.source === 'temporal-video' ? 'Temporal fit' : 'Gradient fit'} · ({Math.round(activeStarMask.cx)}, {Math.round(activeStarMask.cy)}) · r={Math.round(activeStarMask.radius)}px
                    {detectedStar.elapsedMs ? ` · ${Math.round(detectedStar.elapsedMs)} ms` : ''}
                  </span>
                </div>
              ) : (
                <span className="text-muted">
                  No sparkle detected{detectedStar.reason ? ` (${detectedStar.reason})` : ''} — try a preset or Manual mode.
                </span>
              )}
              {effectiveMode === 'video' && doc && !videoExportOpen && liveVideo?.status !== 'encoding' ? (
                <Button
                  variant="ghost"
                  small
                  onClick={() => {
                    if (!authorized) {
                      setConfirmAuthorize(true)
                      return
                    }
                    if (ensureVideoDocForExport()) setVideoExportOpen(true)
                  }}
                >
                  Export options…
                </Button>
              ) : null}
            </div>
          ) : null}

          {/* Mobile Video RAM Advisory (<768px) */}
          {effectiveMode === 'video' && !mobileRamDismissed ? (
            <div
              className="border-edge text-fg flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs md:hidden"
              style={{ background: 'var(--warning-muted-bg)' }}
              role="note"
            >
              <span>
                <strong>Mobile memory advisory:</strong> Video watermark export runs in browser RAM.
              </span>
              <Button variant="outline" small onClick={() => setMobileRamDismissed(true)}>
                Try anyway
              </Button>
            </div>
          ) : null}

          {/* Active Body */}
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
            <div className="flex min-h-0 min-w-0 flex-1 flex-col lg:overflow-hidden">
              <div className="bg-canvas flex min-h-56 flex-1 flex-wrap items-center justify-center gap-4 overflow-auto p-4 lg:min-h-0">
                {liveVideo?.status === 'done' && liveVideo.origUrl && liveVideo.cleanedUrl ? (
                  <div className="flex w-full max-w-5xl flex-col items-center gap-3">
                    <SyncedVideoComparePlayer
                      origUrl={liveVideo.origUrl}
                      cleanedUrl={liveVideo.cleanedUrl}
                      compareMode={compareMode}
                      splitPct={splitPct}
                      onSplitChange={setSplitPct}
                      duration={liveVideo.result?.duration ?? firstAsset?.duration ?? 5}
                    />
                    {liveVideo.result ? (
                      <div className="surface-bar flex w-full flex-col gap-2 rounded-lg border p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="status-success text-xs font-medium">
                              ✓ Verified {liveVideo.result.videoCodec.toUpperCase()} · {liveVideo.result.width}×{liveVideo.result.height} · {liveVideo.result.frameCount} frames · {formatBytes(liveVideo.result.bytes)}
                            </span>
                            {liveVideo.result.watermarkQa ? (
                              <span
                                data-testid="live-video-qa-score"
                                className={`badge font-mono text-[11px] font-semibold ${
                                  liveVideo.result.watermarkQa.burnInRiskFrames > 0
                                    ? 'status-danger'
                                    : liveVideo.result.watermarkQa.ghostFrames > 0
                                      ? 'status-warning'
                                      : 'status-success'
                                }`}
                              >
                                Residual QA {liveVideo.result.watermarkQa.avgScore}/100
                                {liveVideo.result.watermarkQa.healedDarkFrames > 0
                                  ? ` · ${liveVideo.result.watermarkQa.healedDarkFrames} dark healed`
                                  : ''}
                              </span>
                            ) : null}
                            {liveVideo.result.upscaleBackend ? (
                              <span className="badge font-mono text-[11px] status-success">
                                Upscaled ({liveVideo.result.upscaleBackend})
                              </span>
                            ) : null}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <Button variant="outline" small onClick={clearLiveVideo}>
                              <RotateCcw size={12} aria-hidden /> Back to frame preview
                            </Button>
                            {!liveVideo.result.upscaleBackend && activeProject?.videoDoc && activeProject.videoDoc.width * 2 <= 7680 && activeProject.videoDoc.height * 2 <= 7680 ? (
                              <Button
                                variant="secondary"
                                small
                                data-testid="wm-done-upscale-2x"
                                onClick={() => void runLiveVideoClean(videoUpscaleMode === 'off' ? 'fast-2x' : videoUpscaleMode)}
                              >
                                <Sparkles size={13} aria-hidden /> Upscale 2× ({activeProject.videoDoc.width * 2}×{activeProject.videoDoc.height * 2})
                              </Button>
                            ) : null}
                            <Button
                              variant="primary"
                              small
                              onClick={() => {
                                if (!liveVideo.result?.blob) return
                                const ext = liveVideo.target?.startsWith('webm') ? 'webm' : 'mp4'
                                downloadBlob(
                                  liveVideo.result.blob,
                                  `${safeFilename(baseName(activeProject?.name ?? 'video'))}-cleaned${liveVideo.result.upscaleBackend ? '-2x' : ''}.${ext}`,
                                )
                              }}
                            >
                              <Download size={13} aria-hidden /> Download {liveVideo.target?.startsWith('webm') ? 'WebM' : 'MP4'}
                            </Button>
                          </div>
                        </div>
                        <ForgeSocialCallout />
                      </div>
                    ) : null}
                  </div>
                ) : compareMode === 'split' ? (
                  <figure className="m-0 flex max-w-full flex-col items-center gap-2">
                    <div ref={splitFrameRef} className="relative inline-block max-w-full select-none">
                      <canvas
                        ref={resultCanvasRef}
                        className="border-accent block max-h-[56vh] max-w-full rounded-lg border-2 shadow-lg"
                        onPointerDown={onCanvasPointerDown}
                        onPointerMove={onCanvasPointerMove}
                        onPointerUp={onCanvasPointerUp}
                        aria-label="Cleaned result preview"
                      />
                      <canvas
                        ref={sourceCanvasRef}
                        className="border-edge absolute inset-0 block h-full w-full rounded-lg border-2"
                        style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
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
                          className="text-fg surface-bar border-accent absolute left-1/2 top-1/2 flex h-7 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border text-[10px] font-bold shadow"
                          aria-hidden
                        >
                          ||
                        </span>
                      </div>
                      <span className="split-badge left-2 shadow-sm">Original</span>
                      <span className="split-badge right-2 shadow-sm">Result</span>
                    </div>
                    <div className="flex w-full max-w-sm items-center gap-2.5">
                      <span className="text-muted shrink-0 text-[11px]">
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
                      <span className="text-muted shrink-0 text-[11px]">
                        Result
                      </span>
                    </div>
                    <figcaption className="text-muted text-xs">
                      {doc.mode === 'video'
                        ? videoTime <= 0.1
                          ? 'First frame with regions — drag split bar or regions'
                          : `Frame at ${videoTime.toFixed(1)}s with regions — drag split bar or regions`
                        : 'Split comparison — drag divider to compare, drag regions to adjust'}
                    </figcaption>
                  </figure>
                ) : (
                  <div className="flex w-full max-w-5xl flex-wrap items-center justify-center gap-4">
                    {/* Original / mask editor */}
                    {compareMode !== 'result' ? (
                      <figure
                        className={`m-0 flex flex-col items-center gap-1 ${compareMode === 'side-by-side' ? 'min-w-60 flex-1 sm:max-w-1/2' : 'max-w-full'}`}
                      >
                        <canvas
                          ref={sourceCanvasRef}
                          className="border-edge max-h-[48vh] max-w-full rounded-lg border-2 object-contain shadow-lg"
                          onPointerDown={onCanvasPointerDown}
                          onPointerMove={onCanvasPointerMove}
                          onPointerUp={onCanvasPointerUp}
                          aria-label="Region mask editor — drag regions, drag corners to resize"
                        />
                        <figcaption className="text-muted text-xs">
                          {doc.mode === 'image'
                            ? 'Original with regions'
                            : videoTime <= 0.1
                              ? 'First frame with regions'
                              : `Frame at ${videoTime.toFixed(1)}s with regions`}{' '}
                          {activeStarMask && detectionMode !== 'manual' ? '— star contour detected' : '— drag to move, corner to resize'}
                        </figcaption>
                      </figure>
                    ) : null}
                    {/* Result preview */}
                    {compareMode !== 'original' ? (
                      <figure
                        className={`m-0 flex flex-col items-center gap-1 ${compareMode === 'side-by-side' ? 'min-w-60 flex-1 sm:max-w-1/2' : 'max-w-full'}`}
                      >
                        <canvas
                          ref={resultCanvasRef}
                          className="border-accent max-h-[48vh] max-w-full rounded-lg border-2 object-contain shadow-lg"
                          aria-label="Cleaned result preview"
                        />
                        <figcaption className="text-fg text-xs font-medium" data-testid="watermark-result-caption">
                          {liveVideo?.status === 'encoding'
                            ? 'Processed (live frame stream)'
                            : (
                                {
                                  'optical-alpha': 'Processed (optical star mask)',
                                  'masked-criminisi': 'Result preview — Text mask · Patch match (Criminisi)',
                                  'masked-diffusion': 'Result preview — Text mask · Diffusion',
                                  'full-box-patch': 'Result preview — Full box · Patch match',
                                  'full-box-diffusion': 'Result preview — Full box · Diffusion',
                                  none: 'Result preview',
                                } as const
                              )[executedPreviewMode]}
                        </figcaption>
                      </figure>
                    ) : null}
                  </div>
                )}
              </div>

              {/* Live side-by-side encoding progress strip */}
              {liveVideo?.status === 'encoding' ? (
                <div
                  className="surface-bar flex shrink-0 flex-wrap items-center gap-3 border-t px-3 py-2"
                  role="status"
                >
                  <span className="bg-accent inline-block h-2 w-2 rounded-full motion-safe:animate-pulse" />
                  <span className="text-fg text-xs font-medium">
                    {liveVideo.phase} ({Math.round(liveVideo.progress * 100)}%)
                  </span>
                  <div className="min-w-36 flex-1">
                    <Progress value={liveVideo.progress} ariaLabel="Live video cleaning progress" />
                  </div>
                  <Button
                    variant="ghost"
                    small
                    onClick={() => {
                      liveCancelRef.current.cancelled = true
                      liveCancelRef.current.reason = 'Cancelled by user'
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              ) : null}

              {/* 4× Corner Magnifier Loupe */}
              {showLoupe && liveVideo?.status !== 'done' ? (
                <StarCornerLoupe
                  cleanSourceBitmap={sourceBitmap}
                  resultCanvasRef={resultCanvasRef}
                  starMask={activeStarMask}
                  regions={doc.regions}
                  fullW={sourceBitmap?.width ?? firstAsset?.width ?? 0}
                  fullH={sourceBitmap?.height ?? firstAsset?.height ?? 0}
                  refreshTick={previewTick}
                  qa={previewQa}
                  onNudge={(dx, dy) =>
                    editDoc(
                      (d) => {
                        const cur = d.starAdjustment ?? { dx: 0, dy: 0, scale: 1, strength: 1 }
                        d.starAdjustment = {
                          ...cur,
                          dx: clamp((cur.dx ?? 0) + dx, -40, 40),
                          dy: clamp((cur.dy ?? 0) + dy, -40, 40),
                        }
                      },
                      'Nudge sparkle mask',
                    )
                  }
                />
              ) : null}

              {/* Video frame scrubber */}
              {doc.mode === 'video' && liveVideo?.status !== 'done' && liveVideo?.status !== 'encoding' ? (
                <div className="surface-bar flex shrink-0 items-center gap-3 border-t px-3 py-2">
                  <span className="text-muted shrink-0 text-xs font-medium">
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
                  <span className="text-muted shrink-0 font-mono text-xs tabular-nums">
                    {videoTime.toFixed(1)}s / {(firstAsset?.duration ?? 5).toFixed(1)}s
                  </span>
                </div>
              ) : null}

          {/* Batch results */}
          {results.length > 0 ? (
            <div className="surface-bar shrink-0 border-t p-3">
              <p className="section-title mb-2">Batch results</p>
              <ul className="flex flex-wrap gap-2">
                {results.map((r) => (
                  <li key={r.id} className="panel flex items-center gap-2 p-2">
                    {r.ok && r.result ? (
                      <>
                        <span className="max-w-40 truncate text-xs font-medium">{r.name}</span>
                        <span className="text-muted text-[10px]">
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

          {/* Info / limitations (desktop compact bar) */}
          <div className="surface-bar hidden shrink-0 border-t px-3 py-2 lg:block">
            <p className="text-muted flex items-start gap-1.5 text-[11px]">
              <Info size={12} aria-hidden className="mt-0.5 shrink-0" />
              <span>Estimate only — removes visible corner marks; never removes invisible provenance signals (SynthID, C2PA).</span>
            </p>
          </div>
        </div>

        {/* Desktop Inspector Sidebar (lg+ only, hidden when !hasMedia) */}
        <aside className="surface-bar hidden h-full w-80 shrink-0 overflow-y-auto border-l lg:block">
          <div className="p-3">{inspectorBody}</div>
        </aside>
          </div>

          {/* Mobile Action Dock & Sticky Clean CTA (<lg) */}
          <div className="border-edge glass-dock flex shrink-0 flex-col gap-2 border-t p-2.5 lg:hidden">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <Button variant="outline" small onClick={() => setMobileSheetOpen(true)}>
                <SlidersHorizontal size={13} aria-hidden /> Presets &amp; Finish
              </Button>
              <Button variant={showLoupe ? 'secondary' : 'outline'} small aria-pressed={showLoupe} onClick={() => setShowLoupe((v) => !v)}>
                <ZoomIn size={13} aria-hidden /> 4× Loupe
              </Button>
              <Button variant="outline" small disabled={importing} onClick={() => importInputRef.current?.click()}>
                <Upload size={13} aria-hidden /> Replace
              </Button>
            </div>
            <Button variant="primary" className="min-h-12 w-full" onClick={startCleanupAction} disabled={!canClean}>
              <Sparkles size={15} aria-hidden /> Clean &amp; Export Locally
            </Button>
          </div>

          {/* Mobile Presets, Finish & Inspector Bottom Sheet (<lg) */}
          <MobileBottomSheet open={mobileSheetOpen} onOpenChange={setMobileSheetOpen} title="Presets & Cleanup Finish">
            {doc ? (
              <div className="flex flex-col gap-3">
                <div className="grid grid-cols-2 gap-1.5">
                  {WM_PRESETS.map(([id, label]) => {
                    const active = detectionMode === 'guided' && activePreset === id
                    return (
                      <Button key={id} variant={active ? 'secondary' : 'outline'} small aria-pressed={active} onClick={() => void addPreset(id)}>
                        <Sparkles size={12} aria-hidden /> {label}
                      </Button>
                    )
                  })}
                  <Button variant="outline" small disabled={(doc.regions.length ?? 0) >= 16} onClick={addManual}>
                    <Crop size={12} aria-hidden /> Manual region
                  </Button>
                </div>
                {inspectorBody}
              </div>
            ) : null}
          </MobileBottomSheet>
        </>
      )}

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
          <p className="text-muted mt-2 text-sm">
            {busy}
          </p>
        </Dialog>
      ) : null}

      {/* Video export dialog (manual video cleanup & advanced options) */}
      {videoExportOpen && activeProject?.videoDoc ? (
        <VideoExportDialog
          project={activeProject}
          doc={activeProject.videoDoc}
          capabilities={capabilities}
          duration={totalDuration(activeProject.videoDoc.clips)}
          starMask={detectionMode !== 'manual' ? activeStarMask : null}
          starStrength={starStrength}
          starFinish={activeStarFinish}
          onPreviewFrame={drawPreviewToResult}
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
        message="Switching modes clears loaded media and regions from this view. Continue?"
        confirmLabel="Switch mode"
        danger
        onConfirm={() => {
          if (!confirmModeSwitch) return
          const nextMode = confirmModeSwitch
          setConfirmModeSwitch(null)
          setPendingMode(nextMode)
          clearLiveVideo()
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
        message="I confirm I own or have rights to edit this media. Reconstruction is an estimate and invisible provenance signals (SynthID, C2PA) are not removed."
        confirmLabel="I have the rights — continue"
        onConfirm={() => {
          editDoc(
            (d) => void (d.authorizedAt = Date.now()),
            'Authorize Watermark Studio',
          )
          if (doc?.mode === 'video') {
            if (activeStarMask && detectionMode !== 'manual') {
              void runLiveVideoClean()
            } else if (ensureVideoDocForExport()) {
              setVideoExportOpen(true)
            }
          } else {
            void runImageBatch()
          }
        }}
      />
    </div>
  )
}
