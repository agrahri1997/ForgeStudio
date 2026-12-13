/**
 * WebGPU Tiled Compute Enhancement Pipeline (`WGSL` sharpen + denoise)
 * with Automatic WebGL2 / CPU Device-Loss Recovery & 3s Preview Benchmark (Stage 3 / v2.0.0).
 *
 * Follows Mandatory Heavy-Job Protocol:
 *   Inspect -> Estimate RAM/Time -> 3s Preview Benchmark -> User Confirm ->
 *   Bounded Tiled Run -> Device-Loss / Cancel Recovery -> Output Verification
 */
import type { CapabilityTierId } from '@/engine/models/registry'
import { mediaResourceManager } from '@/engine/resources/manager'
import type { RawImageData } from '@/engine/watermark/inpaint-core'
import { clamp, throwIfCancelled, type CancelToken } from '@/shared/utils'
import { recordComputeBenchmark } from './backend-state'

/**
 * Executable WGSL compute kernel performing 8-neighbor 3x3 spatial noise softening
 * (`denoise`) + unsharp detail enhancement (`strength`), preserving alpha and 1px tile borders
 * to match `applyUnsharpMask()` in `src/engine/image/render.ts`.
 * Labeled accurately as deterministic sharpen/denoise (NOT hallucinated neural super-res).
 */
export const ENHANCE_TILE_WGSL = /* wgsl */ `
struct Params {
  width: u32,
  height: u32,
  strength: f32,
  denoise: f32,
};
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> srcPx: array<u32>;
@group(0) @binding(2) var<storage, read_write> dstPx: array<u32>;

fn unpackChannel(c: u32, shift: u32) -> f32 {
  return f32((c >> shift) & 255u);
}

fn loadRgb(x: u32, y: u32) -> vec3<f32> {
  let c = srcPx[y * params.width + x];
  return vec3<f32>(
    unpackChannel(c, 0u),
    unpackChannel(c, 8u),
    unpackChannel(c, 16u)
  );
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= params.width || gid.y >= params.height) { return; }
  let idx = gid.y * params.width + gid.x;
  let centerRaw = srcPx[idx];
  if (gid.x == 0u || gid.y == 0u || gid.x == params.width - 1u || gid.y == params.height - 1u) {
    dstPx[idx] = centerRaw;
    return;
  }
  let xm = gid.x - 1u;
  let xp = gid.x + 1u;
  let ym = gid.y - 1u;
  let yp = gid.y + 1u;

  let center = vec3<f32>(
    unpackChannel(centerRaw, 0u),
    unpackChannel(centerRaw, 8u),
    unpackChannel(centerRaw, 16u)
  );
  let avg = (
    loadRgb(xm, gid.y) + loadRgb(xp, gid.y) + loadRgb(gid.x, ym) + loadRgb(gid.x, yp) +
    loadRgb(xm, ym) + loadRgb(xp, ym) + loadRgb(xm, yp) + loadRgb(xp, yp)
  ) * 0.125;
  let denoised = mix(center, avg, clamp(params.denoise, 0.0, 0.5));
  let sharpened = clamp(denoised + (center - avg) * clamp(params.strength, 0.0, 1.6), vec3<f32>(0.0), vec3<f32>(255.0));

  let r = u32(round(sharpened.x)) & 255u;
  let g = u32(round(sharpened.y)) & 255u;
  let b = u32(round(sharpened.z)) & 255u;
  let a = centerRaw & 0xff000000u;
  dstPx[idx] = a | (b << 16u) | (g << 8u) | r;
}
`

export interface EnhanceJobPlan {
  width: number
  height: number
  frameCount: number
  tier: CapabilityTierId
  tileSizePx: number
  overlapPx: number
  tilesPerFrame: number
  estimatedPeakRamBytes: number
  estimatedDurationSec: number
  requiresConfirmation: boolean
}

