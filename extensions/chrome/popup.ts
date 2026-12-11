/**
 * ForgeStudio Companion MV3 Popup Controller.
 * Directly imports ForgeStudio's clean-room MIT Star-Alpha engine (`star-alpha.ts`)
 * so extension watermark detection & Cleanup Finish stay 100% in sync with web.
 */
import {
  detectImageSparkle,
  removeWithAlphaMap,
  type StarAlphaMask,
  type StarFinishMode,
} from '../../src/engine/watermark/star-alpha'
import type { RawImageData } from '../../src/engine/watermark/inpaint-core'
import { hasSvgHeader, readImageHeader, type ImageHeader } from '../../src/engine/media/image-preflight'

declare const chrome:
  | {
      storage?: {
        local?: {
          get: (keys: string[]) => Promise<Record<string, unknown>>
          set: (obj: Record<string, unknown>) => Promise<void>
          remove: (keys: string[]) => Promise<void>
        }
      }
      downloads?: { download: (opts: { url: string; filename: string; saveAs?: boolean }) => void }
    }
  | undefined

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

const RASTER_MIME_KINDS = new Map<string, ImageHeader['kind']>([
  ['image/png', 'png'],
  ['image/jpeg', 'jpeg'],
  ['image/webp', 'webp'],
])

function exceedsImageLimit({ width, height }: Pick<ImageHeader, 'width' | 'height'>): boolean {
  return width * height > 40_000_000 || width > 8192 || height > 8192
}

const themeBtn = $<HTMLButtonElement>('themeToggle')
const contextBanner = $<HTMLDivElement>('contextBanner')
const dismissBanner = $<HTMLButtonElement>('dismissBanner')
const tabWatermark = $<HTMLButtonElement>('tabWatermark')
const tabOptimize = $<HTMLButtonElement>('tabOptimize')
const dropZone = $<HTMLElement>('dropZone')
const fileInput = $<HTMLInputElement>('fileInput')
const pickBtn = $<HTMLButtonElement>('pickBtn')
const importStatus = $<HTMLParagraphElement>('importStatus')
const importHint = importStatus.textContent
const workspace = $<HTMLElement>('workspace')
const statusText = $<HTMLSpanElement>('statusText')
const canvas = $<HTMLCanvasElement>('previewCanvas')
const finishSelect = $<HTMLSelectElement>('finishSelect')
const cornerSelect = $<HTMLSelectElement>('cornerSelect')
const authCheck = $<HTMLInputElement>('authCheck')
const dlPng = $<HTMLButtonElement>('dlPng')
const dlWebp = $<HTMLButtonElement>('dlWebp')
const panelWatermark = $<HTMLDivElement>('panelWatermark')
const panelOptimize = $<HTMLDivElement>('panelOptimize')
const optFormat = $<HTMLSelectElement>('optFormat')
const optMaxWidth = $<HTMLSelectElement>('optMaxWidth')
const optQuality = $<HTMLInputElement>('optQuality')
const qualLabel = $<HTMLElement>('qualLabel')
const optStats = $<HTMLParagraphElement>('optStats')
const dlConvert = $<HTMLButtonElement>('dlConvert')
const viewToggle = $<HTMLDivElement>('viewToggle')

let originalImg: RawImageData | null = null
let cleanedImg: RawImageData | null = null
let detectedMask: StarAlphaMask | null = null
let sourceName = 'image'
let sourceBytes = 0
let previewView: 'after' | 'before' | 'split' = 'after'
let activeTab: 'watermark' | 'optimize' = 'watermark'

function setTheme(dark: boolean): void {
  document.documentElement.classList.toggle('dark', dark)
  themeBtn.textContent = dark ? 'Light' : 'Dark'
  try {
    localStorage.setItem('forgestudio-ext-theme', dark ? 'dark' : 'light')
    void chrome?.storage?.local?.set({ extTheme: dark ? 'dark' : 'light' })
  } catch {
    /* ignore storage unavailable */
  }
}

async function initState(): Promise<void> {
  const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false
  let savedTheme: string | null = null
  try {
    savedTheme = localStorage.getItem('forgestudio-ext-theme')
    const store = await chrome?.storage?.local?.get(['extTheme', 'pendingContextHint'])
    if (typeof store?.extTheme === 'string') savedTheme = store.extTheme
    if (store?.pendingContextHint) contextBanner.classList.remove('hidden')
  } catch {
    /* standalone browser mode */
  }
  setTheme(savedTheme ? savedTheme === 'dark' : prefersDark)
}

function updateButtons(): void {
  const ready = !!cleanedImg && authCheck.checked
  dlPng.disabled = !ready
  dlWebp.disabled = !ready
}

