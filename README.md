<p align="center">
  <img src="docs/assets/forgestudio-lockup-readme.png" alt="ForgeStudio — Private Browser Media Studio" width="560" />
</p>

<p align="center">
  <strong>Private, zero-upload browser media studio for visible mark cleanup, WebCodecs video editing, BS.1770 audio DSP, images, GIFs &amp; repeatable local recipes (MIT).</strong>
</p>

<p align="center">
  <a href="https://studio.forgegrowai.com">
    <img src="https://img.shields.io/badge/Live%20Web%20App-studio.forgegrowai.com-14281D?style=for-the-badge" alt="Live Web App" />
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-D94A21?style=for-the-badge" alt="MIT License" />
  </a>
  <img src="https://img.shields.io/badge/Privacy-Zero%20Uploads-5F7452?style=for-the-badge" alt="Zero Uploads" />
  <img src="https://img.shields.io/badge/Version-1.3.1-26201A?style=for-the-badge" alt="ForgeStudio 1.3.1" />
</p>

<p align="center">
  <a href="https://studio.forgegrowai.com"><strong>Launch ForgeStudio Live →</strong></a>
  &nbsp;·&nbsp;
  <a href="#studios--capabilities">Studios</a>
  &nbsp;·&nbsp;
  <a href="#chrome-extension-companion">Chrome Extension</a>
  &nbsp;·&nbsp;
  <a href="COMPARISONS.md">Comparisons</a>
  &nbsp;·&nbsp;
  <a href="#local-quick-start">Quick Start</a>
  &nbsp;·&nbsp;
  <a href="docs/architecture/SYSTEM-ARCHITECTURE.md">Architecture</a>
</p>

---

## Why ForgeStudio? (In 30 Seconds)

- **Zero uploads, zero accounts, zero paywalls:** Every decode, corner-mark solve, loudness normalization, and MP4/WebM/PNG/GIF encode executes locally inside your browser — verified by strict CSP (`default-src 'self'`) and Playwright zero-egress tests.
- **Exact optical mark cleanup (not blurry boxes):** Visible Gemini and Veo corner marks are isolated pixel-by-pixel via algebraic reverse alpha-blending ([`star-alpha.ts`](src/engine/watermark/star-alpha.ts)) + `Balanced` 2px H.264 rim polish + **`4× Corner Loupe`**, leaving surrounding textures and backside text crisp.
- **Programmable & extensible:** Built on a Zod-validated `CommandBus`, unified scene graph, declarative `.fstemplate.json` / `.fsrecipe.json` workflows, and an isolated 51.2 KB Manifest V3 Chrome extension.

*(See [COMPARISONS.md](COMPARISONS.md) for an honest side-by-side matrix against CapCut Web, Canva, Descript, Remotion, OpenCut, and web watermark tools.)*

---

<p align="center">
  <img src="docs/media/forgestudio-demo.gif" alt="ForgeStudio interactive walkthrough across studios" width="840" />
</p>

<p align="center">
  <sub>Full walkthrough (<a href="docs/media/forgestudio-demo.mp4">1280×720 H.264 MP4 demo</a>). Screenshots below illustrate studio workflows; live app features the <code>v1.3.1</code> Deep Forest + Warm Oat / Obsidian Espresso PWA shell.</sub>
</p>

---

## Visual Tour

<table>
  <tr>
    <td width="50%">
      <strong>Project Hub &amp; Studio Launcher</strong><br />
      Direct studio launch, local IndexedDB project persistence, crash recovery, templates, and zero-egress status.<br /><br />
      <img src="docs/media/home-dark.png" alt="ForgeStudio Project Hub" width="100%" />
    </td>
    <td width="50%">
      <strong>Watermark Studio (Images &amp; Videos)</strong><br />
      Auto-detect corner sparkle, <code>Balanced</code> / <code>Optical</code> / <code>Textured</code> / <code>Smooth</code> finishes, draggable split comparison, 4× Corner Loupe, and direct MP4/WebM cleanup.<br /><br />
      <img src="docs/media/watermark-studio.png" alt="ForgeStudio Watermark Studio with split comparison slider" width="100%" />
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>Video Studio (WebCodecs &amp; Audio DSP)</strong><br />
      Timeline v2, Spring Zoom keyframes, RMS silence trim, two-pass ITU-R BS.1770 loudness (<code>-14 / -16 / -23 LUFS</code>), 4× true-peak limiter, and Pre-Export Quality Gate.<br /><br />
      <img src="docs/media/video-studio.png" alt="ForgeStudio Video Studio timeline and clip inspector" width="100%" />
    </td>
    <td width="50%">
      <strong>Image Studio &amp; GIF Maker</strong><br />
      8-orientation EXIF handling, crop presets, arrows, blur/mosaic PII redaction, and off-main-thread animated GIF encoding.<br /><br />
      <img src="docs/media/image-studio.png" alt="ForgeStudio Image Studio with arrow and blur redaction layers" width="100%" />
    </td>
  </tr>
</table>

