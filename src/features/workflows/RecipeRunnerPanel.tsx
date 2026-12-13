/**
 * Batch Recipe Runner & Visual-to-Code Exporter (.fsrecipe.json -> .fsreport.json).
 * Runs deterministic clean-room recipes locally over multiple files with
 * persisted checkpoint resume, cancellation, and signed-off QA reports.
 */
import { useRef, useState } from 'react'
import { Check, FileJson, Download, Play, RotateCcw, Square, Upload, X } from 'lucide-react'
import { Button, Dialog, Progress } from '@/design-system/components'
import { useAppStore } from '@/app/app-store'
import { useProjectStore } from '@/app/project-store'
import type { FsRecipe, FsReport } from '@/engine/workflows/schemas'
import { BUILTIN_PROFILES } from '@/engine/workflows/templates'
import { parseRecipeJson, parseReportJson } from '@/engine/workflows/validator'
import { renderClientQaCertificateHtml } from '@/engine/workflows/qa-certificate'
import { generateGithubActionsWorkflowYaml, generateScopedMcpClientConfig } from '@/engine/workflows/ci-agent-export'
import { projectToRecipe } from '@/engine/workflows/visual-to-code'
import {
  LocalStorageCheckpointStore,
  SUPPORTED_BATCH_OPS,
  hashBytesSync,
  runRecipeBatch,
  type BatchInputItem,
} from '@/engine/workflows/recipe-runner'
import { downloadBlob } from '@/shared/utils'

const DEFAULT_BATCH_RECIPE: FsRecipe = parseRecipeJson(
  JSON.stringify({
    schemaVersion: '1.0',
    kind: 'fsrecipe',
    id: 'clean-sparkle-qa-batch',
    name: 'Auto Sparkle Clean + QA Verify',
    description: 'Detects corner sparkle locally, applies balanced cleanup, and verifies pixel integrity.',
    license: { license: 'MIT', attribution: 'ForgeGrow AI' },
    concurrency: 1,
    checkpointing: true,
    profileId: BUILTIN_PROFILES[0]!.id,
    steps: [
      { id: 'step_clean', op: 'watermark.clean', dependsOn: [], params: { finish: 'balanced' } },
      { id: 'step_qa', op: 'qa.verifyMedia', dependsOn: ['step_clean'], params: { strict: true } },
    ],
  }),
).recipe

const MAX_BATCH_FILE_BYTES = 50 * 1024 * 1024 // 50 MB guard per image batch item

async function decodeFileToBatchItem(file: File): Promise<BatchInputItem | null> {
  if (!file.type.startsWith('image/') || file.size > MAX_BATCH_FILE_BYTES) {
    return null
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  const digest = hashBytesSync(bytes)
  const deterministicId = `${file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 60)}::${digest.slice(0, 12)}`
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file)
      const canvas = document.createElement('canvas')
      canvas.width = bmp.width
      canvas.height = bmp.height
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(bmp, 0, 0)
      bmp.close()
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
      return {
        id: deterministicId,
        name: file.name,
        bytes,
        width: img.width,
        height: img.height,
        imageData: { width: img.width, height: img.height, data: img.data },
      }
    } catch {
      return null
    }
  }
  return { id: deterministicId, name: file.name, bytes }
}

