/**
 * Image rendering engine — the single source of truth for preview AND export.
 * Both paths call renderImageDoc(), so parity is guaranteed by construction.
 */
import type { ImageDoc, Layer, Adjustments } from '@/engine/projects/schema'

export interface Size {
  w: number
  h: number
}

/** Output size after crop + rotation + explicit resize. */
export function computeOutputSize(doc: ImageDoc, srcW: number, srcH: number): Size {
  const crop = doc.transform.crop ?? { x: 0, y: 0, w: srcW, h: srcH }
  let w = crop.w
  let h = crop.h
  if (doc.transform.rotate === 90 || doc.transform.rotate === 270) {
    ;[w, h] = [h, w]
  }
  if (doc.transform.resize) {
    return { w: doc.transform.resize.w, h: doc.transform.resize.h }
  }
  return { w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)) }
}

/** Convert a normalized rectangle in current output/document space `[0..1]` back into source-pixel crop bounds across all 8 rotate/flip orientations. */
export function docRectToSourceCrop(
  doc: ImageDoc,
  srcW: number,
  srcH: number,
  rect: { x: number; y: number; w: number; h: number },
): { x: number; y: number; w: number; h: number } {
  const current = doc.transform.crop ?? { x: 0, y: 0, w: srcW, h: srcH }
  const rot = doc.transform.rotate
  const flipH = doc.transform.flipH
  const flipV = doc.transform.flipV

  const mapPoint = (ox: number, oy: number) => {
    const dx = ox - 0.5
    const dy = oy - 0.5
    let rx = dx
    let ry = dy
    if (rot === 90) {
      rx = dy
      ry = -dx
    } else if (rot === 180) {
      rx = -dx
      ry = -dy
    } else if (rot === 270) {
      rx = -dy
      ry = dx
    }
    const u = (flipH ? -rx : rx) + 0.5
    const v = (flipV ? -ry : ry) + 0.5
    return {
      x: current.x + u * current.w,
      y: current.y + v * current.h,
    }
  }

  const p0 = mapPoint(rect.x, rect.y)
  const p1 = mapPoint(rect.x + rect.w, rect.y + rect.h)
  const minX = Math.max(0, Math.min(srcW - 1, Math.round(Math.min(p0.x, p1.x))))
  const minY = Math.max(0, Math.min(srcH - 1, Math.round(Math.min(p0.y, p1.y))))
  const maxX = Math.max(minX + 1, Math.min(srcW, Math.round(Math.max(p0.x, p1.x))))
  const maxY = Math.max(minY + 1, Math.min(srcH, Math.round(Math.max(p0.y, p1.y))))
  return {
    x: minX,
    y: minY,
    w: Math.max(1, maxX - minX),
    h: Math.max(1, maxY - minY),
  }
}

/** Source-space point -> post-transform (document) space. Used for hit tests. */

function filterString(a: Adjustments): string {
  const parts: string[] = []
  if (a.brightness !== 0) parts.push(`brightness(${1 + a.brightness})`)
  if (a.contrast !== 0) parts.push(`contrast(${1 + a.contrast})`)
  if (a.saturation !== 0) parts.push(`saturate(${Math.max(0, 1 + a.saturation)})`)
  if (a.hue !== 0) parts.push(`hue-rotate(${a.hue}deg)`)
  if (a.blur > 0) parts.push(`blur(${a.blur}px)`)
  if (a.grayscale > 0) parts.push(`grayscale(${a.grayscale})`)
  if (a.sepia > 0) parts.push(`sepia(${a.sepia})`)
  if (a.invert > 0) parts.push(`invert(${a.invert})`)
  return parts.length > 0 ? parts.join(' ') : 'none'
}

function isNeutral(a: Adjustments): boolean {
  return (
    a.brightness === 0 &&
    a.contrast === 0 &&
    a.saturation === 0 &&
    a.hue === 0 &&
    a.blur === 0 &&
    a.grayscale === 0 &&
    a.sepia === 0 &&
    a.invert === 0 &&
    a.exposure === 0 &&
    a.temperature === 0 &&
    a.tint === 0 &&
    a.sharpen === 0 &&
    (a.denoise ?? 0) === 0
  )
}

export type Canvas2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

function makeCanvas(w: number, h: number): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(Math.max(1, w), Math.max(1, h))
  const c = document.createElement('canvas')
  c.width = Math.max(1, w)
  c.height = Math.max(1, h)
  return c
}

/**
 * Render the image document into `target` at the given scale
 * (scale 1 = full output resolution).
 */
