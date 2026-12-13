#!/usr/bin/env node
/**
 * ForgeStudio — WCAG 2.2 AA contrast validator.
 * Parses the real CSS token file (src/design-system/main.css) and verifies
 * every required foreground/background pair. Exits 1 on any failure.
 *
 * Usage: node scripts/contrast-check.js
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const css = readFileSync(join(root, 'src/design-system/main.css'), 'utf8')

function parseVars(block) {
  const vars = {}
  const re = /--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g
  let m
  while ((m = re.exec(block))) vars[m[1]] = m[2].toLowerCase()
  return vars
}

const rootMatch = css.match(/:root\s*\{([\s\S]*?)\}/)
const darkMatch = css.match(/\.dark\s*\{([\s\S]*?)\}/)
if (!rootMatch || !darkMatch) {
  console.error('FAIL: could not locate :root or .dark token blocks in main.css')
  process.exit(1)
}
const light = parseVars(rootMatch[1])
const dark = parseVars(darkMatch[1])

function srgbToLinear(c) {
  c /= 255
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}
function luminance(hex) {
  const r = parseInt(hex.slice(1, 3), 16)
  const g = parseInt(hex.slice(3, 5), 16)
  const b = parseInt(hex.slice(5, 7), 16)
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b)
}
function contrast(a, b) {
  const l1 = luminance(a)
  const l2 = luminance(b)
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1]
  return (hi + 0.05) / (lo + 0.05)
}

/** [fgVar, bgVar, minRatio, purpose] */
const requiredPairs = [
  ['foreground', 'background', 4.5, 'body text on page'],
  ['foreground', 'surface', 4.5, 'text on surface cards'],
  ['foreground', 'surface-muted', 4.5, 'text on muted surface'],
  ['foreground', 'surface-hover', 4.5, 'text on hovered surface'],
  ['muted-foreground', 'background', 4.5, 'secondary text on page'],
  ['muted-foreground', 'surface', 4.5, 'secondary text on cards'],
  ['muted-foreground', 'surface-muted', 4.5, 'secondary text on muted surface'],
  ['muted-foreground', 'surface-hover', 4.5, 'secondary text on hover surface'],
  ['primary-foreground', 'primary', 4.5, 'primary button label'],
  ['primary-foreground', 'primary-hover', 4.5, 'primary button label (hover)'],
  ['secondary-foreground', 'secondary-strong', 4.5, 'secondary button label'],
  ['accent-foreground', 'accent-strong', 4.5, 'accent button label'],
  ['accent-foreground', 'accent-hover', 4.5, 'accent button label (hover)'],
  ['danger', 'background', 4.5, 'danger text on page'],
  ['danger', 'danger-muted-bg', 4.5, 'danger text on danger surface'],
  ['danger-foreground', 'danger', 4.5, 'danger button label'],
  ['warning', 'background', 4.5, 'warning text on page'],
  ['warning', 'warning-muted-bg', 4.5, 'warning text on warning surface'],
  ['success', 'background', 4.5, 'success text on page'],
  ['success', 'success-muted-bg', 4.5, 'success text on success surface'],
  ['info', 'background', 4.5, 'info text on page'],
  ['accent-strong', 'background', 4.5, 'accent link text on page'],
  ['accent-strong', 'surface', 4.5, 'accent link text on card'],
  ['muted-foreground', 'background', 4.5, 'badge text (badge bg = surface, close enough to page)'],
  ['focus-ring', 'background', 3.0, 'focus indicator vs page (non-text 3:1)'],
  ['focus-ring', 'surface', 3.0, 'focus indicator vs card (non-text 3:1)'],
  ['border-strong', 'background', 3.0, 'input border vs page (non-text 3:1)'],
  ['border-strong', 'surface', 3.0, 'input/control border vs card (non-text 3:1)'],
  ['timeline-clip-text', 'timeline-clip', 4.5, 'timeline clip label'],
  ['overlay-clip-text', 'overlay-clip', 4.5, 'overlay clip label'],
  ['audio-clip-text', 'audio-clip', 4.5, 'audio clip label'],
  ['topbar-fg', 'topbar-bg', 4.5, 'topbar & rail text on Deep Forest anchor'],
  ['topbar-muted', 'topbar-bg', 4.5, 'topbar & rail muted label on Deep Forest anchor'],
  ['heading', 'background', 4.5, 'heading ink on canvas'],
  ['heading', 'surface', 4.5, 'heading ink on card'],
  ['accent-ink', 'accent-soft', 4.5, 'accent pill text on soft accent'],
  ['sage', 'sage-soft', 4.5, 'sage label on soft sage'],
]

let failures = 0
let checks = 0
for (const [theme, tokens] of [
  ['light', light],
  ['dark', dark],
]) {
  for (const [fg, bg, min, purpose] of requiredPairs) {
    checks++
    const fgHex = tokens[fg]
    const bgHex = tokens[bg]
    if (!fgHex || !bgHex) {
      console.error(`FAIL [${theme}] ${fg} on ${bg} (${purpose}): token missing (fg=${fgHex} bg=${bgHex})`)
      failures++
      continue
    }
    const ratio = contrast(fgHex, bgHex)
    const pass = ratio >= min
    if (!pass) failures++
    const mark = pass ? 'PASS' : 'FAIL'
    console.log(`${mark} [${theme}] ${fg} on ${bg} = ${ratio.toFixed(2)} (need ${min}) — ${purpose}`)
  }
}

console.log(`\n${checks} pairs checked, ${failures} failures`)
if (failures > 0) {
  console.error('CONTRAST CHECK FAILED — fix tokens before release.')
  process.exit(1)
}
console.log('Contrast check passed: all required pairs meet WCAG 2.2 AA.')
