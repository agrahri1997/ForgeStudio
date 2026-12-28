# Changelog

All notable changes to ForgeStudio are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.1.0] - 2026-12-29

### Added
- **Hybrid Video Watermark Engine & Dark-Star Healing (`src/engine/watermark/temporal-engine.ts`, `src/features/watermark/WatermarkStudio.tsx`):** Stage 1 per-frame presence gate + adaptive gain solver (`dark-underflow` floor guard), Stage 2 motion-aware `TemporalFramePropagator` with dilated 1px halo exclusion & scene-cut resets, Stage 3 closed-loop residual QA validator (`Clean` / `Ghost` / `Burn-in Risk` / `Residual`), and opt-in `Heal pre-burned dark stars` using negative-polarity 4-ray symmetry validation + channel-clamped darkness inverse restoration (preserving crisp text crossing the star and reverting cleanly if `burn-in-risk` persists).
- **Polarity-Consistent Top-Hat Text ROI & Criminisi Exemplar Inpainting (`src/engine/watermark/bounded-roi.ts`, `src/engine/watermark/masked-inpaint.ts`, `src/engine/watermark/process.ts`):** Dominant foreground polarity filtering (ignores dark building/mortar seams behind bright text), 3px island safety closure, native 1:1 analysis up to `80K px`/`480px` with bounded video downscale, multi-region manual silhouette detection, raised `CRIMINISI_MAX_ACTIVE_PIXELS` (`45,000`) with honest `confidenceNote` & preview captions, and worker offload for `'patch'` mode.
- **Lossless Zero-Copy MP4 `avcC` Header Repair (`src/engine/media/mp4-header-repair.ts`, `src/engine/media/import.ts`):** 64-bit `largesize`-aware bounded `moov`/`avcC` scanner that splices mismatched SPS profile/level headers (`avc1.640003 → avc1.64001e`) in `O(1)` via `Blob.slice` with zero re-encoding, strict `offset + boxSize <= fileSize` framing, and exact `avc1.xxxx` diagnostics.
- **Local 2× Edge-SR Upscaler (`src/engine/render/video-upscaler.ts`, `src/features/image-editor/image-parts.tsx`, `src/features/video-editor/VideoExportDialog.tsx`, `src/features/watermark/WatermarkStudio.tsx`):** `320×320` tiled Catmull-Rom + edge-directed 2× super-resolution (`webgpu-f32 → webgl2 → cpu`) with sparse overlap-only seam blending (~80% less peak RAM at 4K/8K), explicit `7680px / 40 MP` safety cap, `dispose()` + GL shader `COMPILE_STATUS` cleanup, `verifyImageBlob()` verification on Image Studio 2× PNG downloads, and inline `Local 2× Video Upscale` (`No API key required`) inside Watermark Studio and Video Studio.

### Fixed & Hardened
- **Strict 4-Arm Sparkle Symmetry (`src/engine/watermark/star-alpha.ts`, `extensions/chrome/popup.ts`):** Eliminates false locks on 2-arm neon ridges, dark river rocks, and wood planks (`peakAlpha >= 0.14` + balanced cardinal rays), and shares `computeRingLumaStats()` (`floorLuma` + `disableRimOnDark`) consistently across web, worker, and the `52.5 KB` MV3 Chrome extension.
- **Independent Audit P1/P2/P3 Remediation:** `burn-in-risk` revert guard on dark-star heal; lazy `originalSnap` allocation (saves +160 MB on 40 MP still images); `optical` strict `0` outside-mask guarantee; per-region `prevFrameThumbs` scene-cut map in `export.ts`; eliminated 2 redundant full-frame copies during 2× video export; fixed nested interactive button/link in `ProjectHub.tsx`; fixed `very-low` bitrate preview estimate in `VideoExportDialog.tsx`; honored selected `videoUpscaleMode` on post-clean `Upscale 2×` button; explicit escaping in `qa-certificate.ts`.
- **Atomic `2.1.0` Version Bump:** Updated `package.json`, `package-lock.json`, `index.html`, `public/sw.js` (`forgestudio-shell-2.1.0`), `public/THIRD_PARTY_NOTICES.txt`, `THIRD_PARTY_NOTICES.md`, `extensions/chrome/manifest.json`, CLI/MCP, and `scripts/prerender-seo.mjs`. *(Kept `src/engine/watermark/inpaint-core.ts` 100% untouched.)*

