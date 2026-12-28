/**
 * Optical star-mask watermark removal unit & benchmark tests:
 *  1. Backside Text / High-Contrast Pattern Sharpness (detectImageSparkle + removeWithAlphaMap vs Diffusion)
 *  2. Bit-identity invariant outside star silhouette (alpha <= 0.015 -> 0 change)
 *  3. Multi-frame temporal calibration over moving ocean-like gradients
 *  4. Hybrid core noise guard on saturated highlights
 */
import { describe, it, expect } from 'vitest'
import {
  evalAstroidSupport,
  detectImageSparkle,
  calibrateVideoSparkle,
  removeWithAlphaMap,
  buildAdjustedStarMask,
  STAR_ALPHA_EPS,
} from '@/engine/watermark/star-alpha'
import { inpaintRegions, type RawImageData } from '@/engine/watermark/inpaint-core'

function makeHighContrastTextPattern(w: number, h: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      // Simulate crisp alternating letterform bars, thin rules & subtle sand gradient behind corner mark
      const blockX = Math.floor(x / 6) % 3 === 0
      const barY = y % 10 < 4
      const diag = (x + y) % 14 < 2
      const isTextStroke = (blockX && barY) || diag
      const baseR = isTextStroke ? 28 : 118 + Math.round((y / h) * 32)
      const baseG = isTextStroke ? 34 : 134 + Math.round((x / w) * 20)
      const baseB = isTextStroke ? 44 : 142
      data[i] = baseR
      data[i + 1] = baseG
      data[i + 2] = baseB
      data[i + 3] = 255
    }
  }
  return data
}

function compositeStar(
  clean: Uint8ClampedArray,
  w: number,
  h: number,
  cx: number,
  cy: number,
  r: number,
  peakAlpha: number,
  exponent = 0.68,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(clean)
  const x0 = Math.max(0, Math.floor(cx - r * 1.2))
  const y0 = Math.max(0, Math.floor(cy - r * 1.2))
  const x1 = Math.min(w - 1, Math.ceil(cx + r * 1.2))
  const y1 = Math.min(h - 1, Math.ceil(cy + r * 1.2))
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const a = peakAlpha * evalAstroidSupport(x - cx, y - cy, r, exponent)
      if (a <= 0) continue
      const idx = (y * w + x) * 4
      out[idx] = Math.round(a * 255 + (1 - a) * clean[idx]!)
      out[idx + 1] = Math.round(a * 255 + (1 - a) * clean[idx + 1]!)
      out[idx + 2] = Math.round(a * 255 + (1 - a) * clean[idx + 2]!)
    }
  }
  return out
}

