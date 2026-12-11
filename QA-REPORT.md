# QA Report — ForgeStudio 1.3.0 (Open Creative Automation Engine & Chrome Extension Companion)

Date: 2026-12-10 · Environment: Windows 10/11 (x64), Node 24.2.0, ffmpeg 9.0.1, Python 3.13.5 + Pillow, Info-ZIP unzip, Playwright Chromium + Firefox

## Gate summary

| Gate | Command | Result |
| --- | --- | --- |
| Dependency security | `npm audit --audit-level=high` | **PASS** — `0` vulnerabilities (`zod@4.6.7`, `jitless: true`, zero new runtime dependencies) |
| Typecheck | `npm run typecheck` | **PASS** — `0` errors |
| Lint | `npm run lint` | **PASS** — `0` errors, `0` warnings |
| Unit suite | `npm run test:unit` | **PASS** — **186/186** (`19` test files, `0` skipped) |
| Packaging integrity | `npm run test:package` | **PASS** — **7/7** (`unzip -t` + Python `testzip` + SHA-256 + DOS year check, `0` skipped) |
| E2E (Chromium + Firefox) | `npm run test:e2e` | **PASS** — **96/96** (`48` Chromium + `48` Firefox, `0` skipped) |
| Size budgets (raw bytes) | `npm run test:size` | **PASS** — **7/7** unmodified budgets (`app core` 361.0 KB/400, `react` 205.3/350, `ui` 115.3/250, `media` 597.0/800, `misc` 142.8/200, `workers` 34.3/40, `total` 1493.8 KB/1500 KB) |
| Chrome Extension Companion | `npm run build:extension` | **PASS** — decoupled `dist-extension/` (`0 KB` in web `dist/`) + `ForgeStudio-Chrome-Extension-1.3.0.zip` (`232.3 KB`), MV3 permissions strictly `['activeTab','contextMenus','downloads','storage']` |
| WCAG 2.2 AA contrast | `npm run contrast` | **PASS** — **62/62** pairs (light + dark) + Playwright keyboard shortcut & focus audits |
| Independent Reviews & Benchmarks | `docs/release/1.3.0/INDEPENDENT-REVIEW.md`, `BENCHMARK-REPORT.md` | **PASS WITH EXPLICIT LIMITATIONS** across M1–M5 (`0` P0, `0` blocking P1 remaining) |

## Key improvements verified beyond 1.2.0

- **Transactional CommandBus & MediaResourceManager (`M1`):** Shared Zod-validated `sharedCommandBus` (`previewDiff`, `runTransaction`, atomic state rollback, `finally` scratch cleanup, `externalRollback` boundary), `MediaResourceManager` (`24` bitmaps / `128 MB` LRU cache, OPFS scratch cleanup, `navigator.storage.estimate()` quota monitoring, GPU device-loss recovery signals, project-delete cascade cleanup), and Unified Scene Graph (`UnifiedSceneGraph`, `evaluateSpringZoomAt`).
- **Open Creative Workflow Standard v1.0 & Batch Automation (`M1`–`M2`):** Versioned `.fstemplate.json`, `.fsrecipe.json`, `.fsprofile.json`, `.fsreport.json` with `0.9 -> 1.0` migration, DAG cycle check, prototype/XSS/URL/traversal fuzz hardening (`4096` max nodes, `16` max depth, `2 MB` cap), 4 editable templates with live-hover preview (`TemplateGalleryModal`), deterministic `Visual-to-Code` compiler, `Batch Recipe Runner` with artifact-verified checkpoint resume & strict unsupported-op errors, `Cmd/Ctrl + K` Command Palette, and live Privacy/Resource `TelemetryPill` (`0 external calls`).
- **Timeline v2, Broadcast Audio DSP & Pre-Export QA Gate (`M3`):** Two-pass streaming ITU-R BS.1770-4 K-weighted loudness (`-14 / -16 / -23 LUFS`), continuous 4x Lanczos-4 oversampled `-1.0 dBTP` true-peak limiter across `10s` export windows, RMS silence detection & non-destructive ripple split, real decoded waveform strips, Spring Zoom Keyframes across preview & export, NLE `J`/`K`/`L`/`S` shortcuts, collapsible inspector, and pre-export sampled-frame QA scan (`black-frame-scan`, `frozen-frame-scan`, `audio-true-peak`).
- **Progressive Multi-Backend Compositor & Decoupled MV3 Chrome Extension (`M4`–`M5`):** `WebGPU -> WebGL2 -> Canvas2D` capability probing + device-loss fallback via `SceneCompositor`, reproducible Chromium/Node p50/p95 benchmarks, and isolated MV3 Chrome Extension sharing `src/engine/watermark/star-alpha.ts` directly with Light/Dark themes and zero remote fetches.

## Known limitations (explicit & honest)

- **Audio/GIF batch scope:** Batch Recipe Runner executes real RGBA transforms (`watermark.clean`, `image.crop`, `image.resize`, `image.adjust`, `image.export`, `qa.verifyMedia`); `video.*` and `gif.create` batch steps fail cleanly with guidance to export inside Video Studio / GIF Maker.
- **Checkpoint reload artifacts:** Batch checkpoints persist verification hashes in `localStorage`; in-session resumes deliver cached processed outputs, while across-reload resumes report `Skipped (hash verified)` rather than serving raw uncleaned input bytes.
- **GPU Compositor parity:** `SceneCompositor` performs live WebGPU/WebGL2 probing, WebGL2 context/shader health checks, and deterministic GPU device-loss downgrade, delegating frame rasterization to `drawVideoFrame()` (`0.0` Preview=Export divergence).
- **Watermark provenance notice:** Visible mark cleanup removes visible corner overlays only and never clears invisible provenance signals (SynthID, C2PA).
