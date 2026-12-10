/**
 * Unified Scene Graph v1.0 — canonical intermediate representation shared across:
 *   - M1 Foundation
 *   - M2 Templates & Automation Recipes
 *   - M3 Timeline v2 & Spring Zoom / Broadcast Audio DSP
 *   - M4 Multi-Backend Renderers (WebGPU -> WebGL2 -> Canvas2D)
 *
 * Pure framework-free deterministic types, converters, and spring zoom physics.
 */
import type {
  VideoDoc,
  VideoClip,
  Overlay,
  Caption,
  AudioClip,
  SpringZoomKeyframe,
  Project,
} from '@/engine/projects/schema'
import { clipStart, clipDuration, totalDuration } from '@/engine/video/timeline-model'
import { clamp } from '@/shared/utils'

export type SceneNodeKind = 'video' | 'overlay' | 'caption' | 'audio' | 'zoom'

export interface VideoSceneNode {
  id: string
  kind: 'video'
  track: 'video-main'
  assetId: string
  start: number
  end: number
  inPoint: number
  outPoint: number
  transform: {
    scale: number
    offsetX: number
    offsetY: number
    rotation: number
    opacity: number
  }
  fadeIn: number
  fadeOut: number
  volume: number
  muted: boolean
}

export interface OverlaySceneNode {
  id: string
  kind: 'overlay'
  track: 'overlays'
  overlayKind: Overlay['kind']
  start: number
  end: number
  text: string
  x: number
  y: number
  fontSize: number
  color: string
  background: string | null
  bold: boolean
  align: Overlay['align']
  maxWidth: number
}

export interface CaptionSceneNode {
  id: string
  kind: 'caption'
  track: 'captions'
  start: number
  end: number
  text: string
}

export interface AudioSceneNode {
  id: string
  kind: 'audio'
  track: 'audio-main'
  assetId: string
  start: number
  end: number
  inPoint: number
  outPoint: number
  volume: number
  fadeIn: number
  fadeOut: number
  muted: boolean
}

export interface ZoomSceneNode {
  id: string
  kind: 'zoom'
  track: 'zoom-keyframes'
  start: number
  end: number
  focusX: number
  focusY: number
  scale: number
  stiffness: number
  damping: number
}

export type SceneNode =
  | VideoSceneNode
  | OverlaySceneNode
  | CaptionSceneNode
  | AudioSceneNode
  | ZoomSceneNode

export interface UnifiedSceneGraph {
  schemaVersion: '1.0'
  width: number
  height: number
  fps: number
  duration: number
  background: string
  nodes: SceneNode[]
  audioProfile?: VideoDoc['audioProfile']
}

export function videoDocToSceneGraph(doc: VideoDoc): UnifiedSceneGraph {
  const nodes: SceneNode[] = []
  for (let i = 0; i < doc.clips.length; i++) {
    const c = doc.clips[i]!
    const s = clipStart(doc.clips, i)
    const d = clipDuration(c)
    nodes.push({
      id: c.id,
      kind: 'video',
      track: 'video-main',
      assetId: c.assetId,
      start: s,
      end: s + d,
      inPoint: c.inPoint,
      outPoint: c.outPoint,
      transform: {
        scale: c.scale,
        offsetX: c.offsetX,
        offsetY: c.offsetY,
        rotation: c.rotation,
        opacity: c.opacity,
      },
      fadeIn: c.fadeIn,
      fadeOut: c.fadeOut,
      volume: c.volume,
      muted: c.muted,
    })
  }
  for (const o of doc.overlays) {
    nodes.push({
      id: o.id,
      kind: 'overlay',
      track: 'overlays',
      overlayKind: o.kind,
      start: o.start,
      end: o.end,
      text: o.text,
      x: o.x,
      y: o.y,
      fontSize: o.fontSize,
      color: o.color,
      background: o.background,
      bold: o.bold,
      align: o.align,
      maxWidth: o.maxWidth,
    })
  }
  for (const cap of doc.captions) {
    nodes.push({
      id: cap.id,
      kind: 'caption',
      track: 'captions',
      start: cap.start,
      end: cap.end,
      text: cap.text,
    })
  }
  for (const a of doc.audioClips) {
    const d = Math.max(0.05, a.outPoint - a.inPoint)
    nodes.push({
      id: a.id,
      kind: 'audio',
      track: 'audio-main',
      assetId: a.assetId,
      start: a.offset,
      end: a.offset + d,
      inPoint: a.inPoint,
      outPoint: a.outPoint,
      volume: a.volume,
      fadeIn: a.fadeIn,
      fadeOut: a.fadeOut,
      muted: a.muted,
    })
  }
  for (const z of doc.springZoomKeyframes ?? []) {
    nodes.push({
      id: z.id,
      kind: 'zoom',
      track: 'zoom-keyframes',
      start: z.start,
      end: z.end,
      focusX: z.focusX,
      focusY: z.focusY,
      scale: z.scale,
      stiffness: z.stiffness,
      damping: z.damping,
    })
  }

  return {
    schemaVersion: '1.0',
    width: doc.width,
    height: doc.height,
    fps: doc.fps,
    duration: totalDuration(doc.clips),
    background: doc.background,
    nodes,
    audioProfile: doc.audioProfile,
  }
}

