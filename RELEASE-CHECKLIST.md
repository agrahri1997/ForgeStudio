# Release Checklist — ForgeStudio

- **Target Release:** `1.1.0`
- **Owner:** ForgeGrow AI
- **License:** MIT (`LICENSE`)
- **Source Host:** GitHub (`https://github.com/agrahri1997/ForgeStudio`)
- **Live Production URL:** `https://studio.forgegrowai.com`
- **Static Deployment:** Vercel (`https://www.vercel.com` static Vite SPA)

## Pre-Release Verification Gates

- [x] `LICENSE` present (MIT, `Copyright (c) 2026 ForgeGrow AI`) and all 317 lockfile dependencies audited with zero unknown/GPL/AGPL/proprietary licenses (`docs/research/LICENSE_AUDIT.md`).
- [x] `THIRD_PARTY_NOTICES.md` and `public/THIRD_PARTY_NOTICES.txt` aligned with lockfile (`FORGESTUDIO 1.1.0`, `mediabunny` MPL-2.0 §3.2(a), `lucide-react` ISC + Feather MIT, `tslib` 0BSD, MIT dependencies) and linked offline in Settings.
- [x] `SECURITY.md` updated with GitHub Private Vulnerability Reporting URL and maintainer contact (`admin@forgegrowai.com`).
- [x] `CODE_OF_CONDUCT.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, and `.github/` CI & templates updated (including `python3-pil` for contrast verification).
- [x] `zod` upgraded to `^4.6.7` (`z.config({ jitless: true })` enabled for CSP compatibility) — `npm audit --audit-level=high` clean (`0` vulnerabilities).
- [x] Brand assets (`brand-mark-64.png`/`.webp`, `favicon-32.png`, `apple-touch-180.png`, `favicon-192.png`, `social-preview.png`) integrated, Midnight Graphite dark theme applied, and `index.html` canonical/OG tags configured for `https://studio.forgegrowai.com/`.
- [x] All quality gates verified passing after final edits: `typecheck`, `lint`, `contrast` (`62/62`), `test:size` (`7/7`), `test:unit` (`155/155`), `test:package` (`7/7`), `test:e2e` (`86/86` Chromium + Firefox), and clean ZIP build/test.
- [x] Independent Release Review completed (`docs/release/1.1.0/INDEPENDENT-REVIEW.md`: `PASS WITH EXPLICIT LIMITATIONS`) and 6-viewport Light/Dark DOM forensics logged (`docs/release/1.1.0/SCREENSHOT-FORENSICS.md`).
- [x] Git branch `feature/forgestudio-1.1.0` merged to `main`, tagged `v1.1.0`, and pushed to `https://github.com/agrahri1997/ForgeStudio` (with GitHub Release `v1.1.0` published cleanly with `ForgeStudio-1.1.0-Source.zip` + `.sha256`).
- [x] Vercel production deployed (`dpl_9GrBALLaCh6SDeuXXTe7rHY7zRRQ`) and verified live on `https://studio.forgegrowai.com` (HTTP security headers, `/THIRD_PARTY_NOTICES.txt`, `/icons/social-preview.png`, zero external requests, live Watermark/Video/Image exports).
- [x] Final Delivery Report generated (`docs/release/1.1.0/FINAL-DELIVERY-REPORT.md`).

## Founder Follow-Up Actions

1. Upload `docs/media/forgestudio-social-preview.png` (`1200×630`) under GitHub Repository -> Settings -> Social preview (GitHub CLI does not expose a social-preview upload API).
2. Confirm mailbox routing and active monitoring for `admin@forgegrowai.com` (referenced in `SECURITY.md` and `CODE_OF_CONDUCT.md`).
3. Personally review the live `https://studio.forgegrowai.com` deployment and publish the `docs/media/*` launch assets on LinkedIn / X as desired.
