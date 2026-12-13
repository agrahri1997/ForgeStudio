/**
 * Deterministic visible-region reconstruction ("inpainting") for the
 * authorized Watermark Studio module.
 *
 * Method:
 *  1. Push-pull pyramid fill — downsample the known context, then upsample
 *     to seed masked pixels (fast, stable, structure-preserving).
 *  2. Gauss-Seidel diffusion — iterative Laplacian relaxation restricted to
 *     masked pixels; boundary pixels act as fixed constraints.
 *  3. Optional patch pass — for each masked block, find the best-matching
 *     block in a deterministic ring scan around the mask and blend.
 *
 * No randomness: identical input always produces identical output.
 * No AI models: this is pure classical signal processing.
 *
 * HONEST LIMITATION: this is an ESTIMATE, not an exact reversal. When the
 * original overlay compositing math (exact alpha mask + color) is known,
 * exact reversal would be possible; ForgeStudio ships without third-party
 * calibrated masks, so reconstruction quality depends on surrounding content.
 */
import type { InpaintMethod } from './types'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface RawImageData {
  data: Uint8ClampedArray
  width: number
  height: number
}

export interface InpaintRegion extends Rect {
  /** feather in pixels (soft blend at region edges) */
  feather: number
}

/**
 * Reconstruct masked regions of an image in place.
 * All regions are in absolute pixel coordinates.
 */
export function inpaintRegions(image: RawImageData, regions: InpaintRegion[], method: InpaintMethod = 'diffusion'): void {
  for (const region of regions) {
    inpaintOne(image, region, method)
  }
}

function inpaintOne(image: RawImageData, region: InpaintRegion, method: InpaintMethod): void {
  const { width: W, height: H, data } = image
  const x0 = Math.max(0, Math.floor(region.x))
  const y0 = Math.max(0, Math.floor(region.y))
  const x1 = Math.min(W, Math.ceil(region.x + region.w))
  const y1 = Math.min(H, Math.ceil(region.y + region.h))
  if (x1 <= x0 || y1 <= y0) return

  const rw = x1 - x0
  const rh = y1 - y0
  const feather = Math.max(0, Math.min(region.feather, Math.min(rw, rh) / 2 - 1))

  // Work on a padded patch so we have context around the mask.
  const pad = 8
  const px0 = Math.max(0, x0 - pad)
  const py0 = Math.max(0, y0 - pad)
  const px1 = Math.min(W, x1 + pad)
  const py1 = Math.min(H, y1 + pad)
  const pw = px1 - px0
  const ph = py1 - py0

  // Extract patch (RGBA)
  const patch = new Float32Array(pw * ph * 3)
  const mask = new Uint8Array(pw * ph) // 1 = masked
  for (let y = 0; y < ph; y++) {
    for (let x = 0; x < pw; x++) {
      const absX = px0 + x
      const absY = py0 + y
      const src = (absY * W + absX) * 4
      const dst = (y * pw + x) * 3
      patch[dst] = data[src]!
      patch[dst + 1] = data[src + 1]!
      patch[dst + 2] = data[src + 2]!
      if (absX >= x0 && absX < x1 && absY >= y0 && absY < y1) mask[y * pw + x] = 1
    }
  }

  // 1. Pyramid fill for masked pixels
  pyramidFill(patch, mask, pw, ph)

  // 2. Gauss-Seidel diffusion (masked pixels only)
  const iterations = Math.min(60, Math.max(16, Math.round((rw + rh) / 2)))
  diffuse(patch, mask, pw, ph, iterations)

  // 3. Optional patch-texture pass
  if (method === 'patch') {
    patchPass(patch, mask, pw, ph, x0 - px0, y0 - py0, rw, rh)
  }

  // Write back with feathered alpha
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const localX = x - x0
      const localY = y - y0
      // Feather: distance to region edge
      const edgeDist = Math.min(localX, localY, rw - 1 - localX, rh - 1 - localY)
      let alpha = 1
      if (feather > 0 && edgeDist < feather) {
        alpha = 0.5 + 0.5 * (edgeDist / feather)
      }
      const src = ((y - py0) * pw + (x - px0)) * 3
      const dst = (y * W + x) * 4
      for (let c = 0; c < 3; c++) {
        const original = data[dst + c]!
        const filled = clamp255(patch[src + c]!)
        data[dst + c] = Math.round(original * (1 - alpha) + filled * alpha)
      }
    }
  }
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v
}

