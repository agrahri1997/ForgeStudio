# Architecture Review — ForgeStudio 1.0.1

**Auditor:** Agent A — Principal Software Architect  
**Target:** `c:\Product\ForgeVedio editor\ForgeStudio-1.0.1-Source`  
**Date:** 2026-12-10

---

## Executive Summary

ForgeStudio (`1.0.1`) is a client-only, browser-based media workspace built on Vite 8, React 19, TypeScript 6 (strict), Zustand 5, Zod 3, Radix UI, Tailwind CSS v4, `mediabunny` (`1.66.5`), `fflate`, and `gifenc` (`package.json`). Its core architectural invariants—strictly local execution (`CSP_PROD` in `vite.config.ts:7`), single-compositor WYSIWYG parity (`drawVideoFrame()` and `renderImageDoc()`), bounded/cancellable pipelines, deterministic pure engines, hardened archive IO (`src/engine/zip/hardened.ts`), and mandatory post-export verification (`verifyOutput()`, `verifyImageBlob()`)—are unusually disciplined for a browser media editor.

However, source-level inspection reveals structural coupling defects, cross-feature leaks, lifecycle bugs, and untested paths that diverge from the documentation (`AGENTS.md`, `.agents/rules/`, `docs/review/FEATURE_VERIFICATION_MATRIX.md`):

- **Left-rail / document-kind mismatch (D19):** `src/app/App.tsx:162-183` enables all four studio rail buttons whenever any `project` is open, regardless of `project.kind`, while `createProject()` (`src/engine/projects/schema.ts:322-388`) initializes only the active kind's sub-document (or none for `gif` and `watermark`). Cross-studio clicks produce blank `null` screens, dead-end notices, or silent import no-ops.
- **Watermark video cleanup gap (D18):** `WatermarkStudio` (`src/features/watermark/WatermarkStudio.tsx`) sets `doc.mode = 'video'` on video import, then breaks in four places: preview tries `createImageBitmap` on a video `Blob` via `getSourceBitmap`, batch cleanup passes video blobs to `processImageBatch`, the `"Video Studio export dialog"` guidance is unreachable because `watermark` projects lack `videoDoc`, and `VideoStudio.tsx` never passes watermark regions to `drawVideoFrame()`. Additionally, `applyInpaintToRegion` (`src/engine/watermark/inpaint-core.ts:337-365`) omits context padding and blends `previousFill` before inpainting.
- **Cross-project asset deduplication bug:** `importFile()` (`src/engine/media/import.ts:247-254`) deduplicates globally in IndexedDB across all projects, and `useImportFiles()` (`src/features/import/use-import.ts:34-55`) excludes deduplicated assets from `summary.imported`, so re-importing an existing file into a second project fails to register it into `project.assets` and studio documents.
- **Lifecycle, cancellation, and autosave coupling:** `VideoStudio.tsx:331` invokes `releasePreviewMedia()` on mount instead of unmount and clears `el.src` before `URL.revokeObjectURL()`; `GifEncoderClient.cancel()` (`src/engine/gif/encode.ts:135-145`) terminates the worker without rejecting `this.pending` (causing a 60 s hang); `WatermarkStudio.tsx:326` never resets `cancelRef.current` across runs; `SettingsView.tsx:227` wipes IndexedDB without closing `useProjectStore` or clearing heartbeat; `project-store.ts` has autosave/explicit-save races and per-mousemove `structuredClone()` overhead.

All issues can be resolved with localized, minimal-change refactors within the existing Vite + React + Zustand + pure-engine architecture—no framework migration or rewrite is warranted.

---

## 1. Layer Separation Evaluation

### 1.1 `src/engine/` (Pure Domain & Media Processing Layer)

**Target contract (`AGENTS.md:59-60`):** Framework-free; must never import React or feature modules.

