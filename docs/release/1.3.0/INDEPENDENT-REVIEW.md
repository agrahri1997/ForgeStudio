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


---

## Milestone 4 (M4 — Progressive Multi-Backend Compositor, Stress Tests, Benchmarks & 1.3.0 Web Release Polish)

- **Reviewed Commit:** `e3ce99b` (`diff a305acc..e3ce99b`, 9 files changed: `+522 / -4`)
- **Review Date:** 2026-12-11
- **Milestone Verdict:** **`PASS WITH EXPLICIT LIMITATIONS` (`APPROVED` for `v1.3.0` Web Release / entry to M5)**

### Explicit Scope Limitations (Non-Blocking for M4; Documented Honestly)
1. **Single-Compositor Parity via Canvas2D (`SceneCompositor.renderFrame`):** `SceneCompositor` (`src/engine/render/backend.ts:64-177`) performs runtime `WebGPU -> WebGL2 -> Canvas2D` capability probing (`detectRenderBackend`), WebGL2 context + shader-link health verification (`ensureGl2` compiling `GL2_VS`/`GL2_FS` and checking `gl.isContextLost()`), and deterministic device-loss fallback via `mediaResourceManager`, while delegating actual frame compositing to `drawVideoFrame()` (`backend.ts:168`). Neither a WebGPU render pipeline nor a WebGL2 quad draw (`gl.drawArrays`) currently rasterizes video pixels; `exportVideo` (`src/engine/video/export.ts:357`) and `VideoExportDialog` (`VideoStudio.tsx:1693`) continue calling `drawVideoFrame()` directly, preserving the `AGENTS.md` **Preview = Export** single-compositor invariant (`0.0` backend pixel divergence).
2. **Benchmark Workload Scope (`scripts/benchmark-v130.mjs` / `BENCHMARK-REPORT.md`):** `BENCHMARK-REPORT.md` accurately reports only the 3 actually measured micro-workloads (Canvas2D 720p composite, WebGL2 720p `texImage2D` + `clear` under headless SwiftShader Vulkan, and Node V8 10s @ 48 kHz mono biquad filter loop) with explicit disclosure of `0.1 ms` `performance.now()` quantization, deferred Canvas2D recording, and software SwiftShader emulation.
3. **Full Regression Scope Attribution:** In this M4 independent review pass, the reviewer directly executed `npm run typecheck`, `npm run lint`, `npx vitest run tests/unit/m4-compositor-stress.test.ts`, `npm run test:size`, `npm run contrast`, and `node scripts/benchmark-v130.mjs` against the `e3ce99b` workspace (working tree also held 14 unstaged trailing-newline-only diffs with zero semantic delta); full `185/185` unit, `94/94` E2E (Chromium + Firefox), and `7/7` package checks were reported by the orchestrator at `e3ce99b` and not re-executed in this review turn.

---

### 1. M4 Audit Findings (`e3ce99b`)

**Summary:** `0` **P0**, `0` **P1**, `4` **P2** findings. No blocking defects found.

