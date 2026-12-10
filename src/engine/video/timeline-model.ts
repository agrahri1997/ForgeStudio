/**
 * Video timeline model — pure functions, fully unit-tested.
 * Single video track (sequential clips) + overlay track + audio track.
 */
import type { VideoClip, VideoDoc, Overlay, AudioClip, Caption } from '@/engine/projects/schema'
import { uid } from '@/shared/utils'

export function clipDuration(clip: VideoClip): number {
  return Math.max(0, clip.outPoint - clip.inPoint)
}

export function clipStart(clips: VideoClip[], index: number): number {
  let t = 0
  for (let i = 0; i < index && i < clips.length; i++) t += clipDuration(clips[i]!)
  return t
}

export function totalDuration(clips: VideoClip[]): number {
  return clips.reduce((acc, c) => acc + clipDuration(c), 0)
}

export interface ClipAt {
  clip: VideoClip
  index: number
  startsAt: number
}

/** Find the clip active at timeline time t. */
export function clipAt(clips: VideoClip[], t: number): ClipAt | null {
  let start = 0
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i]!
    const dur = clipDuration(c)
    if (t >= start && t < start + dur) {
      return { clip: c, index: i, startsAt: start }
    }
    start += dur
  }
  return null
}

/** Map timeline time -> source media time. Returns null in gaps (there are none on a sequential track). */
export function sourceTimeFor(clipAt: ClipAt, timelineTime: number): number {
  return clipAt.clip.inPoint + (timelineTime - clipAt.startsAt)
}

export function validateClips(clips: VideoClip[], assetDurations: Map<string, number>): string | null {
  if (clips.length === 0) return null
  for (const c of clips) {
    const dur = assetDurations.get(c.assetId)
    if (dur !== undefined) {
      if (c.outPoint > dur + 1e-3) return `Clip end exceeds the source duration (${c.outPoint.toFixed(2)} > ${dur.toFixed(2)}).`
    }
    if (c.inPoint < 0 || c.outPoint <= c.inPoint) return 'Clip start must be before its end.'
    if (clipDuration(c) < 0.02) return 'Clips must be at least 20 ms long.'
    if (c.fadeIn + c.fadeOut > clipDuration(c) + 1e-6) return 'Fade in + fade out cannot exceed the clip duration.'
  }
  return null
}

export function makeClip(assetId: string, duration: number): VideoClip {
  return {
    id: uid('clip'),
    assetId,
    inPoint: 0,
    outPoint: duration,
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    rotation: 0,
    opacity: 1,
    fadeIn: 0,
    fadeOut: 0,
    muted: false,
    volume: 1,
  }
}

/** Split clip at timeline time t. Returns new clips array, or null if invalid. */
export function splitAt(clips: VideoClip[], timelineTime: number): VideoClip[] | null {
  const at = clipAt(clips, timelineTime)
  if (!at) return null
  const local = timelineTime - at.startsAt
  const dur = clipDuration(at.clip)
  if (local < 0.05 || local > dur - 0.05) return null
  const left: VideoClip = {
    ...at.clip,
    outPoint: at.clip.inPoint + local,
    fadeOut: Math.min(at.clip.fadeOut, local),
    fadeIn: Math.min(at.clip.fadeIn, local),
  }
  const right: VideoClip = {
    ...at.clip,
    id: uid('clip'),
    inPoint: at.clip.inPoint + local,
    fadeIn: 0,
    fadeOut: Math.max(0, at.clip.fadeOut - local),
  }
  const next = [...clips]
  next.splice(at.index, 1, left, right)
  return next
}

/** Ripple delete: remove clip; later clips shift left. */
export function rippleDelete(clips: VideoClip[], index: number): VideoClip[] {
  return clips.filter((_, i) => i !== index)
}

export function moveClip(clips: VideoClip[], from: number, to: number): VideoClip[] {
  if (from === to || from < 0 || from >= clips.length) return clips
  const next = [...clips]
  const [moved] = next.splice(from, 1)
  if (!moved) return clips
  next.splice(Math.max(0, Math.min(next.length, to)), 0, moved)
  return next
}

export function duplicateClip(clips: VideoClip[], index: number): VideoClip[] {
  const c = clips[index]
  if (!c) return clips
  const next = [...clips]
  next.splice(index + 1, 0, { ...c, id: uid('clip') })
  return next
}

