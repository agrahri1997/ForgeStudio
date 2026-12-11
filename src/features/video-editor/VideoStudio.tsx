/**
 * Video Studio — timeline editor with preview, trim/split/reorder,
 * transforms, fades, overlays, captions and verified export.
 * Preview and export share drawVideoFrame() so they match by construction.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useProjectStore } from '@/app/project-store'
import { useAppStore } from '@/app/app-store'
import { ensureStudioProject } from '@/app/ensure-project'
import type { Project, VideoClip, VideoDoc, Overlay, Caption } from '@/engine/projects/schema'
import {
  totalDuration,
  clipDuration,
  clipAt,
  splitAt,
  rippleDelete,
  moveClip,
  duplicateClip,
  validateClips,
  makeClip,
  makeAudioClip,
  VIDEO_ASPECTS,
  frameCount,
  snapTime,
  audioGainAt,
} from '@/engine/video/timeline-model'
import { drawVideoFrame, type FrameSource } from '@/engine/video/video-frame'
import { SceneCompositor, detectRenderBackend } from '@/engine/render/backend'
import type { StarAlphaMask, StarFinishMode } from '@/engine/watermark/star-alpha'
import { exportVideo, ExportError, preflightExport, type VideoExportResult, type PreflightResult } from '@/engine/video/export'
import { detectSilenceIntervals, buildNonSilentClips, computeWaveformPeaks } from '@/engine/audio/dsp'
import { runPreExportQualityGate } from '@/engine/qa/quality-gate'
import { pickSaveFile, supportsDiskExport, UserCancelledError } from '@/engine/video/output'
import { getAssetBlob } from '@/engine/projects/io'
import { useImportFiles } from '@/features/import/use-import'
import { ENCODE_TARGETS, type VideoEncodeTarget, type MediaCapabilities } from '@/engine/capabilities'
import { uid, clamp, formatDuration, formatBytes, downloadBlob, safeFilename, baseName, CancelledError } from '@/shared/utils'
import { Button, Tooltip, Select, Slider, Switch, Field, Dialog, Progress, ConfirmDialog, ForgeSocialCallout } from '@/design-system/components'
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Scissors,
  Trash2,
  Copy,
  ArrowLeft,
  ArrowRight,
  Type,
  Subtitles,
  Music,
  Video,
  Clapperboard,
  Upload,
  Download,
  Volume2,
  VolumeX,
  Sparkles,
  ChevronLeft,
  ChevronRight,
  X,
  Plus,
  PanelRightClose,
  PanelRightOpen,
  ShieldCheck,
  ZoomIn,
} from 'lucide-react'
import type { QualityLevel } from 'mediabunny'

/* ------------------------- Video decode cache ------------------------- */
/** Hidden DOM container for preview media elements (attached, not rendered):
 *  keeps them queryable and uniformly managed by releasePreviewMedia(). */
function previewMediaContainer(): HTMLElement {
  let el = document.getElementById('fs-preview-media')
  if (!el) {
    el = document.createElement('div')
    el.id = 'fs-preview-media'
    el.style.display = 'none'
    document.body.appendChild(el)
  }
  return el
}

/** One <video> element per unique asset; seek+draw on demand. */
const videoCache = new Map<string, HTMLVideoElement>()

async function getVideoEl(assetId: string): Promise<HTMLVideoElement | null> {
  const cached = videoCache.get(assetId)
  if (cached) return cached
  const blob = await getAssetBlob(assetId)
  if (!blob) return null
  const el = document.createElement('video')
  previewMediaContainer().appendChild(el)
  el.src = URL.createObjectURL(blob)
  el.muted = true
  el.preload = 'auto'
  await new Promise<void>((resolve) => {
    el.onloadeddata = () => resolve()
    el.onerror = () => resolve()
    setTimeout(() => resolve(), 8000)
  })
  if (el.readyState < 2) {
    const src = el.src
    el.pause()
    el.removeAttribute('src')
    el.load()
    if (src) URL.revokeObjectURL(src)
    el.remove()
    return null
  }
  if (el.videoWidth > 0 && el.videoHeight > 0) {
    el.width = el.videoWidth
    el.height = el.videoHeight
  }
  if (videoCache.size > 3) {
    const first = videoCache.keys().next().value
    if (first !== undefined) {
      const old = videoCache.get(first)
      if (old) {
        const oldSrc = old.src
        old.pause()
        old.removeAttribute('src')
        old.load()
        if (oldSrc) URL.revokeObjectURL(oldSrc)
        old.remove()
      }
      videoCache.delete(first)
    }
  }
  videoCache.set(assetId, el)
  return el
}

/** One <audio> element per unique music/voiceover asset (preview playback). */
const audioElCache = new Map<string, HTMLAudioElement>()

async function getAudioEl(assetId: string): Promise<HTMLAudioElement | null> {
  const cached = audioElCache.get(assetId)
  if (cached) return cached
  const blob = await getAssetBlob(assetId)
  if (!blob) return null
  const el = document.createElement('audio')
  previewMediaContainer().appendChild(el)
  el.src = URL.createObjectURL(blob)
  el.preload = 'auto'
  el.volume = 1
  await new Promise<void>((resolve) => {
    el.onloadeddata = () => resolve()
    el.onerror = () => resolve()
    setTimeout(() => resolve(), 8000)
  })
  if (el.readyState < 2) {
    const src = el.src
    el.pause()
    el.removeAttribute('src')
    el.load()
    if (src) URL.revokeObjectURL(src)
    el.remove()
    return null
  }
  if (audioElCache.size > 4) {
    const first = audioElCache.keys().next().value
    if (first !== undefined) {
      const old = audioElCache.get(first)
      if (old) {
        const oldSrc = old.src
        old.pause()
        old.removeAttribute('src')
        old.load()
        if (oldSrc) URL.revokeObjectURL(oldSrc)
        old.remove()
      }
      audioElCache.delete(first)
    }
  }
  audioElCache.set(assetId, el)
  return el
}

/** Release every media element + object URL this studio created (D10). */
export function releasePreviewMedia(): void {
  for (const el of videoCache.values()) {
    try {
      const src = el.src
      el.pause()
      el.removeAttribute('src')
      el.load()
      if (src) URL.revokeObjectURL(src)
      el.remove()
    } catch {
      /* ignore */
    }
  }
  videoCache.clear()
  for (const el of audioElCache.values()) {
    try {
      const src = el.src
      el.pause()
      el.removeAttribute('src')
      el.load()
      if (src) URL.revokeObjectURL(src)
      el.remove()
    } catch {
      /* ignore */
    }
  }
  audioElCache.clear()
  document.getElementById('fs-preview-media')?.remove()
}

async function seekVideo(el: HTMLVideoElement, t: number): Promise<FrameSource | null> {
  try {
    if (Math.abs(el.currentTime - t) > 0.02) {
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
        }, 400)
      })
    }
    return el as unknown as FrameSource
  } catch {
    return null
  }
}

