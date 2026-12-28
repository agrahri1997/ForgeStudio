/**
 * Video-First 3-Stage Hybrid Watermark Engine (`v2.1.0`):
 *
 *   Stage 1: Per-Frame Presence Gate & Adaptive Gain Solver
 *            Verifies positive template correlation & local edge polarity before
 *            subtracting; solves per-frame gain g_t ∈ [0, 1.15] with a strict
 *            neighborhood luminance-floor guard (zero black-star burn-in).
 *
 *   Stage 2: Motion-Aware Sliding-Window Temporal Background Propagator
 *            Replaces naive `prevFills` blending with scene-cut aware neighbor
 *            block-matching (t-4 .. t+4) + structure-guided PatchMatch fallback
 *            and deterministic micro-grain synthesis strictly inside the tight mask.
 *
 *   Stage 3: Closed-Loop Post-Removal Residual Visibility Validator
 *            Evaluates 4 deterministic metrics per frame:
 *              1. Dark-underflow / inverted-template check
 *              2. Residual template NCC
 *              3. Sobel boundary seam discontinuity
 *              4. Temporal L1 flicker delta (ROI vs. surrounding ring)
 *            Auto-escalates failing frames cleanly so removed watermarks look
 *            as if nothing was ever there.
 *
 * Strictly deterministic — zero Math.random(), zero Date.now(), zero external calls.
 */
import type { RawImageData } from './inpaint-core'
import { inpaintMaskedRegion } from './masked-inpaint'
import {
  STAR_ALPHA_EPS,
  STAR_MAX_ALPHA,
  removeWithAlphaMap,
  type StarAlphaMask,
  type StarFinishMode,
} from './star-alpha'

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

function lumaAt(data: Uint8ClampedArray, idx: number): number {
  return 0.2126 * data[idx]! + 0.7152 * data[idx + 1]! + 0.0722 * data[idx + 2]!
}

/** Deterministic xorshift32 PRNG for reproducible micro-grain synthesis. */
function hashGrain(frameIdx: number, x: number, y: number): number {
  let s = ((frameIdx + 1) * 73856093) ^ ((x + 1) * 19349663) ^ ((y + 1) * 83492791)
  s = (s ^ (s >>> 13)) | 0
  s = Math.imul(s, 0x5bd1e995)
  s = s ^ (s >>> 15)
  return ((s & 0xffff) / 0xffff) * 2 - 1
}

export interface RingStats {
  meanLuma: number
  stdLuma: number
  floorLuma: number // ~10th percentile luma of surrounding clean ring
  meanR: number
  meanG: number
  meanB: number
  count: number
}

export interface DarkStarStats {
  ringMedLuma: number
  starMedLuma: number
  ringMedianDelta: number
  darkFrac: number
  darkMapNcc: number
  peakAlpha: number
  /** Negative-polarity 4-ray symmetry check (axial arms darker than diagonal valleys). */
  fourRayBalanced: boolean
  fourRayStrong: boolean
}

export interface PresenceGateResult {
  present: boolean
  gain: number
  templateNcc: number
  excessLuma: number
  ringStats: RingStats
  darkStats?: DarkStarStats
  reason: 'active' | 'absent' | 'dark-occluded' | 'dark-burned' | 'low-correlation' | 'empty-mask'
}

export type ResidualQaStatus = 'clean' | 'ghost' | 'burn-in-risk'

export interface ResidualQaResult {
  passed: boolean
  status: ResidualQaStatus
  /** 0..100 overall cleanliness score (higher = cleaner, nothing-was-there). */
  score: number
  /** Positive = fine; negative / high means dark-star burn-in risk. */
  darkUnderflowDrop: number
  /** Template NCC after removal; target near 0 (|ncc| < 0.22). */
  residualNcc: number
  /** Ratio of mask-perimeter Sobel energy to outer-ring Sobel energy. */
  sobelSeamScore: number
  /** ROI vs ring frame-to-frame L1 flicker ratio delta. */
  temporalFlickerDelta: number
  recommendedAction: 'accept' | 'escalate-temporal' | 'bypass'
}

export interface HybridCleanupOutcome {
  presence: PresenceGateResult
  qa: ResidualQaResult
  bypassed: boolean
  escalated: boolean
  usedTemporal: boolean
  sceneCutDetected: boolean
  healedDark?: boolean
}

export interface WatermarkQaAggregate {
  framesEvaluated: number
  cleanFrames: number
  ghostFrames: number
  burnInRiskFrames: number
  bypassedFrames: number
  escalatedFrames: number
  healedDarkFrames: number
  sceneCutsDetected: number
  avgScore: number
  minScore: number
  maxAbsResidualNcc: number
  maxDarkUnderflowDrop: number
  maxSobelSeamScore: number
  maxTemporalFlickerDelta: number
  passed: boolean
}

/** Collect robust luminance/color statistics on a clean 3..8 px ring outside the star silhouette. */
export function computeSurroundingRingStats(
  image: RawImageData,
  mask: StarAlphaMask,
  strength = 1,
): RingStats {
  const { width: W, height: H, data } = image
  const pad = 8
  const x0 = Math.max(0, mask.x - pad)
  const y0 = Math.max(0, mask.y - pad)
  const x1 = Math.min(W, mask.x + mask.w + pad)
  const y1 = Math.min(H, mask.y + mask.h + pad)
  const lumas: number[] = []
  let sumR = 0
  let sumG = 0
  let sumB = 0
  let sumL = 0

  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const mx = x - mask.x
      const my = y - mask.y
      const inPatch = mx >= 0 && mx < mask.w && my >= 0 && my < mask.h
      const a = inPatch ? clamp(mask.alpha[my * mask.w + mx]! * strength, 0, STAR_MAX_ALPHA) : 0
      if (a > STAR_ALPHA_EPS) continue

      // Must be near the mask (Chebyshev distance to patch bounds within 3..8px)
      const dx = mx < 0 ? -mx : mx >= mask.w ? mx - mask.w + 1 : 0
      const dy = my < 0 ? -my : my >= mask.h ? my - mask.h + 1 : 0
      const d = Math.max(dx, dy)
      if (inPatch) {
        // Inside patch bbox but outside star silhouette -> great clean local ring
      } else if (d < 1 || d > pad) {
        continue
      }

      const idx = (y * W + x) * 4
      const l = lumaAt(data, idx)
      lumas.push(l)
      sumL += l
      sumR += data[idx]!
      sumG += data[idx + 1]!
      sumB += data[idx + 2]!
    }
  }

  const count = lumas.length
  if (count === 0) {
    return { meanLuma: 128, stdLuma: 20, floorLuma: 96, meanR: 128, meanG: 128, meanB: 128, count: 0 }
  }
  const meanLuma = sumL / count
  let varSum = 0
  for (let i = 0; i < count; i++) {
    const d = lumas[i]! - meanLuma
    varSum += d * d
  }
  const stdLuma = Math.sqrt(varSum / count)
  lumas.sort((a, b) => a - b)
  const p10Idx = Math.min(count - 1, Math.floor(count * 0.1))
  return {
    meanLuma,
    stdLuma,
    floorLuma: lumas[p10Idx]!,
    meanR: sumR / count,
    meanG: sumG / count,
    meanB: sumB / count,
    count,
  }
}

