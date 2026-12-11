// @vitest-environment node
/**
 * Unit & Fuzz Security Tests for Open Creative Workflow Standard v1.0:
 *   - .fstemplate.json / .fsrecipe.json / .fsprofile.json / .fsreport.json
 *   - v0.9 -> v1.0 migration
 *   - Rejects prototype pollution, script/HTML injection, external URLs, oversized payloads,
 *     deep nesting, node bombs, self-dependency, cyclic DAGs, and disallowed recipe ops.
 */
import { describe, expect, it } from 'vitest'
import {
  WorkflowValidationError,
  parseProfileJson,
  parseRecipeJson,
  parseReportJson,
  parseTemplateJson,
} from '@/engine/workflows/validator'
import { WORKFLOW_LIMITS } from '@/engine/workflows/schemas'

const validTemplate = {
  schemaVersion: '1.0',
  kind: 'fstemplate',
  id: 'social-vertical-v1',
  name: 'Social Vertical 9:16',
  description: 'Clean portrait social cut with bold headline.',
  category: 'social-vertical',
  targetKind: 'video',
  license: { license: 'MIT', attribution: 'ForgeGrow AI' },
  canvas: { width: 1080, height: 1920, fps: 30, background: '#111318' },
  placeholders: [{ key: 'headline', label: 'Headline', defaultValue: 'Ship Faster Locally' }],
  overlays: [],
  springZoomKeyframes: [],
  audioProfile: { targetLufs: -14, maxTruePeakDbtp: -1 },
}

const validProfile = {
  schemaVersion: '1.0',
  kind: 'fsprofile',
  id: 'reels-1080p',
  name: 'Reels / Shorts 1080x1920',
  license: { license: 'MIT', attribution: 'ForgeGrow AI' },
  video: {
    width: 1080,
    height: 1920,
    fps: 30,
    aspectTolerance: 0.02,
    maxDurationSec: 180,
    format: 'mp4-avc',
  },
  audio: {
    targetLufs: -14,
    maxTruePeakDbtp: -1,
    trimSilence: true,
    silenceThresholdDb: -42,
    silenceMinMs: 450,
  },
}

const validRecipe = {
  schemaVersion: '1.0',
  kind: 'fsrecipe',
  id: 'batch-social-clean',
  name: 'Clean & Normalize Batch',
  description: 'Removes corner mark, trims silence, normalizes loudness, verifies QA.',
  license: { license: 'MIT', attribution: 'ForgeGrow AI' },
  concurrency: 1,
  checkpointing: true,
  profileId: 'reels-1080p',
  steps: [
    { id: 'step_export', op: 'video.export', dependsOn: ['step_qa'], params: { format: 'mp4-avc' } },
    { id: 'step_clean', op: 'watermark.clean', dependsOn: [], params: { finish: 'balanced' } },
    { id: 'step_qa', op: 'qa.verifyMedia', dependsOn: ['step_clean'], params: { strict: true } },
  ],
}

const validReport = {
  schemaVersion: '1.0',
  kind: 'fsreport',
  runId: 'run_001',
  recipeId: 'batch-social-clean',
  recipeHash: 'abc123',
  startedAt: 1700000000000,
  finishedAt: 1700000002500,
  resumedFromCheckpoint: false,
  cancelled: false,
  items: [
    {
      itemId: 'item_1',
      name: 'clip.mp4',
      inputSha256: '111',
      outputSha256: '222',
      status: 'passed',
      elapsedMs: 1200,
      qaChecks: [{ check: 're-decode', passed: true, detail: 'Valid H.264 stream' }],
      audioMetrics: { integratedLufs: -14.1, truePeakDbtp: -1.1, trimmedSilenceSec: 0.8 },
    },
  ],
}

