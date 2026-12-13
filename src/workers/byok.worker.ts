/**
 * Isolated BYOK Key Worker (`src/workers/byok.worker.ts`) — Module Worker.
 * Holds session-only plaintext API keys strictly in Worker RAM (zero main-thread
 * globals, zero localStorage). Scrubs credentials from all outbound errors/logs.
 */
import { scrubSensitiveText } from '@/engine/workflows/validator'

export type ByokWorkerRequest =
  | { id: number; type: 'storeKey'; keyId: string; apiKey: string }
  | { id: number; type: 'hasKey'; keyId: string }
  | { id: number; type: 'wipeAll' }
  | { id: number; type: 'getMasked'; keyId: string }

export type ByokWorkerResponse = {
  id: number
  ok: boolean
  hasKey?: boolean
  masked?: string
  wipedCount?: number
  error?: string
}

const sessionKeys = new Map<string, string>()

function maskKey(k: string): string {
  if (k.length <= 8) return '••••••••'
  return `${k.slice(0, 4)}••••${k.slice(-4)}`
}

export function handleByokWorkerMessage(req: ByokWorkerRequest): ByokWorkerResponse {
  try {
    if (req.type === 'storeKey') {
      if (!req.keyId || !req.apiKey.trim()) {
        return { id: req.id, ok: false, error: 'Invalid key identifier or empty key.' }
      }
      sessionKeys.set(req.keyId, req.apiKey.trim())
      return { id: req.id, ok: true, masked: maskKey(req.apiKey.trim()) }
    }
    if (req.type === 'hasKey') {
      return { id: req.id, ok: true, hasKey: sessionKeys.has(req.keyId) }
    }
    if (req.type === 'getMasked') {
      const k = sessionKeys.get(req.keyId)
      return { id: req.id, ok: true, hasKey: !!k, masked: k ? maskKey(k) : undefined }
    }
    if (req.type === 'wipeAll') {
      const count = sessionKeys.size
      sessionKeys.clear()
      return { id: req.id, ok: true, wipedCount: count }
    }
    return { id: (req as { id: number }).id, ok: false, error: 'Unsupported BYOK worker request.' }
  } catch (err) {
    return {
      id: req.id,
      ok: false,
      error: scrubSensitiveText(err instanceof Error ? err.message : 'BYOK worker error'),
    }
  }
}

const isWorkerScope =
  typeof WorkerGlobalScope !== 'undefined' && typeof self !== 'undefined' && self instanceof WorkerGlobalScope

if (isWorkerScope) {
  self.onmessage = (ev: MessageEvent<ByokWorkerRequest>) => {
    const res = handleByokWorkerMessage(ev.data)
    self.postMessage(res)
  }
}
