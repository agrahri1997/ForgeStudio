/// <reference lib="webworker" />
/**
 * Watermark processing worker: keeps optical sparkle detection, temporal video
 * calibration, reverse alpha blending, and diffusion/patch inpainting off the UI thread.
 * Message schema validated on both ends (see worker-protocol.ts).
 */
import { inpaintRegions, type InpaintRegion, type RawImageData } from '@/engine/watermark/inpaint-core'
import { detectImageSparkle, calibrateVideoSparkle, removeWithAlphaMap, computeRingLumaStats } from '@/engine/watermark/star-alpha'
import { detectBoundedRoiWatermark } from '@/engine/watermark/bounded-roi'
import { inpaintMaskedRegion } from '@/engine/watermark/masked-inpaint'
import type { InpaintMethod } from '@/engine/watermark/types'
import type { WatermarkWorkerRequest, WatermarkWorkerResponse } from '@/engine/watermark/worker-protocol'

function mapPixelRegions(
  regions: { x: number; y: number; w: number; h: number; feather: number }[],
  width: number,
  height: number,
): InpaintRegion[] {
  return regions.map((r) => ({
    x: r.x * width,
    y: r.y * height,
    w: r.w * width,
    h: r.h * height,
    feather: r.feather * width,
  }))
}

self.onmessage = (ev: MessageEvent<WatermarkWorkerRequest>) => {
  const msg = ev.data
  const sw = self as unknown as Worker
  try {
    if (msg.type === 'inpaint') {
      const t0 = performance.now()
      const regions = mapPixelRegions(msg.regions, msg.width, msg.height)
      const image: RawImageData = { data: msg.pixels, width: msg.width, height: msg.height }
      inpaintRegions(image, regions, msg.method as InpaintMethod)
      const response: WatermarkWorkerResponse = {
        type: 'inpaint:done',
        id: msg.id,
        width: msg.width,
        height: msg.height,
        pixels: msg.pixels,
        elapsedMs: performance.now() - t0,
      }
      sw.postMessage(response, [msg.pixels.buffer])
      return
    }

    if (msg.type === 'detect-star') {
      const result = detectImageSparkle(
        { data: msg.pixels, width: msg.width, height: msg.height },
        msg.corner,
        msg.presetHint,
        msg.relaxedGuided,
      )
      const transfer: Transferable[] = result.mask ? [result.mask.alpha.buffer] : []
      const response: WatermarkWorkerResponse = { type: 'detect-star:done', id: msg.id, result }
      sw.postMessage(response, transfer)
      return
    }

    if (msg.type === 'detect-bounded-roi') {
      const result = detectBoundedRoiWatermark(
        { data: msg.pixels, width: msg.width, height: msg.height },
        msg.region,
        {
          markTypeHint: msg.markTypeHint,
          videoFrames: msg.extraFrames?.map((data) => ({ data, width: msg.width, height: msg.height })),
        },
      )
      const transfer: Transferable[] = []
      if (result.mask) transfer.push(result.mask.alpha.buffer)
      if (result.binaryMask) transfer.push(result.binaryMask.buffer)
      const response: WatermarkWorkerResponse = { type: 'detect-bounded-roi:done', id: msg.id, result }
      sw.postMessage(response, transfer)
      return
    }

    if (msg.type === 'calibrate-video-star') {
      const result = calibrateVideoSparkle({
        frames: msg.frames.map((data) => ({ data, width: msg.frameWidth, height: msg.frameHeight })),
        roiOffsetX: msg.roiOffsetX,
        roiOffsetY: msg.roiOffsetY,
        fullWidth: msg.fullWidth,
        fullHeight: msg.fullHeight,
        corner: msg.corner,
        presetHint: msg.presetHint,
      })
      const transfer: Transferable[] = result.mask ? [result.mask.alpha.buffer] : []
      const response: WatermarkWorkerResponse = { type: 'calibrate-video-star:done', id: msg.id, result }
      sw.postMessage(response, transfer)
      return
    }

    if (msg.type === 'clean-star') {
      const t0 = performance.now()
      const image: RawImageData = { data: msg.pixels, width: msg.width, height: msg.height }
      const ring = computeRingLumaStats(image, msg.mask, msg.strength)
      removeWithAlphaMap(image, msg.mask, msg.strength, msg.finish, {
        ringFloorLuma: ring.floorLuma,
        disableRimOnDark: ring.isDarkScene,
      })
      if (msg.extraRegions.length > 0) {
        inpaintRegions(image, mapPixelRegions(msg.extraRegions, msg.width, msg.height), msg.method)
      }
      const response: WatermarkWorkerResponse = {
        type: 'inpaint:done',
        id: msg.id,
        width: msg.width,
        height: msg.height,
        pixels: msg.pixels,
        elapsedMs: performance.now() - t0,
      }
      sw.postMessage(response, [msg.pixels.buffer])
      return
    }

    if (msg.type === 'clean-masked-roi') {
      const t0 = performance.now()
      const image: RawImageData = { data: msg.pixels, width: msg.width, height: msg.height }
      inpaintMaskedRegion(image, msg.roiX, msg.roiY, msg.roiW, msg.roiH, msg.binaryMask, msg.method)
      if (msg.extraRegions.length > 0) {
        inpaintRegions(image, mapPixelRegions(msg.extraRegions, msg.width, msg.height), msg.method)
      }
      const response: WatermarkWorkerResponse = {
        type: 'inpaint:done',
        id: msg.id,
        width: msg.width,
        height: msg.height,
        pixels: msg.pixels,
        elapsedMs: performance.now() - t0,
      }
      sw.postMessage(response, [msg.pixels.buffer])
      return
    }
  } catch (err) {
    const response: WatermarkWorkerResponse = {
      type: 'inpaint:error',
      id: msg.id,
      message: err instanceof Error ? err.message : 'Watermark worker processing failed',
    }
    sw.postMessage(response)
  }
}