<sub>Both Light and Dark themes pass `74/74` WCAG 2.2 AA contrast checks (`npm run contrast`). Preview daylight styling in [home-light.png](docs/media/home-light.png).</sub>

---

## Studios &amp; Capabilities (`v1.3.1`)

| Surface | What It Does | Output &amp; Verification |
| --- | --- | --- |
| **Watermark Studio** | Optical reverse alpha-blending (`star-alpha.ts`) across **Images &amp; Videos**, `Balanced` / `Optical` / `Textured` / `Smooth` finishes, `4× Corner Loupe`, Guided/Manual modes (`Diffusion` / `Patch match`), synchronized playback, rights confirmation gate | PNG/JPEG/WebP, batch ZIP, or WebCodecs MP4/WebM via shared compositor |
| **Video Studio** | Multi-clip timeline (`mp4`, `webm`, `mov`, `m4v`), Spring Zoom keyframes, RMS silence trimmer, two-pass ITU-R BS.1770 loudness (`-14 / -16 / -23 LUFS`) + `-1.0 dBTP` true-peak limiter, `WebGL2 → Canvas2D` compositor, NLE shortcuts (`Space`, `J/K/L`, `S`), Pre-Export QA Gate | Disk-streamed via `showSaveFilePicker` or bounded `<= 512 MB` memory fallback, verified by `verifyOutput()` |
| **Image Studio** | Crop, rotate/flip, exposure/contrast/saturation/warmth/sharpness/vignette, layered text/shapes/arrows/blur/mosaic, zoom/fit, before/after (`B`), undo/redo (`Ctrl+Z` / `Ctrl+Y`) | PNG, JPEG, or WebP verified via `verifyImageBlob()` |
| **GIF Maker** | Frame extraction from video or multi-image import, touch-safe reordering, delay/loop/scale/Bayer dithering controls | Off-main-thread Web Worker (`gif.worker.ts`) verified by `verifyOutput()` |
| **Workflows &amp; Command Palette** | `Cmd/Ctrl + K` quick launcher, 4 built-in templates (`.fstemplate.json`), `Visual-to-Code` compiler, local **image/watermark** batch runner (`.fsrecipe.json`) with `.fsreport.json` verification | Validated via strict Zod v4 (`z.config({ jitless: true })`) cycle &amp; fuzz guards (`4096` max nodes) |
| **Native Mobile PWA &amp; Hub** | Standalone installable PWA (`manifest.webmanifest`, network-first same-origin `sw.js`, frosted mobile bottom tabs, `MobileBottomSheet`), IndexedDB storage + `.forgestudio.zip` | Hardened archive validation via `src/engine/zip/hardened.ts` |

*(Honest scope note for `v1.3.1`: Batch Recipe Runner currently executes decoded image/watermark steps; multi-file video/GIF batch execution, full per-control `CommandBus` coverage, WGSL WebGPU compute passes, and ForgeStudio CLI/SDK remain queued for `v1.4`.)*

---

## Chrome Extension Companion

`ForgeStudio Companion` (`extensions/chrome/`, Manifest V3) is built independently (`npm run build:extension` → `dist-extension/` &amp; `ForgeStudio-Chrome-Extension-1.3.1.zip`, `51.2 KB`) and adds `0 KB` to the web bundle:

