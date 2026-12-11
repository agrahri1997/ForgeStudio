/**
 * Template Gallery with zero-network Live-Media Hover Previews,
 * placeholder customization, Apply (undoable), Remix, Import & Export (.fstemplate.json).
 */
import { useRef, useState } from 'react'
import { Download, Layers, Sparkles, Upload, Wand2 } from 'lucide-react'
import { Button, Dialog } from '@/design-system/components'
import { useAppStore, routeForKind } from '@/app/app-store'
import { useProjectStore } from '@/app/project-store'
import { createProject } from '@/engine/projects/schema'
import { saveProject } from '@/engine/projects/io'
import { downloadBlob, uid } from '@/shared/utils'
import {
  BUILTIN_TEMPLATES,
  applyTemplateToProject,
  exportTemplateJson,
  importTemplateJson,
  remixTemplateFromProject,
} from '@/engine/workflows/templates'
import type { FsTemplate } from '@/engine/workflows/schemas'

function TemplateHoverStage({ tpl, active }: { tpl: FsTemplate; active: boolean }) {
  const ratio = tpl.canvas.width / tpl.canvas.height
  const w = ratio < 0.8 ? 64 : ratio > 1.3 ? 116 : 84
  const h = Math.round(w / ratio)
  const zoomScale = active && tpl.springZoomKeyframes.length > 0 ? 1.12 : 1

  return (
    <div
      className="relative flex h-28 items-center justify-center overflow-hidden rounded-lg border"
      style={{ borderColor: 'var(--border)', background: 'var(--background)' }}
    >
      <div
        className="relative flex flex-col items-center justify-center overflow-hidden rounded border shadow-sm transition-transform duration-300"
        style={{
          width: w,
          height: Math.min(96, h),
          background: tpl.canvas.background,
          borderColor: 'var(--border-strong)',
          transform: `scale(${zoomScale})`,
        }}
      >
        <div
          className="h-3/4 w-4/5 rounded opacity-25"
          style={{ background: 'linear-gradient(135deg, #c96f4f, #2e3a2f)' }}
        />
        {tpl.overlays[0] ? (
          <span
            className="absolute inset-x-1 bottom-1.5 truncate rounded px-1 py-0.5 text-center text-[8px] font-semibold transition-all duration-300"
            style={{
              background: tpl.overlays[0].background ?? '#1c1f24',
              color: tpl.overlays[0].color,
              transform: active ? 'translateY(-2px)' : 'translateY(0px)',
            }}
          >
            {tpl.placeholders[0]?.defaultValue ?? tpl.name}
          </span>
        ) : null}
      </div>
      <span
        className="absolute right-1.5 top-1.5 rounded px-1.5 py-0.5 text-[10px] font-medium"
        style={{ background: 'var(--surface)', color: 'var(--muted-foreground)' }}
      >
        {tpl.canvas.width}×{tpl.canvas.height}
      </span>
    </div>
  )
}

