/**
 * E2E — Prerendered SEO use-case routes (Phases 1 & 2):
 * Verifies all 6 routes return HTTP 200, issue 0 external network requests,
 * preserve strict CSP, emit unified Schema.org JSON-LD with 0 standalone
 * Organization nodes, avoid horizontal overflow at 360px, and link back to `/`.
 */
import { test, expect } from '@playwright/test'
import { trackNetwork, expectNoExternalRequests } from './helpers'

const ROUTES = [
  '/gemini-watermark-remover',
  '/local-video-editor',
  '/gif-maker',
  '/image-studio',
  '/extension',
  '/cli-mcp',
] as const

const ORG_ID = 'https://www.forgegrowai.com/#organization'
const EDGE_ADDON_URL = 'https://microsoftedge.microsoft.com/addons/detail/jekojadjbnfkpligiiddpahkdnhfooio'

test('all 6 prerendered SEO routes render with 0 external egress, valid unified JSON-LD, strict CSP, and 0 mobile overflow', async ({
  page,
}) => {
  const requests = await trackNetwork(page)
  const seenTitles = new Set<string>()

  for (const route of ROUTES) {
    const response = await page.goto(route, { waitUntil: 'domcontentloaded' })
    expect(response?.status(), `${route} HTTP status`).toBe(200)

    const title = await page.title()
    expect(title.length, `${route} title`).toBeGreaterThan(10)
    expect(seenTitles.has(title), `${route} unique title`).toBe(false)
    seenTitles.add(title)

    // Canonical, description, CSP
    const meta = await page.evaluate(() => {
      const canonical = document.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? ''
      const description = document.querySelector('meta[name="description"]')?.getAttribute('content') ?? ''
      const csp = document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? ''
      const ldRaw = document.querySelector('script[type="application/ld+json"]')?.textContent ?? ''
      return { canonical, description, csp, ldRaw }
    })

    expect(meta.canonical).toBe(`https://studio.forgegrowai.com${route}`)
    expect(meta.description.length).toBeGreaterThan(40)
    expect(meta.csp).toContain("default-src 'self'")
    expect(meta.ldRaw).not.toContain('<')

    const parsed = JSON.parse(meta.ldRaw) as { '@graph': Array<Record<string, unknown>> }
    const graph = parsed['@graph']
    expect(Array.isArray(graph)).toBe(true)

    // Assert 0 standalone Organization nodes anywhere in the JSON-LD tree
    const serialized = JSON.stringify(parsed)
    expect(serialized).not.toContain('"@type":"Organization"')

    const software = graph.find((n) => n['@type'] === 'SoftwareApplication') as Record<string, unknown> | undefined
    expect(software).toBeDefined()
    expect((software?.publisher as Record<string, unknown>)?.['@id']).toBe(ORG_ID)
    expect(software?.installUrl).toBe(EDGE_ADDON_URL)
    expect(graph.some((n) => n['@type'] === 'BreadcrumbList')).toBe(true)
    expect(graph.some((n) => n['@type'] === 'FAQPage')).toBe(true)

    // Visible H1, AEO answer, FAQ heading, and direct CTA to `/`
    await expect(page.locator('h1')).toBeVisible()
    await expect(page.locator('.aeo-answer')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Frequently Asked Questions' })).toBeVisible()
    await expect(page.locator('a[href="/"]').first()).toBeVisible()

    // Mobile 360px overflow check
    await page.setViewportSize({ width: 360, height: 780 })
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow, `${route} 360px overflow`).toBeLessThanOrEqual(1)
  }

  // Navigate back to `/` via CTA and confirm studio boots with 0 external requests
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.locator('header a[href="/"]').first().click()
  await expect(page.getByRole('heading', { name: 'Start a workflow' })).toBeVisible()
  await expectNoExternalRequests(requests)
})
