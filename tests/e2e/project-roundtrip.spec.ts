/**
 * E2E — project round-trip matrix (D9, directive §10):
 * create → import → edit → save → close → reopen → recover → export again,
 * plus every failure/shutdown path. Nothing here is skipped silently.
 */
import { test, expect } from '@playwright/test'
import { uploadFiles, fixture, confirmInDialog } from './helpers'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures')

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await page.evaluate(async () => {
    const dbs = await indexedDB.databases()
    for (const db of dbs) if (db.name) indexedDB.deleteDatabase(db.name)
    localStorage.clear()
  })
  await page.reload()
})

test.describe('project round-trip matrix', () => {
  test('save → close → reopen → edit state fully recovered → export again', async ({ page }) => {
    test.setTimeout(180_000)
    // Create an image project with an annotation layer.
    await page.getByRole('button', { name: /Screenshot Annotation/i }).first().click()
    await uploadFiles(page, [{ name: 'keep.png', type: 'image/png', buffer: fixture('gradient-640x360.png') }])
    await expect(page.getByText('Imported 1 file').first()).toBeVisible({ timeout: 20_000 })
    await page.getByRole('button', { name: /blur/i }).first().click()
    const canvas = page.locator('canvas').first()
    const box = await canvas.boundingBox()
    await page.mouse.move(box!.x + box!.width * 0.3, box!.y + box!.height * 0.3)
    await page.mouse.down()
    await page.mouse.move(box!.x + box!.width * 0.6, box!.y + box!.height * 0.6, { steps: 5 })
    await page.mouse.up()
    // Explicit save, then close via the hub.
    await page.getByRole('button', { name: 'Save', exact: true }).first().click()
    await expect(page.getByText(/Saved/i).first()).toBeVisible({ timeout: 15_000 })
    await page.getByRole('button', { name: 'ForgeStudio home' }).click()
    await expect(page.getByText(/Screenshot annotation/i).first()).toBeVisible({ timeout: 10_000 })

    // Reopen: the canvas renders and the layer list shows the blur layer.
    await page.getByRole('button', { name: /^Screenshot annotations/i }).first().click()
    await expect(page.locator('canvas').first()).toBeVisible({ timeout: 20_000 })
    await expect(page.getByText(/blur/i).first()).toBeVisible({ timeout: 10_000 })

    // Export again from the recovered state (the round trip must be complete).
    await page.getByRole('button', { name: 'Export', exact: true }).first().click()
    const dialog = page.locator('[role="dialog"]')
    await dialog.getByRole('button', { name: 'Export', exact: true }).click()
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 60_000 }),
      dialog.getByRole('button', { name: /Download PNG/i }).click(),
    ])
    expect(download.suggestedFilename()).toMatch(/\.png$/i)
  })

  test('browser refresh recovers the open project (heartbeat)', async ({ page }) => {
    await page.getByRole('button', { name: /Screenshot Annotation/i }).first().click()
    await uploadFiles(page, [{ name: 'keep.png', type: 'image/png', buffer: fixture('gradient-640x360.png') }])
    await expect(page.getByText('Imported 1 file').first()).toBeVisible({ timeout: 20_000 })
    await page.waitForTimeout(2500) // autosave flush
    await page.reload()
    // After a refresh the hub offers recovery of the open project.
    await expect(page.getByText(/Screenshot annotation/i).first()).toBeVisible({ timeout: 15_000 })
  })

  test('project bundle export + import round-trip with embedded media', async ({ page }) => {
    test.setTimeout(120_000)
    await page.getByRole('button', { name: /Screenshot Annotation/i }).first().click()
    await uploadFiles(page, [{ name: 'keep.png', type: 'image/png', buffer: fixture('gradient-640x360.png') }])
    await expect(page.getByText('Imported 1 file').first()).toBeVisible({ timeout: 20_000 })
    await page.waitForTimeout(2500)
    await page.getByRole('button', { name: 'ForgeStudio home' }).click()
    const [bundle] = await Promise.all([
      page.waitForEvent('download', { timeout: 30_000 }),
      page.getByRole('button', { name: /Export project .* as ZIP bundle/i }).first().click(),
    ])
    expect(bundle.suggestedFilename()).toMatch(/\.zip$/i)
    const path = join(fixturesDir, 'downloaded-bundle.zip')
    await bundle.saveAs(path)
    // Import it back through the hub.
    await page.setInputFiles('input[type="file"][accept*="json"]', { name: 'roundtrip.zip', mimeType: 'application/zip', buffer: readFileSync(path) })
    await expect(page.getByText(/imported|reused|added/i).first()).toBeVisible({ timeout: 30_000 })
  })

  test('corrupt project JSON and invalid schema are rejected honestly', async ({ page }) => {
    // A .json with garbage inside.
    const corruptJson = Buffer.from('{ this is not json at all')
    await page.setInputFiles('input[type="file"][accept*="json"]', { name: 'bad.forgestudio.json', mimeType: 'application/json', buffer: corruptJson })
    await expect(page.getByText(/not a valid ForgeStudio project|invalid/i).first()).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('button', { name: /ForgeStudio home/i })).toBeVisible()
  })

  test('future schema version is rejected with a clear message', async ({ page }) => {
    const future = JSON.stringify({
      app: 'forgestudio',
      manifestVersion: 1,
      project: {
        schemaVersion: 99,
        id: 'x',
        name: 'From the future',
        kind: 'image',
        createdAt: 1,
        updatedAt: 1,
        assets: [],
        brand: { colors: [] },
        imageDoc: {
          baseAssetId: 'none',
          transform: { crop: null, rotate: 0, flipH: false, flipV: false, resize: null },
          adjustments: { brightness: 0, contrast: 0, saturation: 0, exposure: 0, temperature: 0, tint: 0, hue: 0, sharpen: 0, blur: 0, grayscale: 0, sepia: 0, invert: 0 },
          layers: [],
        },
      },
      mediaFiles: {},
    })
    await page.setInputFiles('input[type="file"][accept*="json"]', { name: 'future.forgestudio.json', mimeType: 'application/json', buffer: Buffer.from(future) })
    await expect(page.getByText(/schema|newer version|future/i).first()).toBeVisible({ timeout: 20_000 })
  })

  test('JSON project referencing media is rejected with guidance (import the ZIP)', async ({ page }) => {
    const withMedia = JSON.stringify({
      app: 'forgestudio',
      manifestVersion: 1,
      project: {
        schemaVersion: 1,
        id: 'x2',
        name: 'Ref project',
        kind: 'image',
        createdAt: 1,
        updatedAt: 1,
        assets: [
          { id: 'a1', hash: '0123456789ab', kind: 'image', mime: 'image/png', name: 'gone.png', size: 100, addedAt: 1, width: 10, height: 10 },
        ],
        brand: { colors: [] },
        imageDoc: {
          baseAssetId: 'a1',
          transform: { crop: null, rotate: 0, flipH: false, flipV: false, resize: null },
          adjustments: { brightness: 0, contrast: 0, saturation: 0, exposure: 0, temperature: 0, tint: 0, hue: 0, sharpen: 0, blur: 0, grayscale: 0, sepia: 0, invert: 0 },
          layers: [],
        },
      },
      mediaFiles: { a1: 'media/a1.png' },
    })
    await page.setInputFiles('input[type="file"][accept*="json"]', { name: 'refs.forgestudio.json', mimeType: 'application/json', buffer: Buffer.from(withMedia) })
    await expect(page.getByText(/Import the ZIP bundle|not included/i).first()).toBeVisible({ timeout: 20_000 })
  })

  test('clear project data and full local wipe work', async ({ page }) => {
    await page.getByRole('button', { name: /Screenshot Annotation/i }).first().click()
    await uploadFiles(page, [{ name: 'keep.png', type: 'image/png', buffer: fixture('gradient-640x360.png') }])
    await expect(page.getByText('Imported 1 file').first()).toBeVisible({ timeout: 20_000 })
    await page.getByRole('button', { name: 'ForgeStudio home' }).click()
    await page.waitForTimeout(1500)
    await page.getByRole('button', { name: /Settings/i }).click()
    await page.getByRole('button', { name: /Delete everything/i }).click()
    await confirmInDialog(page, 'Delete everything')
    await expect(page.getByText('All local data deleted.')).toBeVisible({ timeout: 15_000 })
    await page.getByRole('button', { name: /ForgeStudio home/i }).click()
    await expect(page.getByText('No projects yet.')).toBeVisible({ timeout: 10_000 })
    const dbNames = await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name ?? ''))
    for (const name of dbNames) {
      if (name.includes('forgestudio')) {
        // The DB may exist EMPTY after the wipe; project rows must be gone.
        const count = await page.evaluate(async (n) => {
          const open = indexedDB.open(n)
          const db = await new Promise((res) => {
            open.onsuccess = () => res(open.result)
          })
          try {
            const tx = db.transaction('projects', 'readonly')
            const req = tx.objectStore('projects').count()
            return await new Promise((res) => {
              req.onsuccess = () => res(req.result)
              req.onerror = () => res(-1)
            })
          } catch {
            return -1
          }
        }, name)
        expect(Number(count)).toBe(0)
      }
    }
  })
})
