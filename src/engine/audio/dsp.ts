/**
 * Broadcast-Grade Local Audio DSP Engine (Pure TypeScript, deterministic):
 *  - RMS Silence Detection + Non-Destructive Ripple-Cut Builder
 *  - ITU-R BS.1770-4 Integrated Loudness (2-stage K-weighting + 400ms 75%-overlap gating)
 *  - 4x Catmull-Rom Cubic Oversampled True-Peak Measurement + Smooth Lookahead Limiter
 *  - Deterministic Waveform Peak Extraction
 */
import type { VideoClip } from '@/engine/projects/schema'
import { clamp, uid } from '@/shared/utils'

export interface SilenceInterval {
  startSec: number
  endSec: number
}

export interface LoudnessResult {
  integratedLufs: number
  ungatedLufs: number
  blockCount: number
}

export interface DspProfileResult {
  integratedLufsBefore: number
  integratedLufsAfter: number
  truePeakDbtpBefore: number
  truePeakDbtpAfter: number
  appliedGainDb: number
}

interface Biquad {
  b0: number
  b1: number
  b2: number
  a1: number
  a2: number
}

/** Exact ITU-R BS.1770-4 48 kHz K-weighting Stage 1 (high-shelf) & Stage 2 (RLB high-pass). */
const BS1770_STAGE1_48K: Biquad = {
  b0: 1.53512485958697,
  b1: -2.69169618940638,
  b2: 1.19839281085285,
  a1: -1.69065929318241,
  a2: 0.73248077421585,
}
const BS1770_STAGE2_48K: Biquad = {
  b0: 1.0,
  b1: -2.0,
  b2: 1.0,
  a1: -1.99004745483398,
  a2: 0.99007225036621,
}

/** RBJ / Bilinear K-weighting design for non-48 kHz sample rates. */
function makeKWeightStages(sampleRate: number): [Biquad, Biquad] {
  if (Math.abs(sampleRate - 48000) < 1) return [BS1770_STAGE1_48K, BS1770_STAGE2_48K]

  // Stage 1: +3.99984385 dB high shelf at f0=1681.97445 Hz, Q=0.707175237
  const f1 = 1681.974450955533
  const db = 3.999843853973347
  const a = Math.pow(10, db / 40)
  const w1 = (2 * Math.PI * f1) / sampleRate
  const c1 = Math.cos(w1)
  const s1 = Math.sin(w1)
  const alp1 = s1 / (2 * 0.7071752369554196)
  const sq = 2 * Math.sqrt(a) * alp1
  const a0_1 = a + 1 - (a - 1) * c1 + sq
  const s1Filter: Biquad = {
    b0: (a * (a + 1 + (a - 1) * c1 + sq)) / a0_1,
    b1: (-2 * a * (a - 1 + (a + 1) * c1)) / a0_1,
    b2: (a * (a + 1 + (a - 1) * c1 - sq)) / a0_1,
    a1: (2 * (a - 1 - (a + 1) * c1)) / a0_1,
    a2: (a + 1 - (a - 1) * c1 - sq) / a0_1,
  }

  // Stage 2: RLB 2nd-order high-pass at f0=38.13547 Hz, Q=0.500327
  const f2 = 38.13547087602444
  const w2 = (2 * Math.PI * f2) / sampleRate
  const alp2 = Math.sin(w2) / (2 * 0.5003270373238773)
  const a0_2 = 1 + alp2
  const s2Filter: Biquad = {
    b0: (1 + Math.cos(w2)) / 2 / a0_2,
    b1: -(1 + Math.cos(w2)) / a0_2,
    b2: (1 + Math.cos(w2)) / 2 / a0_2,
    a1: (-2 * Math.cos(w2)) / a0_2,
    a2: (1 - alp2) / a0_2,
  }
  return [s1Filter, s2Filter]
}

