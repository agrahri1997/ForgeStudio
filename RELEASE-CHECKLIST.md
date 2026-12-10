# Release Checklist — ForgeStudio

- **Target Release:** `1.2.0` (`feature/forgestudio-1.2.0`, PR pending Founder approval)
- **Owner:** ForgeGrow AI
- **License:** MIT (`LICENSE`)
- **Source Host:** GitHub (`https://github.com/agrahri1997/ForgeStudio`)
- **Live Production URL (`v1.1.0` untouched):** `https://studio.forgegrowai.com`
- **Static Deployment:** Vercel (`https://www.vercel.com` static Vite SPA)

## Pre-Release Verification Gates

- [x] `LICENSE` present (MIT, `Copyright (c) 2026 ForgeGrow AI`) and zero new dependencies introduced in `v1.2.0` (`npm audit --audit-level=high`: `0` vulnerabilities; clean-room MIT `src/engine/watermark/star-alpha.ts`).
- [x] `THIRD_PARTY_NOTICES.md` and `public/THIRD_PARTY_NOTICES.txt` aligned with lockfile (`mediabunny` MPL-2.0 §3.2(a), `lucide-react` ISC + Feather MIT, `tslib` 0BSD, MIT dependencies) and linked offline in Settings.
- [x] `SECURITY.md` updated with GitHub Private Vulnerability Reporting URL and maintainer contact (`admin@forgegrowai.com`).
- [x] `CODE_OF_CONDUCT.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, `docs/review/FEATURE_VERIFICATION_MATRIX.md`, `QA-REPORT.md`, and `.github/` CI & templates updated for `v1.2.0`.
- [x] `zod` upgraded to `^4.6.7` (`z.config({ jitless: true })` enabled for CSP compatibility) — `npm audit --audit-level=high` clean (`0` vulnerabilities).
- [x] Brand assets (`brand-mark-64.png`/`.webp`, `favicon-32.png`, `apple-touch-180.png`, `favicon-192.png`, `social-preview.png`) integrated, Midnight Graphite dark theme applied, and `index.html` canonical/OG tags configured for `https://studio.forgegrowai.com/`.
- [x] All quality gates verified passing on `v1.2.0` final polish: `typecheck`, `lint`, `contrast` (`62/62`), `test:size` (`7/7` at `1414.3 / 1500 KB`), `test:unit` (`160/160`), `test:package` (`7/7`), `test:e2e` (`90/90` Chromium + Firefox), and clean source ZIP build (`npm run package:zip`).
- [x] Independent Release & CV Reviews completed (`docs/release/1.2.0/INDEPENDENT-REVIEW.md` and `docs/release/1.2.0/CV-FINISH-BENCHMARK.md`: `PASS WITH EXPLICIT LIMITATIONS`).
- [x] Vercel Preview deployed on `feature/forgestudio-1.2.0` (with `main` and production `https://studio.forgegrowai.com` kept untouched).
- [ ] Merge `feature/forgestudio-1.2.0` PR into protected `main`, tag `v1.2.0`, publish GitHub Release with `ForgeStudio-1.2.0-Source.zip`, and promote to `https://studio.forgegrowai.com` upon Founder sign-off.

## Founder Follow-Up Actions

1. Upload `docs/media/forgestudio-social-preview.png` (`1200×630`) under GitHub Repository -> Settings -> Social preview (GitHub CLI does not expose a social-preview upload API).
2. Confirm mailbox routing and active monitoring for `admin@forgegrowai.com` (referenced in `SECURITY.md` and `CODE_OF_CONDUCT.md`).
3. Personally review the live `https://studio.forgegrowai.com` deployment and publish the `docs/media/*` launch assets on LinkedIn / X as desired.
