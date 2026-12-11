# QA Report — ForgeStudio 1.3.1 (UI/UX Redesign & Native Mobile PWA)

Date: 2026-12-11 · Environment: Windows 10/11 (x64), Node 24.2.0, ffmpeg 9.0.1, Python 3.13.5 + Pillow, Info-ZIP unzip, Playwright Chromium + Firefox

## Gate summary

| Gate | Command | Result |
| --- | --- | --- |
| Dependency security | `npm audit --audit-level=high` | **PASS** — `0` vulnerabilities (`zod@4.6.7`, `jitless: true`, zero new runtime dependencies) |
| Typecheck | `npm run typecheck` | **PASS** — `0` errors |
| Lint | `npm run lint` | **PASS** — `0` errors, `0` warnings |
| Unit suite | `npm run test:unit` | **PASS** — **186/186** (`19` test files, `0` skipped) |
| Packaging integrity | `npm run test:package` | **PASS** — **7/7** (`unzip -t` + Python `testzip` + SHA-256 + DOS year check, `0` skipped) |
| E2E (Chromium + Firefox) | `npm run test:e2e` | **PASS** — **106/106** (`53` Chromium + `53` Firefox, `0` skipped; includes `pwa-mobile.spec.ts` `390×844`/`412×915`/`1366×768` mobile PWA & 0-overflow checks, live Chromium `--load-extension`, `webglcontextlost` -> Canvas2D visual equivalence, & strict QA) |
| Size budgets (raw bytes) | `npm run test:size` | **PASS** — **7/7** unmodified budgets (`app core` 375.1 KB/400, `react` 205.3/350, `ui` 115.5/250, `media` 597.0/800, `misc` 142.8/200, `workers` 34.3/40, `total` 1498.9 KB/1500 KB) |
| Chrome Extension Companion | `npm run build:extension` | **PASS** — decoupled `dist-extension/` (`0 KB` in web `dist/`) + `ForgeStudio-Chrome-Extension-1.3.1.zip` (`23.6 KB`), MV3 permissions strictly `['activeTab','contextMenus','downloads','storage']` with matching Deep Forest + Oat/Obsidian palette |
| WCAG 2.2 AA contrast | `npm run contrast` | **PASS** — **74/74** pairs (light + dark, including Deep Forest `--topbar-*` & `--sage`/`--accent-ink` pairs) + Playwright keyboard shortcut & focus audits |
| Independent Review (`1.3.1`) | `docs/release/1.3.1/INDEPENDENT-REVIEW.md` | **PASS WITH EXPLICIT LIMITATIONS** (`0` P0, `0` P1; P2 `RV-131-1` dark-transition screenshot capture & `RV-131-2` `/sw.js` headers + `navigate` guard resolved post-review) |

## Key improvements verified beyond 1.3.0

- **Native Mobile PWA & Safe-Area Shell (`index.html`, `public/manifest.webmanifest`, `public/sw.js`, `src/app/pwa.ts`, `App.tsx`, `StudioHeader.tsx`):** Standalone manifest (`id: "/"`, `scope: "/"`, `theme_color: "#14281D"`, `background_color: "#FAF7F1"`, `192x192` & `512x512` `any` + `maskable` icons, studio launch shortcuts), dynamic `<meta name="theme-color">` sync (`#14281D` Light / `#0F1F17` Dark), production-only same-origin network-first `sw.js`, `beforeinstallprompt` install flow in `SettingsView`, `100dvh` + `overscroll-behavior-y: none`, frosted-glass Mobile Bottom Tab Bar (`5` equal `48px` tabs), and persistent `Undo`/`Redo` in `StudioHeader`.
- **ForgeGrow Signature + Deep Forest Dual-Theme Tokens (`src/design-system/main.css`, `extensions/chrome/popup.css`):** Deep Forest top bar & left rail (`#14281D` Light / `#0F1F17` Dark), Warm Oat Cream Light (`#FAF7F1` / `#C7401A` Forge Ember), Warm Obsidian Espresso Dark (`#171310` / `#FF6B3D` Luminous Ember), paired across Web App & Chrome Extension Companion (`74/74` WCAG 2.2 AA pairs passing).
- **Mobile & Zero-State Redesign Across All Studios:** Single centered Watermark Studio zero-state card (`watermark-empty-card` with hidden empty `<aside>` & media controls) + slim mobile top compare bar + dock (`MobileBottomSheet`); App-first `2×2` mobile / `4-col` desktop Project Hub launcher; Lightroom-style Image bottom dock + sheet; CapCut-style Video mobile inspector `MobileBottomSheet` + fixed tab contrast; touch-safe GIF frame selection bar + sticky Export CTA; lazy-split `VideoStudio` keeping `total assets` at `1498.9 KB / 1500 KB`.

