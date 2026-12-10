# Performance & Reliability Audit — ForgeStudio 1.0.1

**Auditor:** Agent D — Performance & Reliability Engineer  
**Target:** `c:\Product\ForgeVedio editor\ForgeStudio-1.0.1-Source`  
**Scope:** Export memory peaks & sinks, hashing & buffer copies, worker lifecycle & responsiveness, object URL & media element leaks, autosave/undo/IndexedDB reliability, audio/video parity, and browser compatibility.

---

## Executive Summary & Defect Register Addendum

Direct source inspection reveals memory multipliers, resource leaks, data-loss races, worker hangs, and preview/export divergences across the media pipelines and store:

| ID | Pri | Component | Issue Summary | Exact Source Location(s) |
| --- | --- | --- | --- | --- |
| **D20** | **P0** | Video Export Memory Sink | `openMemorySink` performs exact-length $O(N^2)$ reallocation on every forward chunk, allocates past `maxBufferBytes` before enforcing the cap, and calls `buf.slice()` inside `new Blob([buf.slice()])` (2×–3× RAM peak). | `src/engine/video/output.ts:173-207` |
| **D21** | **P0** | Project Store / Undo / Autosave | Debounced autosave drops dirty saves when `saveState === 'saving'`; stale saves overwrite `'dirty'` -> `'saved'`; `close()`/`open()` drop dirty edits; continuous drags flood all 80 undo slots. | `src/app/project-store.ts:60-184`, `ImageStudio.tsx:334-343`, `image-parts.tsx:87-98`, `VideoStudio.tsx:922-978`, `WatermarkStudio.tsx:282-322` |
| **D22** | **P0** | Video Preview Cleanup | `useEffect(() => releasePreviewMedia(), [])` invokes cleanup on mount instead of unmount; `releasePreviewMedia()` calls `el.removeAttribute('src')` *before* `URL.revokeObjectURL(el.src)` (revoking `""`); LRU eviction leaks DOM elements. | `src/features/video-editor/VideoStudio.tsx:74-158, 254-336` |
| **D23** | **P1** | Video Export Frame Skip | `wrapped === null` skips `await canvasSource.add(t, 1 / fps)`, dropping frames instead of reusing the prior clip frame with current overlays/captions/fades. | `src/engine/video/export.ts:308-334` |
| **D24** | **P1** | Audio Fades Parity | `export.ts` hardcodes `fadeIn: 0, fadeOut: 0` for `doc.audioClips`; `VideoStudio` preview ignores `audioGainAt()` fades; `steps = 32` smears short fades. | `src/engine/video/export.ts:471, 492, 570-578`, `VideoStudio.tsx:257-258, 288` |
| **D25** | **P1** | GIF Client & Object URL Leak | `GifMaker` calls `URL.createObjectURL(resultBlob)` directly in render and copies `bytes`; `GifEncoderClient` leaks 60s `setTimeout`s, lacks `worker.onerror`/`onmessageerror`, and hangs 60s on `cancel()`. | `src/features/gif-maker/GifMaker.tsx:140-187, 513, 591`, `src/engine/gif/encode.ts:76-145` |
| **D26** | **P1** | Hashing Buffer Copy & Alloc | `hashViaWorker` executes redundant `buf.slice()` per 8 MB chunk (2 GB wasted copy on 2 GB file), lacks backpressure, and `sha256.compress()` allocates `new Uint32Array(64)` per 64-byte block. | `src/engine/media/hash-file.ts:69-111, 138-142`, `src/engine/media/sha256.ts:45-46` |
| **D27** | **P1** | Watermark Worker & Race | Transfers full-frame `getImageData` (up to 160 MB); lacks timeout/`onmessageerror`; `WatermarkStudio` preview lacks stale-run `alive` guard, `cancelRef` is never reset across batches, and progress stays at `0`. | `src/engine/watermark/process.ts:58-155, 249-280`, `WatermarkStudio.tsx:52, 237-247, 326-356, 687` |
| **D28** | **P1** | IDB Durability & Bundle RAM | `db.ts` `tx()` resolves on `req.onsuccess` instead of `t.oncomplete`; `dbGetAssets` swallows errors; `importProjectZip` holds multiple copies during extraction. | `src/engine/storage/db.ts:32-64, 102-141`, `src/engine/projects/io.ts:141-259` |
| **D29** | **P2** | Disk Streaming & Verify | `openDiskSink` overcounts patch writes and relies on non-standard `handle.remove()`; `export.ts` checks `doc.width*doc.height` instead of `options.width*options.height` and lacks `output.cancel?.()` before `sink.abort()`; `verifyOutput` accepts `'GIF'` without decoding. | `src/engine/video/output.ts:100, 128, 155-162`, `src/engine/video/export.ts:151, 396`, `src/engine/video/verify.ts:45` |

