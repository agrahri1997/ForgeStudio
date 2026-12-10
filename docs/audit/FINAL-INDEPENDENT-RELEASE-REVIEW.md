# Final Independent Critical Release Review (Gate G7) — ForgeStudio 1.0.1

- **Reviewer:** Agent B — Independent Critical Code Reviewer
- **Date:** 2026-12-10
- **Repository:** `c:\Product\ForgeVedio editor\ForgeStudio-1.0.1-Source` (`https://github.com/agrahri1997/ForgeStudio`)
- **Reviewed Git State:** Branch `main` at `859c73cf0591deee013cbea0eb7bfd08cb92eb7c` (matching `origin/main`, clean working tree prior to writing this report; commits `95b9add7`, `4a287fae`, `dbe7482f`, `859c73cf`)
- **Live URL Checked:** `https://forgestudio-six.vercel.app` (HTTP headers & static endpoints directly verified by Agent B)

---

## Final Release Verdict

**`PASS WITH EXPLICIT LIMITATIONS`**

All P0 and P1 security, reliability, build/packaging, accessibility, and core media-pipeline defects identified in [INDEPENDENT-CRITICAL-REVIEW.md](./INDEPENDENT-CRITICAL-REVIEW.md) and [DEFECT-REGISTER.md](./DEFECT-REGISTER.md) have been resolved in code and backed by passing unit, packaging, contrast, bundle-budget, and cross-browser Chromium + Firefox E2E tests executed directly by Agent B on `859c73cf0591deee013cbea0eb7bfd08cb92eb7c`.

The verdict is **`PASS WITH EXPLICIT LIMITATIONS`** rather than an unconditional `PASS` because of **one open minor defect (`WM-ASSET-01`)**, **one pre-tag packaging rebuild step**, and **five explicit platform/operational coverage limits** detailed in Sections 5 and 6 below.

---

## 1. Independent Gate Verification (Executed Directly by Agent B)

Every command below was executed directly against `c:\Product\ForgeVedio editor\ForgeStudio-1.0.1-Source` at `859c73cf0591deee013cbea0eb7bfd08cb92eb7c` on Windows 11:

| Gate | Exact Command | Observed Output | Status |
| --- | --- | --- | --- |
| Dependency vulnerabilities | `npm audit --audit-level=high` | Exit `0` — `found 0 vulnerabilities` (`zod@^4.6.7`) | **PASS** |
| Strict TypeScript | `npm run typecheck` | Exit `0` — `tsc -b --pretty`, `0` errors (`tests/e2e` excluded by `tsconfig.tests.json`) | **PASS** |
| Lint | `npm run lint` | Exit `0` — `eslint .`, `0` errors, `0` warnings (`tests/e2e` ignored by `eslint.config.js`) | **PASS** |
| Contrast (WCAG 2.2 AA) | `npm run contrast` | Exit `0` — `62 pairs checked, 0 failures` (incl. light `border-strong` on `surface` `3.44:1`, dark `border-strong` on `surface` `3.91:1`) | **PASS** |
| Size budgets (raw bytes) | `npm run test:size` | Exit `0` — `app core`: `256.3/400 KB`, `vendor-react`: `205.3/350 KB`, `vendor-ui`: `111.1/250 KB`, `vendor-media`: `508.0/800 KB`, `vendor-misc`: `142.8/200 KB`, `workers`: `16.3/40 KB`, `total assets`: `1238.2/1500 KB` | **PASS** |
| Unit tests & benchmarks | `npm run test:unit` | Exit `0` — `12/12` files, `154/154` tests passed (`0` skipped); includes 10/100/500 MB incremental SHA-256 read benchmark (`8.0 MB` max read) | **PASS** |
| Packaging verification | `npm run test:package` | Exit `0` — `7/7` tests passed (`unzip -t` + Python `zipfile.testzip()` + SHA-256 sidecar + DOS year `< 2100`, `0` skipped on Windows) | **PASS** |
| Cross-browser E2E | `npm run test:e2e` | Exit `0` — `82/82` passed in `3.8m` (`41` Chromium + `41` Firefox, `0` skipped, real `ffmpeg` fixtures + `ffprobe`/PIL independent verification) | **PASS** |
| Lockfile version parity | `package.json` vs `package-lock.json` | Both report `1.0.1` | **PASS** |

