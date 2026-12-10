# ForgeStudio v1.1.0 — Independent Release Review

**Reviewer Role:** Independent Reviewer (Read-Only on source/tests/config)  
**Repository:** `c:\Product\ForgeVedio editor\ForgeStudio-1.0.1-Source`  
**Reviewed Ref:** `feature/forgestudio-1.1.0` @ `790ee29` (initial review @ `24cdb28`, delta addendum `24cdb28..790ee29`; `main` / `v1.0.1` baseline)  
**Review Date:** 2026-12-10  

---

## Verdict: `PASS WITH EXPLICIT LIMITATIONS`

No **P0** or **P1** defects were found across git diff inspection, core engine integrity, security/CSP posture, automated unit/packaging/E2E gates, or independent 6-viewport Light/Dark Playwright runtime and export verification. The verdict carries explicit operational and browser-matrix limitations documented below (Vercel Preview Deployment SSO Protection on unauthenticated direct URLs, macOS/iOS Apple Safari untested on `v1.1.0`, and WebCodecs Opus-in-MP4 browser codec limits).

---

## 1. Evidence Classification (Verified vs. Reported vs. Limited)

### A. Verified Directly by Reviewer (This Session)

#### 1.1 Git State, Diff & Core Engine Integrity (`main..24cdb28`)
- **Working tree before review:** Clean (`git status -s` returned empty).
- **Commits above `main` (`v1.0.1`):**
  - `7b016dc` `feat(v1.1.0): upgrade studio navigation, responsive layouts, Watermark Studio, Showcase Hub, and CI`
  - `24cdb28` `test(e2e): align hub workflow card count assertion with 6-card 3x2 grid`
- **Diff scope:** 32 files changed (`1586 insertions(+)`, `792 deletions(-)`).
- **Core `v1.0.1` engines & security configs verified UNCHANGED (`git diff main..HEAD` empty):**
  - `src/engine/zip/` (`hardened.ts`)
  - `src/engine/storage/` (`db.ts`)
  - `src/engine/video/` (`output.ts`, `verify.ts`, `video-frame.ts`)
  - `src/engine/image/`, `src/engine/gif/`, `src/engine/capabilities/`
  - `vercel.json`, `index.html`
- **Engine changes inspected (`src/engine/`):**
  - `src/engine/projects/schema.ts`: added `'bottom-left'` to `watermarkRegionSchema.preset` enum (`['gemini-image', 'gemini-video', 'bottom-left', 'manual']`).
  - `src/engine/watermark/regions.ts`: moved `gemini-image` (`Gemini image mark (bottom-right)`) to `{ x: 0.89, y: 0.87, w: 0.09, h: 0.09 }` and added `bottom-left` preset at `{ x: 0.02, y: 0.87, w: 0.09, h: 0.09 }`.
  - `src/engine/watermark/inpaint-core.ts`: fixed `patchPass()` to score a 2px outer context halo (`weight = 4`) plus diffused interior guide (`weight = 1`) against unmasked candidate pixels instead of skipping masked target coordinates.
- **Dependencies, Packaging & Local-First Privacy:**
  - `package.json` & `package-lock.json`: only `version` updated (`1.0.1` -> `1.1.0`); zero dependencies added or upgraded.
  - `.gitignore` and `scripts/package-source.js` (`EXCLUDE_DIRS`) both exclude `artifacts`, `node_modules`, `dist`, `.git`, `.vercel`, `.env`, `.env.local`, `tests/fixtures/`.
  - `rg` across `src/`: zero `fetch()`, `XMLHttpRequest`, `WebSocket`, or `navigator.sendBeacon` calls. All `target="_blank"` anchors use `rel="noopener noreferrer"` and point strictly to `https://www.forgegrowai.com/` (`src/app/App.tsx`, `src/design-system/components.tsx`), `https://github.com/agrahri1997/ForgeStudio` (`src/features/project-hub/ProjectHub.tsx`), or local `/THIRD_PARTY_NOTICES.txt` (`src/features/settings/SettingsView.tsx`, `src/features/project-hub/ProjectHub.tsx`).
  - `src/design-system/main.css`: custom `.btn`, `.badge`, and component classes wrapped inside `@layer components { ... }` so Tailwind utility responsiveness (`hidden lg:inline-flex`, etc.) takes proper cascade precedence.
  - `.github/workflows/ci.yml`: added `python3-pil` alongside `ffmpeg` in both CI jobs so E2E pixel verification runs cleanly on Ubuntu runners.

