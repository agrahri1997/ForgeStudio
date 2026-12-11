# ForgeStudio — Current State Baseline Audit (`CURRENT-STATE-AUDIT.md`)

- **Audit Date:** 2026-12-11
- **Repository:** `agrahri1997/ForgeStudio` (`PUBLIC`, MIT License)
- **Verified `main` Commit:** `bcc8d78f0dc84eee79eb36cb41854d6196af3b21` (`bcc8d78`)
- **Latest Tag / GitHub Release:** `v1.3.1` (commit `b0fe84c`, released `2026-12-11T07:01:53Z`)
- **Post-Release SEO/Indexing Merges on `main`:** PR `#7` (`b5b2ced` — `robots.txt`, `sitemap.xml`, `llms.txt`, `COMPARISONS.md`, JSON-LD, `vercel.json` routing) and PR `#8` (`bcc8d78` — Bing `msvalidate.01` verification meta tag)
- **Production URL:** `https://studio.forgegrowai.com` (`dpl_55Xv2XCVVtXNbyaudDNcMHJedvhS`, `status: Ready`, Vercel `agrahri1997s-projects/forgestudio`)

---

## 1. Repository, Branch, Tag & Traffic Baseline

| Dimension | Verified Live Observation | Gap / Note |
| --- | --- | --- |
| **Default Branch (`main`)** | Protected via active Ruleset `29212927` (`Protect production main`: `deletion`, `non_fast_forward`, PR required, `2` CI checks, admin bypass) | Healthy; all changes must flow through PRs. |
| **Open PRs** | `3` Dependabot PRs (`#1` `actions/checkout` v4→v7, `#2` `actions/setup-node` v4→v7, `#3` `actions/upload-artifact` v4→v7) | Unmerged maintenance PRs create minor visual clutter. |
| **Stale Branches** | Local: `feature/forgestudio-1.1.0`, `feature/forgestudio-1.2.0`; Remote: `origin/feature/forgestudio-1.1.0`, `1.2.0`, `1.3.0`, `1.3.1`, `chore/seo-geo-gsc`, `chore/bing-verification` | Clean up merged feature branches after archive verification. |
| **GitHub Engagement** | `stargazerCount: 1`, `forkCount: 0`, `watchers: 0`, `issues: 0` (`hasDiscussionsEnabled: false`, `usesCustomOpenGraphImage: false`) | Repository went public Dec 10–11, 2026; trailing 14-day traffic API reports `0` views / `0` clones. |
| **Repo Topics** | `image-editor`, `local-first`, `mit-license`, `privacy`, `react`, `typescript`, `video-editor`, `watermark-remover`, `webcodecs` | Missing high-intent discovery tags (`chrome-extension`, `pwa`, `web-audio`, `media-automation`). |

---

## 2. Production Consistency & Build / Test Gates

- **Live Production Alignment (`bcc8d78` ↔ `https://studio.forgegrowai.com`):** Confirmed identical. Live checks return `HTTP 200` on `/`, `/robots.txt`, `/sitemap.xml`, `/llms.txt`, `/sw.js` (`forgestudio-shell-1.3.1`), `/manifest.webmanifest` (`#14281D`, standalone, `192/512` `any`+`maskable` icons), and `/THIRD_PARTY_NOTICES.txt` (`FORGESTUDIO 1.3.1`). Live Playwright checks confirm `SoftwareApplication` + `FAQPage` JSON-LD, `0` console/CSP errors, and `0` external network requests. Search engines (`Google Search Console` and `Bing Webmaster Tools`) both have `https://studio.forgegrowai.com/` verified, `sitemap.xml` submitted, and indexing requested.
- **Verified CI & Test Suite (`QA-REPORT.md` + CI on PR `#8` @ `bcc8d78`):**
  - `npm audit --audit-level=high`: `0` vulnerabilities (`zod@4.6.7`, `jitless: true`).
  - `npm run typecheck`: `0` errors; `npm run lint`: `0` errors / `0` warnings.
  - `npm run contrast`: `74/74` WCAG 2.2 AA contrast pairs pass (Light + Dark).
  - `npm run test:size`: `7/7` unmodified budgets pass (`app core: 380.4 KB / 400 KB`, `total assets: 1498.9 KB / 1500 KB` — **only `1.1 KB` total asset headroom** remaining).
  - `npm run test:unit`: `186/186` passed (`19` files).
  - `npm run test:package`: `7/7` passed (`ForgeStudio-1.3.1-Source.zip` verified via `unzip -t` + Python `zipfile.testzip()`).
  - `npm run test:e2e`: `108/108` passed in CI on Chromium & Firefox (`4m30s` on PR `#8`, including real WebCodecs MP4 export, `webglcontextlost -> Canvas2D`, live Chromium `--load-extension`, mobile PWA, and SEO JSON-LD checks).
  - `npm run build:extension`: builds unpacked `dist-extension/` (`0 KB` in web `dist/`) and `ForgeStudio-Chrome-Extension-1.3.1.zip` (`23.6 KB`).

