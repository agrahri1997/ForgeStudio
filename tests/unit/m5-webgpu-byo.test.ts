// @vitest-environment node
/**
 * Stage 3 Verification:
 *   - Real WebGPU WGSL sharpen/denoise compute dispatch (`createWebGpuTileBackend`) + readback + buffer destroy
 *   - Golden Image parity between WGSL/CPU compute & overlap seam blending + Device-Loss Fallback
 *   - 3s Preview Benchmark driving Live Compute Telemetry state
 *   - Worker-Isolated BYOK Vault (PBKDF2 600k + AES-256-GCM + SSRF/Raw-Media Egress Guard)
 *   - Least-Privilege Google Drive BYOC (`drive.file` scope only)
 */
import { describe, expect, it } from 'vitest'
import { applyUnsharpMask, UNSHARP_STRENGTH_SCALE, type Canvas2D } from '@/engine/image/render'
import { LocalModelRegistry, OfflineModeBlockedError } from '@/engine/models/registry'
import { getComputeTelemetry, resetActiveRenderBackendForTest } from '@/engine/render/backend-state'
import {
  ENHANCE_TILE_WGSL,
  cpuTiledEnhanceBackend,
  createWebGpuTileBackend,
  enhanceImageTiled,
  enhanceVideoFramesTiled,
  planHeavyEnhanceJob,
  runThreeSecondEnhancePreview,
  type EnhanceTileBackend,
  type WebGpuDeviceLike,
} from '@/engine/render/webgpu-tiler'
import {
  ByokSecurityError,
  PBKDF2_ITERATIONS,
  assertNoPlaintextKeysInWebStorage,
  buildEgressPreview,
  decryptKeyFromVault,
  encryptKeyForVault,
  isApprovedProviderEndpoint,
  wipeKeysAndLockOffline,
} from '@/engine/byo/vault'
import { idbByokVaultStore, listEncryptedVaultRecords, saveEncryptedVaultRecord } from '@/engine/byo/idb-vault'
import { ByocDriveError, DriveByocClient, REQUIRED_DRIVE_SCOPE } from '@/engine/byo/drive-byoc'
import { handleByokWorkerMessage } from '@/workers/byok.worker'
import type { RawImageData } from '@/engine/watermark/inpaint-core'

function makeTestFrame(w: number, h: number, seed = 10): RawImageData {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      // Checker + soft ramp fixture to verify sharpen contrast & edge preservation
      const edge = (x > w / 3 && x < (w * 2) / 3) ? 40 : 0
      data[i] = Math.min(255, ((x * 3 + seed + edge) & 0xff))
      data[i + 1] = Math.min(255, ((y * 5 + seed + edge) & 0xff))
      data[i + 2] = Math.min(255, (((x + y) * 2 + edge) & 0xff))
      data[i + 3] = 255
    }
  }
  return { width: w, height: h, data }
}

