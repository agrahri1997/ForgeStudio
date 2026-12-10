# ForgeStudio

**Local-first creative workspace for images, timeline video, watermark cleanup, and animated GIFs — running 100% inside your browser.**

Built with TypeScript, React, WebCodecs, Web Workers, and IndexedDB by **ForgeGrow AI**. MIT Licensed.

---

## Core Guarantees

- **Zero backend & zero telemetry:** Your media files never leave your device. There are no accounts, no cloud uploads, no analytics scripts, and no external network requests (`connect-src 'self' blob: data:`).
- **Preview matches export:** Video frames render through one shared compositor (`drawVideoFrame` in `src/engine/video/video-frame.ts`) and images render through one shared renderer (`renderImageDoc` in `src/engine/image/render.ts`).
- **Verified exports:** Every exported video/GIF passes `verifyOutput()` (`src/engine/video/verify.ts`) and every exported image passes `verifyImageBlob()` before delivery.
- **Deterministic, hardened IO:** Portable `.forgestudio.zip` archives are parsed strictly through `src/engine/zip/hardened.ts` with entry count, byte ratio, total size, traversal, encryption, and MIME/dimension header protections.
- **Installable without stale SW cache:** Includes a PWA `manifest.webmanifest` without a Service Worker so outdated cached code is never paired with newer storage schemas.

## Studios Included

- **Project Hub:** Create Image, Video, Watermark, or GIF projects, import files (or drag and drop), resume crash-recovered drafts, export/import `.forgestudio.zip` bundles, or export `.json` manifests.
- **Image Studio:** Rotate, flip, crop (with aspect ratio presets), adjust exposure/contrast/saturation/warmth/sharpness/vignette, add text, shape, mosaic, and pixel-blur layers, inspect zoom/fit, compare before/after (`B`), undo/redo (`Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+Y`), and export PNG/JPEG/WebP.
- **Video Studio:** Multi-clip video timeline (`mp4`, `webm`, `mov`, `mkv`) plus background audio track with per-clip trim, split, mute/gain, fade-in/fade-out, text overlays, crop/watermark cleanup regions, real-time playback preview, WebCodecs MP4/WebM export (disk-streamed via File System Access API when supported, or bounded in-memory fallback), and verification.
- **Watermark Cleanup Studio:** Authorized visible watermark removal for owned images and videos (corner presets, drag/resize regions, multi-band/bilateral/biharmonic/median inpainting, before/after comparison, batch image ZIP export, and video export via the shared WebCodecs compositor). *Note: Does not claim to remove invisible cryptographic provenance such as C2PA or SynthID.*
- **GIF Maker:** Extract frames from video clips or import image frames, reorder/remove frames, configure per-frame delay/loop count/dither/resize scale, preview frame counts and limits (`900` frames, `1280px` max side, `60s`), and encode animated GIFs off the main thread.
- **Settings:** Light/dark theme switcher, runtime WebCodecs/Worker/IndexedDB/File System Access capability inspector, IndexedDB project wipe, and third-party license notices.

## Resource Limits

| Category | Limit | Source Constant |
| --- | --- | --- |
| Image import | `50 MB`, `40 MP`, `8192 px` max side | `LIMITS.MAX_IMAGE_BYTES`, `LIMITS.MAX_IMAGE_PIXELS`, `LIMITS.MAX_IMAGE_SIDE` |
| Video import | `2 GB` streamed | `LIMITS.MAX_VIDEO_BYTES` |
| Audio import | `100 MB` | `LIMITS.MAX_AUDIO_BYTES` |
| Image render | `40 MP` output | `LIMITS.MAX_IMAGE_PIXELS` |
| Video export | `8K` (`7680x4320`), `30 min`, `512 MB` in-memory cap (disk-streamed uncapped) | `LIMITS.MAX_VIDEO_SIDE`, `LIMITS.MAX_VIDEO_SECONDS`, `LIMITS.MAX_MEMORY_EXPORT_BYTES` |
| GIF export | `900` frames, `1280 px` max side, `60 s` | `LIMITS.MAX_GIF_FRAMES`, `LIMITS.MAX_GIF_SIDE`, `LIMITS.MAX_GIF_SECONDS` |
| Project JSON / ZIP import | `16 MB` JSON manifest, `512` entries, `512 MB` entry, `1 GB` archive total, `100x` inflation ratio | `PROJECT_MANIFEST_MAX_BYTES`, `LIMITS.MAX_ZIP_*` |

