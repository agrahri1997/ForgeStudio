/**
 * ForgeStudio Native CLI (`npx forgestudio`)
 * Commands:
 *   forgestudio inspect <path> [--workspace <dir>] [--json]
 *   forgestudio validate <path> [--workspace <dir>] [--json]
 *   forgestudio run <recipe> --input <path> --out <dir> [--report <path>] [--certificate <path>] [--profile <idOrPath>] [--resume] [--dry-run] [--workspace <dir>] [--json]
 *   forgestudio report verify <reportPath> [--out <dir>] [--golden <path>] [--workspace <dir>] [--json]
 *   forgestudio report html <reportPath> [--out <htmlPath>] [--workspace <dir>] [--json]
 *   forgestudio packs list [--json]
 */
import { parseArgs } from 'node:util'
import { realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { WORKFLOW_PACKS } from '@/engine/workflows/packs'
import {
  exportReportCertificateFile,
  inspectTarget,
  runCliRecipe,
  validateWorkflowFile,
  verifyReportFile,
} from './media-node'

const HELP = `ForgeStudio CLI v2.0.0-runtime — Local-First Creative Automation Runtime

Usage:
  forgestudio inspect <path> [--workspace <dir>] [--json]
  forgestudio validate <path> [--workspace <dir>] [--json]
  forgestudio run <recipe> --input <path> --out <dir> [options]
  forgestudio report verify <report> [--out <dir>] [--golden <path>] [--workspace <dir>] [--json]
  forgestudio report html <report> [--out <htmlPath>] [--workspace <dir>] [--json]
  forgestudio packs list [--json]
`

export async function runCli(
  argv: string[],
  opts: { signal?: AbortSignal } = {},
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const stdoutLines: string[] = []
  const stderrLines: string[] = []

  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        workspace: { type: 'string', default: process.cwd() },
        input: { type: 'string' },
        out: { type: 'string' },
        report: { type: 'string' },
        certificate: { type: 'string' },
        profile: { type: 'string' },
        golden: { type: 'string' },
        resume: { type: 'boolean', default: false },
        'dry-run': { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
        version: { type: 'boolean', short: 'v', default: false },
      },
    })

    if (values.help || positionals.length === 0) {
      stdoutLines.push(HELP)
      return { exitCode: 0, stdout: stdoutLines.join('\n'), stderr: '' }
    }
    if (values.version) {
      stdoutLines.push('2.0.0-runtime')
      return { exitCode: 0, stdout: stdoutLines.join('\n'), stderr: '' }
    }

    const [cmd, sub, third] = positionals
    const ws = values.workspace ?? process.cwd()

    if (cmd === 'inspect') {
      if (!sub) throw new Error('inspect requires <path>')
      const res = await inspectTarget(ws, sub)
      stdoutLines.push(values.json ? JSON.stringify(res, null, 2) : `${res.path} (${res.category}, ${res.bytes} B, valid=${res.valid}) sha256=${res.sha256.slice(0, 12)}`)
      return { exitCode: res.valid === false ? 1 : 0, stdout: stdoutLines.join('\n'), stderr: '' }
    }

    if (cmd === 'validate') {
      if (!sub) throw new Error('validate requires <path>')
      const res = validateWorkflowFile(ws, sub)
      stdoutLines.push(values.json ? JSON.stringify(res, null, 2) : `VALID ${res.kind} (${res.id}): ${res.summary}`)
      return { exitCode: 0, stdout: stdoutLines.join('\n'), stderr: '' }
    }

    if (cmd === 'run') {
      if (!sub) throw new Error('run requires <recipePath>')
      if (!values.input) throw new Error('run requires --input <path>')
      if (!values.out) throw new Error('run requires --out <dir>')
      const { report, reportAbsPath, certificateAbsPath } = await runCliRecipe({
        workspaceRoot: ws,
        recipePath: sub,
        inputPath: values.input,
        outDir: values.out,
        reportPath: values.report,
        certificatePath: values.certificate,
        profile: values.profile,
        resume: values.resume,
        dryRun: values['dry-run'],
        signal: opts.signal,
      })
      const failedCount = report.items.filter((i) => i.status === 'failed').length
      stdoutLines.push(
        values.json
          ? JSON.stringify({ reportAbsPath, certificateAbsPath, report }, null, 2)
          : `Run ${report.runId} finished: ${report.items.length} item(s), ${failedCount} failed, cancelled=${report.cancelled} -> ${reportAbsPath}`,
      )
      return { exitCode: failedCount > 0 || report.cancelled ? 1 : 0, stdout: stdoutLines.join('\n'), stderr: '' }
    }

    if (cmd === 'report' && sub === 'verify') {
      if (!third) throw new Error('report verify requires <reportPath>')
      const res = verifyReportFile(ws, third, { outDir: values.out, goldenPath: values.golden })
      stdoutLines.push(
        values.json
          ? JSON.stringify({ ok: res.ok, errors: res.errors, items: res.report.items.length }, null, 2)
          : res.ok
            ? `VERIFIED ${res.report.runId}: ${res.report.items.length} item(s) passed.`
            : `FAILED verification (${res.errors.length} error(s)):\n- ${res.errors.join('\n- ')}`,
      )
      return { exitCode: res.ok ? 0 : 1, stdout: stdoutLines.join('\n'), stderr: '' }
    }

    if (cmd === 'report' && sub === 'html') {
      if (!third) throw new Error('report html requires <reportPath>')
      const { htmlAbsPath } = exportReportCertificateFile(ws, third, values.out)
      stdoutLines.push(values.json ? JSON.stringify({ htmlAbsPath }, null, 2) : `Certificate written -> ${htmlAbsPath}`)
      return { exitCode: 0, stdout: stdoutLines.join('\n'), stderr: '' }
    }

    if (cmd === 'packs' && sub === 'list') {
      const list = WORKFLOW_PACKS.map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        profileId: p.profile.id,
        templateId: p.template.id,
        recipeId: p.recipe.id,
      }))
      stdoutLines.push(
        values.json
          ? JSON.stringify(list, null, 2)
          : list.map((p) => `${p.id}: ${p.name}\n  ${p.description}`).join('\n'),
      )
      return { exitCode: 0, stdout: stdoutLines.join('\n'), stderr: '' }
    }

    throw new Error(`Unknown command "${positionals.join(' ')}"`)
  } catch (err) {
    stderrLines.push(err instanceof Error ? err.message : String(err))
    return { exitCode: 1, stdout: stdoutLines.join('\n'), stderr: stderrLines.join('\n') }
  }
}

const isEntrypoint = (() => {
  try {
    return typeof process !== 'undefined' && Boolean(process.argv[1]) && pathToFileURL(realpathSync(process.argv[1]!)).href === import.meta.url
  } catch {
    return false
  }
})()
if (isEntrypoint) {
  const controller = new AbortController()
  const onSigInt = () => controller.abort()
  process.on('SIGINT', onSigInt)
  void runCli(process.argv.slice(2), { signal: controller.signal }).then((res) => {
    process.off('SIGINT', onSigInt)
    if (res.stdout) console.log(res.stdout)
    if (res.stderr) console.error(res.stderr)
    process.exitCode = res.exitCode
  })
}
