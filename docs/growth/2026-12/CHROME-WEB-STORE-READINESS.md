# Chrome Web Store Readiness Audit (`CHROME-WEB-STORE-READINESS.md`)

**Extension:** `ForgeStudio Companion` (`extensions/chrome/`, Manifest V3)  
**Target Package:** `ForgeStudio-Chrome-Extension-<version>.zip` (currently `23.6 KB`, built via `npm run build:extension`)  
**Audit Method:** Direct code & manifest inspection (`extensions/chrome/manifest.json`, `background.ts`, `popup.ts`, `popup.html`, `popup.css`, `scripts/build-extension.js`, `tests/unit/m5-extension.test.ts`, `tests/e2e/m5-extension.spec.ts`)  
**Submission Readiness Verdict:** **`NOT READY — 4 P0/P1 BLOCKER FIXES REQUIRED BEFORE CWS SUBMISSION`**

---

## 1. Technical, Privacy & Policy Audit

| Check | Status | Actual Evidence in `extensions/chrome/` | Required Action |
| --- | :---: | --- | --- |
| **Manifest Version** | **PASS** | `manifest_version: 3`, ES module `service_worker: "background.js"`, zero remote hosted code | Ready. |
| **Strict Extension CSP** | **PASS** | `"extension_pages": "script-src 'self'; object-src 'self';"` + `0` `eval()` / `new Function` / remote `fetch()` verified by `m5-extension.test.ts` | Ready. |
| **Network Requests** | **PASS** | `0` external network requests in `background.ts` or `popup.ts` (only `https://studio.forgegrowai.com/` in explicit user-clicked context menu `chrome.tabs.create`) | Ready. |
| **Icons (`manifest.json:10-21`)** | **FAIL (P0)** | Maps `"128": "icons/favicon-192.png"` (`192×192` file!) and omits `"16"` and `"48"`. Chrome Web Store **requires** a crisp `128×128` PNG asset for Store listing and flags mismatched dimensions | Generate true `16×16`, `32×32`, `48×48`, `128×128` PNG icons in `scripts/generate-icons.js` & `scripts/build-extension.js` and update `manifest.json`. |
| **Permissions Minimization (`manifest.json:6`)** | **WARN (P1)** | Declares `["activeTab", "contextMenus", "downloads", "storage"]`. Code inspection (`background.ts:43-50`, `popup.ts:79-81`) shows `tab?.title` is saved to `pendingContextHint`, but `popup.ts` **never reads `pageTitle`** and never injects scripts into the active tab! | **Remove `activeTab`** (leaving `["contextMenus", "downloads", "storage"]`) OR remove `tab?.title` storage so permissions are 100% strictly necessary under CWS Single Purpose & Limited Use policies. |
| **Public Privacy Policy URL** | **FAIL (P0)** | CWS **mandates** a valid public Privacy Policy URL in the Privacy tab whenever `storage` is requested. Currently `https://studio.forgegrowai.com/privacy` falls back to `/` SPA without dedicated privacy policy page | Host a static `public/privacy.html` (excluded in `vercel.json`) or `/privacy.txt` + `PRIVACY.md` at `https://studio.forgegrowai.com/privacy.html` before submission. |
| **Malformed / Adversarial File Guards (`popup.ts:139-168`)** | **WARN (P1)** | Uses `!file.type.startsWith('image/')` (allows `image/svg+xml`!) and checks `40 MP / 8192px` **after** `createImageBitmap(file)` — vulnerable to compressed PNG header decompression bombs freezing Chrome popup RAM before rejection (compare web app's `readImageHeader()`, `parseImageHeader()`, and `hasSvgHeader()` in `src/engine/media/image-preflight.ts`!) | Enforce explicit MIME allowlist (`image/png`, `image/jpeg`, `image/webp`) + header preflight dimension & SVG check (`readImageHeader`/`hasSvgHeader`) BEFORE `createImageBitmap()`. Also clamp `Convert & Resize` if `canvas.toBlob` fails cleanly. |
| **Memory & Resource Cleanup (`popup.ts:158-230`)** | **WARN (P2)** | `bmp.close()` is called cleanly, `URL.revokeObjectURL` after `5000ms`, `previewCanvas` works cleanly, **but** `originalImg` / `cleanedImg` buffers aren't explicitly released on Reset / close | Add a `"New image"` reset button clearing `originalImg = null; cleanedImg = null; detectedMask = null`. |
| **Context Menu UX Fallback (`background.ts:50`)** | **WARN (P2)** | `chrome.action?.openPopup?.()` requires Chrome 127+ with gesture; `.catch(() => undefined)` fails silently on unsupported Chromium builds | Fall back cleanly via badge indicator (`chrome.action.setBadgeText({ text: '1' })`) cleared on popup open so user sees visual feedback. |

---

## 2. Chrome Web Store Listing Package (Ready Upon P0/P1 Fixes)

- **Store Name (≤75 chars):** `ForgeStudio Companion — Local Watermark Cleaner & Image Optimizer` (`65 chars`)
- **Short Description (≤132 chars):** `Clean visible Gemini corner marks & convert/resize PNG, JPEG, WebP 100% offline in Chrome. Zero uploads, zero tracking, MIT source.` (`132 chars`)
- **Category:** `Tools` (or `Productivity` / `Photos`) · **Language:** `English`
- **Detailed Description (Factual, Policy-Safe):**
  > **ForgeStudio Companion** brings ForgeStudio's clean-room, MIT open-source media tools into a fast 24 KB Chrome toolbar popup — **with zero server uploads and zero network requests**.
  >
  > **1. Visible Corner Mark Cleanup (Offline)**
  > - Automatic corner-sparkle detection using optical reverse alpha-blending (`star-alpha.ts`) that preserves surrounding textures and underlying text.
  > - Choose between **Balanced** (rim-ringing polish), **Optical** (maximum text sharpness), **Textured**, and **Smooth** finishes.
  > - Live **Cleaned / Original / Split** comparison before saving lossless PNG or WebP.
  > - Intended strictly for authorized cleanup of **visible** corner marks on media you own. Visible pixel cleanup never removes invisible SynthID or C2PA provenance signals.
  >
  > **2. Local Convert & Resize**
  > - Instant offline conversion between **WebP, PNG, and JPEG** with max-width resize presets (`1920px`, `1280px`, `800px`) and quality/file-size readout.
  >
  > **3. Privacy & Verifiable Zero Egress**
  > - Every operation executes inside your browser popup (`script-src 'self'; object-src 'self'`).
  > - Zero `<all_urls>` host permissions, zero background page scraping, zero accounts, and zero analytics.
  > - Full MIT source code & full video/GIF/automation studios available at `https://studio.forgegrowai.com` and `https://github.com/agrahri1997/ForgeStudio`.

- **Single Purpose Statement:**  
  *"Provide offline browser-local image visible-watermark cleanup and local PNG/JPEG/WebP format conversion/resizing from a user-initiated popup."*

- **Permission Justifications (After Removing `activeTab`):**
  - `contextMenus`: Adds two user-triggered right-click options (*"Clean visible mark locally in ForgeStudio Extension"* and *"Open in ForgeStudio"*). Never scrapes page DOM or fetches image URLs remotely.
  - `downloads`: Saves the locally processed PNG/WebP/JPEG blob to the user's Downloads folder when they click Download.
  - `storage`: Persists the user's selected light/dark popup theme preference and dismissible clipboard paste hint locally via `chrome.storage.local` — never synced externally or shared.
  - *(Note: If `activeTab` is removed before submission, you avoid needing an `activeTab` privacy review justification entirely.)*

- **Data Usage Certification (CWS Privacy Tab):**
  - Declare **No user data collected / transmitted off-device**.
  - Certify compliance with Limited Use policy (`0` analytics, `0` telemetry, `0` ads, `0` remote servers).
  - Privacy Policy URL: `https://studio.forgegrowai.com/privacy.html` (must return `HTTP 200` prior to submit).

---

## 3. Store Graphic & Screenshot Checklist (Must Be Generated Before Submit)

| Required Asset | Chrome Web Store Spec | Current Status | Notes |
| --- | --- | :---: | --- |
| **Extension Icon** | `128 × 128` PNG (transparent margin clean) | **Missing** (currently `192×192` under `"128"`) | Generate `public/icons/ext-128.png`, `48`, `32`, `16`. |
| **Screenshots (1–5)** | Exact **`1280 × 800`** or **`640 × 400`** PNG (24-bit, **NO alpha channel**) or JPEG | **Missing** (`artifacts/1.3.0/qa/ext-light.png` is raw popup viewport size, not `1280×800`) | Render 4 clean `1280×800` opaque 24-bit PNG feature cards framing the actual popup (`1`: Auto-Detect + Split Compare in Light mode; `2`: Obsidian Espresso Dark mode + `4` Finish presets; `3`: Convert & Resize KB savings; `4`: Zero-Egress privacy + `Open Web` Video/Image workflow). |
| **Small Promo Tile** | **`440 × 280`** PNG (no alpha) or JPEG | **Missing** | Needed for Store placement; generate alongside screenshots. |
| **Marquee Tile (Optional)** | `1400 × 560` PNG (no alpha) | Optional | Generate for featured eligibility once store live. |

**Do NOT submit to Chrome Web Store until:** (1) `manifest.json` icons & unused `activeTab` fix ships, (2) pre-decode PNG bomb + strict MIME guard added to `popup.ts`, (3) `privacy.html` live at `https://studio.forgegrowai.com/privacy.html`, (4) `1280×800` opaque PNGs generated, and (5) Founder gives explicit approval + pays `$5` CWS developer registration fee (if not already registered).
