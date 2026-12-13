# 30-Day Growth, Distribution & Revenue Execution Roadmap (`30-DAY-EXECUTION-ROADMAP.md`)

Structured into 4 gated stages. **Principle:** Fix trust, onboarding, and store-compliance blockers *before* turning on high-volume launch traffic (`Show HN`, `Product Hunt`, `Chrome Web Store`).

---

## STAGE A — AUDIT & ALIGNMENT (Days 1–2) — *Done in This Planning Pass*
- [x] Establish actual repository SHA (`bcc8d78`), live production alignment (`dpl_55Xv2XCVVtXNbyaudDNcMHJedvhS`), Chrome extension code audit, SEO/GEO verification, and competitive/pricing baseline.
- [x] Author all 10 `docs/growth/2026-12/` deliverables cleanly without weakening CI, branch protection, or privacy invariants.

---

## STAGE B — CONVERSION & ONBOARDING (Days 3–7)

| ID | Priority | Task | Expected Impact | Evidence & Root Cause | Est. Effort | Dependencies | Files / Surfaces Affected | Acceptance Criteria & Validation |
| --- | :---: | --- | --- | --- | :---: | --- | --- | --- |
| **B1** | **P0** | **Refresh `docs/media/` (`v1.3.1` Light/Dark/4×-Loupe/Extension visuals) & Sync `AGENTS.md` + `QA-REPORT.md`** | Completes `30-second` GitHub visual proof (`README.md` & `CONTRIBUTING.md` text already refreshed in Sprint Plan PR) | `docs/media/*.png` & `forgestudio-demo.gif` still show `v1.1.0` UI; `AGENTS.md` still claims no SW and `QA-REPORT.md` lists pre-PR#7 `106/106` | 2 hrs | Capture `v1.3.1` Light/Dark/4×-Loupe/Extension screenshots | `docs/media/*`, `AGENTS.md`, `QA-REPORT.md` | Visuals show `v1.3.1` Deep Forest UI & 4× Loupe; `AGENTS.md` & `QA-REPORT.md` match `bcc8d78`; `test:package` & markdown links valid. |
| **B2** | **P0** | **Lazy-Split Heavy Studios (`ImageStudio`, `WatermarkStudio`, `GifMaker`) to Reclaim Bundle Headroom** | Frees `~100+ KB` in initial `app core` / `total assets` (currently only `1.1 KB` left!) so Stage B onboarding UI fits safely | `check-size.js` at `1498.9 / 1500 KB` (`RV-131-3` in `1.3.1` independent review) | 2–3 hrs | Founder approval (code change) | `src/app/App.tsx`, `src/features/*` | `npm run test:size` passes all 7 unmodified budgets with `>= 40 KB` headroom; `108/108` E2E green. |
| **B3** | **P0** | **Add "Try Sample Media" 1-Click Onboarding in Watermark, Image & Video Empty States** | Slashes first-visit bounce rate before import (`<10s` to first `star-alpha.ts` + `4× Loupe` magic!) | Currently `0` sample files exist in any studio empty state (`graft` audit confirmed) | 3–4 hrs | **B2** (headroom) + Founder approval | `WatermarkStudio.tsx`, `VideoStudio.tsx`, `ImageStudio.tsx`, small deterministic generator or tiny public sample | Clicking *"Try sample"* loads local sample w/ visible corner mark -> Auto Detect runs cleanly -> Export verified; `0` external requests in E2E. |
| **B4** | **P1** | **Merge Open Dependabot Action PRs (`#1–#3`), Enable GitHub Discussions, Attach `social-preview.png`, File 5 Good First Issues** | Clean open PR queue + structured contributor funnel before Show HN | `gh repo view` verified `0` issues, `hasDiscussionsEnabled: false`, `usesCustomOpenGraphImage: false` | 45 mins | Founder GitHub Settings access | GitHub Repo Settings + PR `#1–#3` | `0` stale Dependabot PRs, Discussions live, OG preview renders on social validators, `5` labeled issues visible. |

---

## STAGE C — EXTENSION STORE & DISTRIBUTION WAVE (Days 8–18)

