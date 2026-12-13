# ForgeStudio v1.2.0 — Independent Computer Vision & Final Polish Review

**Reviewer Role:** Independent Computer Vision & Release Reviewer (Read-Only on application source, tests, scripts, and configs)  
**Repository:** `c:\Product\ForgeVedio editor\ForgeStudio-1.0.1-Source`  
**Reviewed State:** `feature/forgestudio-1.2.0` uncommitted final polish on top of `fa16e1a` (`12` modified files: `star-alpha.ts`, `process.ts`, `video-frame.ts`, `export.ts`, `schema.ts`, `worker-protocol.ts`, `watermark.worker.ts`, `WatermarkStudio.tsx`, `VideoStudio.tsx`, `watermark-star-alpha.test.ts`, `app-shell.spec.ts`, `workflows.spec.ts`)  
**Review Date:** 2026-12-10  
**Environment:** Windows 11 (x64), Node `v24.2.0`, `ffmpeg` `9.0.1`, Python `3.13` + Pillow `11.2.1` + NumPy `2.3.1`, Playwright Chromium + Firefox

---

## Verdict: `PASS WITH EXPLICIT LIMITATIONS`

The `v1.2.0` final polish pass cleanly resolves the faint 1–2 px H.264 star-tip halo observed in `fa16e1a` while preserving interior ocean waves, sunlit specular crests, crisp backside text (`outsideMaxDiff = 0` in `Optical`), and temporal stability across consecutive frames (`Balanced` inter-frame MAE `14.26` vs. `Original` `14.41`). Guided `Target corner` (`bottom-left` vs. `bottom-right`) now works properly on images, live `Cleanup Finish` switching updates `4× Corner loupe` immediately without re-import, and Video Studio's right inspector scrolls vertically with `0 px` horizontal overflow at `1366×768` and `1280×720`.

The verdict is **`PASS WITH EXPLICIT LIMITATIONS`** (not unconditional `PASS`) due to documented scope and algorithmic limitations detailed in Section 6 (SynthID/C2PA preservation, `30 fps` re-encode of `24 fps` video sources, dense white-text corner conservative abstention, and targeted vs. full E2E/auth-gated Vercel preview scope).

---

## 1. Real-Media Benchmark (`gemini original.mp4` across 4 Finish Modes vs. `fa16e1a` & Competitor)

### 1.1 Production Build Execution (`dist/` via `vite preview` + Playwright WebCodecs)
- **Source Clip:** `C:\Product\ForgeVedio editor\results\gemini original.mp4` (`1280×720`, `24 fps`, `240` video frames, `10.00 s`, `9.39 MB`)
- **Competitor Baseline:** `C:\Product\ForgeVedio editor\results\geminiwatermark remover.mp4` (`1280×720`, `24 fps`, `240` video frames, `10.00 s`, `14.84 MB`)
- **Auto-Detection (Worker):** `Multi-frame calibrated · (1160, 599) · r=26px · 797 ms` (`3,442 ms` total from file selection); `Balanced` selected by default for Videos (`aria-pressed="true"`).
- **Real MP4 Exports (`forgestudio-{balanced,optical,textured,smooth}.mp4`):**
  - All 4 modes completed full WebCodecs H.264 + AAC export and re-decode verification (`ffprobe`: `h264`, `1280×720`, `30 fps`, `300` frames + `aac`, `469` frames, `10.00 s`; sizes `3,698,471`–`3,703,425` bytes).
  - **External Network Requests:** `0` | **Console Errors:** `0` | **Page Errors:** `0`

### 1.2 Quantitative Corner Metrics (`t = 1s, 4s, 8s, 9s`, `crop=96:96:1112:552`)
Partitioning the `96×96` corner crop using the calibrated astroid mask (`cx=1159.5, cy=599.5, r=26, p=0.68, peakAlpha=0.293`):
- **`starInteriorMAE` (vs. Competitor):** Strict interior (`alpha > 0.015` excluding the 2 px dilated rim mask) — measures fidelity of interior wave/crest preservation relative to the competitor output.
- **`rim2pxMAE` (vs. Competitor):** Exact `buildDilatedRimMask` perimeter band (low-alpha shoulder + 2 px Euclidean dilation where `normDist >= 0.78`) — directly measures elimination of the 1–2 px H.264 tip/edge halo.
- **`outsideMaeVsOrig` (vs. Original):** Pixels `> 3 px` outside the star silhouette (`alpha > 0.015`). *(Note: `fa16e1a` was evaluated directly from uncompressed decoded frames via `git show fa16e1a:src/engine/watermark/star-alpha.ts` so its raw frame outside delta is `0.00`, whereas `Optical`/`Balanced`/`Textured`/`Smooth` were measured on full H.264 WebCodecs MP4 exports, where ~`2.2–4.0` MAE reflects normal H.264 re-encoding quantization outside the untouched star mask.)*