---

## 2. Live Vercel Production HTTP & Header Audit (Executed Directly by Agent B)

Checked directly via `curl.exe -sI` (`2026-12-10 10:46:33–34 GMT`) against `https://forgestudio-six.vercel.app` and verified consistent with `vercel.json`:

| Endpoint | Status | Key Observed Headers & Body Size | Assessment |
| --- | --- | --- | --- |
| `/` | `200 OK` | `Content-Type: text/html; charset=utf-8` (`1707` B); `Cache-Control: public, max-age=0, must-revalidate`; full `Content-Security-Policy` incl. `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`, `object-src 'none'`; `X-Frame-Options: DENY`; `X-Content-Type-Options: nosniff`; `Referrer-Policy: no-referrer`; `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()`; `Strict-Transport-Security: max-age=63072000; includeSubDomains` | **VERIFIED** |
| `/THIRD_PARTY_NOTICES.txt` | `200 OK` | `Content-Type: text/plain; charset=utf-8` (`4115` B); `Cache-Control: public, max-age=0, must-revalidate` + full security header set | **VERIFIED** |
| `/manifest.webmanifest` | `200 OK` | `Content-Type: application/manifest+json; charset=utf-8` (`658` B); `Cache-Control: public, max-age=0, must-revalidate` | **VERIFIED** |
| `/studio/hub` | `200 OK` | `Content-Disposition: inline; filename="index.html"` (`1707` B); SPA fallback rewrite active | **VERIFIED** |

*(Note: No Service Worker is registered, matching the `AGENTS.md` / `CONTRIBUTING.md` anti-stale-cache contract.)*

---

## 3. Pre-Implementation Acceptance Criteria & Defect Register Verification

Independent code + test inspection against [INDEPENDENT-CRITICAL-REVIEW.md](./INDEPENDENT-CRITICAL-REVIEW.md) and [DEFECT-REGISTER.md](./DEFECT-REGISTER.md):

