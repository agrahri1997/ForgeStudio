# QA Report — ForgeStudio 1.2.0 (Precision Star-Mask Engine & Live Watermark UX)

Date: 2026-12-10 · Environment: Windows 11 (x64), Node 24.2.0, ffmpeg 9.0.1, Python 3.13.5 + Pillow, Info-ZIP unzip, Playwright Chromium + Firefox

## Gate summary

| Gate | Command | Result |
| --- | --- | --- |
| Dependency security | `npm audit --audit-level=high` | **PASS** — `0` vulnerabilities (`zod@4.6.7`, `jitless: true`) |
| Typecheck | `npm run typecheck` | **PASS** — `0` errors |
| Lint | `npm run lint` | **PASS** — `0` errors, `0` warnings |
| Unit suite | `npm run test:unit` | **PASS** — **160/160** (`13` test files, `0` skipped) |
| Packaging integrity | `npm run test:package` | **PASS** — **7/7** (`unzip -t` + Python `testzip` + SHA-256 + DOS year check, `0` skipped) |
| E2E (Chromium + Firefox) | `npm run test:e2e` | **PASS** — **90/90** (`45` Chromium + `45` Firefox, `0` skipped) |
| Size budgets (raw bytes) | `npm run test:size` | **PASS** — **7/7** unmodified budgets (`app core` 325.1 KB/400, `react` 205.3/350, `ui` 112.7/250, `media` 597.0/800, `misc` 142.8/200, `workers` 34.3/40, `total` 1414.3 KB/1500 KB) |
| WCAG 2.2 AA contrast | `npm run contrast` | **PASS** — **62/62** pairs (light + dark, including `--border-strong` on `--surface`) |
| Independent CV Finish Benchmark | `docs/release/1.2.0/CV-FINISH-BENCHMARK.md` | **PASS WITH EXPLICIT LIMITATIONS** — `Balanced` reduces 2 px rim halo MAE by **18.1%** vs `fa16e1a` (`7.37` vs `9.00`), preserves `starInteriorMAE = 5.53` with zero temporal flicker (`14.26` vs `Original 14.41`), `Optical` preserves `outsideMaxDiff = 0` on crisp backside text, `1366×768` & `1280×720` Video Studio inspector vertical scroll verified (`0 px` horizontal overflow) |

## Key improvements verified beyond baseline 1.1.0

- Clean-room MIT optical star-mask engine (`src/engine/watermark/star-alpha.ts`): sub-pixel single-frame corner detector + multi-frame temporal self-calibration in Web Worker, algebraic reverse alpha-blending, and four selectable `Cleanup Finish` presets (`Balanced` default for Video with strict 1.5–2 px dilated rim polish, `Optical` default for Images with strict `outsideMaxDiff = 0`, `Textured` 3×3 patch finish, and `Smooth` biharmonic finish).
- Guided mode fixes & UX (`P2-FUNC-01`, `StarCornerLoupe.tsx`, `WatermarkStudio.tsx`): pulsing copper astroid silhouette overlay, instant `4× Corner loupe` updates when switching finish modes, Guided `Target corner` support for both images and videos, and live side-by-side Original vs. Processed encoding transitioning into `SyncedVideoComparePlayer`.
- Video Studio responsive scrolling (`VideoStudio.tsx`): fixed flex `min-h-0` + pinned inspector tabs + dedicated `[data-testid="video-inspector-scroll"]` vertical scroll pane (`0 px` horizontal overflow at `1366×768` and `1280×720`).

- Cross-platform Windows + Unix support: `fileURLToPath` Vite alias, DOS epoch second math (`/ 1000`), forward-slash ffmpeg concat lists, cross-platform Python & Info-ZIP resolvers (`0` skipped tests on Windows).
- Security hardening (`SEC-01`–`SEC-13`): `zod@^4.6.7` (`jitless: true`), `16 MB` JSON manifest cap, ZIP traversal (`\` / `..` / prototype keys) & remaining-total inflation enforcement, encrypted & ZIP64 sentinel rejection, `importProjectZip` MIME/SVG/dimension/size/re-ID checks, unsigned PNG & masked 14-bit WebP headers, HTTP CSP headers (`vercel.json`) + `public/THIRD_PARTY_NOTICES.txt`.
- Reliability & UX (`D17`–`D24`): `1 MB` paged `openMemorySink` (no final copy doubling), `docRectToSourceCrop` 8-orientation inverse transform, `applyInpaintToRegion` 8px padded context + post-inpaint blend, Watermark video mode preview & WebCodecs export, `VideoStudio` unmount media cleanup (`releasePreviewMedia()`), WebKit IndexedDB `ArrayBuffer` fallback on `DataError`, revision-queued project autosave + drag undo coalescing, `ErrorBoundary`, and responsive `<768px`/`<1024px` studio navigation.

## Known limitations (explicit & honest)

- **WebCodecs availability:** Chromium and Firefox desktop verified for hardware/software WebCodecs video encoding; WebKit/Safari on desktop lacks WebCodecs in tested runtime and cleanly disables video export rather than failing silently.
- **Audio codec in MP4:** Chromium/Firefox WebCodecs do not expose AAC encoders, so MP4 exports mux Opus audio tracks cleanly and disclose this in the export dialog.
- **Watermark provenance notice:** Classical deterministic reconstruction targets visible marks only and cannot clear invisible provenance metadata (SynthID, C2PA).
- **Local-only storage & no Service Worker:** Projects stay in browser IndexedDB (`forgestudio`) with no offline Service Worker cache so UI and schema versions stay synchronized.
