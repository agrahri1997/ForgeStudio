# QA Report — ForgeStudio 1.3.2 (Critical-Path Isolation & Product Hub Foundation)

Date: 2026-12-12 · Branch: `feat/v1.3.2-foundation-and-hub` · Environment: Windows 10/11 (x64), Node 24.23.0, ffmpeg 9.0.1, Python 3.13.5 + Pillow, Info-ZIP unzip, Playwright Chromium + Firefox

## Gate summary

| Gate | Command | Result |
| --- | --- | --- |
| Dependency security | `npm audit --audit-level=high` | **PASS** — `0` vulnerabilities (`zod@4.6.7`, `jitless: true`, zero new runtime dependencies) |
| Typecheck | `npm run typecheck` | **PASS** — `0` errors |
| Lint | `npm run lint` | **PASS** — `0` errors, `0` warnings |
| Unit suite | `npm run test:unit` | **PASS** — **194/194** (`21` test files, `0` skipped; includes `media-engine.test.ts` `3/3` & `check-size.test.ts` `4/4`) |
| Packaging integrity | `npm run package:zip && npm run test:package` | **PASS** — **7/7** (`unzip -t` + Python `testzip` + SHA-256 + DOS year check, `graft/` & `.ignore` excluded) |
| E2E (Chromium + Firefox) | `npm run test:e2e` | **PASS** — **112/112** (`56` Chromium + `56` Firefox, `0` skipped; confirms `/` never fetches `vendor-media`, `4 ACTIVE · 4 UPCOMING` Hub, `VideoShortcutHelp` modal, `0` external requests) |
| 3-Tier Size Budgets (raw bytes) | `npm run test:size` | **PASS** — **4/4** (`Tier 1`: `167.3 / 450 KB`, `Tier 1b`: `625.0 / 680 KB` down `-673.5 KB` from `1,298.52 KB` with `0` `mediabunny` on `/`, `Tier 2`: `745.8 / 800 KB` lazy `vendor-media`, `Tier 3`: `1666.7 / 2500 KB`) |
| Chrome Extension Companion | `npm run build:extension` | **PASS** — decoupled `dist-extension/` (`0 KB` in web `dist/`) + `ForgeStudio-Chrome-Extension-1.3.2.zip` (`51.2 KB`, MV3 permissions `['contextMenus','downloads','storage']`) |
| WCAG 2.2 AA contrast | `npm run contrast` | **PASS** — **74/74** pairs (`0` failures across Light & Dark themes) |
| Graft code graph | `graft check` | **PASS** — `OK` (wiring graph in sync) |

## Key improvements in `1.3.2`

- **Critical-path `mediabunny` & heavy modal isolation:** `src/engine/media/media-engine.ts` (`loadMediaEngine()`), `detectBasicCapabilities()`, `src/engine/render/backend-state.ts`, and lazy-loaded `SettingsView`, `TemplateGallery`, `RecipeRunnerPanel`, `CommandPalette`, and `VideoExportDialog` removed `vendor-media` cleanly from `/` boot (`-673.5 KB` raw drop).
- **3-tier size gate (`scripts/check-size.js`):** Replaces legacy 7-bucket cap with strict Tier 1 (`<= 450 KB`), Tier 1b (`<= 680 KB`, `0` `mediabunny`), Tier 2 (`<= 800 KB`), and Tier 3 (`<= 2500 KB`).
- **`4 ACTIVE · 4 UPCOMING` Hub & PR #17 Shortcuts:** Transparently surfaces upcoming `v1.4`–`v2.0` modules (`COMING SOON` without fake Launch buttons) and integrates `VideoShortcutHelp` in `StudioHeader.tsx`.
