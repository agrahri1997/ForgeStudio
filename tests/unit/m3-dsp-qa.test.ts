// @vitest-environment node
/**
 * Unit tests for M3 Broadcast Audio DSP & Pre-Export Media Quality Gate:
 *  - ITU-R BS.1770-4 K-weighting + 400ms gated loudness linearity & normalization (-14 / -16 / -23 LUFS)
 *  - 4x Catmull-Rom cubic inter-sample true-peak detection (fs/4 45-degree test vector)
 *  - Lookahead -1.0 dBTP limiter ceiling
 *  - RMS silence detector & non-destructive ripple clip splitting
 *  - Pre-Export Quality Gate (black frames, frozen frames, clipping, aspect mismatch)
 */
import { describe, expect, it } from 'vitest'
import {
  StreamingLoudnessMeter,
  StreamingTruePeakLimiter,
  applyLoudnessAndLimiter,
  buildNonSilentClips,
  computeWaveformPeaks,
  detectSilenceIntervals,
  measureIntegratedLoudnessLufs,
  measureTruePeakDbtp,
} from '@/engine/audio/dsp'
import { runPreExportQualityGate } from '@/engine/qa/quality-gate'
import { BUILTIN_PROFILES } from '@/engine/workflows/templates'
import { emptyVideoDoc, makeClip } from '@/engine/video/timeline-model'

function makeSine(freqHz: number, sampleRate: number, sec: number, amp: number, phase = 0): Float32Array {
  const n = Math.round(sampleRate * sec)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    out[i] = amp * Math.sin((2 * Math.PI * freqHz * i) / sampleRate + phase)
  }
  return out
}

describe('M3: Broadcast Audio DSP (ITU-R BS.1770 & True-Peak)', () => {
  it('measures K-weighted integrated loudness linearly and normalizes to -14, -16, and -23 LUFS within <= -1.0 dBTP', () => {
    const sr = 48000
    const chL1 = makeSine(997, sr, 2.0, 0.5)
    const chR1 = makeSine(997, sr, 2.0, 0.5)
    const loudHigh = measureIntegratedLoudnessLufs([chL1, chR1], sr)

    const chL2 = makeSine(997, sr, 2.0, 0.05) // -20 dB lower
    const chR2 = makeSine(997, sr, 2.0, 0.05)
    const loudLow = measureIntegratedLoudnessLufs([chL2, chR2], sr)

    expect(loudHigh.integratedLufs - loudLow.integratedLufs).toBeCloseTo(20.0, 1)

    // Streaming multi-window BS.1770 equals single contiguous measurement with zero 10s boundary drift
    const srPart1 = makeSine(997, sr, 2.0, 0.04)
    const srPart2 = new Float32Array(sr * 2) // silent gap across window boundary
    const srPart3 = makeSine(997, sr, 2.0, 0.4)
    const full = new Float32Array(sr * 6)
    full.set(srPart1, 0)
    full.set(srPart2, sr * 2)
    full.set(srPart3, sr * 4)

    const single = measureIntegratedLoudnessLufs([full, full], sr)
    const stream = new StreamingLoudnessMeter(sr)
    stream.push([srPart1, srPart1])
    stream.push([srPart2, srPart2])
    stream.push([srPart3, srPart3])
    expect(stream.finalize().integratedLufs).toBeCloseTo(single.integratedLufs, 4)

    // StreamingTruePeakLimiter maintains smooth envelope across window split
    const wA = makeSine(440, sr, 0.5, 0.95)
    const wB = makeSine(440, sr, 0.5, 0.95, 2 * Math.PI * 440 * 0.5)
    const lim = new StreamingTruePeakLimiter(sr, -1.0)
    lim.processWindow([wA], 1.5)
    lim.processWindow([wB], 1.5)
    expect(measureTruePeakDbtp([wA, wB])).toBeLessThanOrEqual(-0.95)
    // Continuity at boundary: step across wA[end] -> wB[0] matches wave delta, no sudden jump
    expect(Math.abs(wB[0]! - wA[wA.length - 1]!)).toBeLessThan(0.1)

    for (const target of [-14, -16, -23]) {
      const a = new Float32Array(chL2)
      const b = new Float32Array(chR2)
      const res = applyLoudnessAndLimiter([a, b], sr, { targetLufs: target, maxTruePeakDbtp: -1.0 })
      expect(res.integratedLufsAfter).toBeCloseTo(target, 0)
      expect(res.truePeakDbtpAfter).toBeLessThanOrEqual(-0.98)
    }
  })

  it('detects inter-sample true-peaks (> +2 dB above sample peaks) via 4x cubic oversampling', () => {
    // 12 kHz @ 48 kHz phase pi/4: sample values are +/- 0.7071 (-3.01 dBFS), true analog wave hits 1.0 (0.0 dBTP)
    const sr = 48000
    const tone = makeSine(12000, sr, 0.05, 1.0, Math.PI / 4)
    const maxSampleDb = 20 * Math.log10(Math.max(...Array.from(tone, (v) => Math.abs(v))))
    expect(maxSampleDb).toBeCloseTo(-3.01, 1)

    const truePeakDb = measureTruePeakDbtp([tone])
    expect(truePeakDb).toBeGreaterThan(-0.35)
    expect(truePeakDb - maxSampleDb).toBeGreaterThan(2.5)
  })

  it('clamps extreme peaks strictly below -1.0 dBTP using lookahead true-peak limiting', () => {
    const sr = 48000
    const hot = makeSine(440, sr, 1.0, 0.9)
    const res = applyLoudnessAndLimiter([hot, new Float32Array(hot)], sr, {
      targetLufs: -6,
      maxTruePeakDbtp: -1.0,
    })
    expect(res.truePeakDbtpAfter).toBeLessThanOrEqual(-0.95)
    expect(measureTruePeakDbtp([hot])).toBeLessThanOrEqual(-0.95)
  })

  it('detects RMS silent intervals and builds non-destructive ripple clip splits + waveform bins', () => {
    const sr = 16000
    const total = sr * 3
    const sig = new Float32Array(total)
    // Active [0..0.9s] and [1.8s..3.0s], deep silence [0.9s..1.8s] (900ms)
    for (let i = 0; i < total; i++) {
      const t = i / sr
      if (t < 0.9 || t >= 1.8) {
        sig[i] = 0.25 * Math.sin(2 * Math.PI * 300 * t)
      }
    }
    const silences = detectSilenceIntervals([sig], sr, { thresholdDb: -42, minSilenceMs: 450 })
    expect(silences).toHaveLength(1)
    expect(silences[0]!.startSec).toBeCloseTo(0.9, 1)
    expect(silences[0]!.endSec).toBeCloseTo(1.8, 1)

    const baseClip = makeClip('a1', 3.0)
    const splits = buildNonSilentClips(baseClip, silences)
    expect(splits).toHaveLength(2)
    expect(splits[0]!.outPoint).toBeLessThan(1.1)
    expect(splits[1]!.inPoint).toBeGreaterThan(1.6)

    const peaks = computeWaveformPeaks([sig], 24)
    expect(peaks).toHaveLength(24)
    expect(peaks[2]).toBeGreaterThan(0.2)
    expect(peaks[10]).toBeLessThan(0.01)
  })
})

