/**
 * Video Studio — timeline editor with preview, trim/split/reorder,
 * transforms, fades, overlays, captions and verified export.
 * Preview and export share drawVideoFrame() so they match by construction.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useProjectStore } from '@/app/project-store'
import { useAppStore } from '@/app/app-store'
import { ensureStudioProject } from '@/app/ensure-project'
import type { VideoClip, VideoDoc, Overlay, Caption } from '@/engine/projects/schema'
import { getMediaEngineSnapshot, loadMediaEngine, subscribeMediaEngine } from '@/engine/media/media-engine'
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
import { detectSilenceIntervals, buildNonSilentClips, computeWaveformPeaks, type SilenceInterval } from '@/engine/audio/dsp'
import { buildSilenceReview, formatSrtCaptions, sanitizeCaptionText } from '@/engine/audio/whisper-captions'
import { sharedModelRegistry } from '@/engine/models/registry'
import { getAssetBlob } from '@/engine/projects/io'
import { getVideoEl, getAudioEl, seekVideo, releasePreviewMedia, previewVideoEntries } from './preview-media'
import { useImportFiles } from '@/features/import/use-import'

const LazyVideoExportDialog = lazy(() =>
  import('./VideoExportDialog').then((m) => ({ default: m.VideoExportDialog })),
)
import { createSampleVideoFile } from '@/features/import/sample-media'
import { uid, clamp, formatDuration, downloadBlob } from '@/shared/utils'
import { Button, Tooltip, Select, Slider, Switch, Field, ConfirmDialog, MobileBottomSheet } from '@/design-system/components'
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
  X,
  Plus,
  ZoomIn,
  SlidersHorizontal,
  RotateCcw,
  Sparkles,
} from 'lucide-react'

/* Video decode cache moved to ./preview-media.ts */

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
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [exportInitialUpscale, setExportInitialUpscale] = useState<'off' | 'fast-2x'>('off')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [, setFrameReady] = useState(0)
  const [mediaEngineState, setMediaEngineState] = useState(() => getMediaEngineSnapshot())

  const ensureVideoMediaEngine = useCallback(() => {
    void loadMediaEngine()
      .then(() => useAppStore.getState().initFullCapabilities())
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    const unsub = subscribeMediaEngine(() => setMediaEngineState(getMediaEngineSnapshot()))
    ensureVideoMediaEngine()
    return () => {
      unsub()
    }
  }, [ensureVideoMediaEngine])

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
      for (const [assetId, el] of previewVideoEntries()) {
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

  const inspectorContent = doc ? (
    <>
      {rightTab === 'clip' ? <ClipInspector doc={doc} clip={selectedClip} assets={activeProject?.assets ?? []} onUpdate={updateClip} editDoc={editDoc} /> : null}
      {rightTab === 'text' ? <TextInspector doc={doc} playhead={playhead} duration={duration} editDoc={editDoc} /> : null}
      {rightTab === 'captions' ? <CaptionsInspector doc={doc} playhead={playhead} duration={duration} editDoc={editDoc} /> : null}
      {rightTab === 'audio' ? <AudioInspector doc={doc} assets={(activeProject?.assets ?? []).filter((a) => a.kind === 'audio')} duration={duration} editDoc={editDoc} /> : null}
    </>
  ) : null

  const renderInspectorTabs = (mobile = false) =>
    (
      [
        ['clip', Video, 'Clip'],
        ['text', Type, 'Text'],
        ['captions', Subtitles, 'Captions'],
        ['audio', Music, 'Audio'],
      ] as const
    ).map(([id, Icon, label]) => (
      <button
        key={id}
        type="button"
        className={`flex min-w-0 flex-1 items-center justify-center gap-1 font-medium text-xs ${mobile ? 'rounded-md py-1.5' : 'rounded-lg border px-1.5 py-2'}`}
        style={
          mobile
            ? { background: rightTab === id ? 'var(--surface)' : 'transparent', color: rightTab === id ? 'var(--heading)' : 'var(--muted-foreground)' }
            : { background: rightTab === id ? 'var(--accent-soft)' : 'transparent', color: rightTab === id ? 'var(--accent-ink)' : 'var(--muted-foreground)', borderColor: rightTab === id ? 'var(--accent-strong)' : 'transparent' }
        }
        onClick={() => setRightTab(id)}
      >
        <Icon size={13} aria-hidden />
        <span>{label}</span>
      </button>
    ))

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
        className="surface-bar flex shrink-0 flex-wrap items-center gap-1.5 border-b px-3 py-2"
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
        <span className="bg-edge mx-1 h-5 w-px" />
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
        {(
          [
            ['Move clip left', ArrowLeft, -1, (idx: number) => idx > 0, 'Move clip left'],
            ['Move clip right', ArrowRight, 1, (idx: number) => doc && idx >= 0 && idx < doc.clips.length - 1, 'Move clip right'],
          ] as const
        ).map(([label, Icon, delta, canMove, msg]) => (
          <Tooltip key={label} label={label}>
            <Button
              variant="ghost"
              iconOnly
              aria-label={label}
              disabled={!doc || !selectedClipId}
              onClick={() => {
                const idx = doc?.clips.findIndex((c) => c.id === selectedClipId) ?? -1
                if (canMove(idx)) {
                  editDoc((d) => { d.clips = moveClip(d.clips, idx, idx + delta) }, msg)
                }
              }}
            >
              <Icon size={14} />
            </Button>
          </Tooltip>
        ))}
        <span className="bg-edge mx-1 hidden h-5 w-px sm:inline-block" />
        <label className="text-muted hidden cursor-pointer items-center gap-1.5 text-xs sm:flex">
          <Switch checked={showSafeAreas} onCheckedChange={setShowSafeAreas} ariaLabel="Show safe areas" disabled={!doc} />
          Safe areas
        </label>
        <div className="ml-auto flex items-center gap-1.5">
          {mediaEngineState.status === 'loading' ? (
            <span className="badge text-muted" role="status">Loading media engine…</span>
          ) : mediaEngineState.status === 'error' ? (
            <Button variant="outline" small onClick={ensureVideoMediaEngine}>
              <RotateCcw size={12} aria-hidden /> Retry media engine
            </Button>
          ) : null}
          {validationError ? <span className="badge status-danger">{validationError}</span> : null}
          <Button
            variant="outline"
            small
            className="lg:hidden"
            onClick={() => setMobileInspectorOpen(true)}
            aria-label="Open video inspector"
          >
            <SlidersHorizontal size={14} aria-hidden /> Inspector
          </Button>
          <Button
            variant="ghost"
            iconOnly
            className="hidden lg:inline-flex"
            aria-label={inspectorOpen ? 'Hide inspector' : 'Show inspector'}
            title={inspectorOpen ? 'Collapse inspector' : 'Expand inspector'}
            onClick={() => setInspectorOpen((v) => !v)}
          >
            {inspectorOpen ? <ArrowRight size={15} /> : <ArrowLeft size={15} />}
          </Button>
          <Button variant="ghost" small disabled={clips.length === 0} aria-label="Reset video workspace" onClick={() => {
            setPlaying(false)
            setPlayhead(0)
            releasePreviewMedia()
            editDoc((d) => {
              d.clips = []
              d.audioClips = []
              d.overlays = []
              d.captions = []
              d.springZoomKeyframes = []
            }, 'Reset video workspace')
          }}>
            <RotateCcw size={13} aria-hidden /> Reset
          </Button>
          <Button
            variant="outline"
            small
            data-testid="video-upscale-shortcut"
            disabled={clips.length === 0 || !!validationError}
            onClick={() => {
              setExportInitialUpscale('fast-2x')
              setExportOpen(true)
            }}
          >
            <Sparkles size={13} aria-hidden /> 2× Upscale
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              setExportInitialUpscale('off')
              setExportOpen(true)
            }}
            disabled={clips.length === 0 || !!validationError}
          >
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
            className="bg-canvas flex min-h-56 flex-1 items-center justify-center overflow-hidden p-3 lg:min-h-0 lg:p-4"
          >
            {clips.length === 0 ? (
              <div className="panel empty-card shadow-sm sm:p-8">
                <span className="empty-icon">
                  <Clapperboard size={24} aria-hidden />
                </span>
                <p className="text-heading text-lg font-semibold">
                  Start your <span className="text-accent-strong font-serif-italic">video project</span>
                </p>
                <p className="text-muted text-sm">
                  Import a video to preview, trim, edit and export
                </p>
                <div className="flex w-full flex-col items-center justify-center gap-2 sm:w-auto sm:flex-row">
                  <Button variant="primary" className="min-h-11 w-full sm:w-auto sm:px-6" disabled={importing} onClick={() => importInputRef.current?.click()}>
                    <Upload size={15} aria-hidden /> Import media
                  </Button>
                  <Button variant="outline" className="min-h-11 w-full sm:w-auto sm:px-5" disabled={importing} onClick={() => void createSampleVideoFile().then((f) => onImport([f])).catch((e) => toast('error', e instanceof Error ? e.message : 'Sample generation failed'))}>
                    <Sparkles size={15} aria-hidden /> Try Sample
                  </Button>
                </div>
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
          <div className="surface-bar flex shrink-0 items-center gap-2 border-t px-3 py-1.5">
            <Button variant="ghost" iconOnly aria-label="Previous clip boundary" onClick={() => jumpBoundary(-1)} disabled={!doc || duration === 0}>
              <SkipBack size={15} />
            </Button>
            <Button variant="outline" iconOnly aria-label="Previous frame" onClick={() => stepFrame(-1)} disabled={!doc || duration === 0}>
              <ArrowLeft size={15} />
            </Button>
            <Button variant="primary" iconOnly aria-label={playing ? 'Pause' : 'Play'} onClick={() => setPlaying((p) => !p)} disabled={duration === 0}>
              {playing ? <Pause size={15} /> : <Play size={15} />}
            </Button>
            <Button variant="outline" iconOnly aria-label="Next frame" onClick={() => stepFrame(1)} disabled={!doc || duration === 0}>
              <ArrowRight size={15} />
            </Button>
            <Button variant="ghost" iconOnly aria-label="Next clip boundary" onClick={() => jumpBoundary(1)} disabled={!doc || duration === 0}>
              <SkipForward size={15} />
            </Button>
            <span className="text-muted ml-2 font-mono text-xs tabular-nums">
              {formatDuration(playhead)} / {formatDuration(duration)}
            </span>
            <span className="text-muted ml-auto hidden text-xs md:inline">
              {doc ? `${doc.width}×${doc.height} · ${doc.fps} fps · ${frameCount(duration, doc.fps)} frames` : '1280×720 · 30 fps'}
            </span>
          </div>

          {/* Timeline */}
          <div className="surface-bar shrink-0 max-h-44 lg:max-h-48 overflow-y-auto border-t">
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
                    <span className="text-muted m-auto px-4 text-center text-xs whitespace-normal leading-snug">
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
                  <span className="bg-accent absolute -left-1.5 -top-1 h-3 w-3.5 rounded-sm" />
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

        {/* Desktop Inspector (lg+) */}
        {inspectorOpen ? (
          <aside
            aria-label="Video inspector"
            className="surface-bar hidden lg:flex lg:h-full lg:min-h-0 lg:w-80 lg:shrink-0 lg:flex-col lg:overflow-hidden lg:border-l"
          >
            <div className="surface-bar flex shrink-0 gap-1 border-b p-2">
              {renderInspectorTabs(false)}
            </div>

            <div data-testid="video-inspector-scroll" className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-3">
              {inspectorContent}
            </div>
          </aside>
        ) : null}
      </div>

      {/* Mobile Inspector Bottom Sheet (<lg) */}
      <MobileBottomSheet open={mobileInspectorOpen} onOpenChange={setMobileInspectorOpen} title="Video & Audio DSP Inspector">
        <div className="surface-muted-bar mb-3 flex gap-1 rounded-lg border p-1">
          {renderInspectorTabs(true)}
        </div>
        {inspectorContent}
      </MobileBottomSheet>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this clip?"
        message="The clip is removed from the timeline and later clips shift left. The source file stays in the project."
        confirmLabel="Delete clip"
        danger
        onConfirm={handleDeleteClip}
      />

      {exportOpen && activeProject && doc ? (
        <Suspense fallback={null}>
          <LazyVideoExportDialog
            project={activeProject}
            doc={doc}
            capabilities={capabilities}
            defaultUpscaleMode={exportInitialUpscale}
            onClose={() => {
              setExportOpen(false)
              setExportInitialUpscale('off')
            }}
            duration={duration}
          />
        </Suspense>
      ) : null}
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

      <p className="section-title mb-2">Transform &amp; fades</p>
      {(
        [
          [`Scale ${clip.scale.toFixed(2)}×`, clip.scale, 0.05, 4, 0.01, 'Clip scale', 'scale', 'Scale clip'],
          [`Offset X ${clip.offsetX.toFixed(2)}`, clip.offsetX, -1, 1, 0.01, 'Clip X offset', 'offsetX', 'Move clip'],
          [`Offset Y ${clip.offsetY.toFixed(2)}`, clip.offsetY, -1, 1, 0.01, 'Clip Y offset', 'offsetY', 'Move clip'],
          [`Rotation ${Math.round(clip.rotation)}°`, clip.rotation, -180, 180, 1, 'Clip rotation', 'rotation', 'Rotate clip'],
          [`Fade in ${clip.fadeIn.toFixed(1)}s`, clip.fadeIn, 0, Math.min(5, dur), 0.1, 'Fade in', 'fadeIn', 'Fade in'],
          [`Fade out ${clip.fadeOut.toFixed(1)}s`, clip.fadeOut, 0, Math.min(5, dur), 0.1, 'Fade out', 'fadeOut', 'Fade out'],
          [`Opacity ${Math.round(clip.opacity * 100)}%`, clip.opacity, 0, 1, 0.01, 'Clip opacity', 'opacity', 'Opacity'],
        ] as const
      ).map(([label, value, min, max, step, aria, key, msg]) => (
        <Field key={key} label={label}>
          <Slider value={value} min={min} max={max} step={step} ariaLabel={aria} onValueChange={(v) => onUpdate(clip.id, { [key]: v }, msg)} />
        </Field>
      ))}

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
            <li key={z.id} className="border-edge flex items-center justify-between rounded border px-2 py-1 text-xs">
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
                <span className="text-muted block text-[10px]">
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
                <ArrowRight size={12} />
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
  const toast = useAppStore((s) => s.toast)
  const [text, setText] = useState('')
  const [scanning, setScanning] = useState(false)
  const [silences, setSilences] = useState<SilenceInterval[]>([])
  const [selectedSilences, setSelectedSilences] = useState<Record<number, boolean>>({})
  const [whisperBusy, setWhisperBusy] = useState(false)
  const [whisperProgress, setWhisperProgress] = useState<string | null>(null)
  const workerRef = useRef<Worker | null>(null)
  const activeJobIdRef = useRef<number>(0)
  const [, setRegistryTick] = useState(0)
  const captions = doc?.captions ?? []
  const verifiedWhisper =
    sharedModelRegistry.getActiveModel('whisper-tiny-en-q8') ?? sharedModelRegistry.getActiveModel('whisper-base-en-q8')

  useEffect(() => {
    let alive = true
    void (async () => {
      await Promise.all([
        sharedModelRegistry.restoreFromCache('whisper-tiny-en-q8'),
        sharedModelRegistry.restoreFromCache('whisper-base-en-q8'),
      ])
      if (alive) setRegistryTick((n) => n + 1)
    })()
    return () => {
      alive = false
      workerRef.current?.terminate()
      workerRef.current = null
    }
  }, [])

  const add = () => {
    if (!doc || !text.trim() || duration === 0) return
    const lastEnd = captions.reduce((acc, c) => Math.max(acc, c.end), 0)
    const start = Math.min(lastEnd, Math.max(0, duration - 1))
    const end = Math.min(duration, start + Math.max(1, Math.ceil(text.length / 14)))
    const c: Caption = { id: uid('cap'), start, end, text: sanitizeCaptionText(text) }
    editDoc(
      (d) => {
        d.captions.push(c)
      },
      'Add caption',
    )
    setText('')
  }

  const scanClipSilences = async () => {
    const firstClip = doc?.clips[0]
    if (!doc || !firstClip) return
    setScanning(true)
    try {
      const blob = await getAssetBlob(firstClip.assetId)
      if (!blob || blob.size > 100 * 1024 * 1024) {
        throw new Error(blob ? 'Clip exceeds 100 MB AudioContext limit.' : 'Source media missing locally.')
      }
      const actx = new AudioContext()
      try {
        const decoded = await actx.decodeAudioData(await blob.arrayBuffer())
        const chans = Array.from({ length: decoded.numberOfChannels }, (_, ch) => decoded.getChannelData(ch))
        const rev = buildSilenceReview(chans, decoded.sampleRate, { thresholdDb: -42, minSilenceMs: 450 })
        setSilences(rev.silences)
        const nextSel: Record<number, boolean> = {}
        rev.silences.forEach((_, idx) => {
          nextSel[idx] = true
        })
        setSelectedSilences(nextSel)
        toast('info', rev.silences.length > 0 ? `Detected ${rev.silences.length} silent gap(s) for review.` : 'No silence gaps detected below -42 dBFS.')
      } finally {
        await actx.close()
      }
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Could not scan audio.')
    } finally {
      setScanning(false)
    }
  }

  const applyReviewedSilenceCuts = () => {
    const firstClip = doc?.clips[0]
    if (!doc || !firstClip) return
    const chosen = silences.filter((_, i) => selectedSilences[i])
    const splitClips = buildNonSilentClips(firstClip, chosen)
    if (chosen.length === 0 || splitClips.length <= 1) {
      toast('info', 'Select at least one interior silence interval to cut.')
      return
    }
    editDoc((d) => {
      d.clips.splice(0, 1, ...splitClips)
    }, 'Apply reviewed silence cuts')
    toast('success', `Trimmed ${chosen.length} silence interval(s) cleanly (undoable).`)
  }

  const runWhisperWorker = async () => {
    const firstClip = doc?.clips[0]
    if (!doc || !firstClip) return
    if (!verifiedWhisper) {
      toast('warning', 'Offline-Strict: verify a pinned Whisper model in Settings before running local ASR.')
      return
    }
    setWhisperBusy(true)
    setWhisperProgress('Preparing 16 kHz audio…')
    try {
      const blob = await getAssetBlob(firstClip.assetId)
      if (!blob || blob.size > 100 * 1024 * 1024) {
        throw new Error(blob ? 'Clip exceeds 100 MB AudioContext limit.' : 'Source media missing locally.')
      }
      const actx = new AudioContext()
      let channels: Float32Array[]
      let sampleRate: number
      try {
        const decoded = await actx.decodeAudioData(await blob.arrayBuffer())
        sampleRate = decoded.sampleRate
        channels = Array.from({ length: decoded.numberOfChannels }, (_, c) => new Float32Array(decoded.getChannelData(c)))
      } finally {
        await actx.close()
      }
      const w = workerRef.current ?? new Worker(new URL('../../workers/whisper.worker.ts', import.meta.url), { type: 'module' })
      workerRef.current = w

      const runWorkerMsg = <T extends { id: number; ok: boolean; type: string; error?: string }>(
        msg: Record<string, unknown>,
        onProgressMsg?: (d: T) => void,
      ) => {
        activeJobIdRef.current += 1
        const msgId = activeJobIdRef.current
        return new Promise<T>((resolve, reject) => {
          const onMsg = (ev: MessageEvent<T>) => {
            if (ev.data.id !== msgId) return
            if (ev.data.type === 'progress') {
              onProgressMsg?.(ev.data)
              return
            }
            w.removeEventListener('message', onMsg)
            w.removeEventListener('error', onErr)
            if (!ev.data.ok) {
              reject(new Error(ev.data.error ?? 'Whisper worker failed'))
              return
            }
            resolve(ev.data)
          }
          const onErr = (ev: ErrorEvent) => {
            w.removeEventListener('message', onMsg)
            w.removeEventListener('error', onErr)
            reject(new Error(ev.message || 'Whisper worker error'))
          }
          w.addEventListener('message', onMsg)
          w.addEventListener('error', onErr)
          w.postMessage({ id: msgId, ...msg })
        })
      }

      // Synchronize verified model into isolated Worker registry via OPFS restore or transferred copy
      const restored = await runWorkerMsg<{ id: number; ok: boolean; type: string; activatedModelId?: string }>({
        type: 'restoreCached',
        modelId: verifiedWhisper.manifest.id,
      })
      if (!restored.activatedModelId) {
        const bufCopy = verifiedWhisper.bytes.slice().buffer
        await runWorkerMsg({
          type: 'activateModel',
          modelId: verifiedWhisper.manifest.id,
          bytes: bufCopy,
          customManifest: verifiedWhisper.manifest,
        })
      }

      const res = await runWorkerMsg<{ id: number; ok: boolean; type: string; done?: number; total?: number; cues?: Caption[] }>(
        { type: 'transcribe', modelId: verifiedWhisper.manifest.id, sampleRate, channels },
        (d) => setWhisperProgress(`Transcribing ${d.done}/${d.total}…`),
      )
      if (res.cues && res.cues.length > 0) {
        editDoc((vd) => {
          vd.captions.push(...res.cues!)
        }, 'Generate Whisper captions')
      }
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Whisper transcription failed.')
    } finally {
      setWhisperBusy(false)
      setWhisperProgress(null)
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <p className="section-title mb-1.5">Local Whisper Captions</p>
        <p className="hint mb-2">
          {verifiedWhisper
            ? `Model active: ${verifiedWhisper.manifest.name} (${verifiedWhisper.verifiedSha256.slice(0, 10)}).`
            : 'No SHA-256 verified Whisper weights loaded. Verify weights in Settings or edit/export .srt captions below.'}
        </p>
        <div className="flex flex-wrap gap-1.5">
          <Button
            variant="secondary"
            small
            disabled={!doc || doc.clips.length === 0 || whisperBusy}
            onClick={() => void runWhisperWorker()}
          >
            <Sparkles size={12} aria-hidden /> {whisperProgress ?? 'Transcribe (Whisper)'}
          </Button>
          {whisperBusy ? (
            <Button
              variant="danger"
              small
              onClick={() => {
                workerRef.current?.postMessage({ id: activeJobIdRef.current + 100_000, type: 'cancel', targetId: activeJobIdRef.current })
              }}
            >
              Cancel
            </Button>
          ) : null}
          <Button
            variant="outline"
            small
            disabled={captions.length === 0}
            onClick={() => downloadBlob(new Blob([formatSrtCaptions(captions)], { type: 'text/plain;charset=utf-8' }), 'captions.srt')}
          >
            <Download size={12} aria-hidden /> Export .srt
          </Button>
        </div>
        <p className="text-muted mt-1.5 text-[11px] leading-snug">
          Browser builds verify SHA-256 local weights in OPFS and require an attached local ONNX/WASM decoder engine (zero bundled binary bloat; use <span className="font-mono">.srt</span> import/export or the silence trimmer below otherwise).
        </p>
      </div>

      <div className="border-edge rounded-lg border p-2.5">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <p className="section-title">Silence Review (Undoable)</p>
          <Button variant="outline" small disabled={!doc || doc.clips.length === 0 || scanning} onClick={() => void scanClipSilences()}>
            <Scissors size={12} aria-hidden /> {scanning ? 'Scanning…' : 'Scan silences'}
          </Button>
        </div>
        {silences.length > 0 ? (
          <div className="space-y-1.5">
            <ul className="max-h-28 space-y-1 overflow-y-auto text-xs">
              {silences.map((s, idx) => (
                <li key={`${s.startSec}-${s.endSec}`} className="flex items-center justify-between gap-2">
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={Boolean(selectedSilences[idx])}
                      onChange={(e) => setSelectedSilences((prev) => ({ ...prev, [idx]: e.target.checked }))}
                    />
                    <span className="font-mono">{formatDuration(s.startSec)}–{formatDuration(s.endSec)}</span>
                  </label>
                  <span className="text-muted font-mono">{Math.round((s.endSec - s.startSec) * 1000)}ms</span>
                </li>
              ))}
            </ul>
            <Button variant="secondary" small onClick={applyReviewedSilenceCuts}>
              Apply selected cuts
            </Button>
          </div>
        ) : (
          <p className="hint">Scan timeline audio below -42 dBFS to inspect and trim pauses non-destructively.</p>
        )}
      </div>

      <div>
        <p className="section-title mb-1.5">Add & Edit Captions ({captions.length})</p>
        <Field label="Caption text">
          <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Here is how it works" maxLength={600} />
        </Field>
        <Button variant="secondary" small onClick={add} disabled={!text.trim() || duration === 0}>
          <Plus size={13} aria-hidden /> Add caption
        </Button>
        {captions.length === 0 ? <p className="hint mt-2">No captions yet.</p> : null}
        <ul className="mt-2 flex flex-col gap-1.5">
          {captions.map((c) => (
            <li key={c.id} className="panel space-y-1 p-2">
              <div className="flex items-center gap-1.5">
                <input
                  aria-label={`Edit caption at ${formatDuration(c.start)}`}
                  className="input h-7 flex-1 px-2 text-xs"
                  value={c.text}
                  onChange={(e) => {
                    const nextVal = sanitizeCaptionText(e.target.value)
                    editDoc(
                      (d) => {
                        const found = d.captions.find((x) => x.id === c.id)
                        if (found) found.text = nextVal
                      },
                      'Edit caption text',
                    )
                  }}
                />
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
              </div>
              <span className="text-muted block font-mono text-[10px]">
                {formatDuration(c.start)}–{formatDuration(c.end)} · playhead {formatDuration(playhead)}
              </span>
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
        <div className="border-edge mb-4 rounded-lg border p-2.5">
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
                <div className="text-muted mt-1 flex items-center gap-2 text-[10px]">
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
                {(
                  [
                    [`Volume ${Math.round(a.volume * 100)}%`, a.volume, 0, 1, 0.01, 'Audio volume', 'volume', 'Audio volume'],
                    [`Position ${a.offset.toFixed(1)}s of ${duration.toFixed(1)}s`, a.offset, 0, Math.max(0, duration), 0.05, 'Audio position', 'offset', 'Move audio'],
                  ] as const
                ).map(([label, value, min, max, step, aria, key, msg]) => (
                  <Field key={key} label={label}>
                    <Slider
                      value={value}
                      min={min}
                      max={max}
                      step={step}
                      ariaLabel={aria}
                      onValueChange={(v) => {
                        editDoc((d) => {
                          const t = d.audioClips.find((x) => x.id === a.id)
                          if (t) t[key] = v
                        }, msg)
                      }}
                    />
                  </Field>
                ))}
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
