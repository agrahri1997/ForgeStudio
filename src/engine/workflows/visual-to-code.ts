/**
 * Visual-to-Code Recipe Generator — deterministically compiles supported
 * Studio workflows or CommandBus invocations into validated `.fsrecipe.json`.
 *
 * Never serializes transient UI state (selection, hover, scrub playhead).
 */
import type { Project } from '@/engine/projects/schema'
import type { CommandInvocation } from '@/engine/commands/types'
import {
  ALLOWED_RECIPE_OPS,
  WORKFLOW_SCHEMA_VERSION,
  type AllowedRecipeOp,
  type FsRecipe,
  type RecipeStep,
} from './schemas'
import { parseRecipeJson } from './validator'

const ALLOWED_SET = new Set<string>(ALLOWED_RECIPE_OPS)

const COMMAND_TO_RECIPE_OP: Record<string, AllowedRecipeOp> = {
  'watermark.setFinish': 'watermark.clean',
  'image.crop': 'image.crop',
  'image.adjust': 'image.adjust',
  'video.trimClip': 'video.trim',
  'video.setAspect': 'video.setAspect',
  'video.addSpringZoom': 'video.addSpringZoom',
  'video.setAudioProfile': 'video.normalizeAudio',
}

function sanitizeParams(raw: unknown): RecipeStep['params'] {
  const out: RecipeStep['params'] = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string') {
      if (!/[\\/]|\.\./.test(v)) out[k] = v.slice(0, 300)
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      out[k] = v
    } else if (typeof v === 'boolean') {
      out[k] = v
    }
  }
  return out
}

/** Generate a portable, validated `.fsrecipe.json` directly from a ForgeStudio Project. */
export function projectToRecipe(
  project: Project,
  opts: { id?: string; name?: string; profileId?: string } = {},
): FsRecipe {
  const steps: RecipeStep[] = []
  let prevId: string | null = null

  const pushStep = (id: string, op: AllowedRecipeOp, params: RecipeStep['params']) => {
    steps.push({ id, op, dependsOn: prevId ? [prevId] : [], params })
    prevId = id
  }

  if (project.kind === 'watermark') {
    const finish = project.watermarkDoc?.starFinish ?? 'balanced'
    pushStep('step_watermark_clean', 'watermark.clean', {
      finish,
      mode: project.watermarkDoc?.mode ?? 'image',
    })
    pushStep('step_qa', 'qa.verifyMedia', { strict: true })
  } else if (project.kind === 'video' && project.videoDoc) {
    const v = project.videoDoc
    pushStep('step_aspect', 'video.setAspect', { width: v.width, height: v.height, fps: v.fps })
    if (v.clips[0]) {
      pushStep('step_trim', 'video.trim', {
        inPoint: v.clips[0].inPoint,
        outPoint: v.clips[0].outPoint,
      })
    }
    if (v.springZoomKeyframes && v.springZoomKeyframes[0]) {
      const z = v.springZoomKeyframes[0]
      pushStep('step_zoom', 'video.addSpringZoom', {
        start: z.start,
        end: z.end,
        scale: z.scale,
        focusX: z.focusX,
        focusY: z.focusY,
      })
    }
    if (v.audioProfile) {
      pushStep('step_audio', 'video.normalizeAudio', {
        targetLufs: v.audioProfile.targetLufs,
        maxTruePeakDbtp: v.audioProfile.maxTruePeakDbtp,
      })
    }
    pushStep('step_qa', 'qa.verifyMedia', { strict: true })
    pushStep('step_export', 'video.export', { format: 'mp4-avc' })
  } else if (project.kind === 'image' && project.imageDoc) {
    const img = project.imageDoc
    if (img.transform.crop) {
      pushStep('step_crop', 'image.crop', { ...img.transform.crop })
    }
    if (img.transform.resize) {
      pushStep('step_resize', 'image.resize', { w: img.transform.resize.w, h: img.transform.resize.h })
    }
    pushStep('step_adjust', 'image.adjust', {
      brightness: img.adjustments.brightness,
      contrast: img.adjustments.contrast,
      saturation: img.adjustments.saturation,
      sharpen: img.adjustments.sharpen,
    })
    pushStep('step_qa', 'qa.verifyMedia', { strict: true })
    pushStep('step_export', 'image.export', { format: 'png' })
  } else {
    pushStep('step_gif', 'gif.create', {
      width: project.gifDoc?.width ?? 640,
      height: project.gifDoc?.height ?? 360,
      loop: project.gifDoc?.loop ?? true,
    })
    pushStep('step_qa', 'qa.verifyMedia', { strict: true })
  }

  const safeId =
    (opts.id ?? `recipe-${project.kind}-${project.id}`)
      .toLowerCase()
      .replace(/[^a-z0-9-_]/g, '-')
      .slice(0, 60) || 'recipe-export'

  const candidate: FsRecipe = {
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    kind: 'fsrecipe',
    id: safeId.length < 2 ? `${safeId}-1` : safeId,
    name: (opts.name ?? `${project.name} Automation Recipe`).slice(0, 80),
    description: `Deterministic local recipe generated from ${project.kind} project "${project.name}".`,
    license: { license: 'MIT', attribution: 'ForgeGrow AI' },
    concurrency: 1,
    checkpointing: true,
    profileId: opts.profileId,
    steps,
  }

  return parseRecipeJson(JSON.stringify(candidate)).recipe
}

/** Compile a sequence of CommandBus invocations cleanly into a deterministic `.fsrecipe.json`. */
export function commandsToRecipe(
  invocations: readonly CommandInvocation[],
  meta: { id: string; name: string; description?: string },
): FsRecipe {
  const steps: RecipeStep[] = []
  invocations.forEach((inv, i) => {
    const mapped = COMMAND_TO_RECIPE_OP[inv.type] ?? (ALLOWED_SET.has(inv.type) ? (inv.type as AllowedRecipeOp) : null)
    if (!mapped) return
    steps.push({
      id: `step_${i + 1}`,
      op: mapped,
      dependsOn: steps.length > 0 ? [steps[steps.length - 1]!.id] : [],
      params: sanitizeParams(inv.input),
    })
  })
  if (steps.length === 0) {
    steps.push({ id: 'step_qa', op: 'qa.verifyMedia', dependsOn: [], params: { strict: true } })
  }

  const candidate: FsRecipe = {
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    kind: 'fsrecipe',
    id: meta.id.toLowerCase().replace(/[^a-z0-9-_]/g, '-').slice(0, 60) || 'cmd-recipe',
    name: meta.name.slice(0, 80),
    description: (meta.description ?? 'Compiled deterministically from CommandBus history.').slice(0, 260),
    license: { license: 'MIT', attribution: 'ForgeGrow AI' },
    concurrency: 1,
    checkpointing: true,
    steps,
  }
  return parseRecipeJson(JSON.stringify(candidate)).recipe
}