## [2.0.0] - 2026-12-13

### Added
- **Canonical Workflows, Native `ffmpeg` CLI & Client QA Certificates (`src/cli/`, `src/engine/workflows/qa-certificate.ts`, `src/features/project-hub/ProjectHub.tsx`):** Async `spawn` (`shell: false`) `ffmpeg`/`ffprobe` runtime (`FORGESTUDIO_FFMPEG_PATH` / `FORGESTUDIO_FFPROBE_PATH`) with `AbortSignal` mid-flight cancellation + temp cleanup, two-pass `loudnorm` + `ebur128` production packs (`social-vertical-pack`, `social-square-pack`, `social-landscape-pack`, `saas-demo-pack`), graceful `NOT_SUPPORTED` status when `ffmpeg` is absent, XSS-hardened printable `.fsreport.html` Client QA Certificates, and `.fsproject.json` / `.fsreport.json` UI import/export.
- **Verified Local Whisper Registry & Captions Studio (`src/engine/models/registry.ts`, `src/engine/audio/whisper-captions.ts`, `src/workers/whisper.worker.ts`, `src/features/video-editor/VideoStudio.tsx`):** Immutable 40-char commit-pinned Hugging Face LFS SHA-256 manifests cached in OPFS (`OpfsModelCacheStorage`) with atomic `purgeModelCacheAsync()`, inline caption editing, `.srt` import/export, and undoable Silence Review. *(Browser builds verify SHA-256 weights in OPFS and require an attached local ONNX/WASM decoder engine; `.srt` import/export and native RMS silence trimming run with zero bundled binary bloat.)*
- **WebGPU / WebGL2 Tiled Enhance Compute, Telemetry HUD & Opt-In BYOK/BYOC (`src/engine/render/webgpu-tiler.ts`, `src/app/TelemetryPill.tsx`, `src/workers/byok.worker.ts`, `src/engine/byo/`, `src/features/settings/SettingsView.tsx`):** Real WGSL 8-neighbor sharpen + denoise kernel (`ENHANCE_TILE_WGSL`) with `device.lost` recovery, `WebGL2` & CPU fallbacks, 3s preview benchmark, interactive `Before/After` split slider aligned 1:1 with `applyUnsharpMask()`, Engineering Telemetry & Zero-Egress Proof HUD using `classifyHardwareCapabilityTier` (`shader-f16` probe), isolated `PBKDF2-600k` `AES-256-GCM` BYOK vault, Pre-Flight Egress Preview, `drive.file` Drive adapter, and `"Wipe Keys & Lock Offline"` kill switch. *(Hosted web builds keep `connect-src 'self' blob: data:` locked by design; live external transport uses local CLI, extension, or user-configured proxy.)*
- **Hardened Async Local MCP Server & CI/Agent Quick-Export (`src/mcp/server.ts`, `src/engine/workflows/ci-agent-export.ts`, `src/features/workflows/RecipeRunnerPanel.tsx`):** Schema-pinned 10-tool `stdio` MCP server (`dist-mcp/forgestudio-mcp.mjs`) with workspace containment (`.git`/`.env*`/`node_modules` blocked), async `run_recipe` / `get_job_status` / `cancel_job` lifecycle, dedicated `Local MCP Server` quick-export modal (`forgestudio-mcp.json`), and repo-checkout GitHub Actions workflow (`forgestudio-qa.yml`).
- **`8 ACTIVE · 0 UPCOMING` Hub Activation:** Flipped `V2_HUB_ACTIVATED = true` across `ProjectHub.tsx` and aligned version `2.0.0` across `package.json`, `package-lock.json`, `public/sw.js` (`forgestudio-shell-2.0.0`), `index.html`, `extensions/chrome/manifest.json`, `public/THIRD_PARTY_NOTICES.txt`, and `ExtensionCard.tsx`.

### Security & Hardening
- Resolved all independent security & code review findings: `lstatSync` dangling-symlink check in `resolveSafePath`, worker unmount lifecycle + `100 MB` audio cap, singleton `byok-client.ts` + timeout cancellation, Preview=Export `denoise` & `UNSHARP_STRENGTH_SCALE` (`1.6`) 8-neighbor parity, Drive disconnect on returning to `offline-strict`, and YAML/MCP placeholder sanitization.

## [1.3.2] - 2026-12-12

