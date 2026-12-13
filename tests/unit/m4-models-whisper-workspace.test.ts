// @vitest-environment node
/**
 * Stage 2 Verification:
 *   - Immutable Revision-Pinned Model Registry (zero placeholder SHA-256 digests)
 *   - OPFS / Cache Storage Restore & Atomic Purge
 *   - Local Whisper 16 kHz Resampling, SRT Export, Worker Cancellation & Silence Review
 *   - Local Disk Workspace Sandboxing
 */
import { describe, expect, it } from 'vitest'
import {
  BUILTIN_MODEL_MANIFESTS,
  LocalModelRegistry,
  MemoryModelCacheStorage,
  ModelVerificationError,
  OfflineModeBlockedError,
  classifyHardwareCapabilityTier,
  hashModelBytes,
} from '@/engine/models/registry'
import {
  WHISPER_TARGET_SAMPLE_RATE,
  buildSilenceReview,
  formatSrtCaptions,
  resampleTo16kMono,
  runLocalWhisperCaptions,
  sanitizeCaptionText,
} from '@/engine/audio/whisper-captions'
import { handleWhisperWorkerMessage } from '@/workers/whisper.worker'
import {
  LocalDiskWorkspace,
  MemoryDiskDirectoryAdapter,
  WorkspacePathError,
} from '@/engine/storage/disk-workspace'

function makeSpeechWithSilenceWav(sampleRate = 48000): Float32Array {
  const n = Math.round(sampleRate * 2.4)
  const buf = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate
    if (t < 0.8 || t >= 1.6) {
      buf[i] = 0.2 * Math.sin(2 * Math.PI * 440 * t)
    } else {
      buf[i] = 0
    }
  }
  return buf
}

