# QA & Test Automation Audit — ForgeStudio 1.0.1

**Auditor:** Agent F — QA & Test Automation Engineer  
**Target:** `c:\Product\ForgeVedio editor\ForgeStudio-1.0.1-Source`  
**Scope:** `package.json`, `playwright.config.ts`, `eslint.config.js`, `tsconfig*.json`, `scripts/*.js`, `tests/unit/*.ts`, `tests/e2e/*.ts`, `QA-REPORT.md`, `BASELINE-REPOSITORY-AUDIT.md`.

---

## 1. Baseline Execution Summary (Linux vs. Windows)

| Suite / Gate | Linux (`QA-REPORT.md`) | Windows Baseline (`BASELINE-REPOSITORY-AUDIT.md`) | Root Cause / Governance Gap |
| --- | --- | --- | --- |
| `npm run typecheck` | PASS (0) | PASS (0) | Excludes `tests/e2e/` (`tsconfig.*.json`). |
| `npm run lint` | PASS (0/0) | PASS (0/0) | Ignores `tests/e2e/` (`eslint.config.js:7`). |
| `npm run contrast` | PASS (60/60) | PASS (60/60) | Misses `border-strong` on `surface` (`2.69:1` dark). |
| `npm run test:size` | PASS (7/7) | **FAIL** (`vite build` exit 1) | **D17:** `vite.config.ts:24` `.pathname` breaks `@/` on Windows. |
| `npm run test:unit` | PASS (120/120) | **FAIL** (8 failed suites, 1 partial) | **D17** breaks 8/9 suites; **D22** skips 4/7 in `package-source.test.ts`. |
| `npm run test:package` | PASS (7/7) | **PARTIAL** (3 pass, **4 skip**) | `python3` hits Windows Store stub; `unzip` outside default PATH. |
| `npm run test:e2e` | PASS (72/72 Chromium+Firefox) | Blocked by D17 + `python3` in `video-workflow.spec.ts:86` + Windows `vfr.mp4` concat path | WebKit/Safari **NOT TESTED** in baseline. |

---

## 2. User Journey Verification & Blind Spots

1. **Image Render & Export Engine (`src/engine/image/render.ts`):** **Zero unit tests** despite `.agents/rules/image.md:35`. Rotated/flipped crop fallback (`ImageStudio.tsx:596-605`), `verifyImageBlob()`, JPEG/WebP exports, and `renderImageDoc` 40 MP guard are untested.
2. **Watermark Video Cleanup (`WatermarkStudio.tsx`, `export.ts`, `inpaint-core.ts`):** **Zero E2E tests** and zero unit tests for `previousFill` temporal smoothing or `drawVideoFrame` watermark callback; completely broken in UI (D18).
3. **Memory Sink (`output.ts`):** `export-output.test.ts` writes only 2 tiny chunks; backward-seek EBML header patching, >1000 chunks, and pre-allocation cap enforcement are untested.
4. **Preflight & ZIP Hardening (`image-preflight.ts`, `hardened.ts`):** PNG high-bit `uint32` (`>= 0x80000000`) bypass, WebP `VP8 ` 14-bit masking, and ZIP backslash traversal (`..\evil.txt`) have no tests.
5. **Packager DOS Dates (`package-source.js`):** Year-2107 timestamp bug untested by `package-source.test.ts`.
6. **Project Store & Lifecycle (`project-store.ts`, `io.ts`, `VideoStudio.tsx`, `GifMaker.tsx`):** Zero unit tests for autosave races, `close()` flush, `importProjectZip` future schema/missing media, `GifEncoderClient.cancel()`, and `GifMaker` real GIF encode E2E.

---

## 3. Required Regression Test Additions Before Release

1. **Cross-Platform Packaging & Fixtures:** Update `tests/unit/package-source.test.ts` and `tests/e2e/video-workflow.spec.ts` to resolve `python3`/`python`/`py` and `unzip`/`C:\Program Files\Git\usr\bin\unzip.exe`; assert extracted ZIP entry DOS years `< 2100` (fixing D22); ensure `generate-fixtures.js` uses forward slashes in `.vfr-list.txt`.
2. **Unit Regression Tests:**
   - `tests/unit/export-output.test.ts`: `openMemorySink` >1,000 chunks, backward-seek header patching, pre-allocation cap rejection; `docRectToSourceCrop` across all 8 orientations (`0/90/180/270` × `flipH`/`flipV`); `renderImageDoc` >40 MP error; `verifyImageBlob` valid/corrupt.
   - `tests/unit/hash-and-preflight.test.ts`: PNG high-bit uint32 (`0x80000010`), WebP `VP8 ` 14-bit masked dims + start code.
   - `tests/unit/zip-hardened.test.ts` & `zip-security.test.ts`: backslash traversal (`..\evil.txt`, `\etc\passwd`) and `a/../b` rejection; `importProjectZip` future schema & missing asset errors.
   - `tests/unit/watermark-inpaint.test.ts`: `applyInpaintToRegion` context padding + temporal smoothing `previousFill` post-inpaint blend.
   - `tests/unit/gif-and-utils.test.ts` & `tests/unit/project-store.test.ts`: `GifEncoderClient.cancel()` immediate `CancelledError` & `onerror`, `project-store` autosave revision serialization + `close()` flush + `discard: true` wipe safety + drag undo coalescing.
3. **E2E Regression Tests:**
   - Watermark video cleanup workflow in `tests/e2e/workflows.spec.ts` (import video -> preview non-blank -> add region -> authorize -> export cleaned video -> verify output).
   - GIF export end-to-end (`Workflow D` extended to click `Export GIF` -> verify `GIF89a` download), rotated image crop, `Ctrl+Z` single-step undo, `VideoStudio` unmount media cleanup, and `ErrorBoundary` / rail gating checks.
4. **Static Analysis:** Check E2E TypeScript & ESLint coverage cleanly so test regressions fail fast.
