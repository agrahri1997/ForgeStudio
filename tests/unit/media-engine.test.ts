// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import {
  getMediaEngineSnapshot,
  loadMediaEngine,
  resetMediaEngineCacheForTests,
  subscribeMediaEngine,
} from '@/engine/media/media-engine'
import { detectBasicCapabilities, detectCapabilities } from '@/engine/capabilities'

describe('media-engine lazy boundary', () => {
  beforeEach(() => {
    resetMediaEngineCacheForTests()
  })

  it('caches concurrent loadMediaEngine calls and sets ready status', async () => {
    const events: string[] = []
    const unsub = subscribeMediaEngine(() => {
      events.push(getMediaEngineSnapshot().status)
    })
    try {
      const [m1, m2] = await Promise.all([loadMediaEngine(), loadMediaEngine()])
      expect(m1).toBe(m2)
      expect(typeof m1.canEncodeVideo).toBe('function')
      expect(getMediaEngineSnapshot()).toEqual({ status: 'ready', error: null, cached: true })
      expect(events).toEqual(['loading', 'ready'])
    } finally {
      unsub()
    }
  })

  it('allows detectBasicCapabilities without mediabunny and upgrades cleanly via detectCapabilities', async () => {
    const basic = await detectBasicCapabilities()
    expect(basic.codecProbed).toBe(false)
    expect(basic.hardwareConcurrency).toBeGreaterThan(0)

    const full = await detectCapabilities(true)
    expect(full.codecProbed).toBe(true)
    expect(getMediaEngineSnapshot().cached).toBe(true)
  })

  it('records actionable error on failure and clears cache so retry succeeds', async () => {
    const failing = () => Promise.reject(new Error('chunk fetch offline'))
    await expect(loadMediaEngine(failing)).rejects.toThrow('chunk fetch offline')
    expect(getMediaEngineSnapshot()).toEqual({ status: 'error', error: 'chunk fetch offline', cached: false })

    const loaded = await loadMediaEngine()
    expect(loaded).toBeDefined()
    expect(getMediaEngineSnapshot()).toEqual({ status: 'ready', error: null, cached: true })
  })
})
