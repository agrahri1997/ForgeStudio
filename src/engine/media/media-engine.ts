/**
 * Cached dynamic loader for the heavy mediabunny media engine.
 * Guarantees zero static or boot-time inclusion on Home (/), deduplicates
 * concurrent initialization, and resets on failure so users can retry safely.
 */
export type MediaEngineModule = typeof import('mediabunny')

export type MediaEngineStatus = 'idle' | 'loading' | 'ready' | 'error'

let cachedModule: MediaEngineModule | null = null
let inflightPromise: Promise<MediaEngineModule> | null = null
let engineStatus: MediaEngineStatus = 'idle'
let lastErrorMessage: string | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const fn of listeners) fn()
}

export function getMediaEngineSnapshot(): { status: MediaEngineStatus; error: string | null; cached: boolean } {
  return { status: engineStatus, error: lastErrorMessage, cached: cachedModule !== null }
}

export function subscribeMediaEngine(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export async function loadMediaEngine(
  loader: () => Promise<MediaEngineModule> = () => import('mediabunny'),
): Promise<MediaEngineModule> {
  if (cachedModule) {
    if (engineStatus !== 'ready') {
      engineStatus = 'ready'
      lastErrorMessage = null
      emit()
    }
    return cachedModule
  }
  if (!inflightPromise) {
    engineStatus = 'loading'
    lastErrorMessage = null
    emit()
    inflightPromise = loader()
      .then((mod) => {
        cachedModule = mod
        engineStatus = 'ready'
        lastErrorMessage = null
        emit()
        return mod
      })
      .catch((err) => {
        inflightPromise = null
        engineStatus = 'error'
        lastErrorMessage = err instanceof Error ? err.message : 'Failed to load media engine.'
        emit()
        throw err
      })
  }
  return inflightPromise
}

export function resetMediaEngineCacheForTests(): void {
  cachedModule = null
  inflightPromise = null
  engineStatus = 'idle'
  lastErrorMessage = null
  emit()
}
