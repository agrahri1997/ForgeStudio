/**
 * Transactional CommandBus — Zod-validated, deterministic command execution
 * with dry-run preview diffs, in-memory rollback, OPFS scratch cleanup, and
 * explicit reporting when an external disk write cannot be un-written.
 */
import { z } from 'zod'
import type { Project } from '@/engine/projects/schema'
import { makeClip } from '@/engine/video/timeline-model'
import { mediaResourceManager, type MediaResourceManager } from '@/engine/resources/manager'
import { clamp, throwIfCancelled, uid, type CancelToken } from '@/shared/utils'
import type {
  CommandContext,
  CommandDefinition,
  CommandDiffEntry,
  CommandInvocation,
  PreviewDiffResult,
  RollbackBoundary,
  TransactionResult,
} from './types'

function collectDiffs(before: unknown, after: unknown, prefix = '', out: CommandDiffEntry[] = [], depth = 0): CommandDiffEntry[] {
  if (out.length >= 64 || depth > 8) return out
  if (Object.is(before, after)) return out
  if (
    typeof before !== 'object' ||
    typeof after !== 'object' ||
    before === null ||
    after === null ||
    Array.isArray(before) !== Array.isArray(after)
  ) {
    out.push({ path: prefix || '/', before, after })
    return out
  }
  const bObj = before as Record<string, unknown>
  const aObj = after as Record<string, unknown>
  const keys = new Set([...Object.keys(bObj), ...Object.keys(aObj)])
  for (const k of keys) {
    if (k === 'updatedAt') continue
    collectDiffs(bObj[k], aObj[k], `${prefix}/${k}`, out, depth + 1)
    if (out.length >= 64) break
  }
  return out
}

export class CommandBus {
  private registry = new Map<string, CommandDefinition>()
  private resources: MediaResourceManager

  constructor(resources: MediaResourceManager = mediaResourceManager) {
    this.resources = resources
  }

  register<TInput>(def: CommandDefinition<TInput>): void {
    this.registry.set(def.type, def as CommandDefinition)
  }

  get(type: string): CommandDefinition | undefined {
    return this.registry.get(type)
  }

  listTypes(): string[] {
    return [...this.registry.keys()]
  }

  /** Dry-run one or more commands cleanly against a cloned project without side effects. */
  async previewDiff(project: Project, invocations: CommandInvocation[]): Promise<PreviewDiffResult> {
    const cloned = structuredClone(project)
    const beforeSnapshot = structuredClone(project)
    const errors: string[] = []
    const affected = new Set<string>()
    let maxBoundary: RollbackBoundary = 'state'
    let externalWarning = false

    const ctx: CommandContext = {
      project: cloned,
      resourceManager: this.resources,
      transactionId: `preview_${uid('tx')}`,
      dryRun: true,
      registerScratch: () => {
        if (maxBoundary === 'state') maxBoundary = 'opfs-scratch'
      },
      markExternalCommit: () => {
        maxBoundary = 'external-committed'
        externalWarning = true
      },
    }

    for (const inv of invocations) {
      const def = this.registry.get(inv.type)
      if (!def) {
        errors.push(`Unknown command "${inv.type}"`)
        continue
      }
      if (def.rollbackBoundary === 'external-committed') {
        maxBoundary = 'external-committed'
        externalWarning = true
      } else if (def.rollbackBoundary === 'opfs-scratch' && maxBoundary === 'state') {
        maxBoundary = 'opfs-scratch'
      }
      const parsed = def.inputSchema.safeParse(inv.input)
      if (!parsed.success) {
        errors.push(`Invalid input for "${inv.type}": ${parsed.error.issues[0]?.message ?? 'validation error'}`)
        continue
      }
      try {
        const res = await def.execute(ctx, parsed.data)
        for (const id of res.affectedIds) affected.add(id)
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `Command "${inv.type}" failed during preview`)
      }
    }

