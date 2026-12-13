# ForgeStudio Open Creative Workflow Standard v1.0 (`WORKFLOW-STANDARD.md`)

All automation formats share a hardened envelope (`schemaVersion: "1.0"`), strict bounds (`MAX_WORKFLOW_BYTES = 2 * 1024 * 1024`, `MAX_NESTING_DEPTH = 16`, `MAX_NODE_COUNT = 4096`), `zod` (`jitless: true`) validation, **zero executable code (`eval` / HTML / script tags rejected)**, **zero remote URL fetching**, and `license` / `attribution` metadata.

---

## 1. File Types & Roles

| Extension | Schema Name | Purpose |
| --- | --- | --- |
| `.fstemplate.json` | `fsTemplateSchema` | Portable layout/timeline starter pack (Unified Scene Graph + placeholders + variable bindings + `license`/`attribution`). |
| `.fsrecipe.json` | `fsRecipeSchema` | Declarative, bounded DAG of allowlisted commands (`inputs`, `steps[]` with `dependsOn`, max nodes `<= 64`, concurrency `<= 2`, `checkpointing` optional). |
| `.fsprofile.json` | `fsProfileSchema` | Platform target profile (e.g., Reels `1080×1920`, LinkedIn `1920×1080`, Audio `-14 LUFS` / `-1.0 dBTP`, max duration & aspect tolerances). |
| `.fsreport.json` | `fsReportSchema` | Deterministic audit/execution log: per-input status (`passed` / `failed` / `cancelled` / `resumed`), measured DSP LUFS/dBTP, Pre-Export Quality Gate checks, timings, and hashes. |

---

## 2. Hard Security Allowlist (`.fsrecipe.json` Operations)

Only deterministic, allowlisted `CommandBus` operations can execute from an imported recipe:
- `watermark.clean` (`finish`: `balanced` | `optical` | `textured` | `smooth`)
- `image.crop`, `image.resize`, `image.adjust`, `image.export`
- `video.trim`, `video.setAspect`, `video.applyTemplate`, `video.addSpringZoom`, `video.normalizeAudio`, `video.trimSilence`, `video.export`
- `gif.create`
- `qa.verifyMedia`

Any unknown operation ID, `file://` or `http(s)://` remote asset URL, `<script>` / event-handler string, path traversal (`..`, `\`, `/`), cyclic DAG dependency, or depth `> 16` is rejected loudly at parse time before any pixel/media processing begins.

## 3. Resumable Batch Execution Honesty

- Checkpoints record `(recipeHash, itemId, inputSha256, outputSha256, status)` per completed item in `localStorage` (`LocalStorageCheckpointStore`) / memory (`MemoryCheckpointStore`), keeping IndexedDB stores fixed.
- Claiming **"Resumed from checkpoint"** is strictly limited to batches using persisted checkpoints with matching `recipeHash` + `inputSha256` verified by idempotent retry tests.
