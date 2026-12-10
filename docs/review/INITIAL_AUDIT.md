# Initial Source Audit

## Input

The prior session's workspace contained a partially built app: engine modules
(storage, zip, import, watermark core, image render, video export, gif encode,
schema) existed, but 43 TypeScript errors blocked the build, four studio views
were 3-line placeholders, and tests/docs/scripts were empty.

## Audit findings (pre-fix)

- **P0**: build broken (43 TS errors) — API drift vs installed mediabunny.
- **P0**: Video/Watermark/Gif/Settings views missing.
- **P1**: `createProject` emitted schema-invalid docs (3 cases).
- **P1**: inpaint pyramid-fill mask-indexing bug (mark survived cleanup).
- **P1**: hub navigation trap (auto-bounce back to studio).
- **P1**: import didn't wire `baseAssetId`.
- **P2**: 360px header overflow; no reduced-motion support.
- **P2**: no tests, scripts, or delivery packaging.

All items were fixed in-session; see EXECUTION_LOG.md for the fix trail.