#### 1.2 Automated Build, Security, Unit, Packaging & E2E Gates (All Executed Directly)

| Gate | Command | Observed Result |
| --- | --- | --- |
| Dependency vulnerabilities | `npm audit --audit-level=high` | **PASS** — `0` vulnerabilities |
| TypeScript strict check | `npm run typecheck` | **PASS** — `0` errors (`tsc -b --pretty`) |
| ESLint | `npm run lint` | **PASS** — `0` errors, `0` warnings |
| WCAG 2.2 AA contrast | `npm run contrast` | **PASS** — **62 / 62** pairs passed (light + dark) |
| Production build & size budgets | `npm run test:size` | **PASS** — **7 / 7** raw byte budgets (`app core`: `276.0 / 400 KB`, `vendor-react`: `205.3 / 350 KB`, `vendor-ui`: `112.0 / 250 KB`, `vendor-media`: `508.0 / 800 KB`, `vendor-misc`: `142.8 / 200 KB`, `workers`: `16.4 / 40 KB`, `total assets`: `1258.8 / 1500 KB`) |
| Unit tests | `npm run test:unit` | **PASS** — **12 / 12** files, **155 / 155** tests passed, `0` skipped |
| Source archive packaging | `npm run test:package` | **PASS** — **7 / 7** tests passed (`tests/unit/package-source.test.ts`), `0` skipped |
| Full E2E suite (Chromium + Firefox) | `npm run test:e2e` | **PASS** — **86 / 86** passed (**43** Chromium + **43** Firefox), `0` skipped (`7.0m`) |

#### 1.3 Live Vercel Production & Preview Isolation Checks
- **Production (`https://forgestudio-six.vercel.app/THIRD_PARTY_NOTICES.txt`):** Direct unauthenticated `curl.exe` returned `HTTP/1.1 200 OK` serving `FORGESTUDIO 1.0.1 — THIRD-PARTY OPEN-SOURCE NOTICES` — confirming production remains untouched at `v1.0.1`.
- **Preview via authenticated CLI (`npx vercel curl ... --deployment https://forgestudio-git-feature-forgestudio-110-agrahri1997s-projects.vercel.app`):**
  - `/` returned `HTTP/1.1 200 OK` (`Content-Type: text/html; charset=utf-8`), `X-Robots-Tag: noindex`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()`, `Strict-Transport-Security: max-age=63072000; includeSubDomains`, and strict CSP (`default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self' blob: data:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`).
  - `/THIRD_PARTY_NOTICES.txt` returned `HTTP/1.1 200 OK` serving `FORGESTUDIO 1.1.0 — THIRD-PARTY OPEN-SOURCE NOTICES`.
  - `/studio/watermark` returned `HTTP/1.1 200 OK` serving the SPA shell (`index.html`, `1707` bytes) with identical strict CSP and security headers.
- **Unauthenticated direct access to Preview URL:** Direct `curl.exe -I` without a Vercel session returned `HTTP/1.1 302 Found` redirecting to `https://vercel.com/sso-api?...` (Vercel Preview Deployment SSO Protection active).

#### 1.4 Independent Playwright Verification Against Production Preview Build (`localhost:4174`)
Executed via an out-of-repo temporary Playwright Chromium script (`$env:TEMP`, deleted after run) against `vite preview --port 4174 --strictPort` (`deviceScaleFactor: 1`):
- **6 Viewports × 2 Themes (`1440×900`, `1366×768`, `1280×720`, `768×1024`, `390×844`, `360×800` in Light & Dark across Hub, Video Studio, and Watermark Studio):**
  - `overflowX: 0`, `overflowY: 0` across all 36 viewport/theme/screen checks.
  - `headerHeight: 48` across all 36 checks (including `360×800` and `768×1024`).
  - `disabledRail: 0` on both desktop left rail (`>=768px`) and mobile bottom navigation (`<768px`), ordered `["Home", "Watermark", "Video", "Image", "GIF"]`.
