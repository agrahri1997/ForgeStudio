# Baseline Repository Audit — ForgeStudio 1.0.1

**Date:** 2026-12-10  
**Auditor:** Principal Engineering Orchestrator (Phase 0 — Pre-Modification Baseline)  
**Workspace Root:** `c:\Product\ForgeVedio editor`  
**Repository Root:** `c:\Product\ForgeVedio editor\ForgeStudio-1.0.1-Source`  
**Baseline Release:** ForgeStudio `1.0.1` (`package.json`)

---

## 1. Repository & Delivery Layout Discovery

| Item | Location | Verified State |
| --- | --- | --- |
| IDE Outer Folder | `c:\Product\ForgeVedio editor` | Delivery wrapper containing `ForgeStudio-1.0.1-Source/`, `AGENTS.md`, `FINAL-DELIVERY-REPORT.md`, `*.zip.manifest.json`, `*.zip.sha256`, and flat copies of the 7 domain rule files (`gif.md`, `image.md`, `storage.md`, `testing.md`, `ui.md`, `video.md`, `watermark.md`). |
| Actual Repository Root | `c:\Product\ForgeVedio editor\ForgeStudio-1.0.1-Source` | Contains `package.json`, `package-lock.json`, `src/`, `tests/`, `docs/`, `scripts/`, `public/`, `AGENTS.md`, `.agents/rules/`. **SHA-256 parity verified** between outer `AGENTS.md` / rule files and inner `AGENTS.md` / `.agents/rules/*.md`. |
| `.git` Status | Absent in both outer and inner directories | No pre-existing Git history or remotes. Git must be initialized inside `ForgeStudio-1.0.1-Source/`. |
| GitHub CLI (`gh`) | Authenticated as `agrahri1997` | Scopes: `gist`, `read:org`, `repo`, `workflow`. `agrahri1997/ForgeStudio` does not exist yet. |
| Vercel CLI (`59.4.0`) | Authenticated as `forgeflowain` | Active team `agrahri1997s-projects` (hosts `forgegrow-platform` → `https://www.forgegrowai.com`, `forgegrowai.com` MX active on Hostinger). |

---

## 2. Actual Technical Stack & Architecture

- **Framework & Language:** React `19.3.1`, TypeScript `6.0.3` (strict mode via `tsc -b`), Vite `8.4.2`, `@vitejs/plugin-react` `6.3.1`, Tailwind CSS v4 (`@tailwindcss/vite` `4.3.5`).
- **State & Persistence:** Zustand `5.1.0` (`src/app/app-store.ts`, `src/app/project-store.ts`), IndexedDB (`forgestudio` DB, object stores `projects`, `assets`, `thumbs` in `src/engine/storage/db.ts`), `localStorage` (`forgestudio:theme`, `forgestudio:open-project` heartbeat), Zod `3.25.76` (`src/engine/projects/schema.ts`, `SCHEMA_VERSION = 1`).
- **UI Components:** Radix UI primitives wrapped in `src/design-system/components.tsx`, icons from `lucide-react` `1.89.0`, CSS custom property tokens in `src/design-system/main.css` (light + dark earthy minimal theme).
- **Routing:** State-based in-memory view switching in `src/app/app-store.ts` (`hub | image | video | gif | watermark | settings`). No URL router or server routes; purely static client-side SPA.
- **Media & Compression Engines (`src/engine/`):**
  - `image/render.ts`: single Canvas 2D / `OffscreenCanvas` compositor (`renderImageDoc`, `exportImageDoc`, `verifyImageBlob`).
  - `video/timeline-model.ts`, `video/video-frame.ts`, `video/export.ts`, `video/output.ts`, `video/verify.ts`: sequential clip timeline, `drawVideoFrame` single compositor, `mediabunny` `1.66.5` WebCodecs encode/decode, FSA `showSaveFilePicker` disk streaming + bounded in-memory sink, `OfflineAudioContext` 10 s windowed audio mixdown, post-export container verification.
  - `gif/encode.ts` + `src/workers/gif.worker.ts`: `gifenc` `1.0.3` streaming quantization worker (`GIF_LIMITS`: 900 frames, 1280 px max side, 60 s, 128 MB max).
  - `watermark/inpaint-core.ts`, `process.ts`, `regions.ts` + `src/workers/watermark.worker.ts`: deterministic push-pull pyramid + Gauss-Seidel diffusion + optional block-matching patch pass, offloaded to module Web Worker with zero-copy buffer transfer.
  - `media/import.ts`, `image-preflight.ts`, `hash-file.ts`, `sha256.ts`, `hash.worker.ts`: MIME/extension guard (rejects SVG), pre-decode PNG/JPEG/GIF/WebP/BMP header dimension parser, incremental FIPS 180-4 SHA-256 worker deduplication.
  - `zip/hardened.ts`: custom PK-ZIP Central Directory parser + `fflate` `0.8.4` per-entry streaming `Inflate` with actual byte counting, path traversal & duplicate entry rejection, ZIP64/data-descriptor rejection.
  - `capabilities/index.ts`: runtime capability detection via `mediabunny` `canEncodeVideo` / `canEncodeAudio` / `canDecode` and Web API feature checks (never UA sniffing).

