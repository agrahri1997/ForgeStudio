/**
 * Local Whisper Captions & Silence Review Engine (Stage 2 / v2.0.0).
 *
 * Bridges RMS silence detection (`dsp.ts`), deterministic 16 kHz mono audio
 * preprocessing (`resampleTo16kMono`), SubRip (`.srt`) formatting, and a strictly
 * SHA-256-verified active Whisper model in `LocalModelRegistry`.
 */
import type { Caption } from '@/engine/projects/schema'
import { detectSilenceIntervals, type SilenceInterval } from '@/engine/audio/dsp'
import { LocalModelRegistry, ModelVerificationError, sharedModelRegistry } from '@/engine/models/registry'
import { throwIfCancelled, uid, type CancelToken } from '@/shared/utils'

export const WHISPER_TARGET_SAMPLE_RATE = 16_000

export interface VoicedSegment {
  index: number
  startSec: number
  endSec: number
}

export interface WhisperSegmentDecoder {
  decodeSegment(
    channels: readonly Float32Array[],
    sampleRate: number,
    segment: VoicedSegment,
  ): Promise<string>
}

export interface SilenceReviewSummary {
  totalDurationSec: number
  silences: SilenceInterval[]
  silentDurationSec: number
  voicedSegments: VoicedSegment[]
}

export interface WhisperCaptionRunResult {
  cues: Caption[]
  silenceReview: SilenceReviewSummary
  modelId: string
  verifiedSha256: string
}

/** Mix multi-channel float PCM to mono and resample deterministically to 16 kHz for Whisper input. */
export function resampleTo16kMono(channels: readonly Float32Array[], sampleRate: number): Float32Array {
  const numChannels = channels.length
  const inFrames = channels[0]?.length ?? 0
  if (numChannels === 0 || inFrames === 0 || sampleRate <= 0) {
    return new Float32Array(0)
  }
  const mono = new Float32Array(inFrames)
  if (numChannels === 1) {
    mono.set(channels[0]!)
  } else {
    const invCh = 1 / numChannels
    for (let i = 0; i < inFrames; i++) {
      let sum = 0
      for (let c = 0; c < numChannels; c++) sum += channels[c]![i] ?? 0
      mono[i] = sum * invCh
    }
  }
  if (sampleRate === WHISPER_TARGET_SAMPLE_RATE) return mono

  const ratio = sampleRate / WHISPER_TARGET_SAMPLE_RATE
  const outLen = Math.max(1, Math.floor(inFrames / ratio))
  const out = new Float32Array(outLen)
  for (let i = 0; i < outLen; i++) {
    const srcPos = i * ratio
    const idx0 = Math.floor(srcPos)
    const idx1 = Math.min(inFrames - 1, idx0 + 1)
    const frac = srcPos - idx0
    out[i] = mono[idx0]! * (1 - frac) + mono[idx1]! * frac
  }
  return out
}

