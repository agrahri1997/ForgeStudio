/** Typed worker protocol for the watermark inpainting worker. */
import type { InpaintMethod } from './types'

export interface InpaintRequest {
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

export type InpaintResponse =
  | {
      type: 'inpaint:done'
      id: string
      width: number
      height: number
      pixels: Uint8ClampedArray
      elapsedMs: number
    }
  | { type: 'inpaint:error'; id: string; message: string }
