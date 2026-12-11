# Customer Validation & Discovery Strategy (`CUSTOMER-VALIDATION.md`)

> **Epistemic Discipline:** Zero fabricated interviews, testimonials, or willingness-to-pay metrics appear in this document. All market observations below are explicitly labeled as **Publicly Observed Market Facts** or **Testable Hypotheses** requiring 10–15 live customer conversations to validate or falsify.

---

## 1. Initial Segment Evaluation (5 Segments Compared)

| Segment | Frequency of Relevant Tasks | Privacy Sensitivity | Current Paid Stack | Friction to Switch | Recommended Priority |
| --- | :---: | :---: | --- | :---: | :---: |
| **A. Social Media Micro-Agencies (2–10 people)** | **Very High** (daily client reels, resizes, mark cleanup, captions) | **High** (client NDA/pre-launch creative, client billing distrust of cloud leaks) | Canva Pro ($18/mo/seat), CapCut Pro ($19.99/mo), Cloud AI watermark removers ($9–$29) | Medium (need batch & brand presets) | **Tier 1 (Primary Revenue Target)** |
| **B. Freelance Video Editors** | **High** (loudness spec compliance `-14/-16/-23` LUFS, silence cutting, client rough cuts, quick GIFs) | **High** (embargoed client footage, huge multi-GB local files) | Premiere/Resolve + Descript ($16–$24/mo) + standalone loudness plugins | Low for quick tasks; High to replace full NLE | **Tier 1 (Primary Tooling & Feedback Target)** |
| **C. Independent Creator Teams** | Medium–High (YouTube Shorts, LinkedIn clips, thumbnail annotations) | Low–Medium | CapCut, Descript, Canva | Low (price-sensitive: tired of $20/mo Pro creeps) | **Tier 2 (Adoption & Word-of-Mouth)** |
| **D. Small Marketing Teams** | Medium (product screenshots, redaction blur, release GIFs, AI draft cleanup) | **High** (B2B SaaS screenshots contain customer PII before release) | Loom, Canva, CleanShot, Snagit | Low (**Image Studio + GIF Maker** instant win!) | **Tier 2 (Fast organic browser conversion)** |
| **E. Creative Automation Developers** | Medium (programmatic media pipelines, templated social cards) | Very High (GDPR/client infra) | Remotion ($100+/mo Automators for 4+ devs), Shotstack ($39–$199/mo), FFmpeg scripts | **Blocked until `v1.4` CLI/SDK** ships | **Tier 3 (Open-source stars now, SDK revenue post-`v1.4`)** |

---

## 2. Deep-Dive Workflow Analysis: Agencies & Freelance Editing Teams

### Where Time & Money Bleed Today (Hypotheses to Test in Interviews)
1. **Repetitive Pre-Publish Prep ("Last-Mile Media Hygiene"):** Receiving raw client footage or AI concept drafts (Veo/Gemini), cleaning corner marks on owned prototypes, trimming dead air (`silence trim`), hitting platform loudness targets (`-14 LUFS` YouTube / `-16 LUFS` podcasts / `-23 LUFS` broadcast without clipping), and checking black frames before client delivery.
   - *ForgeStudio fit today:* Strong! Watermark `star-alpha.ts` + Video Studio BS.1770 DSP + Silence Trimmer + Quality Gate + `.fsprofile.json`.
2. **Slow Upload Tax on Gigabytes of Footage:** Cloud editors (CapCut Web, Canva, Descript, web converters) force waiting to upload `500 MB–2 GB` raw clips over office/cafe Wi-Fi just to crop, normalize audio, or add kinetic captions.
   - *ForgeStudio fit today:* **Strongest immediate differentiation** — local `showSaveFilePicker` streaming + `2 GB` import with `0` upload wait!
