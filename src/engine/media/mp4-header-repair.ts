/**
 * Lossless Zero-Copy MP4 `avcC` Header Repair (`v2.1.0`).
 *
 * Real-world mobile, Telegram, WhatsApp, and screen-recorder MP4 muxers
 * occasionally write a corrupt `avcC` level byte (e.g. `0x03` decimal instead
 * of `0x1e` Level 3.0 → `avc1.640003`) while the embedded H.264 SPS NAL unit
 * (`0x67`) inside the very same box carries the valid `profile_idc`,
 * `profile_compatibility`, and `level_idc` (`67 64 00 1e` → `avc1.64001e`).
 *
 * WebCodecs `VideoDecoder.isConfigSupported()` rejects `avc1.640003` strictly
 * even though VLC and HTML5 `<video>` decode it cleanly.
 *
 * This module:
 *  - Walks top-level ISO BMFF atoms supporting **64-bit `largesize` (`size === 1`)**
 *    and EOF-extending (`size === 0`) boxes without reading `mdat` bodies.
 *  - Bounds metadata (`moov`) reads strictly to `<= 32 MB`.
 *  - Validates legal H.264 SPS values before touching a single byte:
 *      `profile_idc ∈ {66, 77, 88, 100, 110, 122, 244}`
 *      `level_idc   ∈ [10, 62]`
 *  - Handles multiple SPS NAL units safely.
 *  - Performs an **O(1) zero-copy 3-byte `Blob.slice` splice** (original Blob
 *    and provenance SHA-256 remain untouched).
 */

export const MAX_MOOV_BYTES = 32 * 1024 * 1024 // 32 MB strict metadata bound

const LEGAL_AVC_PROFILES = new Set([66, 77, 88, 100, 110, 122, 244])

export interface Mp4AvcHeaderRepairResult {
  repaired: boolean
  blob: Blob
  fromCodec?: string
  toCodec?: string
  reason?: string
}

function readFourCC(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  )
}

function formatAvcCodec(profile: number, compat: number, level: number): string {
  const h = (n: number) => n.toString(16).padStart(2, '0')
  return `avc1.${h(profile)}${h(compat)}${h(level)}`
}

function isLegalAvcTriple(profile: number, level: number): boolean {
  return LEGAL_AVC_PROFILES.has(profile) && level >= 10 && level <= 62
}

/**
 * Walk ISO BMFF top-level boxes via tiny 16-byte header reads to locate `moov`.
 * Handles standard 32-bit sizes, 64-bit `largesize` (`size === 1`), and `size === 0`.
 */
async function findMoovBox(file: Blob): Promise<{ offset: number; headerSize: number; boxSize: number } | null> {
  const fileSize = file.size
  let offset = 0
  let guard = 0
  while (offset + 8 <= fileSize && guard++ < 4096) {
    const hdrBuf = await file.slice(offset, Math.min(fileSize, offset + 16)).arrayBuffer()
    if (hdrBuf.byteLength < 8) break
    const view = new DataView(hdrBuf)
    const size32 = view.getUint32(0, false)
    const type = readFourCC(view, 4)

    let boxSize: number
    let headerSize = 8
    if (size32 === 1) {
      if (hdrBuf.byteLength < 16) break
      const big = view.getBigUint64(8, false)
      // Guard against overflow past JS safe integer
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) break
      boxSize = Number(big)
      headerSize = 16
    } else if (size32 === 0) {
      boxSize = fileSize - offset
    } else {
      boxSize = size32
    }

    if (boxSize < headerSize || offset + boxSize > fileSize) break
    if (type === 'moov') {
      const clampedSize = Math.min(boxSize, fileSize - offset)
      if (clampedSize - headerSize > MAX_MOOV_BYTES) return null
      return { offset, headerSize, boxSize: clampedSize }
    }
    offset += boxSize
  }
  return null
}

/**
 * Recursively scan container boxes inside `moov` strictly bounded by `[start, end)`.
 * Returns every `avcC` payload offset (relative to `moovBytes`) found inside `stsd/avc1|avc3`.
 */
function findAvcCPayloads(view: DataView, start: number, end: number, depth = 0): Array<{ payloadStart: number; payloadEnd: number }> {
  if (depth > 12) return []
  const out: Array<{ payloadStart: number; payloadEnd: number }> = []
  let pos = start

  const CONTAINER_TYPES = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'dinf', 'edts'])
  const SAMPLE_ENTRY_TYPES = new Set(['avc1', 'avc3'])

  let guard = 0
  while (pos + 8 <= end && guard++ < 4096) {
    const size32 = view.getUint32(pos, false)
    const type = readFourCC(view, pos + 4)
    let boxSize: number
    let hdr = 8
    if (size32 === 1) {
      if (pos + 16 > end) break
      const big = view.getBigUint64(pos + 8, false)
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) break
      boxSize = Number(big)
      hdr = 16
    } else if (size32 === 0) {
      boxSize = end - pos
    } else {
      boxSize = size32
    }
    if (boxSize < hdr || pos + boxSize > end) break

    const bodyStart = pos + hdr
    const bodyEnd = pos + boxSize

    if (type === 'avcC') {
      out.push({ payloadStart: bodyStart, payloadEnd: bodyEnd })
    } else if (type === 'stsd') {
      // FullBox (4 bytes version/flags) + 4 bytes entry_count
      if (bodyStart + 8 <= bodyEnd) {
        out.push(...findAvcCPayloads(view, bodyStart + 8, bodyEnd, depth + 1))
      }
    } else if (SAMPLE_ENTRY_TYPES.has(type)) {
      // VisualSampleEntry fixed header = 78 bytes after box header
      if (bodyStart + 78 <= bodyEnd) {
        out.push(...findAvcCPayloads(view, bodyStart + 78, bodyEnd, depth + 1))
      }
    } else if (CONTAINER_TYPES.has(type)) {
      out.push(...findAvcCPayloads(view, bodyStart, bodyEnd, depth + 1))
    }

    pos += boxSize
  }
  return out
}

