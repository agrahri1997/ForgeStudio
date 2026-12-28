/**
 * Closed-Area Precision Watermark Detection (`Manual` Mode — `v2.1.0`).
 *
 * When a user draws or clicks a closed region around ANY watermark (Gemini sparkle,
 * shifted mark, "ForgeStudio" / Veo / Flow text, Sora/Kling badge, channel bug, or
 * custom logo), `detectBoundedRoiWatermark()` isolates ONLY the watermark silhouette
 * inside the box so surrounding textures remain 100% untouched.
 *
 *   - Image path: **local morphological White/Black Top-Hat + local median high-pass
 *     residual** (immune to hard background step edges like sky → dark building!)
 *     with hysteresis stroke thresholding + 2px anti-aliasing halo dilation.
 *   - Video path: temporal stability / variance ratio + median foreground excess
 *     across sampled frames inside the user's box -> locks strictly static marks.
 *
 * Classifies each detected ROI cleanly as:
 *   - `'star-alpha'`   -> route to optical reverse alpha-blending (`removeWithAlphaMap`)
 *   - `'text-overlay'` -> route to masked Criminisi exemplar / diffusion (`inpaintMaskedRegion`)
 *   - `'opaque-badge'` -> route to masked Criminisi exemplar / diffusion (`inpaintMaskedRegion`)
 *
 * Strictly deterministic — zero Math.random(), zero Date.now(), zero external calls.
 */
import type { RawImageData } from './inpaint-core'
import { STAR_ALPHA_EPS, STAR_MAX_ALPHA, type StarAlphaMask } from './star-alpha'

export interface NormalizedBox {
  x: number
  y: number
  w: number
  h: number
}

export type BoundedMarkKind = 'star-alpha' | 'text-overlay' | 'opaque-badge'
export type BoundedMarkTypeHint = 'auto' | 'text-logo' | 'corner-sparkle'

export interface BoundedRoiDetectionResult {
  detected: boolean
  mask: StarAlphaMask | null
  /** Exact dilated binary silhouette (length = mask.w * mask.h, 1 = watermark pixel). */
  binaryMask?: Uint8Array
  /** Classified mark type so callers pick optical reverse-alpha vs masked Criminisi/diffusion honestly. */
  markKind?: BoundedMarkKind
  isOpaque: boolean
  coverageRatio: number
  reason?: string
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

function luma(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function median(vals: number[]): number {
  if (vals.length === 0) return 0
  const s = [...vals].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) * 0.5
}

/** Separable sliding-window min or max filter on a Float32Array (O(w*h*r), small r). */
function morph1D(src: Float32Array, w: number, h: number, radius: number, isMax: boolean, horizontal: boolean): Float32Array {
  const out = new Float32Array(w * h)
  if (horizontal) {
    for (let y = 0; y < h; y++) {
      const row = y * w
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - radius)
        const x1 = Math.min(w - 1, x + radius)
        let best = src[row + x0]!
        for (let k = x0 + 1; k <= x1; k++) {
          const v = src[row + k]!
          if (isMax ? v > best : v < best) best = v
        }
        out[row + x] = best
      }
    }
  } else {
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - radius)
      const y1 = Math.min(h - 1, y + radius)
      for (let x = 0; x < w; x++) {
        let best = src[y0 * w + x]!
        for (let k = y0 + 1; k <= y1; k++) {
          const v = src[k * w + x]!
          if (isMax ? v > best : v < best) best = v
        }
        out[y * w + x] = best
      }
    }
  }
  return out
}

/** Fast separable opening (erode -> dilate) and closing (dilate -> erode). */
function morphOpenClose(src: Float32Array, w: number, h: number, radius: number, isClose: boolean): Float32Array {
  const tmp1 = morph1D(src, w, h, radius, isClose, true)
  const step1 = morph1D(tmp1, w, h, radius, isClose, false)
  const tmp2 = morph1D(step1, w, h, radius, !isClose, true)
  return morph1D(tmp2, w, h, radius, !isClose, false)
}

/**
 * Fast approximate local step-edge-safe background luminance using an O(w*h)
 * strided sample quantile (`quantile ∈ (0,1)`):
 *   - `0.50` = median (step-edge safe for neutral/unknown polarity)
 *   - `0.28` = lower quartile (stays anchored on dark wall even inside dense bright letter clusters!)
 *   - `0.72` = upper quartile (stays anchored on light paper even inside dense dark letter clusters!)
 */