---

## Key Technical Remediations

1. **Paged / Geometric Memory Sink (`output.ts`):** Pre-check `chunk.position >= 0 && chunk.position + chunk.data.byteLength <= maxBufferBytes` **before** allocating; use 1 MB paged chunks (or clamped geometric array with `logicalLength`) and construct `new Blob(parts)` without `buf.slice()`.
2. **FSA Disk Cleanup (`output.ts`, `export.ts`):** Track `written = Math.max(written, chunk.position + chunk.data.byteLength)`; call `await output.cancel?.()` before `sink.abort()`; fall back to `truncate(0)` if `handle.remove()` is unsupported on verification failure.
3. **Hashing & SHA-256 (`hash-file.ts`, `sha256.ts`):** Transfer `ab` from `file.slice(offset, end).arrayBuffer()` directly without `buf.slice()`, reuse `state.w = new Uint32Array(64)` across blocks in `sha256.ts`, and guard `crypto.subtle` availability in non-secure contexts.
4. **GIF & Watermark Workers (`encode.ts`, `GifMaker.tsx`, `process.ts`, `WatermarkStudio.tsx`):**
   - `GifEncoderClient`: track `{ resolve, reject, timer }`, clear `timer` on reply/error/dispose, attach `onerror`/`onmessageerror`, reject with `CancelledError` immediately inside `cancel()`.
   - `GifMaker`: manage `resultBlob` object URL via `useEffect`, wrap `extractFrames` `<video>` cleanup in `finally`, drop `new Uint8Array(bytes)` copy at line 513.
   - `WatermarkStudio`: reset `cancelRef.current = { cancelled: false }` per batch, pass `onProgress` to drive `<Progress />`, add `alive` cancellation flag to `inpaintPreview`, and crop/transfer padded region bounding boxes when possible.
5. **Video Preview Cleanup & Playback Parity (`VideoStudio.tsx`, `export.ts`):**
   - Fix `useEffect(() => () => releasePreviewMedia(), [])` (`VideoStudio.tsx:331`), capture `src` before `removeAttribute('src')`, dispose evicted/failed `<video>`/`<audio>` elements cleanly, and apply `audioGainAt` during playback.
   - Fix `export.ts`: hold `lastClipFrame` across `wrapped === null` and invoke `canvasSource.add`, pass `fadeIn: a.fadeIn, fadeOut: a.fadeOut` for `audioClips`, and pass `{ ...doc, width: W, height: H }` into `drawVideoFrame`.
6. **Project Store & IndexedDB (`project-store.ts`, `db.ts`):**
   - Serialize saves with monotonic `revision` vs `persistedRevision`, flush dirty state on `close()`/`open()` unless `{ discard: true }` (wipe/delete), and coalesce drags into single undo entries using pre-drag state.
   - Wait for `t.oncomplete` in `db.ts` `tx()`, reset `dbPromise` on open/close/error, and reject `dbGetAssets` errors loudly.