3. **NDA / PII Redaction Fear:** Marketing and B2B agencies routinely blur customer emails/API keys out of product demo videos or screenshots and dread uploading unredacted screenshots to random SaaS converters.
   - *ForgeStudio fit today:* Image Studio blur/mosaic + zero network egress (`TelemetryPill`).
4. **Where ForgeStudio Is Still Missing Critical Agency Glue (Testable Gaps):**
   - **No multi-video batch export (`video.*` in Batch Recipe Runner fails today)** — agencies re-framing 20 vertical clips at once still have to export clip-by-clip inside Video Studio.
   - **No shared team review / client approval links** (obviously impossible in pure zero-backend, unless optional encrypted/signed cloud share is validated later).
   - **No brand-kit workspace preset sharing UX** (`.fstemplate.json` exists, but needs 1-click saved "Brand Kit" library inside Video/Image Studio).
   - **Browser WebCodecs constraint:** No AAC in Chrome/FF MP4 (Opus works everywhere modern, though legacy NLE imports or older iOS workflows sometimes still expect AAC — honest disclosure exists, monitor if agency interviews flag AAC as a blocker!).

---

## 3. Seven Discovery Questions to Answer Live (Interview Guide — 15 Min Calls)

**Rule:** Never pitch ForgeStudio in the first 10 minutes. Ask about *last week's actual tasks*, not hypothetical future wishes.

1. *"Walk me through the last 3 quick-turnaround image or video assets you delivered for a client. What tools did you open just to get them ready to post?"*
2. *"Which single repetitive cleanup, resize, loudness, or format conversion step annoys you or eats the most unpaid minutes every week?"*
3. *"Have you ever hit a file-size paywall, upload wait, watermarked export, or client NDA concern with tools like CapCut Web, Canva, Descript, or online watermark/GIF sites?"*
4. *"How often do you check integrated loudness (LUFS) or true-peak clipping before sending client video, and how do you do it today?"*
5. *"Look at your last software receipt in this category ($10–$50/mo): what feature alone made you pull out a credit card instead of using free tools?"*
6. *(Live Screen Share — 3 mins):* *"Try opening `https://studio.forgegrowai.com` right now and importing one of your real files. Where did you hesitate, get confused, or miss a control?"*
7. *"If an automated local preset pack converted/cleaned 20 client deliverables in one folder without uploading client footage anywhere, what would make it worth paying for — vs. staying free?"*

---

## 4. Zero-Spam Outreach Strategy (First 15 Discovery Conversations)

- **Target Quota:** `30` personalized warm/targeted messages → goal **`10–15` completed 15-minute screen-share interviews** inside Days 4–18.
- **Sourcing Channels (Targeted, Manual, Ethical):**
  1. Freelance editors & social media managers posting about CapCut Pro price hikes (`$19.99/mo`) or cloud upload slowness on Reddit (`r/VideoEditing`, `r/socialmedia`), X, and LinkedIn (public replies adding value, never cold copy-paste DMs).
  2. Technical founders & indie SaaS marketers already engaging with ForgeGrow AI / ForgeSocial content (warm network).
  3. Chrome Web Store / Show HN / GitHub early testers who star, file feedback, or email `admin@forgegrowai.com`.
- **Direct Honest Outreach Script (No Fake Urgency, No Buzzwords):**
  > *"Hey [Name] — saw your post about [CapCut Pro pricing / slow uploads on quick client clips / blurring SaaS screenshots]. I built an open-source MIT browser studio (`studio.forgegrowai.com`) that cleans visible marks, edits timelines via WebCodecs, and normalizes audio to `-14 LUFS` locally with 0 uploads. I'm NOT selling anything right now — I'm doing 10 quick 15-min calls with editors/agencies to see where browser editing breaks on real client work. Happy to build a custom reusable `.fstemplate.json` pack for your workflow in exchange for 15 minutes of brutal feedback."*
- **Qualification Log Rules:** Record exact quote, tool replaced, current `$` spend, export success/failure in live test, and missing blocker in a structured interview log before writing a single billing line.
