# Release Checklist — ForgeStudio

- **Target Release:** `1.3.1` (`feature/forgestudio-1.3.1` + Vercel Preview, PR to protected `main` pending Founder approval)
- **Owner:** ForgeGrow AI
- **License:** MIT (`LICENSE`)
- **Source Host:** GitHub (`https://github.com/agrahri1997/ForgeStudio`)
- **Live Production URL (`v1.3.0` untouched):** `https://studio.forgegrowai.com`
- **Static Deployment:** Vercel (`https://www.vercel.com` static Vite SPA)

## Pre-Release Verification Gates

- [x] `LICENSE` present (MIT, `Copyright (c) 2026 ForgeGrow AI`) and zero new runtime dependencies introduced in `v1.3.1` (`npm audit --audit-level=high`: `0` vulnerabilities).
- [x] `THIRD_PARTY_NOTICES.md` and `public/THIRD_PARTY_NOTICES.txt` aligned cleanly (`FORGESTUDIO 1.3.1` header, MPL-2.0 §3.2(a) `mediabunny`, `lucide-react` ISC + Feather MIT, `tslib` 0BSD) and linked offline in Settings.
- [x] Native Mobile PWA assets verified (`manifest.webmanifest`, `192/512` `any` + `maskable` icons, dynamic `#14281D`/`#0F1F17` `<meta name="theme-color">`, production-only `public/sw.js`).
- [x] Quality gates green on `v1.3.1`: `npm audit --audit-level=high`, `typecheck`, `lint`, `contrast` (`74/74`), `build:extension` (`dist-extension/` + `ForgeStudio-Chrome-Extension-1.3.1.zip` `23.6 KB`), `test:size` (`7/7` at `375.1 KB / 400 KB` & `1498.9 KB / 1500 KB`), `test:unit` (`186/186`), `test:package` (`7/7`), and `test:e2e` (`106/106` Chromium + Firefox, including `pwa-mobile.spec.ts` `390×844`/`412×915`/`1366×768`).
- [x] Independent Review completed (`docs/release/1.3.1/INDEPENDENT-REVIEW.md`: `PASS WITH EXPLICIT LIMITATIONS`, `0` P0, `0` P1; `RV-131-1` and `RV-131-2` resolved post-review).
- [ ] Verify Vercel Preview deployment URL on `feature/forgestudio-1.3.1` across Desktop and Mobile while keeping `main` and `https://studio.forgegrowai.com` untouched until explicit Founder approval.

## Founder Follow-Up Actions

1. Review the Vercel Preview deployment URL across Desktop and Mobile viewports plus Light/Dark captures.
2. Approve opening/merging `feature/forgestudio-1.3.1` -> `main`, tagging `v1.3.1`, publishing GitHub Release `v1.3.1`, and promoting to `https://studio.forgegrowai.com`.
