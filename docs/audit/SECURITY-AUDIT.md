# Security Audit — ForgeStudio 1.0.1

**Auditor:** Agent C — Application Security Engineer  
**Target:** `c:\Product\ForgeVedio editor\ForgeStudio-1.0.1-Source` (ForgeStudio v1.0.1, MIT)  
**Scope:** Static inspection of application source, Vite/CSP configuration, ZIP/JSON/media parsers, browser storage, worker messaging, packaging script, `package.json` / `package-lock.json`, and `npm audit --json`.

---

## Executive Summary & Findings Register

ForgeStudio demonstrates strong security fundamentals for a local-first browser workspace: zero network egress, zero `dangerouslySetInnerHTML`/`eval` DOM XSS sinks, zero hardcoded secrets, incremental chunked SHA-256 hashing (`src/engine/media/sha256.ts`), pre-decode image header probing (`src/engine/media/image-preflight.ts`), and an explicit streaming-inflate ZIP reader (`src/engine/zip/hardened.ts`).

However, **6 high-severity (`P1`)**, **5 medium-severity (`P2`)**, and **2 low-severity (`P3`)** vulnerabilities/gaps were identified across untrusted project bundle import, image preflight parsing, browser CSP/HTTP headers, and dependency management. No `P0` remote code execution or cross-origin exfiltration vectors exist.