export function renderImageDoc(
  target: HTMLCanvasElement | OffscreenCanvas,
  doc: ImageDoc,
  source: CanvasImageSource & { width: number; height: number },
  opts: { scale?: number } = {},
): void {
  const scale = opts.scale ?? 1
  const out = computeOutputSize(doc, source.width, source.height)
  const W = Math.max(1, Math.round(out.w * scale))
  const H = Math.max(1, Math.round(out.h * scale))
  if (W * H > 40e6) {
    throw new Error('Output image exceeds the 40 MP safety limit.')
  }
  target.width = W
  target.height = H
  const ctx = target.getContext('2d') as Canvas2D | null
  if (!ctx) return
  ctx.clearRect(0, 0, W, H)

  /* -------- 1. Base: crop + rotate + flip into a staging canvas -------- */
  const base = makeCanvas(W, H)
  const bctx = base.getContext('2d') as Canvas2D
  const crop = doc.transform.crop ?? { x: 0, y: 0, w: source.width, h: source.height }
  bctx.save()
  bctx.translate(W / 2, H / 2)
  bctx.rotate((doc.transform.rotate * Math.PI) / 180)
  const swap = doc.transform.rotate === 90 || doc.transform.rotate === 270
  const drawW = (swap ? H : W) * 1
  const drawH = (swap ? W : H) * 1
  if (doc.transform.flipH) bctx.scale(-1, 1)
  if (doc.transform.flipV) bctx.scale(1, -1)
  bctx.drawImage(source, crop.x, crop.y, crop.w, crop.h, -drawW / 2, -drawH / 2, drawW, drawH)
  bctx.restore()

  /* -------- 2. Adjustments -------- */
  const a = doc.adjustments
  if (isNeutral(a)) {
    ctx.drawImage(base, 0, 0)
  } else {
    const adj = makeCanvas(W, H)
    const actx = adj.getContext('2d') as Canvas2D
    actx.filter = filterString(a)
    actx.drawImage(base, 0, 0)
    actx.filter = 'none'
    // Exposure: gamma lift via 'lighter' overlay of the image itself
    if (a.exposure !== 0) {
      actx.save()
      actx.globalCompositeOperation = a.exposure > 0 ? 'lighter' : 'multiply'
      actx.globalAlpha = Math.abs(a.exposure) * 0.55
      actx.drawImage(a.exposure > 0 ? base : adj, 0, 0)
      actx.restore()
    }
    // Temperature: warm/cool overlay
    if (a.temperature !== 0) {
      actx.save()
      actx.globalCompositeOperation = 'soft-light'
      actx.globalAlpha = Math.min(0.85, Math.abs(a.temperature) * 0.85)
      actx.fillStyle = a.temperature > 0 ? '#ff9a2e' : '#3e9bff'
      actx.fillRect(0, 0, W, H)
      actx.restore()
    }
    // Tint: magenta/green overlay
    if (a.tint !== 0) {
      actx.save()
      actx.globalCompositeOperation = 'soft-light'
      actx.globalAlpha = Math.min(0.7, Math.abs(a.tint) * 0.7)
      actx.fillStyle = a.tint > 0 ? '#ff54d4' : '#4dff6e'
      actx.fillRect(0, 0, W, H)
      actx.restore()
    }
    ctx.drawImage(adj, 0, 0)
    // Sharpen + Denoise: exact Preview=Export parity
    if (a.sharpen > 0 || (a.denoise ?? 0) > 0) {
      applyUnsharpMask(ctx, W, H, a.sharpen, a.denoise ?? 0)
    }
  }

  /* -------- 3. Layers (bottom to top) -------- */
  for (const layer of doc.layers) {
    if (!layer.visible) continue
    drawLayer(ctx, layer, W, H, scale, base)
  }
}

/** Region effects read from the pre-layer base so effects stack naturally. */
function drawLayer(
  ctx: Canvas2D,
  layer: Layer,
  W: number,
  H: number,
  scale: number,
  _base: OffscreenCanvas | HTMLCanvasElement,
): void {
  ctx.save()
  ctx.globalAlpha = layer.opacity
  switch (layer.type) {
    case 'text':
      drawTextLayer(ctx, layer, scale)
      break
    case 'shape':
      drawShapeLayer(ctx, layer, scale)
      break
    case 'region-effect':
      drawRegionEffect(ctx, layer, W, H, scale)
      break
    case 'terminal':
      drawTerminalLayer(ctx, layer, scale)
      break
  }
  ctx.restore()
}

