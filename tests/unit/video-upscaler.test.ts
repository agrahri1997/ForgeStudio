import { describe, expect, it } from 'vitest'
import {
  EDGE_DIRECTED_2X_WGSL,
  REALESR_COMPACT_LAYER_WGSL,
  UPSCALE_OPTIONS,
  UPSCALE_TILE_OVERLAP,
  UPSCALE_TILE_SIZE,
  cpuEdgeDirected2xBackend,
  recommendedVideoBitrateBps,
  upscaleImageTiled2x,
  type UpscaleBackend,
} from '@/engine/render/video-upscaler'
import { BUILTIN_MODEL_MANIFESTS } from '@/engine/models/registry'

function makeTestPattern(width: number, height: number) {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      // Smooth gradient + crisp diagonal edge to test edge-directed SR & tile seams
      const diag = Math.abs(x - y) < 3 ? 235 : 0
      data[i] = diag || Math.round((x / width) * 200)
      data[i + 1] = diag || Math.round((y / height) * 200)
      data[i + 2] = diag || Math.round(((x + y) / (width + height)) * 220)
      data[i + 3] = 255
    }
  }
  return { width, height, data }
}

describe('v2.1.0 local WebGPU video upscaler', () => {
  it('exposes clean-room WGSL compute shaders and honest license metadata', () => {
    expect(EDGE_DIRECTED_2X_WGSL).toContain('@compute @workgroup_size(8, 8)')
    expect(REALESR_COMPACT_LAYER_WGSL).toContain('biases[gid.z]')
    expect(UPSCALE_TILE_SIZE).toBe(320)
    expect(UPSCALE_TILE_OVERLAP).toBe(18)

    const fast = UPSCALE_OPTIONS.find((o) => o.value === 'fast-2x')
    const illu = UPSCALE_OPTIONS.find((o) => o.value === 'neural-illustration')
    const live = UPSCALE_OPTIONS.find((o) => o.value === 'neural-live-action')
    expect(fast?.license).toBe('MIT')
    expect(illu?.license).toBe('BSD-3-Clause')
    expect(live?.license).toBe('BSD-3-Clause')
  })

  it('pins commit-exact SHA-256 manifests for both Real-ESRGAN compact video models', () => {
    const anime = BUILTIN_MODEL_MANIFESTS.find((m) => m.id === 'realesr-animevideov3')
    const general = BUILTIN_MODEL_MANIFESTS.find((m) => m.id === 'realesr-general-x4v3')

    expect(anime).toBeDefined()
    expect(anime?.task).toBe('video-upscale')
    expect(anime?.license).toBe('BSD-3-Clause')
    expect(anime?.sha256).toBe('b8a8376811077954d82ca3fcf476f1ac3da3e8a68a4f4d71363008000a18b75d')
    expect(anime?.byteSize).toBe(2_504_012)

    expect(general).toBeDefined()
    expect(general?.task).toBe('video-upscale')
    expect(general?.license).toBe('BSD-3-Clause')
    expect(general?.sha256).toBe('1940a93ee08283a0a7286183186357b1688fe9fa8ede74604b424586aaddf112')
    expect(general?.byteSize).toBe(4_866_417)
  })

  it('performs seam-free tiled 2x upscaling across internal tile boundaries', async () => {
    const src = makeTestPattern(110, 96)
    const result = await upscaleImageTiled2x(src, {
      mode: 'fast-2x',
      backend: cpuEdgeDirected2xBackend,
      tileSize: 64,
      overlap: 12,
      yieldBetweenTiles: false,
    })

    expect(result.imageData.width).toBe(220)
    expect(result.imageData.height).toBe(192)
    expect(result.tilesProcessed).toBeGreaterThanOrEqual(4)
    expect(result.backendUsed).toBe('cpu')
    expect(result.neuralWeightsActive).toBe(false)

    // Compare tiled result against single-tile reference along the internal boundary x ≈ 116
    const ref = await cpuEdgeDirected2xBackend.upscaleTile(src, 2, 0.65)
    let maxSeamDiff = 0
    for (let y = 0; y < 192; y++) {
      for (let x = 100; x < 132; x++) {
        const i = (y * 220 + x) * 4
        maxSeamDiff = Math.max(
          maxSeamDiff,
          Math.abs(result.imageData.data[i]! - ref.data[i]!),
          Math.abs(result.imageData.data[i + 1]! - ref.data[i + 1]!),
          Math.abs(result.imageData.data[i + 2]! - ref.data[i + 2]!),
        )
      }
    }
    expect(maxSeamDiff).toBeLessThanOrEqual(4)
  })

  it('falls back deterministically from WebGPU error to CPU edge-SR when WebGL2 is unavailable', async () => {
    const failingGpu: UpscaleBackend = {
      name: 'webgpu-f32',
      async upscaleTile() {
        throw new Error('GPU device lost')
      },
    }
    const src = makeTestPattern(32, 24)
    const result = await upscaleImageTiled2x(src, {
      mode: 'neural-live-action',
      backend: failingGpu,
      yieldBetweenTiles: false,
    })
    expect(result.backendUsed).toBe('cpu')
    expect(result.engineLabel).toBe('cpu-edge-sr')
    expect(result.imageData.width).toBe(64)
    expect(result.imageData.height).toBe(48)
  })

  it('rejects upscale outputs exceeding the 7680px / 40 MP safety cap inside upscaleImageTiled2x()', async () => {
    // 4000x3000 -> 8000x6000 exceeds both 7680px max side and 40 MP
    const fakeLarge = { width: 4000, height: 3000, data: new Uint8ClampedArray(0) }
    await expect(
      upscaleImageTiled2x(fakeLarge, { mode: 'fast-2x', backend: cpuEdgeDirected2xBackend, yieldBetweenTiles: false }),
    ).rejects.toThrow(/7680px \/ 40 MP/)

    // 3600x3000 -> 7200x6000 = 43.2 MP (within 7680px side, exceeds 40 MP cap)
    const fake43mp = { width: 3600, height: 3000, data: new Uint8ClampedArray(0) }
    await expect(
      upscaleImageTiled2x(fake43mp, { mode: 'fast-2x', backend: cpuEdgeDirected2xBackend, yieldBetweenTiles: false }),
    ).rejects.toThrow(/7680px \/ 40 MP/)
  })

  it('produces exact overlap-blended seams across multi-row and multi-column sparse tiles', async () => {
    const src = makeTestPattern(96, 84)
    const result = await upscaleImageTiled2x(src, {
      mode: 'fast-2x',
      backend: cpuEdgeDirected2xBackend,
      tileSize: 48,
      overlap: 10,
      yieldBetweenTiles: false,
    })
    expect(result.tilesProcessed).toBeGreaterThanOrEqual(6)
    const ref = await cpuEdgeDirected2xBackend.upscaleTile(src, 2, 0.65)
    let maxDiff = 0
    for (let i = 0; i < ref.data.length; i += 4) {
      maxDiff = Math.max(
        maxDiff,
        Math.abs(result.imageData.data[i]! - ref.data[i]!),
        Math.abs(result.imageData.data[i + 1]! - ref.data[i + 1]!),
        Math.abs(result.imageData.data[i + 2]! - ref.data[i + 2]!),
      )
    }
    expect(maxDiff).toBeLessThanOrEqual(4)
  })

  it('scales recommended WebCodecs bitrate cleanly across 1080p, 2K, 4K, and very-low quality', () => {
    const bLow = recommendedVideoBitrateBps(1920, 1080, 30, 'very-low')
    const b1080 = recommendedVideoBitrateBps(1920, 1080, 30, 'high')
    const b1440 = recommendedVideoBitrateBps(2560, 1440, 30, 'high')
    const b4k = recommendedVideoBitrateBps(3840, 2160, 30, 'high')
    const b4kMax = recommendedVideoBitrateBps(3840, 2160, 60, 'very-high')

    expect(bLow).toBeLessThan(b1080)
    expect(b1080).toBeLessThan(b1440)
    expect(b1440).toBeLessThan(b4k)
    expect(b4kMax).toBeLessThanOrEqual(65_000_000)
    expect(bLow).toBeGreaterThanOrEqual(600_000)
  })
})
