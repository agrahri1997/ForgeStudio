/**
 * Timeline model unit tests — the frame math that preview and export share.
 * These are the correctness backbone of the Video Studio.
 */
import { describe, it, expect } from 'vitest'
import {
  clipDuration,
  clipStart,
  totalDuration,
  clipAt,
  sourceTimeFor,
  validateClips,
  makeClip,
  splitAt,
  rippleDelete,
  moveClip,
  duplicateClip,
  clipOpacityAt,
  audioGainAt,
  frameCount,
  frameTime,
  snapTime,
  activeOverlays,
  activeCaptions,
  validateOverlays,
  makeAudioClip,
  audioAt,
} from '@/engine/video/timeline-model'
import { drawVideoFrame, type FrameSource } from '@/engine/video/video-frame'
import { createProject } from '@/engine/projects/schema'

const clip = (id: string, inPoint: number, outPoint: number, extra: Partial<ReturnType<typeof makeClip>> = {}) => ({
  ...makeClip('a', 10),
  id,
  inPoint,
  outPoint,
  ...extra,
})

describe('clipDuration / clipStart / totalDuration', () => {
  it('computes clip duration from in/out points', () => {
    expect(clipDuration(clip('c1', 2, 5.5))).toBeCloseTo(3.5, 10)
  })

  it('zero-length clips clamp to zero, never negative', () => {
    expect(clipDuration(clip('c1', 5, 5))).toBe(0)
    expect(clipDuration(clip('c1', 7, 5))).toBe(0)
  })

  it('sequential starts accumulate durations', () => {
    const clips = [clip('c1', 0, 2), clip('c2', 1, 4), clip('c3', 0, 1.5)]
    expect(clipStart(clips, 0)).toBe(0)
    expect(clipStart(clips, 1)).toBeCloseTo(2, 10)
    expect(clipStart(clips, 2)).toBeCloseTo(5, 10)
    expect(totalDuration(clips)).toBeCloseTo(6.5, 10)
  })
})

describe('clipAt / sourceTimeFor', () => {
  const clips = [clip('c1', 0, 2), clip('c2', 1, 4)]

  it('finds the clip active at a timeline time', () => {
    expect(clipAt(clips, 0.5)?.clip.id).toBe('c1')
    expect(clipAt(clips, 1.999)?.clip.id).toBe('c1')
    expect(clipAt(clips, 2.0)?.clip.id).toBe('c2')
    expect(clipAt(clips, 4.9)?.clip.id).toBe('c2')
    expect(clipAt(clips, 5.0)).toBeNull()
  })

  it('maps timeline time to source media time', () => {
    const at = clipAt(clips, 2.5)!
    expect(at.clip.id).toBe('c2')
    expect(sourceTimeFor(at, 2.5)).toBeCloseTo(1.5, 10) // inPoint 1 + 0.5 into clip
  })
})

describe('validateClips', () => {
  it('accepts valid clips', () => {
    const durations = new Map([['a', 10]])
    expect(validateClips([clip('c1', 0, 3)], durations)).toBeNull()
  })

  it('rejects outPoint beyond the source duration', () => {
    const durations = new Map([['a', 10]])
    expect(validateClips([clip('c1', 0, 10.5)], durations)).toMatch(/exceeds the source duration/)
  })

  it('rejects inverted points and sub-20ms clips', () => {
    expect(validateClips([clip('c1', 5, 5.01)], new Map())).toMatch(/at least 20 ms/)
    expect(validateClips([clip('c1', 5, 4)], new Map())).toMatch(/before its end/)
  })

  it('rejects fades longer than the clip', () => {
    const c = clip('c1', 0, 2, { fadeIn: 1.5, fadeOut: 1.5 })
    expect(validateClips([c], new Map())).toMatch(/cannot exceed/)
  })
})

describe('splitAt', () => {
  it('splits a clip into two contiguous clips at the playhead', () => {
    const clips = [clip('c1', 1, 4)]
    const next = splitAt(clips, 1.5)! // 1.5s into timeline
    expect(next).not.toBeNull()
    expect(next.length).toBe(2)
    const [left, right] = next
    expect(left!.inPoint).toBe(1)
    expect(left!.outPoint).toBeCloseTo(2.5, 10)
    expect(right!.inPoint).toBeCloseTo(2.5, 10)
    expect(right!.outPoint).toBe(4)
    // total duration preserved
    expect(totalDuration(next)).toBeCloseTo(3, 10)
  })

  it('refuses to split within 50ms of an edge or in gaps', () => {
    expect(splitAt([clip('c1', 0, 2)], 0.01)).toBeNull()
    expect(splitAt([clip('c1', 0, 2)], 1.99)).toBeNull()
    expect(splitAt([clip('c1', 0, 2)], 5)).toBeNull()
  })

  it('clamps fades on the split halves', () => {
    const clips = [clip('c1', 0, 4, { fadeIn: 3, fadeOut: 3 })]
    const next = splitAt(clips, 2)!
    expect(next[0]!.fadeIn).toBeLessThanOrEqual(2)
    expect(next[1]!.fadeOut).toBeLessThanOrEqual(2)
  })
})

