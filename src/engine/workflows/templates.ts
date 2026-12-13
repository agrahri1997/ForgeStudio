/**
 * Built-in Open Creative Workflow Templates (.fstemplate.json) & Profiles (.fsprofile.json),
 * plus safe deterministic Apply, Remix, Import, and Export helpers.
 */
import type { Project, Overlay, SpringZoomKeyframe } from '@/engine/projects/schema'
import { uid } from '@/shared/utils'
import {
  WORKFLOW_SCHEMA_VERSION,
  fsProfileSchema,
  fsTemplateSchema,
  type FsProfile,
  type FsTemplate,
} from './schemas'
import { assertSafeWorkflowString, parseProfileJson, parseTemplateJson } from './validator'

export const BUILTIN_TEMPLATES: readonly FsTemplate[] = [
  fsTemplateSchema.parse({
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    kind: 'fstemplate',
    id: 'social-vertical-reel',
    name: 'Social Vertical 9:16',
    description: 'Reels & Shorts portrait layout with bold hook headline and warm terracotta CTA banner.',
    category: 'social-vertical',
    targetKind: 'video',
    license: { license: 'MIT', attribution: 'ForgeGrow AI' },
    canvas: { width: 1080, height: 1920, fps: 30, background: '#111318' },
    placeholders: [
      { key: 'headline', label: 'Top Hook Headline', defaultValue: 'Local-First Editing' },
      { key: 'cta', label: 'Bottom CTA', defaultValue: '100% In Browser' },
    ],
    overlays: [
      {
        kind: 'title',
        text: '{{headline}}',
        start: 0,
        end: 4,
        x: 0.5,
        y: 0.14,
        fontSize: 56,
        color: '#ffffff',
        background: '#1c1f24',
        bold: true,
        align: 'center',
        maxWidth: 0.86,
      },
      {
        kind: 'callout',
        text: '{{cta}}',
        start: 1.5,
        end: 5,
        x: 0.5,
        y: 0.84,
        fontSize: 34,
        color: '#ffffff',
        background: '#c96f4f',
        bold: true,
        align: 'center',
        maxWidth: 0.72,
      },
    ],
    springZoomKeyframes: [],
    audioProfile: { targetLufs: -14, maxTruePeakDbtp: -1 },
  }),
  fsTemplateSchema.parse({
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    kind: 'fstemplate',
    id: 'saas-demo-spring-zoom',
    name: 'SaaS Demo with Spring Zoom',
    description: '16:9 product showcase frame with automated spring-zoom spotlight and feature label.',
    category: 'saas-demo',
    targetKind: 'video',
    license: { license: 'MIT', attribution: 'ForgeGrow AI' },
    canvas: { width: 1920, height: 1080, fps: 30, background: '#101419' },
    placeholders: [
      { key: 'feature', label: 'Feature Callout', defaultValue: 'Precision Star-Mask Engine' },
    ],
    overlays: [
      {
        kind: 'callout',
        text: '{{feature}}',
        start: 0.4,
        end: 4.0,
        x: 0.5,
        y: 0.12,
        fontSize: 40,
        color: '#f8f6ee',
        background: '#2e3a2f',
        bold: true,
        align: 'center',
        maxWidth: 0.75,
      },
    ],
    springZoomKeyframes: [
      { start: 0.8, end: 3.2, focusX: 0.65, focusY: 0.55, scale: 1.45, stiffness: 220, damping: 24 },
    ],
    audioProfile: { targetLufs: -14, maxTruePeakDbtp: -1 },
  }),
  fsTemplateSchema.parse({
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    kind: 'fstemplate',
    id: 'kinetic-captions-pack',
    name: 'Kinetic Captions Story',
    description: 'High-contrast crisp subtitle framing tuned for spoken clips and voiceovers (-16 LUFS).',
    category: 'captions',
    targetKind: 'video',
    license: { license: 'MIT', attribution: 'ForgeGrow AI' },
    canvas: { width: 1080, height: 1920, fps: 30, background: '#0e1013' },
    placeholders: [{ key: 'topic', label: 'Topic Tag', defaultValue: 'Quick Walkthrough' }],
    overlays: [
      {
        kind: 'caption',
        text: '{{topic}}',
        start: 0,
        end: 3.5,
        x: 0.5,
        y: 0.78,
        fontSize: 42,
        color: '#f8f6ee',
        background: '#17191e',
        bold: true,
        align: 'center',
        maxWidth: 0.88,
      },
    ],
    springZoomKeyframes: [],
    audioProfile: { targetLufs: -16, maxTruePeakDbtp: -1 },
  }),
  fsTemplateSchema.parse({
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    kind: 'fstemplate',
    id: 'image-gif-promo-card',
    name: 'Image & GIF Release Card',
    description: 'Balanced 1200x1200 square card preset for crisp thumbnails, changelog cards, and GIF loops.',
    category: 'card',
    targetKind: 'image',
    license: { license: 'MIT', attribution: 'ForgeGrow AI' },
    canvas: { width: 1200, height: 1200, background: '#f8f6ee' },
    placeholders: [{ key: 'title', label: 'Card Title', defaultValue: 'Ship Open Source Locally' }],
    overlays: [
      {
        kind: 'title',
        text: '{{title}}',
        start: 0,
        end: 3,
        x: 0.5,
        y: 0.86,
        fontSize: 44,
        color: '#202620',
        background: '#ede8da',
        bold: true,
        align: 'center',
        maxWidth: 0.84,
      },
    ],
    springZoomKeyframes: [],
  }),
]

