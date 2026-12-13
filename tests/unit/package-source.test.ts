// @vitest-environment node
/**
 * Packaging tests — the release archive must be a REAL, independently
 * extractable ZIP. This suite would have caught the 1.0.0 defect (headers
 * declared DEFLATE while contents were stored uncompressed).
 *
 * Verification is deliberately independent of the packager's own code:
 *  - Info-ZIP `unzip -t` (C implementation)
 *  - Python `zipfile` (independent implementation): testzip() re-inflates
 *    every entry and checks CRC-32, then full extraction + SHA-256
 *  - Node only orchestrates and compares
 *
 * If python3 or unzip are unavailable (e.g. a bare Windows dev box), the
 * dependent checks SKIP with a visible reason — they are never faked.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, lstatSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const sha256 = (buf: Buffer) => createHash('sha256').update(buf).digest('hex')

/* Independent re-implementation of the intended contents (drift detector):
 * if the packager's walk and this walk disagree, the archive is wrong. */
const EXCLUDE_DIRS = new Set([
  'node_modules', 'dist', 'dist-extension', 'dist-cli', 'dist-mcp', '.git', 'playwright-report', 'test-results',
  '.tmp', 'coverage', '.vite', '.cache', '.tmp-packager-test', '.vercel', '.planning', 'artifacts', 'graft',
])
const EXCLUDE_FILES = new Set(['.DS_Store', 'Thumbs.db', 'tsconfig.tsbuildinfo', '.env', '.env.local', '.ignore'])
const EXCLUDE_PREFIXES = ['tests/fixtures/']

function isExcludedFile(name: string): boolean {
  if (EXCLUDE_FILES.has(name)) return true
  if (name.startsWith('.env.')) return true
  if (name.endsWith('.zip') || name.endsWith('.zip.sha256') || name.endsWith('.zip.manifest.json')) return true
  return false
}

function* intendedFiles(dir: string, base = ''): Generator<{ rel: string; abs: string }> {
  for (const name of readdirSync(dir)) {
    if (EXCLUDE_DIRS.has(name) || isExcludedFile(name)) continue
    const abs = join(dir, name)
    const rel = base ? `${base}/${name}` : name
    if (EXCLUDE_PREFIXES.some((p) => rel.startsWith(p))) continue
    const st = lstatSync(abs)
    if (st.isSymbolicLink()) continue
    if (st.isDirectory()) yield* intendedFiles(abs, rel)
    else if (st.isFile()) yield { rel, abs }
  }
}

const PY_VERIFY = `
import hashlib, json, os, sys, zipfile
zip_path, extract_dir = sys.argv[1], sys.argv[2]
zf = zipfile.ZipFile(zip_path)
bad = zf.testzip()  # inflates EVERY entry and verifies CRC-32
assert bad is None, f"CRC failure in entry: {bad}"
infos = zf.infolist()
entries = {}
for info in infos:
    info.filename.encode("utf-8")  # must be representable
    zf.extract(info, extract_dir)
for info in infos:
    data = open(os.path.join(extract_dir, info.filename), "rb").read()
    entries[info.filename] = {
        "sha256": hashlib.sha256(data).hexdigest(),
        "fileSize": info.file_size,
        "compressSize": info.compress_size,
        "method": info.compress_type,
        "headerOffset": info.header_offset,
        "crc": info.CRC,
        "dateTime": list(info.date_time),
    }
print(json.dumps({"entries": entries, "count": len(infos)}))
`

const PY_BIN =
  ['python3', 'python', 'py'].find((cmd) => {
    const res = spawnSync(cmd, ['-c', 'print(1)'], { encoding: 'utf8', stdio: 'pipe' })
    return res.status === 0 && res.stdout.trim() === '1'
  }) ?? null
const UNZIP_BIN =
  ['unzip', 'C:\\Program Files\\Git\\usr\\bin\\unzip.exe'].find(
    (cmd) => spawnSync(cmd, ['-v'], { stdio: 'pipe' }).status === 0,
  ) ?? null
const HAS_PY = PY_BIN !== null
const HAS_UNZIP = UNZIP_BIN !== null

interface Manifest {
  archive: string
  sha256: string
  fileCount: number
  files: { name: string; sha256: string; bytes: number }[]
}

let tmpDir = ''
let zipPath = ''
let sidecarPath = ''
let manifest: Manifest
let pyEntries: Record<string, { sha256: string; fileSize: number; compressSize: number; method: number; headerOffset: number; crc: number; dateTime: number[] }> = {}
let pyCount = 0
let unzipOutput = ''

