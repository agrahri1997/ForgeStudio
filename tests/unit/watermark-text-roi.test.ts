import { describe, expect, it } from 'vitest'
import { detectBoundedRoiWatermark } from '@/engine/watermark/bounded-roi'
import { inpaintMaskedRegion } from '@/engine/watermark/masked-inpaint'
import { detectImageSparkle, evalAstroidSupport } from '@/engine/watermark/star-alpha'
import { BUILTIN_MODEL_MANIFESTS } from '@/engine/models/registry'

function makeMultiToneRoofScene(W: number, H: number) {
  const data = new Uint8ClampedArray(W * H * 4)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      // Sharp vertical sky-to-dark-building boundary at x = W * 0.56 (mirrors Screenshot #2!)
      const isSky = x < W * 0.56
      const i = (y * W + x) * 4
      if (isSky) {
        data[i] = 48 + Math.round((y / H) * 18)
        data[i + 1] = 108 + Math.round((y / H) * 22)
        data[i + 2] = 185
      } else {
        data[i] = 36 + ((x + y) % 5)
        data[i + 1] = 40 + ((x + y) % 5)
        data[i + 2] = 52
      }
      data[i + 3] = 255
    }
  }
  return { width: W, height: H, data }
}

function stampSemiTransparentTextBar(
  src: { width: number; height: number; data: Uint8ClampedArray },
  x0: number,
  y0: number,
) {
  const out = new Uint8ClampedArray(src.data)
  // Draw crisp 3px-wide synthetic multi-letter wordmark strokes straddling sky + building edge
  const glyphOffsets = [0, 12, 24, 38, 52, 66, 80, 94, 108, 122]
  const alpha = 0.72
  for (let g = 0; g < glyphOffsets.length; g++) {
    const gx = x0 + glyphOffsets[g]!
    for (let y = y0; y < y0 + 22; y++) {
      for (let x = gx; x < gx + 3; x++) {
        if (x < 0 || x >= src.width || y < 0 || y >= src.height) continue
        const i = (y * src.width + x) * 4
        out[i] = Math.round(alpha * 255 + (1 - alpha) * out[i]!)
        out[i + 1] = Math.round(alpha * 255 + (1 - alpha) * out[i + 1]!)
        out[i + 2] = Math.round(alpha * 255 + (1 - alpha) * out[i + 2]!)
      }
    }
    // Crossbar
    const by = y0 + (g % 2 === 0 ? 10 : 18)
    for (let y = by; y < by + 3; y++) {
      for (let x = gx; x < gx + 9; x++) {
        if (x < 0 || x >= src.width || y < 0 || y >= src.height) continue
        const i = (y * src.width + x) * 4
        out[i] = Math.round(alpha * 255 + (1 - alpha) * out[i]!)
        out[i + 1] = Math.round(alpha * 255 + (1 - alpha) * out[i + 1]!)
        out[i + 2] = Math.round(alpha * 255 + (1 - alpha) * out[i + 2]!)
      }
    }
  }
  return { width: src.width, height: src.height, data: out }
}

function maeInBox(
  a: { width: number; height: number; data: Uint8ClampedArray },
  b: { width: number; height: number; data: Uint8ClampedArray },
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number {
  let sum = 0
  let cnt = 0
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * a.width + x) * 4
      sum +=
        Math.abs(a.data[i]! - b.data[i]!) +
        Math.abs(a.data[i + 1]! - b.data[i + 1]!) +
        Math.abs(a.data[i + 2]! - b.data[i + 2]!)
      cnt += 3
    }
  }
  return cnt > 0 ? sum / cnt : 0
}

