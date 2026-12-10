// @vitest-environment node
/**
 * Unit tests for M2 Open Creative Automation:
 *  - Built-in .fstemplate.json packs (4 packs) & .fsprofile.json presets
 *  - Apply, placeholder substitution + sanitization, Remix & JSON round-trip
 *  - Visual-to-Code deterministic .fsrecipe.json generation
 *  - Batch Recipe Runner: pixel cleanup execution, DAG order, cancellation,
 *    and hash-verified idempotent checkpoint resume
 */
import { describe, expect, it, vi } from 'vitest'
import { createProject } from '@/engine/projects/schema'
import {
  BUILTIN_PROFILES,
  BUILTIN_TEMPLATES,
  applyTemplateToProject,
  exportTemplateJson,
  importTemplateJson,
  remixTemplateFromProject,
} from '@/engine/workflows/templates'
import { commandsToRecipe, projectToRecipe } from '@/engine/workflows/visual-to-code'
import { MemoryCheckpointStore, hashBytesSync, runRecipeBatch } from '@/engine/workflows/recipe-runner'
import { parseRecipeJson } from '@/engine/workflows/validator'
import type { RawImageData } from '@/engine/watermark/inpaint-core'

function makeSparkleImage(width = 320, height = 240): RawImageData {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      data[i] = 28
      data[i + 1] = 86
      data[i + 2] = 128
      data[i + 3] = 255
    }
  }
  const cx = Math.round(width * 0.935)
  const cy = Math.round(height * 0.915)
  const r = 12
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      if (x < 0 || y < 0 || x >= width || y >= height) continue
      const u = Math.pow(Math.abs(x - cx) / r, 0.52) + Math.pow(Math.abs(y - cy) / r, 0.52)
      if (u <= 1) {
        const a = Math.max(0, Math.min(0.65, (1 - u) * 0.8))
        const i = (y * width + x) * 4
        data[i] = Math.round(a * 255 + (1 - a) * data[i]!)
        data[i + 1] = Math.round(a * 255 + (1 - a) * data[i + 1]!)
        data[i + 2] = Math.round(a * 255 + (1 - a) * data[i + 2]!)
      }
    }
  }
  return { width, height, data }
}

describe('M2: Built-in Templates (.fstemplate.json) & Profiles', () => {
  it('ships 4 valid built-in template packs and 3 profiles with clean remix & import/export round-trip', () => {
    expect(BUILTIN_TEMPLATES).toHaveLength(4)
    expect(BUILTIN_PROFILES).toHaveLength(3)

    const p = createProject({ id: 'vid_tpl', name: 'Demo', kind: 'video' })
    const saas = BUILTIN_TEMPLATES.find((t) => t.category === 'saas-demo')!
    const applied = applyTemplateToProject(p, saas, { feature: 'Zero-Upload Automation' })

    expect(applied.videoDoc?.width).toBe(1920)
    expect(applied.videoDoc?.height).toBe(1080)
    expect(applied.videoDoc?.overlays[0]?.text).toBe('Zero-Upload Automation')
    expect(applied.videoDoc?.springZoomKeyframes).toHaveLength(1)
    expect(applied.videoDoc?.audioProfile?.targetLufs).toBe(-14)

    // Reject XSS / URLs inside placeholders (parity with validator.ts)
    for (const evil of ['<script>alert(1)</script>', 'data:text/html,hi', 'onerror=alert(1)', '../secret']) {
      expect(() => applyTemplateToProject(p, saas, { feature: evil })).toThrow(/disallowed/i)
    }

    // ImageDoc overlay X centers without spurious * 0.2 shrink factor
    const imgProj = createProject({ id: 'img_tpl', name: 'Img', kind: 'image' })
    const cardTpl = BUILTIN_TEMPLATES.find((t) => t.category === 'card')!
    const imgApplied = applyTemplateToProject(imgProj, cardTpl)
    expect((imgApplied.imageDoc?.layers[0] as { x?: number })?.x).toBe(600)

    const remixed = remixTemplateFromProject(applied, { id: 'my-saas-remix', name: 'My SaaS Remix' })
    const reparsed = importTemplateJson(exportTemplateJson(remixed))
    expect(reparsed.overlays[0]?.text).toBe('Zero-Upload Automation')
    expect(reparsed.springZoomKeyframes).toHaveLength(1)
  })
})

