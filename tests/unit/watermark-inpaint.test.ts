/**
 * Watermark inpainting engine tests — determinism, boundary preservation,
 * feather behavior, confidence heuristics. Pure pixel math, no DOM.
 */
import { describe, it, expect } from 'vitest'
import { inpaintRegions, estimateConfidence, applyInpaintToRegion, type RawImageData } from '@/engine/watermark/inpaint-core'
import { REGION_PRESETS, regionFromPreset, manualRegion } from '@/engine/watermark/regions'

/** A smooth vertical gradient image with a bright square mark in the middle. */
function markedImage(w = 64, h = 64): RawImageData {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      data[i] = 40 + y // smooth gradient R
      data[i + 1] = 60 + y
      data[i + 2] = 90 + y
      data[i + 3] = 255
    }
  }
  // bright mark: 20x20 centered
  for (let y = h / 2 - 10; y < h / 2 + 10; y++) {
    for (let x = w / 2 - 10; x < w / 2 + 10; x++) {
      const i = (y * w + x) * 4
      data[i] = 250
      data[i + 1] = 250
      data[i + 2] = 250
    }
  }
  return { data, width: w, height: h }
}

describe('inpaintRegions', () => {
  it('replaces the marked pixels with content close to the surrounding gradient', () => {
    const img = markedImage()
    inpaintRegions(img, [{ x: 20, y: 20, w: 24, h: 24, feather: 1 }], 'diffusion')
    // Center pixel should now be near the gradient value (~40+32=72 for R), not 250
    const center = (32 * 64 + 32) * 4
    expect(Math.abs(img.data[center]! - 250)).toBeGreaterThan(60) // clearly not the mark anymore
  })

  it('is deterministic: identical input produces identical output', () => {
    const a = markedImage()
    const b = markedImage()
    inpaintRegions(a, [{ x: 20, y: 20, w: 24, h: 24, feather: 2 }], 'patch')
    inpaintRegions(b, [{ x: 20, y: 20, w: 24, h: 24, feather: 2 }], 'patch')
    expect(Buffer.from(a.data).equals(Buffer.from(b.data))).toBe(true)
  })

  it('keeps pixels outside the region untouched', () => {
    const img = markedImage()
    const before = new Uint8ClampedArray(img.data)
    inpaintRegions(img, [{ x: 20, y: 20, w: 24, h: 24, feather: 0 }], 'diffusion')
    // Far corner must be identical
    const corner = (2 * 64 + 2) * 4
    expect(img.data[corner]).toBe(before[corner])
    expect(img.data[corner + 1]).toBe(before[corner + 1])
    expect(img.data[corner + 2]).toBe(before[corner + 2])
  })

  it('handles multiple regions in one pass', () => {
    const img = markedImage(64, 64)
    inpaintRegions(
      img,
      [
        { x: 4, y: 4, w: 8, h: 8, feather: 1 },
        { x: 50, y: 50, w: 8, h: 8, feather: 1 },
      ],
      'diffusion',
    )
    const p1 = (8 * 64 + 8) * 4
    const p2 = (54 * 64 + 54) * 4
    expect(img.data[p1]!).toBeLessThan(200)
    expect(img.data[p2]!).toBeLessThan(200)
  })

  it('does not crash on edge-adjacent regions (clamping)', () => {
    const img = markedImage()
    expect(() => inpaintRegions(img, [{ x: 60, y: 60, w: 30, h: 30, feather: 2 }], 'diffusion')).not.toThrow()
  })

  it('produces measurably different pixels for patch match vs diffusion on textured patterns', () => {
    const w = 64
    const h = 64
    const makeTextured = (): RawImageData => {
      const data = new Uint8ClampedArray(w * h * 4)
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4
          const stripe = ((x + y) % 6 < 3 ? 35 : -35) + ((x * 7) % 19)
          data[i] = Math.max(0, Math.min(255, 80 + y + stripe))
          data[i + 1] = Math.max(0, Math.min(255, 110 + (x >> 1) - stripe))
          data[i + 2] = Math.max(0, Math.min(255, 140 + ((x + y) >> 1)))
          data[i + 3] = 255
        }
      }
      for (let y = 24; y < 40; y++) {
        for (let x = 24; x < 40; x++) {
          const i = (y * w + x) * 4
          data[i] = 250
          data[i + 1] = 250
          data[i + 2] = 250
        }
      }
      return { data, width: w, height: h }
    }

    const diffImg = makeTextured()
    const patchImg = makeTextured()
    const region = [{ x: 22, y: 22, w: 20, h: 20, feather: 1 }]
    inpaintRegions(diffImg, region, 'diffusion')
    inpaintRegions(patchImg, region, 'patch')

    let sumAbsDiff = 0
    for (let y = 22; y < 42; y++) {
      for (let x = 22; x < 42; x++) {
        const i = (y * w + x) * 4
        sumAbsDiff +=
          Math.abs(diffImg.data[i]! - patchImg.data[i]!) +
          Math.abs(diffImg.data[i + 1]! - patchImg.data[i + 1]!) +
          Math.abs(diffImg.data[i + 2]! - patchImg.data[i + 2]!)
      }
    }
    expect(sumAbsDiff).toBeGreaterThan(200)
  })
})

