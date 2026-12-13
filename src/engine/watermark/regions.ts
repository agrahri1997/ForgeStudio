/**
 * Visible-mark region presets for the authorized Watermark Studio.
 *
 * IMPORTANT — PROVENANCE: these regions are approximate starting points
 * derived from publicly observable watermark placement (corner sparkle marks).
 * They are NOT copied calibrated masks from any third-party project, and they
 * are always user-adjustable. Detection is confirmed by the user, not claimed
 * automatically.
 */
import { uid } from '@/shared/utils'
import type { WatermarkRegion } from '@/engine/projects/schema'

export interface RegionPreset {
  id: 'gemini-image' | 'gemini-video' | 'bottom-left'
  label: string
  description: string
  /** Normalized rect (0..1) — a starting point the user verifies/adjusts. */
  rect: { x: number; y: number; w: number; h: number }
  feather: number
}

export const REGION_PRESETS: RegionPreset[] = [
  {
    id: 'gemini-image',
    label: 'Gemini image mark (bottom-right)',
    description: 'Typical sparkle mark placement on Gemini/Imagen generated images. Adjust to fully cover the mark.',
    rect: { x: 0.89, y: 0.87, w: 0.09, h: 0.09 },
    feather: 0.006,
  },
  {
    id: 'gemini-video',
    label: 'Veo / Flow video mark (bottom-right)',
    description: 'Typical sparkle mark placement on Veo and Google Flow videos. Adjust to fully cover the mark.',
    rect: { x: 0.86, y: 0.87, w: 0.11, h: 0.10 },
    feather: 0.006,
  },
  {
    id: 'bottom-left',
    label: 'Bottom-left mark',
    description: 'Corner mark placement in the bottom-left corner. Adjust to fully cover the mark.',
    rect: { x: 0.02, y: 0.87, w: 0.09, h: 0.09 },
    feather: 0.006,
  },
]

export function regionFromPreset(preset: RegionPreset): WatermarkRegion {
  return {
    id: uid('wm'),
    x: preset.rect.x,
    y: preset.rect.y,
    w: preset.rect.w,
    h: preset.rect.h,
    feather: preset.feather,
    preset: preset.id,
  }
}

export function manualRegion(): WatermarkRegion {
  return {
    id: uid('wm'),
    x: 0.35,
    y: 0.35,
    w: 0.3,
    h: 0.3,
    feather: 0.006,
    preset: 'manual',
  }
}
