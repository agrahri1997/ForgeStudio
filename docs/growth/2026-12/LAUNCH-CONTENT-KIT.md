# ForgeStudio — Platform-Specific Launch & Distribution Kit (`LAUNCH-CONTENT-KIT.md`)

> **Governance Guardrail:** Nothing in this file may be auto-posted or published without explicit Founder review & approval. Zero fake engagement, zero inflated benchmarks, and zero claims exceeding verified `v1.3.1` capabilities.

---

## 1. Core Launch Narrative Assets

### A. Canonical Launch Announcement
**ForgeStudio (`v1.3.1`) — Free, Zero-Upload Browser Media Studio & MIT Creative Workspace**  
We open-sourced **ForgeStudio** (`https://studio.forgegrowai.com`), a client-side media workspace under the MIT license where image, video, audio, and visible corner watermark workflows run **100% inside your browser** with zero file uploads, zero accounts, and zero third-party network requests.
- **Watermark Studio (Images & Videos):** Optical reverse alpha-blending (`star-alpha.ts`) isolates 4-pointed corner overlays without blurring surrounding textures or text underneath, paired with `Balanced` 2px H.264 rim polish, `Optical`, `Textured`, and `Smooth` finishes, a `4× Corner Loupe`, and synchronized Original vs. Cleaned playback. Intended strictly for visible marks on authorized media; invisible SynthID/C2PA signals are never touched.
- **Video Studio:** Multi-track WebCodecs MP4/WebM editor (`File System Access` disk streaming or `<= 512 MB` memory sink), Spring Zoom keyframes, RMS silence trimming, two-pass ITU-R BS.1770-4 loudness (`-14 / -16 / -23 LUFS`), a 4× oversampled `-1.0 dBTP` true-peak limiter, and a Pre-Export Quality Gate.
- **Image & GIF Studios + `.fsrecipe.json` Workflows:** Non-destructive crop/annotations/blur redaction, off-main-thread GIF encoding, declarative templates/image recipes (`Cmd/Ctrl + K`), installable Mobile PWA, and an isolated 23.6 KB MV3 Chrome Extension.

### B. Technical Founder Story ("Why We Built Zero-Egress WebCodecs Media Tools")
Every creator or engineer trying to trim a 2 GB screen recording, blur an API key on a screenshot, normalize podcast loudness to `-14 LUFS`, or remove a visible corner badge on owned prototypes faces the same trade-off: upload sensitive files to cloud editors (wait on slow Wi-Fi + paywall) or install heavy multi-GB desktop software. Modern browsers now expose WebCodecs, WebGL2, IndexedDB, OfflineAudioContext, Web Workers, and File System Access APIs natively. We built ForgeStudio so every preview and every export share one pure TypeScript compositor (`drawVideoFrame` / `renderImageDoc`), enforced by strict CSP (`default-src 'self'`) and Playwright zero-egress tests.

### C. Product Demo Scripts

#### 15-Second Concept (Social Loops / Reels / X / LinkedIn)
- **0–3s:** Drop an image with text behind a bottom-right corner sparkle into Watermark Studio.
- **3–8s:** Auto-Detect locks the star silhouette in `<1s`; drag the Split bar and toggle **`4× Corner Loupe`** showing crisp unreadable-to-readable backside text vs. zero blur outside the star.
- **8–12s:** Switch to Dark Mode (`#171310` / Deep Forest) or Video Timeline showing `-14 LUFS` normalization + `0 external calls` pill.
- **12–15s:** End card: `studio.forgegrowai.com · 0 Uploads · MIT Open Source`.