| ID | Severity | Component / Lines | Finding & Technical Evidence | Recommendation / Status |
| --- | :---: | --- | --- | --- |
| **M4-F1** | **P2** | `src/engine/render/backend.ts:28-53, 102-170` | **WebGPU `device.lost` & WebGL2 Draw Path Not Wired:** `detectRenderBackend()` checks `navigator.gpu.requestAdapter()` without requesting a `GPUDevice`, and `SceneCompositor` does not attach a `device.lost` promise listener or `webglcontextlost` event listener (`gl.isContextLost()` is polled synchronously inside `renderFrame()` only when `backend === 'webgl2'`). Additionally, `ensureGl2()` allocates a `doc.width × doc.height` WebGL2 context and compiles/links `GL2_VS`/`GL2_FS` (`backend.ts:56-62, 102-134`) without uploading textures or issuing `drawArrays`, using a GPU context slot solely as a health probe before `drawVideoFrame()`. | **OPEN (P2 — Non-Blocking):** Explicitly documented in Scope Limitation #1; hook `GPUDevice.lost` / `webglcontextlost` or skip idle offscreen GL context allocation when Canvas2D compositing is active. |
| **M4-F2** | **P2** | `src/app/TelemetryPill.tsx:27, 102, 105` | **Telemetry Pill Shows Static Probe vs Active Downgraded Backend:** `TelemetryPill` calls `detectRenderBackend()` on dialog open (`TelemetryPill.tsx:27`) rather than reading `SceneCompositor.activeBackend`. After a runtime device-loss downgrade, `GPU resets: {snap.gpuDeviceLostCount}` increments accurately (`line 105`), but the backend label (`line 102`) still reflects raw browser capability rather than the active downgraded tier. | **OPEN (P2 — Non-Blocking):** Expose active compositor backend state on `MediaResourceManager` or `app-store` in a future patch if live UI downgrade reflection is desired. |
| **M4-F3** | **P2** | `tests/unit/m4-compositor-stress.test.ts:65-82, 25-63` | **Synthetic `computeFrameMae` Test & Singleton Counter Leakage:** `verifies visual equivalence MAE <= 3.0` (`lines 65-82`) builds synthetic `Uint8ClampedArray` buffers with hardcoded `±1` LSB deltas rather than rendering a `VideoDoc` across two backends; also, `mediaResourceManager.onGpuDeviceLost(...)` (`lines 37, 39`) mutates the global singleton without `resetAll()` in `afterEach`. | **OPEN (P2 — Non-Blocking):** Acceptable under single-compositor Canvas2D parity (`0.0` actual MAE); add `afterEach(() => mediaResourceManager.resetAll())` for test hygiene. |
| **M4-F4** | **P2** | `scripts/benchmark-v130.mjs:5-8, 107-131`; `scripts/check-size.js` | **Benchmark Header Comment Mismatch & Tight Bundle Headroom (`6.2 KB`):** `benchmark-v130.mjs` header comments (`lines 5-8`) list 4 workloads (`Star-Alpha`, `4x Lanczos-4`, `64-step DAG`) whereas the script measures 3 kernels (`Canvas2D 720p`, `WebGL2 texImage2D+clear`, mono biquad loop where `chR` at `line 110` is unused) — `BENCHMARK-REPORT.md` itself honestly reports only the 3 measured workloads. Meanwhile `total assets` stands at **`1493.8 KB / 1500 KB`** (`6.2 KB` remaining). | **OPEN (P2 — Non-Blocking):** `BENCHMARK-REPORT.md` makes no unmeasured claims; keep M5 Chrome Extension strictly isolated in `dist-extension/` (`0 KB` added to `dist/`). |

---

### 2. Direct Verification Evidence (`e3ce99b`)

All checks below were executed directly in `c:\Product\ForgeVedio editor\ForgeStudio-1.0.1-Source` on Windows 10 (`v24.2.0` Node / PowerShell):