describe('M1: Open Creative Workflow Standard v1.0', () => {
  it('parses valid template, profile, DAG-ordered recipe, and report payloads', () => {
    const tpl = parseTemplateJson(JSON.stringify(validTemplate))
    expect(tpl.id).toBe('social-vertical-v1')

    const prof = parseProfileJson(JSON.stringify(validProfile))
    expect(prof.audio.targetLufs).toBe(-14)

    const { recipe, orderedSteps } = parseRecipeJson(JSON.stringify(validRecipe))
    expect(recipe.id).toBe('batch-social-clean')
    expect(orderedSteps.map((s) => s.id)).toEqual(['step_clean', 'step_qa', 'step_export'])

    const rep = parseReportJson(JSON.stringify(validReport))
    expect(rep.items[0]?.status).toBe('passed')
  })

  it('migrates schemaVersion "0.9" cleanly to "1.0"', () => {
    const legacy = {
      ...validTemplate,
      schemaVersion: '0.9',
    }
    delete (legacy as Record<string, unknown>).license
    const migrated = parseTemplateJson(JSON.stringify(legacy))
    expect(migrated.schemaVersion).toBe('1.0')
    expect(migrated.license.license).toBe('MIT')
  })

  it('rejects prototype pollution keys (`__proto__`, `constructor`, `prototype`)', () => {
    for (const badKey of ['__proto__', 'constructor', 'prototype']) {
      const payload = `{"schemaVersion":"1.0","kind":"fstemplate","${badKey}":{"polluted":true}}`
      expect(() => parseTemplateJson(payload)).toThrow(WorkflowValidationError)
    }
  })

  it('rejects script/HTML payloads, check-before-trim URLs, and path-traversal tokens', () => {
    const maliciousStrings = [
      '<script>alert(1)</script>',
      '<iframe src="evil"></iframe>',
      'javascript:alert(1)',
      'hello onfocus=alert(1)',
      ' https://evil.example/payload.json',
      'fetch https://evil.example/a.json',
      'http://127.0.0.1:8080/steal',
      'file:///etc/passwd',
      'ftp://example.com/x',
      'data:text/html,<script>1</script>',
      'vbscript:msgbox(1)',
      '//evil.example/script.js',
      '../secrets.json',
      'foo\\bar',
    ]
    for (const s of maliciousStrings) {
      const evil = structuredClone(validTemplate)
      evil.description = s
      expect(() => parseTemplateJson(JSON.stringify(evil))).toThrow(WorkflowValidationError)
    }

    const slashParam = structuredClone(validRecipe)
    ;(slashParam.steps[0] as { params: Record<string, unknown> }).params = { outDir: '../outside' }
    expect(() => parseRecipeJson(JSON.stringify(slashParam))).toThrow(WorkflowValidationError)
  })

  it('rejects cyclic DAGs, self-dependencies, missing deps, and unknown ops', () => {
    const cyclic = structuredClone(validRecipe) as Record<string, unknown>
    cyclic.steps = [
      { id: 'a', op: 'watermark.clean', dependsOn: ['b'], params: {} },
      { id: 'b', op: 'qa.verifyMedia', dependsOn: ['a'], params: {} },
    ]
    expect(() => parseRecipeJson(JSON.stringify(cyclic))).toThrow(/cyclic/i)

    const selfDep = structuredClone(validRecipe) as Record<string, unknown>
    selfDep.steps = [{ id: 'a', op: 'watermark.clean', dependsOn: ['a'], params: {} }]
    expect(() => parseRecipeJson(JSON.stringify(selfDep))).toThrow(/itself/i)

    const missingDep = structuredClone(validRecipe) as Record<string, unknown>
    missingDep.steps = [{ id: 'a', op: 'watermark.clean', dependsOn: ['ghost'], params: {} }]
    expect(() => parseRecipeJson(JSON.stringify(missingDep))).toThrow(/missing dependency/i)

    const badOp = structuredClone(validRecipe)
    ;(badOp.steps[0] as { op: string }).op = 'system.exec'
    expect(() => parseRecipeJson(JSON.stringify(badOp))).toThrow(WorkflowValidationError)
  })

  it('enforces size (>2MB), nesting depth (>16), and node count (>4096) bombs while allowing max-step recipes', () => {
    const tooLarge = ' '.repeat(WORKFLOW_LIMITS.maxBytes + 32)
    expect(() => parseTemplateJson(tooLarge)).toThrow(/byte limit/i)

    let nested: Record<string, unknown> = { leaf: 'x' }
    for (let i = 0; i < WORKFLOW_LIMITS.maxDepth + 2; i++) {
      nested = { child: nested }
    }
    expect(() => parseTemplateJson(JSON.stringify(nested))).toThrow(/nesting depth/i)

    const nodeBomb = {
      ...validTemplate,
      placeholders: Array.from({ length: 1200 }, (_, i) => ({
        key: `k_${i}`,
        label: `Label ${i}`,
        defaultValue: `Val ${i}`,
      })),
    }
    expect(() => parseTemplateJson(JSON.stringify(nodeBomb))).toThrow(/node count/i)

    // Maximum allowed 64-step recipe must pass comfortably inside maxNodes=4096
    const maxRecipe = structuredClone(validRecipe)
    maxRecipe.steps = Array.from({ length: 64 }, (_, i) => ({
      id: `s_${i}`,
      op: 'qa.verifyMedia' as const,
      dependsOn: i > 0 ? [`s_${i - 1}`] : [],
      params: { strict: true },
    }))
    expect(parseRecipeJson(JSON.stringify(maxRecipe)).orderedSteps).toHaveLength(64)
  })
})
