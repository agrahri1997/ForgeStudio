/**
 * Hardened ZIP handling (D7 rewrite).
 *
 * Threat model (see docs/review/TECHNICAL_RISK_REGISTER.md):
 * - Zip bombs: entries that inflate to huge sizes. DEFENSE: per-entry
 *   streaming inflate with ACTUAL decompressed-byte counting and abort —
 *   lying central-directory sizes no longer matter.
 * - Path traversal ('../', absolute, NUL) — rejected by name.
 * - Duplicate entry names — rejected (no silent overwrites).
 * - Data-descriptor entries (flag 0x08) — REJECTED with an explicit message:
 *   their sizes are unknowable up front; documented as unsupported.
 * - ZIP64 — REJECTED with an explicit message (documented): our spans are far
 *   below 4 GB and misparsed ZIP64 extra fields would silently corrupt reads.
 * - Invalid local offsets / local-vs-central inconsistency — rejected.
 *
 * Supported format (documented): PK-ZIP with entries of method 0 (stored) or
 * 8 (raw DEFLATE), known sizes in the central directory (no data
 * descriptors), no ZIP64, no encryption, ASCII or UTF-8 names.
 */
import { Inflate, zipSync, strToU8 } from 'fflate'

export interface ZipLimits {
  /** Maximum number of entries allowed. */
  maxEntries: number
  /** Maximum uncompressed size of a single entry (declared AND actual). */
  maxEntryBytes: number
  /** Maximum total uncompressed size of all entries (declared AND actual). */
  maxTotalBytes: number
  /** Maximum compression ratio (uncompressed/compressed) per entry. */
  maxRatio: number
}

export const DEFAULT_ZIP_LIMITS: ZipLimits = {
  maxEntries: 500,
  maxEntryBytes: 512 * 1024 * 1024,
  maxTotalBytes: 1024 * 1024 * 1024,
  maxRatio: 200,
}

/** Project bundles: bounded, honest limits for import. */
export const PROJECT_ZIP_LIMITS: ZipLimits = {
  maxEntries: 200,
  maxEntryBytes: 512 * 1024 * 1024,
  maxTotalBytes: 1024 * 1024 * 1024,
  maxRatio: 200,
}

export class ZipLimitError extends Error {
  constructor(
    message: string,
    readonly entry?: string,
  ) {
    super(message)
    this.name = 'ZipLimitError'
  }
}

export interface ZipEntry {
  name: string
  data: Uint8Array
}

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/** Sanitize an entry file name: reject traversal, backslashes, control chars, prototype keys. */
export function safeEntryName(name: string): string | null {
  if (!name || name.length > 512) return null
  for (let i = 0; i < name.length; i++) {
    const code = name.charCodeAt(i)
    if (code < 0x20 || code === 0x7f || code === 0x5c) return null
  }
  if (name.startsWith('/') || /^[a-zA-Z]:/.test(name)) return null
  const isDir = name.endsWith('/')
  const parts = name.split('/')
  const clean: string[] = []
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!
    if (p === '..') return null
    if (p === '') {
      if (isDir && i === parts.length - 1 && clean.length > 0) continue
      return null
    }
    if (p === '.') continue
    if (UNSAFE_KEYS.has(p)) return null
    clean.push(p)
  }
  if (clean.length === 0) return null
  return isDir ? `${clean.join('/')}/` : clean.join('/')
}

/* ------------------------------ CD parsing --------------------------------- */

interface CdEntry {
  name: string
  method: number
  flags: number
  compressedSize: number
  uncompressedSize: number
  localOffset: number
  crc: number
}

function findEocd(data: Uint8Array): number {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const minPos = Math.max(0, data.byteLength - 66_000)
  for (let i = data.byteLength - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) return i
  }
  return -1
}

function hasZip64Extra(view: DataView, extraStart: number, extraLen: number): boolean {
  let p = extraStart
  const end = extraStart + extraLen
  while (p + 4 <= end) {
    const id = view.getUint16(p, true)
    const size = view.getUint16(p + 2, true)
    if (id === 0x0001) return true
    p += 4 + size
  }
  return false
}

