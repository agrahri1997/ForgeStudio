# Third-Party Notices

ForgeStudio (`2.1.0`) is authored by **ForgeGrow AI** under the [MIT License](LICENSE). It incorporates third-party open-source packages whose copyright notices and license obligations are documented below and also distributed in built releases at [`public/THIRD_PARTY_NOTICES.txt`](public/THIRD_PARTY_NOTICES.txt).

Complete license compliance analysis across all 317 lockfile packages is maintained in [`docs/research/LICENSE_AUDIT.md`](docs/research/LICENSE_AUDIT.md).

---

## Runtime Dependencies Bundled in Application Builds

### 1. `mediabunny` (`1.66.5`) — **Mozilla Public License 2.0 (`MPL-2.0`)**
- Copyright (c) 2026-present, Vanilagy and contributors
- Repository: <https://github.com/Vanilagy/mediabunny>
- Homepage: <https://mediabunny.dev/>
- License text: <https://mozilla.org/MPL/2.0/>
- **MPL-2.0 Larger Work & Executable Form Notice (§3.2(a), §3.3):** ForgeStudio consumes unmodified `mediabunny@1.66.5` from npm alongside MIT-licensed original code as a **Larger Work**. ForgeStudio's original files remain MIT licensed. Complete Source Code Form for `mediabunny@1.66.5` is available upstream at <https://github.com/Vanilagy/mediabunny> (tag/version `v1.66.5`) and from npm (<https://www.npmjs.com/package/mediabunny/v/1.66.5>).

---

### 2. `lucide-react` (`1.89.0`) — **ISC License** (with **MIT** Feather Icons subset)
- ISC Notice: `Copyright (c) 2026 Lucide Icons and Contributors`
- Upstream Feather Subset (`MIT`): `Copyright (c) 2013-present Cole Bemis` (see upstream `node_modules/lucide-react/LICENSE` for exact icon list).

```text
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

---

### 3. Direct & Transitive **MIT** Runtime Packages
Each package below requires preserving its copyright notice and MIT permission notice in source and binary distributions:

- `react` (`19.3.1`), `react-dom` (`19.3.1`), `scheduler` (`0.28.0`) — Copyright (c) Meta Platforms, Inc. and affiliates.
- `zustand` (`5.1.0`) — Copyright (c) 2019 Paul Henschel.
- `zod` (`4.6.7`) — Copyright (c) 2025 Colin McDonnell.
- `fflate` (`0.8.4`) — Copyright (c) 2026 Arjun Barrett.
- `gifenc` (`1.0.3`) — Copyright (c) 2017 Matt DesLauriers.
- `@radix-ui/react-*` (`checkbox`, `dialog`, `dropdown-menu`, `label`, `popover`, `progress`, `scroll-area`, `select`, `separator`, `slider`, `switch`, `tabs`, `toggle-group`, `tooltip`, plus transitive `@radix-ui/*`) — Copyright (c) 2022 WorkOS.
- `@floating-ui/core` (`1.8.0`), `@floating-ui/dom` (`1.8.0`), `@floating-ui/react-dom` (`2.1.9`), `@floating-ui/utils` (`0.2.12`) — MIT.
- `react-remove-scroll` (`2.7.2`), `react-remove-scroll-bar` (`2.3.8`), `react-style-singleton` (`2.2.3`), `use-callback-ref` (`1.3.3`), `use-sidecar` (`1.1.3`), `detect-node-es` (`1.1.0`), `get-nonce` (`1.0.1`) — MIT.
- `@types/dom-mediacapture-transform` (`0.1.12`), `@types/dom-webcodecs` (`0.1.13`) — MIT.

```text
Standard MIT Permission Notice (applies to each copyright holder above):

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

---

### 4. Runtime Package under **0BSD**
- `tslib` (`2.9.1`) — Copyright (c) Microsoft Corporation (0BSD).

---

## Development, Build & Test Dependencies (`devDependencies`)

Development-only packages in `package-lock.json` are used solely for build, lint, typechecking, and test automation and are **not** bundled into runtime output (`dist/`). All 255 dev / devOptional packages carry verified permissive or build-tool licenses (`MIT`: 195, `Apache-2.0`: 20 incl. `typescript` and `@playwright/*`, `MPL-2.0`: 12 [`lightningcss` + optional binaries], `ISC`: 11, `BSD-2-Clause`: 8, `BlueOak-1.0.0`: 4, `BSD-3-Clause`: 3, `0BSD`: 1 [`tslib@2.8.1`], `CC-BY-4.0`: 1 [`caniuse-lite@1.0.30001832`]).

## Clean-Room Algorithm & Optional Local Model Notices

ForgeStudio `2.1.0` includes zero bundled neural model weights. Optional local models listed in `src/engine/models/registry.ts` are fetched only on explicit user opt-in and verified by SHA-256 checksum inside OPFS:

### 5. Real-ESRGAN Compact Architecture (`realesr-animevideov3`, `realesr-general-x4v3`) — **BSD-3-Clause**
- Copyright (c) 2021, Xintao Wang (xinntao/Real-ESRGAN)
- Upstream repository: <https://github.com/xinntao/Real-ESRGAN>
- `REALESR_COMPACT_LAYER_WGSL` in `src/engine/render/video-upscaler.ts` is a clean-room WGSL implementation of compact 3×3 convolution + LeakyReLU residual layers compatible with BSD-3-Clause `SRVGGNetCompact` architectures. Optional ONNX weight manifests are commit-pinned and SHA-256 verified before local use.

### 6. Edge-Directed Super-Resolution Concepts — **MIT**
- Inspired by clean-room gradient-directed upscaling techniques such as Anime4K (Copyright (c) 2019-2021 bloc97, MIT License).
- `EDGE_DIRECTED_2X_WGSL` and `cpuEdgeDirected2xBackend` in `src/engine/render/video-upscaler.ts` are original clean-room implementations authored under ForgeStudio's MIT license.

### 7. MI-GAN (`migan-inpaint-v2-onnx`) — **MIT** (Optional OPFS Manifest Only)
- Copyright (c) 2023 Picsart AI Research (`Picsart-AI-Research/MI-GAN`, ICCV 2023, MIT License).
- Upstream repository: <https://github.com/Picsart-AI-Research/MI-GAN>
- Commit-pinned ONNX manifest (`CardAnvilModels/MI-GAN-ONNX` @ `9c2a4615bb12ab02b90f13cd5ea2db14bf5bc9d2`, `28,079,181 B`, SHA-256 verified) registered in `src/engine/models/registry.ts`; zero weights bundled in ForgeStudio. Classical Criminisi exemplar filling and reverse optical alpha remain the instant zero-download default.

## First-Party Assets

- `public/icons/{favicon.svg,favicon-32.png,favicon-192.png,apple-touch-180.png}` — Original ForgeGrow AI assets generated deterministically by `scripts/generate-icons.js`.
- System UI font stack (`ui-sans-serif`, `ui-monospace`) — zero third-party web font files bundled.
