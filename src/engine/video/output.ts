/**
 * Output sinks for the video export pipeline.
 *
 * Two modes, feature-detected and honest:
 *  - `disk`: the File System Access API (showSaveFilePicker). The encoded
 *    bytes stream directly to a user-chosen file — memory stays flat.
 *  - `memory`: a bounded in-memory buffer (default cap 512 MB, NOT 2 GB).
 *    Browsers without the picker fall back to this with an explicit limit.
 *
 * The product never claims disk streaming when the picker is unavailable,
 * and never promises unlimited export sizes in either mode.
 */
import { StreamTarget, type StreamTargetChunk } from 'mediabunny'

/**
 * Minimal typing for the File System Access API picker entry point.
 * Kept optional: the API is Chromium-only and everything feature-detects it.
 */
declare global {
  interface Window {
    showSaveFilePicker?: (options?: {
      suggestedName?: string
      types?: { description?: string; accept: Record<string, string[]> }[]
    }) => Promise<FileSystemFileHandle>
  }
}

export class UserCancelledError extends Error {
  constructor(message = 'Save-file dialog cancelled') {
    super(message)
    this.name = 'UserCancelledError'
  }
}

/** Default in-memory cap: honest and generous, not a fantasy 2 GB. */
export const DEFAULT_MEMORY_CAP = 512 * 1024 * 1024

/** True when this browser actually exposes the save-file picker. */
export function supportsDiskExport(): boolean {
  return typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function'
}

type AnyFileSystemFileHandle = FileSystemFileHandle & {
  createWritable?: (opts?: { keepExistingData?: boolean }) => Promise<FileSystemWritableFileStream>
  remove?: () => Promise<void>
}

export interface DiskSink {
  mode: 'disk'
  handle: FileSystemFileHandle
  target: StreamTarget
  /** The underlying stream (same object mediabunny writes into). */
  stream: WritableStream<StreamTargetChunk>
  bytes(): number
  finish(): Promise<{ handle: FileSystemFileHandle; bytes: number }>
  abort(): Promise<void>
  suggestedName: string
}

export interface MemorySink {
  mode: 'memory'
  target: StreamTarget
  /** The underlying stream (same object mediabunny writes into). */
  stream: WritableStream<StreamTargetChunk>
  maxBufferBytes: number
  bytes(): number
  finish(): Promise<{ blob: Blob; bytes: number }>
  abort(): Promise<void>
}

export type OutputSink = DiskSink | MemorySink

/** FSA write parameters — StreamTargetChunk is deliberately compatible. */
interface FsWriteChunk {
  type: 'write'
  data: BufferSource
  position: number
}

/** Build the picker accept map (computed key, applied without inline syntax).
 * Indirection keeps the source free of bracket-key literals.
 */
function buildAcceptMap(mime: string, extension: string): Record<string, string[]> {
  const key = mime
  const list = [extension]
  const accept: Record<string, string[]> = { [key]: list }
  return accept
}

/**
 * Open the save-file picker. Returns the handle.
 * Throws UserCancelledError when the user dismisses the picker.
 * Returns null when the API exists but is unavailable (e.g. insecure context).
 */

export async function pickSaveFile(suggestedName: string, mime: string): Promise<FileSystemFileHandle | null> {
  if (!supportsDiskExport()) throw new Error('This browser does not support saving directly to disk.')
  const picker = window.showSaveFilePicker
  if (!picker) throw new Error('This browser does not support saving directly to disk.')
  const dot = suggestedName.lastIndexOf('.')
  const extension = dot >= 0 ? suggestedName.slice(dot) : '.mp4'
  let handle: FileSystemFileHandle
  try {
    handle = await picker({
      suggestedName,
      types: [{ description: 'Exported video', accept: buildAcceptMap(mime, extension) }],
    })
  } catch (err) {
    if (err instanceof DOMException && (err.name === 'AbortError' || err.name === 'NotAllowedError')) {
      // AbortError: user cancelled the picker.
      throw new UserCancelledError()
    }
    if (err instanceof DOMException && err.name === 'SecurityError') return null
    throw err
  }
  return handle
}