function formatSrtTimestamp(sec: number): string {
  const clamped = Math.max(0, sec)
  const totalMs = Math.round(clamped * 1000)
  const ms = totalMs % 1000
  const totalSec = Math.floor(totalMs / 1000)
  const s = totalSec % 60
  const totalMin = Math.floor(totalSec / 60)
  const m = totalMin % 60
  const h = Math.floor(totalMin / 60)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`
}

/** Export deterministic UTF-8 SubRip (`.srt`) subtitles from timeline captions. */
export function formatSrtCaptions(captions: readonly Caption[]): string {
  const sorted = [...captions].sort((a, b) => a.start - b.start)
  return sorted
    .map((c, idx) => {
      const clean = sanitizeCaptionText(c.text)
      return `${idx + 1}\n${formatSrtTimestamp(c.start)} --> ${formatSrtTimestamp(Math.max(c.start + 0.1, c.end))}\n${clean}`
    })
    .join('\n\n')
    .concat(sorted.length > 0 ? '\n' : '')
}

/** Scrub angle brackets, control chars, and long whitespace from ASR text before storing as captions. */
export function sanitizeCaptionText(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 240)
}

export function buildSilenceReview(
  channels: readonly Float32Array[],
  sampleRate: number,
  opts: { thresholdDb?: number; minSilenceMs?: number } = {},
): SilenceReviewSummary {
  const frames = channels[0]?.length ?? 0
  const totalDurationSec = sampleRate > 0 ? frames / sampleRate : 0
  if (frames === 0 || sampleRate <= 0) {
    return { totalDurationSec: 0, silences: [], silentDurationSec: 0, voicedSegments: [] }
  }

  const silences = detectSilenceIntervals(channels, sampleRate, opts)
  const silentDurationSec = silences.reduce((acc, s) => acc + Math.max(0, s.endSec - s.startSec), 0)

  const voicedSegments: VoicedSegment[] = []
  let cursor = 0
  let idx = 0
  for (const s of silences) {
    if (s.startSec > cursor + 0.08) {
      voicedSegments.push({ index: idx++, startSec: Number(cursor.toFixed(3)), endSec: Number(s.startSec.toFixed(3)) })
    }
    cursor = Math.max(cursor, s.endSec)
  }
  if (totalDurationSec > cursor + 0.08) {
    voicedSegments.push({ index: voicedSegments.length, startSec: Number(cursor.toFixed(3)), endSec: Number(totalDurationSec.toFixed(3)) })
  }

  return {
    totalDurationSec: Number(totalDurationSec.toFixed(3)),
    silences,
    silentDurationSec: Number(silentDurationSec.toFixed(3)),
    voicedSegments,
  }
}

export async function runLocalWhisperCaptions(
  channels: readonly Float32Array[],
  sampleRate: number,
  opts: {
    modelId: string
    decoder: WhisperSegmentDecoder
    registry?: LocalModelRegistry
    thresholdDb?: number
    minSilenceMs?: number
    cancelToken?: CancelToken
    onProgress?: (done: number, total: number) => void
  },
): Promise<WhisperCaptionRunResult> {
  const registry = opts.registry ?? sharedModelRegistry
  const active = registry.getActiveModel(opts.modelId)
  if (!active || active.manifest.task !== 'whisper-asr') {
    throw new ModelVerificationError(
      `Cannot run local transcription: Whisper model "${opts.modelId}" is not SHA-256 verified and active.`,
    )
  }

  throwIfCancelled(opts.cancelToken)
  const silenceReview = buildSilenceReview(channels, sampleRate, {
    thresholdDb: opts.thresholdDb,
    minSilenceMs: opts.minSilenceMs,
  })
  const pcm16k = resampleTo16kMono(channels, sampleRate)

  const cues: Caption[] = []
  const total = silenceReview.voicedSegments.length
  for (let i = 0; i < total; i++) {
    throwIfCancelled(opts.cancelToken)
    const seg = silenceReview.voicedSegments[i]!
    const startSample = Math.max(0, Math.floor(seg.startSec * WHISPER_TARGET_SAMPLE_RATE))
    const endSample = Math.max(startSample, Math.floor(seg.endSec * WHISPER_TARGET_SAMPLE_RATE))
    const sliced = [pcm16k.subarray(startSample, endSample)]

    const rawText = await opts.decoder.decodeSegment(sliced, WHISPER_TARGET_SAMPLE_RATE, seg)
    throwIfCancelled(opts.cancelToken)
    const clean = sanitizeCaptionText(rawText)
    if (clean.length > 0) {
      cues.push({
        id: uid('cap'),
        start: seg.startSec,
        end: seg.endSec,
        text: clean,
      })
    }
    opts.onProgress?.(i + 1, total)
  }

  return {
    cues,
    silenceReview,
    modelId: active.manifest.id,
    verifiedSha256: active.verifiedSha256,
  }
}