/** Push-pull: downsample known pixels, then pull up to seed masked pixels. */
function pyramidFill(patch: Float32Array, mask: Uint8Array, pw: number, ph: number): void {
  // Build a stack of downsampled levels storing (color sums, known counts)
  const levels: { w: number; h: number; color: Float32Array; count: Float32Array }[] = []
  let w = pw
  let h = ph
  let color = new Float32Array(w * h * 3)
  let count = new Float32Array(w * h)
  for (let y = 0; y < ph; y++) {
    for (let x = 0; x < pw; x++) {
      const i = y * pw + x
      if (!mask[i]) {
        color[i * 3] = patch[i * 3]!
        color[i * 3 + 1] = patch[i * 3 + 1]!
        color[i * 3 + 2] = patch[i * 3 + 2]!
        count[i] = 1
      }
    }
  }
  levels.push({ w, h, color, count })
  while (w > 2 && h > 2 && levels.length < 12) {
    const nw = Math.max(1, w >> 1)
    const nh = Math.max(1, h >> 1)
    const nColor = new Float32Array(nw * nh * 3)
    const nCount = new Float32Array(nw * nh)
    for (let y = 0; y < nh; y++) {
      for (let x = 0; x < nw; x++) {
        for (let dy = 0; dy < 2; dy++) {
          for (let dx = 0; dx < 2; dx++) {
            const sx = Math.min(w - 1, x * 2 + dx)
            const sy = Math.min(h - 1, y * 2 + dy)
            const si = sy * w + sx
            if (count[si] > 0) {
              for (let c = 0; c < 3; c++) nColor[(y * nw + x) * 3 + c] += color[si * 3 + c]!
              nCount[y * nw + x] += count[si]!
            }
          }
        }
      }
    }
    w = nw
    h = nh
    color = nColor
    count = nCount
    levels.push({ w, h, color, count })
  }
  // Pull: fill unknown pixels (count 0 — masked at this level) from the
  // coarsest level upward, seeding each level before the next finer one.
  // A cell is unknown when its count is 0; the level-0 mask itself must NOT
  // be consulted at coarser levels (it uses a different grid size).
  for (let li = levels.length - 2; li >= 0; li--) {
    const fine = levels[li]!
    const coarse = levels[li + 1]!
    for (let y = 0; y < fine.h; y++) {
      for (let x = 0; x < fine.w; x++) {
        const i = y * fine.w + x
        if (fine.count[i] === 0) {
          const cx = Math.min(coarse.w - 1, x >> 1)
          const cy = Math.min(coarse.h - 1, y >> 1)
          const seed = nearestKnownCoarse(coarse, cx, cy)
          if (seed) {
            for (let c = 0; c < 3; c++) {
              fine.color[i * 3 + c] = seed[c]!
            }
            fine.count[i] = 1
          }
        }
      }
    }
  }
  // Write seeds into patch
  const fine = levels[0]!
  for (let i = 0; i < pw * ph; i++) {
    if (fine.count[i]! > 0) {
      for (let c = 0; c < 3; c++) patch[i * 3 + c] = fine.color[i * 3 + c]!
    }
  }
}

/**
 * Find the nearest cell with known content at a coarse pyramid level,
 * scanning outward in a deterministic ring order. Returns the cell's
 * average color, or null when the whole level is unknown.
 */
