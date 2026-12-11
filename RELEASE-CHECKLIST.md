# Release Checklist — ForgeStudio

- **Target Release:** `1.3.0` (`feature/forgestudio-1.3.0` + Vercel Preview, PR to protected `main` pending Founder approval)
- **Owner:** ForgeGrow AI
- **License:** MIT (`LICENSE`)
- **Source Host:** GitHub (`https://github.com/agrahri1997/ForgeStudio`)
- **Live Production URL (`v1.2.0` untouched):** `https://studio.forgegrowai.com`
- **Static Deployment:** Vercel (`https://www.vercel.com` static Vite SPA)

## Pre-Release Verification Gates

- [x] `LICENSE` present (MIT, `Copyright (c) 2026 ForgeGrow AI`) and zero new runtime dependencies introduced in `v1.3.0` (`npm audit --audit-level=high`: `0` vulnerabilities).
- [x] `THIRD_PARTY_NOTICES.md` and `public/THIRD_PARTY_NOTICES.txt` aligned cleanly (`FORGESTUDIO 1.3.0` header, MPL-2.0 §3.2(a) `mediabunny`, `lucide-react` ISC + Feather MIT, `tslib` 0BSD) and linked offline in Settings.
- [x] Phase 0 governance & architecture docs authored under `docs/release/1.3.0/` (`COMPATIBILITY-REPORT.md`, `ARCHITECTURE.md`, `WORKFLOW-STANDARD.md`, `MILESTONES.md`, `ACCEPTANCE-CRITERIA.md`, `LICENSING-REGISTER.md`, `RISK-REGISTER.md`, `BENCHMARK-REPORT.md`, `INDEPENDENT-REVIEW.md`).
- [x] Milestones M1–M5 verified sequentially via independent Read-Only Critical Review (`docs/release/1.3.0/INDEPENDENT-REVIEW.md`: `PASS WITH EXPLICIT LIMITATIONS`, zero open P0/P1 findings).
- [x] Quality gates green on `v1.3.0`: `npm audit --audit-level=high`, `typecheck`, `lint`, `contrast` (`62/62`), `build:extension` (`dist-extension/` + `ForgeStudio-Chrome-Extension-1.3.0.zip` `23.5 KB`), `test:size` (`7/7` at `1497.0 / 1500 KB`), `test:unit` (`186/186`), `test:package` (`7/7`), and `test:e2e` (`98/98` Chromium + Firefox, including live `--load-extension`, `webglcontextlost`, and strict QA).
- [x] Graph synchronized via `graft build && graft check` (`919` nodes, `2228` edges).
- [ ] Push `feature/forgestudio-1.3.0`, verify Vercel Preview URL & smoke test, and promote PR to protected `main` only after explicit Founder approval.

## Founder Follow-Up Actions

1. Review the Vercel Preview deployment URL and test unpacked Chrome Extension Companion (`dist-extension/` or `ForgeStudio-Chrome-Extension-1.3.0.zip`).
2. Approve opening/merging `feature/forgestudio-1.3.0` -> `main`, tagging `v1.3.0`, publishing GitHub Release `v1.3.0`, and promoting to `https://studio.forgegrowai.com`.
