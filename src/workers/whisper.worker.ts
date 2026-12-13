/**
 * Off-Main-Thread Local Whisper Inference & Cache Worker (`src/workers/whisper.worker.ts`).
 *
 * Strictly zero external network fetches in Offline-Strict mode; verifies SHA-256
 * model digests via `LocalModelRegistry` before activating weights, resamples
 * PCM to 16 kHz mono, cooperates with mid-run cancellation, and purges OPFS cache on request.
 */
import type { Caption } from '@/engine/projects/schema'
import {
  LocalModelRegistry,
  type ModelManifestEntry,
  ModelVerificationError,
} from '@/engine/models/registry'
import {
  buildSilenceReview,
  runLocalWhisperCaptions,
  type SilenceReviewSummary,
  type WhisperSegmentDecoder,
} from '@/engine/audio/whisper-captions'
import { scrubSensitiveText } from '@/engine/workflows/validator'

export type WhisperWorkerRequest =
  | { id: number; type: 'activateModel'; modelId: ModelManifestEntry['id']; bytes: ArrayBuffer; customManifest?: ModelManifestEntry }
  | { id: number; type: 'restoreCached'; modelId: ModelManifestEntry['id'] }
  | {
      id: number
      type: 'transcribe'
      modelId: ModelManifestEntry['id']
      sampleRate: number
      channels: Float32Array[]
      thresholdDb?: number
      minSilenceMs?: number
    }
  | { id: number; type: 'analyzeSilence'; sampleRate: number; channels: Float32Array[]; thresholdDb?: number; minSilenceMs?: number }
  | { id: number; type: 'cancel'; targetId: number }
  | { id: number; type: 'purgeCache' }

export type WhisperWorkerResponse =
  | { id: number; ok: true; type: 'progress'; done: number; total: number }
  | {
      id: number
      ok: true
      type: 'done'
      activatedModelId?: string
      verifiedSha256?: string
      cues?: Caption[]
      silenceReview?: SilenceReviewSummary
      purgedCount?: number
    }
  | { id: number; ok: false; type: 'error'; error: string }

const workerRegistry = new LocalModelRegistry()
const cancelTokens = new Map<number, { cancelled: boolean }>()

export function createWorkerRegistryForTest(): LocalModelRegistry {
  return workerRegistry
}

export async function handleWhisperWorkerMessage(
  req: WhisperWorkerRequest,
  opts: {
    registry?: LocalModelRegistry
    decoder?: WhisperSegmentDecoder
    onProgress?: (done: number, total: number) => void
  } = {},
): Promise<WhisperWorkerResponse> {
  const reg = opts.registry ?? workerRegistry
  try {
    if (req.type === 'cancel') {
      const tok = cancelTokens.get(req.targetId)
      if (tok) tok.cancelled = true
      return { id: req.id, ok: true, type: 'done' }
    }

    if (req.type === 'purgeCache') {
      const purgedCount = await reg.purgeModelCacheAsync()
      return { id: req.id, ok: true, type: 'done', purgedCount }
    }

    if (req.type === 'activateModel') {
      if (req.customManifest) reg.registerManifest(req.customManifest)
      const record = await reg.verifyAndActivateModel(req.modelId, new Uint8Array(req.bytes), { persistToCache: true })
      return {
        id: req.id,
        ok: true,
        type: 'done',
        activatedModelId: record.manifest.id,
        verifiedSha256: record.verifiedSha256,
      }
    }

    if (req.type === 'restoreCached') {
      const restored = await reg.restoreFromCache(req.modelId)
      return {
        id: req.id,
        ok: true,
        type: 'done',
        ...(restored ? { activatedModelId: restored.manifest.id, verifiedSha256: restored.verifiedSha256 } : {}),
      }
    }

    if (req.type === 'analyzeSilence') {
      const silenceReview = buildSilenceReview(req.channels, req.sampleRate, {
        thresholdDb: req.thresholdDb,
        minSilenceMs: req.minSilenceMs,
      })
      return { id: req.id, ok: true, type: 'done', silenceReview }
    }

    if (req.type === 'transcribe') {
      const token = { cancelled: false }
      cancelTokens.set(req.id, token)
      try {
        const active = reg.getActiveModel(req.modelId)
        if (!active) {
          throw new ModelVerificationError(
            `Whisper model "${req.modelId}" is not loaded & SHA-256 verified yet. Verify local weights in Settings first.`,
          )
        }
        const decoder: WhisperSegmentDecoder = opts.decoder ?? {
          // Without an external decoder runtime bound, report honest unsupported runtime rather than fabricating speech text.
          async decodeSegment() {
            throw new ModelVerificationError(
              'Whisper ONNX/WASM execution engine is not attached in this environment; export silent-trimmed timeline or bind native Whisper runtime.',
            )
          },
        }
        const res = await runLocalWhisperCaptions(req.channels, req.sampleRate, {
          modelId: req.modelId,
          registry: reg,
          decoder,
          thresholdDb: req.thresholdDb,
          minSilenceMs: req.minSilenceMs,
          cancelToken: token,
          onProgress: opts.onProgress,
        })
        return {
          id: req.id,
          ok: true,
          type: 'done',
          activatedModelId: res.modelId,
          verifiedSha256: res.verifiedSha256,
          cues: res.cues,
          silenceReview: res.silenceReview,
        }
      } finally {
        cancelTokens.delete(req.id)
      }
    }

    return { id: (req as { id: number }).id, ok: false, type: 'error', error: 'Unsupported Whisper worker message.' }
  } catch (err) {
    return {
      id: req.id,
      ok: false,
      type: 'error',
      error: scrubSensitiveText(err instanceof Error ? err.message : 'Whisper worker failed'),
    }
  }
}

const isWorkerScope =
  typeof WorkerGlobalScope !== 'undefined' && typeof self !== 'undefined' && self instanceof WorkerGlobalScope

if (isWorkerScope) {
  self.onmessage = (ev: MessageEvent<WhisperWorkerRequest>) => {
    const req = ev.data
    void handleWhisperWorkerMessage(req, {
      onProgress(done, total) {
        self.postMessage({ id: req.id, ok: true, type: 'progress', done, total } satisfies WhisperWorkerResponse)
      },
    }).then((res) => {
      self.postMessage(res)
    })
  }
}
