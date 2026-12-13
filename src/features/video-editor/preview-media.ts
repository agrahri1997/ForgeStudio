/**
 * Shared hidden DOM preview media element cache (<video>/<audio> + cleanup).
 * Extracted from VideoStudio so Home Hub & Settings can clear preview media
 * cleanly on delete/wipe without pulling VideoStudio into the initial bundle.
 */
import { getAssetBlob } from '@/engine/projects/io'
import type { FrameSource } from '@/engine/video/video-frame'

function previewMediaContainer(): HTMLElement {
  let el = document.getElementById('fs-preview-media')
  if (!el) {
    el = document.createElement('div')
    el.id = 'fs-preview-media'
    el.style.display = 'none'
    document.body.appendChild(el)
  }
  return el
}

const videoCache = new Map<string, HTMLVideoElement>()
const audioElCache = new Map<string, HTMLAudioElement>()

export function getCachedVideoEl(assetId: string): HTMLVideoElement | undefined {
  return videoCache.get(assetId)
}

export function previewVideoEntries(): IterableIterator<[string, HTMLVideoElement]> {
  return videoCache.entries()
}

export async function getVideoEl(assetId: string): Promise<HTMLVideoElement | null> {
  const cached = videoCache.get(assetId)
  if (cached) return cached
  const blob = await getAssetBlob(assetId)
  if (!blob) return null
  const el = document.createElement('video')
  previewMediaContainer().appendChild(el)
  el.src = URL.createObjectURL(blob)
  el.muted = true
  el.preload = 'auto'
  await new Promise<void>((resolve) => {
    el.onloadeddata = () => resolve()
    el.onerror = () => resolve()
    setTimeout(() => resolve(), 8000)
  })
  if (el.readyState < 2) {
    const src = el.src
    el.pause()
    el.removeAttribute('src')
    el.load()
    if (src) URL.revokeObjectURL(src)
    el.remove()
    return null
  }
  if (el.videoWidth > 0 && el.videoHeight > 0) {
    el.width = el.videoWidth
    el.height = el.videoHeight
  }
  if (videoCache.size > 3) {
    const first = videoCache.keys().next().value
    if (first !== undefined) {
      const old = videoCache.get(first)
      if (old) {
        const oldSrc = old.src
        old.pause()
        old.removeAttribute('src')
        old.load()
        if (oldSrc) URL.revokeObjectURL(oldSrc)
        old.remove()
      }
      videoCache.delete(first)
    }
  }
  videoCache.set(assetId, el)
  return el
}

export async function getAudioEl(assetId: string): Promise<HTMLAudioElement | null> {
  const cached = audioElCache.get(assetId)
  if (cached) return cached
  const blob = await getAssetBlob(assetId)
  if (!blob) return null
  const el = document.createElement('audio')
  previewMediaContainer().appendChild(el)
  el.src = URL.createObjectURL(blob)
  el.preload = 'auto'
  el.volume = 1
  await new Promise<void>((resolve) => {
    el.onloadeddata = () => resolve()
    el.onerror = () => resolve()
    setTimeout(() => resolve(), 8000)
  })
  if (el.readyState < 2) {
    const src = el.src
    el.pause()
    el.removeAttribute('src')
    el.load()
    if (src) URL.revokeObjectURL(src)
    el.remove()
    return null
  }
  if (audioElCache.size > 4) {
    const first = audioElCache.keys().next().value
    if (first !== undefined) {
      const old = audioElCache.get(first)
      if (old) {
        const oldSrc = old.src
        old.pause()
        old.removeAttribute('src')
        old.load()
        if (oldSrc) URL.revokeObjectURL(oldSrc)
        old.remove()
      }
      audioElCache.delete(first)
    }
  }
  audioElCache.set(assetId, el)
  return el
}

/** Release every media element + object URL this studio created (D10). */
export function releasePreviewMedia(): void {
  for (const el of videoCache.values()) {
    try {
      const src = el.src
      el.pause()
      el.removeAttribute('src')
      el.load()
      if (src) URL.revokeObjectURL(src)
      el.remove()
    } catch {
      /* ignore */
    }
  }
  videoCache.clear()
  for (const el of audioElCache.values()) {
    try {
      const src = el.src
      el.pause()
      el.removeAttribute('src')
      el.load()
      if (src) URL.revokeObjectURL(src)
      el.remove()
    } catch {
      /* ignore */
    }
  }
  audioElCache.clear()
  document.getElementById('fs-preview-media')?.remove()
}

export async function seekVideo(el: HTMLVideoElement, t: number): Promise<FrameSource | null> {
  try {
    if (Math.abs(el.currentTime - t) > 0.02) {
      await new Promise<void>((resolve) => {
        const onSeek = () => {
          el.removeEventListener('seeked', onSeek)
          resolve()
        }
        el.addEventListener('seeked', onSeek)
        el.currentTime = t
        setTimeout(() => {
          el.removeEventListener('seeked', onSeek)
          resolve()
        }, 400)
      })
    }
    return el as unknown as FrameSource
  } catch {
    return null
  }
}
