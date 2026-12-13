/**
 * Opt-In Live Engineering Telemetry & Zero-Egress Proof HUD.
 * Reports probed MediaCapabilityTier (`Tier S`/`A`/`B`), live WebGPU/WebGL2 `ms/frame`,
 * memory cache headroom, active network mode (`offline-strict` default), and live
 * `0 bytes uploaded` counter. Keeps `0` heavyweight dependencies in Home boot.
 */
import { useEffect, useState } from 'react'
import { ShieldCheck, HardDrive, Cpu, Activity } from 'lucide-react'
import { Button, Dialog } from '@/design-system/components'
import { mediaResourceManager, type QuotaStatus, type ResourceSnapshot } from '@/engine/resources/manager'
import {
  getActiveRenderBackend,
  getComputeTelemetry,
  subscribeComputeTelemetry,
  subscribeRenderBackend,
  type ComputeTelemetrySnapshot,
  type RenderBackendKind,
} from '@/engine/render/backend-state'
import { classifyHardwareCapabilityTier } from '@/engine/models/registry'
import { useAppStore } from './app-store'

function fmtMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

let gpuProbeCache: Promise<{ hasWebGpu: boolean; hasShaderF16: boolean }> | null = null

function probeWebGpuTierSupport(): Promise<{ hasWebGpu: boolean; hasShaderF16: boolean }> {
  if (gpuProbeCache) return gpuProbeCache
  gpuProbeCache = (async () => {
    const navGpu =
      typeof navigator !== 'undefined'
        ? (navigator as unknown as {
            gpu?: { requestAdapter?: () => Promise<{ features?: { has?: (feat: string) => boolean } } | null> }
          }).gpu
        : undefined
    if (!navGpu?.requestAdapter) return { hasWebGpu: false, hasShaderF16: false }
    try {
      const adapter = await navGpu.requestAdapter()
      if (!adapter) return { hasWebGpu: false, hasShaderF16: false }
      return {
        hasWebGpu: true,
        hasShaderF16: Boolean(adapter.features?.has?.('shader-f16')),
      }
    } catch {
      return { hasWebGpu: false, hasShaderF16: false }
    }
  })()
  return gpuProbeCache
}

function inferTierFromRuntime(
  backend: RenderBackendKind,
  caps: ReturnType<typeof useAppStore.getState>['capabilities'],
  gpuCaps: { hasWebGpu: boolean; hasShaderF16: boolean },
): string {
  const ram =
    typeof navigator !== 'undefined' && 'deviceMemory' in navigator
      ? Number((navigator as { deviceMemory?: number }).deviceMemory ?? caps?.deviceMemoryGB ?? 4)
      : (caps?.deviceMemoryGB ?? 4)
  const cores = caps?.hardwareConcurrency ?? (typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4)
  return classifyHardwareCapabilityTier({
    hasWebGpu: gpuCaps.hasWebGpu,
    hasShaderF16: gpuCaps.hasShaderF16,
    hasWebGl2: backend === 'webgl2',
    deviceMemoryGb: ram,
    cores,
  })
}

