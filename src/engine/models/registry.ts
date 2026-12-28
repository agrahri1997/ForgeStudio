/**
 * SHA-256 Verified Local AI Model Registry, OPFS Cache & Hardware Capability Tiering.
 *
 * Security & Privacy Invariants:
 *  - Network mode defaults to `'offline-strict'` (zero remote downloads).
 *  - All built-in manifests pin immutable upstream git commit revisions, exact URLs,
 *    exact verified LFS SHA-256 digests, and per-artifact OSS license + NOTICE info.
 *  - Placeholder hashes (e.g., empty-string SHA-256) and unverified models are rejected.
 *  - Cached OPFS buffers are re-verified via SHA-256 before every activation.
 *  - Purge clears in-memory AND OPFS cached model weights atomically (`0 KB` in initial `dist/`).
 */
import { createSha256, sha256Final, sha256Update, toHex } from '@/engine/media/sha256'
import { setTelemetryNetworkMode } from '@/engine/render/backend-state'

export type NetworkMode = 'offline-strict' | 'opt-in-models' | 'byok-assisted'
export type ModelLicense = 'MIT' | 'Apache-2.0' | 'BSD-3-Clause'
export type CapabilityTierId = 'Tier S' | 'Tier A' | 'Tier B' | 'Unsupported'

export interface ModelManifestEntry {
  id:
    | 'whisper-tiny-en-q8'
    | 'whisper-base-en-q8'
    | 'whisper-tiny-en-onnx-enc'
    | 'whisper-tiny-en-onnx-dec'
    | 'realesr-animevideov3'
    | 'realesr-general-x4v3'
    | 'migan-inpaint-v2-onnx'
  name: string
  task: 'whisper-asr' | 'video-upscale' | 'image-inpaint'
  publisher: string
  version: string
  revision: string
  url: string
  license: ModelLicense
  licenseUrl: string
  noticeText: string
  byteSize: number
  sha256: string
  recommendedTier: CapabilityTierId
  minRamGb: number
}

export interface ActivatedModelRecord {
  manifest: ModelManifestEntry
  activatedAt: number
  verifiedSha256: string
  bytes: Uint8Array
}

export interface TierBenchmarkProfile {
  tier: CapabilityTierId
  label: string
  webgpuRequired: boolean
  f16Preferred: boolean
  maxTilePx: number
  whisperSpeedFactor: string
}

export interface ModelCacheStorage {
  get(modelId: string): Promise<Uint8Array | null>
  put(modelId: string, bytes: Uint8Array): Promise<void>
  delete(modelId: string): Promise<boolean>
  clear(): Promise<number>
  keys(): Promise<string[]>
}

export class OfflineModeBlockedError extends Error {
  constructor(message = 'Remote model download blocked: Network mode is set to Offline-Strict.') {
    super(message)
    this.name = 'OfflineModeBlockedError'
  }
}

export class ModelVerificationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ModelVerificationError'
  }
}

const ALLOWED_LICENSES = new Set<string>(['MIT', 'Apache-2.0', 'BSD-3-Clause'])
const ALLOWED_MODEL_HOSTS = new Set<string>(['huggingface.co'])
const KNOWN_PLACEHOLDER_HASHES = new Set<string>([
  'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', // SHA-256("")
  '2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae', // SHA-256("foo")
  '0000000000000000000000000000000000000000000000000000000000000000',
])

const WHISPER_CPP_REV = '5359861c739e955e79d9a303bcbc70fb988958b1'
const XENOVA_TINY_REV = '79fb389fc764e7c395bd330e9531d9d32ada7049'
const REALESR_ANIME_REV = '7fe53bdda3fb91b3c38d8d15053e788f2e57b3bd'
const REALESR_GENERAL_REV = 'c6a971706797c7502945a2b4c4274fce4900d4ab'
const MIGAN_ONNX_REV = '9c2a4615bb12ab02b90f13cd5ea2db14bf5bc9d2'

/**
 * Immutable commit-pinned, verified Hugging Face LFS manifests.
 * Every digest and byte count below was resolved from the upstream LFS pointer metadata
 * (`huggingface.co/api/models/.../tree/<rev>`). Zero binary weights ship in `dist/`.
 */
