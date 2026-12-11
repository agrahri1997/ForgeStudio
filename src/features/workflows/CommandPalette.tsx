/**
 * Cmd/Ctrl+K Command Palette — instant access to Studios, Templates,
 * Batch Runner, and transactional CommandBus actions with Undo support.
 */
import { useMemo, useState } from 'react'
import { Command, CornerDownLeft, Search, Undo2, Redo2 } from 'lucide-react'
import { Button, Dialog } from '@/design-system/components'
import { useAppStore } from '@/app/app-store'
import { useProjectStore } from '@/app/project-store'
import type { CommandInvocation } from '@/engine/commands/types'

interface PaletteItem {
  id: string
  label: string
  category: string
  requiresProject?: 'video' | 'image' | 'watermark' | 'any'
  run: () => Promise<void> | void
}

export function CommandPaletteModal() {
  const open = useAppStore((s) => s.paletteOpen)
  const setOpen = useAppStore((s) => s.setPaletteOpen)
  const navigate = useAppStore((s) => s.navigate)
  const setTemplatesOpen = useAppStore((s) => s.setTemplatesOpen)
  const setBatchRunnerOpen = useAppStore((s) => s.setBatchRunnerOpen)
  const toast = useAppStore((s) => s.toast)

  const project = useProjectStore((s) => s.project)
  const applyTransaction = useProjectStore((s) => s.applyTransaction)
  const previewTransaction = useProjectStore((s) => s.previewTransaction)
  const undo = useProjectStore((s) => s.undo)
  const redo = useProjectStore((s) => s.redo)

  const [query, setQuery] = useState('')
  const [diffSummary, setDiffSummary] = useState<string | null>(null)

  const execCommand = async (label: string, invocations: CommandInvocation[]) => {
    const preview = await previewTransaction(invocations)
    if (preview && !preview.ok) {
      toast('error', preview.errors[0] ?? `Cannot run "${label}"`)
      return
    }
    const res = await applyTransaction(invocations)
    if (res?.ok) {
      toast('success', `${label} applied`, 'Press Ctrl+Z / Cmd+Z to undo.')
      setOpen(false)
    } else {
      toast('error', res?.error ?? `Failed "${label}"`)
    }
  }

  const actions: PaletteItem[] = useMemo(
    () => [
      { id: 'nav-hub', label: 'Go to Project Home', category: 'Navigation', run: () => { navigate({ view: 'hub' }); setOpen(false) } },
      { id: 'nav-wm', label: 'Open Watermark Studio', category: 'Navigation', run: () => { navigate({ view: 'watermark' }); setOpen(false) } },
      { id: 'nav-video', label: 'Open Video Studio', category: 'Navigation', run: () => { navigate({ view: 'video' }); setOpen(false) } },
      { id: 'nav-image', label: 'Open Image Studio', category: 'Navigation', run: () => { navigate({ view: 'image' }); setOpen(false) } },
      { id: 'nav-gif', label: 'Open GIF Maker', category: 'Navigation', run: () => { navigate({ view: 'gif' }); setOpen(false) } },
      { id: 'open-tpl', label: 'Open Template Gallery (.fstemplate.json)', category: 'Workflows', run: () => { setOpen(false); setTemplatesOpen(true) } },
      { id: 'open-batch', label: 'Open Batch Recipe Runner (.fsrecipe.json)', category: 'Workflows', run: () => { setOpen(false); setBatchRunnerOpen(true) } },
      { id: 'undo', label: 'Undo last edit (Ctrl+Z)', category: 'History', requiresProject: 'any', run: () => { undo(); setOpen(false) } },
      { id: 'redo', label: 'Redo edit (Ctrl+Y)', category: 'History', requiresProject: 'any', run: () => { redo(); setOpen(false) } },
      {
        id: 'tx-aspect-916',
        label: 'Video: Switch canvas to 9:16 Vertical (1080x1920)',
        category: 'CommandBus',
        requiresProject: 'video',
        run: () => execCommand('9:16 Vertical', [{ type: 'video.setAspect', input: { width: 1080, height: 1920 } }]),
      },
      {
        id: 'tx-aspect-169',
        label: 'Video: Switch canvas to 16:9 Landscape (1920x1080)',
        category: 'CommandBus',
        requiresProject: 'video',
        run: () => execCommand('16:9 Landscape', [{ type: 'video.setAspect', input: { width: 1920, height: 1080 } }]),
      },
      {
        id: 'tx-loudness-14',
        label: 'Audio DSP: Target -14 LUFS Social Loudness (-1.0 dBTP)',
        category: 'CommandBus',
        requiresProject: 'video',
        run: () => execCommand('-14 LUFS Social Profile', [{ type: 'video.setAudioProfile', input: { targetLufs: -14, maxTruePeakDbtp: -1 } }]),
      },
      {
        id: 'tx-loudness-23',
        label: 'Audio DSP: Target -23 LUFS Broadcast EBU R128',
        category: 'CommandBus',
        requiresProject: 'video',
        run: () => execCommand('-23 LUFS Broadcast', [{ type: 'video.setAudioProfile', input: { targetLufs: -23, maxTruePeakDbtp: -1 } }]),
      },
      {
        id: 'tx-zoom',
        label: 'Video: Add Spring Zoom Spotlight (0.5s - 2.5s @ 1.4x)',
        category: 'CommandBus',
        requiresProject: 'video',
        run: () =>
          execCommand('Spring Zoom Spotlight', [
            { type: 'video.addSpringZoom', input: { start: 0.5, end: 2.5, scale: 1.4, focusX: 0.5, focusY: 0.5 } },
          ]),
      },
      {
        id: 'tx-wm-balanced',
        label: 'Watermark: Set Finish -> Balanced (Rim Polish)',
        category: 'CommandBus',
        requiresProject: 'watermark',
        run: () => execCommand('Balanced finish', [{ type: 'watermark.setFinish', input: { finish: 'balanced' } }]),
      },
      {
        id: 'tx-wm-optical',
        label: 'Watermark: Set Finish -> Optical (Text-Sharp)',
        category: 'CommandBus',
        requiresProject: 'watermark',
        run: () => execCommand('Optical finish', [{ type: 'watermark.setFinish', input: { finish: 'optical' } }]),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project?.id, project?.kind],
  )

  const filtered = actions.filter((a) => {
    if (a.requiresProject === 'any' && !project) return false
    if (a.requiresProject && a.requiresProject !== 'any' && project?.kind !== a.requiresProject) return false
    if (!query.trim()) return true
    const q = query.trim().toLowerCase()
    return a.label.toLowerCase().includes(q) || a.category.toLowerCase().includes(q)
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setQuery('')
          setDiffSummary(null)
        }
      }}
      title="Command Palette (Ctrl/Cmd + K)"
      description="Jump to any studio, open templates or batch automation, or execute transactional CommandBus edits."
    >
      <div className="space-y-3">
        <div className="flex items-center gap-2 rounded-lg border px-2.5 py-1.5" style={{ borderColor: 'var(--border)' }}>
          <Search size={15} style={{ color: 'var(--muted-foreground)' }} aria-hidden />
          <input
            autoFocus
            className="w-full bg-transparent text-sm outline-none"
            placeholder="Type a command, template, or studio..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search commands"
          />
          {project ? (
            <div className="flex shrink-0 gap-1">
              <Button variant="ghost" iconOnly small onClick={undo} aria-label="Palette Undo">
                <Undo2 size={13} />
              </Button>
              <Button variant="ghost" iconOnly small onClick={redo} aria-label="Palette Redo">
                <Redo2 size={13} />
              </Button>
            </div>
          ) : null}
        </div>

        {diffSummary ? (
          <p className="rounded bg-black/10 px-2.5 py-1 text-xs" style={{ color: 'var(--muted-foreground)' }}>
            {diffSummary}
          </p>
        ) : null}

        <div className="max-h-72 space-y-1 overflow-y-auto">
          {filtered.length === 0 ? (
            <p className="py-6 text-center text-xs" style={{ color: 'var(--muted-foreground)' }}>
              No matching commands for this project state.
            </p>
          ) : (
            filtered.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => void item.run()}
                className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:opacity-90"
                style={{ background: 'var(--surface-hover)' }}
              >
                <span className="flex items-center gap-2 font-medium">
                  <Command size={13} aria-hidden style={{ color: 'var(--muted-foreground)' }} />
                  {item.label}
                </span>
                <span className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--muted-foreground)' }}>
                  {item.category}
                  <CornerDownLeft size={11} aria-hidden />
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </Dialog>
  )
}
