/**
 * Encrypted-Only IndexedDB Persistence for BYOK API Keys (`forgestudio-byok-vault`).
 * Strictly stores `EncryptedVaultRecord` ciphertext blobs — never plaintext keys.
 * Kept isolated from `forgestudio` core project DB so SCHEMA_VERSION stays immutable.
 */
import type { ByokVaultStore, EncryptedVaultRecord } from './vault'

const VAULT_DB_NAME = 'fg-byok-vault'
const VAULT_STORE = 'encrypted_keys'

const memoryFallback = new Map<string, EncryptedVaultRecord>()

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && typeof indexedDB.open === 'function'
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(VAULT_DB_NAME, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(VAULT_STORE)) {
        db.createObjectStore(VAULT_STORE, { keyPath: 'keyId' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Failed to open BYOK IndexedDB vault'))
  })
}

export async function saveEncryptedVaultRecord(record: EncryptedVaultRecord): Promise<void> {
  if (!hasIndexedDb()) {
    memoryFallback.set(record.keyId, record)
    return
  }
  const db = await openVaultDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(VAULT_STORE, 'readwrite')
      tx.objectStore(VAULT_STORE).put(record)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('Failed to store encrypted key'))
    })
  } finally {
    db.close()
  }
}

export async function listEncryptedVaultRecords(): Promise<EncryptedVaultRecord[]> {
  if (!hasIndexedDb()) {
    return Array.from(memoryFallback.values())
  }
  if (typeof indexedDB.databases === 'function') {
    try {
      const dbs = await indexedDB.databases()
      if (!dbs.some((d) => d.name === VAULT_DB_NAME)) {
        return []
      }
    } catch {
      /* proceed with open */
    }
  }
  const db = await openVaultDb()
  try {
    return await new Promise<EncryptedVaultRecord[]>((resolve, reject) => {
      const tx = db.transaction(VAULT_STORE, 'readonly')
      const req = tx.objectStore(VAULT_STORE).getAll()
      req.onsuccess = () => resolve((req.result as EncryptedVaultRecord[]) ?? [])
      req.onerror = () => reject(req.error ?? new Error('Failed to read encrypted vault'))
    })
  } finally {
    db.close()
  }
}

export const idbByokVaultStore: ByokVaultStore = {
  async wipeAll(): Promise<void> {
    memoryFallback.clear()
    if (!hasIndexedDb()) return
    const db = await openVaultDb()
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(VAULT_STORE, 'readwrite')
        tx.objectStore(VAULT_STORE).clear()
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error ?? new Error('Failed to clear encrypted BYOK vault'))
      })
    } finally {
      db.close()
    }
  },
}