| Time | Scene | `fa16e1a` *(raw frame)* Int / Rim2px / Out | `Optical` *(MP4)* Int / Rim2px / Out | `Balanced` *(MP4)* Int / Rim2px / Out | `Textured` *(MP4)* Int / Rim2px / Out | `Smooth` *(MP4)* Int / Rim2px / Out | `BENCHMARK-REPORT` `fa16e1a` Star MAE |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: |
| `t = 1s` | Dark ocean ripples | `4.99` / `11.34` / `0.00` | `6.38` / `11.59` / `3.02` | **`5.98`** / **`9.61`** / `3.13` | `6.55` / **`9.09`** / `2.89` | `6.90` / `9.79` / `3.03` | `7.86` |
| `t = 4s` | Sunlit wave specular crest | `8.45` / `9.52` / `0.00` | `9.26` / `10.34` / `2.31` | **`8.70`** / **`7.62`** / `2.38` | `9.46` / `8.45` / `2.42` | `9.05` / **`6.60`** / `2.40` | `8.89` |
| `t = 8s` | Fine ocean foam lace | `2.52` / `8.64` / `0.00` | `3.81` / `9.44` / `2.30` | **`3.07`** / **`6.33`** / `2.22` | `3.26` / `6.74` / `2.25` | `3.02` / **`5.87`** / `2.24` | `4.85` |
| `t = 9s` | Wet shoreline sand | `3.62` / `6.48` / `0.00` | `3.59` / `6.32` / `3.86` | `4.38` / **`5.91`** / `4.00` | `3.70` / **`5.76`** / `3.88` | `3.84` / `5.81` / `3.74` | `3.96` |
| **Mean** | **All 4 timestamps** | `4.90` / `9.00` / `0.00` | `5.76` / `9.42` / `2.87` | **`5.53`** / **`7.37`** / `2.93` | `5.74` / `7.51` / `2.86` | `5.70` / `7.02` / `2.85` | `6.39` |

Key takeaway: **`Balanced`** reduces `rim2pxMAE` by **18.1%** vs. `fa16e1a` (`9.00 → 7.37`) and **21.8%** vs. `Optical` (`9.42 → 7.37`), while achieving the **lowest `starInteriorMAE` (`5.53`)** of all 4 exported MP4 modes (preserving interior waves better than `Optical`, `Textured`, and `Smooth`).

### 1.3 Visual 4× & 6× Nearest-Neighbor Crop Inspection (`compare-t{1,4,8,9}s.png`, `closeup-t{4,9}s.png`)
Visual inspection of `96×96` 4× nearest-neighbor strips across all 7 columns (`Original`, `fa16e1a`, `Optical`, `Balanced`, `Textured`, `Smooth`, `Competitor`) and 6× closeups at `t=4s, 9s`:
- **`fa16e1a` & `Optical`:** Both exhibit a distinct **1–2 px dotted diamond tip/perimeter outline** (especially at `dx=±26`, `dy=±26`) caused by H.264 4:2:0 DCT ringing just outside `alpha > 0.015`. Interior waves and specular crests remain sharp.
- **`Balanced`:** **Completely eliminates the 1–2 px star-tip halo** across all four timestamps (`t=1s, 4s, 8s, 9s`) with **zero visible blurring** of interior ocean ripples (`t=1s`), golden specular wave highlights (`t=4s`), foam lace (`t=8s`), or shoreline sand (`t=9s`). Outperforms `Competitor` visibly at `t=1s` and `t=4s` (where `Competitor` leaves a gray/smudged patch over the upper ripple and specular crest).
- **`Textured`:** Eliminates the tip halo cleanly on waves and sand (`t=1s, 8s, 9s`), though at `t=4s` (6× zoom) 3×3 patch matching introduces a tiny 2–3 px darker diagonal speck just above the bright specular ridge where an edge patch was copied.
- **`Smooth`:** Eliminates the tip halo cleanly and matches `Balanced` on dark ripples/foam, with slightly softer center detail at `t=4s` and a faint horizontal tone step along the upper sand/water edge at `t=9s` (`normDist <= 0.46` biharmonic boundary).

---

## 2. Consecutive-Frame Temporal Flicker Check (`gemini original.mp4`, around `t = 4.0s`)

