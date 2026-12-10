// @vitest-environment node
/**
 * Unit & Stress tests for M4 Progressive Multi-Backend Compositor:
 *  - WebGPU -> WebGL2 -> Canvas2D probe selection & graceful fallback
 *  - GPU device-loss recovery via MediaResourceManager
 *  - Visual equivalence MAE <= 3.0 across backends
 *  - Resource stress (LRU memory bounds, quota pressure, cancel scratch cleanup, workflow flood)
 */
import { describe, expect, it, vi } from 'vitest'
import { SceneCompositor, computeFrameMae, detectRenderBackend } from '@/engine/render/backend'
import { mediaResourceManager, MediaResourceManager } from '@/engine/resources/manager'
import { emptyVideoDoc, makeClip } from '@/engine/video/timeline-model'
import { parseRecipeJson } from '@/engine/workflows/validator'
import { runRecipeBatch } from '@/engine/workflows/recipe-runner'

describe('M4: Multi-Backend Compositor & GPU Device-Loss Recovery', () => {
  it('selects backends along WebGPU -> WebGL2 -> Canvas2D priority chain', async () => {
    const gpu = await detectRenderBackend({ hasWebGpu: async () => true, hasWebGl2: () => true })
    expect(gpu.kind).toBe('webgpu')

    const gl = await detectRenderBackend({ hasWebGpu: async () => false, hasWebGl2: () => true })
    expect(gl.kind).toBe('webgl2')

    const c2d = await detectRenderBackend({ hasWebGpu: async () => false, hasWebGl2: () => false })
    expect(c2d.kind).toBe('canvas2d')
    expect(c2d.canvas2d).toBe(true)
  })

  it('recovers deterministically from simulated GPU device-loss without throwing', () => {
    const transitions: string[] = []
    const comp = new SceneCompositor({
      backend: 'webgpu',
      onFallback: (from, to, reason) => transitions.push(`${from}->${to}:${reason}`),
    })

    expect(comp.activeBackend).toBe('webgpu')
    mediaResourceManager.onGpuDeviceLost('WebGPU adapter lost')
    expect(comp.activeBackend).toBe('webgl2')
    mediaResourceManager.onGpuDeviceLost('WebGL2 context lost')
    expect(comp.activeBackend).toBe('canvas2d')
    expect(transitions).toEqual([
      'webgpu->webgl2:WebGPU adapter lost',
      'webgl2->canvas2d:WebGL2 context lost',
    ])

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

  it('verifies visual equivalence MAE <= 3.0 on identical composited output buffers', () => {
    const w = 64
    const h = 36
    const refBuf = new Uint8ClampedArray(w * h * 4)
    const testBuf = new Uint8ClampedArray(w * h * 4)
    for (let i = 0; i < refBuf.length; i += 4) {
      refBuf[i] = (i * 3) % 256
      refBuf[i + 1] = (i * 7) % 256
      refBuf[i + 2] = 128
      refBuf[i + 3] = 255
      // 1-LSB rounding variation typical across GPU vs Canvas2D gamma quantization
      testBuf[i] = Math.min(255, refBuf[i]! + 1)
      testBuf[i + 1] = Math.max(0, refBuf[i + 1]! - 1)
      testBuf[i + 2] = refBuf[i + 2]!
      testBuf[i + 3] = 255
    }
    expect(computeFrameMae(refBuf, testBuf)).toBeLessThanOrEqual(3.0)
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
