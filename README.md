<p align="center">
  <img src="docs/assets/forgestudio-lockup-readme.png" alt="ForgeStudio — Local-first Creative Workspace" width="560" />
</p>

<p align="center">
  <strong>Local-first creative workspace for watermark cleanup, timeline video editing, image annotation, and animated GIFs — 100% inside your browser.</strong>
</p>

<p align="center">
  <a href="https://studio.forgegrowai.com">
    <img src="https://img.shields.io/badge/Live%20Web%20App-studio.forgegrowai.com-D5B58C?style=for-the-badge" alt="Live Web App" />
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-303642?style=for-the-badge" alt="MIT License" />
  </a>
  <img src="https://img.shields.io/badge/Privacy-100%25%20Local--First-1F232C?style=for-the-badge" alt="100% Local-First" />
  <img src="https://img.shields.io/badge/Network-Zero%20Uploads-E47C55?style=for-the-badge" alt="Zero Uploads" />
</p>

<p align="center">
  <a href="https://studio.forgegrowai.com"><strong>Open ForgeStudio Live →</strong></a>
  &nbsp;·&nbsp;
  <a href="#studios-included">Studios</a>
  &nbsp;·&nbsp;
  <a href="#security--privacy-guarantees">Privacy &amp; Security</a>
  &nbsp;·&nbsp;
  <a href="#local-quick-start">Local Quick Start</a>
  &nbsp;·&nbsp;
  <a href="docs/architecture/SYSTEM-ARCHITECTURE.md">Architecture</a>
</p>

---

<p align="center">
  <img src="docs/media/forgestudio-demo.gif" alt="ForgeStudio interactive walkthrough across Showcase Home, Watermark Studio, Video Studio, and Image Studio" width="840" />
</p>

<p align="center">
  <sub>Full crisp walkthrough (<a href="docs/media/forgestudio-demo.mp4">1280×720 H.264 MP4 demo</a>) showcasing Midnight Graphite Dark Mode, live Split cleanup comparison, timeline editing, and annotation tools.</sub>
</p>

---

## Visual Tour

<table>
  <tr>
    <td width="50%">
      <strong>Showcase Home (Midnight Graphite)</strong><br />
      Balanced 3×2 studio workflows, local interactive Before/Split/After stage, and browser-local project persistence.<br /><br />
      <img src="docs/media/home-dark.png" alt="ForgeStudio Showcase Home in Midnight Graphite dark theme" width="100%" />
    </td>
    <td width="50%">
      <strong>Watermark Studio (Images &amp; Videos)</strong><br />
      Gemini &amp; Veo corner presets, draggable Split / Side-by-side comparison, deterministic reconstruction, and batch/video export.<br /><br />
      <img src="docs/media/watermark-studio.png" alt="ForgeStudio Watermark Studio with draggable split comparison slider" width="100%" />
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>Video Studio (WebCodecs Timeline)</strong><br />
      Multi-clip timeline, trim &amp; split, audio tracks, text &amp; caption overlays, and disk-streamed or memory-bounded MP4/WebM export.<br /><br />
      <img src="docs/media/video-studio.png" alt="ForgeStudio Video Studio timeline and clip inspector" width="100%" />
    </td>
    <td width="50%">
      <strong>Image Studio (Layers &amp; Annotation)</strong><br />
      Non-destructive adjustments, 8-orientation EXIF handling, crop presets, arrows, blur redaction, mosaic, and PNG/JPEG/WebP export.<br /><br />
      <img src="docs/media/image-studio.png" alt="ForgeStudio Image Studio with arrow and blur redaction layers" width="100%" />
    </td>
  </tr>
</table>

<sub>Prefer daylight editing? Switch anytime between <strong>Midnight Graphite</strong> dark mode and <a href="docs/media/home-light.png">Earthy Minimal light mode</a> — both audited across 62 WCAG 2.2 AA contrast pairs.</sub>

---

## Studios Included

