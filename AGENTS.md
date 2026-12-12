# ForgeStudio — Agent Handoff

You are working on **ForgeStudio**, the local-first creative workspace for
developers, businesses and creators. Version 1.3.1, MIT licensed, by ForgeGrow AI.
This file is the always-on contract between the project and any agent (human or
AI) working on it. The domain rules under `.agents/rules/` load automatically
when you touch files matching their `globs`. Read both.

## What this project is

A browser-only media workspace: import, editing, encoding and export all run
client-side. There is no backend, no account system and no telemetry — the
privacy e2e specs assert zero external requests, and any new network code will
fail those specs. It is an installable standalone PWA (`public/manifest.webmanifest` + production-only
same-origin network-first `public/sw.js` that falls back offline while never
caching cross-origin calls). When run via `npm run dev` it is a Vite dev server;
production is a static `dist/` build.

## Commands (npm)

| Purpose | Command |
| --- | --- |
| Install (exact lockfile) | `npm ci` |
| Dev server (port 5173) | `npm run dev` |
| Typecheck (strict) | `npm run typecheck` |
| Lint | `npm run lint` |
| Unit tests (generates fixtures first) | `npm run test:unit` |
| E2E (builds, then Playwright Chromium+Firefox) | `npm run test:e2e` |
| Size budget | `npm run test:size` |
| Contrast (WCAG 2.2 AA, 74 pairs) | `npm run contrast` |
| Generate test fixtures only | `npm run fixtures` |
| Regenerate brand icons | `npm run icons` |
| Build Chrome Extension (MV3) | `npm run build:extension` |
| Release archive | `npm run package:zip` |

E2E requires `ffmpeg` on PATH to synthesize media fixtures, and
`npm run test:package` needs `unzip` + `python3`. If `ffmpeg` is missing,
fixture generation **skips visibly** (never fakes a pass); install it. Node 20+
required (Node 24.23.0 verified). Playwright serves the production preview
build on `:4173` via `npm run preview -- --port 4173 --strictPort`
(`reuseExistingServer: true`); the dev server lives on `:5173` and is for
humans, not for the test suite.

## Layout

```
src/engine/            pure logic — import pipeline, renderers, exporters,
                       zip hardening, inpainting, gif encode, capabilities
src/features/          UI studios (image, video, gif, watermark, hub, settings)
src/design-system/     tokens + Radix wrappers (earthy minimal, light/dark)
src/app/               App shell, global stores
src/workers/           gif encoder + watermark inpainting (off-main-thread)
extensions/chrome/     isolated MV3 Chrome Extension Companion (`npm run build:extension`)
tests/unit/            engine correctness, security, packaging, store, extension unit tests
tests/e2e/             Playwright E2E specs (workflows, roundtrip, video, shell, mobile PWA, extension)
tests/fixtures/        GENERATED (gitignored) — `npm run fixtures` rebuilds
scripts/               fixtures, icons, size budget, contrast, packaging
docs/                  architecture, audit, review, remediation, research, release
```

src/engine is deliberately framework-free. It must never import React or a
feature module; features may import engine. src/workers are true module workers
— they are bundled as ES module chunks by the `worker: { format: 'es' }` line in
vite.config.ts. Do not change that to classic workers.

## Non-negotiable invariants

1. **Local-first.** Nothing uploads user media. `connect-src 'self' blob: data: ws:`
   in the dev CSP; production drops `ws:`. There are no external calls to remove.
2. **Preview = export.** Video frames render only through
   `drawVideoFrame()` (src/engine/video/video-frame.ts); images only through
   `renderImageDoc()` (src/engine/image/render.ts). One compositor, both paths —
   never write a second renderer "just for export" or preview.
3. **Honest limits.** Every long operation is bounded and cancellable, and
   failure to stay within limits is loud, not silent. The headline caps:
   import 50 MB / 40 MP / 8192px side for images, 2 GB streamed video,
   100 MB audio; render 40 MP; export 8K resolution / 30 min / 512 MB in-memory
   (disk-streamed uncapped); GIF 900 frames / 1280px side / 60 s; archive import
   512 MB entry / 1 GB total. Raise or lower a cap by editing the LIMITS
   constant — never by special-casing a call site.
4. **Deterministic media engines.** No `Math.random()` or `Date.now()` in the
   render / encode / inpaint paths — same input, same bytes out, which is what
   makes the encoder units pin output byte-for-byte. Project bookkeeping
   (createdAt/updatedAt, the crash heartbeat in src/engine/projects/io.ts)
   legitimately uses Date.now(); new non-determinism needs a reason like that.
   Schema changes bump `SCHEMA_VERSION` (currently 1) and ship a migration.
5. **Verified outputs.** Every export path re-decodes its output before
   delivery: `verifyOutput()` for video (src/engine/video/verify.ts),
   `verifyImageBlob()` for images. Never bypass these calls.
6. **Deterministic, hardened IO.** Archive import goes through
   src/engine/zip/hardened.ts only — it rejects data-descriptor entries,
   caps ratio, count, entry and total bytes. Never parse user archives with
   DOMParser or fflate directly.
