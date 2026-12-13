/**
 * Security-Hardened BYOK Vault & Pre-Flight Egress Gate (M5 / v1.6.0).
 *
 * Security Guarantees (reviewed in M5_WEBGPU_BYO_REPORT.md):
 *  1. Zero plaintext API keys in `localStorage` or `sessionStorage`.
 *  2. Default Session-Only RAM storage (or Worker RAM) — zero disk write unless user opts into PBKDF2-encrypted vault.
 *  3. Encrypted Vault uses PBKDF2 (600,000 iterations, SHA-256, 16-byte random salt) + AES-256-GCM (12-byte random IV).
 *  4. Raw media (`video/*`, `audio/*`) is NEVER permitted in BYOK egress; max payload 512 KB (transcripts or downscaled EXIF-free frames).
 *  5. Strict HTTPS provider allowlist + loopback `127.0.0.1` only; blocks SSRF / RFC1918 / metadata IPs / arbitrary HTTP.
 *  6. One-click `"Wipe Keys & Lock Offline"` kill switch clears all keys and reverts network mode to `'offline-strict'`.
 */
import { OfflineModeBlockedError, sharedModelRegistry, type LocalModelRegistry } from '@/engine/models/registry'
import { scrubSensitiveText } from '@/engine/workflows/validator'

export const PBKDF2_ITERATIONS = 600_000
export const MAX_PBKDF2_ITERATIONS = 5_000_000
export const MAX_BYOK_PAYLOAD_BYTES = 512 * 1024 // 512 KB cap — raw video/audio stays local

export const APPROVED_PROVIDER_HOSTS: Record<ByokProvider, ReadonlySet<string>> = {
  openai: new Set(['api.openai.com']),
  anthropic: new Set(['api.anthropic.com']),
  gemini: new Set(['generativelanguage.googleapis.com']),
  'local-loopback': new Set(['127.0.0.1', 'localhost']),
}

const SAFE_BYOK_MIMES = new Set([
  'text/plain',
  'application/json',
  'image/png',
  'image/jpeg',
  'image/webp',
])

export type ByokProvider = 'openai' | 'anthropic' | 'gemini' | 'local-loopback'

export interface EncryptedVaultRecord {
  version: 1
  keyId: string
  provider: ByokProvider
  kdf: 'PBKDF2-SHA256'
  iterations: number
  saltHex: string
  ivHex: string
  ciphertextHex: string
  createdAt: number
}

export interface EgressPreview {
  previewId: string
  provider: ByokProvider
  endpointUrl: string
  payloadType: 'transcript-text' | 'downscaled-keyframe'
  exactBytes: number
  freeTierWarning: string
  confirmRequired: true
}

export class ByokSecurityError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ByokSecurityError'
  }
}

function bytesToHex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
}

function hexToBytes(hex: string): Uint8Array {
  if (!/^[a-fA-F0-9]+$/.test(hex) || hex.length % 2 !== 0) {
    throw new ByokSecurityError('Malformed hex buffer in vault record.')
  }
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  }
  return out
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

async function deriveAesKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  if (!passphrase || passphrase.length < 8) {
    throw new ByokSecurityError('Vault passphrase must be at least 8 characters.')
  }
  const enc = new TextEncoder()
  const baseKey = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  )
  return globalThis.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

