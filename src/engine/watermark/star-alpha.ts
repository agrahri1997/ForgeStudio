/**
 * Clean-room MIT optical watermark solver & reverse alpha compositor
 * for visible 4-pointed corner sparkles (Gemini / Imagen / Veo).
 *
 * Physics:
 *   W(x, y) = alpha(x, y) * 255 + (1 - alpha(x, y)) * I(x, y)
 * Inverting strictly where alpha > ALPHA_EPS preserves 100% of textures,
 * waves, and backside text while leaving pixels outside the star silhouette
 * bit-for-bit untouched. Zero neural networks, zero external dependencies,
 * deterministic on identical inputs.
 */
import type { RawImageData } from './inpaint-core'

export const STAR_ALPHA_EPS = 0.015
export const STAR_MAX_ALPHA = 0.94
export const DEFAULT_ASTROID_EXPONENT = 0.68

export type StarFinishMode = 'balanced' | 'optical' | 'textured' | 'smooth'
export type WatermarkPresetHint = 'gemini-image' | 'gemini-video' | 'bottom-left'

export interface RemoveAlphaOptions {
  /** Optional safe local clean-ring floor luminance (0..255) to prevent black-star burn-in. */
  ringFloorLuma?: number
  /** When true, skip perimeter rim smoothing on dark scenes so dim backgrounds stay crisp. */
  disableRimOnDark?: boolean
}

export interface StarAlphaMask {
  /** Patch top-left X in full-frame pixels */
  x: number
  /** Patch top-left Y in full-frame pixels */
  y: number
  w: number
  h: number
  /** Fitted star center in full-frame pixels */
  cx: number
  cy: number
  radius: number
  exponent: number
  peakAlpha: number
  /** Detection confidence in [0, 1] */
  confidence: number
  corner: 'bottom-right' | 'bottom-left'
  source: 'temporal-video' | 'single-frame' | 'bounded-roi-image' | 'bounded-roi-video'
  /** Row-major w * h matte in [0, 0.94]; 0 outside star silhouette */
  alpha: Float32Array
  /** True when the detected silhouette represents a solid opaque logo/badge. */
  isOpaque?: boolean
  /** Optional preset prior used during guided detection. */
  presetHint?: WatermarkPresetHint
}

export interface SparkleDetectionResult {
  detected: boolean
  mask: StarAlphaMask | null
  elapsedMs: number
  reason?: string
}

export interface StarAdjustment {
  dx?: number
  dy?: number
  scale?: number
  strength?: number
}

export interface VideoCalibrationInput {
  /** Evenly sampled corner ROIs or full frames (RGBA, identical dimensions). */
  frames: RawImageData[]
  /** Offset of the cropped ROI in full-frame coordinates (default 0, 0). */
  roiOffsetX?: number
  roiOffsetY?: number
  fullWidth: number
  fullHeight: number
  /** Corner hint for guided/preset scans ('auto' scans both bottom corners). */
  corner?: 'bottom-right' | 'bottom-left' | 'auto'
  /** Optional preset prior ('gemini-image' | 'gemini-video' | 'bottom-left'). */
  presetHint?: WatermarkPresetHint
}

interface CornerCandidate {
  corner: 'bottom-right' | 'bottom-left'
  cx: number
  cy: number
  radius: number
  score: number
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

/**
 * Normalized 4-pointed astroid silhouette in [0, 1]:
 *   (|dx| / r)^p + (|dy| / r)^p <= 1
 */
export function evalAstroidSupport(
  dx: number,
  dy: number,
  radius: number,
  exponent = DEFAULT_ASTROID_EXPONENT,
): number {
  if (radius <= 0) return 0
  const ax = Math.abs(dx) / radius
  const ay = Math.abs(dy) / radius
  if (ax > 1.03 || ay > 1.03) return 0
  const dist = Math.pow(ax, exponent) + Math.pow(ay, exponent)
  if (dist <= 0.96) return 1
  if (dist >= 1.025) return 0
  return clamp((1.025 - dist) / 0.065, 0, 1)
}

function getCornerRoi(W: number, H: number, corner: 'bottom-right' | 'bottom-left') {
  const frac = Math.max(W, H) < 320 ? 0.45 : 0.28
  const roiW = Math.min(W, Math.max(40, Math.ceil(W * frac)))
  const roiH = Math.min(H, Math.max(40, Math.ceil(H * frac)))
  const x0 = corner === 'bottom-right' ? W - roiW : 0
  const y0 = H - roiH
  return { x0, y0, w: roiW, h: roiH }
}

function extractRoiLuma(img: RawImageData, x0: number, y0: number, rw: number, rh: number): Float32Array {
  const out = new Float32Array(rw * rh)
  const { width: W, data } = img
  for (let y = 0; y < rh; y++) {
    let src = ((y0 + y) * W + x0) * 4
    let dst = y * rw
    for (let x = 0; x < rw; x++, src += 4, dst++) {
      out[dst] = 0.299 * data[src]! + 0.587 * data[src + 1]! + 0.114 * data[src + 2]!
    }
  }
  return out
}

function downsampleLuma(src: Float32Array, w: number, h: number, factor: number): { data: Float32Array; w: number; h: number } {
  if (factor <= 1) return { data: src, w, h }
  const dw = Math.max(16, Math.floor(w / factor))
  const dh = Math.max(16, Math.floor(h / factor))
  const out = new Float32Array(dw * dh)
  const area = factor * factor
  for (let y = 0; y < dh; y++) {
    const sy0 = y * factor
    for (let x = 0; x < dw; x++) {
      const sx0 = x * factor
      let sum = 0
      for (let dy = 0; dy < factor; dy++) {
        const row = (sy0 + dy) * w + sx0
        for (let dx = 0; dx < factor; dx++) sum += src[row + dx]!
      }
      out[y * dw + x] = sum / area
    }
  }
  return { data: out, w: dw, h: dh }
}

/** Build candidate radii covering Gemini/Imagen & Veo sparkle sizes cleanly. */
function buildCandidateRadii(fullW: number, fullH: number, roiW: number, roiH: number): number[] {
  const minSide = Math.min(fullW, fullH)
  const maxR = Math.min(82, Math.floor(Math.min(roiW, roiH) * 0.42))
  const raw = [
    20,
    24,
    28,
    36,
    48,
    Math.round(minSide * 0.022),
    Math.round(minSide * 0.03),
    Math.round(minSide * 0.036),
    Math.round(minSide * 0.045),
    Math.round(minSide * 0.055),
  ]
    .filter((r) => r >= 10 && r <= maxR)
    .sort((a, b) => a - b)

  const unique: number[] = []
  for (const r of raw) {
    if (unique.length === 0 || Math.abs(r - unique[unique.length - 1]!) >= 2) unique.push(r)
  }
  return unique.length > 0 ? unique : [Math.max(8, Math.floor(Math.min(roiW, roiH) * 0.25))]
}

interface SparseKernel {
  half: number
  offsets: Int32Array
  weights: Float32Array
  normK: number
}

const kernelCache = new Map<string, SparseKernel>()

function buildAstroidKernel(radius: number, exponent = DEFAULT_ASTROID_EXPONENT): SparseKernel {
  const key = `${radius.toFixed(2)}_${exponent}`
  const cached = kernelCache.get(key)
  if (cached) return cached
  const half = Math.max(4, Math.ceil(radius * 1.15))
  const side = half * 2 + 1
  const raw = new Float32Array(side * side)
  let sum = 0
  for (let dy = -half; dy <= half; dy++) {
    for (let dx = -half; dx <= half; dx++) {
      const s = evalAstroidSupport(dx, dy, radius, exponent)
      raw[(dy + half) * side + (dx + half)] = s
      sum += s
    }
  }
  const mean = sum / (side * side)
  const offs: number[] = []
  const wgts: number[] = []
  let sq = 0
  for (let i = 0; i < raw.length; i++) {
    const v = raw[i]! - mean
    sq += v * v
    offs.push(i)
    wgts.push(v)
  }
  const built: SparseKernel = {
    half,
    offsets: Int32Array.from(offs),
    weights: Float32Array.from(wgts),
    normK: Math.sqrt(sq) + 1e-6,
  }
  if (kernelCache.size > 64) kernelCache.clear()
  kernelCache.set(key, built)
  return built
}

/** Fast zero-mean NCC scan returning top distinct candidate peaks in one ROI. */
function scanCornerRoiCandidates(
  luma: Float32Array,
  rw: number,
  rh: number,
  x0: number,
  y0: number,
  corner: 'bottom-right' | 'bottom-left',
  fullW: number,
  fullH: number,
): CornerCandidate[] {
  const maxDim = Math.max(rw, rh)
  const ds = maxDim > 280 ? Math.ceil(maxDim / 260) : 1
  const scaled = downsampleLuma(luma, rw, rh, ds)
  const sw = scaled.w
  const sh = scaled.h
  const sluma = scaled.data

  const fullRadii = buildCandidateRadii(fullW, fullH, rw, rh)
  const allPeaks: CornerCandidate[] = []

  for (const rFull of fullRadii) {
    const rDs = rFull / ds
    if (rDs < 4) continue
    const kern = buildAstroidKernel(rDs)
    const half = kern.half
    const side = half * 2 + 1
    if (sw <= side || sh <= side) continue

    const stride = Math.min(sw, sh) > 90 ? 2 : 1
    const nPix = side * side
    const scaleTop: CornerCandidate[] = []

    for (let cy = half + 1; cy < sh - half - 1; cy += stride) {
      for (let cx = half + 1; cx < sw - half - 1; cx += stride) {
        let sumP = 0
        let sumSqP = 0
        let dot = 0
        for (let dy = -half, kIdx = 0; dy <= half; dy++) {
          let pRow = (cy + dy) * sw + (cx - half)
          for (let dx = -half; dx <= half; dx++, pRow++, kIdx++) {
            const p = sluma[pRow]!
            sumP += p
            sumSqP += p * p
            dot += p * kern.weights[kIdx]!
          }
        }
        const meanP = sumP / nPix
        const varP = Math.max(0, sumSqP - sumP * meanP)
        if (varP < 12) continue
        const ncc = dot / (Math.sqrt(varP) * kern.normK)
        if (ncc > 0.34) {
          const fullCx = x0 + cx * ds
          const fullCy = y0 + cy * ds
          const nearby = scaleTop.find((c) => Math.hypot(c.cx - fullCx, c.cy - fullCy) < 18)
          if (nearby) {
            if (ncc > nearby.score) {
              nearby.cx = fullCx
              nearby.cy = fullCy
              nearby.radius = rFull
              nearby.score = ncc
            }
          } else {
            scaleTop.push({ corner, cx: fullCx, cy: fullCy, radius: rFull, score: ncc })
          }
        }
      }
    }
    scaleTop.sort((a, b) => b.score - a.score)
    for (const cand of scaleTop.slice(0, 3)) {
      const existing = allPeaks.find((c) => Math.hypot(c.cx - cand.cx, c.cy - cand.cy) < 16)
      if (!existing) allPeaks.push(cand)
      else if (cand.score > existing.score) {
        existing.cx = cand.cx
        existing.cy = cand.cy
        existing.radius = cand.radius
        existing.score = cand.score
      }
    }
  }

  allPeaks.sort((a, b) => b.score - a.score)
  return allPeaks.slice(0, 4)
}

/**
 * Huber-reweighted 3-parameter linear plane fit bg_c(dx, dy) = a0 + a1*dx + a2*dy
 * using ONLY pixels outside the star silhouette (`support < 0.01`).
 */
function fitRingBackgroundPlane(
  rgb: Float32Array,
  pw: number,
  ph: number,
  cxLocal: number,
  cyLocal: number,
  radius: number,
  exponent: number,
): Float32Array {
  const ringIdx: number[] = []
  const ringDx: number[] = []
  const ringDy: number[] = []
  for (let y = 0; y < ph; y++) {
    const dy = y - cyLocal
    for (let x = 0; x < pw; x++) {
      const dx = x - cxLocal
      if (evalAstroidSupport(dx, dy, radius * 1.04, exponent) < 0.01) {
        const dist = Math.hypot(dx, dy)
        if (dist <= radius * 1.65) {
          ringIdx.push(y * pw + x)
          ringDx.push(dx)
          ringDy.push(dy)
        }
      }
    }
  }

  const bg = new Float32Array(pw * ph * 3)
  if (ringIdx.length < 12) {
    bg.set(rgb)
    return bg
  }

  const weights = new Float32Array(ringIdx.length).fill(1)
  const coefs = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ]