| Gate | Command | Result | Observed Output Summary |
| --- | --- | :---: | --- |
| **Typecheck** | `npm run typecheck` | **PASS** | `tsc -b --pretty` exited `0` (`0` errors). |
| **Lint** | `npm run lint` | **PASS** | `eslint .` exited `0` (`0` errors, `0` warnings). |
| **M4 Compositor & Stress Unit Suite** | `npx vitest run tests/unit/m4-compositor-stress.test.ts` | **PASS** | `1` file, `4/4` tests passed (`28 ms`; backend priority chain, simulated WebGPU→WebGL2→Canvas2D device-loss recovery, `computeFrameMae <= 3.0`, 60-frame LRU cap + cancel cleanup + malformed recipe rejection). |
| **Bundle Size Budget** | `npm run test:size` | **PASS** | `app core`: `361.0 KB / 400 KB`; `vendor-react`: `205.3 KB / 350 KB`; `vendor-ui`: `115.3 KB / 250 KB`; `vendor-media`: `597.0 KB / 800 KB`; `vendor-misc`: `142.8 KB / 200 KB`; `workers`: `34.3 KB / 40 KB`; `total assets`: **`1493.8 KB / 1500 KB`** (`6.2 KB` headroom). |
| **WCAG 2.2 AA Contrast** | `npm run contrast` | **PASS** | `62` pairs checked, `0` failures. |
| **Benchmark Reproducibility** | `node scripts/benchmark-v130.mjs` | **PASS** | Reproduced on local hardware (`win32 10.0.19045 x64`, AMD Ryzen 5 2500U, Chromium `159.0.8154.6`, SwiftShader): Canvas2D 720p `p50 = 0 ms / p95 = 0.2 ms` (`max = 146.5 ms`); WebGL2 720p `p50 = 4.9 ms / p95 = 10.1 ms`; Audio biquad 10s @ 48 kHz `p50 = 2.91 ms / p95 = 30.146 ms`. |
| **Release Polish Inspection** | `package.json`, `THIRD_PARTY_NOTICES.txt`, `CHANGELOG.md` | **PASS** | `package.json` `"version": "1.3.0"`; `public/THIRD_PARTY_NOTICES.txt` updated to `FORGESTUDIO 1.3.0` (MIT + `mediabunny v1.66.5` MPL-2.0 §3.2(a) + `lucide-react` ISC intact); `CHANGELOG.md` `[1.3.0] - 2026-12-10` complete. |

---

### 3. Graft MCP Trace & Architectural Observations (`e3ce99b`)

- **Graph Freshness (`graft_check_freshness`):**
  - After initial stale notice (`2` files) resolved by Graft auto-refresh (`7` files synced), `graft_check_freshness` confirmed `graph check: OK — the wiring graph is in sync with the code` (`854` nodes pending semantic meaning tier; `graft/manifest.json` absent).
- **Wiring & Boundary Verification (`graft_find_code`, `graft_trace_calls`, `graft_find_all`):**
  - **`detectRenderBackend`:** Wired into `TelemetryPill` (`src/app/TelemetryPill.tsx:27`) and `VideoStudio` (`src/features/video-editor/VideoStudio.tsx:263`), with unit coverage in `tests/unit/m4-compositor-stress.test.ts`.
  - **`SceneCompositor`:** Wired into `VideoStudio` (`VideoStudio.tsx:261, 320`), subscribing to `mediaResourceManager.subscribeDeviceLost` (`backend.ts:78`) and cleanly disposing on unmount (`VideoStudio.tsx:265`).
  - **Single-Compositor Invariant Preserved:** `graft_trace_calls("drawVideoFrame")` confirms all three render sites (`SceneCompositor.renderFrame` at `backend.ts:168`, `exportVideo` at `export.ts:357`, and `VideoExportDialog` at `VideoStudio.tsx:1693`) execute through the single shared `drawVideoFrame()` engine.
  - **Pure Engine Boundary Preserved:** `src/engine/render/backend.ts` imports zero React or `src/features/` modules.


---

## Milestone 5 (M5 — Decoupled MV3 Chrome Extension Companion & v1.3.0 Final Release Sign-Off)

- **Reviewed Commit:** `857a98b` (`diff e6c1411..857a98b`: `17` files changed, `+1077 / -41`; full release diff `origin/main..857a98b`: `61` files changed, `+7450 / -154`)
- **Review Date:** 2026-12-11
- **Milestone 5 Verdict:** **`PASS WITH EXPLICIT LIMITATIONS`**
- **Final Pre-Preview Release Recommendation (`v1.3.0`):** **`PASS WITH EXPLICIT LIMITATIONS` (`APPROVED` for Vercel Preview deployment & PR review to `main`, subject to `RELEASE-CHECKLIST.md` Founder smoke check of unpacked `dist-extension/` and Vercel Preview URL)**

