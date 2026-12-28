/**
 * Media import pipeline: validation, metadata extraction, hashing,
 * deduplication and thumbnail generation. All processing is local.
 *
 * Image safety (D5): dimensions are parsed from header bytes BEFORE any
 * decode, so decompression bombs are rejected without allocation.
 * Hashing (D4) is incremental and cancellable — no whole-file reads.
 *
 * SVG is intentionally rejected (script/XXE attack surface) — see SECURITY.md.
 */
import type { AssetRef } from '@/engine/projects/schema'
import { dbFindAssetByHash, dbPutAsset, dbPutThumb, type AssetRecord } from '@/engine/storage/db'
import { uid, extensionOf, throwIfCancelled, type CancelToken } from '@/shared/utils'
import { hashFileIncremental } from './hash-file'
import { readImageHeader, hasSvgHeader } from './image-preflight'
import { loadMediaEngine } from './media-engine'
import { repairMp4AvcHeaderIfNeeded } from './mp4-header-repair'

/* ------------------------------- Limits ----------------------------------- */

export const IMPORT_LIMITS = {
  imageMaxBytes: 50 * 1024 * 1024, // 50 MB
  imageMaxPixels: 40 * 1000 * 1000, // 40 MP
  imageMaxSide: 8192,
  videoMaxBytes: 2 * 1024 * 1024 * 1024, // hard cap 2 GB (streams, does not fully load)
  videoWarnBytes: 200 * 1024 * 1024, // warn above this
  audioMaxBytes: 100 * 1024 * 1024,
  audioMaxDuration: 30 * 60, // for waveform decode
  maxFilesAtOnce: 32,
} as const

export class ImportRejectedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ImportRejectedError'
  }
}

/* ------------------------------ Type guards -------------------------------- */

const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp'])
const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp'])
const ANIMATED_IMAGE_MIMES = new Set(['image/gif'])
const ANIMATED_IMAGE_EXTS = new Set(['gif'])
const VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime'])
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v'])
const AUDIO_MIMES = new Set(['audio/mpeg', 'audio/wav', 'audio/aac', 'audio/mp4', 'audio/webm', 'audio/x-m4a', 'audio/ogg'])
const AUDIO_EXTS = new Set(['mp3', 'wav', 'm4a', 'aac', 'ogg', 'weba'])
const REJECTED = new Set(['svg', 'image/svg+xml'])

export type MediaKind = 'image' | 'video' | 'audio'

export function isAllowedAssetMime(kind: MediaKind, mime: string): boolean {
  const m = mime.trim().toLowerCase()
  if (!m || REJECTED.has(m)) return false
  if (kind === 'image') return IMAGE_MIMES.has(m) || ANIMATED_IMAGE_MIMES.has(m)
  if (kind === 'video') return VIDEO_MIMES.has(m)
  if (kind === 'audio') return AUDIO_MIMES.has(m)
  return false
}

export function classifyFile(file: File): { kind: MediaKind; animatedImage: boolean } | { kind: never; rejected: string } {
  const ext = extensionOf(file.name)
  const mime = file.type.toLowerCase()
  if (REJECTED.has(ext) || REJECTED.has(mime)) {
    return { kind: undefined as never, rejected: 'SVG files are not supported for security reasons. Convert to PNG or WebP first.' }
  }
  if (IMAGE_MIMES.has(mime) || IMAGE_EXTS.has(ext)) return { kind: 'image', animatedImage: false }
  if (ANIMATED_IMAGE_MIMES.has(mime) || ANIMATED_IMAGE_EXTS.has(ext)) {
    return { kind: 'image', animatedImage: true }
  }
  if (VIDEO_MIMES.has(mime) || VIDEO_EXTS.has(ext)) return { kind: 'video', animatedImage: false }
  if (AUDIO_MIMES.has(mime) || AUDIO_EXTS.has(ext)) return { kind: 'audio', animatedImage: false }
  return {
    kind: undefined as never,
    rejected: `Unsupported file type "${ext || file.type || 'unknown'}". Supported: PNG, JPEG, WebP, GIF, MP4, WebM, MOV, MP3, WAV, M4A.`,
  }
}

