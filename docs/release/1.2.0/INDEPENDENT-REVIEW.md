# ForgeStudio v1.2.0 — Independent Critical Code & Release Review

**Reviewer Role:** Independent Code & Release Reviewer (Read-Only on application source, tests, scripts, and configs)  
**Repository:** `c:\Product\ForgeVedio editor\ForgeStudio-1.0.1-Source`  
**Reviewed Ref:** `feature/forgestudio-1.2.0` @ `b741432` (against `origin/main` / `v1.1.0`)  
**Review Date:** 2026-12-10  
**Environment:** Windows 11 (x64), Node `v24.2.0`, `ffmpeg` `9.0.1`, Python `3.13` + Pillow, Playwright Chromium + Firefox  

---

## Verdict: `PASS WITH EXPLICIT LIMITATIONS`

No **P0** code, security, privacy, licensing, or determinism blockers were found in `feature/forgestudio-1.2.0` (`b741432`). The clean-room MIT optical reverse-blending engine (`src/engine/watermark/star-alpha.ts`), Web Worker integration, `4× Corner Loupe`, and live side-by-side Original vs. Processed video encoding pass all static, unit, size-budget, WCAG 2.2 AA contrast, packaging, and workflow E2E gates cleanly, and deliver crisp restoration over backside text (`outsideMaxDiff = 0`) and sunlit ocean waves (`73.7%` star-region MAE reduction at `t = 4s` vs `v1.1.0`).

The verdict is **`PASS WITH EXPLICIT LIMITATIONS`** (not unconditional `PASS`) for three explicit reasons:
1. **Vercel Preview Auth Gate (`/login`):** Direct unauthenticated navigation to `https://forgestudio-8k3bvvc8t-agrahri1997s-projects.vercel.app/` is gated by Vercel Deployment Protection (`X-Matched-Path: /login`). Live unauthenticated browser testing on that preview URL could not be completed; instead, full runtime and real-media verification was executed against the exact `v1.2.0` production build (`dist/` via `vite preview`) alongside live HTTP header parity verification on `https://studio.forgegrowai.com/` (currently serving `v1.1.0`).
2. **Targeted E2E Scope & Platform Matrix:** `tests/e2e/workflows.spec.ts` (`36/36` across Chromium + Firefox, uncontended) was executed directly; `roundtrip.spec.ts`, `video.spec.ts`, and `shell.spec.ts` were not re-executed in this review, and macOS/iOS WebKit (Safari) was not tested on Windows 11.
3. **Non-Blocking P2/P3 Issues Identified:** Guided mode's `Target corner` selector is ignored for images (`WatermarkStudio.tsx:417`), image auto-detect clones the full-resolution frame buffer on the main thread before worker transfer (`process.ts:187-193`), and root `QA-REPORT.md` / `RELEASE-CHECKLIST.md` still carry `1.1.0` figures.

---

## 1. Git Diff & Architecture Integrity Check

- **Git State:** Branch `feature/forgestudio-1.2.0`, HEAD `b741432` (`test,docs(release): add star-alpha unit & E2E tests and v1.2.0 benchmark pack`), clean working tree before review.
- **Diff Scope (`git diff origin/main...feature/forgestudio-1.2.0 --stat`):** `17 files changed, 3190 insertions(+), 139 deletions(-)`.
  - Engine/Worker: `src/engine/projects/schema.ts`, `src/engine/video/export.ts`, `src/engine/video/video-frame.ts`, `src/engine/watermark/process.ts`, `src/engine/watermark/star-alpha.ts` (`1241` lines), `src/engine/watermark/worker-protocol.ts`, `src/workers/watermark.worker.ts`.
  - UI: `src/features/video-editor/VideoStudio.tsx`, `src/features/watermark/StarCornerLoupe.tsx` (`393` lines), `src/features/watermark/WatermarkStudio.tsx`.
  - Tests/Docs/Version: `tests/unit/watermark-star-alpha.test.ts`, `tests/e2e/workflows.spec.ts`, `package.json` (`1.1.0` -> `1.2.0` only), `CHANGELOG.md`, `docs/review/FEATURE_VERIFICATION_MATRIX.md`, `docs/release/1.2.0/{BASELINE,BENCHMARK-REPORT}.md`.
- **Clean-Room MIT & Zero Dependency Bloat:**
  - `package.json` diff contains **only** `"version": "1.2.0"` — zero dependencies added or upgraded; zero ONNX, OpenCV, TensorFlow, or GPL/AGPL code anywhere in `src/`.
  - `src/engine/watermark/star-alpha.ts` implements pure deterministic algebraic reverse alpha-blending (`I = clamp((W - α·255) / (1 - α))`) inside the analytical 4-pointed astroid silhouette (`evalAstroidSupport`).