- **Framework isolation respected:** Zero imports from `react`, `react-dom`, `zustand`, `src/app/`, `src/design-system/`, or `src/features/` across all files in `src/engine/`.
- **Purest sub-modules (DOM-free, Node-runnable):** `src/engine/projects/schema.ts`, `src/engine/video/timeline-model.ts`, `src/engine/media/sha256.ts`, `src/engine/media/image-preflight.ts`, `src/engine/watermark/inpaint-core.ts`, `src/engine/watermark/regions.ts`, `src/engine/watermark/types.ts`, `src/engine/watermark/worker-protocol.ts`, `src/engine/zip/hardened.ts`, and `planGif()` in `src/engine/gif/encode.ts`.
- **Browser-API usage inside `src/engine/`:** `render.ts` (`OffscreenCanvas`/`HTMLCanvasElement`), `import.ts` (`HTMLVideoElement`, `ImageBitmap`, `URL.createObjectURL`), `export.ts` (`OffscreenCanvas`, `OfflineAudioContext`), `output.ts` (`window.showSaveFilePicker`), `io.ts` (`localStorage`), `process.ts` (`OffscreenCanvas`, `CanvasRenderingContext2D`).
- **Engine cross-domain imports:** `video-frame.ts:7` imports `roundRect` from `@/engine/image/render`; `export.ts:38-39` imports `applyInpaintToRegion` & `InpaintMethod` from `@/engine/watermark/`; `GifMaker.tsx:14` imports `verifyOutput` from `@/engine/video/verify`.

### 1.2 `src/workers/` (Off-Main-Thread Compute Workers)

- `src/workers/gif.worker.ts` and `src/workers/watermark.worker.ts` reside in `src/workers/`, while `src/engine/media/hash.worker.ts` resides in `src/engine/media/`. All three bundle cleanly as ES module workers (`worker: { format: 'es' }` in `vite.config.ts:26`).
- Watermark separates `worker-protocol.ts`, whereas `gif/encode.ts` combines `planGif`, `GifEncoderClient`, and worker protocol types in one file.

### 1.3 `src/app/` (Shell, Global Stores, Global Shortcuts)

- `app-store.ts` (`useAppStore`) manages routing, theme, capabilities cache, toasts, and an unused `busyMessage` field.
- `project-store.ts` (`useProjectStore`) owns active `Project`, `SaveState`, selections, recovery notice, module-scoped `history` `Map` (`HISTORY_LIMIT = 80`), `autosaveTimer`, and `heartbeatTimer`.
- `App.tsx` renders top bar, left rail, main studio view, toasts, and global `Ctrl/Cmd+Z/Shift+Z/S` listeners.

### 1.4 `src/design-system/` (Tokens & Radix Primitives)

- `main.css` defines earthy minimal light/dark CSS tokens; `components.tsx` wraps 7 Radix primitives (`Dialog`, `Select`, `Slider`, `Switch`, `Tabs`, `Tooltip`, `Progress`) plus `Button`, `Field`, `ConfirmDialog`.
- `package.json` includes 7 unused `@radix-ui/*` packages (`checkbox`, `dropdown-menu`, `label`, `popover`, `scroll-area`, `separator`, `toggle-group`).

### 1.5 `src/features/` (Vertical Studio Slices)

- **Cross-feature coupling leaks:** `WatermarkStudio.tsx:19` and `GifMaker.tsx:12` import `getSourceBitmap` directly from `@/features/image-editor/ImageStudio`, sharing a 5-slot `bitmapCache` with `.close()` eviction and no wipe/close invalidation.

---

## 2. Specific Coupling Issues & Defects Analysis

