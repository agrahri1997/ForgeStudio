# Feature Verification Matrix

Legend: ✅ verified by automated test · 👁 verified manually / browser visual walk · ⚠ known limitation (documented, never claimed)

| Feature | Unit | E2E | Notes |
| --- | --- | --- | --- |
| Project create/autosave/recover | ✅ | ✅ | `project-store.test.ts` (revision serialization & drag coalescing) + round-trip matrix 7/7 + heartbeat recovery |
| Project ZIP export/import (embedded media) | ✅ | ✅ | `project-io-security.test.ts` 7/7 (MIME/SVG/dimensions/missing-entry/asset-re-ID) + bundle round-trip spec |
| Project JSON import (corrupt / future schema / references media) | ✅ | ✅ | 16 MB pre-parse limit + dedicated clear messages per case |
| Full local data wipe | — | ✅ | verified down to empty object stores with discard-on-close & media cleanup |
| Import validation (bad PNG, SVG, HEVC, truncated, corrupt MP4) | ✅ | ✅ | classify + unsigned PNG + 14-bit WebP + disguised SVG preflight |
| Import dedup (SHA-256, incremental) | ✅ | — | NIST vectors; zero-copy worker transfer; 500 MB benchmark (8 MB reads); project-asset linking fixed |
| Image header preflight (bomb rejection) | ✅ | ✅ | 30000×30000 PNG rejected pre-decode `<5s` |
| Image crop (8 orientations) / adjust / layers / shortcuts | ✅ | ✅ | `image-render.test.ts` (17 tests) + workflow A & A2 (rotated 90° crop + `Ctrl+Z`/`Ctrl+Y`) |
| Image export PNG/JPEG/WebP | ✅ | ✅ | `40 MP` render cap + `verifyImageBlob()` download verified |
| Video: full 21-step workflow (import MP4+WebM → edit → export) | — | ✅✅ | Chromium + Firefox; outputs verified by ffprobe/ffmpeg/PIL |
| Video native playback, audio preview + unmount cleanup | ✅ | ✅ | `drawVideoFrame` `videoWidth`/`videoHeight` live `<video>` sizing + `audioGainAt` envelopes + center-pixel preview & `releasePreviewMedia()` verified (`VID-PREVIEW-01`, `D10`) |
| Video timeline trim/split/reorder | ✅ | ✅ | timeline-model 24 cases + workflow steps |
| Video export MP4 (disk-streamed) | ✅ | ✅✅ | FSA path, flat memory; partial file discarded on cancel |
| Video export WebM (bounded memory) | ✅ | ✅✅ | Paged 1 MB sink (`openMemorySink`), 512 MB cap; honest no-picker messaging |
| Audio in exports | — | ✅✅ | opus-in-mp4 substitution disclosed pre-export; clip + audio track fades; silence/black audits clean |
| Export cancellation + recovery | ✅ | ✅✅ | cancel mid-run (`output.cancel()` + partial discarded), re-export after cancel |
| GIF frames/limits + worker encode | ✅ | ✅ | `planGif` + `GifEncoderClient.cancel()` tests + D2 real multi-frame GIF encode & download |
| Watermark authorization gate | — | ✅ | blocked-without-auth spec; required for both image & video cleanup |
| Watermark optical star-mask engine (`star-alpha.ts`: Auto Detect, Guided, 4× Corner Loupe, Live Side-by-Side Synced Video) | ✅ | ✅✅ | `watermark-star-alpha.test.ts` (`MAE < 8` over backside text, `0` outside delta, temporal video calibration); E2E Chromium+Firefox auto-detect corner sparkle + 4× Loupe + Guided adjustments; verified real `gemini original.mp4` WebCodecs H.264+AAC MP4 (`737 ms` calibrate, `5.2 s` encode, `26.32 MB` flat heap, `starMaeVsComp` `3.96–8.89`) |
| Watermark manual inpaint (image + video preview & export) | ✅ | ✅✅ | 8px padded context + temporal blend, `patchPass` fixed & verified distinct vs diffusion, interactive `Split` slider + presets (`Gemini image mark` bottom-right `0.89`, `Veo` bottom-right `0.86`, `Bottom-left`), frame scrubber, 12.6 MP worker responsiveness (`max < 800 ms`), video mode first-frame preview & WebCodecs export, sole-asset removal schema preservation (`WM-ASSET-01`) |
| ZIP security (bomb/ratio/traversal/dup/ZIP64/descriptor/encrypted) | ✅ | — | `zip-hardened.test.ts` (12) + `zip-security.test.ts` (13) incl. `\`/`..`/prototype-key & remaining-total byte caps |
| Source archive integrity (real DEFLATE, DOS mtimes) | ✅ | ✅ | `package-source.test.ts` 7/7: `unzip -t` + Python `testzip` + DOS year check + SHA-256 + intended-set check |
| Schema validation (`zod@4.6.7`, `jitless: true`) | ✅ | ✅ | 9 unit cases + `'bottom-left'` preset + strict CSP verified |
| Privacy (no external requests) | — | ✅✅👁 | asserted on Chromium, Firefox (`106/106`), live `--load-extension`, mobile PWA walkthrough, and zero external requests across `<ForgeSocialCallout />` exports |
| Responsive 360/390/412/768/1280/1366/1440 + mobile PWA & bottom sheets | — | ✅👁 | `pwa-mobile.spec.ts` (`390×844` & `412×915` single Watermark zero-state card + `0` overflow across 6 screens), `manifest.webmanifest` (`192/512` maskable + shortcuts), `#14281D`/`#0F1F17` `<meta name="theme-color">`, `sw.js`, `MobileBottomSheet` studio drawers |
| Keyboard shortcuts (`Ctrl+Z/Y`, `Space`, `Delete`, tool keys) | — | ✅ | workflow & rotated-crop specs + dialog guards |
| prefers-reduced-motion | — | ✅ | transitions collapse |
| Contrast WCAG 2.2 AA | — | ✅ | `74/74` pairs, light + dark (incl. `--topbar-*`, `--heading`, `--accent-ink`, `--sage` + Deep Forest anchor) |
| Size budgets | — | ✅ | `7/7` raw budgets unmodified (`app core 375.1 / 400 KB`, `total 1498.9 / 1500 KB`; Chrome extension isolated in `dist-extension/` `23.6 KB` ZIP) |
| Open-source notices (`THIRD_PARTY_NOTICES.txt` + MPL-2.0) | — | ✅👁 | Settings link (`1.3.1`) + HTTP `200 OK` verified on same origin |
| Transactional CommandBus & MediaResourceManager (`M1`) | ✅ | ✅ | `command-bus-and-resources.test.ts` (6 tests: previewDiff, rollback, finally scratch, LRU/quota/device-loss) |
| Open Creative Workflow Standard + Templates + Batch Runner (`M1`–`M2`) | ✅ | ✅ | `workflow-standard.test.ts` (6 fuzz/DAG tests), `m2-workflows.test.ts` (4 tests), `m2-automation.spec.ts` (Chromium+Firefox: TelemetryPill, Templates, Ctrl+K CommandPalette, Batch + Checkpoint Resume, 0 egress) |
| Timeline v2 + Streaming ITU-R BS.1770 Audio DSP + Pre-Export QA (`M3`) | ✅ | ✅ | `m3-dsp-qa.test.ts` (5 BS.1770/Lanczos-4/RMS/QA tests), `m3-timeline-dsp.spec.ts` (Chromium+Firefox: NLE S/L split, Spring Zoom, -14 LUFS profile, QA check) |
| Progressive Multi-Backend Compositor (`M4`) | ✅ | ✅ | `m4-compositor-stress.test.ts` (4 unit/stress tests) + `m4-compositor.spec.ts` (Chromium real WebGL2 `texImage2D`/`drawArrays` -> `webglcontextlost` -> `TelemetryPill` live `CANVAS2D` + `MAE <= 3.0`) + `BENCHMARK-REPORT.md` |
| MV3 Chrome Extension Companion (`extensions/chrome/`, `M5`) | ✅ | ✅ | `m5-extension.test.ts` (strict MV3 permissions, CSP, zero eval/fetch audit, ZIP check) + `m5-extension.spec.ts` (real Chromium `--load-extension` SW + PNG download + Firefox popup smoke, Clean+Finish+Auth+Optimize+Light/Dark matching `1.3.1` Deep Forest palette, 0 egress) |

Browser coverage (reproducible):
- Chromium (Playwright headless, `53/53` E2E specs pass — WebCodecs video, Image, Watermark image+video, GIF, IDB, FSA picker, Templates/Batch/Palette, Timeline v2/DSP, WebGL2 `webglcontextlost` equivalence, real `--load-extension` Chrome Extension, `390×844`/`412×915`/`1366×768` PWA & zero-overflow checks).
- Firefox (Playwright headless, `53/53` E2E specs pass — WebCodecs video w/ Opus-in-MP4 & bounded memory fallback, Image, Watermark, GIF, IDB, Templates/Batch/Palette, Timeline v2/DSP, Chrome Extension popup, `390×844`/`412×915`/`1366×768` PWA & zero-overflow checks).
- WebKit 27.2 (Playwright Windows baseline probe on `v1.0.1`: hub, Settings capability detection, Image Studio + GIF Maker worker encode passed with `0` errors; `v1.1.0` macOS/iOS Safari not interactively tested `⚠`).
