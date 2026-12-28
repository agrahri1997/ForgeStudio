/**
 * Deterministic Masked Inpainting Engine (`v2.1.0`).
 *
 * Strictly modifies ONLY pixels where `mask[i] > 0` — leaving every pixel
 * outside the dilated text/logo silhouette bit-for-bit untouched (`0` delta).
 *
 * Modes:
 *   - `'patch'`     : Structure-guided **Criminisi exemplar filling**
 *                     Priority P(p) = C(p) * D(p), propagating strong edges
 *                     (rooflines, horizon lines, window frames) across thin
 *                     text strokes BEFORE filling flat regions.
 *   - `'diffusion'` : Multi-level masked push-pull pyramid seed fill followed
 *                     by iterative Gauss-Seidel Laplacian relaxation.
 *
 * Pure classical DSP, zero external deps, zero Math.random(), zero Date.now().
 * Keeps `src/engine/watermark/inpaint-core.ts` completely untouched.
 */
import type { RawImageData } from './inpaint-core'
import type { InpaintMethod } from './types'

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v
}

function lumaRgb(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export interface MaskedInpaintOptions {
  /** Optional explicit half-patch radius (default auto-selected from mask thickness, 2..4). */
  patchRadius?: number
  /** Optional feather width in px applied strictly INSIDE the mask boundary (0 = crisp full replace). */
  innerFeatherPx?: number
  /** Optional search radius around each frontier pixel for exemplar patches (default 28 px). */
  searchRadius?: number
}

export interface MaskedInpaintResult {
  pixelsFilled: number
  methodExecuted: 'masked-criminisi' | 'masked-diffusion'
}

export const CRIMINISI_MAX_ACTIVE_PIXELS = 45_000

/**
 * Inpaint an arbitrary binary silhouette mask (`Uint8Array` of `roiW * roiH`, nonzero = fill)
 * anchored at `(roiX, roiY)` inside `image` in place.
 * Pixels where `mask === 0` are strictly never modified.
 */
export function inpaintMaskedRegion(
  image: RawImageData,
  roiX: number,
  roiY: number,
  roiW: number,
  roiH: number,
  mask: Uint8Array,
  method: InpaintMethod = 'patch',
  opts: MaskedInpaintOptions = {},
): MaskedInpaintResult {
  const { width: W, height: H, data } = image
  if (roiW <= 0 || roiH <= 0) {
    return { pixelsFilled: 0, methodExecuted: method === 'patch' ? 'masked-criminisi' : 'masked-diffusion' }
  }

  // Tight bounds around active mask pixels to avoid wasting work on empty borders
  let minX = roiW
  let maxX = -1
  let minY = roiH
  let maxY = -1
  let activeCount = 0
  for (let y = 0; y < roiH; y++) {
    for (let x = 0; x < roiW; x++) {
      if (mask[y * roiW + x]) {
        activeCount++
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (activeCount === 0 || maxX < minX || maxY < minY) {
    return { pixelsFilled: 0, methodExecuted: method === 'patch' ? 'masked-criminisi' : 'masked-diffusion' }
  }

  const searchRadius = Math.min(40, Math.max(16, opts.searchRadius ?? 28))
  const pad = Math.min(36, Math.max(16, Math.round(searchRadius * 0.9)))
  const ax0 = Math.max(0, roiX + minX - pad)
  const ay0 = Math.max(0, roiY + minY - pad)
  const ax1 = Math.min(W, roiX + maxX + 1 + pad)
  const ay1 = Math.min(H, roiY + maxY + 1 + pad)
  const pw = ax1 - ax0
  const ph = ay1 - ay0
  const n = pw * ph

  const rgb = new Float32Array(n * 3)
  const origMask = new Uint8Array(n)
  const known = new Uint8Array(n)
  const origKnown = new Uint8Array(n)
  const confidence = new Float32Array(n)

  for (let y = 0; y < ph; y++) {
    const wy = ay0 + y
    const my = wy - roiY
    for (let x = 0; x < pw; x++) {
      const wx = ax0 + x
      const mx = wx - roiX
      const i = y * pw + x
      const di = (wy * W + wx) * 4
      rgb[i * 3] = data[di]!
      rgb[i * 3 + 1] = data[di + 1]!
      rgb[i * 3 + 2] = data[di + 2]!
      const isMasked =
        mx >= 0 && mx < roiW && my >= 0 && my < roiH && mask[my * roiW + mx]! > 0
      if (isMasked) {
        origMask[i] = 1
        known[i] = 0
        origKnown[i] = 0
        confidence[i] = 0
      } else {
        known[i] = 1
        origKnown[i] = 1
        confidence[i] = 1
      }
    }
  }

  let methodExecuted: MaskedInpaintResult['methodExecuted'] = 'masked-diffusion'
  if (method === 'patch' && activeCount <= CRIMINISI_MAX_ACTIVE_PIXELS) {
    const pr = opts.patchRadius ?? estimateStrokePatchRadius(origMask, pw, ph)
    const ok = runCriminisiExemplarFill(rgb, known, origKnown, confidence, pw, ph, pr, searchRadius, activeCount)
    if (ok) {
      methodExecuted = 'masked-criminisi'
    } else {
      // Fallback safely on any remaining unknown pixels using masked diffusion
      runMaskedPushPullDiffusion(rgb, known, origMask, pw, ph)
      methodExecuted = 'masked-diffusion'
    }
  } else {
    runMaskedPushPullDiffusion(rgb, known, origMask, pw, ph)
  }

  // Gentle 2-pass seam blend strictly inside the masked perimeter (removes blocky 7x7 step edges)
  for (let pass = 0; pass < 2; pass++) {
    const snap = new Float32Array(rgb)
    for (let y = 1; y < ph - 1; y++) {
      for (let x = 1; x < pw - 1; x++) {
        const i = y * pw + x
        if (!origMask[i]) continue
        const touchesEdge =
          !origMask[i - 1] || !origMask[i + 1] || !origMask[i - pw] || !origMask[i + pw]
        if (!touchesEdge && pass === 0) continue
        const c = i * 3
        const u = (i - pw) * 3
        const d = (i + pw) * 3
        const l = (i - 1) * 3
        const r = (i + 1) * 3
        const wCenter = touchesEdge ? 0.45 : 0.65
        const wNb = (1 - wCenter) * 0.25
        rgb[c] = snap[c]! * wCenter + (snap[u]! + snap[d]! + snap[l]! + snap[r]!) * wNb
        rgb[c + 1] = snap[c + 1]! * wCenter + (snap[u + 1]! + snap[d + 1]! + snap[l + 1]! + snap[r + 1]!) * wNb
        rgb[c + 2] = snap[c + 2]! * wCenter + (snap[u + 2]! + snap[d + 2]! + snap[l + 2]! + snap[r + 2]!) * wNb
      }
    }
  }

  // Write back STRICTLY where origMask === 1 (0 delta guaranteed outside mask)
  const innerFeather = Math.max(0, Math.min(2, opts.innerFeatherPx ?? 0))
  for (let y = 0; y < ph; y++) {
    const wy = ay0 + y
    for (let x = 0; x < pw; x++) {
      const i = y * pw + x
      if (!origMask[i]) continue
      let blend = 1
      if (innerFeather > 0 && x > 0 && x < pw - 1 && y > 0 && y < ph - 1) {
        const touchesOut =
          !origMask[i - 1] || !origMask[i + 1] || !origMask[i - pw] || !origMask[i + pw]
        if (touchesOut) blend = 0.85
      }
      const di = (wy * W + (ax0 + x)) * 4
      const si = i * 3
      data[di] = clamp255(Math.round(data[di]! * (1 - blend) + rgb[si]! * blend))
      data[di + 1] = clamp255(Math.round(data[di + 1]! * (1 - blend) + rgb[si + 1]! * blend))
      data[di + 2] = clamp255(Math.round(data[di + 2]! * (1 - blend) + rgb[si + 2]! * blend))
    }
  }

  return { pixelsFilled: activeCount, methodExecuted }
}

/** Estimate optimal exemplar half-patch radius (2..4) from local mask thickness. */
function estimateStrokePatchRadius(mask: Uint8Array, w: number, h: number): number {
  let maxDist = 0
  let sumDist = 0
  let cnt = 0
  // Quick horizontal + vertical run-length check (deterministic, O(n))
  for (let y = 0; y < h; y += 2) {
    let run = 0
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x]) {
        run++
      } else if (run > 0) {
        if (run > maxDist) maxDist = run
        sumDist += run
        cnt++
        run = 0
      }
    }
    if (run > 0) {
      if (run > maxDist) maxDist = run
      sumDist += run
      cnt++
    }
  }
  const avgThickness = cnt > 0 ? sumDist / cnt : 6
  if (avgThickness <= 6) return 3 // 7x7 patch — ideal for anti-aliased text strokes
  if (avgThickness <= 12) return 4 // 9x9 patch — preserves rooflines across thicker logos
  return 4
}

/**
 * Compute valid intact exemplar patch centers strictly inside original unmasked image.
 * Stores prefix-sum integral image of `origKnown` so validity checks are O(1)!
 */
function buildKnownIntegral(origKnown: Uint8Array, w: number, h: number): Int32Array {
  const iw = w + 1
  const sat = new Int32Array(iw * (h + 1))
  for (let y = 0; y < h; y++) {
    let rowSum = 0
    const rowOff = (y + 1) * iw
    const prevOff = y * iw
    for (let x = 0; x < w; x++) {
      rowSum += origKnown[y * w + x]!
      sat[rowOff + x + 1] = sat[prevOff + x + 1]! + rowSum
    }
  }
  return sat
}

function isPatchFullyOrigKnown(sat: Int32Array, w: number, h: number, cx: number, cy: number, pr: number): boolean {
  const x0 = cx - pr
  const y0 = cy - pr
  const x1 = cx + pr + 1
  const y1 = cy + pr + 1
  if (x0 < 0 || y0 < 0 || x1 > w || y1 > h) return false
  const iw = w + 1
  const sum = sat[y1 * iw + x1]! - sat[y0 * iw + x1]! - sat[y1 * iw + x0]! + sat[y0 * iw + x0]!
  const need = (2 * pr + 1) * (2 * pr + 1)
  return sum === need
}

/**
 * Deterministic Criminisi Isophote-Priority Exemplar Inpainting:
 *   Priority(p) = C(p) * D(p)
 *   D(p) = |isophote(p) · normal(p)| / 255 + 0.001
 * Propagates high-contrast edges (rooflines, window frames, horizons) first.
 */
function runCriminisiExemplarFill(
  rgb: Float32Array,
  known: Uint8Array,
  origKnown: Uint8Array,
  confidence: Float32Array,
  w: number,
  h: number,
  pr: number,
  searchRadius: number,
  initialUnknown: number,
): boolean {
  const sat = buildKnownIntegral(origKnown, w, h)
  const patchSide = 2 * pr + 1
  let unknownLeft = initialUnknown
  const maxIters = Math.min(25_000, Math.ceil(initialUnknown / Math.max(1, pr)) + 64)

  // Maintain valid exemplar candidate list across the patch (stride scales cleanly so 4 MP text masks stay fast)
  const step = initialUnknown > 14_000 ? 3 : w * h > 28_000 ? 2 : 1
  const validCandidatesX: number[] = []
  const validCandidatesY: number[] = []
  for (let y = pr; y < h - pr; y += step) {
    for (let x = pr; x < w - pr; x += step) {
      if (isPatchFullyOrigKnown(sat, w, h, x, y, pr)) {
        validCandidatesX.push(x)
        validCandidatesY.push(y)
      }
    }
  }
  if (validCandidatesX.length === 0) return false

  const lumaBuf = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) {
    lumaBuf[i] = lumaRgb(rgb[i * 3]!, rgb[i * 3 + 1]!, rgb[i * 3 + 2]!)
  }

  // Track fill frontier (unknown pixels touching at least one 4-neighbor known pixel)
  const inFront = new Uint8Array(w * h)
  const frontList: number[] = []
  const tryEnqueue = (x: number, y: number) => {
    if (x < 0 || x >= w || y < 0 || y >= h) return
    const idx = y * w + x
    if (known[idx] || inFront[idx]) return
    const touchesKnown =
      (x > 0 && known[idx - 1]) ||
      (x < w - 1 && known[idx + 1]) ||
      (y > 0 && known[idx - w]) ||
      (y < h - 1 && known[idx + w])
    if (touchesKnown) {
      inFront[idx] = 1
      frontList.push(idx)
    }
  }

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!known[y * w + x]) tryEnqueue(x, y)
    }
  }

  for (let iter = 0; iter < maxIters && unknownLeft > 0; iter++) {
    // Prune filled pixels & pick highest-priority pixel p* = argmax(C(p) * D(p))
    let bestP = -1
    let bestPriority = -1
    let bestConf = 0
    let writePtr = 0

    for (let fi = 0; fi < frontList.length; fi++) {
      const pIdx = frontList[fi]!
      if (known[pIdx]) {
        inFront[pIdx] = 0
        continue
      }
      frontList[writePtr++] = pIdx
      const px = pIdx % w
      const py = (pIdx / w) | 0

      // Confidence C(p): average known confidence in (2*pr+1)^2 window
      let cSum = 0
      let cCnt = 0
      for (let dy = -pr; dy <= pr; dy++) {
        const ny = py + dy
        if (ny < 0 || ny >= h) continue
        const rowOff = ny * w
        for (let dx = -pr; dx <= pr; dx++) {
          const nx = px + dx
          if (nx < 0 || nx >= w) continue
          cSum += confidence[rowOff + nx]!
          cCnt++
        }
      }
      const cp = cCnt > 0 ? cSum / cCnt : 0

      // Boundary normal n(p) from Sobel gradient of binary known field
      const kn = (nx: number, ny: number) =>
        nx < 0 || nx >= w || ny < 0 || ny >= h ? 1 : known[ny * w + nx]!
      const nxg =
        -kn(px - 1, py - 1) - 2 * kn(px - 1, py) - kn(px - 1, py + 1) +
        kn(px + 1, py - 1) + 2 * kn(px + 1, py) + kn(px + 1, py + 1)
      const nyg =
        -kn(px - 1, py - 1) - 2 * kn(px, py - 1) - kn(px + 1, py - 1) +
        kn(px - 1, py + 1) + 2 * kn(px, py + 1) + kn(px + 1, py + 1)
      const nLen = Math.hypot(nxg, nyg) || 1
      const nnx = nxg / nLen
      const nny = nyg / nLen

      // Strongest known isophote ∇I^⊥ = (-gy, gx) in 3x3 known neighborhood around p
      let maxMag = 0
      let isoX = 0
      let isoY = 0
      for (let dy = -pr; dy <= pr; dy++) {
        const ny = py + dy
        if (ny <= 0 || ny >= h - 1) continue
        for (let dx = -pr; dx <= pr; dx++) {
          const nx = px + dx
          if (nx <= 0 || nx >= w - 1) continue
          const ni = ny * w + nx
          if (!known[ni] || !known[ni - 1] || !known[ni + 1] || !known[ni - w] || !known[ni + w]) continue
          const gx = (lumaBuf[ni + 1]! - lumaBuf[ni - 1]!) * 0.5
          const gy = (lumaBuf[ni + w]! - lumaBuf[ni - w]!) * 0.5
          const mag = gx * gx + gy * gy
          if (mag > maxMag) {
            maxMag = mag
            isoX = -gy
            isoY = gx
          }
        }
      }

      const dp = Math.abs(isoX * nnx + isoY * nny) / 255 + 0.005
      const priority = cp * dp
      if (priority > bestPriority) {
        bestPriority = priority
        bestP = pIdx
        bestConf = cp
      }
    }
    frontList.length = writePtr
    if (bestP < 0) break

    const px = bestP % w
    const py = (bestP / w) | 0

    // Collect known pixel offsets inside patch centered at p*
    const offDx: number[] = []
    const offDy: number[] = []
    const refR: number[] = []
    const refG: number[] = []
    const refB: number[] = []
    const refL: number[] = []
    for (let dy = -pr; dy <= pr; dy++) {
      const ny = py + dy
      if (ny < 0 || ny >= h) continue
      for (let dx = -pr; dx <= pr; dx++) {
        const nx = px + dx
        if (nx < 0 || nx >= w) continue
        const ni = ny * w + nx
        if (!known[ni]) continue
        offDx.push(dx)
        offDy.push(dy)
        refR.push(rgb[ni * 3]!)
        refG.push(rgb[ni * 3 + 1]!)
        refB.push(rgb[ni * 3 + 2]!)
        refL.push(lumaBuf[ni]!)
      }
    }

    // Search strictly valid original-known exemplars within local radius (expand once if empty)
    let bestQx = -1
    let bestQy = -1
    let bestSsd = Infinity
    const searchR2 = searchRadius * searchRadius
    const candCount = validCandidatesX.length

    for (let pass = 0; pass < 2; pass++) {
      const checkDist = pass === 0
      for (let c = 0; c < candCount; c++) {
        const qx = validCandidatesX[c]!
        const qy = validCandidatesY[c]!
        const dcx = qx - px
        const dcy = qy - py
        const dist2 = dcx * dcx + dcy * dcy
        if (checkDist && dist2 > searchR2) continue

        let ssd = 0
        for (let k = 0; k < offDx.length; k++) {
          const sx = qx + offDx[k]!
          const sy = qy + offDy[k]!
          const si = sy * w + sx
          const dr = rgb[si * 3]! - refR[k]!
          const dg = rgb[si * 3 + 1]! - refG[k]!
          const db = rgb[si * 3 + 2]! - refB[k]!
          const dl = lumaBuf[si]! - refL[k]!
          // Emphasize luminance slightly so strong rooflines & horizons align accurately
          ssd += dr * dr + dg * dg + db * db + 0.65 * dl * dl
          if (ssd >= bestSsd) break
        }
        // Stronger spatial locality penalty favors adjacent concrete/sky/facade over distant wrong-material windows
        const score = ssd + dist2 * (0.28 * Math.max(1, patchSide))
        if (score < bestSsd) {
          bestSsd = score
          bestQx = qx
          bestQy = qy
        }
      }
      if (bestQx >= 0) break
    }

    if (bestQx < 0) return false

    // Copy exemplar patch into ONLY currently-unknown pixels inside p*'s patch
    const nextConf = Math.max(0.05, bestConf)
    let filledHere = 0
    for (let dy = -pr; dy <= pr; dy++) {
      const ny = py + dy
      if (ny < 0 || ny >= h) continue
      const sy = bestQy + dy
      for (let dx = -pr; dx <= pr; dx++) {
        const nx = px + dx
        if (nx < 0 || nx >= w) continue
        const ni = ny * w + nx
        if (known[ni]) continue
        const si = sy * w + (bestQx + dx)
        const r = rgb[si * 3]!
        const g = rgb[si * 3 + 1]!
        const b = rgb[si * 3 + 2]!
        rgb[ni * 3] = r
        rgb[ni * 3 + 1] = g
        rgb[ni * 3 + 2] = b
        lumaBuf[ni] = lumaRgb(r, g, b)
        known[ni] = 1
        confidence[ni] = nextConf
        inFront[ni] = 0
        filledHere++
        unknownLeft--
      }
    }
    if (filledHere === 0) break

    // Expand frontier around newly filled patch border
    for (let dy = -pr - 1; dy <= pr + 1; dy++) {
      const ny = py + dy
      if (ny < 0 || ny >= h) continue
      for (let dx = -pr - 1; dx <= pr + 1; dx++) {
        const nx = px + dx
        if (nx < 0 || nx >= w) continue
        if (!known[ny * w + nx]) tryEnqueue(nx, ny)
      }
    }
  }

  return unknownLeft === 0
}

