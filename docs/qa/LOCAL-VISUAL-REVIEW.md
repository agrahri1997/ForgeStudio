# ForgeStudio 1.0.1 — Local Visual Review (`G6`)

**Date:** 2026-12-10  
**Local Preview URL:** `http://localhost:5173/` (`npx vite --port 5173 --strictPort`, persistent background process `task-691`)  
**Verification Method:** Playwright Chromium automated inspection across desktop (`1440×900`, Light & Dark themes) and mobile (`360×800`) viewports, plus direct visual screenshot inspection by the orchestrator.

---

## 1. Environment & Tooling Notes

- **Vite dev server startup on Windows PowerShell:** Invoking `npm run dev -- --port 5173` on Windows PowerShell 5.1 strips `--`, causing Vite to misparse `5173` as a directory path. Running `npx vite --port 5173 --strictPort` directly binds `:5173` cleanly with zero console or startup errors.
- **Desktop Chrome DevTools MCP status:** After the Founder approved Chrome's local `"Allow remote debugging?"` prompt, the `browser` subagent (`400bfa20-410f-41cc-923a-c755d15ef940`) directly verified **desktop Chrome** on both `http://localhost:5173/` and `https://forgestudio-six.vercel.app/` (`0` console errors, `0` failed requests, `0` external analytics/tracking calls, all 6 capabilities + 9 codecs confirmed, Light/Dark themes and `/THIRD_PARTY_NOTICES.txt` verified). Visual screenshot suites across `1440×900` Light/Dark and `360×800` responsive layouts were captured in Playwright Chromium, and the `:5173` dev server remains running continuously for Founder evaluation.

---

## 2. Runtime Telemetry (Local Dev Server)

- **Console errors (`console.error`):** `0`
- **Uncaught page exceptions (`pageerror`):** `0`
- **Failed network requests (`requestfailed`):** `0`
- **External origin requests (beyond `localhost:5173`, `blob:`, `data:`, `ws://localhost:5173` HMR):** `0`
- **Horizontal overflow (`scrollWidth - clientWidth`) at `360px` viewport:**
  - Hub view: `0px`
  - Image Studio view: `0px`

---

## 3. Screens Inspected & Findings

| Screen / Viewport | Theme | Visual Result | Notes |
| --- | --- | --- | --- |
| Project Hub (`1440×900`) | Light | PASS | Earthy minimal tokens, clear hero hierarchy, 4 workflow cards, "Open project file" and "Import media" accessible, "Local & private" badge in header. |
| Project Hub (`1440×900`) | Dark | PASS | High-contrast `#758776` strong borders (`62/62` WCAG 2.2 AA pairs), zero crushed dark text or invisible focus rings. |
| Image Studio (`1440×900`) | Light | PASS | Left tool rail, checkerboard canvas with crisp rendered image, right inspector sliders, zoom/fit/Before-After/Undo/Redo/Export bar, status bar. |
| Image Export Dialog (`1440×900`) | Light | PASS | Modal centered, format/quality/destination controls legible, `Export` and `Cancel` crisp with focus containment. |
| Video Studio Timeline (`1440×900`) | Light | PASS | Transport controls, scrub ruler, video track clip + audio track (`A1`) waveform container, right clip inspector, zero text overlap. |
| Watermark Cleanup Studio (`1440×900`) | Light | PASS | Dual Before/After panes, synthetic corner region overlay cleanly draggable/resizable, explicit "Authorization required" + SynthID/C2PA disclosure note intact. |
| GIF Maker (`1440×900`) | Light | PASS | Ordered frame strip, per-frame duration controls, Loop toggle, size/FPS settings, memory/bounds disclosure (`900` frames / `1280px` / `60s`). |
| Settings View (`1440×900`) | Light | PASS | Theme switcher, Local privacy guarantees, honest WebCodecs / OPFS / File System Access / IndexedDB probes with `Re-check` button. |
| Mobile Project Hub (`360×800`) | Light | PASS | Zero horizontal overflow; mobile bottom nav (`Home`) rendered cleanly below main CTA cards. |
| Mobile Image Studio (`360×800`) | Light | PASS (after fix) | **Defect caught visually & fixed:** initial capture showed wrapped Export row overflowing fixed `h-10` toolbar onto checkerboard canvas, fixed `h-7` status bar clipping, and `bottom-4` toasts overlapping mobile bottom nav. Fixed `min-h-10 flex-wrap py-1`, `min-h-7 flex-wrap py-1` + `hidden sm:inline` hotkey hint, and `bottom-16 md:bottom-4` toast viewport, then re-captured and verified clean. |

---

## 4. Defect Fixed During Visual Review

1. **Mobile Canvas Toolbar & Toast Overlap (`ImageStudio.tsx`, `App.tsx`):**
   - **Found in:** Initial `360×800` screenshot inspection of `mobile-360-image.png`.
   - **Root cause:** Canvas toolbar (`h-10`) lacked `flex-wrap` + `min-h-10`, status bar (`h-7`) lacked `flex-wrap` + `min-h-7`, and toast viewport (`bottom-4`) sat over the `<md` bottom tab bar.
   - **Fix:** Switched toolbar to `min-h-10 flex-wrap py-1`, status bar to `min-h-7 flex-wrap py-1` (with `hidden sm:inline` on desktop keyboard shortcuts), and toast viewport to `bottom-16 md:bottom-4`. Re-verified via screenshot inspection, `typecheck`, `lint`, `test:size`, `test:unit` (`154/154`), and `test:e2e`.