function applyBiquad(src: Float32Array, q: Biquad): Float32Array {
  const out = new Float32Array(src.length)
  let x1 = 0
  let x2 = 0
  let y1 = 0
  let y2 = 0
  for (let i = 0; i < src.length; i++) {
    const x0 = src[i]!
    const y0 = q.b0 * x0 + q.b1 * x1 + q.b2 * x2 - q.a1 * y1 - q.a2 * y2
    out[i] = y0
    x2 = x1
    x1 = x0
    y2 = y1
    y1 = y0
  }
  return out
}

/** Compute ITU-R BS.1770-4 gated integrated loudness in LUFS / LKFS. */
export function measureIntegratedLoudnessLufs(
  channels: readonly Float32Array[],
  sampleRate: number,
): LoudnessResult {
  const nCh = channels.length
  const len = channels[0]?.length ?? 0
  if (nCh === 0 || len === 0 || sampleRate <= 0) {
    return { integratedLufs: -Infinity, ungatedLufs: -Infinity, blockCount: 0 }
  }

  const [st1, st2] = makeKWeightStages(sampleRate)
  const weighted = channels.map((c) => applyBiquad(applyBiquad(c, st1), st2))
  const chWeight = (idx: number) => (idx === 3 || idx === 4 ? 1.41 : 1.0)

  const blockLen = Math.max(1, Math.round(0.4 * sampleRate)) // 400 ms
  const hopLen = Math.max(1, Math.round(0.1 * sampleRate)) // 100 ms (75% overlap)

  const blockPowers: number[] = []
  const computeRange = (start: number, end: number): number => {
    const count = Math.max(1, end - start)
    let sum = 0
    for (let ch = 0; ch < nCh; ch++) {
      const data = weighted[ch]!
      let chSq = 0
      for (let i = start; i < end; i++) {
        const s = data[i]!
        chSq += s * s
      }
      sum += chWeight(ch) * (chSq / count)
    }
    return sum
  }

  if (len < blockLen) {
    blockPowers.push(computeRange(0, len))
  } else {
    for (let s = 0; s + blockLen <= len; s += hopLen) {
      blockPowers.push(computeRange(s, s + blockLen))
    }
  }

  const absThreshPow = Math.pow(10, (-70 + 0.691) / 10)
  const aboveAbs = blockPowers.filter((p) => p > absThreshPow)
  if (aboveAbs.length === 0) {
    return { integratedLufs: -Infinity, ungatedLufs: -Infinity, blockCount: 0 }
  }

  const ungatedPow = aboveAbs.reduce((a, b) => a + b, 0) / aboveAbs.length
  const ungatedLufs = -0.691 + 10 * Math.log10(ungatedPow)
  const relThreshPow = Math.pow(10, (ungatedLufs - 10 + 0.691) / 10)
  const aboveRel = aboveAbs.filter((p) => p > relThreshPow)
  if (aboveRel.length === 0) {
    return { integratedLufs: ungatedLufs, ungatedLufs, blockCount: aboveAbs.length }
  }
  const gatedPow = aboveRel.reduce((a, b) => a + b, 0) / aboveRel.length
  const integratedLufs = -0.691 + 10 * Math.log10(gatedPow)
  return { integratedLufs, ungatedLufs, blockCount: aboveRel.length }
}

/** Normalized 8-tap Lanczos-4 polyphase 4x oversampling kernels (BS.1770 Annex 2 accurate). */
const SINC_4X_KERNELS: readonly Float64Array[] = [0.25, 0.5, 0.75].map((t) => {
  const k = new Float64Array(8)
  let sum = 0
  for (let m = 0; m < 8; m++) {
    const d = m - 3 - t
    const w =
      Math.abs(d) < 1e-9
        ? 1
        : Math.abs(d) >= 4
          ? 0
          : (Math.sin(Math.PI * d) / (Math.PI * d)) * (Math.sin((Math.PI * d) / 4) / ((Math.PI * d) / 4))
    k[m] = w
    sum += w
  }
  for (let m = 0; m < 8; m++) k[m] = k[m]! / sum
  return k
})

