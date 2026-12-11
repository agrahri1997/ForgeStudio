# Monetization Strategy & Paid Experiment Model (`MONETIZATION-STRATEGY.md`)

**Core Rule:** ForgeStudio's core MIT browser editor (`Watermark`, `Video`, `Image`, `GIF`, Chrome extension, offline PWA, and open JSON schemas) stays **genuinely free, unlimited, and open source forever** (`0` paywalls on basic exports, `0` resolution throttling, `0` watermarks).

Monetization targets **organizational speed, curated workflows, managed execution, team coordination, and commercial support** — never locking individual creators out of local editing.

---

## 1. Evaluation Matrix Across 6 Candidate Revenue Streams

*(All price points below are **unvalidated hypotheses** to be tested in customer interviews before building billing code.)*

| Revenue Stream | Customer Pain | WTP Hypothesis | Dev Effort | Infra Cost / COGS | Support Burden | Differentiation | Time to 1st `$` | Est. Gross Margin | Verdict |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **1. Pro Agency Recipe & Brand Pack + Concierge Setup** | Agencies spend hours manually building aspect templates, loudness presets, captions & batch mark workflows | **$49** one-time pack OR **$199** done-for-you 5-template brand setup | **Tiny** (1–2 weeks; static `.fstemplate.json`/`.fsrecipe.json` + docs + Gumroad/Stripe checkout link) | **`~$0`** (pure static JSON + local browser execution!) | Low–Medium (async setup/feedback) | High (runs `100%` offline on client NDA footage) | **14–30 days** | **~90–95%** | **GO FIRST (MVP Experiment)** |
| **2. Managed Local/Hybrid Automation (Post-`v1.4` CLI/SDK)** | Growth/marketing teams want scheduled folder->publish pipelines (ForgeStudio -> ForgeSocial) without maintaining scripts | **$29–$79/mo** per workspace | Medium (requires `v1.4` CLI + webhook/ForgeSocial bridge) | Very Low (`$2–$5/customer` if light API control plane + local compute) | Medium | High (synergizes directly with **ForgeSocial**) | 45–90 days | ~85% | **Phase 2 Winner (Cross-sell Funnel)** |
| **3. Agency Workspace (Brand Kits, Asset Sync, Presets)** | Multi-editor teams lose brand fonts/colors/templates across laptops | **$19/seat/mo** or **$49/team/mo** | High (auth, encrypted sync, key management) | Low (`$1–$3/seat/mo` object storage) | Medium | Medium (competes with Canva Teams `$25/seat`) | 60–120 days | ~80% | **Wait until 5+ paying concierge teams ask for sync** |
| **4. Team Collaboration & Client Approvals** | Agencies juggle Drive/Frame.io review links (`v3_FINAL_FINAL.mp4`) | **$25–$49/team/mo** | High (upload storage, CDN bandwidth, review UI, comments) | Medium (egress + video storage scaling with GBs) | High | Low (`Frame.io` / `Wipster` entrenched) | 90+ days | ~65–75% | **Do NOT build early** (violates low-infra rule) |
| **5. Developer SDK / Programmatic Commercial Support** | SaaS teams want headless `.fsrecipe.json` runner in Node/Workers/CI without Remotion `$100/mo` source-available licensing | **$149–$499/mo** team support / SLA / custom nodes | High (`v1.4` headless CLI/SDK + Playwright/WebCodecs runner stabilization) | Low (`~$0` if self-hosted by customer!) | Medium–High (engineering SLAs) | **Very High** (MIT alternative to Remotion `$100–$500/mo`) | 60–120 days | ~85–90% | **Strong B2B Play Post-`v1.4`** |
| **6. Enterprise Self-Hosted Deployment & Security Audit Pack** | Banks/healthcare/defense want internal creative tools passing InfoSec zero-egress audit (`air-gapped` Docker/static + SSO + SLA) | **$2,500–$10,000/yr** contract | Medium (Docker static container + security attestation + SAML wrapper if requested) | **`$0`** (customer hosts internally) | Low–Medium | **Massive moat** (cloud editors are banned inside strict InfoSec) | 90–180 days (long procurement) | **~95%** | **High-ACV Opportunistic Inbound Track** |

---

## 2. Cloud Rendering Infrastructure Cost Model (Why We Must NOT Casual-Deploy Cloud GPUs)

Suppose we prematurely offered *"Cloud Batch Video Rendering"* before charging properly:
- **Reference Unit Math (1080p30 H.264 60s Clip Render on Cloud Compute):**
  - Headless Chromium WebCodecs or FFmpeg on a `4 vCPU / 8 GB RAM` container (AWS Fargate / Cloud Run / Fly.io): `~$0.14–$0.22 / compute hour`. At `1.5×–3×` realtime render + container cold start/upload (`~60s` total compute per 60s video), raw compute = `~$0.003–$0.006/min`.
  - Add S3 ingress/temp storage + CDN video download egress (`~$0.09/GB` on AWS/typical clouds; a `50 MB` output downloaded by 3 team members = `150 MB` = `$0.0135` egress).
  - Add idle queue workers, dead-letter retries, abuse/DMCA/NSFW moderation liability, and `10–20%` failed/free-tier trial ratio: **real fully loaded COGS approaches `$0.03–$0.08 per rendered video minute`** on low-volume tiers (Shotstack charges `$0.10–$0.20/min` for good reason!).
- **Conclusion:** Giving free cloud rendering burns cash rapidly and destroys ForgeStudio's strongest differentiator (`0` server egress!). **Do NOT introduce cloud rendering unless enterprise/SaaS contracts prepay `>= 3×` COGS (`>= $0.25/min` or BYO-cloud/AWS Lambda self-hosted runner).**

---

## 3. Smallest Commercially Viable Paid Experiment (Validate Inside 30 Days)

- **Offer Hypothesis: *"ForgeStudio Agency Launch Pack + Custom Workflow Setup"***
  - **Tier A (Self-Serve Hypothesis — `$39` one-time):** `12` curated, agency-tested `.fstemplate.json` & `.fsrecipe.json` presets (9:16 Reels Safe-Zone, LinkedIn Product Demo Spring-Zoom, `-14 LUFS` Podcast Video Polish, Batch Screenshot PII/Aspect Kit, Before/After Social Carousel), commercial guide, and priority email bug/preset requests (`admin@forgegrowai.com`).
  - **Tier B (Concierge Pilot Hypothesis — `$199` one-time for 3 design partners):** Custom-built `.fstemplate.json` + `.fsrecipe.json` pack tailored to the agency's exact client aspect ratios, safe zones, audio loudness spec, and brand colors + 30-min onboarding call + ForgeSocial publishing bridge workflow.
- **Why This Experiment First?**
  - Requires **`0` backend servers, `0` database migrations, `0` billing webhooks in repo**, and **`0 KB` added to the MIT app bundle**.
  - Validated directly via plain-text offer page / Gumroad / Stripe Payment Link / invoice ONLY AFTER `5+` discovery interviews confirm real pain and willingness to pay!
- **Kill / Pivot Criteria:** If after `15` targeted agency/editor interviews `< 2` express interest in paying `$39–$199` for custom automation templates/packs, pivot revenue focus directly toward **`v1.4` MIT Developer CLI/SDK Commercial Support** (`Remotion` alternative) and **ForgeSocial SaaS conversion funnel** (`studio.forgegrowai.com` → paid **ForgeSocial** scheduling subscriptions).