function fontString(layer: { bold: boolean; italic: boolean; fontSize: number; fontFamily: string }): string {
  const parts: string[] = []
  if (layer.italic) parts.push('italic')
  if (layer.bold) parts.push('700')
  parts.push(`${Math.max(1, layer.fontSize * 1)}px`)
  parts.push(layer.fontFamily)
  return parts.join(' ')
}

function wrapText(ctx: Canvas2D, text: string, maxWidth: number): string[] {
  const lines: string[] = []
  for (const paragraph of text.split('\n')) {
    if (paragraph === '') {
      lines.push('')
      continue
    }
    const words = paragraph.split(/\s+/)
    let current = ''
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word
      if (ctx.measureText(candidate).width <= maxWidth || current === '') {
        current = candidate
      } else {
        lines.push(current)
        current = word
      }
    }
    lines.push(current)
  }
  return lines
}

function drawTextLayer(ctx: Canvas2D, layer: Extract<Layer, { type: 'text' }>, scale: number): void {
  const x = layer.x * scale
  const y = layer.y * scale
  const fontSize = layer.fontSize * scale
  ctx.font = fontString({ ...layer, fontSize })
  ctx.textBaseline = 'top'
  ctx.textAlign = 'left'
  const maxW = layer.maxWidth ? layer.maxWidth * scale : Number.POSITIVE_INFINITY
  const lines = wrapText(ctx, layer.text, maxW)
  const lineH = fontSize * 1.3
  const padding = layer.padding * scale
  const widest = Math.max(1, ...lines.map((l) => ctx.measureText(l).width))
  if (layer.background) {
    const bx = layer.align === 'center' ? x - widest / 2 : layer.align === 'right' ? x - widest : x
    ctx.fillStyle = layer.background
    roundRect(ctx, bx - padding, y - padding, widest + padding * 2, lines.length * lineH + padding * 2, 4 * scale)
    ctx.fill()
  }
  ctx.fillStyle = layer.color
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const ly = y + i * lineH
    let lx = x
    if (layer.align === 'center') lx = x - ctx.measureText(line).width / 2
    else if (layer.align === 'right') lx = x - ctx.measureText(line).width
    ctx.fillText(line, lx, ly)
  }
}

function drawShapeLayer(ctx: Canvas2D, layer: Extract<Layer, { type: 'shape' }>, scale: number): void {
  const x = layer.x * scale
  const y = layer.y * scale
  const w = layer.w * scale
  const h = layer.h * scale
  ctx.lineWidth = layer.strokeWidth * scale
  ctx.strokeStyle = layer.stroke
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  if (layer.fill) ctx.fillStyle = layer.fill
  switch (layer.shape) {
    case 'rect':
      if (layer.fill) ctx.fillRect(x, y, w, h)
      ctx.strokeRect(x, y, w, h)
      break
    case 'ellipse': {
      ctx.beginPath()
      ctx.ellipse(x + w / 2, y + h / 2, Math.abs(w / 2), Math.abs(h / 2), 0, 0, Math.PI * 2)
      if (layer.fill) ctx.fill()
      ctx.stroke()
      break
    }
    case 'line':
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x + w, y + h)
      ctx.stroke()
      break
    case 'arrow': {
      // Draw from (x,y) toward (x+w, y+h)
      const x2 = x + w
      const y2 = y + h
      const angle = Math.atan2(h, w)
      const headLen = Math.max(10 * scale, layer.strokeWidth * 4 * scale)
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x2, y2)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(x2, y2)
      ctx.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6))
      ctx.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6))
      ctx.closePath()
      if (layer.fill) ctx.fill()
      else {
        ctx.fillStyle = layer.stroke
        ctx.fill()
      }
      break
    }
  }
}

