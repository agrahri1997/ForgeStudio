/**
 * ForgeStudio project schema — the compatibility contract.
 * Schema version 1. Future versions MUST provide a migration in migrate.ts;
 * imported files with newer schemaVersion are rejected with a clear message.
 */
import { z } from 'zod'

z.config({ jitless: true })

export const SCHEMA_VERSION = 1 as const

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Expected #rrggbb color')

/* --------------------------------- Assets --------------------------------- */

export const assetRefSchema = z.object({
  id: z.string().min(1),
  hash: z.string().min(8),
  kind: z.enum(['image', 'video', 'audio']),
  mime: z.string().min(3),
  name: z.string().min(1),
  size: z.number().int().nonnegative(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  duration: z.number().positive().optional(),
  addedAt: z.number().int().positive(),
})
export type AssetRef = z.infer<typeof assetRefSchema>

/* ------------------------------- Image Studio ------------------------------ */

export const imageTransformSchema = z.object({
  /** Crop rect in ORIGINAL image pixel coordinates. Null = full image. */
  crop: z
    .object({
      x: z.number().nonnegative(),
      y: z.number().nonnegative(),
      w: z.number().positive(),
      h: z.number().positive(),
    })
    .nullable(),
  rotate: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
  flipH: z.boolean(),
  flipV: z.boolean(),
  /** Explicit output size applied after crop+rotate. Null = native. */
  resize: z.object({ w: z.number().int().positive(), h: z.number().int().positive() }).nullable(),
})
export type ImageTransform = z.infer<typeof imageTransformSchema>

export const adjustmentsSchema = z.object({
  brightness: z.number().min(-1).max(1), // -1..1 mapped to 0..2 multiplier
  contrast: z.number().min(-1).max(1),
  saturation: z.number().min(-1).max(1),
  exposure: z.number().min(-1).max(1),
  temperature: z.number().min(-1).max(1),
  tint: z.number().min(-1).max(1),
  hue: z.number().min(-180).max(180),
  sharpen: z.number().min(0).max(1),
  denoise: z.number().min(0).max(0.5).optional(),
  blur: z.number().min(0).max(20),
  grayscale: z.number().min(0).max(1),
  sepia: z.number().min(0).max(1),
  invert: z.number().min(0).max(1),
})
export type Adjustments = z.infer<typeof adjustmentsSchema>

export const defaultAdjustments: Adjustments = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  exposure: 0,
  temperature: 0,
  tint: 0,
  hue: 0,
  sharpen: 0,
  blur: 0,
  grayscale: 0,
  sepia: 0,
  invert: 0,
}

/** Layer geometry is stored in the CROPPED (post-transform) coordinate space. */
export const baseLayerSchema = z.object({
  id: z.string().min(1),
  visible: z.boolean(),
  locked: z.boolean(),
  opacity: z.number().min(0).max(1),
  name: z.string().min(1),
})

export const textLayerSchema = baseLayerSchema.extend({
  type: z.literal('text'),
  x: z.number(),
  y: z.number(),
  text: z.string().max(4000),
  fontSize: z.number().positive(),
  fontFamily: z.string().max(100),
  color: hexColor,
  bold: z.boolean(),
  italic: z.boolean(),
  align: z.enum(['left', 'center', 'right']),
  background: z.union([hexColor, z.null()]),
  padding: z.number().min(0).max(200),
  maxWidth: z.number().positive().nullable(),
})
export type TextLayer = z.infer<typeof textLayerSchema>

export const shapeLayerSchema = baseLayerSchema.extend({
  type: z.literal('shape'),
  shape: z.enum(['rect', 'ellipse', 'arrow', 'line']),
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
  stroke: hexColor,
  strokeWidth: z.number().min(0.5).max(100),
  fill: z.union([hexColor, z.null()]),
})
export type ShapeLayer = z.infer<typeof shapeLayerSchema>

