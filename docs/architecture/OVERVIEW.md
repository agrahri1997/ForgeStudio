# Architecture Overview

## Data flow

```
File input → import.ts (validate/probe/hash/dedupe) → IndexedDB (assets)
Project (Zod schema v1) ⇄ project-store (undo/redo, autosave, heartbeat)
Studio views → engine renderers → canvas preview
Export path: same renderer → WebCodecs (mediabunny) → capped stream target
             → re-decode verification → download
```

## Key modules

- `engine/projects/schema.ts` — the compatibility contract (Zod), v1.
- `engine/video/timeline-model.ts` — pure timeline math (unit-tested).
- `engine/video/video-frame.ts` — THE compositor (preview + export parity).
- `engine/video/export.ts` — bounded-memory export with windowed audio
  mixdown and output verification.
- `engine/watermark/inpaint-core.ts` — deterministic push-pull + Gauss-Seidel
  (+ optional patch pass) reconstruction.
- `engine/zip/hardened.ts` — bomb-proof archive IO.
- `engine/capabilities/index.ts` — real codec probing (no UA sniffing).

## Invariants

1. Preview and export share one compositor.
2. Every export is re-decoded before delivery.
3. Every long operation is cancellable and capped.
4. No network egress for media, ever.
5. Deterministic engines (no randomness).
