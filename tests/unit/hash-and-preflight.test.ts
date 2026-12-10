// @vitest-environment node
/**
 * D4 (incremental SHA-256) + D5 (image header preflight) tests.
 * NIST vectors pin the core; cross-checks pin the wrapper against
 * crypto.subtle; the benchmark proves bounded memory on 10/100/500 MB.
 */
import { describe, expect, it } from 'vitest'
import { createSha256, sha256Update, sha256Final, toHex } from '@/engine/media/sha256'
import { hashFileIncremental } from '@/engine/media/hash-file'
import { parseImageHeader, hasSvgHeader } from '@/engine/media/image-preflight'
import { CancelledError } from '@/shared/utils'

const digestOf = (bytes: Uint8Array) => {
  const st = createSha256()
  sha256Update(st, bytes)
  return toHex(sha256Final(st))
}

describe('sha256 core (FIPS 180-4)', () => {
  it('NIST vector: sha256("abc")', () => {
    expect(digestOf(new TextEncoder().encode('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
  })
  it('NIST vector: sha256("")', () => {
    expect(digestOf(new Uint8Array(0))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    )
  })
  it('NIST vector: sha256 of 1,000,000 "a" (chunked through the incremental API)', () => {
    const chunk = new TextEncoder().encode('a'.repeat(64 * 1024))
    const st = createSha256()
    let fed = 0
    while (fed < 1_000_000) {
      const take = Math.min(chunk.length, 1_000_000 - fed)
      sha256Update(st, take === chunk.length ? chunk : chunk.subarray(0, take))
      fed += take
    }
    // The final chunk boundary lands mid-block: exercise odd sizes.
    expect(toHex(sha256Final(st))).toBe('cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0')
  })
  it('incremental in 7-byte dribbles equals one-shot', () => {
    const data = new Uint8Array(1000)
    for (let i = 0; i < data.length; i++) data[i] = (i * 31 + 7) & 0xff
    const oneShot = digestOf(data)
    const st = createSha256()
    for (let i = 0; i < data.length; i += 7) sha256Update(st, data.subarray(i, i + 7))
    expect(toHex(sha256Final(st))).toBe(oneShot)
  })
  it('lengths just below/at/above the 55-byte padding boundary', () => {
    // 54/55/56/63/64-byte messages cross every padding branch.
    for (const n of [1, 54, 55, 56, 63, 64, 65, 128, 129]) {
      const data = new Uint8Array(n).fill(n)
      const d1 = digestOf(data)
      // Same via two updates split at an awkward point.
      const st = createSha256()
      sha256Update(st, data.subarray(0, Math.floor(n / 3)))
      sha256Update(st, data.subarray(Math.floor(n / 3)))
      expect(toHex(sha256Final(st)), `n=${n}`).toBe(d1)
    }
  })
})

describe('hashFileIncremental (wrapper)', () => {
  it('matches crypto.subtle on a 1.5 MB input (above the fast-path threshold)', async () => {
    const data = new Uint8Array(1_500_000)
    for (let i = 0; i < data.length; i++) data[i] = (i * 2654435761) & 0xff
    const file = new Blob([data])
    const expected = toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', data)))
    const got = await hashFileIncremental(file, { chunkBytes: 64 * 1024 })
    expect(got).toBe(expected)
  })

  it('is cancellable between chunks', async () => {
    const data = new Uint8Array(40 * 1024 * 1024) // 40 MB, hashed in 1 MB chunks
    const file = new Blob([data])
    const token: { cancelled: boolean; reason?: string } = { cancelled: false }
    let sawProgress = false
    await expect(
      hashFileIncremental(file, {
        chunkBytes: 1024 * 1024,
        cancelToken: token,
        onProgress: () => {
          if (!sawProgress) {
            sawProgress = true
            token.cancelled = true // cancel after the first chunk completes
          }
        },
      }),
    ).rejects.toBeInstanceOf(CancelledError)
    expect(sawProgress).toBe(true)
  })
})

describe('image header preflight (D5)', () => {
  const png = (w: number, h: number, withIdat = true) => {
    const head = new Uint8Array(64)
    head.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    head.set([0, 0, 0, 13], 8)
    head.set(new TextEncoder().encode('IHDR'), 12)
    const dv = new DataView(head.buffer)
    dv.setUint32(16, w, false)
    dv.setUint32(20, h, false)
    head[25] = 8
    head[26] = 6
    if (withIdat) {
      head.set(new TextEncoder().encode('tEXtfill'), 40) // plain filler; must NOT read as animated
    }
    return head
  }

  it('parses PNG dimensions', () => {
    expect(parseImageHeader(png(640, 360))).toMatchObject({ kind: 'png', width: 640, height: 360, animated: false })
  })
  it('detects APNG via acTL', () => {
    const head = png(100, 100)
    head.set(new TextEncoder().encode('acTL'), 44)
    expect(parseImageHeader(head)?.animated).toBe(true)
  })
  it('parses a 30000x30000 PNG bomb header (900 MP) — the values that must be rejected pre-decode', () => {
    expect(parseImageHeader(png(30000, 30000))).toMatchObject({ width: 30000, height: 30000 })
  })
  it('parses JPEG SOF dimensions', () => {
    const head = new Uint8Array(64)
    head.set([0xff, 0xd8])
    head.set([0xff, 0xe0], 2)
    head.set([0, 16], 4) // APP0 length 16 -> walker advances 2+2+16, next marker at 20
    head.set([0xff, 0xc0], 20) // SOF0 at offset 20
    head.set([0, 17], 22) // SOF segment length
    head[24] = 8 // precision
    head.set([1, 200], 25) // height 0x01c8 = 456
    head.set([2, 128], 27) // width 0x0280 = 640
    expect(parseImageHeader(head)).toMatchObject({ kind: 'jpeg', width: 640, height: 456 })
  })
  it('parses WebP VP8X (extended) with animation', () => {
    const head = new Uint8Array(64)
    head.set(new TextEncoder().encode('RIFF'), 0)
    new DataView(head.buffer).setUint32(4, 100, true)
    head.set(new TextEncoder().encode('WEBP'), 8)
    head.set(new TextEncoder().encode('VP8X'), 12)
    new DataView(head.buffer).setUint32(16, 10, true)
    head.set(new TextEncoder().encode('ANIM'), 30)
    head[24] = 0x80 // width-1 = 640 (0x280)
    head[25] = 0x02
    head[26] = 0
    head[27] = 0xfe // height-1 = 510 (0x1fe)
    head[28] = 0x01
    head[29] = 0
    expect(parseImageHeader(head)).toMatchObject({ kind: 'webp', width: 641, height: 511, animated: true })
  })
  it('parses WebP VP8L (lossless)', () => {
    const head = new Uint8Array(64)
    head.set(new TextEncoder().encode('RIFF'), 0)
    head.set(new TextEncoder().encode('WEBP'), 8)
    head.set(new TextEncoder().encode('VP8L'), 12)
    new DataView(head.buffer).setUint32(16, 14, true)
    head[20] = 0x2f
    // bits: w-1 = 639 (0x27f), h-1 = 359 (0x167) -> 14+14 bits
    const bits = (639) | (359 << 14)
    new DataView(head.buffer).setUint32(21, bits >>> 0, true)
    expect(parseImageHeader(head)).toMatchObject({ kind: 'webp', width: 640, height: 360 })
  })
  it('parses GIF and BMP', () => {
    const gif = new Uint8Array(32)
    gif.set(new TextEncoder().encode('GIF89a'), 0)
    new DataView(gif.buffer).setUint16(6, 320, true)
    new DataView(gif.buffer).setUint16(8, 240, true)
    expect(parseImageHeader(gif)).toMatchObject({ kind: 'gif', width: 320, height: 240, animated: true })

    const bmp = new Uint8Array(64)
    bmp.set(new TextEncoder().encode('BM'), 0)
    new DataView(bmp.buffer).setInt32(18, 800, true)
    new DataView(bmp.buffer).setInt32(22, -600, true) // top-down
    expect(parseImageHeader(bmp)).toMatchObject({ kind: 'bmp', width: 800, height: 600 })
  })
  it('parses unsigned PNG dimensions above 2^31 without negative overflow (SEC-04)', () => {
    const huge = png(0x80000010, 100)
    const hdr = parseImageHeader(huge)
    expect(hdr).not.toBeNull()
    expect(hdr!.width).toBe(0x80000010)
    expect(hdr!.width).toBeGreaterThan(2_000_000_000)
  })
  it('parses WebP VP8 lossy with 14-bit masking and sync check (D23)', () => {
    const head = new Uint8Array(64)
    head.set(new TextEncoder().encode('RIFF'), 0)
    head.set(new TextEncoder().encode('WEBP'), 8)
    head.set(new TextEncoder().encode('VP8 '), 12)
    // Frame header at offset 20: keyframe bit 0 = 0, sync 0x9d 0x01 0x2a, w=640 + scaleBits(2<<14), h=360 + scaleBits(1<<14)
    head[20] = 0x00
    head[23] = 0x9d
    head[24] = 0x01
    head[25] = 0x2a
    new DataView(head.buffer).setUint16(26, 640 | (2 << 14), true)
    new DataView(head.buffer).setUint16(28, 360 | (1 << 14), true)
    expect(parseImageHeader(head)).toMatchObject({ kind: 'webp', width: 640, height: 360, animated: false })

    // Invalid sync byte rejected
    head[23] = 0x00
    expect(parseImageHeader(head)).toBeNull()
  })
  it('detects disguised SVG / XML headers cleanly (SEC-08)', () => {
    expect(hasSvgHeader(new TextEncoder().encode('\uFEFF  \n<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBe(true)
    expect(hasSvgHeader(new TextEncoder().encode('<?xml version="1.0"?><svg></svg>'))).toBe(true)
    expect(hasSvgHeader(png(100, 100))).toBe(false)
  })
  it('returns null for garbage and for a PNG whose IHDR is not first', () => {
    expect(parseImageHeader(new Uint8Array(64))).toBeNull()
    const fake = png(10, 10)
    fake.set(new TextEncoder().encode('XXXX'), 12)
    expect(parseImageHeader(fake)).toBeNull()
  })
})

describe('hash memory benchmark (D4 requirement: 10/100/500 MB)', () => {
  it('reads are chunked and bounded; never a whole-file read (measured, printed honestly)', { timeout: 120_000 }, async () => {
    const sizes = [10, 100, 500].map((mb) => mb * 1024 * 1024)
    const chunkBytes = 8 * 1024 * 1024
    const results: string[] = []
    for (const size of sizes) {
      // The input is allocated ONCE, before any measurement.
      const input = new Uint8Array(size)
      for (let i = 0; i < size; i += 4096) input[i] = (i * 2654435761) & 0xff
      const backing = new Blob([input])
      // Counting adapter: records every read the hasher performs.
      let totalRead = 0
      let maxRead = 0
      const counting: Blob = {
        get size() {
          return size
        },
        slice(a: number, b: number) {
          const from = Math.max(0, a)
          const to = Math.min(size, b)
          totalRead += to - from
          maxRead = Math.max(maxRead, to - from)
          return backing.slice(from, to)
        },
      } as unknown as Blob
      const rssBefore = process.memoryUsage().rss
      const t0 = performance.now()
      const hex = await hashFileIncremental(counting, { chunkBytes })
      const elapsed = performance.now() - t0
      const growth = process.memoryUsage().rss - rssBefore
      // Direct boundedness assertions (GC-independent):
      expect(maxRead, 'largest single read').toBeLessThanOrEqual(chunkBytes)
      expect(totalRead, 'total bytes read').toBe(size) // exactly one pass, no extra copies by the hasher
      results.push(
        `${(size / 1048576).toFixed(0)} MB: ${(elapsed / 1000).toFixed(2)}s, largest read ${(maxRead / 1048576).toFixed(1)} MB, Node RSS delta ${(growth / 1048576).toFixed(1)} MB (informational; inflated by Node Blob copies), digest ${hex.slice(0, 12)}…`,
      )
    }
    console.log('hash benchmark (inline core, Node, 8 MB chunks):\n  ' + results.join('\n  '))
  })
})
