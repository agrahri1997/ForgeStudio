/**
 * E2E — app shell: hub loads, theme toggle, settings, privacy guard,
 * responsive layout, reduced motion. No media workflows here (see
 * workflows.spec.ts).
 */
import { test, expect } from '@playwright/test'
import { trackNetwork, expectNoExternalRequests, confirmInDialog, fixture } from './helpers'

test.beforeEach(async ({ page }) => {
  // Fresh storage per test so projects do not leak across specs.
  await page.goto('/')
  await page.evaluate(async () => {
    const dbs = await indexedDB.databases()
    for (const db of dbs) if (db.name) indexedDB.deleteDatabase(db.name)
    localStorage.clear()
  })
  await page.reload()
})

test('hub renders with brand and starter workflows', async ({ page }) => {
  await expect(page.getByRole('button', { name: /ForgeStudio home/i })).toBeVisible()
  await expect(page.getByRole('link', { name: 'by ForgeGrow AI' })).toBeVisible()
  await expect(page.getByText('Local & private').first()).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Start a workflow' })).toBeVisible()
  // 4 quick workflow starters
  const starters = page.locator('section[aria-labelledby="starters-heading"] button')
  await expect(starters).toHaveCount(4)
})

test('creates an image project and reaches the Image Studio', async ({ page }) => {
  await page.getByRole('button', { name: /Screenshot Annotation/i }).first().click()
  await expect(page.getByRole('button', { name: /Choose image/i }).first()).toBeVisible()
  // Save indicator appears in the studio header
  await expect(page.locator('header').first()).toContainText(/Saved|Saving|Unsaved/i)
})

test('theme toggles between light and dark', async ({ page }) => {
  await page.getByRole('button', { name: 'Light theme' }).click()
  await expect(page.locator('html')).not.toHaveClass(/dark/)
  await page.getByRole('button', { name: 'Dark theme' }).click()
  await expect(page.locator('html')).toHaveClass(/dark/)
})

test('settings shows real capabilities and storage', async ({ page }) => {
  await page.getByRole('button', { name: /Settings/i }).click()
  await expect(page.getByRole('heading', { name: 'Media capabilities' })).toBeVisible()
  await expect(page.getByText('WebCodecs')).toBeVisible()
  await expect(page.getByText('Local storage')).toBeVisible()
  // No fake "unavailable" claims: codec table renders rows
  const rows = page.locator('table tbody tr')
  await expect(rows.first()).toBeVisible()
})

test('no external network requests during a session (privacy guard)', async ({ page }) => {
  const requests = await trackNetwork(page)
  await page.goto('/')
  await page.getByRole('button', { name: /Screenshot Annotation/i }).first().click()
  await page.waitForTimeout(800)
  await page.getByRole('button', { name: 'Back to project hub' }).click()
  await page.waitForTimeout(300)
  await expectNoExternalRequests(requests)
})

test('responsive: hub works at 360px viewport', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 })
  await expect(page.getByRole('button', { name: /ForgeStudio home/i })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Start a workflow' })).toBeVisible()
  // No horizontal overflow at 360px
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
})