export const BUILTIN_MODEL_MANIFESTS: readonly ModelManifestEntry[] = [
  {
    id: 'whisper-tiny-en-q8',
    name: 'Whisper Tiny EN (ggml Q8_0)',
    task: 'whisper-asr',
    publisher: 'ggerganov/whisper.cpp (OpenAI Whisper MIT)',
    version: '1.7.4',
    revision: WHISPER_CPP_REV,
    url: `https://huggingface.co/ggerganov/whisper.cpp/resolve/${WHISPER_CPP_REV}/ggml-tiny.en-q8_0.bin`,
    license: 'MIT',
    licenseUrl: `https://huggingface.co/ggerganov/whisper.cpp/blob/${WHISPER_CPP_REV}/LICENSE`,
    noticeText: 'MIT License — Copyright (c) 2023-2025 Georgi Gerganov / whisper.cpp & OpenAI Whisper authors.',
    byteSize: 43_550_795,
    sha256: '5bc2b3860aa151a4c6e7bb095e1fcce7cf12c7b020ca08dcec0c6d018bb7dd94',
    recommendedTier: 'Tier B',
    minRamGb: 2,
  },
  {
    id: 'whisper-base-en-q8',
    name: 'Whisper Base EN (ggml Q8_0)',
    task: 'whisper-asr',
    publisher: 'ggerganov/whisper.cpp (OpenAI Whisper MIT)',
    version: '1.7.4',
    revision: WHISPER_CPP_REV,
    url: `https://huggingface.co/ggerganov/whisper.cpp/resolve/${WHISPER_CPP_REV}/ggml-base.en-q8_0.bin`,
    license: 'MIT',
    licenseUrl: `https://huggingface.co/ggerganov/whisper.cpp/blob/${WHISPER_CPP_REV}/LICENSE`,
    noticeText: 'MIT License — Copyright (c) 2023-2025 Georgi Gerganov / whisper.cpp & OpenAI Whisper authors.',
    byteSize: 81_781_811,
    sha256: 'a4d4a0768075e13cfd7e19df3ae2dbc4a68d37d36a7dad45e8410c9a34f8c87e',
    recommendedTier: 'Tier A',
    minRamGb: 4,
  },
  {
    id: 'whisper-tiny-en-onnx-enc',
    name: 'Whisper Tiny EN Encoder (ONNX Q8)',
    task: 'whisper-asr',
    publisher: 'Xenova/whisper-tiny.en (Transformers.js ONNX)',
    version: '1.0.0',
    revision: XENOVA_TINY_REV,
    url: `https://huggingface.co/Xenova/whisper-tiny.en/resolve/${XENOVA_TINY_REV}/onnx/encoder_model_quantized.onnx`,
    license: 'Apache-2.0',
    licenseUrl: `https://huggingface.co/Xenova/whisper-tiny.en/blob/${XENOVA_TINY_REV}/README.md`,
    noticeText: 'Apache-2.0 License — Xenova ONNX conversion of MIT-licensed OpenAI Whisper Tiny EN.',
    byteSize: 10_124_913,
    sha256: '8cc3c6f8563d1b3fbd2c5af9f64c2bed8b020bc593c402d1ef53b9f08fbf1b90',
    recommendedTier: 'Tier S',
    minRamGb: 4,
  },
  {
    id: 'whisper-tiny-en-onnx-dec',
    name: 'Whisper Tiny EN Merged Decoder (ONNX Q8)',
    task: 'whisper-asr',
    publisher: 'Xenova/whisper-tiny.en (Transformers.js ONNX)',
    version: '1.0.0',
    revision: XENOVA_TINY_REV,
    url: `https://huggingface.co/Xenova/whisper-tiny.en/resolve/${XENOVA_TINY_REV}/onnx/decoder_model_merged_quantized.onnx`,
    license: 'Apache-2.0',
    licenseUrl: `https://huggingface.co/Xenova/whisper-tiny.en/blob/${XENOVA_TINY_REV}/README.md`,
    noticeText: 'Apache-2.0 License — Xenova ONNX conversion of MIT-licensed OpenAI Whisper Tiny EN.',
    byteSize: 30_727_382,
    sha256: 'dbb2e063b7fbc41d9803b9698f93ecb035c50cbb3fb87b56cb131e4a5eb99059',
    recommendedTier: 'Tier S',
    minRamGb: 4,
  },
  {
    id: 'realesr-animevideov3',
    name: 'Real-ESRGAN AnimeVideo v3 (Compact)',
    task: 'video-upscale',
    publisher: 'xinntao/Real-ESRGAN (BSD-3-Clause mirror)',
    version: '0.2.5.0',
    revision: REALESR_ANIME_REV,
    url: `https://huggingface.co/Mitroshenkov87/voxprint-mirror-realesr-animevideov3/resolve/${REALESR_ANIME_REV}/realesr-animevideov3.pth`,
    license: 'BSD-3-Clause',
    licenseUrl: `https://huggingface.co/Mitroshenkov87/voxprint-mirror-realesr-animevideov3/blob/${REALESR_ANIME_REV}/LICENSE`,
    noticeText: 'BSD-3-Clause License — Copyright (c) 2021, Xintao Wang (Real-ESRGAN).',
    byteSize: 2_504_012,
    sha256: 'b8a8376811077954d82ca3fcf476f1ac3da3e8a68a4f4d71363008000a18b75d',
    recommendedTier: 'Tier A',
    minRamGb: 2,
  },
  {
    id: 'realesr-general-x4v3',
    name: 'Real-ESRGAN General x4v3 (ONNX Compact)',
    task: 'video-upscale',
    publisher: 'xinntao/Real-ESRGAN (CoderViking ONNX)',
    version: '0.3.0',
    revision: REALESR_GENERAL_REV,
    url: `https://huggingface.co/CoderViking/realesr-general-x4v3-onnx/resolve/${REALESR_GENERAL_REV}/realesr-general-x4v3.onnx`,
    license: 'BSD-3-Clause',
    licenseUrl: `https://huggingface.co/CoderViking/realesr-general-x4v3-onnx/blob/${REALESR_GENERAL_REV}/README.md`,
    noticeText: 'BSD-3-Clause License — Copyright (c) 2021, Xintao Wang (Real-ESRGAN).',
    byteSize: 4_866_417,
    sha256: '1940a93ee08283a0a7286183186357b1688fe9fa8ede74604b424586aaddf112',
    recommendedTier: 'Tier S',
    minRamGb: 4,
  },
  {
    id: 'migan-inpaint-v2-onnx',
    name: 'MI-GAN Pipeline v2 (Inpainting ONNX)',
    task: 'image-inpaint',
    publisher: 'Picsart-AI-Research/MI-GAN (ICCV 2023, MIT)',
    version: '2.0.0',
    revision: MIGAN_ONNX_REV,
    url: `https://huggingface.co/CardAnvilModels/MI-GAN-ONNX/resolve/${MIGAN_ONNX_REV}/migan_pipeline_v2.onnx`,
    license: 'MIT',
    licenseUrl: `https://huggingface.co/CardAnvilModels/MI-GAN-ONNX/blob/${MIGAN_ONNX_REV}/LICENSE`,
    noticeText: 'MIT License — Copyright (c) 2023 Picsart AI Research (MI-GAN, ICCV 2023). Optional OPFS weights; classical Criminisi + Optical remain default.',
    byteSize: 28_079_181,
    sha256: '6f1f3530a1a2324b19752018ce756088b07973cda8d7d890034ace5c8a48c40b',
    recommendedTier: 'Tier S',
    minRamGb: 4,
  },
] as const

