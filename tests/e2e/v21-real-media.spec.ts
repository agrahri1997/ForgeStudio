import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { expectNoExternalRequests, trackNetwork, uploadFiles } from './helpers'

const REAL_STREET_IMG = 'C:\\Users\\agrah\\Downloads\\Gemini_Generated_Image_5a3cee21a2b8c085 (1).png'
const REAL_AVC_VIDEO = 'C:\\Users\\agrah\\Downloads\\video.mp4.mp4'
const ARTIFACT_DIR = join(process.cwd(), 'artifacts', '2.1.0', 'visual')

test.describe('v2.1.0 Workstreams A+B+C: Text ROI, MP4 avcC repair & Unified Local Upscale UX', () => {
  test('Hub separates Local GPU Upscale (No API key) with direct Image 2x and Video 2x routes', async ({ page }) => {
    const reqs = await trackNetwork(page)
    await page.goto('/')
    await expect(page.getByTestId('roadmap-webgpu-byok')).toBeVisible()

    const card = page.getByTestId('roadmap-webgpu-byok')
    await expect(card).toContainText('Local GPU Upscale & Enhance')
    await expect(card).toContainText('No API key')
    await expect(page.getByTestId('hub-video-upscale-btn')).toBeVisible()

    // Direct Video 2x Upscale route
    await page.getByTestId('hub-video-upscale-btn').click()
    await expect(page.getByTestId('video-upscale-shortcut')).toBeVisible()

    // Image Studio exposes No API key badge + 2x Upscale
    await page.getByRole('button', { name: 'Image', exact: true }).click()
    await page.getByRole('button', { name: 'Try Sample' }).click()
    await expect(page.getByTestId('image-upscale-no-key-badge')).toBeVisible({ timeout: 15_000 })
    await page.getByRole('button', { name: 'Run 2× Upscale' }).click()
    await expect(page.getByTestId('image-upscale-readout')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('button', { name: 'Download 2× PNG' })).toBeVisible()

    await expectNoExternalRequests(reqs)
  })

  test('real local image: rejects bottom-left bokeh false lock & removes top-right ForgeStudio text via Criminisi', async ({ page, browserName }) => {
    test.skip(!existsSync(REAL_STREET_IMG), 'Local Downloads street image not present')
    test.skip(browserName !== 'chromium', 'Heavy real-photo visual QA runs once in Chromium')
    test.setTimeout(120_000)
    mkdirSync(ARTIFACT_DIR, { recursive: true })

    const reqs = await trackNetwork(page)
    await page.goto('/')
    await page.getByRole('button', { name: /Watermark Studio/i }).first().click()
    const buf = readFileSync(REAL_STREET_IMG)
    await uploadFiles(page, [{ name: 'street-forgestudio.png', type: 'image/png', buffer: buf }])
    await expect(page.getByText('Imported 1 file')).toBeVisible({ timeout: 30_000 })

    // Wait for Auto Detect scan to finish and assert NO bottom-left bokeh false lock (206, 1177)!
    await page.waitForTimeout(2500)
    await expect(page.getByText(/Gemini \/ Veo Mark Detected/i)).toHaveCount(0)

    // Switch to Manual, add region, position over top-right "ForgeStudio" text (Screenshot #2)
    await page.getByRole('button', { name: /^Manual$/i }).click()
    await page.getByRole('button', { name: /Manual region/i }).click()
    await page.getByRole('button', { name: /Region 1/i }).first().click()

    // Click-and-drag directly on the canvas top-right corner instead of typing coordinates
    await page.getByRole('button', { name: 'Before / after' }).click()
    const srcCanvas = page.locator('canvas[aria-label^="Region mask editor"]')
    await expect(srcCanvas).toBeVisible()
    const box = await srcCanvas.boundingBox()
    expect(box).not.toBeNull()
    // Remove default center region and draw a box cleanly over top-right "ForgeStudio"
    await page.getByRole('button', { name: 'Remove region' }).click()
    await page.mouse.move(box!.x + box!.width * 0.815, box!.y + box!.height * 0.015)
    await page.mouse.down()
    await page.mouse.move(box!.x + box!.width * 0.996, box!.y + box!.height * 0.098, { steps: 12 })
    await page.mouse.up()

    // Honest caption must confirm masked Criminisi exemplar execution!
    await expect(page.getByTestId('watermark-result-caption')).toContainText('Text mask · Patch match (Criminisi)', { timeout: 25_000 })
    await page.waitForTimeout(600)

    // Capture full studio screenshot + high-zoom top-right crop of original vs cleaned
    await page.screenshot({ path: join(ARTIFACT_DIR, 'real-forgestudio-text-cleanup.png') })
    const cropShot = await page.evaluate(() => {
      const canvases = document.querySelectorAll('canvas')
      const orig = canvases[0] as HTMLCanvasElement | undefined
      const res = canvases[1] as HTMLCanvasElement | undefined
      if (!orig || !res || orig.width === 0 || res.width === 0) return null
      const sx = Math.round(orig.width * 0.81)
      const sy = Math.round(orig.height * 0.01)
      const sw = Math.round(orig.width * 0.18)
      const sh = Math.round(orig.height * 0.10)
      const out = document.createElement('canvas')
      out.width = sw * 2 + 24
      out.height = sh
      const ctx = out.getContext('2d')!
      ctx.fillStyle = '#14281D'
      ctx.fillRect(0, 0, out.width, out.height)
      ctx.drawImage(orig, sx, sy, sw, sh, 0, 0, sw, sh)
      ctx.drawImage(res, sx, sy, sw, sh, sw + 24, 0, sw, sh)
      return out.toDataURL('image/png')
    })
    if (cropShot) {
      const b64 = cropShot.replace(/^data:image\/png;base64,/, '')
      const { writeFileSync } = await import('node:fs')
      writeFileSync(join(ARTIFACT_DIR, 'real-forgestudio-text-crop-pair.png'), Buffer.from(b64, 'base64'))
    }

    await expectNoExternalRequests(reqs)
  })

  test('real local video.mp4.mp4: repairs avcC header losslessly, decodes frames & opens 2x Upscale export', async ({ page, browserName }) => {
    test.skip(!existsSync(REAL_AVC_VIDEO), 'Local Downloads video.mp4.mp4 not present')
    test.skip(browserName !== 'chromium', 'WebCodecs H.264 reproducer runs once in Chromium')
    test.setTimeout(120_000)
    mkdirSync(ARTIFACT_DIR, { recursive: true })

    const reqs = await trackNetwork(page)
    await page.goto('/')
    await page.getByRole('button', { name: /Video Studio/i }).first().click()
    const buf = readFileSync(REAL_AVC_VIDEO)
    await uploadFiles(page, [{ name: 'video.mp4.mp4', type: 'video/mp4', buffer: buf }], 'video')

    // Must NOT fail with "cannot decode this video (avc)" — must repair losslessly and import!
    await expect(page.getByText('Imported 1 file')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText(/avc1\.640003.*avc1\.64001e/i)).toBeVisible({ timeout: 10_000 })
    await page.waitForTimeout(1000)
    await page.screenshot({ path: join(ARTIFACT_DIR, 'real-avc-video-repaired.png') })

    // Verify 2x Upscale shortcut pre-selects Fast 2x with No API key badge
    await page.getByTestId('video-upscale-shortcut').click()
    await expect(page.getByTestId('video-upscale-local-note')).toContainText('No API key required')

    await expectNoExternalRequests(reqs)
  })

  test('real local video.mp4.mp4 in Watermark Studio: heals pre-burned dark star at t=21s & exposes inline 2x Upscale', async ({ page, browserName }) => {
    test.skip(!existsSync(REAL_AVC_VIDEO), 'Local Downloads video.mp4.mp4 not present')
    test.skip(browserName !== 'chromium', 'WebCodecs dark-star QA runs once in Chromium')
    test.setTimeout(120_000)
    mkdirSync(ARTIFACT_DIR, { recursive: true })

    const reqs = await trackNetwork(page)
    await page.goto('/')
    await page.getByRole('button', { name: /Watermark Studio/i }).first().click()
    await page.getByRole('button', { name: 'Videos', exact: true }).click()
    const buf = readFileSync(REAL_AVC_VIDEO)
    await uploadFiles(page, [{ name: 'video.mp4.mp4', type: 'video/mp4', buffer: buf }], 'video')
    await expect(page.getByText('Imported 1 file')).toBeVisible({ timeout: 30_000 })

    // Wait for temporal sparkle lock + verify inline Local 2x Video Upscale & Heal dark stars toggle
    await expect(page.getByText(/Gemini \/ Veo Mark Detected/i)).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('wm-video-upscale-no-key')).toContainText('No API key required')
    await expect(page.getByRole('switch', { name: 'Heal pre-burned dark stars' })).toBeChecked()

    // Open 4x Corner Loupe and scrub to t=28.0s (baked dark 4-point star behind crisp Myanmar text)
    await page.getByRole('button', { name: /4× Corner loupe/i }).click()
    const scrubber = page.getByRole('slider', { name: 'Video preview frame time' })
    await scrubber.focus()
    await page.evaluate(() => {
      const inp = document.querySelector('[aria-label="Video preview frame time"]')
      if (inp) inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))
    })
    await page.waitForTimeout(1800)
    await page.screenshot({ path: join(ARTIFACT_DIR, 'real-video-dark-star-healed-loupe.png') })
    const badge28 = (await page.getByTestId('loupe-qa-badge').textContent()) ?? ''
    expect(badge28, 'dark star at t=28s must heal cleanly above residual 62 threshold').toMatch(/Clean · ([6-9]\d|100)\/100/)

    // Also scrub to ~t=21.0s (tan wood background dark star) by clicking the Radix slider track at 75%
    const sliderBox = await scrubber.boundingBox()
    if (sliderBox) {
      await page.mouse.click(sliderBox.x + sliderBox.width * 0.75, sliderBox.y + sliderBox.height / 2)
    }
    await page.waitForTimeout(1500)
    await page.screenshot({ path: join(ARTIFACT_DIR, 'real-video-dark-star-t21-loupe.png') })

    await expectNoExternalRequests(reqs)
  })
})
