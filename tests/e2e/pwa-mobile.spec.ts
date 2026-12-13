import { test, expect } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { expectNoExternalRequests, trackNetwork } from './helpers'

const MOBILE_VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 412, height: 915 },
] as const

test.describe('v1.3.1 Native Mobile PWA & Responsive Shell', () => {
  for (const vp of MOBILE_VIEWPORTS) {
    test(`mobile ${vp.width}x${vp.height}: single Watermark zero-state card, 0 overflow across all 6 screens, 0 external requests`, async ({
      page,
    }) => {
      const requests = await trackNetwork(page)
      await page.setViewportSize(vp)
      await page.goto('/')

      // Hub at mobile
      await expect(page.getByRole('button', { name: /Open Watermark Studio/i })).toBeVisible()
      let overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(1)

      if (vp.width === 390 && page.context().browser()?.browserType().name() === 'chromium') {
        mkdirSync('artifacts/1.3.1/visual', { recursive: true })
        await page.screenshot({ path: 'artifacts/1.3.1/visual/mobile-hub-light.png', animations: 'disabled' })
      }

      const mobileNav = page.getByRole('navigation', { name: 'Mobile navigation' })
      await expect(mobileNav).toBeVisible()

      // Watermark Studio empty state: strictly 1 centered card, no empty inspector aside, Import CTA inside viewport
      await mobileNav.getByRole('button', { name: 'Watermark' }).click()
      const emptyCard = page.getByTestId('watermark-empty-card')
      await expect(emptyCard).toHaveCount(1)
      await expect(emptyCard).toBeVisible()
      await expect(page.locator('aside')).toHaveCount(0)

      const importBtn = emptyCard.getByRole('button', { name: /Import Images/i })
      await expect(importBtn).toBeVisible()
      const box = await importBtn.boundingBox()
      expect(box).not.toBeNull()
      expect(box!.y).toBeGreaterThanOrEqual(0)
      expect(box!.y + box!.height).toBeLessThanOrEqual(vp.height)
      overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(1)

      if (vp.width === 390 && page.context().browser()?.browserType().name() === 'chromium') {
        await page.screenshot({ path: 'artifacts/1.3.1/visual/mobile-watermark-light.png', animations: 'disabled' })
        await page.getByRole('button', { name: 'Dark theme' }).click()
        await page.waitForTimeout(180)
        await page.screenshot({ path: 'artifacts/1.3.1/visual/mobile-watermark-dark.png', animations: 'disabled' })
        await page.getByRole('button', { name: 'Light theme' }).click()
      }

      // Video Studio empty state
      await mobileNav.getByRole('button', { name: 'Video' }).click()
      await expect(page.getByText('Start your video project')).toBeVisible()
      overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(1)

      // Image Studio empty state
      await mobileNav.getByRole('button', { name: 'Image' }).click()
      await expect(page.getByText('Create something with your image')).toBeVisible()
      overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(1)

      // GIF Maker empty state
      await mobileNav.getByRole('button', { name: 'GIF' }).click()
      await expect(page.getByText('Create an animated GIF')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Add Images' })).toBeVisible()
      overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(1)

      // Settings view
      await page.getByRole('button', { name: 'Settings' }).click()
      await expect(page.getByRole('heading', { name: 'Install ForgeStudio App' })).toBeVisible()
      overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(1)

      await expectNoExternalRequests(requests)
    })
  }

  test('PWA manifest, 192/512 maskable icons, dynamic theme-color meta, and sw.js served cleanly', async ({ page }) => {
    const requests = await trackNetwork(page)
    await page.goto('/')

    const manifestRes = await page.request.get('/manifest.webmanifest')
    expect(manifestRes.status()).toBe(200)
    const manifest = (await manifestRes.json()) as {
      display: string
      theme_color: string
      background_color: string
      icons: Array<{ src: string; sizes: string; purpose?: string; type?: string }>
      shortcuts?: Array<{ name: string; url: string }>
    }
    expect(manifest.display).toBe('standalone')
    expect(manifest.theme_color).toBe('#14281D')
    expect(manifest.background_color).toBe('#FAF7F1')
    expect(manifest.icons.some((i) => i.sizes === '192x192' && i.purpose === 'maskable')).toBe(true)
    expect(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable')).toBe(true)
    for (const icon of manifest.icons) {
      const iconRes = await page.request.get(icon.src)
      expect(iconRes.status()).toBe(200)
    }

    const swRes = await page.request.get('/sw.js')
    expect(swRes.status()).toBe(200)

    const lightMeta = await page.locator('meta[name="theme-color"]').getAttribute('content')
    expect(lightMeta).toBe('#14281D')
    await page.getByRole('button', { name: 'Dark theme' }).click()
    const darkMeta = await page.locator('meta[name="theme-color"]').getAttribute('content')
    expect(darkMeta).toBe('#0F1F17')
    await page.getByRole('button', { name: 'Light theme' }).click()

    await expectNoExternalRequests(requests)
  })

  test('desktop 1366x768 captures Light + Dark screenshots and verifies 0 overflow across views', async ({ page }) => {
    const requests = await trackNetwork(page)
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.goto('/')

    if (page.context().browser()?.browserType().name() === 'chromium') {
      mkdirSync('artifacts/1.3.1/visual', { recursive: true })
      await page.screenshot({ path: 'artifacts/1.3.1/visual/desktop-hub-light.png', animations: 'disabled' })
      await page.getByRole('button', { name: 'Dark theme' }).click()
      await page.waitForTimeout(180)
      await page.screenshot({ path: 'artifacts/1.3.1/visual/desktop-hub-dark.png', animations: 'disabled' })
      await page.getByRole('button', { name: 'Light theme' }).click()
    }

    const rail = page.getByRole('navigation', { name: 'Studios' })
    for (const [label, check] of [
      ['Watermark', 'Remove visible marks'],
      ['Video', 'Start your video project'],
      ['Image', 'Create something with your image'],
      ['GIF', 'Create an animated GIF'],
    ] as const) {
      await rail.getByRole('button', { name: label }).click()
      await expect(page.getByText(check).first()).toBeVisible()
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(1)
    }

    await rail.getByRole('button', { name: 'Watermark' }).click()
    if (page.context().browser()?.browserType().name() === 'chromium') {
      await page.screenshot({ path: 'artifacts/1.3.1/visual/desktop-watermark-light.png', animations: 'disabled' })
      await page.getByRole('button', { name: 'Dark theme' }).click()
      await page.waitForTimeout(180)
      await page.screenshot({ path: 'artifacts/1.3.1/visual/desktop-watermark-dark.png', animations: 'disabled' })
    }

    await expectNoExternalRequests(requests)
  })
})