    const changes = collectDiffs(beforeSnapshot, cloned)
    return {
      ok: errors.length === 0,
      errors,
      changes,
      affectedIds: [...affected],
      rollbackBoundary: maxBoundary,
      externalRollbackWarning: externalWarning,
    }
  }

  /**
   * Execute a multi-step command sequence transactionally:
   * - Validates every command + Zod schema up front
   * - Rolls back project state completely on failure or cancellation
   * - Cleans up transient scratch entries inside finally
   * - Reports `externalRollback: false` honestly when any step committed to user disk
   */
  async runTransaction(
    project: Project,
    invocations: CommandInvocation[],
    cancelToken?: CancelToken,
  ): Promise<TransactionResult> {
    const txId = uid('tx')
    const beforeSnapshot = structuredClone(project)
    const draft = structuredClone(project)
    const scratchKeys: string[] = []
    const affected = new Set<string>()
    let externalCommitted = false

    const ctx: CommandContext = {
      project: draft,
      resourceManager: this.resources,
      transactionId: txId,
      dryRun: false,
      cancelToken,
      registerScratch: (k) => {
        scratchKeys.push(k)
      },
      markExternalCommit: () => {
        externalCommitted = true
      },
    }

    try {
      // Pre-validate every command & input payload before mutating anything
      const validated: Array<{ def: CommandDefinition; data: unknown }> = []
      for (const inv of invocations) {
        const def = this.registry.get(inv.type)
        if (!def) throw new Error(`Unknown command "${inv.type}"`)
        const parsed = def.inputSchema.safeParse(inv.input)
        if (!parsed.success) {
          throw new Error(`Invalid input for "${inv.type}": ${parsed.error.issues[0]?.message ?? 'validation error'}`)
        }
        validated.push({ def, data: parsed.data })
      }

      for (const { def, data } of validated) {
        throwIfCancelled(cancelToken)
        const res = await def.execute(ctx, data)
        for (const id of res.affectedIds) affected.add(id)
      }

      const changes = collectDiffs(beforeSnapshot, draft)
      const cleaned = await this.resources.cleanupScratch(txId)
      return {
        ok: true,
        transactionId: txId,
        project: draft,
        beforeSnapshot,
        changes,
        affectedIds: [...affected],
        rolledBackState: false,
        cleanedScratchKeys: cleaned > 0 ? scratchKeys : [],
        externalRollback: !externalCommitted,
      }
    } catch (err) {
      return {
        ok: false,
        transactionId: txId,
        project: beforeSnapshot,
        beforeSnapshot,
        changes: [],
        affectedIds: [...affected],
        rolledBackState: true,
        cleanedScratchKeys: scratchKeys,
        externalRollback: !externalCommitted,
        error: err instanceof Error ? err.message : 'Transaction failed',
      }
    } finally {
      await this.resources.cleanupScratch(txId)
    }
  }
}