| Area / ID | Expected Resolution & Evidence | Code & Test Status | Verdict |
| --- | --- | --- | --- |
| **D17 / DEV-01** | `vite.config.ts:25` uses `fileURLToPath(new URL('./src', import.meta.url))` | Build, `test:size`, and `test:unit` pass in Windows path containing spaces (`ForgeVedio editor`) | **VERIFIED** |
| **SEC-02 / SEC-11** | `zod@^4.6.7` in `package.json:51`, `z.config({ jitless: true })` (`schema.ts:8`), `PROJECT_MANIFEST_MAX_BYTES = 16 * 1024 * 1024` (`io.ts:143`), `mediaFiles` bounded to `<= 500` keys (`schema.ts:318-321`) | `npm audit` `0` vulnerabilities; `project-io-security.test.ts` (`> 16 MB` JSON rejected); `vendor-misc` `142.8/200 KB`; strict CSP E2E passes without eval warnings | **VERIFIED** |
| **D24 / SEC-03** | `frame-ancestors 'none'` removed from HTML `<meta>` `CSP_PROD` (`vite.config.ts:8`); `vercel.json` serves full HTTP security headers | Verified directly in `vite.config.ts`, `vercel.json`, and live `curl.exe -sI` responses | **VERIFIED** |
| **SEC-01 / SEC-05 / SEC-06** | `hardened.ts:66-89` rejects `\`, `..`, control chars, prototype keys; `parseCentralDirectory` validates EOCD span & rejects ZIP64 sentinels (`:124-171`); `extractZipLimited` rejects encryption `flags & 0x41` (`:258`) and bounds inflate by remaining archive total (`:306`); `io.ts:247-337` enforces MIME allowlist, `<svg` sniff, header caps, size match, missing-entry errors, and asset re-ID | `zip-hardened.test.ts` (12/12), `zip-security.test.ts` (13/13), `project-io-security.test.ts` (7/7) | **VERIFIED** |
| **SEC-04 / SEC-07 / SEC-08** | Unsigned `DataView.getUint32` PNG header (`image-preflight.ts:36-38`), `VP8 ` sync `0x9d 0x01 0x2a` + `& 0x3fff` mask (`:108-111`), BOM-stripping `hasSvgHeader()` (`:77-81`) invoked before decode (`import.ts:231-237`) | `hash-and-preflight.test.ts` (19/19) + Chromium/Firefox E2E SVG/bomb/corrupt upload specs | **VERIFIED** |
| **D18 / UI-01** | `WatermarkStudio.tsx` syncs `videoDoc` (`:110-130, 483-502`), probes video first frame via `decodeVideoPreviewFrame` (`:235`), guards stale previews (`:305-309`), embeds `VideoExportDialog` (`:834-842`); `export.ts` enforces `wm.authorizedAt != null` (`:276`), 8K bounds on `options.width/height` (`:151-160`), and `{ ...doc, width: W, height: H }` (`:300, 328`); `inpaint-core.ts:353-380` extracts `8px` padded context + post-inpaint temporal blend | `watermark-inpaint.test.ts` (10/10, incl. `applyInpaintToRegion` 8px context assertion) + Chromium/Firefox E2E `watermark video cleanup` passing; **1 minor sub-condition missed (see `WM-ASSET-01` below)** | **VERIFIED (1 minor gap)** |
| **D20 / IMG-01** | `docRectToSourceCrop` 8-orientation inverse (`render.ts:27-73`), `renderImageDoc` 40 MP error guard (`:131-133`), `ImageStudio.tsx` 40 MP backing clamp (`:157-158`), `CropOverlay` `rect.width / outW` scaling (`:895`), live `docCoords` pointer completion, duplicate `Ctrl+Z` removed, `'U'` Blur vs `'B'` Before/After | `image-render.test.ts` (17/17 across all 8 `(rotate, flipH, flipV)` combos + 48 MP throw) + Chromium/Firefox E2E `A2: rotated image crop` | **VERIFIED** |
| **D21 / PERF-01 / VID-01** | `openMemorySink` paged `1 MB` chunks, pre-cap check before alloc, no `buf.slice()` (`output.ts:177-250`); `export.ts` preserves `lastClipFrame` (`:319-332`), calls `await output?.cancel?.()` before `sink.abort()` (`:403-416`), passes `a.fadeIn`/`a.fadeOut` (`:506, 586-594`); `DiskSink.abort()` truncates if `remove()` unsupported (`output.ts:163-170`) | `export-output.test.ts` (12/12) + `video-workflow.spec.ts` 21-step MP4 disk-stream & WebM memory exports (`ffprobe` + full `ffmpeg` decode + PIL pixel timing verified) | **VERIFIED** |
| **D19 / REL-01** | `VideoStudio.tsx:370` runs `() => releasePreviewMedia()` on unmount, revokes `src` before `removeAttribute`, cleans LRU/evicted elements (`:77-195`); `App.tsx:184` disables cross-kind studio rail navigation; `<ErrorBoundary>` (`App.tsx:207`); `GifEncoderClient.cancel()` rejects immediately with `CancelledError` & wires `onerror`/`onmessageerror` (`gif/encode.ts`); `hash-file.ts` zero-copy `ab` transfer & `sha256.ts` reusable `state.w` | `gif-and-utils.test.ts` (21/21), `hash-and-preflight.test.ts` (500 MB benchmark), E2E `VideoStudio unmount removes preview media elements cleanly (D10)` & `D2: GIF maker encodes real multi-frame animated GIF` | **VERIFIED** |
| **UI-02 / STORE-01 / COMPAT-01** | `project-store.ts` revision/saveQueue/`flushSave()`/`close({ discard })`/`commitSnapshot()` drag coalescing; `use-import.ts:36-46` registers deduplicated assets not yet in active project; `db.ts` awaits `t.oncomplete`, resets `dbPromise` on close/versionchange, and stores `_blobBytes` `ArrayBuffer` fallback on WebKit `Blob/File` `DataError` (`<= 250 MB` asset / `<= 16 MB` thumb) | `project-store.test.ts` (3/3), E2E round-trip & full local wipe (`ProjectHub` + `SettingsView`), WebKit 27.2 probe reported in `QA-REPORT.md` | **VERIFIED** |
| **D22 / PKG-01** | `package-source.js:79-80` uses `Math.floor(st.mtimeMs / 1000)` (+ `SOURCE_DATE_EPOCH`) and `.env.*` / `*.zip*` / `.vercel` / `.planning` exclusions (`:51-67`); `package-source.test.ts` & `video-workflow.spec.ts` resolve `python3`/`python`/`py` & `unzip` cleanly on Windows | `npm run test:package` `7/7` passing (`0` skipped) with `pyEntries[...].dateTime[0] < 2100` | **VERIFIED** |
| **OPS-01 / LIC-01** | `LICENSE` (MIT, ForgeGrow AI), `SECURITY.md` (GitHub PVR URL + `admin@forgegrowai.com`), `CODE_OF_CONDUCT.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, `THIRD_PARTY_NOTICES.md`, `public/THIRD_PARTY_NOTICES.txt` (incl. `mediabunny@1.66.5` MPL-2.0 §3.2(a), `lucide-react@1.89.0` ISC + Feather MIT, `zod@4.6.7` MIT, `tslib@2.9.1` 0BSD) linked in `SettingsView.tsx:216-224` | `tests/e2e/app-shell.spec.ts:164-173` verifies same-origin `200 OK`; live `/THIRD_PARTY_NOTICES.txt` verified via `curl.exe -sI` | **VERIFIED** |