export const BUILTIN_PROFILES: readonly FsProfile[] = [
  fsProfileSchema.parse({
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    kind: 'fsprofile',
    id: 'reels-1080p',
    name: 'Reels / Shorts 1080x1920 (-14 LUFS)',
    license: { license: 'MIT', attribution: 'ForgeGrow AI' },
    video: { width: 1080, height: 1920, fps: 30, aspectTolerance: 0.02, maxDurationSec: 180, format: 'mp4-avc' },
    audio: { targetLufs: -14, maxTruePeakDbtp: -1, trimSilence: false, silenceThresholdDb: -42, silenceMinMs: 450 },
  }),
  fsProfileSchema.parse({
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    kind: 'fsprofile',
    id: 'linkedin-hd',
    name: 'LinkedIn / X Landscape 1920x1080 (-16 LUFS)',
    license: { license: 'MIT', attribution: 'ForgeGrow AI' },
    video: { width: 1920, height: 1080, fps: 30, aspectTolerance: 0.02, maxDurationSec: 600, format: 'mp4-avc' },
    audio: { targetLufs: -16, maxTruePeakDbtp: -1, trimSilence: false, silenceThresholdDb: -42, silenceMinMs: 450 },
  }),
  fsProfileSchema.parse({
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    kind: 'fsprofile',
    id: 'square-1080',
    name: 'Social Square 1080x1080 (-14 LUFS)',
    license: { license: 'MIT', attribution: 'ForgeGrow AI' },
    video: { width: 1080, height: 1080, fps: 30, aspectTolerance: 0.02, maxDurationSec: 180, format: 'mp4-avc' },
    audio: { targetLufs: -14, maxTruePeakDbtp: -1, trimSilence: false, silenceThresholdDb: -42, silenceMinMs: 450 },
  }),
  fsProfileSchema.parse({
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    kind: 'fsprofile',
    id: 'social-landscape-16x9',
    name: 'Social Landscape 1920x1080 (-14 LUFS)',
    license: { license: 'MIT', attribution: 'ForgeGrow AI' },
    video: { width: 1920, height: 1080, fps: 30, aspectTolerance: 0.02, maxDurationSec: 600, format: 'mp4-avc' },
    audio: { targetLufs: -14, maxTruePeakDbtp: -1, trimSilence: false, silenceThresholdDb: -42, silenceMinMs: 450 },
  }),
  fsProfileSchema.parse({
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    kind: 'fsprofile',
    id: 'broadcast-ebu',
    name: 'Broadcast EBU R128 (-23 LUFS)',
    license: { license: 'MIT', attribution: 'ForgeGrow AI' },
    video: { width: 1920, height: 1080, fps: 30, aspectTolerance: 0.02, maxDurationSec: 1800, format: 'mp4-avc' },
    audio: { targetLufs: -23, maxTruePeakDbtp: -1, trimSilence: false, silenceThresholdDb: -45, silenceMinMs: 500 },
  }),
]

function substitutePlaceholders(
  rawText: string,
  placeholders: FsTemplate['placeholders'],
  values: Record<string, string>,
): string {
  return rawText.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_m, key: string) => {
    const custom = values[key]
    if (custom !== undefined) return custom
    return placeholders.find((p) => p.key === key)?.defaultValue ?? key
  })
}

/**
 * Deterministically applies a validated `.fstemplate.json` to a cloned Project
 * (preserving existing clips/assets while applying layout, overlays, zooms & audio profile).
 */