| Studio | What it does | Output &amp; Verification |
| --- | --- | --- |
| **Watermark Studio** | Authorized visible mark cleanup across **Images** and **Videos** with corner presets (`Gemini image mark`, `Veo / Flow video mark`, `Bottom-left mark`, `Manual region`), draggable split slider, `Diffusion` &amp; `Patch Match` reconstruction, video frame scrubber, and rights confirmation | Verified PNG/JPEG/WebP, batch ZIP, or WebCodecs MP4/WebM via shared compositor |
| **Video Studio** | Multi-clip timeline (`mp4`, `webm`, `mov`, `mkv`) + audio track, trim, split, mute/gain, fades, aspect presets (`16:9`, `9:16`, `1:1`), text/caption overlays, safe areas, real-time preview | Disk-streamed via File System Access API (`showSaveFilePicker`) or bounded `<= 512 MB` memory fallback, verified by `verifyOutput()` |
| **Image Studio** | Crop, rotate/flip, exposure/contrast/saturation/warmth/sharpness/vignette, layered text/shapes/arrows/blur/mosaic, zoom/fit, before/after (`B`), undo/redo (`Ctrl+Z` / `Ctrl+Y`) | Export PNG, JPEG, or WebP verified through `verifyImageBlob()` |
| **GIF Maker** | Extract frames directly from video clips or import PNG/JPEG/WebP frames, reorder/remove frames, configure delay, loop count, scale, and Bayer dithering | Off-main-thread ES Module Web Worker encoding (`gif.worker.ts`) verified by `verifyOutput()` |
| **Project Hub &amp; Settings** | IndexedDB persistence (`forgestudio`), crash heartbeat recovery, hardened `.forgestudio.zip` import/export, live WebCodecs capability probes, storage wipe, and offline license notices | Portable `.forgestudio.zip` &amp; `.json` manifests validated against strict Zod schemas |
| **Chrome Extension Companion** | Decoupled Manifest V3 popup (`extensions/chrome/`) sharing `star-alpha.ts` for 1-click local watermark cleanup, PNG/WebP/JPEG optimize &amp; convert, and privacy-preserving zero-`<all_urls>` context-menu copy/paste workflow | Least-privilege (`activeTab`, `contextMenus`, `downloads`, `storage`), `0` external requests, `ForgeStudio-Chrome-Extension-1.3.0.zip` |

---

## Resource Limits

Every limit lives centrally in `LIMITS` (`src/engine/limits.ts`) and is enforced explicitly without silent truncation or OOM surprises:

| Category | Enforced Limit | Source Constant |
| --- | --- | --- |
| Image import | `50 MB`, `40 MP`, `8192 px` max side | `LIMITS.MAX_IMAGE_BYTES`, `LIMITS.MAX_IMAGE_PIXELS`, `LIMITS.MAX_IMAGE_SIDE` |
| Video import | `2 GB` streamed | `LIMITS.MAX_VIDEO_BYTES` |
| Audio import | `100 MB` | `LIMITS.MAX_AUDIO_BYTES` |
| Image render | `40 MP` output | `LIMITS.MAX_IMAGE_PIXELS` |
| Video export | `8K` (`7680×4320`), `30 min`, `512 MB` in-memory cap (disk-streamed uncapped) | `LIMITS.MAX_VIDEO_SIDE`, `LIMITS.MAX_VIDEO_SECONDS`, `LIMITS.MAX_MEMORY_EXPORT_BYTES` |
| GIF export | `900` frames, `1280 px` max side, `60 s` | `LIMITS.MAX_GIF_FRAMES`, `LIMITS.MAX_GIF_SIDE`, `LIMITS.MAX_GIF_SECONDS` |
| Project JSON / ZIP import | `16 MB` JSON manifest, `512` entries, `512 MB` entry, `1 GB` archive total, `100×` inflation ratio | `PROJECT_MANIFEST_MAX_BYTES`, `LIMITS.MAX_ZIP_*` |

---

## Security & Privacy Guarantees

