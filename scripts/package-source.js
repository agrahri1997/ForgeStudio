#!/usr/bin/env node
/**
 * ForgeStudio — source packaging for delivery.
 *
 * Builds ForgeStudio-<version>-Source.zip: complete source, lockfile, configs,
 * brand assets, tests, docs, licenses. Excludes node_modules, dist, caches,
 * test artifacts and anything transient.
 *
 * The writer emits REAL DEFLATE (method 8) streams with correct compressed
 * sizes, uncompressed sizes, CRC-32 values and offsets — verified by
 * tests/unit/package-source.test.ts through independent implementations
 * (Python zipfile, Info-ZIP unzip) plus a SHA-256 round-trip.
 *
 * Notes on format choices:
 * - No directory entries: implicit directories are valid ZIP and are created
 *   by every mainstream extractor (unzip, Explorer, Archive Utility, zipfile).
 * - No data descriptors: sizes are known before writing, so flag 0x08 is
 *   never set and readers can trust the local headers.
 * - ZIP64 is not emitted (total < 4 GB); readers must handle our 32-bit
 *   offsets. Tests assert these invariants.
 * - UTF-8 flag (0x800) is set only for non-ASCII names; all current names
 *   are ASCII, but the path is ready for i18n.
 *
 * Usage: node scripts/package-source.js [outDir]
 */
import {
  createWriteStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { deflateRawSync } from 'node:zlib'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const outDir = process.argv[2] ?? join(root, '..', 'download')
mkdirSync(outDir, { recursive: true })

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const zipName = `ForgeStudio-${pkg.version}-Source.zip`
const zipPath = join(outDir, zipName)

/* ------------------------------- Exclusions ------------------------------- */

const EXCLUDE_DIRS = new Set([
  'node_modules', 'dist', 'dist-extension', 'dist-cli', 'dist-mcp', '.git', 'playwright-report', 'test-results',
  '.tmp', '.tmp-packager-test', '.vercel', '.planning', 'coverage', '.vite', '.cache', 'artifacts', 'graft',
])
const EXCLUDE_FILES = new Set([
  '.DS_Store', 'Thumbs.db', 'tsconfig.tsbuildinfo', '.env', '.env.local', 'node_modules', '.ignore',
])
// Generated test artifacts are rebuilt by `npm run fixtures` — never shipped.
// (favicon-32.png is NOT excluded: it is a real referenced brand asset.)
const EXCLUDE_PREFIXES = ['tests/fixtures/']

function isExcludedFile(name) {
  if (EXCLUDE_FILES.has(name)) return true
  if (name.startsWith('.env.')) return true
  if (name.endsWith('.zip') || name.endsWith('.zip.sha256') || name.endsWith('.zip.manifest.json')) return true
  return false
}

function* walk(dir, base = '') {
  for (const name of readdirSync(dir)) {
    if (EXCLUDE_DIRS.has(name) || isExcludedFile(name)) continue
    const abs = join(dir, name)
    const rel = base ? `${base}/${name}` : name
    if (EXCLUDE_PREFIXES.some((p) => rel.startsWith(p))) continue
    const st = lstatSync(abs) // lstat: never follow or archive symlinks
    if (st.isSymbolicLink()) continue
    if (st.isDirectory()) yield* walk(abs, rel)
    else if (st.isFile()) {
      const mtimeEnv = process.env.SOURCE_DATE_EPOCH ? Number(process.env.SOURCE_DATE_EPOCH) : NaN
      const mtime = Number.isFinite(mtimeEnv) ? Math.floor(mtimeEnv) : Math.floor(st.mtimeMs / 1000)
      yield { abs, rel, size: st.size, mtime }
    }
  }
}

/* ------------------------------ CRC-32 / DOS ------------------------------- */

function crc32(buf) {
  let t = crc32.table
  if (!t) {
    t = crc32.table = new Int32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      t[n] = c
    }
  }
  let crc = -1
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ t[(crc ^ buf[i]) & 0xff]
  return (crc ^ -1) >>> 0
}

/** DOS time from a unix timestamp (seconds), clamped to the DOS range. */
function dosDateTime(unixSeconds) {
  const clampYear = (y) => Math.min(2107, Math.max(1980, y))
  const d = new Date(unixSeconds * 1000)
  const year = clampYear(d.getUTCFullYear())
  const month = Math.min(12, Math.max(1, d.getUTCMonth() + 1))
  const day = Math.min(31, Math.max(1, d.getUTCDate()))
  const hours = Math.min(23, d.getUTCHours())
  const minutes = Math.min(59, d.getUTCMinutes())
  const seconds = Math.min(29, Math.floor(d.getUTCSeconds() / 2))
  const date = ((year - 1980) << 9) | (month << 5) | day
  const time = (hours << 11) | (minutes << 5) | seconds
  return { date, time }
}

/* ------------------------------- ZIP writing ------------------------------- */

const LOCAL_HEADER = 30
const CENTRAL_HEADER = 46

