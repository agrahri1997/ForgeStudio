/**
 * Image header preflight (D5): parse dimensions and animation flags from the
 * first bytes of an image, BEFORE any expensive decode. This defuses
 * decompression bombs (huge declared dimensions) and lets import reject
 * oversized images without ever allocating the bitmap.
 *
 * Supported headers: PNG (incl. APNG detection), JPEG (SOF scan), GIF,
 * WebP (VP8X extended / VP8 lossy / VP8L lossless, ANIM animation), BMP.
 * Returns null when the header cannot be parsed — callers then fall back to
 * a decode with post-decode limits as the backstop.
 */

export interface ImageHeader {
  kind: 'png' | 'jpeg' | 'gif' | 'webp' | 'bmp'
  width: number
  height: number
  /** Animated container (APNG / animated WebP / GIF): decoders give frame 1. */
  animated: boolean
}

const MAX_SCAN = 512 * 1024 // enough for any realistic header + EXIF

export async function readImageHeader(file: Blob): Promise<ImageHeader | null> {
  if (file.size < 16) return null
  const head = new Uint8Array(await file.slice(0, Math.min(file.size, MAX_SCAN)).arrayBuffer())
  return parseImageHeader(head)
}

export function parseImageHeader(head: Uint8Array): ImageHeader | null {
  if (head.length < 16) return null
  // PNG
  if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) {
    if (head.length < 26) return null
    // IHDR must be the first chunk: length(4)=13, 'IHDR', then unsigned w/h big-endian.
    if (String.fromCharCode(head[12]!, head[13]!, head[14]!, head[15]!) !== 'IHDR') return null
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength)
    const width = view.getUint32(16, false)
    const height = view.getUint32(20, false)
    if (width === 0 || height === 0) return null
    // APNG: an 'acTL' chunk anywhere later in the scanned head.
    const animated = findAscii(head, 'acTL', 24) >= 0
    return { kind: 'png', width, height, animated }
  }
  // GIF
  if (head[0] === 0x47 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x38) {
    if (head.length < 10) return null
    const width = head[6]! | (head[7]! << 8)
    const height = head[8]! | (head[9]! << 8)
    if (width <= 0 || height <= 0) return null
    return { kind: 'gif', width, height, animated: true } // GIFs are animated containers by design
  }
  // BMP
  if (head[0] === 0x42 && head[1] === 0x4d) {
    if (head.length < 26) return null
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength)
    const width = view.getInt32(18, true)
    let height = view.getInt32(22, true)
    if (height < 0) height = -height // top-down bitmap
    if (width <= 0 || height <= 0) return null
    return { kind: 'bmp', width, height, animated: false }
  }
  // WebP (RIFF....WEBP)
  if (
    head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46 &&
    head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50
  ) {
    return parseWebp(head)
  }
  // JPEG
  if (head[0] === 0xff && head[1] === 0xd8) {
    return parseJpeg(head)
  }
  return null
}

/** Reject disguised XML/SVG payloads before invoking the browser image decoder. */
export function hasSvgHeader(head: Uint8Array): boolean {
  const sample = head.subarray(0, Math.min(head.length, 1024))
  const text = new TextDecoder('utf-8', { fatal: false }).decode(sample).replace(/^\uFEFF/, '').trimStart().toLowerCase()
  return text.startsWith('<svg') || text.startsWith('<!doctype svg') || (text.startsWith('<?xml') && text.includes('<svg'))
}

function findAscii(hay: Uint8Array, needle: string, from: number): number {
  outer: for (let i = from; i <= hay.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (hay[i + j] !== needle.charCodeAt(j)) continue outer
    }
    return i
  }
  return -1
}

function parseWebp(head: Uint8Array): ImageHeader | null {
  const tag = String.fromCharCode(head[12]!, head[13]!, head[14]!, head[15]!)
  if (tag === 'VP8X') {
    // Extended: 24-bit width-1 / height-1 at offsets 24 / 27.
    if (head.length < 30) return null
    const width = 1 + ((head[24]!) | (head[25]! << 8) | (head[26]! << 16))
    const height = 1 + ((head[27]!) | (head[28]! << 8) | (head[29]! << 16))
    if (width <= 0 || height <= 0) return null
    const animated = findAscii(head, 'ANIM', 12) >= 0
    return { kind: 'webp', width, height, animated }
  }
  if (tag === 'VP8 ') {
    // Lossy: keyframe bit (bit 0 == 0), sync code 0x9d 0x01 0x2a, then 14-bit w/h.
    if (head.length < 30) return null
    const base = 20
    if ((head[base]! & 1) !== 0) return null
    if (head[base + 3] !== 0x9d || head[base + 4] !== 0x01 || head[base + 5] !== 0x2a) return null
    const width = (head[base + 6]! | (head[base + 7]! << 8)) & 0x3fff
    const height = (head[base + 8]! | (head[base + 9]! << 8)) & 0x3fff
    if (width <= 0 || height <= 0) return null
    return { kind: 'webp', width, height, animated: false }
  }
  if (tag === 'VP8L') {
    // Lossless: 0x2F then 4 bytes: 14-bit w-1, 14-bit h-1 (little-endian).
    if (head.length < 26) return null
    const base = 21
    const bits = (head[base]! | (head[base + 1]! << 8) | (head[base + 2]! << 16) | (head[base + 3]! << 24)) >>> 0
    const width = 1 + (bits & 0x3fff)
    const height = 1 + ((bits >> 14) & 0x3fff)
    if (width <= 0 || height <= 0) return null
    return { kind: 'webp', width, height, animated: false }
  }
  return null
}

function parseJpeg(head: Uint8Array): ImageHeader | null {
  // Walk segment markers to an SOF frame header.
  let i = 2
  while (i + 9 < head.length) {
    if (head[i] !== 0xff) return null
    const marker = head[i + 1]!
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2 // standalone marker
      continue
    }
    const segLen = (head[i + 2]! << 8) | head[i + 3]!
    // SOF0..SOF15 excluding restart-style markers C4 (DHT), C8 (JPG), CC (DAC).
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
    if (isSof) {
      const height = (head[i + 5]! << 8) | head[i + 6]!
      const width = (head[i + 7]! << 8) | head[i + 8]!
      if (width <= 0 || height <= 0) return null
      return { kind: 'jpeg', width, height, animated: false }
    }
    if (segLen < 2) return null
    i += 2 + segLen
  }
  return null
}