7. **Storage keys.** IndexedDB database `forgestudio`, stores `projects`,
   `assets`, `thumbs`. Object store names are append-only across schema
   versions. OPFS appears only as a capability probe in Settings
   (capabilities/index.ts) — it is not used by any data path; the
   disk-streamed video export goes through the File System Access API
   (`showSaveFilePicker` + `createWritable`, with an atomic temp-swap commit
   in src/engine/video/output.ts).
8. **No secrets in client code** — there are none, and none may be added.

## Ground rules for changes

- Before starting work, run `npm ci && npm run typecheck && npm run test:unit`
  and note the result; report the same gates in your PR or reply.
- The bars to keep green: typecheck 0 errors; lint 0 errors 0 warnings; unit
  187/187; package 7/7; e2e 112/112 (56 Chromium + 56 Firefox); size 7/7 budgets
  (app core 400 KB, react 350, ui 250, media 800, misc 200, workers 40, total
  1500 — raw bytes, not gzip); contrast 74/74 pairs.
- E2E specs run the real workflows: 21-step video pipeline, 13 workflow specs,
  privacy, responsive, a11y. If your change alters behavior those specs pin
  down, update the spec alongside the change, in the same commit.
- `tests/fixtures/` is gitignored and generated. Never commit it; never edit a
  generated fixture directly — fix `scripts/generate-fixtures.js` instead.
- Keep new dependencies in line with the license audit
  (docs/research/LICENSE_AUDIT.md). MIT/Apache-2.0/BSD fine; anything copyleft
  or unknown-license must be flagged in that document first.
- Never weaken a gate to make a change pass. If a budget or spec blocks you,
  either fix the code or open the question — do not edit budgets silently.

## The full map

- `README.md` — product framing, verify-everything instructions
- `CONTRIBUTING.md` — the one-page ground rules (subset of this file)
- `QA-REPORT.md` — actual gate numbers from verification runs
- `RELEASE-CHECKLIST.md` — release gate tracker and founder follow-ups
- `SECURITY.md` — reporting policy (`GitHub Private Vulnerability Reporting` + `admin@forgegrowai.com`)
- `THIRD_PARTY_NOTICES.md` + `public/THIRD_PARTY_NOTICES.txt` — license inventory, MPL-2.0 source notice for `mediabunny` (bundled into `dist/` and linked in Settings)
- `vercel.json` — static Vite SPA routing and production HTTP security headers (`frame-ancestors 'none'`, CSP, HSTS, MIME/referrer/permissions)
- `docs/architecture/` — `OVERVIEW.md` and `SYSTEM-ARCHITECTURE.md`
- `docs/audit/` — specialist audits, `DEFECT-REGISTER.md`, `OPEN-SOURCE-RELEASE-DECISION.md`
- `docs/review/` — audit trail; `FEATURE_VERIFICATION_MATRIX.md` pairs every feature with the spec that verifies it
- `docs/remediation/` — `DEFECT-REGISTER.md` (D1–D16) historical record plus hardening link
- `docs/research/` — `LICENSE_AUDIT.md`
- Feature deep-dives live in the domain rules: `.agents/rules/` — video.md,
  image.md, watermark.md, gif.md, storage.md, testing.md, ui.md

## Product notes

- Design language: ForgeGrow Deep Forest + Warm Oat / Obsidian Espresso themes, Radix primitives,
  WCAG 2.2 AA contrast (74 pairs checked). All user-visible strings are in
  English by convention; keep new copy in that voice.
- Video export requires WebCodecs (Chromium/Firefox verified; WebKit 27.2
  smoke-verified for hub/Image/GIF with `WebCodecs=false` cleanly gated). The app probes real codec support via mediabunny configuration
  checks — never UA sniffing — and only offers encoders the browser actually
  has. AAC encoding is unavailable in Chromium/Firefox WebCodecs, so MP4 audio
  uses Opus, disclosed in the export dialog before export. Never promise an
  encode the browser cannot do.
- The watermark studio is for **authorized cleanup of visible marks on media
  you own**. It does not remove invisible provenance (SynthID / C2PA); the UI
  says so, and it must keep saying so.
- Version discipline: 1.3.1 is the current release. `npm run package:zip`
  rebuilds the archive; the version in package.json is the source of truth.

## Working agreements for agents

- Run the relevant gate before claiming any work is done; paste the actual
  command output, not a summary. Report failures honestly — this project's
  history (docs/remediation/) exists because someone once claimed a gate
  passed without running it, and the honest answer is always cheaper.
- Prefer editing an existing module over adding a parallel one. If you find
  yourself writing a second renderer, hasher, or importer, stop: the bug is
  upstream in the shared one.
- When you finish a task, update `docs/review/FEATURE_VERIFICATION_MATRIX.md`
  if you added or changed a feature, and add a row to the defect register
  entry you are fixing. Leave the audit trail better than you found it.