export function sceneGraphToVideoDoc(scene: UnifiedSceneGraph): VideoDoc {
  const clips: VideoClip[] = []
  const overlays: Overlay[] = []
  const captions: Caption[] = []
  const audioClips: AudioClip[] = []
  const springZoomKeyframes: SpringZoomKeyframe[] = []

  const videoNodes = scene.nodes
    .filter((n): n is VideoSceneNode => n.kind === 'video')
    .sort((a, b) => a.start - b.start)

  for (const v of videoNodes) {
    clips.push({
      id: v.id,
      assetId: v.assetId,
      inPoint: v.inPoint,
      outPoint: Math.max(v.inPoint + 0.02, v.outPoint),
      scale: v.transform.scale,
      offsetX: v.transform.offsetX,
      offsetY: v.transform.offsetY,
      rotation: v.transform.rotation,
      fadeIn: v.fadeIn,
      fadeOut: v.fadeOut,
      opacity: v.transform.opacity,
      volume: v.volume,
      muted: v.muted,
    })
  }

  for (const n of scene.nodes) {
    if (n.kind === 'overlay') {
      overlays.push({
        id: n.id,
        kind: n.overlayKind,
        start: n.start,
        end: n.end,
        text: n.text,
        x: n.x,
        y: n.y,
        fontSize: n.fontSize,
        color: n.color,
        background: n.background,
        bold: n.bold,
        align: n.align,
        maxWidth: n.maxWidth,
      })
    } else if (n.kind === 'caption') {
      captions.push({ id: n.id, start: n.start, end: n.end, text: n.text })
    } else if (n.kind === 'audio') {
      audioClips.push({
        id: n.id,
        assetId: n.assetId,
        offset: n.start,
        inPoint: n.inPoint,
        outPoint: n.outPoint,
        volume: n.volume,
        fadeIn: n.fadeIn,
        fadeOut: n.fadeOut,
        muted: n.muted,
      })
    } else if (n.kind === 'zoom') {
      springZoomKeyframes.push({
        id: n.id,
        start: n.start,
        end: n.end,
        focusX: n.focusX,
        focusY: n.focusY,
        scale: n.scale,
        stiffness: n.stiffness,
        damping: n.damping,
      })
    }
  }

  return {
    width: scene.width,
    height: scene.height,
    fps: scene.fps,
    background: scene.background,
    clips,
    overlays,
    audioClips,
    captions,
    springZoomKeyframes: springZoomKeyframes.length > 0 ? springZoomKeyframes : undefined,
    audioProfile: scene.audioProfile,
  }
}

export function projectToSceneGraph(project: Project): UnifiedSceneGraph | null {
  if (!project.videoDoc) return null
  return videoDocToSceneGraph(project.videoDoc)
}

export interface ActiveZoomPose {
  scale: number
  focusX: number
  focusY: number
}

/**
 * Deterministic underdamped spring curve evaluated analytically at time `t`.
 * Produces natural ease-in hold + smooth spring return at `[start, end]`.
 */
export function evaluateSpringZoomAt(
  keyframes: readonly SpringZoomKeyframe[] | undefined,
  t: number,
): ActiveZoomPose {
  if (!keyframes || keyframes.length === 0) return { scale: 1, focusX: 0.5, focusY: 0.5 }
  const active = keyframes.find((k) => t >= k.start && t <= k.end)
  if (!active) return { scale: 1, focusX: 0.5, focusY: 0.5 }

  const dur = active.end - active.start
  if (dur <= 0.01) return { scale: 1, focusX: 0.5, focusY: 0.5 }
  const local = clamp(t - active.start, 0, dur)
  const rampDur = Math.min(0.45, dur * 0.45)
  const omega0 = Math.sqrt(Math.max(40, active.stiffness))
  const zeta = clamp(active.damping / (2 * omega0), 0.35, 1.5)

  const springStep = (elapsed: number): number => {
    const u = Math.max(0, elapsed)
    const exp = Math.exp(-zeta * omega0 * u)
    if (zeta < 0.9999) {
      const root = Math.sqrt(1 - zeta * zeta)
      const wd = omega0 * root
      return clamp(1 - exp * (Math.cos(wd * u) + (zeta / root) * Math.sin(wd * u)), 0, 1.08)
    }
    if (zeta > 1.0001) {
      const root = Math.sqrt(zeta * zeta - 1)
      const wq = omega0 * root
      return clamp(1 - exp * (Math.cosh(wq * u) + (zeta / root) * Math.sinh(wq * u)), 0, 1)
    }
    return clamp(1 - exp * (1 + omega0 * u), 0, 1)
  }

  let env: number
  if (local < rampDur) {
    const sEnd = springStep(rampDur * 1.4)
    env = sEnd > 1e-6 ? clamp(springStep(local * 1.4) / sEnd, 0, 1.08) : local / rampDur
  } else if (dur - local < rampDur) {
    const rem = dur - local
    const sEnd = springStep(rampDur * 1.6)
    env = sEnd > 1e-6 ? clamp(springStep(rem * 1.6) / sEnd, 0, 1.08) : rem / rampDur
  } else {
    env = 1
  }

  const scale = 1 + (active.scale - 1) * env
  return {
    scale,
    focusX: 0.5 + (active.focusX - 0.5) * clamp(env, 0, 1),
    focusY: 0.5 + (active.focusY - 0.5) * clamp(env, 0, 1),
  }
}
