// @vitest-environment node
/**
 * Unit tests for image render safety limits and 8-orientation inverse crop mapping.
 */
import { describe, expect, it } from 'vitest'
import { createProject } from '@/engine/projects/schema'
import { docRectToSourceCrop, renderImageDoc } from '@/engine/image/render'

function forwardOutputCoords(
  srcX: number,
  srcY: number,
  srcW: number,
  srcH: number,
  rotate: 0 | 90 | 180 | 270,
  flipH: boolean,
  flipV: boolean,
): { ox: number; oy: number } {
  // Forward match for renderImageDoc(): translateCenter -> rotate -> flipH/V
  const u = srcX / srcW - 0.5
  const v = srcY / srcH - 0.5
  const fx = flipH ? -u : u
  const fy = flipV ? -v : v
  const rad = (rotate * Math.PI) / 180
  const cos = Math.round(Math.cos(rad))
  const sin = Math.round(Math.sin(rad))
  const dx = cos * fx - sin * fy
  const dy = sin * fx + cos * fy
  return { ox: dx + 0.5, oy: dy + 0.5 }
}

describe('docRectToSourceCrop', () => {
  const srcW = 1000
  const srcH = 600
  // Specific asymmetric box inside source space: [200..450] x [100..280]
  const sx0 = 200
  const sy0 = 100
  const sx1 = 450
  const sy1 = 280

  for (const rotate of [0, 90, 180, 270] as const) {
    for (const flipH of [false, true]) {
      for (const flipV of [false, true]) {
        it(`maps doc crop back to exact source rect for rotate=${rotate}, flipH=${flipH}, flipV=${flipV}`, () => {
          const doc = createProject({ id: 'p', name: 't', kind: 'image' }).imageDoc!
          doc.transform.rotate = rotate
          doc.transform.flipH = flipH
          doc.transform.flipV = flipV

          const p0 = forwardOutputCoords(sx0, sy0, srcW, srcH, rotate, flipH, flipV)
          const p1 = forwardOutputCoords(sx1, sy1, srcW, srcH, rotate, flipH, flipV)
          const docRect = {
            x: Math.min(p0.ox, p1.ox),
            y: Math.min(p0.oy, p1.oy),
            w: Math.abs(p1.ox - p0.ox),
            h: Math.abs(p1.oy - p0.oy),
          }

          const mapped = docRectToSourceCrop(doc, srcW, srcH, docRect)
          expect(Math.abs(mapped.x - sx0)).toBeLessThanOrEqual(1)
          expect(Math.abs(mapped.y - sy0)).toBeLessThanOrEqual(1)
          expect(Math.abs(mapped.w - (sx1 - sx0))).toBeLessThanOrEqual(1)
          expect(Math.abs(mapped.h - (sy1 - sy0))).toBeLessThanOrEqual(1)
        })
      }
    }
  }
})

describe('renderImageDoc 40 MP safety cap', () => {
  it('throws loudly when requested output exceeds 40 MP', () => {
    const doc = createProject({ id: 'p', name: 't', kind: 'image' }).imageDoc!
    doc.transform.resize = { w: 8000, h: 6000 } // 48 MP
    const fakeCanvas = { width: 1, height: 1 } as HTMLCanvasElement
    const fakeSource = { width: 100, height: 100 } as unknown as CanvasImageSource & { width: number; height: number }
    expect(() => renderImageDoc(fakeCanvas, doc, fakeSource)).toThrow(/40 MP/)
  })
})
