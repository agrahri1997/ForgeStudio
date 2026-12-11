# ForgeStudio vs. Cloud Media Editors & Watermark Removers

*Snapshot verified: **2026-12-11** · Product: [ForgeStudio v1.3.1](https://studio.forgegrowai.com/) (MIT License, by [ForgeGrow AI](https://www.forgegrowai.com/))*

ForgeStudio is built for creators, developers, and teams who want visible corner watermark cleanup, timeline video editing, broadcast-grade audio loudness, and repeatable automation **without uploading source files to third-party servers**.

## Side-by-Side Comparison

| Capability | ForgeStudio (v1.3.1) | Typical Cloud Watermark Removers | CapCut Web | Canva |
| --- | --- | --- | --- | --- |
| **File Uploads / Cloud Storage** | **0 uploads** — runs 100% locally in-browser (`default-src 'self'`) | Uploads every image/video to remote servers | Cloud upload & server sync required for many workflows | Cloud upload & asset hosting required |
| **Cost & Usage Limits** | **$0 / Free forever**, no credit packs, no resolution paywall | Credit limits, watermarks, or paid HD export tiers | Freemium; Pro features & certain exports paywalled | Freemium; brand/export/AI tools gated behind Pro |
| **Account Requirement** | **None** — opens straight into studios | Often requires sign-up for HD or batch download | Account required to save/export most projects | Account required |
| **Visible Mark Cleanup Method** | **Optical Reverse Alpha-Blending** (`star-alpha.ts`) + `Balanced`/`Optical`/`Textured`/`Smooth` finishes + `4× Corner Loupe`; preserves pixels outside star mask | Often rectangular server blur or generative smudge that softens surrounding textures | Manual crop / blur workarounds | Manual crop / Magic Eraser (Pro, cloud) |
| **Audio Loudness & Peak Limiting** | **ITU-R BS.1770** K-weighted loudness (`-14`/`-16`/`-23` LUFS) + 4×-oversampled `-1.0 dBTP` true-peak limiter + RMS silence trimmer | None | Basic volume & loudness normalize (Pro-gated tiers) | Basic clip volume normalization |
| **Declarative Automation Recipes** | Open JSON formats (`.fstemplate.json`, `.fsrecipe.json`, `.fsprofile.json`, `.fsreport.json`) + local batch runner | Rare; closed APIs if offered | Proprietary project format | Proprietary templates / Enterprise APIs |
| **Mobile PWA & Extension** | Standalone PWA + isolated **23.6 KB MV3 Chrome Extension** sharing the local engine | Separate ad-supported web pages or heavy wrappers | Native mobile app + heavy web editor | Native apps + cloud web editor |
| **Open-Source & Auditable** | **MIT License** — inspect every line, CSP header, and worker in GitHub | Closed source | Closed source | Closed source |

## Important Scope & Honesty Notes

1. **Authorized Use & Provenance:** ForgeStudio is an independent MIT open-source project by ForgeGrow AI and is **not affiliated with Google**. Watermark Studio only cleans supported **visible** corner overlays on media you own or are authorized to edit. It **never removes or alters invisible SynthID or C2PA provenance metadata/signals**.
2. **Browser Requirements:** Client-side MP4/WebM video export uses browser **WebCodecs** (supported in modern Chromium and Firefox browsers; Safari/iOS WebKit without WebCodecs supports Hub, Image Studio, GIF Maker, and image watermark cleanup cleanly).
3. **Verifiable Zero-Egress Privacy:** Automated Playwright privacy tests and Vercel production CSP headers (`default-src 'self'`) enforce `0` third-party network requests during editing and export.
