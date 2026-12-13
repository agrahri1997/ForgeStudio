/**
 * Pre-Export Media Quality Gate:
 * Detects black frames, frozen sequences, audio true-peak clipping,
 * and dimension/aspect/duration compliance against an optional `.fsprofile.json`.
 */
import type { VideoDoc } from '@/engine/projects/schema'
import { totalDuration } from '@/engine/video/timeline-model'
import type { FsProfile } from '@/engine/workflows/schemas'

export interface QaCheckEntry {
  check: string
  passed: boolean
  detail: string
}

export interface QualityGateReport {
  passed: boolean
  checks: QaCheckEntry[]
}

export function runPreExportQualityGate(
  doc: VideoDoc,
  opts: {
    profile?: FsProfile
    sampleFrames?: readonly Uint8ClampedArray[]
    measuredTruePeakDbtp?: number
  } = {},
): QualityGateReport {
  const checks: QaCheckEntry[] = []
  const dur = totalDuration(doc.clips)

  checks.push({
    check: 'timeline-content',
    passed: doc.clips.length > 0 && dur > 0.02,
    detail: doc.clips.length > 0 ? `${doc.clips.length} clip(s), ${dur.toFixed(2)}s` : 'Timeline has no clips',
  })

  if (opts.profile) {
    const pv = opts.profile.video
    const targetAspect = pv.width / pv.height
    const docAspect = doc.width / Math.max(1, doc.height)
    const diff = Math.abs(docAspect - targetAspect) / Math.max(0.01, targetAspect)
    checks.push({
      check: 'profile-aspect-match',
      passed: diff <= pv.aspectTolerance,
      detail: `${doc.width}x${doc.height} vs ${pv.width}x${pv.height} (diff ${(diff * 100).toFixed(1)}%)`,
    })
    checks.push({
      check: 'profile-duration-limit',
      passed: dur <= pv.maxDurationSec,
      detail: `${dur.toFixed(1)}s <= ${pv.maxDurationSec}s max`,
    })
  }

  if (opts.measuredTruePeakDbtp !== undefined && Number.isFinite(opts.measuredTruePeakDbtp)) {
    const maxTp = opts.profile?.audio.maxTruePeakDbtp ?? doc.audioProfile?.maxTruePeakDbtp ?? -0.1
    const ok = opts.measuredTruePeakDbtp <= maxTp + 0.1
    checks.push({
      check: 'audio-true-peak',
      passed: ok,
      detail: ok
        ? `Peak ${opts.measuredTruePeakDbtp.toFixed(2)} dBTP within ${maxTp} dBTP`
        : `Clipping risk: ${opts.measuredTruePeakDbtp.toFixed(2)} dBTP exceeds ${maxTp} dBTP`,
    })
  }

  if (opts.sampleFrames && opts.sampleFrames.length > 0) {
    let blackCount = 0
    let frozenPairs = 0
    for (let f = 0; f < opts.sampleFrames.length; f++) {
      const px = opts.sampleFrames[f]!
      let lumaSum = 0
      const step = Math.max(4, Math.floor(px.length / 2000) * 4)
      let samples = 0
      for (let i = 0; i < px.length; i += step) {
        lumaSum += 0.2126 * px[i]! + 0.7152 * px[i + 1]! + 0.0722 * px[i + 2]!
        samples++
      }
      if (samples > 0 && lumaSum / samples < 4) blackCount++

      if (f > 0) {
        const prev = opts.sampleFrames[f - 1]!
        const n = Math.min(px.length, prev.length)
        let mad = 0
        let count = 0
        for (let i = 0; i < n; i += step) {
          mad += Math.abs(px[i]! - prev[i]!) + Math.abs(px[i + 1]! - prev[i + 1]!) + Math.abs(px[i + 2]! - prev[i + 2]!)
          count += 3
        }
        if (count > 0 && mad / count < 0.4) frozenPairs++
      }
    }

    checks.push({
      check: 'black-frame-scan',
      passed: blackCount < opts.sampleFrames.length,
      detail:
        blackCount === 0
          ? `${opts.sampleFrames.length}/${opts.sampleFrames.length} frames visible`
          : `${blackCount}/${opts.sampleFrames.length} near-black frame(s) sampled`,
    })

    if (opts.sampleFrames.length >= 3) {
      checks.push({
        check: 'frozen-frame-scan',
        passed: frozenPairs < opts.sampleFrames.length - 1,
        detail:
          frozenPairs === 0
            ? 'Motion variance normal across sampled frames'
            : `${frozenPairs} static frame transition(s) detected`,
      })
    }
  }

  return {
    passed: checks.every((c) => c.passed),
    checks,
  }
}