### Explicit Scope Limitations (M5 & Full `v1.3.0` Release)
1. **Extension E2E Test Harness (`m5-extension.spec.ts`):** Playwright verifies the compiled `dist-extension/popup.html` + `popup.js` + `popup.css` over `127.0.0.1` in Chromium and Firefox (with `localStorage` / `<a download>` fallback when `chrome.*` extension APIs are absent) rather than launching Chromium with `--load-extension=dist-extension`; live `chrome.contextMenus` / `chrome.action.openPopup` / `chrome.downloads.download` API behavior is verified statically (`background.ts`, `m5-extension.test.ts`) and queued for Founder unpacked extension smoke testing per `RELEASE-CHECKLIST.md:22`.
2. **Carried-Forward Release Scope (`M1`–`M4`):** Batch Recipe Runner handles image + watermark operations only (`video.*` / `gif.create` fail loudly with guidance); cross-reload batch checkpoint resumes omit raw uncleaned bytes (`"Skipped (hash verified)"`); `SceneCompositor` runs WebGPU/WebGL2 probing, WebGL2 context/shader health checks, and deterministic device-loss fallback while rasterizing via `drawVideoFrame()` (`0.0` Preview=Export divergence); full `186/186` unit and `96/96` E2E gates were run by the orchestrator at `857a98b` (this review pass directly re-ran the full M5, security, typecheck, lint, contrast, size, packaging, and extension E2E gates).

---

### 1. M5 & Release Audit Findings (`857a98b`)

**Summary:** `0` **P0**, `0` **P1**, `4` **P2** findings. Zero MV3 security, privacy, or regression blockers found.

| ID | Severity | Component / Lines | Finding & Technical Evidence | Recommendation / Status |
| --- | :---: | --- | --- | --- |
| **M5-F1** | **P2** | `scripts/build-extension.js:25-44` | **Unused Web `public/` Assets Copied into `dist-extension/`:** `bundleEntry()` invokes Vite `build({ configFile: false, root, ... })` without `publicDir: false`, causing Vite's default `public/` copy to place `icons/social-preview.png` (`204,944 B`), `manifest.webmanifest` (`792 B`), `icons/apple-touch-180.png` (`6,472 B`), and `icons/brand-mark-64.webp` (`2,504 B`) into `dist-extension/` (making `ForgeStudio-Chrome-Extension-1.3.0.zip` `232.3 KB` instead of `~25 KB`). Zero security or runtime impact (`dist-extension/` adds `0 KB` to web `dist/`). | **OPEN (P2 — Non-Blocking):** Add `publicDir: false` to `bundleEntry()` before Chrome Web Store upload to slim the ZIP to core extension files + `THIRD_PARTY_NOTICES.txt`. |
| **M5-F2** | **P2** | `extensions/chrome/popup.ts:139-158, 228-245`; `extensions/chrome/popup.css:219-227` | **Missing Corrupt-Image `try/catch` / Dimension Cap & Minor Popup UI Polish:** `loadImageFile()` checks `file.size <= 50 MB` without catching `createImageBitmap(file)` decode errors or capping pixel count (`40 MP` / `8192px` side). Visually (`extension-popup-dark.png`), switching to `Convert & Resize` leaves `#statusText` showing the previous watermark status (`Sparkle detected (96%) · optical`), and `#optQuality` slider uses browser default blue accent instead of `var(--accent)`. | **OPEN (P2 — Non-Blocking):** Wrap `createImageBitmap` in `try/catch` + enforce `40 MP` cap, hide/update `#statusText` on the Optimize tab, and add `accent-color: var(--accent)` on `input[type="range"]`. |
| **M5-F3** | **P2** | `docs/review/FEATURE_VERIFICATION_MATRIX.md:30, 35`; `docs/release/1.3.0/WORKFLOW-STANDARD.md:31` | **Stale Figures in Verification Matrix & Checkpoint Storage Label:** `FEATURE_VERIFICATION_MATRIX.md:30, 35` retains older `v1.1.0`/`v1.2.0` numbers (`86/86` privacy assertions and `total 1260.9 / 1500 KB`) while `QA-REPORT.md:14-15` and `RELEASE-CHECKLIST.md:16` accurately reflect `v1.3.0` (`96/96` E2E, `1493.8 / 1500 KB`). `WORKFLOW-STANDARD.md:31` references IndexedDB/memory checkpoints whereas `LocalStorageCheckpointStore` persists hash metadata in `localStorage`. | **OPEN (P2 — Non-Blocking):** Align `FEATURE_VERIFICATION_MATRIX.md` lines 30/35 and `WORKFLOW-STANDARD.md:31` in doc polish. |
| **M5-F4** | **P2** | `tests/e2e/m5-extension.spec.ts:24-59`; `extensions/chrome/background.ts` | **MV3 Service Worker Not Loaded via `--load-extension` in Playwright:** `m5-extension.spec.ts` tests compiled `dist-extension/` UI over `127.0.0.1`; `chrome.contextMenus` and `chrome.downloads.download` are audited statically and verified via `m5-extension.test.ts`, pending Founder unpacked load in Chromium (`RELEASE-CHECKLIST.md:22`). | **OPEN (P2 — Non-Blocking):** Tracked in `RELEASE-CHECKLIST.md` Founder Follow-Up Action #1. |

