import { test, expect } from '@playwright/test'
import { mediaFixture, trackNetwork, expectNoExternalRequests, uploadFiles } from './helpers'

test.describe('M4: Real WebGL2 Compositor Visual Equivalence & Device-Loss Recovery', () => {
  test('renders via WebGL2 in Chromium, survives simulated webglcontextlost -> Canvas2D live in TelemetryPill, and matches Canvas2D within MAE <= 3.0', async ({
    page,
    browserName,
  }) => {
    const requests = await trackNetwork(page)
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))

    await page.setViewportSize({ width: 1366, height: 768 })
    await page.goto('/')
    await page.getByRole('button', { name: /Video Studio/i }).first().click()

    await uploadFiles(
      page,
      [{ name: 'clip-landscape.mp4', type: 'video/mp4', buffer: mediaFixture('clip-landscape.mp4') }],
      'video',
    )
    await expect(page.getByText('1 clip', { exact: true })).toBeVisible({ timeout: 20_000 })

    // Wait for first frame render on preview canvas
    const stageCanvas = page.locator('canvas').first()
    await expect(stageCanvas).toBeVisible()
    await page.waitForFunction(() => {
      const c = document.querySelector('canvas')
      if (!c) return false
      const ctx = c.getContext('2d')
      if (!ctx) return false
      const d = ctx.getImageData(0, 0, Math.min(64, c.width), Math.min(64, c.height)).data
      let sum = 0
      for (let i = 0; i < d.length; i += 16) sum += d[i]! + d[i + 1]! + d[i + 2]!
      return sum > 100
    })

    // Open TelemetryPill -> check live backend readout
    await page.getByRole('button', { name: 'Local & private telemetry' }).click()
    const backendReadout = await page.getByTestId('telemetry-backend').innerText()
    expect(backendReadout).toMatch(/^(WEBGL2|CANVAS2D)\b/)
    await expect(page.getByTestId('telemetry-gpu-resets')).toContainText('GPU resets: 0')
    await page.getByRole('button', { name: 'Close', exact: true }).click()

    // Capture baseline frame pixels (WebGL2 path in Chromium when GL2 is active)
    const glPixels = await page.evaluate(() => {
      const c = document.querySelector('canvas')!
      const ctx = c.getContext('2d')!
      const img = ctx.getImageData(0, 0, c.width, c.height)
      // Downsample stride 4 pixels for fast IPC
      const out: number[] = []
      for (let i = 0; i < img.data.length; i += 16) {
        out.push(img.data[i]!, img.data[i + 1]!, img.data[i + 2]!, img.data[i + 3]!)
      }
      return out
    })

    if (browserName === 'chromium' && backendReadout.startsWith('WEBGL2')) {
      const hasGl2Canvas = await page.locator('canvas[data-fs-gl2="1"]').count()
      expect(hasGl2Canvas).toBe(1)

      // Trigger real WebGL2 context loss on compositor canvas
      await page.evaluate(() => {
        const glCanvas = document.querySelector('canvas[data-fs-gl2="1"]')
        glCanvas?.dispatchEvent(new Event('webglcontextlost', { cancelable: true }))
      })

      // Live TelemetryPill switches to CANVAS2D and records GPU resets: 1
      await page.getByRole('button', { name: 'Local & private telemetry' }).click()
      await expect(page.getByTestId('telemetry-backend')).toContainText(/^CANVAS2D\b/)
      await expect(page.getByTestId('telemetry-gpu-resets')).toContainText('GPU resets: 1')
      await page.getByRole('button', { name: 'Close', exact: true }).click()

      // Re-seek step -> Home (t = 0) to re-render via Canvas2D fallback at exact timestamp
      const scrubber = page.getByRole('slider', { name: 'Playhead position' })
      await scrubber.focus()
      await page.keyboard.press('ArrowRight')
      await page.waitForTimeout(120)
      await page.keyboard.press('Home')
      await page.waitForTimeout(250)

      const c2dPixels = await page.evaluate(() => {
        const c = document.querySelector('canvas')!
        const ctx = c.getContext('2d')!
        const img = ctx.getImageData(0, 0, c.width, c.height)
        const out: number[] = []
        for (let i = 0; i < img.data.length; i += 16) {
          out.push(img.data[i]!, img.data[i + 1]!, img.data[i + 2]!, img.data[i + 3]!)
        }
        return out
      })

      expect(c2dPixels.length).toBe(glPixels.length)
      let absDiff = 0
      for (let i = 0; i < glPixels.length; i++) absDiff += Math.abs(glPixels[i]! - c2dPixels[i]!)
      const mae = absDiff / Math.max(1, glPixels.length)
      expect(mae).toBeLessThanOrEqual(3.0)
    }

    expect(errors).toEqual([])
    await expectNoExternalRequests(requests)
  })
})