  for (let iter = 0; iter < 2; iter++) {
    let s00 = 0,
      s01 = 0,
      s02 = 0,
      s11 = 0,
      s12 = 0,
      s22 = 0
    const b0 = [0, 0, 0]
    const b1 = [0, 0, 0]
    const b2 = [0, 0, 0]
    for (let i = 0; i < ringIdx.length; i++) {
      const w = weights[i]!
      const dx = ringDx[i]!
      const dy = ringDy[i]!
      const idx3 = ringIdx[i]! * 3
      s00 += w
      s01 += w * dx
      s02 += w * dy
      s11 += w * dx * dx
      s12 += w * dx * dy
      s22 += w * dy * dy
      for (let c = 0; c < 3; c++) {
        const val = rgb[idx3 + c]!
        b0[c]! += w * val
        b1[c]! += w * dx * val
        b2[c]! += w * dy * val
      }
    }

    // Solve 3x3 normal equations safely with ridge guard
    s00 += 1e-3
    s11 += 1e-3
    s22 += 1e-3
    const det =
      s00 * (s11 * s22 - s12 * s12) -
      s01 * (s01 * s22 - s12 * s02) +
      s02 * (s01 * s12 - s11 * s02)

    if (Math.abs(det) < 1e-6) break

    for (let c = 0; c < 3; c++) {
      const d0 =
        b0[c]! * (s11 * s22 - s12 * s12) -
        s01 * (b1[c]! * s22 - s12 * b2[c]!) +
        s02 * (b1[c]! * s12 - s11 * b2[c]!)
      const d1 =
        s00 * (b1[c]! * s22 - s12 * b2[c]!) -
        b0[c]! * (s01 * s22 - s12 * s02) +
        s02 * (s01 * b2[c]! - b1[c]! * s02)
      const d2 =
        s00 * (s11 * b2[c]! - b1[c]! * s12) -
        s01 * (s01 * b2[c]! - b1[c]! * s02) +
        b0[c]! * (s01 * s12 - s11 * s02)
      coefs[c] = [d0 / det, d1 / det, d2 / det]
    }

    if (iter === 0) {
      for (let i = 0; i < ringIdx.length; i++) {
        const dx = ringDx[i]!
        const dy = ringDy[i]!
        const idx3 = ringIdx[i]! * 3
        let err = 0
        for (let c = 0; c < 3; c++) {
          const pred = coefs[c]![0]! + coefs[c]![1]! * dx + coefs[c]![2]! * dy
          err += Math.abs(rgb[idx3 + c]! - pred)
        }
        weights[i] = 1 / Math.max(1, err / 3 / 10)
      }
    }
  }

  for (let y = 0; y < ph; y++) {
    const dy = y - cyLocal
    for (let x = 0; x < pw; x++) {
      const dx = x - cxLocal
      const dst = (y * pw + x) * 3
      for (let c = 0; c < 3; c++) {
        bg[dst + c] = clamp(coefs[c]![0]! + coefs[c]![1]! * dx + coefs[c]![2]! * dy, 0, 255)
      }
    }
  }
  return bg
}

function estimatePeakAlpha(
  rgb: Float32Array,
  bg: Float32Array,
  pw: number,
  ph: number,
  cxLocal: number,
  cyLocal: number,
  radius: number,
  exponent: number,
): number {
  const vals: number[] = []
  for (let y = 0; y < ph; y++) {
    const dy = y - cyLocal
    for (let x = 0; x < pw; x++) {
      const dx = x - cxLocal
      const sup = evalAstroidSupport(dx, dy, radius, exponent)
      if (sup < 0.75) continue
      const idx = (y * pw + x) * 3
      let sum = 0
      let valid = 0
      for (let c = 0; c < 3; c++) {
        const b = bg[idx + c]!
        const denom = 255 - b
        if (denom < 20) continue
        sum += (rgb[idx + c]! - b) / denom
        valid++
      }
      if (valid > 0) vals.push(clamp(sum / valid, -0.2, 0.96))
    }
  }
  if (vals.length < 6) return 0
  vals.sort((a, b) => a - b)
  // Upper-middle quantile avoids dark foreground noise bias while rejecting white highlights
  const lo = Math.floor(vals.length * 0.3)
  const hi = Math.max(lo + 1, Math.ceil(vals.length * 0.7))
  let acc = 0
  for (let i = lo; i < hi; i++) acc += vals[i]!
  return clamp(acc / (hi - lo), 0, STAR_MAX_ALPHA)
}

function extractPatchRgb(img: RawImageData, x0: number, y0: number, pw: number, ph: number): Float32Array {
  const out = new Float32Array(pw * ph * 3)
  const { width: W, data } = img
  for (let y = 0; y < ph; y++) {
    let src = ((y0 + y) * W + x0) * 4
    let dst = y * pw * 3
    for (let x = 0; x < pw; x++, src += 4, dst += 3) {
      out[dst] = data[src]!
      out[dst + 1] = data[src + 1]!
      out[dst + 2] = data[src + 2]!
    }
  }
  return out
}

/**
 * Evaluate how tightly candidate geometry `(cxLocal, cyLocal, radius, exponent)` aligns
 * with the true sparkle silhouette using two unbiased optical signals:
 *  1. Detrended Normalized Cross-Correlation between `rgb - bg` and `evalAstroidSupport`.
 *  2. Normal-step boundary alpha contrast `median((W_in - W_out) / (255 - W_out))`,
 *     which uniquely peaks at the exact edge radius (shrinking `r` puts `W_out` inside
 *     the star -> zero step; expanding `r` puts `W_in` outside -> zero step).
 */