function computeLocalStepSafeBackground(lumaArr: Float32Array, w: number, h: number, radius: number, quantile = 0.5): Float32Array {
  const bg = new Float32Array(w * h)
  // Symmetric offset grid centered on (x, y) so hard vertical/horizontal step edges remain centered
  const step = radius <= 3 ? 1 : radius <= 7 ? 2 : 3
  const half = Math.floor(radius / step) * step
  const samples = new Float32Array(121)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let cnt = 0
      for (let dy = -half; dy <= half; dy += step) {
        const sy = y + dy
        if (sy < 0 || sy >= h) continue
        const row = sy * w
        for (let dx = -half; dx <= half; dx += step) {
          const sx = x + dx
          if (sx < 0 || sx >= w) continue
          samples[cnt++] = lumaArr[row + sx]!
        }
      }
      // Insertion sort on <= 121 floats (zero heap allocations)
      for (let i = 1; i < cnt; i++) {
        const v = samples[i]!
        let j = i - 1
        while (j >= 0 && samples[j]! > v) {
          samples[j + 1] = samples[j]!
          j--
        }
        samples[j + 1] = v
      }
      const qIdx = Math.min(cnt - 1, Math.max(0, Math.floor(cnt * quantile)))
      bg[y * w + x] = cnt > 0 ? samples[qIdx]! : lumaArr[y * w + x]!
    }
  }
  return bg
}

/** Light morphological speck open + 2px halo dilation to cover JPEG/H.264 text fringes cleanly. */
function cleanAndDilateBinary(src: Uint8Array, w: number, h: number, dilateRadius = 2): Uint8Array {
  // Remove isolated 1px speckles while preserving thin crisp diagonal/vertical letter stems
  const desp = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (!src[i]) continue
      let nb = 0
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy
        if (ny < 0 || ny >= h) continue
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue
          const nx = x + dx
          if (nx >= 0 && nx < w && src[ny * w + nx]) nb++
        }
      }
      if (nb >= 1) desp[i] = 1
    }
  }
  // Dilate by circular radius `dilateRadius` (covers anti-aliased glyph halo + compression ringing)
  const r2 = dilateRadius * dilateRadius
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!desp[y * w + x]) continue
      for (let dy = -dilateRadius; dy <= dilateRadius; dy++) {
        const ny = y + dy
        if (ny < 0 || ny >= h) continue
        for (let dx = -dilateRadius; dx <= dilateRadius; dx++) {
          if (dx * dx + dy * dy > r2) continue
          const nx = x + dx
          if (nx < 0 || nx >= w) continue
          out[ny * w + nx] = 1
        }
      }
    }
  }
  return out
}

/** Hysteresis growing: start from high-confidence glyph cores, attach weaker anti-aliased fringe pixels. */
function hysteresisThreshold(seedMask: Uint8Array, weakMask: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(seedMask)
  const queue: number[] = []
  for (let i = 0; i < out.length; i++) {
    if (out[i]) queue.push(i)
  }
  let head = 0
  while (head < queue.length) {
    const idx = queue[head++]!
    const x = idx % w
    const y = (idx / w) | 0
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy
      if (ny < 0 || ny >= h) continue
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue
        const nx = x + dx
        if (nx < 0 || nx >= w) continue
        const ni = ny * w + nx
        if (!out[ni] && weakMask[ni]) {
          out[ni] = 1
          queue.push(ni)
        }
      }
    }
  }
  return out
}

/** Measure perimeter-to-area thinness & aspect ratio to classify star vs text vs opaque badge. */
function classifySilhouette(
  binary: Uint8Array,
  bw: number,
  bh: number,
  isOpaque: boolean,
  markTypeHint: BoundedMarkTypeHint = 'auto',
): BoundedMarkKind {
  if (markTypeHint === 'corner-sparkle') return 'star-alpha'
  if (markTypeHint === 'text-logo') return isOpaque ? 'opaque-badge' : 'text-overlay'

  let active = 0
  let borderPixels = 0
  let minX = bw
  let maxX = 0
  let minY = bh
  let maxY = 0
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const i = y * bw + x
      if (!binary[i]) continue
      active++
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
      const touchesZero =
        x === 0 || x === bw - 1 || y === 0 || y === bh - 1 ||
        !binary[i - 1] || !binary[i + 1] || !binary[i - bw] || !binary[i + bw]
      if (touchesZero) borderPixels++
    }
  }
  const spanW = Math.max(1, maxX - minX + 1)
  const spanH = Math.max(1, maxY - minY + 1)
  const aspect = spanW / spanH
  const bboxFill = active / Math.max(1, spanW * spanH)
  const perimeterRatio = borderPixels / Math.max(1, active)

  // Wide wordmarks ("ForgeStudio", timestamps, channel bugs) or thin stroke letters -> text-overlay
  if (aspect >= 1.55 || aspect <= 0.62 || (perimeterRatio > 0.34 && bboxFill < 0.58)) {
    return isOpaque ? 'opaque-badge' : 'text-overlay'
  }
  // Solid dense compact marks -> opaque-badge
  if (isOpaque || bboxFill > 0.68) {
    return 'opaque-badge'
  }
  return 'star-alpha'
}

