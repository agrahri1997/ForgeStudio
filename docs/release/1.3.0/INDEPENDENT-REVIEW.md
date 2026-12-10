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
