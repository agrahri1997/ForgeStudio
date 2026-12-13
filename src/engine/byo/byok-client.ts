/**
 * Shared Module Singleton for the Isolated BYOK Worker (`src/workers/byok.worker.ts`).
 *
 * Prevents route unmounts (e.g. navigating away from SettingsView) from orphaning
 * an active Worker holding plaintext keys in RAM, clears request timeouts on
 * settlement, handles worker errors, and supports terminating the worker atomically
 * on `"Wipe Keys & Lock Offline"`.
 */
import type { ByokWorkerRequest, ByokWorkerResponse } from '@/workers/byok.worker'

let workerInstance: Worker | null = null
let requestSeq = 0

function ensureWorker(): Worker {
  if (!workerInstance) {
    workerInstance = new Worker(new URL('../../workers/byok.worker.ts', import.meta.url), { type: 'module' })
  }
  return workerInstance
}

export type ByokWorkerPayload = ByokWorkerRequest extends infer U
  ? U extends { id: number }
    ? Omit<U, 'id'>
    : never
  : never

export function callByokWorker(
  payload: ByokWorkerPayload,
  timeoutMs = 5000,
): Promise<ByokWorkerResponse> {
  const w = ensureWorker()
  requestSeq += 1
  const id = requestSeq
  return new Promise<ByokWorkerResponse>((resolve, reject) => {
    let settled = false
    const cleanup = () => {
      clearTimeout(timer)
      w.removeEventListener('message', onMsg)
      w.removeEventListener('error', onErr)
    }
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      cleanup()
      reject(new Error('BYOK worker timed out'))
    }, timeoutMs)
    const onMsg = (ev: MessageEvent<ByokWorkerResponse>) => {
      if (ev.data.id !== id) return
      if (settled) return
      settled = true
      cleanup()
      resolve(ev.data)
    }
    const onErr = (ev: ErrorEvent) => {
      if (settled) return
      settled = true
      cleanup()
      reject(new Error(ev.message || 'BYOK worker runtime error'))
    }
    w.addEventListener('message', onMsg)
    w.addEventListener('error', onErr)
    w.postMessage({ id, ...payload } as ByokWorkerRequest)
  })
}

export async function wipeAndTerminateByokWorker(): Promise<void> {
  if (!workerInstance) return
  try {
    await callByokWorker({ type: 'wipeAll' }, 2000)
  } finally {
    workerInstance.terminate()
    workerInstance = null
  }
}
