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
  projectToPortableJson,
} from '@/engine/projects/io'
import { openDb, wipeAllData } from '@/engine/storage/db'
import { clearBitmapCache } from '@/engine/media/bitmap-cache'
import { makeClip, makeAudioClip } from '@/engine/video/timeline-model'
import { releasePreviewMedia } from '@/features/video-editor/VideoStudio'
import { Button, Dialog, ConfirmDialog, Select } from '@/design-system/components'
import { useImportFiles } from '@/features/import/use-import'
import { downloadBlob, safeFilename, formatBytes, uid } from '@/shared/utils'
import {
  Image as ImageIcon,
  Clapperboard,
  Film,
  Eraser,
  Plus,
  Upload,
  FolderOpen,
  Trash2,
  Download,
  HardDrive,
  ShieldCheck,
  RotateCcw,
  Cpu,
  FileJson,
  Sparkles,
} from 'lucide-react'

type StarterId = (typeof starterWorkflowSchema)['options'][number]

const STARTERS: { id: StarterId; kind: ProjectKind; title: string; description: string; icon: typeof ImageIcon }[] = [
  { id: 'screenshot-annotation', kind: 'image', title: 'Annotate a screenshot', description: 'Import a screenshot, add arrows, text and blur, export a clean PNG.', icon: ImageIcon },
  { id: 'product-demo', kind: 'video', title: 'Prepare a product demo', description: 'Trim a screen recording, add a title and callouts, export an MP4/WebM.', icon: Clapperboard },
  { id: 'social-reel', kind: 'video', title: 'Social-ready video', description: 'Pick a 9:16 / 1:1 ratio, add captions, export platform-ready files.', icon: Sparkles },
  { id: 'readme-gif', kind: 'gif', title: 'README demo GIF', description: 'Combine screenshots into a lightweight looping GIF.', icon: Film },
  { id: 'watermark-cleanup', kind: 'watermark', title: 'Authorized mark cleanup', description: 'Clean a visible sparkle mark from media you own or have rights to.', icon: Eraser },
  { id: 'blank-image', kind: 'image', title: 'Blank image project', description: 'Start from scratch with a single image.', icon: Plus },
  { id: 'blank-video', kind: 'video', title: 'Blank video project', description: 'Start from scratch with an empty timeline.', icon: Plus },
]

