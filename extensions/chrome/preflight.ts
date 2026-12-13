/**
 * Pre-decode image validation shared between Chrome Extension UI & unit tests.
 * Reuses ForgeStudio's pure `parseImageHeader` & `hasSvgHeader` from `image-preflight.ts`
 * so SVG payloads, truncated headers, and >40 MP / 8192px decompression bombs are
 * rejected BEFORE invoking `createImageBitmap()`.
 */
import { hasSvgHeader, parseImageHeader } from '../../src/engine/media/image-preflight'

export const EXT_MAX_IMAGE_BYTES = 50 * 1024 * 1024
export const EXT_MAX_IMAGE_PIXELS = 40_000_000
export const EXT_MAX_IMAGE_SIDE = 8192

const ALLOWED_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp'])
const ALLOWED_KINDS = new Set(['png', 'jpeg', 'webp'])

export type ExtPreflightResult =
  | { ok: true; kind: 'png' | 'jpeg' | 'webp'; width: number; height: number }
  | { ok: false; error: string }

export async function preflightExtensionImage(file: Blob & { name?: string; type: string }): Promise<ExtPreflightResult> {
  const mime = (file.type || '').toLowerCase()
  const ext = (file.name ?? '').split('.').pop()?.toLowerCase() ?? ''
  if (mime === 'image/svg+xml' || ext === 'svg') {
    return { ok: false, error: 'SVG images are blocked for security (use PNG, JPEG, or WebP).' }
  }
  if (mime && !ALLOWED_MIMES.has(mime)) {
    return { ok: false, error: 'Unsupported format — choose PNG, JPEG, or WebP.' }
  }
  if (file.size <= 0) {
    return { ok: false, error: 'Image file is empty or unreadable.' }
  }
  if (file.size > EXT_MAX_IMAGE_BYTES) {
    return { ok: false, error: 'Image exceeds 50 MB size limit.' }
  }

  const headLen = Math.min(file.size, 512 * 1024)
  const head = new Uint8Array(await file.slice(0, headLen).arrayBuffer())
  if (head.length < 16) {
    return { ok: false, error: 'Malformed or truncated image file.' }
  }
  if (hasSvgHeader(head)) {
    return { ok: false, error: 'SVG payloads are blocked for security (use PNG, JPEG, or WebP).' }
  }

  const header = parseImageHeader(head)
  if (!header || !ALLOWED_KINDS.has(header.kind)) {
    return { ok: false, error: 'Malformed, truncated, or unsupported image header.' }
  }
  if (
    header.width <= 0 ||
    header.height <= 0 ||
    header.width > EXT_MAX_IMAGE_SIDE ||
    header.height > EXT_MAX_IMAGE_SIDE ||
    header.width * header.height > EXT_MAX_IMAGE_PIXELS
  ) {
    return {
      ok: false,
      error: `Image dimensions (${header.width}×${header.height}) exceed 40 MP / 8192px limit.`,
    }
  }

  return { ok: true, kind: header.kind as 'png' | 'jpeg' | 'webp', width: header.width, height: header.height }
}
