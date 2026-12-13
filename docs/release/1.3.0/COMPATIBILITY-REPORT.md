# ForgeStudio 1.3.0 — Phase 0 Compatibility & Preservation Report

- **Target Version:** `1.3.0` (`feature/forgestudio-1.3.0` branched from `origin/main` @ `5585e08`, tag `v1.2.0`)
- **CI Baseline on `origin/main`:** GitHub Actions run `48634114057` (`success`); active ruleset `Protect production main` (`id: 29212927`).
- **Baseline Guarantee:** All `v1.2.0` user-facing features, Watermark Studio precision star-alpha cleanup, Image Studio, GIF Maker, Video Studio export pipelines, and existing `forgestudio` IndexedDB projects (`SCHEMA_VERSION: 1`) remain 100% backward-compatible.

---

## 1. Module Reuse vs. Extension Map

| Module (`src/`) | Status in `v1.3.0` | Rationale & Compatibility Contract |
| --- | --- | --- |
| `src/engine/watermark/star-alpha.ts` | **Reused unchanged + Shared with MV3 Extension** | Clean-room MIT solver; frozen public API (`detectImageSparkle`, `calibrateVideoSparkle`, `removeWithAlphaMap`, `StarFinishMode`); imported directly by `extensions/chrome/` to eliminate duplication. |
| `src/engine/watermark/inpaint-core.ts`, `regions.ts`, `process.ts`, `worker-protocol.ts` | **Reused unchanged** | Preserves `REGION_PRESETS`, `patchPass`, and worker offloading (`max rAF < 800 ms`). |
| `src/features/watermark/*` | **Reused + Wrapped by CommandBus optionally** | `Auto Detect`, `Guided`, `Manual`, `Cleanup Finish`, `4× Corner loupe`, and `SyncedVideoComparePlayer` stay intact. |
| `src/engine/storage/db.ts`, `src/engine/zip/hardened.ts`, `src/engine/media/sha256.ts`, `src/engine/media/image-preflight.ts` | **Reused unchanged** | Keeps `forgestudio` IndexedDB object stores (`projects`, `assets`, `thumbs`), hardened zip import, NIST SHA-256, and bomb preflight intact. |
| `src/engine/projects/io.ts` & `schema.ts` | **Extended additively (backward-compatible)** | Retains `SCHEMA_VERSION = 1` compatibility + optional `springZoomKeyframes` / `cleanupFinish` / `workflowMetadata` fields; `deleteProjectCascade` notifies `MediaResourceManager`. |
| `src/engine/media/bitmap-cache.ts` | **Extended (backed by `MediaResourceManager`)** | Preserves `getSourceBitmap`, `clearBitmapCache`, `decodeVideoPreviewFrame` signatures while adding LRU memory eviction and proxy lifecycle management. |
| `src/engine/video/timeline-model.ts`, `video-frame.ts`, `export.ts` | **Extended additively** | Preserves single-compositor parity (`drawVideoFrame`); adds Scene Graph adapter, Spring Zoom keyframes, Audio DSP pre-processing, Quality Gate, and `WebGL2 -> Canvas2D` backend dispatch (WGSL WebGPU passes queued for `v1.4`). |
| `src/app/project-store.ts` & `src/app/App.tsx` | **Extended additively** | Integrates transactional `CommandBus` (`Ctrl+Z`/`Ctrl+Y`), lazy-loaded `CommandPalette` (`Ctrl/Cmd+K`), `TemplateGallery`, `RecipeRunner`, and `TelemetryPill` without pushing bundle size above budgets. |
| `public/THIRD_PARTY_NOTICES.txt` | **Updated** | Updates shipped header from `FORGESTUDIO 1.1.0` to `FORGESTUDIO 1.3.0`; preserves MIT + `mediabunny` MPL-2.0 §3.2(a) + `lucide-react` ISC notices. |

---

## 2. Raw Bundle Budget & Zero-Dependency Policy

Existing raw-byte budgets in `scripts/check-size.js` are frozen (`app core <= 400 KB`, `workers <= 40 KB`, `total <= 1500 KB`).  
Current `v1.2.0` total is `1414.3 KB` (`85.7 KB` headroom). Therefore:
- Zero new runtime npm dependencies will be added for `v1.3.0`.
- New Automation UI modals/drawers (`TemplateGallery`, `RecipeRunnerPanel`, `CommandPalette`) will load lazily via `React.lazy()` dynamic imports to protect the `app core <= 400 KB` budget.
- `extensions/chrome/` builds strictly to `dist-extension/` via `npm run build:extension` (`0 KB` impact on `dist/`).
