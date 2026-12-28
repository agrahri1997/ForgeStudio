import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { repairMp4AvcHeaderIfNeeded } from '@/engine/media/mp4-header-repair'

function box(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.length)
  const v = new DataView(out.buffer)
  v.setUint32(0, out.length, false)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(payload, 8)
  return out
}

function largeBox(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(16 + payload.length)
  const v = new DataView(out.buffer)
  v.setUint32(0, 1, false) // size === 1 triggers 64-bit largesize
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  v.setBigUint64(8, BigInt(out.length), false)
  out.set(payload, 16)
  return out
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, p) => acc + p.length, 0)
  const out = new Uint8Array(total)
  let off = 0
  for (const p of parts) {
    out.set(p, off)
    off += p.length
  }
  return out
}

function buildSyntheticAvcMp4(opts: {
  avcTriple: [number, number, number]
  spsList: Uint8Array[]
  useLargeMdat?: boolean
}): Uint8Array {
  const ftyp = box('ftyp', new Uint8Array([0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0, 0x69, 0x73, 0x6f, 0x6d]))
  const mdatPayload = new Uint8Array(64).fill(0xaa)
  const mdat = opts.useLargeMdat ? largeBox('mdat', mdatPayload) : box('mdat', mdatPayload)

  const spsParts = opts.spsList.map((sps) => {
    const len = new Uint8Array([(sps.length >> 8) & 0xff, sps.length & 0xff])
    return concat(len, sps)
  })
  const avcCPayload = concat(
    new Uint8Array([1, opts.avcTriple[0], opts.avcTriple[1], opts.avcTriple[2], 0xff, 0xe0 | opts.spsList.length]),
    ...spsParts,
    new Uint8Array([0]), // numPPS = 0
  )
  const avcC = box('avcC', avcCPayload)
  const visualEntryHeader = new Uint8Array(78)
  const avc1 = box('avc1', concat(visualEntryHeader, avcC))
  const stsdHeader = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1]) // version/flags + entry_count=1
  const stsd = box('stsd', concat(stsdHeader, avc1))
  const stbl = box('stbl', stsd)
  const minf = box('minf', stbl)
  const mdia = box('mdia', minf)
  const trak = box('trak', mdia)
  const moov = box('moov', trak)
  return concat(ftyp, mdat, moov)
}