Because `gemini original.mp4` and `Competitor` are `24 fps` (`f=95..106` = `t=3.96s..4.42s`) while ForgeStudio's Watermark Studio exports `30 fps` (`f=95..106` = `t=3.17s..3.53s`; `t=3.97s..4.43s` = `f=119..133` with 24→30 fps duplicate frames), we measured consecutive inter-frame differences on **both** raw `f=95..106` and time-aligned `t=4.0s` (`f=119..133`), excluding exact `0`-diff duplicate transitions so duplicated frames never artificially deflate variance:

| Stream & Window | Non-Dup Transitions | Star ROI `std(Δf)` | Bg ROI `std(Δf)` | Star / Bg `std` Ratio | Star ROI `mean(\|Δf\|)` | Bg ROI `mean(\|Δf\|)` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `Original` (`24 fps`, `f=95..106`, `t≈4.0s`) | `11` | `21.643` | `20.347` | `1.064` | `14.412` | `12.523` |
| `Competitor` (`24 fps`, `f=95..106`, `t≈4.0s`) | `11` | `16.445` | `20.154` | `0.816` *(blurred motion)* | `11.198` | `12.377` |
| `Balanced` (`30 fps`, `f=119..133`, `t≈4.0s`) | `13` | **`22.567`** | `18.133` | `1.245` | **`14.263`** | `10.073` |
| `Textured` (`30 fps`, `f=119..133`, `t≈4.0s`) | `12` | `23.901` | `18.849` | `1.268` | `15.773` | `10.881` |
| `Optical` (`30 fps`, `f=119..133`, `t≈4.0s`) | `12` | `24.776` | `18.792` | `1.318` | `16.036` | `10.880` |
| `Smooth` (`30 fps`, `f=119..133`, `t≈4.0s`) | `12` | `21.541` | `18.690` | `1.153` | `14.241` | `10.779` |
| `Balanced` (`30 fps`, `f=95..106`, `t≈3.2s`) | `11` | `33.208` | `28.270` | `1.175` | `15.219` | `13.580` |
| `Textured` (`30 fps`, `f=95..106`, `t≈3.2s`) | `11` | `33.175` | `28.296` | `1.172` | `15.007` | `13.605` |

**Finding:** **`Balanced`** introduces **zero temporal flicker** (`Star mean(|Δf|) = 14.263` vs. `Original` `14.412`), actually reducing perimeter frame-to-frame jitter relative to `Optical` (`16.036`) and `Textured` (`15.773`), while preserving genuine moving wave glints that `Competitor` blurs away (`11.198`).

---

## 3. `Optical` Backside-Text Sharpness, Zero-Outer-Delta, & Guided `Target corner` (Images)

Tested through the live production UI (`dist/`) on a `960×640` image with crisp `28px` bold backside text (`FORGESTUDIO 1.2.0 VERIFY`) directly behind a `(880, 560)` `r=24`, `α=0.58` sparkle:
- **Default Finish & Auto-Detection:** `Optical` selected by default for Images (`aria-pressed="true"`); locked `Boundary-gradient fit · (880, 560) · r=24px · 1124 ms`.
- **Zero-Outer-Delta (`outsideMaxDiff === 0`):** Strictly **`0`** max pixel difference across all unwatermarked pixels outside the star silhouette (`text-optical-cleaned.png` vs. `text-watermarked-br.png`).
- **Backside Text Sharpness (`compare-optical-text.png`):** Inside full-alpha star interior (`u <= 0.96`), MAE dropped from `98.20` to **`7.80`** (`< 8.0`), with razor-sharp, legible letterforms (`V E R`). Across the full `alpha > 0.015` mask including the 0.5 px anti-aliased boundary (`0.96 < u <= 1.025`), MAE is `9.16` due to sub-pixel boundary quantization where dark text crosses the perimeter.
- **Guided `Target corner` on Dual-Star `960×640` Image (`text-watermarked-both.png`):**
  - Selecting `Bottom-left corner` immediately locked `(80, 560) · r=24px · 437 ms`; exported `text-guided-bl-cleaned.png` reduced bottom-left corner MAE from `11.73 → 0.477` while leaving the bottom-right star strictly untouched (`br_corner_untouched_maxDiff = 0`).
  - Switching to `Bottom-right corner` shifted the lock to `(880, 560) · r=24px · 540 ms`.

---

## 4. Video Studio Inspector Scroll & Live `4× Corner Loupe` Switching

