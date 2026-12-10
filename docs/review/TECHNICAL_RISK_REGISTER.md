# Technical Risk Register

| # | Risk | Severity | Mitigation (in code) | Verified by |
| --- | --- | --- | --- | --- |
| 1 | Zip bombs / lying headers on project import | High | `extractZipLimited`: entry count, per-entry, total, ratio caps; declared+actual sizes | zip-hardened tests |
| 2 | Path traversal in archive entries | High | `safeEntryName` rejects `..`, absolute, NUL | zip tests |
| 3 | Media bytes leaving device | High | CSP + zero-egress e2e asserts | privacy specs |
| 4 | SVG script/XXE | Medium | SVG import rejected | classify tests + e2e |
| 5 | Memory blowup on huge GIFs | Medium | 900-frame/1280px/60s caps; streaming worker | planGif tests |
| 6 | Unbounded audio mixdown | Medium | 10s windowed OfflineAudioContext mixdown | export.ts design |
| 7 | Buffer accumulation on export | Medium | capped in-memory target with explicit limit | export.ts |
| 8 | Codec unavailability | Medium | capability probing, disabled formats, honest errors | B workflow + Settings |
| 9 | Preview/export divergence | High | single compositor (`drawVideoFrame`) | by construction |
| 10 | Flicker in video cleanup | Low | temporal smoothing blend | code path; NOT tested in browser (no Veo fixture) |
| 11 | IDB schema growth | Medium | schemaVersion literal + future rejection | schema tests |
| 12 | Watermark misuse | Policy | authorization gate + rights confirmation, stored `authorizedAt` | e2e gate spec |