### Performance & Architecture
- **Lazy `mediabunny` Isolation off Home Boot (`src/engine/media/media-engine.ts`, `src/engine/capabilities/index.ts`, `src/engine/render/backend-state.ts`, `src/app/app-store.ts`, `src/app/App.tsx`, `src/features/video-editor/VideoStudio.tsx`):** Replaced static `mediabunny` and `video-frame.ts` coupling on `/` with `loadMediaEngine()`, lightweight `detectBasicCapabilities()`, and lazy-loaded `SettingsView`, `TemplateGallery`, `RecipeRunnerPanel`, `CommandPalette`, and `VideoExportDialog`. Static Home boot dropped from `1,298.52 KB` raw (`372.33 KB` gz) to `625.0 KB` raw (`192.6 KB` gz, **`-673.5 KB` raw / `-51.9%`**) with `0` `mediabunny` bytes loaded on `/`, while Video Studio renders immediately with `Loading media engine…` / retry states.
- **3-Tier Bundle Budget Gate (`scripts/check-size.js`, `tests/unit/check-size.test.ts`):** Enforces independent raw-byte budgets with gzip logging: Tier 1 (`Home App JS + CSS + HTML <= 450 KB`), Tier 1b (`Full Static Home Boot Graph <= 680 KB`, `0 mediabunny`), Tier 2 (`vendor-media` lazy chunk `<= 800 KB`), and Tier 3 (`dist/` JS + CSS + HTML `<= 2500 KB`).