function drawRegionEffect(ctx: Canvas2D, layer: Extract<Layer, { type: 'region-effect' }>, W: number, H: number, scale: number): void {
  const x = Math.max(0, Math.round(layer.x * scale))
  const y = Math.max(0, Math.round(layer.y * scale))
  const w = Math.min(W - x, Math.round(layer.w * scale))
  const h = Math.min(H - y, Math.round(layer.h * scale))
  if (w <= 0 || h <= 0) return
  // Read the CURRENT canvas state (base + layers below)
  const region = ctx.getImageData(x, y, w, h)
  const regionCanvas = makeCanvas(w, h)
  const rctx = regionCanvas.getContext('2d') as Canvas2D
  rctx.putImageData(region, 0, 0)

  const processed = makeCanvas(w, h)
  const pctx = processed.getContext('2d') as Canvas2D
  switch (layer.effect) {
    case 'blur':
      pctx.filter = `blur(${layer.intensity * scale}px)`
      // Draw slightly larger to avoid transparent edges from blur sampling
      pctx.drawImage(regionCanvas, -layer.intensity * scale, -layer.intensity * scale, w + layer.intensity * scale * 2, h + layer.intensity * scale * 2)
      pctx.filter = 'none'
      break
    case 'pixelate': {
      const block = Math.max(2, Math.round(layer.intensity * scale))
      const sw = Math.max(1, Math.floor(w / block))
      const sh = Math.max(1, Math.floor(h / block))
      const small = makeCanvas(sw, sh)
      const sctx = small.getContext('2d') as Canvas2D
      sctx.imageSmoothingEnabled = false
      sctx.drawImage(regionCanvas, 0, 0, sw, sh)
      pctx.imageSmoothingEnabled = false
      pctx.drawImage(small, 0, 0, sw, sh, 0, 0, w, h)
      pctx.imageSmoothingEnabled = true
      break
    }
    case 'cover':
      pctx.fillStyle = layer.color ?? '#1f2922'
      pctx.fillRect(0, 0, w, h)
      break
  }

  // Feather edges: mask the processed patch with a blurred rounded rect
  const feather = layer.feather * scale
  if (feather > 0.5) {
    const mask = makeCanvas(w, h)
    const mctx = mask.getContext('2d') as Canvas2D
    mctx.filter = `blur(${feather}px)`
    mctx.fillStyle = '#fff'
    roundRect(mctx, feather, feather, Math.max(1, w - feather * 2), Math.max(1, h - feather * 2), 6 * scale)
    mctx.fill()
    mctx.filter = 'none'
    pctx.globalCompositeOperation = 'destination-in'
    pctx.drawImage(mask, 0, 0)
    pctx.globalCompositeOperation = 'source-over'
    ctx.drawImage(processed, x, y)
  } else {
    ctx.drawImage(processed, x, y)
  }
}

function drawTerminalLayer(ctx: Canvas2D, layer: Extract<Layer, { type: 'terminal' }>, scale: number): void {
  const x = layer.x * scale
  const y = layer.y * scale
  const w = layer.w * scale
  const fontSize = layer.fontSize * scale
  const padding = Math.round(fontSize * 0.7)
  const headerH = Math.round(fontSize * 2)
  const lineH = fontSize * 1.45
  const bodyH = layer.lines.length * lineH + padding * 2
  const h = headerH + bodyH
  const bg = layer.dark ? 'rgba(18, 22, 18, 0.94)' : 'rgba(248, 246, 238, 0.96)'
  const fg = layer.dark ? '#d8e5d2' : '#1f2922'
  const border = layer.dark ? 'rgba(255,255,255,0.14)' : 'rgba(31,41,34,0.2)'
  // Shadow
  ctx.save()
  ctx.shadowColor = 'rgba(0,0,0,0.35)'
  ctx.shadowBlur = 18 * scale
  ctx.shadowOffsetY = 6 * scale
  ctx.fillStyle = bg
  roundRect(ctx, x, y, w, h, 8 * scale)
  ctx.fill()
  ctx.restore()
  // Border
  ctx.strokeStyle = border
  ctx.lineWidth = Math.max(1, 1.5 * scale)
  roundRect(ctx, x, y, w, h, 8 * scale)
  ctx.stroke()
  // Header dots
  const dotR = Math.max(2, fontSize * 0.22)
  const dotY = y + headerH / 2
  const dotColors = ['#e2574c', '#e6b455', '#6bbf74']
  for (let i = 0; i < 3; i++) {
    ctx.beginPath()
    ctx.arc(x + padding + dotR + i * dotR * 3.2, dotY, dotR, 0, Math.PI * 2)
    ctx.fillStyle = dotColors[i]!
    ctx.fill()
  }
  // Title
  ctx.font = `500 ${fontSize * 0.85}px ui-monospace, monospace`
  ctx.fillStyle = layer.dark ? 'rgba(216,229,210,0.65)' : 'rgba(31,41,34,0.55)'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  ctx.fillText(layer.title, x + w / 2, dotY, w - padding * 4)
  // Divider
  ctx.beginPath()
  ctx.moveTo(x, y + headerH)
  ctx.lineTo(x + w, y + headerH)
  ctx.strokeStyle = border
  ctx.lineWidth = 1
  ctx.stroke()
  // Lines
  ctx.font = `${fontSize}px ui-monospace, monospace`
  ctx.textBaseline = 'top'
  ctx.textAlign = 'left'
  ctx.fillStyle = fg
  for (let i = 0; i < layer.lines.length; i++) {
    ctx.fillText(layer.lines[i] ?? '', x + padding, y + headerH + padding + i * lineH)
  }
}

