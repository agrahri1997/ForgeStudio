/**
 * Transactional CommandBus types — shared contract for UI edits,
 * interactive Command Palette, Template packs, and Batch Recipe execution.
 */
import type { z } from 'zod'
import type { Project } from '@/engine/projects/schema'
import type { MediaResourceManager } from '@/engine/resources/manager'
import type { CancelToken } from '@/shared/utils'

/**
 * Explicit transactional durability & rollback boundary:
 *  - 'state'              : synchronous in-memory Project document mutation (100% atomic rollback)
 *  - 'opfs-scratch'       : touches transient OPFS/cache scratch (cleaned up on fail/cancel via finally)
 *  - 'external-committed' : writes to user disk via picker or download; irreversible once OS commits
 */
export type RollbackBoundary = 'state' | 'opfs-scratch' | 'external-committed'

export interface CommandDiffEntry {
  path: string
  before: unknown
  after: unknown
}

export interface CommandContext {
  project: Project
  resourceManager: MediaResourceManager
  transactionId: string
  dryRun: boolean
  cancelToken?: CancelToken
  registerScratch: (key: string) => void
  markExternalCommit: (label: string) => void
}

export interface CommandStepResult {
  affectedIds: string[]
  inverse?: (ctx: CommandContext) => void
  note?: string
}

export interface CommandDefinition<TInput = unknown> {
  type: string
  label: string
  inputSchema: z.ZodType<TInput>
  rollbackBoundary: RollbackBoundary
  execute: (ctx: CommandContext, input: TInput) => Promise<CommandStepResult> | CommandStepResult
}

export interface CommandInvocation {
  type: string
  input: unknown
}

export interface PreviewDiffResult {
  ok: boolean
  errors: string[]
  changes: CommandDiffEntry[]
  affectedIds: string[]
  rollbackBoundary: RollbackBoundary
  externalRollbackWarning: boolean
}

export interface TransactionResult {
  ok: boolean
  transactionId: string
  project: Project
  beforeSnapshot: Project
  changes: CommandDiffEntry[]
  affectedIds: string[]
  rolledBackState: boolean
  cleanedScratchKeys: string[]
  externalRollback: boolean
  error?: string
}