function nearestKnownCoarse(
  level: { w: number; h: number; color: Float32Array; count: Float32Array },
  cx: number,
  cy: number,
): [number, number, number] | null {
  const maxR = Math.max(level.w, level.h)
  for (let r = 0; r <= maxR; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        // Only visit the ring at radius r (avoid rescanning the interior).
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue
        const x = cx + dx
        const y = cy + dy
        if (x < 0 || y < 0 || x >= level.w || y >= level.h) continue
        const i = y * level.w + x
        if (level.count[i]! > 0) {
          const n = level.count[i]!
          return [level.color[i * 3]! / n, level.color[i * 3 + 1]! / n, level.color[i * 3 + 2]! / n]
        }
      }
    }
  }
  return null
}

/** Gauss-Seidel Laplacian relaxation on masked pixels. */
function diffuse(patch: Float32Array, mask: Uint8Array, pw: number, ph: number, iterations: number): void {
  for (let it = 0; it < iterations; it++) {
    for (let y = 1; y < ph - 1; y++) {
      for (let x = 1; x < pw - 1; x++) {
        const i = y * pw + x
        if (!mask[i]) continue
        for (let c = 0; c < 3; c++) {
          const idx = i * 3 + c
          const up = patch[(i - pw) * 3 + c]!
          const down = patch[(i + pw) * 3 + c]!
          const left = patch[(i - 1) * 3 + c]!
          const right = patch[(i + 1) * 3 + c]!
          patch[idx] = (up + down + left + right) * 0.25
        }
      }
    }
  }
}

/** Deterministic block matching from a ring around the mask. */
function patchPass(
  patch: Float32Array,
  mask: Uint8Array,
  pw: number,
  ph: number,
  mx: number,
  my: number,
  mw: number,
  mh: number,
): void {
  const block = 8
  for (let by = 0; by < mh; by += block) {
    for (let bx = 0; bx < mw; bx += block) {
      const bw = Math.min(block, mw - bx)
      const bh = Math.min(block, mh - by)
      const targetX = mx + bx
      const targetY = my + by
      if (targetX + bw > pw || targetY + bh > ph) continue
      // Ring candidates: offsets around the mask in deterministic order
      let bestScore = Number.POSITIVE_INFINITY
      let bestOffset: [number, number] | null = null
      const ringStep = 4
      for (let oy = -mh - block; oy <= mh + block; oy += ringStep) {
        for (let ox = -mw - block; ox <= mw + block; ox += ringStep) {
          const candX = mx + ox
          const candY = my + oy
          if (candX < 0 || candY < 0 || candX + bw > pw || candY + bh > ph) continue
          // Skip candidates that overlap the mask
          if (candX + bw > mx && candX < mx + mw && candY + bh > my && candY < my + mh) continue
          let score = 0
          let totalWeight = 0
          // Compare a 2px outer context halo (weight 4) plus the diffused interior
          // guide (weight 1) against unmasked candidate pixels so texture aligns.
          for (let sy = -2; sy < bh + 2; sy += 2) {
            for (let sx = -2; sx < bw + 2; sx += 2) {
              const tx = targetX + sx
              const ty = targetY + sy
              const cx = candX + sx
              const cy = candY + sy
              if (tx < 0 || ty < 0 || tx >= pw || ty >= ph) continue
              if (cx < 0 || cy < 0 || cx >= pw || cy >= ph) continue
              if (mask[cy * pw + cx]) continue
              const weight = mask[ty * pw + tx] ? 1 : 4
              const a = (ty * pw + tx) * 3
              const b = (cy * pw + cx) * 3
              for (let c = 0; c < 3; c++) {
                const d = patch[a + c]! - patch[b + c]!
                score += weight * d * d
              }
              totalWeight += weight
            }
          }
          if (totalWeight > 0) {
            score /= totalWeight
            if (score < bestScore) {
              bestScore = score
              bestOffset = [candX, candY]
            }
          }
        }
      }
      if (bestOffset) {
        const [srcX, srcY] = bestOffset
        for (let sy = 0; sy < bh; sy++) {
          for (let sx = 0; sx < bw; sx++) {
            const ti = ((targetY + sy) * pw + targetX + sx) * 3
            const si = ((srcY + sy) * pw + srcX + sx) * 3
            for (let c = 0; c < 3; c++) {
              // Blend 65% patch texture with 35% diffusion for stability
              patch[ti + c] = patch[si + c]! * 0.65 + patch[ti + c]! * 0.35
            }
          }
        }
      }
    }
  }
}