/**
 * Compute zero-mean Normalized Cross-Correlation between image luminance inside the
 * mask bbox and the expected alpha matte `mask.alpha`.
 */
export function computeMaskTemplateNcc(
  image: RawImageData,
  mask: StarAlphaMask,
  strength = 1,
): { ncc: number; excessLuma: number; sampleCount: number } {
  const { width: W, height: H, data } = image
  const x0 = Math.max(0, mask.x)
  const y0 = Math.max(0, mask.y)
  const x1 = Math.min(W, mask.x + mask.w)
  const y1 = Math.min(H, mask.y + mask.h)

  const xs: number[] = []
  const ys: number[] = []
  let sumX = 0
  let sumY = 0
  let inSum = 0
  let inCnt = 0
  let outSum = 0
  let outCnt = 0

  for (let y = y0; y < y1; y++) {
    const my = y - mask.y
    for (let x = x0; x < x1; x++) {
      const mx = x - mask.x
      const a = clamp(mask.alpha[my * mask.w + mx]! * strength, 0, STAR_MAX_ALPHA)
      const l = lumaAt(data, (y * W + x) * 4)
      xs.push(a)
      ys.push(l)
      sumX += a
      sumY += l
      if (a > STAR_ALPHA_EPS * 2) {
        inSum += l
        inCnt++
      } else {
        outSum += l
        outCnt++
      }
    }
  }

  const n = xs.length
  if (n < 16 || inCnt < 8) return { ncc: 0, excessLuma: 0, sampleCount: n }
  const meanX = sumX / n
  const meanY = sumY / n
  let num = 0
  let denX = 0
  let denY = 0
  for (let i = 0; i < n; i++) {
    const dx = xs[i]! - meanX
    const dy = ys[i]! - meanY
    num += dx * dy
    denX += dx * dx
    denY += dy * dy
  }
  const den = Math.sqrt(denX * denY)
  const ncc = den > 1e-5 ? num / den : 0
  const excessLuma = outCnt > 0 ? inSum / inCnt - outSum / outCnt : 0
  return { ncc, excessLuma, sampleCount: n }
}

function medianOf(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = values.slice().sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 === 1 ? sorted[mid]! : 0.5 * (sorted[mid - 1]! + sorted[mid]!)
}

/**
 * Negative-polarity 4-ray radial symmetry validator (mirrors `measureFourRaySymmetry`
 * in `star-alpha.ts`): distinguishes true pre-burned 4-pointed dark astroid stars
 * (all 4 cardinal rays darker than the ring, diagonal valleys near background)
 * from dark circular logos, shadows, clothing, or rectangular text blocks.
 */
function measureNegativeFourRaySymmetry(
  image: RawImageData,
  mask: StarAlphaMask,
  ringMedLuma: number,
): { balanced: boolean; strong: boolean } {
  const { width: W, height: H, data } = image
  const samplePatchDeficit = (fx: number, fy: number): number => {
    const ox = Math.round(mask.cx + fx)
    const oy = Math.round(mask.cy + fy)
    let sum = 0
    let cnt = 0
    for (let dy = -1; dy <= 1; dy++) {
      const py = oy + dy
      if (py < 0 || py >= H) continue
      for (let dx = -1; dx <= 1; dx++) {
        const px = ox + dx
        if (px < 0 || px >= W) continue
        sum += ringMedLuma - lumaAt(data, (py * W + px) * 4)
        cnt++
      }
    }
    return cnt > 0 ? sum / cnt : 0
  }

  const rRay = mask.radius * 0.62
  const rDiag = mask.radius * 0.58
  const axial = [
    samplePatchDeficit(rRay, 0),
    samplePatchDeficit(-rRay, 0),
    samplePatchDeficit(0, rRay),
    samplePatchDeficit(0, -rRay),
  ]
  const diag = [
    samplePatchDeficit(rDiag * 0.707, rDiag * 0.707),
    samplePatchDeficit(-rDiag * 0.707, rDiag * 0.707),
    samplePatchDeficit(rDiag * 0.707, -rDiag * 0.707),
    samplePatchDeficit(-rDiag * 0.707, -rDiag * 0.707),
  ]
  const axMean = (axial[0]! + axial[1]! + axial[2]! + axial[3]!) * 0.25
  const diagMean = (diag[0]! + diag[1]! + diag[2]! + diag[3]!) * 0.25
  const axSorted = [...axial].sort((a, b) => a - b)
  const axMin = axSorted[0]!
  const axSecondMin = axSorted[1]!
  const axMax = axSorted[3]!
  const diagMax = Math.max(...diag)
  const gap = axMean - diagMean
  // Dark circular logos / shadows / text blocks fill diagonals just as dark as axial rays
  // (axMean ≈ diagMean, gap ≈ 0) OR have 2 bright + 2 dark arms — reject cleanly.
  const allFourArmsDark =
    axMin > 4 &&
    axSecondMin > Math.max(6, axMean * 0.35) &&
    axMax <= Math.max(18, axSecondMin * 3.8)
  const valleysClear = diagMax < axMean * 0.80
  const balanced = allFourArmsDark && valleysClear && axMean > 8 && gap > Math.max(5, axMean * 0.20)
  // Allow occlusion on up to 1 ray when strong text crosses the lower half of a real dark star
  const threeArmsDark =
    axSecondMin > Math.max(8, axMean * 0.40) &&
    axMean > 12 &&
    gap > Math.max(7, axMean * 0.26) &&
    diagMean < axMean * 0.74
  const strong = balanced || threeArmsDark
  return { balanced, strong }
}

/**
 * Outlier-robust negative-polarity (pre-burned dark 4-point star) metrics.
 * Clamping the darker-than-ring map suppresses bright text/border outliers that
 * otherwise destroy raw Pearson NCC variance.
 */
function computeRobustDarkStarStats(
  image: RawImageData,
  mask: StarAlphaMask,
  strength = 1,
): DarkStarStats {
  const { width: W, height: H, data } = image
  const pad = 6
  const x0 = Math.max(0, mask.x - pad)
  const y0 = Math.max(0, mask.y - pad)
  const x1 = Math.min(W, mask.x + mask.w + pad)
  const y1 = Math.min(H, mask.y + mask.h + pad)

  let peakAlpha = 0
  for (let i = 0; i < mask.alpha.length; i++) {
    const a = clamp(mask.alpha[i]! * strength, 0, STAR_MAX_ALPHA)
    if (a > peakAlpha) peakAlpha = a
  }
  const safePeak = Math.max(peakAlpha, 1e-4)

  const ringLumas: number[] = []
  const starLumas: number[] = []
  const patchXs: number[] = []
  const patchLs: number[] = []

  for (let y = y0; y < y1; y++) {
    const my = y - mask.y
    for (let x = x0; x < x1; x++) {
      const mx = x - mask.x
      const inPatch = mx >= 0 && mx < mask.w && my >= 0 && my < mask.h
      const a = inPatch ? clamp(mask.alpha[my * mask.w + mx]! * strength, 0, STAR_MAX_ALPHA) : 0
      const l = lumaAt(data, (y * W + x) * 4)
      if (a <= STAR_ALPHA_EPS) {
        ringLumas.push(l)
      } else if (a / safePeak > 0.35) {
        starLumas.push(l)
      }
      if (inPatch) {
        patchXs.push(a)
        patchLs.push(l)
      }
    }
  }

  const ringMedLuma = medianOf(ringLumas)
  const starMedLuma = medianOf(starLumas)
  const ringMedianDelta = starMedLuma - ringMedLuma
  let darkCnt = 0
  for (let i = 0; i < starLumas.length; i++) {
    if (starLumas[i]! < ringMedLuma - 12) darkCnt++
  }
  const darkFrac = starLumas.length > 0 ? darkCnt / starLumas.length : 0

  const n = patchXs.length
  let darkMapNcc = 0
  if (n >= 16 && starLumas.length >= 8) {
    let sumX = 0
    let sumY = 0
    const dm: number[] = new Array<number>(n)
    for (let i = 0; i < n; i++) {
      const d = clamp(ringMedLuma - patchLs[i]!, -25, 65)
      dm[i] = d
      sumX += patchXs[i]!
      sumY += d
    }
    const meanX = sumX / n
    const meanY = sumY / n
    let num = 0
    let denX = 0
    let denY = 0
    for (let i = 0; i < n; i++) {
      const dx = patchXs[i]! - meanX
      const dy = dm[i]! - meanY
      num += dx * dy
      denX += dx * dx
      denY += dy * dy
    }
    const den = Math.sqrt(denX * denY)
    darkMapNcc = den > 1e-5 ? num / den : 0
  }

  const sym = measureNegativeFourRaySymmetry(image, mask, ringMedLuma)
  return {
    ringMedLuma,
    starMedLuma,
    ringMedianDelta,
    darkFrac,
    darkMapNcc,
    peakAlpha,
    fourRayBalanced: sym.balanced,
    fourRayStrong: sym.strong,
  }
}