describe('v2.1.0 lossless O(1) MP4 avcC header repair', () => {
  it('patches mismatched avcC level byte (0x03 -> 0x1e) from legal embedded SPS without altering original Blob', async () => {
    const raw = buildSyntheticAvcMp4({
      avcTriple: [0x64, 0x00, 0x03],
      spsList: [new Uint8Array([0x67, 0x64, 0x00, 0x1e, 0xac, 0x34])],
    })
    const original = new Blob([raw.buffer as ArrayBuffer], { type: 'video/mp4' })
    const res = await repairMp4AvcHeaderIfNeeded(original)

    expect(res.repaired).toBe(true)
    expect(res.fromCodec).toBe('avc1.640003')
    expect(res.toCodec).toBe('avc1.64001e')
    expect(res.blob.size).toBe(original.size)

    // Original Blob must stay 100% untouched
    const origBytes = new Uint8Array(await original.arrayBuffer())
    const origIdx = origBytes.indexOf(0x61) // quick scan for 'avcC'
    expect(origIdx).toBeGreaterThan(-1)
    const origAvcCOff = new TextDecoder().decode(origBytes).indexOf('avcC')
    expect(origBytes[origAvcCOff + 7]).toBe(0x03)

    // Repaired Blob has exact 0x1e byte and identical payload
    const repBytes = new Uint8Array(await res.blob.arrayBuffer())
    const repAvcCOff = new TextDecoder().decode(repBytes).indexOf('avcC')
    expect(repBytes[repAvcCOff + 4]).toBe(1) // version
    expect(repBytes[repAvcCOff + 5]).toBe(0x64)
    expect(repBytes[repAvcCOff + 6]).toBe(0x00)
    expect(repBytes[repAvcCOff + 7]).toBe(0x1e)
  })

  it('supports 64-bit largesize (size === 1) mdat boxes before moov', async () => {
    const raw = buildSyntheticAvcMp4({
      avcTriple: [0x64, 0x00, 0x03],
      spsList: [new Uint8Array([0x67, 0x64, 0x00, 0x1f, 0xac])],
      useLargeMdat: true,
    })
    const res = await repairMp4AvcHeaderIfNeeded(new Blob([raw.buffer as ArrayBuffer], { type: 'video/mp4' }))
    expect(res.repaired).toBe(true)
    expect(res.toCodec).toBe('avc1.64001f')
  })

  it('handles multiple SPS NAL units safely and refuses illegal profile/level values', async () => {
    // First SPS has illegal level 0x03, second SPS is valid High@L3.1 (0x1f)
    const multi = buildSyntheticAvcMp4({
      avcTriple: [0x64, 0x00, 0x03],
      spsList: [
        new Uint8Array([0x67, 0x64, 0x00, 0x03, 0x00]),
        new Uint8Array([0x67, 0x64, 0x00, 0x1f, 0xac]),
      ],
    })
    const okRes = await repairMp4AvcHeaderIfNeeded(new Blob([multi.buffer as ArrayBuffer], { type: 'video/mp4' }))
    expect(okRes.repaired).toBe(true)
    expect(okRes.toCodec).toBe('avc1.64001f')

    // Illegal profile_idc (0x99) must NOT be patched
    const badProfile = buildSyntheticAvcMp4({
      avcTriple: [0x64, 0x00, 0x03],
      spsList: [new Uint8Array([0x67, 0x99, 0x00, 0x1e, 0xac])],
    })
    const rejectRes = await repairMp4AvcHeaderIfNeeded(new Blob([badProfile.buffer as ArrayBuffer], { type: 'video/mp4' }))
    expect(rejectRes.repaired).toBe(false)

    // Matching valid header stays untouched
    const clean = buildSyntheticAvcMp4({
      avcTriple: [0x64, 0x00, 0x1e],
      spsList: [new Uint8Array([0x67, 0x64, 0x00, 0x1e, 0xac])],
    })
    const noopRes = await repairMp4AvcHeaderIfNeeded(new Blob([clean.buffer as ArrayBuffer], { type: 'video/mp4' }))
    expect(noopRes.repaired).toBe(false)
  })

  it('repairs real local Downloads/video.mp4.mp4 (avc1.640003 -> avc1.64001e) losslessly when present', async () => {
    const localPath = 'C:\\Users\\agrah\\Downloads\\video.mp4.mp4'
    if (!existsSync(localPath)) return // Cleanly skipped in CI

    const bytes = readFileSync(localPath)
    const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)], { type: 'video/mp4' })
    const res = await repairMp4AvcHeaderIfNeeded(blob)

    expect(res.repaired).toBe(true)
    expect(res.fromCodec).toBe('avc1.640003')
    expect(res.toCodec).toBe('avc1.64001e')
    expect(res.blob.size).toBe(blob.size)

    // Verify repaired file with ffprobe if available on PATH
    const tmpOut = join(tmpdir(), `fs-repaired-test-${process.pid}.mp4`)
    try {
      writeFileSync(tmpOut, new Uint8Array(await res.blob.arrayBuffer()))
      const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=mime_codec_string,level,width,height', '-of', 'json', tmpOut], { encoding: 'utf8' })
      if (probe.status === 0) {
        const info = JSON.parse(probe.stdout)
        expect(info.streams[0].mime_codec_string).toBe('avc1.64001e')
        expect(info.streams[0].level).toBe(30)
      }
    } finally {
      if (existsSync(tmpOut)) unlinkSync(tmpOut)
    }
  })
})

