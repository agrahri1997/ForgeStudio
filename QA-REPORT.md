# QA Report — ForgeStudio 1.1.0 (UI/UX & Watermark Studio Release)

Date: 2026-12-10 · Environment: Windows 11 (x64), Node 24.2.0, ffmpeg 9.0.1, Python 3.13.5 + Pillow, Info-ZIP unzip, Playwright Chromium + Firefox

## Gate summary

| Gate | Command | Result |
| --- | --- | --- |
| Dependency security | `npm audit --audit-level=high` | **PASS** — `0` vulnerabilities (`zod@4.6.7`, `jitless: true`) |
| Typecheck | `npm run typecheck` | **PASS** — `0` errors |
| Lint | `npm run lint` | **PASS** — `0` errors, `0` warnings |
| Unit suite | `npm run test:unit` | **PASS** — **155/155** (`12` test files, `0` skipped) |
| Packaging integrity | `npm run test:package` | **PASS** — **7/7** (`unzip -t` + Python `testzip` + SHA-256 + DOS year check, `0` skipped) |
| E2E (Chromium + Firefox) | `npm run test:e2e` | **PASS** — **86/86** (`43` Chromium + `43` Firefox, `0` skipped) |
| Size budgets (raw bytes) | `npm run test:size` | **PASS** — **7/7** unmodified budgets (`app core` 275.7 KB/400, `react` 205.3/350, `ui` 112.0/250, `media` 508.0/800, `misc` 142.8/200, `workers` 16.4/40, `total` 1258.5 KB/1500 KB) |
| WCAG 2.2 AA contrast | `npm run contrast` | **PASS** — **62/62** pairs (light + dark, including `--border-strong` on `--surface`) |
| 6-Viewport DOM Forensics | `forensics-capture.mjs --phase=post` | **PASS** — `45` captures at 100% zoom (`1440×900`, `1366×768`, `1280×720`, `768×1024`, `390×844`, `360×800`); `overflowX=0`, `disRail=0`, `1280×720` Video timeline `bot:720` (`docs/release/1.1.0/SCREENSHOT-FORENSICS.md`) |

## Key improvements verified beyond baseline 1.0.1

- Cross-platform Windows + Unix support: `fileURLToPath` Vite alias, DOS epoch second math (`/ 1000`), forward-slash ffmpeg concat lists, cross-platform Python & Info-ZIP resolvers (`0` skipped tests on Windows).
- Security hardening (`SEC-01`–`SEC-13`): `zod@^4.6.7` (`jitless: true`), `16 MB` JSON manifest cap, ZIP traversal (`\` / `..` / prototype keys) & remaining-total inflation enforcement, encrypted & ZIP64 sentinel rejection, `importProjectZip` MIME/SVG/dimension/size/re-ID checks, unsigned PNG & masked 14-bit WebP headers, HTTP CSP headers (`vercel.json`) + `public/THIRD_PARTY_NOTICES.txt`.
- Reliability & UX (`D17`–`D24`): `1 MB` paged `openMemorySink` (no final copy doubling), `docRectToSourceCrop` 8-orientation inverse transform, `applyInpaintToRegion` 8px padded context + post-inpaint blend, Watermark video mode preview & WebCodecs export, `VideoStudio` unmount media cleanup (`releasePreviewMedia()`), WebKit IndexedDB `ArrayBuffer` fallback on `DataError`, revision-queued project autosave + drag undo coalescing, `ErrorBoundary`, and responsive `<768px`/`<1024px` studio navigation.

## Known limitations (explicit & honest)

- **WebCodecs availability:** Chromium and Firefox desktop verified for hardware/software WebCodecs video encoding; WebKit/Safari on desktop lacks WebCodecs in tested runtime and cleanly disables video export rather than failing silently.
- **Audio codec in MP4:** Chromium/Firefox WebCodecs do not expose AAC encoders, so MP4 exports mux Opus audio tracks cleanly and disclose this in the export dialog.
- **Watermark provenance notice:** Classical deterministic reconstruction targets visible marks only and cannot clear invisible provenance metadata (SynthID, C2PA).
- **Local-only storage & no Service Worker:** Projects stay in browser IndexedDB (`forgestudio`) with no offline Service Worker cache so UI and schema versions stay synchronized.