---

## 4. Residual Minor Defects & Code-Level Observations

1. **Open Minor Defect (`WM-ASSET-01`, P2/P3 — Missed Pre-Implementation Sub-Condition):**
   In `src/features/watermark/WatermarkStudio.tsx:781-795`, the per-asset trash button still executes `editDoc((d) => void (d.assetIds = d.assetIds.filter((x) => x !== id)), 'Remove media')` without disabling removal of the last asset or clearing `watermarkDoc`. Because `watermarkDocSchema` (`src/engine/projects/schema.ts:267`) requires `assetIds.min(1)`, removing the sole asset from an imported Watermark project saves a schema-invalid `watermarkDoc` (`assetIds: []`) to IndexedDB; on subsequent reload, `listProjects()` (`src/engine/projects/io.ts:68-69`) silently skips that project and `loadProject()` throws.
   - *Blast radius:* Triggered only if a user removes all assets inside a Watermark project without adding another; does not affect security, privacy, exports, or valid projects. Can be patched in a small follow-up (`disabled={doc.assetIds.length <= 1}` or clearing `d.watermarkDoc` / `d.videoDoc`).
2. **Stale Packaging Artifact & Missing Release Tag on Disk:**
   `c:\Product\ForgeVedio editor\download\ForgeStudio-1.0.1-Source.zip` is timestamped `2026-12-10 15:50`, which **predates** commit `859c73cf0591deee013cbea0eb7bfd08cb92eb7c` (`16:05:41`) and final release docs, while legacy `14:03` `.manifest.json` / `.sha256` files also remain in `c:\Product\ForgeVedio editor\`. `git tag -l` currently shows no `v1.0.1` tag. Before publishing a release archive or tagging `v1.0.1`, run `npm run package:zip` + `npm run test:package` against the final committed tree and remove the stale `14:03` files in the parent folder.
3. **Minor Non-Blocking Observations:**
   - `src/engine/media/image-preflight.ts:101`: `VP8X` animated detection still checks `findAscii(head, 'ANIM', 12)` rather than the VP8X flags bit (`head[20] & 0x02`). Current unit test (`hash-and-preflight.test.ts:135-150`) exercises the `'ANIM'` header path.
   - `verifyImageBlob()` (`src/engine/image/render.ts:542-553`) has no standalone Node unit test (relies on browser `createImageBitmap`, exercised through E2E `Workflow A` and round-trip exports).
   - `tsconfig.tests.json:32-34` and `eslint.config.js:7` exclude `tests/e2e/`, so Playwright test files are checked via runtime compilation rather than `npm run typecheck` / `npm run lint`.

---

## 5. Verified vs. Unverified / Limited Items (Strict Separation)

### Directly Verified by Agent B
- Full static, security audit, contrast, size-budget, unit, packaging, and 82-test Chromium + Firefox E2E suite on `main` (`859c73cf0591deee013cbea0eb7bfd08cb92eb7c`) with `0` failures and `0` skips.
- Live Vercel HTTPS responses, HTTP status codes (`200 OK`), SPA fallback rewrite, `/THIRD_PARTY_NOTICES.txt`, `/manifest.webmanifest`, and security/CSP headers via `curl.exe -sI`.
- Source-level verification of engine determinism, ZIP/JSON hardening, WebCodecs export parity, responsive CSS/UI fixes, licensing notices, and governance docs.

### Reported in Project Artifacts (Not Re-Run Independently by Agent B)
- **Local Visual Walk & Live Vercel Functional Browser Run:** `docs/qa/LOCAL-VISUAL-REVIEW.md` (10 screenshots on `:5173`) and the orchestrator's headless Chromium smoke run against `https://forgestudio-six.vercel.app` (`Image PNG`, `Watermark`, `GIF89a`, `WebCodecs MP4`, `360px` viewport, `0` console/external-network errors) were reviewed in docs/logs rather than re-driven interactively by Agent B.
- **Playwright WebKit 27.2 Probe:** Documented in `QA-REPORT.md` and `FEATURE_VERIFICATION_MATRIX.md` (`hubTitle: true`, `imageOk: true`, `gifOk: true`, `webCodecs: false`, `errs: []`); not re-executed by Agent B.

