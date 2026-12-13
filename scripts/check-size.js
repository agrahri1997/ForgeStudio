#!/usr/bin/env node
/**
 * ForgeStudio — 3-Tier Build Size Budget Gate (`v1.3.2` / ADR-010).
 *
 * Enforces raw-byte budgets independently (while reporting gzip sizes) with
 * zero double-counting and explicit detection of missing or leaked chunks:
 *   Tier 1  Initial Home App Critical Path (Home JS + CSS + HTML): <= 450 KB raw
 *   Tier 1b Full Static Home Boot Graph (incl. vendor-react/ui/misc, 0 vendor-media): <= 680 KB raw
 *   Tier 2  Lazy Media Chunk (vendor-media-*.js): <= 800 KB raw (must exist & stay off Home)
 *   Tier 3  Total Production dist/ JS+CSS+HTML Assets: <= 2500 KB raw
 *
 * Usage: node scripts/check-size.js  (run after `npm run build`)
 */
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'
import { gzipSync } from 'node:zlib'

export const TIER_BUDGETS = {
  tier1HomeAppRaw: 450 * 1024,
  tier1FullHomeWithVendorRaw: 680 * 1024, // 619.18 KB baseline + <10% headroom
  tier2LazyMediaRaw: 800 * 1024,
  tier3TotalDistRaw: 2500 * 1024,
}

function readStaticImports(filePath) {
  const txt = readFileSync(filePath, 'utf8')
  // Match static ESM `from "./..."` and bare side-effect `import "./..."`, never dynamic `import("./...")`
  const re = /(?:from|import)\s*["']\.\/([^"']+\.js)["']/g
  const out = new Set()
  for (const m of txt.matchAll(re)) out.add(m[1])
  return [...out]
}