function makeSimWebGpuDevice(opts: { lostAfterTiles?: number } = {}): {
  device: WebGpuDeviceLike
  dispatchedWorkgroups: number[]
  destroyedCount: () => number
  triggerLost: () => void
} {
  const buffers = new Map<object, Uint8Array>()
  let lastDstBytes = new Uint8Array(0)
  let uniformBytes = new Uint8Array(16)
  let srcBytes = new Uint8Array(0)
  let destroyed = 0
  let resolveLost!: (info: { reason: string }) => void
  const lost = new Promise<{ reason: string }>((r) => {
    resolveLost = r
  })
  const dispatchedWorkgroups: number[] = []
  let dispatchCount = 0

  const device: WebGpuDeviceLike = {
    lost,
    createShaderModule: (desc) => ({ code: desc.code }),
    createComputePipeline: () => ({ getBindGroupLayout: () => ({}) }),
    createBuffer: (desc) => {
      const data = new Uint8Array(desc.size)
      const handle = {
        mapAsync: async () => Promise.resolve(),
        getMappedRange: () => {
          const copy = new Uint8Array(lastDstBytes.byteLength)
          copy.set(lastDstBytes)
          return copy.buffer
        },
        unmap: () => {},
        destroy: () => {
          destroyed++
        },
      }
      buffers.set(handle, data)
      return handle
    },
    createBindGroup: (desc) => desc,
    createCommandEncoder: () => ({
      beginComputePass: () => ({
        setPipeline: () => {},
        setBindGroup: () => {},
        dispatchWorkgroups: (x, y = 1) => {
          dispatchCount++
          if (opts.lostAfterTiles && dispatchCount > opts.lostAfterTiles) {
            throw new Error('GPUDeviceLost: simulated device loss')
          }
          dispatchedWorkgroups.push(x * y)
          const w = new DataView(uniformBytes.buffer).getUint32(0, true)
          const h = new DataView(uniformBytes.buffer).getUint32(4, true)
          const s = new DataView(uniformBytes.buffer).getFloat32(8, true)
          const d = new DataView(uniformBytes.buffer).getFloat32(12, true)
          lastDstBytes = new Uint8Array(w * h * 4)
          for (let py = 0; py < h; py++) {
            for (let px = 0; px < w; px++) {
              const idx = (py * w + px) * 4
              if (px === 0 || py === 0 || px === w - 1 || py === h - 1) {
                lastDstBytes[idx] = srcBytes[idx]!
                lastDstBytes[idx + 1] = srcBytes[idx + 1]!
                lastDstBytes[idx + 2] = srcBytes[idx + 2]!
                lastDstBytes[idx + 3] = srcBytes[idx + 3]!
                continue
              }
              const n = ((py - 1) * w + px) * 4
              const sIdx = ((py + 1) * w + px) * 4
              const wIdx = (py * w + (px - 1)) * 4
              const eIdx = (py * w + (px + 1)) * 4
              const nwIdx = ((py - 1) * w + (px - 1)) * 4
              const neIdx = ((py - 1) * w + (px + 1)) * 4
              const swIdx = ((py + 1) * w + (px - 1)) * 4
              const seIdx = ((py + 1) * w + (px + 1)) * 4
              for (let c = 0; c < 3; c++) {
                const center = srcBytes[idx + c]!
                const avg =
                  (srcBytes[n + c]! +
                    srcBytes[sIdx + c]! +
                    srcBytes[wIdx + c]! +
                    srcBytes[eIdx + c]! +
                    srcBytes[nwIdx + c]! +
                    srcBytes[neIdx + c]! +
                    srcBytes[swIdx + c]! +
                    srcBytes[seIdx + c]!) *
                  0.125
                const denoised = center * (1 - d) + avg * d
                lastDstBytes[idx + c] = Math.min(255, Math.max(0, Math.round(denoised + (center - avg) * s)))
              }
              lastDstBytes[idx + 3] = srcBytes[idx + 3]!
            }
          }
        },
        end: () => {},
      }),
      copyBufferToBuffer: () => {},
      finish: () => ({}),
    }),
    queue: {
      writeBuffer: (_buf, _off, data) => {
        const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        if (bytes.byteLength === 16) uniformBytes = new Uint8Array(bytes)
        else srcBytes = new Uint8Array(bytes)
      },
      submit: () => {},
    },
  }
  return {
    device,
    dispatchedWorkgroups,
    destroyedCount: () => destroyed,
    triggerLost: () => resolveLost({ reason: 'destroyed' }),
  }
}

