#!/usr/bin/env node
/**
 * ForgeStudio — SEO, Unified Entity Graph & CSP Validator (7/7 Routes).
 *
 * Validates `dist/index.html` + the 6 prerendered use-case pages + `dist/sitemap.xml`
 * + IndexNow key file. Fails loudly on any missing metadata, invalid JSON-LD,
 * unescaped `<` in JSON-LD, standalone `Organization` node, CSP regression, or
 * external runtime asset reference.
 *
 * Usage: node scripts/validate-seo.mjs
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { SEO_ROUTES, SOFTWARE_ALTERNATE_NAMES, SOFTWARE_SAME_AS } from './prerender-seo.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const ORIGIN = 'https://studio.forgegrowai.com'
const ORG_ID = 'https://www.forgegrowai.com/#organization'
const EDGE_ADDON_URL = 'https://microsoftedge.microsoft.com/addons/detail/jekojadjbnfkpligiiddpahkdnhfooio'
const EXPECTED_LASTMOD = '2026-12-18'
const INDEXNOW_KEY = '4f9c2a8e7b1d4063a5e8c92f1d7b3a40'

function findStandaloneOrganizations(node, hits = [], path = '$') {
  if (!node || typeof node !== 'object') return hits
  if (Array.isArray(node)) {
    node.forEach((item, idx) => findStandaloneOrganizations(item, hits, `${path}[${idx}]`))
    return hits
  }
  const type = node['@type']
  const isOrg =
    type === 'Organization' ||
    (Array.isArray(type) && type.includes('Organization'))
  if (isOrg) hits.push(path)
  for (const [k, v] of Object.entries(node)) {
    findStandaloneOrganizations(v, hits, `${path}.${k}`)
  }
  return hits
}

export function validateSeoBuild(distDir = join(ROOT, 'dist')) {
  const errors = []
  const titles = new Set()
  const descriptions = new Set()
  const canonicals = new Set()

  const targets = [
    { file: 'index.html', expectedCanonical: `${ORIGIN}/`, label: '/' },
    ...SEO_ROUTES.map((r) => ({
      file: `${r.slug}.html`,
      expectedCanonical: `${ORIGIN}/${r.slug}`,
      label: `/${r.slug}`,
    })),
  ]

  const report = []

  for (const target of targets) {
    const abs = join(distDir, target.file)
    if (!existsSync(abs)) {
      errors.push(`[${target.label}] Missing built HTML file: ${abs}`)
      continue
    }
    const html = readFileSync(abs, 'utf8')

    // 1. Title, description, canonical
    const titleMatch = html.match(/<title>([^<]+)<\/title>/i)
    const descMatch = html.match(/<meta\s+name="description"\s+content="([^"]+)"/i)
    const canonMatch = html.match(/<link\s+rel="canonical"\s+href="([^"]+)"/i)

    const title = titleMatch?.[1]?.trim() ?? ''
    const desc = descMatch?.[1]?.trim() ?? ''
    const canon = canonMatch?.[1]?.trim() ?? ''

    if (!title) errors.push(`[${target.label}] Missing <title>`)
    else if (titles.has(title)) errors.push(`[${target.label}] Duplicate <title>: ${title}`)
    else titles.add(title)

    if (!desc) errors.push(`[${target.label}] Missing <meta name="description">`)
    else if (descriptions.has(desc)) errors.push(`[${target.label}] Duplicate meta description`)
    else descriptions.add(desc)

    if (canon !== target.expectedCanonical) {
      errors.push(`[${target.label}] Canonical mismatch: got "${canon}", expected "${target.expectedCanonical}"`)
    } else if (canonicals.has(canon)) {
      errors.push(`[${target.label}] Duplicate canonical: ${canon}`)
    } else {
      canonicals.add(canon)
    }

    // 2. Strict CSP check
    const cspMatch = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i)
    if (!cspMatch) {
      errors.push(`[${target.label}] Missing Content-Security-Policy meta tag`)
    } else {
      const csp = cspMatch[1]
      if (!csp.includes("default-src 'self'")) {
        errors.push(`[${target.label}] CSP missing default-src 'self'`)
      }
      if (!csp.includes("connect-src 'self' blob: data:")) {
        errors.push(`[${target.label}] CSP missing strict connect-src 'self' blob: data:`)
      }
    }

    // 3. Zero external runtime resource fetches (scripts, stylesheets, images)
    const extResourceRe = /<(?:script|img|iframe|video|audio|source)\b[^>]*\bsrc=["']https?:\/\//i
    const extStylesheetRe = /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']https?:\/\//i
    if (extResourceRe.test(html) || extStylesheetRe.test(html)) {
      errors.push(`[${target.label}] External runtime resource reference detected`)
    }

    // 4. JSON-LD extraction, XSS escape check, and unified entity graph checks
    const ldMatches = [...html.matchAll(/<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/gi)]
    if (ldMatches.length !== 1) {
      errors.push(`[${target.label}] Expected exactly 1 JSON-LD script block, found ${ldMatches.length}`)
      continue
    }

    const rawJsonLd = ldMatches[0][1]
    if (rawJsonLd.includes('<')) {
      errors.push(`[${target.label}] Unescaped '<' found inside JSON-LD script block (must be \\u003c)`)
    }

    let parsed
    try {
      parsed = JSON.parse(rawJsonLd)
    } catch (err) {
      errors.push(`[${target.label}] Invalid JSON-LD syntax: ${err instanceof Error ? err.message : String(err)}`)
      continue
    }

    const orgNodes = findStandaloneOrganizations(parsed)
    if (orgNodes.length > 0) {
      errors.push(`[${target.label}] Standalone Organization node(s) forbidden: ${orgNodes.join(', ')}`)
    }

    const graph = Array.isArray(parsed['@graph']) ? parsed['@graph'] : []
    const software = graph.find((n) => n['@type'] === 'SoftwareApplication')
    const breadcrumb = graph.find((n) => n['@type'] === 'BreadcrumbList')
    const faq = graph.find((n) => n['@type'] === 'FAQPage')

    if (!software) {
      errors.push(`[${target.label}] Missing SoftwareApplication node in @graph`)
    } else {
      if (software.publisher?.['@id'] !== ORG_ID) {
        errors.push(`[${target.label}] SoftwareApplication.publisher.@id must be "${ORG_ID}"`)
      }
      if (software.installUrl !== EDGE_ADDON_URL) {
        errors.push(`[${target.label}] SoftwareApplication.installUrl mismatch`)
      }
      for (const alt of SOFTWARE_ALTERNATE_NAMES) {
        if (!Array.isArray(software.alternateName) || !software.alternateName.includes(alt)) {
          errors.push(`[${target.label}] SoftwareApplication.alternateName missing "${alt}"`)
        }
      }
      for (const same of SOFTWARE_SAME_AS) {
        if (!Array.isArray(software.sameAs) || !software.sameAs.includes(same)) {
          errors.push(`[${target.label}] SoftwareApplication.sameAs missing "${same}"`)
        }
      }
    }

    if (!breadcrumb || !Array.isArray(breadcrumb.itemListElement) || breadcrumb.itemListElement.length < 2) {
      errors.push(`[${target.label}] Missing or incomplete BreadcrumbList node`)
    }

    if (!faq || !Array.isArray(faq.mainEntity) || faq.mainEntity.length < 3) {
      errors.push(`[${target.label}] Missing or incomplete FAQPage node`)
    }

    report.push({
      route: target.label,
      canonical: canon,
      graphTypes: graph.map((n) => n['@type']),
      orgNodes: orgNodes.length,
      faqCount: faq?.mainEntity?.length ?? 0,
    })
  }

  // 5. Validate sitemap.xml
  const sitemapPath = join(distDir, 'sitemap.xml')
  if (!existsSync(sitemapPath)) {
    errors.push('Missing dist/sitemap.xml')
  } else {
    const sitemap = readFileSync(sitemapPath, 'utf8')
    const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim())
    const lastmods = [...sitemap.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].map((m) => m[1].trim())
    if (locs.length !== 7) {
      errors.push(`Expected 7 URLs in sitemap.xml, found ${locs.length}`)
    }
    for (const target of targets) {
      if (!locs.includes(target.expectedCanonical)) {
        errors.push(`sitemap.xml missing canonical URL: ${target.expectedCanonical}`)
      }
    }
    if (lastmods.length !== 7 || lastmods.some((d) => d !== EXPECTED_LASTMOD)) {
      errors.push(`sitemap.xml lastmod entries must all equal ${EXPECTED_LASTMOD}`)
    }
  }

  // 6. Validate IndexNow key file
  const indexNowPath = join(distDir, `${INDEXNOW_KEY}.txt`)
  if (!existsSync(indexNowPath)) {
    errors.push(`Missing IndexNow key file: dist/${INDEXNOW_KEY}.txt`)
  } else if (readFileSync(indexNowPath, 'utf8').trim() !== INDEXNOW_KEY) {
    errors.push(`IndexNow key file content mismatch in dist/${INDEXNOW_KEY}.txt`)
  }

  return { ok: errors.length === 0, errors, report }
}

const isCliEntry = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url
if (isCliEntry) {
  const result = validateSeoBuild()
  console.log('ForgeStudio SEO, JSON-LD & CSP Validation (7/7 Routes):\n')
  for (const row of result.report) {
    console.log(
      `  PASS  ${row.route.padEnd(28)} types=[${row.graphTypes.join(', ')}]  orgNodes=${row.orgNodes}  faqs=${row.faqCount}`,
    )
  }
  console.log('')
  if (!result.ok) {
    for (const err of result.errors) console.error(`FAIL: ${err}`)
    process.exit(1)
  }
  console.log('All 7 routes, sitemap.xml (7 URLs, lastmod 2026-12-18), IndexNow key, JSON-LD entity graph, and CSP checks passed.')
}
