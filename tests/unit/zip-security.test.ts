// @vitest-environment node
/**
 * D7: malicious-archive security matrix. Every fixture under
 * tests/fixtures/zip-attack/ is a crafted attack; each must be REJECTED with
 * the specific, correct reason — and never crash. The valid project bundle
 * still round-trips (no security check is weakened to make tests pass).
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractZipLimited, createZip, jsonEntry, PROJECT_ZIP_LIMITS, DEFAULT_ZIP_LIMITS, ZipLimitError } from '@/engine/zip/hardened'

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures')
const attack = (name: string) => new Uint8Array(readFileSync(join(fixturesDir, 'zip-attack', name)))

async function expectRejected(name: string, pattern: RegExp) {
  try {
    await extractZipLimited(attack(name), DEFAULT_ZIP_LIMITS)
  } catch (err) {
    expect(err, name).toBeInstanceOf(ZipLimitError)
    expect((err as Error).message, name).toMatch(pattern)
    return
  }
  throw new Error(`${name}: expected a rejection, got a pass`)
}

describe('malicious archive matrix (D7)', () => {
  it('rejects path traversal entry names', async () => {
    await expectRejected('zip-traversal.zip', /Unsafe entry name rejected/)
  })
  it('rejects duplicate entry names', async () => {
    await expectRejected('zip-duplicate.zip', /Duplicate entry name rejected/)
  })
  it('rejects data-descriptor entries with the documented message', async () => {
    await expectRejected('zip-descriptor.zip', /data descriptor .* not supported/)
  })
  it('rejects ZIP64 with the documented message', async () => {
    await expectRejected('zip-zip64.zip', /ZIP64 archives are not supported/)
  })
  it('rejects lying sizes (stored entry, declared 1 MB, actual 10 bytes)', async () => {
    await expectRejected('zip-wrong-sizes.zip', /lying sizes/)
  })
  it('rejects invalid local header offsets', async () => {
    await expectRejected('zip-invalid-offset.zip', /invalid local header offset/)
  })
  it('rejects a declared-ratio bomb (400 MB claimed on a 64 KB stream)', async () => {
    await expectRejected('zip-ratio-bomb.zip', /compression ratio/)
  })
  it('rejects truncated archives', async () => {
    await expectRejected('zip-truncated.zip', /No End Of Central Directory|corrupt/)
  })
  it('rejects a corrupt central directory offset', async () => {
    await expectRejected('zip-corrupt-cd.zip', /corrupt|No valid ZIP entries/)
  })
  it('nested archives extract as OPAQUE bytes (never auto-extracted)', async () => {
    const entries = await extractZipLimited(attack('zip-nested.zip'), DEFAULT_ZIP_LIMITS)
    const inner = entries.find((e) => e.name === 'nested/inner.zip')
    expect(inner, 'inner zip entry present').toBeDefined()
    // The nested archive is returned as data; nothing here extracts it again.
    expect(inner!.data.byteLength).toBeGreaterThan(0)
    // And it is itself a valid zip when the CALLER chooses to open it.
    const innerEntries = await extractZipLimited(inner!.data, DEFAULT_ZIP_LIMITS)
    expect(innerEntries.map((e) => e.name)).toEqual(['inner.txt'])
    expect(new TextDecoder().decode(innerEntries[0]!.data)).toBe('inner-data')
  })
})

describe('valid archives still work (no weakened checks)', () => {
  it('round-trips the project-bundle fixture', async () => {
    const valid = new Uint8Array(readFileSync(join(fixturesDir, 'project-bundle.forgestudio.zip')))
    const entries = await extractZipLimited(valid, PROJECT_ZIP_LIMITS)
    expect(entries.map((e) => e.name)).toContain('project.json')
    const manifest = JSON.parse(new TextDecoder().decode(entries.find((e) => e.name === 'project.json')!.data))
    expect(manifest.app).toBe('forgestudio')
  })

  it('createZip -> extractZipLimited round-trip with multiple entries', async () => {
    const zip = createZip([
      jsonEntry('project.json', { hello: 1 }),
      { name: 'media/a.png', data: new Uint8Array([1, 2, 3, 4]) },
      { name: 'media/b.txt', data: new TextEncoder().encode('hello world') },
    ])
    const entries = await extractZipLimited(zip, PROJECT_ZIP_LIMITS)
    expect(entries.map((e) => e.name).sort()).toEqual(['media/a.png', 'media/b.txt', 'project.json'])
  })

  it('keeps rejecting the real (fflate-built) zip bomb', async () => {
    const bomb = new Uint8Array(readFileSync(join(fixturesDir, 'zip-bomb.zip')))
    await expect(extractZipLimited(bomb, DEFAULT_ZIP_LIMITS)).rejects.toThrow(/possible zip bomb/)
  })
})
