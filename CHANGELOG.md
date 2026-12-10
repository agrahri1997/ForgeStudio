# Changelog

All notable changes to ForgeStudio are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
