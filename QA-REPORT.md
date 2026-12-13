# QA Report — ForgeStudio 2.0.0 (Local Creative Automation Runtime)

Date: 2026-12-13 · Branch: `feat/v2.0.0-runtime` · Environment: Windows 10/11 (x64), Node 24.23.0, ffmpeg 9.0.1, Python 3.13.5 + Pillow, Info-ZIP unzip, Playwright Chromium + Firefox

## Gate summary

| Gate | Command | Result |
| --- | --- | --- |
| Dependency security | `npm audit --audit-level=high` | **PASS** — `0` vulnerabilities (`zod@4.6.7`, `jitless: true`, zero new runtime dependencies) |
| Typecheck | `npm run typecheck` | **PASS** — `0` errors |
| Lint | `npm run lint` | **PASS** — `0` errors, `0` warnings |
| Unit suite | `npm run test:unit` | **PASS** — **222/222** (`26` test files, `0` skipped) |
| Packaging integrity | `npm run package:zip && npm run test:package` | **PASS** — **7/7** (`unzip -t` + Python `testzip` + SHA-256 + DOS year check, `graft/` & `.ignore` excluded) |
| E2E (Chromium + Firefox) | `npm run test:e2e` | **PASS** — **114/114** (`57` Chromium + `57` Firefox, `0` skipped, `0` external network requests) |
| 3-Tier Size Budgets (raw bytes) | `npm run test:size` | **PASS** — **4/4** (`Tier 1`: `180.0 / 450 KB`, `Tier 1b`: `638.3 / 680 KB` with `0` `mediabunny` on `/`, `Tier 2`: `745.8 / 800 KB` lazy `vendor-media`, `Tier 3`: `1973.3 / 2500 KB`) |
| CLI, MCP & Chrome Extension | `npm run build:cli && npm run build:mcp && npm run build:extension` | **PASS** — `dist-cli/forgestudio.mjs`, `dist-mcp/forgestudio-mcp.mjs`, & `ForgeStudio-Chrome-Extension-2.0.0.zip` (`51.2 KB`, MV3 permissions `['contextMenus','downloads','storage']`) |
| WCAG 2.2 AA contrast | `npm run contrast` | **PASS** — **74/74** pairs (`0` failures across Light & Dark themes) |
| Graft code graph | `graft check` | **PASS** — `OK` (wiring graph in sync) |

## Key capabilities & hardening in `2.0.0`

- **Canonical workflows, async `ffmpeg` CLI & Client QA Certificates:** `.fsproject.json` / `.fsrecipe.json` / `.fsreport.json` interchange, `spawn` (`shell: false`) `ffmpeg`/`ffprobe` with `AbortSignal` cleanup, two-pass BS.1770 loudness packs, and self-contained `.fsreport.html` Client QA Certificates.
- **Verified Whisper registry & Captions Studio:** Immutable commit-pinned Whisper SHA-256 verification in OPFS, undoable Silence Review, and `.srt` export *(decoder engine opt-in/external)*.
- **WebGPU / WebGL2 compute, Telemetry HUD & Opt-In BYOK/BYOC:** Real 8-neighbor WGSL/WebGL2/CPU sharpen & denoise aligned 1:1 with `applyUnsharpMask()`, `classifyHardwareCapabilityTier` (`shader-f16` probe), PBKDF2-600k AES-256-GCM worker-isolated vault, Pre-Flight Egress Gate, and `drive.file` adapter *(hosted web CSP keeps `connect-src 'self' blob: data:` locked; outbound transport via local CLI/extension/proxy)*.
- **Hardened Async Local MCP & CI Quick-Export:** 10-tool stdio MCP (`dist-mcp/forgestudio-mcp.mjs`), repo-checkout CI workflow (`forgestudio-qa.yml`), and dedicated `Local MCP Server` quick-export modal on the `8 ACTIVE · 0 UPCOMING` Hub.
