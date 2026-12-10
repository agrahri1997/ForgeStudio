# Release Checklist — ForgeStudio

- **Target Release:** `1.0.1`
- **Owner:** ForgeGrow AI
- **License:** MIT (`LICENSE`)
- **Source Host:** GitHub (`https://github.com/agrahri1997/ForgeStudio`)
- **Static Deployment:** Vercel (`https://www.vercel.com` static Vite SPA)

## Pre-Release Verification Gates

- [x] `LICENSE` present (MIT, `Copyright (c) 2026 ForgeGrow AI`) and all 317 lockfile dependencies audited with zero unknown/GPL/AGPL/proprietary licenses (`docs/research/LICENSE_AUDIT.md`).
- [x] `THIRD_PARTY_NOTICES.md` and `public/THIRD_PARTY_NOTICES.txt` aligned with lockfile (`mediabunny` MPL-2.0 §3.2(a), `lucide-react` ISC + Feather MIT, `tslib` 0BSD, MIT dependencies) and linked offline in Settings.
- [x] `SECURITY.md` updated with GitHub Private Vulnerability Reporting URL and maintainer contact (`admin@forgegrowai.com`).
- [x] `CODE_OF_CONDUCT.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, and `.github/` CI & templates added.
- [x] `zod` upgraded to `^4.6.7` (`z.config({ jitless: true })` enabled for CSP compatibility) — `npm audit --audit-level=high` clean (`0` vulnerabilities).
- [ ] All quality gates verified passing after final edits: `typecheck`, `lint`, `contrast`, `test:size`, `test:unit`, `test:package`, `test:e2e`, and clean ZIP extraction build/test.
- [ ] Local dev/preview visual walk captured (`docs/qa/LOCAL-VISUAL-REVIEW.md`).
- [ ] Git history clean, secret-free, tagged, and pushed to public GitHub repository (`main`).
- [ ] Vercel static Vite SPA deployed, live HTTP security headers (`CSP`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`) verified, and live workflows smoke-tested.
- [ ] Independent Critical Release Review signed off (`docs/audit/FINAL-INDEPENDENT-RELEASE-REVIEW.md`) and Final Release Report generated (`docs/release/FORGESTUDIO-RELEASE-REPORT.md`).

## Founder Follow-Up Actions

1. Confirm mailbox routing and active monitoring for `admin@forgegrowai.com` (referenced in `SECURITY.md` and `CODE_OF_CONDUCT.md`).
2. Personally test the deployed Vercel preview URL and optionally attach a custom domain after acceptance.
3. Publish a signed GitHub Release from the pushed release tag (`v1.0.1`) with the rebuilt source archive (`ForgeStudio-1.0.1-Source.zip`, `.sha256`, `.manifest.json`) if desired.
