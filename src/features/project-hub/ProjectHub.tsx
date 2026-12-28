/**
 * Project Hub — the ForgeStudio home screen.
 * Create/open/recover projects, starter workflows, capability + privacy status.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useAppStore, routeForKind } from '@/app/app-store'
import { useProjectStore } from '@/app/project-store'
import { createProject, type Project, type ProjectKind, type starterWorkflowSchema } from '@/engine/projects/schema'
import {
  listProjects,
  loadProject,
  deleteProjectCascade,
  importProjectFile,
  persistImportedProject,
  isCrashedHeartbeat,
  readHeartbeat,
  clearHeartbeat,
  exportProjectZip,
  projectToCanonicalJson,
} from '@/engine/projects/io'
import { openDb, wipeAllData } from '@/engine/storage/db'
import { clearBitmapCache } from '@/engine/media/bitmap-cache'
import { makeClip, makeAudioClip } from '@/engine/video/timeline-model'
import { releasePreviewMedia } from '@/features/video-editor/preview-media'
import { Button, Dialog, ConfirmDialog, Select } from '@/design-system/components'
import { ExtensionCard } from '@/design-system/ExtensionCard'
import { useImportFiles } from '@/features/import/use-import'
import { downloadBlob, safeFilename, formatBytes, uid } from '@/shared/utils'
import {
  Image as ImageIcon,
  Clapperboard,
  Film,
  Eraser,
  Plus,
  Upload,
  Trash2,
  Download,
  HardDrive,
  ShieldCheck,
  RotateCcw,
  Cpu,
  FileJson,
  Sparkles,
  Scale,
  ExternalLink,
  Mic,
  Terminal,
} from 'lucide-react'

type StarterId = (typeof starterWorkflowSchema)['options'][number]

const STUDIOS: { id: string; starter: StarterId; kind: ProjectKind; title: string; subtitle: string; icon: typeof ImageIcon }[] = [
  { id: 'watermark-studio', starter: 'watermark-cleanup', kind: 'watermark', title: 'Watermark Studio', subtitle: 'Clean visible corner marks cleanly', icon: Eraser },
  { id: 'video-studio', starter: 'product-demo', kind: 'video', title: 'Video Studio', subtitle: 'Timeline v2, Audio DSP & WebCodecs', icon: Clapperboard },
  { id: 'image-studio', starter: 'screenshot-annotation', kind: 'image', title: 'Image Studio', subtitle: 'Color, crop, blur & annotations', icon: ImageIcon },
  { id: 'gif-maker', starter: 'readme-gif', kind: 'gif', title: 'GIF Maker', subtitle: 'Frames or clips to crisp GIFs', icon: Film },
]

export const V2_HUB_ACTIVATED = true

const UPCOMING_ROADMAP: {
  id: string
  version: string
  title: string
  description: string
  icon: typeof ImageIcon
}[] = [
  {
    id: 'roadmap-recipes-cli',
    version: 'v2.0',
    title: 'Workflow Recipes, CLI & QA Certs',
    description: 'Reusable .fsrecipe.json pipelines, native ffmpeg CLI execution, and printable .fsreport.html QA certificates.',
    icon: FileJson,
  },
  {
    id: 'roadmap-whisper-captions',
    version: 'v2.0',
    title: 'Local Whisper Captions',
    description: 'On-device transcription worker, undoable silence review, .srt export, and pinned SHA-256 model registry.',
    icon: Mic,
  },
  {
    id: 'roadmap-webgpu-byok',
    version: 'v2.1',
    title: 'Local GPU Upscale & Enhance',
    description: '2× Image & Video upscale + sharpen/denoise · 100% local · No API key required.',
    icon: Sparkles,
  },
  {
    id: 'roadmap-local-mcp',
    version: 'v2.0',
    title: 'Hardened Local MCP & CI Export',
    description: 'Async cancellable 10-tool stdio MCP server + 1-click GitHub Actions CI & MCP agent export.',
    icon: Terminal,
  },
]

const QUICK_WORKFLOWS: { id: string; starter?: StarterId; kind?: ProjectKind; action?: 'templates' | 'batch'; title: string; description: string; icon: typeof ImageIcon }[] = [
  { id: 'screenshot-annotation', starter: 'screenshot-annotation', kind: 'image', title: 'Screenshot Annotation', description: 'Import a screenshot, add arrows, text and blur, and export a clean PNG.', icon: ImageIcon },
  { id: 'social-reel', starter: 'social-reel', kind: 'video', title: 'Social-Ready Video', description: 'Pick a 9:16 or 1:1 aspect ratio, add captions, and export platform-ready files.', icon: Sparkles },
  { id: 'workflow-templates', action: 'templates', title: 'Starter Templates (.fstemplate.json)', description: 'Launch 9:16 Social Vertical, SaaS Spring Zoom, Kinetic Captions & Cards.', icon: Plus },
  { id: 'workflow-batch', action: 'batch', title: 'Batch Recipes (.fsrecipe.json)', description: 'Run local DAG image & watermark cleanup recipes across dropped files.', icon: FileJson },
]

export function ProjectHub() {
  const navigate = useAppStore((s) => s.navigate)
  const toast = useAppStore((s) => s.toast)
  const capabilities = useAppStore((s) => s.capabilities)
  const setTemplatesOpen = useAppStore((s) => s.setTemplatesOpen)
  const setBatchRunnerOpen = useAppStore((s) => s.setBatchRunnerOpen)
  const setMcpExportOpen = useAppStore((s) => s.setMcpExportOpen)
  const openProject = useProjectStore((s) => s.open)
  const { importAndToast } = useImportFiles()

  const [projects, setProjects] = useState<Project[] | null>(null)
  const [recovery, setRecovery] = useState<{ id: string; name: string } | null>(null)
  const [newDialog, setNewDialog] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null)
  const [wipeConfirm, setWipeConfirm] = useState(false)
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null | 'unavailable'>(null)
  const mediaInput = useRef<HTMLInputElement>(null)
  const projectInput = useRef<HTMLInputElement>(null)

  const refresh = useCallback(async () => {
    try {
      await openDb() // fail fast with a clear error if IndexedDB is unavailable
      setProjects(await listProjects())
    } catch (err) {
      setProjects([])
      toast('error', 'Could not open local browser storage.', err instanceof Error ? err.message : undefined)
    }
  }, [toast])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        await openDb()
        const list = await listProjects()
        if (!cancelled) setProjects(list)
      } catch (err) {
        if (!cancelled) {
          setProjects([])
          toast('error', 'Could not open local browser storage.', err instanceof Error ? err.message : undefined)
        }
      }
    })()
    const hb = readHeartbeat()
    if (isCrashedHeartbeat(hb)) {
      void (async () => {
        const p = await loadProject(hb!.id)
        if (!cancelled && p) setRecovery({ id: p.id, name: p.name })
      })()
      clearHeartbeat()
    }
    void (async () => {
      try {
        const e = await navigator.storage?.estimate?.()
        if (!cancelled) {
          if (e && e.usage != null) {
            setStorage({ usage: e.usage, quota: e.quota ?? 0 })
          } else {
            setStorage('unavailable')
          }
        }
      } catch {
        if (!cancelled) setStorage('unavailable')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [toast])

  async function handleOpen(project: Project) {
    openProject(project)
    navigate(routeForKind(project.kind))
  }

  async function handleCreate(kind: ProjectKind, starter?: StarterId, name?: string, firstAsset?: File) {
    const project = createProject({
      id: uid('proj'),
      name: name?.trim() || defaultName(kind, starter),
      kind,
      starter,
    })
    openProject(project)
    // Ensure it exists in storage immediately
    await useProjectStore.getState().save()
    if (firstAsset) {
      await importAndToast([firstAsset])
      // Wire the first asset into the studio doc
      const store = useProjectStore.getState()
      const asset = store.project?.assets[0]
      if (asset && store.project) {
        if (store.project.kind === 'image' && store.project.imageDoc && asset.kind === 'image') {
          store.mutate((d) => {
            d.imageDoc!.baseAssetId = asset.id
          })
        } else if (store.project.kind === 'video' && store.project.videoDoc) {
          store.mutate((d) => {
            if (asset.kind === 'video') {
              d.videoDoc!.clips.push(makeClip(asset.id, asset.duration ?? 5))
              if (asset.width && asset.height) {
                d.videoDoc!.width = asset.width
                d.videoDoc!.height = asset.height
              }
            } else if (asset.kind === 'audio') {
              d.videoDoc!.audioClips.push(makeAudioClip(asset.id, asset.duration ?? 5, 0))
            }
          })
        } else if (store.project.kind === 'gif' && !store.project.gifDoc && asset.kind === 'image') {
          store.mutate((d) => {
            d.gifDoc = { frames: [{ assetId: asset.id, durationMs: 100 }], width: 640, height: 360, loop: true }
          })
        } else if (store.project.kind === 'watermark' && !store.project.watermarkDoc && (asset.kind === 'image' || asset.kind === 'video')) {
          store.mutate((d) => {
            d.watermarkDoc = {
              mode: asset.kind === 'video' ? 'video' : 'image',
              assetIds: [asset.id],
              regions: [],
              method: 'diffusion',
              temporalSmoothing: true,
              authorizedAt: null,
            }
            if (asset.kind === 'video' && !d.videoDoc) {
              d.videoDoc = {
                clips: [makeClip(asset.id, asset.duration ?? 5)],
                audioClips: [],
                overlays: [],
                captions: [],
                width: asset.width ?? 1280,
                height: asset.height ?? 720,
                fps: 30,
                background: '#000000',
              }
            }
          })
        }
      }
    }
    navigate(routeForKind(kind))
    void refresh()
  }

  async function handleImportProjectFile(file: File) {
    try {
      const { project, assetBlobs } = await importProjectFile(file)
      await persistImportedProject(project, assetBlobs)
      toast('success', `Imported project "${project.name}".`, assetBlobs.size > 0 ? `${assetBlobs.size} media files restored.` : undefined)
      await refresh()
      await handleOpen(project)
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Project import failed.')
    }
  }

  const launchRoadmapModule = (id: string) => {
    void useProjectStore.getState().flushSave()
    if (id === 'roadmap-recipes-cli') {
      setBatchRunnerOpen(true)
      return
    }
    if (id === 'roadmap-local-mcp') {
      setMcpExportOpen(true)
      return
    }
    if (id === 'roadmap-whisper-captions') {
      navigate({ view: 'video' })
      return
    }
    if (id === 'roadmap-webgpu-byok') {
      navigate({ view: 'image' })
    }
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-6xl px-5 py-7">
        {/* Recovery banner */}
        {recovery ? (
          <div
            className="mb-5 flex flex-wrap items-center gap-3 rounded-xl border p-4"
            style={{ borderColor: 'var(--warning)', background: 'var(--warning-muted-bg)' }}
            role="alert"
          >
            <RotateCcw size={18} aria-hidden style={{ color: 'var(--warning)' }} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">Recovery available</p>
              <p className="text-muted text-sm">
                The project “{recovery.name}” was open when the session ended. Its latest autosaved state is preserved.
              </p>
            </div>
            <Button
              variant="primary"
              small
              onClick={async () => {
                const p = await loadProject(recovery.id)
                if (p) {
                  openProject(p, 'Recovered — the latest autosaved state was restored.')
                  navigate(routeForKind(p.kind))
                }
              }}
            >
              Recover project
            </Button>
            <Button variant="ghost" small onClick={() => setRecovery(null)}>
              Dismiss
            </Button>
          </div>
        ) : null}

        {/* Compact App-First Hero */}
        <section className="panel mb-6 rounded-xl p-5 sm:p-6">
          <span
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold"
            style={{ background: 'var(--sage-soft)', color: 'var(--sage)' }}
          >
            <ShieldCheck size={12} aria-hidden /> 100% On-Device · Zero Uploads
          </span>
          <h1 className="text-heading mt-2.5 text-2xl font-semibold tracking-tight sm:text-3xl">
            Your local-first <span className="text-accent-strong font-serif-italic">creative studio</span>
          </h1>
          <p className="text-muted mt-1.5 max-w-2xl text-sm">
            Remove visible marks, edit video timelines, transform images, and build GIFs in your browser. MIT open source.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              className="min-h-11"
              onClick={() => {
                void useProjectStore.getState().flushSave()
                navigate({ view: 'watermark' })
              }}
            >
              <Eraser size={15} aria-hidden /> Open Watermark Studio
            </Button>
            <Button variant="outline" className="min-h-11" onClick={() => mediaInput.current?.click()}>
              <Upload size={15} aria-hidden /> Quick Import
            </Button>
            <Button variant="outline" small onClick={() => setNewDialog(true)}>
              <Plus size={14} aria-hidden /> New project
            </Button>
            <Button variant="outline" small onClick={() => projectInput.current?.click()}>
              <Upload size={14} aria-hidden /> Open file
            </Button>
            <Button variant="outline" small onClick={() => setTemplatesOpen(true)}>
              <Sparkles size={14} aria-hidden /> Templates
            </Button>
            <Button variant="outline" small onClick={() => setBatchRunnerOpen(true)}>
              <FileJson size={14} aria-hidden /> Batch recipes
            </Button>
            <a
              href="https://github.com/agrahri1997/ForgeStudio"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-ghost btn-sm"
            >
              GitHub <ExternalLink size={13} aria-hidden />
            </a>
          </div>
        </section>

        {/* Studio Launcher Grid (2x2 mobile, 4-col desktop) */}
        <section aria-label="Studios launcher" className="mb-6">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <h2 className="section-title">Studios</h2>
            <span
              data-testid="hub-status-pill"
              className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold tracking-wider uppercase"
              style={{ background: 'var(--sage-soft)', color: 'var(--sage)' }}
            >
              {V2_HUB_ACTIVATED ? '8 ACTIVE · 0 UPCOMING' : '4 ACTIVE · 4 UPCOMING'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4 lg:gap-3">
            {STUDIOS.map((s) => (
              <button
                key={s.id}
                className="panel group flex min-h-20 flex-col items-start gap-2 rounded-xl p-3.5 text-left transition-shadow hover:shadow-md active:scale-[0.98]"
                onClick={() => {
                  void useProjectStore.getState().flushSave()
                  navigate({ view: s.kind })
                }}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span
                    className="chip-accent flex h-9 w-9 items-center justify-center rounded-lg"
                  >
                    <s.icon size={17} aria-hidden />
                  </span>
                  <span
                    className="rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wider uppercase"
                    style={{ background: 'var(--sage-soft)', color: 'var(--sage)' }}
                  >
                    Active
                  </span>
                </div>
                <span className="min-w-0">
                  <span className="text-heading block text-sm font-semibold">{s.title}</span>
                  <span className="text-muted mt-0.5 block text-xs">{s.subtitle}</span>
                </span>
              </button>
            ))}
          </div>
        </section>

        {/* Runtime Modules: Upcoming badges gated until Stage 5 activation, then all 8 ACTIVE */}
        <section aria-labelledby="roadmap-heading" className="mb-6">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <h2 id="roadmap-heading" className="section-title">
              {V2_HUB_ACTIVATED ? 'Runtime & Automation Modules' : 'Upcoming roadmap'}
            </h2>
            <a
              href="https://github.com/agrahri1997/ForgeStudio"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium underline-offset-2 hover:underline"
              style={{ color: 'var(--accent-ink)' }}
            >
              Follow on GitHub <ExternalLink size={12} aria-hidden />
            </a>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4 lg:gap-3">
            {UPCOMING_ROADMAP.map((item) =>
              V2_HUB_ACTIVATED ? (
                item.id === 'roadmap-webgpu-byok' ? (
                  <div
                    key={item.id}
                    className="panel flex flex-col gap-2 rounded-xl p-3.5 text-left transition-shadow hover:shadow-md"
                  >
                    <button
                      type="button"
                      data-testid={item.id}
                      onClick={() => launchRoadmapModule(item.id)}
                      className="flex flex-col gap-2 text-left active:scale-[0.99]"
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="chip-accent flex h-8 w-8 items-center justify-center rounded-lg" aria-hidden>
                          <item.icon size={15} />
                        </span>
                        <span
                          className="rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wider uppercase"
                          style={{ background: 'var(--sage-soft)', color: 'var(--sage)' }}
                        >
                          Active
                        </span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <h3 className="text-heading text-sm font-semibold">{item.title}</h3>
                        <p className="text-muted mt-0.5 text-xs leading-relaxed">{item.description}</p>
                      </div>
                    </button>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => launchRoadmapModule(item.id)}
                        className="rounded-md px-2 py-0.5 text-[11px] font-medium hover:underline underline-offset-2"
                        style={{ background: 'var(--surface-muted)', color: 'var(--foreground)' }}
                      >
                        Image 2×
                      </button>
                      <button
                        type="button"
                        data-testid="hub-video-upscale-btn"
                        className="rounded-md px-2 py-0.5 text-[11px] font-medium underline-offset-2 hover:underline"
                        style={{ background: 'var(--accent-soft)', color: 'var(--accent-ink)' }}
                        onClick={() => {
                          void useProjectStore.getState().flushSave()
                          navigate({ view: 'video' })
                        }}
                      >
                        Video 2× Upscale →
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={item.id}
                    onClick={() => launchRoadmapModule(item.id)}
                    className="panel flex flex-col gap-2 rounded-xl p-3.5 text-left transition-shadow hover:shadow-md active:scale-[0.98]"
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="chip-accent flex h-8 w-8 items-center justify-center rounded-lg" aria-hidden>
                        <item.icon size={15} />
                      </span>
                      <span
                        className="rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wider uppercase"
                        style={{ background: 'var(--sage-soft)', color: 'var(--sage)' }}
                      >
                        Active
                      </span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="text-heading text-sm font-semibold">{item.title}</h3>
                      <p className="text-muted mt-0.5 text-xs leading-relaxed">{item.description}</p>
                    </div>
                  </button>
                )
              ) : (
                <article
                  key={item.id}
                  data-testid={item.id}
                  className="panel flex flex-col gap-2 rounded-xl p-3.5"
                  style={{ background: 'var(--surface-muted)', borderStyle: 'dashed', borderColor: 'var(--border-strong)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="flex h-8 w-8 items-center justify-center rounded-lg"
                      style={{ background: 'var(--surface)', color: 'var(--muted-foreground)' }}
                      aria-hidden
                    >
                      <item.icon size={15} />
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span
                        className="rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold"
                        style={{ background: 'var(--surface)', color: 'var(--foreground)' }}
                      >
                        {item.version}
                      </span>
                      <span
                        className="rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wider uppercase"
                        style={{ background: 'var(--accent-soft)', color: 'var(--accent-ink)' }}
                      >
                        COMING SOON
                      </span>
                    </div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="text-heading text-sm font-semibold">{item.title}</h3>
                    <p className="text-muted mt-0.5 text-xs leading-relaxed">{item.description}</p>
                  </div>
                  {item.id === 'roadmap-webgpu-byok' ? (
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => launchRoadmapModule(item.id)}
                        className="rounded-md px-2 py-0.5 text-[11px] font-medium hover:underline underline-offset-2"
                        style={{ background: 'var(--surface)', color: 'var(--foreground)' }}
                      >
                        Image 2×
                      </button>
                      <button
                        type="button"
                        data-testid="hub-video-upscale-btn"
                        className="rounded-md px-2 py-0.5 text-[11px] font-medium underline-offset-2 hover:underline"
                        style={{ background: 'var(--accent-soft)', color: 'var(--accent-ink)' }}
                        onClick={() => {
                          void useProjectStore.getState().flushSave()
                          navigate({ view: 'video' })
                        }}
                      >
                        Video 2× Upscale →
                      </button>
                    </div>
                  ) : null}
                </article>
              ),
            )}
          </div>
        </section>

        {/* Recent projects (elevated for returning creators) */}
        <section aria-labelledby="recent-heading" className="mb-6">
          <h2 id="recent-heading" className="section-title mb-2.5">
            Recent projects
          </h2>
          {projects === null ? (
            <p className="text-muted text-sm">
              Loading…
            </p>
          ) : projects.length === 0 ? (
            <div className="text-muted panel flex items-center gap-3 p-4 text-sm">
              <Clapperboard size={18} aria-hidden />
              <span>No projects yet. Launch any studio above — your work autosaves locally.</span>
            </div>
          ) : (
            <ul className="flex flex-col gap-2">
              {projects.map((p) => (
                <li key={p.id} className="panel flex items-center gap-2 p-2.5 sm:gap-3 sm:p-3">
                  <span
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg"
                    style={{ background: 'var(--surface-muted)', color: 'var(--muted-foreground)' }}
                    aria-hidden
                  >
                    {p.kind === 'image' ? <ImageIcon size={16} /> : p.kind === 'video' ? <Clapperboard size={16} /> : p.kind === 'gif' ? <Film size={16} /> : <Eraser size={16} />}
                  </span>
                  <button className="min-h-11 min-w-0 flex-1 text-left" onClick={() => void handleOpen(p)}>
                    <span className="block truncate text-sm font-medium">{p.name}</span>
                    <span className="text-muted block text-xs tabular-nums">
                      {kindLabel(p.kind)} · {p.assets.length} asset{p.assets.length === 1 ? '' : 's'} · updated {new Date(p.updatedAt).toLocaleString()}
                    </span>
                  </button>
                  <Button
                    variant="ghost"
                    iconOnly
                    className="min-h-11 min-w-11"
                    aria-label={`Export project ${p.name} as ZIP bundle`}
                    onClick={async () => {
                      try {
                        const store = useProjectStore.getState()
                        let sourceProject = p
                        if (store.project?.id === p.id) {
                          await store.flushSave()
                          sourceProject = useProjectStore.getState().project ?? p
                        }
                        const blob = await exportProjectZip(sourceProject)
                        downloadBlob(blob, `${safeFilename(sourceProject.name)}-project.zip`)
                        toast('success', 'Project bundle exported.')
                      } catch (err) {
                        toast('error', 'Could not export the project bundle.', err instanceof Error ? err.message : undefined)
                      }
                    }}
                  >
                    <Download size={15} aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    iconOnly
                    className="min-h-11 min-w-11"
                    aria-label={`Export project ${p.name} as canonical .fsproject.json`}
                    onClick={async () => {
                      if (p.assets.length > 0) {
                        toast('info', 'Canonical .fsproject.json excludes embedded media blobs.', 'Use the ZIP bundle to include media files.')
                      }
                      try {
                        const json = await projectToCanonicalJson(p)
                        downloadBlob(new Blob([json], { type: 'application/json' }), `${safeFilename(p.name)}.fsproject.json`)
                      } catch (err) {
                        toast('error', 'Could not export .fsproject.json.', err instanceof Error ? err.message : undefined)
                      }
                    }}
                  >
                    <FileJson size={15} aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    iconOnly
                    className="min-h-11 min-w-11"
                    aria-label={`Delete project ${p.name}`}
                    onClick={() => setDeleteTarget(p)}
                  >
                    <Trash2 size={15} aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Quick workflows & open standard automation */}
        <section aria-labelledby="starters-heading" className="mb-6">
          <h2 id="starters-heading" className="section-title mb-2.5">
            Start a workflow
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {QUICK_WORKFLOWS.map((s) => (
              <button
                key={s.id}
                className="panel group flex min-h-16 items-start gap-3 p-3.5 text-left transition-shadow hover:shadow-md"
                onClick={() => {
                  if (s.action === 'templates') setTemplatesOpen(true)
                  else if (s.action === 'batch') setBatchRunnerOpen(true)
                  else if (s.kind) void handleCreate(s.kind, s.starter)
                }}
              >
                <span
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg"
                  style={{ background: 'var(--surface-muted)', color: 'var(--accent-ink)' }}
                >
                  <s.icon size={17} aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{s.title}</span>
                  <span className="text-muted mt-0.5 block text-xs">
                    {s.description}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </section>

        <input
          ref={mediaInput}
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime,audio/mpeg,audio/wav,audio/mp4,audio/webm,audio/ogg,.png,.jpg,.jpeg,.webp,.gif,.mp4,.webm,.mov,.m4v,.mp3,.wav,.m4a,.aac,.ogg,.weba"
          className="hidden"
          aria-hidden
          onChange={async (e) => {
            const files = Array.from(e.target.files ?? [])
            e.target.value = ''
            if (files.length === 0) return
            const summary = await importAndToast(files, { registerToProject: false })
            if (summary.imported.length > 0) {
              // Ask what to create from the import
              await handleCreate(summary.imported[0]!.kind === 'video' || summary.imported[0]!.kind === 'audio' ? 'video' : 'image')
              // register assets to the now-open project and wire media docs
              const store = useProjectStore.getState()
              if (store.project) {
                store.mutate((d) => {
                  for (const ref of summary.imported) {
                    if (!d.assets.some((a) => a.id === ref.id)) d.assets.push(ref)
                    if (d.kind === 'video' && d.videoDoc) {
                      if (ref.kind === 'video') {
                        d.videoDoc.clips.push(makeClip(ref.id, ref.duration ?? 5))
                        if (d.videoDoc.clips.length === 1 && ref.width && ref.height) {
                          d.videoDoc.width = ref.width
                          d.videoDoc.height = ref.height
                        }
                      } else if (ref.kind === 'audio') {
                        d.videoDoc.audioClips.push(makeAudioClip(ref.id, ref.duration ?? 5, 0))
                      }
                    }
                  }
                  const first = summary.imported[0]!
                  if (d.kind === 'image' && d.imageDoc && first.kind === 'image') {
                    d.imageDoc.baseAssetId = first.id
                  }
                })
              }
            }
          }}
        />
        <input
          ref={projectInput}
          type="file"
          accept=".json,.fsproject,.fsproject.json,.zip,application/json,application/zip"
          className="hidden"
          aria-hidden
          onChange={async (e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) await handleImportProjectFile(file)
          }}
        />

        {/* Status strip */}
        <section className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Environment status">
          <div className="panel p-4">
            <div className="mb-1 flex items-center gap-2 text-sm font-medium">
              <ShieldCheck size={14} aria-hidden className="status-success" /> Privacy
            </div>
            <p className="text-xs text-muted">
              100% local processing. No accounts, no uploads, no analytics.{' '}
              <a href="/privacy.html" target="_blank" rel="noopener noreferrer" className="underline">
                Privacy Policy
              </a>
            </p>
          </div>
          <div className="panel p-4">
            <div className="mb-1 flex items-center gap-2 text-sm font-medium">
              <Cpu size={14} aria-hidden style={{ color: 'var(--info)' }} /> Browser capabilities
            </div>
            <p className="text-muted text-xs">
              {capabilities
                ? `WebCodecs: ${capabilities.webCodecs ? 'yes' : 'no'} · MP4/H.264 export: ${
                    capabilities.videoEncoders['mp4-avc'] ? 'yes' : 'no'
                  } · WebM/VP9: ${capabilities.videoEncoders['webm-vp9'] ? 'yes' : 'no'}`
                : 'Detecting…'}
            </p>
          </div>
          <div className="panel p-4">
            <div className="mb-1 flex items-center gap-2 text-sm font-medium">
              <Scale size={14} aria-hidden className="text-accent-strong" /> MIT Open Source
            </div>
            <p className="text-muted text-xs">
              Free &amp; open source by ForgeGrow AI. Inspect the code on{' '}
              <a
                href="https://github.com/agrahri1997/ForgeStudio"
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent-strong underline"
              >
                GitHub
              </a>{' '}
              or read{' '}
              <a
                href="/THIRD_PARTY_NOTICES.txt"
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent-strong underline"
              >
                third-party notices
              </a>
              .
            </p>
          </div>
          <div className="panel p-4">
            <div className="mb-1 flex items-center gap-2 text-sm font-medium">
              <HardDrive size={14} aria-hidden className="status-warning" /> Local storage
            </div>
            <p className="text-muted text-xs tabular-nums">
              {storage === null
                ? 'Checking…'
                : storage === 'unavailable'
                  ? 'Usage quota reported by browser.'
                  : `${formatBytes(storage.usage)} used${storage.quota > 0 ? ` of ~${formatBytes(storage.quota)} available` : ' (quota reported by browser)'}.`}
            </p>
            <div className="progress-track mt-2">
              <div
                className="progress-fill"
                style={{
                  width: `${storage && storage !== 'unavailable' && storage.quota > 0 ? Math.min(100, (storage.usage / storage.quota) * 100) : 0}%`,
                }}
              />
            </div>
            <button
              className="status-danger mt-2 text-xs underline"
              onClick={() => setWipeConfirm(true)}
            >
              Delete all local data
            </button>
          </div>
        </section>

        {/* Chrome & Edge Extension (MV3) */}
        <ExtensionCard />

        {/* Studio Guides & ForgeGrow Ecosystem Cross-Links */}
        <footer
          className="mt-6 flex flex-col gap-2 border-t pt-4 text-xs"
          style={{ borderColor: 'var(--border)' }}
          aria-label="ForgeStudio guides and ForgeGrow ecosystem"
        >
          <nav aria-label="Use-case guides" className="text-muted flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-heading font-medium">Guides:</span>
            <a href="/gemini-watermark-remover" className="text-accent-strong underline">Gemini &amp; Veo Watermark Remover</a>
            <a href="/local-video-editor" className="text-accent-strong underline">Local Video Editor</a>
            <a href="/gif-maker" className="text-accent-strong underline">GIF Maker</a>
            <a href="/image-studio" className="text-accent-strong underline">Image Studio</a>
            <a href="/extension" className="text-accent-strong underline">Edge &amp; Chrome Extension</a>
            <a href="/cli-mcp" className="text-accent-strong underline">CLI &amp; MCP Runtime</a>
          </nav>
          <nav aria-label="ForgeGrow AI links" className="text-muted flex flex-wrap items-center gap-x-3 gap-y-1">
            <a href="https://www.forgegrowai.com/" target="_blank" rel="noopener noreferrer" className="text-accent-strong underline">ForgeGrow AI</a>
            <a href="https://www.forgegrowai.com/products" target="_blank" rel="noopener noreferrer" className="text-accent-strong underline">ForgeGrow Products</a>
            <a href="/privacy.html" target="_blank" rel="noopener noreferrer" className="text-accent-strong underline">Privacy Policy</a>
          </nav>
        </footer>
      </div>

      {/* ------------------------- Dialogs ------------------------- */}
      <NewProjectDialog open={newDialog} onOpenChange={setNewDialog} onCreate={handleCreate} />

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="Delete project?"
        message={`Permanently delete "${deleteTarget?.name ?? ''}" and its local media? Files on disk stay untouched.`}
        confirmLabel="Delete permanently"
        danger
        onConfirm={async () => {
          if (!deleteTarget) return
          if (useProjectStore.getState().project?.id === deleteTarget.id) {
            releasePreviewMedia()
            useProjectStore.getState().close({ discard: true })
          }
          await deleteProjectCascade(deleteTarget)
          toast('success', 'Project deleted.')
          void refresh()
        }}
      />

      <ConfirmDialog
        open={wipeConfirm}
        onOpenChange={setWipeConfirm}
        title="Delete ALL local data?"
        message="Permanently delete all ForgeStudio projects, imported assets and thumbnails in this browser? Disk files stay untouched."
        confirmLabel="Delete everything"
        danger
        onConfirm={async () => {
          releasePreviewMedia()
          clearBitmapCache()
          await wipeAllData()
          clearHeartbeat()
          useProjectStore.getState().close({ discard: true })
          toast('success', 'All local data deleted.')
          void refresh()
        }}
      />
    </div>
  )
}

function defaultName(kind: ProjectKind, starter?: StarterId): string {
  if (starter === 'screenshot-annotation') return 'Screenshot annotations'
  if (starter === 'product-demo') return 'Product demo'
  if (starter === 'social-reel') return 'Social reel'
  if (starter === 'readme-gif') return 'README GIF'
  if (starter === 'watermark-cleanup') return 'Mark cleanup'
  return kind === 'image' ? 'Image project' : kind === 'video' ? 'Video project' : kind === 'gif' ? 'GIF project' : 'Cleanup project'
}

function kindLabel(kind: ProjectKind): string {
  return kind === 'image' ? 'Image Studio' : kind === 'video' ? 'Video Studio' : kind === 'gif' ? 'GIF Maker' : 'Watermark Studio'
}

function NewProjectDialog({
  open,
  onOpenChange,
  onCreate,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  onCreate: (kind: ProjectKind, starter?: StarterId, name?: string) => Promise<void>
}) {
  const [kind, setKind] = useState<ProjectKind>('image')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="New project"
      description="Pick a studio. You can import media right after."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              try {
                await onCreate(kind, undefined, name)
                onOpenChange(false)
                setName('')
              } finally {
                setBusy(false)
              }
            }}
          >
            Create project
          </Button>
        </>
      }
    >
      <label className="label" htmlFor="new-project-kind">
        Studio
      </label>
      <Select
        ariaLabel="Project studio"
        value={kind}
        onValueChange={(v) => setKind(v)}
        options={[
          { value: 'image', label: 'Image Studio — photos & annotations' },
          { value: 'video', label: 'Video Studio — timeline, audio & captions' },
          { value: 'gif', label: 'GIF Maker — README demos from frames' },
          { value: 'watermark', label: 'Watermark Studio — visible-mark cleanup' },
        ]}
      />
      <div className="mt-3">
        <label className="label" htmlFor="new-project-name">
          Project name (optional)
        </label>
        <input
          id="new-project-name"
          className="input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={defaultName(kind)}
          maxLength={160}
        />
      </div>
    </Dialog>
  )
}
