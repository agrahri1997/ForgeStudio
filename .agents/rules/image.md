---
trigger: glob
globs: "src/engine/image/**, src/engine/media/**, src/features/image-editor/**, src/features/import/**, tests/unit/export-output.test.ts, tests/unit/hash-and-preflight.test.ts"
description: "Image pipeline rules: single renderer, hard decode-before-alloc limits, verified export."
---

# Image rules

## One renderer

| `renderImageDoc()` in `src/engine/image/render.ts` is the only renderer for
image documents. Preview, export and before/after views all go through it, and
`docRectToSourceCrop()` handles inverse crop mapping across all 8 rotate/flip
orientations. Decoded source bitmaps are cached once in `src/engine/media/bitmap-cache.ts` (`getSourceBitmap`).
Same rule as video: a new rendering need is a new parameter, not a new
renderer. The 40 MP output safety limit is enforced here, at the renderer —
not at call sites.

## Import rejects before allocating

`src/engine/media/import.ts` + `image-preflight.ts` sniff real headers and
enforce limits BEFORE decoding: 50 MB, 40 MP, 8192px side. A decompression
bomb (tiny file, huge declared dimensions) is rejected by the preflight
without ever allocating the bitmap — this is the defense the audit fixed;
never move limit enforcement to after decode. SVG is intentionally rejected
at import (script/XXE surface, see SECURITY.md); do not add SVG support
without a full security review.

## Exports are re-decoded

PNG / JPEG / WebP export paths end with `verifyImageBlob()` re-decoding the
output. The e2e workflow spec asserts this. Any new export format adds a
matching verification call, or it does not ship.

## Units pin the renderer

`tests/unit/export-output.test.ts` and `tests/unit/image-render.test.ts` cover render, crop inverse transform, and export correctness.
If you change rendering semantics (filters, layers, region blur), extend that
spec in the same change — the e2e workflow only asserts end results, the unit
spec is where renderer regressions get caught cheaply.