---

### 2. Direct Verification Evidence (`857a98b`)

All checks below were executed directly in `c:\Product\ForgeVedio editor\ForgeStudio-1.0.1-Source` on Windows 10 (`Node v24.2.0` / PowerShell):

| Gate | Command | Result | Observed Output Summary |
| --- | --- | :---: | --- |
| **Dependency Security** | `npm audit --audit-level=high` | **PASS** | `found 0 vulnerabilities` (zero new runtime dependencies in `v1.3.0`). |
| **Extension Build & Decoupling** | `npm run build:extension` | **PASS** | Built unpacked `dist-extension/` (`background.js` `791 B`, `popup.js` `26,735 B`) + `ForgeStudio-Chrome-Extension-1.3.0.zip` (`232.3 KB`, `sha256=a78371dac7fd920e...`); `0 KB` added to web `dist/`, excluded by `.gitignore` and `package-source.js`. |
| **Typecheck** | `npm run typecheck` | **PASS** | `tsc -b --pretty` exited `0` (`0` errors). |
| **Lint** | `npm run lint` | **PASS** | `eslint .` exited `0` (`0` errors, `0` warnings). |
| **WCAG 2.2 AA Contrast** | `npm run contrast` | **PASS** | `62` pairs checked, `0` failures (Warm Oat Light + Midnight Graphite Dark). |
| **Bundle Size Budget** | `npm run test:size` | **PASS** | `app core`: `361.0 / 400 KB`; `vendor-react`: `205.3 / 350 KB`; `vendor-ui`: `115.3 / 250 KB`; `vendor-media`: `597.0 / 800 KB`; `vendor-misc`: `142.8 / 200 KB`; `workers`: `34.3 / 40 KB`; `total assets`: **`1493.8 / 1500 KB`** (`7/7` unmodified budgets). |
| **M5 Security & Source Packaging Units** | `npx vitest run tests/unit/m5-extension.test.ts tests/unit/package-source.test.ts` | **PASS** | `2` files, `8/8` tests passed (`m5-extension.test.ts` 1/1: MV3 permissions `['activeTab','contextMenus','downloads','storage']`, no `host_permissions`, CSP `script-src 'self'; object-src 'self';`, zero `eval`/`Function`/`fetch('http...')`, `extractZipLimited` verified; `package-source.test.ts` 7/7: `unzip -t`, Python `testzip`, SHA-256, excludes `dist-extension` & `.zip`). |
| **M5 Extension E2E (Chromium + Firefox)** | `npx playwright test tests/e2e/m5-extension.spec.ts` | **PASS** | `2/2` passed (`3.0s` Chromium + `5.6s` Firefox; `0 external` badge, SynthID/C2PA disclosure, fixture cleanup, rights gate disabled→enabled, Optical finish, Optimize `800×600` size readout, Light/Dark toggle, `0` external requests). |
| **Compiled JS Static Scan** | `Select-String` on `dist-extension\popup.js`, `background.js` | **PASS** | Zero `eval(`, `new Function`, `fetch(`, `XMLHttpRequest`, `WebSocket`, or `<all_urls>`. Only URL string is `https://studio.forgegrowai.com/` inside user-triggered `chrome.tabs.create` (`background.js`). |
| **Visual Screenshot Inspection** | `artifacts/1.3.0/visual/*.png` (`web-hub-{light,dark}.png`, `extension-popup-{light,dark}.png`) | **PASS** | Visually inspected all 4 PNGs: Warm Oat Light & Midnight Graphite Dark themes cohesive, balanced grids/cards, crisp contrast, zero overlap/clipping, rights checkbox & SynthID/C2PA notice visible. |

