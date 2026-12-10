# Open-Source License & Compliance Audit — ForgeStudio 1.0.1

- **Audit Date**: 2026-12-10
- **Audited Source Tree**: `c:\Product\ForgeVedio editor\ForgeStudio-1.0.1-Source`
- **Declared Product & Version**: ForgeStudio `1.0.1` by ForgeGrow AI (`MIT`)
- **Auditor Role**: Agent G — Open-Source and License Compliance Engineer

---

## 1. Executive Audit Summary

1. **MIT Ownership & Source Cleanliness**: All ForgeStudio first-party source code (`src/`, `scripts/`, `tests/`, `docs/`) and generated brand assets are original works owned by **ForgeGrow AI** under the **MIT License** (`LICENSE`). Zero GPL, AGPL, SSPL, LGPL, proprietary, or unknown-license dependencies exist across all **317 lockfile packages**.
2. **MIT Distribution Viability**: **Legally and technically supportable.** `mediabunny@1.66.5` (`MPL-2.0`, no Exhibit B) is consumed unmodified from npm and combined as a Larger Work under MPL-2.0 §3.3, allowing ForgeStudio's own code to remain MIT.
3. **Compliance Gaps Identified in Baseline 1.0.1 (Resolved in Phase 4):**
   - `SECURITY.md` carried a `PENDING FOUNDER ACTION` hold blocking public release.
   - `THIRD_PARTY_NOTICES.md` inaccurately claimed full texts lived in `docs/research/LICENSE_AUDIT.md`, misstated MPL-2.0 §3.2(a) obligations for Executable Form (`dist/`), and omitted `lucide-react`'s embedded Feather `MIT` notice (`Copyright (c) 2013-present Cole Bemis`), `tslib` (`0BSD`), runtime transitive MIT deps, and dev-only non-MIT deps (`lightningcss` `MPL-2.0`, `caniuse-lite` `CC-BY-4.0`, `BlueOak-1.0.0`).
   - Built `dist/` distributions lacked bundled third-party / MPL-2.0 §3.2(a) notices (`public/THIRD_PARTY_NOTICES.txt` + Settings link).
   - Missing governance artifacts (`CODE_OF_CONDUCT.md`, `CHANGELOG.md`, `.github/` templates/CI, `CONTRIBUTING.md` inbound=outbound MIT clause) and `package-lock.json` version drift (`1.0.0` vs `1.0.1`).

---

## 2. First-Party Authorship & Bundled Asset Provenance

- **First-party code:** `LICENSE` (`Copyright (c) 2026 ForgeGrow AI`, canonical 21-line MIT), `package.json` (`"license": "MIT"`, `"private": true`), `src/engine/media/sha256.ts` (clean-room NIST FIPS 180-4), `src/engine/watermark/inpaint-core.ts` & `regions.ts` (classical signal processing & normalized corner starting rectangles; no calibrated masks or third-party code).
- **Bundled assets:** `public/icons/{favicon.svg,favicon-32.png,favicon-192.png,apple-touch-180.png}` are 100% original assets generated deterministically by `scripts/generate-icons.js` (pure Node). `src/design-system/main.css` uses system font stacks (`ui-sans-serif`, `ui-monospace`) with zero bundled third-party font files.

---

## 3. Complete Dependency & Lockfile Inventory (317 Packages)

Audited all `317` packages in `package-lock.json` (`38` direct + `279` transitive; `62` runtime + `3 devOptional` type-only + `252` dev-only):

| Exact SPDX License | Total | Runtime | Dev / `devOptional` | Packages & Compliance Notes |
| --- | ---: | ---: | ---: | --- |
| `MIT` | **254** | **59** | **195** | Runtime: `react`, `react-dom`, `zustand`, `zod`, `fflate`, `gifenc`, 14 direct + 23 transitive `@radix-ui/*`, 4 `@floating-ui/*`, `react-remove-scroll*`, `react-style-singleton`, `use-*`, `get-nonce`, `detect-node-es`, `scheduler`, `@types/dom-*`. |
| `Apache-2.0` | **20** | **0** | **20** | Dev-only: `@playwright/test`, `typescript`, `@eslint/*`, `@humanfs/*`, `@humanwhocodes/*`, `playwright*`, `eslint-visitor-keys`, `expect-type`, `baseline-browser-mapping`, `detect-libc`, `xml-name-validator`. |
| `MPL-2.0` | **13** | **1** | **12** | Runtime: `mediabunny@1.66.5` (unmodified npm dep; no Exhibit B). Dev-only: `lightningcss@1.33.0` + 11 optional native platform binaries. |
| `ISC` | **12** | **1** | **11** | Runtime: `lucide-react@1.89.0` (contains both `ISC` Lucide notice and `MIT` Feather notice). Dev-only: `picocolors`, `semver`, `which`, `saxes`, `flatted`, `glob-parent`, `isexe`, `lru-cache@5`, `yallist`, `electron-to-chromium`. |
| `BSD-2-Clause` | **8** | **0** | **8** | Dev-only: `entities`, `eslint-scope`, `espree`, `esrecurse`, `estraverse`, `esutils`, `uri-js`, `webidl-conversions`. |
| `BlueOak-1.0.0` | **4** | **0** | **4** | Dev-only: `@isaacs/nonrecursive-glob-match`, `graceful-fs`, `lru-cache@11`, `minimatch@11`. |
| `BSD-3-Clause` | **3** | **0** | **3** | Dev-only: `esquery`, `source-map-js`, `tough-cookie`. |
| `0BSD` | **2** | **1** | **1** | Runtime transitive: `tslib@2.9.1`. Dev optional: `tslib@2.8.1`. |
| `CC-BY-4.0` | **1** | **0** | **1** | Dev-only: `caniuse-lite@1.0.30001832` (via ESLint/Babel/Browserslist; never bundled into `dist/` or runtime). |
| Unknown / GPL / AGPL / LGPL | **0** | **0** | **0** | None. |

---

## 4. Specific License Obligations

- **MPL-2.0 (`mediabunny@1.66.5`, runtime):** Larger Work rule (§3.3) permits MIT licensing of ForgeStudio's own code. Source-only distribution excludes `node_modules/`. Executable Form (`dist/` bundle on Vercel or ZIP) MUST include clear notice of MPL-2.0 applicability and where recipients can obtain `mediabunny@1.66.5` Source Code Form and the MPL-2.0 license text (§3.1, §3.2(a)).
- **ISC + MIT (`lucide-react@1.89.0`, runtime):** Must retain both Lucide (`ISC`) and Feather (`MIT`, `Copyright (c) 2013-present Cole Bemis`) notices in `THIRD_PARTY_NOTICES.md` and `dist/` notices.
- **CC-BY-4.0 (`caniuse-lite`, dev-only) & `lightningcss` (`MPL-2.0`, dev-only) & `BlueOak-1.0.0` (dev-only):** Build/lint-time only; never bundled into `dist/` or `src/`, triggering no runtime distribution obligations (must never be promoted to runtime `dependencies`).
- **0BSD (`tslib@2.9.1`):** Zero notice requirement.