export const CAPABILITY_TIER_BENCHMARKS: readonly TierBenchmarkProfile[] = [
  { tier: 'Tier S', label: 'WebGPU + shader-f16 Desktop', webgpuRequired: true, f16Preferred: true, maxTilePx: 512, whisperSpeedFactor: '4x–8x real-time' },
  { tier: 'Tier A', label: 'WebGPU fp32 / WebGL2 Adaptive Tiling', webgpuRequired: false, f16Preferred: false, maxTilePx: 256, whisperSpeedFactor: '2x–4x real-time' },
  { tier: 'Tier B', label: 'Mobile / Low-RAM Bounded Guard', webgpuRequired: false, f16Preferred: false, maxTilePx: 128, whisperSpeedFactor: '0.7x–1.5x real-time' },
  { tier: 'Unsupported', label: 'No Accelerated/Worker Model Support', webgpuRequired: false, f16Preferred: false, maxTilePx: 64, whisperSpeedFactor: 'Use Native CLI' },
]

export function classifyHardwareCapabilityTier(caps: {
  hasWebGpu: boolean
  hasShaderF16?: boolean
  hasWebGl2: boolean
  deviceMemoryGb?: number
  cores?: number
}): CapabilityTierId {
  const ram = caps.deviceMemoryGb ?? 4
  if (ram < 2) return 'Tier B'
  if (caps.hasWebGpu && caps.hasShaderF16 && ram >= 4) return 'Tier S'
  if (caps.hasWebGpu || (caps.hasWebGl2 && ram >= 4)) return 'Tier A'
  if (caps.hasWebGl2 || (caps.cores ?? 2) >= 2) return 'Tier B'
  return 'Unsupported'
}