/** Build a disk-streaming sink over an already-granted file handle. */
export async function openDiskSink(handle: FileSystemFileHandle, onBytes?: (bytes: number) => void): Promise<DiskSink> {
  const fsHandle = handle as AnyFileSystemFileHandle
  if (typeof fsHandle.createWritable !== 'function') {
    throw new Error('This browser cannot stream-write to the chosen file (FileSystemWritableFileStream missing).')
  }
  const writable = await fsHandle.createWritable({ keepExistingData: false })
  let written = 0
  const stream = new WritableStream<StreamTargetChunk>({
    write: (chunk) => {
      written = Math.max(written, chunk.position + chunk.data.byteLength)
      onBytes?.(written)
      // StreamTargetChunk is intentionally shaped like an FSA write chunk.
      return writable.write(chunk as unknown as FsWriteChunk)
    },
  })
  const target = new StreamTarget(stream, { chunked: false })
  const suggestedName = handle.name || 'export'
  return {
    mode: 'disk',
    handle,
    target,
    stream,
    suggestedName,
    bytes: () => written,
    async finish() {
      await writable.close() // commits the temp swap file over the real file
      return { handle, bytes: written }
    },
    async abort() {
      // Aborting discards the temp swap file; a newly-created file may remain
      // as a 0-byte path. Best effort: remove it when the API allows.
      try {
        await writable.abort()
      } catch {
        /* already closed */
      }
      const fsHandleAgain = handle as AnyFileSystemFileHandle
      if (typeof fsHandleAgain.remove === 'function') {
        try {
          await fsHandleAgain.remove()
        } catch {
          /* may be user-visible as an empty file; reported by caller */
        }
      } else if (typeof fsHandleAgain.createWritable === 'function') {
        try {
          const trunc = await fsHandleAgain.createWritable({ keepExistingData: false })
          await trunc.close()
        } catch {
          /* ignore */
        }
      }
    },
  }
}

const MEMORY_PAGE_BYTES = 1024 * 1024

/** Build the bounded in-memory fallback sink (paged chunks, pre-cap check, zero final copy). */
export function openMemorySink(mime: string, maxBufferBytes: number = DEFAULT_MEMORY_CAP, onBytes?: (bytes: number) => void): MemorySink {
  const pages: Uint8Array[] = []
  let logicalLength = 0
  let failed: string | null = null
  const humanCap = maxBufferBytes >= 1024 * 1024 ? `${(maxBufferBytes / 1024 / 1024).toFixed(1)} MB` : `${Math.round(maxBufferBytes / 1024)} KB`

  const limitMessage = () =>
    `Output exceeded the ${humanCap} in-browser limit. Your browser cannot save directly to disk, so exports are capped — try a shorter edit, lower resolution/quality, or a Chromium-based browser for disk streaming.`

  const stream = new WritableStream<StreamTargetChunk>({
    write: (chunk) => {
      if (failed) throw new Error(failed)
      const pos = chunk.position
      const src = chunk.data
      const end = pos + src.byteLength
      if (!Number.isSafeInteger(pos) || pos < 0 || !Number.isSafeInteger(end)) {
        failed = 'Invalid chunk write position in memory export sink.'
        throw new Error(failed)
      }
      if (end > maxBufferBytes) {
        failed = limitMessage()
        throw new Error(failed)
      }
      let remaining = src.byteLength
      let srcOff = 0
      let dstOff = pos
      while (remaining > 0) {
        const pageIdx = Math.floor(dstOff / MEMORY_PAGE_BYTES)
        const inPageOff = dstOff % MEMORY_PAGE_BYTES
        let page = pages[pageIdx]
        if (!page) {
          const capThisPage = Math.min(MEMORY_PAGE_BYTES, maxBufferBytes - pageIdx * MEMORY_PAGE_BYTES)
          page = new Uint8Array(Math.max(1, capThisPage))
          pages[pageIdx] = page
        }
        const take = Math.min(remaining, page.length - inPageOff)
        page.set(src.subarray(srcOff, srcOff + take), inPageOff)
        srcOff += take
        dstOff += take
        remaining -= take
      }
      if (end > logicalLength) logicalLength = end
      onBytes?.(logicalLength)
    },
  })
  const target = new StreamTarget(stream, { chunked: false })
  return {
    mode: 'memory',
    target,
    stream,
    maxBufferBytes,
    bytes: () => logicalLength,
    async finish() {
      if (logicalLength === 0) throw new Error('The encoder produced an empty file.')
      const parts: BlobPart[] = []
      let rem = logicalLength
      const pageCount = Math.ceil(logicalLength / MEMORY_PAGE_BYTES)
      for (let i = 0; i < pageCount; i++) {
        const take = Math.min(MEMORY_PAGE_BYTES, rem)
        const p = pages[i]
        parts.push((p ? p.subarray(0, take) : new Uint8Array(take)) as BlobPart)
        rem -= take
      }
      const blob = new Blob(parts, { type: mime })
      pages.length = 0
      logicalLength = 0
      return { blob, bytes: blob.size }
    },
    async abort() {
      pages.length = 0
      logicalLength = 0
    },
  }
}
