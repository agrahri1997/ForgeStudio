/// <reference lib="webworker" />
/**
 * Watermark inpainting worker: keeps heavy pixel math off the UI thread.
 * Message schema validated on both ends (see worker-protocol.ts).
 */
import { inpaintRegions, type InpaintRegion, type RawImageData } from '@/engine/watermark/inpaint-core'
import type { InpaintMethod } from '@/engine/watermark/types'
import type { InpaintRequest, InpaintResponse } from '@/engine/watermark/worker-protocol'

self.onmessage = (ev: MessageEvent<InpaintRequest>) => {
  const msg = ev.data
  if (msg.type !== 'inpaint') return
  try {
    const t0 = performance.now()
    const regions: InpaintRegion[] = msg.regions.map((r) => ({
      x: r.x * msg.width,
      y: r.y * msg.height,
      w: r.w * msg.width,
      h: r.h * msg.height,
      feather: r.feather * msg.width,
    }))
    const image: RawImageData = { data: msg.pixels, width: msg.width, height: msg.height }
    inpaintRegions(image, regions, msg.method as InpaintMethod)
    const response: InpaintResponse = {
      type: 'inpaint:done',
      id: msg.id,
      width: msg.width,
      height: msg.height,
      pixels: msg.pixels,
      elapsedMs: performance.now() - t0,
    }
    const sw = self as unknown as Worker
    sw.postMessage(response, [msg.pixels.buffer])
  } catch (err) {
    const response: InpaintResponse = {
      type: 'inpaint:error',
      id: msg.id,
      message: err instanceof Error ? err.message : 'Inpainting failed',
    }
    ;(self as unknown as Worker).postMessage(response)
  }
}