export function TelemetryPill({ inStudio }: { inStudio: boolean }) {
  const [open, setOpen] = useState(false)
  const [snap, setSnap] = useState<ResourceSnapshot>(() => mediaResourceManager.snapshot())
  const [quota, setQuota] = useState<QuotaStatus | null>(null)
  const [backend, setBackend] = useState<RenderBackendKind>(() => getActiveRenderBackend())
  const [computeSnap, setComputeSnap] = useState<ComputeTelemetrySnapshot>(() => getComputeTelemetry())
  const [gpuCaps, setGpuCaps] = useState<{ hasWebGpu: boolean; hasShaderF16: boolean }>({
    hasWebGpu: false,
    hasShaderF16: false,
  })
  const caps = useAppStore((s) => s.capabilities)

  useEffect(() => {
    const unsubBackend = subscribeRenderBackend(setBackend)
    const unsubCompute = subscribeComputeTelemetry(setComputeSnap)
    const unsubLost = mediaResourceManager.subscribeDeviceLost(() => {
      setSnap(mediaResourceManager.snapshot())
      setBackend(getActiveRenderBackend())
    })
    return () => {
      unsubBackend()
      unsubCompute()
      unsubLost()
    }
  }, [])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    void mediaResourceManager.getQuotaStatus().then(setQuota)
    void probeWebGpuTierSupport().then((res) => {
      if (!cancelled) setGpuCaps(res)
    })
    const id = setInterval(() => {
      setSnap(mediaResourceManager.snapshot())
      setBackend(getActiveRenderBackend())
      setComputeSnap(getComputeTelemetry())
    }, 1000)
    return () => {
      cancelled = true
      clearInterval(id)
    }
  }, [open])

  const capTier = inferTierFromRuntime(backend, caps, gpuCaps)
  const modeLabel =
    computeSnap.networkMode === 'offline-strict'
      ? 'Offline-Strict'
      : computeSnap.networkMode === 'byok-assisted'
        ? 'BYOK-Assisted'
        : 'Opt-In Models'
  const headroomMb = fmtMb(Math.max(0, snap.byteBudget - (snap.estimatedBitmapBytes + snap.estimatedProxyBytes)))
  const frameMetric =
    computeSnap.lastComputeMsPerFrame !== null
      ? `${computeSnap.lastComputeMsPerFrame} ms/frame (${computeSnap.lastComputeBackendLabel ?? backend})`
      : 'Idle — run Enhance or Export'

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setSnap(mediaResourceManager.snapshot())
          setComputeSnap(getComputeTelemetry())
          setOpen(true)
        }}
        className={`topbar-btn cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${inStudio ? 'hidden lg:inline-flex' : 'hidden sm:inline-flex'}`}
        style={{ background: 'var(--topbar-pill)', borderColor: 'var(--topbar-border)', color: 'var(--topbar-fg)' }}
        title="Inspect live engineering telemetry, MediaCapabilityTier, ms/frame, and zero-egress proof"
        aria-label="Local & private telemetry"
      >
        <ShieldCheck size={12} style={{ color: '#86c896' }} aria-hidden />
        <span>
          {computeSnap.uploadedBytes === 0 ? 'Local & private · 0 external' : `${modeLabel} · ${computeSnap.uploadedBytes} B sent`}
        </span>
      </button>

      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Local Privacy & Resource Telemetry"
        description="Engineering Telemetry & Zero-Egress Proof HUD — live runtime tier, ms/frame, headroom, and egress proof."
        footer={
          <Button variant="primary" small onClick={() => setOpen(false)}>
            Close
          </Button>
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="telemetry-hud">
          {(
            [
              [
                <ShieldCheck key="s" size={14} style={{ color: 'var(--success)' }} aria-hidden />,
                'Network Mode & Egress',
                `${computeSnap.uploadedBytes} bytes uploaded`,
                `${computeSnap.uploadedBytes === 0 ? '0 external calls' : 'Opt-in only'} · Mode: ${modeLabel}`,
                'telemetry-uploaded-bytes',
                'telemetry-network-mode',
              ],
              [
                <Activity key="a" size={14} aria-hidden />,
                'Capability Tier & Frame Time',
                `${backend.toUpperCase()} · ${caps?.webCodecs ? 'WebCodecs' : 'Canvas2D'}`,
                `${capTier} · ${frameMetric}`,
                'telemetry-backend',
                'telemetry-frame-ms',
              ],
              [
                <Cpu key="m" size={14} aria-hidden />,
                'Memory Cache & Headroom',
                `${fmtMb(snap.estimatedBitmapBytes + snap.estimatedProxyBytes)} / ${fmtMb(snap.byteBudget)}`,
                `Headroom ${headroomMb} · GPU resets: ${snap.gpuDeviceLostCount}`,
                'telemetry-memory',
                'telemetry-gpu-resets',
              ],
              [
                <HardDrive key="h" size={14} aria-hidden />,
                'Browser Storage Quota',
                quota?.supported ? `${fmtMb(quota.usageBytes)} used` : 'Probing…',
                quota?.supported ? `${Math.round(quota.ratio * 100)}% of ${fmtMb(quota.quotaBytes)} available` : 'Navigator storage estimate',
                undefined,
                undefined,
              ],
            ] as const
          ).map(([icon, title, val, sub, valId, subId]) => (
            <div key={title} className="border-edge rounded-lg border p-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                {icon} {title}
              </div>
              <p className="mt-1 font-mono text-base font-semibold tabular-nums" data-testid={valId}>
                {val}
              </p>
              <p className="text-muted text-xs" data-testid={subId}>
                {sub}
              </p>
            </div>
          ))}
        </div>
      </Dialog>
    </>
  )
}