export function ProjectHub() {
  const navigate = useAppStore((s) => s.navigate)
  const toast = useAppStore((s) => s.toast)
  const capabilities = useAppStore((s) => s.capabilities)
  const openProject = useProjectStore((s) => s.open)
  const { importAndToast } = useImportFiles()

  const [projects, setProjects] = useState<Project[] | null>(null)
  const [recovery, setRecovery] = useState<{ id: string; name: string } | null>(null)
  const [newDialog, setNewDialog] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null)
  const [wipeConfirm, setWipeConfirm] = useState(false)
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null)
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
    void navigator.storage?.estimate?.().then((e) => {
      if (!cancelled && e.usage != null && e.quota != null) setStorage({ usage: e.usage, quota: e.quota })
    })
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
              <p className="text-sm" style={{ color: 'var(--muted-foreground)' }}>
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

        {/* Hero */}
        <section className="mb-8 flex flex-col items-start gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              Welcome to ForgeStudio
            </h1>
            <p className="mt-1 max-w-lg text-sm" style={{ color: 'var(--muted-foreground)' }}>
              The local-first creative workspace for developers, businesses and creators. Everything runs in your
              browser — your media never leaves this device.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => setNewDialog(true)}>
              <Plus size={15} aria-hidden /> New project
            </Button>
            <Button variant="outline" onClick={() => mediaInput.current?.click()}>
              <Upload size={15} aria-hidden /> Import media
            </Button>
            <Button variant="outline" onClick={() => projectInput.current?.click()}>
              <FolderOpen size={15} aria-hidden /> Open project file
            </Button>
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
          accept=".json,.zip,application/json,application/zip"
          className="hidden"
          aria-hidden
          onChange={async (e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) await handleImportProjectFile(file)
          }}
        />

        {/* Starter workflows */}
        <section aria-labelledby="starters-heading" className="mb-8">
          <h2 id="starters-heading" className="section-title mb-3">
            Start a workflow
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {STARTERS.map((s, i) => (
              <button
                key={s.id}
                className={`panel group flex items-start gap-3 p-4 text-left transition-shadow hover:shadow-md${i === STARTERS.length - 1 ? ' sm:col-span-2 lg:col-span-3' : ''}`}
                onClick={() => void handleCreate(s.kind, s.id)}
              >
                <span
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg"
                  style={{ background: 'var(--surface-muted)', color: 'var(--accent-strong)' }}
                >
                  <s.icon size={17} aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{s.title}</span>
                  <span className="mt-0.5 block text-xs" style={{ color: 'var(--muted-foreground)' }}>
                    {s.description}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </section>

        {/* Recent projects */}
        <section aria-labelledby="recent-heading" className="mb-8">
          <h2 id="recent-heading" className="section-title mb-3">
            Recent projects
          </h2>
          {projects === null ? (
            <p className="text-sm" style={{ color: 'var(--muted-foreground)' }}>
              Loading…
            </p>
          ) : projects.length === 0 ? (
            <div className="empty-state">
              <Clapperboard size={22} aria-hidden />
              <p className="text-sm">No projects yet. Start a workflow above — your work saves automatically to this browser.</p>
            </div>
          ) : (
            <ul className="flex flex-col gap-2">
              {projects.map((p) => (
                <li key={p.id} className="panel flex items-center gap-3 p-3">
                  <span
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                    style={{ background: 'var(--surface-muted)', color: 'var(--muted-foreground)' }}
                    aria-hidden
                  >
                    {p.kind === 'image' ? <ImageIcon size={15} /> : p.kind === 'video' ? <Clapperboard size={15} /> : p.kind === 'gif' ? <Film size={15} /> : <Eraser size={15} />}
                  </span>
                  <button className="min-w-0 flex-1 text-left" onClick={() => void handleOpen(p)}>
                    <span className="block truncate text-sm font-medium">{p.name}</span>
                    <span className="block text-xs" style={{ color: 'var(--muted-foreground)' }}>
                      {kindLabel(p.kind)} · {p.assets.length} asset{p.assets.length === 1 ? '' : 's'} · updated{' '}
                      {new Date(p.updatedAt).toLocaleString()}
                    </span>
                  </button>
                  <Button
                    variant="ghost"
                    iconOnly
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
                    <Download size={14} aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    iconOnly
                    aria-label={`Export project ${p.name} as portable JSON`}
                    onClick={() => {
                      if (p.assets.length > 0) {
                        toast('info', 'JSON export excludes media.', 'Use the ZIP bundle to include media files.')
                      }
                      downloadBlob(new Blob([projectToPortableJson(p)], { type: 'application/json' }), `${safeFilename(p.name)}-project.json`)
                    }}
                  >
                    <FileJson size={14} aria-hidden />
                  </Button>
                  <Button variant="ghost" iconOnly aria-label={`Delete project ${p.name}`} onClick={() => setDeleteTarget(p)}>
                    <Trash2 size={14} aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Status strip */}
        <section className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Environment status">
          <div className="panel p-4">
            <div className="mb-1 flex items-center gap-2 text-sm font-medium">
              <ShieldCheck size={14} aria-hidden style={{ color: 'var(--success)' }} /> Privacy
            </div>
            <p className="text-xs" style={{ color: 'var(--muted-foreground)' }}>
              100% local processing. No accounts, no uploads, no analytics. Verify it yourself: open the browser
              network tab while you work — you will see zero media requests.
            </p>
          </div>
          <div className="panel p-4">
            <div className="mb-1 flex items-center gap-2 text-sm font-medium">
              <Cpu size={14} aria-hidden style={{ color: 'var(--info)' }} /> Browser capabilities
            </div>
            <p className="text-xs" style={{ color: 'var(--muted-foreground)' }}>
              {capabilities
                ? `WebCodecs: ${capabilities.webCodecs ? 'yes' : 'no'} · MP4/H.264 export: ${
                    capabilities.videoEncoders['mp4-avc'] ? 'yes' : 'no'
                  } · WebM/VP9: ${capabilities.videoEncoders['webm-vp9'] ? 'yes' : 'no'}`
                : 'Detecting…'}
            </p>
          </div>
          <div className="panel p-4">
            <div className="mb-1 flex items-center gap-2 text-sm font-medium">
              <HardDrive size={14} aria-hidden style={{ color: 'var(--warning)' }} /> Local storage
            </div>
            <p className="text-xs" style={{ color: 'var(--muted-foreground)' }}>
              {storage ? `${formatBytes(storage.usage)} used of ~${formatBytes(storage.quota)} available.` : 'Checking…'}
            </p>
            <div className="progress-track mt-2">
              <div
                className="progress-fill"
                style={{ width: `${storage ? Math.min(100, (storage.usage / storage.quota) * 100) : 0}%` }}
              />
            </div>
            <button
              className="mt-2 text-xs underline"
              style={{ color: 'var(--danger)' }}
              onClick={() => setWipeConfirm(true)}
            >
              Delete all local data
            </button>
          </div>
        </section>
      </div>

      {/* ------------------------- Dialogs ------------------------- */}
      <NewProjectDialog open={newDialog} onOpenChange={setNewDialog} onCreate={handleCreate} />

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="Delete project?"
        message={`"${deleteTarget?.name ?? ''}" and its locally stored media will be permanently deleted from this browser. Your original files on disk are never touched.`}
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
        message="Every project, imported asset and thumbnail stored by ForgeStudio in this browser will be permanently deleted. Files on your disk are not affected. This cannot be undone."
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
          { value: 'image', label: 'Image Studio — photos, screenshots, documentation visuals' },
          { value: 'video', label: 'Video Studio — timeline editing, product demos, captions' },
          { value: 'gif', label: 'GIF Maker — README demos from screenshots' },
          { value: 'watermark', label: 'Watermark Studio — authorized visible-mark cleanup' },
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