/** Encrypt an API key cleanly with PBKDF2-SHA256 + AES-256-GCM using fresh random salt and IV. */
export async function encryptKeyForVault(opts: {
  keyId: string
  provider: ByokProvider
  apiKey: string
  passphrase: string
  iterations?: number
}): Promise<EncryptedVaultRecord> {
  const cleanKey = opts.apiKey.trim()
  if (!cleanKey) throw new ByokSecurityError('API key cannot be empty.')
  const iterations = opts.iterations ?? PBKDF2_ITERATIONS
  if (iterations < PBKDF2_ITERATIONS || iterations > MAX_PBKDF2_ITERATIONS) {
    throw new ByokSecurityError(`PBKDF2 iteration count must stay within ${PBKDF2_ITERATIONS} .. ${MAX_PBKDF2_ITERATIONS}.`)
  }
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16))
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12))
  const aesKey = await deriveAesKey(opts.passphrase, salt, iterations)
  const ct = await globalThis.crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      additionalData: new TextEncoder().encode(`${opts.keyId}::${opts.provider}`),
    },
    aesKey,
    new TextEncoder().encode(cleanKey),
  )
  return {
    version: 1,
    keyId: opts.keyId,
    provider: opts.provider,
    kdf: 'PBKDF2-SHA256',
    iterations,
    saltHex: bytesToHex(salt),
    ivHex: bytesToHex(iv),
    ciphertextHex: bytesToHex(new Uint8Array(ct)),
    createdAt: Date.now(),
  }
}

export async function decryptKeyFromVault(record: EncryptedVaultRecord, passphrase: string): Promise<string> {
  if (record.version !== 1 || record.kdf !== 'PBKDF2-SHA256') {
    throw new ByokSecurityError('Unsupported or tampered encrypted vault record format.')
  }
  if (record.iterations < PBKDF2_ITERATIONS || record.iterations > MAX_PBKDF2_ITERATIONS) {
    throw new ByokSecurityError(`Vault record iteration count (${record.iterations}) is out of allowed bounds.`)
  }
  const salt = hexToBytes(record.saltHex)
  const iv = hexToBytes(record.ivHex)
  if (salt.length < 16 || iv.length !== 12) {
    throw new ByokSecurityError('Malformed vault salt or IV length.')
  }
  const ct = hexToBytes(record.ciphertextHex)
  const aesKey = await deriveAesKey(passphrase, salt, record.iterations)
  try {
    const plain = await globalThis.crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(iv),
        additionalData: new TextEncoder().encode(`${record.keyId}::${record.provider}`),
      },
      aesKey,
      toArrayBuffer(ct),
    )
    return new TextDecoder().decode(plain)
  } catch {
    throw new ByokSecurityError('Vault decryption failed: invalid passphrase or tampered ciphertext.')
  }
}

/** Validate provider endpoint URL against strict HTTPS allowlist or explicit local loopback, optionally bound to provider. */
export function isApprovedProviderEndpoint(endpointUrl: string, provider?: ByokProvider): boolean {
  let u: URL
  try {
    u = new URL(endpointUrl)
  } catch {
    return false
  }
  if (u.username || u.password) return false
  const host = u.hostname.toLowerCase()
  if (u.protocol === 'http:') {
    if (provider && provider !== 'local-loopback') return false
    return host === '127.0.0.1' || host === 'localhost'
  }
  if (u.protocol === 'https:') {
    if (provider) return APPROVED_PROVIDER_HOSTS[provider].has(host)
    return (
      APPROVED_PROVIDER_HOSTS.openai.has(host) ||
      APPROVED_PROVIDER_HOSTS.anthropic.has(host) ||
      APPROVED_PROVIDER_HOSTS.gemini.has(host)
    )
  }
  return false
}

