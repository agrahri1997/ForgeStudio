/**
 * Hardened parser, migrations, DAG verifier & injection guard for ForgeStudio
 * Open Creative Workflow Standard v1.0 (.fstemplate / .fsrecipe / .fsprofile / .fsreport).
 */
import {
  WORKFLOW_LIMITS,
  WORKFLOW_SCHEMA_VERSION,
  fsTemplateSchema,
  fsRecipeSchema,
  fsProfileSchema,
  fsReportSchema,
  fsProjectContractSchema,
  type FsTemplate,
  type FsRecipe,
  type FsProfile,
  type FsReport,
  type FsProjectContract,
  type QaCheckState,
} from './schemas'
import type { Project } from '@/engine/projects/schema'

export class WorkflowValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WorkflowValidationError'
  }
}

const POISON_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const SECRET_KEY_RE = /^(?:api[_-]?key|apikey|secret|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key|auth[_-]?token|password|bearer|authorization)$/i
const SECRET_VALUE_PATTERNS = [
  /\bsk-(?:proj-|ant-|live-|test-)?[a-zA-Z0-9_-]{16,}\b/,
  /\bAIza[0-9A-Za-z_-]{20,}\b/,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/,
  /\bya29\.[0-9A-Za-z_-]{16,}\b/,
  /\bBearer\s+[A-Za-z0-9._~+/-]{12,}=*/i,
  /-----BEGIN (?:[A-Z0-9 ]+)?PRIVATE KEY-----/,
]

const UNSAFE_STRING_PATTERNS = [
  /<\s*(?:script|iframe|object|embed)\b/i,
  /\b(?:javascript|vbscript)\s*:/i,
  /^data\s*:/i,
  /\bon[a-z]{2,}\s*=/i,
  /(?:^|[\s"'=(])(?:https?|ftp|file):\/\//i,
  /^\/\//,
  /(?:^|[\\/])\.\.(?:$|[\\/])/,
  /\\/,
  /\0/,
]

/** Scrub any credential/API key tokens before persisting `.fsreport.json` logs or errors. */
export function scrubSensitiveText(input: string): string {
  let out = input
  for (const pat of SECRET_VALUE_PATTERNS) {
    out = out.replace(new RegExp(pat.source, pat.flags.includes('i') ? 'gi' : 'g'), '[REDACTED]')
  }
  out = out.replace(/(api[_-]?key|token|secret|password|authorization)\s*[:=]\s*[^\s,;'"`]+/gi, '$1=[REDACTED]')
  return out
}

/** Reject strings containing embedded API keys, OAuth tokens, or private key blocks. */
export function assertNoSecretsString(value: string): void {
  for (const pat of SECRET_VALUE_PATTERNS) {
    if (pat.test(value)) {
      throw new WorkflowValidationError('Contract rejected: secret/credential material is prohibited in shareable artifacts.')
    }
  }
}

/** Shared untrusted-string validator used by both schema parsing and template placeholders. */
export function assertSafeWorkflowString(value: string): void {
  assertNoSecretsString(value)
  const normalized = value.trim()
  for (const pat of UNSAFE_STRING_PATTERNS) {
    if (pat.test(normalized)) {
      throw new WorkflowValidationError('Workflow rejected: disallowed HTML/script content, path traversal, or external URL detected.')
    }
  }
}

function scanUntrustedTree(value: unknown, depth: number, counter: { count: number }, parentKey = ''): void {
  if (depth > WORKFLOW_LIMITS.maxDepth) {
    throw new WorkflowValidationError(`Workflow exceeds maximum nesting depth (${WORKFLOW_LIMITS.maxDepth}).`)
  }
  counter.count++
  if (counter.count > WORKFLOW_LIMITS.maxNodes) {
    throw new WorkflowValidationError(`Workflow exceeds maximum node count (${WORKFLOW_LIMITS.maxNodes}).`)
  }

  if (typeof value === 'string') {
    if (SECRET_KEY_RE.test(parentKey) && value.trim().length > 0) {
      throw new WorkflowValidationError(`Contract rejected: credential field "${parentKey}" cannot contain secrets.`)
    }
    assertSafeWorkflowString(value)
    return
  }

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      scanUntrustedTree(value[i], depth + 1, counter, parentKey)
    }
    return
  }

  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    for (const key of Object.keys(obj)) {
      if (POISON_KEYS.has(key)) {
        throw new WorkflowValidationError(`Workflow rejected: forbidden key "${key}".`)
      }
      if (SECRET_KEY_RE.test(key)) {
        throw new WorkflowValidationError(`Contract rejected: credential field "${key}" is prohibited in shareable artifacts.`)
      }
      scanUntrustedTree(obj[key], depth + 1, counter, key)
    }
  }
}

/** Migrate pre-1.0 draft payloads (e.g., "0.9") safely into "1.0" before strict validation. */
export function migrateWorkflowPayload(rawObj: unknown): unknown {
  if (!rawObj || typeof rawObj !== 'object' || Array.isArray(rawObj)) return rawObj
  const copy = { ...(rawObj as Record<string, unknown>) }
  if (copy.schemaVersion === '0.9') {
    copy.schemaVersion = WORKFLOW_SCHEMA_VERSION
    if ((copy.kind === 'fstemplate' || copy.kind === 'fsrecipe' || copy.kind === 'fsprofile') && !copy.license) {
      copy.license = { license: 'MIT', attribution: 'Migrated v0.9 Workflow' }
    }
    if (copy.kind === 'fsproject' && copy.studioSchemaVersion === undefined) {
      copy.studioSchemaVersion = 1
    }
  }
  return copy
}

/** Verify recipe DAG is strictly acyclic and all `dependsOn` IDs exist via Kahn's sort. */
export function verifyRecipeDag(recipe: FsRecipe): FsRecipe['steps'] {
  const stepMap = new Map(recipe.steps.map((s) => [s.id, s]))
  const inDegree = new Map<string, number>()
  const adj = new Map<string, string[]>()

  for (const s of recipe.steps) {
    inDegree.set(s.id, 0)
    adj.set(s.id, [])
  }
  for (const s of recipe.steps) {
    for (const dep of s.dependsOn) {
      if (!stepMap.has(dep)) {
        throw new WorkflowValidationError(`Recipe step "${s.id}" references missing dependency "${dep}".`)
      }
      if (dep === s.id) {
        throw new WorkflowValidationError(`Recipe step "${s.id}" cannot depend on itself.`)
      }
      adj.get(dep)!.push(s.id)
      inDegree.set(s.id, (inDegree.get(s.id) ?? 0) + 1)
    }
  }

  const queue: string[] = []
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id)
  }

  const ordered: FsRecipe['steps'] = []
  while (queue.length > 0) {
    const cur = queue.shift()!
    ordered.push(stepMap.get(cur)!)
    for (const nxt of adj.get(cur)!) {
      const nextDeg = (inDegree.get(nxt) ?? 0) - 1
      inDegree.set(nxt, nextDeg)
      if (nextDeg === 0) queue.push(nxt)
    }
  }

  if (ordered.length !== recipe.steps.length) {
    throw new WorkflowValidationError('Recipe rejected: cyclic dependency detected in steps DAG.')
  }
  return ordered
}

