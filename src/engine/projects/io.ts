/**
 * Project persistence: save/load, autosave, crash recovery heartbeat,
 * portable JSON and hardened ZIP bundles.
 */
import {
  projectSchema,
  projectManifestSchema,
  SCHEMA_VERSION,
  type Project,
  type AssetRef,
  type ProjectManifest,
} from './schema'
import {
  dbPutProject,
  dbGetProject,
  dbListProjects,
  dbDeleteProject,
  dbPutAsset,
  dbGetAsset,
  dbDeleteAssets,
  dbGetAssets,
  type AssetRecord,
} from '@/engine/storage/db'
import { extractZipLimited, createZip, jsonEntry, safeEntryName, ZipLimitError, PROJECT_ZIP_LIMITS } from '@/engine/zip/hardened'
import { isAllowedAssetMime, IMPORT_LIMITS } from '@/engine/media/import'
import { mediaResourceManager } from '@/engine/resources/manager'
import { parseImageHeader, hasSvgHeader } from '@/engine/media/image-preflight'
import { uid } from '@/shared/utils'

const HEARTBEAT_KEY = 'forgestudio:open-project'
const HEARTBEAT_STALE_MS = 15_000

/* --------------------------------- Save ---------------------------------- */

export class QuotaExceededError extends Error {
  constructor(message = 'Browser storage quota exceeded') {
    super(message)
    this.name = 'QuotaExceededError'
  }
}

export async function saveProject(project: Project): Promise<void> {
  try {
    await dbPutProject({ ...project, updatedAt: Date.now() })
  } catch (err) {
    if (isQuotaError(err)) throw new QuotaExceededError()
    throw err
  }
}