---

### 3. Graft MCP Trace & Final Release Sign-Off (`origin/main..857a98b`)

- **Graph Freshness (`graft_check_freshness`):**
  - After initial stale report (`41` items) resolved by Graft auto-refresh, `graft_check_freshness` confirmed `graph check: OK — the wiring graph is in sync with the code` (`910` nodes pending semantic meaning tier).
- **Shared Engine Reuse Confirmed (`graft_find_all`, `graft_trace_calls`):**
  - **`star-alpha.ts` (`detectImageSparkle`, `removeWithAlphaMap`):** Directly imported by `extensions/chrome/popup.ts:6-11, 125-130`, `src/engine/watermark/process.ts`, `src/workers/watermark.worker.ts`, `src/engine/workflows/recipe-runner.ts`, and `src/engine/video/video-frame.ts` — **zero duplicated watermark solver code**.
- **Release Integrity & Compatibility (`origin/main..857a98b`):**
  - `SCHEMA_VERSION = 1` and `forgestudio` IDB stores (`projects`, `assets`, `thumbs`) preserved untouched; `package.json`, `public/THIRD_PARTY_NOTICES.txt`, `CHANGELOG.md`, `QA-REPORT.md`, `RELEASE-CHECKLIST.md`, and `docs/release/1.3.0/*` align at `1.3.0` (with minor `M5-F3` doc-sync note).
  - **Signed Off:** Ready for Vercel Preview deployment and Founder review prior to merging `feature/forgestudio-1.3.0` → `main`.


---

## Final Release Gate Review (Step 3 — `feature/forgestudio-1.3.0` @ `63ba547`)

- **Reviewed Range:** `diff e118fc2..63ba547` (`15` files changed, `+492 / -150`) and full release `origin/main..63ba547`
- **Review Date:** 2026-12-11
- **Final Release Gate Verdict:** **`PASS WITH EXPLICIT LIMITATIONS` (`APPROVED` for `v1.3.0` PR merge to `main` & Vercel production release, subject to Founder preview URL sign-off in `RELEASE-CHECKLIST.md`)**

