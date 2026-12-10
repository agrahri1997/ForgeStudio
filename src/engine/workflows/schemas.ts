/**
 * Open Creative Workflow Standard v1.0 — Versioned & Hardened Schemas:
 *   - .fstemplate.json  (fsTemplateSchema)
 *   - .fsrecipe.json    (fsRecipeSchema)
 *   - .fsprofile.json   (fsProfileSchema)
 *   - .fsreport.json    (fsReportSchema)
 *
 * Uses jitless Zod validation + strict limits + allowlisted operations.
 */
import { z } from 'zod'
import { springZoomKeyframeSchema, overlaySchema } from '@/engine/projects/schema'

export const WORKFLOW_SCHEMA_VERSION = '1.0' as const

export const WORKFLOW_LIMITS = {
  maxBytes: 2 * 1024 * 1024, // 2 MB
  maxDepth: 16,
  maxNodes: 4096, // accommodates 64-step recipes & 500-item reports while blocking node bombs
  maxRecipeSteps: 64,
  maxConcurrency: 2,
} as const

export const ALLOWED_RECIPE_OPS = [
  'watermark.clean',
  'image.crop',
  'image.resize',
  'image.adjust',
  'image.export',
  'video.trim',
  'video.setAspect',
  'video.applyTemplate',
  'video.addSpringZoom',
  'video.normalizeAudio',
  'video.trimSilence',
  'video.export',
  'gif.create',
  'qa.verifyMedia',
] as const

export type AllowedRecipeOp = (typeof ALLOWED_RECIPE_OPS)[number]

const safeString = (max = 200) => z.string().trim().max(max)

const licenseMetaSchema = z.object({
  license: z.enum(['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', 'CC0-1.0', 'CC-BY-4.0']),
  attribution: safeString(160),
  author: safeString(100).optional(),
})

/* --------------------------- .fstemplate.json --------------------------- */

export const templateCategorySchema = z.enum(['social-vertical', 'saas-demo', 'captions', 'card'])

export const fsTemplateSchema = z.object({
  schemaVersion: z.literal(WORKFLOW_SCHEMA_VERSION),
  kind: z.literal('fstemplate'),
  id: z.string().regex(/^[a-z0-9][a-z0-9-_]{1,63}$/),
  name: safeString(80).min(1),
  description: safeString(260),
  category: templateCategorySchema,
  targetKind: z.enum(['video', 'image', 'gif']),
  license: licenseMetaSchema,
  canvas: z.object({
    width: z.number().int().min(16).max(7680),
    height: z.number().int().min(16).max(4320),
    fps: z.number().min(1).max(120).optional(),
    background: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#111318'),
  }),
  placeholders: z
    .array(
      z.object({
        key: z.string().regex(/^[a-zA-Z0-9_]{1,40}$/),
        label: safeString(80).min(1),
        defaultValue: safeString(240),
      }),
    )
    .max(24)
    .default([]),
  overlays: z.array(overlaySchema.omit({ id: true })).max(32).default([]),
  springZoomKeyframes: z.array(springZoomKeyframeSchema.omit({ id: true })).max(16).default([]),
  audioProfile: z
    .object({
      targetLufs: z.number().min(-30).max(-6),
      maxTruePeakDbtp: z.number().min(-6).max(0),
    })
    .optional(),
})
export type FsTemplate = z.infer<typeof fsTemplateSchema>

/* ---------------------------- .fsprofile.json ---------------------------- */

export const fsProfileSchema = z.object({
  schemaVersion: z.literal(WORKFLOW_SCHEMA_VERSION),
  kind: z.literal('fsprofile'),
  id: z.string().regex(/^[a-z0-9][a-z0-9-_]{1,63}$/),
  name: safeString(80).min(1),
  license: licenseMetaSchema,
  video: z.object({
    width: z.number().int().min(16).max(7680),
    height: z.number().int().min(16).max(4320),
    fps: z.number().min(1).max(120),
    aspectTolerance: z.number().min(0).max(0.2).default(0.02),
    maxDurationSec: z.number().positive().max(1800),
    format: z.enum(['mp4-avc', 'webm-vp9', 'png', 'webp', 'gif']),
  }),
  audio: z.object({
    targetLufs: z.number().min(-30).max(-6),
    maxTruePeakDbtp: z.number().min(-6).max(0),
    trimSilence: z.boolean().default(false),
    silenceThresholdDb: z.number().min(-70).max(-10).default(-42),
    silenceMinMs: z.number().int().min(100).max(5000).default(450),
  }),
})
export type FsProfile = z.infer<typeof fsProfileSchema>

/* ---------------------------- .fsrecipe.json ----------------------------- */

const safeNoPathString = (max = 200) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((v) => !/[\\/]|\.\./.test(v), 'Path separators and traversal sequences are disallowed.')

export const recipeStepSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/),
  op: z.enum(ALLOWED_RECIPE_OPS),
  dependsOn: z.array(z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/)).max(16).default([]),
  params: z
    .record(z.string().max(64), z.union([safeNoPathString(300), z.number().finite(), z.boolean()]))
    .default({}),
})
export type RecipeStep = z.infer<typeof recipeStepSchema>

export const fsRecipeSchema = z.object({
  schemaVersion: z.literal(WORKFLOW_SCHEMA_VERSION),
  kind: z.literal('fsrecipe'),
  id: z.string().regex(/^[a-z0-9][a-z0-9-_]{1,63}$/),
  name: safeString(80).min(1),
  description: safeString(260),
  license: licenseMetaSchema,
  concurrency: z.number().int().min(1).max(WORKFLOW_LIMITS.maxConcurrency).default(1),
  checkpointing: z.boolean().default(true),
  profileId: safeNoPathString(64).optional(),
  steps: z.array(recipeStepSchema).min(1).max(WORKFLOW_LIMITS.maxRecipeSteps),
})
export type FsRecipe = z.infer<typeof fsRecipeSchema>

/* ---------------------------- .fsreport.json ----------------------------- */

export const fsReportItemSchema = z.object({
  itemId: safeString(100).min(1),
  name: safeString(160).min(1),
  inputSha256: z.string().max(64),
  outputSha256: z.string().max(64).optional(),
  status: z.enum(['passed', 'failed', 'cancelled', 'resumed']),
  elapsedMs: z.number().min(0),
  qaChecks: z
    .array(
      z.object({
        check: safeString(64),
        passed: z.boolean(),
        detail: safeString(200),
      }),
    )
    .default([]),
  audioMetrics: z
    .object({
      integratedLufs: z.number(),
      truePeakDbtp: z.number(),
      trimmedSilenceSec: z.number().min(0).optional(),
    })
    .optional(),
  error: safeString(300).optional(),
})

export const fsReportSchema = z.object({
  schemaVersion: z.literal(WORKFLOW_SCHEMA_VERSION),
  kind: z.literal('fsreport'),
  runId: safeString(80).min(1),
  recipeId: safeString(80).min(1),
  recipeHash: z.string().max(64),
  startedAt: z.number().int().positive(),
  finishedAt: z.number().int().positive(),
  resumedFromCheckpoint: z.boolean().default(false),
  cancelled: z.boolean().default(false),
  items: z.array(fsReportItemSchema).max(500),
})
export type FsReport = z.infer<typeof fsReportSchema>