- **Transactional CommandBus & MediaResourceManager (`M1`):** Shared Zod-validated `sharedCommandBus` (`previewDiff`, `runTransaction`, atomic state rollback, `finally` scratch cleanup, `externalRollback` boundary), `MediaResourceManager` (`24` bitmaps / `128 MB` LRU cache, OPFS scratch cleanup, `navigator.storage.estimate()` quota monitoring, GPU device-loss recovery signals, project-delete cascade cleanup), and Unified Scene Graph (`UnifiedSceneGraph`, `evaluateSpringZoomAt`).
- **Open Creative Workflow Standard v1.0 & Batch Automation (`M1`–`M2`):** Versioned `.fstemplate.json`, `.fsrecipe.json`, `.fsprofile.json`, `.fsreport.json` with `0.9 -> 1.0` migration, DAG cycle check, prototype/XSS/URL/traversal fuzz hardening (`4096` max nodes, `16` max depth, `2 MB` cap), 4 editable templates with live-hover preview (`TemplateGalleryModal`), deterministic `Visual-to-Code` compiler, `Batch Recipe Runner` with artifact-verified checkpoint resume & strict unsupported-op errors, `Cmd/Ctrl + K` Command Palette, and live Privacy/Resource `TelemetryPill` (`0 external calls`).
- **Timeline v2, Broadcast Audio DSP & Pre-Export QA Gate (`M3`):** Two-pass streaming ITU-R BS.1770-4 K-weighted loudness (`-14 / -16 / -23 LUFS`), continuous 4x Lanczos-4 oversampled `-1.0 dBTP` true-peak limiter across `10s` export windows, RMS silence detection & non-destructive ripple split, real decoded waveform strips, Spring Zoom Keyframes across preview & export, NLE `J`/`K`/`L`/`S` shortcuts, collapsible inspector, and pre-export sampled-frame QA scan (`black-frame-scan`, `frozen-frame-scan`, `audio-true-peak`).
- **Progressive Multi-Backend Compositor & Decoupled MV3 Chrome Extension (`M4`–`M5`):** `WebGL2 -> Canvas2D` capability probing + real WebGL2 quad texture blit (`texImage2D` + `drawArrays`) + automatic `webglcontextlost` device-loss downgrade cleanly reflected live in `TelemetryPill`, reproducible Chromium/Node p50/p95 benchmarks, and isolated MV3 Chrome Extension sharing `src/engine/watermark/star-alpha.ts` directly with Light/Dark themes and zero remote fetches (`v1.4` queues WGSL WebGPU render passes, full studio `CommandBus` migration, video batch recipes, live-video template hover, and bundle lazy-splitting).

## Known limitations (explicit & honest)

- **Audio/GIF batch scope:** Batch Recipe Runner executes real RGBA transforms (`watermark.clean`, `image.crop`, `image.resize`, `image.adjust`, `image.export`, `qa.verifyMedia`); `video.*` and `gif.create` batch steps fail cleanly with guidance to export inside Video Studio / GIF Maker.
- **Checkpoint reload artifacts:** Batch checkpoints persist verification hashes in `localStorage`; in-session resumes deliver cached processed outputs, while across-reload resumes report `Skipped (hash verified)` rather than serving raw uncleaned input bytes.
- **GPU Compositor parity & WebGL2/Canvas2D equivalence:** `SceneCompositor` runs live WebGL2 `texImage2D` + `drawArrays` texture blitting (`GL2_VS`/`GL2_FS`) composed cleanly via `drawVideoFrame()` with automatic `webglcontextlost` fallback to `Canvas2D` (`MAE <= 3.0` verified in Chromium E2E; WGSL WebGPU passes queued for `v1.4`).
- **Watermark provenance notice:** Visible mark cleanup removes visible corner overlays only and never clears invisible provenance signals (SynthID, C2PA).