/**
 * Exact channel-clamped forward darkness inverse for pre-burned dark 4-point stars.
 *
 * When a dark star resulted from subtractive/reverse-alpha burn-in (`I' = clamp(I - d*a)`):
 *   - Unclipped pixels (e.g., bright white text crossing the star) receive exact additive
 *     restoration `c + dHat * normAlpha`, keeping edges razor sharp with zero smear.
 *   - Clipped dark channels (`c <= 14`) smoothly recover toward the clean background ring
 *     median `bgMed[ch]` so dark blue/brown interiors never overshoot red/green.
 * Strictly outside `mask.alpha <= STAR_ALPHA_EPS`, pixels remain bit-for-bit untouched
 * when `allowOuterRimGuard` is false (e.g., `'optical'` finish); `'balanced'` optionally
 * enables a 1px outer-tip H.264 ringing guard directly adjacent to the silhouette.
 */
function reconstructDarkBurnedStar(
  image: RawImageData,
  mask: StarAlphaMask,
  strength: number,
  cachedStats?: DarkStarStats,
  allowOuterRimGuard = false,
): boolean {
  const { width: W, height: H, data } = image
  const stats = cachedStats ?? computeRobustDarkStarStats(image, mask, strength)
  if (stats.peakAlpha < STAR_ALPHA_EPS * 2) return false

  const pad = 6
  const x0 = Math.max(0, mask.x - pad)
  const y0 = Math.max(0, mask.y - pad)
  const x1 = Math.min(W, mask.x + mask.w + pad)
  const y1 = Math.min(H, mask.y + mask.h + pad)

  // Clean background ring medians (exclude bright text strokes > ringMedLuma + 35)
  const bgR: number[] = []
  const bgG: number[] = []
  const bgB: number[] = []
  const allR: number[] = []
  const allG: number[] = []
  const allB: number[] = []

  for (let y = y0; y < y1; y++) {
    const my = y - mask.y
    for (let x = x0; x < x1; x++) {
      const mx = x - mask.x
      const inPatch = mx >= 0 && mx < mask.w && my >= 0 && my < mask.h
      const a = inPatch ? clamp(mask.alpha[my * mask.w + mx]! * strength, 0, STAR_MAX_ALPHA) : 0
      if (a > STAR_ALPHA_EPS) continue
      const idx = (y * W + x) * 4
      const l = lumaAt(data, idx)
      allR.push(data[idx]!)
      allG.push(data[idx + 1]!)
      allB.push(data[idx + 2]!)
      if (l <= stats.ringMedLuma + 35) {
        bgR.push(data[idx]!)
        bgG.push(data[idx + 1]!)
        bgB.push(data[idx + 2]!)
      }
    }
  }
  const useAll = bgR.length < 20
  const bgMed = [
    medianOf(useAll ? allR : bgR),
    medianOf(useAll ? allG : bgG),
    medianOf(useAll ? allB : bgB),
  ]

  // Solve robust per-frame additive darkness amplitude dHat on unclipped core channels
  const coreVals: [number[], number[], number[]] = [[], [], []]
  for (let y = Math.max(0, mask.y); y < Math.min(H, mask.y + mask.h); y++) {
    const my = y - mask.y
    for (let x = Math.max(0, mask.x); x < Math.min(W, mask.x + mask.w); x++) {
      const mx = x - mask.x
      const a = clamp(mask.alpha[my * mask.w + mx]! * strength, 0, STAR_MAX_ALPHA)
      const normA = a / stats.peakAlpha
      if (normA <= 0.65) continue
      const idx = (y * W + x) * 4
      const l = lumaAt(data, idx)
      if (l > stats.ringMedLuma + 20) continue
      if (data[idx]! > 14) coreVals[0].push(data[idx]!)
      if (data[idx + 1]! > 14) coreVals[1].push(data[idx + 1]!)
      if (data[idx + 2]! > 14) coreVals[2].push(data[idx + 2]!)
    }
  }

  // Solve robust per-channel darkness amplitude on unclipped core channels:
  // - Matches both subtractive/reverse-alpha burn-in (`c - d*a`) AND multiplicative darkening (`c*(1 - k*a)`).
  // - Clipped dark channels (`core <= 14`) inherit `sharedDHat` for unclipped text pixels and pull toward `bgMed` on dark backgrounds.
  const perChDelta: Array<number | null> = [null, null, null]
  const strongDeltas: number[] = []
  const fallbackDeltas: number[] = []
  for (let ch = 0; ch < 3; ch++) {
    if (coreVals[ch]!.length >= 5) {
      const delta = bgMed[ch]! - medianOf(coreVals[ch]!)
      if (bgMed[ch]! > 45 && delta > 4) {
        perChDelta[ch] = delta
        strongDeltas.push(delta)
      }
      if (bgMed[ch]! > 20 && delta > 4) fallbackDeltas.push(delta)
    }
  }
  const chosenDeltas = strongDeltas.length > 0 ? strongDeltas : fallbackDeltas
  const sharedDHat = clamp(
    chosenDeltas.length > 0 ? medianOf(chosenDeltas) : stats.ringMedLuma - stats.starMedLuma,
    10,
    95,
  )
  const dHatCh = [
    clamp(perChDelta[0] ?? sharedDHat, 6, 95),
    clamp(perChDelta[1] ?? sharedDHat, 6, 95),
    clamp(perChDelta[2] ?? sharedDHat, 6, 95),
  ]

  // Build snapshot so 1px outer H.264 ringing check sees original values
  const snap = new Uint8ClampedArray(data)
  const padOut = allowOuterRimGuard ? 1 : 0
  let touched = 0
  for (let y = Math.max(0, mask.y - padOut); y < Math.min(H, mask.y + mask.h + padOut); y++) {
    const my = y - mask.y
    for (let x = Math.max(0, mask.x - padOut); x < Math.min(W, mask.x + mask.w + padOut); x++) {
      const mx = x - mask.x
      const inPatch = mx >= 0 && mx < mask.w && my >= 0 && my < mask.h
      const a = inPatch ? clamp(mask.alpha[my * mask.w + mx]! * strength, 0, STAR_MAX_ALPHA) : 0
      const idx = (y * W + x) * 4
      const l = lumaAt(snap, idx)

      if (a <= STAR_ALPHA_EPS) {
        if (!allowOuterRimGuard) continue
        // Gentle 1px outer-tip H.264 ringing guard (enabled only for 'balanced' finish)
        if (l >= stats.ringMedLuma - 18) continue
        let hasStarNeighbor = false
        for (let dy = -1; dy <= 1 && !hasStarNeighbor; dy++) {
          const nmy = my + dy
          if (nmy < 0 || nmy >= mask.h) continue
          for (let dx = -1; dx <= 1; dx++) {
            const nmx = mx + dx
            if (nmx < 0 || nmx >= mask.w) continue
            if (clamp(mask.alpha[nmy * mask.w + nmx]! * strength, 0, STAR_MAX_ALPHA) > STAR_ALPHA_EPS * 2) {
              hasStarNeighbor = true
              break
            }
          }
        }
        if (!hasStarNeighbor) continue
        const deficit = stats.ringMedLuma - l
        const rimW = clamp((deficit - 14) / 36, 0, 0.72)
        for (let ch = 0; ch < 3; ch++) {
          const c = snap[idx + ch]!
          data[idx + ch] = clamp(Math.round(c + (bgMed[ch]! - c) * rimW), 0, 255)
        }
        touched++
        continue
      }

      const normA = clamp(a / stats.peakAlpha, 0, 1)
      const isNonText = l < stats.ringMedLuma + 25
      for (let ch = 0; ch < 3; ch++) {
        const c = snap[idx + ch]!
        const lifted = c + (isNonText ? dHatCh[ch]! : sharedDHat) * normA
        let restored = lifted
        if (isNonText && c < 22 && bgMed[ch]! > c + 6) {
          // On clipped dark channels (even near star tips), pull cleanly toward clean background median
          const clipW = clamp((24 - c) / 20, 0, 1)
          const targetBg = bgMed[ch]!
          const liftedClamped = Math.min(lifted, targetBg + 12)
          restored = liftedClamped * (1 - clipW) + targetBg * clipW
        } else if (isNonText && l < stats.ringMedLuma - 18 && bgMed[ch]! > c) {
          // Smoothly catch under-lifted low-alpha rim pixels (e.g. top tip of dark star)
          const tipLift = clamp((stats.ringMedLuma - 12 - l) / 42, 0, 0.72)
          restored = Math.max(lifted, c + (bgMed[ch]! - c) * tipLift)
        }
        data[idx + ch] = clamp(Math.round(restored), 0, 255)
      }
      touched++
    }
  }
  return touched > 0
}

