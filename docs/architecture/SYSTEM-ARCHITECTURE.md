# System Architecture — ForgeStudio 1.0.1

**Scope:** Complete technical architecture, data flow, storage schema, worker protocols, browser API boundaries, error propagation, security boundaries, and verified feature classification for `ForgeStudio`.

---

## 1. High-Level Component Architecture

```mermaid
flowchart TD
  AppShell["src/app (App, StudioHeader, app-store, project-store)"]
  DS["src/design-system (main.css, Radix wrappers)"]
  Hub["src/features/project-hub/ProjectHub.tsx"]
  Img["src/features/image-editor/ImageStudio.tsx"]
  Vid["src/features/video-editor/VideoStudio.tsx"]
  Wm["src/features/watermark/WatermarkStudio.tsx"]
  Gif["src/features/gif-maker/GifMaker.tsx"]
  ImpHook["src/features/import/use-import.ts"]
  Set["src/features/settings/SettingsView.tsx"]

  EngMedia["src/engine/media (import, image-preflight, hash-file, sha256)"]
  EngProj["src/engine/projects (schema, io) + storage/db"]
  EngImg["src/engine/image/render.ts"]
  EngVid["src/engine/video (timeline-model, video-frame, export, output, verify)"]
  EngWm["src/engine/watermark (inpaint-core, process, regions, worker-protocol)"]
  EngGif["src/engine/gif/encode.ts"]
  EngZip["src/engine/zip/hardened.ts"]
  EngCap["src/engine/capabilities/index.ts"]

  WHash["src/engine/media/hash.worker.ts"]
  WWm["src/workers/watermark.worker.ts"]
  WGif["src/workers/gif.worker.ts"]

  AppShell --> Hub & Img & Vid & Wm & Gif & Set
  AppShell --> DS
  AppShell --> EngProj & EngCap

  Hub & Img & Vid & Wm & Gif --> ImpHook
  ImpHook --> EngMedia
  ImpHook --> AppShell

  EngMedia --> WHash
  EngProj --> EngZip
  EngVid --> EngImg
  EngVid -- "watermarkRegions" --> EngWm
  EngWm <--> WWm
  EngGif <--> WGif
```

---

## 2. Media Processing & Export Pipeline

```mermaid
flowchart LR
  Input["User File Input (PNG/JPEG/WebP/GIF/MP4/WebM/MOV/Audio/ZIP/JSON)"]
  Classify["classifyFile + size limits (import.ts)"]
  Preflight["readImageHeader 512KB slice (image-preflight.ts)"]
  Hash["hashFileIncremental 8MB slices -> hash.worker.ts (sha256.ts)"]
  Dedupe["dbFindAssetByHash (db.ts)"]
  Probe["probeImage / probeVideo / probeAudio + thumb"]
  IDB["IndexedDB forgestudio (assets, thumbs, projects)"]

  ImgRender["renderImageDoc (engine/image/render.ts)"]
  VidRender["drawVideoFrame (engine/video/video-frame.ts)"]
  WmWorker["watermark.worker.ts / main fallback (inpaint-core.ts)"]
  GifWorker["gif.worker.ts (gifenc)"]
  VidExport["exportVideo (CanvasSink + OffscreenCanvas + 10s OfflineAudioContext)"]

  SinkDisk["openDiskSink (showSaveFilePicker -> createWritable)"]
  SinkMem["openMemorySink (512 MB cap)"]
  Verify["verifyImageBlob / verifyOutput / verifyOutputFile"]
  Deliver["Download Blob or Committed Disk File"]

  Input --> Classify --> Preflight --> Hash --> Dedupe --> Probe --> IDB
  IDB --> ImgRender & VidRender & WmWorker & GifWorker
  VidRender --> VidExport
  ImgRender --> Verify
  WmWorker --> Verify
  GifWorker --> Verify
  VidExport --> SinkDisk & SinkMem --> Verify --> Deliver
```

---

## 3. Feature Implementation Classification (Baseline 1.0.1 Inspection)

*Classified strictly by observed source & execution evidence before remediation:*