---

## 3. Verified Capabilities vs. Planned Capabilities

| Capability | Actual Implementation Status (Verified in Code) | Marketing / Docs Accuracy |
| --- | --- | --- |
| **Watermark Studio (Images & Videos)** | **Verified:** Optical star-mask reverse alpha-blending (`src/engine/watermark/star-alpha.ts`), `Balanced`/`Optical`/`Textured`/`Smooth` finishes, `4× Corner Loupe`, `SyncedVideoComparePlayer`, manual `Diffusion`/`Patch match`, ownership gate + SynthID/C2PA notice. | **Updated in this branch (`README.md`)** from `v1.1.0` copy; `docs/media/` visuals still need `v1.3.1` screenshot refresh. |
| **Video Studio & Broadcast Audio DSP** | **Verified:** Timeline v2 (`clips`, `audioClips`, overlays, captions), Spring Zoom keyframes (`evaluateSpringZoomAt`), two-pass ITU-R BS.1770-4 loudness (`-14`/`-16`/`-23` LUFS) + 4× oversampled `-1.0 dBTP` limiter (`src/engine/audio/dsp.ts`), RMS silence trim, Pre-Export Quality Gate (`quality-gate.ts`), `WebGL2 -> Canvas2D` `SceneCompositor` (`backend.ts`), WebCodecs export (`Chromium`/`Firefox`; Safari lacks WebCodecs). | **Updated in this branch (`README.md`)** alongside `CHANGELOG.md`. **Important limitation:** AAC unavailable in Chrome/FF WebCodecs (MP4 muxes Opus audio, disclosed in UI). |
| **Image Studio & GIF Maker** | **Verified:** EXIF orientation, crop/rotate/adjustments, layers (text/shape/arrow/blur/mosaic), `gif.worker.ts` encoding up to `900` frames / `1280px` / `60s`. | **Verified**, except empty states lack **1-click sample media**. |
| **Workflow Automation (`.fstemplate.json`, `.fsrecipe.json`)** | **Partially live by design:** Schema validator + 4 built-in templates (`TemplateGallery.tsx`) + `Visual-to-Code` compiler (`visual-to-code.ts`) + `CommandPalette` (`Ctrl+K`) + `RecipeRunnerPanel.tsx` work for **image & watermark steps only**. `video.*` and `gif.create` fail cleanly in batch mode with guidance to use Video Studio / GIF Maker. | Honest inside UI banner & `QA-REPORT.md`, but claiming `"The Open Creative Automation Engine"` broadly risks mismatching users expecting headless batch video automation today (`v1.4` scope). |
| **CLI / SDK & WebGPU** | **Planned (`v1.4` roadmap):** Interface placeholders (`WebGPU` capability probe) exist; **no CLI binary, npm SDK, or WGSL WebGPU render loop ships in `v1.3.1`**. | Properly fenced in `CHANGELOG.md` (`v1.3.0` scope note); must NOT be marketed as shipped. |
| **Chrome MV3 Extension (`extensions/chrome/`)** | **Verified locally & in Chromium E2E:** Works unpacked via `--load-extension`, shares `star-alpha.ts`, 0 external fetches. | **Not CWS-ready yet:** `"128"` icon points to `192×192` file (`favicon-192.png`), missing `16`/`48` icons, declares unused `activeTab` permission, accepts `image/svg+xml` in `file.type.startsWith('image/')`, and lacks a hosted Privacy Policy URL (`/privacy`). |

---

## 4. Incomplete, Stale, or Misleading Claims Discovered (at `bcc8d78` Baseline)

