/**
 * Studio top bar: project name (editable), undo/redo, save state, back to hub.
 */
import { useState } from 'react'
import { useProjectStore } from '@/app/project-store'
import { useAppStore } from '@/app/app-store'
import { Tooltip } from '@/design-system/components'
import { ArrowLeft, Redo2, Save, Undo2, Check, CloudOff, Loader2, TriangleAlert } from 'lucide-react'

const STUDIO_TITLES: Record<string, string> = {
  watermark: 'Watermark Studio',
  video: 'Video Studio',
  image: 'Image Studio',
  gif: 'GIF Maker',
}

export function StudioHeader() {
  const project = useProjectStore((s) => s.project)
  const saveState = useProjectStore((s) => s.saveState)
  const mutate = useProjectStore((s) => s.mutate)
  const undo = useProjectStore((s) => s.undo)
  const redo = useProjectStore((s) => s.redo)
  const save = useProjectStore((s) => s.save)
  const view = useAppStore((s) => s.route.view)
  const navigate = useAppStore((s) => s.navigate)
  const toast = useAppStore((s) => s.toast)
  const [editingName, setEditingName] = useState(false)
  const [nameDraft, setNameDraft] = useState('')

  const activeProject = project && project.kind === view ? project : null

  const [prevProjectId, setPrevProjectId] = useState<string | null>(null)
  if ((activeProject?.id ?? null) !== prevProjectId) {
    setPrevProjectId(activeProject?.id ?? null)
    if (editingName) setEditingName(false)
  }

  if (!activeProject) {
    return (
      <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
        <button
          type="button"
          className="topbar-btn flex h-10 w-10 shrink-0 items-center justify-center"
          onClick={() => navigate({ view: 'hub' })}
          aria-label="Back to project hub"
        >
          <ArrowLeft size={17} aria-hidden />
        </button>
        <div className="hidden h-5 w-px md:block" style={{ background: 'var(--topbar-border)' }} />
        <span className="truncate text-sm font-semibold" style={{ color: 'var(--topbar-fg)' }}>
          {STUDIO_TITLES[view] ?? 'Studio'}
        </span>
      </div>
    )
  }

  const saveIndicator = {
    saved: { icon: <Check size={13} aria-hidden />, label: 'Saved locally', color: '#86c896' },
    dirty: { icon: <CloudOff size={13} aria-hidden />, label: 'Unsaved changes — autosaving…', color: '#fcd34d' },
    saving: { icon: <Loader2 size={13} className="animate-spin" aria-hidden />, label: 'Saving…', color: 'var(--topbar-muted)' },
    error: { icon: <TriangleAlert size={13} aria-hidden />, label: 'Save failed — storage may be full', color: '#fca5a5' },
  }[saveState]

  return (
    <div className="flex min-w-0 items-center gap-1 sm:gap-2">
      <button
        type="button"
        className="topbar-btn flex h-10 w-10 shrink-0 items-center justify-center"
        onClick={() => navigate({ view: 'hub' })}
        aria-label="Back to project hub"
      >
        <ArrowLeft size={17} aria-hidden />
      </button>
      <div className="hidden h-5 w-px md:block" style={{ background: 'var(--topbar-border)' }} />
      {editingName ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const name = nameDraft.trim()
            if (name) mutate((d) => void (d.name = name))
            setEditingName(false)
          }}
        >
          <input
            className="input max-w-36 sm:max-w-56"
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            autoFocus
            aria-label="Project name"
            onBlur={() => setEditingName(false)}
          />
        </form>
      ) : (
        <button
          className="topbar-btn max-w-36 truncate px-2 py-1 text-sm font-medium sm:max-w-56"
          onClick={() => {
            setNameDraft(activeProject.name)
            setEditingName(true)
          }}
          title="Rename project"
        >
          {activeProject.name}
        </button>
      )}
      <div className="flex items-center gap-0.5 sm:gap-1">
        <Tooltip label="Undo (Ctrl+Z)">
          <button
            type="button"
            className="topbar-btn flex h-8 w-8 items-center justify-center disabled:opacity-40"
            onClick={undo}
            disabled={!(useProjectStore.getState().canUndo())}
            aria-label="Undo"
          >
            <Undo2 size={15} aria-hidden />
          </button>
        </Tooltip>
        <Tooltip label="Redo (Ctrl+Shift+Z / Ctrl+Y)">
          <button
            type="button"
            className="topbar-btn flex h-8 w-8 items-center justify-center disabled:opacity-40"
            onClick={redo}
            disabled={!(useProjectStore.getState().canRedo())}
            aria-label="Redo"
          >
            <Redo2 size={15} aria-hidden />
          </button>
        </Tooltip>
      </div>
      <span className="hidden items-center gap-1.5 text-xs md:inline-flex" style={{ color: saveIndicator.color }} title={saveIndicator.label}>
        {saveIndicator.icon}
        {saveIndicator.label}
      </span>
      <button
        type="button"
        className="topbar-btn inline-flex h-8 items-center gap-1 px-2 text-xs font-medium"
        title="Save project locally (Ctrl+S)"
        onClick={async () => {
          try {
            await save()
            toast('success', 'Project saved locally.')
          } catch {
            toast('error', 'Could not save the project.', 'Browser storage may be full — export a project bundle to keep your work.')
          }
        }}
      >
        <Save size={13} aria-hidden /> <span className="sr-only sm:not-sr-only">Save</span>
      </button>
    </div>
  )
}
