# Execution Log — ForgeStudio build

## Session log (condensed, from actual runs)

1. **Engine fixes**: 43 TypeScript errors resolved (mediabunny API drift:
   `getDisplayWidth/Height`, `getDurationFromMetadata`, `StreamTargetChunk`,
   `QualityLevel`; worker protocols switched to transferable
   `Uint8ClampedArray`; `manualChunks` function form; `SCHEMA_VERSION` const
   typing).
2. **Built the four missing studios** (were placeholders): VideoStudio
   (timeline, transport, inspectors, export dialog), WatermarkStudio
   (authorization gate, region editing, compare, batch), GifMaker (frames,
   video extraction, worker encode), SettingsView (capabilities, storage,
   wipe).
3. **Real bugs found by tests and fixed**:
   - `createProject` emitted schema-invalid documents (`baseAssetId: ''`,
     empty gif/watermark docs) — fixed with sentinel + doc-on-first-import.
   - Inpaint pyramid-fill indexed the level-0 mask at coarse levels, so
     fully-occluded cells kept the watermark pixels (center 236 vs expected
     ~72). Fixed with unknown-cell seeding + deterministic nearest-known
     search. Verified: center now 74/94/124.
   - ImageStudio import never set `baseAssetId` — studio stayed blank after
     import. Fixed with `importAndSetBase`.
   - App bounced users out of the hub whenever a project was open (route
     effect ran on every route change). Fixed with project-id tracking.
   - Watermark "Clean" read a stale `authorized` closure — batch never ran
     after confirming rights. Fixed by reading live store state.
   - Header overflowed at 360px by 20px — fixed with responsive collapse.
   - No `prefers-reduced-motion` handling — added the global CSS rule.
4. **Gates**: all green (typecheck, lint, 74 unit, 20 e2e, size, contrast).
