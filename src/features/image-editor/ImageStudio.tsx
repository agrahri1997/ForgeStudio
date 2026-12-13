/**
 * Image Studio — full non-destructive image editing:
 * crop/rotate/flip, adjustments, layer overlays, region effects,
 * undo/redo, before/after, verified PNG/JPEG/WebP export.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useProjectStore } from '@/app/project-store'
import { useAppStore } from '@/app/app-store'
import { ensureStudioProject } from '@/app/ensure-project'
import type { Layer, ShapeLayer, RegionEffectLayer, Project } from '@/engine/projects/schema'
import {
  renderImageDoc,
  computeOutputSize,
  docRectToSourceCrop,
  ASPECT_PRESETS,
  fitAspectRect,
} from '@/engine/image/render'
import { getSourceBitmap } from '@/engine/media/bitmap-cache'
import { ImageInspector, ImageExportDialog } from './image-parts'
import { useImportFiles } from '@/features/import/use-import'
import type { RawImageData } from '@/engine/watermark/inpaint-core'
import { createSampleScreenshotFile } from '@/features/import/sample-media'
import { uid, clamp } from '@/shared/utils'
import { Button, Dialog, Tooltip, Select, MobileBottomSheet } from '@/design-system/components'
import {
  MousePointer2,
  Type,
  Square,
  Circle,
  ArrowUpRight,
  Droplets,
  Grid3x3,
  PaintBucket,
  TerminalSquare,
  Crop,
  RotateCw,
  FlipHorizontal,
  FlipVertical,
  Undo2,
  Redo2,
  ZoomIn,
  ZoomOut,
  Maximize,
  AlertTriangle,
  Upload,
  SplitSquareHorizontal,
  Download,
  SlidersHorizontal,
  Layers as LayersIcon,
  RotateCcw,
  Sparkles,
} from 'lucide-react'

export type ImageTool =
  | 'select'
  | 'text'
  | 'rect'
  | 'ellipse'
  | 'arrow'
  | 'blur-region'
  | 'pixelate-region'
  | 'cover-region'
  | 'terminal'
  | 'crop'

export { getSourceBitmap }

export function ImageStudio() {
  const project = useProjectStore((s) => s.project)
  const mutate = useProjectStore((s) => s.mutate)
  const mutateSilently = useProjectStore((s) => s.mutateSilently)
  const commitSnapshot = useProjectStore((s) => s.commitSnapshot)
  const selectedLayerId = useProjectStore((s) => s.selectedLayerId)
  const selectLayer = useProjectStore((s) => s.selectLayer)
  const toast = useAppStore((s) => s.toast)
  const { importAndToast } = useImportFiles()
  const activeProject = project?.kind === 'image' ? project : null

  /** Import images and — if the doc has no base yet — adopt the first one. */
  const importAndSetBase = useCallback(
    async (files: File[]) => {
      const current = useProjectStore.getState().project
      if (!current || current.kind !== 'image') {
        await ensureStudioProject('image')
      }
      const summary = await importAndToast(files)
      const first = summary.imported.find((a) => a.kind === 'image')
      if (first) {
        mutate(
          (d) => {
            if (d.imageDoc && (d.imageDoc.baseAssetId === 'none' || !d.imageDoc.baseAssetId)) {
              d.imageDoc.baseAssetId = first.id
            }
          },
          { label: 'Set base image' },
        )
      }
    },
    [importAndToast, mutate],
  )

  const [tool, setTool] = useState<ImageTool>('select')
  const [zoom, setZoom] = useState(1)
  const [fitMode, setFitMode] = useState(true)
  const [showOriginal, setShowOriginal] = useState(false)
  const [loadedSource, setLoadedSource] = useState<{ assetId: string; bitmap: ImageBitmap | null }>({
    assetId: '',
    bitmap: null,
  })
  const [exportOpen, setExportOpen] = useState(false)
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false)
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false)
  const [inspectorTab, setInspectorTab] = useState('adjust')
  const [textEditModal, setTextEditModal] = useState<{ id: string; text: string } | null>(null)
  const [enhancedPreview, setEnhancedPreview] = useState<{ img: RawImageData; label: string } | null>(null)
  const [splitPct, setSplitPct] = useState(50)

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const enhancedCanvasRef = useRef<HTMLCanvasElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{
    mode: 'create' | 'move' | 'crop' | 'crop-move'
    startX: number
    startY: number
    layerId?: string
    orig?: Partial<Layer>
    beforeSnapshot?: Project
    moved?: boolean
  } | null>(null)

  const doc = activeProject?.imageDoc ?? null

  /* ---------------------------- Load source ---------------------------- */
  const baseAssetId = doc?.baseAssetId && doc.baseAssetId !== 'none' ? doc.baseAssetId : ''
  const source = baseAssetId && loadedSource.assetId === baseAssetId ? loadedSource.bitmap : null
  const loadingSource = Boolean(baseAssetId && loadedSource.assetId !== baseAssetId)
  useEffect(() => {
    if (!baseAssetId) return
    let cancelled = false
    void getSourceBitmap(baseAssetId)
      .then((bmp) => {
        if (!cancelled) setLoadedSource({ assetId: baseAssetId, bitmap: bmp ?? null })
      })
      .catch(() => {
        if (!cancelled) setLoadedSource({ assetId: baseAssetId, bitmap: null })
      })
    return () => {
      cancelled = true
    }
  }, [baseAssetId])

  /* ----------------------------- Rendering ----------------------------- */
  const render = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas || !doc || !source || !activeProject) return
    const out = computeOutputSize(doc, source.width, source.height)
    // Preview scale: fit viewport (or explicit zoom), clamping backing buffer to <= 40 MP
    const viewport = viewportRef.current
    let displayW: number
    let displayH: number
    if (fitMode && viewport) {
      const pad = 32
      const availW = viewport.clientWidth - pad
      const availH = viewport.clientHeight - pad
      const scale = Math.min(availW / out.w, availH / out.h, 1)
      displayW = Math.max(1, Math.round(out.w * scale))
      displayH = Math.max(1, Math.round(out.h * scale))
    } else {
      displayW = Math.max(1, Math.round(out.w * zoom))
      displayH = Math.max(1, Math.round(out.h * zoom))
    }
    const maxBackingScale = Math.sqrt(40e6 / Math.max(1, out.w * out.h))
    const scale = Math.min(displayW / out.w, maxBackingScale, 4)
    canvas.style.width = `${displayW}px`
    canvas.style.height = `${displayH}px`
    if (showOriginal) {
      // Before: raw source, no edits
      renderImageDoc(
        canvas,
        { ...doc, adjustments: neutralAdjustments(), layers: [], transform: { crop: null, rotate: 0, flipH: false, flipV: false, resize: null } },
        source,
        { scale },
      )
    } else {
      renderImageDoc(canvas, doc, source, { scale })
    }
  }, [doc, source, fitMode, zoom, showOriginal, activeProject])

  useEffect(() => {
    render()
  }, [render])

  useEffect(() => {
    const onResize = () => render()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [render])

  /* --------------------------- Crop overlay ---------------------------- */
  const [cropRect, setCropRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const [cropAspect, setCropAspect] = useState('free')

  const handleTrySample = useCallback(async () => {
    try {
      await importAndSetBase([await createSampleScreenshotFile()])
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Failed to generate sample image')
    }
  }, [importAndSetBase, toast])

  const resetImageWorkspace = useCallback(() => {
    mutate(
      (d) => {
        if (!d.imageDoc) return
        d.imageDoc.baseAssetId = 'none'
        d.imageDoc.layers = []
        d.imageDoc.adjustments = neutralAdjustments()
        d.imageDoc.transform = { crop: null, rotate: 0, flipH: false, flipV: false, resize: null }
      },
      { label: 'Reset image workspace' },
    )
    selectLayer(null)
    setLoadedSource({ assetId: '', bitmap: null })
    setCropRect(null)
    setShowOriginal(false)
  }, [mutate, selectLayer])

  const activateTool = useCallback(
    (next: ImageTool) => {
      if (next === 'crop' && doc && source) {
        const out = computeOutputSize(doc, source.width, source.height)
        setCropRect({ x: 0.08 * out.w, y: 0.08 * out.h, w: 0.84 * out.w, h: 0.84 * out.h })
      }
      setTool(next)
    },
    [doc, source],
  )

  /* ------------------------- Pointer interaction ------------------------ */
  function docCoords(e: React.PointerEvent): { x: number; y: number } {
    const canvas = canvasRef.current!
    const rect = canvas.getBoundingClientRect()
    const out = doc && source ? computeOutputSize(doc, source.width, source.height) : { w: 1, h: 1 }
    const scale = rect.width / out.w
    return { x: (e.clientX - rect.left) / scale, y: (e.clientY - rect.top) / scale }
  }

  function hitLayer(x: number, y: number): Layer | null {
    if (!doc) return null
    for (let i = doc.layers.length - 1; i >= 0; i--) {
      const l = doc.layers[i]!
      if (!l.visible || l.locked) continue
      if (l.type === 'text' || l.type === 'terminal') {
        const w = l.type === 'text' ? (l.maxWidth ?? 320) : l.w
        const h = l.type === 'text' ? l.fontSize * 1.3 * Math.max(1, l.text.split('\n').length) + l.padding * 2 : l.lines.length * l.fontSize * 1.45 + l.fontSize * 4
        if (x >= l.x - 4 && x <= l.x + Math.max(40, w) + 4 && y >= l.y - 4 && y <= l.y + h + 4) return l
      } else {
        const x1 = Math.min(l.x, l.x + l.w)
        const x2 = Math.max(l.x, l.x + l.w)
        const y1 = Math.min(l.y, l.y + l.h)
        const y2 = Math.max(l.y, l.y + l.h)
        if (x >= x1 - 4 && x <= x2 + 4 && y >= y1 - 4 && y <= y2 + 4) return l
      }
    }
    return null
  }

  function onPointerDown(e: React.PointerEvent) {
    if (!doc || !source || !activeProject) return
    const p = docCoords(e)
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)

    if (tool === 'crop') {
      if (cropRect) {
        // Check handles: for simplicity, drag inside = move, outside = ignore
        if (p.x >= cropRect.x && p.x <= cropRect.x + cropRect.w && p.y >= cropRect.y && p.y <= cropRect.y + cropRect.h) {
          dragRef.current = { mode: 'crop-move', startX: p.x, startY: p.y }
        } else {
          dragRef.current = { mode: 'crop', startX: p.x, startY: p.y }
          setCropRect({ x: p.x, y: p.y, w: 1, h: 1 })
        }
      }
      return
    }

    if (tool === 'select') {
      const hit = hitLayer(p.x, p.y)
      selectLayer(hit?.id ?? null)
      if (hit) {
        dragRef.current = {
          mode: 'move',
          startX: p.x,
          startY: p.y,
          layerId: hit.id,
          orig: { ...hit },
          beforeSnapshot: structuredClone(activeProject),
          moved: false,
        }
      }
      return
    }

    // Creation tools: draw a rect (text/terminal place at click point)
    if (tool === 'text' || tool === 'terminal') {
      const id = uid('layer')
      const newLayer: Layer =
        tool === 'text'
          ? {
              id,
              type: 'text',
              visible: true,
              locked: false,
              opacity: 1,
              name: 'Text',
              x: p.x,
              y: p.y,
              text: 'Double-click to edit',
              fontSize: Math.max(14, Math.round((doc && source ? computeOutputSize(doc, source.width, source.height).w : 800) / 40)),
              fontFamily: 'ui-sans-serif, system-ui, sans-serif',
              color: '#1F2922',
              bold: true,
              italic: false,
              align: 'left',
              background: null,
              padding: 8,
              maxWidth: Math.round(computeOutputSize(doc, source.width, source.height).w * 0.7),
            }
          : {
              id,
              type: 'terminal',
              visible: true,
              locked: false,
              opacity: 1,
              name: 'Terminal',
              x: p.x,
              y: p.y,
              w: Math.round(computeOutputSize(doc, source.width, source.height).w * 0.5),
              lines: ['$ npm run dev', '', '✓ ready in 312 ms'],
              title: 'terminal — zsh',
              fontSize: 16,
              dark: true,
            }
      mutate((d) => {
        d.imageDoc!.layers.push(newLayer)
      })
      selectLayer(id)
      setInspectorTab('layers')
      activateTool('select')
      return
    }

    // Rect-drag creation tools
    dragRef.current = { mode: 'create', startX: p.x, startY: p.y }
  }

  function onPointerMove(e: React.PointerEvent) {
    const drag = dragRef.current
    if (!drag) return
    const p = docCoords(e)
    const dx = p.x - drag.startX
    const dy = p.y - drag.startY

    if (drag.mode === 'crop-move' && cropRect) {
      const out = doc && source ? computeOutputSize(doc, source.width, source.height) : null
      setCropRect((r) =>
        r
          ? {
              ...r,
              x: out ? clamp(r.x + dx, 0, Math.max(0, out.w - r.w)) : r.x + dx,
              y: out ? clamp(r.y + dy, 0, Math.max(0, out.h - r.h)) : r.y + dy,
            }
          : r,
      )
      dragRef.current = { ...drag, startX: p.x, startY: p.y }
      return
    }
    if (drag.mode === 'crop') {
      const ratio = ASPECT_PRESETS.find((a) => a.id === cropAspect)?.ratio ?? null
      const w = Math.abs(dx)
      const h = ratio ? w / ratio : Math.abs(dy)
      const nx = dx >= 0 ? drag.startX : drag.startX - w
      const ny = dy >= 0 ? drag.startY : drag.startY - h
      setCropRect({ x: nx, y: ny, w, h })
      return
    }
    if (drag.mode === 'move' && drag.layerId && drag.orig) {
      const orig = drag.orig as { x: number; y: number }
      drag.moved = true
      mutateSilently((d) => {
        const l = d.imageDoc!.layers.find((x) => x.id === drag.layerId)
        if (l && 'x' in l) {
          l.x = orig.x + dx
          l.y = orig.y + dy
        }
      })
    }
  }

  function onPointerUp(e: React.PointerEvent) {
    const drag = dragRef.current
    dragRef.current = null
    if (!drag || !doc || !source || !activeProject) return
    if (drag.mode === 'crop' || drag.mode === 'crop-move') return
    if (drag.mode === 'move') {
      if (drag.moved && drag.beforeSnapshot) {
        const end = docCoords(e)
        const dx = end.x - drag.startX
        const dy = end.y - drag.startY
        const orig = drag.orig as { x: number; y: number }
        commitSnapshot(drag.beforeSnapshot, (d) => {
          const l = d.imageDoc!.layers.find((x) => x.id === drag.layerId)
          if (l && 'x' in l) {
            l.x = orig.x + dx
            l.y = orig.y + dy
          }
        })
      }
      return
    }

    if (drag.mode === 'create') {
      const end = docCoords(e)
      const out = computeOutputSize(doc, source.width, source.height)
      const x = drag.startX
      const y = drag.startY
      // If the user just clicked (tiny drag), create a default-sized region
      const defW = out.w * 0.25
      const defH = out.h * 0.15
      const w = Math.abs(end.x - x) < 8 ? defW : Math.abs(end.x - x)
      const h = Math.abs(end.y - y) < 8 ? defH : Math.abs(end.y - y)
      const rx = Math.abs(end.x - x) < 8 ? x : Math.min(x, end.x)
      const ry = Math.abs(end.y - y) < 8 ? y : Math.min(y, end.y)
      if (w < 4 || h < 4) return
      const id = uid('layer')
      let newLayer: Layer
      if (tool === 'rect' || tool === 'ellipse' || tool === 'arrow') {
        const shapeLayer: ShapeLayer = {
          id,
          type: 'shape',
          shape: tool === 'rect' ? 'rect' : tool === 'ellipse' ? 'ellipse' : 'arrow',
          visible: true,
          locked: false,
          opacity: 1,
          name: tool === 'rect' ? 'Rectangle' : tool === 'ellipse' ? 'Ellipse' : 'Arrow',
          x: rx,
          y: ry,
          w,
          h,
          stroke: '#C96F4F',
          strokeWidth: Math.max(2, Math.round(out.w / 400)),
          fill: null,
        }
        newLayer = shapeLayer
      } else if (tool === 'blur-region' || tool === 'pixelate-region' || tool === 'cover-region') {
        const regionLayer: RegionEffectLayer = {
          id,
          type: 'region-effect',
          effect: tool === 'blur-region' ? 'blur' : tool === 'pixelate-region' ? 'pixelate' : 'cover',
          visible: true,
          locked: false,
          opacity: 1,
          name: tool === 'blur-region' ? 'Blur region' : tool === 'pixelate-region' ? 'Pixelate region' : 'Cover region',
          x: rx,
          y: ry,
          w,
          h,
          intensity: tool === 'blur-region' ? 12 : tool === 'pixelate-region' ? 14 : 1,
          color: '#1F2922',
          feather: 12,
        }
        newLayer = regionLayer
      } else {
        return
      }
      mutate((d) => {
        d.imageDoc!.layers.push(newLayer)
      })
      selectLayer(id)
      setInspectorTab('layers')
      activateTool('select')
    }
  }

  /* ------------------------------ Keyboard ------------------------------ */
  useEffect(() => {
    const hasSrc = !!source && !!baseAssetId
    const onKey = (e: KeyboardEvent) => {
      if (!activeProject || !doc || !hasSrc) return
      const target = e.target as HTMLElement
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) return
      if (document.querySelector('[role="dialog"], [role="listbox"]')) return
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 'e') {
        e.preventDefault()
        setExportOpen(true)
        return
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedLayerId) {
        e.preventDefault()
        mutate((d) => {
          d.imageDoc!.layers = d.imageDoc!.layers.filter((l) => l.id !== selectedLayerId)
        })
        selectLayer(null)
        return
      }
      if (mod || e.altKey) return
      const k = e.key.toLowerCase()
      if (k === 'b') {
        setShowOriginal((v) => !v)
      } else if (k === 'escape') {
        activateTool('select')
      } else {
        const keyMap: Record<string, ImageTool> = {
          v: 'select',
          t: 'text',
          r: 'rect',
          o: 'ellipse',
          a: 'arrow',
          u: 'blur-region',
          p: 'pixelate-region',
          c: 'cover-region',
          m: 'terminal',
          k: 'crop',
        }
        const mappedTool = keyMap[k]
        if (mappedTool) activateTool(mappedTool)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [activeProject, doc, source, baseAssetId, selectedLayerId, mutate, selectLayer, activateTool])

  /* -------------------------------- Render -------------------------------- */
  const hasSource = !!source && !!baseAssetId

  const TOOLS: { id: ImageTool; icon: typeof MousePointer2; label: string; key: string }[] = [
    { id: 'select', icon: MousePointer2, label: 'Select and move layers', key: 'V' },
    { id: 'text', icon: Type, label: 'Add text', key: 'T' },
    { id: 'rect', icon: Square, label: 'Add rectangle', key: 'R' },
    { id: 'ellipse', icon: Circle, label: 'Add ellipse', key: 'O' },
    { id: 'arrow', icon: ArrowUpRight, label: 'Add arrow', key: 'A' },
    { id: 'blur-region', icon: Droplets, label: 'Blur a region (sensitive info)', key: 'U' },
    { id: 'pixelate-region', icon: Grid3x3, label: 'Pixelate a region', key: 'P' },
    { id: 'cover-region', icon: PaintBucket, label: 'Cover a region with a solid color', key: 'C' },
    { id: 'terminal', icon: TerminalSquare, label: 'Add terminal-style overlay', key: 'M' },
    { id: 'crop', icon: Crop, label: 'Crop the image', key: 'K' },
  ]

  const getCurrentCanvasRaw = useCallback((): RawImageData | null => {
    const c = canvasRef.current
    if (!c || c.width === 0 || c.height === 0) return null
    if (doc && source && (doc.adjustments.sharpen > 0 || (doc.adjustments.denoise ?? 0) > 0 || doc.layers.length > 0)) {
      const out = computeOutputSize(doc, source.width, source.height)
      const scale = c.width / Math.max(1, out.w)
      const scratch = document.createElement('canvas')
      renderImageDoc(
        scratch,
        { ...doc, adjustments: { ...doc.adjustments, sharpen: 0, denoise: 0 }, layers: [] },
        source,
        { scale },
      )
      const sctx = scratch.getContext('2d')
      if (sctx) {
        const id = sctx.getImageData(0, 0, scratch.width, scratch.height)
        return { width: id.width, height: id.height, data: new Uint8ClampedArray(id.data) }
      }
    }
    const ctx = c.getContext('2d')
    if (!ctx) return null
    const id = ctx.getImageData(0, 0, c.width, c.height)
    return { width: id.width, height: id.height, data: new Uint8ClampedArray(id.data) }
  }, [doc, source])

  useEffect(() => {
    const ec = enhancedCanvasRef.current
    const orig = canvasRef.current
    if (!ec || !orig || !enhancedPreview) return
    ec.width = enhancedPreview.img.width
    ec.height = enhancedPreview.img.height
    ec.style.width = orig.style.width
    ec.style.height = orig.style.height
    const ctx = ec.getContext('2d')
    if (ctx) {
      ctx.putImageData(
        new ImageData(new Uint8ClampedArray(enhancedPreview.img.data), enhancedPreview.img.width, enhancedPreview.img.height),
        0,
        0,
      )
    }
  }, [enhancedPreview])

  const inspectorProps = {
    doc,
    selectedLayerId,
    onSelectLayer: selectLayer,
    hasSource,
    brandColors: activeProject?.brand.colors ?? ['#14281D', '#C7401A', '#FAF7F1'],
    tab: inspectorTab,
    onTabChange: setInspectorTab,
    sourceRawProvider: getCurrentCanvasRaw,
    enhancedPreviewActive: Boolean(enhancedPreview),
    onEnhancedPreview: (img: RawImageData, label: string) => setEnhancedPreview({ img, label }),
    onClearEnhancedPreview: () => setEnhancedPreview(null),
  }

  return (
    <div className="flex h-full min-w-0 flex-col">
      <div className="flex min-h-0 flex-1 min-w-0">
        {/* Desktop Tool rail (shown only when image is loaded) */}
        {hasSource ? (
          <div
            className={`${mobileToolsOpen ? 'flex' : 'hidden md:flex'} w-13 shrink-0 flex-col gap-1 border-r p-1.5`}
            style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}
            role="toolbar"
            aria-label="Image tools"
          >
            {TOOLS.map((t) => (
              <Tooltip key={t.id} label={`${t.label} (${t.key})`}>
                <button
                  className="flex h-9 w-9 items-center justify-center rounded-lg"
                  data-active={tool === t.id}
                  aria-pressed={tool === t.id}
                  aria-label={t.label}
                  onClick={() => activateTool(t.id)}
                  style={{
                    background: tool === t.id ? 'var(--accent-soft)' : 'transparent',
                    color: tool === t.id ? 'var(--accent-ink)' : 'var(--muted-foreground)',
                    border: tool === t.id ? '1px solid var(--accent-strong)' : '1px solid transparent',
                  }}
                >
                  <t.icon size={16} aria-hidden />
                </button>
              </Tooltip>
            ))}
            <div className="border-edge mt-1 border-t pt-1">
              {(
                [
                  ['Rotate 90°', 'Rotate 90 degrees', RotateCw, () => mutate((d) => { const t = d.imageDoc!.transform; t.rotate = (((t.rotate + 90) % 360) as 0 | 90 | 180 | 270) })],
                  ['Flip horizontal', 'Flip horizontally', FlipHorizontal, () => mutate((d) => void (d.imageDoc!.transform.flipH = !d.imageDoc!.transform.flipH))],
                  ['Flip vertical', 'Flip vertically', FlipVertical, () => mutate((d) => void (d.imageDoc!.transform.flipV = !d.imageDoc!.transform.flipV))],
                ] as const
              ).map(([tip, aria, Icon, onClick]) => (
                <Tooltip key={tip} label={tip}>
                  <button
 className="text-muted flex h-9 w-9 items-center justify-center rounded-lg"
 aria-label={aria}
 
 onClick={onClick}
 >
                    <Icon size={16} aria-hidden />
                  </button>
                </Tooltip>
              ))}
            </div>
          </div>
        ) : null}

        {/* Canvas column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Canvas toolbar (shown only when image loaded) */}
          {hasSource ? (
            <div
              className="surface-bar flex min-h-10 shrink-0 flex-wrap items-center gap-1 border-b px-2 py-1"
            >
              <Button variant="ghost" iconOnly aria-label="Undo" onClick={() => useProjectStore.getState().undo()}>
                <Undo2 size={15} aria-hidden />
              </Button>
              <Button variant="ghost" iconOnly aria-label="Redo" onClick={() => useProjectStore.getState().redo()}>
                <Redo2 size={15} aria-hidden />
              </Button>
              <div className="bg-edge mx-1 h-5 w-px" />
              <Button
                variant={showOriginal ? 'accent' : 'ghost'}
                small
                onClick={() => setShowOriginal((v) => !v)}
                aria-pressed={showOriginal}
                title="Before/after comparison (B)"
              >
                <SplitSquareHorizontal size={13} aria-hidden /> {showOriginal ? 'Before' : 'After'}
              </Button>
              {tool === 'crop' && cropRect && doc && source ? (
                <>
                  <Select
                    ariaLabel="Crop aspect ratio"
                    value={cropAspect}
                    onValueChange={(v) => {
                      setCropAspect(v)
                      const out = computeOutputSize(doc, source.width, source.height)
                      if (v === 'free') return
                      const ratio = ASPECT_PRESETS.find((p) => p.id === v)?.ratio
                      if (!ratio) return
                      const fitted = fitAspectRect(ratio, out.w * 0.84, out.h * 0.84)
                      setCropRect({ x: (out.w - fitted.w) / 2, y: (out.h - fitted.h) / 2, w: fitted.w, h: fitted.h })
                    }}
                    options={ASPECT_PRESETS.map((p) => ({ value: p.id, label: p.label }))}
                  />
                  <Button
                    variant="primary"
                    small
                    onClick={() => {
                      if (!cropRect || cropRect.w < 8 || cropRect.h < 8 || !source) {
                        toast('warning', 'The crop region is too small.')
                        return
                      }
                      const currentOut = computeOutputSize(doc, source.width, source.height)
                      const mapped = docRectToSourceCrop(doc, source.width, source.height, {
                        x: cropRect.x / currentOut.w,
                        y: cropRect.y / currentOut.h,
                        w: cropRect.w / currentOut.w,
                        h: cropRect.h / currentOut.h,
                      })
                      mutate((d) => {
                        d.imageDoc!.transform.crop = mapped
                      })
                      activateTool('select')
                    }}
                  >
                    Apply crop
                  </Button>
                  <Button variant="ghost" small onClick={() => activateTool('select')}>
                    Cancel
                  </Button>
                </>
              ) : null}
              <Button
                variant={mobileToolsOpen ? 'accent' : 'ghost'}
                small
                className="hidden sm:inline-flex md:hidden"
                onClick={() => setMobileToolsOpen((v) => !v)}
              >
                Tools
              </Button>
              <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1">
                <Button
                  variant="ghost"
                  iconOnly
                  aria-label="Zoom out"
                  onClick={() => {
                    setFitMode(false)
                    setZoom((z) => clamp(z / 1.25, 0.05, 8))
                  }}
                >
                  <ZoomOut size={15} aria-hidden />
                </Button>
                <span className="text-muted hidden w-12 text-center text-xs tabular-nums sm:inline-block">
                  {fitMode ? 'fit' : `${Math.round(zoom * 100)}%`}
                </span>
                <Button
                  variant="ghost"
                  iconOnly
                  aria-label="Zoom in"
                  onClick={() => {
                    setFitMode(false)
                    setZoom((z) => clamp(z * 1.25, 0.05, 8))
                  }}
                >
                  <ZoomIn size={15} aria-hidden />
                </Button>
                <Button variant="ghost" iconOnly aria-label="Fit to screen" onClick={() => setFitMode(true)}>
                  <Maximize size={15} aria-hidden />
                </Button>
                <Button variant="ghost" small aria-label="Reset image workspace" onClick={resetImageWorkspace}>
                  <RotateCcw size={13} aria-hidden /> Reset
                </Button>
                <Button variant="primary" small onClick={() => setExportOpen(true)}>
                  <Download size={13} aria-hidden /> Export
                </Button>
              </div>
            </div>
          ) : null}

          {/* Viewport */}
          <div
            ref={viewportRef}
            className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto p-4"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onDoubleClick={(e) => {
              if (!doc || !source) return
              const p = docCoords(e as unknown as React.PointerEvent)
              const hit = hitLayer(p.x, p.y)
              if (hit?.type === 'text') {
                selectLayer(hit.id)
                setInspectorTab('layers')
                setTextEditModal({ id: hit.id, text: hit.text })
              }
            }}
            onDragOver={(e) => {
              if (e.dataTransfer?.types?.includes('Files')) e.preventDefault()
            }}
            onDrop={async (e) => {
              const files = Array.from(e.dataTransfer?.files ?? [])
              if (files.length === 0) return
              e.preventDefault()
              await importAndSetBase(files)
            }}
            style={{
              background: 'var(--canvas-void)',
              cursor: !hasSource ? 'default' : tool === 'select' ? 'default' : 'crosshair',
            }}
          >
            {!hasSource ? (
              <div className="panel empty-card shadow-sm sm:p-8">
                {loadingSource ? (
                  <p className="text-sm font-medium">Loading image…</p>
                ) : baseAssetId ? (
                  <>
                    <AlertTriangle size={24} aria-hidden style={{ color: 'var(--accent-ink)' }} />
                    <p className="text-sm font-medium">The base image is missing from local storage</p>
                    <p className="text-muted text-xs">It may have been deleted. Import a new image to continue.</p>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <ImportButton onImport={importAndSetBase} />
                      <Button variant="outline" onClick={() => void handleTrySample()}>
                        <Sparkles size={14} aria-hidden /> Try Sample
                      </Button>
                    </div>
                  </>
                ) : (
                  <>
                    <span className="empty-icon">
                      <Upload size={22} aria-hidden />
                    </span>
                    <p className="text-heading text-lg font-semibold">
                      Create something with your <span className="text-accent-strong font-serif-italic">image</span>
                    </p>
                    <p className="text-muted text-xs">
                      Drag and drop a file here, or choose an image — PNG, JPEG or WebP up to 40 MP.
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <ImportButton onImport={importAndSetBase} />
                      <Button variant="outline" onClick={() => void handleTrySample()}>
                        <Sparkles size={14} aria-hidden /> Try Sample
                      </Button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className="checkerboard relative inline-block rounded-sm shadow-lg">
                <canvas
                  ref={canvasRef}
                  className="block max-w-none"
                  aria-label="Image preview"
                  role="img"
                />
                {enhancedPreview ? (
                  <>
                    <canvas
                      ref={enhancedCanvasRef}
                      aria-label="Enhanced split preview"
                      className="pointer-events-none absolute inset-0 block max-w-none"
                      style={{ clipPath: `inset(0 0 0 ${splitPct}%)` }}
                    />
                    <div
                      className="pointer-events-none absolute inset-y-0 w-0.5 bg-[#D94A21]"
                      style={{ left: `${splitPct}%` }}
                    />
                    <div className="glass-dock border-edge absolute bottom-2 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full border px-3 py-1 text-[11px]">
                      <span>Before / After ({enhancedPreview.label})</span>
                      <input
                        type="range"
                        aria-label="Enhance Before/After split"
                        min={0}
                        max={100}
                        value={splitPct}
                        onChange={(e) => setSplitPct(Number(e.target.value))}
                        className="w-24 accent-[#D94A21]"
                      />
                    </div>
                  </>
                ) : null}
                {tool === 'crop' && cropRect && doc && source ? (
                  <CropOverlay cropRect={cropRect} outW={computeOutputSize(doc, source.width, source.height).w} canvasRef={canvasRef} />
                ) : null}
              </div>
            )}
          </div>

          {/* Desktop status bar */}
          {hasSource && doc && source ? (
            <div
              className="hidden min-h-7 shrink-0 flex-wrap items-center gap-x-4 gap-y-0.5 border-t px-3 py-1 text-xs tabular-nums lg:flex"
              style={{ borderColor: 'var(--border)', background: 'var(--surface)', color: 'var(--muted-foreground)' }}
            >
              <span>
                Source {source.width}×{source.height}
              </span>
              <span>
                Output {computeOutputSize(doc, source.width, source.height).w}×{computeOutputSize(doc, source.width, source.height).h}
              </span>
              <span>
                {doc.layers.length} layer{doc.layers.length === 1 ? '' : 's'}
              </span>
              <span className="ml-auto">B: before/after · Ctrl+Z: undo · Ctrl+E: export</span>
            </div>
          ) : null}

          {/* Mobile Lightroom-style bottom tool dock (<lg, shown when image loaded) */}
          {hasSource ? (
            <div className="border-edge glass-dock flex shrink-0 items-center justify-around gap-1 border-t px-2 py-1.5 lg:hidden">
              {(
                [
                  ['Adjust', SlidersHorizontal, false, () => { setInspectorTab('adjust'); setMobileInspectorOpen(true) }],
                  ['Rotate', RotateCw, false, () => mutate((d) => { const t = d.imageDoc!.transform; t.rotate = (((t.rotate + 90) % 360) as 0 | 90 | 180 | 270) })],
                  ['Flip', FlipHorizontal, false, () => mutate((d) => void (d.imageDoc!.transform.flipH = !d.imageDoc!.transform.flipH))],
                  ['Crop', Crop, tool === 'crop', () => activateTool(tool === 'crop' ? 'select' : 'crop')],
                  ['Layers', LayersIcon, false, () => { setInspectorTab('layers'); setMobileInspectorOpen(true) }],
                ] as const
              ).map(([label, Icon, active, onClick]) => (
                <Button key={label} variant={active ? 'primary' : 'ghost'} small className="min-h-11 flex-1" onClick={onClick}>
                  <Icon size={14} aria-hidden /> {label}
                </Button>
              ))}
            </div>
          ) : null}
        </div>

        {/* Desktop Inspector (lg+, hidden on zero-state) */}
        {hasSource ? (
          <ImageInspector {...inspectorProps} onExport={() => setExportOpen(true)} className="hidden lg:flex" />
        ) : null}
      </div>

      {/* Mobile Bottom Sheet Inspector (<lg) */}
      {hasSource ? (
        <MobileBottomSheet open={mobileInspectorOpen} onOpenChange={setMobileInspectorOpen} title="Image Adjustments & Layers">
          <ImageInspector
            {...inspectorProps}
            onExport={() => {
              setMobileInspectorOpen(false)
              setExportOpen(true)
            }}
            className="!w-full !border-0"
          />
        </MobileBottomSheet>
      ) : null}

      {/* Quick inline text editor (double-click canvas text) */}
      {textEditModal ? (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v) setTextEditModal(null)
          }}
          title="Edit text layer"
          footer={
            <>
              <Button variant="ghost" onClick={() => setTextEditModal(null)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  mutate((d) => {
                    const layer = d.imageDoc?.layers.find((x) => x.id === textEditModal.id)
                    if (layer?.type === 'text') layer.text = textEditModal.text
                  })
                  setTextEditModal(null)
                }}
              >
                Apply
              </Button>
            </>
          }
        >
          <textarea
            className="input min-h-[96px] w-full"
            value={textEditModal.text}
            onChange={(e) => setTextEditModal((m) => (m ? { ...m, text: e.target.value } : null))}
            autoFocus
            aria-label="Text layer content"
          />
        </Dialog>
      ) : null}

      {/* Export dialog */}
      {hasSource && doc && source && activeProject ? (
        <ImageExportDialog open={exportOpen} onOpenChange={setExportOpen} doc={doc} source={source} projectName={activeProject.name} />
      ) : null}
    </div>
  )
}

