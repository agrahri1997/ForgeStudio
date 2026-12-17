/**
 * ForgeStudio Chrome Extension (MV3) download & unpacked install card.
 * Plain external links only (`0` automatic external requests).
 */
import { useState } from 'react'
import { Check, Copy, Download, ExternalLink, ShieldCheck } from 'lucide-react'

export function ExtensionCard({ compact = false }: { compact?: boolean }) {
  const [copied, setCopied] = useState(false)
  const copyExtUrl = () => {
    void navigator.clipboard?.writeText('chrome://extensions').catch(() => undefined)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 2000)
  }

  return (
    <section className="panel flex flex-col gap-2.5 p-4" aria-labelledby="ext-card-heading" data-testid="extension-download-card">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <img src="/icons/brand-mark-64.png?v=2" width={32} height={32} alt="" aria-hidden="true" className="h-8 w-8 shrink-0 rounded-lg" />
          <div>
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 id="ext-card-heading" className="text-heading text-sm font-semibold">ForgeStudio Chrome Extension</h2>
              <span className="badge text-[10px]">Desktop · Chrome, Edge, Brave</span>
            </div>
            <p className="text-muted text-xs">One-click local watermark cleanup right from your browser toolbar. Zero uploads.</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href="https://microsoftedge.microsoft.com/addons/detail/jekojadjbnfkpligiiddpahkdnhfooio"
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-primary btn-sm"
          >
            <Download size={13} aria-hidden /> Edge Add-ons (v1.3.1) <ExternalLink size={12} aria-hidden />
          </a>
          <a
            href="https://github.com/agrahri1997/ForgeStudio/releases/latest"
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-outline btn-sm"
          >
            <Download size={13} aria-hidden /> Unpacked (.zip) <ExternalLink size={12} aria-hidden />
          </a>
          <button type="button" onClick={copyExtUrl} className="btn btn-outline btn-sm">
            {copied ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
            {copied ? 'Copied!' : <>Copy <code>chrome://extensions</code></>}
          </button>
        </div>
      </div>

      <div className="text-muted flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <span className="flex min-w-0 flex-wrap items-center gap-1">
          <ShieldCheck size={12} aria-hidden className="status-success shrink-0" />
          Permissions: <code>contextMenus</code>, <code>downloads</code>, <code>storage</code> (no <code>&lt;all_urls&gt;</code>)
        </span>
        <a href="/extension" className="text-accent-strong font-medium underline">
          Extension overview
        </a>
        <a href="/privacy.html" target="_blank" rel="noopener noreferrer" className="text-accent-strong font-medium underline">
          Privacy Policy
        </a>
      </div>

      <details open={!compact} className="text-muted text-xs">
        <summary className="cursor-pointer font-medium select-none">How to install (unpacked on desktop)</summary>
        <ol className="m-0 mt-1.5 list-decimal space-y-0.5 pl-4">
          <li>Download and unzip <code>ForgeStudio-Chrome-Extension-2.0.0.zip</code> from GitHub Releases.</li>
          <li>Open a new tab on desktop and paste <code>chrome://extensions</code> (or <code>edge://extensions</code>).</li>
          <li>Turn on <strong>Developer mode</strong> (top right).</li>
          <li>Click <strong>Load unpacked</strong> and select the unzipped folder.</li>
        </ol>
      </details>
    </section>
  )
}
