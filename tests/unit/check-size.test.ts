// @vitest-environment node
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
// @ts-expect-error ESM CLI script without .d.ts
import * as sizeGate from '../../scripts/check-size.js'

interface TierSummary {
  id: string
  label: string
  raw: number
  gz: number
  limit: number
  pass: boolean
  excess: number
}

interface SizeEvalResult {
  ok: boolean
  errors: string[]
  tiers: TierSummary[]
}

const TIER_BUDGETS = sizeGate.TIER_BUDGETS as {
  tier1HomeAppRaw: number
  tier1FullHomeWithVendorRaw: number
  tier2LazyMediaRaw: number
  tier3TotalDistRaw: number
}
const evaluateDistBudgets = sizeGate.evaluateDistBudgets as (
  distDir: string,
  budgets?: typeof TIER_BUDGETS,
) => SizeEvalResult

const tempDirs: string[] = []

function makeTempDist(opts: {
  indexJs?: string
  indexBytes?: number
  cssBytes?: number
  htmlBytes?: number
  mediaBytes?: number | null
  sharedVendorBytes?: number
  extraAssetBytes?: number
}): string {
  const dir = mkdtempSync(join(tmpdir(), 'fs-size-test-'))
  tempDirs.push(dir)
  mkdirSync(join(dir, 'assets'), { recursive: true })

  writeFileSync(join(dir, 'index.html'), 'x'.repeat(opts.htmlBytes ?? 4096))
  writeFileSync(join(dir, 'assets', 'index-ABC123.css'), 'c'.repeat(opts.cssBytes ?? 20 * 1024))
  writeFileSync(join(dir, 'assets', 'vendor-react-XYZ.js'), 'r'.repeat(opts.sharedVendorBytes ?? 120 * 1024))

  if (opts.mediaBytes !== null) {
    writeFileSync(join(dir, 'assets', 'vendor-media-MED1.js'), 'm'.repeat(opts.mediaBytes ?? 400 * 1024))
  }

  const entryPrefix =
    opts.indexJs ?? 'import "./vendor-react-XYZ.js";import "./vendor-react-XYZ.js";'
  const pad = Math.max(0, (opts.indexBytes ?? 40 * 1024) - entryPrefix.length)
  writeFileSync(join(dir, 'assets', 'index-MAIN1.js'), entryPrefix + 'a'.repeat(pad))

  if (opts.extraAssetBytes) {
    writeFileSync(join(dir, 'assets', 'VideoStudio-BIG1.js'), 'v'.repeat(opts.extraAssetBytes))
  }
  return dir
}

describe('3-tier check-size bundle gate (M1-003)', () => {
  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true })
    }
  })

  it('passes valid hashed dist layout without double counting repeated imports', () => {
    const dir = makeTempDist({})
    const res = evaluateDistBudgets(dir)
    expect(res.ok).toBe(true)
    expect(res.errors).toEqual([])
    const t1 = res.tiers.find((t) => t.id === 'tier1-app')!
    const t1Full = res.tiers.find((t) => t.id === 'tier1-full')!
    // Repeated import of vendor-react-XYZ.js must only be counted once.
    expect(t1Full.raw - t1.raw).toBe(120 * 1024)
  })

  it('fails loudly if Tier 1 exceeds 450 KB or leaks vendor-media onto Home', () => {
    const dirOver = makeTempDist({ indexBytes: 440 * 1024, cssBytes: 25 * 1024 })
    const resOver = evaluateDistBudgets(dirOver)
    expect(resOver.ok).toBe(false)
    expect(resOver.errors.some((e) => e.includes('Tier 1') && e.includes('excess'))).toBe(true)

    const dirLeak = makeTempDist({
      indexJs: 'import "./vendor-react-XYZ.js";import "./vendor-media-MED1.js";',
    })
    const resLeak = evaluateDistBudgets(dirLeak)
    expect(resLeak.ok).toBe(false)
    expect(resLeak.errors.some((e) => e.includes('Critical-path isolation breach'))).toBe(true)
  })

  it('fails cleanly when lazy vendor-media chunk is missing or exceeds 800 KB', () => {
    const dirMissing = makeTempDist({ mediaBytes: null })
    const resMissing = evaluateDistBudgets(dirMissing)
    expect(resMissing.ok).toBe(false)
    expect(resMissing.errors.some((e) => e.includes('Missing expected lazy media chunk'))).toBe(true)

    const dirHugeMedia = makeTempDist({ mediaBytes: TIER_BUDGETS.tier2LazyMediaRaw + 5120 })
    const resHuge = evaluateDistBudgets(dirHugeMedia)
    expect(resHuge.ok).toBe(false)
    expect(resHuge.errors.some((e) => e.includes('Tier 2') && e.includes('excess'))).toBe(true)
  })

  it('fails cleanly when Tier 3 total dist assets exceed 2500 KB', () => {
    const dirHugeTotal = makeTempDist({ extraAssetBytes: 2100 * 1024 })
    const resTotal = evaluateDistBudgets(dirHugeTotal)
    expect(resTotal.ok).toBe(false)
    expect(resTotal.errors.some((e) => e.includes('Tier 3') && e.includes('excess'))).toBe(true)
  })
})
