import { test, expect } from '@playwright/test'
import { mediaFixture, trackNetwork, expectNoExternalRequests, uploadFiles } from './helpers'

test.describe('M3: Timeline v2, NLE Shortcuts, Spring Zoom, Audio DSP & Pre-Export QA', () => {
  test('imports video, executes S split & L step shortcuts, adds Spring Zoom + -14 LUFS DSP profile, and checks Pre-Export QA', async ({
    page,
  }) => {
    const requests = await trackNetwork(page)
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.goto('/')

    await page.getByRole('button', { name: /Video Studio/i }).first().click()
    await uploadFiles(
      page,
      [{ name: 'clip-landscape.mp4', type: 'video/mp4', buffer: mediaFixture('clip-landscape.mp4') }],
      'video',
    )

    await expect(page.getByText('1 clip', { exact: true })).toBeVisible({ timeout: 20_000 })

    // Select first clip block cleanly
    await page.locator('.clip-block').first().click()

    // Add Spring Zoom Keyframe via Clip Inspector & verify Timeline v2 Zoom track renders
    await page.getByRole('button', { name: /Add spring zoom/i }).click()
    await expect(page.getByText(/1\.4×/).first()).toBeVisible()

    // NLE shortcuts: L forward step -> S split at playhead -> verify 2 clips
    await page.keyboard.press('l')
    await page.keyboard.press('l')
    await page.keyboard.press('s')
    await expect(page.getByText(/2 clips/)).toBeVisible()

    // Audio inspector -> set ITU-R BS.1770 -14 LUFS loudness target
    await page.getByRole('button', { name: 'Audio', exact: true }).click()
    await expect(page.getByText('Broadcast DSP (ITU-R BS.1770)')).toBeVisible()
    await page.getByRole('combobox', { name: 'Audio loudness profile' }).click()
    await page.getByRole('option', { name: /-14 LUFS/i }).click()

    // Collapse & reopen right inspector
    await page.getByRole('button', { name: 'Hide inspector' }).click()
    await page.getByRole('button', { name: 'Show inspector' }).click()

    // Export dialog displays Pre-Export QA Gate with all checks passing + -14 LUFS tag
    await page.getByRole('button', { name: 'Export video' }).click()
    const qaBadge = page.getByTestId('pre-export-qa')
    await expect(qaBadge).toHaveAttribute('data-qa-passed', 'true', { timeout: 10_000 })
    await expect(qaBadge).toContainText(/Pre-Export QA: 3\/3 checks passed · Loudness -14 LUFS/i)

    await expectNoExternalRequests(requests)
  })
})
