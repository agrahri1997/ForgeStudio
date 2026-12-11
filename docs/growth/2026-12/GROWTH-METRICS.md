# Privacy-Respecting Growth Metrics & Instrumentation Plan (`GROWTH-METRICS.md`)

**Ethical Constraint:** ForgeStudio's core promise is **`0` invasive analytics, `0` user fingerprinting, `0` ad-tech pixels, and `0` file/PII telemetry**. Playwright privacy tests (`tests/e2e/app-shell.spec.ts`, `workflows.spec.ts`, `pwa-mobile.spec.ts`) enforce `0` third-party network egress during app sessions.

We separate **Metrics Available Today (`0` code change)** from **Optional Ethical Future Instrumentation (Requires Explicit Founder Approval)**.

---

## 1. Metric Catalog: Available Now vs. Future Instrumentation

| Category | Metric | Source / Ownership | Status Today |
| --- | --- | --- | :---: |
| **Open Source Awareness** | GitHub Stars, Forks, Watchers, Open Issues/PRs | GitHub GraphQL/REST (`gh repo view`) | **Live Today** (currently `1` star, `0` forks) |
| **Repo Traffic & Cloning** | 14-day Unique Repo Visitors, Views, Unique Cloners, Top Referrers | GitHub Traffic API (`repos/.../traffic/views`, `clones`, `popular/referrers`) | **Live Today** (`0` baseline pre-launch; snapshot weekly because GitHub only retains 14 days!) |
| **Release & Extension Zip Downloads** | Asset download counts on `ForgeStudio-1.3.1-Source.zip` & `Extension.zip` | GitHub Releases API (`release.assets[].download_count`) | **Live Today** (exact counts per version) |
| **Organic Search & AI Indexing** | Search impressions, clicks, average CTR, average position, indexed URLs | Google Search Console + Bing Webmaster Tools | **Live Today** (both verified & queued Dec 11, 2026) |
| **Website Visitors & Route Referrers** | Aggregate pageviews, country/OS/device, top referrers (HN, Reddit, GitHub) | **Vercel Server Logs / Privacy-Preserving Edge Log Drain** (no client JS tracker!) OR Vercel Web Analytics **only if explicitly approved** *(see privacy caveat below)* | **Partially Available** (Vercel HTTP Edge Logs exist without adding client JS; Vercel Analytics injects `/_vercel/insights/script.js` which adds client network calls — **avoid client scripts** to keep `0` E2E network noise unless explicitly exempted!) |
| **Chrome Web Store Funnel** | Store listing impressions, installs, active weekly users, uninstalls, ratings | Chrome Web Store Developer Dashboard | **Available Upon CWS Publish** |
| **Activation (`Install → First Export`)** | % of sessions reaching first verified export (`Image`, `Video`, `GIF`, `Watermark`) | **Not Instrumented Yet** (local-only app sends `0` events) | **Needs Privacy-Preserving Design** *(see Section 2)* |
| **Retention & Repeat Workflow** | Returning users (7-day / 30-day), repeat `.fsrecipe.json` batch runs | **Not Instrumented Yet** (local `IndexedDB` project count is device-local only) | **Needs Privacy-Preserving Design** *(see Section 2)* |
| **Customer Discovery & Revenue** | Outreach sent, Interviews completed, Qualified Agency Leads, Pilot conversions, Net `$` vs Infra COGS | Founder CRM / Markdown / Notion Ledger + Stripe/Gumroad receipts | **Manual Operational Tracking (Start Day 1)** |

---

## 2. How to Measure Activation & Retention Without Breaking Zero-Egress Privacy

1. **Aggregate Static Asset Edge Hits (Zero Client Code, `0` CSP Changes):**
   - Look at server-side Vercel HTTP requests for `/manifest.webmanifest`, `/sw.js`, `/robots.txt`, `/llms.txt`, and sample assets (e.g., if `public/samples/demo-sparkle.png` is fetched ONLY when clicking *"Try Sample Image"*, Vercel server-side edge access count gives an exact, cookie-free, PII-free proxy for **sample engagement** with zero tracking beacons!).
2. **Local-Only "Creator Stats" inside `SettingsView.tsx` (100% Private to User):**
   - Count local exports completed & projects saved inside IndexedDB (`localStorage` milestone counter) strictly on-device so *users* see their local savings (`"14 local exports · ~0 bytes uploaded"`), without transmitting a single byte off-device.
3. **Consent-Gated Optional Ping (`Strict Opt-In` Only — Deferred Until Needed):**
   - Do **not** add telemetry pings by default. If community health telemetry is ever desired later, keep it opt-in off by default, aggregate-only (`studio_export_count` bucket), never containing filenames, dimensions, URLs, or persistent IDs.
4. **Manual Weekly GitHub Traffic Archiver:**
   - GitHub purges `traffic/views` and `traffic/popular/referrers` after `14` days. Record a weekly `gh api` snapshot into a local Founder log every Monday morning.