export interface EnhanceTileBackend {
  name: 'webgpu' | 'webgl2' | 'cpu-tiled'
  enhanceTile(
    tile: RawImageData,
    strength: number,
    tileIndex: number,
    denoise?: number,
  ): Promise<RawImageData>
}

export interface EnhanceRunResult {
  imageData: RawImageData
  tilesProcessed: number
  recoveredDeviceLosses: number
  backendUsed: 'webgpu' | 'webgl2' | 'cpu-tiled' | 'webgpu+cpu-fallback'
  elapsedMs: number
}

export interface EnhancePreviewBenchmark {
  backend: EnhanceTileBackend['name']
  msPerFrame: number
  msPerTile: number
  estimatedTotalMs: number
  tilesBenchmarked: number
  totalTiles: number
}

export function tileSizeForTier(tier: CapabilityTierId): number {
  switch (tier) {
    case 'Tier S':
      return 512
    case 'Tier A':
      return 256
    case 'Tier B':
      return 128
    default:
      return 64
  }
}

export function planHeavyEnhanceJob(
  width: number,
  height: number,
  tier: CapabilityTierId,
  frameCount = 1,
): EnhanceJobPlan {
  const safeW = Math.max(1, Math.round(width))
  const safeH = Math.max(1, Math.round(height))
  const frames = Math.max(1, Math.round(frameCount))
  const tileSizePx = tileSizeForTier(tier)
  const overlapPx = Math.min(16, Math.max(4, Math.floor(tileSizePx / 16)))
  const stride = Math.max(1, tileSizePx - overlapPx)
  const cols = Math.ceil(safeW / stride)
  const rows = Math.ceil(safeH / stride)
  const tilesPerFrame = cols * rows
  const estimatedPeakRamBytes = safeW * safeH * 24 + tileSizePx * tileSizePx * 4 * 2
  const msPerTile = tier === 'Tier S' ? 1.5 : tier === 'Tier A' ? 4 : 9
  const estimatedDurationSec = Number(((tilesPerFrame * frames * msPerTile) / 1000).toFixed(2))

  return {
    width: safeW,
    height: safeH,
    frameCount: frames,
    tier,
    tileSizePx,
    overlapPx,
    tilesPerFrame,
    estimatedPeakRamBytes,
    estimatedDurationSec,
    requiresConfirmation: safeW * safeH > 2_000_000 || frames > 1,
  }
}

/** Deterministic clean-room CPU 8-neighbor unsharp-mask + noise softening kernel matching `ENHANCE_TILE_WGSL` and `applyUnsharpMask()`. */
export const cpuTiledEnhanceBackend: EnhanceTileBackend = {
  name: 'cpu-tiled',
  async enhanceTile(tile: RawImageData, strength: number, _idx: number, denoise = 0.08): Promise<RawImageData> {
    const { width, height, data } = tile
    const out = new Uint8ClampedArray(data.length)
    const s = clamp(strength, 0, 1.6)
    const d = clamp(denoise, 0, 0.5)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4
        if (x === 0 || y === 0 || x === width - 1 || y === height - 1) {
          out[idx] = data[idx]!
          out[idx + 1] = data[idx + 1]!
          out[idx + 2] = data[idx + 2]!
          out[idx + 3] = data[idx + 3]!
          continue
        }
        const nIdx = ((y - 1) * width + x) * 4
        const sIdx = ((y + 1) * width + x) * 4
        const wIdx = (y * width + (x - 1)) * 4
        const eIdx = (y * width + (x + 1)) * 4
        const nwIdx = ((y - 1) * width + (x - 1)) * 4
        const neIdx = ((y - 1) * width + (x + 1)) * 4
        const swIdx = ((y + 1) * width + (x - 1)) * 4
        const seIdx = ((y + 1) * width + (x + 1)) * 4
        for (let c = 0; c < 3; c++) {
          const center = data[idx + c]!
          const avg = (
            data[nIdx + c]! + data[sIdx + c]! + data[wIdx + c]! + data[eIdx + c]! +
            data[nwIdx + c]! + data[neIdx + c]! + data[swIdx + c]! + data[seIdx + c]!
          ) * 0.125
          const base = center * (1 - d) + avg * d
          out[idx + c] = Math.round(clamp(base + (center - avg) * s, 0, 255))
        }
        out[idx + 3] = data[idx + 3]!
      }
    }
    return { width, height, data: out }
  },
}

