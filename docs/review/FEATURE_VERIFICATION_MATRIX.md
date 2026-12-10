# Feature Verification Matrix

Legend: ✅ verified by automated test · 👁 verified manually / browser visual walk · ⚠ known limitation (documented, never claimed)

| Feature | Unit | E2E | Notes |
| --- | --- | --- | --- |
| Project create/autosave/recover | ✅ | ✅ | `project-store.test.ts` (revision serialization & drag coalescing) + round-trip matrix 7/7 + heartbeat recovery |
| Project ZIP export/import (embedded media) | ✅ | ✅ | `project-io-security.test.ts` 7/7 (MIME/SVG/dimensions/missing-entry/asset-re-ID) + bundle round-trip spec |
| Project JSON import (corrupt / future schema / references media) | ✅ | ✅ | 16 MB pre-parse limit + dedicated clear messages per case |
| Full local data wipe | — | ✅ | verified down to empty object stores with discard-on-close & media cleanup |
| Import validation (bad PNG, SVG, HEVC, truncated, corrupt MP4) | ✅ | ✅ | classify + unsigned PNG + 14-bit WebP + disguised SVG preflight |
| Import dedup (SHA-256, incremental) | ✅ | — | NIST vectors; zero-copy worker transfer; 500 MB benchmark (8 MB reads); project-asset linking fixed |
| Image header preflight (bomb rejection) | ✅ | ✅ | 30000×30000 PNG rejected pre-decode `<5s` |
| Image crop (8 orientations) / adjust / layers / shortcuts | ✅ | ✅ | `image-render.test.ts` (17 tests) + workflow A & A2 (rotated 90° crop + `Ctrl+Z`/`Ctrl+Y`) |
| Image export PNG/JPEG/WebP | ✅ | ✅ | `40 MP` render cap + `verifyImageBlob()` download verified |
| Video: full 21-step workflow (import MP4+WebM → edit → export) | — | ✅✅ | Chromium + Firefox; outputs verified by ffprobe/ffmpeg/PIL |
| Video native playback, audio preview + unmount cleanup | — | ✅ | `audioGainAt` envelopes + `releasePreviewMedia()` verified on unmount (`D10`) |
| Video timeline trim/split/reorder | ✅ | ✅ | timeline-model 24 cases + workflow steps |
| Video export MP4 (disk-streamed) | ✅ | ✅✅ | FSA path, flat memory; partial file discarded on cancel |
| Video export WebM (bounded memory) | ✅ | ✅✅ | Paged 1 MB sink (`openMemorySink`), 512 MB cap; honest no-picker messaging |
| Audio in exports | — | ✅✅ | opus-in-mp4 substitution disclosed pre-export; clip + audio track fades; silence/black audits clean |
| Export cancellation + recovery | ✅ | ✅✅ | cancel mid-run (`output.cancel()` + partial discarded), re-export after cancel |
| GIF frames/limits + worker encode | ✅ | ✅ | `planGif` + `GifEncoderClient.cancel()` tests + D2 real multi-frame GIF encode & download |
| Watermark authorization gate | — | ✅ | blocked-without-auth spec; required for both image & video cleanup |
| Watermark inpaint (image + video preview & export) | ✅ | ✅✅ | 8px padded context + temporal blend, 12.6 MP worker responsiveness (`max < 800 ms`), video mode first-frame preview & WebCodecs export, sole-asset removal schema preservation (`WM-ASSET-01`) |
| ZIP security (bomb/ratio/traversal/dup/ZIP64/descriptor/encrypted) | ✅ | — | `zip-hardened.test.ts` (12) + `zip-security.test.ts` (13) incl. `\`/`..`/prototype-key & remaining-total byte caps |
| Source archive integrity (real DEFLATE, DOS mtimes) | ✅ | ✅ | `package-source.test.ts` 7/7: `unzip -t` + Python `testzip` + DOS year check + SHA-256 + intended-set check |
| Schema validation (`zod@4.6.7`, `jitless: true`) | ✅ | ✅ | 9 unit cases + strict CSP verified |
| Privacy (no external requests) | — | ✅✅👁 | asserted on Chromium, Firefox, desktop Chrome DevTools MCP (`:5173`), and live Vercel production (`forgestudio-six.vercel.app`) |
| Responsive 360/768/1440 + mobile studio/tool nav | — | ✅👁 | per-studio overflow guards + `<768px` nav + `<1024px` Image tools/inspector drawers + `min-h-10 flex-wrap` mobile toolbar fix |
| Keyboard shortcuts (`Ctrl+Z/Y`, `Space`, `Delete`, tool keys) | — | ✅ | workflow & rotated-crop specs + dialog guards |
| prefers-reduced-motion | — | ✅ | transitions collapse |
| Contrast WCAG 2.2 AA | — | ✅ | `62/62` pairs, light + dark (incl. `border-strong on surface`) |
| Size budgets | — | ✅ | `7/7` raw budgets unmodified (`total 1238.5 / 1500 KB`) |
| Open-source notices (`THIRD_PARTY_NOTICES.txt` + MPL-2.0) | — | ✅👁 | Settings link + HTTP `200 OK` verified on both local preview and Vercel origin |

Browser coverage (reproducible):
- Chromium (Playwright headless, `41/41` E2E specs pass — WebCodecs video, Image, Watermark image+video, GIF, IDB, FSA picker) + Live Desktop Chrome DevTools MCP (`http://localhost:5173/` and `https://forgestudio-six.vercel.app/`, `0` console/failed/external requests).
- Firefox 159.0 (Playwright headless, `41/41` E2E specs pass — WebCodecs video w/ Opus-in-MP4 & bounded memory fallback, Image, Watermark, GIF, IDB).
- WebKit 27.2 (Playwright Windows smoke probe: hub, Settings capability detection, Image Studio + GIF Maker worker encode pass with `0` errors after IDB Blob fallback; `WebCodecs=false` & `OffscreenCanvas=false` honestly detected and gated). macOS/iOS Safari not interactively tested (`⚠`).
