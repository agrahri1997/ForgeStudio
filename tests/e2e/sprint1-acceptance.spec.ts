import { test, expect } from '@playwright/test'
import { trackNetwork, expectNoExternalRequests, confirmInDialog } from './helpers'

test.describe('Sprint 1 adoption blockers & CWS readiness', () => {
  test('lazy routes, privacy policy, and ExtensionCard render cleanly with zero external calls', async ({ page }) => {
    const external = await trackNetwork(page)
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })

    // Direct static privacy.html route
    const privRes = await page.request.get('/privacy.html')
    expect(privRes.status()).toBe(200)
    expect(privRes.headers()['content-type'] ?? '').toContain('text/html')
    const privHtml = await privRes.text()
    expect(privHtml).toContain('admin@forgegrowai.com')
    expect(privHtml).toContain('contextMenus')

    await page.setViewportSize({ width: 1440, height: 900 })
    const loadedUrls: string[] = []
    page.on('request', (req) => loadedUrls.push(req.url()))
    await page.goto('/', { waitUntil: 'load' })
    await expect(page.getByTestId('hub-status-pill')).toHaveText(/8 ACTIVE · 0 UPCOMING/i)
    await page.waitForTimeout(400)
    expect(loadedUrls.some((u) => u.includes('vendor-media'))).toBe(false)
    const roadmapSection = page.locator('section[aria-labelledby="roadmap-heading"]')
    await expect(roadmapSection).toBeVisible()
    await expect(roadmapSection.locator('[data-testid^="roadmap-"]')).toHaveCount(4)
    await expect(roadmapSection.locator('button button, button [role="link"]')).toHaveCount(0)
    await expect(roadmapSection.getByTestId('hub-video-upscale-btn')).toBeVisible()
    await expect(roadmapSection.getByText('COMING SOON')).toHaveCount(0)
    await expect(roadmapSection.getByText('Active')).toHaveCount(4)
    const followLink = roadmapSection.getByRole('link', { name: /Follow on GitHub/i })
    await expect(followLink).toHaveAttribute('href', 'https://github.com/agrahri1997/ForgeStudio')
    await expect(followLink).toHaveAttribute('target', '_blank')
    await expect(followLink).toHaveAttribute('rel', /noopener/)
    await expect(page.getByTestId('extension-download-card')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'ForgeStudio Chrome Extension' })).toBeVisible()
    await page.getByRole('button', { name: /Copy chrome:\/\/extensions/i }).click()
    await expect(page.getByRole('button', { name: 'Copied!' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

    // Verify every lazy studio route + Settings mounts cleanly
    const nav = page.getByRole('navigation', { name: 'Studios' })
    for (const label of ['Watermark', 'Video', 'Image', 'GIF']) {
      await nav.getByRole('button', { name: label }).click()
      await expect(page.locator('main')).toBeVisible()
    }
    await page.getByRole('button', { name: 'Settings' }).click()
    await expect(page.getByTestId('extension-download-card')).toBeVisible()
    await expect(page.getByRole('link', { name: /Read full Privacy Policy/i })).toHaveAttribute('href', '/privacy.html')

    // Mobile 390x844 zero-overflow check with ExtensionCard
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    await expect(page.getByTestId('extension-download-card')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

    await expectNoExternalRequests(external)
    expect(errors).toEqual([])
  })

  test('Try Sample -> Edit -> Export -> Reset works end-to-end across Watermark, Image, and Video studios', async ({ page }) => {
    const external = await trackNetwork(page)
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })

    await page.setViewportSize({ width: 1366, height: 768 })
    await page.goto('/')
    const nav = page.getByRole('navigation', { name: 'Studios' })

    // 1. Watermark Studio sample flow (Sample -> Edit finish -> Export PNG -> Reset)
    await nav.getByRole('button', { name: 'Watermark' }).click()
    await page.getByRole('button', { name: 'Try Sample' }).click()
    await expect(page.getByText(/Corner sparkle locked|Gemini \/ Veo Mark Detected/i).first()).toBeVisible({ timeout: 15_000 })
    await page.getByRole('group', { name: 'Cleanup Finish' }).getByRole('button', { name: 'Balanced' }).click()
    await page.getByRole('button', { name: /Clean images/i }).click()
    await confirmInDialog(page, 'I have the rights — continue')
    const wmSaveBtn = page.getByRole('main').getByRole('button', { name: 'Save', exact: true })
    await expect(wmSaveBtn).toBeVisible({ timeout: 15_000 })
    const [wmDl] = await Promise.all([
      page.waitForEvent('download'),
      wmSaveBtn.click(),
    ])
    expect(wmDl.suggestedFilename()).toMatch(/-cleaned\.png$/)
    await page.getByRole('button', { name: 'Reset watermark media' }).first().click()
    await expect(page.getByTestId('watermark-empty-card')).toBeVisible()

    // 2. Image Studio sample flow (Sample -> Edit rotate -> Export PNG -> Reset)
    await nav.getByRole('button', { name: 'Image' }).click()
    await page.getByRole('button', { name: 'Try Sample' }).click()
    await expect(page.locator('canvas[aria-label="Image preview"]')).toBeVisible({ timeout: 15_000 })
    await page.getByRole('button', { name: 'Rotate 90 degrees' }).click()
    await page.getByRole('button', { name: /^Export$/i }).click()
    await confirmInDialog(page, 'Export')
    await expect(page.getByRole('button', { name: /Download PNG/i })).toBeVisible({ timeout: 15_000 })
    const [imgDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /Download PNG/i }).click(),
    ])
    expect(imgDl.suggestedFilename()).toMatch(/\.png$/)
    await page.getByRole('button', { name: 'Reset image workspace' }).click()
    await expect(page.getByText(/Create something with your/i)).toBeVisible()

    // 3. Video Studio sample flow (Sample -> Shortcuts modal -> Edit Spring Zoom -> Export WebCodecs file -> Reset)
    await nav.getByRole('button', { name: 'Video' }).click()
    const shortcutsBtn = page.getByRole('button', { name: 'Keyboard shortcuts' })
    await expect(shortcutsBtn).toBeVisible()
    await shortcutsBtn.click()
    await expect(page.getByRole('dialog', { name: 'Video Studio keyboard shortcuts' })).toBeVisible()
    await page.getByRole('button', { name: 'Close dialog' }).click()
    await page.getByRole('button', { name: 'Try Sample' }).click()
    await expect(page.locator('canvas[aria-label="Video preview"]')).toBeVisible({ timeout: 20_000 })
    await page.locator('.clip-block').first().click()
    await page.getByRole('button', { name: /Add spring zoom/i }).click()
    await page.getByRole('button', { name: /Export video/i }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    const diskSwitch = dialog.getByRole('switch', { name: 'Save directly to file' })
    if (await diskSwitch.isVisible().catch(() => false)) {
      if ((await diskSwitch.getAttribute('aria-checked')) === 'true') await diskSwitch.click()
    }
    const startExportBtn = dialog.getByRole('button', { name: /Start export/i })
    await expect(startExportBtn).toBeEnabled({ timeout: 10_000 })
    await startExportBtn.click()
    const saveBtn = dialog.getByRole('button', { name: /Save file/i })
    await expect(saveBtn).toBeVisible({ timeout: 25_000 })
    const [vidDl] = await Promise.all([
      page.waitForEvent('download'),
      saveBtn.click(),
    ])
    expect(vidDl.suggestedFilename()).toMatch(/\.(mp4|webm)$/)
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await page.getByRole('button', { name: 'Reset video workspace' }).click()
    await expect(page.getByText(/Start your/i)).toBeVisible()

    await expectNoExternalRequests(external)
    expect(errors).toEqual([])
  })

  test('verifies v2.0.0 Hub 8 active cards, Telemetry HUD, Image WebGPU Enhance, and CI/Agent Export', async ({ page }) => {
    const external = await trackNetwork(page)
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })

    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/', { waitUntil: 'load' })
    await expect(page.getByTestId('hub-status-pill')).toHaveText(/8 ACTIVE · 0 UPCOMING/i)

    // Telemetry & Zero-Egress Proof HUD
    await page.getByRole('button', { name: 'Local & private telemetry' }).click()
    await expect(page.getByTestId('telemetry-hud')).toBeVisible()
    await expect(page.getByTestId('telemetry-uploaded-bytes')).toContainText('0 bytes uploaded')
    await expect(page.getByTestId('telemetry-network-mode')).toContainText('Offline-Strict')
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()

    // Click active runtime Hub card -> Batch Runner + CI & Agent Export
    await page.getByTestId('roadmap-recipes-cli').click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.getByRole('button', { name: /Export to CI & Agent/i }).click()
    await expect(page.getByTestId('ci-agent-export-panel')).toBeVisible()
    await page.getByRole('button', { name: /Close/i }).first().click()

    // Click Local MCP Server Hub card -> opens dedicated MCP / CLI Quick-Export directly
    await page.getByTestId('roadmap-local-mcp').click()
    await expect(page.getByTestId('mcp-quick-export-dialog')).toBeVisible()
    await expect(page.getByTestId('mcp-quick-export-dialog')).toContainText('dist-mcp/forgestudio-mcp.mjs')
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()

    // Image Studio WebGPU/WebGL2 Enhance benchmark + Before/After split slider
    await page.getByTestId('roadmap-webgpu-byok').click()
    await page.getByRole('button', { name: 'Try Sample' }).click()
    await expect(page.locator('canvas[aria-label="Image preview"]')).toBeVisible({ timeout: 10_000 })
    await page.getByRole('button', { name: 'Benchmark (3s)' }).click()
    await expect(page.getByTestId('enhance-benchmark-readout')).toBeVisible({ timeout: 10_000 })
    await page.getByRole('button', { name: 'Preview Enhance' }).click()
    await expect(page.getByRole('slider', { name: 'Enhance Before/After split' })).toBeVisible({ timeout: 10_000 })

    // Settings Model Registry + Opt-in BYOK/BYOC panel presence (still Offline-Strict default)
    await page.getByRole('button', { name: 'Settings' }).click()
    await expect(page.getByRole('heading', { name: /Local AI Model Registry/i })).toBeVisible()
    await expect(page.getByRole('heading', { name: /Opt-In BYOK Key Isolation/i })).toBeVisible()
    await expect(page.getByRole('button', { name: /Wipe Keys & Lock Offline/i })).toBeVisible()

    await expectNoExternalRequests(external)
    expect(errors).toEqual([])
  })
})
