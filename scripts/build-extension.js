#!/usr/bin/env node
/**
 * ForgeStudio Companion — Decoupled Manifest V3 Chrome Extension Build.
 * Outputs:
 *   - dist-extension/ (unpacked extension ready for Chrome Load Unpacked / Playwright)
 *   - ForgeStudio-Chrome-Extension-<version>.zip (Chrome Web Store package, real DEFLATE via fflate)
 * Adds 0 KB to the web app production `dist/` bundle.
 */
import { build } from 'vite'
import { zipSync } from 'fflate'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const extSrc = join(root, 'extensions', 'chrome')
const outDir = join(root, 'dist-extension')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

rmSync(outDir, { recursive: true, force: true })
mkdirSync(join(outDir, 'icons'), { recursive: true })

async function bundleEntry(entryFile, outFile) {
  await build({
    configFile: false,
    root,
    publicDir: false,
    logLevel: 'silent',
    resolve: { alias: { '@': join(root, 'src') } },
    build: {
      outDir,
      emptyOutDir: false,
      sourcemap: false,
      minify: true,
      lib: {
        entry: entryFile,
        formats: ['es'],
        fileName: () => outFile,
      },
      rollupOptions: {
        output: { codeSplitting: false },
      },
    },
  })
}

await bundleEntry(join(extSrc, 'background.ts'), 'background.js')
await bundleEntry(join(extSrc, 'popup.ts'), 'popup.js')

for (const asset of ['manifest.json', 'popup.html', 'popup.css']) {
  copyFileSync(join(extSrc, asset), join(outDir, asset))
}

const extIconDir = join(extSrc, 'icons')
const iconFiles = ['icon-16.png', 'icon-32.png', 'icon-48.png', 'icon-128.png']
for (const icon of iconFiles) {
  const src = join(extIconDir, icon)
  if (!existsSync(src)) throw new Error(`Missing required extension icon: ${src}`)
  copyFileSync(src, join(outDir, 'icons', icon))
}

// Package store-ready ZIP cleanly with real DEFLATE
function collectFiles(dir, prefix = '') {
  const entries = {}
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, name.name)
    const rel = prefix ? `${prefix}/${name.name}` : name.name
    if (name.isDirectory()) {
      Object.assign(entries, collectFiles(abs, rel))
    } else if (name.isFile()) {
      entries[rel] = new Uint8Array(readFileSync(abs))
    }
  }
  return entries
}

const filesMap = collectFiles(outDir)
const zipped = zipSync(filesMap, { level: 9 })
const zipName = `ForgeStudio-Chrome-Extension-${pkg.version}.zip`
const zipPath = join(root, zipName)
writeFileSync(zipPath, zipped)
const sha = createHash('sha256').update(zipped).digest('hex')

console.log(`Built unpacked extension -> ${outDir}`)
console.log(`Packaged ${Object.keys(filesMap).length} files -> ${zipName} (${(zipped.byteLength / 1024).toFixed(1)} KB, sha256=${sha.slice(0, 16)}...)`)
