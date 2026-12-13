/**
 * Curated Open Workflow Packs combining Templates (.fstemplate.json),
 * Delivery Profiles (.fsprofile.json), and Ready-to-Run Batch Recipes (.fsrecipe.json).
 */
import { WORKFLOW_SCHEMA_VERSION, type FsProfile, type FsRecipe, type FsTemplate } from './schemas'
import { BUILTIN_PROFILES, BUILTIN_TEMPLATES } from './templates'
import { parseRecipeJson } from './validator'

export interface WorkflowPack {
  id: string
  name: string
  description: string
  template: FsTemplate
  profile: FsProfile
  recipe: FsRecipe
}

const byTemplateId = (id: string): FsTemplate => {
  const found = BUILTIN_TEMPLATES.find((t) => t.id === id)
  if (!found) throw new Error(`Missing built-in template "${id}"`)
  return found
}

const byProfileId = (id: string): FsProfile => {
  const found = BUILTIN_PROFILES.find((p) => p.id === id)
  if (!found) throw new Error(`Missing built-in profile "${id}"`)
  return found
}

export const WORKFLOW_PACKS: readonly WorkflowPack[] = [
  {
    id: 'social-vertical-pack',
    name: 'Social Vertical Creator Pack (9:16 · -14 LUFS)',
    description: 'Clean visible corner marks, trim silence, normalize loudness to -14 LUFS / -1.0 dBTP, and run pre-export QA.',
    template: byTemplateId('social-vertical-reel'),
    profile: byProfileId('reels-1080p'),
    recipe: parseRecipeJson(
      JSON.stringify({
        schemaVersion: WORKFLOW_SCHEMA_VERSION,
        kind: 'fsrecipe',
        id: 'social-vertical-batch',
        name: 'Social Vertical Batch Pipeline',
        description: 'Reels & Shorts normalized audio + QA verification pipeline.',
        license: { license: 'MIT', attribution: 'ForgeGrow AI' },
        concurrency: 2,
        checkpointing: true,
        idempotencyPolicy: 'checkpoint-skip',
        requiredCapabilities: ['canvas2d'],
        qaAssertions: { targetLufs: -14, maxTruePeakDbtp: -1, requireNonBlank: true },
        profileId: 'reels-1080p',
        steps: [
          { id: 'step_clean', op: 'watermark.clean', dependsOn: [], params: { finish: 'balanced' } },
          { id: 'step_norm', op: 'video.normalizeAudio', dependsOn: ['step_clean'], params: { targetLufs: -14, maxTruePeakDbtp: -1 } },
          { id: 'step_qa', op: 'qa.verifyMedia', dependsOn: ['step_norm'], params: { strict: true } },
        ],
      }),
    ).recipe,
  },
  {
    id: 'social-square-pack',
    name: 'Social Square Feed Pack (1:1 · -14 LUFS)',
    description: '1080x1080 feed crop/pad layout, loudness normalized to -14 LUFS / -1.0 dBTP, with QA certificate.',
    template: byTemplateId('image-gif-promo-card'),
    profile: byProfileId('square-1080'),
    recipe: parseRecipeJson(
      JSON.stringify({
        schemaVersion: WORKFLOW_SCHEMA_VERSION,
        kind: 'fsrecipe',
        id: 'social-square-batch',
        name: 'Social Square Batch Pipeline',
        description: '1:1 feed format + -14 LUFS / -1.0 dBTP audio normalization + QA verification.',
        license: { license: 'MIT', attribution: 'ForgeGrow AI' },
        concurrency: 2,
        checkpointing: true,
        idempotencyPolicy: 'checkpoint-skip',
        requiredCapabilities: ['canvas2d'],
        qaAssertions: { targetLufs: -14, maxTruePeakDbtp: -1, requireNonBlank: true },
        profileId: 'square-1080',
        steps: [
          { id: 'step_aspect', op: 'video.setAspect', dependsOn: [], params: { aspect: '1:1' } },
          { id: 'step_norm', op: 'video.normalizeAudio', dependsOn: ['step_aspect'], params: { targetLufs: -14, maxTruePeakDbtp: -1 } },
          { id: 'step_qa', op: 'qa.verifyMedia', dependsOn: ['step_norm'], params: { strict: true } },
        ],
      }),
    ).recipe,
  },
  {
    id: 'social-landscape-pack',
    name: 'Social Widescreen Pack (16:9 · -14 LUFS)',
    description: '1920x1080 YouTube/X landscape layout, loudness normalized to -14 LUFS / -1.0 dBTP, with QA certificate.',
    template: byTemplateId('saas-demo-spring-zoom'),
    profile: byProfileId('social-landscape-16x9'),
    recipe: parseRecipeJson(
      JSON.stringify({
        schemaVersion: WORKFLOW_SCHEMA_VERSION,
        kind: 'fsrecipe',
        id: 'social-landscape-batch',
        name: 'Social Landscape Batch Pipeline',
        description: '16:9 widescreen format + -14 LUFS / -1.0 dBTP audio normalization + QA verification.',
        license: { license: 'MIT', attribution: 'ForgeGrow AI' },
        concurrency: 2,
        checkpointing: true,
        idempotencyPolicy: 'checkpoint-skip',
        requiredCapabilities: ['canvas2d'],
        qaAssertions: { targetLufs: -14, maxTruePeakDbtp: -1, requireNonBlank: true },
        profileId: 'social-landscape-16x9',
        steps: [
          { id: 'step_aspect', op: 'video.setAspect', dependsOn: [], params: { aspect: '16:9' } },
          { id: 'step_norm', op: 'video.normalizeAudio', dependsOn: ['step_aspect'], params: { targetLufs: -14, maxTruePeakDbtp: -1 } },
          { id: 'step_qa', op: 'qa.verifyMedia', dependsOn: ['step_norm'], params: { strict: true } },
        ],
      }),
    ).recipe,
  },
  {
    id: 'saas-demo-pack',
    name: 'SaaS Product Demo Pack (16:9 · -16 LUFS)',
    description: '1920x1080 showcase layout with spring-zoom spotlight, -16 LUFS stereo audio, and QA report generation.',
    template: byTemplateId('saas-demo-spring-zoom'),
    profile: byProfileId('linkedin-hd'),
    recipe: parseRecipeJson(
      JSON.stringify({
        schemaVersion: WORKFLOW_SCHEMA_VERSION,
        kind: 'fsrecipe',
        id: 'saas-demo-batch',
        name: 'SaaS Demo Batch Pipeline',
        description: 'Clean screenshot/demo clips, normalize narration to -16 LUFS, and verify compliance.',
        license: { license: 'MIT', attribution: 'ForgeGrow AI' },
        concurrency: 2,
        checkpointing: true,
        idempotencyPolicy: 'checkpoint-skip',
        requiredCapabilities: ['canvas2d'],
        qaAssertions: { targetLufs: -16, maxTruePeakDbtp: -1, requireNonBlank: true },
        profileId: 'linkedin-hd',
        steps: [
          { id: 'step_clean', op: 'watermark.clean', dependsOn: [], params: { finish: 'optical' } },
          { id: 'step_norm', op: 'video.normalizeAudio', dependsOn: ['step_clean'], params: { targetLufs: -16, maxTruePeakDbtp: -1 } },
          { id: 'step_qa', op: 'qa.verifyMedia', dependsOn: ['step_norm'], params: { strict: true } },
        ],
      }),
    ).recipe,
  },
]

export function getWorkflowPack(id: string): WorkflowPack | undefined {
  return WORKFLOW_PACKS.find((p) => p.id === id)
}