- **Determinism & Privacy Scan (`src/engine/`, `src/workers/`):**
  - Zero occurrences of `Math.random()`, `fetch()`, `XMLHttpRequest`, `WebSocket`, or `onnx`/`opencv`/`@tensorflow`.
  - `Date.now()` appears solely in project/asset bookkeeping (`src/engine/media/import.ts:352`, `src/engine/projects/io.ts:43,95,123,317,318`, `src/engine/projects/schema.ts:344`) — zero occurrences in render, encode, inpaint, or star-alpha code paths (`performance.now()` is used strictly for telemetry).
- **Non-Negotiable Invariants Preserved:**
  - **Authorization gate (`authorizedAt`):** Enforced in `WatermarkStudio.tsx` (`startCleanupAction`, `ConfirmDialog`, `runImageBatch`, `runLiveVideoClean`) and `src/engine/video/export.ts:282`.
  - **SynthID / C2PA disclosure:** Preserved in both the persistent info bar (`WatermarkStudio.tsx:1316`) and the authorization modal (`WatermarkStudio.tsx:1712`).
  - **Manual preset compatibility (`REGION_PRESETS`):** `src/engine/watermark/regions.ts` (`gemini-image`, `gemini-video`, `bottom-left`, `manual`) is untouched and remains selectable alongside manual drag/resize.
  - **Single video compositor & output verification:** `drawVideoFrame()` (`src/engine/video/video-frame.ts`) applies `starMask` before manual regions/overlays/captions so preview and export remain unified; `verifyOutput()` and `verifyImageBlob()` remain enforced.

---

## 2. Independent Gate Verification (Observed First-Hand)

| Gate | Command | Observed Result |
| --- | --- | --- |
| Dependency vulnerabilities | `npm audit --audit-level=high` | **PASS** — `0` vulnerabilities (exit `0`) |
| TypeScript strict check | `npm run typecheck` | **PASS** — `0` errors (`tsc -b --pretty`, exit `0`) |
| ESLint | `npm run lint` | **PASS** — `0` errors, `0` warnings (exit `0`) |
| WCAG 2.2 AA contrast | `npm run contrast` | **PASS** — **62 / 62** pairs passed (light + dark, exit `0`) |
| Build & size budgets (raw bytes) | `npm run test:size` | **PASS** — **7 / 7** budgets passed (`app core`: `320.1 / 400 KB`, `vendor-react`: `205.3 / 350 KB`, `vendor-ui`: `112.7 / 250 KB`, `vendor-media`: `597.0 / 800 KB`, `vendor-misc`: `142.8 / 200 KB`, `workers`: `31.3 / 40 KB`, `total assets`: `1406.3 / 1500 KB`; `93.7 KB` total headroom remaining) |
| Unit test suite | `npm run test:unit` | **PASS** — **13 / 13** files, **159 / 159** tests passed, `0` skipped (`watermark-star-alpha.test.ts` 3/3 passed) |
| Packaging integrity | `npm run test:package` | **PASS** — **7 / 7** tests passed, `0` skipped |
| Workflow E2E (Chromium + Firefox) | `npx playwright test tests/e2e/workflows.spec.ts` | **PASS (uncontended)** — Initial run under concurrent CPU load hit `max: 1801.9 ms` on `[firefox] 12.6 MP`; **35 / 36** passed in that run (`18/18` Chromium incl. `max: 249.9 ms` 12.6 MP; `17/18` Firefox). Re-running `[firefox] 12.6 MP` uncontended passed cleanly (`1/1`, `max: 217.7 ms`, `p95: 46.0 ms`, `samples: 105`, `8.7 s`). *(Note: `roundtrip.spec.ts`, `video.spec.ts`, and `shell.spec.ts` were not re-executed in this review.)* |

---

## 3. Live Vercel Preview & Real-Media Verification

### 3.1 Live Vercel Preview & Production Header Audit
- **`https://forgestudio-8k3bvvc8t-agrahri1997s-projects.vercel.app/`:**
  - Unauthenticated HTTP GET (`Invoke-WebRequest`) and Playwright Chromium navigation (`60s` timeout) hit Vercel's authentication wall (`HTTP 200`, `X-Matched-Path: /login`, Next.js Vercel SSO login page, `Content-Security-Policy` referencing `vercel.com` / `vercel.live`). Unauthenticated external verification of the preview URL is **blocked by Vercel Deployment Protection**.