---

## 3. Baseline Command Execution (Pre-Modification Ground Truth)

Executed on **Windows** (`Node v24.2.0`, `npm 11.3.0`, `ffmpeg 9.0.1`, `Python 3.13.5` + `PIL 11.2.1`, Git `unzip.exe`):

| Gate | Command | Baseline Result | Observed Notes |
| --- | --- | --- | --- |
| Clean Install | `npm ci` | **PASS** (311 packages added in 35s) | `npm warn EBADENGINE` on `jsdom@31.0.1` (expects Node `^24.15.0` vs `24.2.0`, installs cleanly). |
| Typecheck | `npm run typecheck` | **PASS** (0 errors) | `tsc -b --pretty` clean. |
| Lint | `npm run lint` | **PASS** (0 errors, 0 warnings) | `eslint .` clean. |
| Contrast | `npm run contrast` | **PASS** (60/60 pairs) | Light + dark WCAG 2.2 AA pairs pass. |
| Unit Tests | `npm run test:unit` | **FAIL** (8 failed suites, 1 passed: 3 passed, 4 skipped) | **D17:** `vite.config.ts` `.pathname` breaks `@/*` resolution on Windows paths (`C:/...` + space in `ForgeVedio editor`). **D22:** `package-source.test.ts` skipped 4/7 tests because `python3` hits Windows Store stub and `unzip` is not on default PATH. |
| Build & Size | `npm run test:size` | **FAIL** (`vite build` exit 1) | **D17:** Rollup/Rolldown failed with `[UNLOADABLE_DEPENDENCY] Could not load /C:/Product/ForgeVedio%20editor/.../src/app/App (os error 123)`. |
| Package Test | `npm run test:package` | **PARTIAL** (3 passed, 4 skipped) | **D22:** Python `zipfile` and Info-ZIP `unzip -t` checks skipped on Windows. |
| Security Audit | `npm audit --json` | **1 HIGH vulnerability** | `zod` `^3.25.76` (`GHSA-mrhx-c7xc-m3w5`: uncontrolled memory allocation on constrained collections, fixed in `>=4.6.6`). |

---

## 4. Path Verification Across Project Instructions

- `AGENTS.md` and `.agents/rules/*.md` paths verified against actual files: all referenced source/test/script/doc paths exist (`tests/unit/zip-*` is a glob).
- Minor doc reference drift observed in code comments:
  - `src/engine/storage/db.ts:4` cites non-existent `docs/PRIVACY-DATA-FLOW.md`.
  - `src/engine/media/sha256.ts:11` cites `tests/unit/hash.test.ts` (actual file is `tests/unit/hash-and-preflight.test.ts`).
  - `scripts/generate-icons.js:4` comment still mentions "hammer mark + F" though the code draws the 1.0.1 film-strip + lens mark.

---

## 5. Newly Discovered Defects in 1.0.1 Baseline (D17–D25)

