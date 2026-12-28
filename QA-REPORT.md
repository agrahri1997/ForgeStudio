# QA Report — ForgeStudio 2.1.0 (Precision Watermark Engine & Local 2× Upscaler)

Date: 2026-12-29 · Branch: `feat/v2.1.0-precision-watermark-upscaler` · Environment: Windows 10/11 (x64), Node 24.2.0, ffmpeg, Python 3 + Pillow, Playwright Chromium + Firefox

## Gate summary

| Gate | Command | Result |
| --- | --- | --- |
| Dependency security | `npm audit --audit-level=high` | **PASS** — `0` vulnerabilities |
| Typecheck | `npm run typecheck` | **PASS** — `0` errors |
| Lint | `npm run lint` | **PASS** — `0` errors, `0` warnings |
| WCAG 2.2 AA contrast | `npm run contrast` | **PASS** — **74/74** pairs (`0` failures across Light & Dark themes) |
| Schema export | `npm run schemas` | **PASS** — regenerated all JSON schemas cleanly |
| Web build + SEO prerender | `npm run build` | **PASS** — 6 prerendered SEO routes (`0` errors) |
| CLI, MCP & Chrome Extension | `npm run build:cli && npm run build:mcp && npm run build:extension` | **PASS** — `dist-cli/forgestudio.mjs`, `dist-mcp/forgestudio-mcp.mjs`, & `ForgeStudio-Chrome-Extension-2.1.0.zip` (`52.5 KB`, MV3 permissions `['contextMenus','downloads','storage']`) |
| 3-Tier Size Budgets (raw bytes) | `npm run test:size` | **PASS** — **4/4** (`Tier 1`: `193.8 / 450 KB`, `Tier 1b`: `652.2 / 680 KB` with `0` `mediabunny` on `/`, `Tier 2`: `745.8 / 800 KB` lazy `vendor-media`, `Tier 3`: `2071.3 / 2500 KB`) |
| SEO / JSON-LD / CSP | `npm run test:seo` | **PASS** — **7/7** routes (`softwareVersion: "2.1.0"`) |
| Unit suite | `npm run test:unit` | **PASS** — **247/247** (`30` test files, `0` skipped) |
| E2E (Chromium + Firefox) | `npm run test:e2e` | **PASS** — **121/121** executed (`3` Chromium-only real-media skips on Firefox, `0` external network requests; `sprint1-acceptance.spec.ts` updated for non-nested sibling Hub buttons and re-verified on both browsers) |
| Packaging integrity | `npm run package:zip && npm run test:package` | **PASS** — **7/7** (`unzip -t` + Python `testzip` + SHA-256 + DOS year check) |
| Graft code graph | `graft build; graft check` | **PASS** — `OK` (wiring graph in sync) |
| `inpaint-core.ts` invariant | `git diff -- src/engine/watermark/inpaint-core.ts` | **PASS** — `0` diff |

## Key capabilities & hardening in `2.1.0`

- **Hybrid 3-stage Video Watermark Engine & Dark-Star Healing:** Per-frame presence gate, negative-polarity 4-ray symmetry validation, `burn-in-risk` revert guard, channel-clamped darkness inverse preserving crossing text, lazy `originalSnap` allocation, `optical` strict `0` outside-mask guarantee, and dilated 1px halo exclusion in `TemporalFramePropagator`.
- **Polarity-Consistent Top-Hat Text ROI & Criminisi Exemplar Inpainting:** Ignores dark mortar/roofline seams behind bright text, multi-region manual silhouette detection, `CRIMINISI_MAX_ACTIVE_PIXELS = 45,000` with honest executed-method reporting, and worker offload for `'patch'` mode.
- **Lossless Zero-Copy MP4 `avcC` Header Repair:** 64-bit `largesize`-aware bounded parser fixing corrupt SPS profile/level headers (`avc1.640003 → avc1.64001e`) in `O(1)` with strict `offset + boxSize <= fileSize` framing.
- **Local 2× Edge-SR Upscaler:** `webgpu-f32 → webgl2 → cpu` ordered fallback, sparse overlap-only tile blending (~80% less peak per-frame RAM on 4K/8K), explicit `7680px / 40 MP` safety cap, `dispose()` + GL shader `COMPILE_STATUS` cleanup, and mandatory `verifyImageBlob()` on Image Studio 2× PNG downloads. *(OPFS neural ONNX weights remain manifest-pinned for `v2.2.0`.)*
- **Atomic `2.1.0` Version Bump & Accessibility:** Synced `package.json`, `package-lock.json`, `index.html`, `public/sw.js` (`forgestudio-shell-2.1.0`), `public/THIRD_PARTY_NOTICES.txt`, `THIRD_PARTY_NOTICES.md`, `extensions/chrome/manifest.json`, CLI/MCP, and `scripts/prerender-seo.mjs`, and removed nested interactive `role="link"` inside `<button>` in `ProjectHub.tsx`.