export async function hashModelBytes(bytes: Uint8Array): Promise<string> {
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle && typeof globalThis.crypto.subtle.digest === 'function') {
    const copy = new Uint8Array(bytes.byteLength)
    copy.set(bytes)
    const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer)
    return toHex(new Uint8Array(digest))
  }
  const st = createSha256()
  sha256Update(st, bytes)
  return toHex(sha256Final(st))
}

function timingSafeHexEquals(a: string, b: string): boolean {
  const la = a.toLowerCase()
  const lb = b.toLowerCase()
  if (la.length !== lb.length || la.length !== 64) return false
  let diff = 0
  for (let i = 0; i < la.length; i++) {
    diff |= la.charCodeAt(i) ^ lb.charCodeAt(i)
  }
  return diff === 0
}

export class MemoryModelCacheStorage implements ModelCacheStorage {
  private store = new Map<string, Uint8Array>()

  async get(modelId: string): Promise<Uint8Array | null> {
    const b = this.store.get(modelId)
    return b ? new Uint8Array(b) : null
  }

  async put(modelId: string, bytes: Uint8Array): Promise<void> {
    this.store.set(modelId, new Uint8Array(bytes))
  }

  async delete(modelId: string): Promise<boolean> {
    return this.store.delete(modelId)
  }

  async clear(): Promise<number> {
    const count = this.store.size
    this.store.clear()
    return count
  }

  async keys(): Promise<string[]> {
    return Array.from(this.store.keys()).sort()
  }
}

/** Browser Origin Private File System (OPFS) cache under `forgestudio-models/`. */
export class OpfsModelCacheStorage implements ModelCacheStorage {
  private dirName = 'forgestudio-models'

  private async getDir(create: boolean): Promise<FileSystemDirectoryHandle | null> {
    if (typeof navigator === 'undefined' || !navigator.storage || typeof navigator.storage.getDirectory !== 'function') {
      return null
    }
    try {
      const root = await navigator.storage.getDirectory()
      return await root.getDirectoryHandle(this.dirName, { create })
    } catch {
      return null
    }
  }

  private safeFileName(modelId: string): string {
    return `${modelId.replace(/[^a-zA-Z0-9._-]/g, '_')}.bin`
  }

  async get(modelId: string): Promise<Uint8Array | null> {
    const dir = await this.getDir(false)
    if (!dir) return null
    try {
      const fh = await dir.getFileHandle(this.safeFileName(modelId))
      const file = await fh.getFile()
      return new Uint8Array(await file.arrayBuffer())
    } catch {
      return null
    }
  }