describe('Stage 2 Pinned Model Registry, OPFS Cache, Whisper Worker & Captions', () => {
  it('ships only immutable commit-pinned HF manifests with non-placeholder SHA-256 digests and OSS notices', () => {
    const banned = new Set([
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      '2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae',
      '8f434346648f6b96df89dda901c5176b10a6d83961dd3c1ac88b59b2dc327aa4',
    ])
    expect(BUILTIN_MODEL_MANIFESTS.length).toBeGreaterThanOrEqual(4)
    for (const m of BUILTIN_MODEL_MANIFESTS) {
      expect(/^[a-f0-9]{64}$/.test(m.sha256)).toBe(true)
      expect(banned.has(m.sha256)).toBe(false)
      expect(/^[a-f0-9]{40}$/.test(m.revision)).toBe(true)
      expect(m.url.startsWith('https://huggingface.co/')).toBe(true)
      expect(m.url).toContain(m.revision)
      expect(m.noticeText.length).toBeGreaterThan(10)
    }
  })

  it('blocks remote fetches in Offline-Strict, verifies OPFS cache digests, and purges atomically', async () => {
    const cache = new MemoryModelCacheStorage()
    const reg = new LocalModelRegistry(BUILTIN_MODEL_MANIFESTS, cache)
    expect(reg.getNetworkMode()).toBe('offline-strict')

    await expect(
      reg.fetchAndVerifyRemoteModel('whisper-tiny-en-q8', async () => new Uint8Array(10)),
    ).rejects.toThrow(OfflineModeBlockedError)

    const sampleWeights = new TextEncoder().encode('deterministic-whisper-weights-v2')
    const expectedHash = await hashModelBytes(sampleWeights)
    const rev = '5359861c739e955e79d9a303bcbc70fb988958b1'
    reg.registerManifest({
      id: 'whisper-tiny-en-q8',
      name: 'Test Whisper Tiny',
      task: 'whisper-asr',
      publisher: 'ggerganov/whisper.cpp',
      version: '1.7.4',
      revision: rev,
      url: `https://huggingface.co/ggerganov/whisper.cpp/resolve/${rev}/ggml-tiny.en-q8_0.bin`,
      license: 'MIT',
      licenseUrl: `https://huggingface.co/ggerganov/whisper.cpp/blob/${rev}/LICENSE`,
      noticeText: 'MIT License',
      byteSize: sampleWeights.byteLength,
      sha256: expectedHash,
      recommendedTier: 'Tier B',
      minRamGb: 2,
    })

    // Rejects tampered buffer before activation
    const tampered = new Uint8Array(sampleWeights)
    tampered[0] ^= 0xff
    await expect(reg.verifyAndActivateModel('whisper-tiny-en-q8', tampered, { persistToCache: true })).rejects.toThrow(
      ModelVerificationError,
    )
    expect(reg.isVerifiedActive('whisper-tiny-en-q8')).toBe(false)

    // Exact match activates cleanly and stores in cache; corrupting cache auto-evicts on restore
    const active = await reg.verifyAndActivateModel('whisper-tiny-en-q8', sampleWeights, { persistToCache: true })
    expect(active.verifiedSha256).toBe(expectedHash)
    expect(await reg.listCachedModelIds()).toContain('whisper-tiny-en-q8')

    await cache.put('whisper-tiny-en-q8', tampered)
    expect(await reg.restoreFromCache('whisper-tiny-en-q8')).toBeNull()
    expect(await cache.get('whisper-tiny-en-q8')).toBeNull()

    // Re-activate cleanly then verify async purge clears both memory and cache
    await reg.verifyAndActivateModel('whisper-tiny-en-q8', sampleWeights, { persistToCache: true })
    expect(await reg.purgeModelCacheAsync()).toBe(1)
    expect(reg.isVerifiedActive('whisper-tiny-en-q8')).toBe(false)
    expect((await reg.listCachedModelIds()).length).toBe(0)
  })

  it('classifies hardware capability tiers accurately', () => {
    expect(classifyHardwareCapabilityTier({ hasWebGpu: true, hasShaderF16: true, hasWebGl2: true, deviceMemoryGb: 8 })).toBe('Tier S')
    expect(classifyHardwareCapabilityTier({ hasWebGpu: false, hasWebGl2: true, deviceMemoryGb: 4 })).toBe('Tier A')
    expect(classifyHardwareCapabilityTier({ hasWebGpu: true, hasShaderF16: true, hasWebGl2: true, deviceMemoryGb: 1 })).toBe('Tier B')
    expect(classifyHardwareCapabilityTier({ hasWebGpu: false, hasWebGl2: false, deviceMemoryGb: 2, cores: 1 })).toBe('Unsupported')
  })

  it('resamples 48 kHz stereo to 16 kHz mono, runs Whisper worker & SRT export, and supports mid-run cancel', async () => {
    const cache = new MemoryModelCacheStorage()
    const reg = new LocalModelRegistry(BUILTIN_MODEL_MANIFESTS, cache)
    const chL = makeSpeechWithSilenceWav(48000)
    const chR = new Float32Array(chL)
    const resampled = resampleTo16kMono([chL, chR], 48000)
    expect(resampled.length).toBe(Math.round(2.4 * WHISPER_TARGET_SAMPLE_RATE))

    // Refuses unverified model in worker
    const unverifiedRes = await handleWhisperWorkerMessage(
      { id: 1, type: 'transcribe', modelId: 'whisper-tiny-en-q8', sampleRate: 48000, channels: [chL] },
      { registry: reg },
    )
    expect(unverifiedRes.ok).toBe(false)

    // Activate valid pinned test weights via worker
    const weights = new TextEncoder().encode('whisper-worker-weights-ok')
    const rev = '5359861c739e955e79d9a303bcbc70fb988958b1'
    const actRes = await handleWhisperWorkerMessage(
      {
        id: 2,
        type: 'activateModel',
        modelId: 'whisper-tiny-en-q8',
        bytes: weights.buffer,
        customManifest: {
          id: 'whisper-tiny-en-q8',
          name: 'Verified Whisper',
          task: 'whisper-asr',
          publisher: 'ggerganov/whisper.cpp',
          version: '1.7.4',
          revision: rev,
          url: `https://huggingface.co/ggerganov/whisper.cpp/resolve/${rev}/ggml-tiny.en-q8_0.bin`,
          license: 'MIT',
          licenseUrl: `https://huggingface.co/ggerganov/whisper.cpp/blob/${rev}/LICENSE`,
          noticeText: 'MIT License',
          byteSize: weights.byteLength,
          sha256: await hashModelBytes(weights),
          recommendedTier: 'Tier B',
          minRamGb: 2,
        },
      },
      { registry: reg },
    )
    expect(actRes.ok).toBe(true)

    const revRes = buildSilenceReview([chL], 48000)
    expect(revRes.silences.length).toBe(1)
    expect(revRes.voicedSegments.length).toBe(2)

    const workerOk = await handleWhisperWorkerMessage(
      { id: 3, type: 'transcribe', modelId: 'whisper-tiny-en-q8', sampleRate: 48000, channels: [chL] },
      {
        registry: reg,
        decoder: {
          decodeSegment: async (_ch, sr, seg) => {
            expect(sr).toBe(16_000)
            return seg.index === 0 ? '<script>evil</script>First phrase' : 'Second phrase'
          },
        },
      },
    )
    expect(workerOk.ok).toBe(true)
    if (workerOk.ok && workerOk.type === 'done' && workerOk.cues) {
      expect(workerOk.cues.map((c) => c.text)).toEqual(['evilFirst phrase', 'Second phrase'])
      const srt = formatSrtCaptions(workerOk.cues)
      expect(srt).toContain('00:00:00,000 --> ')
      expect(srt).toContain('Second phrase')
    }

    expect(sanitizeCaptionText('<b>Hi</b>\t\nThere')).toBe('Hi There')

    // Direct cancellation test
    const token = { cancelled: false }
    await expect(
      runLocalWhisperCaptions([chL], 48000, {
        modelId: 'whisper-tiny-en-q8',
        registry: reg,
        cancelToken: token,
        decoder: {
          decodeSegment: async () => {
            token.cancelled = true
            return 'partial'
          },
        },
      }),
    ).rejects.toThrow(/cancel/i)
  })

  it('sandboxes LocalDiskWorkspace writes/reads, blocks secrets & traversal, and cleans scratch files', async () => {
    const adapter = new MemoryDiskDirectoryAdapter('client-folder')
    const ws = new LocalDiskWorkspace(adapter)

    await ws.writeContractFile('recipes/social.fsrecipe.json', '{"kind":"fsrecipe","id":"ok"}')
    expect(await ws.readContractFile('recipes/social.fsrecipe.json')).toContain('fsrecipe')

    await expect(ws.writeContractFile('../outside.fsrecipe.json', '{}')).rejects.toThrow(WorkspacePathError)
    await expect(ws.writeContractFile('.git/hooks.fsrecipe.json', '{}')).rejects.toThrow(WorkspacePathError)
    await expect(ws.writeContractFile('notes.txt', 'not-a-contract')).rejects.toThrow(WorkspacePathError)
    await expect(ws.writeContractFile('leak.fsproject.json', '{"key":"sk-test-1234567890abcdef123456"}')).rejects.toThrow()

    const scratchRel = await ws.writeScratch('temp-chunk.bin', 'scratch')
    expect(await ws.listFiles()).toContain(scratchRel)
    expect(await ws.cleanupScratch()).toBe(1)
    expect(await ws.listFiles()).not.toContain(scratchRel)
  })
})
