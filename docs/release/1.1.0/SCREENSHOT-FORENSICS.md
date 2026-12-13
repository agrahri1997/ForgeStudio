# ForgeStudio v1.1.0 — Visual & DOM Geometry Forensics

**Methodology:** Automated headless Playwright Chromium at `deviceScaleFactor: 1` (`100%` browser zoom) across 6 viewports (`1440×900`, `1366×768`, `1280×720`, `768×1024`, `390×844`, `360×800`) in Light and Dark themes (`artifacts/1.1.0/visual/baseline/` vs. `post/`).

---

## 1. Baseline Measurements (`v1.0.1` @ `http://localhost:5173`)

### Critical Defects Measured at 100% Zoom
1. **Video Studio Viewport Overflow / Hidden Timeline (`1366×768` & `1280×720`):**
   - `1366×768` (`vh=768`): `<canvas>` measured `938×528` (`bottom: 643px`), transport bar `119px` (`bottom: 829px`), inspector `320×729` (`bottom: 829px`) -> **transport bottom & entire timeline clip dock pushed past `768px` viewport bottom**.
   - `1280×720` (`vh=720`): `<canvas>` measured `852×479` (`bottom: 595px`), transport bar `bottom: 780px` -> **clip track completely offscreen below the fold**.
   - Empty state showed a giant meaningless black `<canvas>` (`1012×569` / `852×479` / `328×185`) instead of an onboarding empty preview stage.
2. **Mobile Video Studio Clipping & Header Wrapping (`360×800` & `390×844`):**
   - `360×800` header wrapped to `121px` tall inside studios due to header density + `Local & private` pill.
   - Timeline empty guidance text (`"Import a video to start the timeline"`) clipped horizontally off the right edge.
   - `0s` ruler marker sat directly under the playhead diamond handle.
3. **Locked Left Navigation Rail (`Hub` = 4 disabled buttons; Studios = 3 disabled buttons):**
   - Left rail buttons (`Image`, `Video`, `GIF`, `Cleanup`) were `disabled` whenever no project of that kind was active, blocking direct studio switching.
   - Ordering placed `Cleanup` last instead of `Home`, `Watermark`, `Video`, `Image`, `GIF`.
4. **Image Studio & GIF Maker Empty States:**
   - Image Studio rendered a full-viewport checkerboard background and interactive right-hand sliders before any image was loaded.
   - GIF Maker pinned a narrow border box to the top above a blank vertical void.
5. **Watermark Presets & Comparison UX:**
   - Visible UI named `"Cleanup"` / `"Mark cleanup"`.
   - `Gemini image mark` preset defaulted to bottom-left (`x: 0.02, y: 0.87`) instead of bottom-right (`x: 0.89, y: 0.87`).
   - Lacked draggable split comparison slider on images and timeline frame scrubber for video cleanup.
6. **Showcase Hub Grid & Settings Layout:**
   - Hub rendered 7 starter cards (`3 + 3 + 1` orphan 7th card `Blank video project`).
   - Settings constrained desktop width (`max-w-3xl`), and export dialogs lacked the `ForgeSocial` publishing CTA loop.

### Baseline Quantitative Snapshot (`artifacts/1.1.0/visual/baseline-metrics.json`)

| Screen | Viewport | Theme | `overflowX` | Disabled Rail | Header H | Canvas `(W×H, bottom)` | Transport `bottom` | Inspector `(W×H, bottom)` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Hub | `1440×900` | Light/Dark | `0` | `4` | `48` | — | — | — |
| Hub | `360×800` | Light/Dark | `0` | `4` | `48` | — | — | — |
| Video Loaded | `1440×900` | Light | `0` | `3` | `48` | `1012×569 (bot:685)` | `870` | `320×770 (bot:870)` |
| Video Loaded | `1366×768` | Light | `0` | `3` | `48` | `938×528 (bot:643)` | **`829 > 768`** | `320×729 (bot:829)` |
| Video Loaded | `1280×720` | Light | `0` | `3` | `48` | `852×479 (bot:595)` | **`780 > 720`** | `320×680 (bot:780)` |
| Video Loaded | `768×1024` | Light | `0` | `3` | `125` | `660×371 (bot:564)` | `749` | `692×322 (bot:1071)` |
| Video Loaded | `360×800` | Light | `0` | `3` | `121` | `328×185 (bot:412)` | `598` | `360×342 (bot:939)` |
| Image Loaded | `1366×768` | Dark | `0` | `3` | `48` | `640×360 (bot:595)` | — | `300×720 (bot:768)` |
| Watermark Loaded | `1440×900` | Light | `0` | `3` | `48` | `498×375 (bot:490)` | — | `320×477 (bot:576)` |

