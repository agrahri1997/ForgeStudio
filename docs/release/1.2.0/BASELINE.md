# ForgeStudio v1.2.0 — Phase 0 Baseline Forensics

**Reference Assets Inspected (`C:\Product\ForgeVedio editor\results\`):**
- `gemini original.mp4` (`1280×720`, `24 fps`, `10.00s`, `240` frames, H.264 `yuv420p`, `9.39 MB`)
- `forgestudio.mp4` (`1280×720`, `30 fps`, `10.00s`, `300` frames, H.264 `yuv420p`, `8.42 MB`) — ForgeStudio `v1.1.0` baseline output
- `geminiwatermark remover.mp4` (`1280×720`, `24 fps`, `10.00s`, `240` frames, H.264 `yuv420p`, `14.84 MB`) — Competitor output reference
- `GWR.mp4` (`66.05s`) & `forgestdio.mp4` (`108.91s`) — UX comparison recordings

---

## 1. Exact Optical & Spatial Anatomy of the Source Mark (`gemini original.mp4`)

Measured directly across 24 sampled frames against `geminiwatermark remover.mp4` via least-squares linear blending regression (`W = α·255 + (1 - α)·I`):

- **Mark Silhouette:** 4-pointed symmetrical astroid star (no secondary wordmark in this `1280×720` clip).
- **Exact Coordinates (`1280×720`):**
  - Center: `(cx = 1159.6, cy = 599.6)` -> normalized `(0.9060, 0.8328)`.
  - Bounding Box: `x = [1136..1183]`, `y = [576..623]` (`48 × 48` px, inset `96 px` from right and bottom borders).
  - Analytical fit: astroid `(|dx|/r)^p + (|dy|/r)^p <= 1` with `r ≈ 25 px`, `p ≈ 0.70` achieves `NCC = 0.9708` against the empirical matte.
- **Opacity Profile:** Nearly uniform `α ≈ 0.30` across the interior with a thin anti-aliased perimeter (`α_max = 0.340`).

### Crucial Preset Misalignment Found in `v1.1.0`
- The existing `gemini-video` preset (`x: 0.86, y: 0.87, w: 0.11, h: 0.10`) begins at `y = 626 px`, whereas the actual `720p` Veo sparkle sits at `y = 576..623 px` — unless the user manually dragged the box upward, the static preset missed/clipped the star, and covering it with a rectangular region smeared ~6,000–8,800 pixels inside the box.

---

## 2. Quantitative & Visual Baseline (`t = 1s, 4s, 8s, 9s`)

Nearest-neighbor 4× corner inspection (`corner-comparison-4x.png`) on the bottom-right ROI (`220×140` / `142×72` box metrics):

| Sample Time | Region Gradient Energy `Orig / Old / Comp` | Modified Pixels (`220×140` ROI, `>3` luma) `Old / Comp` | Visual Finding |
| --- | --- | --- | --- |
| `t = 1s` | `4.26 / 4.02 / 4.14` | `7,979 / 15,029` *(re-encode diff)* | `Old` shows a visible dull rectangular smear across dark ocean troughs; `Comp` preserves wave texture cleanly. |
| `t = 4s` | `1.61 / 1.25 / 1.39` | `5,775 / 8,492` | `Old` washes out the bright specular wave glint sitting directly under the sparkle; `Comp` retains crisp highlights. |
| `t = 8s` | `4.87 / 4.45 / 4.63` | `8,415 / 8,232` | `Old` blurs intricate ocean foam lace into block-grid artifacts; `Comp` preserves foam filaments with a slight dim spot at the star center. |
| `t = 9s` | `2.67 / 2.31 / 2.46` | `8,834 / 8,934` | `Old` smears the wet sand shoreline inside the rectangle; `Comp` preserves shoreline detail untouched. |

*(Note: `Comp`'s high modified-pixel count in the surrounding `220×140` region comes from global MP4 re-encoding quantization deltas, not spatial blurring.)*

---

## 3. UX Workflow Gaps (`GWR.mp4` vs. `forgestdio.mp4`)

1. **Manual Region Friction:** `forgestudio v1.1.0` required selecting a preset and manually positioning/sizing a rectangle before cleaning, whereas `GWR.mp4` automatically highlights/processes the corner mark on upload.
2. **Opaque Video Progress:** `forgestudio v1.1.0` showed only a modal progress dialog percentage without live processed frame feedback, whereas `GWR.mp4` renders **Original (left)** and **Processed (right)** side-by-side in real time while encoding frames.
3. **Target Requirements for `v1.2.0` Engine & UI:**
   - **Zero-Rectangle Auto-Detection (`star-alpha.ts`):** Scan a wide enough corner ROI (`28% × 28%` bottom-right with bottom-left fallback) so both tight corner `Gemini` marks (`32px`/`64px` margin) and `96px`-inset `Veo` marks are located automatically in `< 500 ms`.
   - **Pure Optical Reverse-Blending + Temporal Calibration:** Recover exact `alphaMap` strictly inside the 4-pointed star silhouette so every pixel outside `α <= 0.015` remains **bit-for-bit identical**, preserving waves, foam, specular highlights, and crisp text underneath.
   - **Live Side-by-Side Original vs. Processed UX + `4× Corner Loupe`:** Live frame-by-frame Processed canvas updates during WebCodecs encode + synchronized side-by-side playback after export + pixel-accurate `4× Corner Loupe` toggle.