- **Rail Navigation IDB Hygiene:** Navigating `Home -> Watermark -> Video -> Image -> GIF -> Home` left **`0` phantom projects** in IndexedDB (`forgestudio` -> `projects` count = `0`).
- **Empty Studios & Mobile Timeline Geometry:**
  - Image Studio empty stage visible (`"Create something with your image"`); `Brightness` slider disabled (`data-disabled=""`).
  - GIF Maker empty stage visible (`"Create an animated GIF"`).
  - Mobile `360×800` Video Studio: timeline hint `"Import a video to start the timeline"` right edge = `288px <= 360px` (unclipped); `0s` ruler tick left = `22px` vs playhead dot right = `20px` (clear of playhead handle).
- **Loaded Video Studio Viewport Fit (`clip-landscape.mp4`):**
  - `1366×768` (`vh=768`): `previewBottom: 601`, `transportBottom: 658`, `clipTrackBottom: 753` (`<= 768`), `overflowX: 0`, `overflowY: 0`.
  - `1280×720` (`vh=720`): `previewBottom: 553`, `transportBottom: 610`, `clipTrackBottom: 705` (`<= 720`), `overflowX: 0`, `overflowY: 0`.
- **Watermark Studio (`watermarked-800x600.png`):**
  - `Images` / `Videos` toggle visible.
  - `Gemini image mark` preset set `Region X` slider `aria-valuenow="0.89"` (bottom-right).
  - Interactive `Split` comparison divider dragged from `50` -> `62`.
  - Authorization gate + cleanup export produced `watermarked-800x600-cleaned.png` (`13,964` bytes, PNG magic `89504e47`) with `<ForgeSocialCallout />` visible.
- **Verified Real Exports & `<ForgeSocialCallout />` Across Studios:**
  - Image Studio PNG: `Untitled image project.png` (`18,395` bytes, PNG magic `89504e47`), `<ForgeSocialCallout />` visible.
  - GIF Maker multi-frame GIF89a: `Untitled GIF project.gif` (`40,684` bytes, header `GIF89a`), `<ForgeSocialCallout />` visible.
  - Video Studio WebCodecs MP4: `Video Studio-1280x720.mp4` (`117,307` bytes, `ftyp` box verified), `<ForgeSocialCallout />` visible.
- **Runtime Health & Local-First Privacy During Full Independent Session:**
  - `consoleErrors`: `0`
  - `pageErrors`: `0`
  - `failedRequests`: `0`
  - `externalRequests`: `0`

---

### B. Reported in Repository Docs (Not Re-Executed Separately)
- `docs/release/1.1.0/SCREENSHOT-FORENSICS.md` reports `45` visual screenshot captures comparing `v1.0.1` baseline vs `v1.1.0` (`artifacts/1.1.0/visual/`); `artifacts/` is gitignored as expected. All key DOM geometry assertions (`1366×768` & `1280×720` video reachability, `360×800` 48px header & timeline spacing, `disRail=0`) were independently re-verified by this review.
- `docs/review/FEATURE_VERIFICATION_MATRIX.md` notes `WebKit 27.2` smoke verification on `v1.0.1` (`Hub`, `Settings`, `Image Studio`, `GIF Maker`).

---

### C. Explicit Limitations & Uncovered Scope
1. **Vercel Preview Deployment Authentication Gate:** Direct unauthenticated requests (or unauthenticated headless browsers) to `https://forgestudio-git-feature-forgestudio-110-agrahri1997s-projects.vercel.app` hit Vercel Preview SSO Protection (`302` to `vercel.com/sso-api`). Full interactive browser rendering was verified against the identical local production build (`vite preview`), while the live Vercel Preview deployment was verified via authenticated `npx vercel curl` (`200 OK`, CSP, `FORGESTUDIO 1.1.0` notices, SPA routing).
2. **macOS / iOS Apple Safari (`WebKit`):** Not interactively tested on `v1.1.0` in this Windows 11 review environment. WebCodecs video export remains cleanly capability-gated (`WebCodecs=false` on browsers lacking WebCodecs).
3. **MP4 Audio Codec:** Chromium and Firefox WebCodecs do not expose AAC encoding; MP4 exports mux Opus audio and disclose this explicitly in `VideoExportDialog` prior to export.
4. **Watermark Provenance Scope:** Watermark Studio performs deterministic classical pixel reconstruction on visible marks only and cannot remove invisible provenance signals (SynthID, C2PA), which the UI explicitly states.

