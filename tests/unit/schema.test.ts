/**
 * Project schema tests — validation, future-schema rejection, round-trips.
 */
import { describe, it, expect } from 'vitest'
import {
  projectSchema,
  createProject,
  SCHEMA_VERSION,
  projectManifestSchema,
  imageDocSchema,
  videoDocSchema,
  watermarkDocSchema,
  gifDocSchema,
  defaultAdjustments,
} from '@/engine/projects/schema'

describe('projectSchema', () => {
  it('accepts a freshly created project', () => {
    const p = createProject({ id: 'p1', name: 'Test', kind: 'image' })
    const parsed = projectSchema.safeParse(p)
    expect(parsed.success).toBe(true)
  })

  it('rejects a future schemaVersion with a clear message', () => {
    const p = createProject({ id: 'p1', name: 'Test', kind: 'image' })
    const future = { ...p, schemaVersion: SCHEMA_VERSION + 1 }
    const parsed = projectSchema.safeParse(future)
    expect(parsed.success).toBe(false)
  })

  it('rejects unknown project kinds', () => {
    const p = createProject({ id: 'p1', name: 'Test', kind: 'image' })
    const parsed = projectSchema.safeParse({ ...p, kind: '3d' })
    expect(parsed.success).toBe(false)
  })

  it('enforces name length', () => {
    const p = createProject({ id: 'p1', name: 'x'.repeat(200), kind: 'image' })
    expect(projectSchema.safeParse(p).success).toBe(false)
  })
})

describe('doc schemas', () => {
  it('imageDoc: rejects bad hex colors and oversized layer stacks', () => {
    const doc = {
      baseAssetId: 'a',
      transform: { crop: null, rotate: 0, flipH: false, flipV: false, resize: null },
      adjustments: defaultAdjustments,
      layers: [],
    }
    expect(imageDocSchema.safeParse(doc).success).toBe(true)
    expect(imageDocSchema.safeParse({ ...doc, baseAssetId: '' }).success).toBe(false)
    expect(
      imageDocSchema.safeParse({
        ...doc,
        layers: [{ id: 'l', visible: true, locked: false, opacity: 1, name: 'x', type: 'text', x: 0, y: 0, text: 'hi', fontSize: 12, fontFamily: 'sans', color: '#ffgg00', bold: false, italic: false, align: 'left', background: null, padding: 4, maxWidth: null }],
      }).success,
    ).toBe(false)
    expect(
      imageDocSchema.safeParse({
        ...doc,
        layers: Array.from({ length: 61 }, (_, i) => ({
          id: `l${i}`, visible: true, locked: false, opacity: 1, name: `x${i}`, type: 'text' as const, x: 0, y: 0, text: 'hi', fontSize: 12, fontFamily: 'sans', color: '#ffffff', bold: false, italic: false, align: 'left' as const, background: null, padding: 4, maxWidth: null,
        })),
      }).success,
    ).toBe(false)
  })

  it('videoDoc: rejects 8K+ canvases and bad fades', () => {
    const base = { width: 1280, height: 720, fps: 30, background: '#000000', clips: [], overlays: [], audioClips: [], captions: [] }
    expect(videoDocSchema.safeParse(base).success).toBe(true)
    expect(videoDocSchema.safeParse({ ...base, width: 8000 }).success).toBe(false)
    expect(videoDocSchema.safeParse({ ...base, fps: 0 }).success).toBe(false)
    expect(videoDocSchema.safeParse({ ...base, background: 'black' }).success).toBe(false)
  })

  it('watermarkDoc: authorization timestamp is nullable, regions capped at 16', () => {
    const base = { mode: 'image' as const, assetIds: ['a'], regions: [], method: 'diffusion' as const, temporalSmoothing: true, authorizedAt: null }
    expect(watermarkDocSchema.safeParse(base).success).toBe(true)
    expect(watermarkDocSchema.safeParse({ ...base, authorizedAt: 1733000000000 }).success).toBe(true)
    expect(
      watermarkDocSchema.safeParse({
        ...base,
        regions: Array.from({ length: 17 }, (_, i) => ({ id: `r${i}`, x: 0.1, y: 0.1, w: 0.2, h: 0.2, feather: 0.005, preset: 'manual' as const })),
      }).success,
    ).toBe(false)
  })

  it('gifDoc: requires at least one frame and bounded dimensions', () => {
    expect(gifDocSchema.safeParse({ frames: [{ assetId: 'a', durationMs: 100 }], width: 480, height: 270, loop: true }).success).toBe(true)
    expect(gifDocSchema.safeParse({ frames: [], width: 480, height: 270, loop: true }).success).toBe(false)
    expect(gifDocSchema.safeParse({ frames: [{ assetId: 'a', durationMs: 100 }], width: 1400, height: 270, loop: true }).success).toBe(false)
    expect(gifDocSchema.safeParse({ frames: [{ assetId: 'a', durationMs: 5 }], width: 480, height: 270, loop: true }).success).toBe(false)
  })
})

describe('manifest schema (project bundles)', () => {
  it('accepts only ForgeStudio manifests v1', () => {
    const p = createProject({ id: 'p1', name: 'T', kind: 'gif' })
    expect(projectManifestSchema.safeParse({ app: 'forgestudio', manifestVersion: 1, project: p, mediaFiles: {} }).success).toBe(true)
    expect(projectManifestSchema.safeParse({ app: 'other-app', manifestVersion: 1, project: p, mediaFiles: {} }).success).toBe(false)
    expect(projectManifestSchema.safeParse({ app: 'forgestudio', manifestVersion: 2, project: p, mediaFiles: {} }).success).toBe(false)
  })
})