/** Register built-in ForgeStudio workspace commands cleanly on a bus instance. */
export function registerCoreCommands(bus: CommandBus): void {
  bus.register({
    type: 'project.rename',
    label: 'Rename project',
    inputSchema: z.object({ name: z.string().trim().min(1).max(120) }),
    rollbackBoundary: 'state',
    execute: (ctx, input) => {
      ctx.project.name = input.name
      return { affectedIds: [ctx.project.id] }
    },
  })

  bus.register({
    type: 'video.setAspect',
    label: 'Set video aspect & resolution',
    inputSchema: z.object({
      width: z.number().int().min(16).max(7680),
      height: z.number().int().min(16).max(4320),
    }),
    rollbackBoundary: 'state',
    execute: (ctx, input) => {
      if (!ctx.project.videoDoc) throw new Error('Project has no videoDoc')
      ctx.project.videoDoc.width = input.width
      ctx.project.videoDoc.height = input.height
      return { affectedIds: [ctx.project.id] }
    },
  })

  bus.register({
    type: 'video.trimClip',
    label: 'Trim video clip bounds',
    inputSchema: z.object({
      clipIndex: z.number().int().min(0),
      inPoint: z.number().min(0),
      outPoint: z.number().positive(),
    }),
    rollbackBoundary: 'state',
    execute: (ctx, input) => {
      const clips = ctx.project.videoDoc?.clips
      if (!clips || !clips[input.clipIndex]) throw new Error('Clip index out of range')
      const c = clips[input.clipIndex]!
      if (input.outPoint <= input.inPoint + 0.02) throw new Error('Invalid trim range')
      c.inPoint = input.inPoint
      c.outPoint = input.outPoint
      return { affectedIds: [c.id] }
    },
  })

  bus.register({
    type: 'video.addClip',
    label: 'Append video asset clip',
    inputSchema: z.object({ assetId: z.string().min(1), duration: z.number().positive() }),
    rollbackBoundary: 'state',
    execute: (ctx, input) => {
      if (!ctx.project.videoDoc) throw new Error('Project has no videoDoc')
      const c = makeClip(input.assetId, input.duration)
      ctx.project.videoDoc.clips.push(c)
      return { affectedIds: [c.id] }
    },
  })

  bus.register({
    type: 'video.addOverlay',
    label: 'Add text overlay',
    inputSchema: z.object({
      kind: z.enum(['title', 'caption', 'callout']).default('callout'),
      text: z.string().min(1).max(200),
      start: z.number().min(0),
      end: z.number().positive(),
      x: z.number().min(0).max(1).default(0.5),
      y: z.number().min(0).max(1).default(0.2),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#ffffff'),
      background: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().default('#2e3a2f'),
      bold: z.boolean().default(true),
      align: z.enum(['left', 'center', 'right']).default('center'),
    }),
    rollbackBoundary: 'state',
    execute: (ctx, input) => {
      if (!ctx.project.videoDoc) throw new Error('Project has no videoDoc')
      const id = uid('ovl')
      ctx.project.videoDoc.overlays.push({
        id,
        kind: input.kind,
        start: input.start,
        end: Math.max(input.start + 0.1, input.end),
        text: input.text,
        x: input.x,
        y: input.y,
        fontSize: 36,
        color: input.color,
        background: input.background,
        bold: input.bold,
        align: input.align,
        maxWidth: 0.85,
      })
      return { affectedIds: [id] }
    },
  })

  bus.register({
    type: 'video.addCaption',
    label: 'Add timed caption',
    inputSchema: z.object({
      text: z.string().min(1).max(600),
      start: z.number().min(0),
      end: z.number().positive(),
    }),
    rollbackBoundary: 'state',
    execute: (ctx, input) => {
      if (!ctx.project.videoDoc) throw new Error('Project has no videoDoc')
      const id = uid('cap')
      ctx.project.videoDoc.captions.push({
        id,
        start: input.start,
        end: Math.max(input.start + 0.1, input.end),
        text: input.text,
      })
      return { affectedIds: [id] }
    },
  })

  bus.register({
    type: 'video.addSpringZoom',
    label: 'Add spring zoom keyframe',
    inputSchema: z.object({
      start: z.number().min(0),
      end: z.number().positive(),
      focusX: z.number().min(0).max(1).default(0.5),
      focusY: z.number().min(0).max(1).default(0.5),
      scale: z.number().min(1.05).max(3.5).default(1.35),
      stiffness: z.number().min(40).max(600).default(220),
      damping: z.number().min(8).max(80).default(24),
    }),
    rollbackBoundary: 'state',
    execute: (ctx, input) => {
      if (!ctx.project.videoDoc) throw new Error('Project has no videoDoc')
      const id = uid('zoom')
      const list = ctx.project.videoDoc.springZoomKeyframes ?? []
      list.push({
        id,
        start: input.start,
        end: Math.max(input.start + 0.2, input.end),
        focusX: input.focusX,
        focusY: input.focusY,
        scale: input.scale,
        stiffness: input.stiffness,
        damping: input.damping,
      })
      ctx.project.videoDoc.springZoomKeyframes = list
      return { affectedIds: [id] }
    },
  })

  bus.register({
    type: 'video.setAudioProfile',
    label: 'Set broadcast audio profile',
    inputSchema: z.object({
      targetLufs: z.number().min(-30).max(-6),
      maxTruePeakDbtp: z.number().min(-6).max(0).default(-1),
    }),
    rollbackBoundary: 'state',
    execute: (ctx, input) => {
      if (!ctx.project.videoDoc) throw new Error('Project has no videoDoc')
      ctx.project.videoDoc.audioProfile = {
        targetLufs: input.targetLufs,
        maxTruePeakDbtp: input.maxTruePeakDbtp,
      }
      return { affectedIds: [ctx.project.id] }
    },
  })

  bus.register({
    type: 'watermark.setFinish',
    label: 'Set optical watermark cleanup finish',
    inputSchema: z.object({
      finish: z.enum(['balanced', 'optical', 'textured', 'smooth']),
    }),
    rollbackBoundary: 'state',
    execute: (ctx, input) => {
      if (!ctx.project.watermarkDoc) throw new Error('Project has no watermarkDoc')
      ctx.project.watermarkDoc.starFinish = input.finish
      return { affectedIds: [ctx.project.id] }
    },
  })

  bus.register({
    type: 'image.adjust',
    label: 'Apply image adjustments',
    inputSchema: z.object({
      brightness: z.number().min(-1).max(1).optional(),
      contrast: z.number().min(-1).max(1).optional(),
      saturation: z.number().min(-1).max(1).optional(),
      sharpen: z.number().min(0).max(1).optional(),
    }),
    rollbackBoundary: 'state',
    execute: (ctx, input) => {
      if (!ctx.project.imageDoc) throw new Error('Project has no imageDoc')
      const adj = ctx.project.imageDoc.adjustments
      if (input.brightness !== undefined) adj.brightness = clamp(input.brightness, -1, 1)
      if (input.contrast !== undefined) adj.contrast = clamp(input.contrast, -1, 1)
      if (input.saturation !== undefined) adj.saturation = clamp(input.saturation, -1, 1)
      if (input.sharpen !== undefined) adj.sharpen = clamp(input.sharpen, 0, 1)
      return { affectedIds: [ctx.project.id] }
    },
  })

  bus.register({
    type: 'image.crop',
    label: 'Crop image bounds',
    inputSchema: z.object({
      x: z.number().nonnegative(),
      y: z.number().nonnegative(),
      w: z.number().positive(),
      h: z.number().positive(),
    }),
    rollbackBoundary: 'state',
    execute: (ctx, input) => {
      if (!ctx.project.imageDoc) throw new Error('Project has no imageDoc')
      ctx.project.imageDoc.transform.crop = {
        x: Math.max(0, input.x),
        y: Math.max(0, input.y),
        w: Math.max(1, input.w),
        h: Math.max(1, input.h),
      }
      return { affectedIds: [ctx.project.id] }
    },
  })
}

export const sharedCommandBus = new CommandBus(mediaResourceManager)
registerCoreCommands(sharedCommandBus)