1. **Contradictory Service Worker Docs (`AGENTS.md`; fixed in `README.md` & `CONTRIBUTING.md` on this branch):** At `bcc8d78`, `README.md`, `CONTRIBUTING.md`, and `AGENTS.md` still stated *"no service worker exists"*, contradicting `v1.3.1`'s [public/sw.js](../../../public/sw.js). `README.md` and `CONTRIBUTING.md` are synchronized in this PR; `AGENTS.md` remains to be updated once approved.
2. **Stale Visual Assets & QA Doc Drift (`docs/media/*.png`, `QA-REPORT.md`):** `README.md` text was refreshed on `chore/growth-30day-sprint` (`74/74` contrast pairs, `1.3.1` extension, `star-alpha.ts`, `.fsrecipe.json`, accurate module limits & formats), while `docs/media/` screenshots remain `v1.1.0` Midnight Graphite captures (`B1`) and `QA-REPORT.md` still shows pre-PR#7 `106/106` E2E count (now `108/108`).
3. **Unused Chrome Extension `activeTab` Permission & Icon Mismatch:** `extensions/chrome/manifest.json` maps `"128"` to `icons/favicon-192.png` (`192×192`) and requests `activeTab` even though `background.ts` only stores `{ pageTitle }` into `pendingContextHint` and `popup.ts` never reads `pageTitle`.
4. **No Privacy Policy Route for Chrome Web Store (`https://studio.forgegrowai.com/privacy`):** Required field in Chrome Developer Dashboard whenever `storage` or `activeTab` is declared.
5. **Tight Bundle Budget (`1.1 KB` Headroom):** `total assets` at `1498.9 KB / 1500 KB` leaves almost zero room for UI onboarding additions (e.g., interactive sample-media buttons or telemetry) until `ImageStudio`, `WatermarkStudio`, and `GifMaker` are lazy-split like `VideoStudio`.

---

## 5. Five Highest-Impact Adoption & Revenue Opportunities (Ranked by Evidence)

1. **P0 — Fix Chrome Web Store Submission Blockers & Ship Extension Listing (`CHROME-WEB-STORE-READINESS.md`):** Fastest zero-CAC organic search channel (`"gemini watermark remover extension"`). Currently blocked by icon `128×128`, missing `/privacy` route, `activeTab` cleanup, and PNG header preflight parity.
2. **P0 — Add 1-Click Sample Media Onboarding & Lazy-Split Studios (`CURRENT-STATE-AUDIT` / Retention):** A first-time visitor arriving from Show HN / Google Search without a Gemini image or test clip handy stalls at the empty dropzone. Providing 1-click synthetic sample assets (generated locally in Canvas/WebAudio or bundled tiny asset within lazy-split chunks) cuts time-to-first-export from minutes to **<10 seconds**.
3. **P0 — Overhaul `README.md` + GitHub Social Proof (`GITHUB-CONVERSION-PLAN.md`):** Rewrite the README hero around the real 30-second hook (*zero-upload visible Gemini/Veo mark remover + browser video/image/GIF studio + `.fsrecipe.json` automation*), replace `v1.1.0` screenshots with `v1.3.1` Deep Forest screenshots + 4× Corner Loupe comparison, enable GitHub Discussions, attach custom `social-preview.png`, and file 5 curated `good first issue` tickets.
4. **P1 — Execute Targeted Agency/Creator Discovery & Zero-Cost Launch Wave (`CUSTOMER-VALIDATION.md` + `LAUNCH-CONTENT-KIT.md`):** Interview 10–15 freelance video editors / social media micro-agencies to validate whether pain concentrates around *repurposing AI/client assets + batch social aspect framing + audio loudness*, then deploy platform-native launches (Show HN, r/SideProject, r/OpenSource, Product Hunt, LinkedIn, X) sequentially over 14 days.
5. **P1 — Validate Smallest Commercially Viable Paid Experiment (`MONETIZATION-STRATEGY.md`):** **ForgeStudio Agency Recipe & Brand Pack + Priority Setup Concierge** (`$49` one-time pack or `$199` agency sprint hypothesis) — `0` cloud GPU costs, `>90%` gross margin, zero billing backend required until 3–5 agencies confirm willingness to pay.