export function applyTemplateToProject(
  project: Project,
  template: FsTemplate,
  placeholderValues: Record<string, string> = {},
): Project {
  const safeValues: Record<string, string> = {}
  for (const [k, v] of Object.entries(placeholderValues)) {
    assertSafeWorkflowString(v)
    safeValues[k] = v.trim().slice(0, 240)
  }

  const draft = structuredClone(project)
  if (draft.kind === 'video' && draft.videoDoc) {
    draft.videoDoc.width = template.canvas.width
    draft.videoDoc.height = template.canvas.height
    if (template.canvas.fps) draft.videoDoc.fps = template.canvas.fps
    draft.videoDoc.background = template.canvas.background
    const mappedOverlays: Overlay[] = template.overlays.map((o) => ({
      ...o,
      id: uid('ovl'),
      text: substitutePlaceholders(o.text, template.placeholders, safeValues),
    }))
    draft.videoDoc.overlays = mappedOverlays
    const mappedZooms: SpringZoomKeyframe[] = template.springZoomKeyframes.map((z) => ({
      ...z,
      id: uid('zoom'),
    }))
    draft.videoDoc.springZoomKeyframes = mappedZooms.length > 0 ? mappedZooms : undefined
    if (template.audioProfile) {
      draft.videoDoc.audioProfile = { ...template.audioProfile }
    }
  } else if (draft.kind === 'image' && draft.imageDoc) {
    draft.imageDoc.transform.resize = { w: template.canvas.width, h: template.canvas.height }
    const firstText = template.overlays[0]
    if (firstText) {
      draft.imageDoc.layers.push({
        id: uid('layer'),
        type: 'text',
        visible: true,
        locked: false,
        opacity: 1,
        name: 'Template Headline',
        x: Math.round(firstText.x * template.canvas.width),
        y: Math.round(firstText.y * template.canvas.height * 0.8),
        text: substitutePlaceholders(firstText.text, template.placeholders, safeValues),
        fontFamily: 'system-ui, sans-serif',
        fontSize: firstText.fontSize,
        bold: firstText.bold,
        italic: false,
        color: firstText.color,
        background: firstText.background,
        align: firstText.align,
        padding: 12,
        maxWidth: Math.round(template.canvas.width * 0.8),
      })
    }
  } else if (draft.kind === 'gif' && draft.gifDoc) {
    draft.gifDoc.width = Math.min(1280, template.canvas.width)
    draft.gifDoc.height = Math.min(1280, template.canvas.height)
  }

  return draft
}

/** Export the user's current Project cleanly as an editable, shareable `.fstemplate.json`. */
export function remixTemplateFromProject(
  project: Project,
  meta: { id: string; name: string; description?: string; category?: FsTemplate['category'] },
): FsTemplate {
  const safeId = meta.id.toLowerCase().replace(/[^a-z0-9-_]/g, '-').slice(0, 60) || 'custom-template'
  const candidate = {
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    kind: 'fstemplate' as const,
    id: safeId.length < 2 ? `${safeId}-1` : safeId,
    name: meta.name.trim() || `${project.name} Remix`,
    description: meta.description?.trim() || `Remixed locally from "${project.name}".`,
    category: meta.category ?? (project.kind === 'image' || project.kind === 'gif' ? 'card' : 'saas-demo'),
    targetKind: project.kind === 'watermark' ? 'video' : project.kind,
    license: { license: 'MIT' as const, attribution: 'User Remix in ForgeStudio' },
    canvas: project.videoDoc
      ? {
          width: project.videoDoc.width,
          height: project.videoDoc.height,
          fps: project.videoDoc.fps,
          background: project.videoDoc.background,
        }
      : project.gifDoc
        ? { width: project.gifDoc.width, height: project.gifDoc.height, background: '#111318' }
        : {
            width: project.imageDoc?.transform.resize?.w ?? 1200,
            height: project.imageDoc?.transform.resize?.h ?? 1200,
            background: '#f8f6ee',
          },
    placeholders: [],
    overlays: (project.videoDoc?.overlays ?? []).map(({ id: _id, ...rest }) => rest),
    springZoomKeyframes: (project.videoDoc?.springZoomKeyframes ?? []).map(({ id: _id, ...rest }) => rest),
    audioProfile: project.videoDoc?.audioProfile,
  }
  return parseTemplateJson(JSON.stringify(candidate))
}

export function exportTemplateJson(template: FsTemplate): string {
  return JSON.stringify(template, null, 2)
}

export function importTemplateJson(rawText: string): FsTemplate {
  return parseTemplateJson(rawText)
}

export function importProfileJson(rawText: string): FsProfile {
  return parseProfileJson(rawText)
}