/* ---------------------- Canvas-context integration ------------------------- */

/**
 * Apply inpainting to a region of a 2D context directly (used by the video
 * export path). Reads the region, reconstructs, writes back feathered.
 * When `previousFill` is provided (temporal smoothing), the fill is blended
 * toward the previous frame's result to suppress flicker.
 */
export function applyInpaintToRegion(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  feather: number,
  method: InpaintMethod,
  previousFill?: ImageData,
): void {
  x = Math.max(0, Math.round(x))
  y = Math.max(0, Math.round(y))
  w = Math.min(ctx.canvas.width - x, Math.round(w))
  h = Math.min(ctx.canvas.height - y, Math.round(h))
  if (w <= 0 || h <= 0) return

  const pad = 8
  const px0 = Math.max(0, x - pad)
  const py0 = Math.max(0, y - pad)
  const px1 = Math.min(ctx.canvas.width, x + w + pad)
  const py1 = Math.min(ctx.canvas.height, y + h + pad)
  const pw = px1 - px0
  const ph = py1 - py0
  const rx = x - px0
  const ry = y - py0

  const img = ctx.getImageData(px0, py0, pw, ph)
  inpaintRegions(img, [{ x: rx, y: ry, w, h, feather }], method)

  if (previousFill && previousFill.width === w && previousFill.height === h) {
    // Post-inpaint temporal blend toward the previous frame's fill suppresses flicker.
    const blend = 0.35
    for (let row = 0; row < h; row++) {
      for (let col = 0; col < w; col++) {
        const pi = ((ry + row) * pw + (rx + col)) * 4
        const si = (row * w + col) * 4
        for (let c = 0; c < 3; c++) {
          img.data[pi + c] = Math.round(img.data[pi + c]! * (1 - blend) + previousFill.data[si + c]! * blend)
        }
      }
    }
  }
  ctx.putImageData(img, px0, py0, rx, ry, w, h)
}

/** Confidence heuristic: how uniform is the content around the region? */
export function estimateConfidence(image: RawImageData, region: Rect): { confidence: number; note: string } {
  const { width: W, height: H, data } = image
  const x0 = Math.max(0, Math.floor(region.x) - 6)
  const y0 = Math.max(0, Math.floor(region.y) - 6)
  const x1 = Math.min(W, Math.ceil(region.x + region.w) + 6)
  const y1 = Math.min(H, Math.ceil(region.y + region.h) + 6)
  let sum = 0
  let sumSq = 0
  let count = 0
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * W + x) * 4
      const luma = 0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!
      sum += luma
      sumSq += luma * luma
      count++
    }
  }
  if (count === 0) return { confidence: 0, note: 'Region is empty.' }
  const mean = sum / count
  const variance = Math.max(0, sumSq / count - mean * mean)
  const std = Math.sqrt(variance)
  // Heuristic: std < 12 → smooth background, high confidence;
  // 12..35 → moderate; > 35 → busy texture, low confidence.
  if (std < 12) {
    return { confidence: 0.9, note: 'Smooth background around the region — reconstruction should look clean.' }
  }
  if (std < 35) {
    return { confidence: 0.65, note: 'Moderate texture around the region — expect slight softening.' }
  }
  return {
    confidence: 0.35,
    note: 'Busy/detailed background — reconstruction may look soft or smeared. Review the result carefully.',
  }
}