export function evaluateDistBudgets(distDir, budgets = TIER_BUDGETS) {
  if (!existsSync(distDir) || !existsSync(join(distDir, 'assets')) || !existsSync(join(distDir, 'index.html'))) {
    return {
      ok: false,
      errors: [`dist/ layout missing (expected index.html and assets/ in ${distDir})`],
      tiers: [],
      graph: [],
    }
  }

  const assetsDir = join(distDir, 'assets')
  const assetNames = readdirSync(assetsDir)
  const assetSet = new Set(assetNames)
  const indexJs = assetNames.find((f) => /^index-.*\.js$/.test(f))
  const indexCssFiles = assetNames.filter((f) => /^index-.*\.css$/.test(f))
  const mediaChunks = assetNames.filter((f) => /^vendor-media-.*\.js$/.test(f))

  const errors = []
  if (!indexJs) errors.push('Missing entry Home chunk matching index-*.js in dist/assets/.')
  if (mediaChunks.length === 0) errors.push('Missing expected lazy media chunk matching vendor-media-*.js in dist/assets/.')

  // BFS static module imports starting at entry JS (Set prevents double-counting)
  const staticHomeJs = new Set()
  const queue = indexJs ? [indexJs] : []
  while (queue.length > 0) {
    const f = queue.shift()
    if (!f || staticHomeJs.has(f) || !assetSet.has(f)) continue
    staticHomeJs.add(f)
    for (const imp of readStaticImports(join(assetsDir, f))) queue.push(imp)
  }

  const leakedMedia = [...staticHomeJs].filter((f) => f.startsWith('vendor-media-'))
  if (leakedMedia.length > 0) {
    errors.push(`Critical-path isolation breach: Home statically imports lazy media chunk (${leakedMedia.join(', ')}).`)
  }

  const fileStat = (absPath) => {
    const buf = readFileSync(absPath)
    return { raw: buf.length, gz: gzipSync(buf).length }
  }

  let homeAppRaw = 0
  let homeAppGz = 0
  let homeFullRaw = 0
  let homeFullGz = 0
  const graph = []

  const htmlStats = fileStat(join(distDir, 'index.html'))
  homeAppRaw += htmlStats.raw
  homeAppGz += htmlStats.gz
  homeFullRaw += htmlStats.raw
  homeFullGz += htmlStats.gz
  graph.push({ name: 'index.html', raw: htmlStats.raw, gz: htmlStats.gz })

  for (const css of indexCssFiles) {
    const st = fileStat(join(assetsDir, css))
    homeAppRaw += st.raw
    homeAppGz += st.gz
    homeFullRaw += st.raw
    homeFullGz += st.gz
    graph.push({ name: css, raw: st.raw, gz: st.gz })
  }

  for (const js of staticHomeJs) {
    const st = fileStat(join(assetsDir, js))
    const isSharedVendor = /^vendor-(react|ui|misc)-/.test(js)
    if (!isSharedVendor) {
      homeAppRaw += st.raw
      homeAppGz += st.gz
    }
    homeFullRaw += st.raw
    homeFullGz += st.gz
    graph.push({ name: js, raw: st.raw, gz: st.gz, vendor: isSharedVendor })
  }

  let lazyMediaRaw = 0
  let lazyMediaGz = 0
  for (const mc of mediaChunks) {
    const st = fileStat(join(assetsDir, mc))
    lazyMediaRaw += st.raw
    lazyMediaGz += st.gz
  }

  let totalRaw = htmlStats.raw
  let totalGz = htmlStats.gz
  for (const name of assetNames) {
    const abs = join(assetsDir, name)
    if (!statSync(abs).isFile()) continue
    const st = fileStat(abs)
    totalRaw += st.raw
    totalGz += st.gz
  }

  const tiers = [
    {
      id: 'tier1-app',
      label: 'Tier 1: Initial Home Critical Path (Home App JS + CSS + HTML)',
      raw: homeAppRaw,
      gz: homeAppGz,
      limit: budgets.tier1HomeAppRaw,
    },
    {
      id: 'tier1-full',
      label: 'Tier 1b: Full Static Home Boot Graph (incl. vendor-react/ui/misc, 0 mediabunny)',
      raw: homeFullRaw,
      gz: homeFullGz,
      limit: budgets.tier1FullHomeWithVendorRaw,
    },
    {
      id: 'tier2-media',
      label: 'Tier 2: Lazy Media Chunk (vendor-media-*.js)',
      raw: lazyMediaRaw,
      gz: lazyMediaGz,
      limit: budgets.tier2LazyMediaRaw,
    },
    {
      id: 'tier3-total',
      label: 'Tier 3: Total Production dist/ Assets (JS + CSS + HTML)',
      raw: totalRaw,
      gz: totalGz,
      limit: budgets.tier3TotalDistRaw,
    },
  ].map((t) => ({
    ...t,
    pass: t.raw <= t.limit && (t.id !== 'tier2-media' || mediaChunks.length > 0) && (t.id !== 'tier1-full' || leakedMedia.length === 0),
    excess: Math.max(0, t.raw - t.limit),
  }))

  for (const t of tiers) {
    if (t.raw > t.limit) {
      errors.push(
        `${t.label} exceeded: ${(t.raw / 1024).toFixed(1)} KB actual > ${(t.limit / 1024).toFixed(1)} KB limit (+${(t.excess / 1024).toFixed(1)} KB excess)`,
      )
    }
  }

  return {
    ok: errors.length === 0 && tiers.every((t) => t.pass),
    errors,
    tiers,
    graph,
  }
}

const isCliEntry = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url

if (isCliEntry) {
  const root = dirname(dirname(fileURLToPath(import.meta.url)))
  const distDir = join(root, 'dist')
  const result = evaluateDistBudgets(distDir)

  console.log('3-Tier Build Size Budget Gate (raw KB + gzip KB):\n')
  for (const t of result.tiers) {
    const status = t.pass ? 'PASS' : 'FAIL'
    const actualKb = (t.raw / 1024).toFixed(1)
    const gzKb = (t.gz / 1024).toFixed(1)
    const limitKb = (t.limit / 1024).toFixed(0)
    const extra = t.excess > 0 ? ` (+${(t.excess / 1024).toFixed(1)} KB excess)` : ''
    console.log(`  ${status}  ${t.label}: ${actualKb} KB raw (${gzKb} KB gz) / ${limitKb} KB budget${extra}`)
  }
  console.log('')

  if (!result.ok) {
    for (const err of result.errors) console.error(`FAIL: ${err}`)
    process.exit(1)
  }
  console.log('All 3-tier build size budgets pass.')
}