| ID | Priority | Task | Expected Impact | Evidence & Root Cause | Est. Effort | Dependencies | Files Affected | Acceptance Criteria & Validation |
| --- | :---: | --- | --- | --- | :---: | --- | --- | --- |
| **C1** | **P0** | **Fix CWS Extension Blockers (`128×128` icon + `16`/`48`px, remove unused `activeTab`, preflight bomb/MIME check, host `/privacy.html`)** | Unblocks Chrome Web Store approval (prevents immediate CWS rejection) | `CHROME-WEB-STORE-READINESS.md` code audit of `manifest.json` & `popup.ts` | 2–3 hrs | Founder approval | `extensions/chrome/*`, `scripts/generate-icons.js`, `scripts/build-extension.js`, `public/privacy.html`, `vercel.json`, `tests/unit/m5-extension.test.ts` | `m5-extension.test.ts` & `m5-extension.spec.ts` green; SVG/decompression bomb rejected pre-decode; `https://studio.forgegrowai.com/privacy.html` returns `200 OK`. |
| **C2** | **P0** | **Generate 4× Chrome Web Store `1280×800` Opaque PNG Screenshots + `440×280` Promo Tile + Submit Listing** | Unlocks organic Chrome Search distribution (`"gemini watermark remover"`) | CWS listing requires `1280×800` 24-bit no-alpha screenshots + `$5` dev account | 2 hrs | **C1** live + Founder explicit CWS submit approval | `docs/growth/cws-assets/*` (or scratch/release dir) | Pixel dimensions verified (`1280×800` & `440×280`, no alpha channel); listing approved in CWS dashboard. |
| **C3** | **P1** | **Record `15s` & `60s` Real Product Walkthroughs + Execute 14-Day Multi-Platform Launch** | First real developer/creator adoption wave (`10+` genuine active users) | `LAUNCH-CONTENT-KIT.md` | 4–6 hrs across 14 days | **B1–B4**, **C1** live on production | Social posts (`Show HN`, `Reddit`, `Product Hunt`, `LinkedIn`, `X`, `YouTube`) — **human posted after Founder sign-off** | Show HN, Dev.to, LinkedIn, Reddit, and Product Hunt posts live sequentially without violating platform rules. |

---

## STAGE D — CUSTOMER & REVENUE VALIDATION (Days 10–30)

| ID | Priority | Task | Expected Impact | Evidence & Root Cause | Est. Effort | Dependencies | Files / Outputs | Acceptance Criteria & Validation |
| --- | :---: | --- | --- | --- | :---: | --- | --- | --- |
| **D1** | **P0** | **Conduct `10–15` Discovery Calls with Micro-Agencies & Freelance Editors (`CUSTOMER-VALIDATION.md`)** | Ground truth on top recurring time-sink, AAC/WebCodecs blockers, and real WTP (`$39–$199`) | Zero validated interviews exist today (`CUSTOMER-VALIDATION.md`) | Ongoing (Days 4–22) | **B1–B3** live so interviewees can try live product | Private discovery ledger (outside repo PII) | `>= 10` completed calls with documented screen-share observations and ranked top 3 workflow pains. |
| **D2** | **P1** | **Launch Smallest Paid Experiment: `$39` Agency Recipe Pack / `$199` Concierge Setup (3 Design Partners)** | Tests real cash willingness-to-pay with `$0` infra COGS and `0` SaaS billing code | `MONETIZATION-STRATEGY.md` | 3–4 hrs | Positive WTP signal from `>= 3` interviewees in **D1** + Founder approval | Static `.fstemplate.json`/`.fsrecipe.json` bundle + Founder Stripe/Gumroad link | Either `>= 1` paying pilot partner inside Day 30 OR explicit pivot decision logged from rejection feedback. |
| **D3** | **P1** | **Scope `v1.4` Priorities Strictly from Real Usage (`video.*` Batch Recipes, AAC Strategy, CLI/SDK)** | Prevents speculative feature bloat; builds only what converts active/paying teams | `QA-REPORT.md` & **D1** findings | 2 hrs | **D1** synthesis | `docs/release/1.4.0/ROADMAP.md` (future) | Concrete `v1.4` spec backed by observed user friction, not guesses. |
| **D4** | **P2** | **Independent Read-Only Review of Every Stage B/C PR** | Zero P0/P1 regressions, zero CSP/privacy drift, honest release claims | Section 10 Governance requirement | Per PR | Each Stage B/C PR | `docs/growth/2026-12/INDEPENDENT-REVIEW.md` | Reviewer returns `PASS` before merging any code PR to `main`. |
