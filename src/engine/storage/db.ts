/**
 * IndexedDB storage layer for projects, assets and thumbnails.
 * Database name and schema version are the compatibility contract —
 * see docs/PRIVACY-DATA-FLOW.md and schema.ts for migration policy.
 */
import type { Project } from '@/engine/projects/schema'

const DB_NAME = 'forgestudio'
const DB_VERSION = 1

export interface AssetRecord {
  id: string
  hash: string
  kind: 'image' | 'video' | 'audio'
  mime: string
  name: string
  size: number
  width?: number
  height?: number
  duration?: number
  addedAt: number
  blob: Blob
}

export interface ThumbnailRecord {
  assetId: string
  blob: Blob
}

let dbPromise: Promise<IDBDatabase> | null = null

export function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('projects')) {
        db.createObjectStore('projects', { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains('assets')) {
        db.createObjectStore('assets', { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains('thumbs')) {
        db.createObjectStore('thumbs', { keyPath: 'assetId' })
      }
    }
    req.onsuccess = () => {
      const db = req.result
      db.onclose = () => {
        dbPromise = null
      }
      db.onversionchange = () => {
        db.close()
        dbPromise = null
      }
      resolve(db)
    }
    req.onerror = () => {
      dbPromise = null
      reject(req.error ?? new Error('Failed to open IndexedDB'))
    }
  })
  return dbPromise
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode)
        const req = fn(t.objectStore(store))
        let result: T
        let settled = false
        req.onsuccess = () => {
          result = req.result
        }
        t.oncomplete = () => {
          if (!settled) {
            settled = true
            resolve(result)
          }
        }
        const fail = (err: unknown) => {
          if (!settled) {
            settled = true
            reject(err)
          }
        }
        req.onerror = () => fail(req.error ?? new Error(`IndexedDB ${store} operation failed`))
        t.onerror = () => fail(t.error ?? new Error(`IndexedDB ${store} transaction failed`))
        t.onabort = () => fail(t.error ?? new Error(`IndexedDB ${store} transaction aborted`))
      }),
  )
}

/* ------------------------------- Projects ------------------------------- */

export function dbPutProject(project: Project): Promise<void> {
  return tx('projects', 'readwrite', (s) => s.put(project)).then(() => undefined)
}

export function dbGetProject(id: string): Promise<Project | undefined> {
  return tx('projects', 'readonly', (s) => s.get(id)) as Promise<Project | undefined>
}

export function dbListProjects(): Promise<Project[]> {
  return openDb().then(
    (db) =>
      new Promise<Project[]>((resolve, reject) => {
        const t = db.transaction('projects', 'readonly')
        const req = t.objectStore('projects').getAll()
        req.onsuccess = () => resolve(req.result as Project[])
        req.onerror = () => reject(req.error ?? new Error('Failed to list projects'))
      }),
  )
}

export function dbDeleteProject(id: string): Promise<void> {
  return tx('projects', 'readwrite', (s) => s.delete(id)).then(() => undefined)
}

/* -------------------------------- Assets -------------------------------- */

type StoredAssetRecord = Omit<AssetRecord, 'blob'> & {
  blob?: Blob
  _blobBytes?: ArrayBuffer
  _blobType?: string
}

type StoredThumbRecord = {
  assetId: string
  blob?: Blob
  _blobBytes?: ArrayBuffer
  _blobType?: string
}

function isBlobStorageUnsupported(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return (err instanceof DOMException && (err.name === 'DataError' || err.name === 'UnknownError')) || /Blob\/File/i.test(msg)
}

function hydrateAsset(raw: StoredAssetRecord | undefined): AssetRecord | undefined {
  if (!raw) return undefined
  if (raw.blob instanceof Blob) return raw as AssetRecord
  if (raw._blobBytes) {
    return {
      id: raw.id,
      hash: raw.hash,
      kind: raw.kind,
      mime: raw.mime,
      name: raw.name,
      size: raw.size,
      width: raw.width,
      height: raw.height,
      duration: raw.duration,
      addedAt: raw.addedAt,
      blob: new Blob([raw._blobBytes], { type: raw._blobType || raw.mime }),
    }
  }
  return raw as AssetRecord
}

export async function dbPutAsset(asset: AssetRecord): Promise<void> {
  try {
    await tx('assets', 'readwrite', (s) => s.put(asset))
  } catch (err) {
    if (!isBlobStorageUnsupported(err) || asset.blob.size > 250 * 1024 * 1024) throw err
    // Fallback for WebKit builds that fail to structured-clone File/Blob into IndexedDB.
    const ab = await asset.blob.arrayBuffer()
    const packed: StoredAssetRecord = {
      id: asset.id,
      hash: asset.hash,
      kind: asset.kind,
      mime: asset.mime,
      name: asset.name,
      size: asset.size,
      width: asset.width,
      height: asset.height,
      duration: asset.duration,
      addedAt: asset.addedAt,
      _blobBytes: ab,
      _blobType: asset.blob.type || asset.mime,
    }
    await tx('assets', 'readwrite', (s) => s.put(packed))
  }
}