function scoreCandidateGeometry(
  rgb: Float32Array,
  bg: Float32Array,
  pw: number,
  ph: number,
  cxLocal: number,
  cyLocal: number,
  radius: number,
  exponent: number,
  fixedHalf: number,
  anchorCx: number,
  anchorCy: number,
): { score: number; ncc: number; edgeAlpha: number } {
  const yLo = Math.max(0, Math.floor(anchorCy - fixedHalf))
  const yHi = Math.min(ph - 1, Math.ceil(anchorCy + fixedHalf))
  const xLo = Math.max(0, Math.floor(anchorCx - fixedHalf))
  const xHi = Math.min(pw - 1, Math.ceil(anchorCx + fixedHalf))

  let sumP = 0
  let sumK = 0
  let sumPP = 0
  let sumKK = 0
  let sumPK = 0
  let count = 0

  for (let y = yLo; y <= yHi; y++) {
    for (let x = xLo; x <= xHi; x++) {
      const idx = (y * pw + x) * 3
      const py =
        0.299 * (rgb[idx]! - bg[idx]!) +
        0.587 * (rgb[idx + 1]! - bg[idx + 1]!) +
        0.114 * (rgb[idx + 2]! - bg[idx + 2]!)
      const ky = evalAstroidSupport(x - cxLocal, y - cyLocal, radius, exponent)
      sumP += py
      sumK += ky
      sumPP += py * py
      sumKK += ky * ky
      sumPK += py * ky
      count++
    }
  }
  const denomP = Math.max(0, sumPP - (sumP * sumP) / Math.max(1, count))
  const denomK = Math.max(0, sumKK - (sumK * sumK) / Math.max(1, count))
  const ncc = (sumPK - (sumP * sumK) / Math.max(1, count)) / (Math.sqrt(denomP * denomK) + 1e-6)

  // Sample 64 rays uniformly around the astroid curve
  const stepAlphas: number[] = []
  const samples = 64
  for (let s = 0; s < samples; s++) {
    const theta = (s / samples) * Math.PI * 2
    const ct = Math.cos(theta)
    const st = Math.sin(theta)
    const ac = Math.abs(ct)
    const as = Math.abs(st)
    const rayDenom = Math.pow(ac, exponent) + Math.pow(as, exponent)
    if (rayDenom < 1e-6) continue
    const rr = radius / Math.pow(rayDenom, 1 / exponent)
    const bx = cxLocal + rr * ct
    const by = cyLocal + rr * st
    const len = Math.hypot(bx - cxLocal, by - cyLocal) || 1
    const ux = (bx - cxLocal) / len
    const uy = (by - cyLocal) / len

    const ix = Math.round(bx - ux * 1.4)
    const iy = Math.round(by - uy * 1.4)
    const ox = Math.round(bx + ux * 1.6)
    const oy = Math.round(by + uy * 1.6)
    if (ix < 0 || ix >= pw || iy < 0 || iy >= ph || ox < 0 || ox >= pw || oy < 0 || oy >= ph) continue
    const idxIn = (iy * pw + ix) * 3
    const idxOut = (oy * pw + ox) * 3
    const yIn = 0.299 * rgb[idxIn]! + 0.587 * rgb[idxIn + 1]! + 0.114 * rgb[idxIn + 2]!
    const yOut = 0.299 * rgb[idxOut]! + 0.587 * rgb[idxOut + 1]! + 0.114 * rgb[idxOut + 2]!
    const denom = 255 - yOut
    if (denom >= 20) {
      stepAlphas.push(clamp((yIn - yOut) / denom, -0.5, 0.96))
    }
  }

  let edgeAlpha = 0
  if (stepAlphas.length >= 12) {
    stepAlphas.sort((a, b) => a - b)
    const lo = Math.floor(stepAlphas.length * 0.35)
    const hi = Math.max(lo + 1, Math.ceil(stepAlphas.length * 0.65))
    let acc = 0
    for (let i = lo; i < hi; i++) acc += stepAlphas[i]!
    edgeAlpha = clamp(acc / (hi - lo), 0, STAR_MAX_ALPHA)
  }

  // Constant-window NCC dominates shape matching; modest edgeAlpha breaks flat ties cleanly
  const score = ncc + 0.12 * edgeAlpha
  return { score, ncc, edgeAlpha }
}

function refineCandidatePatch(
  rgb: Float32Array,
  pw: number,
  ph: number,
  initCxLocal: number,
  initCyLocal: number,
  initRadius: number,
): {
  cxLocal: number
  cyLocal: number
  radius: number
  exponent: number
  peakAlpha: number
  bg: Float32Array
  rgb: Float32Array
  nccScore: number
} {
  let bestCx = initCxLocal
  let bestCy = initCyLocal
  let bestR = initRadius
  let bestExp = DEFAULT_ASTROID_EXPONENT
  const fixedHalf = Math.ceil(initRadius * 1.4) + 4

  let bestBg = fitRingBackgroundPlane(rgb, pw, ph, bestCx, bestCy, bestR, bestExp)
  let bestEval = scoreCandidateGeometry(rgb, bestBg, pw, ph, bestCx, bestCy, bestR, bestExp, fixedHalf, initCxLocal, initCyLocal)

  // First sweep radius across coarse band so downsampled NCC quantization never traps r
  for (let candR = Math.max(8, initRadius - 4); candR <= initRadius + 6; candR += 1) {
    const ev = scoreCandidateGeometry(rgb, bestBg, pw, ph, bestCx, bestCy, candR, bestExp, fixedHalf, initCxLocal, initCyLocal)
    if (ev.score > bestEval.score) {
      bestEval = ev
      bestR = candR
    }
  }

  for (const exp of [0.64, 0.68, 0.72, 0.74]) {
    const ev = scoreCandidateGeometry(rgb, bestBg, pw, ph, bestCx, bestCy, bestR, exp, fixedHalf, initCxLocal, initCyLocal)
    if (ev.score > bestEval.score) {
      bestEval = ev
      bestExp = exp
    }
  }

  for (const step of [1.5, 0.5, 0.25]) {
    let improved = true
    let passes = 0
    while (improved && passes < 4) {
      improved = false
      passes++
      for (const [dcx, dcy, dr] of [
        [-step, 0, 0],
        [step, 0, 0],
        [0, -step, 0],
        [0, step, 0],
        [0, 0, -step],
        [0, 0, step],
      ] as const) {
        const ncx = clamp(bestCx + dcx, initCxLocal - 6, initCxLocal + 6)
        const ncy = clamp(bestCy + dcy, initCyLocal - 6, initCyLocal + 6)
        const nr = clamp(bestR + dr, Math.max(8, initRadius - 6), initRadius + 6)
        const ev = scoreCandidateGeometry(rgb, bestBg, pw, ph, ncx, ncy, nr, bestExp, fixedHalf, initCxLocal, initCyLocal)
        if (ev.score > bestEval.score + 1e-4) {
          bestEval = ev
          bestCx = ncx
          bestCy = ncy
          bestR = nr
          improved = true
        }
      }
    }
    bestBg = fitRingBackgroundPlane(rgb, pw, ph, bestCx, bestCy, bestR, bestExp)
    bestEval = scoreCandidateGeometry(rgb, bestBg, pw, ph, bestCx, bestCy, bestR, bestExp, fixedHalf, initCxLocal, initCyLocal)
  }

  const planeAlpha = estimatePeakAlpha(rgb, bestBg, pw, ph, bestCx, bestCy, bestR, bestExp)
  const peakAlpha =
    bestEval.edgeAlpha > 0.06
      ? clamp(0.65 * bestEval.edgeAlpha + 0.35 * planeAlpha, 0, STAR_MAX_ALPHA)
      : planeAlpha

  return {
    cxLocal: bestCx,
    cyLocal: bestCy,
    radius: bestR,
    exponent: bestExp,
    peakAlpha,
    bg: bestBg,
    rgb,
    nccScore: bestEval.ncc,
  }
}

function cropPatchRgbFloat(src: Float32Array, sw: number, ox: number, oy: number, dw: number, dh: number): Float32Array {
  const out = new Float32Array(dw * dh * 3)
  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      const si = ((oy + y) * sw + (ox + x)) * 3
      const di = (y * dw + x) * 3
      out[di] = src[si]!
      out[di + 1] = src[si + 1]!
      out[di + 2] = src[si + 2]!
    }
  }
  return out
}

function buildMaskFromModel(
  pw: number,
  ph: number,
  cxLocal: number,
  cyLocal: number,
  radius: number,
  exponent: number,
  peakAlpha: number,
  empiricalRgb?: Float32Array,
  empiricalBg?: Float32Array,
  empiricalWeight = 0.35,
): Float32Array {
  const alpha = new Float32Array(pw * ph)
  const wEmp = clamp(empiricalWeight, 0, 0.65)
  const wMod = 1 - wEmp
  for (let y = 0; y < ph; y++) {
    const dy = y - cyLocal
    for (let x = 0; x < pw; x++) {
      const dx = x - cxLocal
      const sup = evalAstroidSupport(dx, dy, radius, exponent)
      if (sup <= STAR_ALPHA_EPS) continue
      const modelA = clamp(peakAlpha * sup, 0, STAR_MAX_ALPHA)
      if (empiricalRgb && empiricalBg) {
        const i3 = (y * pw + x) * 3
        let empSum = 0
        let empCnt = 0
        for (let c = 0; c < 3; c++) {
          const b = empiricalBg[i3 + c]!
          const denom = 255 - b
          if (denom < 22) continue
          const est = (empiricalRgb[i3 + c]! - b) / denom
          if (est >= -0.05) {
            empSum += clamp(est, 0, STAR_MAX_ALPHA)
            empCnt++
          }
        }
        const empA = empCnt > 0 ? clamp(empSum / empCnt, 0, STAR_MAX_ALPHA) : modelA
        // Bound empirical residual to ±0.12 around the analytical model so H.264 4:2:0 edge falloff
        // and chroma ringing are captured accurately WITHOUT backside text/edges poisoning the matte.
        const boundedEmp = clamp(empA, Math.max(0, modelA - 0.12), Math.min(STAR_MAX_ALPHA, modelA + 0.12))
        const blended = empCnt > 0 ? (wEmp * boundedEmp + wMod * modelA) * clamp(sup * 1.12, 0, 1) : modelA
        alpha[y * pw + x] = blended > STAR_ALPHA_EPS ? clamp(blended, 0, STAR_MAX_ALPHA) : 0
      } else {
        alpha[y * pw + x] = modelA > STAR_ALPHA_EPS ? modelA : 0
      }
    }
  }
  return alpha
}