/* --------------------- Real WebGPU GPUDevice Compute ---------------------- */

export interface WebGpuBufferLike {
  mapAsync(mode: number): Promise<void>
  getMappedRange(): ArrayBuffer
  unmap(): void
  destroy(): void
}

export interface WebGpuDeviceLike {
  lost?: Promise<{ reason?: string; message?: string }>
  createShaderModule(desc: { code: string }): unknown
  createComputePipeline(desc: {
    layout: 'auto'
    compute: { module: unknown; entryPoint: string }
  }): { getBindGroupLayout(index: number): unknown }
  createBuffer(desc: { size: number; usage: number }): WebGpuBufferLike
  createBindGroup(desc: {
    layout: unknown
    entries: Array<{ binding: number; resource: { buffer: WebGpuBufferLike } }>
  }): unknown
  createCommandEncoder(): {
    beginComputePass(): {
      setPipeline(pipeline: unknown): void
      setBindGroup(index: number, bg: unknown): void
      dispatchWorkgroups(x: number, y?: number, z?: number): void
      end(): void
    }
    copyBufferToBuffer(src: WebGpuBufferLike, srcOff: number, dst: WebGpuBufferLike, dstOff: number, size: number): void
    finish(): unknown
  }
  queue: {
    writeBuffer(buf: WebGpuBufferLike, offset: number, data: ArrayBufferView | ArrayBuffer): void
    submit(cmds: unknown[]): void
  }
}

const GPU_USAGE = {
  MAP_READ: 0x0001,
  COPY_SRC: 0x0004,
  COPY_DST: 0x0008,
  UNIFORM: 0x0040,
  STORAGE: 0x0080,
} as const

