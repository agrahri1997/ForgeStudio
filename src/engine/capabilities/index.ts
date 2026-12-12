/**
 * Adaptive media engine: capability-based engine selector.
 * Detects real codec/container support via actual configuration checks —
 * never assumes that a browser name proves codec support.
 */
import { loadMediaEngine } from '@/engine/media/media-engine'

export interface MediaCapabilities {
  webCodecs: boolean
  offscreenCanvas: boolean
  showSaveFilePicker: boolean
  opfs: boolean
  indexedDB: boolean
  webWorker: boolean
  /** True once full mediabunny codec matrix has been probed lazily. */
  codecProbed?: boolean
  videoEncoders: Record<VideoEncodeTarget, boolean>
  audioEncoders: Record<'aac' | 'opus', boolean>
  decoders: {
    avc: boolean
    hevc: boolean
    vp9: boolean
    vp8: boolean
    av1: boolean
    aac: boolean
    opus: boolean
    mp3: boolean
  }
  storageQuota: number | null
  hardwareConcurrency: number
  deviceMemoryGB: number | null
}

export type VideoEncodeTarget = 'mp4-avc' | 'webm-vp9' | 'webm-vp8' | 'webm-av1' | 'mp4-hevc'

export const ENCODE_TARGETS: { id: VideoEncodeTarget; label: string; container: 'mp4' | 'webm'; description: string }[] = [
  { id: 'mp4-avc', label: 'MP4 · H.264', container: 'mp4', description: 'Best compatibility for sharing and social platforms.' },
  { id: 'webm-vp9', label: 'WebM · VP9', container: 'webm', description: 'Open codec, good quality. Works in Chrome, Edge, Firefox.' },
  { id: 'webm-vp8', label: 'WebM · VP8', container: 'webm', description: 'Open codec, fastest encode, slightly lower quality.' },
  { id: 'webm-av1', label: 'WebM · AV1', container: 'webm', description: 'Most efficient codec; slower to encode.' },
]

let cached: MediaCapabilities | null = null

/** Lightweight zero-mediabunny runtime probe for initial Home boot. */
export async function detectBasicCapabilities(): Promise<MediaCapabilities> {
  if (cached) return cached
  let quota: number | null
  try {
    const est = await navigator.storage?.estimate?.()
    quota = est?.quota ?? null
  } catch {
    quota = null
  }
  const hasWebCodecs = typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined'
  const probeWebCodecs = async (codec: string): Promise<boolean> => {
    if (!hasWebCodecs || typeof VideoEncoder.isConfigSupported !== 'function') return false
    try {
      const res = await VideoEncoder.isConfigSupported({ codec, width: 1280, height: 720, framerate: 30 })
      return !!res.supported
    } catch {
      return false
    }
  }
  return {
    webCodecs: hasWebCodecs,
    offscreenCanvas: typeof OffscreenCanvas !== 'undefined',
    showSaveFilePicker: typeof window !== 'undefined' && 'showSaveFilePicker' in window,
    opfs: typeof navigator !== 'undefined' && !!navigator.storage?.getDirectory,
    indexedDB: typeof indexedDB !== 'undefined',
    webWorker: typeof Worker !== 'undefined',
    codecProbed: false,
    videoEncoders: {
      'mp4-avc': await probeWebCodecs('avc1.42001f'),
      'webm-vp9': await probeWebCodecs('vp09.00.10.08'),
      'webm-vp8': await probeWebCodecs('vp8'),
      'webm-av1': false,
      'mp4-hevc': false,
    },
    audioEncoders: { aac: false, opus: false },
    decoders: { avc: false, hevc: false, vp9: false, vp8: false, av1: false, aac: false, opus: false, mp3: false },
    storageQuota: quota,
    hardwareConcurrency: navigator.hardwareConcurrency || 4,
    deviceMemoryGB: (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? null,
  }
}

export async function detectCapabilities(force = false): Promise<MediaCapabilities> {
  if (cached && !force) return cached
  const { canEncodeVideo, canEncodeAudio, canDecode } = await loadMediaEngine()
  const enc = async (codec: Parameters<typeof canEncodeVideo>[0], w = 1280, h = 720) => {
    try {
      return await canEncodeVideo(codec, { width: w, height: h, frameRate: 30 })
    } catch {
      return false
    }
  }
  const encA = async (codec: 'aac' | 'opus') => {
    try {
      return await canEncodeAudio(codec)
    } catch {
      return false
    }
  }
  const dec = async (codec: Parameters<typeof canDecode>[0]) => {
    try {
      return await canDecode(codec)
    } catch {
      return false
    }
  }

  let quota: number | null
  try {
    const est = await navigator.storage?.estimate?.()
    quota = est?.quota ?? null
  } catch {
    quota = null
  }

  cached = {
    webCodecs: typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined',
    offscreenCanvas: typeof OffscreenCanvas !== 'undefined',
    showSaveFilePicker: typeof window !== 'undefined' && 'showSaveFilePicker' in window,
    opfs: typeof navigator !== 'undefined' && !!navigator.storage?.getDirectory,
    indexedDB: typeof indexedDB !== 'undefined',
    webWorker: typeof Worker !== 'undefined',
    codecProbed: true,
    videoEncoders: {
      'mp4-avc': await enc('avc'),
      'webm-vp9': await enc('vp9'),
      'webm-vp8': await enc('vp8'),
      'webm-av1': await enc('av1'),
      'mp4-hevc': await enc('hevc'),
    },
    audioEncoders: {
      aac: await encA('aac'),
      opus: await encA('opus'),
    },
    decoders: {
      avc: await dec('avc'),
      hevc: await dec('hevc'),
      vp9: await dec('vp9'),
      vp8: await dec('vp8'),
      av1: await dec('av1'),
      aac: await dec('aac'),
      opus: await dec('opus'),
      mp3: await dec('mp3'),
    },
    storageQuota: quota,
    hardwareConcurrency: navigator.hardwareConcurrency || 4,
    deviceMemoryGB: (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? null,
  }
  return cached
}

export function bestVideoTarget(caps: MediaCapabilities): VideoEncodeTarget | null {
  const order: VideoEncodeTarget[] = ['mp4-avc', 'webm-vp9', 'webm-vp8', 'webm-av1']
  for (const t of order) {
    if (caps.videoEncoders[t]) return t
  }
  return null
}

export function canExportVideo(caps: MediaCapabilities): boolean {
  return bestVideoTarget(caps) !== null && caps.webCodecs
}

export function bestAudioCodec(caps: MediaCapabilities, container: 'mp4' | 'webm'): 'aac' | 'opus' | null {
  if (container === 'mp4') {
    if (caps.audioEncoders.aac) return 'aac'
    // Opus-in-MP4 is legal and mediabunny supports writing it.
    if (caps.audioEncoders.opus) return 'opus'
    return null
  }
  return caps.audioEncoders.opus ? 'opus' : null
}