export function VideoStudio() {
  const project = useProjectStore((s) => s.project)
  const mutate = useProjectStore((s) => s.mutate)
  const selectedClipId = useProjectStore((s) => s.selectedClipId)
  const selectClip = useProjectStore((s) => s.selectClip)
  const toast = useAppStore((s) => s.toast)
  const capabilities = useAppStore((s) => s.capabilities)
  const { importAndToast, importing } = useImportFiles()
  const importInputRef = useRef<HTMLInputElement>(null)

  const [playing, setPlaying] = useState(false)
  const [playhead, setPlayhead] = useState(0)
  const [showSafeAreas, setShowSafeAreas] = useState(false)
  const [rightTab, setRightTab] = useState<'clip' | 'text' | 'captions' | 'audio'>('clip')
  const [inspectorOpen, setInspectorOpen] = useState(true)
  const [exportOpen, setExportOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [, setFrameReady] = useState(0)

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const rafRef = useRef<number>(0)
  const lastTickRef = useRef<number>(0)
  const playheadRef = useRef<number>(0)
  const timelineRef = useRef<HTMLDivElement>(null)
  const compositorRef = useRef<SceneCompositor | null>(null)

  useEffect(() => {
    const comp = new SceneCompositor()
    compositorRef.current = comp
    void detectRenderBackend().then((cap) => comp.setBackend(cap.kind))
    return () => {
      comp.dispose()
      compositorRef.current = null
    }
  }, [])

  const activeProject = project?.kind === 'video' ? project : null
  const doc = activeProject?.videoDoc ?? null
  const clips = useMemo(() => doc?.clips ?? [], [doc])
  const duration = useMemo(() => totalDuration(clips), [clips])
  const selectedClip = clips.find((c) => c.id === selectedClipId) ?? null
  const [waveforms, setWaveforms] = useState<Record<string, Float32Array>>({})

  useEffect(() => {
    const audioIds = [...new Set((doc?.audioClips ?? []).map((a) => a.assetId))].filter((id) => !waveforms[id])
    if (audioIds.length === 0) return
    let alive = true
    void (async () => {
      for (const id of audioIds) {
        const blob = await getAssetBlob(id)
        if (!alive || !blob || blob.size > 30 * 1024 * 1024) continue
        try {
          const actx = new AudioContext()
          try {
            const decoded = await actx.decodeAudioData(await blob.arrayBuffer())
            const peaks = computeWaveformPeaks(
              Array.from({ length: decoded.numberOfChannels }, (_, c) => decoded.getChannelData(c)),
              24,
            )
            if (alive) setWaveforms((prev) => ({ ...prev, [id]: peaks }))
          } finally {
            await actx.close()
          }
        } catch {
          /* ignore undecodable preview waveform */
        }
      }
    })()
    return () => {
      alive = false
    }
  }, [doc?.audioClips, waveforms])

  /* ------------------------------ Rendering ------------------------------ */
  const draw = useCallback(
    async (t: number) => {
      const canvas = canvasRef.current
      if (!canvas || !doc) return
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      const at = clipAt(doc.clips, t)
      let source: FrameSource | null = null
      if (at) {
        const el = await getVideoEl(at.clip.assetId)
        if (el) source = await seekVideo(el, at.clip.inPoint + (t - at.startsAt))
      }
      const renderFn = compositorRef.current ? compositorRef.current.renderFrame.bind(compositorRef.current) : drawVideoFrame
      renderFn(
        ctx,
        doc,
        t,
        (clip, sourceTime) => {
          void clip
          void sourceTime
          return source
        },
        { showSafeAreas, isPreview: true },
      )
      setFrameReady((n) => n + 1)
    },
    [doc, showSafeAreas],
  )

  /* ------------------------------- Playback ---------------------------------
   * Native playback (D10): while playing, the ACTIVE clip's <video> element
   * plays natively (no per-frame reseeking) with its volume/fade applied, and
   * audio-track elements play in sync. Elements pause on pause/seek/unmount.
   * --------------------------------------------------------------------------- */
  const syncPreviewMedia = useCallback(
    async (t: number, isPlaying: boolean) => {
      if (!doc) return
      // Active video clip: native play + per-clip volume/fade/mute.
      const at = clipAt(doc.clips, t)
      for (const [assetId, el] of videoCache) {
        if (at && at.clip.assetId === assetId) continue
        if (!el.paused) el.pause()
      }
      if (at) {
        const el = await getVideoEl(at.clip.assetId)
        if (el) {
          const localClipTime = t - at.startsAt
          el.muted = at.clip.muted
          el.volume = clamp(audioGainAt(at.clip, localClipTime, clipDuration(at.clip)), 0, 1)
          const sourceTime = at.clip.inPoint + localClipTime
          if (Math.abs(el.currentTime - sourceTime) > 0.08) {
            try {
              el.currentTime = sourceTime
            } catch {
              /* ignore seek race */
            }
          }
          if (isPlaying && el.paused) {
            try {
              await el.play()
            } catch {
              /* autoplay policy — preview stays silent, never crashes */
            }
          }
          if (!isPlaying && !el.paused) el.pause()
        }
      }
      // Audio track clips: elements play from their source offsets.
      for (const a of doc.audioClips) {
        const el = await getAudioEl(a.assetId)
        if (!el) continue
        const dur = a.outPoint - a.inPoint
        const local = t - a.offset
        const active = local >= 0 && local < dur && !a.muted
        if (!active) {
          if (!el.paused) el.pause()
          continue
        }
        el.volume = clamp(audioGainAt(a, local, dur), 0, 1)
        const src = a.inPoint + local
        if (Math.abs(el.currentTime - src) > 0.08) {
          try {
            el.currentTime = src
          } catch {
            /* ignore */
          }
        }
        if (isPlaying && el.paused) {
          try {
            await el.play()
          } catch {
            /* ignore */
          }
        }
        if (!isPlaying && !el.paused) el.pause()
      }
    },
    [doc],
  )

  useEffect(() => {
    if (!playing || duration === 0) return
    lastTickRef.current = performance.now()
    const tick = (now: number) => {
      const dt = (now - lastTickRef.current) / 1000
      lastTickRef.current = now
      let next = playheadRef.current + dt
      if (next >= duration) next = 0
      playheadRef.current = next
      setPlayhead(next)
      void syncPreviewMedia(next, true)
      rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(rafRef.current)
      void syncPreviewMedia(playheadRef.current, false)
    }
  }, [playing, duration, syncPreviewMedia])

  /* Pause all preview media when the studio unmounts or the project closes. */
  useEffect(() => () => releasePreviewMedia(), [])

  useEffect(() => {
    void draw(playhead)
    void syncPreviewMedia(playhead, playing)
  }, [draw, playhead, playing, syncPreviewMedia])

  useEffect(() => {
    playheadRef.current = playhead
  }, [playhead])

  /* ------------------------------ Mutations ------------------------------- */
  const editDoc = useCallback(
    (fn: (d: VideoDoc) => void, label: string) => {
      mutate(
        (draft) => {
          if (!draft.videoDoc) return
          fn(draft.videoDoc)
        },
        { label },
      )
    },
    [mutate],
  )

  /* Import + auto-add to timeline */
  const onImport = useCallback(
    async (files: File[]) => {
      const existing = useProjectStore.getState().project
      if (existing?.kind !== 'video') {
        await ensureStudioProject('video', { starter: 'product-demo', name: 'Video Studio' })
      }
      const summary = await importAndToast(files)
      const store = useProjectStore.getState()
      const current = store.project
      if (!current?.videoDoc) return
      const added = summary.imported.filter((a) => a.kind === 'video' && a.duration)
      if (added.length > 0) {
        mutate((draft) => {
          if (!draft.videoDoc) return
          const wasEmpty = draft.videoDoc.clips.length === 0
          for (const asset of added) {
            draft.videoDoc.clips.push(makeClip(asset.id, asset.duration ?? 3))
          }
          if (wasEmpty && added[0]?.width && added[0]?.height) {
            const aspect = added[0].width / added[0].height
            const preset =
              Math.abs(aspect - 16 / 9) < 0.02 ? '16:9' : Math.abs(aspect - 9 / 16) < 0.02 ? '9:16' : Math.abs(aspect - 1) < 0.02 ? '1:1' : null
            const p = preset ? VIDEO_ASPECTS.find((v) => v.id === preset) : undefined
            if (p) {
              draft.videoDoc.width = p.w
              draft.videoDoc.height = p.h
            } else {
              draft.videoDoc.width = clamp(added[0].width, 16, 1920)
              draft.videoDoc.height = clamp(added[0].height, 16, 1920)
            }
          }
        }, { label: 'Add imported clips' })
      }
      const audio = summary.imported.filter((a) => a.kind === 'audio' && a.duration)
      if (audio.length > 0) {
        mutate((draft) => {
          if (!draft.videoDoc) return
          for (const asset of audio) {
            draft.videoDoc.audioClips.push(makeAudioClip(asset.id, asset.duration ?? 3, totalDuration(draft.videoDoc.clips)))
          }
        }, { label: 'Add audio' })
      }
    },
    [importAndToast, mutate],
  )

  const handleSplit = useCallback(() => {
    if (!doc) return
    const next = splitAt(doc.clips, snapTime(playhead, doc.fps))
    if (!next) {
      toast('warning', 'Move the playhead inside a clip (at least 50 ms from either edge) to split.')
      return
    }
    editDoc(
      (d) => {
        d.clips = next
      },
      'Split clip',
    )
  }, [doc, playhead, editDoc, toast])

  const handleDeleteClip = useCallback(() => {
    if (!doc || !selectedClipId) return
    const idx = doc.clips.findIndex((c) => c.id === selectedClipId)
    if (idx < 0) return
    editDoc(
      (d) => {
        d.clips = rippleDelete(d.clips, idx)
      },
      'Delete clip',
    )
    selectClip(null)
  }, [doc, selectedClipId, editDoc, selectClip])

  const stepFrame = useCallback(
    (dir: 1 | -1) => {
      if (!doc) return
      setPlaying(false)
      const t = clamp(snapTime(playhead, doc.fps) + dir / doc.fps, 0, Math.max(0, duration - 0.001))
      setPlayhead(t)
    },
    [doc, playhead, duration],
  )

  const jumpBoundary = useCallback(
    (dir: 1 | -1) => {
      if (!doc) return
      const starts = [0]
      let acc = 0
      for (const c of doc.clips) {
        acc += clipDuration(c)
        starts.push(acc)
      }
      const eps = 0.01
      const candidates = dir > 0 ? starts.filter((s) => s > playhead + eps) : starts.filter((s) => s < playhead - eps)
      const next = dir > 0 ? candidates[0] : candidates[candidates.length - 1]
      setPlayhead(next ?? (dir > 0 ? duration : 0))
    },
    [doc, playhead, duration],
  )

  const updateClip = useCallback(
    (id: string, patch: Partial<VideoClip>, label = 'Edit clip') => {
      editDoc((d) => {
        const c = d.clips.find((x) => x.id === id)
        if (!c) return
        Object.assign(c, patch)
      }, label)
    },
    [editDoc],
  )

  /* --------------------------- Timeline painting --------------------------- */
  const PIXELS_PER_SECOND = 64
  const timelineWidth = Math.max(600, duration * PIXELS_PER_SECOND + 80)

  const posToTime = useCallback(
    (clientX: number) => {
      const el = timelineRef.current
      if (!el) return 0
      const rect = el.getBoundingClientRect()
      const x = clientX - rect.left + el.scrollLeft
      return clamp(x / PIXELS_PER_SECOND, 0, duration)
    },
    [duration],
  )

  const scrubbingRef = useRef(false)
  useEffect(() => {
    const move = (e: MouseEvent) => {
      if (!scrubbingRef.current) return
      setPlayhead(posToTime(e.clientX))
    }
    const up = () => {
      scrubbingRef.current = false
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    return () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
  }, [posToTime])

  /* -------------------------- Drag to reorder clips ------------------------ */
  const dragClipRef = useRef<number | null>(null)

  /* ------------------------------ Validation ------------------------------- */
  const assetDurations = useMemo(() => {
    const m = new Map<string, number>()
    for (const a of activeProject?.assets ?? []) if (a.duration) m.set(a.id, a.duration)
    return m
  }, [activeProject?.assets])
  const validationError = useMemo(() => (doc ? validateClips(doc.clips, assetDurations) : null), [doc, assetDurations])

  /* ------------------------------ Shortcuts -------------------------------- */
  useEffect(() => {
    const isTyping = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false
      return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable
    }
    const dialogOpen = () => !!document.querySelector('[role="dialog"]')
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || dialogOpen() || e.metaKey || e.ctrlKey || e.altKey) return
      const k = e.key.toLowerCase()
      if (e.code === 'Space' || k === 'k') {
        e.preventDefault()
        if (duration > 0) setPlaying((p) => (k === 'k' ? false : !p))
      } else if (k === 'j') {
        e.preventDefault()
        if (duration > 0) {
          setPlaying(false)
          setPlayhead((t) => clamp(t - 0.5, 0, duration))
        }
      } else if (k === 'l') {
        e.preventDefault()
        if (duration > 0) setPlayhead((t) => clamp(t + 0.5, 0, duration))
      } else if (k === 's') {
        if (doc && clips.length > 0) {
          e.preventDefault()
          handleSplit()
        }
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedClipId) {
          e.preventDefault()
          setConfirmDelete(true)
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [duration, selectedClipId, doc, clips.length, handleSplit])

  return (
    <div
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) e.preventDefault()
      }}
      onDrop={(e) => {
        if (e.dataTransfer?.files && e.dataTransfer.files.length > 0 && dragClipRef.current === null) {
          e.preventDefault()
          void onImport(Array.from(e.dataTransfer.files))
        }
      }}
    >
      {/* Toolbar */}
      <div
        className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-3 py-2"
        style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}
      >
        <input
          ref={importInputRef}
          type="file"
          multiple
          accept="video/mp4,video/webm,video/quicktime,audio/mpeg,audio/wav,audio/mp4,.mp4,.webm,.mov,.mp3,.wav,.m4a"
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? [])
            e.target.value = ''
            if (files.length > 0) void onImport(files)
          }}
        />
        <Tooltip label="Import media (MP4/WebM/MOV, MP3/WAV)">
          <Button variant="outline" disabled={importing} onClick={() => importInputRef.current?.click()}>
            <Upload size={14} aria-hidden />
            <span className="hidden sm:inline">Import</span>
          </Button>
        </Tooltip>
        <span className="mx-1 h-5 w-px" style={{ background: 'var(--border)' }} />
        <Tooltip label="Split at playhead">
          <Button variant="outline" iconOnly onClick={handleSplit} aria-label="Split clip at playhead" disabled={!doc || clips.length === 0}>
            <Scissors size={14} />
          </Button>
        </Tooltip>
        <Tooltip label="Duplicate selected clip">
          <Button
            variant="outline"
            iconOnly
            aria-label="Duplicate selected clip"
            disabled={!doc || !selectedClipId}
            onClick={() => {
              const idx = doc?.clips.findIndex((c) => c.id === selectedClipId) ?? -1
              if (idx >= 0) {
                editDoc(
                  (d) => {
                    d.clips = duplicateClip(d.clips, idx)
                  },
                  'Duplicate clip',
                )
              }
            }}
          >
            <Copy size={14} />
          </Button>
        </Tooltip>
        <Tooltip label="Delete selected clip">
          <Button variant="outline" iconOnly aria-label="Delete selected clip" disabled={!doc || !selectedClipId} onClick={() => setConfirmDelete(true)}>
            <Trash2 size={14} />
          </Button>
        </Tooltip>
        <Tooltip label="Move clip left">
          <Button
            variant="ghost"
            iconOnly
            aria-label="Move clip left"
            disabled={!doc || !selectedClipId}
            onClick={() => {
              const idx = doc?.clips.findIndex((c) => c.id === selectedClipId) ?? -1
              if (idx > 0) {
                editDoc(
                  (d) => {
                    d.clips = moveClip(d.clips, idx, idx - 1)
                  },
                  'Move clip left',
                )
              }
            }}
          >
            <ArrowLeft size={14} />
          </Button>
        </Tooltip>
        <Tooltip label="Move clip right">
          <Button
            variant="ghost"
            iconOnly
            aria-label="Move clip right"
            disabled={!doc || !selectedClipId}
            onClick={() => {
              const idx = doc?.clips.findIndex((c) => c.id === selectedClipId) ?? -1
              if (doc && idx >= 0 && idx < doc.clips.length - 1) {
                editDoc(
                  (d) => {
                    d.clips = moveClip(d.clips, idx, idx + 1)
                  },
                  'Move clip right',
                )
              }
            }}
          >
            <ArrowRight size={14} />
          </Button>
        </Tooltip>
        <span className="mx-1 h-5 w-px" style={{ background: 'var(--border)' }} />
        <label className="flex cursor-pointer items-center gap-1.5 text-xs" style={{ color: 'var(--muted-foreground)' }}>
          <Switch checked={showSafeAreas} onCheckedChange={setShowSafeAreas} ariaLabel="Show safe areas" disabled={!doc} />
          Safe areas
        </label>
        <div className="ml-auto flex items-center gap-2">
          {validationError ? <span className="badge status-danger">{validationError}</span> : null}
          <Button
            variant="ghost"
            iconOnly
            className="hidden lg:inline-flex"
            aria-label={inspectorOpen ? 'Hide inspector' : 'Show inspector'}
            title={inspectorOpen ? 'Collapse inspector' : 'Expand inspector'}
            onClick={() => setInspectorOpen((v) => !v)}
          >
            {inspectorOpen ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
          </Button>
          <Button variant="primary" onClick={() => setExportOpen(true)} disabled={clips.length === 0 || !!validationError}>
            <Download size={14} aria-hidden /> Export video
          </Button>
        </div>
      </div>

      {/* Body: preview + inspector */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden lg:flex-row lg:overflow-hidden">
        {/* Preview column */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col lg:overflow-hidden">
          <div
            ref={viewportRef}
            className="flex min-h-[200px] flex-1 items-center justify-center overflow-hidden p-3 lg:min-h-0 lg:p-4"
            style={{ background: 'var(--canvas-void)' }}
          >
            {clips.length === 0 ? (
              <div className="empty-state max-w-md" style={{ background: 'var(--surface)' }}>
                <Clapperboard size={26} aria-hidden style={{ color: 'var(--accent)' }} />
                <p className="text-base font-semibold" style={{ color: 'var(--foreground)' }}>
                  Start your video project
                </p>
                <p className="text-sm" style={{ color: 'var(--muted-foreground)' }}>
                  Import a video to preview, trim, edit and export
                </p>
                <Button variant="primary" disabled={importing} onClick={() => importInputRef.current?.click()}>
                  <Upload size={14} aria-hidden /> Import media
                </Button>
                <p className="hint">
                  MP4, WebM, MOV, MP3 or WAV — processed locally via WebCodecs.
                </p>
              </div>
            ) : doc ? (
              <canvas
                ref={canvasRef}
                width={doc.width}
                height={doc.height}
                className="max-h-full max-w-full w-auto h-auto rounded-lg shadow-lg"
                style={{ aspectRatio: `${doc.width} / ${doc.height}` }}
                aria-label="Video preview"
              />
            ) : null}
          </div>

          {/* Transport */}
          <div className="flex shrink-0 items-center gap-2 border-t px-3 py-1.5" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
            <Button variant="ghost" iconOnly aria-label="Previous clip boundary" onClick={() => jumpBoundary(-1)} disabled={!doc || duration === 0}>
              <SkipBack size={15} />
            </Button>
            <Button variant="outline" iconOnly aria-label="Previous frame" onClick={() => stepFrame(-1)} disabled={!doc || duration === 0}>
              <ChevronLeft size={15} />
            </Button>
            <Button variant="primary" iconOnly aria-label={playing ? 'Pause' : 'Play'} onClick={() => setPlaying((p) => !p)} disabled={duration === 0}>
              {playing ? <Pause size={15} /> : <Play size={15} />}
            </Button>
            <Button variant="outline" iconOnly aria-label="Next frame" onClick={() => stepFrame(1)} disabled={!doc || duration === 0}>
              <ChevronRight size={15} />
            </Button>
            <Button variant="ghost" iconOnly aria-label="Next clip boundary" onClick={() => jumpBoundary(1)} disabled={!doc || duration === 0}>
              <SkipForward size={15} />
            </Button>
            <span className="ml-2 font-mono text-xs tabular-nums" style={{ color: 'var(--muted-foreground)' }}>
              {formatDuration(playhead)} / {formatDuration(duration)}
            </span>
            <span className="ml-auto hidden text-xs md:inline" style={{ color: 'var(--muted-foreground)' }}>
              {doc ? `${doc.width}×${doc.height} · ${doc.fps} fps · ${frameCount(duration, doc.fps)} frames` : '1280×720 · 30 fps'}
            </span>
          </div>

          {/* Timeline */}
          <div className="shrink-0 max-h-44 lg:max-h-48 overflow-y-auto border-t" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
            <div className="timeline-ruler flex items-center justify-between px-3 py-1">
              <span className="section-title">Timeline</span>
              <span className="text-[11px]">
                {clips.length} clip{clips.length === 1 ? '' : 's'}
              </span>
            </div>
            <div ref={timelineRef} className="relative overflow-x-auto px-3 pb-2.5">
              <div className="relative" style={{ width: clips.length > 0 ? timelineWidth : '100%', minWidth: '100%' }}>
                {/* Ruler ticks */}
                <div className="relative mb-1 h-4">
                  {Array.from({ length: Math.floor(duration) + 2 }, (_, i) => (
                    <span
                      key={i}
                      className="absolute top-0 text-[10px] tabular-nums"
                      style={{ left: i === 0 ? 10 : i * PIXELS_PER_SECOND, color: 'var(--muted-foreground)' }}
                    >
                      {i}s
                    </span>
                  ))}
                </div>
                {/* Video track */}
                <div
                  className="relative mb-1 flex h-11 items-stretch gap-px rounded-md p-px"
                  style={{ background: 'var(--timeline-track)' }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    const from = dragClipRef.current
                    if (from === null) return
                    e.preventDefault()
                    e.stopPropagation()
                    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
                    const frac = (e.clientX - rect.left) / rect.width
                    const to = Math.round(frac * clips.length)
                    editDoc(
                      (d) => {
                        d.clips = moveClip(d.clips, from, clamp(to, 0, d.clips.length - 1))
                      },
                      'Reorder clips',
                    )
                    dragClipRef.current = null
                  }}
                >
                  {clips.map((c, i) => {
                    const w = clipDuration(c) * PIXELS_PER_SECOND
                    const asset = activeProject?.assets.find((a) => a.id === c.assetId)
                    return (
                      <div
                        key={c.id}
                        role="button"
                        tabIndex={0}
                        draggable
                        onDragStart={() => {
                          dragClipRef.current = i
                        }}
                        onClick={() => selectClip(c.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') selectClip(c.id)
                        }}
                        className="clip-block flex flex-col justify-between overflow-hidden p-1"
                        data-selected={c.id === selectedClipId}
                        style={{
                          width: Math.max(18, w),
                          background: 'var(--timeline-clip)',
                          color: 'var(--timeline-clip-text)',
                          flexShrink: 0,
                        }}
                        title={`${asset?.name ?? 'Clip'} — ${formatDuration(clipDuration(c))}`}
                      >
                        <span className="truncate text-[10px] font-medium">{asset?.name ?? 'Clip'}</span>
                        <span className="text-[9px]">
                          {formatDuration(clipDuration(c))}
                          {c.muted ? ' · muted' : ''}
                        </span>
                      </div>
                    )
                  })}
                  {clips.length === 0 ? (
                    <span className="m-auto px-4 text-center text-xs whitespace-normal leading-snug" style={{ color: 'var(--muted-foreground)' }}>
                      Import a video to start the timeline
                    </span>
                  ) : null}
                </div>
                {/* Audio waveform track */}
                {doc && doc.audioClips.length > 0 ? (
                  <div className="relative mb-1 h-7 rounded-md" style={{ background: 'var(--timeline-track)' }}>
                    {doc.audioClips.map((a) => (
                      <div
                        key={a.id}
                        className="clip-block absolute top-0 flex h-full items-center overflow-hidden px-1"
                        style={{
                          left: a.offset * PIXELS_PER_SECOND,
                          width: Math.max(20, (a.outPoint - a.inPoint) * PIXELS_PER_SECOND),
                          background: 'var(--audio-clip)',
                          color: 'var(--audio-clip-text)',
                        }}
                        title={`Audio — ${formatDuration(a.outPoint - a.inPoint)}`}
                      >
                        <Music size={10} aria-hidden className="mr-1 shrink-0" />
                        <span className="z-10 truncate text-[10px]">{activeProject?.assets.find((x) => x.id === a.assetId)?.name ?? 'Audio'}</span>
                        {(() => {
                          const peaks = waveforms[a.assetId]
                          return (
                            <svg className="pointer-events-none absolute inset-0 h-full w-full opacity-40" preserveAspectRatio="none" viewBox="0 0 96 20" aria-hidden>
                              {peaks ? (
                                Array.from(peaks, (pk, bi) => {
                                  const h = a.muted ? 2 : Math.max(2, pk * 16)
                                  return <rect key={bi} x={bi * 4 + 0.5} y={10 - h / 2} width="2.4" height={h} fill="currentColor" rx="0.6" />
                                })
                              ) : (
                                <line x1="0" y1="10" x2="96" y2="10" stroke="currentColor" strokeWidth="1" />
                              )}
                            </svg>
                          )
                        })()}
                      </div>
                    ))}
                  </div>
                ) : null}
                {/* Spring Zoom & Overlay Keyframe lane */}
                {doc && ((doc.springZoomKeyframes?.length ?? 0) > 0 || doc.overlays.length > 0 || doc.captions.length > 0) ? (
                  <div className="relative h-5 rounded-md" style={{ background: 'var(--timeline-track)' }}>
                    {(doc.springZoomKeyframes ?? []).map((z) => (
                      <div
                        key={z.id}
                        className="absolute top-0.5 flex h-4 items-center gap-0.5 overflow-hidden rounded px-1 text-[9px] font-medium"
                        style={{
                          left: z.start * PIXELS_PER_SECOND,
                          width: Math.max(24, (z.end - z.start) * PIXELS_PER_SECOND),
                          background: 'var(--accent)',
                          color: '#fff',
                        }}
                        title={`Spring Zoom ${z.scale.toFixed(1)}×`}
                      >
                        <ZoomIn size={9} aria-hidden />
                        <span className="truncate">{z.scale.toFixed(1)}×</span>
                      </div>
                    ))}
                    {doc.overlays.map((o) => (
                      <div
                        key={o.id}
                        className="absolute top-0.5 flex h-4 items-center overflow-hidden rounded border px-1 text-[9px]"
                        style={{
                          left: o.start * PIXELS_PER_SECOND,
                          width: Math.max(20, (o.end - o.start) * PIXELS_PER_SECOND),
                          borderColor: 'var(--border-strong)',
                          background: 'var(--surface)',
                          color: 'var(--foreground)',
                        }}
                      >
                        <span className="truncate">{o.text}</span>
                      </div>
                    ))}
                  </div>
                ) : null}
                {/* Playhead */}
                <div
                  className="pointer-events-none absolute top-0 z-10 h-full w-0.5"
                  style={{ left: playhead * PIXELS_PER_SECOND, background: 'var(--accent)' }}
                >
                  <span className="absolute -left-1.5 -top-1 h-3 w-3.5 rounded-sm" style={{ background: 'var(--accent)' }} />
                </div>
                {/* Scrub area */}
                <div
                  className="absolute inset-x-0 top-0 h-5 cursor-ew-resize"
                  onMouseDown={(e) => {
                    scrubbingRef.current = true
                    setPlayhead(posToTime(e.clientX))
                  }}
                  onKeyDown={(e) => {
                    if (duration <= 0) return
                    const step = e.shiftKey ? 1 : 1 / Math.max(1, doc?.fps ?? 30)
                    if (e.key === 'ArrowLeft') {
                      e.preventDefault()
                      setPlayhead((t) => clamp(t - step, 0, duration))
                    } else if (e.key === 'ArrowRight') {
                      e.preventDefault()
                      setPlayhead((t) => clamp(t + step, 0, duration))
                    } else if (e.key === 'Home') {
                      e.preventDefault()
                      setPlayhead(0)
                    } else if (e.key === 'End') {
                      e.preventDefault()
                      setPlayhead(duration)
                    }
                  }}
                  role="slider"
                  aria-label="Playhead position"
                  aria-valuenow={playhead}
                  aria-valuemin={0}
                  aria-valuemax={duration}
                  tabIndex={0}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Inspector */}
        {inspectorOpen ? (
          <aside
            aria-label="Video inspector"
            className="flex w-full shrink-0 flex-col border-t lg:h-full lg:min-h-0 lg:w-80 lg:overflow-hidden lg:border-l lg:border-t-0"
            style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}
          >
          <div className="flex shrink-0 gap-1 border-b p-2" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
            {(
              [
                ['clip', Video, 'Clip'],
                ['text', Type, 'Text'],
                ['captions', Subtitles, 'Captions'],
                ['audio', Music, 'Audio'],
              ] as const
            ).map(([id, Icon, label]) => (
              <button key={id} className="rail-btn min-w-0 flex-1 !flex-row !justify-center !gap-1.5 !px-1.5" data-active={rightTab === id} onClick={() => setRightTab(id)}>
                <Icon size={13} aria-hidden />
                <span className="text-[11px]">{label}</span>
              </button>
            ))}
          </div>

          <div data-testid="video-inspector-scroll" className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-3">
            {rightTab === 'clip' ? (
              <ClipInspector doc={doc} clip={selectedClip} assets={activeProject?.assets ?? []} onUpdate={updateClip} editDoc={editDoc} />
            ) : null}
            {rightTab === 'text' ? <TextInspector doc={doc} playhead={playhead} duration={duration} editDoc={editDoc} /> : null}
            {rightTab === 'captions' ? <CaptionsInspector doc={doc} playhead={playhead} duration={duration} editDoc={editDoc} /> : null}
            {rightTab === 'audio' ? <AudioInspector doc={doc} assets={(activeProject?.assets ?? []).filter((a) => a.kind === 'audio')} duration={duration} editDoc={editDoc} /> : null}
          </div>
          </aside>
        ) : null}
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this clip?"
        message="The clip is removed from the timeline and later clips shift left. The source file stays in the project."
        confirmLabel="Delete clip"
        danger
        onConfirm={handleDeleteClip}
      />

      {exportOpen && activeProject && doc ? <VideoExportDialog project={activeProject} doc={doc} capabilities={capabilities} onClose={() => setExportOpen(false)} duration={duration} /> : null}
    </div>
  )
}