export function buildEgressPreview(opts: {
  provider: ByokProvider
  endpointUrl: string
  payloadType: 'transcript-text' | 'downscaled-keyframe'
  payloadMime: string
  payloadBytes: Uint8Array
  registry?: LocalModelRegistry
}): EgressPreview {
  const reg = opts.registry ?? sharedModelRegistry
  if (reg.getNetworkMode() !== 'byok-assisted') {
    throw new OfflineModeBlockedError('BYOK egress requires Network Mode to be set to byok-assisted.')
  }
  if (!isApprovedProviderEndpoint(opts.endpointUrl, opts.provider)) {
    throw new ByokSecurityError(`Unapproved or mismatched BYOK endpoint rejected: ${scrubSensitiveText(opts.endpointUrl)}`)
  }
  const cleanMime = opts.payloadMime.trim().toLowerCase().split(';')[0] ?? ''
  if (!SAFE_BYOK_MIMES.has(cleanMime)) {
    throw new ByokSecurityError(`Disallowed BYOK MIME "${cleanMime}" — raw video/audio and arbitrary binaries stay local.`)
  }
  if (opts.payloadBytes.byteLength === 0 || opts.payloadBytes.byteLength > MAX_BYOK_PAYLOAD_BYTES) {
    throw new ByokSecurityError(
      `BYOK payload size (${opts.payloadBytes.byteLength} B) must stay within 1 B .. ${MAX_BYOK_PAYLOAD_BYTES} B.`,
    )
  }

  return {
    previewId: `egress_${Date.now()}_${bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(4)))}`,
    provider: opts.provider,
    endpointUrl: opts.endpointUrl,
    payloadType: opts.payloadType,
    exactBytes: opts.payloadBytes.byteLength,
    freeTierWarning:
      'Free API tiers may retain or review prompts under provider terms; confirm before sending minimized text or downscaled frames.',
    confirmRequired: true,
  }
}

/** Guard verifying zero plaintext provider keys exist inside browser Web Storage (`localStorage`/`sessionStorage`). */
export function assertNoPlaintextKeysInWebStorage(storage?: Pick<Storage, 'length' | 'key' | 'getItem'>): void {
  const keyPat = /\b(?:sk-(?:proj-|ant-|live-|test-)?[a-zA-Z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|ya29\.[0-9A-Za-z_-]{16,}|Bearer\s+[A-Za-z0-9._~+/-]{12,}=*)\b/i
  const scanStore = (target?: Pick<Storage, 'length' | 'key' | 'getItem'>) => {
    if (!target) return
    for (let i = 0; i < target.length; i++) {
      const k = target.key(i)
      if (!k) continue
      const val = target.getItem(k) ?? ''
      if (keyPat.test(k) || keyPat.test(val)) {
        throw new ByokSecurityError(`Plaintext API key detected in Web Storage key "${k}".`)
      }
    }
  }
  if (storage) {
    scanStore(storage)
    return
  }
  if (typeof globalThis.localStorage !== 'undefined') scanStore(globalThis.localStorage)
  if (typeof globalThis.sessionStorage !== 'undefined') scanStore(globalThis.sessionStorage)
}

export interface ByokVaultStore {
  wipeAll(): Promise<void> | void
}

/** One-click `"Wipe Keys & Lock Offline"` kill switch — always completes all lock/wipe steps cleanly. */
export async function wipeKeysAndLockOffline(opts: {
  vaultStore?: ByokVaultStore
  sessionMap?: Map<string, unknown>
  workerWipe?: () => Promise<void> | void
  driveClient?: { disconnectAndRevoke(): Promise<void> }
  registry?: LocalModelRegistry
} = {}): Promise<void> {
  const errors: unknown[] = []
  try {
    opts.sessionMap?.clear()
    if (opts.workerWipe) {
      try {
        await opts.workerWipe()
      } catch (err) {
        errors.push(err)
      }
    }
    if (opts.driveClient) {
      try {
        await opts.driveClient.disconnectAndRevoke()
      } catch (err) {
        errors.push(err)
      }
    }
    if (opts.vaultStore) {
      try {
        await opts.vaultStore.wipeAll()
      } catch (err) {
        errors.push(err)
      }
    }
  } finally {
    const reg = opts.registry ?? sharedModelRegistry
    try {
      await reg.purgeModelCacheAsync()
    } catch (err) {
      errors.push(err)
    } finally {
      reg.setNetworkMode('offline-strict')
    }
  }
  if (errors.length > 0) {
    throw errors[0] instanceof Error ? errors[0] : new ByokSecurityError('Partial cleanup error while locking offline.')
  }
}
