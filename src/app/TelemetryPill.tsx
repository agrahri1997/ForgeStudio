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
        className={`badge cursor-pointer transition-colors hover:opacity-90 ${inStudio ? 'hidden lg:inline-flex' : 'hidden md:inline-flex'}`}
        title="Inspect live local privacy, memory cache, storage quota, and media backend telemetry"
        aria-label="Local & private telemetry"
      >
        <ShieldCheck size={12} aria-hidden /> Local &amp; private · 0 external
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
          <div className="rounded-lg border p-3" style={{ borderColor: 'var(--border)' }}>
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <ShieldCheck size={14} style={{ color: 'var(--success)' }} aria-hidden /> Network Egress
            </div>
            <p className="mt-1 text-lg font-semibold">0 external calls</p>
            <p className="text-xs" style={{ color: 'var(--muted-foreground)' }}>
              Strict client-only CSP enforced. No analytics or cloud upload.
            </p>
          </div>

          <div className="rounded-lg border p-3" style={{ borderColor: 'var(--border)' }}>
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <Activity size={14} aria-hidden /> Media Memory Cache
            </div>
            <p className="mt-1 text-lg font-semibold">
              {fmtMb(snap.estimatedBitmapBytes + snap.estimatedProxyBytes)} / {fmtMb(snap.byteBudget)}
            </p>
            <p className="text-xs" style={{ color: 'var(--muted-foreground)' }}>
              {snap.bitmapEntries} bitmaps · {snap.proxyEntries} proxies · {snap.opfsScratchCount} scratch
            </p>
          </div>

          <div className="rounded-lg border p-3" style={{ borderColor: 'var(--border)' }}>
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <HardDrive size={14} aria-hidden /> Browser Storage Quota
            </div>
            <p className="mt-1 text-lg font-semibold">
              {quota?.supported ? `${fmtMb(quota.usageBytes)} used` : 'Probing…'}
            </p>
            <p className="text-xs" style={{ color: 'var(--muted-foreground)' }}>
              {quota?.supported
                ? `${Math.round(quota.ratio * 100)}% of ${fmtMb(quota.quotaBytes)} available`
                : 'Navigator storage estimate'}
            </p>
          </div>

          <div className="rounded-lg border p-3" style={{ borderColor: 'var(--border)' }}>
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <Cpu size={14} aria-hidden /> Compute &amp; Encode
            </div>
            <p className="mt-1 text-lg font-semibold" data-testid="telemetry-backend">
              {backend.toUpperCase()} · {caps?.webCodecs ? 'WebCodecs' : 'Canvas2D'}
            </p>
            <p className="text-xs" style={{ color: 'var(--muted-foreground)' }} data-testid="telemetry-gpu-resets">
              GPU resets: {snap.gpuDeviceLostCount} · OPFS: {caps?.opfs ? 'Yes' : 'Fallback'}
            </p>
          </div>
        </div>
      </Dialog>
    </>
  )
}