describe('M2: Visual-to-Code Recipes & Batch Runner', () => {
  it('compiles projects and CommandBus actions into deterministic validated .fsrecipe.json', () => {
    const vid = createProject({ id: 'v_rec', name: 'Social Cut', kind: 'video' })
    vid.videoDoc!.width = 1080
    vid.videoDoc!.height = 1920
    vid.videoDoc!.audioProfile = { targetLufs: -14, maxTruePeakDbtp: -1 }
    vid.videoDoc!.springZoomKeyframes = [
      { id: 'z1', start: 0.5, end: 2.0, focusX: 0.5, focusY: 0.5, scale: 1.4, stiffness: 220, damping: 24 },
    ]

    const recipe = projectToRecipe(vid)
    expect(recipe.steps.map((s) => s.op)).toEqual([
      'video.setAspect',
      'video.addSpringZoom',
      'video.normalizeAudio',
      'qa.verifyMedia',
      'video.export',
    ])

    const fromCmds = commandsToRecipe(
      [
        { type: 'video.setAspect', input: { width: 1080, height: 1920 } },
        { type: 'video.setAudioProfile', input: { targetLufs: -16, maxTruePeakDbtp: -1 } },
      ],
      { id: 'cmd-seq', name: 'Cmd Compiled' },
    )
    expect(fromCmds.steps.map((s) => s.op)).toEqual(['video.setAspect', 'video.normalizeAudio'])
  })

  it('executes real clean-room batch watermark removal + QA and emits signed .fsreport.json', async () => {
    const recipe = parseRecipeJson(
      JSON.stringify({
        schemaVersion: '1.0',
        kind: 'fsrecipe',
        id: 'wm-batch-clean',
        name: 'Watermark Batch Clean',
        description: 'Clean corner sparkle and check integrity.',
        license: { license: 'MIT', attribution: 'ForgeGrow AI' },
        concurrency: 2,
        checkpointing: true,
        steps: [
          { id: 'clean', op: 'watermark.clean', dependsOn: [], params: { finish: 'balanced' } },
          { id: 'verify', op: 'qa.verifyMedia', dependsOn: ['clean'], params: { strict: true } },
        ],
      }),
    ).recipe

    const imgA = makeSparkleImage()
    const rawCopy = new Uint8Array(imgA.data)
    const batch = await runRecipeBatch(recipe, [
      { id: 'item_a', name: 'shot-a.png', bytes: rawCopy, width: imgA.width, height: imgA.height, imageData: imgA },
    ])

    expect(batch.report.resumedFromCheckpoint).toBe(false)
    expect(batch.report.cancelled).toBe(false)
    expect(batch.report.items[0]?.status).toBe('passed')
    expect(batch.report.items[0]?.outputSha256).not.toBe(batch.report.items[0]?.inputSha256)

    // Crop + resize real pixel ops & strict failure on unsupported video batch op
    const cropResizeRecipe = parseRecipeJson(
      JSON.stringify({
        schemaVersion: '1.0',
        kind: 'fsrecipe',
        id: 'crop-resize-ok',
        name: 'Crop & Resize',
        description: 'Crop and resize image pixels.',
        license: { license: 'MIT', attribution: 'ForgeGrow AI' },
        concurrency: 1,
        checkpointing: false,
        steps: [
          { id: 'c1', op: 'image.crop', dependsOn: [], params: { x: 10, y: 10, w: 100, h: 80 } },
          { id: 'r1', op: 'image.resize', dependsOn: ['c1'], params: { w: 50, h: 40 } },
          { id: 'e1', op: 'image.export', dependsOn: ['r1'], params: { format: 'png' } },
        ],
      }),
    ).recipe
    const cropRes = await runRecipeBatch(cropResizeRecipe, [
      { id: 'cr1', name: 'cr.png', bytes: rawCopy, width: imgA.width, height: imgA.height, imageData: imgA },
    ])
    expect(cropRes.report.items[0]?.status).toBe('passed')
    expect(cropRes.outputs.get('cr1')?.imageData?.width).toBe(50)
    expect(cropRes.outputs.get('cr1')?.imageData?.height).toBe(40)

    const unsupportedRes = await runRecipeBatch(
      { ...recipe, id: 'bad-video-batch', steps: [{ id: 'v1', op: 'video.export', dependsOn: [], params: {} }] },
      [{ id: 'bin1', name: 'clip.mp4', bytes: new Uint8Array([1, 2, 3]) }],
    )
    expect(unsupportedRes.report.items[0]?.status).toBe('failed')
    expect(unsupportedRes.report.items[0]?.error).toMatch(/unsupported batch step/i)

    // watermark.clean fails loudly if non-image item lacks imageData
    const missingImgRes = await runRecipeBatch(recipe, [{ id: 'no_px', name: 'raw.mp4', bytes: new Uint8Array([1, 2, 3]) }])
    expect(missingImgRes.report.items[0]?.status).toBe('failed')
    expect(missingImgRes.report.items[0]?.error).toMatch(/decoded image pixels/i)
  })

  it('supports idempotent checkpoint resume matching recipeHash + inputSha256, invalidating on edits, and cancellation', async () => {
    const recipeObj = {
      schemaVersion: '1.0' as const,
      kind: 'fsrecipe' as const,
      id: 'resume-check',
      name: 'Resume Verify',
      description: 'Verifies checkpoint hash matching.',
      license: { license: 'MIT' as const, attribution: 'ForgeGrow AI' },
      concurrency: 1,
      checkpointing: true,
      steps: [{ id: 's1', op: 'qa.verifyMedia' as const, dependsOn: [], params: {} }],
    }

    const store = new MemoryCheckpointStore()
    const spyExec = vi.fn(() => ({ qaChecks: [{ check: 'qa', passed: true, detail: 'ok' }] }))
    const items = [
      { id: 'f1', name: 'one.bin', bytes: new Uint8Array([1, 2, 3]) },
      { id: 'f2', name: 'two.bin', bytes: new Uint8Array([4, 5, 6]) },
    ]

    // 1. Initial run populates checkpoints
    const run1 = await runRecipeBatch(recipeObj, items, { checkpoints: store, executor: spyExec })
    expect(run1.report.items.every((i) => i.status === 'passed')).toBe(true)
    expect(spyExec).toHaveBeenCalledTimes(2)

    // 2. Resume with cached processed output matching outputSha256 (never serving stale input bytes)
    spyExec.mockClear()
    const run2 = await runRecipeBatch(recipeObj, items, { resume: true, checkpoints: store, executor: spyExec })
    expect(run2.report.resumedFromCheckpoint).toBe(true)
    expect(run2.report.items.every((i) => i.status === 'resumed')).toBe(true)
    expect(spyExec).not.toHaveBeenCalled()
    expect(hashBytesSync(run2.outputs.get('f1')!.bytes)).toBe(run2.report.items[0]!.outputSha256)

    // Simulate reload where persisted store has checkpoint hash only (getOutput returns undefined):
    // must NOT inject raw input bytes as processed output
    const reloadStore = {
      get: store.get.bind(store),
      set: store.set.bind(store),
      clearRecipe: store.clearRecipe.bind(store),
    }
    const reloadRun = await runRecipeBatch(recipeObj, items, { resume: true, checkpoints: reloadStore, executor: spyExec })
    expect(reloadRun.report.items[0]?.status).toBe('resumed')
    expect(reloadRun.outputs.has('f1')).toBe(false)

    // 3. Modifying item[1] bytes must invalidate only item[1] checkpoint
    const modifiedItems = [items[0]!, { id: 'f2', name: 'two.bin', bytes: new Uint8Array([9, 9, 9]) }]
    const run3 = await runRecipeBatch(recipeObj, modifiedItems, { resume: true, checkpoints: store, executor: spyExec })
    expect(run3.report.items[0]?.status).toBe('resumed')
    expect(run3.report.items[1]?.status).toBe('passed')
    expect(spyExec).toHaveBeenCalledTimes(1)

    // 4. Cancellation records status 'cancelled' cleanly
    const cancelRun = await runRecipeBatch(recipeObj, items, {
      cancelToken: { cancelled: true },
      checkpoints: store,
    })
    expect(cancelRun.report.cancelled).toBe(true)
    expect(cancelRun.report.items.every((i) => i.status === 'cancelled')).toBe(true)
  })
})