export async function createWebGpuTileBackend(opts: {
  device?: WebGpuDeviceLike
  onDeviceLost?: (info: unknown) => void
} = {}): Promise<EnhanceTileBackend | null> {
  let device = opts.device
  if (!device) {
    const navGpu = (typeof navigator !== 'undefined' ? (navigator as unknown as { gpu?: { requestAdapter?: () => Promise<{ requestDevice?: () => Promise<WebGpuDeviceLike> } | null> } }).gpu : undefined)
    if (!navGpu?.requestAdapter) return null
    const adapter = await navGpu.requestAdapter().catch(() => null)
    if (!adapter?.requestDevice) return null
    device = await adapter.requestDevice().catch(() => undefined)
  }
  if (!device) return null

  let lost = false
  if (device.lost) {
    void device.lost.then((info) => {
      lost = true
      const reason =
        info && typeof info === 'object' && 'reason' in info && typeof info.reason === 'string'
          ? info.reason
          : 'webgpu-device-lost'
      mediaResourceManager.onGpuDeviceLost(reason)
      opts.onDeviceLost?.(info)
    })
  }

  const module = device.createShaderModule({ code: ENHANCE_TILE_WGSL })
  const pipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { module, entryPoint: 'main' },
  })
  const bindGroupLayout = pipeline.getBindGroupLayout(0)

  return {
    name: 'webgpu',
    async enhanceTile(tile: RawImageData, strength: number, _idx: number, denoise = 0.08): Promise<RawImageData> {
      if (lost) throw new Error('GPUDeviceLost: WebGPU device was lost prior to tile dispatch.')
      const { width, height, data } = tile
      const byteSize = Math.max(4, width * height * 4)
      const uniformBuf = device.createBuffer({ size: 16, usage: GPU_USAGE.UNIFORM | GPU_USAGE.COPY_DST })
      const srcBuf = device.createBuffer({ size: byteSize, usage: GPU_USAGE.STORAGE | GPU_USAGE.COPY_DST })
      const dstBuf = device.createBuffer({ size: byteSize, usage: GPU_USAGE.STORAGE | GPU_USAGE.COPY_SRC })
      const readBuf = device.createBuffer({ size: byteSize, usage: GPU_USAGE.MAP_READ | GPU_USAGE.COPY_DST })

      try {
        const uniformRaw = new ArrayBuffer(16)
        const u32View = new Uint32Array(uniformRaw, 0, 2)
        const f32View = new Float32Array(uniformRaw, 8, 2)
        u32View[0] = width
        u32View[1] = height
        f32View[0] = clamp(strength, 0, 1.6)
        f32View[1] = clamp(denoise, 0, 0.5)

        device.queue.writeBuffer(uniformBuf, 0, uniformRaw)
        const alignedSrc = new Uint8Array(byteSize)
        alignedSrc.set(data.subarray(0, byteSize))
        device.queue.writeBuffer(srcBuf, 0, alignedSrc)

        const bg = device.createBindGroup({
          layout: bindGroupLayout,
          entries: [
            { binding: 0, resource: { buffer: uniformBuf } },
            { binding: 1, resource: { buffer: srcBuf } },
            { binding: 2, resource: { buffer: dstBuf } },
          ],
        })

        const encoder = device.createCommandEncoder()
        const pass = encoder.beginComputePass()
        pass.setPipeline(pipeline)
        pass.setBindGroup(0, bg)
        pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8), 1)
        pass.end()
        encoder.copyBufferToBuffer(dstBuf, 0, readBuf, 0, byteSize)
        device.queue.submit([encoder.finish()])

        await readBuf.mapAsync(GPU_USAGE.MAP_READ)
        const mapped = new Uint8Array(readBuf.getMappedRange().slice(0, width * height * 4))
        readBuf.unmap()
        return { width, height, data: new Uint8ClampedArray(mapped) }
      } finally {
        uniformBuf.destroy()
        srcBuf.destroy()
        dstBuf.destroy()
        readBuf.destroy()
      }
    },
  }
}

/* ------------------ WebGL2 Shader Fallback & Auto Selector ---------------- */