function ImportButton({ onImport }: { onImport: (files: File[]) => Promise<unknown> }) {
  const inputRef = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
        className="hidden"
        aria-hidden
        onChange={async (e) => {
          const files = Array.from(e.target.files ?? [])
          e.target.value = ''
          if (files.length > 0) await onImport(files)
        }}
      />
      <Button variant="primary" small onClick={() => inputRef.current?.click()}>
        <Upload size={13} aria-hidden /> Choose image
      </Button>
    </>
  )
}

function CropOverlay({
  cropRect,
  outW,
  canvasRef,
}: {
  cropRect: { x: number; y: number; w: number; h: number }
  outW: number
  canvasRef: React.RefObject<HTMLCanvasElement | null>
}) {
  const [scale, setScale] = useState(1)
  const [offset, setOffset] = useState({ left: 0, top: 0 })
  useEffect(() => {
    const measure = () => {
      const canvas = canvasRef.current
      if (!canvas || outW <= 0) return
      const rect = canvas.getBoundingClientRect()
      setScale(rect.width / outW)
      setOffset({ left: canvas.offsetLeft, top: canvas.offsetTop })
    }
    measure()
    const observer = new ResizeObserver(measure)
    if (canvasRef.current) observer.observe(canvasRef.current)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [canvasRef, outW])
  const style: React.CSSProperties = {
    position: 'absolute',
    left: offset.left + cropRect.x * scale,
    top: offset.top + cropRect.y * scale,
    width: cropRect.w * scale,
    height: cropRect.h * scale,
    border: '2px solid var(--accent)',
    boxShadow: '0 0 0 9999px rgba(0,0,0,0.45)',
    pointerEvents: 'none',
  }
  return <div style={style} aria-hidden />
}

function neutralAdjustments() {
  return {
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
}