async function buildArchive(files, outPath) {
  const out = createWriteStream(outPath)
  const central = []
  let offset = 0
  const manifest = []
  const write = (buf) => out.write(buf)

  for (const f of files) {
    const data = readFileSync(f.abs)
    const nameBuf = Buffer.from(f.rel, 'utf8')
    const crc = crc32(data)
    // REAL deflate: the contents are compressed and both sizes are honest.
    const deflated = deflateRawSync(data, { level: 6 })
    const needsUtf8Flag = /[^\x00-\x7F]/.test(f.rel)
    const { date, time } = dosDateTime(f.mtime)

    const local = Buffer.alloc(LOCAL_HEADER)
    local.writeUInt32LE(0x04034b50, 0) // local file header signature
    local.writeUInt16LE(20, 4) // version needed: 2.0 (deflate)
    local.writeUInt16LE(needsUtf8Flag ? 0x800 : 0, 6) // flags (no descriptor)
    local.writeUInt16LE(8, 8) // method: DEFLATE (contents really are)
    local.writeUInt16LE(time, 10)
    local.writeUInt16LE(date, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(deflated.length, 18) // compressed size
    local.writeUInt32LE(data.length, 22) // uncompressed size
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28) // extra: none
    write(local)
    write(nameBuf)
    write(deflated)

    const cd = Buffer.alloc(CENTRAL_HEADER)
    cd.writeUInt32LE(0x02014b50, 0) // central directory signature
    cd.writeUInt16LE((3 << 8) | 20, 4) // version made by: Unix host, spec 2.0
    cd.writeUInt16LE(20, 6) // version needed: 2.0
    cd.writeUInt16LE(needsUtf8Flag ? 0x800 : 0, 8)
    cd.writeUInt16LE(8, 10) // method: DEFLATE
    cd.writeUInt16LE(time, 12)
    cd.writeUInt16LE(date, 14)
    cd.writeUInt32LE(crc, 16)
    cd.writeUInt32LE(deflated.length, 20)
    cd.writeUInt32LE(data.length, 24)
    cd.writeUInt16LE(nameBuf.length, 28)
    cd.writeUInt16LE(0, 30) // extra
    cd.writeUInt16LE(0, 32) // comment
    cd.writeUInt16LE(0, 34) // disk number start
    cd.writeUInt16LE(0, 36) // internal attrs
    cd.writeUInt32LE(((0o100644 << 16) | 0) >>> 0, 38) // external attrs: rw-r--r-- (unsigned)
    cd.writeUInt32LE(offset, 42) // local header offset
    central.push(Buffer.concat([cd, nameBuf]))

    manifest.push({ name: f.rel, sha256: createHash('sha256').update(data).digest('hex'), bytes: data.length })
    offset += LOCAL_HEADER + nameBuf.length + deflated.length
  }

  const cdBuf = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0) // EOCD signature
  end.writeUInt16LE(0, 4) // disk number
  end.writeUInt16LE(0, 6) // disk with CD
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(cdBuf.length, 12)
  end.writeUInt32LE(offset, 16) // CD offset == total payload size
  end.writeUInt16LE(0, 20) // comment length
  write(cdBuf)
  write(end)
  out.end()
  await once(out, 'finish')
  return manifest
}

/* --------------------------------- Run ------------------------------------ */

const files = [...walk(root)]
files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))

if (files.length === 0) throw new Error('No files found to package — aborting.')
// ZIP64 is not written; refuse loudly rather than wrap 32-bit fields.
const totalRaw = files.reduce((acc, f) => acc + f.size, 0)
if (totalRaw > 0xFF_FFFF_FF) throw new Error('Source tree exceeds the 4 GB non-ZIP64 limit — refusing to write a corrupt archive.')
for (const f of files) {
  if (f.size > 0xFF_FFFF_FF) throw new Error(`File too large for non-ZIP64 archive: ${f.rel}`)
  if (f.rel.length > 0xFFFF) throw new Error(`Entry name too long: ${f.rel}`)
}

const manifest = await buildArchive(files, zipPath)

const sha = createHash('sha256').update(readFileSync(zipPath)).digest('hex')
const manifestPath = join(outDir, `${zipName}.manifest.json`)
const manifestDoc = {
  archive: zipName,
  sha256: sha,
  fileCount: files.length,
  totalBytes: files.reduce((acc, f) => acc + f.size, 0),
  files: manifest,
}
const { writeFileSync: writeJson } = await import('node:fs')
writeJson(manifestPath, JSON.stringify(manifestDoc, null, 2) + '\n')
writeJson(join(outDir, `${zipName}.sha256`), `${sha}  ${zipName}\n`)

console.log(`Packaged ${files.length} files -> ${zipPath}`)
console.log(`Size: ${(statSync(zipPath).size / 1024).toFixed(1)} KB (real DEFLATE)`)
console.log(`SHA-256: ${sha}`)
console.log(`Manifest: ${manifestPath}`)
console.log('\nContents (top level):')
const filesByTop = new Map(files.map((f) => [f.rel, f]))
const topHasChildren = new Set(files.filter((f) => f.rel.includes('/')).map((f) => f.rel.split('/')[0]))
for (const t of [...new Set(files.map((f) => f.rel.split('/')[0]))].sort()) {
  const kind = topHasChildren.has(t) ? 'dir' : filesByTop.has(t) ? 'file' : 'mixed'
  console.log(`  ${t} (${kind})`)
}
