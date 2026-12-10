#!/usr/bin/env node
/**
 * ForgeStudio — fixture generator for unit and e2e tests.
 *
 * Part 1: deterministic PNG images + project/zip fixtures (pure Node).
 * Part 2: legal media fixtures synthesized locally with ffmpeg (dark-gray +
 * faint-grid frames — no white pixels by construction — and 440 Hz test
 * tones). Nothing is downloaded; no third-party content.
 *
 * A machine-readable manifest (tests/fixtures/media/manifest.json) records
 * what was generated so e2e specs can assert against ffprobe ground truth and
 * skip VISIBLY (never fake a pass) when ffmpeg is unavailable.
 *
 * Usage: node scripts/generate-fixtures.js
 */
import { mkdirSync, writeFileSync, existsSync, readFileSync, statSync, rmSync } from 'node:fs'
import { deflateSync, deflateRawSync } from 'node:zlib'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const fixturesDir = join(root, 'tests', 'fixtures')
mkdirSync(fixturesDir, { recursive: true })

/* ------------------------------ PNG encoding ------------------------------ */

function crc32(buf) {
  let table = crc32.table
  if (!table) {
    table = crc32.table = new Int32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      table[n] = c
    }
  }
  let crc = -1
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff]
  return (crc ^ -1) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

/** Encode raw RGBA as a PNG (color type 6, no filtering). */
function encodePng(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // color type RGBA
  ihdr[10] = 0 // compression
  ihdr[11] = 0 // filter
  ihdr[12] = 0 // interlace
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0 // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }
  const zlib = deflateSync(raw, { level: 6 })
  return Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IDAT', zlib), chunk('IEND', Buffer.alloc(0))])
}

/* --------------------------- Image synthesizers ---------------------------- */

/** Gradient image with distinct quadrants + fine grid for edit tests. */
function makeGradientRgba(width, height, shift = 0) {
  const buf = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      buf[i] = (x * 255) / width // R: horizontal gradient
      buf[i + 1] = (y * 255) / height // G: vertical gradient
      buf[i + 2] = (x + y + shift) % 255 // B: diagonal
      buf[i + 3] = 255 // opaque
      // grid lines every 32px to make transforms visible
      if (x % 32 === 0 || y % 32 === 0) {
        buf[i] = Math.min(255, buf[i] + 40)
        buf[i + 1] = Math.min(255, buf[i + 1] + 40)
      }
    }
  }
  return buf
}

/** A "watermarked" image: bright mark patch in the bottom-left on smooth bg. */
function makeWatermarkedRgba(width, height) {
  const buf = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      buf[i] = 120 + (y / height) * 40
      buf[i + 1] = 150 + (y / height) * 50
      buf[i + 2] = 200
      buf[i + 3] = 255
    }
  }
  const cx = Math.round(width * 0.065)
  const cy = Math.round(height * 0.915)
  const r = Math.round(width * 0.03)
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      if (x < 0 || y < 0 || x >= width || y >= height) continue
      if (Math.abs(x - cx) + Math.abs(y - cy) <= r) {
        const i = (y * width + x) * 4
        buf[i] = 235
        buf[i + 1] = 235
        buf[i + 2] = 240
      }
    }
  }
  return buf
}

/* ------------------------------ CLI helpers -------------------------------- */

function run(cmd, args) {
  const res = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (res.status !== 0) return { ok: false, error: (res.stderr || res.stdout || '').slice(-600) }
  return { ok: true }
}

function probeFile(path) {
  const res = spawnSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', path], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
  if (res.status !== 0) return null
  try {
    return JSON.parse(res.stdout)
  } catch {
    return null
  }
}

/* ------------------------- Media fixtures (ffmpeg) ------------------------- */

const MEDIA_DIR = join(fixturesDir, 'media')

/** Dark-gray + faint grid: deterministic, no near-white pixels anywhere. */
const GRAY_SRC = (w, h, rate) => `color=c=0x282828:s=${w}x${h}:r=${rate}`
const GRID_VF = 'drawgrid=w=64:h=64:color=0x3a3a3a@0.9:t=2,format=yuv420p'

