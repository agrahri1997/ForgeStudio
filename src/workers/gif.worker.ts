/// <reference lib="webworker" />
/**
 * GIF encoding worker — streams frames, quantizes and writes incrementally.
 * Peak memory: one frame + the growing GIF byte buffer.
 */
import { GIFEncoder, quantize, applyPalette } from 'gifenc'
import { GIF_LIMITS, type GifWorkerRequest, type GifWorkerResponse } from '@/engine/gif/encode'

const MAX_BYTES = GIF_LIMITS.maxBytes

let gif: ReturnType<typeof GIFEncoder> | null = null
let width = 0
let height = 0
let first = true
let bytesSoFar = 0
let loop = true

function post(msg: GifWorkerResponse, transfer?: Transferable[]): void {
  const sw = self as unknown as Worker
  if (transfer) sw.postMessage(msg, transfer)
  else sw.postMessage(msg)
}

self.onmessage = (ev: MessageEvent<GifWorkerRequest>) => {
  const msg = ev.data
  try {
    switch (msg.type) {
      case 'init': {
        gif = GIFEncoder()
        width = msg.width
        height = msg.height
        loop = msg.loop
        first = true
        bytesSoFar = 0
        post({ type: 'ready' })
        break
      }
      case 'frame': {
        if (!gif) throw new Error('GIF worker not initialized')
        const rgba = msg.rgba
        const palette = quantize(rgba, 256)
        const index = applyPalette(rgba, palette)
        gif.writeFrame(index, width, height, {
          palette,
          delay: msg.delayMs,
          first,
          repeat: first ? (loop ? 0 : -1) : undefined,
        })
        first = false
        bytesSoFar = gif.bytes().length
        if (bytesSoFar > MAX_BYTES) {
          throw new Error(`Encoded GIF exceeded the ${Math.round(MAX_BYTES / 1024 / 1024)} MB limit.`)
        }
        post({ type: 'frame:done', bytesSoFar })
        break
      }
      case 'finish': {
        if (!gif) throw new Error('GIF worker not initialized')
        gif.finish()
        const bytes = gif.bytes()
        if (bytes.length > MAX_BYTES) {
          gif = null
          throw new Error(`Encoded GIF exceeded the ${Math.round(MAX_BYTES / 1024 / 1024)} MB limit.`)
        }
        // Transfer the buffer directly — no doubling copy at finalization.
        post({ type: 'done', bytes }, [bytes.buffer])
        gif = null
        break
      }
    }
  } catch (err) {
    gif = null
    post({ type: 'error', message: err instanceof Error ? err.message : 'GIF encoding failed' })
  }
}
