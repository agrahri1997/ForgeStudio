/**
 * BYOC Google Drive Client Adapter (Least-Privilege `drive.file` Scope Only).
 * Zero ForgeGrow server storage — browser syncs directly to user-owned Drive
 * ONLY when Network Mode leaves `'offline-strict'` and user authorizes `drive.file`.
 */
import { OfflineModeBlockedError, sharedModelRegistry, type LocalModelRegistry } from '@/engine/models/registry'
import { assertNoSecretsString } from '@/engine/workflows/validator'
import { throwIfCancelled, type CancelToken } from '@/shared/utils'

export const REQUIRED_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file' as const

export interface DriveFileMetadata {
  name: string
  mimeType: 'application/json' | 'video/mp4' | 'image/png'
  content: string | Uint8Array
}

export interface DriveTransport {
  uploadFile(token: string, file: DriveFileMetadata): Promise<{ fileId: string; name: string }>
  revokeToken?(token: string): Promise<void>
}

export class ByocDriveError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ByocDriveError'
  }
}

export class DriveByocClient {
  private accessToken: string | null = null
  private grantedScopes: string[] = []
  private registry: LocalModelRegistry
  private transport: DriveTransport

  constructor(transport: DriveTransport, registry: LocalModelRegistry = sharedModelRegistry) {
    this.transport = transport
    this.registry = registry
  }

  connectSession(accessToken: string, scopes: readonly string[]): void {
    if (this.registry.getNetworkMode() === 'offline-strict') {
      throw new OfflineModeBlockedError('Google Drive BYOC blocked while Network Mode is Offline-Strict.')
    }
    if (!accessToken.trim()) {
      throw new ByocDriveError('Missing Drive access token.')
    }
    if (!scopes.includes(REQUIRED_DRIVE_SCOPE)) {
      throw new ByocDriveError(`Least-privilege scope required: "${REQUIRED_DRIVE_SCOPE}".`)
    }
    const disallowed = scopes.filter((s) => s !== REQUIRED_DRIVE_SCOPE)
    if (disallowed.length > 0) {
      throw new ByocDriveError(`Refusing non-drive.file Google Drive scopes: ${disallowed.join(', ')}`)
    }
    this.accessToken = accessToken
    this.grantedScopes = [...scopes]
  }

  isConnected(): boolean {
    return this.accessToken !== null && this.grantedScopes.includes(REQUIRED_DRIVE_SCOPE)
  }

  async syncFile(file: DriveFileMetadata, cancelToken?: CancelToken): Promise<{ fileId: string; name: string }> {
    if (this.registry.getNetworkMode() === 'offline-strict') {
      throw new OfflineModeBlockedError('Google Drive BYOC blocked while Network Mode is Offline-Strict.')
    }
    if (!this.accessToken) {
      throw new ByocDriveError('Connect Google Drive with drive.file authorization first.')
    }
    const cleanName = file.name.trim()
    if (
      !cleanName ||
      cleanName === '.' ||
      cleanName === '..' ||
      cleanName.includes('..') ||
      cleanName.includes('/') ||
      cleanName.includes('\\') ||
      cleanName.includes('\0')
    ) {
      throw new ByocDriveError(`Unsafe Drive filename rejected: "${file.name}"`)
    }
    if (typeof file.content === 'string') {
      assertNoSecretsString(file.content)
    } else if (file.mimeType === 'application/json') {
      assertNoSecretsString(new TextDecoder('utf-8', { fatal: false }).decode(file.content))
    }
    throwIfCancelled(cancelToken)
    return this.transport.uploadFile(this.accessToken, file)
  }

  async disconnectAndRevoke(): Promise<void> {
    const tok = this.accessToken
    this.accessToken = null
    this.grantedScopes = []
    if (tok && this.transport.revokeToken) {
      await this.transport.revokeToken(tok)
    }
  }
}