export const regionEffectLayerSchema = baseLayerSchema.extend({
  type: z.literal('region-effect'),
  effect: z.enum(['blur', 'pixelate', 'cover']),
  x: z.number(),
  y: z.number(),
  w: z.number().positive(),
  h: z.number().positive(),
  /** blur px radius / pixelate block size / cover color */
  intensity: z.number().min(1).max(120),
  color: hexColor.optional(),
  feather: z.number().min(0).max(60),
})
export type RegionEffectLayer = z.infer<typeof regionEffectLayerSchema>

export const terminalLayerSchema = baseLayerSchema.extend({
  type: z.literal('terminal'),
  x: z.number(),
  y: z.number(),
  w: z.number().positive(),
  /** pre-wrapped lines of terminal text */
  lines: z.array(z.string().max(500)).max(40),
  title: z.string().max(200),
  fontSize: z.number().positive(),
  dark: z.boolean(),
})
export type TerminalLayer = z.infer<typeof terminalLayerSchema>

export const layerSchema = z.discriminatedUnion('type', [
  textLayerSchema,
  shapeLayerSchema,
  regionEffectLayerSchema,
  terminalLayerSchema,
])
export type Layer = z.infer<typeof layerSchema>

export const imageDocSchema = z.object({
  baseAssetId: z.string().min(1),
  transform: imageTransformSchema,
  adjustments: adjustmentsSchema,
  layers: z.array(layerSchema).max(60),
})
export type ImageDoc = z.infer<typeof imageDocSchema>

/* ------------------------------- Video Studio ------------------------------ */

export const videoClipSchema = z.object({
  id: z.string().min(1),
  assetId: z.string().min(1),
  inPoint: z.number().min(0),
  outPoint: z.number().positive(),
  scale: z.number().min(0.05).max(8),
  offsetX: z.number(), // fraction of canvas width, -1..1
  offsetY: z.number(),
  rotation: z.number().min(-180).max(180),
  opacity: z.number().min(0).max(1),
  fadeIn: z.number().min(0).max(5),
  fadeOut: z.number().min(0).max(5),
  muted: z.boolean(),
  volume: z.number().min(0).max(1),
})
export type VideoClip = z.infer<typeof videoClipSchema>

export const overlaySchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['title', 'caption', 'callout']),
  text: z.string().min(1).max(600),
  start: z.number().min(0),
  end: z.number().positive(),
  x: z.number().min(0).max(1), // fraction of canvas
  y: z.number().min(0).max(1),
  fontSize: z.number().min(8).max(400),
  color: hexColor,
  background: z.union([hexColor, z.null()]),
  bold: z.boolean(),
  align: z.enum(['left', 'center', 'right']),
  maxWidth: z.number().min(0.05).max(1),
})
export type Overlay = z.infer<typeof overlaySchema>

export const audioClipSchema = z.object({
  id: z.string().min(1),
  assetId: z.string().min(1),
  /** timeline position where this clip starts */
  offset: z.number().min(0),
  inPoint: z.number().min(0),
  outPoint: z.number().positive(),
  volume: z.number().min(0).max(1),
  fadeIn: z.number().min(0).max(5),
  fadeOut: z.number().min(0).max(5),
  muted: z.boolean(),
})
export type AudioClip = z.infer<typeof audioClipSchema>

export const captionSchema = z.object({
  id: z.string().min(1),
  start: z.number().min(0),
  end: z.number().positive(),
  text: z.string().min(1).max(600),
})
export type Caption = z.infer<typeof captionSchema>

export const springZoomKeyframeSchema = z.object({
  id: z.string().min(1),
  start: z.number().min(0),
  end: z.number().positive(),
  /** Normalized focal point (0..1) */
  focusX: z.number().min(0).max(1),
  focusY: z.number().min(0).max(1),
  /** Target magnification multiplier (1.05..3.5) */
  scale: z.number().min(1).max(3.5),
  stiffness: z.number().min(40).max(600).default(220),
  damping: z.number().min(8).max(80).default(24),
})
export type SpringZoomKeyframe = z.infer<typeof springZoomKeyframeSchema>

