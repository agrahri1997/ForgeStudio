/// <reference lib="webworker" />
/**
 * Incremental SHA-256 worker (D4): keeps hashing off the UI thread.
 * Chunks arrive as transfers (zero-copy); state lives here per job id.
 */
import { createSha256, sha256Update, sha256Final, toHex, type Sha256State } from './sha256'

export type HashWorkerRequest =
  | { type: 'start'; id: number }
  | { type: 'chunk'; id: number; data: Uint8Array }
  | { type: 'end'; id: number }
  | { type: 'abort'; id: number }

export type HashWorkerResponse =
  | { type: 'done'; id: number; hex: string }
  | { type: 'error'; id: number; message: string }

const jobs = new Map<number, Sha256State>()

self.onmessage = (ev: MessageEvent<HashWorkerRequest>) => {
  const msg = ev.data
  const post = (res: HashWorkerResponse, transfer?: Transferable[]) => {
    const sw = self as unknown as Worker
    if (transfer) sw.postMessage(res, transfer)
    else sw.postMessage(res)
  }
  try {
    switch (msg.type) {
      case 'start': {
        jobs.set(msg.id, createSha256())
        break
      }
      case 'chunk': {
        const st = jobs.get(msg.id)
        if (!st) throw new Error('no such hash job')
        sha256Update(st, msg.data)
        break
      }
      case 'end': {
        const st = jobs.get(msg.id)
        if (!st) throw new Error('no such hash job')
        post({ type: 'done', id: msg.id, hex: toHex(sha256Final(st)) })
        jobs.delete(msg.id)
        break
      }
      case 'abort': {
        jobs.delete(msg.id)
        break
      }
    }
  } catch (err) {
    jobs.delete(msg.id)
    post({ type: 'error', id: msg.id, message: err instanceof Error ? err.message : 'hashing failed' })
  }
}