function parseJsonGuarded(rawText: string): unknown {
  const bytes = new TextEncoder().encode(rawText).byteLength
  if (bytes > WORKFLOW_LIMITS.maxBytes) {
    throw new WorkflowValidationError(`Workflow file exceeds ${WORKFLOW_LIMITS.maxBytes} byte limit.`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(rawText)
  } catch {
    throw new WorkflowValidationError('Invalid JSON syntax in workflow file.')
  }
  scanUntrustedTree(parsed, 0, { count: 0 })
  return migrateWorkflowPayload(parsed)
}

export function parseTemplateJson(rawText: string): FsTemplate {
  const res = fsTemplateSchema.safeParse(parseJsonGuarded(rawText))
  if (!res.success) {
    throw new WorkflowValidationError(`Invalid .fstemplate.json: ${res.error.issues[0]?.message ?? 'schema mismatch'}`)
  }
  return res.data
}

export function parseRecipeJson(rawText: string): { recipe: FsRecipe; orderedSteps: FsRecipe['steps'] } {
  const res = fsRecipeSchema.safeParse(parseJsonGuarded(rawText))
  if (!res.success) {
    throw new WorkflowValidationError(`Invalid .fsrecipe.json: ${res.error.issues[0]?.message ?? 'schema mismatch'}`)
  }
  const orderedSteps = verifyRecipeDag(res.data)
  return { recipe: res.data, orderedSteps }
}

export function parseProfileJson(rawText: string): FsProfile {
  const res = fsProfileSchema.safeParse(parseJsonGuarded(rawText))
  if (!res.success) {
    throw new WorkflowValidationError(`Invalid .fsprofile.json: ${res.error.issues[0]?.message ?? 'schema mismatch'}`)
  }
  return res.data
}

export function normalizeQaCheckState(entry: { passed: boolean; state?: QaCheckState }): QaCheckState {
  return entry.state ?? (entry.passed ? 'PASS' : 'FAIL')
}

export function parseReportJson(rawText: string): FsReport {
  const res = fsReportSchema.safeParse(parseJsonGuarded(rawText))
  if (!res.success) {
    throw new WorkflowValidationError(`Invalid .fsreport.json: ${res.error.issues[0]?.message ?? 'schema mismatch'}`)
  }
  return res.data
}

export function parseFsProjectJson(rawText: string): FsProjectContract {
  const res = fsProjectContractSchema.safeParse(parseJsonGuarded(rawText))
  if (!res.success) {
    throw new WorkflowValidationError(`Invalid .fsproject.json: ${res.error.issues[0]?.message ?? 'schema mismatch'}`)
  }
  return res.data
}

/** Convert an internal ForgeStudio `Project` cleanly into a canonical `.fsproject.json` contract (zero secrets). */
export function toCanonicalFsProject(
  project: Project,
  bindings: { profileId?: string; templateId?: string } = {},
): FsProjectContract {
  const payload = {
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    kind: 'fsproject' as const,
    id: project.id,
    name: project.name,
    projectKind: project.kind,
    studioSchemaVersion: project.schemaVersion,
    bindings,
    assets: project.assets.map((a) => ({
      id: a.id,
      relativePath: `assets/${a.id}`,
      sha256: a.hash,
      kind: a.kind,
      mime: a.mime,
      size: a.size,
      ...(a.width ? { width: a.width } : {}),
      ...(a.height ? { height: a.height } : {}),
      ...(a.duration ? { durationSec: a.duration } : {}),
    })),
    project,
  }
  return parseFsProjectJson(JSON.stringify(payload))
}

export function fromCanonicalFsProject(rawText: string): Project {
  return parseFsProjectJson(rawText).project
}