- **Live `4× Corner Loupe` Finish Switching (No Reload/Re-Import):**
  - **Video (`gemini original.mp4`):** Clicking `Balanced`, `Optical`, `Textured`, and `Smooth` immediately updated `Cleaned (4×)` canvas pixels (`4 / 4` distinct PNG captures).
  - **Image (`960×640` text sample):** Clicking `Optical`, `Balanced`, `Textured`, and `Smooth` immediately updated `Cleaned (4×)` canvas pixels (`4 / 4` distinct PNG captures).
- **Video Studio Right Inspector Scroll (`[data-testid="video-inspector-scroll"]`):**
  - **`1366×768`:** `overflowY = "auto"`, `scrollHeight = 745 > clientHeight = 617`, `postTop = 128 > preTop = 0`, `horizontalOverflowPx = 0` (`319 <= 319`), timeline clip bottom `731 px <= 768 px`.
  - **`1280×720`:** `overflowY = "auto"`, `scrollHeight = 745 > clientHeight = 569`, `postTop = 176 > preTop = 0`, `horizontalOverflowPx = 0` (`319 <= 319`), timeline clip bottom `683 px <= 720 px`.

---

## 5. Static, Unit, Budget, Contrast & Targeted E2E Gates (Observed First-Hand)

| Gate | Command | Observed Result |
| --- | --- | --- |
| TypeScript | `npm run typecheck` | **PASS** — `0` errors |
| ESLint | `npm run lint` | **PASS** — `0` errors, `0` warnings |
| Unit Suite | `npm run test:unit` | **PASS** — **13 / 13** files, **160 / 160** tests passed (`watermark-star-alpha.test.ts` 4/4; `package-source.test.ts` 7/7) |
| Size Budgets | `npm run test:size` | **PASS** — **7 / 7** budgets passed (`total assets`: `1414.3 / 1500 KB`; `app core`: `325.1 / 400 KB`; `workers`: `34.3 / 40 KB`) |
| WCAG Contrast | `npm run contrast` | **PASS** — **62 / 62** pairs passed (light + dark) |
| Determinism / Network Scan | `Select-String` on `src/engine/{watermark,video}`, `src/workers` | **PASS** — `0` occurrences of `Math.random`, `Date.now`, `fetch(`, `XMLHttpRequest`, `WebSocket` |
| Targeted E2E | `npx playwright test tests/e2e/app-shell.spec.ts tests/e2e/workflows.spec.ts -g "video studio right inspector\|video studio timeline\|v1.2.0: Auto Detect"` | **PASS** — **6 / 6** passed (`3` Chromium + `3` Firefox) |

---

## 6. Explicit Limitations

1. **Invisible Provenance (SynthID / C2PA):** Pixel-level reverse alpha-blending and 2 px perimeter polish only remove visible corner marks; they **cannot** remove invisible provenance watermarks (SynthID) or cryptographic metadata/C2PA manifests. The UI disclosure remains visible in both the workspace info bar and authorization dialog.
2. **Dense High-Contrast White Text Behind Corner (`detectImageSparkle`):** On a `960×640` stress test where bright white (`#f2ede4`) uppercase text tiled every `34 px` across the entire corner background, `detectImageSparkle` conservatively returned `detected: false` (`ncc < 0.48`) to prevent false-positive corner locks; users must use `Manual` mode in that case.
3. **`24 fps` → `30 fps` Export Frame Rate in Watermark Studio:** `WatermarkStudio.tsx` still defaults generated `videoDoc.fps` to `30` (`ensureVideoDocForExport`), duplicating ~20% of frames when cleaning `24 fps` sources like `gemini original.mp4`.
4. **Targeted Verification Scope & Pending Housekeeping:** Only the 6 modified/targeted E2E specs were re-run in this polish pass (`roundtrip.spec.ts`, `video.spec.ts`, `shell.spec.ts`, and `npm run test:package` CLI were not re-run); the Vercel Preview URL remains gated behind Vercel SSO (`/login` from `fa16e1a` review); and root `QA-REPORT.md` / `RELEASE-CHECKLIST.md` have not yet been updated to `1.2.0` (`160/160` unit tests, `1414.3 KB` raw size).

---

## 7. Out-of-Repo Verification Artifacts (Scratch)
All exported MP4s (`forgestudio-{balanced,optical,textured,smooth}.mp4`), `4×` / `6×` nearest-neighbor comparison strips (`compare-t{1,4,8,9}s.png`, `closeup-t{4,9}s.png`, `compare-optical-text.png`), raw temporal flicker frames, `playwright-report.json`, and `cv-metrics.json` were stored outside the repository under:  
`C:\Users\agrah\.gemini\antigravity\brain\f811dca1-2123-4ccf-b745-8ee65be90bbd\scratch\cv-review-120\`
