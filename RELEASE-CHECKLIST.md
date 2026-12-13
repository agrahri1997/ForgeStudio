# Release Checklist — ForgeStudio

- **Target Release:** `1.3.2` (`feat/v1.3.2-foundation-and-hub` -> protected `main` -> Vercel production `https://studio.forgegrowai.com`)
- **Owner:** ForgeGrow AI
- **License:** MIT (`LICENSE`)
- **Source Host:** GitHub (`https://github.com/agrahri1997/ForgeStudio`)
- **Live Production URL:** `https://studio.forgegrowai.com`
- **Static Deployment:** Vercel (`vercel.json` static Vite SPA)

## Pre-Release Verification Gates (`v1.3.2`)

- [x] `LICENSE` present (MIT, `Copyright (c) 2026 ForgeGrow AI`) and zero new runtime dependencies introduced in `v1.3.2` (`npm audit --audit-level=high`: `0` vulnerabilities).
- [x] `THIRD_PARTY_NOTICES.md` and `public/THIRD_PARTY_NOTICES.txt` aligned cleanly (`FORGESTUDIO 1.3.2`, MPL-2.0 §3.2(a) `mediabunny`, `lucide-react`, `tslib`) and linked offline in Settings.
- [x] Version bumped cleanly to `1.3.2` in `package.json`, `package-lock.json`, `extensions/chrome/manifest.json`, `public/sw.js` (`forgestudio-shell-1.3.2`), and `index.html`.
- [x] Critical-path isolation (`-673.5 KB` raw static Home boot drop, `0` `mediabunny` on `/`), 3-tier `check-size.js` gate (`4/4` tiers), `typecheck`, `lint`, `contrast` (`74/74`), `test:unit` (`194/194`), `test:package` (`7/7`), `test:e2e` (`112/112`), `build:extension`, and `graft check` all verified after final edit.
- [x] `M2`–`M6` branches kept strictly separate on their own feature branches (`main` receives verified `v1.3.2` M1 deliverables only).

## Release Execution Steps

1. [x] Verify all mandatory pre-merge gates on `feat/v1.3.2-foundation-and-hub`.
2. [ ] Push `feat/v1.3.2-foundation-and-hub` and open PR into protected `main` (`agrahri1997/ForgeStudio`).
3. [ ] Wait for required GitHub Actions CI checks to pass green and merge cleanly without bypassing branch ruleset.
4. [ ] Pull updated `main`, rebuild final release artifacts (`ForgeStudio-1.3.2-Source.zip` + `ForgeStudio-Chrome-Extension-1.3.2.zip` + `.sha256`), tag `v1.3.2`, and publish GitHub Release `v1.3.2`.
5. [ ] Deploy `main` to Vercel production (`https://studio.forgegrowai.com`), close PR #17 with note, and verify live production `HTTP 200` + `/privacy.html` + `0` console errors.
