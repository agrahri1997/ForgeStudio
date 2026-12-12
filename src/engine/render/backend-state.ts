/**
 * Lightweight active render backend state shared with App UI (TelemetryPill / Settings)
 * so Home boot never pulls SceneCompositor or video-frame.ts.
 */
import { mediaResourceManager } from '@/engine/resources/manager'

export type RenderBackendKind = 'webgl2' | 'canvas2d'

let currentActiveBackend: RenderBackendKind | null = null
const backendListeners = new Set<(kind: RenderBackendKind) => void>()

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
}

mediaResourceManager.subscribeDeviceLost(() => {
  if (currentActiveBackend === 'webgl2') setActiveRenderBackend('canvas2d')
})
