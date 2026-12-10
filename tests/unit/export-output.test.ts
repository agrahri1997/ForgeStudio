// @vitest-environment node
/**
 * Output-sink and verification tests (D3).
 *
 * These drive the REAL sink streams (the same WritableStream objects mediabunny
 * writes into), with a fake FSA handle standing in for browser chrome only.
 * Full-pipeline disk export is covered in the e2e video workflow spec.
 */
import { describe, expect, it } from 'vitest'
import { openDiskSink, openMemorySink, DEFAULT_MEMORY_CAP, supportsDiskExport } from '@/engine/video/output'
import { verifyOutput, isMp4Signature, isWebmSignature, isGifSignature } from '@/engine/video/verify'
import type { StreamTargetChunk } from 'mediabunny'

function chunk(data: Uint8Array, position: number): StreamTargetChunk {
  return { type: 'write', data: data as StreamTargetChunk['data'], position }
}

const enc = (s: string) => new TextEncoder().encode(s)

/* Fake FSA handle: records writes at positions, close/abort/remove flags. */
function fakeHandle(name = 'forgestudio-export.mp4') {
  let file = new Uint8Array(0)
  let closed = 0
  let aborted = 0
  let removed = 0
  const writes: { position: number; bytes: number }[] = []
  const ensure = (len: number) => {
    if (file.length < len) {
      const next = new Uint8Array(len)
      next.set(file.subarray(0, file.length))
      file = next
    }
  }
  const handle = {
    kind: 'file',
    name,
    get kindFile() {
      return true
    },
    createWritable: async () => ({
      write: async (c: { type: string; data: Uint8Array; position: number }) => {
        expect(c.type).toBe('write')
        writes.push({ position: c.position, bytes: c.data.byteLength })
        ensure(c.position + c.data.byteLength)
        file.set(c.data, c.position)
      },
      close: async () => {
        closed++
      },
      abort: async () => {
        aborted++
        file = new Uint8Array(0)
      },
    }),
    getFile: async () => new File([file.slice()], name, { type: 'video/mp4' }),
    remove: async () => {
      removed++
      file = new Uint8Array(0)
    },
    isSameEntry: async () => false,
  }
  return {
    handle: handle as unknown as FileSystemFileHandle,
    state: () => ({ file, closed, aborted, removed, writes }),
  }
}

describe('memory sink (bounded fallback)', () => {
  it('counts bytes, assembles the final Blob and releases chunk references', async () => {
    let reported = 0
    const sink = openMemorySink('video/mp4', DEFAULT_MEMORY_CAP, (b) => (reported = b))
    const w = sink.stream.getWriter()
    await w.write(chunk(enc('hello'), 0))
    await w.write(chunk(enc(' world'), 5))
    expect(sink.bytes()).toBe(11)
    expect(reported).toBe(11)
    await w.close()
    const { blob, bytes } = await sink.finish()
    expect(bytes).toBe(11)
    expect(blob.size).toBe(11)
    expect(blob.type).toBe('video/mp4')
    expect(new TextDecoder().decode(new Uint8Array(await blob.arrayBuffer()))).toBe('hello world')
  })

  it('enforces the cap with an honest, actionable error', async () => {
    const cap = 64 * 1024 // 64.0 KB
    const sink = openMemorySink('video/mp4', cap)
    const w = sink.stream.getWriter()
    await w.write(chunk(new Uint8Array(32 * 1024), 0)) // under the cap
    await expect(w.write(chunk(new Uint8Array(40 * 1024), 32 * 1024))).rejects.toThrow(/64 KB in-browser limit/)
    // After a cap failure the sink stays failed — further writes are rejected.
    await expect(w.write(chunk(new Uint8Array(1), 0))).rejects.toThrow(/64 KB/)
  })

  it('finish() refuses an empty output', async () => {
    const sink = openMemorySink('video/mp4')
    await sink.stream.getWriter().close()
    await expect(sink.finish()).rejects.toThrow('empty file')
  })

  it('supports paged writes past 1 MB and backward header seeks within maxBufferBytes', async () => {
    const cap = 2 * 1024 * 1024
    const sink = openMemorySink('video/webm', cap)
    const w = sink.stream.getWriter()
    const payload = new Uint8Array(1_200_000).fill(0x5a)
    payload.set(enc('HEAD'), 0)
    await w.write(chunk(payload, 0))
    // Backward seek seek-patch at byte 0..3 (like EBML duration patch)
    await w.write(chunk(enc('WEBM'), 0))
    expect(sink.bytes()).toBe(1_200_000)
    await w.close()
    const { blob, bytes } = await sink.finish()
    expect(bytes).toBe(1_200_000)
    const head = new TextDecoder().decode(new Uint8Array(await blob.slice(0, 4).arrayBuffer()))
    expect(head).toBe('WEBM')
  })

  it('rejects negative write position without corrupting state', async () => {
    const sink = openMemorySink('video/mp4', 1024)
    const w = sink.stream.getWriter()
    await expect(w.write(chunk(enc('abc'), -5))).rejects.toThrow(/Invalid chunk/)
    expect(sink.bytes()).toBe(0)
  })
})