1. **Left-Rail Mismatch (`D19`):** `App.tsx:177` checks only `!project && view !== 'hub'`. Clicking `Image` on non-image project hits `return null` (`ImageStudio.tsx:451`); clicking `Video` hits dead-end text (`VideoStudio.tsx:531`); clicking `GIF`/`Cleanup` allows importing orphaned assets without creating `gifDoc`/`watermarkDoc`.
2. **Watermark Video Gap (`D18`):** `WatermarkStudio` fails on video preview (`createImageBitmap` on video blob) and batch export (`processImageBatch`), while `export.ts:264-284` assumes `project.kind === 'watermark' && wm.mode === 'video'` inside `exportVideo()`. Furthermore, `applyInpaintToRegion` (`inpaint-core.ts:337-365`) passes unpadded region pixels to `inpaintRegions`, starving diffusion of surrounding context, and `export.ts:314` ignores `options.width`/`options.height` when calling `drawVideoFrame`.
3. **Cross-Project Deduplication (`use-import.ts`):** `importFile()` deduplicates globally in IDB, and `useImportFiles` omits deduplicated assets from `summary.imported`, breaking second-project imports of previously imported files.
4. **Autosave & Store Races (`D21`):** `scheduleAutosave()` drops mutations while `saveState === 'saving'`; stale saves clobber `'dirty'` to `'saved'`; `close()` cancels pending debounce without flushing; `ProjectHub` delete & `SettingsView` wipe do not guard against an active open project; `ImageStudio` & `App.tsx` double-fire `Ctrl+Z`.

---

## 3. Architectural Strengths (Must Preserve)

1. **Preview = Export Single Compositor:** `drawVideoFrame()` and `renderImageDoc()`.
2. **Real Codec Probing (No UA Sniffing):** `detectCapabilities()` via `mediabunny` + honest Opus-in-MP4 disclosure.
3. **Bounded Memory & Disk-Streamed Export:** `openDiskSink()` (FSA) + `openMemorySink()` (512 MB cap) + 10 s windowed `OfflineAudioContext`.
4. **Pre-Decode Bomb Defense & Hardened ZIP:** `readImageHeader()`, incremental worker SHA-256, `extractZipLimited()` actual-byte counting.
5. **Post-Export Re-Decode Verification:** `verifyOutput()`, `verifyOutputFile()`, `verifyImageBlob()`.
6. **Zero-Egress Privacy & Accessibility Baseline:** Production CSP, zero external requests, WCAG 2.2 AA contrast script.

---

## 4. Minimal-Change Architectural Improvements (Approved Scope)

1. **Left-Rail Scoping (`D19`):** Gate non-matching studio rail buttons (`disabled={view !== 'hub' && project?.kind !== view}`) with explanatory tooltips, plus clean mismatch fallback cards with `"Back to Project Hub"` buttons in `ImageStudio` / `VideoStudio`.
2. **Watermark Video Parity (`D18`):** Extract a shared video frame preview loader (`<video>` seek -> `ImageBitmap`), sync `project.videoDoc` cleanly for watermark video mode, fix `applyInpaintToRegion` context padding + post-inpaint temporal blending, pass `{ ...doc, width: W, height: H }` in `export.ts`, and embed `WatermarkVideoExportDialog` directly inside `WatermarkStudio`.
3. **Move `getSourceBitmap` Out of `ImageStudio`:** Extract into `src/engine/media/bitmap-cache.ts` (or shared media utility) with `clearBitmapCache()` invoked on wipe.
4. **Fix Cross-Project Deduplication (`use-import.ts`):** When `importFile()` deduplicates a blob already in IndexedDB that is **not yet** in `project.assets`, still register the `AssetRef` into the active project and return it in `summary.imported` so every studio wires it cleanly.
5. **Lifecycle, Cancellation & Autosave Fixes (`D20`–`D25`):** Fix `VideoStudio.tsx:331` (`() => () => releasePreviewMedia()`), fix `releasePreviewMedia` revocation order, add paged `openMemorySink`, revision-tracked serialized `project-store` saves with `flush()` and `{ discard: true }` wipe/delete safety, gesture-coalesced drag undo, `GifEncoderClient.cancel()` immediate `CancelledError` rejection, and React `ErrorBoundary`.