/** Convert a tight binary silhouette + residual contrast map into a smooth StarAlphaMask + binary mask. */
function buildMaskFromSilhouette(
  binary: Uint8Array,
  rawAlpha: Float32Array,
  x0: number,
  y0: number,
  bw: number,
  bh: number,
  fullW: number,
  source: 'bounded-roi-image' | 'bounded-roi-video',
  isOpaque: boolean,
  markTypeHint: BoundedMarkTypeHint = 'auto',
): BoundedRoiDetectionResult {
  const alpha = new Float32Array(bw * bh)
  let active = 0
  let sumX = 0
  let sumY = 0
  let maxA = 0
  let minX = bw
  let maxX = 0
  let minY = bh
  let maxY = 0

  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const i = y * bw + x
      if (!binary[i]) continue
      const a = clamp(rawAlpha[i]!, 0.14, STAR_MAX_ALPHA)
      if (a <= STAR_ALPHA_EPS) continue
      alpha[i] = a
      active++
      sumX += x
      sumY += y
      if (a > maxA) maxA = a
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }

  const total = bw * bh
  const coverageRatio = active / Math.max(1, total)
  if (active < 12 || coverageRatio > 0.92) {
    return {
      detected: false,
      mask: null,
      isOpaque,
      coverageRatio,
      reason: active < 12 ? 'No distinct watermark silhouette inside box.' : 'Box appears fully filled; toggle full-box fill if opaque.',
    }
  }

  const markKind = classifySilhouette(binary, bw, bh, isOpaque, markTypeHint)
  const cx = x0 + sumX / active
  const cy = y0 + sumY / active
  const radius = Math.max(8, Math.hypot(maxX - minX, maxY - minY) * 0.5)
  const corner: 'bottom-right' | 'bottom-left' = cx >= fullW * 0.5 ? 'bottom-right' : 'bottom-left'

  return {
    detected: true,
    isOpaque,
    markKind,
    binaryMask: binary,
    coverageRatio,
    mask: {
      x: x0,
      y: y0,
      w: bw,
      h: bh,
      cx,
      cy,
      radius,
      exponent: 0.72,
      peakAlpha: clamp(maxA, 0.15, STAR_MAX_ALPHA),
      confidence: clamp(0.72 + Math.min(0.24, (1 - coverageRatio) * 0.3), 0.5, 0.96),
      corner,
      source,
      isOpaque,
      alpha,
    },
  }
}

/**
 * Single-Image / Video Closed-Area Precision Watermark Silhouette Solver (`Manual` Mode).
 * Handles multi-tone step edges (e.g. "ForgeStudio" over blue sky + dark building wall)
 * cleanly via morphological White/Black Top-Hat + local box-median high-pass residual.
 */
