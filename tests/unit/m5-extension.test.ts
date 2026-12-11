// @vitest-environment node
/**
 * MV3 Chrome Extension Security & Packaging Audit Tests (M5):
 *  - Verifies strict least-privilege manifest permissions (no <all_urls> or host_permissions)
 *  - Enforces strict MV3 CSP (`script-src 'self'; object-src 'self';`)
 *  - Verifies bundled background.js & popup.js contain zero eval/Function/remote fetch calls
 *  - Confirms unpacked dist-extension/ assets & DEFLATE ZIP package exist cleanly
 */
import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractZipLimited } from '@/engine/zip/hardened'
import { parseImageHeader } from '@/engine/media/image-preflight'
import { preflightExtensionImage } from '../../extensions/chrome/preflight'

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const distExt = join(root, 'dist-extension')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }

describe('M5: Chrome Extension Companion (MV3 Security & Build)', () => {
  it('builds decoupled dist-extension/ and verifiable ZIP package with strict MV3 permissions', async () => {
    execFileSync(process.execPath, [join(root, 'scripts', 'build-extension.js')], { stdio: 'pipe' })

    const manifestPath = join(distExt, 'manifest.json')
    expect(existsSync(manifestPath)).toBe(true)
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      manifest_version: number
      version: string
      permissions: string[]
      host_permissions?: string[]
      content_security_policy?: { extension_pages?: string }
      icons?: Record<string, string>
      action?: { default_popup?: string }
      background?: { service_worker?: string }
    }

    expect(manifest.manifest_version).toBe(3)
    expect(manifest.version).toBe(pkg.version)
    expect([...manifest.permissions].sort()).toEqual(['contextMenus', 'downloads', 'storage'])
    expect(manifest.permissions).not.toContain('activeTab')
    expect(manifest.host_permissions).toBeUndefined()
    expect(manifest.content_security_policy?.extension_pages).toBe("script-src 'self'; object-src 'self';")

    // Programmatically verify actual PNG IHDR dimensions (16, 32, 48, 128) match manifest keys
    for (const [sizeKey, rel] of Object.entries(manifest.icons ?? {})) {
      const iconPath = join(distExt, rel)
      expect(existsSync(iconPath)).toBe(true)
      const hdr = parseImageHeader(new Uint8Array(readFileSync(iconPath)))
      expect(hdr?.kind).toBe('png')
      expect(hdr?.width).toBe(Number(sizeKey))
      expect(hdr?.height).toBe(Number(sizeKey))
    }
    expect(Object.keys(manifest.icons ?? {}).sort()).toEqual(['128', '16', '32', '48'])
    expect(existsSync(join(distExt, manifest.action!.default_popup!))).toBe(true)
    expect(existsSync(join(distExt, manifest.background!.service_worker!))).toBe(true)

    // Verify zero dangerous constructs or remote fetches inside compiled JS
    const bgCode = readFileSync(join(distExt, 'background.js'), 'utf8')
    const popupCode = readFileSync(join(distExt, 'popup.js'), 'utf8')
    for (const code of [bgCode, popupCode]) {
      expect(code).not.toMatch(/\beval\s*\(/)
      expect(code).not.toMatch(/\bnew\s+Function\b/)
      expect(code).not.toMatch(/\bfetch\s*\(\s*['"`]https?:\/\//i)
      expect(code).not.toMatch(/<all_urls>/)
    }

    // Verify ZIP archive extracts cleanly through ForgeStudio's own hardened ZIP parser
    const zipPath = join(root, `ForgeStudio-Chrome-Extension-${pkg.version}.zip`)
    expect(existsSync(zipPath)).toBe(true)
    expect(statSync(zipPath).size).toBeGreaterThan(5000)
    const entries = await extractZipLimited(new Uint8Array(readFileSync(zipPath)))
    const names = new Set(entries.map((e) => e.name))
    expect(names.has('manifest.json')).toBe(true)
    expect(names.has('popup.js')).toBe(true)
    expect(names.has('background.js')).toBe(true)
  })

  it('rejects SVG, malformed, truncated, and >40 MP PNG bombs BEFORE createImageBitmap', async () => {
    const svgBlob = new Blob(['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'], { type: 'image/svg+xml' })
    const svgRes = await preflightExtensionImage(svgBlob)
    expect(svgRes.ok).toBe(false)

    // Disguised SVG payload carrying image/png MIME type
    const disguisedSvg = new Blob(['<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>'], { type: 'image/png' })
    const disguisedRes = await preflightExtensionImage(disguisedSvg)
    expect(disguisedRes.ok).toBe(false)

    // Truncated / malformed PNG bytes
    const truncated = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])], { type: 'image/png' })
    expect((await preflightExtensionImage(truncated)).ok).toBe(false)

    const malformed = new Blob([new Uint8Array(64).fill(0xaa)], { type: 'image/png' })
    expect((await preflightExtensionImage(malformed)).ok).toBe(false)

    // Decompression bomb (>40 MP / 8192px) if fixture generated, or synthetic 30000x30000 IHDR header
    const bombBuf = new Uint8Array(32)
    bombBuf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
    const view = new DataView(bombBuf.buffer)
    view.setUint32(16, 30000, false)
    view.setUint32(20, 30000, false)
    const bombRes = await preflightExtensionImage(new Blob([bombBuf], { type: 'image/png' }))
    expect(bombRes.ok).toBe(false)
    if (!bombRes.ok) expect(bombRes.error).toMatch(/40 MP|8192px/)
  })
})