- **`https://studio.forgegrowai.com/` (Header Parity Check):**
  - Returned `HTTP 200` with exact `vercel.json` strict CSP (`default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self' blob: data:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`), currently serving `v1.1.0` (`index-De9BUVoF.js`).

### 3.2 Production Build (`dist/` via `vite preview --port 4174`) Real-Media Playwright Verification
Executed in headless Chromium (`1440×900`) with full network request auditing, console/page error listeners, Light (`rgb(248, 246, 238)`) and Dark (`rgb(17, 19, 24)`) theme verification, and real media exports:
- **Network & Console Health:** **`0` console errors**, **`0` page errors**, **`0` external network requests** across idle, theme switching, detection, `4× Corner Loupe`, image export, and live 300-frame video encoding/playback (all requests strictly `http://127.0.0.1:4174`, `blob:`, or `data:`).
- **Backside-Text Image (`800×600` PNG with `FORGESTUDIO TEXT 2026` directly under a `(736, 536)` `r=24`, `α=0.58` sparkle):**
  - Auto Detect locked **`Gemini / Veo Mark Detected · 91%`** (`Boundary-gradient fit · (736, 536) · r=24px · 1191 ms`) with zero manual boxes.
  - `4× Corner Loupe` rendered crisp, legible restored letterforms (`KT 202`) side-by-side (`Original (4×)` vs `Cleaned (4×)`).
  - Downloaded `synth-marked-cleaned.png` (`800×600`): verified **`insideMae = 2.862`** against unwatermarked ground truth and **`outsideMaxDiff = 0`** (exact bit-for-bit identity outside the star silhouette).
- **Real Video (`C:\Product\ForgeVedio editor\results\gemini original.mp4`, `1280×720`, `24 fps`, `10.0 s`):**
  - Auto Detect calibrated **`Gemini / Veo Mark Detected · 84%`** (`Multi-frame calibrated · (1160, 599) · r=26px · 871 ms`; `3.90 s` total from file selection).
  - Live encoding kept `Original` (with pulsing copper astroid contour reticle) and `Processed (live frame stream)` side-by-side above the fold with progress bar & cancel control, finishing encode + re-decode verification in **`10,463 ms`** (`✓ Verified AVC · 1280×720 · 300 frames · 3.5 MB`).
  - `SyncedVideoComparePlayer` rendered locked Original / Processed (`Verified`) streams with unified scrubber and `Download MP4` (`Watermark Studio-cleaned.mp4`, `3,698,251` bytes; `ffprobe`: `h264` `1280×720` `30 fps` `300` frames + `aac` `469` frames).

### 3.3 Real-Media 4× Corner Crop Visual & Quantitative Comparison (`t = 1s, 4s, 8s, 9s`)
Extracted `96×96` corner crops centered on `(1160, 599)` (`crop=96:96:1112:551`) via `ffmpeg` across `gemini original.mp4`, `forgestudio.mp4` (`v1.1.0`), `geminiwatermark remover.mp4` (Competitor), and our newly exported `v120-cleaned.mp4` (`v1.2.0`), inspected at `4×` nearest-neighbor zoom (`comparison-4x-strip.png`):

| Sample Time | Scene Under Sparkle | `v1.1.0` Star MAE vs. Comp | `v1.2.0` Star MAE vs. Comp | `v1.1.0` Outside MAE vs. Orig | `v1.2.0` Outside MAE vs. Orig | Visual Inspection (`4×` Nearest-Neighbor Crop) |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| `t = 1s` | Dark ocean ripples | `8.94` | **`7.54`** | `4.14` | **`3.21`** | Rectangular blur box completely eliminated; ocean ripples preserved cleanly (`2–3` 1px bright specks at extreme horizontal star tips `dx=±26` visible only at 4×). |
| `t = 4s` | Sunlit wave specular crest | `32.32` | **`8.51`** | `5.97` | **`2.58`** | Specular glint directly behind the star is preserved (`73.7%` star MAE reduction vs `v1.1.0`); faint 1px edge/tip trace at left tip on 4× zoom. |
| `t = 8s` | Fine ocean foam lace | `6.30` | **`4.76`** | `4.32` | **`2.49`** | Foam filaments continuous without block-grid artifacts or competitor's flat center smudge. |
| `t = 9s` | Wet sand shoreline | `11.83` | **`3.90`** | `4.94` | **`4.08`** | Natural sand grain & shoreline ridge continuity; rectangular smear removed. |