function parseCentralDirectory(data: Uint8Array): { entries: CdEntry[]; eocdCount: number } {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const eocd = findEocd(data)
  if (eocd < 0) return { entries: [], eocdCount: -1 }
  const commentLen = view.getUint16(eocd + 20, true)
  if (eocd + 22 + commentLen !== data.byteLength) {
    throw new ZipLimitError('Corrupt End Of Central Directory length or trailing bytes')
  }
  const cdCount = view.getUint16(eocd + 10, true)
  const cdSize = view.getUint32(eocd + 12, true)
  let pos = view.getUint32(eocd + 16, true)
  if (cdCount === 0xffff || cdSize === 0xffffffff || pos === 0xffffffff) {
    throw new ZipLimitError('ZIP64 archives are not supported (documented limit).')
  }
  if (pos + cdSize > eocd) {
    throw new ZipLimitError('Central Directory extends past End Of Central Directory record (corrupt offset)')
  }
  const entries: CdEntry[] = []
  const decoder = new TextDecoder('utf-8')
  for (let i = 0; i < cdCount && pos + 46 <= data.byteLength; i++) {
    if (view.getUint32(pos, true) !== 0x02014b50) break
    const flags = view.getUint16(pos + 8, true)
    const method = view.getUint16(pos + 10, true)
    const crc = view.getUint32(pos + 16, true)
    const compressedSize = view.getUint32(pos + 20, true)
    const uncompressedSize = view.getUint32(pos + 24, true)
    const nameLen = view.getUint16(pos + 28, true)
    const extraLen = view.getUint16(pos + 30, true)
    const entryCommentLen = view.getUint16(pos + 32, true)
    const localOffset = view.getUint32(pos + 42, true)
    const nameBytes = data.subarray(pos + 46, pos + 46 + nameLen)
    const name = decoder.decode(nameBytes)
    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localOffset === 0xffffffff ||
      hasZip64Extra(view, pos + 46 + nameLen, extraLen)
    ) {
      throw new ZipLimitError('ZIP64 archives are not supported (documented limit).', name)
    }
    entries.push({ name, method, flags, compressedSize, uncompressedSize, localOffset, crc })
    pos += 46 + nameLen + extraLen + entryCommentLen
  }
  if (entries.length !== cdCount) {
    throw new ZipLimitError('Central Directory entry count mismatch (corrupt or truncated archive)')
  }
  return { entries, eocdCount: cdCount }
}

/* --------------------------- Per-entry extraction --------------------------- */

const SPAN_SLICE = 256 * 1024 // feed the inflater in bounded slices

function extractStored(data: Uint8Array, start: number, end: number, limit: number, name: string): Uint8Array {
  const len = end - start
  if (len > limit) throw new ZipLimitError(`Entry "${name}" is ${len} bytes; per-entry limit is ${limit}`, name)
  return data.slice(start, end)
}

function extractDeflated(data: Uint8Array, start: number, end: number, limit: number, name: string): Uint8Array {
  // Streaming inflate with ACTUAL byte counting: aborts the moment the entry
  // exceeds its limit, no matter what the headers claimed.
  const infl = new Inflate()
  const chunks: Uint8Array[] = []
  let produced = 0
  let oversize = false
  let streamError: string | null = null
  infl.ondata = (chunk: Uint8Array, _final: boolean) => {
    produced += chunk.length
    chunks.push(chunk)
    if (produced > limit) {
      oversize = true
      throw new Error('oversize') // thrown inside fflate's push; caught by our feeder
    }
  }
  try {
    let p = start
    while (p < end && !oversize) {
      const sliceEnd = Math.min(p + SPAN_SLICE, end)
      const slice = data.subarray(p, sliceEnd)
      const last = sliceEnd === end
      infl.push(slice, last)
      p = sliceEnd
    }
  } catch (err) {
    if (oversize) {
      throw new ZipLimitError(`Entry "${name}" inflated beyond the ${limit}-byte per-entry limit (actual byte counting)`, name)
    }
    streamError = err instanceof Error ? err.message : 'invalid deflate stream'
  }
  if (streamError) throw new ZipLimitError(`Entry "${name}" failed to inflate: ${streamError}`, name)
  if (oversize) {
    throw new ZipLimitError(`Entry "${name}" inflated beyond the ${limit}-byte per-entry limit`, name)
  }
  const out = new Uint8Array(produced)
  let off = 0
  for (const c of chunks) {
    out.set(c, off)
    off += c.length
  }
  return out
}

/* ------------------------------ Public extract ------------------------------ */

/**
 * Extract a ZIP with strict limits. All sizes are enforced on ACTUAL bytes
 * during extraction, in addition to declared sizes up front.
 */