export function detectBoundedRoiWatermark(
  image: RawImageData,
  region: NormalizedBox,
  opts: { videoFrames?: readonly RawImageData[]; markTypeHint?: BoundedMarkTypeHint } = {},
): BoundedRoiDetectionResult {
  const { width: W, height: H } = image
  const x0 = clamp(Math.floor(region.x * W), 0, Math.max(0, W - 1))
  const y0 = clamp(Math.floor(region.y * H), 0, Math.max(0, H - 1))
  const x1 = clamp(Math.ceil((region.x + region.w) * W), x0 + 1, W)
  const y1 = clamp(Math.ceil((region.y + region.h) * H), y0 + 1, H)
  const bw = x1 - x0
  const bh = y1 - y0
  if (bw < 8 || bh < 8) {
    return { detected: false, mask: null, isOpaque: false, coverageRatio: 0, reason: 'Box too small.' }
  }

  // Video multi-frame static silhouette path (bounded downscale + step-edge-safe local median background)
  const vFrames = opts.videoFrames?.filter((f) => f.width === W && f.height === H) ?? []
  if (vFrames.length >= 3) {
    const fullN = bw * bh
    const maxSide = Math.max(bw, bh)
    const vScale = fullN > 80_000 || maxSide > 480 ? Math.max(1, maxSide / 480, Math.sqrt(fullN / 80_000)) : 1
    const vw = vScale > 1.05 ? Math.max(16, Math.round(bw / vScale)) : bw
    const vh = vScale > 1.05 ? Math.max(16, Math.round(bh / vScale)) : bh
    const n = vw * vh
    const m2L = new Float32Array(n)
    const medL = new Float32Array(n)
    const lumSamples = new Array<number>(vFrames.length)

    for (let y = 0; y < vh; y++) {
      const sy = Math.min(bh - 1, Math.floor((y * bh) / vh))
      for (let x = 0; x < vw; x++) {
        const sx = Math.min(bw - 1, Math.floor((x * bw) / vw))
        let sum = 0
        for (let fi = 0; fi < vFrames.length; fi++) {
          const i = ((y0 + sy) * W + (x0 + sx)) * 4
          const d = vFrames[fi]!.data
          const lv = luma(d[i]!, d[i + 1]!, d[i + 2]!)
          lumSamples[fi] = lv
          sum += lv
        }
        const mu = sum / vFrames.length
        let vSum = 0
        for (let fi = 0; fi < vFrames.length; fi++) {
          const diff = lumSamples[fi]! - mu
          vSum += diff * diff
        }
        const idx = y * vw + x
        m2L[idx] = Math.sqrt(vSum / vFrames.length)
        medL[idx] = median(lumSamples)
      }
    }

    const edgeStds: number[] = []
    for (let y = 0; y < vh; y++) {
      for (let x = 0; x < vw; x++) {
        if (x < 2 || x >= vw - 2 || y < 2 || y >= vh - 2) {
          edgeStds.push(m2L[y * vw + x]!)
        }
      }
    }
    const bgStd = Math.max(2, median(edgeStds))
    // Step-edge-safe local median background across the temporally stabilized frame
    const seR = clamp(Math.round(Math.min(vw, vh) * 0.11), 4, 10)
    const localMedBg = computeLocalStepSafeBackground(medL, vw, vh, seR, 0.5)

    const rawBinSmall = new Uint8Array(n)
    const rawAlphaSmall = new Float32Array(n)
    let lowVarHits = 0
    for (let i = 0; i < n; i++) {
      const bgL = localMedBg[i]!
      const excess = medL[i]! - bgL
      const absExcess = Math.abs(excess)
      const isStatic = m2L[i]! < bgStd * 0.72
      if ((isStatic && absExcess > 10) || excess > 22) {
        rawBinSmall[i] = 1
        if (m2L[i]! < 3.5) lowVarHits++
        const denom = excess >= 0 ? Math.max(24, 255 - bgL) : Math.max(24, bgL)
        rawAlphaSmall[i] = clamp(absExcess / denom, 0.14, STAR_MAX_ALPHA)
      }
    }

    const cleanedSmall = cleanAndDilateBinary(rawBinSmall, vw, vh, 2)
    const activeCnt = cleanedSmall.reduce((acc, v) => acc + v, 0)
    const isOpaque = activeCnt > 0 && lowVarHits / Math.max(1, activeCnt) > 0.65

    let cleaned = cleanedSmall
    let rawAlpha = rawAlphaSmall
    if (vw !== bw || vh !== bh) {
      cleaned = new Uint8Array(fullN)
      rawAlpha = new Float32Array(fullN)
      for (let y = 0; y < bh; y++) {
        const sy = Math.min(vh - 1, Math.floor((y * vh) / bh))
        for (let x = 0; x < bw; x++) {
          const sx = Math.min(vw - 1, Math.floor((x * vw) / bw))
          const si = sy * vw + sx
          const di = y * bw + x
          cleaned[di] = cleanedSmall[si]!
          rawAlpha[di] = rawAlphaSmall[si]!
        }
      }
    }

    const res = buildMaskFromSilhouette(cleaned, rawAlpha, x0, y0, bw, bh, W, 'bounded-roi-video', isOpaque, opts.markTypeHint)
    if (res.detected) return res
  }

  // Single-image local morphological White/Black Top-Hat + polarity-consistent step-edge-safe background.
  // Keep <= 80K px / <= 480px wordmarks at native 1:1 resolution so thin letter stems & halos never blur.
  const { data } = image
  const fullN = bw * bh
  const maxSide = Math.max(bw, bh)
  const downscale = fullN > 80_000 || maxSide > 480 ? Math.max(1, maxSide / 480, Math.sqrt(fullN / 80_000)) : 1
  const sw = downscale > 1.05 ? Math.max(16, Math.round(bw / downscale)) : bw
  const sh = downscale > 1.05 ? Math.max(16, Math.round(bh / downscale)) : bh
  const n = sw * sh
  const roiLuma = new Float32Array(n)
  for (let y = 0; y < sh; y++) {
    const sy = Math.min(bh - 1, Math.floor((y * bh) / sh))
    for (let x = 0; x < sw; x++) {
      const sx = Math.min(bw - 1, Math.floor((x * bw) / sw))
      const idx = ((y0 + sy) * W + (x0 + sx)) * 4
      roiLuma[y * sw + x] = luma(data[idx]!, data[idx + 1]!, data[idx + 2]!)
    }
  }

  // Scale morphological structuring element to box height (catches both thin & thick letter stems)
  const seRadius = clamp(Math.round(Math.min(sw, sh) * 0.11), 5, 12)
  const opened = morphOpenClose(roiLuma, sw, sh, seRadius, false)
  const closed = morphOpenClose(roiLuma, sw, sh, seRadius, true)
  const localMed = computeLocalStepSafeBackground(roiLuma, sw, sh, seRadius, 0.5)

  // Detect dominant watermark polarity first so dark mortar/roofline seams behind white text
  // (or bright glare specs behind dark text) are NEVER erroneously masked or destroyed.
  let whiteVotes = 0
  let blackVotes = 0
  for (let i = 0; i < n; i++) {
    const val = roiLuma[i]!
    const wth = val - opened[i]!
    const bth = closed[i]! - val
    const diff = val - localMed[i]!
    if (wth > 14 && diff > 14) whiteVotes++
    if (bth > 14 && diff < -14) blackVotes++
  }
  const polarity: 'bright' | 'dark' | 'both' =
    whiteVotes >= Math.max(20, blackVotes * 1.15)
      ? 'bright'
      : blackVotes >= Math.max(20, whiteVotes * 1.15)
        ? 'dark'
        : 'both'

  // Keep localMed (0.50) anchored on clean walls even next to dark mortar/roofline seams
  // (p28 drops onto dark seams and over-masks normal adjacent concrete!).
  const localBg = localMed

  const signedRes = new Float32Array(n)
  const scoreMag = new Float32Array(n)
  const hist = new Uint32Array(256)

  for (let i = 0; i < n; i++) {
    const val = roiLuma[i]!
    const whiteTopHat = Math.max(0, val - opened[i]!)
    const blackTopHat = Math.max(0, closed[i]! - val)
    const medDiff = val - localBg[i]!

    let combined = 0
    if (polarity === 'bright') {
      // Strictly bright foreground — ignores dark architectural seams & shadows completely!
      if (medDiff > 10 && whiteTopHat > 8) {
        combined = Math.min(Math.max(whiteTopHat, medDiff * 0.9), medDiff * 1.35)
      } else if (medDiff > 28) {
        combined = medDiff * 0.9
      }
    } else if (polarity === 'dark') {
      if (medDiff < -10 && blackTopHat > 8) {
        combined = Math.min(Math.max(blackTopHat, -medDiff * 0.9), -medDiff * 1.35)
      } else if (medDiff < -28) {
        combined = -medDiff * 0.9
      }
    } else {
      if (medDiff > 6 && whiteTopHat > 6) {
        combined = Math.min(whiteTopHat, medDiff * 1.35)
      } else if (medDiff < -6 && blackTopHat > 6) {
        combined = Math.min(blackTopHat, -medDiff * 1.35)
      } else if (Math.abs(medDiff) > 18) {
        combined = Math.abs(medDiff) * 0.9
      }
    }

    signedRes[i] = medDiff
    scoreMag[i] = combined
    hist[Math.min(255, combined | 0)]++
  }

  // O(n) 256-bin percentile noise floor estimate (safe for >1M pixel ROIs)
  const p50Target = Math.floor(n * 0.50)
  let acc = 0
  let medianNoise = 0
  for (let b = 0; b < 256; b++) {
    acc += hist[b]!
    if (acc >= p50Target) {
      medianNoise = b
      break
    }
  }
  // Tight hysteresis thresholds: capture crisp text strokes + AA edges without eating textured concrete walls
  const strongThresh = clamp(medianNoise + 24, 22, 48)
  const weakThresh = clamp(medianNoise + 12, 12, 28)

  const seedMask = new Uint8Array(n)
  const weakMask = new Uint8Array(n)
  const smallAlpha = new Float32Array(n)
  let opaqueSum = 0
  let hitCount = 0

  for (let i = 0; i < n; i++) {
    const s = scoreMag[i]!
    if (s >= weakThresh) {
      weakMask[i] = 1
      if (s >= strongThresh) seedMask[i] = 1
      const bgL = localBg[i]!
      const exc = signedRes[i]!
      const denom = exc >= 0 ? Math.max(24, 255 - bgL) : Math.max(24, bgL)
      const estA = clamp(Math.abs(exc) / denom, 0.14, STAR_MAX_ALPHA)
      smallAlpha[i] = estA
      if (s >= strongThresh) {
        hitCount++
        if (estA > 0.72) opaqueSum++
      }
    }
  }

  const grown = hysteresisThreshold(seedMask, weakMask, sw, sh)
  // Dilate by 2px so anti-aliased letter rims & JPEG ringing vanish completely
  const cleanedSmall = cleanAndDilateBinary(grown, sw, sh, 2)
  const isOpaque = hitCount > 0 && opaqueSum / hitCount > 0.52

  // Upsample back to exact (bw, bh) when analysis ran on a downscaled proxy
  let cleaned = cleanedSmall
  let rawAlpha = smallAlpha
  if (sw !== bw || sh !== bh) {
    cleaned = new Uint8Array(fullN)
    rawAlpha = new Float32Array(fullN)
    for (let y = 0; y < bh; y++) {
      const sy = Math.min(sh - 1, Math.floor((y * sh) / bh))
      for (let x = 0; x < bw; x++) {
        const sx = Math.min(sw - 1, Math.floor((x * sw) / bw))
        const si = sy * sw + sx
        const di = y * bw + x
        cleaned[di] = cleanedSmall[si]!
        rawAlpha[di] = smallAlpha[si]!
      }
    }
  }

  // Final polarity safety closure: absorb any tiny unmasked bright/dark letter islands
  // (e.g. inside dense intersections of "F"/"S"/"d" over dark walls) so diffusion/Criminisi
  // can NEVER smear leftover bright glyph dots back into the surrounding surface.
  if (polarity !== 'both') {
    const cleanRef: number[] = []
    for (let y = 0; y < bh; y += 2) {
      for (let x = 0; x < bw; x += 2) {
        const di = y * bw + x
        if (cleaned[di]) continue
        const px = ((y0 + y) * W + (x0 + x)) * 4
        cleanRef.push(luma(data[px]!, data[px + 1]!, data[px + 2]!))
      }
    }
    const bgRef = median(cleanRef)
    const brightLimit = bgRef + 55
    const darkLimit = bgRef - 55
    const extra = new Uint8Array(cleaned)
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const di = y * bw + x
        if (cleaned[di]) continue
        // Only check pixels tightly bordering the detected glyph mask (radius <= 3px)
        let nearMask = false
        for (let dy = -3; dy <= 3 && !nearMask; dy++) {
          const ny = y + dy
          if (ny < 0 || ny >= bh) continue
          for (let dx = -3; dx <= 3; dx++) {
            const nx = x + dx
            if (nx >= 0 && nx < bw && cleaned[ny * bw + nx]) {
              nearMask = true
              break
            }
          }
        }
        if (!nearMask) continue
        const px = ((y0 + y) * W + (x0 + x)) * 4
        const lv = luma(data[px]!, data[px + 1]!, data[px + 2]!)
        if ((polarity === 'bright' && lv > brightLimit) || (polarity === 'dark' && lv < darkLimit)) {
          extra[di] = 1
          rawAlpha[di] = Math.max(rawAlpha[di]!, 0.65)
        }
      }
    }
    cleaned = extra
  }

  return buildMaskFromSilhouette(
    cleaned,
    rawAlpha,
    x0,
    y0,
    bw,
    bh,
    W,
    'bounded-roi-image',
    isOpaque,
    opts.markTypeHint,
  )
}