/**
 * Stage 1: Per-Frame Presence Gate & Adaptive Gain Solver.
 * Prevents `(r - a * 255) / (1 - a)` from burning dark stars when the mark is
 * absent, faded, or occluded by dark banners/text.
 */
export function evaluateFrameWatermarkPresence(
  image: RawImageData,
  mask: StarAlphaMask,
  strength = 1,
): PresenceGateResult {
  const ring = computeSurroundingRingStats(image, mask, strength)
  const { ncc, excessLuma, sampleCount } = computeMaskTemplateNcc(image, mask, strength)
  if (sampleCount < 16) {
    return {
      present: false,
      gain: 0,
      templateNcc: 0,
      excessLuma: 0,
      ringStats: ring,
      reason: 'empty-mask',
    }
  }

  // If background is very bright (white sky/flash), additive white watermark signal is compressed
  const whiteHeadroom = Math.max(0, 255 - ring.meanLuma)
  if (whiteHeadroom < 8 && excessLuma < 2) {
    return {
      present: false,
      gain: 0,
      templateNcc: ncc,
      excessLuma,
      ringStats: ring,
      reason: 'absent',
    }
  }

  // Distinct negative-polarity / pre-burned dark 4-point star (validated with 4-ray symmetry
  // so dark circular logos, shadows, clothing, or text blocks are never falsely erased).
  if (ring.meanLuma >= 18) {
    const darkStats = computeRobustDarkStarStats(image, mask, strength)
    const rawDarkHit = ncc <= -0.35 && excessLuma < -10 && darkStats.fourRayBalanced
    const robustDarkHit =
      (darkStats.darkMapNcc >= 0.25 &&
        darkStats.ringMedianDelta <= -18 &&
        darkStats.darkFrac >= 0.55 &&
        darkStats.fourRayBalanced) ||
      (darkStats.ringMedianDelta <= -28 &&
        darkStats.darkFrac >= 0.70 &&
        darkStats.darkMapNcc >= 0.14 &&
        darkStats.fourRayStrong)
    if (rawDarkHit || robustDarkHit) {
      return {
        present: false,
        gain: 0,
        templateNcc: ncc,
        excessLuma,
        ringStats: ring,
        darkStats,
        reason: 'dark-burned',
      }
    }
  }

  // Strong negative polarity / dark occlusion (e.g. black subtitle banner covering sparkle)
  if (excessLuma < -4 || ncc < 0.08) {
    return {
      present: false,
      gain: 0,
      templateNcc: ncc,
      excessLuma,
      ringStats: ring,
      reason: excessLuma < -4 ? 'dark-occluded' : 'low-correlation',
    }
  }

  // Solve least-squares adaptive gain g_t in W - B ≈ g_t * α * (255 - B)
  const { width: W, height: H, data } = image
  const x0 = Math.max(0, mask.x)
  const y0 = Math.max(0, mask.y)
  const x1 = Math.min(W, mask.x + mask.w)
  const y1 = Math.min(H, mask.y + mask.h)

  let num = 0
  let den = 0
  let interiorPixels = 0
  for (let y = y0; y < y1; y++) {
    const my = y - mask.y
    for (let x = x0; x < x1; x++) {
      const mx = x - mask.x
      const a = clamp(mask.alpha[my * mask.w + mx]! * strength, 0, STAR_MAX_ALPHA)
      if (a <= STAR_ALPHA_EPS * 2) continue
      const idx = (y * W + x) * 4
      const l = lumaAt(data, idx)
      // Robust positive residual over ring background estimate
      const expectedStep = a * Math.max(12, 255 - ring.meanLuma)
      const observedStep = l - ring.meanLuma
      // Soft Huber-like cap so crisp bright objects crossing one ray don't blow up gain
      const clampedObs = clamp(observedStep, -expectedStep * 0.5, expectedStep * 1.45)
      num += clampedObs * expectedStep
      den += expectedStep * expectedStep
      interiorPixels++
    }
  }

  if (interiorPixels < 6 || den < 1e-4) {
    return {
      present: false,
      gain: 0,
      templateNcc: ncc,
      excessLuma,
      ringStats: ring,
      reason: 'empty-mask',
    }
  }

  const rawGain = num / den
  // Very weak signal on unoccluded frame -> treat as faded/absent so we never burn in noise
  if (rawGain < 0.14 || (ncc < 0.20 && rawGain < 0.35)) {
    return {
      present: false,
      gain: 0,
      templateNcc: ncc,
      excessLuma,
      ringStats: ring,
      reason: rawGain < 0.14 ? 'absent' : 'low-correlation',
    }
  }

  // On dark backgrounds with high ring variance / low floor, cap gain gently if NCC is modest
  const safeMaxGain = ring.meanLuma < 28 && ncc < 0.55 ? 0.85 : 1.15
  const gain = clamp(rawGain, 0.15, safeMaxGain)

  return {
    present: true,
    gain,
    templateNcc: ncc,
    excessLuma,
    ringStats: ring,
    reason: 'active',
  }
}

