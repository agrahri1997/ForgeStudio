/**
 * Progressive Multi-Backend Scene Compositor (WebGL2 -> Canvas2D).
 * Preserves the Preview = Export visual contract via Unified Scene Graph
 * with automatic GPU device-loss recovery through MediaResourceManager.
 * (WGSL WebGPU compute/render passes are scheduled for v1.4.)
 */
import type { VideoClip, VideoDoc } from '@/engine/projects/schema'
import { mediaResourceManager } from '@/engine/resources/manager'
import { drawVideoFrame, type DrawFrameOptions, type FrameSource } from '@/engine/video/video-frame'

export type RenderBackendKind = 'webgl2' | 'canvas2d'

export interface BackendCapability {
  kind: RenderBackendKind
  webgl2: boolean
  canvas2d: boolean
}

export interface CompositorProbe {
  hasWebGl2?: () => boolean
}

const BACKEND_CHAIN: readonly RenderBackendKind[] = ['webgl2', 'canvas2d']

let currentActiveBackend: RenderBackendKind | null = null
const backendListeners = new Set<(kind: RenderBackendKind) => void>()

function probeWebGl2Sync(probe?: CompositorProbe): boolean {
  try {
    if (probe?.hasWebGl2) return probe.hasWebGl2()
    if (typeof document !== 'undefined') {
      const c = document.createElement('canvas')
      return !!c.getContext('webgl2')
    }
  } catch {
    /* ignore */
  }
  return false
}

export function getActiveRenderBackend(): RenderBackendKind {
  if (currentActiveBackend !== null) return currentActiveBackend
  const lost = mediaResourceManager.snapshot().gpuDeviceLostCount > 0
  currentActiveBackend = !lost && probeWebGl2Sync() ? 'webgl2' : 'canvas2d'
  return currentActiveBackend
}

export function setActiveRenderBackend(kind: RenderBackendKind): void {
  if (currentActiveBackend !== kind) {
    currentActiveBackend = kind
    for (const cb of backendListeners) cb(kind)
  }
}

export function subscribeRenderBackend(cb: (kind: RenderBackendKind) => void): () => void {
  backendListeners.add(cb)
  return () => backendListeners.delete(cb)
}

export function resetActiveRenderBackendForTest(): void {
  currentActiveBackend = null
}

mediaResourceManager.subscribeDeviceLost(() => {
  if (currentActiveBackend === 'webgl2') setActiveRenderBackend('canvas2d')
})

export async function detectRenderBackend(probe?: CompositorProbe): Promise<BackendCapability> {
  const webgl2 = probeWebGl2Sync(probe)
  const kind: RenderBackendKind = webgl2 ? 'webgl2' : 'canvas2d'
  if (!probe && currentActiveBackend === null) {
    setActiveRenderBackend(mediaResourceManager.snapshot().gpuDeviceLostCount > 0 ? 'canvas2d' : kind)
  }
  return { kind, webgl2, canvas2d: true }
}

/** WebGL2 textured quad shader for hardware-accelerated source frame blit. */
const GL2_VS = `#version 300 es
in vec2 aPos; in vec2 aUv; out vec2 vUv;
void main() { vUv = aUv; gl_Position = vec4(aPos, 0.0, 1.0); }`
const GL2_FS = `#version 300 es
precision mediump float;
in vec2 vUv; uniform sampler2D uTex; uniform float uAlpha; out vec4 fragColor;
void main() { vec4 c = texture(uTex, vUv); fragColor = vec4(c.rgb, c.a * uAlpha); }`

export class SceneCompositor {
  private backend: RenderBackendKind
  private unsubLost: (() => void) | null = null
  private glCanvas: HTMLCanvasElement | null = null
  private gl: WebGL2RenderingContext | null = null
  private glProg: WebGLProgram | null = null
  private glVao: WebGLVertexArrayObject | null = null
  private glVbo: WebGLBuffer | null = null
  private glTex: WebGLTexture | null = null
  private uTexLoc: WebGLUniformLocation | null = null
  private uAlphaLoc: WebGLUniformLocation | null = null
  private onFallback?: (from: RenderBackendKind, to: RenderBackendKind, reason: string) => void