describe('estimateConfidence', () => {
  it('rates smooth backgrounds high and busy content low', () => {
    // Smooth gradient without mark
    const smooth: RawImageData = { data: new Uint8ClampedArray(64 * 64 * 4), width: 64, height: 64 }
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const i = (y * 64 + x) * 4
        smooth.data[i] = 100 + y
        smooth.data[i + 1] = 120 + y
        smooth.data[i + 2] = 150
        smooth.data[i + 3] = 255
      }
    }
    const a = estimateConfidence(smooth, { x: 24, y: 24, w: 16, h: 16 })
    expect(a.confidence).toBeGreaterThanOrEqual(0.65)

    // Busy noise
    const noisy: RawImageData = { data: new Uint8ClampedArray(64 * 64 * 4), width: 64, height: 64 }
    let seed = 42
    const rand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      return (seed >> 16) & 0xff
    }
    for (let i = 0; i < noisy.data.length; i += 4) {
      noisy.data[i] = rand()
      noisy.data[i + 1] = rand()
      noisy.data[i + 2] = rand()
      noisy.data[i + 3] = 255
    }
    const b = estimateConfidence(noisy, { x: 24, y: 24, w: 16, h: 16 })
    expect(b.confidence).toBeLessThanOrEqual(0.5)
  })
})

describe('applyInpaintToRegion (canvas-context path)', () => {
  it('runs against a stub 2D context and reports timing-free completion', () => {
    // Minimal ImageData-like stub exercising the ctx integration contract.
    const w = 32
    const h = 32
    const data = new Uint8ClampedArray(w * h * 4)
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 128
      data[i + 1] = 128
      data[i + 2] = 128
      data[i + 3] = 255
    }
    const gets: unknown[] = []
    const puts: unknown[] = []
    const ctx = {
      canvas: { width: w, height: h },
      getImageData: (x: number, y: number, cw: number, ch: number) => {
        const img = { data: new Uint8ClampedArray(cw * ch * 4), width: cw, height: ch, x, y }
        gets.push(img)
        return img
      },
      putImageData: (img: unknown, x: number, y: number) => {
        puts.push({ img, x, y })
      },
    } as unknown as CanvasRenderingContext2D
    expect(() => applyInpaintToRegion(ctx, 8, 8, 16, 16, 2, 'diffusion')).not.toThrow()
    expect(puts.length).toBe(1)
    // Verifies 8px padded context extraction around (8,8,16,16) in a 32x32 canvas -> getImageData at (0,0,32,32)
    expect((gets[0] as { x: number; y: number; width: number; height: number })).toMatchObject({
      x: 0,
      y: 0,
      width: 32,
      height: 32,
    })
  })
})

describe('region presets', () => {
  it('presets are normalized 0..1 with sane feather', () => {
    for (const p of REGION_PRESETS) {
      const r = regionFromPreset(p)
      expect(r.x).toBeGreaterThanOrEqual(0)
      expect(r.y).toBeGreaterThanOrEqual(0)
      expect(r.x + r.w).toBeLessThanOrEqual(1)
      expect(r.y + r.h).toBeLessThanOrEqual(1)
      expect(r.feather).toBeGreaterThan(0)
      expect(r.feather).toBeLessThanOrEqual(0.05)
      expect(r.id).toMatch(/^wm_/)
    }
  })

  it('manualRegion starts centered and inside bounds', () => {
    const r = manualRegion()
    expect(r.x + r.w).toBeLessThanOrEqual(1)
    expect(r.y + r.h).toBeLessThanOrEqual(1)
    expect(r.preset).toBe('manual')
  })

  it('covers the three documented preset ids', () => {
    expect(REGION_PRESETS.map((p) => p.id).sort()).toEqual(['bottom-left', 'gemini-image', 'gemini-video'])
  })
})