---

## 2. Findings Summary

- **P0 (Release Blockers):** None.
- **P1 (Major Functional / Security / Regression):** None.
- **P2 (Moderate):** None.
- **P3 (Minor Observations / Non-Blocking):**
  1. **Vite chunk-size advisory on `vendor-media`:** `vite build` emits a `> 500 kB` informational rollup warning for `dist/assets/vendor-media-*.js` (`520.22 kB` minified / `508.0 KB` raw KiB). This is strictly due to `mediabunny` and remains well inside the project's `800 KB` `vendor-media` budget (`npm run test:size` passes).
  2. **Disabled slider visual cue in empty Image Studio:** In `src/design-system/components.tsx`, `Slider` forwards `disabled` to `SliderPrimitive.Root` (setting `data-disabled=""` and blocking interaction, paired with the inspector notice `"Import an image to enable adjustments, crop, and annotation layers."`), though `SliderPrimitive.Root`/`Thumb` do not apply a `data-[disabled]:opacity-50` visual dim style.
  3. **Production URL remains `v1.0.1` until merge:** Confirmed intentional — `main` / production (`forgestudio-six.vercel.app`) serves `1.0.1` until `feature/forgestudio-1.1.0` is merged and promoted.

---

## 3. Final Delta Addendum (`24cdb28..790ee29`)