### Added
- **Honest `4 ACTIVE · 4 UPCOMING` Product Hub (`src/features/project-hub/ProjectHub.tsx`):** Added the `4 ACTIVE · 4 UPCOMING` header pill, active studio indicators, and four non-interactive `COMING SOON` roadmap cards (`v1.4`–`v2.0`) with zero fake Launch buttons and a single `Follow on GitHub` link.
- **Video Studio Keyboard Shortcuts Help (`src/app/StudioHeader.tsx`, PR #17):** Safely cherry-picked `VideoShortcutHelp` (`Keyboard` icon button + accessible focus-restoring dialog documenting `Space`, `J`, `K`, `L`, `S`, `Delete/Backspace`, `Ctrl/Cmd+K`, `Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z / Y`) verified against active handlers in `VideoStudio.tsx` and `App.tsx`.

### Fixed
- Excluded local `graft/` graph cache and `.ignore` cleanly in `scripts/package-source.js`, `.gitignore`, and `tests/unit/package-source.test.ts`.
- Bumped `package.json`, `extensions/chrome/manifest.json`, `public/sw.js` (`forgestudio-shell-1.3.2`), `index.html`, and `public/THIRD_PARTY_NOTICES.txt` to `1.3.2`.

## [1.3.1] - 2026-12-11

### Added
- **Native Mobile PWA Shell (`index.html`, `public/manifest.webmanifest`, `public/sw.js`, `src/app/pwa.ts`):** Standalone PWA configuration with `#14281D` Light / `#0F1F17` Dark `<meta name="theme-color">` sync, `192x192` & `512x512` `any` + `maskable` icons, studio launch shortcuts, production-only same-origin network-first app-shell Service Worker (`forgestudio-shell-1.3.1`), `beforeinstallprompt` hook wired to `SettingsView` ("Install ForgeStudio App"), `100dvh`, safe-area padding, and `overscroll-behavior-y: none`.
- **ForgeGrow Signature + Deep Forest Dual-Theme System (`src/design-system/main.css`, `extensions/chrome/popup.css`, `scripts/contrast-check.js`):** Updated Light (`#FAF7F1` Warm Oat Cream + `#14281D` Deep Forest Top Anchor + `#C7401A` Forge Ember) and Dark (`#171310` Obsidian Espresso + `#0F1F17` Deep Forest Top Anchor + `#FF6B3D` Luminous Ember) tokens across both the Web App and Chrome Extension Companion (`74/74` WCAG 2.2 AA contrast pairs).
- **Responsive Mobile Shell & Studio Bottom Sheets (`src/app/App.tsx`, `src/app/StudioHeader.tsx`, `src/design-system/components.tsx`):** Frosted-glass `<md` Mobile Bottom Tab Bar (`Home`, `Watermark`, `Video`, `Image`, `GIF` with `min-h-12` targets), persistent `Undo`/`Redo` controls in `StudioHeader`, and Radix-backed `MobileBottomSheet` inspector drawer on `<lg`.
- **Mobile & Zero-State Screen Overhaul:**
  - **Watermark Studio:** Eliminated duplicate zero-state clutter; `!hasMedia` renders a single centered import card and hides empty `<aside>` and media toolbars; `<lg` active state uses a slim top bar + bottom dock (`Presets & Finish`, `4× Loupe`, `Replace`, sticky `Clean & Export Locally`).
  - **Project Hub, Image, Video & GIF Studios:** App-first launcher (`2x2` mobile / `4-col` desktop), Lightroom-style Image bottom dock, CapCut-style Video inspector `MobileBottomSheet` + tab contrast fix, and touch-safe GIF frame selection bar + sticky Export CTA.
  - **Route Lazy-Splitting & Module Cleanup:** Lazy-split `VideoStudio` (`app core` stays `< 400 KB`) while keeping all 7 bundle budgets green (`< 1500 KB` total assets), preserving all `v1.3.0` engines, Audio DSP, QA Gate, and Chrome Extension MV3 functionality untouched.

## [1.3.0] - 2026-12-10

### Added
- **Transactional CommandBus & Media Resource Manager (`src/engine/commands/`, `src/engine/resources/`):** Shared Zod-validated command bus (`previewDiff`, `runTransaction`, atomic state rollback, guaranteed `finally` scratch cleanup, explicit `externalRollback` boundary), LRU bitmap/proxy memory manager (`24` bitmaps / `128 MB` budget), OPFS scratch cleanup, `navigator.storage.estimate()` quota telemetry, and GPU device-loss recovery signals.
- **Unified Scene Graph v1.0 & Hardened Open Creative Workflow Standard (`src/engine/scene/`, `src/engine/workflows/`):** Declarative schemas (`.fstemplate.json`, `.fsrecipe.json`, `.fsprofile.json`, `.fsreport.json`) with `v0.9 -> v1.0` migration, DAG cycle rejection, XSS/URL/traversal fuzz guards (`4096` max nodes, `16` max depth, `2 MB` max size), 4 editable built-in templates with live hover previews (`TemplateGalleryModal`), deterministic `Visual-to-Code` compiler (`projectToRecipe` / `commandsToRecipe`), and local `Batch Recipe Runner` (`RecipeRunnerModal`) with artifact-verified checkpoint resume & `.fsreport.json` output.
- **Broadcast-Grade Audio DSP & Pre-Export Media Quality Gate (`src/engine/audio/dsp.ts`, `src/engine/qa/quality-gate.ts`):** Two-pass streaming ITU-R BS.1770-4 K-weighted integrated loudness (`-14 / -16 / -23 LUFS`), continuous 4x Lanczos-4 polyphase oversampled `-1.0 dBTP` true-peak limiter across `10s` export windows, RMS silence detection & non-destructive ripple splitting, decoded audio waveforms, Spring Zoom Keyframes across both preview & export, NLE `J/K/L/S` shortcuts, collapsible inspector, and pre-export black/frozen/clipping/profile QA checks.
- **Progressive Multi-Backend Compositor (`src/engine/render/backend.ts`):** `WebGL2` (GPU-accelerated textured frame blit) → `Canvas2D` (deterministic fallback) with real `webglcontextlost` device-loss recovery cleanly wired to `SceneCompositor` and clickable live Privacy & Resource Telemetry Pill (`0 external calls`). WGSL WebGPU render passes remain queued for `v1.4`.
- **Chrome Extension Companion (`extensions/chrome/`, `dist-extension/`):** Decoupled Manifest V3 extension (`activeTab`, `contextMenus`, `downloads`, `storage` only — zero `<all_urls>`) sharing `star-alpha.ts` directly for local visible-mark cleanup, PNG/WebP/JPEG optimize/convert, Light/Midnight Graphite Dark themes, and privacy-preserving context-menu handoff.
- **Command Palette (`Cmd/Ctrl + K`):** Global quick launcher for Studio routing, templates, batch recipes, and transactional `CommandBus` edits with 1-click Undo.

### Scope Boundaries (`v1.3.0` Live vs `v1.4` Roadmap)
- Live in `v1.3.0`: Unified Scene Graph v1.0, transactional `CommandBus` (with undo/diff preview for recipe/batch & project-level actions), image/watermark Batch Recipe Runner, BS.1770 loudness + 4× oversampled limiter, sampled-frame Pre-Export QA Gate, `WebGL2 -> Canvas2D` compositor + fallback telemetry, and MV3 Chrome Extension Companion.
- Queued for `v1.4`: Full per-control studio `CommandBus` migration across all editors, video/GIF multi-file batch recipes, live-video template card hover playback, WGSL WebGPU compute/render passes, bundle lazy-splitting for new studios, and ForgeStudio CLI/SDK.

## [1.2.0] - 2026-12-10

### Added
- **Clean-Room Optical Star-Mask Watermark Engine (`src/engine/watermark/star-alpha.ts`):** Pure MIT-licensed algebraic reverse alpha-blending (`I = clamp((W - α·255) / (1 - α))`) inside the exact 4-pointed astroid silhouette (`evalAstroidSupport`), leaving every pixel outside the star bit-for-bit untouched (`0` outside delta).
- **Single-Frame Image Solver & Multi-Frame Video Temporal Self-Calibration:**
  - `detectImageSparkle` locates sub-pixel `(cx, cy, radius, exponent, peakAlpha)` in `<100 ms` via multi-scale NCC + coordinate-descent refinement with Sobel boundary minimization.
  - `calibrateVideoSparkle` samples evenly spaced `28% × 28%` corner ROIs (`<6 MB` peak buffer) with median temporal stability to lock a flicker-free `alphaMap`, seamlessly falling back to single-frame solving on static tripod shots.
- **Zero-Rectangle Watermark Studio Live UX (`WatermarkStudio.tsx`, `StarCornerLoupe.tsx`):**
  - Default **Auto Detect** mode (`Gemini / Veo Mark Detected · XX%` with pulsing copper astroid contour reticle, zero manual boxes needed), **Guided** mode (`Target corner`, `Strength α`, `Size scale`, `Nudge X/Y`), and preserved **Manual** region (`Diffusion` / `Patch match` + presets).
  - **`4× Corner Loupe` toggle** for nearest-neighbor `1:4` Original vs. Cleaned inspection focused on the detected mark.
  - **Live side-by-side Original vs. Processed video encoding** streaming real-time cleaned frames via `onPreviewFrame`, transitioning into **synchronized side-by-side playback** (`SyncedVideoComparePlayer`) with lockstep transport, `Download MP4`, and `ForgeSocial` handoff.
- **Unit & Playwright Regressions:** Added `tests/unit/watermark-star-alpha.test.ts` (backside text MAE `<8`, `0` outside delta, temporal wave calibration, uniform rejection) and Chromium+Firefox E2E tests for Auto Detect over crisp text, `4× Corner Loupe`, Guided adjustments, and zero network egress.

### Fixed
- Resolved side-by-side canvas flex wrapping in `WatermarkStudio.tsx` so Original and Processed frames stay side-by-side above the fold during both frame preview and live video encoding (`min-w-[240px] flex-1 sm:max-w-[48%]`).

## [1.1.0] - 2026-12-10

### Added
- **Unlocked Left Rail & Direct Studio Routing:** Reordered studio navigation to **Home**, **Watermark**, **Video**, **Image**, **GIF** with zero disabled states; unbacked studio navigation saves active work via `flushSave()` and renders studio empty states without polluting IndexedDB (`ensureStudioProject()` only persists when media/work begins).
- **Flagship Watermark Studio (`Images` | `Videos`):** Prominent segmented mode toggle with discard confirmation when loaded, interactive draggable **Split** comparison slider (`Split` | `Before / after` | `Original` | `Result`), bottom-right `Gemini image mark` (`x: 0.89, y: 0.87`) + `Veo / Flow video mark` (`x: 0.86, y: 0.87`) + `Bottom-left mark` presets, video frame scrubber slider (`decodeVideoPreviewFrame`), mobile `<768px` Video RAM advisory banner, and verified offline/local direct MP4/WebM export.
- **Showcase Home & ForgeSocial Loop:** Balanced `3×2` 6-card workflow grid (removing the orphan 7th card), local-only inline SVG/CSS interactive Before/After preview card, widened `max-w-6xl` Settings view, custom transparent ForgeStudio brand squircle icon & favicons (`public/icons/`), `Midnight Graphite` neutral dark-mode palette (`#111318` / `#1F232C` / warm ivory `#F1F0EC` / champagne `#D5B58C` / copper `#E47C55`), clickable `by ForgeGrow AI` (`https://www.forgegrowai.com/`) and GitHub repo links, canonical `https://studio.forgegrowai.com` metadata, and `<ForgeSocialCallout />` on verified export completion panels across all four studios with zero external network requests.
- **GitHub CI Fix:** Added `python3-pil` to `.github/workflows/ci.yml` so headless Ubuntu E2E pixel zone verification runs cleanly alongside `ffmpeg`.

### Fixed
- **Video Studio Viewport Fit (`1366×768` / `1280×720`) & Mobile Layout:** Replaced empty black `<canvas>` with a guided empty preview stage, constrained preview canvas via `min-h-0 flex-1` + `overflow-y-auto lg:overflow-hidden` so Preview + Transport + Timeline track + Inspector remain reachable above the fold at 100% zoom, wrapped custom `.badge`/component rules in `@layer components` to fix mobile header wrapping/overlap, fixed `StudioHeader` `Save` accessible name, capped visible toasts at 2 (`3200 ms`), and offset `0s` ruler tick from playhead handle.
- **Image Studio & GIF Maker Empty Stages:** Replaced Image Studio full-viewport empty checkerboard void with a neutral stage and scoped checkerboard only to active loaded images, disabled empty-state adjustment sliders, and centered GIF Maker's empty onboarding card.
- **Watermark `Patch Match` Engine Defect (`patchPass`):** Fixed masked-block context skipping so `Patch Match` scores outer context halo + diffused guide pixels cleanly and produces measurably distinct output from `Diffusion`.
- **Video Studio Live `<video>` Preview (`drawVideoFrame`):** Fixed `0/0 = NaN` height computation when rendering `HTMLVideoElement` frames with unset `width`/`height` HTML attributes by resolving intrinsic `videoWidth`/`videoHeight` (`VID-PREVIEW-01`).

## [1.0.1] - 2026-12-10

### Added
- Pure browser-based creative workspace across five studios: Project Hub, Image Studio, Video Timeline Studio, Watermark Cleanup Studio, and GIF Maker.
- Local-first IndexedDB persistence (`projects`, `assets`, `thumbs`), SHA-256 content-addressed deduplication, and hardened `.forgestudio.zip` project import/export.
- WebCodecs MP4/WebM video export with File System Access API disk streaming and atomic replacement (`showSaveFilePicker` + temp-swap), bounded memory fallback, and post-encode re-decode verification.
- Open-source governance and deployment readiness: `CODE_OF_CONDUCT.md`, GitHub issue/PR templates, GitHub Actions CI workflow, Dependabot config, `vercel.json` static SPA security headers, and bundled `public/THIRD_PARTY_NOTICES.txt`.
- Runtime `ErrorBoundary`, `Redo` (`Ctrl+Y` / `Ctrl+Shift+Z`) wiring, keyboard single-key shortcuts in Image Studio, Watermark Studio first-frame video preview + video export dialog, and cross-platform packaging/E2E support.

### Fixed
- Resolved Windows path alias breakage in `vite.config.ts` (`fileURLToPath` instead of raw `URL.pathname`) and deterministic DOS epoch timestamps in `scripts/package-source.js`.
- Upgraded `zod` to `^4.6.7` (with `z.config({ jitless: true })` for strict `script-src 'self'` CSP compliance) to remediate `GHSA-mrhx-c7xc-m3w5`.
- Hardened ZIP archive validation against backslash traversal, `..` segments, zip bombs exceeding remaining total budget, encrypted/ZIP64 sentinel bypasses, and oversized/malformed project bundles.
- Hardened media preflight (`png` unsigned dimensions, `vp8` 14-bit masking and sync bytes, `<svg` header rejection), zero-copy worker SHA-256 transfers, `openMemorySink` pre-allocation cap check and chunked assembly, and `VideoStudio` preview blob/element cleanup.
- Fixed Watermark batch cancellation/progress, GIF maker per-frame noise and cleanup, Image crop inverse orientation mapping and pointer closure bugs, IndexedDB transaction completion awaiting, and dark-theme `--border-strong` WCAG 2.2 SC 1.4.11 contrast.

### Security
- Enforced strict CSP headers via `vercel.json` (`frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`), zero external network requests, and published private vulnerability reporting policy in `SECURITY.md`.
