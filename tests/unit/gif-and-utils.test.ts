/**
 * GIF engine plan/limits tests and shared utility tests.
 */
import { describe, it, expect } from 'vitest'
import { planGif, GIF_LIMITS, GifEncoderClient } from '@/engine/gif/encode'
import { classifyFile, hashFile } from '@/engine/media/import'
import {
  clamp,
  formatBytes,
  formatDuration,
  formatShortDuration,
  srtTimecode,
  parseSrtTimecode,
  safeFilename,
  baseName,
  extensionOf,
  nearlyEqual,
  CancelledError,
  throwIfCancelled,
  formatPercent,
} from '@/shared/utils'

describe('planGif limits', () => {
  const frame = (delayMs: number) => ({ delayMs })

  it('accepts a valid plan', () => {
    const plan = planGif([frame(100), frame(100), frame(200)], 480, 270)
    expect(plan.frames).toBe(3)
    expect(plan.durationMs).toBe(400)
    expect(plan.warnings).toHaveLength(0)
  })

  it('rejects zero frames', () => {
    expect(() => planGif([], 480, 270)).toThrow(/at least one frame/)
  })

  it('rejects too many frames', () => {
    expect(() => planGif(Array.from({ length: GIF_LIMITS.maxFrames + 1 }, () => frame(50)), 480, 270)).toThrow(/Too many frames/)
  })

  it('rejects oversized dimensions', () => {
    expect(() => planGif([frame(100)], 1400, 270)).toThrow(/side limit/)
    expect(() => planGif([frame(100)], 480, 1400)).toThrow(/side limit/)
  })

  it('rejects over-long GIFs', () => {
    expect(() => planGif(Array.from({ length: 610 }, () => frame(100)), 480, 270)).toThrow(/duration/)
  })

  it('warns on large estimated size', () => {
    // 900 frames at 1280x720 → 829M pixels * 0.55 ≈ 456 MB > warnBytes
    const plan = planGif(Array.from({ length: 300 }, () => frame(200)), 1280, 720)
    expect(plan.warnings.length).toBeGreaterThan(0)
    expect(plan.warnings[0]).toMatch(/Estimated GIF size/)
  })
})

describe('classifyFile', () => {
  const file = (name: string, type = '') => new File([new Uint8Array([1, 2, 3])], name, { type })

  it('classifies images by extension and mime', () => {
    expect(classifyFile(file('a.png'))).toEqual({ kind: 'image', animatedImage: false })
    expect(classifyFile(file('a.PNG'))).toEqual({ kind: 'image', animatedImage: false })
    expect(classifyFile(file('a.jpg', 'image/jpeg'))).toEqual({ kind: 'image', animatedImage: false })
    expect(classifyFile(file('a.webp', 'image/webp'))).toEqual({ kind: 'image', animatedImage: false })
  })

  it('classifies animated GIFs as images with a warning flag', () => {
    expect(classifyFile(file('a.gif', 'image/gif'))).toEqual({ kind: 'image', animatedImage: true })
  })

  it('classifies video and audio', () => {
    expect(classifyFile(file('a.mp4', 'video/mp4'))).toEqual({ kind: 'video', animatedImage: false })
    expect(classifyFile(file('a.webm'))).toEqual({ kind: 'video', animatedImage: false })
    expect(classifyFile(file('a.mov'))).toEqual({ kind: 'video', animatedImage: false })
    expect(classifyFile(file('a.mp3', 'audio/mpeg'))).toEqual({ kind: 'audio', animatedImage: false })
    expect(classifyFile(file('a.wav'))).toEqual({ kind: 'audio', animatedImage: false })
  })

  it('rejects SVG by extension AND mime (security)', () => {
    expect((classifyFile(file('a.svg')) as { rejected: string }).rejected).toMatch(/SVG/)
    expect((classifyFile(file('a.png', 'image/svg+xml')) as { rejected: string }).rejected).toMatch(/SVG/)
  })

  it('rejects unknown types', () => {
    expect((classifyFile(file('a.exe')) as { rejected: string }).rejected).toMatch(/Unsupported/)
    expect((classifyFile(file('noext')) as { rejected: string }).rejected).toMatch(/Unsupported/)
  })
})

describe('hashFile', () => {
  it('produces the SHA-256 hex digest deterministically', async () => {
    const blob = new Blob([new Uint8Array([104, 101, 108, 108, 111])]) // "hello"
    const h = await hashFile(blob)
    expect(h).toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824')
  })
})

describe('shared utils', () => {
  it('clamp, nearlyEqual, formatPercent', () => {
    expect(clamp(5, 0, 3)).toBe(3)
    expect(clamp(-1, 0, 3)).toBe(0)
    expect(nearlyEqual(0.1 + 0.2, 0.3, 1e-6)).toBe(true)
    expect(formatPercent(0.457)).toBe('46%')
  })

  it('formatBytes renders human units', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2048)).toBe('2.0 KB')
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB')
    expect(formatBytes(-1)).toBe('—')
  })

  it('formatDuration renders timecode with centiseconds', () => {
    expect(formatDuration(0)).toBe('0:00.00')
    expect(formatDuration(61.5)).toBe('1:01.50')
  })

  it('formatShortDuration drops centiseconds', () => {
    expect(formatShortDuration(60)).toBe('1:00')
    expect(formatShortDuration(3661)).toBe('1:01:01')
  })

  it('SRT timecodes round-trip', () => {
    expect(srtTimecode(3661.5)).toBe('01:01:01,500')
    expect(parseSrtTimecode('01:01:01,500')).toBeCloseTo(3661.5, 6)
    expect(() => parseSrtTimecode('bad')).toThrow()
  })

  it('safeFilename strips dangerous characters', () => {
    expect(safeFilename('my/file:name?.png')).toBe('my file name .png')
    expect(safeFilename('')).toBe('forgestudio-export')
    expect(safeFilename('a'.repeat(200)).length).toBeLessThanOrEqual(120)
  })

  it('baseName / extensionOf', () => {
    expect(baseName('photo.png')).toBe('photo')
    expect(extensionOf('photo.PNG')).toBe('png')
    expect(extensionOf('noext')).toBe('')
  })

  it('cancellation tokens', () => {
    const token = { cancelled: false }
    expect(() => throwIfCancelled(token)).not.toThrow()
    token.cancelled = true
    expect(() => throwIfCancelled(token)).toThrow(CancelledError)
    expect(() => throwIfCancelled(undefined)).not.toThrow()
  })

  it('GifEncoderClient.cancel rejects pending worker call with CancelledError', async () => {
    const origWorker = (globalThis as { Worker?: unknown }).Worker
    class StubWorker {
      onmessage: ((ev: MessageEvent) => void) | null = null
      onerror: ((ev: ErrorEvent) => void) | null = null
      onmessageerror: (() => void) | null = null
      terminated = false
      postMessage() {
        // Leave pending to simulate an in-flight frame
      }
      terminate() {
        this.terminated = true
      }
    }
    ;(globalThis as { Worker?: unknown }).Worker = StubWorker
    try {
      const client = new GifEncoderClient()
      const initPromise = client.init(320, 180, true)
      client.cancel()
      await expect(initPromise).rejects.toBeInstanceOf(CancelledError)
    } finally {
      if (origWorker === undefined) delete (globalThis as { Worker?: unknown }).Worker
      else (globalThis as { Worker?: unknown }).Worker = origWorker
    }
  })
})