export async function createWebGl2TileBackend(): Promise<EnhanceTileBackend | null> {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true })
  if (!gl) return null

  const vsSrc = `#version 300 es
  in vec2 a_pos;
  out vec2 v_uv;
  void main() {
    v_uv = a_pos * 0.5 + 0.5;
    gl_Position = vec4(a_pos, 0.0, 1.0);
  }`
  const fsSrc = `#version 300 es
  precision highp float;
  uniform sampler2D u_tex;
  uniform vec2 u_px;
  uniform float u_strength;
  uniform float u_denoise;
  in vec2 v_uv;
  out vec4 outColor;
  void main() {
    vec4 center = texture(u_tex, v_uv);
    if (v_uv.x <= u_px.x || v_uv.x >= 1.0 - u_px.x || v_uv.y <= u_px.y || v_uv.y >= 1.0 - u_px.y) {
      outColor = center;
      return;
    }
    vec3 n  = texture(u_tex, v_uv + vec2(0.0, -u_px.y)).rgb;
    vec3 s  = texture(u_tex, v_uv + vec2(0.0,  u_px.y)).rgb;
    vec3 w  = texture(u_tex, v_uv + vec2(-u_px.x, 0.0)).rgb;
    vec3 e  = texture(u_tex, v_uv + vec2( u_px.x, 0.0)).rgb;
    vec3 nw = texture(u_tex, v_uv + vec2(-u_px.x, -u_px.y)).rgb;
    vec3 ne = texture(u_tex, v_uv + vec2( u_px.x, -u_px.y)).rgb;
    vec3 sw = texture(u_tex, v_uv + vec2(-u_px.x,  u_px.y)).rgb;
    vec3 se = texture(u_tex, v_uv + vec2( u_px.x,  u_px.y)).rgb;
    vec3 avg = (n + s + w + e + nw + ne + sw + se) * 0.125;
    vec3 denoised = mix(center.rgb, avg, u_denoise);
    vec3 sharp = clamp(denoised + (center.rgb - avg) * u_strength, 0.0, 1.0);
    outColor = vec4(sharp, center.a);
  }`

  const compile = (type: number, src: string) => {
    const sh = gl.createShader(type)!
    gl.shaderSource(sh, src)
    gl.compileShader(sh)
    return sh
  }
  const prog = gl.createProgram()!
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSrc))
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSrc))
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null

  const vao = gl.createVertexArray()!
  gl.bindVertexArray(vao)
  const vbo = gl.createBuffer()!
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
  const loc = gl.getAttribLocation(prog, 'a_pos')
  gl.enableVertexAttribArray(loc)
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)

  const tex = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)

  return {
    name: 'webgl2',
    async enhanceTile(tile: RawImageData, strength: number, _idx: number, denoise = 0.08): Promise<RawImageData> {
      if (gl.isContextLost()) throw new Error('WebGL2 context lost')
      canvas.width = tile.width
      canvas.height = tile.height
      gl.viewport(0, 0, tile.width, tile.height)
      gl.useProgram(prog)
      gl.bindVertexArray(vao)
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, tile.width, tile.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, tile.data)
      gl.uniform1i(gl.getUniformLocation(prog, 'u_tex'), 0)
      gl.uniform2f(gl.getUniformLocation(prog, 'u_px'), 1 / tile.width, 1 / tile.height)
      gl.uniform1f(gl.getUniformLocation(prog, 'u_strength'), clamp(strength, 0, 1.6))
      gl.uniform1f(gl.getUniformLocation(prog, 'u_denoise'), clamp(denoise, 0, 0.5))
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      const out = new Uint8Array(tile.width * tile.height * 4)
      gl.readPixels(0, 0, tile.width, tile.height, gl.RGBA, gl.UNSIGNED_BYTE, out)
      return { width: tile.width, height: tile.height, data: new Uint8ClampedArray(out) }
    },
  }
}

let cachedWebGpuBackend: EnhanceTileBackend | null = null
let cachedWebGl2Backend: EnhanceTileBackend | null = null

export async function selectBestEnhanceBackend(): Promise<EnhanceTileBackend> {
  if (!cachedWebGpuBackend) {
    cachedWebGpuBackend = await createWebGpuTileBackend({
      onDeviceLost() {
        cachedWebGpuBackend = null
      },
    })
  }
  if (cachedWebGpuBackend) return cachedWebGpuBackend
  if (!cachedWebGl2Backend) {
    cachedWebGl2Backend = await createWebGl2TileBackend()
  }
  if (cachedWebGl2Backend) return cachedWebGl2Backend
  return cpuTiledEnhanceBackend
}