/**
 * Rebuild a StarAlphaMask cleanly with optional user fine-tune adjustments
 * (size/radius multiplier, nudge dx/dy) without re-running detection.
 */
export function buildAdjustedStarMask(base: StarAlphaMask, adj: StarAdjustment, fullW: number, fullH: number): StarAlphaMask {
  const scale = clamp(adj.scale ?? 1, 0.55, 1.8)
  const dxShift = adj.dx ?? 0
  const dyShift = adj.dy ?? 0
  const strength = clamp(adj.strength ?? 1, 0.25, 1.65)
  const newR = clamp(base.radius * scale, 6, 120)
  const newCx = clamp(base.cx + dxShift, 0, fullW - 1)
  const newCy = clamp(base.cy + dyShift, 0, fullH - 1)
  const pad = Math.ceil(newR * 1.15) + 4
  const x0 = Math.max(0, Math.floor(newCx - pad))
  const y0 = Math.max(0, Math.floor(newCy - pad))
  const x1 = Math.min(fullW, Math.ceil(newCx + pad))
  const y1 = Math.min(fullH, Math.ceil(newCy + pad))
  const pw = Math.max(1, x1 - x0)
  const ph = Math.max(1, y1 - y0)

  const canResampleBase = Math.abs(scale - 1) < 0.04 && Math.abs(dxShift) < 0.5 && Math.abs(dyShift) < 0.5 && pw === base.w && ph === base.h
  let alpha: Float32Array
  if (canResampleBase && x0 === base.x && y0 === base.y) {
    alpha = new Float32Array(base.alpha.length)
    for (let i = 0; i < base.alpha.length; i++) {
      const a = clamp(base.alpha[i]! * strength, 0, STAR_MAX_ALPHA)
      alpha[i] = a > STAR_ALPHA_EPS ? a : 0
    }
  } else {
    alpha = buildMaskFromModel(
      pw,
      ph,
      newCx - x0,
      newCy - y0,
      newR,
      base.exponent,
      clamp(base.peakAlpha * strength, 0, STAR_MAX_ALPHA),
    )
  }

  return {
    ...base,
    x: x0,
    y: y0,
    w: pw,
    h: ph,
    cx: newCx,
    cy: newCy,
    radius: newR,
    alpha,
  }
}

/**
 * 4-ray radial symmetry validator: distinguishes true 4-pointed astroid sparkles
 * (strong axial rays at 0°/90°/180°/270° vs dark diagonal valleys at 45°/135°/225°/315°)
 * from circular street-light bokeh dots that fool generic NCC alone.
 */
function measureFourRaySymmetry(
  rgb: Float32Array,
  bg: Float32Array,
  pw: number,
  ph: number,
  cx: number,
  cy: number,
  radius: number,
): { axMean: number; diagMean: number; ratio: number; strong: boolean; basic: boolean } {
  const samplePatchExcess = (fx: number, fy: number): number => {
    const ox = Math.round(cx + fx)
    const oy = Math.round(cy + fy)
    let sum = 0
    let cnt = 0
    for (let dy = -1; dy <= 1; dy++) {
      const py = oy + dy
      if (py < 0 || py >= ph) continue
      for (let dx = -1; dx <= 1; dx++) {
        const px = ox + dx
        if (px < 0 || px >= pw) continue
        const i3 = (py * pw + px) * 3
        const lumImg = 0.2126 * rgb[i3]! + 0.7152 * rgb[i3 + 1]! + 0.0722 * rgb[i3 + 2]!
        const lumBg = 0.2126 * bg[i3]! + 0.7152 * bg[i3 + 1]! + 0.0722 * bg[i3 + 2]!
        sum += lumImg - lumBg
        cnt++
      }
    }
    return cnt > 0 ? sum / cnt : 0
  }
  const rRay = radius * 0.62
  const rDiag = radius * 0.58
  const axial = [
    samplePatchExcess(rRay, 0),
    samplePatchExcess(-rRay, 0),
    samplePatchExcess(0, rRay),
    samplePatchExcess(0, -rRay),
  ]
  const diag = [
    samplePatchExcess(rDiag * 0.707, rDiag * 0.707),
    samplePatchExcess(-rDiag * 0.707, rDiag * 0.707),
    samplePatchExcess(rDiag * 0.707, -rDiag * 0.707),
    samplePatchExcess(-rDiag * 0.707, -rDiag * 0.707),
  ]
  const axMean = (axial[0]! + axial[1]! + axial[2]! + axial[3]!) * 0.25
  const diagMean = (diag[0]! + diag[1]! + diag[2]! + diag[3]!) * 0.25
  const axSorted = [...axial].sort((a, b) => a - b)
  const axMin = axSorted[0]!
  const axSecondMin = axSorted[1]!
  const axMax = axSorted[3]!
  const diagMax = Math.max(...diag)
  const gap = axMean - diagMean
  const ratio = axMean > 0.5 ? gap / axMean : 0
  // Reject stripes/lines/kinks/bokeh:
  //   - Circular bokeh: axMean ≈ diagMean (gap ≈ 0)
  //   - Horizontal/vertical lines or neon mountain ridges: 2 arms bright, 2 arms dark (axMin/axSecondMin <= 0)
  // Real 4-pointed Gemini/Veo sparkles illuminate ALL 4 cardinal rays evenly with dark diagonal valleys.
  const allFourArmsBalanced =
    axMin > 2 &&
    axSecondMin > Math.max(4, axMean * 0.35) &&
    axMax <= Math.max(12, axSecondMin * 3.8)
  const valleysDark = diagMax < axMean * 0.78
  const basic = allFourArmsBalanced && valleysDark && axMean > 6 && gap > Math.max(5, axMean * 0.24)
  // True 4-point astroids even over busy high-contrast text stripes show dominant cardinal rays
  const strong = allFourArmsBalanced && valleysDark && axMean > 10 && gap > Math.max(9, axMean * 0.36)
  return { axMean, diagMean, ratio, strong, basic }
}

/**
 * Single-frame sub-pixel optical sparkle detector (`< 100 ms`).
 * Scans bottom-right ROI (28% x 28%), falls back to bottom-left ROI,
 * and refines `(cx, cy, r, p, peakAlpha)` via Sobel boundary minimization.
 */