/**
 * Compute mean Sobel gradient magnitude on the outer mask perimeter vs. clean ring.
 */
function computeSobelSeamRatio(image: RawImageData, mask: StarAlphaMask, strength = 1): number {
  const { width: W, height: H, data } = image
  const x0 = Math.max(1, mask.x - 4)
  const y0 = Math.max(1, mask.y - 4)
  const x1 = Math.min(W - 1, mask.x + mask.w + 4)
  const y1 = Math.min(H - 1, mask.y + mask.h + 4)

  const alphaAt = (x: number, y: number): number => {
    const mx = x - mask.x
    const my = y - mask.y
    if (mx < 0 || mx >= mask.w || my < 0 || my >= mask.h) return 0
    return clamp(mask.alpha[my * mask.w + mx]! * strength, 0, STAR_MAX_ALPHA)
  }

  let seamSum = 0
  let seamCnt = 0
  let ringSum = 0
  let ringCnt = 0

  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const l = (px: number, py: number) => lumaAt(data, (py * W + px) * 4)
      const gx =
        -l(x - 1, y - 1) - 2 * l(x - 1, y) - l(x - 1, y + 1) +
        l(x + 1, y - 1) + 2 * l(x + 1, y) + l(x + 1, y + 1)
      const gy =
        -l(x - 1, y - 1) - 2 * l(x, y - 1) - l(x + 1, y - 1) +
        l(x - 1, y + 1) + 2 * l(x, y + 1) + l(x + 1, y + 1)
      const mag = Math.hypot(gx, gy) * 0.25

      const a = alphaAt(x, y)
      const touchesOutside =
        a > STAR_ALPHA_EPS &&
        (alphaAt(x - 1, y) <= STAR_ALPHA_EPS ||
          alphaAt(x + 1, y) <= STAR_ALPHA_EPS ||
          alphaAt(x, y - 1) <= STAR_ALPHA_EPS ||
          alphaAt(x, y + 1) <= STAR_ALPHA_EPS)
      if (touchesOutside) {
        seamSum += mag
        seamCnt++
      } else if (a <= STAR_ALPHA_EPS) {
        ringSum += mag
        ringCnt++
      }
    }
  }

  const meanSeam = seamCnt > 0 ? seamSum / seamCnt : 0
  const meanRing = ringCnt > 0 ? ringSum / ringCnt : 0
  if (meanRing < 1.5) return meanSeam / 6 // normalize on flat regions
  return meanSeam / Math.max(2.0, meanRing)
}

function computeTemporalFlickerDelta(
  cur: RawImageData,
  prev: RawImageData | undefined,
  mask: StarAlphaMask,
  strength = 1,
): number {
  if (!prev || prev.width !== cur.width || prev.height !== cur.height) return 0
  const { width: W, height: H } = cur
  const x0 = Math.max(0, mask.x - 5)
  const y0 = Math.max(0, mask.y - 5)
  const x1 = Math.min(W, mask.x + mask.w + 5)
  const y1 = Math.min(H, mask.y + mask.h + 5)

  let inDiff = 0
  let inCnt = 0
  let outDiff = 0
  let outCnt = 0
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const mx = x - mask.x
      const my = y - mask.y
      const inPatch = mx >= 0 && mx < mask.w && my >= 0 && my < mask.h
      const a = inPatch ? clamp(mask.alpha[my * mask.w + mx]! * strength, 0, STAR_MAX_ALPHA) : 0
      const idx = (y * W + x) * 4
      const dl = Math.abs(lumaAt(cur.data, idx) - lumaAt(prev.data, idx))
      if (a > STAR_ALPHA_EPS) {
        inDiff += dl
        inCnt++
      } else {
        outDiff += dl
        outCnt++
      }
    }
  }
  const meanIn = inCnt > 0 ? inDiff / inCnt : 0
  const meanOut = outCnt > 0 ? outDiff / outCnt : 0
  return Math.max(0, meanIn - meanOut)
}

/**
 * Stage 3: Closed-Loop Post-Removal Residual Visibility Validator.
 */
export function validateCleanedRoi(
  cleaned: RawImageData,
  mask: StarAlphaMask,
  opts: {
    strength?: number
    prevCleaned?: RawImageData
    originalHadMark?: boolean
  } = {},
): ResidualQaResult {
  const strength = opts.strength ?? 1
  const ring = computeSurroundingRingStats(cleaned, mask, strength)
  const { ncc: residualNcc, excessLuma } = computeMaskTemplateNcc(cleaned, mask, strength)
  const sobelSeamScore = computeSobelSeamRatio(cleaned, mask, strength)
  const temporalFlickerDelta = computeTemporalFlickerDelta(cleaned, opts.prevCleaned, mask, strength)

  // Dark-underflow drop: positive when ROI collapsed below surrounding ring luminance
  const darkUnderflowDrop = Math.max(0, ring.meanLuma - (ring.meanLuma + excessLuma))
  const isBurnInRisk =
    (excessLuma < -Math.max(12, ring.stdLuma * 1.15) && residualNcc < -0.18) ||
    residualNcc < -0.34
  const isGhost = residualNcc > 0.28 && excessLuma > Math.max(5.5, ring.stdLuma * 0.45)

  let score = 100
  score -= Math.min(45, Math.abs(residualNcc) * 62)
  score -= Math.min(35, Math.max(0, darkUnderflowDrop - 4) * 1.9)
  score -= Math.min(18, Math.max(0, sobelSeamScore - 1.35) * 10)
  score -= Math.min(15, Math.max(0, temporalFlickerDelta - 3.5) * 2.2)
  score = Math.round(clamp(score, 0, 100))

  const status: ResidualQaStatus = isBurnInRisk
    ? 'burn-in-risk'
    : isGhost
      ? 'ghost'
      : 'clean'

  const passed = status === 'clean' && score >= 62
  const recommendedAction: ResidualQaResult['recommendedAction'] = isBurnInRisk
    ? opts.originalHadMark
      ? 'escalate-temporal'
      : 'bypass'
    : isGhost
      ? 'escalate-temporal'
      : 'accept'

  return {
    passed,
    status,
    score,
    darkUnderflowDrop: Number(darkUnderflowDrop.toFixed(2)),
    residualNcc: Number(residualNcc.toFixed(3)),
    sobelSeamScore: Number(sobelSeamScore.toFixed(2)),
    temporalFlickerDelta: Number(temporalFlickerDelta.toFixed(2)),
    recommendedAction,
  }
}

/**
 * Compute scene-cut MAD outside the mask patch to prevent cross-cut ghosting.
 */
