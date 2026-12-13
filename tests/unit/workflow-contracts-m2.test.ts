// @vitest-environment node
/**
 * M2 Canonical Open Workflow Contracts (.fsproject, .fsrecipe.json, .fsreport.json,
 * .fsprofile.json, .fstemplate.json) — JSON Schema parity, migration, secret guards,
 * and backwards compatibility with v1.3.1 payloads.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createProject } from '@/engine/projects/schema'
import { buildAllCanonicalJsonSchemas, CONTRACT_SCHEMA_NAMES } from '@/engine/workflows/json-schemas'
import {
  WorkflowValidationError,
  fromCanonicalFsProject,
  normalizeQaCheckState,
  parseFsProjectJson,
  parseRecipeJson,
  parseReportJson,
  scrubSensitiveText,
  toCanonicalFsProject,
} from '@/engine/workflows/validator'

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))))

describe('M2 Canonical Contracts & JSON Schemas', () => {
  it('round-trips v1.3.1 Project through canonical .fsproject.json without data loss', () => {
    const p = createProject({
      id: 'proj_demo_01',
      name: 'SaaS Launch Reel',
      kind: 'video',
      starter: 'product-demo',
    })
    p.assets.push({
      id: 'asset_clip_1',
      hash: 'abcdef1234567890',
      kind: 'video',
      mime: 'video/mp4',
      name: 'clip.mp4',
      size: 102400,
      width: 1920,
      height: 1080,
      duration: 12.5,
      addedAt: 1_700_000_000_000,
    })

    const contract = toCanonicalFsProject(p, { profileId: 'reels-1080p' })
    expect(contract.kind).toBe('fsproject')
    expect(contract.studioSchemaVersion).toBe(1)
    expect(contract.bindings.profileId).toBe('reels-1080p')
    expect(contract.assets[0]?.relativePath).toBe('assets/asset_clip_1')
    expect(contract.assets[0]?.sha256).toBe('abcdef1234567890')

    const parsedProject = fromCanonicalFsProject(JSON.stringify(contract))
    expect(parsedProject).toEqual(p)
  })

  it('rejects secret/API key leakage and path traversal in .fsproject.json', () => {
    const p = createProject({ id: 'proj_sec_1', name: 'Safe Name', kind: 'image' })
    const valid = toCanonicalFsProject(p)

    const withApiKeyField = { ...valid, apiKey: 'sk-test-1234567890abcdef123456' }
    expect(() => parseFsProjectJson(JSON.stringify(withApiKeyField))).toThrow(WorkflowValidationError)

    const withTokenValue = { ...valid, name: 'Bearer ya29.a0ARrdaM9999999999999' }
    expect(() => parseFsProjectJson(JSON.stringify(withTokenValue))).toThrow(WorkflowValidationError)

    const withBadRelPath = structuredClone(valid)
    withBadRelPath.assets.push({
      id: 'bad_asset',
      relativePath: '../secret.mp4',
      sha256: 'deadbeef1234',
      kind: 'video',
      mime: 'video/mp4',
      size: 10,
    })
    expect(() => parseFsProjectJson(JSON.stringify(withBadRelPath))).toThrow(WorkflowValidationError)
  })

  it('scrubs credentials cleanly from log/error strings via scrubSensitiveText', () => {
    const dirty = 'Failed calling adapter: Authorization Bearer eyJabc1234567890.def and apiKey=AIzaSyDummyKey1234567890123456'
    const clean = scrubSensitiveText(dirty)
    expect(clean).not.toContain('eyJabc1234567890')
    expect(clean).not.toContain('AIzaSyDummyKey')
    expect(clean).toContain('[REDACTED]')
  })

  it('preserves v1.3.1 .fsrecipe.json & .fsreport.json compatibility while supporting new M2 fields', () => {
    const legacyRecipe = {
      schemaVersion: '1.0',
      kind: 'fsrecipe',
      id: 'legacy-clean',
      name: 'Legacy Clean',
      description: 'Backwards-compatible recipe without M2 optional fields.',
      license: { license: 'MIT', attribution: 'ForgeGrow AI' },
      steps: [{ id: 's1', op: 'watermark.clean', dependsOn: [], params: { finish: 'balanced' } }],
    }
    const parsedLegacy = parseRecipeJson(JSON.stringify(legacyRecipe))
    expect(parsedLegacy.recipe.idempotencyPolicy ?? 'checkpoint-skip').toBe('checkpoint-skip')
    expect(parsedLegacy.recipe.requiredCapabilities ?? []).toEqual([])

    const v14Report = parseReportJson(
      JSON.stringify({
        schemaVersion: '1.0',
        kind: 'fsreport',
        runId: 'run_14',
        recipeId: 'legacy-clean',
        recipeHash: '0123456789abcdef',
        startedAt: 1_700_000_000_000,
        finishedAt: 1_700_000_001_000,
        determinismLevel: 'BITWISE',
        runtimeAdapter: 'media-node',
        runtimeVersion: '1.4.0',
        logs: ['Verified output hash match'],
        items: [
          {
            itemId: 'item_1',
            name: 'demo.png',
            inputSha256: 'aaaa1111',
            outputSha256: 'bbbb2222',
            status: 'passed',
            elapsedMs: 42,
            dimensions: { width: 1080, height: 1920 },
            qaChecks: [
              { check: 'dimension-check', passed: true, state: 'PASS', detail: '1080x1920 verified' },
              { check: 'whisper-model', passed: true, state: 'NOT_RUN', detail: 'Skipped in image-only run' },
            ],
          },
        ],
      }),
    )
    expect(v14Report.determinismLevel).toBe('BITWISE')
    expect(v14Report.runtimeAdapter).toBe('media-node')
    expect(normalizeQaCheckState({ passed: true })).toBe('PASS')
    expect(normalizeQaCheckState({ passed: false })).toBe('FAIL')
    expect(normalizeQaCheckState({ passed: true, state: 'NOT_SUPPORTED' })).toBe('NOT_SUPPORTED')
  })

  it('emits up-to-date Draft 2020-12 JSON Schema files under docs/schemas/', () => {
    const generated = buildAllCanonicalJsonSchemas()
    for (const name of CONTRACT_SCHEMA_NAMES) {
      const schemaObj = generated[name]
      expect(schemaObj.$schema).toContain('2020-12')
      expect(schemaObj.type).toBe('object')
      const diskPath = join(root, 'docs', 'schemas', `${name}.schema.json`)
      expect(existsSync(diskPath), `Missing generated schema file: ${diskPath}`).toBe(true)
      const onDisk = JSON.parse(readFileSync(diskPath, 'utf8'))
      expect(onDisk).toEqual(schemaObj)
    }
  })
})
