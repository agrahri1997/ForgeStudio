/**
 * Large-file SHA-256 hashing (D4).
 *
 * Strategy:
 *  - reads are chunked via Blob.slice (never a whole-file copy in memory);
 *  - the compression runs in a shared Web Worker when available (transfers,
 *    zero-copy); in environments without Worker (tests, ancient browsers) the
 *    SAME core runs chunk-by-chunk on the calling thread — still bounded and
 *    cancellable, just not off-thread;
 *  - files under 1 MB use the fast path (crypto.subtle on one small buffer);
 *  - cancellation is checked between every chunk.
 */
import { createSha256, sha256Update, sha256Final, toHex } from './sha256'
import { CancelledError, type CancelToken } from '@/shared/utils'
import type { HashWorkerRequest, HashWorkerResponse } from './hash.worker'

export interface HashOptions {
  cancelToken?: CancelToken
  onProgress?: (bytesDone: number, total: number) => void
  /** Read size for large files. Default 8 MB. */
  chunkBytes?: number
}

const SUBTLE_MAX = 1024 * 1024
const DEFAULT_CHUNK = 8 * 1024 * 1024

/* ------------------------------ Shared worker ------------------------------ */

let worker: Worker | null = null
let workerBroken = false
let nextJobId = 1
/** Serialized jobs: one at a time keeps worker state simple. */
let queue: Promise<unknown> = Promise.resolve()

function getWorker(): Worker | null {
  if (workerBroken) return null
  if (worker) return worker
  if (typeof Worker === 'undefined') return null
  try {
    worker = new Worker(new URL('./hash.worker.ts', import.meta.url), { type: 'module' })
    return worker
  } catch {
    workerBroken = true
    return null
  }
}

function hashViaWorker(file: Blob, opts: HashOptions): Promise<string> {
  const w = getWorker()
  if (!w) return hashInline(file, opts)
  const chunkBytes = opts.chunkBytes ?? DEFAULT_CHUNK
  const id = nextJobId++
  const checkCancelled = () => {
    if (opts.cancelToken?.cancelled) throw new CancelledError(opts.cancelToken.reason)
  }
  const run = async (): Promise<string> => {
    const send = (msg: HashWorkerRequest, transfer?: Transferable[]) => (transfer ? w.postMessage(msg, transfer) : w.postMessage(msg))
    return new Promise<string>((resolve, reject) => {
      let stopped = false
      const onMessage = (ev: MessageEvent<HashWorkerResponse>) => {
        if (ev.data.id !== id) return
        if (ev.data.type === 'done') {
          stopped = true
          cleanup()
          resolve(ev.data.hex)
        } else if (ev.data.type === 'error') {
          stopped = true
          cleanup()
          reject(new Error(ev.data.message))
        }
      }
      const failWorker = (reason: string) => {
        stopped = true
        cleanup()
        try {
          w.terminate()
        } catch {
          /* ignore */
        }
        workerBroken = true
        worker = null
        reject(new HashWorkerUnavailable(reason))
      }
      const onError = (err: ErrorEvent) => failWorker(err.message)
      const onMessageError = () => failWorker('Hash worker message error')
      const cleanup = () => {
        w.removeEventListener('message', onMessage)
        w.removeEventListener('error', onError)
        w.removeEventListener('messageerror', onMessageError)
      }
      w.addEventListener('message', onMessage)
      w.addEventListener('error', onError)
      w.addEventListener('messageerror', onMessageError)
      const readLoop = async () => {
        send({ type: 'start', id })
        let offset = 0
        while (offset < file.size && !stopped) {
          checkCancelled()
          const end = Math.min(offset + chunkBytes, file.size)
          const ab = await file.slice(offset, end).arrayBuffer()
          if (stopped) return
          checkCancelled()
          send({ type: 'chunk', id, data: new Uint8Array(ab) }, [ab])
          offset = end
          opts.onProgress?.(offset, file.size)
        }
        if (stopped) return
        checkCancelled()
        send({ type: 'end', id })
      }
      readLoop().catch((err) => {
        stopped = true
        cleanup()
        try {
          send({ type: 'abort', id })
        } catch {
          /* worker may be gone */
        }
        reject(err)
      })
    })
  }
  const result = queue.then(run, run)
  queue = result.catch(() => undefined)
  return result
}

class HashWorkerUnavailable extends Error {}

/* ------------------------------ Inline fallback ----------------------------- */

async function hashInline(file: Blob, opts: HashOptions): Promise<string> {
  const chunkBytes = opts.chunkBytes ?? DEFAULT_CHUNK
  const state = createSha256()
  let offset = 0
  while (offset < file.size) {
    if (opts.cancelToken?.cancelled) throw new CancelledError(opts.cancelToken.reason)
    const end = Math.min(offset + chunkBytes, file.size)
    const buf = new Uint8Array(await file.slice(offset, end).arrayBuffer())
    sha256Update(state, buf)
    offset = end
    opts.onProgress?.(offset, file.size)
  }
  return toHex(sha256Final(state))
}

/** SHA-256 hex digest of a file, incremental and cancellable. */
export async function hashFileIncremental(file: Blob, opts: HashOptions = {}): Promise<string> {
  if (opts.cancelToken?.cancelled) throw new CancelledError(opts.cancelToken.reason)
  if (file.size === 0) {
    // sha256("") = e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
    return 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
  }
  if (file.size <= SUBTLE_MAX && typeof crypto !== 'undefined' && crypto.subtle?.digest) {
    // Fast path: one small buffer, native implementation.
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
    if (opts.cancelToken?.cancelled) throw new CancelledError(opts.cancelToken.reason)
    return toHex(new Uint8Array(digest))
  }
  try {
    return await hashViaWorker(file, opts)
  } catch (err) {
    if (err instanceof HashWorkerUnavailable) return hashInline(file, opts)
    throw err
  }
}