## Browser Compatibility

- **Verified:** Chromium & Firefox (desktop) for import, editing, Workers, IndexedDB, Image/GIF export, and WebCodecs video export (VP9/VP8/Opus).
- **Audio Codec Note:** Chromium/Firefox WebCodecs do not expose AAC audio encoding natively, so MP4 exports mux Opus audio tracks cleanly and disclose this in the export dialog.
- **Disk Streaming (`showSaveFilePicker`):** Supported in Chromium; Firefox and WebKit automatically use the bounded in-memory exporter (`<= 512 MB`) and file download.
- **WebKit / Safari:** Not recommended for WebCodecs video encoding if required codecs are unavailable; capability probes in Settings dynamically hide unsupported encoders rather than failing silently.

## Local Development

**Requirements:** Node.js `20+` (verified on `24.2.0`), npm `10+`, `ffmpeg` on `PATH` (for media test fixture generation), and `unzip` (for source package tests).

```bash
npm ci
npm run dev        # Start Vite dev server at http://localhost:5173
```

## Build & Verification Commands

```bash
npm run build         # Production TypeScript build + Vite bundle -> dist/
npm run preview       # Serve dist/ locally on http://localhost:4173
npm run typecheck     # Strict TypeScript compilation
npm run lint          # ESLint (0 errors, 0 warnings)
npm run contrast      # WCAG 2.2 AA contrast audit across light & dark tokens
npm run test:size     # Verify production raw-byte bundle size budgets
npm run test:unit     # Generate ffmpeg test fixtures + run Vitest unit suite
npm run test:package  # Run clean deterministic ZIP packaging verification
npm run test:e2e      # Build preview & run Playwright Chromium + Firefox E2E suite
npm run package:zip   # Create deterministic source archive + SHA-256 + manifest
```

## Architecture Overview

- `src/engine/` — Framework-free core media processing (`image`, `video`, `gif`, `watermark`, `media`, `zip`, `storage`, `projects`, `capabilities`).
- `src/workers/` — Dedicated ES module Web Workers for GIF encoding (`gif.worker.ts`) and watermark inpainting (`watermark.worker.ts`), plus SHA-256 streaming hash worker (`src/engine/media/hash.worker.ts`).
- `src/design-system/` — Earthy minimal CSS tokens (light/dark) and Radix UI primitives.
- `src/app/` — Shell layout, navigation, Zustand UI & project stores, ErrorBoundary.
- `src/features/` — Studio views (`project-hub`, `image-editor`, `video-editor`, `watermark`, `gif-maker`, `settings`, `import`).

See [docs/architecture/SYSTEM-ARCHITECTURE.md](docs/architecture/SYSTEM-ARCHITECTURE.md) for full pipeline diagrams and storage details.

## Privacy & Security

- Zero external network traffic, verified by Playwright network interception tests.
- Strict Content Security Policy (`script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`) delivered via `vercel.json` HTTP headers in production and `<meta>` CSP in Vite.
- Security disclosures: see [SECURITY.md](SECURITY.md).

## License

- First-party ForgeStudio source code: **MIT License** ([LICENSE](LICENSE)), `Copyright (c) 2026 ForgeGrow AI`.
- Third-party dependencies & MPL-2.0 source availability (`mediabunny` combined as a Larger Work): see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [public/THIRD_PARTY_NOTICES.txt](public/THIRD_PARTY_NOTICES.txt).
