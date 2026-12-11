#!/usr/bin/env node
/**
 * ForgeStudio — icon generator (pure Node, no image libraries).
 * Renders the ForgeStudio mark + "F" into PNG favicons and an SVG source
 * using a minimal rasterizer (deterministic, brand colors).
 *
 * Usage: node scripts/generate-icons.js
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import { deflateSync } from 'node:zlib'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const extensionFlag = process.argv.indexOf('--extension')
const extension = extensionFlag !== -1
const output = extension ? process.argv[extensionFlag + 1] : undefined
const outDir = output && !output.startsWith('--') ? resolve(output) : join(root, 'public', 'icons')
const pwaOnly = process.argv.includes('--pwa')
if (!process.argv.includes('--force-procedural') && !pwaOnly && !extension) {
  console.log('Custom ForgeStudio brand icons are checked into public/icons/. Pass --pwa for PWA icons, --extension [directory] for extension icons, or --force-procedural to regenerate the web icons.')
  process.exit(0)
}
mkdirSync(outDir, { recursive: true })

/* ------------------------------ PNG encoding ------------------------------ */

function crc32(buf) {
  let table = crc32.table
  if (!table) {
    table = crc32.table = new Int32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      table[n] = c
    }
  }
  let crc = -1
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff]
  return (crc ^ -1) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

function encodePng(size, pixels) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const stride = size * 4
  const raw = Buffer.alloc((stride + 1) * size)
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0
    pixels.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }
  return Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}

/* ------------------------------- The mark --------------------------------- */
/**
 * The ForgeStudio mark (1.0.1): a film-strip frame with a lens dot — a
 * media-oriented identity (replacing the 1.0.0 hammer). Shapes are analytic
 * (inside() predicates), rendered identically at every size with 2x
 * supersampling, recognizable at 16px.
 */

const FOREST = [0x14, 0x28, 0x1d]
const CREAM = [0xfa, 0xf7, 0xf1]
const TERRACOTTA = [0xd9, 0x4a, 0x21]

function roundedSquare(x, y, r) {
  const cx = Math.abs(x - 0.5)
  const cy = Math.abs(y - 0.5)
  const R = 0.5 - r
  if (cx <= R || cy <= R) return cx <= 0.5 - 0.0001 && cy <= 0.5 - 0.0001
  const dx = cx - R
  const dy = cy - R
  return dx * dx + dy * dy <= r * r
}

function inSquare(x, y) {
  return roundedSquare(x, y, 0.16)
}

/** Film-strip body: cream rounded band with two sprocket rows (forest cutouts). */
function inFilmBody(x, y) {
  return x >= 0.20 && x <= 0.80 && y >= 0.26 && y <= 0.74
}

function inSprocket(x, y) {
  const rowTop = y >= 0.34 && y <= 0.42
  const rowBottom = y >= 0.58 && y <= 0.66
  if (!rowTop && !rowBottom) return false
  const centers = [0.32, 0.5, 0.68]
  for (const c of centers) {
    if (Math.abs(x - c) <= 0.055) return true
  }
  return false
}

/** Lens dot: terracotta circle in the frame gap (the media/lens accent). */
function inLens(x, y) {
  const dx = x - 0.5
  const dy = y - 0.5
  return dx * dx + dy * dy <= 0.0049
}

function renderIcon(size, { maskable = false } = {}) {
  const pixels = Buffer.alloc(size * size * 4)
  const SS = 2
  const scale = maskable ? 0.68 : 1.0
  const offset = (1 - scale) / 2
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let fr = 0
      let fg = 0
      let fb = 0
      let count = 0
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const u = (x + (sx + 0.5) / SS) / size
          const v = (y + (sy + 0.5) / SS) / size
          const mu = (u - offset) / scale
          const mv = (v - offset) / scale
          let color = maskable ? [...FOREST, 255] : [0, 0, 0, 0]
          if (maskable || inSquare(u, v)) {
            if (mu >= 0 && mu <= 1 && mv >= 0 && mv <= 1 && inFilmBody(mu, mv)) {
              color = inSprocket(mu, mv) ? [...FOREST, 255] : inLens(mu, mv) ? [...TERRACOTTA, 255] : [...CREAM, 255]
            } else {
              color = [...FOREST, 255]
            }
          }
          fr += color[0]
          fg += color[1]
          fb += color[2]
          count++
        }
      }
      const i = (y * size + x) * 4
      const a = maskable || inSquare((x + 0.5) / size, (y + 0.5) / size) ? 255 : 0
      pixels[i] = Math.round(fr / count)
      pixels[i + 1] = Math.round(fg / count)
      pixels[i + 2] = Math.round(fb / count)
      pixels[i + 3] = a
    }
  }
  return encodePng(size, pixels)
}

/* --------------------------------- SVG ------------------------------------ */

const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="ForgeStudio">
  <rect x="2" y="2" width="60" height="60" rx="10" fill="#2E3A2F"/>
  <rect x="12.8" y="16.6" width="38.4" height="30.7" rx="2.5" fill="#F8F6EE"/>
  <rect x="15.7" y="21.8" width="7" height="5.1" fill="#2E3A2F"/>
  <rect x="28.5" y="21.8" width="7" height="5.1" fill="#2E3A2F"/>
  <rect x="41.3" y="21.8" width="7" height="5.1" fill="#2E3A2F"/>
  <rect x="15.7" y="37.1" width="7" height="5.1" fill="#2E3A2F"/>
  <rect x="28.5" y="37.1" width="7" height="5.1" fill="#2E3A2F"/>
  <rect x="41.3" y="37.1" width="7" height="5.1" fill="#2E3A2F"/>
  <circle cx="32" cy="32" r="5.6" fill="#C96F4F"/>
</svg>`

/* -------------------------------- Write ----------------------------------- */

const manifest = {
  name: 'ForgeStudio',
  short_name: 'ForgeStudio',
  description: 'The local-first creative workspace for developers, businesses and creators. Runs in your browser — no account, no uploads. By ForgeGrow AI.',
  start_url: '/',
  display: 'standalone',
  background_color: '#F8F6EE',
  theme_color: '#2E3A2F',
  icons: [
    { src: '/icons/favicon-32.png', sizes: '32x32', type: 'image/png' },
    { src: '/icons/favicon-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/icons/apple-touch-180.png', sizes: '180x180', type: 'image/png' },
  ],
}

if (extension) {
  for (const size of [16, 48, 128]) {
    writeFileSync(join(outDir, `extension-${size}.png`), renderIcon(size))
  }
  console.log('Chrome extension icons generated')
  process.exit(0)
}

writeFileSync(join(outDir, 'icon-192.png'), renderIcon(192))
writeFileSync(join(outDir, 'icon-512.png'), renderIcon(512))
writeFileSync(join(outDir, 'icon-maskable-192.png'), renderIcon(192, { maskable: true }))
writeFileSync(join(outDir, 'icon-maskable-512.png'), renderIcon(512, { maskable: true }))
if (!pwaOnly) {
  writeFileSync(join(outDir, 'favicon.svg'), svg)
  writeFileSync(join(outDir, 'favicon-32.png'), renderIcon(32))
  writeFileSync(join(outDir, 'favicon-192.png'), renderIcon(192))
  writeFileSync(join(outDir, 'apple-touch-180.png'), renderIcon(180))
  writeFileSync(join(root, 'public', 'manifest.webmanifest'), JSON.stringify(manifest, null, 2))
}
console.log('PWA icons written to public/icons')