- **Zero backend &amp; zero network egress:** All decoding, rendering, inpainting, and encoding run strictly on your device (`connect-src 'self' blob: data:`). Verified by Playwright network-interception specs in both Chromium and Firefox.
- **Preview equals export by construction:** Video preview and video export both render exclusively through `drawVideoFrame()` ([src/engine/video/video-frame.ts](src/engine/video/video-frame.ts)); image preview and export both render through `renderImageDoc()` ([src/engine/image/render.ts](src/engine/image/render.ts)).
- **Hardened archive &amp; schema validation:** Portable `.forgestudio.zip` bundles flow strictly through [src/engine/zip/hardened.ts](src/engine/zip/hardened.ts) (rejecting path traversal, symlinks, encrypted/data-descriptor flags, prototype-pollution keys, and decompression bombs), and project schemas parse cleanly under CSP via `zod@^4.6.7` (`z.config({ jitless: true })`).
- **Strict HTTP security headers:** Production deploys (`vercel.json`) enforce `Content-Security-Policy` (`script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`), `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and locked `Permissions-Policy`.
- **No Service Worker staleness:** Installable via `manifest.webmanifest` without a Service Worker so cached shells can never pair with newer IndexedDB storage schemas.
- **Honest watermark disclosure:** Watermark Studio reconstructs visible marks deterministically on media you own or have rights to clean. It **does not** remove invisible cryptographic provenance signals such as SynthID or C2PA metadata.
- **Security disclosures:** See [SECURITY.md](SECURITY.md).

---

## Browser Compatibility

- **Desktop Chromium &amp; Firefox:** Verified across import, Web Workers, IndexedDB persistence, Image/GIF export, and WebCodecs video export (`VP9`, `VP8`, `Opus`).
- **Audio Codec Note:** Desktop Chromium and Firefox WebCodecs do not expose native AAC audio encoders; MP4 exports mux `Opus` audio cleanly and disclose this in the export dialog prior to encoding.
- **Disk Streaming (`showSaveFilePicker`):** Supported in Chromium; Firefox and WebKit automatically fall back to the bounded `<= 512 MB` in-memory sink and browser download.
- **Mobile &amp; WebKit / Safari:** Runtime capability probes dynamically hide unavailable codecs rather than attempting unsupported encodes, and mobile video watermark mode displays an explicit memory advisory.

---

## Local Quick Start

**Requirements:** Node.js `20+` (verified on `24.2.0`), npm `10+`, `ffmpeg` on `PATH` (for media test fixture generation), Python 3 + Pillow (`python3-pil` on Ubuntu/Debian), and `unzip` (for source package verification).

```bash
git clone https://github.com/agrahri1997/ForgeStudio.git
cd ForgeStudio
npm ci
npm run dev        # Start Vite dev server at http://localhost:5173
```

### Build &amp; Verification Commands

```bash
npm run build         # TypeScript check + production Vite bundle -> dist/
npm run preview       # Serve dist/ locally on http://localhost:4173
npm run typecheck     # Strict TypeScript compilation (0 errors)
npm run lint          # ESLint (0 errors, 0 warnings)
npm run contrast      # WCAG 2.2 AA contrast audit across 62 light & dark token pairs
npm run test:size     # Verify production raw-byte bundle size budgets
npm run test:unit     # Generate ffmpeg test fixtures + run Vitest unit suite
npm run test:package  # Run deterministic ZIP packaging & SHA-256 verification
npm run test:e2e      # Build preview & run Playwright Chromium + Firefox E2E suite
npm run build:extension # Build isolated MV3 extension -> dist-extension/ + extension ZIP
npm run package:zip     # Create deterministic source archive + SHA-256 + manifest
```

---

## Architecture Overview

```
src/
├── engine/         # Framework-free media cores (image, video, gif, watermark, zip, storage, capabilities)
├── workers/        # Dedicated ES module Web Workers (gif.worker.ts, watermark.worker.ts)
├── design-system/  # Earthy Light & Midnight Graphite Dark tokens + Radix UI primitives
├── app/            # Application shell, StudioHeader, responsive navigation rail, Zustand stores
└── features/       # Studios (project-hub, watermark, video-editor, image-editor, gif-maker, settings, import)
```

See [docs/architecture/SYSTEM-ARCHITECTURE.md](docs/architecture/SYSTEM-ARCHITECTURE.md) for pipeline diagrams, codec probing, storage keys, and verification boundaries.

---

## License &amp; Attributions

- **First-party ForgeStudio source code:** **MIT License** ([LICENSE](LICENSE)), `Copyright (c) 2026 ForgeGrow AI`.
- **Third-party packages &amp; MPL-2.0 source availability (`mediabunny` combined as a Larger Work):** see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [public/THIRD_PARTY_NOTICES.txt](public/THIRD_PARTY_NOTICES.txt).

---

<p align="center">
  Built by <a href="https://www.forgegrowai.com/"><strong>ForgeGrow AI</strong></a> — creators of <strong>ForgeSocial</strong>.
</p>