describe('disk sink (FSA streaming)', () => {
  it('forwards writes at positions, counts bytes and commits on finish', async () => {
    const fake = fakeHandle('demo.mp4')
    let reported = 0
    const sink = await openDiskSink(fake.handle, (b) => (reported = b))
    const w = sink.stream.getWriter()
    await w.write(chunk(enc('AAAA'), 0))
    await w.write(chunk(enc('ZZZZ'), 4))
    expect(sink.bytes()).toBe(8)
    expect(reported).toBe(8)
    await w.close()
    const closed = await sink.finish()
    expect(closed.bytes).toBe(8)
    const st = fake.state()
    expect(st.closed).toBe(1)
    expect(st.writes).toEqual([
      { position: 0, bytes: 4 },
      { position: 4, bytes: 4 },
    ])
    const file = await fake.handle.getFile()
    expect(file.size).toBe(8)
    expect(new TextDecoder().decode(new Uint8Array(await file.arrayBuffer()))).toBe('AAAAZZZZ')
  })

  it('abort() discards the partial file and removes the handle entry when possible', async () => {
    const fake = fakeHandle('partial.mp4')
    const sink = await openDiskSink(fake.handle)
    const w = sink.stream.getWriter()
    await w.write(chunk(enc('partial-data'), 0))
    await w.abort?.()
    await sink.abort()
    const st = fake.state()
    expect(st.aborted).toBe(1)
    expect(st.removed).toBe(1)
    expect(st.file.length).toBe(0)
  })
})

describe('supportsDiskExport', () => {
  it('is false in Node (no window) and never fakes availability', () => {
    expect(supportsDiskExport()).toBe(false)
  })
})

describe('verify.ts (bounded signature checks)', () => {
  it('detects signatures from a head slice, not a full read', async () => {
    expect(isGifSignature(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2]))).toBe(true)
    const mp4 = new Uint8Array(16)
    mp4.set([0x66, 0x74, 0x79, 0x70], 4) // "ftyp" at offset 4
    expect(isMp4Signature(mp4)).toBe(true)
    expect(isWebmSignature(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0]))).toBe(true)
  })

  it('accepts a GIF head and rejects undersized blobs', async () => {
    const gifHead = new Uint8Array(64)
    gifHead.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]) // GIF89a
    const blob = new Blob([gifHead])
    const res = await verifyOutput(blob)
    expect(res.ok).toBe(true)
    expect(res.container).toBe('gif')
    const tiny = await verifyOutput(new Blob([new Uint8Array(8)]))
    expect(tiny.ok).toBe(false)
    expect(tiny.reason).toMatch(/smaller than any valid/)
  })

  it('rejects a blob with no known signature without touching a decoder', async () => {
    const junk = new Blob([new Uint8Array(64).fill(0x7f)])
    const res = await verifyOutput(junk)
    expect(res.ok).toBe(false)
    expect(res.reason).toMatch(/missing MP4\/WebM\/GIF container signature/)
  })

  it('a fake ftyp header with a broken container fails container re-open (honest failure)', async () => {
    const head = new Uint8Array(64)
    head.set([0, 0, 0, 32, 0x66, 0x74, 0x79, 0x70]) // size + "ftyp"
    const res = await verifyOutput(new Blob([head]))
    expect(res.ok).toBe(false)
  })
})
