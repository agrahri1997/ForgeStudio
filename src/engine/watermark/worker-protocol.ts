/** Typed worker protocol for watermark detection, calibration, and cleanup. */
import type { InpaintMethod } from './types'
import type { StarAlphaMask, SparkleDetectionResult, StarFinishMode } from './star-alpha'

export type WatermarkWorkerRequest =
  | {
      type: 'inpaint'
      id: string
      width: number
      height: number
      /** RGBA pixel data, transferred (zero-copy) to the worker. */
      pixels: Uint8ClampedArray
      /** Normalized regions (0..1). */
      regions: { x: number; y: number; w: number; h: number; feather: number }[]
      method: InpaintMethod
    }
  | {
      type: 'detect-star'
      id: string
      width: number
      height: number
      pixels: Uint8ClampedArray
      corner?: 'bottom-right' | 'bottom-left' | 'auto'
    }
  | {
      type: 'calibrate-video-star'
      id: string
      fullWidth: number
      fullHeight: number
      roiOffsetX: number
      roiOffsetY: number
      frameWidth: number
      frameHeight: number
      frames: Uint8ClampedArray[]
    }
  | {
      type: 'clean-star'
      id: string
      width: number
      height: number
      pixels: Uint8ClampedArray
      mask: StarAlphaMask
      strength: number
      finish?: StarFinishMode
      extraRegions: { x: number; y: number; w: number; h: number; feather: number }[]
      method: InpaintMethod
    }

export type WatermarkWorkerResponse =
  | {
      type: 'inpaint:done'
      id: string
      width: number
      height: number
      pixels: Uint8ClampedArray
      elapsedMs: number
    }
  | {
      type: 'detect-star:done'
      id: string
      result: SparkleDetectionResult
    }
  | {
      type: 'calibrate-video-star:done'
      id: string
      result: SparkleDetectionResult
    }
  | { type: 'inpaint:error'; id: string; message: string }

/** Legacy aliases kept for strict backward compatibility. */
export type InpaintRequest = WatermarkWorkerRequest
export type InpaintResponse = WatermarkWorkerResponse