describe('v2.1.0 text-overlay Top-Hat ROI, Criminisi inpainting & bokeh rejection', () => {
  it('isolates text strokes straddling a sharp sky-to-building edge and removes cleanly with 0 outside delta', () => {
    const W = 280
    const H = 140
    const clean = makeMultiToneRoofScene(W, H)
    const marked = stampSemiTransparentTextBar(clean, 86, 48)
    const box = { x: 0.25, y: 0.22, w: 0.56, h: 0.45 }

    const det = detectBoundedRoiWatermark(marked, box, { markTypeHint: 'auto' })
    expect(det.detected).toBe(true)
    expect(det.markKind).toBe('text-overlay')
    expect(det.binaryMask).toBeDefined()
    expect(det.coverageRatio).toBeLessThan(0.65)

    // Verify sky->building boundary OUTSIDE the text rows stays unmasked
    const mx0 = det.mask!.x
    const my0 = det.mask!.y
    const mw = det.mask!.w
    const roofX = Math.round(W * 0.56) - mx0
    const cleanRowY = 38 - my0
    if (cleanRowY >= 0 && roofX >= 0 && roofX < mw) {
      expect(det.binaryMask![cleanRowY * mw + roofX]).toBe(0)
    }

    const beforeMae = maeInBox(marked, clean, 80, 44, 224, 76)

    // 1. Criminisi isophote-priority exemplar ('patch')
    const patchWork = { width: W, height: H, data: new Uint8ClampedArray(marked.data) }
    const patchRes = inpaintMaskedRegion(
      patchWork,
      det.mask!.x,
      det.mask!.y,
      det.mask!.w,
      det.mask!.h,
      det.binaryMask!,
      'patch',
    )
    expect(patchRes.methodExecuted).toBe('masked-criminisi')
    const patchMae = maeInBox(patchWork, clean, 80, 44, 224, 76)
    expect(patchMae).toBeLessThan(beforeMae * 0.35)

    // Guarantee bit-for-bit 0 delta outside dilated mask
    let maxOutside = 0
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const lx = x - det.mask!.x
        const ly = y - det.mask!.y
        const inMask =
          lx >= 0 && lx < mw && ly >= 0 && ly < det.mask!.h && det.binaryMask![ly * mw + lx]! > 0
        if (inMask) continue
        const i = (y * W + x) * 4
        maxOutside = Math.max(
          maxOutside,
          Math.abs(patchWork.data[i]! - marked.data[i]!),
          Math.abs(patchWork.data[i + 1]! - marked.data[i + 1]!),
          Math.abs(patchWork.data[i + 2]! - marked.data[i + 2]!),
        )
      }
    }
    expect(maxOutside).toBe(0)

    // 2. Masked diffusion ('diffusion') is also deterministic and 0 outside delta
    const diff1 = { width: W, height: H, data: new Uint8ClampedArray(marked.data) }
    const diff2 = { width: W, height: H, data: new Uint8ClampedArray(marked.data) }
    inpaintMaskedRegion(diff1, det.mask!.x, det.mask!.y, det.mask!.w, det.mask!.h, det.binaryMask!, 'diffusion')
    inpaintMaskedRegion(diff2, det.mask!.x, det.mask!.y, det.mask!.w, det.mask!.h, det.binaryMask!, 'diffusion')
    expect(diff1.data).toEqual(diff2.data)
    expect(maeInBox(diff1, clean, 80, 44, 224, 76)).toBeLessThan(beforeMae * 0.45)
  })

  it('rejects circular street-light bokeh dots in Auto Detect while still locking real 4-point sparkles', () => {
    const W = 400
    const H = 300
    // Circular bright bokeh blob in bottom-left corner (simulates Screenshot #1 false lock)
    const bokeh = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) }
    const bcx = 56
    const bcy = H - 52
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const d = Math.hypot(x - bcx, y - bcy)
        const g = d < 18 ? Math.round(145 * Math.cos((d / 18) * (Math.PI / 2))) : 0
        const i = (y * W + x) * 4
        bokeh.data[i] = 35 + g
        bokeh.data[i + 1] = 38 + g
        bokeh.data[i + 2] = 48 + g
        bokeh.data[i + 3] = 255
      }
    }
    const bokehDet = detectImageSparkle(bokeh, 'auto')
    expect(bokehDet.detected).toBe(false)

    // Real 4-pointed astroid sparkle in bottom-right corner
    const star = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) }
    const scx = W - 48
    const scy = H - 48
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const sup = evalAstroidSupport(x - scx, y - scy, 18)
        const a = sup * 0.62
        const i = (y * W + x) * 4
        star.data[i] = Math.round(a * 255 + (1 - a) * 58)
        star.data[i + 1] = Math.round(a * 255 + (1 - a) * 72)
        star.data[i + 2] = Math.round(a * 255 + (1 - a) * 90)
        star.data[i + 3] = 255
      }
    }
    const starDet = detectImageSparkle(star, 'auto')
    expect(starDet.detected).toBe(true)
    expect(starDet.mask?.corner).toBe('bottom-right')
    expect(starDet.mask?.confidence).toBeGreaterThanOrEqual(0.75)
  })

  it('pins verified commit-exact MI-GAN ONNX MIT manifest with zero bundled weight bytes', () => {
    const migan = BUILTIN_MODEL_MANIFESTS.find((m) => m.id === 'migan-inpaint-v2-onnx')
    expect(migan).toBeDefined()
    expect(migan?.task).toBe('image-inpaint')
    expect(migan?.license).toBe('MIT')
    expect(migan?.revision).toBe('9c2a4615bb12ab02b90f13cd5ea2db14bf5bc9d2')
    expect(migan?.byteSize).toBe(28_079_181)
    expect(migan?.sha256).toBe('6f1f3530a1a2324b19752018ce756088b07973cda8d7d890034ace5c8a48c40b')
  })
})