/* ------------------------------- Hashing ----------------------------------- */

/**
 * SHA-256 hex digest. Incremental (chunked reads, worker offload, cancellable)
 * — see hash-file.ts. Kept as a thin wrapper for compatibility.
 */
export async function hashFile(file: Blob, opts: { cancelToken?: CancelToken; onProgress?: (done: number, total: number) => void } = {}): Promise<string> {
  return hashFileIncremental(file, opts)
}

/* ---------------------------- Metadata probes ------------------------------ */

export interface ImageProbe {
  width: number
  height: number
}

export async function probeImage(file: Blob): Promise<ImageProbe> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new ImportRejectedError('This image could not be decoded — the file may be corrupt, or a variant this browser does not support.')
  }
  try {
    return { width: bitmap.width, height: bitmap.height }
  } finally {
    bitmap.close()
  }
}

export interface VideoProbe {
  width: number
  height: number
  duration: number
  rotation: number
  hasAudio: boolean
  fps: number
  codec: string | null
  /** Set when a broken MP4 `avcC` header was losslessly spliced in-memory from its SPS NAL unit. */
  repairedBlob?: Blob
  repairNotice?: string
}

async function formatUnsupportedVideoMessage(
  videoTrack: {
    getCodec: () => Promise<string | null>
    getDecoderConfig?: () => Promise<{ codec?: string } | null>
  },
): Promise<string> {
  const shortCodec = (await videoTrack.getCodec().catch(() => null)) ?? 'unknown codec'
  const fullCodec = (await videoTrack.getDecoderConfig?.().catch(() => null))?.codec ?? shortCodec
  if (shortCodec === 'avc' || fullCodec.startsWith('avc1.') || fullCodec.startsWith('avc3.')) {
    return `Your browser cannot decode this video (H.264 stream "${fullCodec}"). The profile, level, or pixel format is unsupported by WebCodecs — try re-muxing or transcoding to 8-bit H.264 yuv420p (e.g. ffmpeg -i in.mp4 -c:v libx264 -pix_fmt yuv420p out.mp4) or WebM (VP9).`
  }
  return `Your browser cannot decode this video (${fullCodec}). Try converting it to 8-bit MP4 (H.264 yuv420p) or WebM (VP9) first.`
}

async function probeVideoOnce(file: Blob): Promise<
  | { ok: true; probe: VideoProbe }
  | { ok: false; codec: string | null; message: string }
> {
  const { Input, Mp4InputFormat, WebMInputFormat, BlobSource } = await loadMediaEngine()
  const input = new Input({
    formats: [new Mp4InputFormat(), new WebMInputFormat()],
    source: new BlobSource(file),
  })
  try {
    const videoTrack = await input.getPrimaryVideoTrack()
    if (!videoTrack) throw new ImportRejectedError('This video file contains no video track.')
    const canDecodeVideo = await videoTrack.canDecode()
    if (!canDecodeVideo) {
      const codec = await videoTrack.getCodec().catch(() => null)
      const message = await formatUnsupportedVideoMessage(videoTrack)
      return { ok: false, codec, message }
    }
    const audioTrack = await input.getPrimaryAudioTrack()
    let hasAudio = false
    if (audioTrack) hasAudio = await audioTrack.canDecode().catch(() => false)

    let fps = 30
    try {
      const stats = await videoTrack.computePacketStats(24)
      if (stats.packetCount > 1 && Number.isFinite(stats.averagePacketRate) && stats.averagePacketRate > 0) {
        fps = Math.min(120, Math.max(1, Math.round(stats.averagePacketRate)))
      }
    } catch {
      fps = 30
    }
    let duration = 0
    try {
      duration = await videoTrack.computeDuration()
    } catch {
      duration = 0
    }
    return {
      ok: true,
      probe: {
        width: videoTrack.displayWidth,
        height: videoTrack.displayHeight,
        duration,
        rotation: videoTrack.rotation as number,
        hasAudio,
        fps,
        codec: videoTrack.codec,
      },
    }
  } finally {
    input.dispose?.()
  }
}

