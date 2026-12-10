---
trigger: glob
globs: "src/engine/projects/**, src/engine/storage/**, src/engine/zip/**, src/app/project-store.ts, tests/unit/schema.test.ts, tests/unit/zip-*.test.ts"
description: "Schema, project storage and hardened archive rules: versioned Zod schema, append-only stores, bomb-proof ZIP import."
---

# Schema & storage rules

## The schema is the compatibility contract

`src/engine/projects/schema.ts` is a Zod schema, `SCHEMA_VERSION = 1`. It is
the contract between released projects and future versions. Any change to
persisted shapes bumps `SCHEMA_VERSION` and ships a migration — never mutates
the meaning of existing fields in place. `tests/unit/schema.test.ts` pins the
shapes; extend it in the same change as the schema.

## Project store: autosave, undo/redo, heartbeat

`src/app/project-store.ts` + `src/engine/projects/io.ts` handle persistence
using monotonic revision tracking, serialized IndexedDB queues (`flushSave()` /
`commitSnapshot()`), and awaiting `t.oncomplete` in `src/engine/storage/db.ts`.
The project hub asserts crash recovery: an autosave must be resumable, and
the e2e roundtrip spec reopens a saved project. Storage keys are fixed:
IndexedDB database `forgestudio`, stores `projects` / `assets` / `thumbs`.
Object store names are append-only across schema versions — renaming or
dropping a store breaks every existing user project.

## Archive import is hardened, and must stay that way

All archive IO goes through `src/engine/zip/hardened.ts` and `src/engine/projects/io.ts`. They reject:
data-descriptor entries (flag 0x08), encrypted entries (`flags & 0x41`), backslash/UNC/`..`/prototype names,
ratios above the cap, too many entries, per-entry and remaining-total byte overruns (512 MB entry / 1 GB total, 16 MB JSON manifest),
disallowed MIME types (e.g., SVG/HTML), embedded `<svg` payloads, and dimension bombs, while re-IDing imported assets.
`tests/unit/zip-hardened.test.ts`, `zip-security.test.ts`, and `project-io-security.test.ts` enforce every guard.
Never parse user-supplied archives with anything else —
not DOMParser, not raw fflate on the main path. A new archive need extends
hardened.ts, it does not bypass it.

## Bundle roundtrip is spec-verified

The e2e `project-roundtrip.spec.ts` covers save → ZIP bundle (with media) →
reopen. If you touch serialization, run that spec; it is the referee for
"projects still open after your change."