- Directly shares [`src/engine/watermark/star-alpha.ts`](src/engine/watermark/star-alpha.ts) with the web app (`Balanced` / `Optical` / `Textured` / `Smooth` + `Cleaned / Original / Split` view) and reuses pre-decode header/pixel-cap validation (`<= 40 MP`) before bitmap decode.
- Instant local PNG ↔ WebP ↔ JPEG conversion and max-width resizing.
- **Zero `<all_urls>` host permissions**, no `activeTab`, least-privilege `contextMenus`, `downloads`, `storage` only, and `0` external network requests ([Privacy Policy](public/privacy.html)).
- Available via [GitHub Releases](https://github.com/agrahri1997/ForgeStudio/releases) for local unpacked Chrome/Edge loading (`chrome://extensions` → Load unpacked `dist-extension/`). *(Preview: [chrome-extension-popup.png](docs/media/chrome-extension-popup.png); Chrome Web Store checklist tracked in [CHROME-WEB-STORE-READINESS.md](docs/growth/2026-12/CHROME-WEB-STORE-READINESS.md)).*

---

## Resource Limits

Every cap is enforced explicitly at module boundaries without silent truncation or OOM surprises:

| Category | Enforced Limit | Source Constant &amp; File |
| --- | --- | --- |
| Image import | `50 MB`, `40 MP`, `8192 px` max side | `IMPORT_LIMITS` ([src/engine/media/import.ts](src/engine/media/import.ts)) |
| Video import | `2 GB` streamed | `IMPORT_LIMITS.videoMaxBytes` ([src/engine/media/import.ts](src/engine/media/import.ts)) |
| Audio import | `100 MB`, `30 min` waveform decode | `IMPORT_LIMITS.audioMaxBytes`, `audioMaxDuration` ([src/engine/media/import.ts](src/engine/media/import.ts)) |
| Image render | `40 MP` output | `IMPORT_LIMITS.imageMaxPixels` ([src/engine/media/import.ts](src/engine/media/import.ts)) |
| Video export | `8K` (`7680×4320`), `30 min`, `512 MB` in-memory cap (disk-streamed uncapped) | [src/engine/video/export.ts](src/engine/video/export.ts), `DEFAULT_MEMORY_CAP` ([src/engine/video/output.ts](src/engine/video/output.ts)) |
| GIF export | `900` frames, `1280 px` max side, `60 s`, `128 MB` | `GIF_LIMITS` ([src/engine/gif/encode.ts](src/engine/gif/encode.ts)) |
| Project JSON / ZIP import | `16 MB` JSON manifest, `200` entries (`500` generic default), `512 MB` entry, `1 GB` archive total, `200×` inflation ratio | `PROJECT_MANIFEST_MAX_BYTES` ([src/engine/projects/io.ts](src/engine/projects/io.ts)), `PROJECT_ZIP_LIMITS` ([src/engine/zip/hardened.ts](src/engine/zip/hardened.ts)) |

---

## Security &amp; Privacy Guarantees

- **Zero backend &amp; zero network egress:** All decoding, rendering, audio DSP, inpainting, and encoding run strictly on your device (`connect-src 'self' blob: data:`). Asserted by Playwright network-interception tests across Chromium and Firefox.
- **Preview equals export by construction:** Video frames render through `drawVideoFrame()` ([src/engine/video/video-frame.ts](src/engine/video/video-frame.ts)); images render through `renderImageDoc()` ([src/engine/image/render.ts](src/engine/image/render.ts)).
- **Hardened archive &amp; schema validation:** `.forgestudio.zip` bundles flow through [src/engine/zip/hardened.ts](src/engine/zip/hardened.ts) (rejecting path traversal, symlinks, encrypted/data-descriptor flags, prototype-pollution keys, and decompression bombs), and project/workflow schemas use `zod@^4.6.7` (`z.config({ jitless: true })`).
- **Strict HTTP security headers &amp; same-origin offline shell:** `vercel.json` enforces `Content-Security-Policy` (`script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`), `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `Permissions-Policy`. Production `public/sw.js` (`forgestudio-shell-1.3.1`) caches same-origin shell assets network-first and evicts older versions automatically on update.
- **Honest watermark disclosure:** Watermark Studio cleans **visible** corner overlays deterministically on media you own or have rights to edit. It **never** removes or alters invisible provenance metadata/signals such as **SynthID** or **C2PA**.
- **Security disclosures:** See [SECURITY.md](SECURITY.md) (`admin@forgegrowai.com` or GitHub Private Vulnerability Reporting).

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
npm run build            # TypeScript check + production Vite bundle -> dist/
npm run preview          # Serve dist/ locally on http://localhost:4173
npm run typecheck        # Strict TypeScript compilation (0 errors)
npm run lint             # ESLint (0 errors, 0 warnings)
npm run contrast         # WCAG 2.2 AA contrast audit across 74 light & dark token pairs
npm run test:size        # Verify production raw-byte bundle size budgets
npm run test:unit        # Generate ffmpeg test fixtures + run Vitest unit suite
npm run test:package     # Create & test deterministic ZIP packaging + SHA-256 verification
npm run test:e2e         # Build preview & run Playwright Chromium + Firefox E2E suite
npm run build:extension  # Build isolated MV3 extension -> dist-extension/ + extension ZIP
npm run package:zip      # Create deterministic source archive + SHA-256 + manifest
```

---

## Architecture &amp; Growth Documentation

```text
src/
├── engine/         # Framework-free cores (watermark, video, audio DSP, image, gif, commands, workflows, zip, storage)
├── workers/        # Dedicated ES module Web Workers (gif.worker.ts, watermark.worker.ts)
├── design-system/  # Deep Forest + Warm Oat / Obsidian Espresso tokens + Radix UI primitives + MobileBottomSheet
├── app/            # Application shell, StudioHeader, TelemetryPill, PWA hooks, Zustand stores
└── features/       # Studios (project-hub, watermark, video-editor, image-editor, gif-maker, workflows, import, settings)
```

- [System Architecture](docs/architecture/SYSTEM-ARCHITECTURE.md)
- [30-Day Growth, Distribution &amp; Monetization Pack (`2026-12`)](docs/growth/2026-12/EXECUTION-REPORT.md)
- [QA Report](QA-REPORT.md) &amp; [Product Comparisons](COMPARISONS.md)

---

## License &amp; Attributions

- **First-party ForgeStudio source code:** **MIT License** ([LICENSE](LICENSE)), `Copyright (c) 2026 ForgeGrow AI`.
- **Third-party packages &amp; MPL-2.0 source availability (`mediabunny` combined as a Larger Work):** see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [public/THIRD_PARTY_NOTICES.txt](public/THIRD_PARTY_NOTICES.txt).

---

<p align="center">
  Built by <a href="https://www.forgegrowai.com/"><strong>ForgeGrow AI</strong></a> — creators of <strong>ForgeSocial</strong>.
</p>