function renderPreview(): void {
  if (!originalImg || !cleanedImg) return
  canvas.width = originalImg.width
  canvas.height = originalImg.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  if (previewView === 'before') {
    ctx.putImageData(new ImageData(new Uint8ClampedArray(originalImg.data), originalImg.width, originalImg.height), 0, 0)
  } else if (previewView === 'after') {
    ctx.putImageData(new ImageData(new Uint8ClampedArray(cleanedImg.data), cleanedImg.width, cleanedImg.height), 0, 0)
  } else {
    ctx.putImageData(new ImageData(new Uint8ClampedArray(cleanedImg.data), cleanedImg.width, cleanedImg.height), 0, 0)
    const half = Math.floor(originalImg.width / 2)
    ctx.putImageData(
      new ImageData(new Uint8ClampedArray(originalImg.data), originalImg.width, originalImg.height),
      0,
      0,
      0,
      0,
      half,
      originalImg.height,
    )
    ctx.fillStyle = '#c96f4f'
    ctx.fillRect(half - 1, 0, 2, originalImg.height)
  }
}

function recomputeCleaned(): void {
  if (!originalImg) return
  const finish = finishSelect.value as StarFinishMode
  const corner = cornerSelect.value as 'auto' | 'bottom-right' | 'bottom-left'
  const det = detectImageSparkle(originalImg, corner)
  detectedMask = det.mask
  const copy = new Uint8ClampedArray(originalImg.data)
  cleanedImg = { width: originalImg.width, height: originalImg.height, data: copy }
  if (det.mask) {
    removeWithAlphaMap(cleanedImg, det.mask, 1, finish)
    statusText.textContent = `Sparkle detected (${Math.round(det.mask.confidence * 100)}%) · ${finish}`
  } else {
    statusText.textContent = 'No corner sparkle detected — pixels unchanged'
  }
  renderPreview()
  updateButtons()
}

async function loadImageFile(file: File): Promise<void> {
  const kind = RASTER_MIME_KINDS.get(file.type)
  if (!kind || file.size > 50 * 1024 * 1024) {
    importStatus.textContent = 'Choose a PNG, JPEG, or WebP image up to 50 MB'
    return
  }
  let bmp: ImageBitmap
  try {
    const bytes = new Uint8Array(await file.slice(0, 1024).arrayBuffer())
    if (hasSvgHeader(bytes)) {
      importStatus.textContent = 'SVG images are unsupported. Choose a PNG, JPEG, or WebP image.'
      return
    }
    const header = await readImageHeader(file)
    if (header?.kind !== kind) {
      importStatus.textContent = 'Could not verify the PNG, JPEG, or WebP image header'
      return
    }
    if (exceedsImageLimit(header)) {
      importStatus.textContent = 'Image exceeds 40 MP / 8192px limit'
      return
    }
    bmp = await createImageBitmap(file)
  } catch {
    importStatus.textContent = 'Could not decode image file'
    return
  }
  if (exceedsImageLimit(bmp)) {
    bmp.close()
    importStatus.textContent = 'Image exceeds 40 MP / 8192px limit'
    return
  }
  const off = document.createElement('canvas')
  off.width = bmp.width
  off.height = bmp.height
  const octx = off.getContext('2d')!
  octx.drawImage(bmp, 0, 0)
  bmp.close()
  const img = octx.getImageData(0, 0, off.width, off.height)
  sourceName = file.name.replace(/\.[^.]+$/, '') || 'forgestudio'
  sourceBytes = file.size
  importStatus.textContent = importHint
  originalImg = { width: img.width, height: img.height, data: img.data }
  workspace.classList.remove('hidden')
  recomputeCleaned()
  await refreshOptimizeStats()
}

async function renderConvertedBlob(): Promise<Blob | null> {
  if (!originalImg) return null
  const maxW = Number(optMaxWidth.value) || 0
  let tw = originalImg.width
  let th = originalImg.height
  if (maxW > 0 && tw > maxW) {
    th = Math.max(1, Math.round((th * maxW) / tw))
    tw = maxW
  }
  const srcC = document.createElement('canvas')
  srcC.width = originalImg.width
  srcC.height = originalImg.height
  srcC.getContext('2d')!.putImageData(
    new ImageData(new Uint8ClampedArray(originalImg.data), originalImg.width, originalImg.height),
    0,
    0,
  )
  const dstC = document.createElement('canvas')
  dstC.width = tw
  dstC.height = th
  dstC.getContext('2d')!.drawImage(srcC, 0, 0, tw, th)
  const mime = optFormat.value
  const q = Number(optQuality.value) / 100
  return new Promise((resolve) => dstC.toBlob(resolve, mime, q))
}