export function roundRect(ctx: Canvas2D, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

/** Strength multiplier matching committed `applyUnsharpMask()` to pre-commit GPU/CPU enhance preview. */
export const UNSHARP_STRENGTH_SCALE = 1.6

/** Unsharp mask + optional spatial denoise applied in place on the target context. */
export function applyUnsharpMask(ctx: Canvas2D, w: number, h: number, amount: number, denoise = 0): void {
  const src = ctx.getImageData(0, 0, w, h)
  const out = ctx.createImageData(w, h)
  const s = src.data
  const d = out.data
  const k = Math.max(0, amount) * UNSHARP_STRENGTH_SCALE
  const dn = Math.min(0.5, Math.max(0, denoise))
  // 3x3 unsharp + denoise kernel matching Preview = Export parity
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
        d[i] = s[i]!
        d[i + 1] = s[i + 1]!
        d[i + 2] = s[i + 2]!
        d[i + 3] = s[i + 3]!
        continue
      }
      for (let c = 0; c < 3; c++) {
        const center = s[i + c]!
        const sum =
          s[i - 4 + c]! + s[i + 4 + c]! + s[i - w * 4 + c]! + s[i + w * 4 + c]! +
          s[i - w * 4 - 4 + c]! + s[i - w * 4 + 4 + c]! + s[i + w * 4 - 4 + c]! + s[i + w * 4 + 4 + c]!
        const avg = sum / 8
        const base = center * (1 - dn) + avg * dn
        const v = base + k * (center - avg)
        d[i + c] = v < 0 ? 0 : v > 255 ? 255 : v
      }
      d[i + 3] = s[i + 3]!
    }
  }
  ctx.putImageData(out, 0, 0)
}

/* --------------------------------- Export ---------------------------------- */

export type ImageExportFormat = 'png' | 'jpeg' | 'webp'

export interface ImageExportOptions {
  format: ImageExportFormat
  quality: number // 0..1 for jpeg/webp
}

export async function exportImageDoc(
  doc: ImageDoc,
  source: CanvasImageSource & { width: number; height: number },
  options: ImageExportOptions,
): Promise<{ blob: Blob; width: number; height: number }> {
  const out = computeOutputSize(doc, source.width, source.height)
  if (out.w * out.h > 40e6) {
    throw new Error('Output image exceeds the 40 MP safety limit.')
  }
  const canvas = makeCanvas(out.w, out.h)
  renderImageDoc(canvas, doc, source, { scale: 1 })
  const mime = options.format === 'png' ? 'image/png' : options.format === 'jpeg' ? 'image/jpeg' : 'image/webp'
  let blob: Blob | null
  if (canvas instanceof OffscreenCanvas) {
    blob = await canvas.convertToBlob({ type: mime, quality: options.quality })
  } else {
    blob = await new Promise<Blob | null>((res) => canvas.toBlob((b) => res(b), mime, options.quality))
  }
  if (!blob) throw new Error(`The browser failed to encode a ${options.format.toUpperCase()} image.`)
  return { blob, width: out.w, height: out.h }
}

/** Verified output info shown to the user after export. */
export async function verifyImageBlob(blob: Blob): Promise<{ width: number; height: number; ok: boolean }> {
  try {
    const bmp = await createImageBitmap(blob)
    const ok = bmp.width > 0 && bmp.height > 0
    const width = bmp.width
    const height = bmp.height
    bmp.close()
    return { width, height, ok }
  } catch {
    return { width: 0, height: 0, ok: false }
  }
}

/* --------------------------- Aspect ratio helpers --------------------------- */

export const ASPECT_PRESETS: { id: string; label: string; ratio: number | null }[] = [
  { id: 'free', label: 'Free', ratio: null },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '4:5', label: '4:5', ratio: 4 / 5 },
  { id: '3:2', label: '3:2', ratio: 3 / 2 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '9:16', label: '9:16', ratio: 9 / 16 },
]

export function fitAspectRect(ratio: number, withinW: number, withinH: number): { w: number; h: number } {
  let w = withinW
  let h = w / ratio
  if (h > withinH) {
    h = withinH
    w = h * ratio
  }
  return { w: Math.floor(w), h: Math.floor(h) }
}
