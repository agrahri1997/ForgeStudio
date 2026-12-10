/**
 * Studio top bar: project name (editable), undo/redo, save state, back to hub.
 */
import { useState } from 'react'
import { useProjectStore } from '@/app/project-store'
import { useAppStore } from '@/app/app-store'
import { Button, Tooltip } from '@/design-system/components'
import { ArrowLeft, Redo2, Save, Undo2, Check, CloudOff, Loader2, TriangleAlert } from 'lucide-react'

export function StudioHeader() {
  const project = useProjectStore((s) => s.project)
  const saveState = useProjectStore((s) => s.saveState)
  const mutate = useProjectStore((s) => s.mutate)
  const undo = useProjectStore((s) => s.undo)
  const redo = useProjectStore((s) => s.redo)
  const save = useProjectStore((s) => s.save)
  const navigate = useAppStore((s) => s.navigate)
  const toast = useAppStore((s) => s.toast)
  const [editingName, setEditingName] = useState(false)
  const [nameDraft, setNameDraft] = useState('')

  const [prevProjectId, setPrevProjectId] = useState<string | null>(null)
  if ((project?.id ?? null) !== prevProjectId) {
    setPrevProjectId(project?.id ?? null)
    if (editingName) setEditingName(false)
  }

  if (!project) return null

  const saveIndicator = {
    saved: { icon: <Check size={13} aria-hidden />, label: 'Saved locally', color: 'var(--success)' },
    dirty: { icon: <CloudOff size={13} aria-hidden />, label: 'Unsaved changes — autosaving…', color: 'var(--warning)' },
    saving: { icon: <Loader2 size={13} className="animate-spin" aria-hidden />, label: 'Saving…', color: 'var(--muted-foreground)' },
    error: { icon: <TriangleAlert size={13} aria-hidden />, label: 'Save failed — storage may be full', color: 'var(--danger)' },
  }[saveState]

  return (
    <div className="flex min-w-0 items-center gap-2">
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
            className="input max-w-[220px]"
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            autoFocus
            aria-label="Project name"
            onBlur={() => setEditingName(false)}
          />
        </form>
      ) : (
        <button
          className="max-w-[220px] truncate rounded-md px-2 py-0.5 text-sm font-medium"
          onClick={() => {
            setNameDraft(project.name)
            setEditingName(true)
          }}
          title="Rename project"
        >
          {project.name}
        </button>
      )}
      <div className="flex items-center gap-1">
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
        onClick={async () => {
          try {
            await save()
            toast('success', 'Project saved locally.')
          } catch {
            toast('error', 'Could not save the project.', 'Browser storage may be full — export a project bundle to keep your work.')
          }
        }}
      >
        <Save size={13} aria-hidden /> Save
      </Button>
    </div>
  )
}