export function detectImageSparkle(
  image: RawImageData,
  corner: 'bottom-right' | 'bottom-left' | 'auto' = 'auto',
  presetHint?: WatermarkPresetHint,
  relaxedGuided = false,
): SparkleDetectionResult {
  const t0 = performance.now()
  const { width: W, height: H } = image
  if (W < 48 || H < 48) {
    return { detected: false, mask: null, elapsedMs: performance.now() - t0, reason: 'Image too small for corner detection.' }
  }

  const effectiveCorner: 'bottom-right' | 'bottom-left' | 'auto' =
    corner !== 'auto' ? corner : presetHint === 'bottom-left' ? 'bottom-left' : presetHint ? 'bottom-right' : 'auto'
  const cornersToScan: readonly ('bottom-right' | 'bottom-left')[] =
    effectiveCorner === 'bottom-right' || effectiveCorner === 'bottom-left'
      ? [effectiveCorner]
      : ['bottom-right', 'bottom-left']
  const candidates: CornerCandidate[] = []
  for (const c of cornersToScan) {
    const roi = getCornerRoi(W, H, c)
    const luma = extractRoiLuma(image, roi.x0, roi.y0, roi.w, roi.h)
    candidates.push(...scanCornerRoiCandidates(luma, roi.w, roi.h, roi.x0, roi.y0, c, W, H))
  }

  candidates.sort((a, b) => b.score - a.score)
  if (candidates.length === 0) {
    return {
      detected: false,
      mask: null,
      elapsedMs: performance.now() - t0,
      reason: 'No 4-pointed sparkle found in bottom corners.',
    }
  }

  // Auto Detect uses strict NCC >= 0.62 + 4-ray symmetry to reject circular bokeh false locks;
  // Guided mode relaxes to >= 0.48 when a user explicitly points to a faint corner.
  const minNcc = relaxedGuided ? 0.48 : 0.62

  // Refine top spatial candidates cleanly and select the true sharpest optical star match
  let bestChoice: {
    cand: CornerCandidate
    refined: ReturnType<typeof refineCandidatePatch>
    x0: number
    y0: number
    pw: number
    ph: number
    rankScore: number
  } | null = null

  for (const cand of candidates.slice(0, 4)) {
    const pad = Math.ceil(cand.radius * 1.5) + 8
    const x0 = Math.max(0, Math.floor(cand.cx - pad))
    const y0 = Math.max(0, Math.floor(cand.cy - pad))
    const x1 = Math.min(W, Math.ceil(cand.cx + pad))
    const y1 = Math.min(H, Math.ceil(cand.cy + pad))
    const pw = x1 - x0
    const ph = y1 - y0
    const rgb = extractPatchRgb(image, x0, y0, pw, ph)
    const refined = refineCandidatePatch(rgb, pw, ph, cand.cx - x0, cand.cy - y0, cand.radius)
    const rankScore = refined.nccScore + Math.min(0.4, refined.peakAlpha) * 0.08
    const sym = measureFourRaySymmetry(refined.rgb, refined.bg, pw, ph, refined.cxLocal, refined.cyLocal, refined.radius)
    // Reject circular bokeh false locks cleanly:
    //  - Auto Detect requires either NCC >= 0.62 + 4-ray symmetry, OR NCC >= 0.48 + strong cardinal astroid rays (busy text).
    //  - Guided mode relaxes to NCC >= 0.48 when user targets a faint corner explicitly.
    const minPeakAlpha = relaxedGuided ? 0.08 : 0.14
    const accepted = relaxedGuided
      ? refined.nccScore >= 0.48
      : (refined.nccScore >= minNcc && sym.basic) || (refined.nccScore >= 0.48 && sym.strong)
    if (accepted && refined.peakAlpha >= minPeakAlpha) {
      if (!bestChoice || rankScore > bestChoice.rankScore) {
        bestChoice = { cand, refined, x0, y0, pw, ph, rankScore }
      }
    }
  }

  if (!bestChoice) {
    return {
      detected: false,
      mask: null,
      elapsedMs: performance.now() - t0,
      reason: 'No semi-transparent sparkle confident enough to auto-clean.',
    }
  }

  const { cand: top, refined, x0, y0, pw: refinePw, ph: refinePh } = bestChoice
  const tightPad = Math.ceil(refined.radius * 1.15) + 4
  const tx0 = Math.max(0, Math.floor(x0 + refined.cxLocal - tightPad))
  const ty0 = Math.max(0, Math.floor(y0 + refined.cyLocal - tightPad))
  const tx1 = Math.min(W, Math.ceil(x0 + refined.cxLocal + tightPad))
  const ty1 = Math.min(H, Math.ceil(y0 + refined.cyLocal + tightPad))
  const tw = Math.min(tx1 - tx0, refinePw - Math.max(0, tx0 - x0))
  const th = Math.min(ty1 - ty0, refinePh - Math.max(0, ty0 - y0))

  const fullCx = x0 + refined.cxLocal
  const fullCy = y0 + refined.cyLocal
  const cropOx = Math.max(0, tx0 - x0)
  const cropOy = Math.max(0, ty0 - y0)
  const empRgb = cropPatchRgbFloat(refined.rgb, refinePw, cropOx, cropOy, tw, th)
  const empBg = cropPatchRgbFloat(refined.bg, refinePw, cropOx, cropOy, tw, th)
  const alpha = buildMaskFromModel(tw, th, fullCx - tx0, fullCy - ty0, refined.radius, refined.exponent, refined.peakAlpha, empRgb, empBg, 0.18)
  const conf = clamp(refined.nccScore * 0.75 + Math.min(1, refined.peakAlpha / 0.25) * 0.25, 0, 0.99)

  return {
    detected: true,
    mask: {
      x: tx0,
      y: ty0,
      w: tw,
      h: th,
      cx: fullCx,
      cy: fullCy,
      radius: refined.radius,
      exponent: refined.exponent,
      peakAlpha: refined.peakAlpha,
      confidence: conf,
      corner: top.corner,
      source: 'single-frame',
      presetHint,
      alpha,
    },
    elapsedMs: performance.now() - t0,
  }
}

/**
 * Multi-frame temporal video sparkle calibrator (`< 500 ms`).
 *
 * Uses spatial-temporal consensus across evenly sampled corner ROIs:
 *  1. Runs fast single-frame detection on up to 12 evenly spaced samples.
 *  2. Clusters detections within 4 px and selects the static corner position
 *     with the highest summed confidence (rejecting moving foam/glint outliers).
 *  3. Aggregates `peakAlpha`, `radius`, and `exponent` across inlier frames
 *     (robust median + temporal ring-plane calibration) -> zero frame-to-frame jitter.
 * Falls back cleanly to single-frame detection on static or short clips.
 */