| ID | Sev | Area | Summary | Exact Evidence |
| --- | --- | --- | --- | --- |
| **SEC-01** | **P1** | ZIP / Import | `importProjectZip` stores media blobs with zero media/SVG/bomb/hash/size validation and overwrites IndexedDB assets using untrusted `ref.id` | `src/engine/projects/io.ts:250-257, 262-286`; `src/engine/projects/schema.ts:15-18` |
| **SEC-02** | **P1** | Dependencies | Direct dependency `zod@3.25.76` vulnerable to `GHSA-mrhx-c7xc-m3w5` (`<4.6.6`, CWE-770, CVSS 7.5 High) DoS via `importProjectJson` / `importProjectZip` | `package.json:51`; `node_modules/zod/v3/types.js:1788-1812`; `src/engine/projects/io.ts:196,242` |
| **SEC-03** | **P1** | CSP / Headers | `<meta>` CSP includes `frame-ancestors 'none'` (D24 browser warning, ignored by spec); `vercel.json` missing, leaving deployments without clickjacking/MIME/referrer HTTP headers | `vite.config.ts:7`; `index.html:13`; missing `vercel.json` |
| **SEC-04** | **P1** | Media Parser | `image-preflight.ts` PNG `width`/`height` uses signed 32-bit bitwise shifts (`<< 24`), wrapping `>= 0x80000000` negative and bypassing pre-decode bomb rejection | `src/engine/media/image-preflight.ts:36-38`; `src/engine/media/import.ts:223-239,264` |
| **SEC-05** | **P1** | ZIP Traversal | `safeEntryName` ignores backslashes (`\`), permitting `..\..\evil` and UNC paths; `a/../b` collapses to `a/b`; `exportProjectZip` embeds unsanitized `asset.name` extensions | `src/engine/zip/hardened.ts:64-79,302`; `src/engine/projects/io.ts:147-148` |
| **SEC-06** | **P1** | ZIP Limits | `extractZipLimited` enforces `maxEntryBytes` (`512 MB`) rather than remaining `maxTotalBytes` inside `extractDeflated`, allowing transient RAM spikes above `1 GB`; missing encryption/ZIP64-sentinel/EOCD checks | `src/engine/zip/hardened.ts:162-168,273-292` |
| **SEC-07** | **P2** | Media Parser | Lossy WebP (`VP8 `) omits `& 0x3fff` 14-bit dimension mask (D23), falsely rejecting valid scaled WebP images as `> 8192px` bombs; missing VP8 start-code check | `src/engine/media/image-preflight.ts:96-104` |
| **SEC-08** | **P2** | Input / Sniffing | `classifyFile` trusts file extension & browser MIME; renamed SVG (`evil.png` + `image/png`) reaches `createImageBitmap` without magic-byte / `<svg` rejection | `src/engine/media/import.ts:51-67,222-278` |
| **SEC-09** | **P2** | Memory / DoS | `importProjectFile` allows 1 GB `.json` files (`file.text()` + double `JSON.parse`); `importProjectZip` materializes full 1 GB ZIP + entries + blobs; `mediaFiles` record unbounded | `src/engine/projects/io.ts:139,184-189,196,203`; `src/engine/projects/schema.ts:316` |
| **SEC-10** | **P2** | Packaging / Ops | `scripts/package-source.js` excludes only `.env`/`.env.local`, not `.env.*` (`.gitignore:10`); `package-lock.json` root version (`1.0.0`) drifts from `package.json` (`1.0.1`); `SECURITY.md` contact pending | `scripts/package-source.js:55-60`; `package-lock.json:3,9`; `SECURITY.md:33-35` |
| **SEC-11** | **P2** | Zod v4 Migration | Upgrading to `zod@^4.6.7` runs `allowsEval()` (`new Function("")`) on first parse, triggering strict CSP console errors unless `z.config({ jitless: true })` is set | `node_modules/zod/v4/core/util.js:119-131`; `node_modules/zod/v4/core/schemas.js:781-783`; `vite.config.ts:7` |
| **SEC-12** | **P3** | Workers / Lifecycle | `GifEncoderClient` lacks `onerror`/`onmessageerror`; `inpaintViaWorker` lacks timeout/`onmessageerror`; `VideoStudio.tsx:331` invokes `releasePreviewMedia()` on mount instead of unmount; `GifMaker` leaks blob URLs | `src/engine/gif/encode.ts:76-106`; `src/engine/watermark/process.ts:58-101`; `src/features/video-editor/VideoStudio.tsx:91,122,331`; `src/features/gif-maker/GifMaker.tsx:148,591` |
| **SEC-13** | **P3** | Headers / CSS | `style-src 'self' 'unsafe-inline'` required for React/Radix inline styles; `CSP_DEV` omits `base-uri 'self'` and `form-action 'self'` | `vite.config.ts:7-8` |

---

## 1. Threat Model

- **Assets Protected:** User local media privacy (zero upload), DOM/origin integrity (zero XSS/clickjacking), browser stability (anti-DoS limits), IndexedDB data integrity (`forgestudio` DB), release supply-chain cleanliness.
- **Attack Surfaces:** Untrusted image/video/audio files (`import.ts`), portable JSON project files (`importProjectJson`), PK-ZIP bundles (`importProjectZip` + `hardened.ts`), static web hosting headers (`vercel.json`), Web Worker message queues, and npm lockfile dependencies.

---

## 2. Dependency Audit & Zod `GHSA-mrhx-c7xc-m3w5` Analysis

- `npm audit --json` reported **1 High vulnerability** across **317 packages** (`66 prod`, `252 dev`, `47 optional`):
  - `zod@3.25.76` (`GHSA-mrhx-c7xc-m3w5` / CWE-770, CVSS 7.5, affected `<4.6.6`, fix `4.6.7`).
- **Confirmed root cause in `node_modules/zod/v3/types.js:1788-1812`:** `ZodArray._parse` still iterates and clones all elements (`[...ctx.data].map(...)`) even after `.max()` fails, enabling memory exhaustion on untrusted `.json` / `project.json` manifests.
- **Safe remediation (`SEC-02` + `SEC-11`):**
  1. Upgrade `"zod": "^4.6.7"` (`package.json` + `package-lock.json` + `THIRD_PARTY_NOTICES.md`).
  2. Call `z.config({ jitless: true })` at module initialization in `src/engine/projects/schema.ts` so Zod v4 does **not** invoke `new Function("")` in `allowsEval()` under ForgeStudio's strict `script-src 'self'` CSP!
  3. Add `PROJECT_MANIFEST_MAX_BYTES` (`16 MB`) check before `JSON.parse()` in `importProjectJson` and `importProjectZip`, and cap `mediaFiles` keys (`<= 500`) + check `Object.hasOwn(manifest.mediaFiles, ref.id)`.

---

## 3. Browser CSP, Input Parsers, ZIP Security & Zero-Egress Verification

1. **CSP & HTTP Headers (`SEC-03`):** Remove `frame-ancestors 'none'` from `<meta>` `CSP_PROD` in `vite.config.ts:7` (eliminating browser `<meta>` warning), align `CSP_DEV` with `base-uri 'self'; form-action 'self'`, and deliver full HTTP security headers (`Content-Security-Policy` incl. `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`) via `vercel.json`.
2. **Media Header Preflight (`SEC-04`, `SEC-07`, `SEC-08`):** Use `DataView.getUint32(..., false)` for PNG `IHDR` dimensions (`>= 0x80000000` rejected pre-decode), mask WebP `VP8 ` dimensions with `& 0x3fff` + validate `0x9d 0x01 0x2a` frame sync, and reject `<svg`/`<?xml` payloads even when renamed `.png`.
3. **ZIP & Project Bundle Hardening (`SEC-01`, `SEC-05`, `SEC-06`):**
   - Reject backslashes (`\`), control chars, empty segments, and ANY `..` segment in `safeEntryName`; pass remaining total byte budget `Math.min(limits.maxEntryBytes, limits.maxTotalBytes - actualTotalSoFar)` to `extractDeflated`/`extractStored`; reject encrypted flags (`flags & 0x01`/`0x40`) and ZIP64 sentinels (`0xFFFF`/`0xFFFFFFFF`); verify EOCD trailing comment span.
   - In `importProjectZip`: enforce allowed `ref.mime` (no `image/svg+xml` / `text/html`), verify `entry.data.byteLength === ref.size` and preflight image headers / `IMPORT_LIMITS`, reject missing `mediaFiles` entries instead of silently continuing, and re-ID imported assets (`uid('asset')`) with full reference rewriting so untrusted ZIPs cannot overwrite existing IndexedDB assets.
4. **XSS, Prototype Pollution & Network Egress:** Zero DOM XSS sinks (`innerHTML` / `dangerouslySetInnerHTML` / `eval`), zero external requests (`fetch` / `XHR` / CDN), zero secrets in source; add `.env.*` exclusion pattern in `scripts/package-source.js`.
