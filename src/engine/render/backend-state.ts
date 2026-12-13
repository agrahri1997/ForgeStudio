/**
 * Lightweight active render backend & live engineering telemetry state shared with App UI
 * so Home boot never pulls SceneCompositor, WebGPU tiler, or video-frame.ts.
 */
import { mediaResourceManager } from '@/engine/resources/manager'

export type RenderBackendKind = 'webgl2' | 'canvas2d'

export interface ComputeTelemetrySnapshot {
  lastComputeMsPerFrame: number | null
  lastComputeBackendLabel: string | null
  uploadedBytes: number
  networkMode: 'offline-strict' | 'opt-in-models' | 'byok-assisted'
}

let currentActiveBackend: RenderBackendKind | null = null
let lastComputeMsPerFrame: number | null = null
let lastComputeBackendLabel: string | null = null
let uploadedBytes = 0
let currentNetworkMode: ComputeTelemetrySnapshot['networkMode'] = 'offline-strict'

const backendListeners = new Set<(kind: RenderBackendKind) => void>()
const telemetryListeners = new Set<(snap: ComputeTelemetrySnapshot) => void>()

function emitTelemetry(): void {
  const snap = getComputeTelemetry()
  for (const cb of telemetryListeners) cb(snap)
}

export function getComputeTelemetry(): ComputeTelemetrySnapshot {
  return { lastComputeMsPerFrame, lastComputeBackendLabel, uploadedBytes, networkMode: currentNetworkMode }
}

export function setTelemetryNetworkMode(mode: ComputeTelemetrySnapshot['networkMode']): void {
  if (currentNetworkMode !== mode) {
    currentNetworkMode = mode
    emitTelemetry()
  }
}

export function recordComputeBenchmark(msPerFrame: number, backendLabel: string): void {
  lastComputeMsPerFrame = Number(msPerFrame.toFixed(2))
  lastComputeBackendLabel = backendLabel
  emitTelemetry()
}

export function recordUploadedBytes(deltaBytes: number): void {
  if (deltaBytes > 0 && Number.isFinite(deltaBytes)) {
    uploadedBytes += Math.round(deltaBytes)
    emitTelemetry()
  }
}

export function resetUploadedBytes(): void {
  uploadedBytes = 0
  emitTelemetry()
}

export function subscribeComputeTelemetry(cb: (snap: ComputeTelemetrySnapshot) => void): () => void {
  telemetryListeners.add(cb)
  return () => telemetryListeners.delete(cb)
}

export function probeWebGl2Sync(hasWebGl2?: () => boolean): boolean {
  try {
    if (hasWebGl2) return hasWebGl2()
    if (typeof document !== 'undefined') {
      const c = document.createElement('canvas')
      return !!c.getContext('webgl2')
    }
  } catch {
    /* ignore */
  }
  return false
}

export function hasExplicitRenderBackend(): boolean {
  return currentActiveBackend !== null
}

export function getActiveRenderBackend(): RenderBackendKind {
  if (currentActiveBackend !== null) return currentActiveBackend
  const lost = mediaResourceManager.snapshot().gpuDeviceLostCount > 0
  currentActiveBackend = !lost && probeWebGl2Sync() ? 'webgl2' : 'canvas2d'
  return currentActiveBackend
}

export function setActiveRenderBackend(kind: RenderBackendKind): void {
  if (currentActiveBackend !== kind) {
    currentActiveBackend = kind
    for (const cb of backendListeners) cb(kind)
  }
}

export function subscribeRenderBackend(cb: (kind: RenderBackendKind) => void): () => void {
  backendListeners.add(cb)
  return () => backendListeners.delete(cb)
}

export function resetActiveRenderBackendForTest(): void {
  currentActiveBackend = null
  lastComputeMsPerFrame = null
  lastComputeBackendLabel = null
  uploadedBytes = 0
  currentNetworkMode = 'offline-strict'
}

mediaResourceManager.subscribeDeviceLost(() => {
  if (currentActiveBackend === 'webgl2') setActiveRenderBackend('canvas2d')
})