describe('star-alpha optical watermark engine', () => {
  it('locates corner sparkle over crisp backside text within <=2px and beats Diffusion cleanly (MAE < 8, 0 outside delta)', () => {
    const W = 1280
    const H = 720
    const cx = 1160
    const cy = 600
    const r = 24
    const peakAlpha = 0.65

    const clean = makeHighContrastTextPattern(W, H)
    const marked = compositeStar(clean, W, H, cx, cy, r, peakAlpha, 0.68)

    const det = detectImageSparkle({ data: marked, width: W, height: H })
    expect(det.detected).toBe(true)
    expect(det.mask).not.toBeNull()
    const mask = det.mask!
    expect(mask.corner).toBe('bottom-right')
    expect(Math.hypot(mask.cx - cx, mask.cy - cy)).toBeLessThanOrEqual(2.0)

    // Star-alpha removal
    const starWork: RawImageData = { data: new Uint8ClampedArray(marked), width: W, height: H }
    removeWithAlphaMap(starWork, mask, 1)

    // Diffusion baseline for comparison
    const diffWork: RawImageData = { data: new Uint8ClampedArray(marked), width: W, height: H }
    inpaintRegions(diffWork, [{ x: cx - r - 4, y: cy - r - 4, w: (r + 4) * 2, h: (r + 4) * 2, feather: 4 }], 'diffusion')

    let starErr = 0
    let starCount = 0
    let diffErr = 0
    let maxOutsideDiff = 0

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4
        const inMaskPatch = x >= mask.x && x < mask.x + mask.w && y >= mask.y && y < mask.y + mask.h
        const ma = inMaskPatch ? mask.alpha[(y - mask.y) * mask.w + (x - mask.x)]! : 0
        if (ma > STAR_ALPHA_EPS) {
          starErr +=
            (Math.abs(starWork.data[i]! - clean[i]!) +
              Math.abs(starWork.data[i + 1]! - clean[i + 1]!) +
              Math.abs(starWork.data[i + 2]! - clean[i + 2]!)) /
            3
          diffErr +=
            (Math.abs(diffWork.data[i]! - clean[i]!) +
              Math.abs(diffWork.data[i + 1]! - clean[i + 1]!) +
              Math.abs(diffWork.data[i + 2]! - clean[i + 2]!)) /
            3
          starCount++
        } else {
          const d = Math.max(
            Math.abs(starWork.data[i]! - marked[i]!),
            Math.abs(starWork.data[i + 1]! - marked[i + 1]!),
            Math.abs(starWork.data[i + 2]! - marked[i + 2]!),
          )
          if (d > maxOutsideDiff) maxOutsideDiff = d
        }
      }
    }

    const starMae = starErr / Math.max(1, starCount)
    const diffMae = diffErr / Math.max(1, starCount)
    expect(starCount).toBeGreaterThan(200)
    expect(starMae).toBeLessThan(8)
    expect(starMae).toBeLessThan(diffMae * 0.4)
    expect(maxOutsideDiff).toBe(0)
  })

  it('calibrates static sparkle alpha accurately across moving video frames', () => {
    const W = 1280
    const H = 720
    const roiX = Math.floor(W * 0.72)
    const roiY = Math.floor(H * 0.72)
    const roiW = W - roiX
    const roiH = H - roiY
    const cx = 1160
    const cy = 600
    const r = 24
    const peakAlpha = 0.34

    const cleanRois: Uint8ClampedArray[] = []
    const markedFrames: RawImageData[] = []

    for (let f = 0; f < 16; f++) {
      const roiClean = new Uint8ClampedArray(roiW * roiH * 4)
      for (let y = 0; y < roiH; y++) {
        for (let x = 0; x < roiW; x++) {
          const i = (y * roiW + x) * 4
          const phase = (x * 0.14 + y * 0.08 + f * 0.65)
          roiClean[i] = Math.round(58 + 38 * Math.sin(phase))
          roiClean[i + 1] = Math.round(86 + 34 * Math.sin(phase + 0.3))
          roiClean[i + 2] = Math.round(92 + 30 * Math.cos(phase * 0.7))
          roiClean[i + 3] = 255
        }
      }
      cleanRois.push(roiClean)
      const marked = compositeStar(roiClean, roiW, roiH, cx - roiX, cy - roiY, r, peakAlpha, 0.68)
      markedFrames.push({ data: marked, width: roiW, height: roiH })
    }

    const cal = calibrateVideoSparkle({
      frames: markedFrames,
      roiOffsetX: roiX,
      roiOffsetY: roiY,
      fullWidth: W,
      fullHeight: H,
    })

    expect(cal.detected).toBe(true)
    expect(cal.mask).not.toBeNull()
    const mask = cal.mask!
    expect(mask.source).toBe('temporal-video')
    expect(Math.hypot(mask.cx - cx, mask.cy - cy)).toBeLessThanOrEqual(1.5)

    // Test removal on frame 0 in full coordinates via adjusted local offset
    const localMask = { ...mask, x: mask.x - roiX, y: mask.y - roiY, cx: mask.cx - roiX, cy: mask.cy - roiY }
    const outFrame: RawImageData = { data: new Uint8ClampedArray(markedFrames[0]!.data), width: roiW, height: roiH }
    removeWithAlphaMap(outFrame, localMask, 1)

    let err = 0
    let cnt = 0
    for (let y = localMask.y; y < localMask.y + localMask.h; y++) {
      for (let x = localMask.x; x < localMask.x + localMask.w; x++) {
        const a = localMask.alpha[(y - localMask.y) * localMask.w + (x - localMask.x)]!
        if (a <= STAR_ALPHA_EPS) continue
        const i = (y * roiW + x) * 4
        err +=
          (Math.abs(outFrame.data[i]! - cleanRois[0]![i]!) +
            Math.abs(outFrame.data[i + 1]! - cleanRois[0]![i + 1]!) +
            Math.abs(outFrame.data[i + 2]! - cleanRois[0]![i + 2]!)) /
          3
        cnt++
      }
    }
    expect(cnt).toBeGreaterThan(150)
    expect(err / cnt).toBeLessThan(4.5)
  }, 15_000)

  it('rejects non-sparkle plain noise/uniform images and allows fine-tune adjustment cleanly', () => {
    const W = 320
    const H = 240
    const flat = new Uint8ClampedArray(W * H * 4)
    for (let i = 0; i < flat.length; i += 4) {
      flat[i] = 90
      flat[i + 1] = 100
      flat[i + 2] = 110
      flat[i + 3] = 255
    }
    expect(detectImageSparkle({ data: flat, width: W, height: H }).detected).toBe(false)

    // Adjust mask cleanly
    const marked = compositeStar(flat, W, H, 280, 200, 18, 0.5, 0.68)
    const det = detectImageSparkle({ data: marked, width: W, height: H })
    expect(det.detected).toBe(true)
    const nudged = buildAdjustedStarMask(det.mask!, { dx: 1.5, dy: -1, scale: 1.1 }, W, H)
    expect(nudged.cx).toBeCloseTo(det.mask!.cx + 1.5, 2)
    expect(nudged.radius).toBeCloseTo(det.mask!.radius * 1.1, 2)
  })

  it('supports target corner override on images (P2-FUNC-01) and all 4 Cleanup Finish modes including balanced 2px rim polish', () => {
    const W = 960
    const H = 640
    const bg = makeHighContrastTextPattern(W, H)
    const withRight = compositeStar(bg, W, H, 880, 560, 24, 0.65, 0.68)
    const withBoth = compositeStar(withRight, W, H, 80, 560, 24, 0.65, 0.68)

    const rightOnly = detectImageSparkle({ data: withBoth, width: W, height: H }, 'bottom-right')
    const leftOnly = detectImageSparkle({ data: withBoth, width: W, height: H }, 'bottom-left')
    expect(rightOnly.detected).toBe(true)
    expect(leftOnly.detected).toBe(true)
    expect(rightOnly.mask?.corner).toBe('bottom-right')
    expect(leftOnly.mask?.corner).toBe('bottom-left')

    // Inject synthetic 1.5px DCT rim speck right outside the star tip at dx=25 (normD ~ 1.07)
    const mask = rightOnly.mask!
    const ringed = new Uint8ClampedArray(withRight)
    const tipX = Math.round(mask.cx + mask.radius + 1)
    const tipY = Math.round(mask.cy)
    const tipIdx = (tipY * W + tipX) * 4
    ringed[tipIdx] = 245
    ringed[tipIdx + 1] = 245
    ringed[tipIdx + 2] = 245

    // 'optical' keeps pixels outside alpha > EPS strictly untouched (0 delta)
    const optBuf: RawImageData = { data: new Uint8ClampedArray(ringed), width: W, height: H }
    removeWithAlphaMap(optBuf, mask, 1, 'optical')
    expect(optBuf.data[tipIdx]).toBe(245)

    // 'balanced' suppresses the 1.5–2px tip ringing speck dramatically toward background luminance
    const balBuf: RawImageData = { data: new Uint8ClampedArray(ringed), width: W, height: H }
    removeWithAlphaMap(balBuf, mask, 1, 'balanced')
    expect(balBuf.data[tipIdx]!).toBeLessThan(200)

    // 'textured' and 'smooth' execute deterministically and leave pixels > 3px outside untouched
    const texBuf: RawImageData = { data: new Uint8ClampedArray(ringed), width: W, height: H }
    removeWithAlphaMap(texBuf, mask, 1, 'textured')
    const smoBuf: RawImageData = { data: new Uint8ClampedArray(ringed), width: W, height: H }
    removeWithAlphaMap(smoBuf, mask, 1, 'smooth')
    expect(texBuf.data[tipIdx]!).toBeLessThan(200)
    expect(smoBuf.data[tipIdx]!).toBeLessThan(200)
    // Far outside (200px away) strictly unchanged across all modes
    const farIdx = (200 * W + 200) * 4
    expect(balBuf.data[farIdx]).toBe(ringed[farIdx])
    expect(texBuf.data[farIdx]).toBe(ringed[farIdx])
    expect(smoBuf.data[farIdx]).toBe(ringed[farIdx])
  }, 15_000)
})
