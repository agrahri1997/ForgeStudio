---
trigger: glob
globs: "tests/**, playwright.config.ts, scripts/generate-fixtures.js"
description: "Testing rules: fixture generation, visible skips, both browsers, the full gate list."
---

# Testing rules

## Fixtures are generated, never committed

`tests/fixtures/` is gitignored and rebuilt by `scripts/generate-fixtures.js`:
deterministic PNGs + project/zip fixtures (pure Node), then legal media
synthesized with ffmpeg, recorded in `tests/fixtures/media/manifest.json`.
Never edit a generated fixture directly — fix the generator. If `ffmpeg` is
missing, media fixtures are skipped **visibly** (the manifest records it);
never fake a pass. `npm run test:unit` and `test:e2e` regenerate fixtures
automatically; `test:e2e:only` skips generation and assumes they exist.

## The full gate list

A change is done when these pass (the same list the QA report uses):

```bash
npm run typecheck      # 0 errors
npm run lint           # 0 errors, 0 warnings
npm run test:unit      # 154/154 (12 files)
npm run test:package   # 7/7   (unzip + python)
npm run test:e2e       # 82/82 = 41 Chromium + 41 Firefox
npm run test:size      # 7/7 budgets (raw bytes)
npm run contrast       # 62/62 pairs WCAG 2.2 AA
```

`playwright.config.ts` declares explicit `projects:` — chromium AND firefox.
Single-browser runs: `--project=chromium` / `--project=firefox`. This was
once missing and Firefox coverage silently vanished; do not remove it.

## Known flake patterns (fixed once, stay fixed)

- **Dialog races**: e2e helpers scope queries to the open dialog
  (`confirmInDialog`), because a page-level query can re-click the trigger.
  Keep helpers dialog-scoped.
- **rAF responsiveness**: assert ≥10 samples with max gap < 800 ms — do not
  assert absolute sample counts; they measure headless rAF rate, not
  responsiveness.

## Spec map

`tests/e2e/`: `workflows.spec.ts` (17 real workflows incl. rotated crop, GIF encode, Watermark video export, `VideoStudio` unmount cleanup, privacy, limits), `project-roundtrip.spec.ts` (save/reopen, bundle),
`video-workflow.spec.ts` (21-step pipeline), `app-shell.spec.ts` (theme, a11y, navigation, notices endpoint). The privacy spec blocks ALL external requests — any new
network code fails it, by design.