export const videoDocSchema = z.object({
  width: z.number().int().min(16).max(7680),
  height: z.number().int().min(16).max(4320),
  fps: z.number().min(1).max(120),
  background: hexColor,
  clips: z.array(videoClipSchema).max(200),
  overlays: z.array(overlaySchema).max(100),
  audioClips: z.array(audioClipSchema).max(100),
  captions: z.array(captionSchema).max(500),
  /** v1.3.0 spring zoom keyframes & broadcast loudness target */
  springZoomKeyframes: z.array(springZoomKeyframeSchema).max(100).optional(),
  audioProfile: z
    .object({
      targetLufs: z.number().min(-30).max(-6),
      maxTruePeakDbtp: z.number().min(-6).max(0),
    })
    .optional(),
})
export type VideoDoc = z.infer<typeof videoDocSchema>

/* -------------------------------- GIF Maker ------------------------------- */

export const gifDocSchema = z.object({
  frames: z
    .array(
      z.object({
        assetId: z.string().min(1),
        durationMs: z.number().int().min(20).max(10_000),
      }),
    )
    .min(1)
    .max(900),
  width: z.number().int().min(16).max(1280),
  height: z.number().int().min(16).max(1280),
  loop: z.boolean(),
})
export type GifDoc = z.infer<typeof gifDocSchema>

/* ----------------------------- Watermark Studio ---------------------------- */

export const watermarkRegionSchema = z.object({
  id: z.string().min(1),
  /** normalized 0..1 fractions of source dimensions */
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  w: z.number().min(0.001).max(1),
  h: z.number().min(0.001).max(1),
  feather: z.number().min(0).max(0.05),
  preset: z.enum(['gemini-image', 'gemini-video', 'bottom-left', 'manual']).default('manual'),
})
export type WatermarkRegion = z.infer<typeof watermarkRegionSchema>

export const watermarkDocSchema = z.object({
  mode: z.enum(['image', 'video']),
  assetIds: z.array(z.string().min(1)).min(1).max(50),
  regions: z.array(watermarkRegionSchema).max(16),
  method: z.enum(['diffusion', 'patch']),
  temporalSmoothing: z.boolean(),
  /** timestamp of user authorization confirmation; null = not authorized */
  authorizedAt: z.number().int().positive().nullable(),
  /** v1.2.0 detection mode: auto star-mask, guided fine-tune, or manual box region */
  detectionMode: z.enum(['auto', 'guided', 'manual']).optional(),
  /** Optical reverse-blending finish preset */
  starFinish: z.enum(['balanced', 'optical', 'textured', 'smooth']).optional(),
  /** Optional guided preset prior ('gemini-image' | 'gemini-video' | 'bottom-left') */
  activePreset: z.enum(['gemini-image', 'gemini-video', 'bottom-left']).optional(),
  /** Manual mode toggle: false (default) isolates exact mark silhouette inside box; true fills whole box */
  manualFullBox: z.boolean().optional(),
  /** Manual mode mark classification hint ('auto' | 'text-logo' | 'corner-sparkle') */
  markTypeHint: z.enum(['auto', 'text-logo', 'corner-sparkle']).optional(),
  /** Video mode: heal pre-burned negative-polarity dark stars strictly inside silhouette (default true). */
  healDarkMarks: z.boolean().optional(),
  /** Video mode: optional inline local 2x GPU upscale mode ('off' | 'fast-2x' | 'neural-illustration' | 'neural-live-action'). */
  videoUpscaleMode: z.enum(['off', 'fast-2x', 'neural-illustration', 'neural-live-action']).optional(),
  /** Latest aggregate Watermark Residual QA Score (0..100) */
  lastQaScore: z.number().min(0).max(100).optional(),
  /** Optional user fine-tune adjustments over the auto-detected sparkle matte */
  starAdjustment: z
    .object({
      dx: z.number().min(-40).max(40),
      dy: z.number().min(-40).max(40),
      scale: z.number().min(0.55).max(1.8),
      strength: z.number().min(0.25).max(1.65),
    })
    .optional(),
})
export type WatermarkDoc = z.infer<typeof watermarkDocSchema>

