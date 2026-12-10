# ForgeStudio v1.3.0 — Independent Critical Review (`INDEPENDENT-REVIEW.md`)

This document records the **Read-Only Independent Critical Review** for each ForgeStudio `v1.3.0` milestone. Any **P0** or **P1** finding blocks entry into the subsequent milestone until fixed and re-verified.

---

## Milestone 1 (M1 — Creative Foundation)

- **Initial Reviewed Commit:** `16cd600` (`FAIL` — 2 P1s, 4 P2s logged)
- **Re-Reviewed Commit:** `e3a93f2` (`diff 16cd600..e3a93f2`, 9 files changed: `+161 / -51`)
- **Review Date:** 2026-12-10
- **Milestone Verdict:** **`PASS WITH EXPLICIT LIMITATIONS` (`APPROVED` to proceed to M2)**

### Explicit Scope Limitations (Non-Blocking for M1; Tracked for M2–M4)
1. **Engine-Only Wiring in M1:** `CommandBus`, `UnifiedSceneGraph` (`evaluateSpringZoomAt`), and `workflows/*` (`parseTemplateJson`, `parseRecipeJson`, `parseProfileJson`, `parseReportJson`) are framework-free engine modules verified by unit tests; UI integration (`CommandPalette`, `TemplateGallery`, `RecipeRunner`) and `drawVideoFrame` / multi-backend compositor integration are scoped to **M2–M4** per `MILESTONES.md`.
2. **Browser E2E & Live OPFS I/O:** Playwright E2E (`npm run test:e2e`) and live Chromium OPFS `FileSystemDirectoryHandle` writes were not executed in M1 (OPFS fallback and race guards verified in Vitest Node environment; browser E2E gates run starting in **M2**).
3. **Graft Meaning Tier:** Graft wiring graph is synced (`81` files, `656` symbols, `1719` edges), while semantic meaning tier (`graft build --deep`) is `0%` (`740` pending nodes).

---

### 1. M1 Findings Resolution & Verification (`e3a93f2`)