beforeAll(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'fspkg-'))
  // 1. Generate the archive with the real packager.
  execFileSync('node', [join(root, 'scripts', 'package-source.js'), tmpDir], { cwd: root, stdio: 'pipe' })
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  zipPath = join(tmpDir, `ForgeStudio-${pkg.version}-Source.zip`)
  sidecarPath = join(tmpDir, `ForgeStudio-${pkg.version}-Source.zip.sha256`)
  expect(existsSync(zipPath), 'packaged archive exists').toBe(true)
  manifest = JSON.parse(readFileSync(join(tmpDir, `ForgeStudio-${pkg.version}-Source.zip.manifest.json`), 'utf8'))

  if (UNZIP_BIN) {
    const unzipRes = spawnSync(UNZIP_BIN, ['-t', zipPath], { encoding: 'utf8' })
    expect(unzipRes.status, `unzip -t failed:\n${unzipRes.stderr ?? ''}`).toBe(0)
    unzipOutput = unzipRes.stdout
    expect(unzipOutput).toContain('No errors detected')
  }
  if (PY_BIN) {
    const extractDir = join(tmpDir, 'extracted')
    const pyRes = spawnSync(PY_BIN, ['-c', PY_VERIFY, zipPath, extractDir], { encoding: 'utf8' })
    expect(pyRes.status, `python verifier failed:\n${pyRes.stderr ?? ''}`).toBe(0)
    const parsed = JSON.parse(pyRes.stdout.trim()) as { entries: typeof pyEntries; count: number }
    pyEntries = parsed.entries
    pyCount = parsed.count
  }
}, 120_000)

afterAll(() => {
  if (tmpDir) rmSync(tmpDir, { recursive: true, force: true })
})

describe('source archive (node-verifiable)', () => {
  it('has a SHA-256 sidecar matching the real archive', () => {
    const sidecar = readFileSync(sidecarPath, 'utf8')
    expect(sidecar.trim()).toBe(`${sha256(readFileSync(zipPath))}  ${manifest.archive}`)
    expect(manifest.sha256).toBe(sha256(readFileSync(zipPath)))
  })

  it('matches the intended file set exactly (no missing, no unexpected)', () => {
    const intended = new Map<string, string>()
    for (const f of intendedFiles(root)) intended.set(f.rel, sha256(readFileSync(f.abs)))
    const archived = new Map(manifest.files.map((f) => [f.name, f.sha256]))
    const missing = [...intended.keys()].filter((n) => !archived.has(n))
    const unexpected = [...archived.keys()].filter((n) => !intended.has(n))
    expect(missing, 'files missing from archive').toEqual([])
    expect(unexpected, 'unexpected files in archive').toEqual([])
    // Byte-identical contents vs the working tree.
    for (const [name, digest] of intended) expect(archived.get(name)).toBe(digest)
  })

  it('includes favicon-32.png (1.0.0 regression: referenced asset was dropped)', () => {
    expect(manifest.files.some((f) => f.name === 'public/icons/favicon-32.png')).toBe(true)
    const html = readFileSync(join(root, 'index.html'), 'utf8')
    const mf = readFileSync(join(root, 'public', 'manifest.webmanifest'), 'utf8')
    expect(html).toContain('/icons/favicon-32.png')
    expect(mf).toContain('favicon-32.png')
  })
})

describe.skipIf(!HAS_PY)('source archive (python zipfile, independent)', () => {
  it('contains real DEFLATE: every entry inflates with matching CRC (testzip)', () => {
    // testzip() ran in beforeAll and would have thrown on any CRC mismatch.
    const files = Object.values(pyEntries)
    expect(files.length).toBe(pyCount)
    expect(pyCount).toBe(manifest.fileCount)
    for (const e of files) expect(e.method).toBe(8) // DEFLATE, consistent everywhere
    // Real compression for at least 60% of entries (text-heavy source tree).
    const compressed = files.filter((e) => e.compressSize < e.fileSize)
    expect(compressed.length / files.length).toBeGreaterThan(0.6)
  })

  it('extracts byte-identical files through an independent implementation', () => {
    // No duplicate entry names (duplicates would collapse the record map).
    const names = Object.keys(pyEntries)
    expect(new Set(names).size).toBe(names.length)
    for (const f of manifest.files) {
      const py = pyEntries[f.name]
      expect(py, `entry extracted: ${f.name}`).toBeDefined()
      expect(py.sha256).toBe(f.sha256)
      expect(py.fileSize).toBe(f.bytes)
    }
  })

  it('has valid offsets and EOCD bookkeeping', () => {
    const entries = Object.values(pyEntries).sort((a, b) => a.headerOffset - b.headerOffset)
    let prev = -1
    const zipBytes = statSync(zipPath).size
    for (const e of entries) {
      expect(e.headerOffset).toBeGreaterThan(prev)
      expect(e.headerOffset).toBeLessThan(zipBytes)
      expect(e.dateTime[0]).toBeGreaterThanOrEqual(1980)
      expect(e.dateTime[0]).toBeLessThan(2100)
      prev = e.headerOffset
    }
    expect(pyEntries['package.json']!.dateTime[0]).toBeGreaterThanOrEqual(2025)
    expect(pyEntries['package.json']!.dateTime[0]).toBeLessThan(2100)
  })
})

describe.skipIf(!HAS_UNZIP)('source archive (Info-ZIP unzip, independent)', () => {
  it('passes unzip -t with exactly the manifest number of tested entries', () => {
    const tested = unzipOutput.match(/testing:/g)?.length ?? 0
    expect(tested).toBe(manifest.fileCount)
  })
})