export async function extractZipLimited(
  data: Uint8Array,
  limits: ZipLimits = DEFAULT_ZIP_LIMITS,
): Promise<ZipEntry[]> {
  if (data.byteLength === 0) throw new ZipLimitError('ZIP archive is empty')

  const { entries: declared, eocdCount } = parseCentralDirectory(data)
  if (eocdCount < 0) throw new ZipLimitError('No End Of Central Directory record found (corrupt or truncated archive)')
  if (declared.length === 0) throw new ZipLimitError('No valid ZIP entries found (missing or corrupt central directory)')
  if (declared.length > limits.maxEntries) {
    throw new ZipLimitError(`Archive has ${declared.length} entries; limit is ${limits.maxEntries}`)
  }

  const seenNames = new Set<string>()
  let totalDeclared = 0
  let totalExtracted = 0
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const outEntries: ZipEntry[] = []
  const decoder = new TextDecoder('utf-8')

  for (const e of declared) {
    const name = safeEntryName(e.name)
    if (name === null) throw new ZipLimitError(`Unsafe entry name rejected: "${e.name}"`, e.name)
    if (seenNames.has(name)) throw new ZipLimitError(`Duplicate entry name rejected: "${name}"`, name)
    seenNames.add(name)
    if (e.flags & 0x41) {
      throw new ZipLimitError(`Entry "${name}" is encrypted — encrypted archives are not supported`, name)
    }
    if (e.flags & 0x08) {
      throw new ZipLimitError(`Entry "${name}" uses a data descriptor (sizes unknown up front) — not supported (documented limit)`, name)
    }
    if (e.method !== 0 && e.method !== 8) {
      throw new ZipLimitError(`Entry "${name}" uses unsupported compression method ${e.method} (supported: 0 stored, 8 deflate)`, name)
    }
    if (e.uncompressedSize > limits.maxEntryBytes) {
      throw new ZipLimitError(`Entry "${name}" declares ${e.uncompressedSize} bytes; per-entry limit is ${limits.maxEntryBytes}`, name)
    }
    if (e.compressedSize > 0) {
      const ratio = e.uncompressedSize / e.compressedSize
      if (ratio > limits.maxRatio) {
        throw new ZipLimitError(`Entry "${name}" has compression ratio ${ratio.toFixed(0)}:1; limit is ${limits.maxRatio}:1 (possible zip bomb)`, name)
      }
    }
    totalDeclared += e.uncompressedSize
    if (totalDeclared > limits.maxTotalBytes) {
      throw new ZipLimitError('Archive total uncompressed size exceeds the limit')
    }

    // Validate the local header and derive the data span.
    if (e.localOffset + 30 > data.byteLength) {
      throw new ZipLimitError(`Entry "${name}" has an invalid local header offset`, name)
    }
    if (view.getUint32(e.localOffset, true) !== 0x04034b50) {
      throw new ZipLimitError(`Entry "${name}" local header signature mismatch (corrupt archive)`, name)
    }
    const lNameLen = view.getUint16(e.localOffset + 26, true)
    const lExtraLen = view.getUint16(e.localOffset + 28, true)
    const lFlags = view.getUint16(e.localOffset + 6, true)
    const lMethod = view.getUint16(e.localOffset + 8, true)
    if (lMethod !== e.method || (lFlags & 0x08) !== (e.flags & 0x08)) {
      throw new ZipLimitError(`Entry "${name}" local/central metadata mismatch`, name)
    }
    const lName = decoder.decode(data.subarray(e.localOffset + 30, e.localOffset + 30 + lNameLen))
    if (lName !== e.name) {
      throw new ZipLimitError(`Entry "${name}" local/central name mismatch ("${lName}")`, name)
    }
    const dataStart = e.localOffset + 30 + lNameLen + lExtraLen
    const dataEnd = dataStart + e.compressedSize
    if (dataEnd > data.byteLength) {
      throw new ZipLimitError(`Entry "${name}" data span exceeds the archive size (lying sizes / truncated)`, name)
    }

    // Extract with actual-byte enforcement bounded by BOTH per-entry cap and remaining archive total.
    const entryBudget = Math.min(limits.maxEntryBytes, Math.max(0, limits.maxTotalBytes - totalExtracted))
    const content =
      e.method === 0
        ? extractStored(data, dataStart, dataEnd, entryBudget, name)
        : extractDeflated(data, dataStart, dataEnd, entryBudget, name)

    // Actual-vs-declared consistency (stored entries must match exactly).
    if (content.length !== e.uncompressedSize) {
      throw new ZipLimitError(`Entry "${name}" declared ${e.uncompressedSize} bytes but produced ${content.length} (lying sizes rejected)`, name)
    }
    if (e.compressedSize > 0) {
      const actualRatio = content.length / e.compressedSize
      if (actualRatio > limits.maxRatio) {
        throw new ZipLimitError(`Entry "${name}" actual compression ratio ${actualRatio.toFixed(0)}:1 exceeds the limit (zip bomb)`, name)
      }
    }
    totalExtracted += content.length
    if (totalExtracted > limits.maxTotalBytes) {
      throw new ZipLimitError('Archive total uncompressed size exceeded during extraction')
    }
    outEntries.push({ name, data: content })
  }

  return outEntries
}

/** Create a ZIP archive in memory (bounded input expected from caller). */
export function createZip(files: ZipEntry[]): Uint8Array {
  const out: Record<string, Uint8Array> = Object.create(null)
  for (const f of files) {
    if (f.name.includes('..') || f.name.includes('\\')) throw new ZipLimitError(`Invalid entry name: ${f.name}`)
    const safe = safeEntryName(f.name)
    if (!safe) throw new ZipLimitError(`Invalid entry name: ${f.name}`)
    out[safe] = f.data
  }
  return zipSync(out, { level: 4 })
}

export function jsonEntry(name: string, value: unknown): ZipEntry {
  return { name, data: strToU8(JSON.stringify(value, null, 2)) }
}