export function TemplateGalleryModal() {
  const open = useAppStore((s) => s.templatesOpen)
  const setOpen = useAppStore((s) => s.setTemplatesOpen)
  const navigate = useAppStore((s) => s.navigate)
  const toast = useAppStore((s) => s.toast)
  const project = useProjectStore((s) => s.project)
  const openProject = useProjectStore((s) => s.open)
  const commitSnapshot = useProjectStore((s) => s.commitSnapshot)

  const [customTemplates, setCustomTemplates] = useState<FsTemplate[]>([])
  const [selectedId, setSelectedId] = useState<string>(BUILTIN_TEMPLATES[0]!.id)
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [placeholders, setPlaceholders] = useState<Record<string, string>>({})
  const fileRef = useRef<HTMLInputElement>(null)

  const allTemplates = [...BUILTIN_TEMPLATES, ...customTemplates]
  const activeTpl = allTemplates.find((t) => t.id === selectedId) ?? allTemplates[0]!

  const handleApply = async (createNew: boolean) => {
    try {
      const target = !createNew && project ? project : createProject({ id: uid('prj'), name: activeTpl.name, kind: activeTpl.targetKind === 'gif' ? 'gif' : activeTpl.targetKind })
      if (createNew || !project) {
        const applied = applyTemplateToProject(target, activeTpl, placeholders)
        await saveProject(applied)
        openProject(applied)
        navigate(routeForKind(applied.kind))
        toast('success', `Started "${applied.name}" from template.`)
      } else {
        const before = structuredClone(project)
        commitSnapshot(before, (draft) => {
          const next = applyTemplateToProject(draft, activeTpl, placeholders)
          draft.videoDoc = next.videoDoc
          draft.imageDoc = next.imageDoc
          draft.gifDoc = next.gifDoc
        })
        toast('success', `Applied template "${activeTpl.name}" (Ctrl+Z to undo).`)
      }
      setOpen(false)
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Failed to apply template.')
    }
  }

  const handleRemixCurrent = () => {
    if (!project) return
    try {
      const remixed = remixTemplateFromProject(project, {
        id: `remix-${project.id}`,
        name: `${project.name} Remix`,
      })
      setCustomTemplates((prev) => [remixed, ...prev.filter((t) => t.id !== remixed.id)])
      setSelectedId(remixed.id)
      toast('success', `Saved "${remixed.name}" as reusable .fstemplate.json.`)
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Could not remix active project.')
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      wide
      title="Open Template Gallery (.fstemplate.json)"
      description="Zero-network editable workflow templates. Hover to preview motion & framing, customize placeholders, or remix your current project."
      footer={
        <>
          <input
            ref={fileRef}
            type="file"
            accept=".json,.fstemplate.json"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (!f) return
              try {
                const tpl = importTemplateJson(await f.text())
                setCustomTemplates((prev) => [tpl, ...prev.filter((t) => t.id !== tpl.id)])
                setSelectedId(tpl.id)
                toast('success', `Imported template "${tpl.name}".`)
              } catch (err) {
                toast('error', err instanceof Error ? err.message : 'Invalid .fstemplate.json')
              }
            }}
          />
          <Button variant="outline" small onClick={() => fileRef.current?.click()}>
            <Upload size={13} aria-hidden /> Import .fstemplate.json
          </Button>
          {project ? (
            <Button variant="outline" small onClick={handleRemixCurrent}>
              <Wand2 size={13} aria-hidden /> Remix current project
            </Button>
          ) : null}
          <Button
            variant="outline"
            small
            onClick={() => downloadBlob(new Blob([exportTemplateJson(activeTpl)], { type: 'application/json' }), `${activeTpl.id}.fstemplate.json`)}
          >
            <Download size={13} aria-hidden /> Export JSON
          </Button>
          {project && (project.kind === activeTpl.targetKind || (project.kind === 'video' && activeTpl.targetKind === 'video')) ? (
            <Button variant="secondary" small onClick={() => void handleApply(false)}>
              Apply to current
            </Button>
          ) : null}
          <Button variant="primary" small onClick={() => void handleApply(true)}>
            <Sparkles size={13} aria-hidden /> Create from template
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {allTemplates.map((tpl) => {
          const selected = tpl.id === activeTpl.id
          return (
            <button
              key={tpl.id}
              type="button"
              onClick={() => setSelectedId(tpl.id)}
              onMouseEnter={() => setHoveredId(tpl.id)}
              onMouseLeave={() => setHoveredId(null)}
              onFocus={() => setHoveredId(tpl.id)}
              onBlur={() => setHoveredId(null)}
              className="rounded-xl border p-3 text-left transition-colors"
              style={{
                borderColor: selected ? 'var(--accent)' : 'var(--border)',
                background: selected ? 'var(--surface-hover)' : 'transparent',
              }}
            >
              <TemplateHoverStage tpl={tpl} active={hoveredId === tpl.id || selected} />
              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="text-sm font-semibold">{tpl.name}</span>
                <span className="badge text-[10px]">
                  <Layers size={10} aria-hidden /> {tpl.targetKind}
                </span>
              </div>
              <p className="mt-1 text-xs" style={{ color: 'var(--muted-foreground)' }}>
                {tpl.description}
              </p>
            </button>
          )
        })}
      </div>

      {activeTpl.placeholders.length > 0 ? (
        <div className="mt-4 grid grid-cols-1 gap-2 rounded-lg border p-3 sm:grid-cols-2" style={{ borderColor: 'var(--border)' }}>
          {activeTpl.placeholders.map((ph) => (
            <label key={ph.key} className="block text-xs">
              <span className="font-medium">{ph.label}</span>
              <input
                className="input mt-1 w-full"
                placeholder={ph.defaultValue}
                value={placeholders[ph.key] ?? ''}
                onChange={(e) => setPlaceholders((p) => ({ ...p, [ph.key]: e.target.value }))}
              />
            </label>
          ))}
        </div>
      ) : null}
    </Dialog>
  )
}