/**
 * Parse the `AVCDecoderConfigurationRecord` (`avcC`) and return a validated
 * replacement triple `[profile_idc, profile_compat, level_idc]` from the embedded
 * SPS NAL unit when `avcC[1..3]` disagrees with a legal SPS.
 */
function inspectAvcCPayload(
  bytes: Uint8Array,
  payloadStart: number,
  payloadEnd: number,
): {
  patchOffsetRel: number
  fromCodec: string
  toCodec: string
  replacement: Uint8Array
} | null {
  const len = payloadEnd - payloadStart
  if (len < 11) return null
  const version = bytes[payloadStart]!
  if (version !== 1) return null

  const avcProfile = bytes[payloadStart + 1]!
  const avcCompat = bytes[payloadStart + 2]!
  const avcLevel = bytes[payloadStart + 3]!
  const numSps = bytes[payloadStart + 5]! & 0x1f
  if (numSps === 0) return null

  // Walk all SPS NAL units safely and select the first valid legal H.264 SPS
  let cursor = payloadStart + 6
  let candidate: { profile: number; compat: number; level: number } | null = null
  for (let i = 0; i < numSps; i++) {
    if (cursor + 2 > payloadEnd) break
    const nalLen = (bytes[cursor]! << 8) | bytes[cursor + 1]!
    cursor += 2
    if (nalLen < 4 || cursor + nalLen > payloadEnd) break
    const nalHeader = bytes[cursor]!
    const nalType = nalHeader & 0x1f
    if (nalType === 7) {
      const spsProfile = bytes[cursor + 1]!
      const spsCompat = bytes[cursor + 2]!
      const spsLevel = bytes[cursor + 3]!
      if (isLegalAvcTriple(spsProfile, spsLevel)) {
        candidate = { profile: spsProfile, compat: spsCompat, level: spsLevel }
        break
      }
    }
    cursor += nalLen
  }

  if (!candidate) return null

  // Only patch if avcC header bytes genuinely disagree with the legal SPS bytes
  if (
    avcProfile === candidate.profile &&
    avcCompat === candidate.compat &&
    avcLevel === candidate.level
  ) {
    return null
  }

  return {
    patchOffsetRel: payloadStart + 1,
    fromCodec: formatAvcCodec(avcProfile, avcCompat, avcLevel),
    toCodec: formatAvcCodec(candidate.profile, candidate.compat, candidate.level),
    replacement: new Uint8Array([candidate.profile, candidate.compat, candidate.level]),
  }
}

/**
 * Attempt an O(1)-memory lossless `Blob.slice` repair when an MP4's `avcC`
 * profile/compat/level header disagrees with its embedded H.264 SPS NAL unit.
 * Never modifies the original `Blob`; never copies `mdat` video bytes.
 */
export async function repairMp4AvcHeaderIfNeeded(file: Blob): Promise<Mp4AvcHeaderRepairResult> {
  if (file.size < 24) return { repaired: false, blob: file }

  const moov = await findMoovBox(file)
  if (!moov) return { repaired: false, blob: file }

  const moovBodySize = moov.boxSize - moov.headerSize
  if (moovBodySize <= 0 || moovBodySize > MAX_MOOV_BYTES) {
    return { repaired: false, blob: file }
  }

  const moovBuf = await file.slice(moov.offset + moov.headerSize, moov.offset + moov.boxSize).arrayBuffer()
  const moovBytes = new Uint8Array(moovBuf)
  const view = new DataView(moovBuf)
  const payloads = findAvcCPayloads(view, 0, moovBytes.byteLength)
  if (payloads.length === 0) return { repaired: false, blob: file }

  const patches: Array<{ absOffset: number; replacement: Uint8Array; fromCodec: string; toCodec: string }> = []
  for (const p of payloads) {
    const fix = inspectAvcCPayload(moovBytes, p.payloadStart, p.payloadEnd)
    if (fix) {
      patches.push({
        absOffset: moov.offset + moov.headerSize + fix.patchOffsetRel,
        replacement: fix.replacement,
        fromCodec: fix.fromCodec,
        toCodec: fix.toCodec,
      })
    }
  }

  if (patches.length === 0) return { repaired: false, blob: file }

  // Build O(1) zero-copy spliced Blob (mdat never touched or duplicated in memory)
  patches.sort((a, b) => a.absOffset - b.absOffset)
  const parts: BlobPart[] = []
  let cursor = 0
  for (const patch of patches) {
    if (patch.absOffset < cursor || patch.absOffset + 3 > file.size) continue
    if (patch.absOffset > cursor) parts.push(file.slice(cursor, patch.absOffset))
    parts.push(new Uint8Array(patch.replacement))
    cursor = patch.absOffset + 3
  }
  if (cursor < file.size) parts.push(file.slice(cursor))

  const repairedBlob = new Blob(parts, { type: file.type || 'video/mp4' })
  const first = patches[0]!
  return {
    repaired: true,
    blob: repairedBlob,
    fromCodec: first.fromCodec,
    toCodec: first.toCodec,
    reason: `Repaired invalid MP4 header (${first.fromCodec} → ${first.toCodec}) locally — zero re-encoding.`,
  }
}

