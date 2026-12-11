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
    expect([...manifest.permissions].sort()).toEqual(['activeTab', 'contextMenus', 'downloads', 'storage'])
    expect(manifest.host_permissions).toBeUndefined()
    expect(manifest.content_security_policy?.extension_pages).toBe("script-src 'self'; object-src 'self';")

    // Verify all icon files & popup/worker assets exist cleanly
    for (const rel of Object.values(manifest.icons ?? {})) {
      expect(existsSync(join(distExt, rel))).toBe(true)
    }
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
})