1. **D17 (P0 — Windows/Space-Path Build & Test Failure):** `vite.config.ts` line 24 uses `new URL('./src', import.meta.url).pathname`, breaking `vite build` and 8/9 Vitest suites on Windows and paths with spaces.
2. **D18 (P0/P1 — Watermark Studio Video Mode Broken):** `WatermarkStudio.tsx` passes video blobs to `getSourceBitmap()` (`createImageBitmap` fails, blank canvas), does not create/sync `project.videoDoc`, and clicking "Clean video" executes image batch processing (`runImageBatch`) instead of `exportVideo` (even though `src/engine/video/export.ts` already implements `watermarkDoc` video inpainting).
3. **D19 (P1 — Left-Rail Studio Mismatch Blank Screen):** `App.tsx` enables all studio rail buttons whenever any project is open; clicking a mismatched studio renders `null` (blank screen) in `ImageStudio`/`VideoStudio` or dead UI in `GifMaker`/`WatermarkStudio`.
4. **D20 (P1 — Memory Sink `O(N^2)` Reallocation & Late Cap Check):** `openMemorySink` reallocates on every chunk, allocates before checking `maxBufferBytes`, and calls `buf.slice()` at `finish()`.
5. **D21 (P1 — Autosave In-Flight Race, Dirty Close Drop, Duplicate `Ctrl+Z`, Drag Undo Flood):** `scheduleAutosave` clears `'dirty'` when an older save finishes after newer edits; `close()` drops unsaved debounce buffer; `ImageStudio` + `App.tsx` double-fire `Ctrl+Z` undo; dragging layers/regions floods undo history.
6. **D22 (P1 — Packager Year-2107 DOS Date Bug & Windows Test Gaps):** `package-source.js` passes `mtimeMs` (milliseconds) into `dosDateTime(unixSeconds)`, clamping all ZIP timestamps to 2107; `generate-fixtures.js` writes unnormalized Windows paths to FFmpeg concat list; `package-source.test.ts` & `video-workflow.spec.ts` skip on Windows without `python` / Git `unzip.exe` fallback.
7. **D23 (P1/P2 — Engine Edge Cases):** Rotated/flipped crop fallback is a no-op in `ImageStudio`; `renderImageDoc` lacks direct 40 MP guard; audio clip fades hardcoded to `0,0` in `export.ts`; `exportVideo` checks `doc.width*doc.height` rather than `options.width*options.height`; `image-preflight.ts` uses signed int32 shift for PNG dims and unmasked 16-bit reads for VP8 lossy; `safeEntryName` allows backslashes; `importProjectZip` omits future-schema diagnostic & missing-media error; `hash-file.ts` copies chunk buffer unnecessarily; `GifEncoderClient` leaks timeout timers and lacks `worker.onerror`; `GifMaker` creates unrevoked `URL.createObjectURL(resultBlob)` during render.
8. **D24 (P2 — CSP `<meta>` Warning & Missing Deployment Headers):** `CSP_PROD` `<meta>` includes `frame-ancestors 'none'` (ignored by browsers in `<meta>`, generates console warning) and no `vercel.json` exists for HTTP security headers.
9. **D25 (P2 — UX & Resilience Gaps):** No React `ErrorBoundary`; file drag-and-drop promised in UI copy (`"Drag and drop works too."`) is unimplemented; single-key tool shortcuts advertised in `ImageStudio` tooltips (`V/T/R/O/A/P/C/M/K`) are not wired; `ProjectHub` empty state still uses `<Hammer />`; `app-store.ts` toast ID uses `Math.random()`.

---

## 6. Readiness Summary (Baseline Pre-Fix)

- **Architecture Readiness:** Sound core separation (`src/engine` framework-free), strong compositor parity, needs D18/D19/D20/D21/D23 repairs.
- **Security Readiness:** Strong local-first posture, hardened ZIP & header preflight; needs `zod` upgrade/mitigation review (`GHSA-mrhx-c7xc-m3w5`), backslash check, HTTP CSP via `vercel.json`, and `SECURITY.md` public disclosure contact completion (`admin@forgegrowai.com` + GitHub Private Vulnerability Reporting).
- **Licensing Readiness:** 317/317 lockfile packages have known licenses (zero GPL/AGPL/proprietary); `mediabunny` (`MPL-2.0`) used unmodified via npm. MIT release is supportable pending formal Phase 4 verification.
- **Deployment Readiness:** Currently blocked on Windows build failure (D17) and missing `vercel.json` / Git initialization.
