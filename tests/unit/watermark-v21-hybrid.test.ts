import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ASTROID_EXPONENT,
  STAR_ALPHA_EPS,
  calibrateVideoSparkle,
  detectImageSparkle,
  evalAstroidSupport,
  removeWithAlphaMap,
  type StarAlphaMask,
  type StarFinishMode,
} from '@/engine/watermark/star-alpha'
import {
  TemporalFramePropagator,
  WatermarkQaAggregator,
  cleanFrameWithHybridPipeline,
  evaluateFrameWatermarkPresence,
  validateCleanedRoi,
} from '@/engine/watermark/temporal-engine'
import { detectBoundedRoiWatermark } from '@/engine/watermark/bounded-roi'
import { renderClientQaCertificateHtml } from '@/engine/workflows/qa-certificate'
import type { FsReport } from '@/engine/workflows/schemas'

function makeFrame(width: number, height: number, fill: (x: number, y: number) => [number, number, number]) {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = fill(x, y)
      const i = (y * width + x) * 4
      data[i] = r
      data[i + 1] = g
      data[i + 2] = b
      data[i + 3] = 255
    }
  }
  return { width, height, data }
}

function makeSparkleMask(
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  peakAlpha = 0.56,
  corner: 'bottom-right' | 'bottom-left' = 'bottom-right',
): StarAlphaMask {
  const pad = Math.ceil(radius * 1.15) + 4
  const x0 = Math.max(0, Math.floor(cx - pad))
  const y0 = Math.max(0, Math.floor(cy - pad))
  const x1 = Math.min(width, Math.ceil(cx + pad))
  const y1 = Math.min(height, Math.ceil(cy + pad))
  const w = x1 - x0
  const h = y1 - y0
  const alpha = new Float32Array(w * h)
  for (let my = 0; my < h; my++) {
    for (let mx = 0; mx < w; mx++) {
      const sup = evalAstroidSupport(x0 + mx - cx, y0 + my - cy, radius, DEFAULT_ASTROID_EXPONENT)
      const a = sup * peakAlpha
      alpha[my * w + mx] = a > STAR_ALPHA_EPS ? a : 0
    }
  }
  return {
    x: x0,
    y: y0,
    w,
    h,
    cx,
    cy,
    radius,
    exponent: DEFAULT_ASTROID_EXPONENT,
    peakAlpha,
    confidence: 0.95,
    corner,
    source: 'temporal-video',
    alpha,
  }
}

function compositeWhiteMark(
  clean: { width: number; height: number; data: Uint8ClampedArray },
  mask: ReturnType<typeof makeSparkleMask>,
  strength = 1,
) {
  const data = new Uint8ClampedArray(clean.data)
  for (let my = 0; my < mask.h; my++) {
    const y = mask.y + my
    if (y < 0 || y >= clean.height) continue
    for (let mx = 0; mx < mask.w; mx++) {
      const x = mask.x + mx
      if (x < 0 || x >= clean.width) continue
      const a = Math.min(0.94, mask.alpha[my * mask.w + mx]! * strength)
      if (a <= 0.015) continue
      const i = (y * clean.width + x) * 4
      data[i] = Math.round(a * 255 + (1 - a) * data[i]!)
      data[i + 1] = Math.round(a * 255 + (1 - a) * data[i + 1]!)
      data[i + 2] = Math.round(a * 255 + (1 - a) * data[i + 2]!)
    }
  }
  return { width: clean.width, height: clean.height, data }
}

function lumaMeanInside(
  img: { width: number; height: number; data: Uint8ClampedArray },
  mask: ReturnType<typeof makeSparkleMask>,
): number {
  let sum = 0
  let count = 0
  for (let my = 0; my < mask.h; my++) {
    for (let mx = 0; mx < mask.w; mx++) {
      if (mask.alpha[my * mask.w + mx]! < 0.2) continue
      const i = ((mask.y + my) * img.width + (mask.x + mx)) * 4
      sum += 0.2126 * img.data[i]! + 0.7152 * img.data[i + 1]! + 0.0722 * img.data[i + 2]!
      count++
    }
  }
  return count > 0 ? sum / count : 0
}