export function calibrateVideoSparkle(input: VideoCalibrationInput): SparkleDetectionResult {
  const t0 = performance.now()
  const { frames, fullWidth, fullHeight } = input
  const roiOx = input.roiOffsetX ?? 0
  const roiOy = input.roiOffsetY ?? 0
  if (frames.length === 0) {
    return { detected: false, mask: null, elapsedMs: performance.now() - t0, reason: 'No video frames sampled.' }
  }

  const detectAtAnchor = (
    frame: RawImageData,
    cx: number,
    cy: number,
    radius: number,
    corner: 'bottom-right' | 'bottom-left',
  ): StarAlphaMask | null => {
    const { width: rw, height: rh } = frame
    const pad = Math.ceil(radius * 1.5) + 8
    const x0 = Math.max(0, Math.floor(cx - pad))
    const y0 = Math.max(0, Math.floor(cy - pad))
    const x1 = Math.min(rw, Math.ceil(cx + pad))
    const y1 = Math.min(rh, Math.ceil(cy + pad))
    const pw = x1 - x0
    const ph = y1 - y0
    if (pw < 16 || ph < 16) return null
    const rgb = extractPatchRgb(frame, x0, y0, pw, ph)
    const refined = refineCandidatePatch(rgb, pw, ph, cx - x0, cy - y0, radius)
    if (refined.nccScore < 0.48 || refined.peakAlpha < 0.06) return null
    const tightPad = Math.ceil(refined.radius * 1.15) + 4
    const tx0 = Math.max(0, Math.floor(x0 + refined.cxLocal - tightPad))
    const ty0 = Math.max(0, Math.floor(y0 + refined.cyLocal - tightPad))
    const tx1 = Math.min(rw, Math.ceil(x0 + refined.cxLocal + tightPad))
    const ty1 = Math.min(rh, Math.ceil(y0 + refined.cyLocal + tightPad))
    const fullCx = x0 + refined.cxLocal
    const fullCy = y0 + refined.cyLocal
    const conf = clamp(refined.nccScore * 0.75 + Math.min(1, refined.peakAlpha / 0.25) * 0.25, 0, 0.99)
    return {
      x: roiOx + tx0,
      y: roiOy + ty0,
      w: tx1 - tx0,
      h: ty1 - ty0,
      cx: roiOx + fullCx,
      cy: roiOy + fullCy,
      radius: refined.radius,
      exponent: refined.exponent,
      peakAlpha: refined.peakAlpha,
      confidence: conf,
      corner,
      source: 'single-frame',
      alpha: buildMaskFromModel(tx1 - tx0, ty1 - ty0, fullCx - tx0, fullCy - ty0, refined.radius, refined.exponent, refined.peakAlpha),
    }
  }

  const scanFrameCandidates = (frame: RawImageData): CornerCandidate[] => {
    const { width: rw, height: rh } = frame
    const isAlreadyCorner = roiOx > 0 || roiOy > 0
    if (isAlreadyCorner) {
      const corner: 'bottom-right' | 'bottom-left' = roiOx > fullWidth / 3 ? 'bottom-right' : 'bottom-left'
      const luma = extractRoiLuma(frame, 0, 0, rw, rh)
      return scanCornerRoiCandidates(luma, rw, rh, 0, 0, corner, fullWidth, fullHeight)
    }
    const targetCorners: readonly ('bottom-right' | 'bottom-left')[] =
      input.corner === 'bottom-right' || input.corner === 'bottom-left'
        ? [input.corner]
        : input.presetHint === 'bottom-left'
          ? ['bottom-left']
          : ['bottom-right', 'bottom-left']
    const out: CornerCandidate[] = []
    for (const corner of targetCorners) {
      const roi = getCornerRoi(rw, rh, corner)
      const luma = extractRoiLuma(frame, roi.x0, roi.y0, roi.w, roi.h)
      out.push(...scanCornerRoiCandidates(luma, roi.w, roi.h, roi.x0, roi.y0, corner, fullWidth, fullHeight))
    }
    return out
  }

  if (frames.length < 3) {
    const cands = scanFrameCandidates(frames[0]!).sort((a, b) => b.score - a.score)
    let bestSingle: StarAlphaMask | null = null
    for (const c of cands.slice(0, 3)) {
      const m = detectAtAnchor(frames[0]!, c.cx, c.cy, c.radius, c.corner)
      if (m && (!bestSingle || m.confidence > bestSingle.confidence)) bestSingle = m
    }
    return { detected: bestSingle !== null, mask: bestSingle, elapsedMs: performance.now() - t0 }
  }

  // Adaptive scan across up to 12 evenly spaced frames to catch moving marks & reject scene-cut/occluded outliers
  const maxProbes = Math.min(12, frames.length)
  const coarseHits: { frameIdx: number; cand: CornerCandidate }[] = []
  for (let p = 0; p < maxProbes; p++) {
    const idx = Math.min(frames.length - 1, Math.round((p * (frames.length - 1)) / Math.max(1, maxProbes - 1)))
    const cands = scanFrameCandidates(frames[idx]!)
    for (const cand of cands.slice(0, 3)) {
      coarseHits.push({ frameIdx: idx, cand })
    }
  }

  if (coarseHits.length === 0) {
    return {
      detected: false,
      mask: null,
      elapsedMs: performance.now() - t0,
      reason: 'No static corner sparkle detected across video samples.',
    }
  }

  // Cluster coarse peaks across frames (same corner + <= 8 px center proximity)
  type CoarseCluster = { hits: typeof coarseHits; weight: number; cx: number; cy: number; r: number; corner: 'bottom-right' | 'bottom-left' }
  const clusters: CoarseCluster[] = []
  for (const h of coarseHits) {
    const nearby = coarseHits.filter(
      (o) => o.cand.corner === h.cand.corner && Math.hypot(o.cand.cx - h.cand.cx, o.cand.cy - h.cand.cy) <= 8,
    )
    // Count at most one best hit per probe frame
    const perFrame = new Map<number, (typeof coarseHits)[number]>()
    for (const n of nearby) {
      const prev = perFrame.get(n.frameIdx)
      if (!prev || n.cand.score > prev.cand.score) perFrame.set(n.frameIdx, n)
    }
    const uniq = Array.from(perFrame.values())
    const weight = uniq.reduce((acc, u) => acc + u.cand.score, 0)
    if (!clusters.some((c) => c.corner === h.cand.corner && Math.hypot(c.cx - h.cand.cx, c.cy - h.cand.cy) <= 10)) {
      const avgCx = uniq.reduce((acc, u) => acc + u.cand.cx, 0) / uniq.length
      const avgCy = uniq.reduce((acc, u) => acc + u.cand.cy, 0) / uniq.length
      const avgR = uniq.reduce((acc, u) => acc + u.cand.radius, 0) / uniq.length
      clusters.push({ hits: uniq, weight, cx: avgCx, cy: avgCy, r: avgR, corner: h.cand.corner })
    }
  }
  clusters.sort((a, b) => b.weight - a.weight)

  // Refine winning top 1-2 clusters across agreeing frames and record per-frame RGB/bg for empirical calibration
  const frameIdxByMask = new WeakMap<StarAlphaMask, number>()
  let bestCluster: StarAlphaMask[] = []
  let bestClusterWeight = -1
  for (const cl of clusters.slice(0, 2)) {
    if (cl.hits.length < 2 && clusters[0]!.hits.length >= 2) continue
    const refinedMasks: StarAlphaMask[] = []
    for (const hit of cl.hits) {
      const m = detectAtAnchor(frames[hit.frameIdx]!, cl.cx, cl.cy, cl.r, cl.corner)
      if (m) {
        frameIdxByMask.set(m, hit.frameIdx)
        refinedMasks.push(m)
      }
    }
    const w = refinedMasks.reduce((acc, m) => acc + m.confidence, 0)
    if (refinedMasks.length > 0 && w > bestClusterWeight) {
      bestClusterWeight = w
      bestCluster = refinedMasks
    }
  }

  if (bestCluster.length === 0 || (bestCluster.length < 2 && (bestCluster[0]?.confidence ?? 0) < 0.72)) {
    return {
      detected: false,
      mask: null,
      elapsedMs: performance.now() - t0,
      reason: 'Corner feature inconsistent across sampled frames.',
    }
  }

  const median = (vals: number[]): number => {
    const s = [...vals].sort((a, b) => a - b)
    const mid = Math.floor(s.length / 2)
    return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) * 0.5
  }

  // Confidence-weighted centroid + median geometry across high-confidence cluster members
  const topMembers = [...bestCluster].sort((a, b) => b.confidence - a.confidence).slice(0, Math.max(2, Math.ceil(bestCluster.length * 0.75)))
  let wSum = 0,
    cxSum = 0,
    cySum = 0
  for (const m of topMembers) {
    const w = m.confidence * m.confidence
    wSum += w
    cxSum += m.cx * w
    cySum += m.cy * w
  }
  const medCx = cxSum / Math.max(1e-6, wSum)
  const medCy = cySum / Math.max(1e-6, wSum)
  const medR = median(topMembers.map((m) => m.radius))
  const medExp = median(topMembers.map((m) => m.exponent))
  const medAlpha = median(topMembers.map((m) => m.peakAlpha))
  const topConf = clamp(Math.max(...topMembers.map((m) => m.confidence)), 0, 0.99)

  const tightPad = Math.ceil(medR * 1.15) + 4
  const x0 = Math.max(0, Math.floor(medCx - tightPad))
  const y0 = Math.max(0, Math.floor(medCy - tightPad))
  const x1 = Math.min(fullWidth, Math.ceil(medCx + tightPad))
  const y1 = Math.min(fullHeight, Math.ceil(medCy + tightPad))
  const tw = Math.max(1, x1 - x0)
  const th = Math.max(1, y1 - y0)

  // Compute temporal median empiricalRgb + ring-fitted empiricalBg across inlier frames
  // (models H.264 4:2:0 chroma subsampling & anti-aliased edge falloff cleanly).
  let empRgb: Float32Array | undefined
  let empBg: Float32Array | undefined
  const localX0 = x0 - roiOx
  const localY0 = y0 - roiOy
  const inlierFrames = topMembers
    .map((m) => frameIdxByMask.get(m))
    .filter((i): i is number => i !== undefined)
    .map((i) => frames[i]!)
    .filter((f) => localX0 >= 0 && localY0 >= 0 && localX0 + tw <= f.width && localY0 + th <= f.height)

  if (inlierFrames.length >= 2) {
    empRgb = new Float32Array(tw * th * 3)
    empBg = new Float32Array(tw * th * 3)
    const perFrameBgs = inlierFrames.map((f) => {
      const patch = extractPatchRgb(f, localX0, localY0, tw, th)
      const bg = fitRingBackgroundPlane(patch, tw, th, medCx - x0, medCy - y0, medR, medExp)
      return { patch, bg }
    })
    const chVals = new Array<number>(perFrameBgs.length)
    const bgVals = new Array<number>(perFrameBgs.length)
    for (let i = 0; i < tw * th * 3; i++) {
      for (let k = 0; k < perFrameBgs.length; k++) {
        chVals[k] = perFrameBgs[k]!.patch[i]!
        bgVals[k] = perFrameBgs[k]!.bg[i]!
      }
      empRgb[i] = median(chVals)
      empBg[i] = median(bgVals)
    }
  }

  const alpha = buildMaskFromModel(tw, th, medCx - x0, medCy - y0, medR, medExp, medAlpha, empRgb, empBg, 0.42)
  return {
    detected: true,
    elapsedMs: performance.now() - t0,
    mask: {
      x: x0,
      y: y0,
      w: tw,
      h: th,
      cx: medCx,
      cy: medCy,
      radius: medR,
      exponent: medExp,
      peakAlpha: medAlpha,
      confidence: topConf,
      corner: bestCluster[0]!.corner,
      source: bestCluster.length >= 2 ? 'temporal-video' : 'single-frame',
      presetHint: input.presetHint,
      alpha,
    },
  }
}

function snapshotPatchRgb(data: Uint8ClampedArray, W: number, x0: number, y0: number, pw: number, ph: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(pw * ph * 3)
  for (let py = 0; py < ph; py++) {
    for (let px = 0; px < pw; px++) {
      const idx = ((y0 + py) * W + (x0 + px)) * 4
      const s3 = (py * pw + px) * 3
      out[s3] = data[idx]!
      out[s3 + 1] = data[idx + 1]!
      out[s3 + 2] = data[idx + 2]!
    }
  }
  return out
}

function applyLocalizedCoreGuard(
  image: RawImageData,
  mask: StarAlphaMask,
  strength: number,
  x0: number,
  y0: number,
  pw: number,
  ph: number,
  guardedIdx: number[],
  guardedWeight: number[],
): void {
  if (guardedIdx.length === 0) return
  const { width: W, data } = image
  const snapshot = snapshotPatchRgb(data, W, x0, y0, pw, ph)

  for (let k = 0; k < guardedIdx.length; k++) {
    const pIdx = guardedIdx[k]!
    const wCore = guardedWeight[k]!
    const py = Math.floor(pIdx / pw)
    const px = pIdx - py * pw

    let sumR = 0,
      sumG = 0,
      sumB = 0,
      wSum = 0
    for (let dy = -3; dy <= 3; dy++) {
      const ny = py + dy
      if (ny < 0 || ny >= ph) continue
      const my = y0 + ny - mask.y
      for (let dx = -3; dx <= 3; dx++) {
        if (dx === 0 && dy === 0) continue
        const nx = px + dx
        if (nx < 0 || nx >= pw) continue
        const mx = x0 + nx - mask.x
        const na = clamp(mask.alpha[my * mask.w + mx]! * strength, 0, STAR_MAX_ALPHA)
        if (na <= STAR_ALPHA_EPS || na > 0.82) continue
        const distW = 1 / (dx * dx + dy * dy)
        const s3 = (ny * pw + nx) * 3
        sumR += snapshot[s3]! * distW
        sumG += snapshot[s3 + 1]! * distW
        sumB += snapshot[s3 + 2]! * distW
        wSum += distW
      }
    }

    if (wSum > 0) {
      const idx = ((y0 + py) * W + (x0 + px)) * 4
      const guideR = sumR / wSum
      const guideG = sumG / wSum
      const guideB = sumB / wSum
      data[idx] = clamp(Math.round(data[idx]! * (1 - wCore) + guideR * wCore), 0, 255)
      data[idx + 1] = clamp(Math.round(data[idx + 1]! * (1 - wCore) + guideG * wCore), 0, 255)
      data[idx + 2] = clamp(Math.round(data[idx + 2]! * (1 - wCore) + guideB * wCore), 0, 255)
    }
  }
}