async function refreshOptimizeStats(): Promise<void> {
  if (!originalImg) return
  const blob = await renderConvertedBlob()
  if (!blob) return
  const beforeKb = (sourceBytes / 1024).toFixed(1)
  const afterKb = (blob.size / 1024).toFixed(1)
  optStats.textContent = `${originalImg.width}×${originalImg.height} · ${beforeKb} KB -> ${afterKb} KB`
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  if (chrome?.downloads?.download) {
    chrome.downloads.download({ url, filename, saveAs: false })
  } else {
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
  }
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

async function exportCleaned(mime: 'image/png' | 'image/webp'): Promise<void> {
  if (!cleanedImg || !authCheck.checked) return
  const outC = document.createElement('canvas')
  outC.width = cleanedImg.width
  outC.height = cleanedImg.height
  outC.getContext('2d')!.putImageData(
    new ImageData(new Uint8ClampedArray(cleanedImg.data), cleanedImg.width, cleanedImg.height),
    0,
    0,
  )
  const blob = await new Promise<Blob | null>((r) => outC.toBlob(r, mime, 0.96))
  if (blob) triggerDownload(blob, `${sourceName}-clean.${mime === 'image/png' ? 'png' : 'webp'}`)
}

themeBtn.addEventListener('click', () => setTheme(!document.documentElement.classList.contains('dark')))
dismissBanner.addEventListener('click', () => {
  contextBanner.classList.add('hidden')
  void chrome?.storage?.local?.remove(['pendingContextHint'])
})

const switchTab = (next: 'watermark' | 'optimize') => {
  activeTab = next
  tabWatermark.classList.toggle('active', next === 'watermark')
  tabOptimize.classList.toggle('active', next === 'optimize')
  tabWatermark.setAttribute('aria-selected', String(next === 'watermark'))
  tabOptimize.setAttribute('aria-selected', String(next === 'optimize'))
  panelWatermark.classList.toggle('hidden', next !== 'watermark')
  panelOptimize.classList.toggle('hidden', next !== 'optimize')
  viewToggle.classList.toggle('hidden', next !== 'watermark')
  if (activeTab === 'optimize') {
    previewView = 'before'
    if (originalImg) statusText.textContent = `${originalImg.width}×${originalImg.height} · Optimize & convert`
    renderPreview()
    void refreshOptimizeStats()
  } else {
    previewView = 'after'
    recomputeCleaned()
  }
}

tabWatermark.addEventListener('click', () => switchTab('watermark'))
tabOptimize.addEventListener('click', () => switchTab('optimize'))
pickBtn.addEventListener('click', () => fileInput.click())
fileInput.addEventListener('change', () => {
  const f = fileInput.files?.[0]
  fileInput.value = ''
  if (f) void loadImageFile(f)
})
dropZone.addEventListener('dragover', (e) => e.preventDefault())
dropZone.addEventListener('drop', (e) => {
  e.preventDefault()
  const f = e.dataTransfer?.files?.[0]
  if (f) void loadImageFile(f)
})
window.addEventListener('paste', (e) => {
  const f = Array.from(e.clipboardData?.files ?? []).find((x) => x.type.startsWith('image/'))
  if (f) void loadImageFile(f)
})

viewToggle.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest('button[data-view]') as HTMLButtonElement | null
  if (!btn) return
  previewView = btn.dataset.view as 'after' | 'before' | 'split'
  for (const child of Array.from(viewToggle.querySelectorAll('button'))) {
    child.classList.toggle('active', child === btn)
  }
  renderPreview()
})

finishSelect.addEventListener('change', recomputeCleaned)
cornerSelect.addEventListener('change', recomputeCleaned)
authCheck.addEventListener('change', updateButtons)
dlPng.addEventListener('click', () => void exportCleaned('image/png'))
dlWebp.addEventListener('click', () => void exportCleaned('image/webp'))

optFormat.addEventListener('change', () => void refreshOptimizeStats())
optMaxWidth.addEventListener('change', () => void refreshOptimizeStats())
optQuality.addEventListener('input', () => {
  qualLabel.textContent = `${optQuality.value}%`
  void refreshOptimizeStats()
})
dlConvert.addEventListener('click', async () => {
  const blob = await renderConvertedBlob()
  if (!blob) return
  const ext = optFormat.value === 'image/png' ? 'png' : optFormat.value === 'image/jpeg' ? 'jpg' : 'webp'
  triggerDownload(blob, `${sourceName}-optimized.${ext}`)
})

void detectedMask
void initState()