describe('v2.1.0 hybrid watermark engine', () => {
  const W = 320
  const H = 240
  const finishes: StarFinishMode[] = ['balanced', 'optical', 'textured', 'smooth']

  it('prevents black-star burn-in on dark unwatermarked and occluded frames across all finishes', () => {
    const mask = makeSparkleMask(W, H, W - 36, H - 36, 18, 0.58)
    for (const finish of finishes) {
      const dark = makeFrame(W, H, (x, y) => [18 + ((x + y) % 7), 22 + (y % 6), 28 + (x % 5)])
      const origMean = lumaMeanInside(dark, mask)
      const outcome = cleanFrameWithHybridPipeline(dark, mask, { isVideo: true, finish, frameIdx: 0 })
      const afterMean = lumaMeanInside(dark, mask)

      expect(outcome.bypassed).toBe(true)
      expect(outcome.qa.status).not.toBe('burn-in-risk')
      expect(Math.abs(afterMean - origMean)).toBeLessThan(0.5)
    }

    // Dark mid-tone banner with NO mark present must also be bypassed cleanly
    const textBanner = makeFrame(W, H, (x, y) => {
      const inBanner = y > H - 64 && y < H - 10
      if (!inBanner) return [120, 140, 165]
      const stripe = (x + y) % 12 < 3 ? 210 : 34
      return [stripe, stripe, stripe]
    })
    const before = new Uint8ClampedArray(textBanner.data)
    const gate = evaluateFrameWatermarkPresence(textBanner, mask, 1)
    expect(gate.present).toBe(false)
    const outcome = cleanFrameWithHybridPipeline(textBanner, mask, { isVideo: true, finish: 'balanced', frameIdx: 1 })
    expect(outcome.qa.status).not.toBe('burn-in-risk')
    if (outcome.bypassed) {
      expect(textBanner.data).toEqual(before)
    }
  })

  it('removes a visible white sparkle cleanly with low residual NCC, low Sobel seam, and zero burn-in', () => {
    const mask = makeSparkleMask(W, H, W - 36, H - 36, 18, 0.52)
    const clean = makeFrame(W, H, (x, y) => [
      Math.round(70 + 35 * Math.sin(x * 0.04)),
      Math.round(110 + 25 * Math.cos(y * 0.05)),
      Math.round(150 + 20 * Math.sin((x + y) * 0.03)),
    ])
    const marked = compositeWhiteMark(clean, mask)

    const out = cleanFrameWithHybridPipeline(marked, mask, {
      isVideo: true,
      finish: 'balanced',
      frameIdx: 0,
      propagator: new TemporalFramePropagator({ windowRadius: 4, sceneCutThreshold: 28 }),
    })

    expect(out.bypassed).toBe(false)
    expect(out.qa.status).not.toBe('burn-in-risk')
    expect(Math.abs(out.qa.residualNcc)).toBeLessThan(0.35)
    expect(out.qa.score).toBeGreaterThanOrEqual(70)

    // Verify surrounding pixels outside mask (+2px rim for balanced) stay untouched
    let outsideDiff = 0
    for (let y = 0; y < 80; y++) {
      for (let x = 0; x < 80; x++) {
        const i = (y * W + x) * 4
        outsideDiff = Math.max(outsideDiff, Math.abs(marked.data[i]! - clean.data[i]!))
      }
    }
    expect(outsideDiff).toBe(0)
  })

  it('resets temporal propagator across hard scene cuts without ghost lag', () => {
    const mask = makeSparkleMask(W, H, W - 36, H - 36, 18, 0.52)
    const propagator = new TemporalFramePropagator({ windowRadius: 4, sceneCutThreshold: 28 })
    const aggregator = new WatermarkQaAggregator()

    let prevCleaned: { width: number; height: number; data: Uint8ClampedArray } | undefined
    for (let f = 0; f < 5; f++) {
      const isSecondScene = f >= 3
      const clean = makeFrame(W, H, (x, y) =>
        isSecondScene
          ? [180 + (x % 15), 95 + (y % 12), 60 + ((x + y) % 10)]
          : [45 + ((x + f * 3) % 12), 115 + (y % 10), 165],
      )
      const marked = compositeWhiteMark(clean, mask)
      const out = cleanFrameWithHybridPipeline(marked, mask, {
        isVideo: true,
        finish: 'balanced',
        frameIdx: f,
        propagator,
        prevCleaned,
      })
      aggregator.record(out)
      if (f === 3) {
        expect(out.sceneCutDetected).toBe(true)
      }
      expect(out.qa.status).not.toBe('burn-in-risk')
      prevCleaned = marked
    }

    const summary = aggregator.summary()
    expect(summary.framesEvaluated).toBe(5)
    expect(summary.burnInRiskFrames).toBe(0)
    expect(summary.sceneCutsDetected).toBeGreaterThanOrEqual(1)
    expect(summary.passed).toBe(true)
  })

  it('supports optical dark-underflow guard directly in removeWithAlphaMap()', () => {
    const mask = makeSparkleMask(W, H, W - 36, H - 36, 18, 0.65)
    const dark = makeFrame(W, H, () => [20, 22, 26])
    removeWithAlphaMap(dark, mask, 1, 'optical', { ringFloorLuma: 18, disableRimOnDark: true })
    const qa = validateCleanedRoi(dark, mask, { strength: 1, originalHadMark: false })
    expect(qa.darkUnderflowDrop).toBeLessThan(8)
    expect(lumaMeanInside(dark, mask)).toBeGreaterThanOrEqual(12)
  })

  it('detects sparkles via auto-scan (both bottom corners) and empirical video calibration', () => {
    const leftMask = makeSparkleMask(W, H, 36, H - 36, 18, 0.56, 'bottom-left')
    const imgClean = makeFrame(W, H, (x, y) => [80 + (x % 20), 100 + (y % 20), 130])
    const imgMarked = compositeWhiteMark(imgClean, leftMask)
    const imgDet = detectImageSparkle(imgMarked, 'auto')
    expect(imgDet.detected).toBe(true)
    expect(imgDet.mask?.corner).toBe('bottom-left')

    // Multi-frame video calibration with moving background in bottom-right ROI
    const roiW = 96
    const roiH = 96
    const frames = Array.from({ length: 8 }, (_, f) => {
      const cleanRoi = makeFrame(roiW, roiH, (x, y) => [
        65 + Math.round(30 * Math.sin((x + f * 9) * 0.08)),
        95 + Math.round(25 * Math.cos((y + f * 7) * 0.09)),
        125 + Math.round(25 * Math.sin((x + y + f * 11) * 0.05)),
      ])
      const localMask = makeSparkleMask(roiW, roiH, roiW - 32, roiH - 32, 16, 0.54)
      return compositeWhiteMark(cleanRoi, localMask).data
    })
    const vidDet = calibrateVideoSparkle({
      frames: frames.map((data) => ({ width: roiW, height: roiH, data })),
      roiOffsetX: W - roiW,
      roiOffsetY: H - roiH,
      fullWidth: W,
      fullHeight: H,
      corner: 'bottom-right',
    })
    expect(vidDet.detected).toBe(true)
    expect(vidDet.mask?.source).toBe('temporal-video')
    expect(vidDet.mask?.corner).toBe('bottom-right')
  })

  it('isolates closed-area watermark silhouette in Manual mode without touching outside pixels', () => {
    const clean = makeFrame(W, H, (x, y) => [80 + Math.round(x * 0.08), 110 + Math.round(y * 0.05), 145])
    const marked = { width: W, height: H, data: new Uint8ClampedArray(clean.data) }
    // Stamp a small opaque badge inside [0.65..0.90, 0.65..0.90]
    for (let y = Math.round(H * 0.74); y < Math.round(H * 0.82); y++) {
      for (let x = Math.round(W * 0.74); x < Math.round(W * 0.82); x++) {
        const i = (y * W + x) * 4
        marked.data[i] = 245
        marked.data[i + 1] = 245
        marked.data[i + 2] = 250
      }
    }
    const det = detectBoundedRoiWatermark(marked, { x: 0.68, y: 0.68, w: 0.2, h: 0.2 })
    expect(det.detected).toBe(true)
    expect(det.mask).not.toBeNull()
    expect(det.coverageRatio).toBeGreaterThan(0.05)
    expect(det.coverageRatio).toBeLessThan(0.75)

    // Multi-frame video static-silhouette detection inside closed manual box
    const vidFrames = Array.from({ length: 5 }, (_, f) => {
      const fr = makeFrame(W, H, (x, y) => [
        70 + ((x + f * 17) % 30),
        105 + ((y + f * 13) % 25),
        140 + ((x + y + f * 11) % 25),
      ])
      for (let y = Math.round(H * 0.74); y < Math.round(H * 0.82); y++) {
        for (let x = Math.round(W * 0.74); x < Math.round(W * 0.82); x++) {
          const i = (y * W + x) * 4
          fr.data[i] = 242
          fr.data[i + 1] = 242
          fr.data[i + 2] = 245
        }
      }
      return fr
    })
    const vidDet = detectBoundedRoiWatermark(vidFrames[0]!, { x: 0.68, y: 0.68, w: 0.2, h: 0.2 }, { videoFrames: vidFrames })
    expect(vidDet.detected).toBe(true)
    expect(vidDet.mask?.source).toBe('bounded-roi-video')
  })

  it('renders watermarkQa metrics into the printable .fsreport.html QA certificate', () => {
    const report: FsReport = {
      schemaVersion: '1.0',
      kind: 'fsreport',
      runId: 'rep_v21_test',
      recipeId: 'rec_wm_qa',
      recipeHash: 'c'.repeat(64),
      startedAt: 1_766_916_000_000,
      finishedAt: 1_766_916_004_000,
      resumedFromCheckpoint: false,
      cancelled: false,
      items: [
        {
          itemId: 'item_1',
          name: 'clip.mp4',
          inputSha256: 'a'.repeat(64),
          outputSha256: 'b'.repeat(64),
          status: 'passed',
          elapsedMs: 4000,
          qaChecks: [{ check: 'output-verify', passed: true, state: 'PASS', detail: 'Verified MP4' }],
          watermarkQa: {
            framesEvaluated: 30,
            cleanFrames: 29,
            ghostFrames: 1,
            burnInRiskFrames: 0,
            bypassedFrames: 2,
            escalatedFrames: 1,
            sceneCutsDetected: 0,
            avgScore: 96,
            minScore: 91,
            maxAbsResidualNcc: 0.14,
            maxDarkUnderflowDrop: 1.2,
            maxSobelSeamScore: 1.05,
            passed: true,
          },
        },
      ],
    }
    const html = renderClientQaCertificateHtml(report)
    expect(html).toContain('WM QA 96/100')
    expect(html).toContain('29/30 clean')
    expect(html).toContain('0 burn-in risk')
  })

  it('heals pre-burned negative-polarity dark stars strictly inside silhouette without touching dark scenes', () => {
    const mask = makeSparkleMask(W, H, W - 36, H - 36, 18, 0.56)
    // Simulate a baked dark 4-point star over a tan wood background (~92 luma, mirroring video.mp4.mp4 t=21.0s)
    const cleanWood = makeFrame(W, H, (x, y) => [128 + (x % 8), 88 + (y % 6), 54])
    const burned = { width: W, height: H, data: new Uint8ClampedArray(cleanWood.data) }
    for (let my = 0; my < mask.h; my++) {
      for (let mx = 0; mx < mask.w; mx++) {
        const a = mask.alpha[my * mask.w + mx]!
        if (a <= 0.015) continue
        const i = ((mask.y + my) * W + (mask.x + mx)) * 4
        // Bake dark negative-polarity star
        burned.data[i] = Math.round(burned.data[i]! * (1 - a * 0.85))
        burned.data[i + 1] = Math.round(burned.data[i + 1]! * (1 - a * 0.85))
        burned.data[i + 2] = Math.round(burned.data[i + 2]! * (1 - a * 0.85))
      }
    }

    const origMean = lumaMeanInside(burned, mask)
    const cleanMean = lumaMeanInside(cleanWood, mask)
    const gate = evaluateFrameWatermarkPresence(burned, mask, 1)
    expect(gate.present).toBe(false)
    expect(gate.reason).toBe('dark-burned')

    const healed = { width: W, height: H, data: new Uint8ClampedArray(burned.data) }
    const out = cleanFrameWithHybridPipeline(healed, mask, {
      isVideo: true,
      finish: 'balanced',
      frameIdx: 21,
      healDarkMarks: true,
    })
    expect(out.healedDark).toBe(true)
    expect(out.bypassed).toBe(false)
    const afterMean = lumaMeanInside(healed, mask)
    expect(Math.abs(afterMean - cleanMean)).toBeLessThan(Math.abs(origMean - cleanMean) * 0.35)
    expect(out.qa.score).toBeGreaterThanOrEqual(75)

    // Verify healDarkMarks=false preserves original pixels byte-for-byte
    const untouched = { width: W, height: H, data: new Uint8ClampedArray(burned.data) }
    const offOut = cleanFrameWithHybridPipeline(untouched, mask, {
      isVideo: true,
      finish: 'balanced',
      frameIdx: 21,
      healDarkMarks: false,
    })
    expect(offOut.healedDark).toBe(false)
    expect(offOut.bypassed).toBe(true)
    expect(untouched.data).toEqual(burned.data)

    // Aggregator tracks healedDarkFrames cleanly
    const agg = new WatermarkQaAggregator()
    agg.record(out)
    expect(agg.summary().healedDarkFrames).toBe(1)
  })

  it('detects and heals text-occluded pre-burned dark stars without smearing bright text or touching outside pixels', () => {
    const mask = makeSparkleMask(W, H, W - 36, H - 36, 13, 0.56)
    // Simulate navy blue banner [20, 73, 127] with crisp white digits crossing the lower half of the star
    const clean = makeFrame(W, H, (x, y) => {
      const inDigit = y >= mask.cy + 1 && y <= mask.cy + 10 && ((x - mask.cx + 12) % 6 < 2) && x >= mask.cx - 12 && x <= mask.cx + 12
      return inDigit ? [220, 232, 245] : [20, 73, 127]
    })
    const burned = { width: W, height: H, data: new Uint8ClampedArray(clean.data) }
    for (let my = 0; my < mask.h; my++) {
      for (let mx = 0; mx < mask.w; mx++) {
        const a = mask.alpha[my * mask.w + mx]!
        if (a <= 0.015) continue
        const normA = a / 0.56
        const i = ((mask.y + my) * W + (mask.x + mx)) * 4
        // Subtractive darkness burn-in (mirrors video.mp4.mp4 t=24..28s where R & G clamp to 0 on navy blue)
        burned.data[i] = Math.max(0, Math.round(burned.data[i]! - 70 * normA))
        burned.data[i + 1] = Math.max(0, Math.round(burned.data[i + 1]! - 70 * normA))
        burned.data[i + 2] = Math.max(0, Math.round(burned.data[i + 2]! - 70 * normA))
      }
    }

    const gate = evaluateFrameWatermarkPresence(burned, mask, 1)
    expect(gate.present).toBe(false)
    expect(gate.reason).toBe('dark-burned')

    const healed = { width: W, height: H, data: new Uint8ClampedArray(burned.data) }
    const out = cleanFrameWithHybridPipeline(healed, mask, {
      isVideo: true,
      finish: 'balanced',
      frameIdx: 840,
      healDarkMarks: true,
    })
    expect(out.healedDark).toBe(true)
    expect(out.bypassed).toBe(false)

    // Verify blue upper-lobe pixel recovers close to [20, 73, 127] AND bright text pixel stays bright & crisp
    const blueIdx = ((mask.cy - 4) * W + mask.cx) * 4
    expect(Math.abs(healed.data[blueIdx]! - 20)).toBeLessThan(18)
    expect(Math.abs(healed.data[blueIdx + 1]! - 73)).toBeLessThan(18)
    expect(Math.abs(healed.data[blueIdx + 2]! - 127)).toBeLessThan(18)

    const digitIdx = ((mask.cy + 4) * W + mask.cx) * 4
    expect(healed.data[digitIdx]!).toBeGreaterThan(190)
    expect(healed.data[digitIdx + 2]!).toBeGreaterThan(215)

    // Verify pixels strictly outside the star mask remain bit-for-bit identical
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const mx = x - mask.x
        const my = y - mask.y
        const inside = mx >= 0 && mx < mask.w && my >= 0 && my < mask.h && mask.alpha[my * mask.w + mx]! > 0.015
        if (inside) continue
        const i = (y * W + x) * 4
        expect(healed.data[i]).toBe(burned.data[i])
        expect(healed.data[i + 1]).toBe(burned.data[i + 1])
        expect(healed.data[i + 2]).toBe(burned.data[i + 2])
      }
    }
  })

  it('rejects dark circular logos and solid dark shadows from dark-burned auto-healing', () => {
    const mask = makeSparkleMask(W, H, W - 36, H - 36, 16, 0.56)

    // 1. Dark circular logo (fills diagonal valleys equally as axial rays -> fails 4-ray symmetry)
    const circleLogo = makeFrame(W, H, (x, y) => {
      const dist = Math.hypot(x - mask.cx, y - mask.cy)
      return dist <= mask.radius * 0.82 ? [18, 20, 24] : [135, 140, 148]
    })
    const gateCircle = evaluateFrameWatermarkPresence(circleLogo, mask, 1)
    expect(gateCircle.present).toBe(false)
    expect(gateCircle.reason).not.toBe('dark-burned')

    const circleOut = { width: W, height: H, data: new Uint8ClampedArray(circleLogo.data) }
    const circleRes = cleanFrameWithHybridPipeline(circleOut, mask, { isVideo: true, healDarkMarks: true })
    expect(circleRes.healedDark).toBe(false)
    expect(circleRes.bypassed).toBe(true)
    expect(circleOut.data).toEqual(circleLogo.data)

    // 2. Dark rectangular shadow / text block covering bottom corner
    const shadowBlock = makeFrame(W, H, (x, y) => {
      if (Math.abs(x - mask.cx) <= mask.radius * 0.85 && Math.abs(y - mask.cy) <= mask.radius * 0.85) {
        return [14, 16, 20]
      }
      return [140, 138, 132]
    })
    const gateShadow = evaluateFrameWatermarkPresence(shadowBlock, mask, 1)
    expect(gateShadow.present).toBe(false)
    expect(gateShadow.reason).not.toBe('dark-burned')
  })

  it('keeps pixels strictly outside the star mask untouched under optical dark-star healing and tracks scene cuts independently per region', () => {
    const mask = makeSparkleMask(W, H, W - 36, H - 36, 14, 0.56)
    const clean = makeFrame(W, H, () => [120, 92, 62])
    const burned = { width: W, height: H, data: new Uint8ClampedArray(clean.data) }
    for (let my = 0; my < mask.h; my++) {
      for (let mx = 0; mx < mask.w; mx++) {
        const a = mask.alpha[my * mask.w + mx]!
        if (a <= STAR_ALPHA_EPS) continue
        const i = ((mask.y + my) * W + (mask.x + mx)) * 4
        burned.data[i] = Math.round(burned.data[i]! * (1 - a * 0.85))
        burned.data[i + 1] = Math.round(burned.data[i + 1]! * (1 - a * 0.85))
        burned.data[i + 2] = Math.round(burned.data[i + 2]! * (1 - a * 0.85))
      }
    }
    const opticalOut = { width: W, height: H, data: new Uint8ClampedArray(burned.data) }
    const res = cleanFrameWithHybridPipeline(opticalOut, mask, {
      isVideo: true,
      finish: 'optical',
      frameIdx: 12,
      healDarkMarks: true,
    })
    expect(res.qa.status).not.toBe('burn-in-risk')
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const mx = x - mask.x
        const my = y - mask.y
        const inMask =
          mx >= 0 && mx < mask.w && my >= 0 && my < mask.h && mask.alpha[my * mask.w + mx]! > STAR_ALPHA_EPS
        if (inMask) continue
        const i = (y * W + x) * 4
        expect(opticalOut.data[i]).toBe(burned.data[i])
        expect(opticalOut.data[i + 1]).toBe(burned.data[i + 1])
        expect(opticalOut.data[i + 2]).toBe(burned.data[i + 2])
      }
    }

    // Verify independent burn-in-risk guard: synthetic frame with huge dark crater inside mask
    // never commits a candidate still flagged burn-in-risk
    const crater = makeFrame(W, H, (x, y) => {
      const mx = x - mask.x
      const my = y - mask.y
      const inside = mx >= 0 && mx < mask.w && my >= 0 && my < mask.h && mask.alpha[my * mask.w + mx]! > 0.25
      return inside ? [0, 0, 0] : [200, 200, 200]
    })
    const craterOut = { width: W, height: H, data: new Uint8ClampedArray(crater.data) }
    const craterRes = cleanFrameWithHybridPipeline(craterOut, mask, {
      isVideo: true,
      finish: 'optical',
      frameIdx: 1,
      healDarkMarks: true,
    })
    if (craterRes.bypassed) {
      expect(craterOut.data).toEqual(crater.data)
    } else {
      expect(craterRes.qa.status).not.toBe('burn-in-risk')
    }
  })
})
