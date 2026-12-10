/**
 * GIF encoding engine — streaming, bounded memory, hard limits.
 *
 * Frames are streamed to a worker ONE AT A TIME (RGBA transferred), so peak
 * memory stays at one frame + the encoded GIF bytes, never the whole movie.
 */

import { CancelledError } from '@/shared/utils'

export const GIF_LIMITS = {
  maxFrames: 900,
  maxSide: 1280,
  maxDurationMs: 60_000,
  /** Hard byte cap on the encoded GIF. Default tuned for documentation and
   * lightweight sharing (READMEs, PR comments) — was an uncontrolled 300 MB. */
  maxBytes: 128 * 1024 * 1024,
  /** Warn (estimated) above this. */
  warnBytes: 32 * 1024 * 1024,
} as const

export interface GifFrameInput {
  /** RGBA pixels of the frame at final GIF size. */
  rgba: Uint8ClampedArray
  width: number
  height: number
  delayMs: number
}

export interface GifPlan {
  width: number
  height: number
  frames: number
  durationMs: number
  warnings: string[]
}

export function planGif(frames: { delayMs: number }[], width: number, height: number): GifPlan {
  const warnings: string[] = []
  if (frames.length === 0) throw new Error('A GIF needs at least one frame.')
  if (frames.length > GIF_LIMITS.maxFrames) {
    throw new Error(`Too many frames: ${frames.length} (limit ${GIF_LIMITS.maxFrames}). Shorten the sequence or lower the frame rate.`)
  }
  if (width > GIF_LIMITS.maxSide || height > GIF_LIMITS.maxSide) {
    throw new Error(`GIF size ${width}×${height} exceeds the ${GIF_LIMITS.maxSide}px side limit.`)
  }
  const durationMs = frames.reduce((acc, fr) => acc + fr.delayMs, 0)
  if (durationMs > GIF_LIMITS.maxDurationMs) {
    throw new Error(`GIF duration ${(durationMs / 1000).toFixed(1)}s exceeds the ${GIF_LIMITS.maxDurationMs / 1000}s limit.`)
  }
  // Rough size estimate: assume ~0.55 bytes per pixel after palette indexing.
  const totalPixels = frames.length * width * height
  const estimated = totalPixels * 0.55
  if (estimated > GIF_LIMITS.warnBytes) {
    warnings.push(`Estimated GIF size is ~${Math.round(estimated / 1024 / 1024)} MB. Consider fewer frames or a smaller size.`)
  }
  return { width, height, frames: frames.length, durationMs, warnings }
}

/* ------------------------------ Worker protocol ---------------------------- */

export type GifWorkerRequest =
  | { type: 'init'; width: number; height: number; loop: boolean }
  | { type: 'frame'; rgba: Uint8ClampedArray; delayMs: number }
  | { type: 'finish' }

export type GifWorkerResponse =
  | { type: 'ready' }
  | { type: 'frame:done'; bytesSoFar: number }
  | { type: 'done'; bytes: Uint8Array }
  | { type: 'error'; message: string }

export class GifEncoderClient {
  private worker: Worker
  private pending: {
    resolve: (res: GifWorkerResponse) => void
    reject: (err: Error) => void
    timer: ReturnType<typeof setTimeout>
  } | null = null
  private finalError: string | null = null
  public bytesSoFar = 0

  constructor() {
    this.worker = new Worker(new URL('../../workers/gif.worker.ts', import.meta.url), { type: 'module' })
    this.worker.onmessage = (ev: MessageEvent<GifWorkerResponse>) => {
      const msg = ev.data
      if (msg.type === 'error') this.finalError = msg.message
      else if (msg.type === 'frame:done') this.bytesSoFar = msg.bytesSoFar
      const p = this.pending
      if (p) {
        clearTimeout(p.timer)
        this.pending = null
        p.resolve(msg)
      }
    }
    this.worker.onerror = (ev: ErrorEvent) => {
      this.failPending(new Error(ev.message || 'GIF encoder worker crashed'))
    }
    this.worker.onmessageerror = () => {
      this.failPending(new Error('GIF encoder worker received an unreadable message'))
    }
  }

  private failPending(err: Error): void {
    this.finalError = err.message
    const p = this.pending
    if (p) {
      clearTimeout(p.timer)
      this.pending = null
      p.reject(err)
    }
  }

  private request(req: GifWorkerRequest, transfer: Transferable[] = []): Promise<GifWorkerResponse> {
    return new Promise((resolve, reject) => {
      if (this.finalError) return reject(new Error(this.finalError))
      const timer = setTimeout(() => {
        if (this.pending?.resolve === resolve) {
          this.pending = null
          reject(new Error('GIF worker timed out'))
        }
      }, 60_000)
      this.pending = { resolve, reject, timer }
      try {
        this.worker.postMessage(req, transfer)
      } catch (err) {
        clearTimeout(timer)
        this.pending = null
        reject(err instanceof Error ? err : new Error('Failed to post message to GIF worker'))
      }
    })
  }

  async init(width: number, height: number, loop: boolean): Promise<void> {
    const res = await this.request({ type: 'init', width, height, loop })
    if (res.type !== 'ready') throw new Error('GIF worker failed to initialize')
  }

  async addFrame(frame: GifFrameInput): Promise<void> {
    if (this.bytesSoFar > GIF_LIMITS.maxBytes) {
      throw new Error(`Encoded GIF exceeded the ${Math.round(GIF_LIMITS.maxBytes / 1024 / 1024)} MB limit.`)
    }
    const res = await this.request({ type: 'frame', rgba: frame.rgba, delayMs: frame.delayMs }, [frame.rgba.buffer])
    if (res.type !== 'frame:done') throw new Error('GIF worker frame failed')
    this.frameCount++
  }

  private frameCount = 0

  async finish(): Promise<Uint8Array> {
    const res = await this.request({ type: 'finish' })
    if (res.type === 'done') {
      this.dispose()
      return res.bytes
    }
    this.dispose()
    throw new Error(res.type === 'error' ? res.message : 'GIF finish failed')
  }

  cancel(): void {
    this.failPending(new CancelledError('GIF export cancelled'))
    this.dispose()
  }

  dispose(): void {
    if (this.pending) {
      clearTimeout(this.pending.timer)
      this.pending = null
    }
    try {
      this.worker.terminate()
    } catch {
      /* ignore */
    }
  }
}
