/**
 * Shared e2e helpers: fixture loading, in-page video synthesis (the e2e video
 * fixture is encoded in the browser via WebCodecs + mediabunny so the test
 * runs everywhere the app runs), and network privacy tracking.
 */
import { expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

export const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures')
export const mediaDir = join(fixturesDir, 'media')

export function fixture(name: string): Buffer {
  return readFileSync(join(fixturesDir, name))
}

export function mediaFixture(name: string): Buffer {
  return readFileSync(join(mediaDir, name))
}

export interface MediaManifestEntry {
  path: string
  bytes: number
  video: { codec: string; width: number; height: number; duration: number; avgFps: string; rotation: number } | null
  audio: { codec: string; duration: number; channels: number } | null
  expect: Record<string, unknown>
  note: string | null
}
export interface MediaManifest {
  generator: string
  ffmpegVersion: string | null
  files: Record<string, MediaManifestEntry>
  notes: string[]
}

export function mediaManifest(): MediaManifest | null {
  try {
    return JSON.parse(readFileSync(join(mediaDir, 'manifest.json'), 'utf8')) as MediaManifest
  } catch {
    return null
  }
}

/** Wire up request tracking BEFORE app scripts run; returns the log array. */
export async function trackNetwork(page: Page): Promise<string[]> {
  const requests: string[] = []
  const localOrigins = new Set(['http://localhost:4173', 'http://127.0.0.1:4173'])
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    // The preview server itself and blob/data URLs are local by design.
    const isLocal = localOrigins.has(url.origin) || url.protocol === 'blob:' || url.protocol === 'data:'
    if (!isLocal) requests.push(url.toString())
    await route.continue()
  })
  return requests
}

export async function expectNoExternalRequests(requests: string[]): Promise<void> {
  expect(
    requests,
    `Expected zero external requests, but saw: ${requests.join(', ')}`,
  ).toEqual([])
}

/**
 * Click a confirm button inside a Radix dialog. The dialog content is portaled
 * to document.body, so scope the locator to the dialog role instead of relying
 * on DOM order (`.last()`), which races portal mounting on slower browsers
 * (seen: Firefox headless) and can re-click the page-level trigger.
 */
export async function confirmInDialog(page: Page, label: string): Promise<void> {
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: label, exact: true }).click()
}

/**
 * Create a short WebM/MP4 video Blob IN THE PAGE via mediabunny + WebCodecs.
 * Deterministic: 2 seconds of colored, moving square at 320x180, 24 fps.
 */