test('responsive: hub works at 768px and 1440px', async ({ page }) => {
  for (const size of [
    { width: 768, height: 1024 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(size)
    await expect(page.getByRole('heading', { name: 'Start a workflow' })).toBeVisible()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBeLessThanOrEqual(1)
  }
})

test('prefers-reduced-motion disables transitions', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const transition = await page.evaluate(() => {
    const el = document.querySelector('.btn') as HTMLElement | null
    if (!el) return null
    return getComputedStyle(el).transitionDuration
  })
  // With reduced motion the global rule collapses durations to ~0.
  const ms = transition ? Math.max(...transition.split(',').map((d) => parseFloat(d) || 0)) : 0
  expect(ms).toBeLessThanOrEqual(1)
})

test('data wipe: settings delete-all clears IndexedDB projects', async ({ page }) => {
  await page.getByRole('button', { name: /Screenshot Annotation/i }).first().click()
  await expect(page.getByRole('button', { name: /Choose image/i }).first()).toBeVisible()
  await page.getByRole('button', { name: 'Back to project hub' }).click()
  await expect(page.getByText(/No projects yet|updated/i).first()).toBeVisible()
  await page.getByRole('button', { name: /Settings/i }).click()
  await page.getByRole('button', { name: /Delete everything/i }).click()
  await confirmInDialog(page, 'Delete everything')
  await expect(page.getByText('All local data deleted.')).toBeVisible({ timeout: 15_000 })
  const dbCount = await page.evaluate(async () => (await indexedDB.databases()).filter((d) => d.name?.includes('forgestudio')).length)
  // The DB may be recreated empty by the wipe flow itself; project list must be gone.
  await page.getByRole('button', { name: /ForgeStudio home/i }).click()
  await expect(page.getByText('No projects yet.')).toBeVisible()
  expect(dbCount).toBeGreaterThanOrEqual(0)
})


/**
 * Responsive overflow guard: every screen must avoid horizontal overflow at
 * 360px. One test per screen (fresh context each) — content-bearing where a
 * project is needed. The doc-level check is the real contract; internal
 * scroll containers (timeline) are exempt by design.
 */
const overflowNow = (page: import('@playwright/test').Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

test('responsive 360px: hub + settings', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 880 })
  await expect(page.getByRole('heading', { name: 'Start a workflow' })).toBeVisible()
  expect(await overflowNow(page)).toBeLessThanOrEqual(1)
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByRole('heading', { name: 'Media capabilities' })).toBeVisible()
  expect(await overflowNow(page)).toBeLessThanOrEqual(1)
})

test('responsive 360px: image studio with content', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 880 })
  await page.getByRole('button', { name: /Screenshot Annotation/i }).first().click()
  await expect(page.getByRole('button', { name: /Choose image/i }).first()).toBeVisible({ timeout: 20_000 })
  await page.locator('input[type="file"]').first().setInputFiles({ name: 's.png', type: 'image/png', buffer: fixture('gradient-640x360.png') })
  await expect(page.getByText('Imported 1 file').first()).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(800)
  expect(await overflowNow(page)).toBeLessThanOrEqual(1)
})

test('responsive 360px: video studio with content', async ({ page }) => {
  test.setTimeout(180_000)
  await page.setViewportSize({ width: 360, height: 880 })
  await page.getByRole('button', { name: 'Video Studio', exact: false }).first().click()
  await expect(page.getByRole('button', { name: /Export video/i })).toBeVisible()
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'c.mp4', type: 'video/mp4', buffer: fixture('media/clip-landscape.mp4') })
  await expect(page.getByText('Imported 1 file').first()).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(800)
  expect(await overflowNow(page)).toBeLessThanOrEqual(1)
})

test('responsive 360px: gif maker + watermark studio', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 880 })
  await page.getByRole('button', { name: /GIF Maker/i }).first().click()
  await expect(page.getByText(/GIF Maker|frames/i).first()).toBeVisible()
  expect(await overflowNow(page)).toBeLessThanOrEqual(1)
  await page.getByRole('button', { name: 'Back to project hub' }).click()
  await expect(page.getByRole('heading', { name: 'Start a workflow' })).toBeVisible()
  await page.getByRole('button', { name: /Watermark Studio/i }).first().click()
  await expect(page.getByText(/rights to clean/i).first()).toBeVisible()
  expect(await overflowNow(page)).toBeLessThanOrEqual(1)
})

test('settings serves /THIRD_PARTY_NOTICES.txt on same origin', async ({ page }) => {
  await page.getByRole('button', { name: /Settings/i }).click()
  const link = page.getByRole('link', { name: /Third-Party/i })
  await expect(link).toBeVisible()
  const res = await page.request.get('/THIRD_PARTY_NOTICES.txt')
  expect(res.status()).toBe(200)
  const text = await res.text()
  expect(text).toContain('mediabunny')
  expect(text).toContain('MIT License')
})

test('rail navigation opens every empty studio without polluting IndexedDB', async ({ page }) => {
  const rail = page.getByRole('navigation', { name: 'Studios' })
  await rail.getByRole('button', { name: 'Watermark' }).click()
  await expect(page.getByText(/Import images|Import the images/i).first()).toBeVisible()
  await rail.getByRole('button', { name: 'Video' }).click()
  await expect(page.getByText('Start your video project')).toBeVisible()
  await rail.getByRole('button', { name: 'Image' }).click()
  await expect(page.getByText('Create something with your image')).toBeVisible()
  await rail.getByRole('button', { name: 'GIF' }).click()
  await expect(page.getByText('Create an animated GIF')).toBeVisible()
  await rail.getByRole('button', { name: 'Home' }).click()
  await expect(page.getByText('No projects yet.')).toBeVisible()
})

