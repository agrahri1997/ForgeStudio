/**
 * Studio top bar: project name (editable), undo/redo, save state, back to hub.
 */
import { useState } from 'react'
import { useProjectStore } from '@/app/project-store'
import { useAppStore } from '@/app/app-store'
import { Button, Tooltip } from '@/design-system/components'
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
      <div className="flex min-w-0 items-center gap-2">
        <Button variant="ghost" iconOnly onClick={() => navigate({ view: 'hub' })} aria-label="Back to project hub">
          <ArrowLeft size={16} aria-hidden />
        </Button>
        <div className="hidden h-5 w-px md:block" style={{ background: 'var(--border)' }} />
        <span className="badge truncate">{STUDIO_TITLES[view] ?? 'Studio'}</span>
      </div>
    )
  }

  const saveIndicator = {
    saved: { icon: <Check size={13} aria-hidden />, label: 'Saved locally', color: 'var(--success)' },
    dirty: { icon: <CloudOff size={13} aria-hidden />, label: 'Unsaved changes — autosaving…', color: 'var(--warning)' },
    saving: { icon: <Loader2 size={13} className="animate-spin" aria-hidden />, label: 'Saving…', color: 'var(--muted-foreground)' },
    error: { icon: <TriangleAlert size={13} aria-hidden />, label: 'Save failed — storage may be full', color: 'var(--danger)' },
  }[saveState]

  return (
    <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
      <Button variant="ghost" iconOnly onClick={() => navigate({ view: 'hub' })} aria-label="Back to project hub">
        <ArrowLeft size={16} aria-hidden />
      </Button>
      <div className="hidden h-5 w-px md:block" style={{ background: 'var(--border)' }} />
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
            className="input max-w-[140px] sm:max-w-[220px]"
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            autoFocus
            aria-label="Project name"
            onBlur={() => setEditingName(false)}
          />
        </form>
      ) : (
        <button
          className="max-w-[84px] truncate rounded-md px-1.5 py-0.5 text-sm font-medium sm:max-w-[220px] sm:px-2"
          onClick={() => {
            setNameDraft(activeProject.name)
            setEditingName(true)
          }}
          title="Rename project"
        >
          {activeProject.name}
        </button>
      )}
      <div className="hidden items-center gap-0.5 min-[430px]:flex sm:gap-1">
        <Tooltip label="Undo (Ctrl+Z)">
          <Button variant="ghost" iconOnly onClick={undo} disabled={!(useProjectStore.getState().canUndo())} aria-label="Undo">
            <Undo2 size={15} aria-hidden />
          </Button>
        </Tooltip>
        <Tooltip label="Redo (Ctrl+Shift+Z / Ctrl+Y)">
          <Button variant="ghost" iconOnly onClick={redo} disabled={!(useProjectStore.getState().canRedo())} aria-label="Redo">
            <Redo2 size={15} aria-hidden />
          </Button>
        </Tooltip>
      </div>
      <span className="hidden items-center gap-1.5 text-xs md:inline-flex" style={{ color: saveIndicator.color }} title={saveIndicator.label}>
        {saveIndicator.icon}
        {saveIndicator.label}
      </span>
      <Button
        variant="ghost"
        small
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
      </Button>
    </div>
  )
}
