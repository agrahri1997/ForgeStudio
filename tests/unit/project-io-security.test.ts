// @vitest-environment node
/**
 * Security tests for project import bundles (.json & .forgestudio.zip):
 * validates MIME allowlists, SVG payload rejection, pre-decode bomb limits,
 * size consistency, missing media mappings, prototype keys, and asset re-IDing.
 */
import { describe, expect, it } from 'vitest'
import { importProjectFile, ProjectImportError } from '@/engine/projects/io'
import { createProject, SCHEMA_VERSION, type AssetRef, type ProjectManifest } from '@/engine/projects/schema'
import { createZip, jsonEntry } from '@/engine/zip/hardened'

function makeTinyPng(width = 16, height = 16): Uint8Array {
  const head = new Uint8Array(64)
  head.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  head.set([0, 0, 0, 13], 8)
  head.set(new TextEncoder().encode('IHDR'), 12)
  const dv = new DataView(head.buffer)
  dv.setUint32(16, width, false)
  dv.setUint32(20, height, false)
  head[25] = 8
  head[26] = 6
  return head
}

function makeAsset(overrides: Partial<AssetRef> = {}): AssetRef {
  return {
    id: 'asset_original_1',
    hash: 'a'.repeat(64),
    kind: 'image',
    mime: 'image/png',
    name: 'shot.png',
    size: 64,
    width: 16,
    height: 16,
    addedAt: 1700000000000,
    ...overrides,
  }
}

describe('importProjectFile hardening', () => {
  it('rejects JSON manifests larger than 16 MB before JSON.parse', async () => {
    const huge = new File([new Uint8Array(17 * 1024 * 1024)], 'huge.json', { type: 'application/json' })
    await expect(importProjectFile(huge)).rejects.toThrow(/16 MB limit/)
  })

  it('rejects ZIP bundles with disallowed MIME types such as image/svg+xml', async () => {
    const asset = makeAsset({ mime: 'image/svg+xml', name: 'evil.svg', size: 12 })
    const project = createProject({ id: 'p1', name: 'Test', kind: 'image' })
    project.assets = [asset]
    const manifest: ProjectManifest = {
      app: 'forgestudio',
      manifestVersion: 1,
      project,
      mediaFiles: { [asset.id]: 'media/evil.svg' },
    }
    const zip = createZip([
      jsonEntry('project.json', manifest),
      { name: 'media/evil.svg', data: new TextEncoder().encode('<svg></svg>') },
    ])
    await expect(importProjectFile(new File([zip as BlobPart], 'bad.zip', { type: 'application/zip' }))).rejects.toThrow(
      /unsupported or disallowed MIME/i,
    )
  })

  it('rejects disguised SVG payloads inside a ZIP even when declared as image/png', async () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
    const asset = makeAsset({ mime: 'image/png', name: 'fake.png', size: svg.byteLength })
    const project = createProject({ id: 'p1', name: 'Test', kind: 'image' })
    project.assets = [asset]
    const manifest: ProjectManifest = {
      app: 'forgestudio',
      manifestVersion: 1,
      project,
      mediaFiles: { [asset.id]: 'media/fake.png' },
    }
    const zip = createZip([
      jsonEntry('project.json', manifest),
      { name: 'media/fake.png', data: svg },
    ])
    await expect(importProjectFile(new File([zip as BlobPart], 'svg-in-png.zip', { type: 'application/zip' }))).rejects.toThrow(
      /SVG markup/i,
    )
  })

  it('rejects oversized PNG headers pre-decode inside project ZIPs', async () => {
    const bomb = makeTinyPng(30_000, 30_000)
    const asset = makeAsset({ size: bomb.byteLength, width: 30_000, height: 30_000 })
    const project = createProject({ id: 'p1', name: 'Test', kind: 'image' })
    project.assets = [asset]
    const manifest: ProjectManifest = {
      app: 'forgestudio',
      manifestVersion: 1,
      project,
      mediaFiles: { [asset.id]: 'media/bomb.png' },
    }
    const zip = createZip([
      jsonEntry('project.json', manifest),
      { name: 'media/bomb.png', data: bomb },
    ])
    await expect(importProjectFile(new File([zip as BlobPart], 'bomb.zip', { type: 'application/zip' }))).rejects.toThrow(
      /dimension limits/i,
    )
  })

  it('rejects missing mediaFiles entries loudly instead of skipping silently', async () => {
    const asset = makeAsset({ id: 'toString' })
    const project = createProject({ id: 'p1', name: 'Test', kind: 'image' })
    project.assets = [asset]
    const manifest: ProjectManifest = {
      app: 'forgestudio',
      manifestVersion: 1,
      project,
      mediaFiles: {},
    }
    const zip = createZip([jsonEntry('project.json', manifest)])
    await expect(importProjectFile(new File([zip as BlobPart], 'missing.zip', { type: 'application/zip' }))).rejects.toBeInstanceOf(
      ProjectImportError,
    )
  })

  it('rejects size mismatch between manifest and extracted bytes', async () => {
    const png = makeTinyPng(16, 16)
    const asset = makeAsset({ size: 1024 })
    const project = createProject({ id: 'p1', name: 'Test', kind: 'image' })
    project.assets = [asset]
    const manifest: ProjectManifest = {
      app: 'forgestudio',
      manifestVersion: 1,
      project,
      mediaFiles: { [asset.id]: 'media/shot.png' },
    }
    const zip = createZip([
      jsonEntry('project.json', manifest),
      { name: 'media/shot.png', data: png },
    ])
    await expect(importProjectFile(new File([zip as BlobPart], 'mismatch.zip', { type: 'application/zip' }))).rejects.toThrow(
      /does not match project manifest/i,
    )
  })

  it('re-IDs imported project assets and rewrites studio references cleanly', async () => {
    const png = makeTinyPng(16, 16)
    const asset = makeAsset({ size: png.byteLength })
    const project = createProject({ id: 'p_orig', name: 'Valid Bundle', kind: 'image' })
    project.schemaVersion = SCHEMA_VERSION
    project.assets = [asset]
    project.imageDoc!.baseAssetId = asset.id
    const manifest: ProjectManifest = {
      app: 'forgestudio',
      manifestVersion: 1,
      project,
      mediaFiles: { [asset.id]: 'media/shot.png' },
    }
    const zip = createZip([
      jsonEntry('project.json', manifest),
      { name: 'media/shot.png', data: png },
    ])
    const imported = await importProjectFile(new File([zip as BlobPart], 'valid.zip', { type: 'application/zip' }))
    expect(imported.project.id).not.toBe('p_orig')
    expect(imported.project.assets).toHaveLength(1)
    const newId = imported.project.assets[0]!.id
    expect(newId).not.toBe('asset_original_1')
    expect(imported.project.imageDoc!.baseAssetId).toBe(newId)
    expect(imported.assetBlobs.has(newId)).toBe(true)
    expect(imported.assetBlobs.has('asset_original_1')).toBe(false)
  })
})