#### 60-Second Walkthrough Script (YouTube / Product Hunt / HN Video)
- **0:00–0:10 (Hook):** Open Chrome DevTools → Network tab (`0` requests) on `studio.forgegrowai.com`. State: *"No uploads, no login, MIT open source."*
- **0:10–0:28 (Watermark `star-alpha.ts` Demo):** Import a test clip with a bottom-right sparkle over moving waves/text. Show `Auto Detect`, `4× Corner Loupe`, `Balanced` vs `Optical`, and real-time side-by-side MP4 render. Mention honestly: *"Visible corner marks on owned media only — SynthID/C2PA stay intact."*
- **0:28–0:45 (Video + Audio DSP + Image Redact):** Drop clip into Video Studio, click **Auto-Trim Silence**, pick `-14 LUFS` profile, view `Pre-Export Quality Gate (4/4)`, then switch to Image Studio to redact a screenshot region with Blur.
- **0:45–0:60 (Automation & PWA/Extension):** Press `Ctrl+K`, open Template Gallery / Batch Recipe Runner (`.fsrecipe.json`), show `23.6 KB` Chrome Extension popup & Mobile PWA layout. CTA: GitHub star + test live URL.

---

## 2. Three Concrete Use-Case Demonstrations

1. **SaaS Demo Privacy & Crisp Launch GIF (`Image Studio + GIF Maker`):** Record a 12s feature clip -> extract key frames in GIF Maker -> or annotate screenshot in Image Studio with mosaic redaction over test API keys -> export locally with `0` third-party SaaS image hosting.
2. **Loudness-Normalized Short-Form Reel (`Video Studio + Spring Zoom + BS.1770`):** Drop raw screen capture -> `S` to trim silence -> apply Spring Zoom keyframe -> select `-14 LUFS` Web/Social profile + `-1.0 dBTP` true-peak limiter -> pass Pre-Export Quality Gate -> stream MP4 directly to disk via `showSaveFilePicker`.
3. **Owned Prototype Corner-Mark Cleanup Without Blur (`Watermark Studio + Chrome Extension`):** Clean bottom-right visible sparkle on owned draft images/clips in `<1s` via algebraic reverse alpha-blending (outside-star pixel delta = `0`) and verify text sharpness in `4× Corner Loupe`.

---

## 3. Platform-Tailored Copy (Distinct Tone Per Channel)

| Platform | Angle / Hook | Exact Post Draft Ready for Founder Review |
| --- | --- | --- |
| **Hacker News (`Show HN`)** | Engineering deep-dive: WebCodecs, reverse alpha-blending vs diffusion blur, BS.1770 in TS, strict CSP, zero-egress tests | **Title:** `Show HN: ForgeStudio – Local-first WebCodecs video, audio DSP & watermark studio (MIT)`<br><br>**Comment:** *"Hey HN — I built ForgeStudio (`https://studio.forgegrowai.com`, MIT: `https://github.com/agrahri1997/ForgeStudio`), a browser-only media workspace with zero backend, zero accounts, and strict CSP (`default-src 'self'`) enforced by Playwright network tests. A few interesting engineering bits we had to solve: (1) Reverse alpha-blending (`src/engine/watermark/star-alpha.ts`) + 2px H.264 rim polish vs rectangular inpainting blur for visible corner marks; (2) Two-pass ITU-R BS.1770-4 K-weighted loudness + 4x Lanczos-4 true-peak limiter in pure TypeScript (`src/engine/audio/dsp.ts`); (3) Re-decoding every exported video/image through `verifyOutput()` before offering Download; (4) `zod` configured with `z.config({ jitless: true })` to parse `.fsrecipe.json` workflows cleanly under `script-src 'self'`. Known honest limits: batch recipes currently execute image/watermark steps (`video.*` queued for v1.4), and Chrome/Firefox WebCodecs MP4 exports mux Opus audio rather than AAC. Would love brutal technical feedback."* |
| **Reddit (`r/opensource`, `r/SideProject`)** | MIT utility + anti-upload pain (`0` paywalls, `0` accounts) | Showcase real problem (*tired of $20/mo Pro traps & uploading huge files for quick trims/blur/watermark cleanup*), include `4× Loupe` side-by-side comparison PNG, explicitly disclose MIT license & honest WebCodecs/Opus limits, invite contributors via Good First Issues. |
| **Reddit (`r/VideoEditing`, `r/videography`)** | Loudness `-14/-16/-23 LUFS` + silence trimmer + `0` upload 2 GB local disk-streaming | Focus strictly on *"Need quick `-14 LUFS` true-peak normalization, dead-air trim, or frame-exact GIF without waiting to upload 1 GB?"* — acknowledge Resolve/Premiere remain king for full long-form cuts while positioning ForgeStudio as the fast zero-install browser companion. |
| **Product Hunt** | Crisp visual launch (`60s` demo + 4 showcase cards + Maker First Comment) | Tagline (≤60 chars): `Zero-upload MIT browser video, image, GIF & cleanup studio`. Gallery: Deep Forest Hero, `4× Loupe` before/after, Timeline + BS.1770 DSP, Mobile PWA & Chrome Extension. |
| **LinkedIn (Personal Founder)** | Builder narrative: why privacy-first client compute (`WebCodecs` + `WebGL2`) matters for agencies & developers | Share behind-the-scenes architecture choice (`0` server GPU bill, `0` uploaded NDA footage), embed 15s split-screen video, invite agency editors to test and comment what workflow slows them down most. |
| **LinkedIn (`ForgeGrow AI` Company)** | Product capability spotlight + ecosystem story (`ForgeStudio` free MIT workbench → `ForgeSocial` publishing) | Clear enterprise/agency angle: brand safety, zero client-file uploads, `.fsrecipe.json` repeatability, link `studio.forgegrowai.com` and GitHub MIT repo. |
| **X (Thread — 5 Tweets)** | Concise visual proof | Tweet 1: 15s `4× Loupe` video + *"We built an MIT browser media studio with 0 server uploads..."*; Tweet 2: Reverse alpha-blending math diagram; Tweet 3: ITU-R BS.1770 + WebCodecs video timeline; Tweet 4: `.fsrecipe.json` + 23.6 KB Chrome extension; Tweet 5: Links to live app & GitHub. |
| **YouTube (Video Description)** | Full 60s walkthrough + chapter timestamps | Timestamps (`0:00 Zero-egress check`, `0:10 4x Corner Loupe`, `0:28 BS.1770 Audio & Quality Gate`, `0:45 .fsrecipe & Extension`), MIT repo link, clear browser requirements (`Chromium / Firefox` for WebCodecs MP4). |
| **Developer Communities (Dev.to / Hashnode / Reactiflux)** | Technical post: *"Why We Configured Zod with `jitless: true` and Re-Decode Every Export in a WebCodecs App"* | Deep technical article driving credible developer GitHub stars without sales fluff. |