export function computeOutsideSceneDelta(
  a: RawImageData,
  b: RawImageData,
  mask?: StarAlphaMask | null,
): number {
  if (a.width !== b.width || a.height !== b.height) return 255
  const { width: W, height: H } = a
  const step = Math.max(1, Math.floor(Math.min(W, H) / 48))
  let diffSum = 0
  let count = 0
  for (let y = 0; y < H; y += step) {
    for (let x = 0; x < W; x += step) {
      if (mask && x >= mask.x && x < mask.x + mask.w && y >= mask.y && y < mask.y + mask.h) {
        continue
      }
      const idx = (y * W + x) * 4
      diffSum +=
        (Math.abs(a.data[idx]! - b.data[idx]!) +
          Math.abs(a.data[idx + 1]! - b.data[idx + 1]!) +
          Math.abs(a.data[idx + 2]! - b.data[idx + 2]!)) /
        3
      count++
    }
  }
  return count > 0 ? diffSum / count : 0
}

/**
 * Stage 2: Motion-Aware Sliding-Window Temporal Background Propagator.
 * Transplants real unoccluded pixels from neighbor frames (with local block-matching
 * alignment and automatic scene-cut resets) strictly inside the tight mask silhouette.
 */
export class TemporalFramePropagator {
  private readonly maxFrames: number
  private readonly sceneCutThreshold: number
  private buffer: Array<{ frameIdx: number; data: Uint8ClampedArray; width: number; height: number }> = []
  private lastSceneCut = false
  public sceneCutsDetected = 0

  constructor(opts: { windowRadius?: number; sceneCutThreshold?: number } = {}) {
    this.maxFrames = Math.max(3, (opts.windowRadius ?? 4) * 2 + 1)
    this.sceneCutThreshold = opts.sceneCutThreshold ?? 28
  }

  public reset(): void {
    this.buffer = []
    this.lastSceneCut = false
  }

  public get lastFrameWasSceneCut(): boolean {
    return this.lastSceneCut
  }

  public getLastFrame(): RawImageData | undefined {
    const f = this.buffer[this.buffer.length - 1]
    return f ? { data: f.data, width: f.width, height: f.height } : undefined
  }

  /** Record a frame patch/frame into the sliding buffer, resetting automatically on scene cuts. */
  public pushFrame(frameIdx: number, frame: RawImageData, mask?: StarAlphaMask | null): boolean {
    const prev = this.buffer[this.buffer.length - 1]
    let sceneCut = false
    if (prev) {
      const delta = computeOutsideSceneDelta(
        { data: prev.data, width: prev.width, height: prev.height },
        frame,
        mask,
      )
      if (delta >= this.sceneCutThreshold) {
        sceneCut = true
        this.buffer = []
        this.sceneCutsDetected++
      }
    }
    this.lastSceneCut = sceneCut
    this.buffer.push({
      frameIdx,
      data: new Uint8ClampedArray(frame.data),
      width: frame.width,
      height: frame.height,
    })
    if (this.buffer.length > this.maxFrames) {
      this.buffer.shift()
    }
    return sceneCut
  }

  /**
   * Transplant motion-aligned clean background pixels from buffered neighbor frames
   * strictly inside `mask`, falling back to local ring-guided fill + deterministic micro-grain.
   */
  public propagateIntoMask(
    target: RawImageData,
    mask: StarAlphaMask,
    strength: number,
    frameIdx: number,
  ): boolean {
    const { width: W, height: H, data } = target
    const neighbors = this.buffer.filter(
      (b) => b.frameIdx !== frameIdx && b.width === W && b.height === H,
    )
    if (neighbors.length === 0) return false

    const x0 = Math.max(0, mask.x)
    const y0 = Math.max(0, mask.y)
    const x1 = Math.min(W, mask.x + mask.w)
    const y1 = Math.min(H, mask.y + mask.h)

    const isInMaskOrHalo = (px: number, py: number): boolean => {
      for (let dy = -1; dy <= 1; dy++) {
        const nmy = py + dy - mask.y
        if (nmy < 0 || nmy >= mask.h) continue
        for (let dx = -1; dx <= 1; dx++) {
          const nmx = px + dx - mask.x
          if (nmx < 0 || nmx >= mask.w) continue
          if (clamp(mask.alpha[nmy * mask.w + nmx]! * strength, 0, STAR_MAX_ALPHA) > STAR_ALPHA_EPS) {
            return true
          }
        }
      }
      return false
    }

    // Choose best motion-aligned neighbor frame via ring SAD over (dx, dy) ∈ [-6..6]
    let bestNeighbor: { data: Uint8ClampedArray; dx: number; dy: number; cost: number } | null = null
    for (const nb of neighbors) {
      // Coarse step-2 search then local step-1 refinement
      let bestDx = 0
      let bestDy = 0
      let bestSad = Number.POSITIVE_INFINITY

      const evalShift = (dx: number, dy: number): number => {
        let sad = 0
        let cnt = 0
        const rx0 = Math.max(0, mask.x - 4)
        const ry0 = Math.max(0, mask.y - 4)
        const rx1 = Math.min(W, mask.x + mask.w + 4)
        const ry1 = Math.min(H, mask.y + mask.h + 4)
        for (let y = ry0; y < ry1; y += 2) {
          const ny = y + dy
          if (ny < 0 || ny >= H) continue
          for (let x = rx0; x < rx1; x += 2) {
            const nx = x + dx
            if (nx < 0 || nx >= W) continue
            if (isInMaskOrHalo(x, y) || isInMaskOrHalo(nx, ny)) continue
            const ci = (y * W + x) * 4
            const ni = (ny * W + nx) * 4
            sad +=
              Math.abs(data[ci]! - nb.data[ni]!) +
              Math.abs(data[ci + 1]! - nb.data[ni + 1]!) +
              Math.abs(data[ci + 2]! - nb.data[ni + 2]!)
            cnt++
          }
        }
        return cnt > 0 ? sad / (cnt * 3) : Number.POSITIVE_INFINITY
      }

      for (let dy = -6; dy <= 6; dy += 2) {
        for (let dx = -6; dx <= 6; dx += 2) {
          const cost = evalShift(dx, dy)
          if (cost < bestSad) {
            bestSad = cost
            bestDx = dx
            bestDy = dy
          }
        }
      }
      for (let dy = bestDy - 1; dy <= bestDy + 1; dy++) {
        for (let dx = bestDx - 1; dx <= bestDx + 1; dx++) {
          const cost = evalShift(dx, dy)
          if (cost < bestSad) {
            bestSad = cost
            bestDx = dx
            bestDy = dy
          }
        }
      }

      // Skip zero-motion neighbors whose shifted source is still inside the exact same static mark
      const isStaticZero = bestDx === 0 && bestDy === 0
      const effectiveCost = isStaticZero ? bestSad + 18 : bestSad
      if (effectiveCost < 24 && (!bestNeighbor || effectiveCost < bestNeighbor.cost)) {
        bestNeighbor = { data: nb.data, dx: bestDx, dy: bestDy, cost: effectiveCost }
      }
    }

    if (!bestNeighbor) return false

    // Transplant only unmasked neighbor pixels (never copy watermark back onto itself!)
    let transplanted = 0
    const ring = computeSurroundingRingStats(target, mask, strength)
    const grainAmp = clamp(ring.stdLuma * 0.08, 0, 2.5)
    for (let y = y0; y < y1; y++) {
      const my = y - mask.y
      for (let x = x0; x < x1; x++) {
        const mx = x - mask.x
        const a = clamp(mask.alpha[my * mask.w + mx]! * strength, 0, STAR_MAX_ALPHA)
        if (a <= STAR_ALPHA_EPS) continue
        const nx = x + bestNeighbor.dx
        const ny = y + bestNeighbor.dy
        if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue
        // Exclude dilated 1px halo around mask silhouette so H.264 rim ringing never propagates back in
        if (isInMaskOrHalo(nx, ny)) continue

        const di = (y * W + x) * 4
        const si = (ny * W + nx) * 4
        const grain = hashGrain(frameIdx, x, y) * grainAmp
        const w = clamp(a * 1.4, 0.35, 1)
        data[di] = clamp(Math.round(data[di]! * (1 - w) + (bestNeighbor.data[si]! + grain) * w), 0, 255)
        data[di + 1] = clamp(Math.round(data[di + 1]! * (1 - w) + (bestNeighbor.data[si + 1]! + grain) * w), 0, 255)
        data[di + 2] = clamp(Math.round(data[di + 2]! * (1 - w) + (bestNeighbor.data[si + 2]! + grain) * w), 0, 255)
        transplanted++
      }
    }
    return transplanted > 0
  }
}

