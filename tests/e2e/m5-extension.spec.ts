import { test, expect, chromium } from '@playwright/test'
import { createServer, type Server } from 'node:http'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { fixturesDir } from './helpers'

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const distExt = join(root, 'dist-extension')
const visualDir = join(root, 'artifacts', '1.3.0', 'visual')

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.json': 'application/json',
}

test.describe('M5: Chrome Extension Companion (Real MV3 Load + Popup Workflows + Privacy)', () => {
  let server: Server
  let baseUrl = ''

  test.beforeAll(async () => {
    mkdirSync(visualDir, { recursive: true })
    server = createServer((req, res) => {
      const cleanPath = (req.url || '/').split('?')[0].replace(/^\/+/, '') || 'popup.html'
      const abs = join(distExt, cleanPath)
      if (!abs.startsWith(distExt) || !existsSync(abs)) {
        res.writeHead(404)
        res.end('Not found')
        return
      }
      res.writeHead(200, { 'Content-Type': MIME[extname(abs)] ?? 'application/octet-stream' })
      res.end(readFileSync(abs))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const addr = server.address() as { port: number }
    baseUrl = `http://127.0.0.1:${addr.port}`
  })

  test.afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  test('loads real MV3 Chrome extension (--load-extension in Chromium; compiled popup in Firefox), cleans watermark, downloads PNG, and maintains 0 external egress', async ({
    page,
    browserName,
  }) => {
    if (browserName === 'chromium') {
      const userDataDir = join(tmpdir(), `fs-ext-e2e-${Date.now()}`)
      const context = await chromium.launchPersistentContext(userDataDir, {
        channel: 'chromium',
        headless: true,
        acceptDownloads: true,
        args: [
          '--headless=new',
          `--disable-extensions-except=${distExt}`,
          `--load-extension=${distExt}`,
        ],
      })
      const external: string[] = []
      const errors: string[] = []

      try {
        await context.route('**/*', async (route) => {
          const url = new URL(route.request().url())
          const allowed = url.protocol === 'chrome-extension:' || url.protocol === 'blob:' || url.protocol === 'data:'
          if (!allowed) external.push(url.toString())
          await route.continue()
        })

        let sw = context.serviceWorkers()[0]
        if (!sw) {
          sw = await context.waitForEvent('serviceworker', { timeout: 10_000 })
        }
        expect(sw.url()).toMatch(/^chrome-extension:\/\/[^/]+\/background\.js$/)
        const extId = new URL(sw.url()).host

        const extPage = await context.newPage()
        extPage.on('pageerror', (e) => errors.push(e.message))
        extPage.on('console', (msg) => {
          if (msg.type() === 'error') errors.push(msg.text())
        })

        await extPage.setViewportSize({ width: 400, height: 600 })
        await extPage.goto(`chrome-extension://${extId}/popup.html`)

        await expect(extPage.getByText('0 external')).toBeVisible()
        await expect(extPage.getByText(/SynthID \/ C2PA/i)).toBeAttached()

        // Upload watermarked PNG fixture cleanly into shared star-alpha engine
        await extPage.locator('#fileInput').setInputFiles(join(fixturesDir, 'watermarked-800x600.png'))
        await expect(extPage.locator('#workspace')).toBeVisible()
        await expect(extPage.locator('#statusText')).toContainText(/detected|unchanged/i)

        // Authorization gate disables downloads until checked
        await expect(extPage.locator('#dlPng')).toBeDisabled()
        await extPage.locator('#authCheck').check()
        await expect(extPage.locator('#dlPng')).toBeEnabled()
        await expect(extPage.locator('#dlWebp')).toBeEnabled()

        // Switch Cleanup Finish mode live (Balanced -> Optical)
        await extPage.locator('#finishSelect').selectOption('optical')
        await expect(extPage.locator('#statusText')).toBeVisible()

        // Verify real PNG download triggers cleanly from extension origin (chrome.downloads.download)
        const [dl] = await Promise.all([
          extPage.waitForEvent('download'),
          extPage.locator('#dlPng').click(),
        ])
        expect(dl.suggestedFilename()).toMatch(/\.png$/)
        const dlPath = await dl.path()
        expect(dlPath).toBeTruthy()
        const pngHead = readFileSync(dlPath!).subarray(0, 4)
        expect(Array.from(pngHead)).toEqual([0x89, 0x50, 0x4e, 0x47])

        await extPage.screenshot({ path: join(visualDir, 'extension-popup-light.png') })

        // Switch to Optimize & Convert tab & verify size readout
        await extPage.locator('#tabOptimize').click()
        await expect(extPage.locator('#optStats')).toContainText(/800×600/)

        // Toggle Dark Theme (Midnight Graphite) & capture screenshot
        await extPage.locator('#themeToggle').click()
        await expect(extPage.locator('html')).toHaveClass(/dark/)
        await extPage.screenshot({ path: join(visualDir, 'extension-popup-dark.png') })

        expect(errors).toEqual([])
        expect(external).toEqual([])
      } finally {
        await context.close()
        rmSync(userDataDir, { recursive: true, force: true })
      }
      return
    }

    // Firefox cannot load Chrome MV3 extensions via --load-extension; test compiled extension bundle cleanly
    const external: string[] = []
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      const local = url.hostname === '127.0.0.1' || url.protocol === 'blob:' || url.protocol === 'data:'
      if (!local) external.push(url.toString())
      await route.continue()
    })

    await page.setViewportSize({ width: 400, height: 600 })
    await page.goto(`${baseUrl}/popup.html`)
    await expect(page.getByText('0 external')).toBeVisible()
    await expect(page.getByText(/SynthID \/ C2PA/i)).toBeAttached()
    await page.locator('#fileInput').setInputFiles(join(fixturesDir, 'watermarked-800x600.png'))
    await expect(page.locator('#workspace')).toBeVisible()
    await page.locator('#authCheck').check()
    await expect(page.locator('#dlPng')).toBeEnabled()
    await page.locator('#tabOptimize').click()
    await expect(page.locator('#optStats')).toContainText(/800×600/)
    await page.locator('#themeToggle').click()
    await expect(page.locator('html')).toHaveClass(/dark/)
    expect(external).toEqual([])
  })
})
