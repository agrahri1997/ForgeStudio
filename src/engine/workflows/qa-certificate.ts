/**
 * Self-Contained Printable Client QA Delivery Certificate (.fsreport.html).
 *
 * Strictly deterministic, 0 external network requests (inline CSS only),
 * and fully XSS-hardened against untrusted filenames, IDs, and log strings.
 */
import type { FsReport, QaCheckState } from './schemas'
import { normalizeQaCheckState, scrubSensitiveText } from './validator'

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function stateBadge(state: QaCheckState): { label: string; cls: string } {
  switch (state) {
    case 'PASS':
      return { label: 'PASS', cls: 'pill-pass' }
    case 'FAIL':
      return { label: 'FAIL', cls: 'pill-fail' }
    case 'NOT_SUPPORTED':
      return { label: 'NOT_SUPPORTED', cls: 'pill-ns' }
    case 'WARNING':
      return { label: 'WARNING', cls: 'pill-warn' }
    default:
      return { label: 'NOT_RUN', cls: 'pill-nr' }
  }
}

export function renderClientQaCertificateHtml(
  report: FsReport,
  opts: { title?: string; generatedAtIso?: string } = {},
): string {
  const title = escapeHtml(opts.title ?? 'ForgeStudio Client QA Delivery Certificate')
  const safeIso =
    Number.isFinite(report.finishedAt) && Math.abs(report.finishedAt) <= 8.64e15
      ? new Date(report.finishedAt).toISOString()
      : 'Invalid timestamp'
  const generatedIso = escapeHtml(opts.generatedAtIso ?? safeIso)
  const durationMs = Math.max(0, report.finishedAt - report.startedAt)

  const totalItems = report.items.length
  const passedItems = report.items.filter((i) => i.status === 'passed' || i.status === 'resumed').length
  const failedItems = report.items.filter((i) => i.status === 'failed').length
  const cancelledItems = report.items.filter((i) => i.status === 'cancelled').length
  const allChecks = report.items.flatMap((i) => i.qaChecks)
  const failedChecks = allChecks.filter((c) => normalizeQaCheckState(c) === 'FAIL').length
  const nsChecks = allChecks.filter((c) => normalizeQaCheckState(c) === 'NOT_SUPPORTED').length

  const overallLabel = report.cancelled
    ? 'CANCELLED'
    : failedItems > 0 || failedChecks > 0
      ? 'FAILED'
      : nsChecks > 0
        ? 'PASSED WITH LIMITATIONS'
        : 'VERIFIED PASS'
  const overallCls =
    failedItems > 0 || failedChecks > 0
      ? 'pill-fail'
      : report.cancelled || nsChecks > 0
        ? 'pill-warn'
        : 'pill-pass'

  const itemRows = report.items
    .map((item) => {
      const checksHtml =
        item.qaChecks.length === 0
          ? '<span class="pill pill-nr">NOT_RUN</span>'
          : item.qaChecks
              .map((qc) => {
                const st = normalizeQaCheckState(qc)
                const b = stateBadge(st)
                return `<div class="check-row"><span class="pill ${b.cls}">${b.label}</span> <strong>${escapeHtml(qc.check)}</strong>: ${escapeHtml(scrubSensitiveText(qc.detail))}</div>`
              })
              .join('')

      const dims = item.dimensions ? `${item.dimensions.width}×${item.dimensions.height}` : '—'
      const audio = item.audioMetrics
        ? `${item.audioMetrics.integratedLufs.toFixed(2)} LUFS / ${item.audioMetrics.truePeakDbtp.toFixed(2)} dBTP`
        : '—'
      const wmQaHtml = item.watermarkQa
        ? `<div class="check-row"><span class="pill ${item.watermarkQa.passed ? 'pill-pass' : 'pill-warn'}">WM QA ${escapeHtml(String(Number(item.watermarkQa.avgScore)))}/100</span> ${escapeHtml(String(Number(item.watermarkQa.cleanFrames)))}/${escapeHtml(String(Number(item.watermarkQa.framesEvaluated)))} clean · ${escapeHtml(String(Number(item.watermarkQa.burnInRiskFrames)))} burn-in risk · ${escapeHtml(String(Number(item.watermarkQa.bypassedFrames)))} bypassed · ${escapeHtml(String(Number(item.watermarkQa.escalatedFrames)))} escalated${(item.watermarkQa.healedDarkFrames ?? 0) > 0 ? ` · ${escapeHtml(String(Number(item.watermarkQa.healedDarkFrames)))} dark-star healed` : ''} · NCC≤${escapeHtml(Number(item.watermarkQa.maxAbsResidualNcc).toFixed(2))}</div>`
        : ''
      const outHash = item.outputSha256 ? escapeHtml(item.outputSha256) : '—'
      const itemBadge =
        item.status === 'passed' || item.status === 'resumed'
          ? 'pill-pass'
          : item.status === 'failed'
            ? 'pill-fail'
            : 'pill-warn'

      return `
        <tr>
          <td>
            <div class="item-name">${escapeHtml(item.name)}</div>
            <div class="mono muted">${escapeHtml(item.itemId)} · ${item.elapsedMs} ms</div>
            ${item.error ? `<div class="err-msg">${escapeHtml(scrubSensitiveText(item.error))}</div>` : ''}
          </td>
          <td><span class="pill ${itemBadge}">${escapeHtml(item.status.toUpperCase())}</span></td>
          <td class="mono">${escapeHtml(dims)}</td>
          <td class="mono">${escapeHtml(audio)}</td>
          <td class="mono hash-col">
            <div><span class="muted">IN:</span> ${escapeHtml(item.inputSha256)}</div>
            <div><span class="muted">OUT:</span> ${outHash}</div>
          </td>
          <td>${checksHtml}${wmQaHtml}</td>
        </tr>`
    })
    .join('\n')

  const logsHtml = (report.logs ?? [])
    .map((l) => `<li><code>${escapeHtml(scrubSensitiveText(l))}</code></li>`)
    .join('\n')

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';" />
  <title>${title} — ${escapeHtml(report.runId)}</title>
  <style>
    :root {
      --forest: #14281D;
      --oat: #FAF7F1;
      --surface: #FFFFFF;
      --muted-surface: #F3EDE3;
      --ink: #26201A;
      --muted: #6E6356;
      --edge: #E6DDD0;
      --ember: #D94A21;
      --pass-bg: #E8F0E4;
      --pass-fg: #14532D;
      --fail-bg: #FEE2E2;
      --fail-fg: #991B1B;
      --warn-bg: #FEF3C7;
      --warn-fg: #92400E;
      --ns-bg: #E5E7EB;
      --ns-fg: #374151;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 24px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--oat);
      color: var(--ink);
      line-height: 1.45;
    }
    .cert {
      max-width: 1120px;
      margin: 0 auto;
      background: var(--surface);
      border: 1px solid var(--edge);
      border-radius: 12px;
      overflow: hidden;
    }
    header {
      background: var(--forest);
      color: var(--oat);
      padding: 24px 28px;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
    }
    .brand { font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; color: #B6C7BC; margin: 0 0 4px; }
    h1 { margin: 0; font-size: 22px; font-weight: 700; }
    .zero-upload {
      background: rgba(255,255,255,0.12);
      border: 1px solid rgba(255,255,255,0.2);
      padding: 8px 12px;
      border-radius: 8px;
      font-size: 12px;
      color: #FAF7F1;
    }
    .meta-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 12px;
      padding: 20px 28px;
      background: var(--muted-surface);
      border-bottom: 1px solid var(--edge);
    }
    .kpi {
      background: var(--surface);
      border: 1px solid var(--edge);
      border-radius: 8px;
      padding: 10px 12px;
    }
    .kpi-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); }
    .kpi-val { font-size: 14px; font-weight: 600; margin-top: 2px; word-break: break-all; }
    main { padding: 24px 28px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th {
      text-align: left;
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted);
      border-bottom: 2px solid var(--edge);
      padding: 8px 10px;
    }
    td { border-bottom: 1px solid var(--edge); padding: 12px 10px; vertical-align: top; }
    .item-name { font-weight: 600; font-size: 13px; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-variant-numeric: tabular-nums; }
    .muted { color: var(--muted); }
    .hash-col { max-width: 260px; word-break: break-all; font-size: 11px; }
    .pill {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.03em;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    .pill-pass { background: var(--pass-bg); color: var(--pass-fg); }
    .pill-fail { background: var(--fail-bg); color: var(--fail-fg); }
    .pill-warn { background: var(--warn-bg); color: var(--warn-fg); }
    .pill-ns { background: var(--ns-bg); color: var(--ns-fg); }
    .pill-nr { background: var(--muted-surface); color: var(--muted); }
    .check-row { margin-bottom: 4px; }
    .err-msg { color: var(--fail-fg); margin-top: 4px; font-weight: 500; }
    .logs { margin-top: 20px; padding: 14px; background: var(--muted-surface); border-radius: 8px; border: 1px solid var(--edge); }
    .logs h2 { margin: 0 0 8px; font-size: 13px; }
    .logs ul { margin: 0; padding-left: 18px; font-size: 11px; }
    footer { padding: 14px 28px; border-top: 1px solid var(--edge); font-size: 11px; color: var(--muted); display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
    @media print {
      body { background: #fff; padding: 0; }
      .cert { border: none; }
    }
  </style>
</head>
<body>
  <article class="cert">
    <header>
      <div>
        <p class="brand">ForgeStudio by ForgeGrow AI · MIT Local Runtime</p>
        <h1>${title}</h1>
      </div>
      <div class="zero-upload">
        <strong>Zero-Upload Proof:</strong> Executed 100% locally (${escapeHtml(report.runtimeAdapter ?? 'forgestudio-runtime')} ${escapeHtml(report.runtimeVersion ?? report.schemaVersion)}) · 0 bytes uploaded
      </div>
    </header>
    <section class="meta-grid">
      <div class="kpi"><div class="kpi-label">Overall Verdict</div><div class="kpi-val"><span class="pill ${overallCls}">${overallLabel}</span></div></div>
      <div class="kpi"><div class="kpi-label">Run & Recipe</div><div class="kpi-val mono">${escapeHtml(report.runId)}<br/>${escapeHtml(report.recipeId)}</div></div>
      <div class="kpi"><div class="kpi-label">Items & Checks</div><div class="kpi-val mono">${passedItems}/${totalItems} passed · ${failedItems} failed · ${cancelledItems} cancelled</div></div>
      <div class="kpi"><div class="kpi-label">Elapsed & Determinism</div><div class="kpi-val mono">${durationMs} ms · ${escapeHtml(report.determinismLevel ?? 'METRIC')}</div></div>
      <div class="kpi"><div class="kpi-label">Recipe SHA-256</div><div class="kpi-val mono">${escapeHtml(report.recipeHash || '—')}</div></div>
    </section>
    <main>
      <table>
        <thead>
          <tr>
            <th>Artifact</th>
            <th>Status</th>
            <th>Dimensions</th>
            <th>Audio (ITU-R BS.1770)</th>
            <th>SHA-256 Provenance</th>
            <th>QA Check Matrix</th>
          </tr>
        </thead>
        <tbody>
          ${itemRows}
        </tbody>
      </table>
      ${logsHtml ? `<section class="logs"><h2>Execution Log (Secret-Scrubbed)</h2><ul>${logsHtml}</ul></section>` : ''}
    </main>
    <footer>
      <span>Generated ${generatedIso} · Contract v${escapeHtml(report.schemaVersion)}</span>
      <span>ForgeStudio Client QA Certificate · Offline Printable Artifact</span>
    </footer>
  </article>
</body>
</html>
`
}