### Explicitly Unverified / Out of Scope
1. **Apple Safari / WebKit Video Export & Interactive macOS/iOS Testing:** `playwright.config.ts` targets Chromium and Firefox only. Tested Windows WebKit reported `WebCodecs=false`, `OffscreenCanvas=false`, and `showSaveFilePicker=false` (cleanly gated off in UI); real macOS/iOS Safari has **not** been tested.
2. **Real OS File System Access Picker & Interactive Desktop Chrome:** Chrome DevTools MCP interactive debugging hit an OS `"Allow remote debugging?"` modal (`LOCAL-VISUAL-REVIEW.md`), and E2E `showSaveFilePicker` coverage uses `installFakeSavePicker(page)` (`tests/e2e/helpers.ts`). Real OS Save dialog cancellation/permission prompts remain unverified automatically.
3. **Maintainer Security Mailbox Routing:** `admin@forgegrowai.com` domain MX was checked in `OPEN-SOURCE-RELEASE-DECISION.md`, but active inbox delivery/monitoring still awaits Founder confirmation (`RELEASE-CHECKLIST.md:24`).

---

## 6. Release Conditions Before Tagging `v1.0.1`

1. **Required:** Rebuild the distribution archive (`npm run package:zip`) and re-verify (`npm run test:package`) after committing all final audit/release docs so the shipped `.zip`, `.sha256`, and `.manifest.json` match the tagged commit (`v1.0.1`), and clean up the stale `14:03` files outside the repo directory.
2. **Required (Founder Follow-Up):** Confirm active mailbox routing for `admin@forgegrowai.com` (`SECURITY.md` / `CODE_OF_CONDUCT.md`) and sanity-check `https://forgestudio-six.vercel.app` interactively in desktop Chrome (incl. native `showSaveFilePicker`).
3. **Recommended (Non-Blocking):** Guard or disable removing the sole remaining asset in `WatermarkStudio.tsx:781-795` (`WM-ASSET-01`), or do so immediately in `1.0.2` alongside `tsconfig` linting of `tests/e2e/` and a unit test for `verifyImageBlob()`.
