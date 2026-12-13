/**
 * Local Disk Workspace Adapter (M4 / v1.5.0).
 *
 * Enables direct workspace folder persistence of canonical `.fsproject.json`,
 * `.fsrecipe.json`, and `.fsreport.json` files without server storage.
 * Works with File System Access API (`FileSystemDirectoryHandle`) in browsers
 * and testable in-memory `DiskDirectoryAdapter` stores.
 */
import { assertNoSecretsString } from '@/engine/workflows/validator'

export interface DiskDirectoryAdapter {
  name: string
  readFile(relPath: string): Promise<string | null>
  writeFile(relPath: string, content: string): Promise<void>
  deleteFile(relPath: string): Promise<void>
  listFiles(): Promise<string[]>
}

export class WorkspacePathError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WorkspacePathError'
  }
}

const DISALLOWED_SEGMENTS = new Set(['.git', '.env', 'node_modules'])

export function normalizeSafeWorkspaceFilePath(relPath: string): string {
  const clean = relPath.trim()
  if (!clean || clean.includes('\0')) {
    throw new WorkspacePathError('Empty or invalid workspace path.')
  }
  if (clean.startsWith('/') || clean.includes('\\') || /^[a-zA-Z]:/.test(clean) || clean.includes('..')) {
    throw new WorkspacePathError(`Unsafe relative workspace path rejected: "${relPath}"`)
  }
  const parts = clean.split('/').filter(Boolean)
  if (parts.length === 0 || parts.length > 6) {
    throw new WorkspacePathError(`Invalid workspace path depth: "${relPath}"`)
  }
  for (const part of parts) {
    if (part === '.' || part === '..' || DISALLOWED_SEGMENTS.has(part) || part.startsWith('.env')) {
      throw new WorkspacePathError(`Disallowed workspace segment "${part}".`)
    }
  }
  return parts.join('/')
}

export class MemoryDiskDirectoryAdapter implements DiskDirectoryAdapter {
  readonly name: string
  private files = new Map<string, string>()

  constructor(name = 'local-workspace') {
    this.name = name
  }

  async readFile(relPath: string): Promise<string | null> {
    const key = normalizeSafeWorkspaceFilePath(relPath)
    return this.files.get(key) ?? null
  }

  async writeFile(relPath: string, content: string): Promise<void> {
    const key = normalizeSafeWorkspaceFilePath(relPath)
    this.files.set(key, content)
  }

  async deleteFile(relPath: string): Promise<void> {
    const key = normalizeSafeWorkspaceFilePath(relPath)
    this.files.delete(key)
  }

  async listFiles(): Promise<string[]> {
    return Array.from(this.files.keys()).sort()
  }
}

/** Browser File System Access API wrapper enforcing safe subpath boundaries. */
export function createBrowserFsAdapter(rootHandle: FileSystemDirectoryHandle): DiskDirectoryAdapter {
  const navigateParent = async (relPath: string, createDirs: boolean) => {
    const norm = normalizeSafeWorkspaceFilePath(relPath)
    const parts = norm.split('/')
    const fileName = parts.pop()!
    let dir = rootHandle
    for (const seg of parts) {
      dir = await dir.getDirectoryHandle(seg, { create: createDirs })
    }
    return { dir, fileName }
  }

  return {
    name: rootHandle.name,
    async readFile(relPath) {
      try {
        const { dir, fileName } = await navigateParent(relPath, false)
        const fh = await dir.getFileHandle(fileName, { create: false })
        const f = await fh.getFile()
        return await f.text()
      } catch {
        return null
      }
    },
    async writeFile(relPath, content) {
      const { dir, fileName } = await navigateParent(relPath, true)
      const fh = await dir.getFileHandle(fileName, { create: true })
      const w = await fh.createWritable()
      try {
        await w.write(content)
        await w.close()
      } catch (err) {
        await w.abort().catch(() => {})
        throw err
      }
    },
    async deleteFile(relPath) {
      try {
        const { dir, fileName } = await navigateParent(relPath, false)
        await dir.removeEntry(fileName)
      } catch {
        /* missing entry already deleted */
      }
    },
    async listFiles() {
      const names: string[] = []
      const walk = async (dir: FileSystemDirectoryHandle, prefix: string) => {
        const iter = (dir as FileSystemDirectoryHandle & { values(): AsyncIterableIterator<FileSystemHandle> }).values()
        for await (const handle of iter) {
          if (DISALLOWED_SEGMENTS.has(handle.name)) continue
          const rel = prefix ? `${prefix}/${handle.name}` : handle.name
          if (handle.kind === 'file') names.push(rel)
          else if (handle.kind === 'directory' && prefix.split('/').length < 4) {
            await walk(handle as FileSystemDirectoryHandle, rel)
          }
        }
      }
      await walk(rootHandle, '')
      return names.sort()
    },
  }
}

export class LocalDiskWorkspace {
  private adapter: DiskDirectoryAdapter
  private scratchFiles = new Set<string>()

  constructor(adapter: DiskDirectoryAdapter) {
    this.adapter = adapter
  }

  async writeContractFile(relPath: string, jsonText: string): Promise<void> {
    const safePath = normalizeSafeWorkspaceFilePath(relPath)
    assertNoSecretsString(jsonText)
    if (!/\.(fsproject|fsrecipe|fsreport|fsprofile|fstemplate)\.json$/i.test(safePath)) {
      throw new WorkspacePathError('Contract files must use an approved .fs*.json extension.')
    }
    await this.adapter.writeFile(safePath, jsonText)
  }

  async readContractFile(relPath: string): Promise<string | null> {
    return this.adapter.readFile(normalizeSafeWorkspaceFilePath(relPath))
  }

  async writeScratch(name: string, payload: string): Promise<string> {
    const safeName = normalizeSafeWorkspaceFilePath(`scratch/${name.replace(/[^a-zA-Z0-9._-]/g, '_')}`)
    await this.adapter.writeFile(safeName, payload)
    this.scratchFiles.add(safeName)
    return safeName
  }

  async cleanupScratch(): Promise<number> {
    let cleaned = 0
    for (const rel of this.scratchFiles) {
      await this.adapter.deleteFile(rel)
      cleaned++
    }
    this.scratchFiles.clear()
    return cleaned
  }

  async listFiles(): Promise<string[]> {
    return this.adapter.listFiles()
  }
}