/**
 * Build the strict 1.5–2px perimeter rim mask targeting H.264 4:2:0 DCT ringing:
 * seeds on the hairline ring `0.01 < a < 0.18` (and the outer boundary transition
 * pixels) and dilates by radius <= 2px, stopping short of the crisp star interior.
 */
function buildDilatedRimMask(
  mask: StarAlphaMask,
  strength: number,
  x0: number,
  y0: number,
  pw: number,
  ph: number,
): { rimMask: Uint8Array; isSeed: Uint8Array; normDist: Float32Array } {
  const n = pw * ph
  const isSeed = new Uint8Array(n)
  const rimMask = new Uint8Array(n)
  const normDist = new Float32Array(n)
  const invR = 1 / Math.max(1, mask.radius)

  const alphaAt = (px: number, py: number): number => {
    if (px < 0 || px >= pw || py < 0 || py >= ph) return 0
    return clamp(mask.alpha[(y0 + py - mask.y) * mask.w + (x0 + px - mask.x)]! * strength, 0, STAR_MAX_ALPHA)
  }

  for (let py = 0; py < ph; py++) {
    const wy = Math.abs(y0 + py - mask.cy) * invR
    for (let px = 0; px < pw; px++) {
      const wx = Math.abs(x0 + px - mask.cx) * invR
      const nd = Math.pow(wx, mask.exponent) + Math.pow(wy, mask.exponent)
      const i = py * pw + px
      normDist[i] = nd
      const a = alphaAt(px, py)
      const isLowShoulder = a > 0.01 && a < 0.18
      const touchesOutside =
        a > STAR_ALPHA_EPS &&
        (alphaAt(px - 1, py) <= STAR_ALPHA_EPS ||
          alphaAt(px + 1, py) <= STAR_ALPHA_EPS ||
          alphaAt(px, py - 1) <= STAR_ALPHA_EPS ||
          alphaAt(px, py + 1) <= STAR_ALPHA_EPS)
      if ((isLowShoulder && nd >= 0.78) || (touchesOutside && nd >= 0.84)) {
        isSeed[i] = 1
      }
    }
  }

  // Dilate seed ring by Euclidean radius <= 2px (captures 1.5–2px H.264 chroma/DCT halo)
  for (let py = 0; py < ph; py++) {
    for (let px = 0; px < pw; px++) {
      if (!isSeed[py * pw + px]) continue
      for (let dy = -2; dy <= 2; dy++) {
        const ny = py + dy
        if (ny < 0 || ny >= ph) continue
        for (let dx = -2; dx <= 2; dx++) {
          if (dx * dx + dy * dy > 4) continue
          const nx = px + dx
          if (nx < 0 || nx >= pw) continue
          const ni = ny * pw + nx
          // Never smear interior wave crests well inside the star
          if (normDist[ni]! < 0.78) continue
          rimMask[ni] = 1
        }
      }
    }
  }
  return { rimMask, isSeed, normDist }
}

function applyPerimeterRimPolish(
  image: RawImageData,
  x0: number,
  y0: number,
  pw: number,
  ph: number,
  rimMask: Uint8Array,
  isSeed: Uint8Array,
  normDist: Float32Array,
): void {
  const { width: W, data } = image
  const preRim = snapshotPatchRgb(data, W, x0, y0, pw, ph)
  for (let py = 0; py < ph; py++) {
    for (let px = 0; px < pw; px++) {
      const pi = py * pw + px
      if (!rimMask[pi]) continue
      let sumR = 0,
        sumG = 0,
        sumB = 0,
        wSum = 0
      for (let dy = -3; dy <= 3; dy++) {
        const ny = py + dy
        if (ny < 0 || ny >= ph) continue
        for (let dx = -3; dx <= 3; dx++) {
          const d2 = dx * dx + dy * dy
          if (d2 === 0 || d2 > 9) continue
          const nx = px + dx
          if (nx < 0 || nx >= pw) continue
          const ni = ny * pw + nx
          if (rimMask[ni]) continue
          const w = 1 / (d2 + 0.35)
          const s3 = ni * 3
          sumR += preRim[s3]! * w
          sumG += preRim[s3 + 1]! * w
          sumB += preRim[s3 + 2]! * w
          wSum += w
        }
      }
      if (wSum > 0) {
        const idx = ((y0 + py) * W + (x0 + px)) * 4
        const blend = isSeed[pi] || normDist[pi]! <= 1.06 ? 0.86 : 0.68
        data[idx] = clamp(Math.round(data[idx]! * (1 - blend) + (sumR / wSum) * blend), 0, 255)
        data[idx + 1] = clamp(Math.round(data[idx + 1]! * (1 - blend) + (sumG / wSum) * blend), 0, 255)
        data[idx + 2] = clamp(Math.round(data[idx + 2]! * (1 - blend) + (sumB / wSum) * blend), 0, 255)
      }
    }
  }
}

function applyTexturePatchFinish(
  image: RawImageData,
  x0: number,
  y0: number,
  pw: number,
  ph: number,
  workMask: Uint8Array,
): void {
  const { width: W, data } = image
  const src = snapshotPatchRgb(data, W, x0, y0, pw, ph)
  const valid = new Uint8Array(pw * ph)
  for (let i = 0; i < valid.length; i++) valid[i] = workMask[i] ? 0 : 1

  const queue: number[] = []
  for (let i = 0; i < workMask.length; i++) {
    if (workMask[i]) queue.push(i)
  }

  // Peel boundary pixels inward (outer 2px rim first, then center core) using 3x3 clean context matching
  for (let pass = 0; pass < 10 && queue.length > 0; pass++) {
    const nextQueue: number[] = []
    const filledNow: Array<{ pi: number; r: number; g: number; b: number }> = []
    for (const pi of queue) {
      const py = Math.floor(pi / pw)
      const px = pi - py * pw
      let cleanNeighbors = 0
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue
          const nx = px + dx
          const ny = py + dy
          if (nx >= 0 && nx < pw && ny >= 0 && ny < ph && valid[ny * pw + nx]) cleanNeighbors++
        }
      }
      if (cleanNeighbors === 0 && pass < 9) {
        nextQueue.push(pi)
        continue
      }

      let bestCost = Number.POSITIVE_INFINITY
      let bestR = src[pi * 3]!
      let bestG = src[pi * 3 + 1]!
      let bestB = src[pi * 3 + 2]!

      for (let qy = Math.max(1, py - 9); qy <= Math.min(ph - 2, py + 9); qy += 2) {
        for (let qx = Math.max(1, px - 9); qx <= Math.min(pw - 2, px + 9); qx += 2) {
          const qi = qy * pw + qx
          if (!valid[qi]) continue
          let sad = 0
          let cnt = 0
          for (let oy = -1; oy <= 1; oy++) {
            for (let ox = -1; ox <= 1; ox++) {
              if (ox === 0 && oy === 0) continue
              const ax = px + ox
              const ay = py + oy
              const bx = qx + ox
              const by = qy + oy
              if (ax < 0 || ax >= pw || ay < 0 || ay >= ph || bx < 0 || bx >= pw || by < 0 || by >= ph) continue
              const ai = ay * pw + ax
              const bi = by * pw + bx
              if (!valid[ai] || !valid[bi]) continue
              sad +=
                Math.abs(src[ai * 3]! - src[bi * 3]!) +
                Math.abs(src[ai * 3 + 1]! - src[bi * 3 + 1]!) +
                Math.abs(src[ai * 3 + 2]! - src[bi * 3 + 2]!)
              cnt++
            }
          }
          const distPenalty = Math.hypot(qx - px, qy - py) * 1.4
          const cost = cnt > 0 ? sad / cnt + distPenalty : 1e6 + distPenalty
          if (cost < bestCost) {
            bestCost = cost
            bestR = src[qi * 3]!
            bestG = src[qi * 3 + 1]!
            bestB = src[qi * 3 + 2]!
          }
        }
      }

      if (Number.isFinite(bestCost)) {
        const idx = ((y0 + py) * W + (x0 + px)) * 4
        const r = clamp(Math.round(src[pi * 3]! * 0.16 + bestR * 0.84), 0, 255)
        const g = clamp(Math.round(src[pi * 3 + 1]! * 0.16 + bestG * 0.84), 0, 255)
        const b = clamp(Math.round(src[pi * 3 + 2]! * 0.16 + bestB * 0.84), 0, 255)
        data[idx] = r
        data[idx + 1] = g
        data[idx + 2] = b
        filledNow.push({ pi, r, g, b })
      }
    }
    for (const f of filledNow) {
      valid[f.pi] = 1
      src[f.pi * 3] = f.r
      src[f.pi * 3 + 1] = f.g
      src[f.pi * 3 + 2] = f.b
    }
    queue.length = 0
    queue.push(...nextQueue)
  }
}