function isQuotaError(err: unknown): boolean {
  return err instanceof DOMException && (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED')
}

export async function loadProject(id: string): Promise<Project | undefined> {
  const raw = await dbGetProject(id)
  if (!raw) return undefined
  const parsed = projectSchema.safeParse(raw)
  if (!parsed.success) {
    throw new Error(`Stored project "${id}" failed schema validation: ${parsed.error.issues[0]?.message}`)
  }
  return parsed.data
}

export async function listProjects(): Promise<Project[]> {
  const raw = await dbListProjects()
  const valid: Project[] = []
  for (const p of raw) {
    const parsed = projectSchema.safeParse(p)
    if (parsed.success) valid.push(parsed.data)
  }
  return valid.sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function deleteProjectCascade(project: Project): Promise<void> {
  await dbDeleteProject(project.id)
  // Remove assets no longer referenced by any remaining project.
  const remaining = await dbListProjects()
  const stillUsed = new Set<string>()
  for (const p of remaining) {
    for (const a of p.assets) stillUsed.add(a.id)
  }
  const orphans = project.assets.filter((a) => !stillUsed.has(a.id)).map((a) => a.id)
  if (orphans.length > 0) await dbDeleteAssets(orphans)
  await mediaResourceManager.releaseProjectResources(project.id, orphans)
}

/* ------------------------------- Heartbeat -------------------------------- */

export interface HeartbeatInfo {
  id: string
  ts: number
}

export function writeHeartbeat(projectId: string): void {
  try {
    localStorage.setItem(HEARTBEAT_KEY, JSON.stringify({ id: projectId, ts: Date.now() }))
  } catch {
    /* storage unavailable — recovery degraded, not fatal */
  }
}

export function clearHeartbeat(): void {
  try {
    localStorage.removeItem(HEARTBEAT_KEY)
  } catch {
    /* ignore */
  }
}

export function readHeartbeat(): HeartbeatInfo | null {
  try {
    const raw = localStorage.getItem(HEARTBEAT_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as HeartbeatInfo
    if (typeof parsed.id !== 'string' || typeof parsed.ts !== 'number') return null
    return parsed
  } catch {
    return null
  }
}

/** A heartbeat is "crashed" if it stopped updating while a project was open. */
export function isCrashedHeartbeat(hb: HeartbeatInfo | null): boolean {
  return hb !== null && Date.now() - hb.ts > HEARTBEAT_STALE_MS
}

/* ------------------------- Portable project files -------------------------- */

export function projectToPortableJson(project: Project): string {
  const manifest: ProjectManifest = {
    app: 'forgestudio',
    manifestVersion: 1,
    project,
    mediaFiles: {},
  }
  return JSON.stringify(manifest, null, 2)
}

export async function projectToCanonicalJson(project: Project): Promise<string> {
  const { toCanonicalFsProject } = await import('@/engine/workflows/validator')
  return JSON.stringify(toCanonicalFsProject(project), null, 2)
}

/** Honest cap for portable bundles: export refuses (clear message) beyond this. */
const PROJECT_BUNDLE_MAX_BYTES = 1024 * 1024 * 1024
/** Bundles above this are rejected at import before any materialization. */
const PROJECT_BUNDLE_IMPORT_MAX_BYTES = 1024 * 1024 * 1024
/** Cap JSON project manifests before calling file.text() / JSON.parse(). */
const PROJECT_MANIFEST_MAX_BYTES = 16 * 1024 * 1024

export async function exportProjectZip(project: Project): Promise<Blob> {
  const assets = await dbGetAssets(project.assets.map((a) => a.id))
  if (assets.length !== project.assets.length) {
    throw new ProjectImportError('One or more media assets could not be loaded from local storage for bundling.')
  }
  const mediaFiles: Record<string, string> = {}
  const files: ReturnType<typeof jsonEntry>[] = []
  let totalBytes = 0
  for (const asset of assets) {
    const dot = asset.name.lastIndexOf('.')
    const rawExt = dot >= 0 ? asset.name.slice(dot + 1).toLowerCase() : 'bin'
    const ext = rawExt.replace(/[^a-z0-9]/g, '').slice(0, 12) || 'bin'
    const fileName = `media/${asset.id}.${ext}`
    mediaFiles[asset.id] = fileName
    totalBytes += asset.blob.size
    if (totalBytes > PROJECT_BUNDLE_MAX_BYTES) {
      throw new ProjectImportError(
        `Project bundle exceeds ${Math.round(PROJECT_BUNDLE_MAX_BYTES / 1024 / 1024)} MB of media — export it in parts, or remove the largest files first.`,
      )
    }
    files.push({ name: fileName, data: new Uint8Array(await asset.blob.arrayBuffer()) })
  }
  const manifest: ProjectManifest = { app: 'forgestudio', manifestVersion: 1, project, mediaFiles }
  files.push(jsonEntry('project.json', manifest))
  const zipped = createZip(files)
  return new Blob([zipped as BlobPart], { type: 'application/zip' })
}

export interface ImportedProject {
  project: Project
  /** Imported asset blobs keyed by assetId, to be persisted by the caller. */
  assetBlobs: Map<string, { blob: Blob; ref: AssetRef }>
}

export class ProjectImportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ProjectImportError'
  }
}

export async function importProjectFile(file: File): Promise<ImportedProject> {
  if (file.size > PROJECT_BUNDLE_IMPORT_MAX_BYTES) {
    throw new ProjectImportError(
      `Project bundle is ${Math.round(file.size / 1024 / 1024)} MB; the import limit is ${Math.round(PROJECT_BUNDLE_IMPORT_MAX_BYTES / 1024 / 1024)} MB.`,
    )
  }
  const name = file.name.toLowerCase()
  if (name.endsWith('.json') || name.endsWith('.fsproject')) {
    if (file.size > PROJECT_MANIFEST_MAX_BYTES) {
      throw new ProjectImportError('JSON project manifest exceeds the 16 MB limit.')
    }
    return importProjectJson(await file.text())
  }
  if (name.endsWith('.zip') || file.type === 'application/zip') {
    return importProjectZip(new Uint8Array(await file.arrayBuffer()))
  }
  throw new ProjectImportError('Unsupported project file. Expected a .fsproject, .json, or .zip ForgeStudio project.')
}

function parseManifestObject(rawText: string, label: string): ProjectManifest {
  if (rawText.length > PROJECT_MANIFEST_MAX_BYTES) {
    throw new ProjectImportError(`${label} exceeds the 16 MB limit.`)
  }
  let rawParsed: unknown
  try {
    rawParsed = JSON.parse(rawText)
  } catch {
    throw new ProjectImportError(`${label} is not a valid ForgeStudio project (invalid JSON).`)
  }
  try {
    return projectManifestSchema.parse(rawParsed)
  } catch (err) {
    const zodErr = err as { issues?: { message: string }[] }
    const rawVersion = (rawParsed as { project?: { schemaVersion?: number } } | null)?.project?.schemaVersion
    if (typeof rawVersion === 'number' && rawVersion > SCHEMA_VERSION) {
      throw new ProjectImportError(
        `This project uses schema version ${rawVersion}; this ForgeStudio supports version ${SCHEMA_VERSION}. It was created by a newer version of ForgeStudio — upgrade ForgeStudio to open it.`,
      )
    }
    throw new ProjectImportError(
      `${label} is not a valid ForgeStudio manifest${zodErr.issues?.[0] ? `: ${zodErr.issues[0].message}` : ''}.`,
    )
  }
}

async function importProjectJson(text: string): Promise<ImportedProject> {
  let rawObj: Record<string, unknown> | null
  try {
    rawObj = JSON.parse(text) as Record<string, unknown>
  } catch {
    throw new ProjectImportError('This file is not a valid ForgeStudio project (invalid JSON).')
  }
  if (rawObj && rawObj.kind === 'fsproject') {
    try {
      const { parseFsProjectJson } = await import('@/engine/workflows/validator')
      const contract = parseFsProjectJson(text)
      if (contract.project.assets.length > 0) {
        throw new ProjectImportError(
          'This .fsproject contract references media assets not bundled inline. Import a ZIP bundle, or remove missing assets first.',
        )
      }
      return { project: reIdProject(contract.project), assetBlobs: new Map() }
    } catch (err) {
      if (err instanceof ProjectImportError) throw err
      throw new ProjectImportError(err instanceof Error ? err.message : 'Invalid .fsproject contract.')
    }
  }
  const manifest = parseManifestObject(text, 'This file')
  const hasMedia = Object.keys(manifest.mediaFiles).length > 0
  if (hasMedia) {
    throw new ProjectImportError(
      'This JSON project references embedded media. Import the ZIP bundle instead so media can be restored.',
    )
  }
  if (manifest.project.assets.length > 0) {
    throw new ProjectImportError(
      'This project references media assets that are not included in the JSON file. Import a ZIP bundle, or re-link media after import.',
    )
  }
  return { project: reIdProject(manifest.project), assetBlobs: new Map() }
}

async function importProjectZip(data: Uint8Array): Promise<ImportedProject> {
  let entries
  try {
    entries = await extractZipLimited(data, PROJECT_ZIP_LIMITS)
  } catch (err) {
    if (err instanceof ZipLimitError) throw new ProjectImportError(`Project bundle rejected: ${err.message}`)
    throw new ProjectImportError('This file is not a valid ZIP project bundle.')
  }
  const manifestEntry = entries.find((e) => e.name === 'project.json')
  if (!manifestEntry) throw new ProjectImportError('Project bundle is missing project.json.')
  if (manifestEntry.data.byteLength > PROJECT_MANIFEST_MAX_BYTES) {
    throw new ProjectImportError('project.json exceeds the 16 MB manifest limit.')
  }
  const manifest = parseManifestObject(new TextDecoder().decode(manifestEntry.data), 'project.json')
  const byName = new Map(entries.map((e) => [e.name, e]))
  const assetBlobs = new Map<string, { blob: Blob; ref: AssetRef }>()
  const assetIdMap = new Map<string, string>()

  for (const ref of manifest.project.assets) {
    if (!Object.hasOwn(manifest.mediaFiles, ref.id)) {
      throw new ProjectImportError(`Project bundle is missing media mapping for asset "${ref.name}".`)
    }
    const rawFileName = manifest.mediaFiles[ref.id]!
    const safeFileName = safeEntryName(rawFileName)
    const entry = safeFileName ? byName.get(safeFileName) : undefined
    if (!entry) {
      throw new ProjectImportError(`Project bundle is missing embedded file "${rawFileName}".`)
    }
    if (!isAllowedAssetMime(ref.kind, ref.mime)) {
      throw new ProjectImportError(`Asset "${ref.name}" has unsupported or disallowed MIME type "${ref.mime}".`)
    }
    if (entry.data.byteLength !== ref.size) {
      throw new ProjectImportError(`Asset "${ref.name}" size does not match project manifest.`)
    }
    const maxBytes =
      ref.kind === 'image'
        ? IMPORT_LIMITS.imageMaxBytes
        : ref.kind === 'video'
          ? IMPORT_LIMITS.videoMaxBytes
          : IMPORT_LIMITS.audioMaxBytes
    if (entry.data.byteLength > maxBytes) {
      throw new ProjectImportError(`Asset "${ref.name}" exceeds the ${ref.kind} import size limit.`)
    }
    if (ref.kind === 'image') {
      if (hasSvgHeader(entry.data)) {
        throw new ProjectImportError(`Asset "${ref.name}" contains SVG markup, which is rejected for security reasons.`)
      }
      const hdr = parseImageHeader(entry.data.subarray(0, Math.min(entry.data.byteLength, 65_536)))
      if (hdr) {
        if (hdr.width * hdr.height > IMPORT_LIMITS.imageMaxPixels || hdr.width > IMPORT_LIMITS.imageMaxSide || hdr.height > IMPORT_LIMITS.imageMaxSide) {
          throw new ProjectImportError(`Embedded image "${ref.name}" (${hdr.width}×${hdr.height}) exceeds safe image dimension limits.`)
        }
      }
    }

    const freshId = uid('asset')
    assetIdMap.set(ref.id, freshId)
    const freshRef: AssetRef = { ...ref, id: freshId }
    assetBlobs.set(freshId, { blob: new Blob([entry.data as BlobPart], { type: ref.mime }), ref: freshRef })
  }

  return { project: reIdProject(manifest.project, assetIdMap), assetBlobs }
}

/** Give an imported project (and any bundled assets) fresh identities so it cannot collide locally. */
function reIdProject(project: Project, assetIdMap?: Map<string, string>): Project {
  const mapId = (id: string) => assetIdMap?.get(id) ?? id
  return {
    ...project,
    id: uid('proj'),
    createdAt: Date.now(),
    updatedAt: Date.now(),
    assets: project.assets.map((a) => ({ ...a, id: mapId(a.id) })),
    imageDoc: project.imageDoc
      ? { ...project.imageDoc, baseAssetId: project.imageDoc.baseAssetId === 'none' ? 'none' : mapId(project.imageDoc.baseAssetId) }
      : undefined,
    videoDoc: project.videoDoc
      ? {
          ...project.videoDoc,
          clips: project.videoDoc.clips.map((c) => ({ ...c, assetId: mapId(c.assetId) })),
          audioClips: project.videoDoc.audioClips.map((a) => ({ ...a, assetId: mapId(a.assetId) })),
        }
      : undefined,
    gifDoc: project.gifDoc
      ? { ...project.gifDoc, frames: project.gifDoc.frames.map((f) => ({ ...f, assetId: mapId(f.assetId) })) }
      : undefined,
    watermarkDoc: project.watermarkDoc
      ? { ...project.watermarkDoc, assetIds: project.watermarkDoc.assetIds.map((id) => mapId(id)) }
      : undefined,
  }
}

export async function persistImportedProject(
  project: Project,
  assetBlobs: Map<string, { blob: Blob; ref: AssetRef }>,
): Promise<void> {
  for (const [, { blob, ref }] of assetBlobs) {
    const record: AssetRecord = {
      id: ref.id,
      hash: ref.hash,
      kind: ref.kind,
      mime: ref.mime,
      name: ref.name,
      size: ref.size,
      width: ref.width,
      height: ref.height,
      duration: ref.duration,
      addedAt: ref.addedAt,
      blob,
    }
    await dbPutAsset(record)
  }
  await saveProject(project)
}

export async function getAssetBlob(assetId: string): Promise<Blob | undefined> {
  const rec = await dbGetAsset(assetId)
  return rec?.blob
}