### Prior Findings Closure (`e118fc2..63ba547`)
| Prior ID | Resolution Verified at `63ba547` | Status |
| --- | --- | :---: |
| **M4-F1** | `SceneCompositor` (`src/engine/render/backend.ts:86-300`) now renders via real `WebGL2` (`gl.texImage2D` + `GL2_VS`/`GL2_FS` + VAO/VBO + `gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)`) with `webglcontextlost` event listener (`line 149`) triggering `mediaResourceManager.onGpuDeviceLost` -> `Canvas2D` fallback; unimplemented WebGPU claims cleanly dropped (`v1.4` roadmap). | **CLOSED** |
| **M4-F2** | `TelemetryPill` (`src/app/TelemetryPill.tsx:21-44, 113-118`) subscribes live to `subscribeRenderBackend` and `mediaResourceManager.subscribeDeviceLost`, updating `data-testid="telemetry-backend"` (`WEBGL2` -> `CANVAS2D`) and `data-testid="telemetry-gpu-resets"` live. | **CLOSED** |
| **M4-F3** | `tests/unit/m4-compositor-stress.test.ts:23-26` adds `afterEach` singleton reset (`resetAll` + `resetActiveRenderBackendForTest`), and `tests/e2e/m4-compositor.spec.ts` proves real Chromium `WEBGL2` -> `webglcontextlost` -> `CANVAS2D` fallback (`MAE <= 3.0`). | **CLOSED** |
| **M5-F1** | `scripts/build-extension.js:28` sets `publicDir: false`, slimming `ForgeStudio-Chrome-Extension-1.3.0.zip` from `232.3 KB` to `23.5 KB` (`QA-REPORT.md:16`, `RELEASE-CHECKLIST.md:16`). | **CLOSED** |
| **M5-F4** | `tests/e2e/m5-extension.spec.ts:51-136` launches Chromium with `--load-extension=dist-extension`, verifies `background.js` SW registration, cleans fixture, downloads real PNG (`\x89PNG`), and verifies `0` errors / `0` external requests. | **CLOSED** |

---

### 1. Final Release Gate Findings (`63ba547`)

**Summary:** `0` **P0**, `0` **P1**, `4` **P2** (non-blocking). Zero security, privacy, math, compositor, or regression blockers remain.

| ID | Severity | Component / Lines | Finding & Technical Evidence | Status |
| --- | :---: | --- | --- | :---: |
| **FRG-P2-1** | **P2** | `src/features/video-editor/VideoStudio.tsx:1683-1694`; `artifacts/1.3.0/qa/webapp-video-qa.png`; `docs/review/FEATURE_VERIFICATION_MATRIX.md:30, 35` | **Pre-Fix Screenshot & Stale Matrix Lines (`M5-F3`):** `63ba547` fixed the duplicate `1280x720` export preset ID (`VIDEO_ASPECTS.filter(...)`), while `artifacts/1.3.0/qa/webapp-video-qa.png` (captured before `63ba547`) still depicts the old concatenated label (`Canvas (1280×720)16:9 Landscape (1280×720)`). Additionally, `FEATURE_VERIFICATION_MATRIX.md:30, 35` still carries `86/86` / `1260.9 / 1500 KB` vs `QA-REPORT.md` (`98/98` E2E, `1497.0 / 1500 KB`). | **OPEN (P2 — Non-Blocking)** |
| **FRG-P2-2** | **P2** | `scripts/check-size.js`; `vite build` | **Tight Bundle Headroom (`3.0 KB` remaining):** `total assets` stands at **`1497.0 KB / 1500 KB`** (`app core` `364.2 / 400 KB`). All 7 unmodified raw budgets pass; `CHANGELOG.md` queues lazy-splitting for `v1.4`. | **MONITORED (P2 — Non-Blocking)** |
| **FRG-P2-3** | **P2** | `extensions/chrome/popup.ts:139-158, 228-245` | **Extension Decode Guard & Tab Status Polish (`M5-F2`):** `loadImageFile()` guards `<= 50 MB` without `try/catch` around `createImageBitmap(file)` or explicit `40 MP` pixel cap; cosmetic `#statusText` retention across tab switch in `Convert & Resize`. | **OPEN (P2 — Non-Blocking)** |
| **FRG-P2-4** | **P2** | `playwright.config.ts:24-28` | **Vite 8 Preview Command-Lock Quirk on Windows:** On this host, an orphaned Vite `command-lock` referencing PID `9440` blocked `npm run preview` auto-start until preview was launched with `--bypass-lock`. Zero defect in app or test logic (`6/6` targeted E2E specs pass once `:4173` is bound). | **ENVIRONMENT NOTE (P2)** |