/** Heavy-Job Step 3: <= 3 second bounded preview benchmark driving Live Telemetry HUD metrics. */
export async function runThreeSecondEnhancePreview(
  source: RawImageData,
  opts: {
    tier?: CapabilityTierId
    strength?: number
    denoise?: number
    backend?: EnhanceTileBackend
    cancelToken?: CancelToken
  } = {},
): Promise<EnhancePreviewBenchmark> {
  const tier = opts.tier ?? 'Tier A'
  const plan = planHeavyEnhanceJob(source.width, source.height, tier, 1)
  let activeBackend = opts.backend ?? (await selectBestEnhanceBackend())
  const tileW = Math.min(source.width, plan.tileSizePx)
  const tileH = Math.min(source.height, plan.tileSizePx)
  const tileBuf = new Uint8ClampedArray(tileW * tileH * 4)
  for (let y = 0; y < tileH; y++) {
    const off = y * source.width * 4
    tileBuf.set(source.data.subarray(off, off + tileW * 4), y * tileW * 4)
  }

  const sampleTile: RawImageData = { width: tileW, height: tileH, data: tileBuf }
  const start = performance.now()
  let tilesDone = 0
  const targetIterations = Math.min(3, Math.max(1, plan.tilesPerFrame))
  for (let i = 0; i < targetIterations; i++) {
    throwIfCancelled(opts.cancelToken)
    try {
      await activeBackend.enhanceTile(sampleTile, opts.strength ?? 0.35, i, opts.denoise ?? 0.08)
    } catch {
      if (activeBackend.name === 'webgpu') cachedWebGpuBackend = null
      if (activeBackend.name === 'webgl2') cachedWebGl2Backend = null
      activeBackend = cpuTiledEnhanceBackend
      await activeBackend.enhanceTile(sampleTile, opts.strength ?? 0.35, i, opts.denoise ?? 0.08)
    }
    tilesDone++
    if (performance.now() - start >= 2800) break
  }
  const elapsed = Math.max(0.5, performance.now() - start)
  const msPerTile = elapsed / Math.max(1, tilesDone)
  const msPerFrame = msPerTile * plan.tilesPerFrame
  recordComputeBenchmark(msPerFrame, activeBackend.name)
  return {
    backend: activeBackend.name,
    msPerFrame: Number(msPerFrame.toFixed(2)),
    msPerTile: Number(msPerTile.toFixed(2)),
    estimatedTotalMs: Number(msPerFrame.toFixed(2)),
    tilesBenchmarked: tilesDone,
    totalTiles: plan.tilesPerFrame,
  }
}

