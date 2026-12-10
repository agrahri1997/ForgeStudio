# UI/UX & Product Quality Audit — ForgeStudio 1.0.1

**Auditor:** Agent E — UI/UX & Product Quality Engineer  
**Target:** `c:\Product\ForgeVedio editor\ForgeStudio-1.0.1-Source` (`src/app/`, `src/design-system/`, `src/features/`, `scripts/contrast-check.js`)

---

## Executive Summary

| Priority | Count | Core Themes |
| --- | --- | --- |
| **P0** | 5 | Studio-kind rail mismatch (`D19`), missing React `ErrorBoundary` (`D25`), Watermark video workflow & blank canvas (`D18`), `ImageStudio` stale-pointer shape drawing (`lastPointer`), `GifMaker` 60s hang on cancel |
| **P1** | 13 | `Ctrl+Z` double-undo + missing advertised single-key shortcuts (`D21`/`D25`), unfulfilled ImageStudio drag-and-drop & `"Double-click to edit"`, `CropOverlay` scale mismatch & rotated crop no-op, Watermark `cancelRef` lockout & frozen `0%` progress, `VideoStudio` unmount cleanup (`L331`), `ImageStudio` `<1024px` hidden controls, `SettingsView` scroll clip & stale wipe, `ProjectHub` unhandled DB errors & Hub video import drop, `GifMaker` video-first empty state & 900-toast extraction |
| **P2** | 7 | Keyboard-unreachable `<label><input className="hidden">` file buttons, dark `--border-strong` on `--surface` (`2.69:1`) & light timeline clip subtitle (`4.14:1`) WCAG contrast failures, missing keyboard nav on `VideoStudio` playhead slider & `GifMaker` frames, Radix `Tabs` / `Field` `htmlFor` gaps, `<24x24px` target sizes, responsive `<aside>` clipping, route focus loss |
| **P3** | 5 | `ProjectHub` deprecated `Hammer` icon (`D11`), redundant Undo/Redo buttons in `ImageStudio`, unused Radix packages, `Dialog` `X` unresponsive during active export, `SettingsView` `"Re-check"` cache bypass |

---

## 1. Critical P0 & P1 Product / UX Findings

1. **P0 — Studio-Kind Rail Mismatch (`App.tsx:177`, D19):** Left rail enables all studio buttons regardless of `project.kind`, causing blank `return null` in `ImageStudio:451`, dead-end text in `VideoStudio:531`, or silent uninitialized-doc imports in `GifMaker`/`WatermarkStudio`.
2. **P0 — Missing `ErrorBoundary` (`main.tsx`, `App.tsx`, D25):** Any render crash unmounts the entire SPA with no recovery route back to Hub or project download.
3. **P0 — Watermark Video Cleanup Broken (`WatermarkStudio.tsx`, D18):** Passing video blobs to `getSourceBitmap()` fails silently (blank canvas), `"Clean video"` executes `runImageBatch()` (`createImageBitmap` fails), and inspector redirects to `VideoStudio` which has no `videoDoc`.
4. **P0 — `ImageStudio` Stale-Closure Shape Drawing (`ImageStudio.tsx:346, 359-362, 414`):** `onPointerUp()` reads render-time `lastPointer` instead of `lastPointerRef.current` / event coordinates, anchoring newly dragged shapes/regions to `(0, 0)`.
5. **P0 — `GifMaker` Cancel Hangs 60s (`GifMaker.tsx:546`, `encode.ts:135-145`):** `cancel()` kills worker without rejecting `this.pending`, freezing the modal for 60 seconds before failing as timeout.
6. **P1 — `Ctrl+Z` Double-Undo & Missing Tool Shortcuts (`App.tsx:46` vs `ImageStudio.tsx:426-445`):** Both files listen for `Ctrl+Z` on `window`, firing undo twice per keypress in Image Studio. Single-key shortcuts `(V,T,R,O,A,P,C,M,K)` are unimplemented and `(B)` collides between Blur tool and Before/After toggle.
7. **P1 — Unfulfilled UI Promises (`ImageStudio.tsx`):** `"Drag and drop works too."` (`:680`) has zero drop handlers; `"Double-click to edit"` (`:275`) has no `onDoubleClick`; `CropOverlay` (`:778`) scales by `rect.width / canvas.width` (`1.0`) instead of `rect.width / out.w`; rotated/flipped crops silently reset to full image (`:596-605`); toolbar `Export` (`:649`) & `Ctrl+E` lack `!hasSource` guards; missing loading state flashes missing-asset error.
8. **P1 — `ImageStudio` Mobile/Tablet Accessibility (`:472`, `image-parts.tsx:53`):** `max-md:hidden` and `max-lg:hidden` remove all tools and adjustments/layers below 1024px without drawer/stacked controls.
9. **P1 — `WatermarkStudio` Lockout & Progress (`:52, 237-247, 326, 687`):** `cancelRef.current` never resets across runs; `<Progress value={0} />` never updates; `inpaintPreview` lacks `alive` stale-run cancellation.
10. **P1 — `SettingsView` Scroll Clip & Wipe Bug (`SettingsView.tsx:82, 224`, `App.tsx:191`):** Missing `h-full` inside `<main overflow-hidden>` prevents scrolling on short viewports; wipe omits `clearHeartbeat()` and `close()`.
11. **P1 — `ProjectHub` Video Import & Error Handling (`ProjectHub.tsx:87, 218-240`):** Hub `"Import media"` leaves `videoDoc.clips` empty; `refresh()` lacks `try/catch` error UI.
12. **P1 — `GifMaker` Empty Video Extraction & Toast Flood (`GifMaker.tsx:128, 183, 250`):** Cannot extract video frames from empty state; extraction fires 1 toast per frame via `importAndToast`.

---

## 2. Accessibility, Contrast & Responsive Findings (P2–P3)

- **Contrast Gaps (`main.css:76`, `VideoStudio.tsx:766`, `contrast-check.js`):**
  - Dark-theme `--border-strong` (`#5d6c5e`) against `--surface` (`#202923`) measures `2.69:1` (< `3.0:1` WCAG 2.2 SC 1.4.11). Needs brightening (e.g. `#708271` -> `>= 3.4:1` on `--surface` and `--background`) and tracking in `contrast-check.js`.
  - Light-mode timeline clip subtext (`VideoStudio.tsx:766` `opacity-80` `#fff` on `#5d7050`) measures `4.14:1` (< `4.5:1` SC 1.4.3).
- **Keyboard Operability (`WCAG 2.1.1`):** `<label><input className="hidden" /></label>` buttons in `VideoStudio`, `GifMaker`, and `WatermarkStudio` are unreachable via `Tab` (replace with `<Button>` + ref `.click()`). `VideoStudio` playhead (`role="slider"`) lacks keyboard arrows/Home/End; `GifMaker` frame cards lack focusable button wrappers; `VideoStudio` & `GifMaker` `<aside>` need responsive overflow cleanup; `ProjectHub.tsx:295` still renders deprecated `<Hammer />` icon.
- **Confirmed Passing Controls:** `prefers-reduced-motion: reduce` collapses animations/transitions cleanly (`main.css:170-179`); `Slider` thumb carries `aria-label` (`components.tsx:172`); `*:focus-visible` ring is high-contrast across light and dark modes (`11.01:1` / `8.19:1`).