| ID | Severity | Component / Lines | Defect Summary | Verification at `e3a93f2` | Status |
| --- | :---: | --- | --- | --- | :---: |
| **M1-F1** | **P1** | `src/engine/commands/bus.ts:177-204` | Scratch leak + false `cleanedScratchKeys` on `ok: true` transactions | Verified `await this.resources.cleanupScratch(txId)` runs before returning `ok: true` (`cleanedScratchKeys: cleaned > 0 ? scratchKeys : []`) and inside `finally`; unit test (`command-bus-and-resources.test.ts:133-139`) asserts `opfsScratchCount === 0` on both failed and successful `opfs-scratch` transactions. | **CLOSED** |
| **M1-F2** | **P1** | `src/engine/workflows/validator.ts:26-53`; `src/engine/workflows/schemas.ts:118-145` | Check-before-normalize URL bypass + missing path-traversal / URI-scheme validation | Verified `scanUntrustedTree` normalizes (`value.trim()`) before matching `UNSAFE_STRING_PATTERNS` (`script`/`iframe`/`object`/`embed`, `javascript:`/`vbscript:`, `data:`, `\bon[a-z]{2,}=`, leading/embedded `http(s)://`/`ftp://`/`file://`, `//`, `..`, `\`, `\0`), and `safeNoPathString` blocks `/`, `\`, `..` on `recipeStepSchema.params` and `profileId` (with `z.number().finite()`). Fuzz suite (`workflow-standard.test.ts:133-159`) passes. | **CLOSED** |
| **M1-F3** | **P2** | `src/app/project-store.ts:161-173` | Silent stale-revision drop in `applyTransaction()` | Verified `applyTransaction` rejects stale commits (`get().project?.id !== current.id || revision !== startRev`) with `ok: false`, `rolledBackState: true`, and explicit error; verified by concurrency test (`command-bus-and-resources.test.ts:85-100`). | **CLOSED** |
| **M1-F4** | **P2** | `src/engine/workflows/schemas.ts:18-20`; `docs/release/1.3.0/WORKFLOW-STANDARD.md:1` | `maxNodes: 256` conflicted with 64-step / 500-item caps & `maxConcurrency` mismatch | Verified `WORKFLOW_LIMITS.maxNodes` raised to `4096` (aligned with `WORKFLOW-STANDARD.md:1`), `maxConcurrency` aligned to `2`, and 64-step recipe + 1200-placeholder node-bomb unit tests pass (`workflow-standard.test.ts:192-210`). | **CLOSED** |
| **M1-F5** | **P2** | `src/engine/scene/graph.ts:323-372` | `evaluateSpringZoomAt()` boundary jump on short/soft keyframes & `zeta > 1` branch | Verified entry/exit ramps normalize against `springStep(rampDur * 1.4)` / `springStep(rampDur * 1.6)`, `dur <= 0.01` returns identity pose cleanly, and overdamped (`zeta > 1.0001`) uses exact `cosh`/`sinh` solution; unit tests (`command-bus-and-resources.test.ts:287-296`) confirm `< 0.01` boundary continuity and overdamped convergence. | **CLOSED** |
| **M1-F6** | **P2** | `src/engine/resources/manager.ts:76-108, 173-203` | `allocateScratch` / `cleanupScratch` async race & proxy eviction ordering | Verified `allocateScratch` registers `this.scratchKeys.set(key, ...)` prior to awaiting OPFS and unlinks orphaned OPFS entries if `cleanupScratch` deleted the key mid-flight; `evictIfNeeded` prioritizes the matching cache pool (`'proxy'` vs `'bitmap'`), verified by unit test (`command-bus-and-resources.test.ts:199-206`). | **CLOSED** |

---

### 2. Direct Verification Evidence (`e3a93f2`)

All commands were executed directly in `c:\Product\ForgeVedio editor\ForgeStudio-1.0.1-Source` on Node `v24` / Windows PowerShell:

| Gate | Command | Result | Observed Output Summary |
| --- | --- | :---: | --- |
| **Typecheck** | `npm run typecheck` | **PASS** | `tsc -b --pretty` exited `0` (`0` errors). |
| **Lint** | `npm run lint` | **PASS** | `eslint .` exited `0` (`0` errors, `0` warnings). |
| **M1 + Schema Unit Suite** | `npx vitest run tests/unit/command-bus-and-resources.test.ts tests/unit/workflow-standard.test.ts tests/unit/schema.test.ts` | **PASS** | `3` files, `21/21` tests passed (`workflow-standard.test.ts` 6/6, `command-bus-and-resources.test.ts` 6/6, `schema.test.ts` 9/9). |
| **Full Unit Suite (`v1.2.0` Regression Check)** | `npx vitest run` | **PASS** | `15` files, `172/172` tests passed (`0` regressions on `v1.2.0` unit tests). |
| **Bundle Size Budget** | `npm run test:size` | **PASS** | `app core`: `337.2 KB / 400 KB`; `vendor-react`: `205.3 KB / 350 KB`; `vendor-ui`: `112.7 KB / 250 KB`; `vendor-media`: `597.0 KB / 800 KB`; `vendor-misc`: `142.8 KB / 200 KB`; `workers`: `34.3 KB / 40 KB`; `total assets`: `1426.4 KB / 1500 KB`. |

---

### 3. Graft MCP Trace & Wiring Observations (`e3a93f2`)

- **Graph Freshness (`graft_check_freshness`):**
  - Wiring graph is in sync with the updated source (`graph check: OK`; meaning tier `0%` — `740` pending nodes, `graft/manifest.json` absent).
- **Wiring Verification (`graft_file_api`, `graft_trace_calls`, `graft_find_all`):**
  - **`MediaResourceManager` (`src/engine/resources/manager.ts`):** Wired into `src/engine/media/bitmap-cache.ts`, `src/engine/projects/io.ts` (`deleteProjectCascade`), and `src/engine/commands/bus.ts` (`sharedCommandBus`).
  - **`CommandBus` (`src/engine/commands/bus.ts`):** Wired into `src/app/project-store.ts` (`previewTransaction`, `applyTransaction`).
  - **`v1.2.0` Compatibility & CSP:** `SCHEMA_VERSION = 1` unchanged in `src/engine/projects/schema.ts`, with `z.config({ jitless: true })` active globally across project and workflow Zod schemas.


---

## Milestone 2 (M2 — Templates, Visual-to-Code Recipes, Batch Runner, Command Palette & Telemetry Pill)

- **Initial Reviewed Commit:** `b34f6b9` (`FAIL` — 2 P1s, 2 P2s logged)
- **Re-Reviewed Commit:** `81e76e5` (`diff b34f6b9..81e76e5`, 5 files changed: `+255 / -40`)
- **Review Date:** 2026-12-10
- **Milestone Verdict:** **`PASS WITH EXPLICIT LIMITATIONS` (`APPROVED` to proceed to M3)**

### Explicit Scope Limitations & Carry-Forward Watchlist
1. **Batch Runner Scope (`image` + `watermark`):** `defaultRecipeStepExecutor()` executes decoded image operations (`watermark.clean`, `image.crop`, `image.resize`, `image.adjust`, `image.export`, `qa.verifyMedia`) and loudly fails (`status: 'failed'`) on `video.*` / `gif.create` steps in batch mode with an explicit UI warning banner (`RecipeRunnerPanel.tsx:271-275`).
2. **Cross-Reload Checkpoint Artifacts:** `LocalStorageCheckpointStore` persists verified `(recipeHash, itemId, inputSha256, outputSha256)` metadata across reloads while processed output bytes reside in an in-memory LRU (`sessionArtifacts`, max `24`); after a full reload, resumed items skip re-processing cleanly without serving raw input bytes (`"Skipped (hash verified)"`).
3. **Bundle Size Headroom Watch (`M2-F3`):** `total assets` stands at `1476.5 KB / 1500 KB` (`23.5 KB` remaining under `scripts/check-size.js` for M3 + M4; `app core` is `344.1 / 400 KB`). M3/M4 must maintain strict lazy splitting and shared helpers without weakening budgets.

---

### 1. M2 Findings Resolution & Verification (`81e76e5`)

| ID | Severity | Component / Lines | Defect Summary | Verification at `81e76e5` | Status |
| --- | :---: | --- | --- | --- | :---: |
| **M2-F1** | **P1** | `src/engine/workflows/recipe-runner.ts:164-313`; `src/features/workflows/RecipeRunnerPanel.tsx:92, 271-275` | Fake no-op `passed: true` execution for 11/14 recipe ops & non-image inputs | Verified real RGBA pixel transforms for `image.crop`, `image.resize` (bilinear), `image.adjust`, `image.export`, `watermark.clean` (all throwing if `!state.imageData`), strict buffer/dimension check in `qa.verifyMedia`, and loud throw (`status: 'failed'`) on unsupported video/GIF ops; `m2-workflows.test.ts:147-182` verifies crop+resize pixels, `video.export` failure, and missing `imageData` failure. | **CLOSED** |
| **M2-F2** | **P1** | `src/engine/workflows/recipe-runner.ts:32-140, 377-437`; `src/features/workflows/RecipeRunnerPanel.tsx:50, 324-330` | Checkpoint resume outputted raw uncleaned input bytes while claiming processed `outputSha256` | Verified `CheckpointStore.getOutput` / `setOutput` validates `a.outputSha256 === hit.outputSha256` before populating `outputs`; when unavailable across reloads (`getOutput` undefined), `outputs` omits the item and UI renders `"Skipped (hash verified)"` rather than serving raw input bytes. `decodeFileToBatchItem` uses deterministic `${name}::${digest}` IDs. Verified by `m2-workflows.test.ts:209-227`. | **CLOSED** |
| **M2-F3** | **P2** | `scripts/check-size.js`; `vite build` | Bundle headroom tightened (`1476.5 KB / 1500 KB`) | Budget passes at `81e76e5` with `23.5 KB` remaining; tracked as an explicit carry-forward constraint for M3 + M4. | **MONITORED** |
| **M2-F4** | **P2** | `src/engine/workflows/validator.ts:39-53`; `src/engine/workflows/templates.ts:210-214, 247`; `src/features/workflows/RecipeRunnerPanel.tsx:42-48, 249` | Placeholder sanitization parity, ImageDoc X scaling, & eager full-file read | Verified `assertSafeWorkflowString` shared across `validator.ts` and `templates.ts` (`applyTemplateToProject`), `* 0.2` X factor removed (centered at `600px` on `1200x1200`), and `decodeFileToBatchItem` enforces `image/*` + `50 MB` limit (`MAX_BATCH_FILE_BYTES`). Verified by `m2-workflows.test.ts:70-80`. | **CLOSED** |

---

### 2. Direct Verification Evidence (`81e76e5` + `b34f6b9` Baseline)

All commands were executed directly in `c:\Product\ForgeVedio editor\ForgeStudio-1.0.1-Source` on Node `v24` / Windows PowerShell:

| Gate | Command | Commit | Result | Observed Output Summary |
| --- | --- | :---: | :---: | --- |
| **Typecheck** | `npm run typecheck` | `81e76e5` | **PASS** | `tsc -b --pretty` exited `0` (`0` errors). |
| **Lint** | `npm run lint` | `81e76e5` | **PASS** | `eslint .` exited `0` (`0` errors, `0` warnings). |
| **M2 Unit & Security Suite** | `npx vitest run tests/unit/m2-workflows.test.ts` | `81e76e5` | **PASS** | `1` file, `4/4` tests passed (templates, visual-to-code, crop/resize/watermark batch, checkpoint output hash match, reload omission, unsupported step failures). |
| **Bundle Size Budget** | `npm run test:size` | `81e76e5` | **PASS** | `app core`: `344.1 KB / 400 KB`; `vendor-react`: `205.3 KB / 350 KB`; `vendor-ui`: `114.9 KB / 250 KB`; `vendor-media`: `597.0 KB / 800 KB`; `vendor-misc`: `142.8 KB / 200 KB`; `workers`: `34.3 KB / 40 KB`; `total assets`: `1476.5 KB / 1500 KB` (`23.5 KB` headroom). |
| **M2 E2E (Chromium & Firefox)** | `npx playwright test tests/e2e/m2-automation.spec.ts` | `81e76e5` | **PASS** | `2/2` passed (`1` Chromium + `1` Firefox; Telemetry Pill, Template Gallery, `Ctrl+K` CommandBus + Undo, Batch Runner + Checkpoint Resume, `0` external network requests). |
| **Full Unit + Contrast + Shell E2E** | `npm run test:unit`, `npm run contrast`, `app-shell.spec.ts` | `b34f6b9` | **PASS** | `16` files / `176` unit tests passed; `62/62` WCAG 2.2 AA contrast pairs passed; `34/34` shell E2E tests passed (`17` Chromium + `17` Firefox). |

---

### 3. Graft MCP Trace & Architectural Observations (`81e76e5`)

- **Graph Freshness (`graft_check_freshness`):**
  - Wiring graph is in sync with source (`graph check: OK`; meaning tier `0%` — `803` pending nodes).
- **Wiring & Boundary Verification (`graft_file_api`, `graft_trace_calls`):**
  - **Pure Engine Boundary Preserved:** `templates.ts`, `visual-to-code.ts`, and `recipe-runner.ts` reside cleanly under `src/engine/workflows/` with zero React or `src/features/` imports; shared `assertSafeWorkflowString` is wired cleanly from `validator.ts` into `templates.ts`.
  - **No Unauthorized IDB Schema Mutation:** `src/engine/storage/db.ts` was untouched (`forgestudio` IDB object stores remain `projects`, `assets`, `thumbs`). `LocalStorageCheckpointStore` isolates batch checkpoint metadata in `localStorage` (`forgestudio:batch-checkpoints-v1`).
  - **Lazy Code Splitting:** `TemplateGalleryModal`, `RecipeRunnerModal`, and `CommandPaletteModal` are lazy-loaded via `React.lazy()` + `Suspense` in `src/app/App.tsx`, keeping `app core` at `344.1 KB / 400 KB`.


---

## Milestone 3 (M3 — Timeline v2, Broadcast Audio DSP, Pre-Export Quality Gate & NLE Shortcuts)

- **Initial Reviewed Commit:** `9845f85` (`FAIL` — 1 P1, 4 P2s logged)
- **Re-Reviewed Commit:** `2c52336` (`diff 9845f85..2c52336`, 4 files changed: `+422 / -255`)
- **Review Date:** 2026-12-10
- **Milestone Verdict:** **`PASS WITH EXPLICIT LIMITATIONS` (`APPROVED` to proceed to M4)**

### Explicit Scope Limitations & Carry-Forward Watchlist
1. **Critical Bundle Budget Watch (`M3-F5`):** `total assets` stands at `1491.2 KB / 1500 KB` (**only `8.8 KB` remaining** under `scripts/check-size.js` for M4; `app core` is `358.4 / 400 KB`). M4 must fit its multi-backend compositor (`WebGPU -> WebGL2 -> Canvas2D`) within `8.8 KB` or optimize existing bundle weight without modifying `scripts/check-size.js`.
2. **Silence Scan & Waveform Limits (`M3-F2` / `M3-F4`):** Waveform preview decodes `doc.audioClips` up to `30 MB` (`VideoStudio.tsx:272`), and `handleAutoTrimSilence` scans `doc.clips[0]` up to `100 MB` (`VideoStudio.tsx:1463`) failing loudly above the cap.
3. **Export QA Sampling Scope (`M3-F3`):** `VideoExportDialog` renders 3 sampled frames (`0.1`, `0.5`, `0.9` of `duration`) via `drawVideoFrame` into `runPreExportQualityGate(doc, { sampleFrames })`; `measuredTruePeakDbtp` is enforced during export by `StreamingTruePeakLimiter`.

---

### 1. M3 Findings Resolution & Verification (`2c52336`)

| ID | Severity | Component / Lines | Defect Summary | Verification at `2c52336` | Status |
| --- | :---: | --- | --- | --- | :---: |
| **M3-F1** | **P1** | `src/engine/audio/dsp.ts:125-271`; `src/engine/video/export.ts:549-619` | Per-10s-window audio normalization caused step-gain jumps & broke integrated BS.1770 loudness | Verified two-pass O(1)-PCM `mixAudioWindows()` using `StreamingLoudnessMeter` (continuous biquad state + 100ms sub-energies across windows -> single uniform `globalGainLin`) and `StreamingTruePeakLimiter` (continuous `env` across windows). `m3-dsp-qa.test.ts:47-72` verifies `StreamingLoudnessMeter` matches contiguous measurement to `4` decimal places and `StreamingTruePeakLimiter` keeps `< 0.1` continuity across window split. | **CLOSED** |
| **M3-F2** | **P2** | `src/features/video-editor/VideoStudio.tsx:263-293, 931-945` | Fake pseudo-hash waveform bars in Timeline v2; `computeWaveformPeaks()` unused | Verified `graft_find_all` shows `VideoStudio.tsx:277` now calls `computeWaveformPeaks(chans, 24)` (`blob.size <= 30 MB`), rendering real waveform bars or a flat baseline `<line>` before decode (zero fake modulo bars). | **CLOSED** |
| **M3-F3** | **P2** | `src/features/video-editor/VideoStudio.tsx:1681-1698, 1935-1941` | `VideoExportDialog` called `runPreExportQualityGate(doc)` without `sampleFrames` | Verified `VideoExportDialog` renders 3 sampled `64x36` frames (`0.1`, `0.5`, `0.9` of `duration`) via `drawVideoFrame()` and passes `sampleFrames` to `runPreExportQualityGate(doc, { sampleFrames })`. | **CLOSED** |
| **M3-F4** | **P2** | `src/features/video-editor/VideoStudio.tsx:1463-1479`; `src/engine/audio/dsp.ts:103-118, 250-263` | Unbounded `handleAutoTrimSilence` read, no-op toast, & `0.5*(a+b)*1.12` lookahead | Verified `100 MB` safety limit (`VideoStudio.tsx:1463`), `silences.length === 0 || splitClips.length <= 1` guard before mutating/toasting (`VideoStudio.tsx:1472`), and exact 4x Lanczos-4 `sampleTruePeakAbs()` inside `StreamingTruePeakLimiter.processWindow()`. | **CLOSED** |
| **M3-F5** | **P2** | `scripts/check-size.js`; `vite build` | Critical bundle headroom (`1491.2 KB / 1500 KB`) | Passes at `2c52336` with **`8.8 KB`** total remaining; must be actively managed in M4. | **MONITORED** |

---

### 2. Direct Verification Evidence (`2c52336` + `9845f85` Baseline)

All commands were executed directly in `c:\Product\ForgeVedio editor\ForgeStudio-1.0.1-Source` on Node `v24` / Windows PowerShell:

| Gate | Command | Commit | Result | Observed Output Summary |
| --- | --- | :---: | :---: | --- |
| **Typecheck** | `npm run typecheck` | `2c52336` | **PASS** | `tsc -b --pretty` exited `0` (`0` errors). |
| **Lint** | `npm run lint` | `2c52336` | **PASS** | `eslint .` exited `0` (`0` errors, `0` warnings). |
| **M3 DSP + QA Unit Suite** | `npx vitest run tests/unit/m3-dsp-qa.test.ts` | `2c52336` | **PASS** | `1` file, `5/5` tests passed (includes streaming multi-window BS.1770 equality, cross-window `StreamingTruePeakLimiter` continuity, `fs/4` 4x inter-sample peak, silence split, QA gate). |
| **Bundle Size Budget** | `npm run test:size` | `2c52336` | **PASS** | `app core`: `358.4 KB / 400 KB`; `vendor-react`: `205.3 KB / 350 KB`; `vendor-ui`: `115.3 KB / 250 KB`; `vendor-media`: `597.0 KB / 800 KB`; `vendor-misc`: `142.8 KB / 200 KB`; `workers`: `34.3 KB / 40 KB`; `total assets`: `1491.2 KB / 1500 KB` (`8.8 KB` remaining). |
| **M3 E2E (Chromium & Firefox)** | `npx playwright test tests/e2e/m3-timeline-dsp.spec.ts` | `2c52336` | **PASS** | `2/2` passed (`1` Chromium + `1` Firefox; Spring Zoom track, `L`/`S` shortcuts, `-14 LUFS` DSP profile, inspector toggle, Pre-Export QA dialog, `0` external requests). |
| **Timeline Unit + Layout E2E** | `timeline-model.test.ts`, `app-shell.spec.ts -g "video studio\|360px: video"` | `9845f85` | **PASS** | `25/25` timeline unit tests passed; `6/6` layout E2E tests passed (`3` Chromium + `3` Firefox across `360px`, `1280x720`, `1366x768`). |

---

### 3. Graft MCP Trace & Architectural Observations (`2c52336`)

- **Graph Freshness (`graft_check_freshness`):**
  - Wiring graph is in sync with source (`graph check: OK`; meaning tier `0%` — `833` pending nodes).
- **Wiring & Single-Compositor Verification (`graft_file_api`, `graft_find_all`):**
  - **Preview = Export Parity Preserved:** `drawVideoFrame()` (`src/engine/video/video-frame.ts:64-73`) evaluates `evaluateSpringZoomAt` inside the single shared compositor used by `VideoStudio` preview, `VideoExportDialog` QA sampling, and `exportVideo`.
  - **Real Waveform Wiring Confirmed:** `graft_find_all("computeWaveformPeaks")` confirms production wiring in `VideoStudio.tsx:277`.
  - **Pure Engine Boundary Preserved:** `StreamingLoudnessMeter`, `StreamingTruePeakLimiter`, and `runPreExportQualityGate` remain framework-free under `src/engine/`.
