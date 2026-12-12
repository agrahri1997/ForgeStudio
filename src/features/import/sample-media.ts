/** Deterministic 100% local sample generators (0 network calls). */
import { loadMediaEngine } from '@/engine/media/media-engine'

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
const rect = (ctx: Ctx, fill: string, x: number, y: number, w: number, h: number) => { ctx.fillStyle = fill; ctx.fillRect(x, y, w, h) }
const txt = (ctx: Ctx, fill: string, font: string, s: string, x: number, y: number) => { ctx.fillStyle = fill; ctx.font = font; ctx.fillText(s, x, y) }

function paintScene(ctx: Ctx, W: number, H: number, phase: number, sparkleR: number, margin: number): void {
  const g = ctx.createLinearGradient(0, 0, 0, H)
  g.addColorStop(0, '#14281d'); g.addColorStop(0.5, '#1f4e5f'); g.addColorStop(1, '#263a47')
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H)
  for (let i = 0; i < 5; i++) {
    ctx.beginPath(); const y0 = H * (0.35 + i * 0.13); ctx.moveTo(0, y0)
    for (let x = 0; x <= W; x += 24) ctx.lineTo(x, y0 + Math.sin(x * 0.02 + phase + i) * 10)
    ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath()
    ctx.fillStyle = `rgba(250,247,241,${0.05 + i * 0.02})`; ctx.fill()
  }
  rect(ctx, 'rgba(20,40,29,0.85)', W - 220, H - 64, 210, 54)
  ctx.strokeStyle = 'rgba(250,247,241,0.35)'; ctx.strokeRect(W - 220, H - 64, 210, 54)
  txt(ctx, '#faf7f1', 'bold 14px sans-serif', 'LOCAL SAMPLE · TEXT', W - 208, H - 40)
  txt(ctx, '#ffa07d', 'bold 13px monospace', 'CRISP PIXELS 0123', W - 208, H - 20)
  if (sparkleR <= 0) return
  const cx = W - margin, cy = H - margin
  const x0 = Math.max(0, Math.floor(cx - sparkleR - 2)), y0 = Math.max(0, Math.floor(cy - sparkleR - 2))
  const pw = Math.min(W, Math.ceil(cx + sparkleR + 2)) - x0, ph = Math.min(H, Math.ceil(cy + sparkleR + 2)) - y0
  const img = ctx.getImageData(x0, y0, pw, ph), d = img.data, inv = 1 / sparkleR, exp = 0.68
  for (let py = 0; py < ph; py++) {
    const yp = Math.pow(Math.abs(y0 + py - cy) * inv, exp)
    for (let px = 0; px < pw; px++) {
      const dist = Math.pow(Math.abs(x0 + px - cx) * inv, exp) + yp
      if (dist >= 1.025) continue
      const sup = dist <= 0.96 ? 1 : (1.025 - dist) / 0.065
      const a = 0.72 * sup, i = (py * pw + px) * 4
      for (let c = 0; c < 3; c++) d[i + c] = Math.round(a * 255 + (1 - a) * d[i + c]!)
    }
  }
  ctx.putImageData(img, x0, y0)
}

const toPng = (c: HTMLCanvasElement, name: string): Promise<File> =>
  new Promise((res, rej) => c.toBlob((b) => (b ? res(new File([b], name, { type: 'image/png' })) : rej(new Error('PNG failed'))), 'image/png'))

export async function createSampleWatermarkImageFile(): Promise<File> {
  const c = Object.assign(document.createElement('canvas'), { width: 640, height: 360 })
  paintScene(c.getContext('2d', { willReadFrequently: true })!, 640, 360, 0.4, 24, 34)
  return toPng(c, 'sample-gemini-mark.png')
}

export async function createSampleScreenshotFile(): Promise<File> {
  const W = 800, H = 480, c = Object.assign(document.createElement('canvas'), { width: W, height: H }), ctx = c.getContext('2d')!
  rect(ctx, '#faf7f1', 0, 0, W, H); rect(ctx, '#14281d', 0, 0, W, 54)
  txt(ctx, '#faf7f1', 'bold 18px sans-serif', 'ForgeStudio · Sample Dashboard', 24, 34)
  rect(ctx, '#fff', 32, 84, W - 64, 356)
  txt(ctx, '#14281d', 'bold 20px sans-serif', 'Monthly Export Summary', 58, 128)
  ;[0.42, 0.68, 0.54, 0.88, 0.74, 0.95].forEach((h, i) => rect(ctx, i === 5 ? '#c7401a' : '#14281d', 62 + i * 112, 336 - Math.round(h * 140), 72, Math.round(h * 140)))
  rect(ctx, '#fbeadf', 58, 366, W - 116, 46); txt(ctx, '#a83514', 'bold 15px monospace', 'Demo Token: fs_demo_readonly_example_9042', 74, 394)
  return toPng(c, 'sample-saas-screenshot.png')
}

async function encodeClip(filename: string, sparkle: boolean, sec: number): Promise<File> {
  if (typeof VideoEncoder === 'undefined' || typeof OffscreenCanvas === 'undefined') throw new Error('WebCodecs required for sample video.')
  const { BufferTarget, CanvasSource, Mp4OutputFormat, Output, Quality, WebMOutputFormat, canEncodeVideo } = await loadMediaEngine()
  const W = 480, H = 270, fps = 24, n = Math.round(sec * fps)
  const opts = [['avc', 'mp4', 'video/mp4', 'mp4'], ['vp9', 'webm', 'video/webm', 'webm'], ['vp8', 'webm', 'video/webm', 'webm']] as const
  let enc: (typeof opts)[number] | null = null
  for (const cand of opts) if (await canEncodeVideo(cand[0], { width: W, height: H, frameRate: fps, quality: new Quality('medium') }).catch(() => false)) { enc = cand; break }
  if (!enc) throw new Error('No supported WebCodecs encoder.')
  const c = new OffscreenCanvas(W, H), ctx = c.getContext('2d', { willReadFrequently: true })!, target = new BufferTarget()
  const out = new Output({ format: enc[1] === 'mp4' ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(), target })
  const src = new CanvasSource(c, { codec: enc[0], quality: new Quality('medium') })
  out.addVideoTrack(src, { frameRate: fps }); await out.start()
  for (let i = 0; i < n; i++) { paintScene(ctx, W, H, (i / fps) * 3.2, sparkle ? 20 : 0, 30); await src.add(i / fps, 1 / fps) }
  await out.finalize()
  if (!target.buffer) throw new Error('Empty sample video.')
  return new File([target.buffer], filename.replace(/\.(mp4|webm)$/i, `.${enc[3]}`), { type: enc[2] })
}

export const createSampleVideoFile = () => encodeClip('sample-product-clip.mp4', false, 1.5)
export const createSampleWatermarkVideoFile = () => encodeClip('sample-veo-mark.mp4', true, 1.25)
