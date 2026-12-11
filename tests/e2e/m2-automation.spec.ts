import { test, expect } from '@playwright/test'
import { join } from 'node:path'
import { fixturesDir, trackNetwork, expectNoExternalRequests } from './helpers'

test.describe('M2: Templates, Batch Recipe Runner, Command Palette & Telemetry Pill', () => {
  test('opens live Telemetry Pill, creates from Template, triggers Ctrl+K CommandBus + Undo, and runs Batch Recipe cleanly with 0 external requests', async ({
    page,
  }) => {
    const requests = await trackNetwork(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/')

    // Capture Showcase Home Light screenshot cleanly in Chromium
    if (page.context().browser()?.browserType().name() === 'chromium') {
      await page.screenshot({ path: 'artifacts/1.3.0/visual/web-hub-light.png' })
      await page.getByRole('button', { name: 'Dark theme' }).click()
      await page.screenshot({ path: 'artifacts/1.3.0/visual/web-hub-dark.png' })
      await page.getByRole('button', { name: 'Light theme' }).click()
    }

    // 1. Live Privacy & Telemetry Pill
    await page.getByRole('button', { name: 'Local & private telemetry' }).click()
    await expect(page.getByText('Local Privacy & Resource Telemetry')).toBeVisible()
    await expect(page.getByText('0 external calls')).toBeVisible()
    await page.getByRole('button', { name: 'Close', exact: true }).click()

    // 2. Template Gallery -> Create Video from Template
    await page.getByRole('button', { name: 'Templates', exact: true }).click()
    await expect(page.getByText('Open Template Gallery (.fstemplate.json)')).toBeVisible()
    await page.getByRole('button', { name: /SaaS Demo with Spring Zoom/i }).click()
    await page.getByRole('button', { name: 'Create from template' }).click()
    await expect(page.getByText('Started "SaaS Demo with Spring Zoom" from template.')).toBeVisible()

    // 3. Command Palette (Ctrl+K) -> CommandBus action -> Undo
    await page.keyboard.press('Control+k')
    await expect(page.getByText('Command Palette (Ctrl/Cmd + K)')).toBeVisible()
    await page.getByLabel('Search commands').fill('9:16')
    await page.getByRole('button', { name: /Switch canvas to 9:16 Vertical/i }).click()
    await expect(page.getByText(/9:16 Vertical applied/i)).toBeVisible()
    await page.keyboard.press('Control+z')

    // 4. Back to Hub -> Batch Recipe Runner on real image fixtures -> .fsreport.json
    await page.getByRole('button', { name: 'Home', exact: true }).click()
    await page.getByRole('button', { name: 'Batch recipes', exact: true }).click()
    await expect(page.getByText('Batch Recipe Runner (.fsrecipe.json -> .fsreport.json)')).toBeVisible()

    const fileInput = page.locator('input[type="file"][multiple]').last()
    await fileInput.setInputFiles([
      join(fixturesDir, 'gradient-640x360.png'),
      join(fixturesDir, 'watermarked-800x600.png'),
    ])
    await expect(page.getByText('2 local files queued')).toBeVisible()

    await page.getByRole('button', { name: /Run batch \(2\)/i }).click()
    await expect(page.getByText(/Report\s+· 2 items/i)).toBeVisible()
    await expect(page.getByText('gradient-640x360.png')).toBeVisible()
    await expect(page.getByText('watermarked-800x600.png')).toBeVisible()

    // Resume checkpoint run skips re-processing cleanly
    await page.getByRole('button', { name: /Resume checkpoint/i }).click()
    await expect(page.getByText('(Resumed from checkpoint)')).toBeVisible()

    await expectNoExternalRequests(requests)
  })
})