  async put(modelId: string, bytes: Uint8Array): Promise<void> {
    const dir = await this.getDir(true)
    if (!dir) return
    const fh = await dir.getFileHandle(this.safeFileName(modelId), { create: true })
    const writable = await fh.createWritable()
    const copy = new Uint8Array(bytes.byteLength)
    copy.set(bytes)
    await writable.write(copy)
    await writable.close()
  }

  async delete(modelId: string): Promise<boolean> {
    const dir = await this.getDir(false)
    if (!dir) return false
    try {
      await dir.removeEntry(this.safeFileName(modelId))
      return true
    } catch {
      return false
    }
  }

  async clear(): Promise<number> {
    const dir = await this.getDir(false)
    if (!dir) return 0
    const names = await this.keys()
    let deleted = 0
    for (const n of names) {
      try {
        await dir.removeEntry(n)
        deleted++
      } catch {
        /* continue clearing remaining entries */
      }
    }
    return deleted
  }

  async keys(): Promise<string[]> {
    const dir = await this.getDir(false)
    if (!dir) return []
    const out: string[] = []
    const iter = (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()
    for await (const [name, handle] of iter) {
      if (handle.kind === 'file') out.push(name)
    }
    return out.sort()
  }
}

export class LocalModelRegistry {
  private networkMode: NetworkMode = 'offline-strict'
  private manifests = new Map<string, ModelManifestEntry>()
  private activeModels = new Map<string, ActivatedModelRecord>()
  private cache: ModelCacheStorage
  private modeListeners = new Set<(mode: NetworkMode) => void>()

  constructor(
    initialManifests: readonly ModelManifestEntry[] = BUILTIN_MODEL_MANIFESTS,
    cacheStorage: ModelCacheStorage = typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function'
      ? new OpfsModelCacheStorage()
      : new MemoryModelCacheStorage(),
  ) {
    this.cache = cacheStorage
    for (const m of initialManifests) {
      this.registerManifest(m)
    }
  }

  getNetworkMode(): NetworkMode {
    return this.networkMode
  }

  setNetworkMode(mode: NetworkMode): void {
    if (this.networkMode !== mode) {
      this.networkMode = mode
      setTelemetryNetworkMode(mode)
      for (const cb of this.modeListeners) cb(mode)
    }
  }

  subscribeNetworkMode(cb: (mode: NetworkMode) => void): () => void {
    this.modeListeners.add(cb)
    return () => this.modeListeners.delete(cb)
  }

  registerManifest(manifest: ModelManifestEntry): void {
    if (!ALLOWED_LICENSES.has(manifest.license)) {
      throw new ModelVerificationError(`Disallowed model license "${manifest.license}" for ${manifest.id}.`)
    }
    if (!/^[a-fA-F0-9]{64}$/.test(manifest.sha256) || KNOWN_PLACEHOLDER_HASHES.has(manifest.sha256.toLowerCase())) {
      throw new ModelVerificationError(`Manifest "${manifest.id}" must pin a real, non-placeholder 64-hex SHA-256 digest.`)
    }
    if (!/^[a-fA-F0-9]{40}$/.test(manifest.revision)) {
      throw new ModelVerificationError(`Manifest "${manifest.id}" must pin an immutable 40-char commit revision.`)
    }
    let parsedUrl: URL
    try {
      parsedUrl = new URL(manifest.url)
    } catch {
      throw new ModelVerificationError(`Manifest "${manifest.id}" has invalid URL.`)
    }
    if (parsedUrl.protocol !== 'https:' || !ALLOWED_MODEL_HOSTS.has(parsedUrl.hostname)) {
      throw new ModelVerificationError(`Manifest "${manifest.id}" URL host "${parsedUrl.hostname}" is not allowlisted.`)
    }
    if (!parsedUrl.pathname.includes(`/resolve/${manifest.revision}/`)) {
      throw new ModelVerificationError(`Manifest "${manifest.id}" URL path must pin "/resolve/${manifest.revision}/".`)
    }
    if (!manifest.noticeText.trim()) {
      throw new ModelVerificationError(`Manifest "${manifest.id}" requires non-empty license NOTICE text.`)
    }
    this.manifests.set(manifest.id, manifest)
  }

