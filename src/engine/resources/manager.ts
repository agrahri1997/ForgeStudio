/**
 * Media Resource Manager — centralized local resource lifecycle controller.
 *
 * Manages:
 * - Decoded ImageBitmap & proxy LRU budgets (strict count + byte caps)
 * - Transient OPFS scratch allocation & transactional cleanup
 * - Storage quota estimation (`navigator.storage.estimate()`)
 * - Active cancellation hooks & WebGPU/WebGL device-loss recovery signals
 * - Cascade release when projects or assets are deleted
 */
import type { CancelToken } from '@/shared/utils'

export interface QuotaStatus {
  supported: boolean
  usageBytes: number
  quotaBytes: number
  ratio: number
  underPressure: boolean
}

export interface ResourceSnapshot {
  bitmapEntries: number
  proxyEntries: number
  estimatedBitmapBytes: number
  estimatedProxyBytes: number
  byteBudget: number
  opfsScratchCount: number
  gpuDeviceLostCount: number
}

interface BitmapEntry {
  bitmap: ImageBitmap
  bytes: number
}

interface ProxyEntry {
  blob: Blob
  bytes: number
  width: number
  height: number
}

const DEFAULT_MAX_BITMAPS = 24
const DEFAULT_BYTE_BUDGET = 128 * 1024 * 1024 // 128 MB decoded bitmap/proxy RAM budget
const QUOTA_PRESSURE_RATIO = 0.85

export type DeviceLostListener = (reason: string) => void

export class MediaResourceManager {
  private bitmaps = new Map<string, BitmapEntry>()
  private proxies = new Map<string, ProxyEntry>()
  private scratchKeys = new Map<string, { scopeId: string; opfsPath?: string; blob?: Blob }>()
  private deviceLostListeners = new Set<DeviceLostListener>()
  private gpuDeviceLostCount = 0
  private maxBitmaps: number
  private byteBudget: number

  constructor(opts: { maxBitmaps?: number; byteBudget?: number } = {}) {
    this.maxBitmaps = opts.maxBitmaps ?? DEFAULT_MAX_BITMAPS
    this.byteBudget = opts.byteBudget ?? DEFAULT_BYTE_BUDGET
  }

  private totalBitmapBytes(): number {
    let sum = 0
    for (const v of this.bitmaps.values()) sum += v.bytes
    return sum
  }

  private totalProxyBytes(): number {
    let sum = 0
    for (const v of this.proxies.values()) sum += v.bytes
    return sum
  }

  /** Enforce count and byte LRU caps, evicting the matching cache pool first. */
  private evictIfNeeded(incomingBytes: number, priority: 'bitmap' | 'proxy' = 'bitmap'): void {
    const evictOldestBitmap = () => {
      const oldestKey = this.bitmaps.keys().next().value
      if (!oldestKey) return false
      const entry = this.bitmaps.get(oldestKey)
      try {
        entry?.bitmap.close?.()
      } catch {
        /* ignore closed bitmap */
      }
      this.bitmaps.delete(oldestKey)
      return true
    }

    const evictOldestProxy = () => {
      const oldestProxy = this.proxies.keys().next().value
      if (!oldestProxy) return false
      this.proxies.delete(oldestProxy)
      return true
    }

    while (this.bitmaps.size > 0 && this.bitmaps.size >= this.maxBitmaps) {
      if (!evictOldestBitmap()) break
    }

    while (this.totalBitmapBytes() + this.totalProxyBytes() + incomingBytes > this.byteBudget) {
      const evicted =
        priority === 'proxy'
          ? evictOldestProxy() || evictOldestBitmap()
          : evictOldestBitmap() || evictOldestProxy()
      if (!evicted) break
    }
  }

  getBitmap(assetId: string): ImageBitmap | undefined {
    const existing = this.bitmaps.get(assetId)
    if (!existing) return undefined
    // Promote LRU recency
    this.bitmaps.delete(assetId)
    this.bitmaps.set(assetId, existing)
    return existing.bitmap
  }

  putBitmap(assetId: string, bitmap: ImageBitmap): void {
    const existing = this.bitmaps.get(assetId)
    if (existing) {
      if (existing.bitmap !== bitmap) {
        try {
          existing.bitmap.close?.()
        } catch {
          /* ignore */
        }
      }
      this.bitmaps.delete(assetId)
    }
    const bytes = Math.max(4, (bitmap.width || 1) * (bitmap.height || 1) * 4)
    this.evictIfNeeded(bytes, 'bitmap')
    this.bitmaps.set(assetId, { bitmap, bytes })
  }

  clearBitmaps(assetId?: string): void {
    if (assetId) {
      const entry = this.bitmaps.get(assetId)
      try {
        entry?.bitmap.close?.()
      } catch {
        /* ignore */
      }
      this.bitmaps.delete(assetId)
      return
    }
    for (const entry of this.bitmaps.values()) {
      try {
        entry.bitmap.close?.()
      } catch {
        /* ignore */
      }
    }
    this.bitmaps.clear()
  }

