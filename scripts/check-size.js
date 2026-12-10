#!/usr/bin/env node
/**
 * ForgeStudio — build size budget gate.
 * Fails when the production bundle (dist/) exceeds the honest budget:
 * the app ships no media codecs itself, but mediabunny (vendor-media) is
 * large and counted separately from the app core.
 *
 * Usage: node scripts/check-size.js  (run after `npm run build`)
 */
import { readdirSync, statSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const dist = join(root, 'dist')

if (!existsSync(dist)) {
  console.error('FAIL: dist/ not found. Run `npm run build` first.')
  process.exit(1)
}

/** Budgets in bytes (raw, not gzip). */
const BUDGET = {
  'app core (index-*.js + css + html)': 400 * 1024,
  'vendor-react': 350 * 1024,
  'vendor-ui (radix + lucide)': 250 * 1024,
  'vendor-media (mediabunny)': 800 * 1024,
  'vendor-misc': 200 * 1024,
  'workers': 40 * 1024,
  'total assets': 1500 * 1024,
}

const files = readdirSync(join(dist, 'assets')).map((f) => {
  const p = join(dist, 'assets', f)
  return { name: f, size: statSync(p).size }
})

const groups = {
  'app core (index-*.js + css + html)': files.filter((f) => /^index-|^rolldown-runtime/.test(f.name)).reduce((a, f) => a + f.size, 0) + statSync(join(dist, 'index.html')).size,
  'vendor-react': files.filter((f) => f.name.startsWith('vendor-react')).reduce((a, f) => a + f.size, 0),
  'vendor-ui (radix + lucide)': files.filter((f) => f.name.startsWith('vendor-ui')).reduce((a, f) => a + f.size, 0),
  'vendor-media (mediabunny)': files.filter((f) => f.name.startsWith('vendor-media')).reduce((a, f) => a + f.size, 0),
  'vendor-misc': files.filter((f) => f.name.startsWith('vendor-misc')).reduce((a, f) => a + f.size, 0),
  'workers': files.filter((f) => f.name.includes('worker')).reduce((a, f) => a + f.size, 0),
}
groups['total assets'] = files.reduce((a, f) => a + f.size, 0)

let failed = false
console.log('Build size budget check (raw bytes):\n')
for (const [group, size] of Object.entries(groups)) {
  const budget = BUDGET[group]
  const kb = (size / 1024).toFixed(1)
  const ok = size <= budget
  if (!ok) failed = true
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${group}: ${kb} KB / ${(budget / 1024).toFixed(0)} KB budget`)
}
console.log('')
if (failed) {
  console.error('Size budget exceeded — reduce the offending chunk or adjust the budget with justification.')
  process.exit(1)
}
console.log('All size budgets pass.')