---

### 2. Direct Verification Evidence (`63ba547`)

Executed directly on `c:\Product\ForgeVedio editor\ForgeStudio-1.0.1-Source` (`Node v24.2.0` / Windows 10):

| Gate | Command | Result | Observed Output Summary |
| --- | --- | :---: | --- |
| **Dependency Security** | `npm audit --audit-level=high` | **PASS** | `found 0 vulnerabilities`. |
| **Typecheck & Lint** | `npm run typecheck` && `npm run lint` | **PASS** | `0` TS errors; `0` ESLint errors / `0` warnings. |
| **WCAG 2.2 AA Contrast** | `npm run contrast` | **PASS** | `62` pairs checked, `0` failures. |
| **Bundle Size Budget** | `npm run test:size` | **PASS** | `app core`: `364.2 / 400 KB`; `vendor-react`: `205.3 / 350 KB`; `vendor-ui`: `115.3 / 250 KB`; `vendor-media`: `597.0 / 800 KB`; `vendor-misc`: `142.8 / 200 KB`; `workers`: `34.3 / 40 KB`; `total assets`: **`1497.0 / 1500 KB`**. |
| **M4/M5/Package Unit Suites** | `npx vitest run tests/unit/m4-compositor-stress.test.ts tests/unit/m5-extension.test.ts tests/unit/package-source.test.ts` | **PASS** | `3` files, `12/12` tests passed (`m4` 4/4, `m5` 1/1, `package-source` 7/7 with `unzip -t` & Python `testzip`). |
| **M3 / M4 / M5 E2E (Chromium + Firefox)** | `npx playwright test tests/e2e/m3-timeline-dsp.spec.ts tests/e2e/m4-compositor.spec.ts tests/e2e/m5-extension.spec.ts` | **PASS** | `6/6` passed (`53.1s`; served via `vite preview --port 4173 --strictPort --bypass-lock`): `m3-timeline-dsp` strict `data-qa-passed="true"` + `3/3 checks passed` (`2.8s` Cr / `7.6s` Ff); `m4-compositor` real Chromium `WEBGL2` -> `webglcontextlost` -> `CANVAS2D` & `GPU resets: 1` & `MAE <= 3.0` (`14.2s` Cr / `10.3s` Ff); `m5-extension` Chromium `--load-extension` SW + `\x89PNG` download + `0` egress (`6.5s` Cr / `2.6s` Ff). |
| **QA Screenshots Inspection** | `artifacts/1.3.0/qa/*.png` (`ext-{light,dark}.png`, `webapp-{video-qa,telemetry,watermark}.png`) | **PASS (with `FRG-P2-1` note)** | `ext-light.png` / `ext-dark.png`, `webapp-telemetry.png` (`WEBGL2 · WebCodecs`, `0 external calls`, `GPU resets: 0`), and `webapp-watermark.png` (`96%`, `4× Corner Loupe`, SynthID/C2PA disclosure) verified; `webapp-video-qa.png` reflects pre-`63ba547` screenshot before preset deduplication fix. |
| **Graft Freshness & Wiring** | `graft_check_freshness`, `graft_find_all` | **PASS** | `graph check: OK` (`919` nodes); `getActiveRenderBackend`, `subscribeRenderBackend`, `webglcontextlost`, and `data-qa-passed` verified wired end-to-end. |

*(Full `186/186` unit + `98/98` Chromium/Firefox E2E suite runs were reported green by the orchestrator at `63ba547`; this final review gate directly re-verified all security, typecheck, lint, contrast, size, packaging, M4/M5 unit, and M3/M4/M5 Chromium+Firefox E2E gates.)*