/** Local deterministic boundary-weighted PatchMatch fallback strictly inside tight mask silhouette. */
function applyRingGuidedMaskFallback(
  image: RawImageData,
  mask: StarAlphaMask,
  strength: number,
  frameIdx: number,
  ring: RingStats,
): void {
  const { width: W, height: H, data } = image
  const x0 = Math.max(0, mask.x)
  const y0 = Math.max(0, mask.y)
  const x1 = Math.min(W, mask.x + mask.w)
  const y1 = Math.min(H, mask.y + mask.h)
  const grainAmp = clamp(ring.stdLuma * 0.06, 0, 2.0)

  const snap = new Uint8ClampedArray(data)
  for (let y = y0; y < y1; y++) {
    const my = y - mask.y
    for (let x = x0; x < x1; x++) {
      const mx = x - mask.x
      const a = clamp(mask.alpha[my * mask.w + mx]! * strength, 0, STAR_MAX_ALPHA)
      if (a <= STAR_ALPHA_EPS) continue
      let sr = 0
      let sg = 0
      let sb = 0
      let ws = 0
      // Sample nearby clean context pixels outside mask silhouette (strictly local ring)
      for (let dy = -6; dy <= 6; dy += 2) {
        const ny = y + dy
        if (ny < 0 || ny >= H) continue
        const nmy = ny - mask.y
        for (let dx = -6; dx <= 6; dx += 2) {
          const nx = x + dx
          if (nx < 0 || nx >= W) continue
          const nmx = nx - mask.x
          const na =
            nmx >= 0 && nmx < mask.w && nmy >= 0 && nmy < mask.h
              ? clamp(mask.alpha[nmy * mask.w + nmx]! * strength, 0, STAR_MAX_ALPHA)
              : 0
          if (na > STAR_ALPHA_EPS) continue
          const w = 1 / (dx * dx + dy * dy + 1)
          const si = (ny * W + nx) * 4
          sr += snap[si]! * w
          sg += snap[si + 1]! * w
          sb += snap[si + 2]! * w
          ws += w
        }
      }
      const di = (y * W + x) * 4
      const grain = hashGrain(frameIdx, x, y) * grainAmp
      if (ws > 0) {
        const blend = clamp(a * 1.15, 0.25, 0.96)
        data[di] = clamp(Math.round(snap[di]! * (1 - blend) + (sr / ws + grain) * blend), 0, 255)
        data[di + 1] = clamp(Math.round(snap[di + 1]! * (1 - blend) + (sg / ws + grain) * blend), 0, 255)
        data[di + 2] = clamp(Math.round(snap[di + 2]! * (1 - blend) + (sb / ws + grain) * blend), 0, 255)
      }
    }
  }
}

/** Build a tight 1px-dilated binary star silhouette for healing pre-burned dark marks strictly inside the star. */
function buildTightStarBinaryMask(mask: StarAlphaMask, strength: number): Uint8Array {
  const { w, h, alpha } = mask
  const raw = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) {
    if (alpha[i]! * strength > 0.04) raw[i] = 1
  }
  const dilated = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!raw[y * w + x]) continue
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy
        if (ny < 0 || ny >= h) continue
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx
          if (nx < 0 || nx >= w) continue
          dilated[ny * w + nx] = 1
        }
      }
    }
  }
  return dilated
}

/**
 * Full 3-Stage Hybrid Watermark Cleanup Pipeline (used by preview, export, and tests):
 *   1. Presence Gate & Adaptive Gain Solver (never burns in black stars; heals pre-burned dark stars when enabled!)
 *   2. Finish-aware Reverse-Alpha with dark-underflow luminance floor guard
 *   3. Closed-Loop Residual QA Validator + automatic Temporal Propagation / Ring Fallback escalation
 */