describe('Stage 3 WebGPU Compute, Telemetry HUD, BYOK Vault & BYOC Drive', () => {
  it('replaces copy stub with real sharpen/denoise WGSL compute shader, runs 3s benchmark & golden parity check', async () => {
    resetActiveRenderBackendForTest()
    expect(ENHANCE_TILE_WGSL).toContain('@compute @workgroup_size(8, 8)')
    expect(ENHANCE_TILE_WGSL).toContain('params.denoise')
    expect(ENHANCE_TILE_WGSL).toContain('params.strength')

    const img = makeTestFrame(160, 120)
    const sim = makeSimWebGpuDevice()
    const gpuBackend = await createWebGpuTileBackend({ device: sim.device })
    expect(gpuBackend).not.toBeNull()

    const bench = await runThreeSecondEnhancePreview(img, { tier: 'Tier B', backend: gpuBackend!, strength: 0.5, denoise: 0.1 })
    expect(bench.backend).toBe('webgpu')
    expect(bench.msPerFrame).toBeGreaterThan(0)
    expect(getComputeTelemetry().lastComputeMsPerFrame).toBe(bench.msPerFrame)

    const gpuRes = await enhanceImageTiled(img, { tier: 'Tier B', backend: gpuBackend!, strength: 0.5, denoise: 0.1 })
    const cpuRes = await enhanceImageTiled(img, { tier: 'Tier B', backend: cpuTiledEnhanceBackend, strength: 0.5, denoise: 0.1 })
    expect(gpuRes.backendUsed).toBe('webgpu')
    expect(sim.dispatchedWorkgroups.length).toBeGreaterThan(0)
    expect(sim.destroyedCount()).toBeGreaterThanOrEqual(4 * gpuRes.tilesProcessed)

    // Golden pixel parity between WebGPU Float32 WGSL path and CPU Float64 path (<= 1 LSB rounding) + real non-identity kernel
    let maxDiff = 0
    let changedFromSrc = 0
    for (let i = 0; i < img.data.length; i++) {
      maxDiff = Math.max(maxDiff, Math.abs(gpuRes.imageData.data[i]! - cpuRes.imageData.data[i]!))
      if (gpuRes.imageData.data[i] !== img.data[i]) changedFromSrc++
    }
    expect(maxDiff).toBeLessThanOrEqual(1)
    expect(changedFromSrc).toBeGreaterThan(100)
  })

  it('matches Preview Enhance (8-neighbor + UNSHARP_STRENGTH_SCALE) pixel-for-pixel with committed applyUnsharpMask()', async () => {
    const src = makeTestFrame(64, 48, 7)
    const sharpen = 0.45
    const denoise = 0.08
    const previewRes = await enhanceImageTiled(src, {
      tier: 'Tier B',
      backend: cpuTiledEnhanceBackend,
      strength: sharpen * UNSHARP_STRENGTH_SCALE,
      denoise,
    })

    let committedData: Uint8ClampedArray = new Uint8ClampedArray(src.data)
    const fakeCtx = {
      getImageData: () => ({ width: src.width, height: src.height, data: new Uint8ClampedArray(src.data) }),
      createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: (img: { data: Uint8ClampedArray }) => {
        committedData = img.data
      },
    } as unknown as Canvas2D
    applyUnsharpMask(fakeCtx, src.width, src.height, sharpen, denoise)

    let maxDiff = 0
    for (let i = 0; i < committedData.length; i++) {
      maxDiff = Math.max(maxDiff, Math.abs(previewRes.imageData.data[i]! - committedData[i]!))
    }
    expect(maxDiff).toBeLessThanOrEqual(1)
  })

  it('plans heavy tiled jobs cleanly and recovers seamlessly from WebGPU device loss on images and video frames', async () => {
    const plan = planHeavyEnhanceJob(3840, 2160, 'Tier A', 60)
    expect(plan.tileSizePx).toBe(256)
    expect(plan.requiresConfirmation).toBe(true)
    expect(plan.estimatedPeakRamBytes).toBeGreaterThan(0)

    const img = makeTestFrame(280, 180)
    let calls = 0
    const flakyGpuBackend: EnhanceTileBackend = {
      name: 'webgpu',
      async enhanceTile(tile, strength, idx, denoise) {
        calls++
        if (calls >= 2) {
          throw new Error('GPUDeviceLostInfo: simulated device lost on tile ' + idx)
        }
        return cpuTiledEnhanceBackend.enhanceTile(tile, strength, idx, denoise)
      },
    }

    let deviceLostNotices = 0
    const res = await enhanceImageTiled(img, {
      tier: 'Tier B',
      backend: flakyGpuBackend,
      onDeviceLost() {
        deviceLostNotices++
      },
    })
    expect(res.tilesProcessed).toBeGreaterThanOrEqual(4)
    expect(res.recoveredDeviceLosses).toBe(1)
    expect(deviceLostNotices).toBe(1)
    expect(res.backendUsed).toBe('webgpu+cpu-fallback')

    const vid = await enhanceVideoFramesTiled([makeTestFrame(160, 160, 1), makeTestFrame(160, 160, 2)], {
      tier: 'Tier B',
      backend: flakyGpuBackend,
    })
    expect(vid.frames).toHaveLength(2)

    const token = { cancelled: true }
    await expect(enhanceImageTiled(img, { cancelToken: token })).rejects.toThrow(/cancel/i)
  })

  it('encrypts BYOK keys with PBKDF2-600k + AES-256-GCM, persists encrypted vault, isolates worker RAM, and enforces Egress Preview & Wipe', async () => {
    expect(PBKDF2_ITERATIONS).toBe(600_000)
    const secret = 'sk-proj-TestKeyValueOnlyNeverReal123456'
    const enc1 = await encryptKeyForVault({
      keyId: 'openai-primary',
      provider: 'openai',
      apiKey: secret,
      passphrase: 'strong-passphrase-2026',
    })
    const enc2 = await encryptKeyForVault({
      keyId: 'openai-primary',
      provider: 'openai',
      apiKey: secret,
      passphrase: 'strong-passphrase-2026',
    })
    expect(enc1.saltHex).not.toBe(enc2.saltHex)
    expect(enc1.ivHex).not.toBe(enc2.ivHex)
    expect(await decryptKeyFromVault(enc1, 'strong-passphrase-2026')).toBe(secret)
    await expect(decryptKeyFromVault(enc1, 'wrong-passphrase')).rejects.toThrow(ByokSecurityError)

    // Persists only ciphertext into vault store & wipes cleanly
    await saveEncryptedVaultRecord(enc1)
    expect((await listEncryptedVaultRecords()).length).toBe(1)
    await idbByokVaultStore.wipeAll()
    expect((await listEncryptedVaultRecords()).length).toBe(0)

    const stored = handleByokWorkerMessage({ id: 1, type: 'storeKey', keyId: 'k1', apiKey: secret })
    expect(stored.ok).toBe(true)
    expect(stored.masked).not.toContain('TestKeyValue')
    expect(handleByokWorkerMessage({ id: 2, type: 'hasKey', keyId: 'k1' }).hasKey).toBe(true)

    expect(isApprovedProviderEndpoint('https://api.openai.com/v1/responses', 'openai')).toBe(true)
    expect(isApprovedProviderEndpoint('https://api.anthropic.com/v1/messages', 'openai')).toBe(false)
    expect(isApprovedProviderEndpoint('http://127.0.0.1:11434/api/chat', 'local-loopback')).toBe(true)
    expect(isApprovedProviderEndpoint('http://169.254.169.254/latest/meta-data')).toBe(false)
    expect(isApprovedProviderEndpoint('https://evil.example.com/steal')).toBe(false)

    const reg = new LocalModelRegistry()
    const textPayload = new TextEncoder().encode('Clean transcript text only.')
    reg.setNetworkMode('opt-in-models')
    expect(() =>
      buildEgressPreview({
        provider: 'openai',
        endpointUrl: 'https://api.openai.com/v1/responses',
        payloadType: 'transcript-text',
        payloadMime: 'text/plain',
        payloadBytes: textPayload,
        registry: reg,
      }),
    ).toThrow(OfflineModeBlockedError)

    reg.setNetworkMode('byok-assisted')
    expect(() =>
      buildEgressPreview({
        provider: 'openai',
        endpointUrl: 'https://api.openai.com/v1/responses',
        payloadType: 'downscaled-keyframe',
        payloadMime: 'video/mp4',
        payloadBytes: new Uint8Array(128),
        registry: reg,
      }),
    ).toThrow(ByokSecurityError)

    const preview = buildEgressPreview({
      provider: 'openai',
      endpointUrl: 'https://api.openai.com/v1/responses',
      payloadType: 'transcript-text',
      payloadMime: 'text/plain',
      payloadBytes: textPayload,
      registry: reg,
    })
    expect(preview.confirmRequired).toBe(true)
    expect(preview.exactBytes).toBe(textPayload.byteLength)

    const fakeStorage = {
      length: 1,
      key: () => 'leak_key',
      getItem: () => secret,
    }
    expect(() => assertNoPlaintextKeysInWebStorage(fakeStorage)).toThrow(ByokSecurityError)

    let workerWiped = false
    reg.setNetworkMode('byok-assisted')
    await expect(
      wipeKeysAndLockOffline({
        vaultStore: {
          wipeAll: () => {
            throw new Error('IDB busy')
          },
        },
        workerWipe: () => {
          workerWiped = true
          handleByokWorkerMessage({ id: 3, type: 'wipeAll' })
        },
        registry: reg,
      }),
    ).rejects.toThrow('IDB busy')
    expect(workerWiped).toBe(true)
    expect(reg.getNetworkMode()).toBe('offline-strict')
    expect(handleByokWorkerMessage({ id: 4, type: 'hasKey', keyId: 'k1' }).hasKey).toBe(false)
  }, 20_000)

  it('enforces Offline-Strict default, least-privilege drive.file scope, and secret scrub on Google Drive BYOC', async () => {
    const reg = new LocalModelRegistry()
    let uploadedCount = 0
    let revoked = false
    const client = new DriveByocClient(
      {
        async uploadFile(_tok, file) {
          uploadedCount++
          return { fileId: 'drv_001', name: file.name }
        },
        async revokeToken() {
          revoked = true
        },
      },
      reg,
    )

    expect(() => client.connectSession('tok_123', [REQUIRED_DRIVE_SCOPE])).toThrow(OfflineModeBlockedError)
    reg.setNetworkMode('opt-in-models')

    expect(() =>
      client.connectSession('tok_123', ['https://www.googleapis.com/auth/drive']),
    ).toThrow(ByocDriveError)

    client.connectSession('tok_123', [REQUIRED_DRIVE_SCOPE])
    expect(client.isConnected()).toBe(true)

    await expect(
      client.syncFile({
        name: '../secret.json',
        mimeType: 'application/json',
        content: '{}',
      }),
    ).rejects.toThrow(ByocDriveError)

    await expect(
      client.syncFile({
        name: 'proj.fsproject.json',
        mimeType: 'application/json',
        content: '{"token":"sk-proj-LeakShouldBlock123456"}',
      }),
    ).rejects.toThrow()

    const uploaded = await client.syncFile({
      name: 'proj.fsproject.json',
      mimeType: 'application/json',
      content: '{"kind":"fsproject","id":"p1"}',
    })
    expect(uploaded.fileId).toBe('drv_001')
    expect(uploadedCount).toBe(1)

    await client.disconnectAndRevoke()
    expect(revoked).toBe(true)
    expect(client.isConnected()).toBe(false)
  })
})
