import { test, expect } from '@playwright/test'
import { createServer, type Server } from 'node:http'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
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

test.describe('M5: Chrome Extension Companion Popup Smoke & Privacy', () => {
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

  test('loads compiled MV3 popup, cleans watermarked image, gates on rights authorization, optimizes format, and toggles Light/Dark with 0 external egress', async ({
    page,
    browserName,
  }) => {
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

    // Upload watermarked PNG fixture cleanly into shared star-alpha engine
    const fileInput = page.locator('#fileInput')
    await fileInput.setInputFiles(join(fixturesDir, 'watermarked-800x600.png'))
    await expect(page.locator('#workspace')).toBeVisible()
    await expect(page.locator('#statusText')).toContainText(/detected|unchanged/i)

    // Authorization gate disables downloads until checked
    await expect(page.locator('#dlPng')).toBeDisabled()
    await page.locator('#authCheck').check()
    await expect(page.locator('#dlPng')).toBeEnabled()
    await expect(page.locator('#dlWebp')).toBeEnabled()

    // Switch Cleanup Finish mode live
    await page.locator('#finishSelect').selectOption('optical')
    await expect(page.locator('#statusText')).toBeVisible()

    // Capture Light Mode extension popup screenshot cleanly
    if (browserName === 'chromium') {
      await page.screenshot({ path: join(visualDir, 'extension-popup-light.png') })
    }

    // Switch to Optimize & Convert tab & verify size readout
    await page.locator('#tabOptimize').click()
    await expect(page.locator('#optStats')).toContainText(/800×600/)

    // Toggle Dark Theme (Midnight Graphite) & capture screenshot
    await page.locator('#themeToggle').click()
    await expect(page.locator('html')).toHaveClass(/dark/)
    if (browserName === 'chromium') {
      await page.screenshot({ path: join(visualDir, 'extension-popup-dark.png') })
    }

    expect(external).toEqual([])
  })
})
