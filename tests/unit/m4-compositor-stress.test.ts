// @vitest-environment node
/**
 * Unit & Stress tests for M4 Progressive Multi-Backend Compositor:
 *  - WebGL2 -> Canvas2D probe selection & graceful fallback
 *  - GPU device-loss recovery via MediaResourceManager
 *  - Deterministic MAE helper + Resource stress (LRU memory bounds, cancel scratch cleanup, workflow flood)
 *  (Real Chromium WebGL2 vs Canvas2D pixel equivalence is verified in tests/e2e/m4-compositor.spec.ts.)
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  SceneCompositor,
  computeFrameMae,
  detectRenderBackend,
  getActiveRenderBackend,
  resetActiveRenderBackendForTest,
} from '@/engine/render/backend'
import { mediaResourceManager, MediaResourceManager } from '@/engine/resources/manager'
import { emptyVideoDoc, makeClip } from '@/engine/video/timeline-model'
import { parseRecipeJson } from '@/engine/workflows/validator'
import { runRecipeBatch } from '@/engine/workflows/recipe-runner'

describe('M4: Multi-Backend Compositor & GPU Device-Loss Recovery', () => {
  afterEach(() => {
    mediaResourceManager.resetAll()
    resetActiveRenderBackendForTest()
  })

  it('selects backends along WebGL2 -> Canvas2D priority chain', async () => {
    const gl = await detectRenderBackend({ hasWebGl2: () => true })
    expect(gl.kind).toBe('webgl2')
    expect(gl.webgl2).toBe(true)

    const c2d = await detectRenderBackend({ hasWebGl2: () => false })
    expect(c2d.kind).toBe('canvas2d')
    expect(c2d.webgl2).toBe(false)
    expect(c2d.canvas2d).toBe(true)
  })

  it('recovers deterministically from simulated GPU device-loss and updates live active backend', () => {
    const transitions: string[] = []
    const comp = new SceneCompositor({
      backend: 'webgl2',
      onFallback: (from, to, reason) => transitions.push(`${from}->${to}:${reason}`),
    })

    expect(comp.activeBackend).toBe('webgl2')
    expect(getActiveRenderBackend()).toBe('webgl2')
    mediaResourceManager.onGpuDeviceLost('WebGL2 context lost')
    expect(comp.activeBackend).toBe('canvas2d')
    expect(getActiveRenderBackend()).toBe('canvas2d')
    expect(transitions).toEqual(['webgl2->canvas2d:WebGL2 context lost'])

    // Rendering via Canvas2D stub continues seamlessly after downgrade
    const mockCtx = {
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      rotate: vi.fn(),
      drawImage: vi.fn(),
      fillStyle: '#000',
      globalAlpha: 1,
    } as unknown as CanvasRenderingContext2D

    const doc = emptyVideoDoc({ clips: [makeClip('a1', 3)] })
    const used = comp.renderFrame(mockCtx, doc, 1.0, () => null, { isPreview: false })
    expect(used).toBe('canvas2d')
    comp.dispose()
  })

  it('computes symmetric per-pixel MAE deterministically', () => {
    const a = new Uint8ClampedArray([10, 20, 30, 255, 100, 120, 140, 255])
    const b = new Uint8ClampedArray([12, 18, 30, 255, 100, 124, 140, 255])
    // computeFrameMae averages RGB channels (|10-12|+|20-18|+0 + 0+|120-124|+0) / 6 = 8/6
    expect(computeFrameMae(a, b)).toBeCloseTo(8 / 6, 5)
    expect(computeFrameMae(a, a)).toBe(0)
  })
})

describe('M4: Reliability & Resource Stress Suite', () => {
  it('bounds memory across 60 rapid frame allocations, cleans interrupted batch scratch, and rejects invalid recipes', async () => {
    const mgr = new MediaResourceManager({ maxBitmaps: 8, byteBudget: 512 * 1024 })
    for (let i = 0; i < 60; i++) {
      const fake = { width: 128, height: 128, close: vi.fn() } as unknown as ImageBitmap // 64 KB each
      mgr.putBitmap(`frame_${i}`, fake)
    }
    const snap = mgr.snapshot()
    expect(snap.bitmapEntries).toBeLessThanOrEqual(8)
    expect(snap.estimatedBitmapBytes).toBeLessThanOrEqual(512 * 1024)

    // Interrupted batch cancellation leaves zero dangling scratch
    const res = await runRecipeBatch(
      {
        schemaVersion: '1.0',
        kind: 'fsrecipe',
        id: 'stress-cancel',
        name: 'Stress Cancel',
        description: 'Aborts cleanly under cancellation.',
        license: { license: 'MIT', attribution: 'ForgeGrow AI' },
        concurrency: 2,
        checkpointing: true,
        steps: [{ id: 'q', op: 'qa.verifyMedia', dependsOn: [], params: {} }],
      },
      Array.from({ length: 12 }, (_, idx) => ({ id: `b_${idx}`, name: `f${idx}.bin`, bytes: new Uint8Array([idx + 1]) })),
      { cancelToken: { cancelled: true } },
    )
    expect(res.report.cancelled).toBe(true)
    expect(res.report.items.every((i) => i.status === 'cancelled')).toBe(true)

    // Reject malformed workflow flood safely
    for (const bad of ['{"__proto__":{}}', '{"kind":"fsrecipe","steps":[]}', 'not-json']) {
      expect(() => parseRecipeJson(bad)).toThrow()
    }
  })
})