export async function makeTestVideo(page: Page): Promise<void> {
  return page.evaluate(async () => {
    const { Output, Mp4OutputFormat, BufferTarget, CanvasSource, Quality } = await import('mediabunny')
    const canvas = new OffscreenCanvas(320, 180)
    const ctx = canvas.getContext('2d')!
    const target = new BufferTarget()
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target })
    const source = new CanvasSource(canvas, { codec: 'avc', quality: new Quality('high') })
    output.addVideoTrack(source, { frameRate: 24 })
    await output.start()
    const fps = 24
    const frames = 2 * fps
    for (let i = 0; i < frames; i++) {
      const t = i / fps
      ctx.fillStyle = '#22331f'
      ctx.fillRect(0, 0, 320, 180)
      ctx.fillStyle = '#c96f4f'
      ctx.fillRect(20 + t * 100, 70, 40, 40)
      ctx.fillStyle = '#f8f6ee'
      ctx.font = '16px sans-serif'
      ctx.fillText(`t=${t.toFixed(2)}`, 12, 24)
      await source.add(t, 1 / fps)
    }
    await output.finalize()
    const bytes = target.buffer!
    const blob = new Blob([bytes], { type: 'video/mp4' })
    const file = new File([blob], 'test-clip.mp4', { type: 'video/mp4' })
    const dt = new DataTransfer()
    dt.items.add(file)
    const input = document.querySelector<HTMLInputElement>('input[type="file"][accept*="video"]')
    if (!input) throw new Error('video file input not found')
    input.files = dt.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

/** Set one or more files on the matching hidden file input via Playwright's
 * native setInputFiles (DataTransfer assignment is unreliable headless). */
export async function uploadFiles(page: Page, files: { name: string; type: string; buffer: Buffer }[], acceptMatch = 'image'): Promise<void> {
  // Wait for Hub -> Studio async project creation and React.lazy Suspense chunk mount to settle
  await page.getByRole('button', { name: 'Quick Import' }).waitFor({ state: 'detached', timeout: 15_000 }).catch(() => {})
  await page.getByText('Loading studio…').waitFor({ state: 'detached', timeout: 15_000 }).catch(() => {})
  const inputs = page.locator('main input[type="file"]')
  await inputs.first().waitFor({ state: 'attached', timeout: 15_000 })
  const count = await inputs.count()
  if (count === 0) throw new Error('no file inputs on page')
  let target = inputs.first()
  for (let i = 0; i < count; i++) {
    const nth = inputs.nth(i)
    const accept = (await nth.getAttribute('accept')) ?? ''
    if (accept.includes(acceptMatch)) {
      target = nth
      break
    }
  }
  // setInputFiles accepts multiple payloads at once; deliver them together.
  await target.setInputFiles(
    files.map((f) => ({ name: f.name, mimeType: f.type, buffer: f.buffer })),
  )
}

/** Create an image project through the hub UI. */
export async function createProject(page: Page, title: string): Promise<void> {
  await page.getByRole('button', { name: new RegExp(title, 'i') }).first().click()
  await expect(page.getByRole('heading', { name: 'Recent projects' })).toBeVisible()
}

/* ------------- Fake File System Access picker (e2e only) ---------------- */
/**
 * Installs a stub for window.showSaveFilePicker BEFORE app scripts run.
 * Only the browser chrome (the native dialog) is faked; the app's real
 * disk-streaming code path (WritableStream adapter, mediabunny StreamTarget,
 * verify-from-handle) runs for real. Saved files are exposed via
 * window.__e2eListSavedFiles() / window.__e2eReadSavedFile(name).
 */
export async function installFakeSavePicker(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const saved = new Map<string, { committed: boolean; bytes: Uint8Array | null; aborted: boolean }>()
    const w = window as unknown as Record<string, unknown>
    w.__e2eSavedFiles = saved
    w.showSaveFilePicker = async (opts: { suggestedName?: string } | undefined) => {
      const name = opts?.suggestedName || 'forgestudio-export.mp4'
      let file = new Uint8Array(0)
      const rec = { committed: false, bytes: null as Uint8Array | null, aborted: false }
      saved.set(name, rec)
      const ensure = (len: number) => {
        if (file.length < len) {
          const next = new Uint8Array(len)
          next.set(file)
          file = next
        }
      }
      return {
        kind: 'file',
        name,
        createWritable: async () => ({
          write: async (c: { type: string; data: Uint8Array; position: number }) => {
            if (c && c.type === 'write') {
              ensure(c.position + c.data.byteLength)
              file.set(new Uint8Array(c.data.buffer ?? c.data), c.position)
            }
          },
          close: async () => {
            rec.bytes = file.slice()
            rec.committed = true
          },
          abort: async () => {
            file = new Uint8Array(0)
            rec.aborted = true
            rec.committed = false
            rec.bytes = null
            saved.delete(name)
          },
        }),
        getFile: async () => new File([file.slice()], name, { type: 'video/mp4' }),
        remove: async () => {
          saved.delete(name)
        },
        isSameEntry: async () => false,
      }
    }
    w.__e2eListSavedFiles = () => [...saved.keys()]
    w.__e2eReadSavedFile = async (fname: string) => {
      const rec = saved.get(fname)
      if (!rec || !rec.bytes) return null
      const buf = rec.bytes.slice().buffer as ArrayBuffer
      const bytes = new Uint8Array(buf)
      let binary = ''
      const CHUNK = 0x8000
      for (let i = 0; i < bytes.length; i += CHUNK) {
        binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
      }
      return btoa(binary)
    }
  })
}