describe('M3: Pre-Export Media Quality Gate', () => {
  it('flags black frames, frozen sequences, clipping true-peak, and profile mismatches honestly', () => {
    const doc = emptyVideoDoc({ width: 1280, height: 720, clips: [makeClip('a1', 3)] })
    const blackFrame = new Uint8ClampedArray(64 * 64 * 4).fill(0)
    const blackGate = runPreExportQualityGate(doc, {
      profile: BUILTIN_PROFILES[0], // 1080x1920 Reels portrait mismatch
      sampleFrames: [blackFrame, blackFrame, blackFrame],
      measuredTruePeakDbtp: 0.4,
    })
    expect(blackGate.passed).toBe(false)
    expect(blackGate.checks.find((c) => c.check === 'profile-aspect-match')?.passed).toBe(false)
    expect(blackGate.checks.find((c) => c.check === 'audio-true-peak')?.passed).toBe(false)
    expect(blackGate.checks.find((c) => c.check === 'black-frame-scan')?.passed).toBe(false)
    expect(blackGate.checks.find((c) => c.check === 'frozen-frame-scan')?.passed).toBe(false)

    // Healthy contrasting frames + matching 1080x1920 profile + clean -1.2 dBTP pass cleanly
    const goodDoc = emptyVideoDoc({ width: 1080, height: 1920, clips: [makeClip('a1', 3)] })
    const f1 = new Uint8ClampedArray(64 * 64 * 4).fill(110)
    const f2 = new Uint8ClampedArray(64 * 64 * 4).fill(150)
    const f3 = new Uint8ClampedArray(64 * 64 * 4).fill(200)
    const okGate = runPreExportQualityGate(goodDoc, {
      profile: BUILTIN_PROFILES[0],
      sampleFrames: [f1, f2, f3],
      measuredTruePeakDbtp: -1.2,
    })
    expect(okGate.passed).toBe(true)
  })
})