export function dbGetAsset(id: string): Promise<AssetRecord | undefined> {
  return tx('assets', 'readonly', (s) => s.get(id)).then((r) => hydrateAsset(r as StoredAssetRecord | undefined))
}

export function dbGetAssets(ids: string[]): Promise<AssetRecord[]> {
  if (ids.length === 0) return Promise.resolve([])
  return openDb().then(
    (db) =>
      new Promise<AssetRecord[]>((resolve, reject) => {
        const t = db.transaction('assets', 'readonly')
        const store = t.objectStore('assets')
        const results: AssetRecord[] = []
        let settled = false
        const fail = (err: unknown) => {
          if (!settled) {
            settled = true
            reject(err)
          }
        }
        for (const id of ids) {
          const req = store.get(id)
          req.onsuccess = () => {
            const hydrated = hydrateAsset(req.result as StoredAssetRecord | undefined)
            if (hydrated) results.push(hydrated)
          }
          req.onerror = () => fail(req.error ?? new Error(`Failed to read asset ${id}`))
        }
        t.oncomplete = () => {
          if (!settled) {
            settled = true
            resolve(results)
          }
        }
        t.onerror = () => fail(t.error ?? new Error('Failed to read assets'))
        t.onabort = () => fail(t.error ?? new Error('Asset read transaction aborted'))
      }),
  )
}

export function dbFindAssetByHash(hash: string): Promise<AssetRecord | undefined> {
  return openDb().then(
    (db) =>
      new Promise<AssetRecord | undefined>((resolve, reject) => {
        const t = db.transaction('assets', 'readonly')
        const req = t.objectStore('assets').openCursor()
        req.onsuccess = () => {
          const cursor = req.result
          if (!cursor) return resolve(undefined)
          const rec = hydrateAsset(cursor.value as StoredAssetRecord)
          if (rec && rec.hash === hash) return resolve(rec)
          cursor.continue()
        }
        req.onerror = () => reject(req.error ?? new Error('Failed to scan assets'))
      }),
  )
}

export function dbDeleteAsset(id: string): Promise<void> {
  return tx('assets', 'readwrite', (s) => s.delete(id)).then(() => undefined)
}

export function dbDeleteAssets(ids: string[]): Promise<void> {
  return openDb().then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const t = db.transaction(['assets', 'thumbs'], 'readwrite')
        const assets = t.objectStore('assets')
        const thumbs = t.objectStore('thumbs')
        for (const id of ids) {
          assets.delete(id)
          thumbs.delete(id)
        }
        t.oncomplete = () => resolve()
        t.onerror = () => reject(t.error ?? new Error('Failed to delete assets'))
      }),
  )
}

/* ------------------------------ Thumbnails ------------------------------ */

export async function dbPutThumb(assetId: string, blob: Blob): Promise<void> {
  try {
    await tx('thumbs', 'readwrite', (s) => s.put({ assetId, blob } as ThumbnailRecord))
  } catch (err) {
    if (!isBlobStorageUnsupported(err) || blob.size > 16 * 1024 * 1024) throw err
    const ab = await blob.arrayBuffer()
    await tx('thumbs', 'readwrite', (s) =>
      s.put({ assetId, _blobBytes: ab, _blobType: blob.type || 'image/jpeg' } as StoredThumbRecord),
    )
  }
}

export function dbGetThumb(assetId: string): Promise<Blob | undefined> {
  return tx('thumbs', 'readonly', (s) => s.get(assetId)).then((r) => {
    const rec = r as StoredThumbRecord | undefined
    if (!rec) return undefined
    if (rec.blob instanceof Blob) return rec.blob
    if (rec._blobBytes) return new Blob([rec._blobBytes], { type: rec._blobType || 'image/jpeg' })
    return undefined
  })
}

/* --------------------------------- Wipe --------------------------------- */

/** Full local data wipe — used by the privacy "delete all data" control. */
export function wipeAllData(): Promise<void[]> {
  return openDb().then(
    (db) =>
      new Promise<void[]>((resolve, reject) => {
        const t = db.transaction(['projects', 'assets', 'thumbs'], 'readwrite')
        const done: Promise<void>[] = []
        for (const name of ['projects', 'assets', 'thumbs']) {
          done.push(
            new Promise<void>((res, rej) => {
              const req = t.objectStore(name).clear()
              req.onsuccess = () => res()
              req.onerror = () => rej(req.error)
            }),
          )
        }
        t.oncomplete = () => resolve(done.map(() => undefined))
        t.onerror = () => reject(t.error)
        Promise.all(done).catch(reject)
      }),
  )
}
