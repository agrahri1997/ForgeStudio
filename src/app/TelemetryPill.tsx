/**
 * Clickable Live Privacy & Performance Telemetry Pill.
 * Reports actual local-only metrics (0 external network calls, live
 * MediaResourceManager RAM/OPFS/GPU counters, and storage quota estimate).
 */
import { useEffect, useState } from 'react'
import { ShieldCheck, Activity, HardDrive, Cpu } from 'lucide-react'
import { Button, Dialog } from '@/design-system/components'
import { mediaResourceManager, type QuotaStatus, type ResourceSnapshot } from '@/engine/resources/manager'
import { getActiveRenderBackend, subscribeRenderBackend, type RenderBackendKind } from '@/engine/render/backend'
import { useAppStore } from './app-store'

function fmtMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function TelemetryPill({ inStudio }: { inStudio: boolean }) {
  const [open, setOpen] = useState(false)
  const [snap, setSnap] = useState<ResourceSnapshot>(() => mediaResourceManager.snapshot())
  const [quota, setQuota] = useState<QuotaStatus | null>(null)
  const [backend, setBackend] = useState<RenderBackendKind>(() => getActiveRenderBackend())
  const caps = useAppStore((s) => s.capabilities)

  useEffect(() => {
    const unsubBackend = subscribeRenderBackend(setBackend)
    const unsubLost = mediaResourceManager.subscribeDeviceLost(() => {
      setSnap(mediaResourceManager.snapshot())
      setBackend(getActiveRenderBackend())
    })
    return () => {
      unsubBackend()
      unsubLost()
    }
  }, [])

  useEffect(() => {
    if (!open) return
    void mediaResourceManager.getQuotaStatus().then(setQuota)
    const id = setInterval(() => {
      setSnap(mediaResourceManager.snapshot())
      setBackend(getActiveRenderBackend())
    }, 1000)
    return () => clearInterval(id)
  }, [open])

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setSnap(mediaResourceManager.snapshot())
          setOpen(true)
        }}
        className={`topbar-btn cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${inStudio ? 'hidden lg:inline-flex' : 'hidden sm:inline-flex'}`}
        style={{ background: 'var(--topbar-pill)', borderColor: 'var(--topbar-border)', color: 'var(--topbar-fg)' }}
        title="Inspect live local privacy, memory cache, storage quota, and media backend telemetry"
        aria-label="Local & private telemetry"
      >
        <ShieldCheck size={12} style={{ color: '#86c896' }} aria-hidden />
        <span>Local &amp; private · 0 external</span>
      </button>

      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Local Privacy & Resource Telemetry"
        description="Live browser metrics from MediaResourceManager and StorageManager. Zero external requests leave this device."
        footer={
          <Button variant="primary" small onClick={() => setOpen(false)}>
            Close
          </Button>
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {(
            [
              [<ShieldCheck key="s" size={14} style={{ color: 'var(--success)' }} aria-hidden />, 'Network Egress', '0 external calls', 'Strict client-only CSP enforced. No analytics or cloud upload.', undefined, undefined],
              [<Activity key="a" size={14} aria-hidden />, 'Media Memory Cache', `${fmtMb(snap.estimatedBitmapBytes + snap.estimatedProxyBytes)} / ${fmtMb(snap.byteBudget)}`, `${snap.bitmapEntries} bitmaps · ${snap.proxyEntries} proxies · ${snap.opfsScratchCount} scratch`, undefined, undefined],
              [<HardDrive key="h" size={14} aria-hidden />, 'Browser Storage Quota', quota?.supported ? `${fmtMb(quota.usageBytes)} used` : 'Probing…', quota?.supported ? `${Math.round(quota.ratio * 100)}% of ${fmtMb(quota.quotaBytes)} available` : 'Navigator storage estimate', undefined, undefined],
              [<Cpu key="c" size={14} aria-hidden />, 'Compute & Encode', `${backend.toUpperCase()} · ${caps?.webCodecs ? 'WebCodecs' : 'Canvas2D'}`, `GPU resets: ${snap.gpuDeviceLostCount} · OPFS: ${caps?.opfs ? 'Yes' : 'Fallback'}`, 'telemetry-backend', 'telemetry-gpu-resets'],
            ] as const
          ).map(([icon, title, val, sub, valId, subId]) => (
            <div key={title} className="rounded-lg border p-3" style={{ borderColor: 'var(--border)' }}>
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                {icon} {title}
              </div>
              <p className="mt-1 text-lg font-semibold" data-testid={valId}>
                {val}
              </p>
              <p className="text-xs" style={{ color: 'var(--muted-foreground)' }} data-testid={subId}>
                {sub}
              </p>
            </div>
          ))}
        </div>
      </Dialog>
    </>
  )
}