function applySmoothHarmonicFinish(
  image: RawImageData,
  x0: number,
  y0: number,
  pw: number,
  ph: number,
  workMask: Uint8Array,
): void {
  const { width: W, data } = image
  const buf = new Float32Array(pw * ph * 3)
  for (let py = 0; py < ph; py++) {
    for (let px = 0; px < pw; px++) {
      const idx = ((y0 + py) * W + (x0 + px)) * 4
      const d = (py * pw + px) * 3
      buf[d] = data[idx]!
      buf[d + 1] = data[idx + 1]!
      buf[d + 2] = data[idx + 2]!
    }
  }

  for (let iter = 0; iter < 16; iter++) {
    for (let py = 1; py < ph - 1; py++) {
      for (let px = 1; px < pw - 1; px++) {
        const pi = py * pw + px
        if (!workMask[pi]) continue
        const up = ((py - 1) * pw + px) * 3
        const dn = ((py + 1) * pw + px) * 3
        const lf = (py * pw + px - 1) * 3
        const rt = (py * pw + px + 1) * 3
        const d = pi * 3
        buf[d] = (buf[up]! + buf[dn]! + buf[lf]! + buf[rt]!) * 0.25
        buf[d + 1] = (buf[up + 1]! + buf[dn + 1]! + buf[lf + 1]! + buf[rt + 1]!) * 0.25
        buf[d + 2] = (buf[up + 2]! + buf[dn + 2]! + buf[lf + 2]! + buf[rt + 2]!) * 0.25
      }
    }
  }

  for (let py = 0; py < ph; py++) {
    for (let px = 0; px < pw; px++) {
      const pi = py * pw + px
      if (!workMask[pi]) continue
      const idx = ((y0 + py) * W + (x0 + px)) * 4
      const d = pi * 3
      data[idx] = clamp(Math.round(buf[d]!), 0, 255)
      data[idx + 1] = clamp(Math.round(buf[d + 1]!), 0, 255)
      data[idx + 2] = clamp(Math.round(buf[d + 2]!), 0, 255)
    }
  }
}

/** Compute robust clean-ring luminance stats shared by web, worker, and Chrome extension. */
export function computeRingLumaStats(
  image: RawImageData,
  mask: StarAlphaMask,
  strength = 1,
): { floorLuma: number; meanLuma: number; isDarkScene: boolean } {
  const { width: W, height: H, data } = image
  const pad = 6
  const x0 = Math.max(0, mask.x - pad)
  const y0 = Math.max(0, mask.y - pad)
  const x1 = Math.min(W, mask.x + mask.w + pad)
  const y1 = Math.min(H, mask.y + mask.h + pad)
  const vals: number[] = []
  let sum = 0
  for (let y = y0; y < y1; y++) {
    const my = y - mask.y
    for (let x = x0; x < x1; x++) {
      const mx = x - mask.x
      const inPatch = mx >= 0 && mx < mask.w && my >= 0 && my < mask.h
      const a = inPatch ? clamp(mask.alpha[my * mask.w + mx]! * strength, 0, STAR_MAX_ALPHA) : 0
      if (a > STAR_ALPHA_EPS) continue
      const idx = (y * W + x) * 4
      const l = 0.2126 * data[idx]! + 0.7152 * data[idx + 1]! + 0.0722 * data[idx + 2]!
      vals.push(l)
      sum += l
    }
  }
  if (vals.length === 0) return { floorLuma: 0, meanLuma: 0, isDarkScene: true }
  const meanLuma = sum / vals.length
  vals.sort((a, b) => a - b)
  const floorLuma = vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.1))]!
  return { floorLuma, meanLuma, isDarkScene: meanLuma < 42 }
}

/** Compute robust 10th-percentile luminance on the clean 3..8px ring around a StarAlphaMask (shared by web + extension). */
export function computeRingFloorLuma(image: RawImageData, mask: StarAlphaMask, strength = 1): number {
  return computeRingLumaStats(image, mask, strength).floorLuma
}

/**
 * Exact reverse alpha-blending strictly inside the star silhouette with
 * finish-selectable perimeter & core cleanup:
 *  - 'optical'  : pure reverse blend + high-alpha core guard (0 outside delta)
 *  - 'balanced' : reverse blend + strict 1.5–2px H.264 DCT rim-ringing polish
 *  - 'textured' : reverse blend + local 3x3 texture patch continuity on core + 2px rim
 *  - 'smooth'   : reverse blend + biharmonic gradient blend on core + 2px rim
 */
export function removeWithAlphaMap(
  image: RawImageData,
  mask: StarAlphaMask,
  strength = 1,
  finish?: StarFinishMode,
  opts?: RemoveAlphaOptions,
): void {
  const { width: W, height: H, data } = image
  const x0 = Math.max(0, mask.x)
  const y0 = Math.max(0, mask.y)
  const x1 = Math.min(W, mask.x + mask.w)
  const y1 = Math.min(H, mask.y + mask.h)
  if (x1 <= x0 || y1 <= y0) return

  const resolvedFinish: StarFinishMode = finish ?? (mask.source === 'temporal-video' ? 'balanced' : 'optical')
  const pw = x1 - x0
  const ph = y1 - y0
  const guardedIdx: number[] = []
  const guardedWeight: number[] = []
  const clippedFlags = new Uint8Array(pw * ph)
  const safeDarkFloor =
    opts?.ringFloorLuma !== undefined
      ? Math.max(0, opts.ringFloorLuma - (opts.ringFloorLuma < 45 ? Math.max(4, opts.ringFloorLuma * 0.25) : 18))
      : -1

  // Pass 1: reverse alpha blend where safe; tag clipped highlights & guard dark underflow
  for (let py = 0; py < ph; py++) {
    const my = y0 + py - mask.y
    for (let px = 0; px < pw; px++) {
      const mx = x0 + px - mask.x
      const a = clamp(mask.alpha[my * mask.w + mx]! * strength, 0, STAR_MAX_ALPHA)
      if (a <= STAR_ALPHA_EPS) continue
      const idx = ((y0 + py) * W + (x0 + px)) * 4
      const r = data[idx]!
      const g = data[idx + 1]!
      const b = data[idx + 2]!
      const inv = 1 / Math.max(0.06, 1 - a)

      let nr = (r - a * 255) * inv
      let ng = (g - a * 255) * inv
      let nb = (b - a * 255) * inv

      // Dark-underflow luminance-floor guard: compare luminance vs. luminance (never single RGB channel!)
      // so saturated blue oceans/skies or warm tones never falsely trigger white-ghost blendback.
      let underflowed = false
      const predLuma = 0.2126 * nr + 0.7152 * ng + 0.0722 * nb
      if (safeDarkFloor >= 0 && predLuma < safeDarkFloor) {
        underflowed = true
        const deficit = clamp((safeDarkFloor - predLuma) / 28, 0, 1)
        const lift = safeDarkFloor - predLuma
        // Preserve chromaticity by shifting toward safe local floor luminance before gentle fallback blend
        const origBlend = clamp(deficit * 0.55, 0, 0.75)
        nr = (nr + lift) * (1 - origBlend) + r * origBlend
        ng = (ng + lift) * (1 - origBlend) + g * origBlend
        nb = (nb + lift) * (1 - origBlend) + b * origBlend
      } else if (nr < -8 || ng < -8 || nb < -8) {
        // Even without explicit ringFloorLuma, avoid crushing pixels to solid black on extreme underflow
        underflowed = true
        const maxDef = Math.max(-nr, -ng, -nb)
        const wGuard = clamp((maxDef - 8) / 40, 0, 0.65)
        nr = Math.max(0, nr) * (1 - wGuard) + r * 0.35 * wGuard
        ng = Math.max(0, ng) * (1 - wGuard) + g * 0.35 * wGuard
        nb = Math.max(0, nb) * (1 - wGuard) + b * 0.35 * wGuard
      }

      data[idx] = clamp(Math.round(nr), 0, 255)
      data[idx + 1] = clamp(Math.round(ng), 0, 255)
      data[idx + 2] = clamp(Math.round(nb), 0, 255)

      const clipped = r >= 253 && g >= 253 && b >= 253 && a > 0.35
      if (clipped) clippedFlags[py * pw + px] = 1
      if (a > 0.82 || clipped || (underflowed && a > 0.25)) {
        const wCore = clipped ? 0.85 : underflowed ? 0.45 : clamp((a - 0.82) / 0.12, 0, 1)
        if (wCore > 0.01) {
          guardedIdx.push(py * pw + px)
          guardedWeight.push(wCore)
        }
      }
    }
  }

  if (resolvedFinish === 'optical') {
    applyLocalizedCoreGuard(image, mask, strength, x0, y0, pw, ph, guardedIdx, guardedWeight)
    return
  }

  const { rimMask, isSeed, normDist } = buildDilatedRimMask(mask, strength, x0, y0, pw, ph)
  if (resolvedFinish === 'balanced') {
    applyLocalizedCoreGuard(image, mask, strength, x0, y0, pw, ph, guardedIdx, guardedWeight)
    if (!opts?.disableRimOnDark) {
      applyPerimeterRimPolish(image, x0, y0, pw, ph, rimMask, isSeed, normDist)
    }
    return
  }

  const workMask = new Uint8Array(rimMask)
  const coreThresh = resolvedFinish === 'smooth' ? 0.46 : 0.40
  for (let py = 0; py < ph; py++) {
    const my = y0 + py - mask.y
    for (let px = 0; px < pw; px++) {
      const pi = py * pw + px
      const mx = x0 + px - mask.x
      const a = clamp(mask.alpha[my * mask.w + mx]! * strength, 0, STAR_MAX_ALPHA)
      if (a <= STAR_ALPHA_EPS) continue
      if (normDist[pi]! <= coreThresh || a > 0.76 || clippedFlags[pi]) {
        workMask[pi] = 1
      }
    }
  }

  if (resolvedFinish === 'textured') {
    applyTexturePatchFinish(image, x0, y0, pw, ph, workMask)
  } else {
    applySmoothHarmonicFinish(image, x0, y0, pw, ph, workMask)
  }
}
