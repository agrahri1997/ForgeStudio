# ForgeStudio 1.3.0 — System Architecture (`ARCHITECTURE.md`)

ForgeStudio `1.3.0` adds an open local-first automation, scene, resource, DSP, multi-backend render, and MV3 Chrome Extension architecture directly atop the `v1.2.0` pure-TypeScript engine boundary (`src/engine/` never imports React or `src/features/`).

```
┌──────────────────────────────────────────────────────────────────────┐
│                   UI Shell & Workspaces (src/app, src/features)      │
│  CommandPalette (Cmd/Ctrl+K) · TemplateGallery · RecipeRunner        │
│  Timeline v2 · VideoStudio · WatermarkStudio · ImageStudio · GIF     │
└──────────────┬───────────────────────────────────────┬───────────────┘
               │ typed Command dispatch + previewDiff  │ lazy queries
               ▼                                       ▼
┌──────────────────────────────────┐   ┌───────────────────────────────┐
│   Transactional CommandBus       │   │  Media Resource Manager       │
│   (src/engine/commands/)         │   │  (src/engine/resources/)      │
│   - Zod validated inputs         │   │  - LRU ImageBitmap/Proxy caps │
│   - execute() & inverse()        │   │  - navigator.storage.estimate │
│   - Rollback boundary tracking   │   │  - OPFS scratch & cleanup     │
└──────────────┬───────────────────┘   │  - WebGPU device-loss hooks   │
               │                       └──────────────┬────────────────┘
               ▼                                      │
┌─────────────────────────────────────────────────────┴────────────────┐
│              Minimum Unified Scene Graph (src/engine/scene/)         │
│   Canonical Nodes: CanvasConfig · Video/Image/Overlay/Caption/Audio  │
│   Tracks · SpringZoomKeyframe · AudioDSPProfile · StarWatermarkNode  │
│   Used by: M2 Templates · M2 Recipes · M3 Timeline v2 · M4 Backends  │
└──────┬───────────────────────────┬──────────────────────────┬────────┘
       │                           │                          │
       ▼                           ▼                          ▼
┌───────────────────┐   ┌───────────────────────┐   ┌──────────────────┐
│ Workflow Standard │   │ Broadcast Audio DSP   │   │ Render Backends  │
│ (.fs*.json, M2)   │   │ & Quality Gate (M3)   │   │ & Export (M4)    │
│ - fstemplate      │   │ - RMS Silence Trim    │   │ WebGPU → WebGL2  │
│ - fsrecipe (DAG)  │   │ - BS.1770 LUFS        │   │ → Canvas2D       │
│ - fsprofile       │   │ - 4x Oversampled dBTP │   │ → mediabunny     │
│ - fsreport        │   │ - Pre-Export QA Gate  │   │   WebCodecs      │
└───────────────────┘   └───────────────────────┘   └──────────────────┘

┌──────────────────────────────────────────────────────────────────────┐
│  Decoupled Chrome Extension Companion (extensions/chrome/, M5)       │
│  Builds → dist-extension/ (0 KB impact on web dist/)                 │
│  Reuses src/engine/watermark/star-alpha.ts · Strict MV3 least-priv   │
└──────────────────────────────────────────────────────────────────────┘
```

## Rollback Boundaries (Transactional Integrity)

1. **Pure In-Memory / Project Doc Transactions (`state` boundary):** Guaranteed synchronous atomic commit & 1-step `inverse()` / snapshot restoration via `CommandBus` (`project-store.ts`). If any step throws before commit, draft mutations are discarded automatically.
2. **OPFS Scratch & Browser Cache Side Effects (`opfs` / `cache` boundary):** Each command records created temporary OPFS paths/keys in an operation journal and unlinks them on failure/cancellation inside `finally`.
3. **External User Filesystem (`disk-export` boundary):** When `showSaveFilePicker` streams to user disk (`output.ts`), temporary swap + `.abort()` discards partial writes before commit; **once committed by browser OS dialog or browser `downloads`, external filesystem files are outside transactional rollback** (explicitly documented as `externalRollback: false` in `CommandResult` & `CommandBus`).