export function RecipeRunnerModal() {
  const open = useAppStore((s) => s.batchRunnerOpen)
  const setOpen = useAppStore((s) => s.setBatchRunnerOpen)
  const toast = useAppStore((s) => s.toast)
  const project = useProjectStore((s) => s.project)

  const [recipe, setRecipe] = useState<FsRecipe>(DEFAULT_BATCH_RECIPE)
  const [items, setItems] = useState<BatchInputItem[]>([])
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number; label: string }>({
    done: 0,
    total: 0,
    label: '',
  })
  const [report, setReport] = useState<FsReport | null>(null)
  const [outputs, setOutputs] = useState<Map<string, { bytes: Uint8Array; width?: number; height?: number }>>(new Map())
  const [ciExportOpen, setCiExportOpen] = useState(false)
  const unsupportedOps = recipe.steps.filter((s) => !SUPPORTED_BATCH_OPS.has(s.op)).map((s) => s.op)
  const cancelRef = useRef<{ cancelled: boolean }>({ cancelled: false })
  const recipeFileRef = useRef<HTMLInputElement>(null)
  const reportFileRef = useRef<HTMLInputElement>(null)
  const mediaFileRef = useRef<HTMLInputElement>(null)

  const handleCompileFromProject = () => {
    if (!project) return
    const generated = projectToRecipe(project)
    setRecipe(generated)
    toast('success', `Generated .fsrecipe.json (${generated.steps.length} steps) from "${project.name}".`)
  }

  const handleRun = async (resume: boolean) => {
    if (items.length === 0) {
      toast('warning', 'Add at least one local file first.')
      return
    }
    cancelRef.current = { cancelled: false }
    setRunning(true)
    setProgress({ done: 0, total: items.length, label: 'Starting…' })
    try {
      const store = new LocalStorageCheckpointStore()
      const res = await runRecipeBatch(recipe, items, {
        resume,
        checkpoints: store,
        cancelToken: cancelRef.current,
        onProgress: (done, total, label) => setProgress({ done, total, label }),
      })
      setReport(res.report)
      const outMap = new Map<string, { bytes: Uint8Array; width?: number; height?: number }>()
      for (const [id, val] of res.outputs.entries()) {
        outMap.set(id, {
          bytes: val.bytes,
          width: val.imageData?.width,
          height: val.imageData?.height,
        })
      }
      setOutputs(outMap)
      toast(
        res.report.cancelled ? 'warning' : 'success',
        res.report.cancelled
          ? 'Batch cancelled cleanly.'
          : `Batch finished: ${res.report.items.filter((i) => i.status === 'passed' || i.status === 'resumed').length}/${res.report.items.length} passed.`,
      )
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Batch execution failed.')
    } finally {
      setRunning(false)
    }
  }

  const downloadOutputItem = async (itemId: string, name: string) => {
    const out = outputs.get(itemId)
    if (!out) return
    if (out.width && out.height && out.bytes.byteLength === out.width * out.height * 4) {
      const c = document.createElement('canvas')
      c.width = out.width
      c.height = out.height
      const ctx = c.getContext('2d')!
      ctx.putImageData(new ImageData(new Uint8ClampedArray(out.bytes), out.width, out.height), 0, 0)
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'))
      if (blob) downloadBlob(blob, `clean-${name.replace(/\.[^.]+$/, '')}.png`)
      return
    }
    const copy = new Uint8Array(out.bytes.byteLength)
    copy.set(out.bytes)
    downloadBlob(new Blob([copy], { type: 'application/octet-stream' }), `out-${name}`)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      wide
      title="Batch Recipe Runner (.fsrecipe.json -> .fsreport.json)"
      description="Run declarative, DAG-verified workflows locally on batches of files with checkpoint resume & QA logs."
      footer={
        <>
          {running ? (
            <Button variant="danger" small onClick={() => void (cancelRef.current.cancelled = true)}>
              <Square size={12} aria-hidden /> Cancel batch
            </Button>
          ) : (
            <>
              <Button variant="outline" small onClick={() => void handleRun(true)} disabled={items.length === 0}>
                <RotateCcw size={13} aria-hidden /> Resume checkpoint
              </Button>
              <Button variant="primary" small onClick={() => void handleRun(false)} disabled={items.length === 0}>
                <Play size={13} aria-hidden /> Run batch ({items.length})
              </Button>
            </>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <div className="border-edge flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold">{recipe.name}</p>
            <p className="text-muted text-xs">
              {recipe.steps.map((s) => s.op).join(' -> ')}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <input
              ref={recipeFileRef}
              type="file"
              accept=".json,.fsrecipe.json"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (!f) return
                try {
                  const parsed = parseRecipeJson(await f.text())
                  setRecipe(parsed.recipe)
                  toast('success', `Loaded recipe "${parsed.recipe.name}".`)
                } catch (err) {
                  toast('error', err instanceof Error ? err.message : 'Invalid .fsrecipe.json')
                }
              }}
            />
            {project ? (
              <Button variant="outline" small onClick={handleCompileFromProject}>
                <FileJson size={13} aria-hidden /> From current project
              </Button>
            ) : null}
            <Button variant="outline" small onClick={() => recipeFileRef.current?.click()}>
              <Upload size={13} aria-hidden /> Import .fsrecipe
            </Button>
            <input
              ref={reportFileRef}
              type="file"
              accept=".json,.fsreport.json"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (!f) return
                try {
                  const parsed = parseReportJson(await f.text())
                  setReport(parsed)
                  toast('success', `Loaded QA report "${parsed.runId}" (${parsed.items.length} items).`)
                } catch (err) {
                  toast('error', err instanceof Error ? err.message : 'Invalid .fsreport.json')
                }
              }}
            />
            <Button variant="outline" small onClick={() => reportFileRef.current?.click()}>
              <Upload size={13} aria-hidden /> Import .fsreport
            </Button>
            <Button
              variant="outline"
              small
              onClick={() =>
                downloadBlob(new Blob([JSON.stringify(recipe, null, 2)], { type: 'application/json' }), `${recipe.id}.fsrecipe.json`)
              }
            >
              <Download size={13} aria-hidden /> Export .fsrecipe
            </Button>
            <Button variant="secondary" small onClick={() => setCiExportOpen((v) => !v)}>
              <FileJson size={13} aria-hidden /> {ciExportOpen ? 'Hide CI & Agent' : 'Export to CI & Agent'}
            </Button>
          </div>
        </div>

        {ciExportOpen ? (
          <div className="border-edge space-y-3 rounded-lg border p-3" style={{ background: 'var(--surface-muted)' }} data-testid="ci-agent-export-panel">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold">1-Click Export to GitHub Actions CI &amp; Local MCP Agent</p>
                <p className="text-muted text-[11px]">Zero secrets, workspace-sandboxed stdio MCP, and automated QA Certificate uploads.</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  variant="outline"
                  small
                  onClick={() =>
                    downloadBlob(new Blob([generateGithubActionsWorkflowYaml(recipe)], { type: 'text/yaml;charset=utf-8' }), 'forgestudio-qa.yml')
                  }
                >
                  <Download size={12} aria-hidden /> forgestudio-qa.yml
                </Button>
                <Button
                  variant="outline"
                  small
                  onClick={() =>
                    downloadBlob(new Blob([generateScopedMcpClientConfig()], { type: 'application/json' }), 'forgestudio-mcp.json')
                  }
                >
                  <Download size={12} aria-hidden /> forgestudio-mcp.json
                </Button>
              </div>
            </div>
            <pre className="max-h-36 overflow-auto rounded border p-2 font-mono text-[11px]" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
              {generateScopedMcpClientConfig()}
            </pre>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed p-3" style={{ borderColor: 'var(--border-strong)' }}>
          <input
            ref={mediaFileRef}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={async (e) => {
              const files = Array.from(e.target.files ?? [])
              e.target.value = ''
              if (files.length === 0) return
              const raw = await Promise.all(files.map(decodeFileToBatchItem))
              const decoded = raw.filter((x): x is BatchInputItem => x !== null)
              const skipped = raw.length - decoded.length
              if (skipped > 0) {
                toast('warning', `Skipped ${skipped} unsupported or >50 MB file(s); Batch Runner processes decoded images cleanly.`)
              }
              setItems((prev) => [...prev, ...decoded])
            }}
          />
          <span className="text-muted text-xs">
            {items.length === 0
              ? 'Drop or add local images/videos to process deterministically.'
              : `${items.length} local file${items.length === 1 ? '' : 's'} queued`}
          </span>
          <div className="flex gap-2">
            {items.length > 0 ? (
              <Button variant="ghost" small onClick={() => setItems([])} disabled={running}>
                Clear queue
              </Button>
            ) : null}
            <Button variant="secondary" small onClick={() => mediaFileRef.current?.click()} disabled={running}>
              <Upload size={13} aria-hidden /> Add files
            </Button>
          </div>
        </div>

        {unsupportedOps.length > 0 ? (
          <p className="rounded-lg border px-3 py-2 text-xs" style={{ borderColor: 'var(--warning)', color: 'var(--warning)' }}>
            Recipe step(s) require Studio video/GIF pipeline and will fail if executed in image batch mode: {unsupportedOps.join(', ')}.
          </p>
        ) : null}

        {running || progress.total > 0 ? (
          <div className="space-y-1">
            <Progress
              value={progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0}
              ariaLabel={
                running
                  ? `Processing ${progress.label} (${progress.done}/${progress.total})`
                  : `Processed ${progress.done}/${progress.total}`
              }
            />
          </div>
        ) : null}

        {report ? (
          <div className="border-edge space-y-2 rounded-lg border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold">
                Report {report.resumedFromCheckpoint ? '(Resumed from checkpoint)' : ''} · {report.items.length} items
              </span>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  variant="outline"
                  small
                  onClick={() =>
                    downloadBlob(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }), `${report.runId}.fsreport.json`)
                  }
                >
                  <Download size={12} aria-hidden /> Download .fsreport.json
                </Button>
                <Button
                  variant="secondary"
                  small
                  onClick={() =>
                    downloadBlob(
                      new Blob([renderClientQaCertificateHtml(report)], { type: 'text/html;charset=utf-8' }),
                      `${report.runId}.fsreport.html`,
                    )
                  }
                >
                  <Download size={12} aria-hidden /> Download QA Certificate (.html)
                </Button>
              </div>
            </div>
            <div className="max-h-48 space-y-1.5 overflow-y-auto">
              {report.items.map((it) => (
                <div
                  key={it.itemId}
                  className="border-edge flex items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    {it.status === 'passed' || it.status === 'resumed' ? (
                      <Check size={14} style={{ color: 'var(--success)' }} aria-hidden />
                    ) : (
                      <X size={14} style={{ color: 'var(--danger)' }} aria-hidden />
                    )}
                    <span className="truncate font-medium">{it.name}</span>
                    <span className="badge text-[10px]">{it.status}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-muted">{it.elapsedMs}ms</span>
                    {outputs.has(it.itemId) ? (
                      <Button variant="ghost" small onClick={() => void downloadOutputItem(it.itemId, it.name)}>
                        <Download size={12} aria-hidden /> Output
                      </Button>
                    ) : it.status === 'resumed' ? (
                      <span className="text-muted">Skipped (hash verified)</span>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </Dialog>
  )
}

/** Focused Local MCP Server & CLI Quick-Export modal launched directly from the Hub MCP card. */
export function McpQuickExportModal() {
  const open = useAppStore((s) => s.mcpExportOpen)
  const setOpen = useAppStore((s) => s.setMcpExportOpen)
  const setBatchRunnerOpen = useAppStore((s) => s.setBatchRunnerOpen)
  const toast = useAppStore((s) => s.toast)
  const mcpJson = generateScopedMcpClientConfig()
  const ciYaml = generateGithubActionsWorkflowYaml(DEFAULT_BATCH_RECIPE)

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      title="Hardened Local MCP & CLI Quick-Export"
      description="Zero-secret stdio MCP server (forgestudio-mcp) and repo-checkout CLI workflow config."
      footer={
        <>
          <Button
            variant="ghost"
            small
            onClick={() => {
              setOpen(false)
              setBatchRunnerOpen(true)
            }}
          >
            Open Batch Runner
          </Button>
          <Button variant="primary" small onClick={() => setOpen(false)}>
            Close
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-xs" data-testid="mcp-quick-export-dialog">
        <p className="text-muted">
          10 schema-pinned <span className="font-mono">stdio</span> tools with <span className="font-mono">FORGESTUDIO_WORKSPACE</span> containment, async cancellable <span className="font-mono">run_recipe</span> / <span className="font-mono">cancel_job</span>, and <span className="font-mono">0</span> outbound network access.
        </p>
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">Scoped MCP Client Config (`forgestudio-mcp.json`)</span>
            <div className="flex gap-1.5">
              <Button
                variant="outline"
                small
                onClick={() => {
                  void navigator.clipboard?.writeText(mcpJson).then(
                    () => toast('success', 'Copied forgestudio-mcp.json to clipboard.'),
                    () => toast('info', 'Use Download to save forgestudio-mcp.json.'),
                  )
                }}
              >
                Copy JSON
              </Button>
              <Button
                variant="secondary"
                small
                onClick={() => downloadBlob(new Blob([mcpJson], { type: 'application/json' }), 'forgestudio-mcp.json')}
              >
                <Download size={12} aria-hidden /> forgestudio-mcp.json
              </Button>
            </div>
          </div>
          <pre className="max-h-40 overflow-auto rounded border p-2 font-mono text-[11px]" style={{ borderColor: 'var(--border)', background: 'var(--surface-muted)' }}>
            {mcpJson}
          </pre>
        </div>
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">Repo-Checkout CLI &amp; GitHub Actions Workflow (`forgestudio-qa.yml`)</span>
            <Button
              variant="outline"
              small
              onClick={() =>
                downloadBlob(new Blob([ciYaml], { type: 'text/yaml;charset=utf-8' }), 'forgestudio-qa.yml')
              }
            >
              <Download size={12} aria-hidden /> forgestudio-qa.yml
            </Button>
          </div>
          <pre className="rounded border p-2 font-mono text-[11px]" style={{ borderColor: 'var(--border)', background: 'var(--surface-muted)' }}>
            {`npm ci && npm run build:cli && npm run build:mcp\nnode dist-cli/forgestudio.mjs run clean-sparkle-qa-batch.fsrecipe.json --input media-in --out media-out`}
          </pre>
        </div>
      </div>
    </Dialog>
  )
}