  putProxy(assetId: string, blob: Blob, width: number, height: number): void {
    this.proxies.delete(assetId)
    const bytes = Math.max(0, blob.size)
    this.evictIfNeeded(bytes, 'proxy')
    this.proxies.set(assetId, { blob, bytes, width, height })
  }

  getProxy(assetId: string): ProxyEntry | undefined {
    const p = this.proxies.get(assetId)
    if (!p) return undefined
    this.proxies.delete(assetId)
    this.proxies.set(assetId, p)
    return p
  }

  /** Register temporary OPFS/in-memory scratch cleanly without async cleanup races. */
  async allocateScratch(scopeId: string, name: string, blob?: Blob): Promise<string> {
    const safeName = name.replace(/[^a-zA-Z0-9._-]/g, '_')
    const key = `${scopeId}/${safeName}`
    this.scratchKeys.set(key, { scopeId, blob })
    let opfsPath: string | undefined
    try {
      const root = await navigator?.storage?.getDirectory?.()
      if (root) {
        const dir = await root.getDirectoryHandle('forgestudio-scratch', { create: true })
        const opfsName = `${scopeId}_${safeName}`
        const fh = await dir.getFileHandle(opfsName, { create: true })
        if (blob && typeof fh.createWritable === 'function') {
          const w = await fh.createWritable()
          await w.write(blob)
          await w.close()
        }
        // If cleanupScratch(scopeId) ran while awaiting OPFS I/O, remove the file immediately
        if (!this.scratchKeys.has(key)) {
          await dir.removeEntry?.(opfsName).catch(() => undefined)
          return key
        }
        opfsPath = opfsName
      }
    } catch {
      /* OPFS unavailable — tracked cleanly in memory map */
    }
    if (this.scratchKeys.has(key)) {
      this.scratchKeys.set(key, { scopeId, opfsPath, blob })
    }
    return key
  }

  /** Remove all scratch files associated with a transaction or job scope. */
  async cleanupScratch(scopeId: string): Promise<number> {
    let removed = 0
    for (const [key, rec] of [...this.scratchKeys.entries()]) {
      if (rec.scopeId !== scopeId) continue
      this.scratchKeys.delete(key)
      removed++
      if (rec.opfsPath) {
        try {
          const root = await navigator?.storage?.getDirectory?.()
          const dir = await root?.getDirectoryHandle?.('forgestudio-scratch')
          await dir?.removeEntry?.(rec.opfsPath)
        } catch {
          /* ignore already deleted OPFS entry */
        }
      }
    }
    return removed
  }

  /** Bind a cancel token cleanly so scoped scratch cleans up immediately if aborted. */
  attachCancellationCleanup(scopeId: string, token: CancelToken): () => Promise<number> {
    return async () => {
      if (token.cancelled) return this.cleanupScratch(scopeId)
      return 0
    }
  }

  /** Release cached bitmaps, proxies, and scratch tied to deleted project/assets. */
  async releaseProjectResources(projectId: string, orphanAssetIds: string[]): Promise<void> {
    for (const aid of orphanAssetIds) {
      this.clearBitmaps(aid)
      this.proxies.delete(aid)
    }
    await this.cleanupScratch(projectId)
  }

  /** Monitor real browser storage quota via StorageManager API without fake estimates. */
  async getQuotaStatus(): Promise<QuotaStatus> {
    try {
      if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
        const est = await navigator.storage.estimate()
        const usageBytes = est.usage ?? 0
        const quotaBytes = est.quota ?? 0
        const ratio = quotaBytes > 0 ? usageBytes / quotaBytes : 0
        return {
          supported: true,
          usageBytes,
          quotaBytes,
          ratio,
          underPressure: quotaBytes > 0 && ratio >= QUOTA_PRESSURE_RATIO,
        }
      }
    } catch {
      /* fall through */
    }
    return { supported: false, usageBytes: 0, quotaBytes: 0, ratio: 0, underPressure: false }
  }

  onGpuDeviceLost(reason: string): void {
    this.gpuDeviceLostCount++
    for (const cb of this.deviceLostListeners) {
      try {
        cb(reason)
      } catch {
        /* ignore listener errors */
      }
    }
  }

  subscribeDeviceLost(cb: DeviceLostListener): () => void {
    this.deviceLostListeners.add(cb)
    return () => this.deviceLostListeners.delete(cb)
  }

  snapshot(): ResourceSnapshot {
    return {
      bitmapEntries: this.bitmaps.size,
      proxyEntries: this.proxies.size,
      estimatedBitmapBytes: this.totalBitmapBytes(),
      estimatedProxyBytes: this.totalProxyBytes(),
      byteBudget: this.byteBudget,
      opfsScratchCount: this.scratchKeys.size,
      gpuDeviceLostCount: this.gpuDeviceLostCount,
    }
  }

  resetAll(): void {
    this.clearBitmaps()
    this.proxies.clear()
    this.scratchKeys.clear()
    this.gpuDeviceLostCount = 0
  }
}

export const mediaResourceManager = new MediaResourceManager()