---

## 4. 14-Day Distribution Calendar (Sequential, Measured — Starts AFTER Stage B Fixes Land)

- **Day 1:** Merge Stage B onboarding/README/CWS-prep fixes; deploy; test 60s demo recording live against `studio.forgegrowai.com`.
- **Day 2:** Open GitHub Discussions + 5 Good First Issues; verify `social-preview.png` renders on Twitter/LinkedIn Card Validators.
- **Day 3:** Publish technical deep-dive post on Dev.to/Hashnode + X technical thread (`5` tweets).
- **Day 4:** Submit **Show HN** (08:30–10:30 AM US Eastern weekday; Founder actively answers technical comments for 6+ hours).
- **Day 5:** Publish Personal LinkedIn Builder Story + ForgeGrow AI Company announcement; send first 10 personalized agency interview outreach notes.
- **Day 6:** Post honest showcase on `r/opensource` & `r/selfhosted` / `r/SideProject` (only where project launches fit subreddit rules).
- **Day 7:** Collect first-week friction logs; ship quick bugfix release if HN/Reddit users uncover browser/codec edge cases.
- **Day 8–9:** Submit `ForgeStudio Companion` to Chrome Web Store (pending Founder fee/approval) & publish YouTube 60s walkthrough.
- **Day 10:** Product Hunt launch (with recorded 60s demo + Chrome extension link once approved or direct PWA link).
- **Day 11–12:** Complete 5+ customer discovery calls using `CUSTOMER-VALIDATION.md`; refine `.fstemplate.json` agency pack scope.
- **Day 13:** Share genuine case-study thread from real discovery insights on X & LinkedIn (`no fake testimonials`).
- **Day 14:** Review 14-day conversion funnel, CWS install velocity, and agency demand; decide on `$39/$199` Agency Pack launch vs `v1.4` priorities.
