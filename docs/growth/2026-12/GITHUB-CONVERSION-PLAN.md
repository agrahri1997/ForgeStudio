# GitHub Conversion & Open-Source Growth Plan (`GITHUB-CONVERSION-PLAN.md`)

**Objective:** Make a developer, creator, or agency evaluator understand what ForgeStudio does, verify its local-first claims, try it live, or clone/contribute within **30 seconds**.

---

## 1. Positioning Evaluation: `"The Open Creative Automation Engine"`

### Honest Critique Against Current Codebase (`v1.3.1`)
- **Where it fits:** ForgeStudio genuinely has a Zod-validated `CommandBus`, `UnifiedSceneGraph`, `.fstemplate.json`, `.fsrecipe.json` DAG runner, `.fsprofile.json` export profiles, and `.fsreport.json` QA verification reports — unusual rigor for a client-side editor.
- **Where it over-promises or loses clarity in `v1.3.1`:**
  1. First-time visitors looking for *"free Gemini watermark remover"* or *"no-upload browser video editor"* don't search for *"creative automation engine"*.
  2. Calling it an *"automation engine"* upfront implies CLI headless batch video rendering — yet `CLI/SDK` (`v1.4`) is not shipped yet, and `RecipeRunnerPanel` currently executes **image & watermark steps only** (`video.*` / `gif.create` error cleanly).
- **Recommended Dual-Layer Positioning (Test Ready):**
  - **Primary Headline (30-second hook for everyone):**
    > **ForgeStudio — Private, Zero-Upload Media Studio & Creative Automation Engine (MIT)**  
    > Remove visible Gemini & Veo corner marks via exact optical unblending, edit WebCodecs video timelines with broadcast audio DSP, transform images/GIFs, and automate repeatable image workflows locally in your browser.
  - **Developer Pillar ("Why engineers star it"):** Highlight `.fsrecipe.json` + `CommandBus` + `star-alpha.ts` + `ITU-R BS.1770` + `0 external network requests` directly beneath the visual hero.

---

## 2. README & Repository Audit Findings (`v1.3.1` Remediation List)

| Surface | Current Defect / Gap | Concrete Fix |
| --- | --- | --- |
| **README Hero & Value Prop** | At `bcc8d78`, `README.md` carried `v1.1.0` framing (hiding `star-alpha.ts` 4× Loupe, `.fsrecipe.json`, BS.1770, Mobile PWA) — *refreshed on `chore/growth-30day-sprint`* | Keep leading 1-sentence utility hook + 3 pillars (*Zero-Upload Visible Mark Unblending*, *Browser Video/Image/GIF + BS.1770 Audio*, *Open `.fsrecipe.json` + Chrome Extension*). |
| **README Visuals (`docs/media/`)** | Screenshots (`home-dark.png`, `watermark-studio.png`, etc.) & GIF reflect `v1.1.0` Midnight Graphite UI, missing `v1.3.1` Deep Forest palette, `4× Corner Loupe` text preservation comparison, Mobile PWA view, and Chrome Extension popup | Capture updated `v1.3.1` screenshots (Light, Dark, Mobile `390×844`, `4× Corner Loupe` before/after crop, Chrome Extension popup) and link `COMPARISONS.md`. |
| **Stale Docs Sync Status** | At `bcc8d78`, `README.md`, `CONTRIBUTING.md`, `AGENTS.md`, and `QA-REPORT.md` (`106/106` pre-PR#7 vs `108/108` post-PR#7) had drift — *`README.md` & `CONTRIBUTING.md` fixed in this branch* | Refresh `AGENTS.md` and `QA-REPORT.md` alongside `docs/media/` visuals in Stage B (`B1`). |
| **GitHub Repo Chrome (Manual UI)** | `hasDiscussionsEnabled: false`, `usesCustomOpenGraphImage: false`, `3` stale Dependabot PRs open, `0` issues | Enable **GitHub Discussions** (`Show & Tell`, `Workflow Recipes`, `Ideas`, `Q&A`); upload `public/icons/social-preview.png` (or refreshed `v1.3.1` banner) under **Repo Settings → Social preview**; add topics `chrome-extension`, `pwa`, `web-audio`, `ffmpeg-alternative`. |

---

## 3. Ready-to-File Curated `Good First Issues` (5 Concrete Onboarding Tasks)

File these manually once Discussions & PRs are clean (do NOT spam automated empty issues):

1. **`[Good First Issue]: Fix Chrome Extension manifest 128×128 icon & generate 16/48px sizes`** — Add real `16×16`, `48×48`, and `128×128` PNG exports in `scripts/generate-icons.js` and `scripts/build-extension.js` so Chrome Web Store doesn't receive a `192×192` asset under `"128"`.
2. **`[Good First Issue]: Enforce pre-decode image preflight & strict MIME allowlist in Chrome Extension`** — Mirror `readImageHeader()`, `parseImageHeader()`, and `hasSvgHeader()` from `src/engine/media/image-preflight.ts` plus strict `image/png, image/jpeg, image/webp` allowlist in `extensions/chrome/popup.ts` to block `<svg>` and pre-decode dimension bombs before `createImageBitmap()`.
3. **`[Good First Issue]: Update Video Studio keyboard shortcut cheat-sheet dialog (`?`)`** — Surface existing `J/K/L`, `Space`, `S`, `Delete`, `Cmd/Ctrl+K`, and `Cmd/Ctrl+Z/Y` bindings in a compact modal accessible from `StudioHeader`.
4. **`[Good First Issue]: Add unit tests for SVG/XSS rejection across `.fstemplate.json` placeholders`** — Expand `tests/unit/workflow-standard.test.ts` edge cases (UTF-8 BOM, mixed-case URI schemes, nested arrays).
5. **`[Good First Issue]: Update `scripts/generate-icons.js` non-`--pwa` manifest fallback to Deep Forest tokens`** — Resolves `RV-131-5` from `v1.3.1` independent review.

---

## 4. Template & Community Readiness Audit

- `.github/ISSUE_TEMPLATE/bug_report.yml` & `feature_request.yml`: Well-structured YAML forms with privacy reminder and browser/OS field. **Improvement:** add `workflow_recipe.yml` template for contributors sharing community `.fsrecipe.json` packs.
- `.github/ISSUE_TEMPLATE/config.yml`: `blank_issues_enabled: false` + private security link cleanly configured. Wait until GitHub Discussions is enabled, then add a Discussions link in `config.yml`.
- `.github/PULL_REQUEST_TEMPLATE.md`: Already enforces preview/export parity, `verifyOutput`, contrast, size budgets, and zero-network privacy checks.
- **Documentation Discoverability:** Link `COMPARISONS.md`, `docs/release/FORGESTUDIO-RELEASE-REPORT.md`, `extensions/chrome/` load-unpacked guide, and `docs/growth/2026-12/` cleanly from `README.md`.