describe('rippleDelete / moveClip / duplicateClip', () => {
  it('ripple delete shifts later clips left', () => {
    const clips = [clip('c1', 0, 2), clip('c2', 0, 3)]
    const next = rippleDelete(clips, 0)
    expect(next.length).toBe(1)
    expect(totalDuration(next)).toBeCloseTo(3, 10)
  })

  it('moveClip reorders and clamps', () => {
    const clips = [clip('c1', 0, 1), clip('c2', 0, 1), clip('c3', 0, 1)]
    const moved = moveClip(clips, 0, 2)
    expect(moved.map((c) => c.id)).toEqual(['c2', 'c3', 'c1'])
    expect(moveClip(clips, -1, 0)).toBe(clips)
  })

  it('duplicateClip inserts a copy with a fresh id', () => {
    const clips = [clip('c1', 0, 1)]
    const next = duplicateClip(clips, 0)
    expect(next.length).toBe(2)
    expect(next[0]!.id).not.toBe(next[1]!.id)
    expect(next[1]!.inPoint).toBe(next[0]!.inPoint)
  })
})

describe('fade envelopes', () => {
  it('fades in and out around full opacity', () => {
    const c = clip('c1', 0, 4, { opacity: 0.8, fadeIn: 1, fadeOut: 1 })
    expect(clipOpacityAt(c, 0)).toBeCloseTo(0, 10)
    expect(clipOpacityAt(c, 0.5)).toBeCloseTo(0.8 * 0.5, 10)
    expect(clipOpacityAt(c, 2)).toBeCloseTo(0.8, 10)
    expect(clipOpacityAt(c, 3.5)).toBeCloseTo(0.8 * 0.5, 10)
    expect(clipOpacityAt(c, 4)).toBeCloseTo(0, 10)
  })

  it('audio gain respects mute', () => {
    const g = { volume: 1, fadeIn: 0, fadeOut: 0, muted: true }
    expect(audioGainAt(g, 1, 4)).toBe(0)
  })
})

describe('frame math', () => {
  it('frameCount rounds up to cover the duration', () => {
    expect(frameCount(1, 30)).toBe(30)
    expect(frameCount(1.0334, 30)).toBe(32) // 31.002 frames -> ceil
    expect(frameCount(0, 30)).toBe(0)
  })

  it('frameTime is the inverse of index/fps', () => {
    expect(frameTime(15, 30)).toBeCloseTo(0.5, 10)
  })

  it('snapTime rounds to the nearest frame boundary', () => {
    expect(snapTime(0.017, 30)).toBeCloseTo(1 / 30, 10)
  })
})

describe('overlays and captions', () => {
  const overlays = [
    { ...makeOverlay('o1'), start: 0, end: 1 },
    { ...makeOverlay('o2'), start: 2, end: 3 },
  ]
  it('activeOverlays filters by time', () => {
    expect(activeOverlays(overlays, 0.5).map((o) => o.id)).toEqual(['o1'])
    expect(activeOverlays(overlays, 1.0).map((o) => o.id)).toEqual([])
    expect(activeOverlays(overlays, 2.5).map((o) => o.id)).toEqual(['o2'])
  })

  it('activeCaptions filters by time', () => {
    const caps = [{ id: 'c1', start: 1, end: 2, text: 'hi' }]
    expect(activeCaptions(caps, 1.5).length).toBe(1)
    expect(activeCaptions(caps, 2.0).length).toBe(0)
  })

  it('validateOverlays rejects inverted ranges', () => {
    expect(validateOverlays([{ ...makeOverlay('o1'), start: 2, end: 1 }], 10)).toMatch(/after its start/)
  })

  it('audioAt finds active audio with source time mapping', () => {
    const a = { ...makeAudioClip('aud', 5, 2), inPoint: 1, outPoint: 4 }
    const active = audioAt([a], 3)
    expect(active.length).toBe(1)
    expect(active[0]!.sourceTime).toBeCloseTo(2, 10)
    expect(audioAt([a], 6.1).length).toBe(0)
  })
})

function makeOverlay(id: string) {
  return {
    id,
    kind: 'title' as const,
    text: 'x',
    start: 0,
    end: 1,
    x: 0.5,
    y: 0.1,
    fontSize: 32,
    color: '#ffffff',
    background: null,
    bold: true,
    align: 'center' as const,
    maxWidth: 0.8,
  }
}

describe('drawVideoFrame HTMLVideoElement source sizing', () => {
  it('uses videoWidth/videoHeight when element width/height attributes are 0', () => {
    const drawCalls: number[][] = []
    const fakeCtx = {
      fillStyle: '',
      globalAlpha: 1,
      clearRect: () => {},
      fillRect: () => {},
      save: () => {},
      translate: () => {},
      rotate: () => {},
      scale: () => {},
      restore: () => {},
      drawImage: (_img: unknown, x: number, y: number, w: number, h: number) => {
        drawCalls.push([x, y, w, h])
      },
    } as unknown as CanvasRenderingContext2D

    const doc = {
      ...createProject({ id: 'p-test', name: 'test', kind: 'video' }).videoDoc!,
      clips: [clip('c1', 0, 2)],
    }
    const videoLike = { width: 0, height: 0, videoWidth: 1280, videoHeight: 720 } as unknown as FrameSource
    drawVideoFrame(fakeCtx, doc, 0.5, () => videoLike)
    expect(drawCalls).toEqual([[-640, -360, 1280, 720]])
  })
})
