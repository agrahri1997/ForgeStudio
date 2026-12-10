---
trigger: glob
globs: "src/engine/gif/**, src/workers/gif.worker.ts, src/features/gif-maker/**, tests/unit/gif-and-utils.test.ts"
description: "GIF encoder rules: hard limits, deterministic palette, streaming worker encoder."
---

# GIF rules

## Hard limits, enforced once

`GIF_LIMITS` in `src/engine/gif/encode.ts`: 900 frames, 1280px side,
60 s duration, plus a byte warning threshold. Enforcement lives in `encode()`,
throwing with user-readable messages — never duplicated at call sites, never
relaxed per-feature. If a limit must change, change the constant once and
update the tests; the limits exist because the old code accepted 300 MB GIFs
(see docs/remediation/DEFECT-REGISTER.md).

## Deterministic palette

Palette quantization is deterministic: same input frames, same bytes out.
That is what makes the encoder unit-testable and CI-stable (the project runs
tests twice to catch nondeterminism). No randomness, no time-dependence in
the encoder.

## Streaming worker encoder

Encoding runs in `src/workers/gif.worker.ts` — a true ES module worker (the
`worker: { format: 'es' }` setting in vite.config.ts exists for this and the
watermark worker; do not change it). Progress reporting and cancellation flow
through the worker protocol; a cancelled encode discards its partial state.

## Units pin the encoder

`tests/unit/gif-and-utils.test.ts` covers quantization and encoding. The e2e
GIF workflow (spec D in tests/e2e/workflows.spec.ts) runs the real path:
frames in, GIF out, verified. Both must stay green; if you change limits,
both need updating in the same change.
