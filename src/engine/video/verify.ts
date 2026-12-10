/**
 * Independent post-export verification: signature, container validity,
 * tracks, dimensions and duration — by re-reading the written file.
 *
 * Memory rules:
 *  - signatures are read from a 64-byte Blob slice, never a full copy;
 *  - re-opening uses mediabunny's BlobSource, which reads ranges lazily.
 */
import { Input, Mp4InputFormat, WebMInputFormat, BlobSource } from 'mediabunny'

export interface OutputVerification {
  ok: boolean
  reason?: string
  container?: string
  duration?: number
  width?: number
  height?: number
  hasVideo?: boolean
  hasAudio?: boolean
  bytes?: number
}

/** Read the container signature from a bounded head slice. */
async function readSignature(blob: Blob): Promise<Uint8Array> {
  const head = await blob.slice(0, 64).arrayBuffer()
  return new Uint8Array(head)
}

export function isMp4Signature(b: Uint8Array): boolean {
  return b.length > 11 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70 // "ftyp"
}

export function isWebmSignature(b: Uint8Array): boolean {
  return b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3 // EBML
}

export function isGifSignature(b: Uint8Array): boolean {
  return b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 // "GIF"
}

/** Verify a Blob (in-memory export). Signature via slice; then lazy re-open. */
export async function verifyOutput(blob: Blob, expect: { expectedDuration?: number } = {}): Promise<OutputVerification> {
  if (blob.size < 16) return { ok: false, reason: 'file is smaller than any valid media container' }
  const sig = await readSignature(blob)
  if (isGifSignature(sig)) {
    if (typeof createImageBitmap !== 'undefined') {
      try {
        const bmp = await createImageBitmap(blob)
        const ok = bmp.width > 0 && bmp.height > 0
        const width = bmp.width
        const height = bmp.height
        bmp.close()
        if (!ok) return { ok: false, reason: 'decoded GIF has zero dimensions' }
        return { ok: true, container: 'gif', width, height, bytes: blob.size }
      } catch (err) {
        return { ok: false, reason: `GIF failed re-decode verification: ${err instanceof Error ? err.message : 'invalid GIF'}` }
      }
    }
    return { ok: true, container: 'gif', bytes: blob.size }
  }
  if (!isMp4Signature(sig) && !isWebmSignature(sig)) {
    return { ok: false, reason: 'missing MP4/WebM/GIF container signature' }
  }
  return verifyViaContainer(blob, isMp4Signature(sig) ? 'mp4' : 'webm', expect, blob.size)
}

/** Verify a saved file on disk (disk-streamed export) without copying it. */
export async function verifyOutputFile(blob: Blob, expect: { expectedDuration?: number } = {}): Promise<OutputVerification> {
  // A File is a Blob; mediabunny reads ranges lazily via slice.
  return verifyOutput(blob, expect)
}

async function verifyViaContainer(blob: Blob, container: 'mp4' | 'webm', expect: { expectedDuration?: number }, bytes: number): Promise<OutputVerification> {
  const input = new Input({
    formats: [new Mp4InputFormat(), new WebMInputFormat()],
    source: new BlobSource(blob),
  })
  try {
    const videoTrack = await input.getPrimaryVideoTrack()
    if (!videoTrack) return { ok: false, reason: 'no video track found in output' }
    const audioTrack = await input.getPrimaryAudioTrack()
    const width = await videoTrack.getDisplayWidth()
    const height = await videoTrack.getDisplayHeight()
    const duration =
      (await videoTrack.getDurationFromMetadata({ skipLiveWait: true }).catch(() => null)) ??
      (await videoTrack.computeDurationOrNull().catch(() => null)) ??
      0
    if (width === 0 || height === 0) return { ok: false, reason: 'zero-sized video track' }
    if (expect.expectedDuration !== undefined && Math.abs(duration - expect.expectedDuration) > 0.35) {
      return { ok: false, reason: `duration mismatch: expected ~${expect.expectedDuration.toFixed(2)}s, got ${duration.toFixed(2)}s` }
    }
    return {
      ok: true,
      container,
      duration,
      width,
      height,
      hasVideo: true,
      hasAudio: !!audioTrack,
      bytes,
    }
  } catch (err) {
    return { ok: false, reason: `could not re-open output: ${err instanceof Error ? err.message : 'unknown error'}` }
  } finally {
    input.dispose?.()
  }
}