/** Probe video with mediabunny + automatic lossless O(1) MP4 `avcC` header repair when mismatched with SPS. */
export async function probeVideo(file: Blob): Promise<VideoProbe> {
  const first = await probeVideoOnce(file)
  if (first.ok) return first.probe

  // Attempt lossless zero-copy avcC header splice when WebCodecs rejects a malformed H.264 header
  if (first.codec === 'avc' || first.codec === null) {
    const repaired = await repairMp4AvcHeaderIfNeeded(file).catch(() => null)
    if (repaired?.repaired) {
      const retry = await probeVideoOnce(repaired.blob)
      if (retry.ok) {
        return {
          ...retry.probe,
          repairedBlob: repaired.blob,
          repairNotice: repaired.reason,
        }
      }
    }
  }

  throw new ImportRejectedError(first.message)
}

export interface AudioProbe {
  duration: number
  sampleRate: number
  channels: number
}

export async function probeAudio(file: Blob): Promise<AudioProbe> {
  const { Input, Mp4InputFormat, WebMInputFormat, WaveInputFormat, OggInputFormat, Mp3InputFormat, BlobSource } =
    await loadMediaEngine()
  const input = new Input({
    formats: [new Mp4InputFormat(), new WebMInputFormat(), new WaveInputFormat(), new OggInputFormat(), new Mp3InputFormat()],
    source: new BlobSource(file),
  })
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track) throw new ImportRejectedError('This audio file contains no audio track.')
    const canDecode = await track.canDecode().catch(() => false)
    if (!canDecode) throw new ImportRejectedError('Your browser cannot decode this audio format.')
    return { duration: await track.computeDuration(), sampleRate: track.sampleRate, channels: track.numberOfChannels }
  } finally {
    input.dispose?.()
  }
}

/* ------------------------------ Import entry ------------------------------- */

export interface ImportResult {
  ref: AssetRef
  deduplicated: boolean
  warning?: string
}

