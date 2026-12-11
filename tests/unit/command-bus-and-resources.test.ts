// @vitest-environment node
/**
 * Unit tests for M1 Core Architecture:
 *  - Transactional CommandBus (`previewDiff`, `runTransaction`, store undo/redo, rollback & scratch cleanup)
 *  - MediaResourceManager (LRU bitmap/byte caps, proxy eviction, quota estimation, GPU device loss, cascade release)
 *  - Unified Scene Graph v1.0 round-trip + deterministic spring zoom evaluation
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { createProject } from '@/engine/projects/schema'
import { MediaResourceManager } from '@/engine/resources/manager'
import { CommandBus, registerCoreCommands, sharedCommandBus } from '@/engine/commands/bus'
import {
  evaluateSpringZoomAt,
  projectToSceneGraph,
  sceneGraphToVideoDoc,
  videoDocToSceneGraph,
} from '@/engine/scene/graph'

vi.mock('@/engine/projects/io', () => ({
  saveProject: vi.fn().mockResolvedValue(undefined),
  writeHeartbeat: vi.fn(),
  clearHeartbeat: vi.fn(),
}))

import { useProjectStore } from '@/app/project-store'

function fakeBitmap(w: number, h: number): ImageBitmap & { closed: boolean } {
  const obj = {
    width: w,
    height: h,
    closed: false,
    close() {
      obj.closed = true
    },
  }
  return obj as unknown as ImageBitmap & { closed: boolean }
}

describe('M1: Transactional CommandBus + ProjectStore Integration', () => {
  beforeEach(() => {
    useProjectStore.getState().close({ discard: true })
  })

  it('previews diffs without mutating the source project and commits atomically with 1-click undo/redo', async () => {
    const p = createProject({ id: 'tx_p1', name: 'Draft', kind: 'video' })
    useProjectStore.getState().open(p)

    const preview = await useProjectStore.getState().previewTransaction([
      { type: 'project.rename', input: { name: 'Launch Reel' } },
      { type: 'video.setAspect', input: { width: 1080, height: 1920 } },
      { type: 'video.addSpringZoom', input: { start: 0.5, end: 2.0, scale: 1.5 } },
    ])

    expect(preview?.ok).toBe(true)
    expect(preview?.rollbackBoundary).toBe('state')
    expect(preview?.externalRollbackWarning).toBe(false)
    expect(preview?.changes.length).toBeGreaterThanOrEqual(3)
    // Preview must NOT mutate live project
    expect(useProjectStore.getState().project?.name).toBe('Draft')
    expect(useProjectStore.getState().project?.videoDoc?.width).toBe(1280)

    const tx = await useProjectStore.getState().applyTransaction([
      { type: 'project.rename', input: { name: 'Launch Reel' } },
      { type: 'video.setAspect', input: { width: 1080, height: 1920 } },
      { type: 'video.addSpringZoom', input: { start: 0.5, end: 2.0, scale: 1.5 } },
    ])

    expect(tx?.ok).toBe(true)
    expect(tx?.rolledBackState).toBe(false)
    expect(useProjectStore.getState().project?.name).toBe('Launch Reel')
    expect(useProjectStore.getState().project?.videoDoc?.width).toBe(1080)
    expect(useProjectStore.getState().project?.videoDoc?.springZoomKeyframes).toHaveLength(1)

    useProjectStore.getState().undo()
    expect(useProjectStore.getState().project?.name).toBe('Draft')
    expect(useProjectStore.getState().project?.videoDoc?.width).toBe(1280)
    expect(useProjectStore.getState().project?.videoDoc?.springZoomKeyframes).toBeUndefined()

    useProjectStore.getState().redo()
    expect(useProjectStore.getState().project?.name).toBe('Launch Reel')
    expect(useProjectStore.getState().project?.videoDoc?.width).toBe(1080)

    // Concurrent revision conflict must fail loudly instead of masquerading as committed
    const realRun = sharedCommandBus.runTransaction.bind(sharedCommandBus)
    const spy = vi.spyOn(sharedCommandBus, 'runTransaction').mockImplementationOnce(async (proj, invs, tok) => {
      const result = await realRun(proj, invs, tok)
      useProjectStore.getState().mutate((d) => {
        d.name = 'Concurrent Edit'
      })
      return result
    })
    const stale = await useProjectStore.getState().applyTransaction([
      { type: 'project.rename', input: { name: 'Should Not Overwrite' } },
    ])
    spy.mockRestore()
    expect(stale?.ok).toBe(false)
    expect(stale?.rolledBackState).toBe(true)
    expect(useProjectStore.getState().project?.name).toBe('Concurrent Edit')
  })

  it('rolls back all in-memory state and cleans scratch on mid-transaction failure or cancellation', async () => {
    const resources = new MediaResourceManager()
    const bus = new CommandBus(resources)
    registerCoreCommands(bus)

    bus.register({
      type: 'test.prepScratchAndFail',
      label: 'Prep scratch then throw',
      inputSchema: z.object({ shouldFail: z.boolean() }),
      rollbackBoundary: 'opfs-scratch',
      execute: async (ctx, input) => {
        const key = await ctx.resourceManager.allocateScratch(ctx.transactionId, 'frame.bin', new Blob(['abc']))
        ctx.registerScratch(key)
        if (input.shouldFail) throw new Error('Simulated mid-flight encoder error')
        return { affectedIds: [ctx.project.id] }
      },
    })

    const initial = createProject({ id: 'tx_fail', name: 'Original', kind: 'video' })
    const res = await bus.runTransaction(initial, [
      { type: 'project.rename', input: { name: 'Should Roll Back' } },
      { type: 'test.prepScratchAndFail', input: { shouldFail: true } },
    ])

    expect(res.ok).toBe(false)
    expect(res.rolledBackState).toBe(true)
    expect(res.project.name).toBe('Original')
    expect(res.cleanedScratchKeys.length).toBe(1)
    expect(resources.snapshot().opfsScratchCount).toBe(0)

    // Successful opfs-scratch transaction must ALSO release scratch via finally
    const okScratchRes = await bus.runTransaction(initial, [
      { type: 'project.rename', input: { name: 'Clean Commit' } },
      { type: 'test.prepScratchAndFail', input: { shouldFail: false } },
    ])
    expect(okScratchRes.ok).toBe(true)
    expect(okScratchRes.cleanedScratchKeys.length).toBe(1)
    expect(resources.snapshot().opfsScratchCount).toBe(0)

    const cancelRes = await bus.runTransaction(
      initial,
      [{ type: 'project.rename', input: { name: 'Cancelled' } }],
      { cancelled: true },
    )
    expect(cancelRes.ok).toBe(false)
    expect(cancelRes.rolledBackState).toBe(true)
    expect(cancelRes.project.name).toBe('Original')
  })

  it('flags external-committed boundary honestly when disk writes occur', async () => {
    const resources = new MediaResourceManager()
    const bus = new CommandBus(resources)
    bus.register({
      type: 'test.diskWriteFailAfter',
      label: 'Write disk then throw',
      inputSchema: z.object({}),
      rollbackBoundary: 'external-committed',
      execute: (ctx) => {
        ctx.markExternalCommit('file.mp4')
        throw new Error('Post-write verification error')
      },
    })

    const initial = createProject({ id: 'tx_ext', name: 'Init', kind: 'image' })
    const preview = await bus.previewDiff(initial, [{ type: 'test.diskWriteFailAfter', input: {} }])
    expect(preview.rollbackBoundary).toBe('external-committed')
    expect(preview.externalRollbackWarning).toBe(true)

    const res = await bus.runTransaction(initial, [{ type: 'test.diskWriteFailAfter', input: {} }])
    expect(res.ok).toBe(false)
    expect(res.rolledBackState).toBe(true)
    expect(res.externalRollback).toBe(false)
  })
})

describe('M1: MediaResourceManager LRU, Quota, Device Loss & Cascade Release', () => {
  it('evicts oldest ImageBitmaps by count and byte budget cleanly', () => {
    // 256x256 RGBA = 262,144 bytes per bitmap; budget = 600 KB -> max 2 bitmaps by bytes
    const mgr = new MediaResourceManager({ maxBitmaps: 10, byteBudget: 600_000 })
    const b1 = fakeBitmap(256, 256)
    const b2 = fakeBitmap(256, 256)
    const b3 = fakeBitmap(256, 256)

    mgr.putBitmap('a1', b1)
    mgr.putBitmap('a2', b2)
    // Touch a1 so a2 becomes LRU
    expect(mgr.getBitmap('a1')).toBe(b1)
    mgr.putBitmap('a3', b3)

    expect(b2.closed).toBe(true)
    expect(b1.closed).toBe(false)
    expect(mgr.getBitmap('a2')).toBeUndefined()
    expect(mgr.snapshot().bitmapEntries).toBe(2)
  })

  it('evicts proxies, reports quota status, handles GPU device loss, and cascades project deletion', async () => {
    const mgr = new MediaResourceManager({ maxBitmaps: 4, byteBudget: 1000 })
    const keepBmp = fakeBitmap(8, 8) // 256 bytes
    mgr.putBitmap('keep_bmp', keepBmp)
    mgr.putProxy('p1', new Blob([new Uint8Array(600)]), 640, 360)
    mgr.putProxy('p2', new Blob([new Uint8Array(600)]), 640, 360)
    expect(mgr.getProxy('p1')).toBeUndefined()
    expect(mgr.getProxy('p2')).toBeDefined()
    expect(keepBmp.closed).toBe(false)
    expect(mgr.getBitmap('keep_bmp')).toBe(keepBmp)

    await mgr.allocateScratch('proj_9', 'temp.pcm', new Blob([new Uint8Array(32)]))
    expect(mgr.snapshot().opfsScratchCount).toBe(1)

    const reasons: string[] = []
    const unsub = mgr.subscribeDeviceLost((r) => reasons.push(r))
    mgr.onGpuDeviceLost('driver reset')
    expect(reasons).toEqual(['driver reset'])
    expect(mgr.snapshot().gpuDeviceLostCount).toBe(1)
    unsub()

    const b = fakeBitmap(4, 4)
    mgr.putBitmap('orphan_asset', b)
    await mgr.releaseProjectResources('proj_9', ['orphan_asset'])
    expect(b.closed).toBe(true)
    expect(mgr.snapshot().opfsScratchCount).toBe(0)

    const cancelHook = mgr.attachCancellationCleanup('job_1', { cancelled: true })
    await mgr.allocateScratch('job_1', 'chunk.raw', new Blob(['x']))
    const cleaned = await cancelHook()
    expect(cleaned).toBe(1)

    // Mock navigator.storage.estimate for deterministic quota check
    const origNav = globalThis.navigator
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        storage: {
          estimate: async () => ({ usage: 900, quota: 1000 }),
        },
      },
    })
    const quota = await mgr.getQuotaStatus()
    expect(quota.supported).toBe(true)
    expect(quota.underPressure).toBe(true)
    expect(quota.ratio).toBeCloseTo(0.9, 4)
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: origNav })
  })
})

describe('M1: Unified Scene Graph v1.0 & Spring Zoom Physics', () => {
  it('round-trips VideoDoc through UnifiedSceneGraph without loss and evaluates deterministic spring zoom', () => {
    const project = createProject({ id: 'sg_1', name: 'Scene', kind: 'video' })
    project.videoDoc!.clips.push({
      id: 'c1',
      assetId: 'a1',
      inPoint: 0,
      outPoint: 4,
      scale: 1,
      offsetX: 0,
      offsetY: 0,
      rotation: 0,
      opacity: 1,
      fadeIn: 0,
      fadeOut: 0,
      muted: false,
      volume: 1,
    })
    project.videoDoc!.springZoomKeyframes = [
      { id: 'z1', start: 1, end: 3, focusX: 0.7, focusY: 0.3, scale: 1.6, stiffness: 220, damping: 24 },
    ]
    project.videoDoc!.audioProfile = { targetLufs: -14, maxTruePeakDbtp: -1 }

    const scene = projectToSceneGraph(project)!
    expect(scene).not.toBeNull()
    expect(scene.duration).toBeCloseTo(4, 4)
    expect(scene.nodes.map((n) => n.kind)).toEqual(['video', 'zoom'])

    const restored = sceneGraphToVideoDoc(scene)
    expect(restored.clips).toHaveLength(1)
    expect(restored.springZoomKeyframes).toHaveLength(1)
    expect(restored.audioProfile).toEqual({ targetLufs: -14, maxTruePeakDbtp: -1 })
    expect(videoDocToSceneGraph(restored).nodes).toHaveLength(2)

    expect(evaluateSpringZoomAt(restored.springZoomKeyframes, 0.5).scale).toBe(1)
    const mid = evaluateSpringZoomAt(restored.springZoomKeyframes, 2.0)
    expect(mid.scale).toBeCloseTo(1.6, 2)
    expect(mid.focusX).toBe(0.7)
    expect(evaluateSpringZoomAt(restored.springZoomKeyframes, 3.5).scale).toBe(1)

    // Short softly-damped keyframe must have zero boundary jump discontinuity at rampDur & end
    const soft = [{ id: 'z_soft', start: 0, end: 0.25, focusX: 0.5, focusY: 0.5, scale: 1.5, stiffness: 40, damping: 8 }]
    const rampDur = Math.min(0.45, 0.25 * 0.45)
    expect(Math.abs(evaluateSpringZoomAt(soft, rampDur - 1e-4).scale - evaluateSpringZoomAt(soft, rampDur + 1e-4).scale)).toBeLessThan(0.01)
    expect(Math.abs(evaluateSpringZoomAt(soft, 0.25 - 1e-4).scale - 1)).toBeLessThan(0.01)

    // Overdamped curve smoothly reaches target without overshoot
    const over = [{ id: 'z_over', start: 0, end: 1.5, focusX: 0.5, focusY: 0.5, scale: 1.4, stiffness: 40, damping: 40 }]
    expect(evaluateSpringZoomAt(over, 0.75).scale).toBeCloseTo(1.4, 3)
  })
})