**Delta Commit Reviewed:** `790ee29` (`feat(1.1.0): Midnight Graphite theme, brand identity, VID-PREVIEW-01 fix, flagship README & media pack`)  
**Delta Scope:** 33 files changed (`470 insertions(+)`, `116 deletions(-)`).  
**Final Recommendation:** **`PASS WITH EXPLICIT LIMITATIONS`** (no P0/P1/P2 findings introduced in `790ee29`; P3 #2 from Section 2 resolved in `components.tsx`).

### 3.1 Delta Code, Brand & Privacy Inspection
- **Midnight Graphite `.dark` Palette & Light Theme Preservation (`src/design-system/main.css`):**
  - Replaced green-tinted dark tokens with Midnight Graphite charcoal surfaces (`--background: #111318`, `--surface: #1f232c`, `--surface-muted: #181b22`, `--surface-hover: #2a303c`), ivory text (`--foreground: #f1f0ec`), champagne primary (`--primary: #d5b58c`), and copper accent (`--accent: #e47c55`). Light theme `:root` tokens preserved unchanged.
  - Added `.dark` depth/elevation rules (`.panel`, `button.panel:hover`, `.panel[data-selected="true"]`, `.rail-btn[data-active="true"]`, `.input`, `.btn-primary`).
- **Disabled Slider Visual State (`src/design-system/components.tsx`):**
  - Updated `SliderPrimitive.Root` with `data-[disabled]:cursor-not-allowed data-[disabled]:opacity-45`; verified compiled CSS emits `.data-\[disabled\]\:cursor-not-allowed[data-disabled]{cursor:not-allowed}.data-\[disabled\]\:opacity-45[data-disabled]{opacity:.45}` (resolving P3 #2 from initial review).
- **Brand Identity & Metadata (`src/app/App.tsx`, `public/icons/*`, `public/manifest.webmanifest`, `scripts/generate-icons.js`, `index.html`):**
  - Replaced `<Clapperboard>` header icon with `<picture>` serving `/icons/brand-mark-64.webp` with `/icons/brand-mark-64.png` fallback (`width={24} height={24}`).
  - Added `public/icons/social-preview.png`, `brand-mark-64.{png,webp}`, updated `favicon-32.png`, `favicon-192.png`, `apple-touch-180.png`, removed `favicon.svg`, and updated `manifest.webmanifest` (`theme_color: "#181B22"` + 64×64 icon).
  - Updated `index.html` with `<link rel="canonical" href="https://studio.forgegrowai.com/" />`, light/dark `theme-color` meta tags, and OpenGraph / Twitter Card tags pointing to `https://studio.forgegrowai.com/icons/social-preview.png`.
  - Guarded `scripts/generate-icons.js` behind `--force-procedural` so checked-in custom brand assets are not overwritten accidentally.
- **`VID-PREVIEW-01` Live Video Preview Fix (`src/engine/video/video-frame.ts`, `src/features/video-editor/VideoStudio.tsx`, `tests/`):**
  - `drawVideoFrame()` now prefers `frame.videoWidth` / `frame.videoHeight` when `HTMLVideoElement` `width`/`height` attributes are `0` (guarding `fw > 0 && fh > 0`), and `getVideoEl()` in `VideoStudio.tsx` assigns `el.width = el.videoWidth; el.height = el.videoHeight` on load.
  - Regression coverage added in `tests/unit/timeline-model.test.ts` (`drawVideoFrame HTMLVideoElement source sizing`) and `tests/e2e/workflows.spec.ts` (asserting non-zero RGB pixel sum on center `16×16` preview canvas region before unmount cleanup).
- **`README.md` & Local Media Pack Verification:**
  - Verified `img.shields.io` badge URLs appear **only** in `README.md` (zero occurrences in `src/` or `dist/`, and zero external `<script>` tags in `dist/`).
  - Verified all 18 local relative asset/doc paths referenced in `README.md` (`docs/assets/forgestudio-lockup-readme.png`, `docs/media/forgestudio-demo.{gif,mp4}`, `docs/media/{home-dark,home-light,watermark-studio,video-studio,image-studio}.png`, `LICENSE`, `SECURITY.md`, `THIRD_PARTY_NOTICES.md`, `public/THIRD_PARTY_NOTICES.txt`, `docs/architecture/SYSTEM-ARCHITECTURE.md`, and `src/engine/*` links) exist on disk.

### 3.2 Delta Verification Gates Executed (`790ee29`)

| Gate / Check | Command / Target | Observed Result |
| --- | --- | --- |
| TypeScript strict check | `npm run typecheck` | **PASS** — `0` errors |
| ESLint | `npm run lint` | **PASS** — `0` errors, `0` warnings |
| WCAG 2.2 AA contrast | `npm run contrast` | **PASS** — **62 / 62** pairs passed (Midnight Graphite dark + light tokens) |
| Production build & size budgets | `npm run test:size` | **PASS** — **7 / 7** raw byte budgets (`app core`: `279.3 / 400 KB`, `vendor-react`: `205.3 / 350 KB`, `vendor-ui`: `112.0 / 250 KB`, `vendor-media`: `508.0 / 800 KB`, `vendor-misc`: `142.8 / 200 KB`, `workers`: `16.4 / 40 KB`, `total assets`: `1260.9 / 1500 KB`) |
| Unit tests | `npm run test:unit` | **PASS** — **12 / 12** files, **156 / 156** tests passed (`0` skipped; includes new `VID-PREVIEW-01` unit test in `timeline-model.test.ts`) |
| Source archive packaging | `npm run test:package` | **PASS** — **7 / 7** tests passed (`0` skipped) |
| Focused Chromium runtime spot-check | `vite preview --port 4175 --strictPort` | **PASS** — Midnight Graphite `.dark` applied (`--background: #111318`, `--surface: #1f232c`, `--primary: #d5b58c`, `body` `rgb(17, 19, 24)`); header brand mark `<picture><img>` loaded `/icons/brand-mark-64.webp` (`naturalWidth: 64`, `naturalHeight: 64`); empty Image Studio slider `[data-disabled]` present with `cursor: not-allowed` and `.data-[disabled]:opacity-45` in CSS; `VideoStudio` live `<video>` preview (`640×360`, `attrWidth: 640`, `attrHeight: 360`) rendered non-black canvas pixels (`16×16` center RGB sum = `33456`); `0` `consoleErrors`, `0` `pageErrors`, `0` `failedRequests`, `0` `externalRequests` |

### 3.3 Updated Limitations
- Full `npm run test:e2e` (`86/86`) was executed and passed on `24cdb28`; for `790ee29`, all unit/build/contrast/package gates were re-run cleanly alongside the focused Chromium runtime spot-check covering Midnight Graphite, brand assets, and `VID-PREVIEW-01`.
- Remaining explicit operational/platform limitations from Section 1.C unchanged (Vercel Preview SSO Protection on unauthenticated direct preview URLs; macOS/iOS Apple Safari untested on `v1.1.0`; Opus-in-MP4 browser WebCodecs audio constraint; `https://studio.forgegrowai.com/` canonical URL target not live-DNS verified in this delta).
