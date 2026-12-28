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
import { springZoomKeyframeSchema, overlaySchema, projectSchema, SCHEMA_VERSION } from '@/engine/projects/schema'

export const WORKFLOW_SCHEMA_VERSION = '1.0' as const
export const CANONICAL_CONTRACT_VERSION = '1.4.0' as const

export const QA_CHECK_STATES = ['PASS', 'FAIL', 'NOT_RUN', 'NOT_SUPPORTED', 'WARNING'] as const
export type QaCheckState = (typeof QA_CHECK_STATES)[number]

export const DETERMINISM_LEVELS = ['LOGICAL', 'METRIC', 'BITWISE'] as const
export type DeterminismLevel = (typeof DETERMINISM_LEVELS)[number]

export const REQUIRED_CAPABILITIES = [
  'webcodecs',
  'webgl2',
  'webgpu',
  'canvas2d',
  'filesystem',
  'whisper-local',
  'ffmpeg-node',
] as const
export type RequiredCapability = (typeof REQUIRED_CAPABILITIES)[number]

export const IDEMPOTENCY_POLICIES = ['checkpoint-skip', 'overwrite', 'fail-on-exist'] as const
export type IdempotencyPolicy = (typeof IDEMPOTENCY_POLICIES)[number]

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
  idempotencyPolicy: z.enum(IDEMPOTENCY_POLICIES).optional(),
  requiredCapabilities: z.array(z.enum(REQUIRED_CAPABILITIES)).max(12).optional(),
  qaAssertions: z
    .object({
      targetLufs: z.number().min(-30).max(-6).optional(),
      maxTruePeakDbtp: z.number().min(-6).max(0).optional(),
      minWidth: z.number().int().positive().optional(),
      maxWidth: z.number().int().positive().optional(),
      aspectTolerance: z.number().min(0).max(0.25).optional(),
      requireNonBlank: z.boolean().optional(),
    })
    .optional(),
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
  dimensions: z
    .object({
      width: z.number().int().positive(),
      height: z.number().int().positive(),
    })
    .optional(),
  durationSec: z.number().nonnegative().optional(),
  codec: safeString(64).optional(),
  qaChecks: z
    .array(
      z.object({
        check: safeString(64),
        passed: z.boolean(),
        state: z.enum(QA_CHECK_STATES).optional(),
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
  watermarkQa: z
    .object({
      framesEvaluated: z.number().int().min(0),
      avgScore: z.number().min(0).max(100),
      minScore: z.number().min(0).max(100),
      cleanFrames: z.number().int().min(0),
      ghostFrames: z.number().int().min(0),
      burnInRiskFrames: z.number().int().min(0),
      bypassedFrames: z.number().int().min(0),
      escalatedFrames: z.number().int().min(0),
      healedDarkFrames: z.number().int().min(0).optional(),
      sceneCutsDetected: z.number().int().min(0),
      maxAbsResidualNcc: z.number().min(0),
      maxDarkUnderflowDrop: z.number().min(0),
      maxSobelSeamScore: z.number().min(0),
      passed: z.boolean(),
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
  determinismLevel: z.enum(DETERMINISM_LEVELS).optional(),
  runtimeAdapter: safeString(64).optional(),
  runtimeVersion: safeString(32).optional(),
  logs: z.array(safeString(300)).max(200).optional(),
  items: z.array(fsReportItemSchema).max(500),
})
export type FsReport = z.infer<typeof fsReportSchema>

/* ---------------------------- .fsproject.json ---------------------------- */

const workspaceRelativePathSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine(
    (v) => !v.startsWith('/') && !v.includes('\\') && !v.includes('..') && !/^[a-zA-Z]:/.test(v) && !/\0/.test(v),
    'Asset path must be workspace-relative without traversal or drive prefixes.',
  )

export const fsProjectAssetEntrySchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  relativePath: workspaceRelativePathSchema,
  sha256: z.string().regex(/^[a-fA-F0-9]{8,64}$/),
  kind: z.enum(['image', 'video', 'audio']),
  mime: z.string().regex(/^[a-z0-9.+\-/]{3,64}$/i),
  size: z.number().int().nonnegative(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  durationSec: z.number().positive().optional(),
})
export type FsProjectAssetEntry = z.infer<typeof fsProjectAssetEntrySchema>

export const fsProjectContractSchema = z.object({
  schemaVersion: z.literal(WORKFLOW_SCHEMA_VERSION),
  kind: z.literal('fsproject'),
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  name: safeString(120).min(1),
  projectKind: z.enum(['image', 'video', 'gif', 'watermark']),
  studioSchemaVersion: z.literal(SCHEMA_VERSION),
  bindings: z
    .object({
      profileId: safeNoPathString(64).optional(),
      templateId: safeNoPathString(64).optional(),
    })
    .default({}),
  assets: z.array(fsProjectAssetEntrySchema).max(500),
  project: projectSchema,
})
export type FsProjectContract = z.infer<typeof fsProjectContractSchema>
