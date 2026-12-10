# QA Report — ForgeStudio 1.0.1 (Hardened Release)

Date: 2026-12-10 · Environment: Windows 11 (x64), Node 24.2.0, ffmpeg 9.0.1, Python 3.13.5 + Pillow, Info-ZIP unzip, Playwright Chromium + Firefox + WebKit

## Gate summary

| Gate | Command | Result |
| --- | --- | --- |
| Dependency security | `npm audit --audit-level=high` | **PASS** — `0` vulnerabilities (`zod@4.6.7` upgraded, `jitless: true`) |
| Typecheck | `npm run typecheck` | **PASS** — `0` errors |
| Lint | `npm run lint` | **PASS** — `0` errors, `0` warnings |
| Unit suite | `npm run test:unit` | **PASS** — **154/154** (`12` test files, `0` skipped) |
| Packaging integrity | `npm run test:package` | **PASS** — **7/7** (`unzip -t` + Python `testzip` + SHA-256 + DOS year check, `0` skipped) |
| E2E (Chromium + Firefox) | `npm run test:e2e` | **PASS** — **82/82** (`41` Chromium + `41` Firefox, `0` skipped) |
| WebKit compatibility probe | Playwright WebKit 27.2 smoke script | **PASS (with honest WebCodecs gate)** — Hub, Settings capability check, Image Studio upload/render, and GIF Maker worker encode passed (`0` console/page errors); `WebCodecs=false` / `OffscreenCanvas=false` / `showSaveFilePicker=false` cleanly gated |
| Size budgets (raw bytes) | `npm run test:size` | **PASS** — **7/7** unmodified budgets (`app core` 256.7 KB/400, `react` 205.3/350, `ui` 111.1/250, `media` 508.0/800, `misc` 142.8/200, `workers` 16.3/40, `total` 1238.5 KB/1500 KB) |
| WCAG 2.2 AA contrast | `npm run contrast` | **PASS** — **62/62** pairs (light + dark, including `--border-strong` on `--surface`) |
| Live Vercel & Desktop Chrome | Chrome DevTools MCP + Playwright Chromium against `https://forgestudio-six.vercel.app` & `http://localhost:5173/` | **PASS** — Image PNG export (`43.4 KB`), Watermark cleanup, `GIF89a` export (`40.7 KB`), WebCodecs MP4 export (`116.7 KB`), SPA rewrite (`200 OK`), strict HTTP CSP/security headers, `0` console/page/failed/external requests |

## Key improvements verified beyond baseline 1.0.1

- Cross-platform Windows + Unix support: `fileURLToPath` Vite alias, DOS epoch second math (`/ 1000`), forward-slash ffmpeg concat lists, cross-platform Python & Info-ZIP resolvers (`0` skipped tests on Windows).
- Security hardening (`SEC-01`–`SEC-13`): `zod@^4.6.7` (`jitless: true`), `16 MB` JSON manifest cap, ZIP traversal (`\` / `..` / prototype keys) & remaining-total inflation enforcement, encrypted & ZIP64 sentinel rejection, `importProjectZip` MIME/SVG/dimension/size/re-ID checks, unsigned PNG & masked 14-bit WebP headers, HTTP CSP headers (`vercel.json`) + `public/THIRD_PARTY_NOTICES.txt`.
- Reliability & UX (`D17`–`D24`): `1 MB` paged `openMemorySink` (no final copy doubling), `docRectToSourceCrop` 8-orientation inverse transform, `applyInpaintToRegion` 8px padded context + post-inpaint blend, Watermark video mode preview & WebCodecs export, `VideoStudio` unmount media cleanup (`releasePreviewMedia()`), WebKit IndexedDB `ArrayBuffer` fallback on `DataError`, revision-queued project autosave + drag undo coalescing, `ErrorBoundary`, and responsive `<768px`/`<1024px` studio navigation.

## Known limitations (explicit & honest)

- **WebCodecs availability:** Chromium and Firefox desktop verified for hardware/software WebCodecs video encoding; WebKit/Safari on desktop lacks WebCodecs in tested runtime and cleanly disables video export rather than failing silently.
- **Audio codec in MP4:** Chromium/Firefox WebCodecs do not expose AAC encoders, so MP4 exports mux Opus audio tracks cleanly and disclose this in the export dialog.
- **Watermark provenance notice:** Classical deterministic reconstruction targets visible marks only and cannot clear invisible provenance metadata (SynthID, C2PA).
- **Local-only storage & no Service Worker:** Projects stay in browser IndexedDB (`forgestudio`) with no offline Service Worker cache so UI and schema versions stay synchronized.
