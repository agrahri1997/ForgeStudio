---
trigger: glob
globs: "src/engine/watermark/**, src/features/watermark/**, tests/unit/watermark-inpaint.test.ts"
description: "Watermark studio rules: authorization gate, deterministic inpainting, off-main-thread execution."
---

# Watermark rules

## Authorization gate is not optional UI

`WatermarkStudio.tsx` requires the user to confirm they hold the rights to the
media before any cleanup runs, and the e2e specs assert the operation is
blocked without it. If you refactor the studio, the gate stays. This feature
is for **authorized cleanup of visible marks on media you own** — it does not
remove invisible provenance (SynthID / C2PA), the UI says so, and that
disclosure must survive any redesign.

## The inpainting core is deterministic classical math

`src/engine/watermark/inpaint-core.ts` is push-pull + Gauss-Seidel (plus an
optional patch pass): deterministic, no randomness, reproducible
byte-for-byte. `tests/unit/watermark-inpaint.test.ts` pins the numerical
behavior. Do not introduce randomness or data-dependent iteration counts here.

## Workers, with a synchronous fallback

`src/engine/watermark/process.ts` routes jobs through
`src/workers/watermark.worker.ts` (true module worker), transferring pixel
buffers zero-copy — the caller's view detaches on transfer. Small previews
(< 2 MP) run synchronously instead; the round trip is not worth it. The
per-file result card reports honestly which route ran. Keep both routes
reporting which one executed.

## Verified end to end

The e2e watermark specs cover: gate + cleanup, blocked-without-auth, and a
12.6 MP worker-responsiveness check (max rAF gap < 800 ms — the UI stays
responsive while inpainting runs off-thread). If you change the worker
protocol (`worker-protocol.ts`), update both sides and the specs together.