  listManifests(): ModelManifestEntry[] {
    return Array.from(this.manifests.values())
  }

  isVerifiedActive(modelId: string): boolean {
    return this.activeModels.has(modelId)
  }

  getActiveModel(modelId: string): ActivatedModelRecord | undefined {
    return this.activeModels.get(modelId)
  }

  /** Reject any remote model fetch unless explicitly opted out of Offline-Strict. */
  async fetchAndVerifyRemoteModel(
    modelId: string,
    fetcher: (manifest: ModelManifestEntry) => Promise<Uint8Array>,
  ): Promise<ActivatedModelRecord> {
    if (this.networkMode === 'offline-strict') {
      throw new OfflineModeBlockedError('Remote model download blocked in Offline-Strict mode.')
    }
    const manifest = this.manifests.get(modelId)
    if (!manifest) {
      throw new ModelVerificationError(`Unknown model "${modelId}" is not in the pinned registry.`)
    }
    const bytes = await fetcher(manifest)
    return this.verifyAndActivateModel(modelId, bytes, { persistToCache: true })
  }

  /** Attempt loading previously cached OPFS/storage bytes, strictly re-verifying SHA-256 before activation. */
  async restoreFromCache(modelId: string): Promise<ActivatedModelRecord | null> {
    const cached = await this.cache.get(modelId)
    if (!cached) return null
    try {
      return await this.verifyAndActivateModel(modelId, cached, { persistToCache: false })
    } catch {
      await this.cache.delete(modelId)
      return null
    }
  }

  /** Verify local/fetched model buffer byte size + exact SHA-256 digest BEFORE activation. */
  async verifyAndActivateModel(
    modelId: string,
    bytes: Uint8Array,
    opts: { enforceDeclaredSize?: boolean; persistToCache?: boolean } = { enforceDeclaredSize: true },
  ): Promise<ActivatedModelRecord> {
    const manifest = this.manifests.get(modelId)
    if (!manifest) {
      throw new ModelVerificationError(`Unknown model "${modelId}" is not in the pinned registry.`)
    }
    if (!ALLOWED_LICENSES.has(manifest.license)) {
      throw new ModelVerificationError(`Model license "${manifest.license}" rejected.`)
    }
    if (opts.enforceDeclaredSize !== false && bytes.byteLength !== manifest.byteSize) {
      this.activeModels.delete(modelId)
      throw new ModelVerificationError(
        `Model "${modelId}" byte size mismatch: expected ${manifest.byteSize}, got ${bytes.byteLength}. Refusing to activate.`,
      )
    }

    const digest = await hashModelBytes(bytes)
    if (!timingSafeHexEquals(digest, manifest.sha256)) {
      this.activeModels.delete(modelId)
      throw new ModelVerificationError(
        `Model "${modelId}" SHA-256 verification failed: expected ${manifest.sha256}, got ${digest}. Partial/tampered payload purged.`,
      )
    }

    const copy = new Uint8Array(bytes)
    if (opts.persistToCache) {
      await this.cache.put(modelId, copy)
    }
    const record: ActivatedModelRecord = {
      manifest,
      activatedAt: Date.now(),
      verifiedSha256: digest,
      bytes: copy,
    }
    this.activeModels.set(modelId, record)
    return record
  }

  async listCachedModelIds(): Promise<string[]> {
    return this.cache.keys()
  }

  purgeModelCache(modelId?: string): number {
    if (modelId) {
      void this.cache.delete(modelId)
      return this.activeModels.delete(modelId) ? 1 : 0
    }
    const count = this.activeModels.size
    this.activeModels.clear()
    void this.cache.clear()
    return count
  }

  async purgeModelCacheAsync(modelId?: string): Promise<number> {
    if (modelId) {
      const mem = this.activeModels.delete(modelId) ? 1 : 0
      const disk = (await this.cache.delete(modelId)) ? 1 : 0
      return Math.max(mem, disk)
    }
    const mem = this.activeModels.size
    this.activeModels.clear()
    const disk = await this.cache.clear()
    return Math.max(mem, disk)
  }
}

export const sharedModelRegistry = new LocalModelRegistry()
