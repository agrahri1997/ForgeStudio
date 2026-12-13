/**
 * Shared LRU decoded bitmap & first-frame preview cache (framework-free).
 * Backed by MediaResourceManager so decoded ImageBitmaps obey centralized count
 * and memory budgets cleanly without breaking existing studio callers.
 */
import { getAssetBlob } from '@/engine/projects/io'
import { mediaResourceManager } from '@/engine/resources/manager'

/** Decode and LRU-cache an image asset's ImageBitmap by assetId. */
export async function getSourceBitmap(assetId: string): Promise<ImageBitmap | undefined> {
  const existing = mediaResourceManager.getBitmap(assetId)
  if (existing) return existing
  const blob = await getAssetBlob(assetId)
  if (!blob) return undefined
  try {
    const bmp = await createImageBitmap(blob)
    mediaResourceManager.putBitmap(assetId, bmp)
    return bmp
  } catch {
    return undefined
  }
}

/** Evict a single assetId (or clear all bitmaps when storage/projects reset). */
export function clearBitmapCache(assetId?: string): void {
  mediaResourceManager.clearBitmaps(assetId)
}

/** Decode a single video frame from a local Blob for studio preview (e.g. Watermark Studio). */
export async function decodeVideoPreviewFrame(
  blob: Blob,
  atTimeSeconds = 0.05,
): Promise<{ bitmap: ImageBitmap; width: number; height: number; duration: number }> {
  const url = URL.createObjectURL(blob)
  const el = document.createElement('video')
  el.muted = true
  el.playsInline = true
  el.preload = 'auto'
  el.src = url
  try {
    await new Promise<void>((resolve, reject) => {
      el.onloadedmetadata = () => resolve()
      el.onerror = () => reject(new Error('Could not load video metadata for preview'))
    })
    const duration = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0
    const target = duration > 0 ? Math.min(Math.max(0, atTimeSeconds), Math.max(0, duration - 0.02)) : 0
    if (el.readyState < 2 || Math.abs(el.currentTime - target) > 0.01) {
      await new Promise<void>((resolve, reject) => {
        const done = () => {
          el.removeEventListener('seeked', done)
          el.removeEventListener('loadeddata', done)
          el.removeEventListener('error', onErr)
          resolve()
        }
        const onErr = () => {
          el.removeEventListener('seeked', done)
          el.removeEventListener('loadeddata', done)
          el.removeEventListener('error', onErr)
          reject(new Error('Could not seek video frame for preview'))
        }
        el.addEventListener('seeked', done, { once: true })
        el.addEventListener('loadeddata', done, { once: true })
        el.addEventListener('error', onErr, { once: true })
        el.currentTime = target
      })
    }
    const bitmap = await createImageBitmap(el)
    return {
      bitmap,
      width: el.videoWidth || bitmap.width,
      height: el.videoHeight || bitmap.height,
      duration,
    }
  } finally {
    el.pause()
    el.removeAttribute('src')
    el.load()
    URL.revokeObjectURL(url)
  }
}