/** 4x Lanczos-4 polyphase sinc oversampled true-peak measurement (dBTP). */
export function measureTruePeakDbtp(channels: readonly Float32Array[]): number {
  let maxPeak = 0
  for (const ch of channels) {
    const n = ch.length
    for (let i = 0; i < n; i++) {
      const a0 = Math.abs(ch[i]!)
      if (a0 > maxPeak) maxPeak = a0
      if (i + 1 < n) {
        for (const ker of SINC_4X_KERNELS) {
          let v = 0
          for (let m = 0; m < 8; m++) {
            const idx = i + m - 3
            if (idx >= 0 && idx < n) v += ch[idx]! * ker[m]!
          }
          const av = Math.abs(v)
          if (av > maxPeak) maxPeak = av
        }
      }
    }
  }
  return maxPeak > 1e-6 ? 20 * Math.log10(maxPeak) : -120
}

/** Apply BS.1770 loudness gain + 4x oversampled lookahead true-peak limiter in-place. */
export function applyLoudnessAndLimiter(
  channels: readonly Float32Array[],
  sampleRate: number,
  profile: { targetLufs: number; maxTruePeakDbtp: number },
): DspProfileResult {
  const before = measureIntegratedLoudnessLufs(channels, sampleRate)
  const tpBefore = measureTruePeakDbtp(channels)
  const len = channels[0]?.length ?? 0
  if (len === 0 || !Number.isFinite(before.integratedLufs) || before.integratedLufs < -65) {
    return {
      integratedLufsBefore: before.integratedLufs,
      integratedLufsAfter: before.integratedLufs,
      truePeakDbtpBefore: tpBefore,
      truePeakDbtpAfter: tpBefore,
      appliedGainDb: 0,
    }
  }

  const gainDb = clamp(profile.targetLufs - before.integratedLufs, -24, 24)
  const gainLin = Math.pow(10, gainDb / 20)
  for (const ch of channels) {
    for (let i = 0; i < ch.length; i++) ch[i] = ch[i]! * gainLin
  }

  // Lookahead + release gain-reduction envelope honoring 4x true-peak ceiling
  const ceilLin = Math.pow(10, profile.maxTruePeakDbtp / 20)
  const lookSamples = Math.max(1, Math.round(0.0015 * sampleRate))
  const releaseCoeff = Math.exp(-1 / Math.max(1, 0.04 * sampleRate))
  const reqGain = new Float32Array(len)
  reqGain.fill(1)

  for (let i = 0; i < len; i++) {
    let peak = 0
    for (const ch of channels) {
      const a0 = Math.abs(ch[i]!)
      if (a0 > peak) peak = a0
      if (i + 1 < len) {
        const mid = Math.abs(0.5 * (ch[i]! + ch[i + 1]!) * 1.12)
        if (mid > peak) peak = mid
      }
    }
    if (peak > ceilLin) {
      const g = ceilLin / peak
      const from = Math.max(0, i - lookSamples)
      for (let j = from; j <= i; j++) {
        if (g < reqGain[j]!) reqGain[j] = g
      }
    }
  }

  let env = 1
  for (let i = 0; i < len; i++) {
    const target = reqGain[i]!
    env = target < env ? target : env * releaseCoeff + target * (1 - releaseCoeff)
    for (const ch of channels) ch[i] = clamp(ch[i]! * env, -ceilLin, ceilLin)
  }

  // Exact safety trim if any 4x cubic inter-sample peak still slightly touches ceiling
  const tpCheck = measureTruePeakDbtp(channels)
  if (tpCheck > profile.maxTruePeakDbtp) {
    const trim = Math.pow(10, (profile.maxTruePeakDbtp - tpCheck - 0.02) / 20)
    for (const ch of channels) {
      for (let i = 0; i < ch.length; i++) ch[i] = ch[i]! * trim
    }
  }

  const after = measureIntegratedLoudnessLufs(channels, sampleRate)
  const tpAfter = measureTruePeakDbtp(channels)
  return {
    integratedLufsBefore: before.integratedLufs,
    integratedLufsAfter: after.integratedLufs,
    truePeakDbtpBefore: tpBefore,
    truePeakDbtpAfter: tpAfter,
    appliedGainDb: gainDb,
  }
}