| Feature / Capability | Classification | Observed Evidence (Baseline 1.0.1) |
| --- | --- | --- |
| **App Shell, Theme, Settings & Privacy** | Implemented and verified | `App.tsx`, `SettingsView.tsx`, `contrast-check.js` (60/60), zero-egress E2E specs. Minor gaps: `SettingsView` Re-check cache, missing `ErrorBoundary`. |
| **Project Create / Autosave / Crash Recovery / Wipe** | Implemented but insufficiently tested | `project-store.ts`, `io.ts`, `db.ts`, `project-roundtrip.spec.ts` (7/7). Baseline store has autosave/wipe races (D21) and zero unit tests. |
| **ZIP Hardened Import & Source Packager** | Implemented and verified (with P1/P2 gaps) | `hardened.ts` + `zip-hardened.test.ts` + `zip-security.test.ts` (24 cases). Gaps: Windows `\` traversal, `importProjectZip` unvalidated media & asset ID reuse, Windows test skips + Year-2107 DOS date (D22). |
| **Media Import, Header Preflight & Chunked SHA-256** | Implemented and verified (with P1/P2 gaps) | `import.ts`, `image-preflight.ts`, `hash-file.ts`, `sha256.ts` (500 MB benchmark). Gaps: PNG high-bit signed shift, WebP `VP8 ` 14-bit mask, cross-project dedup drop in `use-import.ts`. |
| **Image Studio — Annotate (Text/Shapes/Blur/Pixelate/Cover/Terminal)** | Partially implemented | `Workflow A` verifies blur + PNG download. Gaps: `lastPointer` stale closure on shape drag, unimplemented `Double-click to edit`, unimplemented drag-and-drop & tool shortcuts, `Ctrl+Z` double-undo. |
| **Image Studio — Adjustments, Crop, Rotate/Flip** | Partially implemented / Broken edge case | 12 adjustments & 0° crop work; rotated/flipped crop silently resets to uncropped box (`ImageStudio.tsx:596-605`), `CropOverlay` scale bug (`:778`), 0 unit tests for `render.ts`. |
| **Video Studio — Timeline, Native Playback, Overlays, Captions, Audio** | Implemented and verified (with P1/P2 gaps) | 21-step `video-workflow.spec.ts` verified with `ffprobe`/`ffmpeg`/PIL. Gaps: `VideoStudio.tsx:331` unmount leak bug, `export.ts` audio clip fades hardcoded `0`, `wrapped === null` frame skip. |
| **Video Export — FSA Disk Stream & Bounded Memory Sink + Verify** | Implemented and verified (with P0/P1 perf bug) | Works on Chromium/Firefox (`video-workflow.spec.ts`). `openMemorySink` has $O(N^2)$ reallocation & `buf.slice()` RAM doubling (D20); `drawVideoFrame` ignores export preset dims. |
| **GIF Maker — Frame Assembly & Streaming Worker Encode** | Implemented but insufficiently tested | `planGif` unit tested (6 cases); `Workflow D` only tests import; real GIF export & extraction untested E2E; `GifEncoderClient.cancel()` hangs 60s. |
| **Watermark Studio — Authorized Image Cleanup** | Implemented and verified (with P1 bugs) | `watermark-inpaint.test.ts` (10 cases) + E2E auth gate & 12.6 MP worker responsiveness. Gaps: `cancelRef` lockout after cancel, frozen `0%` progress, stale preview race. |
| **Watermark Studio — Authorized Video Cleanup** | **Broken** | `WatermarkStudio.tsx` passes video blobs to `createImageBitmap` (blank preview) & `runImageBatch` (fails); `applyInpaintToRegion` lacks padding/post-inpaint blend (`D18`). |
| **Cross-Studio Rail Navigation & Desktop/Mobile Responsiveness** | **Partially implemented / Broken rail** | Mismatched rail clicks render `null` blank screen in `ImageStudio` (`D19`); `ImageStudio` hides tool rail/inspector `<1024px`. |
| **Offline PWA (Service Worker)** | Unsupported by current architecture (by design) | Deliberately omitted (`AGENTS.md`); `manifest.webmanifest` enables installability only. |
| **Safari / WebKit Compatibility** | Unsupported / Not tested in baseline | Excluded from `playwright.config.ts`; Safari lacks FSA and has untested WebCodecs behavior. |

---

## 4. Storage Model & Persistence Architecture

1. **IndexedDB (`src/engine/storage/db.ts`):**
   - Database name: `forgestudio`, `DB_VERSION = 1`.
   - Object stores (append-only contract):
     - `projects` (`keyPath: 'id'`): Zod-validated `Project` documents (`SCHEMA_VERSION = 1`).
     - `assets` (`keyPath: 'id'`): `{ id, hash, kind, mime, name, size, width?, height?, duration?, addedAt, blob }`.
     - `thumbs` (`keyPath: 'assetId'`): `{ assetId, blob }` (320 px JPEG preview thumbnails).
2. **`localStorage` Keys:**
   - `forgestudio:theme`: `'light' | 'dark' | 'system'`.
   - `forgestudio:open-project`: JSON `{ id, ts }` updated every `5000 ms` while a project is open (`HEARTBEAT_STALE_MS = 15_000`); stale entries surface crash recovery on `ProjectHub`.
3. **File System Access API (`openDiskSink`):** Transient user-granted `FileSystemFileHandle` per video export (`showSaveFilePicker` -> `createWritable`). Never persisted across reloads.

---

## 5. Worker Communication Protocols

```mermaid
sequenceDiagram
  participant UI as Studio / Import Hook
  participant Client as Engine Client (hash-file / process / GifEncoderClient)
  participant Worker as ES Module Web Worker

  Note over UI,Worker: All binary frames/chunks use Transferable ArrayBuffer (zero-copy ownership transfer)
  UI->>Client: start job + CancelToken
  Client->>Worker: postMessage(request, [buffer])
  Worker-->>Client: progress / frame:done / ack
  alt Success
    Worker-->>Client: done (result + [buffer])
    Client-->>UI: Verified Blob / Hex / ImageData
  else Error or Cancel
    Client->>Worker: abort / terminate()
    Client-->>UI: CancelledError or honest fallback / error
  end