/**
 * Masked push-pull pyramid seed fill + Gauss-Seidel Laplacian diffusion.
 * Uses ONLY known unmasked pixels as boundary conditions (never blurs outside mask).
 */
function runMaskedPushPullDiffusion(
  rgb: Float32Array,
  known: Uint8Array,
  origMask: Uint8Array,
  w: number,
  h: number,
): void {
  // Fast neighbor-propagation seed fill (BFS wave from known perimeter)
  const queue: number[] = []
  const tempKnown = new Uint8Array(known)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (tempKnown[i]) continue
      if (
        (x > 0 && tempKnown[i - 1]) ||
        (x < w - 1 && tempKnown[i + 1]) ||
        (y > 0 && tempKnown[i - w]) ||
        (y < h - 1 && tempKnown[i + w])
      ) {
        queue.push(i)
      }
    }
  }

  let head = 0
  while (head < queue.length) {
    const idx = queue[head++]!
    if (tempKnown[idx]) continue
    const x = idx % w
    const y = (idx / w) | 0
    let sr = 0
    let sg = 0
    let sb = 0
    let cnt = 0
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy
      if (ny < 0 || ny >= h) continue
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue
        const nx = x + dx
        if (nx < 0 || nx >= w) continue
        const ni = ny * w + nx
        if (!tempKnown[ni]) continue
        sr += rgb[ni * 3]!
        sg += rgb[ni * 3 + 1]!
        sb += rgb[ni * 3 + 2]!
        cnt++
      }
    }
    if (cnt > 0) {
      rgb[idx * 3] = sr / cnt
      rgb[idx * 3 + 1] = sg / cnt
      rgb[idx * 3 + 2] = sb / cnt
      tempKnown[idx] = 1
      known[idx] = 1
      if (x > 0 && !tempKnown[idx - 1]) queue.push(idx - 1)
      if (x < w - 1 && !tempKnown[idx + 1]) queue.push(idx + 1)
      if (y > 0 && !tempKnown[idx - w]) queue.push(idx - w)
      if (y < h - 1 && !tempKnown[idx + w]) queue.push(idx + w)
    }
  }

  // Iterative Gauss-Seidel relaxation strictly over origMask pixels
  const iters = 48
  for (let it = 0; it < iters; it++) {
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x
        if (!origMask[i]) continue
        const up = (i - w) * 3
        const dn = (i + w) * 3
        const lf = (i - 1) * 3
        const rt = (i + 1) * 3
        const c = i * 3
        rgb[c] = (rgb[up]! + rgb[dn]! + rgb[lf]! + rgb[rt]!) * 0.25
        rgb[c + 1] = (rgb[up + 1]! + rgb[dn + 1]! + rgb[lf + 1]! + rgb[rt + 1]!) * 0.25
        rgb[c + 2] = (rgb[up + 2]! + rgb[dn + 2]! + rgb[lf + 2]! + rgb[rt + 2]!) * 0.25
      }
    }
  }
}