  constructor(opts: {
    backend?: RenderBackendKind
    onFallback?: (from: RenderBackendKind, to: RenderBackendKind, reason: string) => void
  } = {}) {
    this.backend = opts.backend ?? getActiveRenderBackend()
    this.onFallback = opts.onFallback
    setActiveRenderBackend(this.backend)
    this.unsubLost = mediaResourceManager.subscribeDeviceLost((reason) => {
      this.downgrade(reason)
    })
  }

  get activeBackend(): RenderBackendKind {
    return this.backend
  }

  getCanvas(): HTMLCanvasElement | null {
    return this.glCanvas
  }

  setBackend(kind: RenderBackendKind): void {
    this.backend = kind
    setActiveRenderBackend(kind)
  }

  downgrade(reason: string): RenderBackendKind {
    const idx = BACKEND_CHAIN.indexOf(this.backend)
    if (idx >= 0 && idx < BACKEND_CHAIN.length - 1) {
      const prev = this.backend
      this.backend = BACKEND_CHAIN[idx + 1]!
      this.disposeGl()
      setActiveRenderBackend(this.backend)
      this.onFallback?.(prev, this.backend, reason)
    }
    return this.backend
  }

  private onContextLost = (e: Event): void => {
    e.preventDefault()
    mediaResourceManager.onGpuDeviceLost('WebGL2 context lost')
  }