export async function importFile(
  file: File,
  opts: { onProgress?: (msg: string) => void; cancelToken?: CancelToken } = {},
): Promise<ImportResult> {
  const token = opts.cancelToken
  const cls = classifyFile(file)
  if ('rejected' in cls && (cls as { rejected: string }).rejected) {
    throw new ImportRejectedError((cls as { rejected: string }).rejected)
  }
  const { kind, animatedImage } = cls as { kind: MediaKind; animatedImage: boolean }
  const warn: string[] = []
  throwIfCancelled(token)

  if (kind === 'image' && file.size > IMPORT_LIMITS.imageMaxBytes) {
    throw new ImportRejectedError(`Image is ${fmtMB(file.size)}; the limit is 50 MB.`)
  }
  if (kind === 'video' && file.size > IMPORT_LIMITS.videoMaxBytes) {
    throw new ImportRejectedError(`Video is ${fmtMB(file.size)}; the hard limit is 2 GB.`)
  }
  if (kind === 'audio' && file.size > IMPORT_LIMITS.audioMaxBytes) {
    throw new ImportRejectedError(`Audio file is ${fmtMB(file.size)}; the limit is 100 MB.`)
  }
  if (kind === 'video' && file.size > IMPORT_LIMITS.videoWarnBytes) {
    warn.push('Large video: editing and export will be slower and use more memory.')
  }
  if (animatedImage) {
    warn.push('Animated GIFs are imported as a still image (first frame). Use the GIF Maker to build animated GIFs.')
  }

  /* ---- D5: header preflight BEFORE any decode (bombs & disguised SVGs rejected pre-allocation) ---- */
  if (kind === 'image') {
    const headBytes = new Uint8Array(await file.slice(0, Math.min(file.size, 2048)).arrayBuffer())
    throwIfCancelled(token)
    if (hasSvgHeader(headBytes)) {
      throw new ImportRejectedError('SVG files are not supported for security reasons. Convert to PNG or WebP first.')
    }
    const header = await readImageHeader(file)
    throwIfCancelled(token)
    if (header) {
      if (header.width * header.height > IMPORT_LIMITS.imageMaxPixels) {
        throw new ImportRejectedError(
          `Image is ${header.width}×${header.height} (${((header.width * header.height) / 1e6).toFixed(1)} MP); the limit is 40 MP. Rejected before decoding — this protects against decompression bombs.`,
        )
      }
      if (header.width > IMPORT_LIMITS.imageMaxSide || header.height > IMPORT_LIMITS.imageMaxSide) {
        throw new ImportRejectedError(`Image side exceeds ${IMPORT_LIMITS.imageMaxSide}px (got ${header.width}×${header.height}).`)
      }
      if (header.animated && header.kind !== 'gif') {
        warn.push('This animated image is imported as a still image (first frame).')
      }
      if (header.width * header.height > 24e6) warn.push('Very large image: adjustments and export will use significant memory.')
    }
  }

  opts.onProgress?.('Hashing')
  const hash = await hashFileIncremental(file, {
    cancelToken: token,
    onProgress: (done, total) => opts.onProgress?.(`Hashing ${fmtMB(done)} / ${fmtMB(total)}`),
  })
  throwIfCancelled(token)
  const existing = await dbFindAssetByHash(hash)
  if (existing) {
    return {
      ref: assetFromRecord(existing),
      deduplicated: true,
      warning: warn[0],
    }
  }

  let ref: AssetRef
  let thumb: Blob | null = null
  const id = uid('asset')
  let storedBlob: Blob = file
  if (kind === 'image') {
    opts.onProgress?.('Decoding image')
    throwIfCancelled(token)
    let probe: ImageProbe
    try {
      probe = await probeImage(file)
    } catch (err) {
      if (err instanceof ImportRejectedError) throw err
      throw new ImportRejectedError(err instanceof Error ? err.message : 'Image decoding failed.')
    }
    throwIfCancelled(token)
    // Backstop: limits re-checked after decode for headers we could not parse.
    if (probe.width * probe.height > IMPORT_LIMITS.imageMaxPixels) {
      throw new ImportRejectedError(
        `Image is ${probe.width}×${probe.height} (${(probe.width * probe.height / 1e6).toFixed(1)} MP); the limit is 40 MP.`,
      )
    }
    if (probe.width > IMPORT_LIMITS.imageMaxSide || probe.height > IMPORT_LIMITS.imageMaxSide) {
      throw new ImportRejectedError(`Image side exceeds ${IMPORT_LIMITS.imageMaxSide}px (got ${probe.width}×${probe.height}).`)
    }
    if (!warn.some((w) => w.includes('Very large image')) && probe.width * probe.height > 24e6) {
      warn.push('Very large image: adjustments and export will use significant memory.')
    }
    thumb = await makeImageThumb(file)
    ref = makeRef(id, hash, 'image', file, probe.width, probe.height)
  } else if (kind === 'video') {
    opts.onProgress?.('Analyzing video')
    const probe = await probeVideo(file)
    if (probe.repairedBlob) {
      storedBlob = probe.repairedBlob
      if (probe.repairNotice) warn.push(probe.repairNotice)
    }
    if (probe.rotation % 180 !== 0) {
      // displaySize already accounts for rotation in mediabunny
    }
    thumb = await makeVideoThumb(storedBlob, probe.duration)
    ref = makeRef(id, hash, 'video', file, probe.width, probe.height, probe.duration)
  } else {
    opts.onProgress?.('Analyzing audio')
    const probe = await probeAudio(file)
    if (probe.duration > IMPORT_LIMITS.audioMaxDuration) {
      warn.push('Long audio: the waveform preview is limited to 30 minutes.')
    }
    ref = makeRef(id, hash, 'audio', file, undefined, undefined, probe.duration)
  }

  const record: AssetRecord = {
    id: ref.id,
    hash: ref.hash,
    kind: ref.kind,
    mime: ref.mime,
    name: ref.name,
    size: ref.size,
    width: ref.width,
    height: ref.height,
    duration: ref.duration,
    addedAt: ref.addedAt,
    blob: storedBlob,
  }
  await dbPutAsset(record)
  if (thumb) await dbPutThumb(ref.id, thumb)
  return { ref, deduplicated: false, warning: warn[0] }
}