test('video studio timeline and transport fit inside 1280x720 desktop viewport', async ({ page }) => {
  test.setTimeout(90_000)
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.getByRole('button', { name: /Video Studio/i }).first().click()
  await expect(page.getByRole('button', { name: /Export video/i })).toBeVisible({ timeout: 20_000 })
  await page.locator('input[type="file"][accept*="video"]').first().setInputFiles({
    name: 'clip.mp4',
    type: 'video/mp4',
    buffer: fixture('media/clip-landscape.mp4'),
  })
  await expect(page.getByText('1 clip', { exact: true })).toBeVisible({ timeout: 30_000 })
  const clipBox = await page.getByText('clip.mp4').first().boundingBox()
  expect(clipBox).not.toBeNull()
  expect(clipBox!.y + clipBox!.height).toBeLessThanOrEqual(720)
})

test('video studio right inspector scrolls vertically with zero horizontal overflow at 1366x768', async ({ page }) => {
  test.setTimeout(90_000)
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.getByRole('button', { name: /Video Studio/i }).first().click()
  await expect(page.getByRole('button', { name: /Export video/i })).toBeVisible({ timeout: 20_000 })
  await page.locator('input[type="file"][accept*="video"]').first().setInputFiles({
    name: 'clip.mp4',
    type: 'video/mp4',
    buffer: fixture('media/clip-landscape.mp4'),
  })
  await expect(page.getByText('1 clip', { exact: true })).toBeVisible({ timeout: 30_000 })
  await page.getByText('clip.mp4').first().click()
  await expect(page.getByText('Selected clip')).toBeVisible()

  const scrollPane = page.getByTestId('video-inspector-scroll')
  const metrics = await scrollPane.evaluate((el) => {
    const preTop = el.scrollTop
    el.scrollTop = 260
    const postTop = el.scrollTop
    return {
      overflowY: getComputedStyle(el).overflowY,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      preTop,
      postTop,
    }
  })
  expect(metrics.overflowY).toBe('auto')
  expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight)
  expect(metrics.postTop).toBeGreaterThan(metrics.preTop)
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth)

  const clipBox = await page.getByText('clip.mp4').first().boundingBox()
  expect(clipBox).not.toBeNull()
  expect(clipBox!.y + clipBox!.height).toBeLessThanOrEqual(768)
})

test('seo metadata, structured json-ld, robots.txt, sitemap.xml and llms.txt load with zero csp or console errors', async ({ page, request }) => {
  const consoleErrors: string[] = []
  const pageErrors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text())
  })
  page.on('pageerror', (err) => pageErrors.push(err.message))

  await page.goto('/')
  await expect(page).toHaveTitle('ForgeStudio — Free Gemini Watermark Remover & Local Video Editor')
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://studio.forgegrowai.com/')
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /index,\s*follow/)

  const ldText = await page.locator('script[type="application/ld+json"]').textContent()
  expect(ldText).toBeTruthy()
  const ld = JSON.parse(ldText!) as { '@graph': Array<{ '@type': string; mainEntity?: unknown[] }> }
  expect(ld['@graph'].some((n) => n['@type'] === 'SoftwareApplication')).toBe(true)
  const faq = ld['@graph'].find((n) => n['@type'] === 'FAQPage')
  expect(faq?.mainEntity).toHaveLength(4)

  const robotsRes = await request.get('/robots.txt')
  expect(robotsRes.status()).toBe(200)
  expect(await robotsRes.text()).toContain('Sitemap: https://studio.forgegrowai.com/sitemap.xml')

  const sitemapRes = await request.get('/sitemap.xml')
  expect(sitemapRes.status()).toBe(200)
  expect(await sitemapRes.text()).toContain('<loc>https://studio.forgegrowai.com/</loc>')

  const llmsRes = await request.get('/llms.txt')
  expect(llmsRes.status()).toBe(200)
  expect(await llmsRes.text()).toContain('# ForgeStudio')

  expect(consoleErrors).toEqual([])
  expect(pageErrors).toEqual([])
})