/* --------------------------------- Project -------------------------------- */

export const projectKindSchema = z.enum(['image', 'video', 'gif', 'watermark'])
export type ProjectKind = z.infer<typeof projectKindSchema>

export const brandKitSchema = z.object({
  colors: z.array(hexColor).max(12),
})
export type BrandKit = z.infer<typeof brandKitSchema>

export const starterWorkflowSchema = z.enum([
  'blank-image',
  'blank-video',
  'screenshot-annotation',
  'product-demo',
  'social-reel',
  'readme-gif',
  'watermark-cleanup',
])

export const projectSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: z.string().min(1),
  name: z.string().min(1).max(160),
  kind: projectKindSchema,
  createdAt: z.number().int().positive(),
  updatedAt: z.number().int().positive(),
  assets: z.array(assetRefSchema).max(500),
  brand: brandKitSchema,
  imageDoc: imageDocSchema.optional(),
  videoDoc: videoDocSchema.optional(),
  gifDoc: gifDocSchema.optional(),
  watermarkDoc: watermarkDocSchema.optional(),
  starter: starterWorkflowSchema.optional(),
})
export type Project = z.infer<typeof projectSchema>

export const projectManifestSchema = z.object({
  app: z.literal('forgestudio'),
  manifestVersion: z.literal(1),
  project: projectSchema,
  /** assetId -> file name inside the bundle */
  mediaFiles: z.record(z.string().max(128), z.string().max(512)).refine(
    (rec) => Object.keys(rec).length <= 500,
    { message: 'Too many media file entries' },
  ),
})
export type ProjectManifest = z.infer<typeof projectManifestSchema>

/* ------------------------------ Constructors ------------------------------- */

export function createProject(input: {
  id: string
  name: string
  kind: ProjectKind
  starter?: z.infer<typeof starterWorkflowSchema>
}): Project {
  const now = Date.now()
  const base = {
    schemaVersion: SCHEMA_VERSION,
    id: input.id,
    name: input.name,
    kind: input.kind,
    createdAt: now,
    updatedAt: now,
    assets: [],
    brand: { colors: ['#2E3A2F', '#C96F4F', '#F8F6EE'] },
  }
  switch (input.kind) {
    case 'image':
      return {
        ...base,
        kind: 'image',
        imageDoc: {
          // Empty base is represented by baseAssetId 'none' + firstAssetId
          // registration at import time; schema requires a non-empty id.
          baseAssetId: 'none',
          transform: { crop: null, rotate: 0, flipH: false, flipV: false, resize: null },
          adjustments: { ...defaultAdjustments },
          layers: [],
        },
        starter: input.starter,
      }
    case 'video':
      return {
        ...base,
        kind: 'video',
        videoDoc: {
          width: 1280,
          height: 720,
          fps: 30,
          background: '#000000',
          clips: [],
          overlays: [],
          audioClips: [],
          captions: [],
        },
        starter: input.starter,
      }
    case 'gif':
      return {
        ...base,
        kind: 'gif',
        // Schema requires >=1 frame; 'empty' gif projects register a frame
        // on first import. Until then gifDoc stays absent and GifMaker
        // shows its empty state.
        starter: input.starter,
      }
    case 'watermark':
      return {
        ...base,
        kind: 'watermark',
        // Schema requires >=1 assetId; watermarkDoc is created on first
        // media import (see WatermarkStudio onImport).
        starter: input.starter,
      }
  }
}