/* -------------------------------- Overlays -------------------------------- */

export function activeOverlays(overlays: Overlay[], t: number): Overlay[] {
  return overlays.filter((o) => t >= o.start && t < o.end)
}

export function activeCaptions(captions: Caption[], t: number): Caption[] {
  return captions.filter((c) => t >= c.start && t < c.end)
}

export function validateOverlays(overlays: Overlay[], duration: number): string | null {
  for (const o of overlays) {
    if (o.end <= o.start) return 'Overlay end must be after its start.'
    if (duration > 0 && o.start >= duration) return 'Overlay starts after the end of the timeline.'
  }
  return null
}

/* --------------------------------- Audio ---------------------------------- */

export interface AudioAt {
  clip: AudioClip
  startsAt: number
  sourceTime: number
}

/** Audio clips (music/voiceover track) active at time t. */
export function audioAt(clips: AudioClip[], t: number): AudioAt[] {
  const out: AudioAt[] = []
  for (const clip of clips) {
    const dur = clip.outPoint - clip.inPoint
    const local = t - clip.offset
    if (local >= 0 && local < dur) {
      out.push({ clip, startsAt: clip.offset, sourceTime: clip.inPoint + local })
    }
  }
  return out
}

export function makeAudioClip(assetId: string, duration: number, offset = 0): AudioClip {
  return {
    id: uid('aclip'),
    assetId,
    offset,
    inPoint: 0,
    outPoint: duration,
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    muted: false,
  }
}

/* ------------------------------ Fade envelope ------------------------------ */

/** Combined opacity factor (clip opacity × fade envelope) at local clip time. */
export function clipOpacityAt(clip: VideoClip, localTime: number): number {
  const dur = clipDuration(clip)
  let factor = 1
  if (clip.fadeIn > 0 && localTime < clip.fadeIn) factor *= localTime / clip.fadeIn
  if (clip.fadeOut > 0 && localTime > dur - clip.fadeOut) factor *= Math.max(0, (dur - localTime) / clip.fadeOut)
  return clip.opacity * factor
}

/** Audio gain (volume × fades × mute) at clip-local time. */
export function audioGainAt(clip: { volume: number; fadeIn: number; fadeOut: number; muted: boolean }, localTime: number, dur: number): number {
  if (clip.muted) return 0
  let g = clip.volume
  if (clip.fadeIn > 0 && localTime < clip.fadeIn) g *= localTime / clip.fadeIn
  if (clip.fadeOut > 0 && localTime > dur - clip.fadeOut) g *= Math.max(0, (dur - localTime) / clip.fadeOut)
  return g
}

/* -------------------------------- Timecode -------------------------------- */

export function frameCount(duration: number, fps: number): number {
  return Math.max(0, Math.ceil(duration * fps - 1e-9))
}

export function frameTime(index: number, fps: number): number {
  return index / fps
}

export function snapTime(t: number, fps: number): number {
  return Math.round(t * fps) / fps
}

/* --------------------------- Safe area & ratios ---------------------------- */

export const VIDEO_ASPECTS: { id: string; label: string; w: number; h: number }[] = [
  { id: '16:9', label: '16:9 Landscape', w: 1280, h: 720 },
  { id: '9:16', label: '9:16 Reels / Shorts', w: 720, h: 1280 },
  { id: '1:1', label: '1:1 Square', w: 1080, h: 1080 },
  { id: '4:5', label: '4:5 Portrait', w: 1080, h: 1350 },
  { id: '3:2', label: '3:2 Photo', w: 1260, h: 840 },
]

export interface SafeAreaRects {
  title: { x: number; y: number; w: number; h: number }
  action: { x: number; y: number; w: number; h: number }
}

/** Social platform safe areas as fractions of the canvas. */
export function safeAreas(): SafeAreaRects {
  return {
    title: { x: 0.05, y: 0.04, w: 0.9, h: 0.12 },
    action: { x: 0.05, y: 0.08, w: 0.9, h: 0.84 },
  }
}

export function emptyVideoDoc(base: Partial<VideoDoc> = {}): VideoDoc {
  return {
    width: 1280,
    height: 720,
    fps: 30,
    background: '#000000',
    clips: [],
    overlays: [],
    audioClips: [],
    captions: [],
    ...base,
  }
}
