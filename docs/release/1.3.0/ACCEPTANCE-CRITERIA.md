# ForgeStudio 1.3.0 — Measurable Acceptance Criteria (`ACCEPTANCE-CRITERIA.md`)

1. **Real Product Test (End-to-End Batch & Extension):**
   - Drop >= 3 raw media inputs in the Web App, select a `.fsrecipe.json` + `.fsprofile.json`, produce verified outputs + `.fsreport.json` cleanly, cancel cleanly mid-batch, and resume idempotently from checkpoint without re-processing completed items.
   - Load unpacked `dist-extension/` in Chromium: trigger image watermark cleanup using shared `star-alpha.ts` + quick PNG↔WebP conversion locally with `0` network calls and strict authorization gate.
2. **Zero Regressions on `v1.2.0`:**
   - All existing `v1.2.0` unit (`160+`) & E2E (`90+` Chromium + Firefox) tests remain green (`0` skips, `0` weakened assertions).
   - `app core <= 400 KB`, `workers <= 40 KB`, `total <= 1500 KB` raw budgets in `scripts/check-size.js` pass unmodified; `npm run build:extension` outputs isolated bundle into `dist-extension/`.
3. **Mathematical & DSP Verification:**
   - `ITU-R BS.1770-4` integrated loudness matches synthetic multi-channel reference tones within `±0.2 LU`; 4× oversampled True-Peak Limiter caps peak output `<= -1.0 dBTP` (`+0.05 dB` inter-sample margin).
   - Multi-backend compositor (`WebGL2` GPU-accelerated quad blit / `Canvas2D` deterministic fallback) passes real Chromium visual equivalence (`MAE <= 3.0` / 255 on composite scenes) without false pixel-identity claims (WGSL WebGPU queued for `v1.4`).
4. **Security & Privacy:**
   - Zero external network requests (`0` telemetry, `0` CDN assets); hardened schema fuzzer blocks prototype pollution (`__proto__`), deep nesting (`> 16`), oversized workflows (`> 2 MB`), remote URLs, and cyclic DAGs.
   - MV3 manifest passes permission & CSP check (`activeTab`, `contextMenus`, `downloads`, `storage` only; no `<all_urls>`).
5. **Independent Review Sign-Off & Benchmarks:**
   - `docs/release/1.3.0/INDEPENDENT-REVIEW.md` signed off per milestone cleanly (`PASS` or `PASS WITH EXPLICIT LIMITATIONS`), including real p50/p95 frame-time table with exact hardware/OS specs.
