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
import {
  detectImageSparkleOffscreen,
  detectVideoSparkleOffscreen,
  processImageBatch,
  inpaintPreview,
  type BatchResult,
} from '@/engine/watermark/process'
import {
  buildAdjustedStarMask,
  type StarAlphaMask,
  type StarAdjustment,
  type StarFinishMode,
} from '@/engine/watermark/star-alpha'
import { exportVideo, ExportError, preflightExport, type VideoExportResult } from '@/engine/video/export'
import { ENCODE_TARGETS, type VideoEncodeTarget } from '@/engine/capabilities'
import { getAssetBlob } from '@/engine/projects/io'
import { getSourceBitmap, decodeVideoPreviewFrame } from '@/engine/media/bitmap-cache'
import { makeClip, totalDuration } from '@/engine/video/timeline-model'
import { VideoExportDialog } from '@/features/video-editor/VideoExportDialog'
import { StarCornerLoupe, drawStarContourOverlay, SyncedVideoComparePlayer } from './StarCornerLoupe'
import { useImportFiles } from '@/features/import/use-import'
import type { InpaintMethod } from '@/engine/watermark/types'
import { uid, clamp, formatBytes, downloadBlob, safeFilename, baseName, CancelledError } from '@/shared/utils'
import { Button, Tooltip, Slider, Switch, Field, Dialog, Progress, ConfirmDialog, Select, ForgeSocialCallout, MobileBottomSheet } from '@/design-system/components'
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
  ZoomIn,
  SlidersHorizontal,
  Crosshair,
  RotateCcw,
  X,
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
  const [showLoupe, setShowLoupe] = useState(false)
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false)
  const [previewTick, setPreviewTick] = useState(0)
  const [starCorner, setStarCorner] = useState<'bottom-right' | 'bottom-left'>('bottom-right')
  const [scanTrigger, setScanTrigger] = useState(0)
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
                method: 'diffusion',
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
      clearLiveVideo()
      editDoc(
        (d) => {
          d.detectionMode = 'manual'
          if (d.regions.length >= 16) return
          d.regions.push(region)
        },
        'Add preset region',
      )
      setSelectedRegionId(region.id)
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

  const effectiveCorner: 'bottom-right' | 'bottom-left' | 'auto' =
    detectionMode === 'guided' ? starCorner : firstAsset?.kind === 'video' ? starCorner : 'auto'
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

    if (firstAsset.kind === 'video') {
      const videoCorner: 'bottom-right' | 'bottom-left' = effectiveCorner === 'bottom-left' ? 'bottom-left' : 'bottom-right'
      void getAssetBlob(firstAssetId).then(async (blob) => {
        if (!blob || cancelled) return
        try {
          const w = firstAsset.width ?? 1280
          const h = firstAsset.height ?? 720
          const dur = firstAsset.duration ?? 5
          const { detection } = await detectVideoSparkleOffscreen(blob, dur, w, h, detToken, videoCorner)
          if (cancelled) return
          setDetectedStar({
            assetId: firstAssetId,
            corner: effectiveCorner,
            scanKey: scanTrigger,
            mask: detection.detected ? detection.mask : null,
            reason: detection.reason,
            elapsedMs: detection.elapsedMs,
          })
        } catch (err) {
          if (cancelled || err instanceof CancelledError) return
          setDetectedStar({
            assetId: firstAssetId,
            corner: effectiveCorner,
            scanKey: scanTrigger,
            mask: null,
            reason: err instanceof Error ? err.message : 'Sparkle scan failed',
          })
        }
      })
    } else if (imgDetectBitmap) {
      void detectImageSparkleOffscreen(imgDetectBitmap, detToken, effectiveCorner)
        .then(({ detection }) => {
          if (cancelled) return
          setDetectedStar({
            assetId: firstAssetId,
            corner: effectiveCorner,
            scanKey: scanTrigger,
            mask: detection.detected ? detection.mask : null,
            reason: detection.reason,
            elapsedMs: detection.elapsedMs,
          })
        })
        .catch((err) => {
          if (cancelled || err instanceof CancelledError) return
          setDetectedStar({
            assetId: firstAssetId,
            corner: effectiveCorner,
            scanKey: scanTrigger,
            mask: null,
            reason: err instanceof Error ? err.message : 'Sparkle scan failed',
          })
        })
    }

    return () => {
      cancelled = true
      detToken.cancelled = true
    }
  }, [firstAssetId, firstAsset, imgDetectBitmap, detectionMode, effectiveCorner, scanTrigger])

  const starAdjustment: StarAdjustment = useMemo(
    () => doc?.starAdjustment ?? { dx: 0, dy: 0, scale: 1, strength: 1 },
    [doc?.starAdjustment],
  )
  const starStrength = starAdjustment.strength ?? 1
  const activeStarFinish: StarFinishMode = doc?.starFinish ?? (effectiveMode === 'video' ? 'balanced' : 'optical')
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
      const id = window.setTimeout(() => setPreviewTick((t) => t + 1), 0)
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
      activeStarMask ? { mask: activeStarMask, strength: starStrength, finish: activeStarFinish } : null,
    )
      .then(() => {
        if (!previewCancel.cancelled) setPreviewTick((t) => t + 1)
      })
      .catch(() => undefined)
    return () => {
      previewCancel.cancelled = true
    }
  }, [sourceBitmap, doc, compareMode, activeStarMask, starStrength, activeStarFinish, detectionMode, liveVideo?.status])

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
        regions: doc.detectionMode === 'manual' ? doc.regions : [],
        method: doc.method,
        format: 'png',
        quality: 0.95,
        starMask: items.length === 1 ? activeStarMask : null,
        starStrength,
        starFinish: activeStarFinish,
        autoDetectStar: doc.detectionMode !== 'manual',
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
  }, [doc, cancelRef, assets, toast, activeStarMask, starStrength, activeStarFinish])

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

  const runLiveVideoClean = useCallback(async () => {
    const vDoc = ensureVideoDocForExport()
    const liveProj = useProjectStore.getState().project
    const liveDoc = liveProj?.watermarkDoc
    if (!liveProj || !liveDoc?.authorizedAt) return
    if (!vDoc || vDoc.clips.length === 0) {
      toast('error', 'Import a video clip first before exporting cleaned video.')
      return
    }
    const bestTarget = (ENCODE_TARGETS.find((t) => capabilities?.videoEncoders[t.id])?.id ?? 'mp4-avc') as VideoEncodeTarget
    const origBlob = firstAssetId ? await getAssetBlob(firstAssetId) : null
    if (!origBlob) {
      toast('error', 'Source video blob is unavailable.')
      return
    }

    clearLiveVideo()
    if (compareMode === 'original') setCompareMode('side-by-side')
    liveCancelRef.current = { cancelled: false }
    setLiveVideo({ status: 'encoding', progress: 0.02, phase: 'Preparing encoder & cleaning frames…' })

    try {
      const pre = await preflightExport({
        target: bestTarget,
        quality: 'high',
        width: vDoc.width,
        height: vDoc.height,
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
  }, [activeStarMask, capabilities, clearLiveVideo, compareMode, drawPreviewToResult, ensureVideoDocForExport, firstAssetId, starStrength, activeStarFinish, toast])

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
        className="mb-3 grid grid-cols-3 rounded-lg border p-0.5"
        style={{ borderColor: 'var(--border)', background: 'var(--surface-muted)' }}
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
              className="rounded-md px-2 py-1 text-[11px] font-medium transition-colors"
              style={{
                background: active ? 'var(--surface)' : 'transparent',
                color: active ? 'var(--foreground)' : 'var(--muted-foreground)',
                boxShadow: active ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
              }}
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
              {detectionMode === 'guided' ? <SlidersHorizontal size={13} aria-hidden /> : <Crosshair size={13} aria-hidden />}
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
          <div className="flex flex-col gap-1.5 border-t pt-2" style={{ borderColor: 'var(--border)' }}>
            <span className="text-[11px] font-medium" style={{ color: 'var(--foreground)' }}>
              Cleanup Finish
            </span>
            <div
              className="grid grid-cols-2 gap-1 rounded-lg border p-0.5"
              style={{ borderColor: 'var(--border)', background: 'var(--surface-muted)' }}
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
                    className="rounded-md px-2 py-1 text-[11px] font-medium transition-colors"
                    style={{
                      background: active ? 'var(--surface)' : 'transparent',
                      color: active ? 'var(--foreground)' : 'var(--muted-foreground)',
                      boxShadow: active ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                    }}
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

          {detectionMode === 'guided' ? (
            <div className="flex flex-col gap-1 border-t pt-2" style={{ borderColor: 'var(--border)' }}>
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
              ).map(([label, value, min, max, step, aria, key, msg]) => (
                <Field key={key} label={label}>
                  <Slider
                    value={value}
                    min={min}
                    max={max}
                    step={step}
                    ariaLabel={aria}
                    onValueChange={(v) =>
                      editDoc((d) => {
                        d.starAdjustment = { dx: 0, dy: 0, scale: 1, strength: 1, ...(d.starAdjustment ?? {}), [key]: v }
                      }, msg)
                    }
                  />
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

          <p className="section-title mb-2">Method</p>
          <Field label="Reconstruction" hint="Diffusion smooths surroundings; patch copies matching texture blocks.">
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
      className={`flex items-center border ${prominent ? 'rounded-xl p-1 shadow-xs' : 'rounded-lg p-0.5'}`}
      style={{ borderColor: 'var(--border)', background: prominent ? 'var(--surface)' : 'var(--surface-muted)' }}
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
      className={`flex items-center rounded-lg border ${mobile ? 'p-0.5' : 'flex-wrap'}`}
      style={{ borderColor: 'var(--border)', background: mobile ? 'var(--surface-muted)' : 'transparent' }}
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
          className={mobile ? 'rounded-md px-2.5 py-1 text-xs font-medium' : 'px-2 py-1 text-xs'}
          style={{
            background: compareMode === mode ? (mobile ? 'var(--surface)' : 'var(--surface-hover)') : 'transparent',
            color: compareMode === mode ? 'var(--foreground)' : 'var(--muted-foreground)',
            fontWeight: !mobile && compareMode === mode ? 600 : undefined,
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
          className="flex flex-1 flex-col items-center justify-center gap-4 overflow-y-auto p-4 sm:p-6"
          style={{ background: 'var(--canvas-void)' }}
        >
          {renderModeSwitch(true)}

          <div
            data-testid="watermark-empty-card"
            className="panel flex w-full max-w-md flex-col items-center gap-3 rounded-xl p-6 text-center shadow-sm sm:p-8"
          >
            <span
              className="flex h-12 w-12 items-center justify-center rounded-xl"
              style={{ background: 'var(--accent-soft)', color: 'var(--accent-ink)' }}
            >
              <Eraser size={22} aria-hidden />
            </span>
            <h1 className="text-xl font-semibold tracking-tight sm:text-2xl" style={{ color: 'var(--heading)' }}>
              Remove visible marks <span className="font-serif-italic" style={{ color: 'var(--accent-strong)' }}>locally</span>
            </h1>
            <p className="text-sm" style={{ color: 'var(--muted-foreground)' }}>
              {effectiveMode === 'video'
                ? 'Import a video you have rights to clean — frames decode, clean, and re-encode 100% on your device.'
                : 'Import images you have rights to clean — auto corner-sparkle detection preserves underlying text and detail.'}
            </p>
            <Button
              variant="primary"
              className="mt-1 min-h-12 w-full sm:w-auto sm:px-6"
              disabled={importing}
              onClick={() => importInputRef.current?.click()}
            >
              <Upload size={16} aria-hidden /> {effectiveMode === 'video' ? 'Import Video' : 'Import Images'}
            </Button>
            <p className="text-xs font-medium" style={{ color: 'var(--muted-foreground)' }}>
              Zero uploads · 4× Loupe · Lossless PNG
            </p>
          </div>
        </div>
      ) : (
        /* Active Workspace (Media Loaded) */
        <>
          {/* Mobile Slim Top Bar (<lg) */}
          <div
            className="flex items-center justify-between gap-2 border-b px-3 py-1.5 lg:hidden"
            style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}
          >
            {renderCompareSwitch(true)}
            <div className="flex items-center gap-1.5">
              {activeStarMask && detectionMode !== 'manual' ? (
                <span
                  className="rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums"
                  style={{ background: 'var(--accent-soft)', color: 'var(--accent-ink)' }}
                >
                  {Math.round(activeStarMask.confidence * 100)}%
                </span>
              ) : null}
              <Button
                variant="ghost"
                iconOnly
                small
                aria-label="Reset watermark media"
                onClick={() => {
                  clearLiveVideo()
                  mutate((d) => {
                    d.watermarkDoc = undefined
                    if (d.videoDoc) d.videoDoc = undefined
                  }, { label: 'Reset media' })
                }}
              >
                <X size={15} aria-hidden />
              </Button>
            </div>
          </div>

          {/* Desktop Toolbar (lg+) */}
          <div className="hidden flex-wrap items-center gap-1.5 border-b px-3 py-2 lg:flex" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
            {renderModeSwitch()}
            <Tooltip label="Import images or a video">
              <Button variant="outline" disabled={importing} onClick={() => importInputRef.current?.click()}>
                <Upload size={14} aria-hidden />
                <span>Import media</span>
              </Button>
            </Tooltip>
            {(
              [
                ['gemini-image', 'Gemini image mark preset (bottom-right)', 'Gemini image mark'],
                ['gemini-video', 'Veo / Flow video mark preset (bottom-right)', 'Veo video mark'],
                ['bottom-left', 'Bottom-left corner mark preset', 'Bottom-left mark'],
              ] as const
            ).map(([id, tip, label]) => (
              <Tooltip key={id} label={tip}>
                <Button variant="outline" small disabled={(doc?.regions.length ?? 0) >= 16} onClick={() => void addPreset(id)}>
                  <ScanSearch size={13} aria-hidden /> {label}
                </Button>
              </Tooltip>
            ))}
            <Button variant="outline" small onClick={addManual} disabled={(doc?.regions.length ?? 0) >= 16}>
              <SquareDashedMousePointer size={13} aria-hidden /> Manual region
            </Button>
            <Button
              variant={showLoupe ? 'secondary' : 'outline'}
              small
              aria-pressed={showLoupe}
              onClick={() => setShowLoupe((v) => !v)}
            >
              <ZoomIn size={13} aria-hidden /> 4× Corner loupe
            </Button>
            <span className="mx-1 h-5 w-px" style={{ background: 'var(--border)' }} />
            {renderCompareSwitch(false)}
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
              <Button variant="primary" onClick={startCleanupAction} disabled={!canClean}>
                <Sparkles size={14} aria-hidden /> Clean {effectiveMode === 'image' ? 'images' : 'video'}
              </Button>
            </div>
          </div>

          {/* Auto-detect optical telemetry pill */}
          {detectionMode !== 'manual' ? (
            <div
              className="hidden flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-xs lg:flex"
              style={{ borderColor: 'var(--border)', background: 'var(--surface-muted)' }}
            >
              {isDetectingStar ? (
                <span className="inline-flex items-center gap-2" style={{ color: 'var(--muted-foreground)' }}>
                  <span className="inline-block h-2 w-2 rounded-full motion-safe:animate-pulse" style={{ background: 'var(--accent)' }} />
                  Scanning for Gemini / Veo sparkle…
                </span>
              ) : activeStarMask ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-medium" style={{ background: 'var(--accent-strong)', color: 'var(--accent-foreground)' }}>
                    <span className="inline-block h-1.5 w-1.5 rounded-full bg-current motion-safe:animate-pulse" aria-hidden />
                    Gemini / Veo Mark Detected · <span className="tabular-nums">{Math.round(activeStarMask.confidence * 100)}%</span>
                  </span>
                  <span className="font-mono text-[11px] tabular-nums" style={{ color: 'var(--muted-foreground)' }}>
                    {activeStarMask.source === 'temporal-video' ? 'Temporal fit' : 'Gradient fit'} · ({Math.round(activeStarMask.cx)}, {Math.round(activeStarMask.cy)}) · r={Math.round(activeStarMask.radius)}px
                    {detectedStar.elapsedMs ? ` · ${Math.round(detectedStar.elapsedMs)} ms` : ''}
                  </span>
                </div>
              ) : (
                <span style={{ color: 'var(--muted-foreground)' }}>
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
              className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs md:hidden"
              style={{ background: 'var(--warning-muted-bg)', borderColor: 'var(--border)', color: 'var(--foreground)' }}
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
              <div className="flex min-h-56 flex-1 flex-wrap items-center justify-center gap-4 overflow-auto p-4 lg:min-h-0" style={{ background: 'var(--canvas-void)' }}>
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
                      <div className="flex w-full flex-col gap-2 rounded-lg border p-3" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="status-success text-xs font-medium">
                            ✓ Verified {liveVideo.result.videoCodec.toUpperCase()} · {liveVideo.result.width}×{liveVideo.result.height} · {liveVideo.result.frameCount} frames · {formatBytes(liveVideo.result.bytes)}
                          </span>
                          <div className="flex flex-wrap items-center gap-2">
                            <Button variant="outline" small onClick={clearLiveVideo}>
                              <RotateCcw size={12} aria-hidden /> Back to frame preview
                            </Button>
                            <Button
                              variant="primary"
                              small
                              onClick={() => {
                                if (!liveVideo.result?.blob) return
                                const ext = liveVideo.target?.startsWith('webm') ? 'webm' : 'mp4'
                                downloadBlob(
                                  liveVideo.result.blob,
                                  `${safeFilename(baseName(activeProject?.name ?? 'video'))}-cleaned.${ext}`,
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
                  <div className="flex w-full max-w-5xl flex-wrap items-center justify-center gap-4">
                    {/* Original / mask editor */}
                    {compareMode !== 'result' ? (
                      <figure
                        className={`m-0 flex flex-col items-center gap-1 ${compareMode === 'side-by-side' ? 'min-w-60 flex-1 sm:max-w-1/2' : 'max-w-full'}`}
                      >
                        <canvas
                          ref={sourceCanvasRef}
                          className="max-h-[48vh] max-w-full rounded-lg border-2 object-contain shadow-lg"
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
                          className="max-h-[48vh] max-w-full rounded-lg border-2 object-contain shadow-lg"
                          style={{ borderColor: 'var(--accent)' }}
                          aria-label="Cleaned result preview"
                        />
                        <figcaption className="text-xs font-medium" style={{ color: 'var(--foreground)' }}>
                          {liveVideo?.status === 'encoding'
                            ? 'Processed (live frame stream)'
                            : activeStarMask && detectionMode !== 'manual'
                              ? 'Processed (optical star mask)'
                              : `Result preview (${doc.method === 'diffusion' ? 'diffusion' : 'patch match'})`}
                        </figcaption>
                      </figure>
                    ) : null}
                  </div>
                )}
              </div>

              {/* Live side-by-side encoding progress strip */}
              {liveVideo?.status === 'encoding' ? (
                <div
                  className="flex shrink-0 flex-wrap items-center gap-3 border-t px-3 py-2"
                  style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}
                  role="status"
                >
                  <span className="inline-block h-2 w-2 rounded-full motion-safe:animate-pulse" style={{ background: 'var(--accent)' }} />
                  <span className="text-xs font-medium" style={{ color: 'var(--foreground)' }}>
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
                />
              ) : null}

              {/* Video frame scrubber */}
              {doc.mode === 'video' && liveVideo?.status !== 'done' && liveVideo?.status !== 'encoding' ? (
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

          {/* Info / limitations (desktop compact bar) */}
          <div className="hidden shrink-0 border-t px-3 py-2 lg:block" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
            <p className="flex items-start gap-1.5 text-[11px]" style={{ color: 'var(--muted-foreground)' }}>
              <Info size={12} aria-hidden className="mt-0.5 shrink-0" />
              <span>Estimate only — removes visible corner marks; never removes invisible provenance signals (SynthID, C2PA).</span>
            </p>
          </div>
        </div>

        {/* Desktop Inspector Sidebar (lg+ only, hidden when !hasMedia) */}
        <aside className="hidden h-full w-80 shrink-0 overflow-y-auto border-l lg:block" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
          <div className="p-3">{inspectorBody}</div>
        </aside>
          </div>

          {/* Mobile Action Dock & Sticky Clean CTA (<lg) */}
          <div className="glass-dock flex shrink-0 flex-col gap-2 border-t p-2.5 lg:hidden" style={{ borderColor: 'var(--border)' }}>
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
                  {(
                    [
                      ['gemini-image', 'Gemini image'],
                      ['gemini-video', 'Veo video'],
                      ['bottom-left', 'Bottom-left'],
                    ] as const
                  ).map(([id, label]) => (
                    <Button key={id} variant="outline" small disabled={(doc.regions.length ?? 0) >= 16} onClick={() => void addPreset(id)}>
                      <ScanSearch size={12} aria-hidden /> {label}
                    </Button>
                  ))}
                  <Button variant="outline" small disabled={(doc.regions.length ?? 0) >= 16} onClick={addManual}>
                    <SquareDashedMousePointer size={12} aria-hidden /> Manual region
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
          <p className="mt-2 text-sm" style={{ color: 'var(--muted-foreground)' }}>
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
