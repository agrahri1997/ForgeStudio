# Remediation Plan — ForgeStudio 1.0.1

Order of execution. Every item ends with: fix → focused tests → independent-review pass (fresh reviewer role) → full regression → docs update. P0/P1 must be closed before the release gate; P2 items are fixed opportunistically within their related loop.

## Stage 1 — P0 packaging (D1)

1. Rewrite `scripts/package-source.js`: real DEFLATE per file (`zlib.deflateRaw`), correct compressed/uncompressed sizes, consistent method 8, real DOS dates from mtime, UTF-8 flag when needed, Unix external attrs, include `favicon-32.png` (drop the stale exclusion), deterministic ordering.
2. New `tests/unit/package-source.test.ts` + a packager integration script: generate → extract with Python `zipfile` (independent) → SHA-256 of every file vs source tree → `unzip -t` (Info-ZIP, independent) → `zipinfo -v` header audit → no missing/extra files.
3. Wire into `npm run test:package`.

**Exit:** `unzip -t`, Python extraction and header audit all pass on a freshly generated archive; test asserts equivalence.

## Stage 2 — P0 export memory & resources (D3, folds in D10 export-dialog parts)

1. New `src/engine/video/output.ts`: target abstraction.
   - Disk mode: feature-detected `showSaveFilePicker`; wrap `FileSystemWritableFileStream` in a `WritableStream` adapter for mediabunny `StreamTarget`; handle `AbortError` (user cancels picker) as a clean no-op.
   - Bounded-memory mode (fallback): honest cap (512 MB default, was 2 GB), explicit error text that names the limit and the alternative.
   - Cancellation: on cancel in disk mode, close the writable; `remove()` the file when the API exists, else `truncate(0)`; inform the user precisely.
2. `verify.ts` split out of export.ts: signature via `Blob.slice(0, 64)`; container re-open through mediabunny (lazy ranged reads); disk mode verifies from `handle.getFile()`.
3. Resource cleanup audit: inputs disposed (already), OffscreenCanvas GC-safe, chunk arrays released, object URLs revoked on unmount; add cancellation checkpoints in prepare/finalize.
4. Settings capability row: only claim "streaming export" when the write path is real (it now is) — text updated to reflect actual behavior.
5. Tests: unit (fake FSA handle; cap enforcement; cancel cleanup) + e2e (stubbed picker exercising the real adapter path).

**Exit:** export of a >cap-memory scenario in disk mode succeeds with flat memory profile; fallback mode errors honestly; no partial file left after cancel; suite green.

## Stage 3 — P0 real video workflow (D2)

1. Extend `scripts/generate-fixtures.js` with ffmpeg-synthesized legal fixtures: MP4 H.264/AAC, WebM VP9/Opus, portrait 9:16, VFR, rotation-metadata, HEVC (unsupported), corrupt/truncated, audio tone files. All deterministic patterns (testsrc2/sine) — no third-party content.
2. New e2e spec executing the directive's 21 steps: launch → project → import real MP4 (+WebM) → metadata visible → add to timeline → play/pause → seek → trim head/tail → split → reorder → title → captions → audio track → volume → preview → export MP4 → export WebM → cancel mid-export → re-export → download.
3. Independent verification of outputs: save Playwright downloads, run `ffprobe` (codec/dims/duration/frame count/audio stream), `ffmpeg` decode-to-null (decodability, no errors), extract frames at title/caption timestamps and assert pixel content (caption band brightness, title region), audio RMS non-silence check. HEVC/truncated/rotated fixtures assert honest rejection/handling.
4. In-app import probe results (rotation, dims, fps) asserted against ffprobe ground truth.

**Exit:** the 21-step workflow passes on Chromium with independently decoded outputs; no silent audio loss (ffprobe audio stream matches includeAudio); every export file passes independent decoding.

## Stage 4 — P1 engine hardening (D4, D5, D7, D8)

1. **D4 hashing**: `src/engine/media/hash-worker.ts` + client; incremental SHA-256 (own implementation, FIPS 180-4); 8 MB chunks; cancellable; used by import; small files keep `crypto.subtle` path (fast path, cross-checked by the worker on first use in tests only); NIST vectors unit test; 10/100/500 MB benchmark script.
2. **D5 image preflight**: `src/engine/media/image-preflight.ts` header parser (PNG/JPEG/GIF/WebP/BMP): dims, animated flags (GIF + WebP ANIM), before any decode; limits enforced pre-decode; friendly errors; cancel checkpoints; thumb path unchanged.
3. **D7 ZIP**: rewrite extraction to per-entry streaming inflate with actual-byte counting + abort; duplicate names, local header validation, local/central consistency, ZIP64 explicit rejection, PROJECT_ZIP_LIMITS preset; malicious fixture generator (9 cases) + unit tests; documented supported format statement in code + SECURITY.md.
4. **D8 GIF**: default cap 128 MB (down from 300 MB) with pre-export estimate + explicit confirm; `finish` transfers without copy; near-limit benchmark; unit tests for new bounds.

**Exit:** each sub-item has focused tests + benchmark numbers recorded in QA-REPORT; regression green.

## Stage 5 — P1 watermark worker (D6)

Route `processImage` batch + live preview through `watermark.worker.ts`; transfers (zero-copy); progress + cancellation; one-shot main-thread fallback on worker error (surfaced in UI); job dedup; benchmark large image (8 MP) on vs off worker. E2E asserts worker usage (instrumented flag), same output as sync path within tolerance.

**Exit:** measurable off-main-thread processing (long task delta), output parity test, suite green.

## Stage 6 — P1 project round-trip (D9) + UI/UX (D10)

1. Round-trip matrix e2e: JSON/ZIP export→import, embedded media, missing assets, duplicates, corrupt manifest, invalid schema, future schemaVersion, quota exhaustion (simulated via failure injection), browser refresh recovery, interrupted save, clear data, full wipe. Bundle export cap with explicit error.
2. UI/UX: native playback + WebAudio preview; export dialog audio-codec notice (AAC vs Opus-in-MP4); global keyboard shortcuts; URL cleanup; visual screenshot audit at 360/390/768/1024/1280/1440 × light/dark with a fix loop for every finding; contrast re-check.

**Exit:** matrix green; screenshots inspected (real eyes, not dimension asserts); shortcuts do not conflict with browser defaults.

## Stage 7 — Branding & compatibility (D11, D12)

1. New icon: film/image concept, analytic rasterizer, recognizable at 16/32/192; regenerated favicons + SVG; lucide logo swap; README + manifest honesty (no offline claim without a service worker — we ship without one and say so); SECURITY.md contact marked PENDING FOUNDER ACTION.
2. Browser compatibility: re-run capability matrix on Chromium (real probes); attempt Firefox via Playwright (`npx playwright install firefox`) — if unavailable, record NOT TESTED with evidence; all marketing copy scoped to tested reality.

**Exit:** icons verified at all sizes; no false PWA/offline claims; compatibility section honest.

## Stage 8 — Full regression, release gate, delivery (per directive §16–§17)

- All six gate commands + new `test:package`; QA-REPORT.md rewritten from actual output; README/docs updated; version 1.0.1; release archive `ForgeStudio-1.0.1-Source.zip` built by the FIXED packager, verified by independent extraction (Python + unzip), `npm ci` + `npm run dev` + `npm run build` + full suite from a clean extraction; SHA-256 recorded; FINAL-DELIVERY-REPORT.md written from real numbers only.