export function cleanFrameWithHybridPipeline(
  image: RawImageData,
  mask: StarAlphaMask,
  opts: {
    strength?: number
    finish?: StarFinishMode
    isVideo?: boolean
    frameIdx?: number
    propagator?: TemporalFramePropagator
    prevCleaned?: RawImageData
    healDarkMarks?: boolean
  } = {},
): HybridCleanupOutcome {
  const strength = opts.strength ?? 1
  const finish: StarFinishMode = opts.finish ?? (opts.isVideo ? 'balanced' : 'optical')
  const frameIdx = opts.frameIdx ?? 0
  const healDarkMarks = opts.healDarkMarks !== false
  // Lazily snapshot only on video paths (avoids +160 MB RAM copy on 40 MP still images)
  const originalSnap = opts.isVideo ? new Uint8ClampedArray(image.data) : null

  // Track scene cuts before cleaning
  const sceneCutDetected = opts.propagator ? opts.propagator.pushFrame(frameIdx, image, mask) : false
  const prevCleanRef = sceneCutDetected ? undefined : opts.prevCleaned

  // Stage 1: Per-Frame Presence Gate & Adaptive Gain Solver
  const presence = evaluateFrameWatermarkPresence(image, mask, strength)
  if (opts.isVideo && !presence.present && originalSnap) {
    const origQa = validateCleanedRoi(image, mask, {
      strength,
      prevCleaned: prevCleanRef,
      originalHadMark: false,
    })

    // Heal pre-burned negative-polarity dark 4-point star strictly inside silhouette:
    // 1. Exact channel-clamped darkness inverse (preserves crisp text strokes crossing the star!)
    // 2. Motion-aligned temporal neighbor propagation (when buffer has clean unoccluded pixels)
    // 3. Criminisi structure-guided exemplar fallback (for opaque black stamped marks)
    if (presence.reason === 'dark-burned' && healDarkMarks) {
      const candidate: RawImageData = {
        width: image.width,
        height: image.height,
        data: new Uint8ClampedArray(originalSnap),
      }
      const inverseApplied = reconstructDarkBurnedStar(
        candidate,
        mask,
        strength,
        presence.darkStats,
        finish === 'balanced',
      )
      let healedQa = inverseApplied
        ? validateCleanedRoi(candidate, mask, {
            strength,
            prevCleaned: prevCleanRef,
            originalHadMark: true,
          })
        : origQa
      let usedTemporalHeal = false

      if (!inverseApplied || !healedQa.passed) {
        const propCand: RawImageData = {
          width: image.width,
          height: image.height,
          data: new Uint8ClampedArray(originalSnap),
        }
        const propagated = opts.propagator
          ? opts.propagator.propagateIntoMask(propCand, mask, strength, frameIdx)
          : false
        if (propagated) {
          const propQa = validateCleanedRoi(propCand, mask, {
            strength,
            prevCleaned: prevCleanRef,
            originalHadMark: true,
          })
          if (propQa.score > healedQa.score + 3) {
            candidate.data.set(propCand.data)
            healedQa = propQa
            usedTemporalHeal = true
          }
        }
      }

      // Only escalate to Criminisi fill if exact inverse didn't already yield a strong clean result,
      // avoiding smearing crisp bright text strokes that pass across the dark star.
      if ((!inverseApplied || healedQa.score < origQa.score + 8) && !healedQa.passed) {
        const crimCand: RawImageData = {
          width: image.width,
          height: image.height,
          data: new Uint8ClampedArray(originalSnap),
        }
        const starBin = buildTightStarBinaryMask(mask, strength)
        inpaintMaskedRegion(crimCand, mask.x, mask.y, mask.w, mask.h, starBin, 'patch', {
          patchRadius: 3,
          innerFeatherPx: 1,
          searchRadius: 24,
        })
        const crimQa = validateCleanedRoi(crimCand, mask, {
          strength,
          prevCleaned: prevCleanRef,
          originalHadMark: true,
        })
        if (crimQa.score > healedQa.score + 4) {
          candidate.data.set(crimCand.data)
          healedQa = crimQa
          usedTemporalHeal = false
        }
      }

      if (healedQa.status !== 'burn-in-risk' && healedQa.score > origQa.score) {
        image.data.set(candidate.data)
        return {
          presence,
          qa: healedQa,
          bypassed: false,
          escalated: true,
          usedTemporal: usedTemporalHeal,
          sceneCutDetected,
          healedDark: true,
        }
      }
    }

    return {
      presence,
      qa: origQa,
      bypassed: true,
      escalated: false,
      usedTemporal: false,
      sceneCutDetected,
      healedDark: false,
    }
  }

  const effectiveStrength = opts.isVideo ? clamp(strength * presence.gain, 0.12, 1.35) : strength
  const isDarkScene = presence.ringStats.meanLuma < 42

  // Stage 2a: Primary optical reverse alpha-blending with strict dark-underflow guard
  removeWithAlphaMap(image, mask, effectiveStrength, finish, {
    ringFloorLuma: presence.ringStats.floorLuma,
    disableRimOnDark: isDarkScene && opts.isVideo,
  })

  // Stage 3: Closed-Loop Residual QA Validation
  let qa = validateCleanedRoi(image, mask, {
    strength: effectiveStrength,
    prevCleaned: prevCleanRef,
    originalHadMark: presence.present,
  })

  let escalated = false
  let usedTemporal = false

  if (opts.isVideo && !qa.passed && originalSnap) {
    // Try escalating to temporal motion-aligned background propagation + ring fallback from ORIGINAL frame
    const candidate: RawImageData = {
      width: image.width,
      height: image.height,
      data: new Uint8ClampedArray(originalSnap),
    }
    const propagated = opts.propagator
      ? opts.propagator.propagateIntoMask(candidate, mask, strength, frameIdx)
      : false
    if (!propagated) {
      applyRingGuidedMaskFallback(candidate, mask, strength, frameIdx, presence.ringStats)
    }
    const escQa = validateCleanedRoi(candidate, mask, {
      strength,
      prevCleaned: prevCleanRef,
      originalHadMark: presence.present,
    })

    if (escQa.score >= qa.score || qa.status === 'burn-in-risk') {
      image.data.set(candidate.data)
      qa = escQa
      escalated = true
      usedTemporal = propagated
    }

    // Final safety guarantee: never deliver a dark-star burn-in worse than untouched frame
    if (qa.status === 'burn-in-risk') {
      image.data.set(originalSnap)
      qa = validateCleanedRoi(image, mask, {
        strength,
        prevCleaned: prevCleanRef,
        originalHadMark: false,
      })
      return {
        presence,
        qa,
        bypassed: true,
        escalated: true,
        usedTemporal: false,
        sceneCutDetected,
      }
    }
  }

  return {
    presence,
    qa,
    bypassed: false,
    escalated,
    usedTemporal,
    sceneCutDetected,
  }
}

/** Aggregate per-frame Residual QA telemetry across a whole video export. */
export class WatermarkQaAggregator {
  private framesEvaluated = 0
  private cleanFrames = 0
  private ghostFrames = 0
  private burnInRiskFrames = 0
  private bypassedFrames = 0
  private escalatedFrames = 0
  private healedDarkFrames = 0
  private sceneCutsDetected = 0
  private scoreSum = 0
  private minScore = 100
  private maxAbsResidualNcc = 0
  private maxDarkUnderflowDrop = 0
  private maxSobelSeamScore = 0
  private maxTemporalFlickerDelta = 0

  public record(outcome: HybridCleanupOutcome): void {
    this.framesEvaluated++
    if (outcome.qa.status === 'clean') this.cleanFrames++
    else if (outcome.qa.status === 'ghost') this.ghostFrames++
    else this.burnInRiskFrames++
    if (outcome.bypassed) this.bypassedFrames++
    if (outcome.escalated) this.escalatedFrames++
    if (outcome.healedDark) this.healedDarkFrames++
    if (outcome.sceneCutDetected) this.sceneCutsDetected++
    this.scoreSum += outcome.qa.score
    this.minScore = Math.min(this.minScore, outcome.qa.score)
    this.maxAbsResidualNcc = Math.max(this.maxAbsResidualNcc, Math.abs(outcome.qa.residualNcc))
    this.maxDarkUnderflowDrop = Math.max(this.maxDarkUnderflowDrop, outcome.qa.darkUnderflowDrop)
    this.maxSobelSeamScore = Math.max(this.maxSobelSeamScore, outcome.qa.sobelSeamScore)
    this.maxTemporalFlickerDelta = Math.max(this.maxTemporalFlickerDelta, outcome.qa.temporalFlickerDelta)
  }

  public summary(): WatermarkQaAggregate {
    const n = this.framesEvaluated
    const avgScore = n > 0 ? Math.round(this.scoreSum / n) : 100
    return {
      framesEvaluated: n,
      cleanFrames: this.cleanFrames,
      ghostFrames: this.ghostFrames,
      burnInRiskFrames: this.burnInRiskFrames,
      bypassedFrames: this.bypassedFrames,
      escalatedFrames: this.escalatedFrames,
      healedDarkFrames: this.healedDarkFrames,
      sceneCutsDetected: this.sceneCutsDetected,
      avgScore,
      minScore: n > 0 ? this.minScore : 100,
      maxAbsResidualNcc: Number(this.maxAbsResidualNcc.toFixed(3)),
      maxDarkUnderflowDrop: Number(this.maxDarkUnderflowDrop.toFixed(2)),
      maxSobelSeamScore: Number(this.maxSobelSeamScore.toFixed(2)),
      maxTemporalFlickerDelta: Number(this.maxTemporalFlickerDelta.toFixed(2)),
      passed: this.burnInRiskFrames === 0 && avgScore >= 70,
    }
  }
}