---

## 2. Post-Fix Measurements (`v1.1.0` @ `feature/forgestudio-1.1.0`)

Captured identically at `deviceScaleFactor: 1` (`100%` zoom) after all Batch 1–3 implementation fixes and `@layer components` CSS specificity resolution (`artifacts/1.1.0/visual/post-metrics.json`).

### Post-Fix Quantitative Comparison

| Screen | Viewport | Theme | `overflowX` | `overflowY` | Disabled Rail | Header H | Canvas `(W×H, bottom)` | Transport+Timeline `bottom` | Inspector `(W×H, bottom)` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Hub | `1440×900` | Light/Dark | `0` | `0` | **`0`** *(was 4)* | `48` | — | — | — |
| Hub | `360×800` | Light/Dark | `0` | `0` | **`0`** *(was 4)* | `48` | — | — | — |
| Video Empty | `1440×900` | Light | `0` | `0` | **`0`** | `48` | *empty guide stage* | `900` | `320×800 (bot:900)` |
| Video Loaded | `1440×900` | Light | `0` | `0` | **`0`** | `48` | `1012×569 (bot:709)` | **`900 <= 900`** | `320×800 (bot:900)` |
| Video Loaded | `1366×768` | Light | `0` | `0` | **`0`** | `48` | `862×485 (bot:601)` | **`768 <= 768`** *(was 829)* | `320×668 (bot:768)` |
| Video Loaded | `1280×720` | Light | `0` | `0` | **`0`** | `48` | `777×437 (bot:553)` | **`720 <= 720`** *(was 780)* | `320×620 (bot:720)` |
| Video Loaded | `768×1024` | Light | `0` | `0` | **`0`** | **`57`** *(was 125)* | `668×376 (bot:517)` | **`701`** *(was 749)* | `692×323 (bot:1024)` |
| Video Empty | `360×800` | Light | `0` | `0` | **`0`** | **`48`** *(was 121)* | *empty guide stage* | `498` | `360×269 (bot:767)` |
| Video Loaded | `360×800` | Light | `0` | `0` | **`0`** | **`48`** *(was 121)* | `313×176 (bot:327)` | `490` | `360×343 (bot:767)` |
| Image Loaded | `1366×768` | Dark | `0` | `0` | **`0`** | `48` | `640×360 (bot:595)` | — | `300×720 (bot:768)` |
| Watermark Loaded | `1440×900` | Light | `0` | `0` | **`0`** | `48` | `671×504 (bot:721)` | — | `320×759 (bot:900)` |
| GIF Loaded | `1366×768` | Dark | `0` | `0` | **`0`** | `48` | — | — | `320×668 (bot:768)` |

### Verified Visual Resolutions
- **Zero disabled studio rail items (`disRail = 0`):** Ordered `Home`, `Watermark`, `Video`, `Image`, `GIF` across desktop rail and `<768px` mobile bottom bar; unbacked navigation triggers `flushSave()` without writing empty phantom projects to IndexedDB.
- **`1366×768` & `1280×720` Video Studio reachability:** Preview, transport, ruler, green clip timeline track, and inspector all sit cleanly above `vh=768` / `vh=720` (`overflowY = 0`) without clipping or inner scroll traps.
- **Mobile `360×800` Header & Timeline:** Wrapping `.badge` / custom classes into `@layer components` restored Tailwind's `hidden lg:inline-flex` specificity on studio headers, collapsing header height from `121px` -> `48px` with zero overlap; `"Import a video to start the timeline"` wraps cleanly (`px-4 text-center`), and `0s` tick sits clear (`left: 10px`) of the playhead diamond handle.
- **Watermark Split Slider & Presets:** Top `Images` | `Videos` segmented switcher, draggable `Split` divider + slider, `Gemini image mark (bottom-right)` at `x: 0.89`, video frame scrubber, and off-main-thread `Patch Match` (`inpaint-core.ts` `patchPass()` fixed & verified).
- **Showcase Home, Settings & Export Growth Loop:** Balanced `3×2` 6-card workflow grid, pure SVG/CSS local interactive Before/After preview, wider `max-w-6xl` Settings layout, clickable `by ForgeGrow AI` + GitHub repo links, and verified export `<ForgeSocialCallout />` with `0` external network requests.