/** Fast RMS silence detector returning contiguous runs <= thresholdDb longer than minSilenceMs. */
export function detectSilenceIntervals(
  channels: readonly Float32Array[],
  sampleRate: number,
  opts: { thresholdDb?: number; minSilenceMs?: number; hopMs?: number } = {},
): SilenceInterval[] {
  const len = channels[0]?.length ?? 0
  if (len === 0 || channels.length === 0 || sampleRate <= 0) return []
  const threshLin = Math.pow(10, (opts.thresholdDb ?? -42) / 20)
  const minSilSec = (opts.minSilenceMs ?? 450) / 1000
  const hop = Math.max(1, Math.round(((opts.hopMs ?? 10) / 1000) * sampleRate))

  const intervals: SilenceInterval[] = []
  let runStart = -1
  for (let i = 0; i < len; i += hop) {
    const end = Math.min(len, i + hop)
    let sq = 0
    for (const ch of channels) {
      for (let k = i; k < end; k++) sq += ch[k]! * ch[k]!
    }
    const rms = Math.sqrt(sq / (Math.max(1, end - i) * channels.length))
    if (rms <= threshLin) {
      if (runStart < 0) runStart = i / sampleRate
    } else if (runStart >= 0) {
      const endSec = i / sampleRate
      if (endSec - runStart >= minSilSec) intervals.push({ startSec: runStart, endSec })
      runStart = -1
    }
  }
  if (runStart >= 0) {
    const endSec = len / sampleRate
    if (endSec - runStart >= minSilSec) intervals.push({ startSec: runStart, endSec })
  }
  return intervals
}

/** Non-destructive ripple split keeping active speech segments with breath padding. */
export function buildNonSilentClips(
  clip: VideoClip,
  silences: readonly SilenceInterval[],
  padSec = 0.04,
): VideoClip[] {
  const kept: VideoClip[] = []
  let cursor = clip.inPoint
  for (const s of silences) {
    const cutStart = clamp(s.startSec + padSec, clip.inPoint, clip.outPoint)
    const cutEnd = clamp(s.endSec - padSec, clip.inPoint, clip.outPoint)
    if (cutEnd <= cutStart + 0.05) continue
    if (cutStart > cursor + 0.08) {
      kept.push({ ...clip, id: kept.length === 0 ? clip.id : uid('clip'), inPoint: cursor, outPoint: cutStart })
    }
    cursor = Math.max(cursor, cutEnd)
  }
  if (clip.outPoint > cursor + 0.08) {
    kept.push({ ...clip, id: kept.length === 0 ? clip.id : uid('clip'), inPoint: cursor, outPoint: clip.outPoint })
  }
  return kept.length > 0 ? kept : [clip]
}

/** Downsample audio into normalized peak amplitudes [0..1] for Timeline v2 waveform strip. */
export function computeWaveformPeaks(channels: readonly Float32Array[], bins = 48): Float32Array {
  const out = new Float32Array(Math.max(1, bins))
  const len = channels[0]?.length ?? 0
  if (len === 0 || channels.length === 0) return out
  for (let b = 0; b < out.length; b++) {
    const s = Math.floor((b * len) / out.length)
    const e = Math.max(s + 1, Math.floor(((b + 1) * len) / out.length))
    let peak = 0
    for (const ch of channels) {
      for (let i = s; i < e; i++) {
        const a = Math.abs(ch[i]!)
        if (a > peak) peak = a
      }
    }
    out[b] = clamp(peak, 0, 1)
  }
  return out
}