/* ============================== Clip inspector ============================= */

function ClipInspector({
  doc,
  clip,
  assets,
  onUpdate,
  editDoc,
}: {
  doc: VideoDoc | null
  clip: VideoClip | null
  assets: { id: string; name: string; kind: string; duration?: number }[]
  editDoc: (fn: (d: VideoDoc) => void, label: string) => void
  onUpdate: (id: string, patch: Partial<VideoClip>, label?: string) => void
}) {
  if (!doc || !clip) {
    const videoAssets = assets.filter((a) => a.kind === 'video')
    return (
      <div className="empty-state">
        <Video size={20} aria-hidden />
        <p className="text-sm">Select a clip on the timeline (or import media) to edit trim, transform, fades and audio.</p>
        {videoAssets.length > 0 ? (
          <div className="mt-2 w-full">
            <p className="label">Add another take</p>
            <div className="flex flex-col gap-1">
              {videoAssets.slice(0, 6).map((a) => (
                <Button
                  key={a.id}
                  variant="outline"
                  small
                  onClick={() => {
                    editDoc((d) => {
                      d.clips.push(makeClip(a.id, a.duration ?? 3))
                    }, 'Add clip')
                  }}
                >
                  <Plus size={12} aria-hidden /> {a.name}
                </Button>
              ))}
            </div>
          </div>
        ) : null}
        {doc ? (
          <p className="hint mt-2">
            Timeline: {doc.clips.length} clips — canvas {doc.width}×{doc.height} @ {doc.fps} fps
          </p>
        ) : null}
      </div>
    )
  }
  const dur = clipDuration(clip)
  return (
    <div>
      <p className="section-title mb-2">Selected clip</p>
      <Field label={`Trim in — source time ${clip.inPoint.toFixed(2)}s`}>
        <Slider
          value={clip.inPoint}
          min={0}
          max={Math.max(0.02, clip.outPoint - 0.02)}
          step={0.01}
          ariaLabel="Clip in point"
          onValueChange={(v) => onUpdate(clip.id, { inPoint: v }, 'Trim clip in')}
        />
      </Field>
      <Field label={`Trim out — source time ${clip.outPoint.toFixed(2)}s`}>
        <Slider
          value={clip.outPoint}
          min={clip.inPoint + 0.02}
          max={Math.max(clip.inPoint + 0.02, assets.find((a) => a.id === clip.assetId)?.duration ?? clip.outPoint)}
          step={0.01}
          ariaLabel="Clip out point"
          onValueChange={(v) => onUpdate(clip.id, { outPoint: v }, 'Trim clip out')}
        />
      </Field>
      <p className="hint mb-3">Clip length: {formatDuration(dur)}</p>

      <p className="section-title mb-2">Transform</p>
      <Field label={`Scale ${clip.scale.toFixed(2)}×`}>
        <Slider value={clip.scale} min={0.05} max={4} step={0.01} ariaLabel="Clip scale" onValueChange={(v) => onUpdate(clip.id, { scale: v }, 'Scale clip')} />
      </Field>
      <Field label={`Offset X ${clip.offsetX.toFixed(2)}`}>
        <Slider value={clip.offsetX} min={-1} max={1} step={0.01} ariaLabel="Clip X offset" onValueChange={(v) => onUpdate(clip.id, { offsetX: v }, 'Move clip')} />
      </Field>
      <Field label={`Offset Y ${clip.offsetY.toFixed(2)}`}>
        <Slider value={clip.offsetY} min={-1} max={1} step={0.01} ariaLabel="Clip Y offset" onValueChange={(v) => onUpdate(clip.id, { offsetY: v }, 'Move clip')} />
      </Field>
      <Field label={`Rotation ${Math.round(clip.rotation)}°`}>
        <Slider value={clip.rotation} min={-180} max={180} step={1} ariaLabel="Clip rotation" onValueChange={(v) => onUpdate(clip.id, { rotation: v }, 'Rotate clip')} />
      </Field>

      <p className="section-title mb-2">Fades &amp; opacity</p>
      <Field label={`Fade in ${clip.fadeIn.toFixed(1)}s`}>
        <Slider value={clip.fadeIn} min={0} max={Math.min(5, dur)} step={0.1} ariaLabel="Fade in" onValueChange={(v) => onUpdate(clip.id, { fadeIn: v }, 'Fade in')} />
      </Field>
      <Field label={`Fade out ${clip.fadeOut.toFixed(1)}s`}>
        <Slider value={clip.fadeOut} min={0} max={Math.min(5, dur)} step={0.1} ariaLabel="Fade out" onValueChange={(v) => onUpdate(clip.id, { fadeOut: v }, 'Fade out')} />
      </Field>
      <Field label={`Opacity ${Math.round(clip.opacity * 100)}%`}>
        <Slider value={clip.opacity} min={0} max={1} step={0.01} ariaLabel="Clip opacity" onValueChange={(v) => onUpdate(clip.id, { opacity: v }, 'Opacity')} />
      </Field>

      <p className="section-title mb-2">Clip audio</p>
      <div className="inspector-row">
        <label>Mute clip audio</label>
        <Switch checked={clip.muted} onCheckedChange={(v) => onUpdate(clip.id, { muted: v }, 'Mute clip')} ariaLabel="Mute clip audio" />
      </div>
      {!clip.muted ? (
        <Field label={`Volume ${Math.round(clip.volume * 100)}%`}>
          <Slider value={clip.volume} min={0} max={1} step={0.01} ariaLabel="Clip volume" onValueChange={(v) => onUpdate(clip.id, { volume: v }, 'Clip volume')} />
        </Field>
      ) : null}

      <p className="section-title mb-2 mt-3">Spring Zoom Keyframes</p>
      <Button
        variant="outline"
        small
        onClick={() => {
          editDoc((d) => {
            const list = d.springZoomKeyframes ?? []
            const start = Math.max(0, totalDuration(d.clips) > 2 ? 0.4 : 0)
            list.push({
              id: uid('zoom'),
              start,
              end: Math.min(Math.max(0.5, totalDuration(d.clips)), start + 2),
              focusX: 0.5,
              focusY: 0.5,
              scale: 1.4,
              stiffness: 220,
              damping: 24,
            })
            d.springZoomKeyframes = list
          }, 'Add spring zoom')
        }}
      >
        <ZoomIn size={12} aria-hidden /> Add spring zoom (1.4×)
      </Button>
      {(doc.springZoomKeyframes ?? []).length > 0 ? (
        <ul className="mt-2 space-y-1">
          {doc.springZoomKeyframes!.map((z) => (
            <li key={z.id} className="flex items-center justify-between rounded border px-2 py-1 text-xs" style={{ borderColor: 'var(--border)' }}>
              <span>{z.start.toFixed(1)}s–{z.end.toFixed(1)}s · {z.scale.toFixed(1)}×</span>
              <Button
                variant="ghost"
                iconOnly
                small
                aria-label="Remove spring zoom"
                onClick={() => {
                  editDoc((d) => {
                    d.springZoomKeyframes = (d.springZoomKeyframes ?? []).filter((k) => k.id !== z.id)
                  }, 'Remove spring zoom')
                }}
              >
                <X size={11} />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

/* ============================== Text inspector ============================= */

function TextInspector({
  doc,
  playhead,
  duration,
  editDoc,
}: {
  doc: VideoDoc | null
  playhead: number
  duration: number
  editDoc: (fn: (d: VideoDoc) => void, label: string) => void
}) {
  const [text, setText] = useState('')
  const [kind, setKind] = useState<'title' | 'caption' | 'callout'>('title')
  const overlays = doc?.overlays ?? []
  const addOverlay = () => {
    if (!doc || !text.trim() || duration === 0) return
    const start = Math.min(playhead, Math.max(0, duration - 1))
    const o: Overlay = {
      id: uid('ov'),
      kind,
      text: text.trim(),
      start,
      end: Math.min(duration, start + 4),
      x: kind === 'title' ? 0.5 : 0.16,
      y: kind === 'title' ? 0.12 : 0.2,
      fontSize: kind === 'title' ? Math.round(doc.height * 0.07) : Math.round(doc.height * 0.045),
      color: '#ffffff',
      background: kind === 'callout' ? '#1f2922' : null,
      bold: kind !== 'callout',
      align: kind === 'title' ? 'center' : 'left',
      maxWidth: 0.8,
    }
    editDoc(
      (d) => {
        d.overlays.push(o)
      },
      'Add text overlay',
    )
    setText('')
  }
  return (
    <div>
      <p className="section-title mb-2">Add text overlay</p>
      <Field label="Text">
        <input
          className="input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={kind === 'title' ? 'Product demo' : 'Step 1 — Install'}
          maxLength={600}
        />
      </Field>
      <Field label="Style">
        <Select
          value={kind}
          onValueChange={setKind}
          ariaLabel="Overlay style"
          options={[
            { value: 'title', label: 'Title — large, centered' },
            { value: 'caption', label: 'Caption — small' },
            { value: 'callout', label: 'Callout — boxed' },
          ]}
        />
      </Field>
      <Button variant="secondary" onClick={addOverlay} disabled={!text.trim() || duration === 0}>
        <Plus size={13} aria-hidden /> Add at playhead
      </Button>

      <div className="mt-4">
        <p className="section-title mb-2">Overlays ({overlays.length})</p>
        {overlays.length === 0 ? <p className="hint">No text overlays yet.</p> : null}
        <ul className="flex flex-col gap-1.5">
          {overlays.map((o) => (
            <li key={o.id} className="panel flex items-center gap-2 p-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium">{o.text}</span>
                <span className="block text-[10px]" style={{ color: 'var(--muted-foreground)' }}>
                  {o.kind} · {formatDuration(o.start)}–{formatDuration(o.end)}
                </span>
              </span>
              <Button
                variant="ghost"
                iconOnly
                small
                aria-label="Shift start later"
                onClick={() => {
                  const start = clamp(o.start + 0.5, 0, Math.max(0, o.end - 0.2))
                  editDoc((d) => {
                    const t = d.overlays.find((x) => x.id === o.id)
                    if (t) t.start = start
                  }, 'Nudge overlay')
                }}
              >
                <ChevronRight size={12} />
              </Button>
              <Button
                variant="ghost"
                iconOnly
                small
                aria-label="Remove overlay"
                onClick={() => {
                  editDoc(
                    (d) => {
                      d.overlays = d.overlays.filter((x) => x.id !== o.id)
                    },
                    'Remove overlay',
                  )
                }}
              >
                <X size={12} />
              </Button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

/* ============================ Captions inspector =========================== */

function CaptionsInspector({
  doc,
  playhead,
  duration,
  editDoc,
}: {
  doc: VideoDoc | null
  playhead: number
  duration: number
  editDoc: (fn: (d: VideoDoc) => void, label: string) => void
}) {
  const [text, setText] = useState('')
  const captions = doc?.captions ?? []
  const add = () => {
    if (!doc || !text.trim() || duration === 0) return
    // Place after the last caption ends (caption track is chronological).
    const lastEnd = captions.reduce((acc, c) => Math.max(acc, c.end), 0)
    const start = Math.min(lastEnd, Math.max(0, duration - 1))
    const end = Math.min(duration, start + Math.max(1, Math.ceil(text.length / 14)))
    const c: Caption = { id: uid('cap'), start, end, text: text.trim() }
    editDoc(
      (d) => {
        d.captions.push(c)
      },
      'Add caption',
    )
    setText('')
  }
  return (
    <div>
      <p className="section-title mb-2">Burned-in captions</p>
      <p className="hint mb-2">Captions render as white text with a dark outline at the bottom of the frame — they are burned into the export.</p>
      <Field label="Caption text">
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Here is how it works" maxLength={600} />
      </Field>
      <Button variant="secondary" onClick={add} disabled={!text.trim() || duration === 0}>
        <Plus size={13} aria-hidden /> Add caption
      </Button>
      <div className="mt-4">
        <p className="section-title mb-2">Captions ({captions.length})</p>
        {captions.length === 0 ? <p className="hint">No captions yet.</p> : null}
        <ul className="flex flex-col gap-1.5">
          {captions.map((c) => (
            <li key={c.id} className="panel flex items-center gap-2 p-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium">{c.text}</span>
                <span className="block text-[10px]" style={{ color: 'var(--muted-foreground)' }}>
                  {formatDuration(c.start)}–{formatDuration(c.end)} · playhead {formatDuration(playhead)}
                </span>
              </span>
              <Button
                variant="ghost"
                iconOnly
                small
                aria-label="Remove caption"
                onClick={() => {
                  editDoc(
                    (d) => {
                      d.captions = d.captions.filter((x) => x.id !== c.id)
                    },
                    'Remove caption',
                  )
                }}
              >
                <X size={12} />
              </Button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

/* ============================= Audio inspector ============================= */

function AudioInspector({
  doc,
  assets,
  duration,
  editDoc,
}: {
  doc: VideoDoc | null
  assets: { id: string; name: string; duration?: number }[]
  duration: number
  editDoc: (fn: (d: VideoDoc) => void, label: string) => void
}) {
  const audioClips = doc?.audioClips ?? []
  const toast = useAppStore((s) => s.toast)
  const [trimming, setTrimming] = useState(false)
  const profileKey = doc?.audioProfile ? String(doc.audioProfile.targetLufs) : 'off'

  const handleAutoTrimSilence = async () => {
    const firstClip = doc?.clips[0]
    if (!doc || !firstClip) return
    setTrimming(true)
    try {
      const blob = await getAssetBlob(firstClip.assetId)
      if (!blob) throw new Error('Source media missing locally.')
      if (blob.size > 100 * 1024 * 1024) {
        throw new Error('Clip exceeds 100 MB AudioContext silence-scan safety limit.')
      }
      const actx = new AudioContext()
      try {
        const decoded = await actx.decodeAudioData(await blob.arrayBuffer())
        const chans = Array.from({ length: decoded.numberOfChannels }, (_, c) => decoded.getChannelData(c))
        const silences = detectSilenceIntervals(chans, decoded.sampleRate, { thresholdDb: -42, minSilenceMs: 450 })
        const splitClips = buildNonSilentClips(firstClip, silences)
        if (silences.length === 0 || splitClips.length <= 1) {
          toast('info', 'No silent pauses found below -42 dBFS wide enough to split.')
          return
        }
        editDoc((d) => {
          d.clips.splice(0, 1, ...splitClips)
        }, 'Trim silence (RMS)')
        toast('success', `Split around ${silences.length} silent gap(s) cleanly.`)
      } finally {
        await actx.close()
      }
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Could not scan audio for silence.')
    } finally {
      setTrimming(false)
    }
  }

  return (
    <div>
      {doc ? (
        <div className="mb-4 rounded-lg border p-2.5" style={{ borderColor: 'var(--border)' }}>
          <p className="section-title mb-2">Broadcast DSP (ITU-R BS.1770)</p>
          <Field label="Target loudness (-1.0 dBTP limiter)">
            <Select
              value={profileKey}
              ariaLabel="Audio loudness profile"
              options={[
                { value: 'off', label: 'Off (raw mixdown)' },
                { value: '-14', label: '-14 LUFS · Social (Reels / Shorts)' },
                { value: '-16', label: '-16 LUFS · Streaming / Web' },
                { value: '-23', label: '-23 LUFS · Broadcast EBU R128' },
              ]}
              onValueChange={(val) => {
                editDoc((d) => {
                  d.audioProfile = val === 'off' ? undefined : { targetLufs: Number(val), maxTruePeakDbtp: -1 }
                }, 'Set loudness profile')
              }}
            />
          </Field>
          {doc.clips.length > 0 ? (
            <Button variant="outline" small disabled={trimming} onClick={() => void handleAutoTrimSilence()}>
              <Scissors size={12} aria-hidden /> {trimming ? 'Scanning RMS…' : 'Trim silence (RMS)'}
            </Button>
          ) : null}
        </div>
      ) : null}

      {assets.length === 0 ? (
        <div className="empty-state">
          <Music size={20} aria-hidden />
          <p className="text-sm">Import an audio file (MP3/WAV/M4A) to add background music or voiceover.</p>
        </div>
      ) : (
        <>
          <p className="section-title mb-2">Add audio track</p>
      <div className="flex flex-col gap-1">
        {assets.map((a) => (
          <Button
            key={a.id}
            variant="outline"
            small
            onClick={() => {
              editDoc((d) => {
                d.audioClips.push(makeAudioClip(a.id, a.duration ?? 3, 0))
              }, 'Add audio clip')
            }}
          >
            <Plus size={12} aria-hidden /> {a.name}
          </Button>
        ))}
      </div>
      <div className="mt-4">
        <p className="section-title mb-2">Audio clips ({audioClips.length})</p>
        <ul className="flex flex-col gap-1.5">
          {audioClips.map((a) => {
            const meta = assets.find((x) => x.id === a.assetId)
            return (
              <li key={a.id} className="panel p-2">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-xs font-medium">{meta?.name ?? 'Audio'}</span>
                  <Button
                    variant="ghost"
                    iconOnly
                    small
                    aria-label="Remove audio clip"
                    onClick={() => {
                      editDoc(
                        (d) => {
                          d.audioClips = d.audioClips.filter((x) => x.id !== a.id)
                        },
                        'Remove audio clip',
                      )
                    }}
                  >
                    <X size={12} />
                  </Button>
                </div>
                <div className="mt-1 flex items-center gap-2 text-[10px]" style={{ color: 'var(--muted-foreground)' }}>
                  {a.muted ? <VolumeX size={11} aria-hidden /> : <Volume2 size={11} aria-hidden />}
                  <button
                    className="underline"
                    onClick={() => {
                      editDoc((d) => {
                        const t = d.audioClips.find((x) => x.id === a.id)
                        if (t) t.muted = !t.muted
                      }, 'Toggle mute')
                    }}
                  >
                    {a.muted ? 'Unmute' : 'Mute'}
                  </button>
                  <span>offset {formatDuration(a.offset)}</span>
                </div>
                <Field label={`Volume ${Math.round(a.volume * 100)}%`}>
                  <Slider
                    value={a.volume}
                    min={0}
                    max={1}
                    step={0.01}
                    ariaLabel="Audio volume"
                    onValueChange={(v) => {
                      editDoc((d) => {
                        const t = d.audioClips.find((x) => x.id === a.id)
                        if (t) t.volume = v
                      }, 'Audio volume')
                    }}
                  />
                </Field>
                <Field label={`Position ${a.offset.toFixed(1)}s of ${duration.toFixed(1)}s`}>
                  <Slider
                    value={a.offset}
                    min={0}
                    max={Math.max(0, duration)}
                    step={0.05}
                    ariaLabel="Audio position"
                    onValueChange={(v) => {
                      editDoc((d) => {
                        const t = d.audioClips.find((x) => x.id === a.id)
                        if (t) t.offset = v
                      }, 'Move audio')
                    }}
                  />
                </Field>
              </li>
            )
          })}
        </ul>
      </div>
        </>
      )}
    </div>
  )
}

/* ============================== Export dialog ============================== */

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
}: {
  project: Project
  doc: VideoDoc
  capabilities: MediaCapabilities | null
  duration: number
  onClose: () => void
  starMask?: StarAlphaMask | null
  starStrength?: number
  starFinish?: StarFinishMode
  onPreviewFrame?: (canvas: HTMLCanvasElement | OffscreenCanvas, timeSec: number, frameIdx: number, totalFrames: number) => void
  onCompleted?: (result: VideoExportResult, target: VideoEncodeTarget) => void
}) {
  const toast = useAppStore((s) => s.toast)
  const [target, setTarget] = useState<VideoEncodeTarget>('mp4-avc')
  const [quality, setQuality] = useState<QualityLevel>('high')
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

  // Audio-codec transparency: the dialog tells the user which audio codec the
  // export will ACTUALLY use, and warns when MP4 silently carries Opus.
  // Presets first: the audio-info effect below reads `chosen`, which must
  // already be declared (no use-before-define).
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
      width: chosen.w,
      height: chosen.h,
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
  }, [target, quality, preset, includeAudio, doc.fps])

  useEffect(() => {
    if (!capabilities) return
    const best = ENCODE_TARGETS.find((t) => capabilities.videoEncoders[t.id])
    if (best && !capabilities.videoEncoders[target]) {
      // Defer to avoid a synchronous state update cascading renders.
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
          <p className="mt-2 text-sm" style={{ color: 'var(--muted-foreground)' }}>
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
              <p className="mt-1 text-xs" style={{ color: 'var(--danger)' }}>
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
            className="mt-2 flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs"
            style={{ borderColor: 'var(--border)' }}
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