```

1. **Hashing Worker (`src/engine/media/hash.worker.ts`):** `start | chunk | end | abort` -> `done | error`; processes `8 MB` slices from `hashFileIncremental`.
2. **Watermark Worker (`src/workers/watermark.worker.ts`, protocol `worker-protocol.ts`):** `inpaint` (`width`, `height`, `pixels: Uint8ClampedArray`, normalized `regions`, `method`) -> `inpaint:done | inpaint:error`. Falls back to main thread once with explicit `route: 'main-fallback'` disclosure.
3. **GIF Worker (`src/workers/gif.worker.ts`, protocol `gif/encode.ts`):** `init` -> `ready`; sequential `frame` (`rgba`, `delayMs`) -> `frame:done` (`bytesSoFar`); `finish` -> `done` (`bytes` transferred).

---

## 6. Browser API Dependencies, Error Propagation & Security Boundaries

### Browser APIs
- **Required:** ES2022, `IndexedDB`, `File` / `Blob.slice`, `CanvasRenderingContext2D`, `createImageBitmap`, `URL.createObjectURL` / `revokeObjectURL`, `Web Workers` (module).
- **Capability-Probed (`capabilities/index.ts`):** `VideoEncoder` / `VideoDecoder` (WebCodecs), `OffscreenCanvas`, `OfflineAudioContext`, `window.showSaveFilePicker` (Chromium disk streaming), `navigator.storage.estimate`, `crypto.subtle.digest` (HTTPS/localhost).

### Error Propagation
- Domain-typed errors (`ImportRejectedError`, `ZipLimitError`, `ProjectImportError`, `QuotaExceededError`, `ExportError`, `UserCancelledError`, `CancelledError`) bubble cleanly from `src/engine/` to feature UIs, which surface actionable toast/banner/dialog messages without raw stack traces.

### Security Boundaries
1. **CSP & Zero-Egress Boundary:** Strict `Content-Security-Policy` (`default-src 'self'`, `script-src 'self'`, `connect-src 'self' blob: data:`, `worker-src 'self' blob:`, `object-src 'none'`) + HTTP security headers (`frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`).
2. **Untrusted File Boundary:** SVG blocked (`classifyFile`); image headers parsed pre-decode (`readImageHeader` max `40 MP` / `8192px`); archives parsed via `extractZipLimited` (actual inflated byte counting, no `..`/`\` traversal, no duplicates, no ZIP64/data descriptors); project manifests validated strictly by Zod (`SCHEMA_VERSION = 1`).
3. **Authorization & Provenance Boundary:** Watermark Studio blocks execution until user confirms rights (`authorizedAt`) and explicitly discloses that invisible provenance (`SynthID` / `C2PA`) cannot be removed.