function generateMediaFixtures() {
  mkdirSync(MEDIA_DIR, { recursive: true })
  const manifest = { generator: 'ffmpeg', ffmpegVersion: null, files: {}, notes: [] }
  const version = run('ffmpeg', ['-version'])
  if (!version.ok) {
    manifest.generator = 'unavailable'
    manifest.notes.push('ffmpeg not available — media fixtures NOT generated; the e2e video workflow must skip visibly (never fake a pass).')
    writeFileSync(join(MEDIA_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2))
    console.warn('WARNING: ffmpeg unavailable — media fixtures skipped.')
    return manifest
  }
  manifest.ffmpegVersion = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8' }).stdout.split('\n')[0] ?? null

  // Every job: args WITHOUT the output path; the loop appends it.
  const jobs = [
    {
      name: 'clip-landscape.mp4',
      expect: { video: 'h264', audio: 'aac', width: 640, height: 360, duration: 4 },
      note: 'Primary workflow clip: MP4 H.264 + AAC, 4 s, 30 fps.',
      args: [
        '-f', 'lavfi', '-i', GRAY_SRC(640, 360, 30),
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
        '-t', '4', '-vf', GRID_VF,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
        '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart',
      ],
    },
    {
      name: 'clip-portrait.mp4',
      expect: { video: 'h264', audio: 'aac', width: 720, height: 1280, duration: 3 },
      note: 'Portrait MP4 (9:16), 3 s.',
      args: [
        '-f', 'lavfi', '-i', GRAY_SRC(720, 1280, 30),
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
        '-t', '3', '-vf', GRID_VF,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
        '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart',
      ],
    },
    {
      name: 'clip-vp9-opus.webm',
      expect: { video: 'vp9', audio: 'opus', width: 640, height: 360, duration: 4 },
      note: 'WebM VP9 + Opus, 4 s.',
      args: [
        '-f', 'lavfi', '-i', GRAY_SRC(640, 360, 30),
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
        '-t', '4', '-vf', GRID_VF,
        '-c:v', 'libvpx-vp9', '-crf', '40', '-b:v', '0', '-deadline', 'good', '-cpu-used', '8',
        '-c:a', 'libopus', '-b:a', '96k', '-shortest',
      ],
    },
    {
      name: 'hevc.mp4',
      expect: { video: 'hevc', width: 640, height: 360, duration: 2 },
      note: 'Unsupported-codec fixture: browsers here cannot decode HEVC; import must reject honestly.',
      args: [
        '-f', 'lavfi', '-i', GRAY_SRC(640, 360, 30),
        '-t', '2', '-vf', GRID_VF,
        '-c:v', 'libx265', '-preset', 'veryfast', '-crf', '28', '-movflags', '+faststart',
      ],
    },
    {
      name: 'tone.wav',
      expect: { audio: 'pcm_s16le', duration: 4 },
      audioOnly: true,
      args: ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '4', '-c:a', 'pcm_s16le'],
    },
    {
      name: 'tone.mp3',
      expect: { audio: 'mp3', duration: 4 },
      audioOnly: true,
      args: ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '4', '-c:a', 'libmp3lame', '-b:a', '128k'],
    },
  ]

  // VFR: concat 24 fps + 30 fps segments (genuinely variable frame timing).
  const scratch = []
  const seg1 = join(MEDIA_DIR, '.vfr-seg1.mp4')
  const seg2 = join(MEDIA_DIR, '.vfr-seg2.mp4')
  const listFile = join(MEDIA_DIR, '.vfr-list.txt')
  scratch.push(seg1, seg2, listFile)
  const r1 = run('ffmpeg', ['-y', '-f', 'lavfi', '-i', GRAY_SRC(640, 360, 24), '-t', '2', '-vf', GRID_VF, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', seg1])
  const r2 = run('ffmpeg', ['-y', '-f', 'lavfi', '-i', GRAY_SRC(640, 360, 30), '-t', '2', '-vf', GRID_VF, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', seg2])
  let vfrOk = false
  if (r1.ok && r2.ok) {
    writeFileSync(listFile, `file '${seg1.replace(/\\/g, '/')}'\nfile '${seg2.replace(/\\/g, '/')}'\n`)
    const cat = run('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', join(MEDIA_DIR, 'vfr.mp4')])
    vfrOk = cat.ok
    if (!cat.ok) manifest.notes.push(`vfr.mp4 concat failed: ${cat.error}`)
  } else manifest.notes.push('vfr segment generation failed.')
  if (vfrOk) {
    jobs.push({
      name: 'vfr.mp4',
      expect: { video: 'h264', width: 640, height: 360, vfr: true },
      note: 'Variable-frame-rate fixture: 2 s@24 + 2 s@30, stream copy (genuinely non-uniform frame timing).',
      pregenerated: true,
    })
  }

  for (const job of jobs) {
    const out = join(MEDIA_DIR, job.name)
    if (!job.pregenerated) {
      const res = run('ffmpeg', [...job.args, '-y', out])
      if (!res.ok) {
        manifest.notes.push(`${job.name}: ffmpeg failed — ${res.error}`)
        continue
      }
    }
    const info = probeFile(out)
    if (!info) {
      manifest.notes.push(`${job.name}: ffprobe failed`)
      continue
    }
    const streams = info.streams ?? []
    const v = streams.find((s) => s.codec_type === 'video') ?? null
    const a = streams.find((s) => s.codec_type === 'audio') ?? null
    const rotation = Number((v?.side_data_list ?? []).find((sd) => sd.rotation !== undefined)?.rotation ?? 0)
    manifest.files[job.name] = {
      path: `media/${job.name}`,
      bytes: statSync(out).size,
      video: v ? { codec: v.codec_name, width: v.width, height: v.height, duration: Number(v.duration), avgFps: v.avg_frame_rate, rotation } : null,
      audio: a ? { codec: a.codec_name, duration: Number(a.duration), channels: a.channels } : null,
      expect: job.expect,
      note: job.note ?? null,
    }
    console.log(`  media/${job.name} (${(statSync(out).size / 1024).toFixed(1)} KB)`)
  }

  // Corrupt + truncated + rotated derivatives of the landscape clip.
  const landscapePath = join(MEDIA_DIR, 'clip-landscape.mp4')
  if (existsSync(landscapePath)) {
    const landscape = readFileSync(landscapePath)
    const corrupt = Buffer.from(landscape)
    for (let i = 2048; i < Math.min(8192, corrupt.length); i++) corrupt[i] = 0x00
    writeFileSync(join(MEDIA_DIR, 'corrupt.mp4'), corrupt)
    manifest.files['corrupt.mp4'] = {
      path: 'media/corrupt.mp4', bytes: corrupt.length, video: null, audio: null,
      expect: { rejects: true },
      note: 'Valid container header, zeroed middle — must be rejected honestly, without crashing.',
    }
    const truncated = landscape.subarray(0, Math.floor(landscape.length * 0.45))
    writeFileSync(join(MEDIA_DIR, 'truncated.mp4'), truncated)
    manifest.files['truncated.mp4'] = {
      path: 'media/truncated.mp4', bytes: truncated.length, video: null, audio: null,
      expect: { rejects: true },
      note: 'First 45% of a valid MP4 — must be rejected honestly, without crashing.',
    }
    console.log('  media/corrupt.mp4 + media/truncated.mp4 (derivatives)')

    // Rotation via display matrix: `-display_rotation` (input option) + copy.
    const rot = run('ffmpeg', [
      '-y', '-display_rotation', '90', '-i', landscapePath,
      '-t', '2', '-an', '-c', 'copy', '-movflags', '+faststart',
      join(MEDIA_DIR, 'rotated.mp4'),
    ])
    if (rot.ok) {
      const info = probeFile(join(MEDIA_DIR, 'rotated.mp4'))
      const v = (info?.streams ?? []).find((s) => s.codec_type === 'video')
      const rotation = Number((v?.side_data_list ?? []).find((sd) => sd.rotation !== undefined)?.rotation ?? 0)
      if (v && rotation === 90) {
        manifest.files['rotated.mp4'] = {
          path: 'media/rotated.mp4',
          bytes: statSync(join(MEDIA_DIR, 'rotated.mp4')).size,
          video: { codec: v.codec_name, width: v.width, height: v.height, duration: Number(v.duration), avgFps: v.avg_frame_rate, rotation },
          audio: null,
          expect: { video: 'h264', rotation: 90 },
          note: 'Display-matrix rotation fixture (rotate=90): app must report 90° and swapped display dims (360x640).',
        }
        console.log('  media/rotated.mp4 (rotation side data verified: 90)')
      } else {
        rmSync(join(MEDIA_DIR, 'rotated.mp4'), { force: true })
        manifest.notes.push('rotated.mp4: display matrix missing after generation — fixture dropped (no fake rotation).')
      }
    } else manifest.notes.push(`rotated.mp4 failed: ${rot.error}`)
  }

  for (const p of scratch) rmSync(p, { force: true })
  writeFileSync(join(MEDIA_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2))
  console.log(`  media/manifest.json (${Object.keys(manifest.files).length} files described)`)
  return manifest
}

/* ---------------------- Malicious ZIP fixtures (D7) ----------------------- */
/**
 * Hand-crafted archives under tests/fixtures/zip-attack/, each targeting one
 * defense in hardened.ts. A tiny writer gives full control over the bytes
 * (method 0 stored, no data descriptors unless stated).
 */

function craftZipRecords(records) {
  // record: { name, data, method?, flags?, cdUncompressed?, cdCompressed?, localOffsetOverride?, zip64Extra? }
  const locals = []
  const cds = []
  let offset = 0
  for (const r of records) {
    const nameBuf = Buffer.from(r.name, 'utf8')
    const method = r.method ?? 0
    const flags = r.flags ?? 0
    const data = r.data ?? Buffer.alloc(0)
    const compSize = r.cdCompressed ?? data.length
    const uncompSize = r.cdUncompressed ?? data.length
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(flags, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(0x21, 12) // date
    local.writeUInt32LE(0, 14) // crc (not validated by extraction path)
    local.writeUInt32LE(compSize, 18)
    local.writeUInt32LE(uncompSize, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    locals.push(local, nameBuf, data)

    const extra = r.zip64Extra
      ? Buffer.from([0x01, 0x00, 0x10, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
      : Buffer.alloc(0)
    const cd = Buffer.alloc(46)
    cd.writeUInt32LE(0x02014b50, 0)
    cd.writeUInt16LE(20, 4)
    cd.writeUInt16LE(20, 6)
    cd.writeUInt16LE(flags, 8)
    cd.writeUInt16LE(method, 10)
    cd.writeUInt16LE(0x21, 14)
    cd.writeUInt32LE(0, 16) // crc
    cd.writeUInt32LE(compSize, 20)
    cd.writeUInt32LE(uncompSize, 24)
    cd.writeUInt16LE(nameBuf.length, 28)
    cd.writeUInt16LE(extra.length, 30)
    cd.writeUInt16LE(0, 32) // comment
    cd.writeUInt16LE(0, 34)
    cd.writeUInt16LE(0, 36)
    cd.writeUInt32LE((0o100644 << 16) >>> 0, 38)
    cd.writeUInt32LE(r.localOffsetOverride ?? offset, 42)
    cds.push(Buffer.concat([cd, nameBuf, extra]))
    offset += 30 + nameBuf.length + data.length
  }
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(records.length, 8)
  eocd.writeUInt16LE(records.length, 10)
  const cdStart = offset
  const cdBuf = Buffer.concat(cds)
  eocd.writeUInt32LE(cdBuf.length, 12)
  // cdStart recorded by the caller (assembleZip writes the EOCD offset)
  return { locals, cds: cdBuf, eocd, cdStart }
}

function assembleZip(parts) {
  const { locals, cds, eocd, cdStart } = parts
  eocd.writeUInt32LE(cdStart, 16)
  return Buffer.concat([...locals, cds, eocd])
}

function generateZipAttackFixtures() {
  const dir = join(fixturesDir, 'zip-attack')
  mkdirSync(dir, { recursive: true })
  const out = {}
  const write = (name, buf) => {
    writeFileSync(join(dir, name), buf)
    out[name] = buf.length
  }

  // 1. Path traversal entry name.
  write('zip-traversal.zip', assembleZip(craftZipRecords([{ name: '../evil.txt', data: Buffer.from('escape') }])))

  // 2. Duplicate entry names (two CD records with the same name).
  write(
    'zip-duplicate.zip',
    assembleZip(craftZipRecords([
      { name: 'a.txt', data: Buffer.from('first') },
      { name: 'a.txt', data: Buffer.from('second') },
    ])),
  )

  // 3. Data descriptor flag set (sizes unknowable) — documented unsupported.
  write('zip-descriptor.zip', assembleZip(craftZipRecords([{ name: 'd.txt', data: Buffer.from('x'), flags: 0x08 }])))

  // 4. ZIP64 extra field present.
  write('zip-zip64.zip', assembleZip(craftZipRecords([{ name: 'z.txt', data: Buffer.from('x'), zip64Extra: true }])))

  // 5. Lying sizes: stored entry, CD claims 1 MB uncompressed, 10 real bytes.
  write('zip-wrong-sizes.zip', assembleZip(craftZipRecords([{ name: 'lie.bin', data: Buffer.alloc(10, 7), cdUncompressed: 1024 * 1024, cdCompressed: 1024 * 1024 }])))

  // 6. Invalid local header offset (beyond the archive).
  write('zip-invalid-offset.zip', assembleZip(craftZipRecords([{ name: 'off.txt', data: Buffer.from('x'), localOffsetOverride: 100000 }])))

  // 7. Declared bomb ratio: CD claims 700 MB uncompressed on a 60 KB deflate payload.
  const smallDeflate = Buffer.concat([Buffer.from([0x78, 0x9c]), deflateRawSync(Buffer.alloc(64 * 1024, 0))])
  write(
    'zip-ratio-bomb.zip',
    assembleZip(craftZipRecords([
      { name: 'bomb.bin', data: smallDeflate, method: 8, cdUncompressed: 400 * 1024 * 1024, cdCompressed: smallDeflate.length },
    ])),
  )

  // 8. Truncated archive: first 60% of a valid two-entry zip.
  const valid = assembleZip(craftZipRecords([
    { name: 'one.txt', data: Buffer.from('one') },
    { name: 'two.txt', data: Buffer.from('two') },
  ]))
  write('zip-truncated.zip', valid.subarray(0, Math.floor(valid.length * 0.6)))

  // 9. Nested archive: a valid zip containing a valid inner zip as an opaque entry.
  const inner = assembleZip(craftZipRecords([{ name: 'inner.txt', data: Buffer.from('inner-data') }]))
  write('zip-nested.zip', assembleZip(craftZipRecords([{ name: 'nested/inner.zip', data: inner }])))

  // 10. Corrupt central directory: EOCD points at a bogus offset.
  const corruptCd = assembleZip(craftZipRecords([{ name: 'ok.txt', data: Buffer.from('ok') }]))
  corruptCd.writeUInt32LE(999999, corruptCd.length - 6) // EOCD cd offset field (22-16)
  write('zip-corrupt-cd.zip', corruptCd)

  return out
}

/* --------------------------------- Main ------------------------------------ */

async function main() {
  const files = []

  // 1. 640x360 gradient PNG
  const gradient = await encodePng(640, 360, makeGradientRgba(640, 360))
  writeFileSync(join(fixturesDir, 'gradient-640x360.png'), gradient)
  files.push(['gradient-640x360.png', gradient.length])

  // 2. 1920x1080 large PNG (performance path)
  const large = await encodePng(1920, 1080, makeGradientRgba(1920, 1080, 60))
  writeFileSync(join(fixturesDir, 'large-1920x1080.png'), large)
  files.push(['large-1920x1080.png', large.length])

  // 3. Watermarked image for Watermark Studio e2e
  const wm = await encodePng(800, 600, makeWatermarkedRgba(800, 600))
  writeFileSync(join(fixturesDir, 'watermarked-800x600.png'), wm)
  files.push(['watermarked-800x600.png', wm.length])

  // 2b. Large watermarked image for the worker-responsiveness e2e (12.6 MP).
  const wmLarge = await encodePng(4096, 3072, makeWatermarkedRgba(4096, 3072))
  writeFileSync(join(fixturesDir, 'watermarked-4096x3072.png'), wmLarge)
  files.push(['watermarked-4096x3072.png', wmLarge.length])

  // 3b. Decompression-bomb image (D5): valid PNG header declaring 30000×30000
  // (900 MP, far above the 40 MP limit) with no image data. Import must reject
  // it at the HEADER stage, before any decode/allocation.
  {
    const ihdrBomb = Buffer.alloc(13)
    ihdrBomb.writeUInt32BE(30000, 0)
    ihdrBomb.writeUInt32BE(30000, 4)
    ihdrBomb[8] = 8 // bit depth
    ihdrBomb[9] = 6 // RGBA
    const bombPng = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdrBomb),
      chunk('IEND', Buffer.alloc(0)),
    ])
    writeFileSync(join(fixturesDir, 'image-bomb.png'), bombPng)
    files.push(['image-bomb.png', bombPng.length])
  }

  // 4. Tiny corrupt file (import rejection path)
  writeFileSync(join(fixturesDir, 'corrupt.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]))
  files.push(['corrupt.png', 10])

  // 5. A file with an SVG extension (rejected for security)
  writeFileSync(join(fixturesDir, 'malicious.svg'), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))
  files.push(['malicious.svg', 76])

  // 6. ZIP bomb fixture (nested zip that expands hugely) — for hardened-zip unit tests
  const { zipSync } = await import('fflate')
  const zeros = new Uint8Array(20 * 1024 * 1024) // 20 MB of zeros compresses to ~20 KB
  const zipped = zipSync({ 'bomb.bin': zeros })
  writeFileSync(join(fixturesDir, 'zip-bomb.zip'), Buffer.from(zipped))
  files.push(['zip-bomb.zip', zipped.length])

  // 7. Valid project bundle (round-trip test)
  const manifestDoc = {
    app: 'forgestudio',
    manifestVersion: 1,
    project: {
      schemaVersion: 1,
      id: 'fixture-project-0001',
      name: 'Fixture Project',
      kind: 'image',
      createdAt: 1733000000000,
      updatedAt: 1733000000000,
      assets: [],
      brand: { colors: ['#2E3A2F', '#C96F4F', '#F8F6EE'] },
      imageDoc: {
        baseAssetId: 'none',
        transform: { crop: null, rotate: 0, flipH: false, flipV: false, resize: null },
        adjustments: { brightness: 0, contrast: 0, saturation: 0, exposure: 0, temperature: 0, tint: 0, hue: 0, sharpen: 0, blur: 0, grayscale: 0, sepia: 0, invert: 0 },
        layers: [],
      },
    },
    mediaFiles: {},
  }
  const bundle = zipSync({ 'project.json': Buffer.from(JSON.stringify(manifestDoc, null, 2)) })
  writeFileSync(join(fixturesDir, 'project-bundle.forgestudio.zip'), Buffer.from(bundle))
  files.push(['project-bundle.forgestudio.zip', bundle.length])

  console.log(`Fixtures written to ${join(fixturesDir)}:`)
  for (const [name, size] of files) console.log(`  ${name} (${(size / 1024).toFixed(1)} KB)`)

  // 7b. Malicious ZIP attack fixtures (D7).
  const zipAttacks = generateZipAttackFixtures()
  console.log(`  zip-attack/ (${Object.keys(zipAttacks).length} crafted archives)`)

  // 8. Media fixtures (ffmpeg).
  console.log('Media fixtures:')
  generateMediaFixtures()

  if (existsSync(fixturesDir)) console.log('Fixture generation complete.')
}

main().catch((err) => {
  console.error('Fixture generation failed:', err)
  process.exit(1)
})
