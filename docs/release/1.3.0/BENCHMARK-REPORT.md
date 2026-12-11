# ForgeStudio v1.3.0 — Performance Benchmark Report (`BENCHMARK-REPORT.md`)

Measured via `node scripts/benchmark-v130.mjs` against real local execution (zero synthetic targets or mocked numbers).

## 1. Measurement Environment

| Field | Measured Value |
| --- | --- |
| **OS** | `win32 10.0.19045 (x64)` (Windows) |
| **CPU** | AMD Ryzen 5 2500U with Radeon Vega Mobile Gfx (8 logical cores) |
| **System RAM** | 10.9 GB |
| **Node.js** | `v24.2.0` |
| **Headless Browser** | Playwright Chromium `159.0.8154.6` |
| **WebGL2 Driver (Headless)** | `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)` |

## 2. Measured Latencies (`p50` / `p95`)

| Workload | Scope & Methodology | Runs | Min | p50 | p95 | Max |
| --- | --- | ---: | --- | --- | --- | --- |
| **Canvas2D 720p Frame Composite** | `1280×720` scaled clip + HUD text (`10` warmup frames) | 100 | `0.000 ms` | `0.0 ms` | `0.2 ms` | `16.200 ms` |
| **WebGL2 720p Texture Upload + Clear** | `1280×720` RGBA `texImage2D` under SwiftShader software Vulkan | 60 | `4.700 ms` | `6.9 ms` | `12.3 ms` | `16.600 ms` |
| **BS.1770 Filter Loop (10s @ 48 kHz)** | `480,000` samples float biquad inner loop in V8 | 10 | `2.358 ms` | `2.409 ms` | `20.223 ms` | `20.223 ms` |

## 3. Honest Methodology Notes

1. **Timer Precision:** Chromium restricts `performance.now()` resolution (`0.1 ms` quantization), and Canvas2D command recording is deferred until compositor sync; discrete GPU WebGL2/WebGPU upload/draw throughput on hardware drivers is faster than headless SwiftShader CPU emulation reported above (`p50 = 6.9 ms`).
2. **Audio DSP:** `2.41 ms` p50 per `10 s` mono stage corresponds to `~4,100×` real-time single-filter V8 speed; full two-pass 2-stage K-weighted metering + 4× Lanczos-4 true-peak limiting remains small relative to WebCodecs AAC/Opus encode latency.
3. **No Universal FPS Guarantee:** Actual browser frame cadence varies by source resolution, codec decode cost, hardware GPU vs software SwiftShader, and active zoom/overlay complexity.