function makeRef(
  id: string,
  hash: string,
  kind: MediaKind,
  file: File,
  width?: number,
  height?: number,
  duration?: number,
): AssetRef {
  return {
    id,
    hash,
    kind,
    mime: file.type || defaultMime(file.name, kind),
    name: file.name,
    size: file.size,
    width,
    height,
    duration,
    addedAt: Date.now(),
  }
}

function defaultMime(name: string, kind: MediaKind): string {
  const ext = extensionOf(name)
  const map: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    mp4: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime',
    m4v: 'video/mp4',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
    ogg: 'audio/ogg',
    weba: 'audio/webm',
  }
  return map[ext] ?? (kind === 'image' ? 'application/octet-stream' : kind === 'video' ? 'video/mp4' : 'audio/mpeg')
}

function assetFromRecord(rec: AssetRecord): AssetRef {
  return {
    id: rec.id,
    hash: rec.hash,
    kind: rec.kind,
    mime: rec.mime,
    name: rec.name,
    size: rec.size,
    width: rec.width,
    height: rec.height,
    duration: rec.duration,
    addedAt: rec.addedAt,
  }
}

function fmtMB(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/* ------------------------------ Thumbnails --------------------------------- */

async function makeImageThumb(file: Blob, maxSide = 320): Promise<Blob | null> {
  try {
    const bitmap = await createImageBitmap(file)
    try {
      const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
      const w = Math.max(1, Math.round(bitmap.width * scale))
      const h = Math.max(1, Math.round(bitmap.height * scale))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      ctx.drawImage(bitmap, 0, 0, w, h)
      return await new Promise<Blob | null>((res) => canvas.toBlob((b) => res(b), 'image/jpeg', 0.75))
    } finally {
      bitmap.close()
    }
  } catch {
    return null
  }
}

async function makeVideoThumb(file: Blob, duration: number, maxSide = 320): Promise<Blob | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const video = document.createElement('video')
    video.muted = true
    video.preload = 'auto'
    const cleanup = () => {
      video.removeAttribute('src')
      video.load()
      URL.revokeObjectURL(url)
    }
    const done = (blob: Blob | null) => {
      cleanup()
      resolve(blob)
    }
    video.onloadeddata = () => {
      const t = Math.min(Math.max(0.1, duration * 0.1), Math.max(0, duration - 0.05))
      video.currentTime = t
    }
    video.onseeked = () => {
      try {
        const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight))
        const w = Math.max(1, Math.round(video.videoWidth * scale))
        const h = Math.max(1, Math.round(video.videoHeight * scale))
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (!ctx) return done(null)
        ctx.drawImage(video, 0, 0, w, h)
        canvas.toBlob((b) => done(b), 'image/jpeg', 0.75)
      } catch {
        done(null)
      }
    }
    video.onerror = () => done(null)
    const timeout = setTimeout(() => done(null), 12_000)
    video.onseeked = ((orig: (() => void) | null) => () => {
      clearTimeout(timeout)
      ;(orig as (() => void) | null)?.call(video)
    })(video.onseeked as (() => void) | null)
    video.src = url
  })
}

/** Object-URL manager: central lifecycle so URLs are always revoked. */
const objectUrls = new Map<string, string>()

export function getObjectUrl(assetId: string, blob: Blob): string {
  let url = objectUrls.get(assetId)
  if (!url) {
    url = URL.createObjectURL(blob)
    objectUrls.set(assetId, url)
  }
  return url
}

export function releaseObjectUrl(assetId: string): void {
  const url = objectUrls.get(assetId)
  if (url) {
    URL.revokeObjectURL(url)
    objectUrls.delete(assetId)
  }
}

export function releaseAllObjectUrls(): void {
  for (const url of objectUrls.values()) URL.revokeObjectURL(url)
  objectUrls.clear()
}