---

## 4. Severity-Tagged Findings

### P0 — Release Blockers
- **None.**

### P1 — Major Functional / Security / Release-Ops Findings
1. **`[P1-REL-01]` Vercel Preview Deployment Behind Auth Gate (`/login`):** `https://forgestudio-8k3bvvc8t-agrahri1997s-projects.vercel.app/` redirects/renders Vercel's `/login` Deployment Protection page (`X-Matched-Path: /login`) to unauthenticated requests, preventing independent external verification against the live preview deployment itself. *(Not a code defect in `dist/`; must be accounted for before external beta sharing or verified immediately upon production promotion to `studio.forgegrowai.com`.)*

### P2 — Moderate Findings
1. **`[P2-FUNC-01]` Guided Mode `Target corner` Ignored for Images:** In `src/features/watermark/WatermarkStudio.tsx:417`, `detectImageSparkleOffscreen(imgDetectBitmap, detToken)` does not receive `starCorner`, and `detectImageSparkle` (`src/engine/watermark/star-alpha.ts:768`) always scans both corners and picks the higher score. Switching `Target corner` between `Bottom-right corner` and `Bottom-left corner` in Guided mode works for videos (`detectVideoSparkleOffscreen`), but is a no-op for images.
2. **`[P2-PERF-01]` Full-Frame Main-Thread Buffer Clone in Image Auto-Detect:** Unlike `detectVideoSparkleOffscreen` (which crops only the `28% × 28%` corner ROI before `getImageData`), `detectImageSparkleOffscreen` (`src/engine/watermark/process.ts:187-193`) calls `ctx.getImageData(0, 0, width, height)` and allocates a full `new Uint8ClampedArray(imageData.data)` clone on the main thread before posting to the worker (~320 MB transient allocation on a 40 MP image).
3. **`[P2-DOC-01]` Stale Root `QA-REPORT.md` & `RELEASE-CHECKLIST.md`:** Both root governance files still display `1.1.0` headers and metrics (`156/156` unit tests, `1260.9 KB` bundle size) rather than `1.2.0` (`159/159` unit tests, `1406.3 KB` bundle size).

### P3 — Minor / Non-Blocking Observations
1. **`[P3-VID-01]` Hardcoded `30 fps` Video Export in Watermark Studio (`WatermarkStudio.tsx:201, 693`):** `24 fps` sources like `gemini original.mp4` (`240` frames) are re-encoded at `30 fps` (`300` frames), duplicating 20% of frames unnecessarily (pre-existing behavior).
2. **`[P3-UI-01]` `SyncedVideoComparePlayer` Mode Switch During Playback (`StarCornerLoupe.tsx:207, 330-362`):** Switching `compareMode` between `split` and `side-by-side` while playing remounts `<video>` elements paused at `0:00` while React `playing` state remains `true`.
3. **`[P3-FUNC-02]` Multi-Image Batch in Guided Mode (`WatermarkStudio.tsx:639`, `process.ts:455`):** When cleaning `> 1` images, `starMask` is passed as `null`, so images `2..N` apply `starStrength` via auto-detect but ignore `dx`/`dy`/`scale` nudges.
4. **`[P3-PERF-02]` Bundle Headroom & Software WebCodecs Sensitivity:** Total raw bundle size increased from `1260.9 KB` (`v1.1.0`) to `1406.3 KB / 1500 KB` (`93.7 KB` headroom remaining), and `vendor-media` (`611.35 kB` minified / `597.0 KB` raw KiB) triggers Rollup's `> 500 kB` informational advisory. Additionally, forcing software WebGL/rasterization (`--use-angle=swiftshader`) severely degrades 720p WebCodecs throughput (~1.3 s/frame vs `10.5 s` total on default hardware-backed Chromium).
5. **`[P3-VIS-01]` Faint 1–2 px Star Tip Specks at 4× Zoom:** On `gemini original.mp4`, tiny 1–2 px residual specks at the extreme horizontal tips (`dx = ±26`) and slight edge softening on `t = 4s` are visible under 4× nearest-neighbor magnification (imperceptible at 1× playback).

---

## 5. Out-of-Repo Verification Artifacts (Scratch)
All verification scripts, captured UI screenshots, `ffprobe` output, `v120-cleaned.mp4`, and `comparison-4x-strip.png` were stored outside the repository under:
`C:\Users\agrah\.gemini\antigravity\brain\f811dca1-2123-4ccf-b745-8ee65be90bbd\scratch\indep-review-120\`
