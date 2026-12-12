# Contributing to ForgeStudio

Thank you for helping improve ForgeStudio. All original ForgeStudio code is authored under the [MIT License](LICENSE) by ForgeGrow AI.

## Core Principles

Every contribution must preserve ForgeStudio's non-negotiable architectural invariants:

1. **Local-first & zero network egress:** Do not add analytics, telemetry, SaaS APIs, external fonts/CDNs, backend dependencies, or account requirements. Keep `npm run test:e2e` privacy tests green.
2. **Same-origin network-first app shell:** ForgeStudio uses a lightweight production-only `public/sw.js` (`forgestudio-shell-1.3.2`) strictly for same-origin offline shell launch — never cache third-party origins or bypass version eviction against newer IndexedDB schemas.
3. **Single shared compositor:** All preview and export paths render solely through `drawVideoFrame()` (`src/engine/video/video-frame.ts`) and `renderImageDoc()` (`src/engine/image/render.ts`). Do not introduce a parallel renderer.
4. **Honest limits & verified exports:** Enforce `LIMITS` uniformly at boundaries (do not bypass `verifyOutput` or `verifyImageBlob`, and never parse untrusted archives outside `src/engine/zip/hardened.ts`).
5. **Deterministic media pipelines:** Avoid `Math.random()` or `Date.now()` in render, encode, hash, and inpaint code paths.
6. **Clean framework boundary:** `src/engine/` must remain free of React and UI imports.

## Local Development Setup

**Prerequisites:** Node 20+ (tested on Node 24.2), npm 10+, `ffmpeg` on `PATH` (for media test fixture generation), and `unzip` (available via Git for Windows or OS packages for packaging tests).

```bash
npm ci
npm run dev
```

## Verification Gates

Run all relevant quality gates before submitting a pull request:

```bash
npm run typecheck      # Strict TypeScript check (0 errors)
npm run lint           # ESLint (0 errors, 0 warnings)
npm run contrast       # WCAG 2.2 AA contrast verification
npm run test:size      # 3-tier production bundle raw-byte budgets (450 / 680 / 800 / 2500 KB)
npm run test:unit      # Vitest suite (auto-generates ffmpeg fixtures)
npm run test:package   # Deterministic source archive & manifest checks
npm run test:e2e       # Playwright E2E suite (Chromium & Firefox)
```

Do not weaken bundle size thresholds (`scripts/check-size.js`), relax CSP directives, skip verification assertions, or downgrade licenses.

## Contribution Licensing (Inbound = Outbound)

By submitting a pull request or patch to this repository, you confirm that you have the legal right to contribute the work and agree that your contributions are licensed under the project's [MIT License](LICENSE). Any new third-party dependencies must use permissive licenses compatible with MIT (e.g., MIT, BSD, ISC, Apache-2.0, 0BSD) and must be documented in `docs/research/LICENSE_AUDIT.md`, `THIRD_PARTY_NOTICES.md`, and `public/THIRD_PARTY_NOTICES.txt`.

## Ground Rules

- Add regression tests for every bug fix or behavior change.
- Update `docs/review/FEATURE_VERIFICATION_MATRIX.md` and `docs/audit/DEFECT-REGISTER.md` when fixing defects or adding features.
- Keep pull requests focused and reviewable, and report exact command results in your PR description.
