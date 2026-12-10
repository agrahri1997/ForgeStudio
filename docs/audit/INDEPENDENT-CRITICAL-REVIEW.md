# Independent Critical Review (Pre-Implementation Gate) — ForgeStudio 1.0.1

**Reviewer:** Agent B — Independent Critical Code Reviewer  
**Status:** **CONDITIONAL HOLD → ACCEPTANCE CRITERIA DEFINED FOR IMPLEMENTATION**

---

## 1. Baseline Independent Verification

- `npm run typecheck`: PASS (0 errors)
- `npm run lint`: PASS (0 errors, 0 warnings)
- `npx vitest run`: FAIL (8/9 suites fail on `@/*` resolution due to `vite.config.ts:24`; `package-source.test.ts` skips 4/7 on Windows)
- `npm audit --json`: 1 HIGH (`zod@3.25.76` `GHSA-mrhx-c7xc-m3w5`, CWE-770, fixed in `>=4.6.6`)

---

## 2. Critical Pre-Implementation Findings & Acceptance Conditions

1. **Zod v4 Upgrade (`GHSA-mrhx-c7xc-m3w5`) & `io.ts` Caps:**
   - Upgrade to `zod@^4.6.7`, add `z.config({ jitless: true })` in `schema.ts` to prevent `new Function("")` CSP warnings, update `THIRD_PARTY_NOTICES.md`, add `PROJECT_MANIFEST_MAX_BYTES` (`16 MB`) before `JSON.parse()` + bounded `mediaFiles` keys + `Object.hasOwn`, and keep all `check-size.js` budgets green (`vendor-misc <= 200 KB`).
2. **Watermark Video Parity & `export.ts` Resolution Bug (`D18` + `D19`):**
   - Resolve `applyInpaintToRegion` (`inpaint-core.ts:337-365`) zero-padding defect (extract `8px` padded context around region before calling `inpaintRegions`, and blend `previousFill` *after* inpainting) so video inpainting matches image/preview quality.
   - Pass `{ ...doc, width: W, height: H }` into `drawVideoFrame` inside `export.ts` so preset exports don't clip at `doc.width x doc.height`.
   - Embed video export directly in `WatermarkStudio`, sync `videoDoc` dimensions/aspect from primary video probe, block deleting the last asset while `watermarkDoc` exists (`assetIds.min(1)`), enforce `wm.authorizedAt` on video export, and add an `alive` guard to `inpaintPreview`.
3. **Crop Inverse Math & `CropOverlay` (`D23`):**
   - Fix `CropOverlay` (`ImageStudio.tsx:778`) to scale by `rect.width / out.w` instead of `rect.width / canvas.width`.
   - Implement exact 8-orientation inverse affine mapping with min/max corner normalization, `[0, 1]` and source-bounds clamping, and unit tests across all 8 `(rotate, flipH, flipV)` combinations.
   - Ensure `renderImageDoc` 40 MP guard never crashes `ImageStudio` on 8× zoom-in (cap backing canvas pixels at 40 MP while preserving CSS zoom).
4. **Autosave / Wipe / Delete / Undo Integrity (`D21`):**
   - Revision-tracked serialized save queue + `flush()` on normal `close()`/`open()` + `{ discard: true }` on project delete (`ProjectHub` checking open ID) and storage wipe (`SettingsView` calling `clearHeartbeat()` + `close({ discard: true })`).
   - Drag undo must restore pre-drag snapshot before committing one final undo entry; remove duplicate `Ctrl+Z` in `ImageStudio.tsx`; resolve `'B'` collision between Blur (`U`) and Before/After (`B`).
5. **Memory Sink, Disk Cleanup & Worker Cancellation (`D20`, `D22`, `D23`):**
   - Fix `VideoStudio.tsx:331` (`() => () => releasePreviewMedia()`), URL revocation order, and LRU DOM cleanup.
   - `openMemorySink`: check position/cap before allocating, clamp capacity, drop `buf.slice()` in `finish()`.
   - `exportVideo`: call `await output.cancel()` before `sink.abort()` on cancel/error; truncate/report honestly if `handle.remove()` is unavailable.
   - `GifEncoderClient.cancel()`: clear timers and reject in-flight promises immediately with `CancelledError`.
   - `package-source.js`: `Math.floor(st.mtimeMs / 1000)` + `.env.*` / `.vercel` / `.planning` exclusions + Windows `python`/`unzip` discovery in unit & E2E tests.

*Agent B will perform an independent Post-Implementation Code & Release Review (`docs/audit/FINAL-INDEPENDENT-RELEASE-REVIEW.md`) after all fixes and gates run.*
