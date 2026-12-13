# ForgeStudio v1.2.0 — Real-Media Benchmark Report

**Source Clip:** `C:\Product\ForgeVedio editor\results\gemini original.mp4` (`1280×720`, `24 fps`, `240` frames video + `470` frames AAC audio, `10.03s`, `9.39 MB`)  
**Competitor Baseline:** `C:\Product\ForgeVedio editor\results\geminiwatermark remover.mp4` (`1280×720`, `24 fps`, `14.84 MB`)  
**ForgeStudio v1.1.0 Baseline:** `C:\Product\ForgeVedio editor\results\forgestudio.mp4` (`1280×720`, `30 fps`, `8.42 MB`, manual rectangular diffusion)  
**ForgeStudio v1.2.0 Measured Output:** Real production bundle (`dist/`) executed end-to-end in headless Chromium (`1440×900`) via Watermark Studio UI using WebCodecs + Web Worker star-alpha engine (`300` frames H.264/AVC + AAC audio, `10.01s`, `3.70 MB`).

---

## 1. End-to-End Runtime Telemetry (Headless Chromium Production Build)

| Stage / Metric | Measured Result (`v1.2.0`) | Notes |
| --- | --- | --- |
| Auto-Detection (`detectVideoSparkleOffscreen` in Worker) | **`737 ms`** (`3.75 s` incl. import + probe + UI mount) | `Multi-frame calibrated · (1160, 599) · r=26px · 84%` confidence; ground-truth center is `(1159.6, 599.6)` (`<= 0.6 px` error!) |
| Decode + Clean + Re-Encode + Re-Decode Verification | **`5,214 ms` (`5.21 s`)** for 300 frames (`720p`) | Streaming canvas export via `exportVideo(..., { starMask })` + live side-by-side `onPreviewFrame` |
| Encoded Stream Probe (`ffprobe`) | **H.264 (`1280×720`, `30 fps`, `300` frames) + AAC (`469` frames)** | `✓ Verified AVC · 1280×720 · 300 frames · 3.5 MB` (`3,704,855` bytes) |
| JS Heap Before → After 300-Frame Export | **`26.32 MB` → `26.32 MB` (`0.00 MB` growth)** | Corner ROI extraction keeps video buffer memory flat |
| External Network Requests | **`0`** | Strictly local WebCodecs + Web Workers + IndexedDB |
| Console / Page Errors | **`0`** | Clean execution across detection, live encode, synced playback, and download |

---

## 2. Visual & Quantitative Quality vs. `v1.1.0` & Competitor (`t = 1s, 4s, 8s, 9s`)

Evaluated on `96×96` corner crops centered on `(1160, 599)` extracted with `ffmpeg` (`-frames:v 1`) across all four streams, partitioned strictly into **Star Interior** (`(|dx|/27)^0.68 + (|dy|/27)^0.68 <= 1`) vs. **Outside Silhouette**:

| Sample Time | Scene Content Under Sparkle | `Old v1.1.0` Star MAE vs. Comp | `New v1.2.0` Star MAE vs. Comp | `Old v1.1.0` Outside MAE vs. Orig | `New v1.2.0` Outside MAE vs. Orig | Visual Outcome (4× Pixel Inspection) |
| --- | --- | --- | --- | --- | --- | --- |
| `t = 1s` | Textured dark ocean ripples | `9.13` | **`7.86`** | `3.98` | **`3.15`** | Rectangular smear eliminated; ocean ripples remain sharp. |
| `t = 4s` | Sunlit wave specular crest | `31.24` *(wave destroyed)* | **`8.89`** *(crest intact)* | `5.92` | **`2.51`** | Specular glint directly behind the star is preserved cleanly; **71.5% reduction** in star-region error vs. `v1.1.0`. |
| `t = 8s` | Fine ocean foam lace | `6.50` | **`4.85`** | `4.18` | **`2.38`** | Foam filaments preserved without block artifacts; cleaner interior than competitor residual spot. |
| `t = 9s` | Wet shoreline sand texture | `11.90` | **`3.96`** | `4.77` | **`3.68`** | Natural sand grain continuity with **66.7% error reduction** vs. `v1.1.0`. |

*(Synthetic PNG engine benchmark via `tests/unit/watermark-star-alpha.test.ts` over crisp `28px`-like high-contrast backside text additionally confirms **exact `0.00` pixel delta outside the star silhouette** and `MAE < 8` inside the star vs. `Diffusion`.)*

---

## 3. UI/UX Parity & Enhancements vs. `GWR.mp4`

1. **Zero-Friction Auto-Detect:** Dropping `gemini original.mp4` immediately highlights the pulsing copper astroid silhouette (`#E47C55`) and previews the cleaned stream without requiring manual rectangles or preset coordinate guessing.
2. **Real-Time Side-by-Side Encoding:** Original (`First frame with regions — star contour detected`) and `Processed (live frame stream)` stay side-by-side (`min-w-[240px] flex-1 sm:max-w-[48%]`) with real-time frame-by-frame wave updates (`Frame 80/300 · 27%`) and instant cancellation.
3. **`4× Corner Loupe` & Synced Playback:** Dedicated `1:4` nearest-neighbor corner magnifier before export + unified Play/Pause scrubber driving both Original and Verified Processed streams in lockstep upon completion.