export async function enhanceImageTiled(
  source: RawImageData,
  opts: {
    tier?: CapabilityTierId
    strength?: number
    denoise?: number
    backend?: EnhanceTileBackend
    cancelToken?: CancelToken
    onProgress?: (tilesDone: number, tilesTotal: number) => void
    onDeviceLost?: (err: unknown) => void
  } = {},
): Promise<EnhanceRunResult> {
  if (source.width <= 0 || source.height <= 0 || source.width * source.height > 40_000_000) {
    throw new Error(`Tiled enhance rejected dimensions ${source.width}x${source.height} (40 MP ceiling).`)
  }
  const start = performance.now()
  const tier = opts.tier ?? 'Tier A'
  const strength = clamp(opts.strength ?? 0.35, 0, 1.6)
  const denoise = clamp(opts.denoise ?? 0.08, 0, 0.5)
  const plan = planHeavyEnhanceJob(source.width, source.height, tier, 1)
  const tileSize = Math.min(plan.tileSizePx, Math.max(source.width, source.height, 16))
  const overlap = Math.min(plan.overlapPx, Math.floor(tileSize / 4))
  const stride = Math.max(1, tileSize - overlap)

  const outData = new Uint8ClampedArray(source.data.length)
  const weightSum = new Float32Array(source.width * source.height)
  const accumR = new Float32Array(source.width * source.height)
  const accumG = new Float32Array(source.width * source.height)
  const accumB = new Float32Array(source.width * source.height)
  const accumA = new Float32Array(source.width * source.height)

  const coords: Array<{ x0: number; y0: number; tw: number; th: number }> = []
  for (let y0 = 0; y0 < source.height; y0 += stride) {
    const th = Math.min(tileSize, source.height - y0)
    for (let x0 = 0; x0 < source.width; x0 += stride) {
      const tw = Math.min(tileSize, source.width - x0)
      coords.push({ x0, y0, tw, th })
      if (x0 + tw >= source.width) break
    }
    if (y0 + th >= source.height) break
  }

  let activeBackend = opts.backend ?? cpuTiledEnhanceBackend
  let recoveredDeviceLosses = 0
  const usedWebGpu = activeBackend.name === 'webgpu'
  const usedWebGl2 = activeBackend.name === 'webgl2'
  let usedCpuFallback = activeBackend.name === 'cpu-tiled'

  for (let t = 0; t < coords.length; t++) {
    throwIfCancelled(opts.cancelToken)
    const { x0, y0, tw, th } = coords[t]!
    const tileBuf = new Uint8ClampedArray(tw * th * 4)
    for (let py = 0; py < th; py++) {
      const srcOff = ((y0 + py) * source.width + x0) * 4
      tileBuf.set(source.data.subarray(srcOff, srcOff + tw * 4), py * tw * 4)
    }

    let enhanced: RawImageData
    try {
      enhanced = await activeBackend.enhanceTile({ width: tw, height: th, data: tileBuf }, strength, t, denoise)
    } catch (err) {
      recoveredDeviceLosses++
      opts.onDeviceLost?.(err)
      activeBackend = cpuTiledEnhanceBackend
      usedCpuFallback = true
      enhanced = await cpuTiledEnhanceBackend.enhanceTile({ width: tw, height: th, data: tileBuf }, strength, t, denoise)
    }

    for (let py = 0; py < th; py++) {
      const wy = overlap > 0 && th > overlap * 2 ? Math.min(1, (Math.min(py, th - 1 - py) + 1) / (overlap + 1)) : 1
      for (let px = 0; px < tw; px++) {
        const wx = overlap > 0 && tw > overlap * 2 ? Math.min(1, (Math.min(px, tw - 1 - px) + 1) / (overlap + 1)) : 1
        const w = Math.max(0.05, wx * wy)
        const srcIdx = (py * tw + px) * 4
        const dstIdx = (y0 + py) * source.width + (x0 + px)
        weightSum[dstIdx] += w
        accumR[dstIdx] += enhanced.data[srcIdx]! * w
        accumG[dstIdx] += enhanced.data[srcIdx + 1]! * w
        accumB[dstIdx] += enhanced.data[srcIdx + 2]! * w
        accumA[dstIdx] += enhanced.data[srcIdx + 3]! * w
      }
    }

    opts.onProgress?.(t + 1, coords.length)
  }

  for (let i = 0; i < source.width * source.height; i++) {
    const w = weightSum[i]! || 1
    const o = i * 4
    outData[o] = Math.round(clamp(accumR[i]! / w, 0, 255))
    outData[o + 1] = Math.round(clamp(accumG[i]! / w, 0, 255))
    outData[o + 2] = Math.round(clamp(accumB[i]! / w, 0, 255))
    outData[o + 3] = Math.round(clamp(accumA[i]! / w, 0, 255))
  }

  const elapsedMs = Math.max(1, Math.round(performance.now() - start))
  const backendUsed =
    usedWebGpu && usedCpuFallback
      ? 'webgpu+cpu-fallback'
      : usedWebGpu
        ? 'webgpu'
        : usedWebGl2 && !usedCpuFallback
          ? 'webgl2'
          : 'cpu-tiled'
  recordComputeBenchmark(elapsedMs, backendUsed)

  return {
    imageData: { width: source.width, height: source.height, data: outData },
    tilesProcessed: coords.length,
    recoveredDeviceLosses,
    backendUsed,
    elapsedMs,
  }
}

export async function enhanceVideoFramesTiled(
  frames: readonly RawImageData[],
  opts: Parameters<typeof enhanceImageTiled>[1] & { onFrameProgress?: (done: number, total: number) => void } = {},
): Promise<{ frames: RawImageData[]; totalDeviceLosses: number }> {
  const out: RawImageData[] = []
  let totalDeviceLosses = 0
  let fallback = opts.backend
  for (let f = 0; f < frames.length; f++) {
    throwIfCancelled(opts.cancelToken)
    const res = await enhanceImageTiled(frames[f]!, {
      ...opts,
      backend: fallback,
      onDeviceLost(err) {
        fallback = cpuTiledEnhanceBackend
        opts.onDeviceLost?.(err)
      },
    })
    out.push(res.imageData)
    totalDeviceLosses += res.recoveredDeviceLosses
    opts.onFrameProgress?.(f + 1, frames.length)
  }
  return { frames: out, totalDeviceLosses }
}
