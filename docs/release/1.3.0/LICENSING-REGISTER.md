# ForgeStudio 1.3.0 — Licensing Register (`LICENSING-REGISTER.md`)

- **License Target:** MIT (`LICENSE`, Copyright (c) 2026 ForgeGrow AI)
- **Approved License Allowlist:** `MIT`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, `ISC`, `0BSD`, `MPL-2.0` (Larger Work unmodified dependency only).
- **Disallowed:** `GPL-*`, `AGPL-*`, unverified copy-paste snippets, proprietary codecs/fonts/models.

## Separate Audits by Asset Category

| Category | Item / Module | License | Verification & Obligations |
| --- | --- | --- | --- |
| **Lockfile Runtime Deps** | Existing `22` direct (`62` runtime transitive, `255` dev) per `docs/research/LICENSE_AUDIT.md` | `MIT`, `ISC`, `0BSD`, `MPL-2.0` (`mediabunny@1.66.5`) | **Zero new npm dependencies** added in `v1.3.0`. Header updated to `FORGESTUDIO 1.3.0` in `public/THIRD_PARTY_NOTICES.txt`. |
| **First-Party Code** | `CommandBus`, `MediaResourceManager`, `UnifiedSceneGraph`, `.fs*.json` schemas, BS.1770 Audio DSP, WebGPU/WebGL2/Canvas2D shaders & backends, MV3 Chrome Extension | `MIT` (clean-room first-party) | Clean-room implementation using standard Web APIs (`WebGPU`, `WebGL2`, `Canvas2D`, `OfflineAudioContext`, `Chrome MV3`). |
| **Fonts** | System UI & Mono CSS font stacks (`--font-sans`, `--font-mono`) | OS System Fonts | Zero external CDN or third-party font binaries bundled. |
| **Codecs & Binary Engines** | Browser WebCodecs (`H.264/VP9/VP8/AV1`, `Opus/AAC`) + `mediabunny@1.66.5` JS/TS demux/mux | Browser Native + `MPL-2.0` | Zero custom WASM binaries or ffmpeg.wasm bundles; `mediabunny` MPL-2.0 source pointer preserved in `/THIRD_PARTY_NOTICES.txt`. |
| **Icons** | `lucide-react@1.89.0` + `public/icons/*` + extension icons from `scripts/generate-icons.js` | `ISC` / Feather `MIT` / First-party `MIT` | Generated/bundled clean-room ForgeGrow brand squircle PNGs. |