  private ensureGl2(w: number, h: number): WebGL2RenderingContext | null {
    if (typeof document === 'undefined') return null
    const tw = Math.max(1, Math.round(w))
    const th = Math.max(1, Math.round(h))
    if (!this.glCanvas) {
      this.glCanvas = document.createElement('canvas')
      this.glCanvas.style.display = 'none'
      this.glCanvas.dataset.fsGl2 = '1'
      this.glCanvas.addEventListener('webglcontextlost', this.onContextLost, false)
      document.body?.appendChild(this.glCanvas)
    }
    if (this.glCanvas.width !== tw || this.glCanvas.height !== th) {
      this.glCanvas.width = tw
      this.glCanvas.height = th
    }
    if (!this.gl) {
      const gl = this.glCanvas.getContext('webgl2', {
        alpha: true,
        premultipliedAlpha: false,
        preserveDrawingBuffer: true,
      }) as WebGL2RenderingContext | null
      if (!gl) return null
      const vs = gl.createShader(gl.VERTEX_SHADER)!
      gl.shaderSource(vs, GL2_VS)
      gl.compileShader(vs)
      const fs = gl.createShader(gl.FRAGMENT_SHADER)!
      gl.shaderSource(fs, GL2_FS)
      gl.compileShader(fs)
      const prog = gl.createProgram()!
      gl.attachShader(prog, vs)
      gl.attachShader(prog, fs)
      gl.linkProgram(prog)
      gl.deleteShader(vs)
      gl.deleteShader(fs)
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        gl.deleteProgram(prog)
        return null
      }
      const vao = gl.createVertexArray()
      const vbo = gl.createBuffer()
      const tex = gl.createTexture()
      if (!vao || !vbo || !tex) {
        if (tex) gl.deleteTexture(tex)
        if (vbo) gl.deleteBuffer(vbo)
        if (vao) gl.deleteVertexArray(vao)
        gl.deleteProgram(prog)
        return null
      }
      const verts = new Float32Array([-1, -1, 0, 0, 1, -1, 1, 0, -1, 1, 0, 1, 1, 1, 1, 1])
      gl.bindVertexArray(vao)
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
      gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW)
      const posLoc = gl.getAttribLocation(prog, 'aPos')
      const uvLoc = gl.getAttribLocation(prog, 'aUv')
      gl.enableVertexAttribArray(posLoc)
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 16, 0)
      gl.enableVertexAttribArray(uvLoc)
      gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 16, 8)
      gl.bindVertexArray(null)

      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)

      this.gl = gl
      this.glProg = prog
      this.glVao = vao
      this.glVbo = vbo
      this.glTex = tex
      this.uTexLoc = gl.getUniformLocation(prog, 'uTex')
      this.uAlphaLoc = gl.getUniformLocation(prog, 'uAlpha')
    }
    return this.gl
  }

  private blitSourceGl2(source: FrameSource): FrameSource | null {
    const fw = source.videoWidth && source.videoWidth > 0 ? source.videoWidth : source.width
    const fh = source.videoHeight && source.videoHeight > 0 ? source.videoHeight : source.height
    if (fw <= 0 || fh <= 0) return null
    const gl = this.ensureGl2(fw, fh)
    if (!gl || !this.glCanvas || !this.glProg || !this.glVao || !this.glTex) {
      this.downgrade('WebGL2 context unavailable')
      return null
    }
    if (gl.isContextLost()) {
      mediaResourceManager.onGpuDeviceLost('WebGL2 context lost')
      return null
    }
    try {
      gl.viewport(0, 0, this.glCanvas.width, this.glCanvas.height)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, this.glTex)
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource)
      gl.useProgram(this.glProg)
      gl.uniform1i(this.uTexLoc, 0)
      gl.uniform1f(this.uAlphaLoc, 1.0)
      gl.bindVertexArray(this.glVao)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      gl.bindVertexArray(null)
      return this.glCanvas
    } catch {
      mediaResourceManager.onGpuDeviceLost('WebGL2 blit failed')
      return null
    }
  }

  private disposeGl(): void {
    if (this.gl) {
      if (this.glTex) this.gl.deleteTexture(this.glTex)
      if (this.glVbo) this.gl.deleteBuffer(this.glVbo)
      if (this.glVao) this.gl.deleteVertexArray(this.glVao)
      if (this.glProg) this.gl.deleteProgram(this.glProg)
    }
    if (this.glCanvas) {
      this.glCanvas.removeEventListener('webglcontextlost', this.onContextLost, false)
      this.glCanvas.remove()
    }
    this.gl = null
    this.glProg = null
    this.glVao = null
    this.glVbo = null
    this.glTex = null
    this.uTexLoc = null
    this.uAlphaLoc = null
    this.glCanvas = null
  }

  /**
   * Render a VideoDoc / UnifiedSceneGraph frame at time `t` onto target `ctx`.
   * WebGL2 uploads & draws source clip frames through textured GL2 shaders
   * before composing Spring Zoom, watermark cleanup, overlays, and captions.
   */
  renderFrame(
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    doc: VideoDoc,
    t: number,
    resolveFrame: (clip: VideoClip, sourceTime: number) => FrameSource | null,
    opts: DrawFrameOptions = {},
  ): RenderBackendKind {
    const wrappedResolve = (clip: VideoClip, sourceTime: number): FrameSource | null => {
      const src = resolveFrame(clip, sourceTime)
      if (!src || this.backend !== 'webgl2') return src
      return this.blitSourceGl2(src) ?? src
    }
    drawVideoFrame(ctx, doc, t, wrappedResolve, opts)
    return this.backend
  }

  dispose(): void {
    this.unsubLost?.()
    this.unsubLost = null
    this.disposeGl()
  }
}

/** Deterministic pixel Mean Absolute Error helper for cross-backend visual equivalence verification. */
export function computeFrameMae(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  const n = Math.min(a.length, b.length)
  if (n === 0) return 0
  let sum = 0
  let count = 0
  for (let i = 0; i < n; i += 4) {
    sum += Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!)
    count += 3
  }
  return count > 0 ? sum / count : 0
}
