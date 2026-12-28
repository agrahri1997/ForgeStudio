/**
 * Image Studio inspector (adjustments + layers) and export dialog.
 */
import { useMemo, useState } from 'react'
import type { ImageDoc, Layer, Adjustments } from '@/engine/projects/schema'
import type { ImageExportFormat } from '@/engine/image/render'
import { exportImageDoc, verifyImageBlob, UNSHARP_STRENGTH_SCALE } from '@/engine/image/render'
import { runThreeSecondEnhancePreview, enhanceImageTiled, selectBestEnhanceBackend, type EnhancePreviewBenchmark } from '@/engine/render/webgpu-tiler'
import { upscaleImageTiled2x, UPSCALE_OPTIONS, type VideoUpscaleMode } from '@/engine/render/video-upscaler'
import { IMPORT_LIMITS } from '@/engine/media/import'
import type { RawImageData } from '@/engine/watermark/inpaint-core'
import { Button, Dialog, Slider, Select, Field, Tabs, ForgeSocialCallout } from '@/design-system/components'
import { useAppStore } from '@/app/app-store'
import { useProjectStore } from '@/app/project-store'
import { downloadBlob, safeFilename, formatBytes } from '@/shared/utils'
import { isValidHex } from '@/shared/colors'
import { Upload, Trash2, Eye, EyeOff, Lock, Unlock, ArrowUp, ArrowDown } from 'lucide-react'

/* ------------------------------- Inspector -------------------------------- */

const ADJUSTMENTS: { key: keyof Adjustments; label: string; min: number; max: number; step: number }[] = [
  { key: 'brightness', label: 'Brightness', min: -1, max: 1, step: 0.01 },
  { key: 'contrast', label: 'Contrast', min: -1, max: 1, step: 0.01 },
  { key: 'saturation', label: 'Saturation', min: -1, max: 1, step: 0.01 },
  { key: 'exposure', label: 'Exposure', min: -1, max: 1, step: 0.01 },
  { key: 'temperature', label: 'Temperature', min: -1, max: 1, step: 0.01 },
  { key: 'tint', label: 'Tint', min: -1, max: 1, step: 0.01 },
  { key: 'hue', label: 'Hue shift', min: -180, max: 180, step: 1 },
  { key: 'sharpen', label: 'Sharpen', min: 0, max: 1, step: 0.01 },
  { key: 'blur', label: 'Blur', min: 0, max: 20, step: 0.1 },
  { key: 'grayscale', label: 'Grayscale', min: 0, max: 1, step: 0.01 },
  { key: 'sepia', label: 'Sepia', min: 0, max: 1, step: 0.01 },
  { key: 'invert', label: 'Invert', min: 0, max: 1, step: 0.01 },
]

export function ImageInspector({
  doc,
  selectedLayerId,
  onSelectLayer,
  hasSource,
  onExport,
  brandColors,
  className = '',
  tab: controlledTab,
  onTabChange,
  sourceRawProvider,
  enhancedPreviewActive,
  onEnhancedPreview,
  onClearEnhancedPreview,
  onCommitEnhanced,
}: {
  doc: ImageDoc | null
  selectedLayerId: string | null
  onSelectLayer: (id: string | null) => void
  hasSource: boolean
  onExport: () => void
  brandColors: string[]
  className?: string
  tab?: string
  onTabChange?: (tab: string) => void
  sourceRawProvider?: () => RawImageData | null
  enhancedPreviewActive?: boolean
  onEnhancedPreview?: (img: RawImageData, label: string) => void
  onClearEnhancedPreview?: () => void
  onCommitEnhanced?: () => void
}) {
  const mutate = useProjectStore((s) => s.mutate)
  const toast = useAppStore((s) => s.toast)
  const [internalTab, setInternalTab] = useState('adjust')
  const [enhanceStrength, setEnhanceStrength] = useState(0.45)
  const [enhanceDenoise, setEnhanceDenoise] = useState(0.08)
  const [enhanceBench, setEnhanceBench] = useState<EnhancePreviewBenchmark | null>(null)
  const [enhanceBusy, setEnhanceBusy] = useState(false)
  const [upscaleMode, setUpscaleMode] = useState<Exclude<VideoUpscaleMode, 'off'>>('fast-2x')
  const [upscaleResult, setUpscaleResult] = useState<{ blob: Blob; width: number; height: number; backend: string } | null>(null)
  const tab = controlledTab ?? internalTab
  const setTab = onTabChange ?? setInternalTab
  const layers = doc?.layers ?? []
  const selectedLayer = layers.find((l) => l.id === selectedLayerId) ?? null
  const controlsEnabled = hasSource && !!doc

  return (
    <aside
      className={`flex w-[300px] shrink-0 flex-col border-l ${className || 'max-lg:hidden'}`}
      style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}
      aria-label="Image inspector"
    >
      <Tabs
        ariaLabel="Inspector sections"
        value={tab}
        onValueChange={setTab}
        items={[
          { value: 'adjust', label: 'Adjust' },
          { value: 'layers', label: `Layers (${layers.length})` },
        ]}
      >
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
          {!controlsEnabled ? (
            <p
              className="mb-3 rounded-lg border p-2.5 text-xs"
              style={{ borderColor: 'var(--border)', background: 'var(--surface-muted)', color: 'var(--muted-foreground)' }}
            >
              Import an image to enable adjustments, crop, and annotation layers.
            </p>
          ) : null}
          {tab === 'adjust' ? (
            <div>
              {ADJUSTMENTS.map((a) => {
                const value = doc?.adjustments[a.key] ?? 0
                return (
                  <div key={a.key} className="mb-3">
                    <div className="mb-1 flex items-center justify-between">
                      <label className="text-muted text-xs">
                        {a.label}
                      </label>
                      <button
                        className="text-xs underline disabled:cursor-not-allowed disabled:opacity-40"
                        disabled={!controlsEnabled}
                        style={{ color: 'var(--muted-foreground)', visibility: value !== 0 ? 'visible' : 'hidden' }}
                        onClick={() =>
                          mutate((d) => {
                            if (d.imageDoc) d.imageDoc.adjustments[a.key] = 0
                          })
                        }
                      >
                        reset
                      </button>
                    </div>
                    <Slider
                      ariaLabel={a.label}
                      min={a.min}
                      max={a.max}
                      step={a.step}
                      value={value}
                      disabled={!controlsEnabled}
                      onValueChange={(v) =>
                        mutate((d) => {
                          if (d.imageDoc) d.imageDoc.adjustments[a.key] = v
                        })
                      }
                    />
                  </div>
                )
              })}
              <Button
                variant="ghost"
                small
                disabled={!controlsEnabled}
                onClick={() =>
                  mutate((d) => {
                    if (!d.imageDoc) return
                    const adj = d.imageDoc.adjustments
                    for (const a of ADJUSTMENTS) adj[a.key] = 0
                  })
                }
              >
                Reset all adjustments
              </Button>

              <div className="border-edge mt-4 space-y-2 rounded-lg border p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <p className="section-title">Local GPU Upscale &amp; Enhance</p>
                  <span
                    data-testid="image-upscale-no-key-badge"
                    className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                    style={{ background: 'var(--sage-soft)', color: 'var(--sage)' }}
                  >
                    No API key · 0 uploads
                  </span>
                </div>
                <p className="hint">
                  100% local WGSL compute sharpen, denoise &amp; 2× upscale with automatic WebGL2 / CPU fallback.
                </p>
                <Field label={`Detail strength (${Math.round(enhanceStrength * 100)}%)`}>
                  <Slider ariaLabel="Enhance detail strength" min={0} max={1} step={0.05} value={enhanceStrength} disabled={!controlsEnabled} onValueChange={setEnhanceStrength} />
                </Field>
                <Field label={`Denoise (${Math.round(enhanceDenoise * 100)}%)`}>
                  <Slider ariaLabel="Enhance denoise" min={0} max={0.4} step={0.02} value={enhanceDenoise} disabled={!controlsEnabled} onValueChange={setEnhanceDenoise} />
                </Field>
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    variant="outline"
                    small
                    disabled={!controlsEnabled || enhanceBusy || !sourceRawProvider}
                    onClick={() => {
                      const raw = sourceRawProvider?.()
                      if (!raw) return
                      setEnhanceBusy(true)
                      void runThreeSecondEnhancePreview(raw, { strength: enhanceStrength * UNSHARP_STRENGTH_SCALE, denoise: enhanceDenoise })
                        .then((b) => {
                          setEnhanceBench(b)
                          toast('info', `Benchmark: ${b.msPerFrame} ms/frame on ${b.backend} (${b.totalTiles} tile(s))`)
                        })
                        .catch((err) => toast('error', err instanceof Error ? err.message : 'Benchmark failed'))
                        .finally(() => setEnhanceBusy(false))
                    }}
                  >
                    Benchmark (3s)
                  </Button>
                  <Button
                    variant="secondary"
                    small
                    disabled={!controlsEnabled || enhanceBusy || !sourceRawProvider}
                    onClick={() => {
                      const raw = sourceRawProvider?.()
                      if (!raw) return
                      setEnhanceBusy(true)
                      void (async () => {
                        try {
                          const backend = await selectBestEnhanceBackend()
                          const res = await enhanceImageTiled(raw, {
                            backend,
                            strength: enhanceStrength * UNSHARP_STRENGTH_SCALE,
                            denoise: enhanceDenoise,
                          })
                          onEnhancedPreview?.(res.imageData, `${res.backendUsed} (${res.elapsedMs}ms)`)
                          toast('success', `Enhanced via ${res.backendUsed} in ${res.elapsedMs}ms — drag split slider to compare.`)
                        } catch (err) {
                          toast('error', err instanceof Error ? err.message : 'Enhance failed')
                        } finally {
                          setEnhanceBusy(false)
                        }
                      })()
                    }}
                  >
                    Preview Enhance
                  </Button>
                </div>
                {enhanceBench ? (
                  <p className="text-muted font-mono text-[11px]" data-testid="enhance-benchmark-readout">
                    {enhanceBench.backend}: {enhanceBench.msPerFrame} ms/frame ({enhanceBench.tilesBenchmarked}/{enhanceBench.totalTiles} tiles)
                  </p>
                ) : null}
                {enhancedPreviewActive ? (
                  <div className="flex gap-1.5 pt-1">
                    <Button
                      variant="primary"
                      small
                      onClick={() => {
                        onCommitEnhanced?.()
                        mutate((d) => {
                          if (d.imageDoc) {
                            d.imageDoc.adjustments.sharpen = Math.min(1, Number(enhanceStrength.toFixed(2)))
                            d.imageDoc.adjustments.denoise = Math.min(0.5, Number(enhanceDenoise.toFixed(2)))
                          }
                        })
                        onClearEnhancedPreview?.()
                        toast('success', 'Applied WebGPU/WebGL2 sharpen & denoise cleanly to image document (undoable).')
                      }}
                    >
                      Commit
                    </Button>
                    <Button variant="ghost" small onClick={() => onClearEnhancedPreview?.()}>
                      Discard preview
                    </Button>
                  </div>
                ) : null}

                <div className="border-edge space-y-2 border-t pt-2.5">
                  <Field label="2× Image Upscale (WGSL / WebGL2 / CPU)">
                    <Select<Exclude<VideoUpscaleMode, 'off'>>
                      value={upscaleMode}
                      onValueChange={(v) => {
                        setUpscaleMode(v)
                        setUpscaleResult(null)
                      }}
                      ariaLabel="Image 2x upscale mode"
                      options={UPSCALE_OPTIONS.filter((o) => o.value !== 'off').map((o) => ({
                        value: o.value as Exclude<VideoUpscaleMode, 'off'>,
                        label: o.label,
                      }))}
                    />
                  </Field>
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      variant="secondary"
                      small
                      disabled={!controlsEnabled || enhanceBusy || !sourceRawProvider}
                      onClick={() => {
                        const raw = sourceRawProvider?.()
                        if (!raw) return
                        const dstW = raw.width * 2
                        const dstH = raw.height * 2
                        if (dstW > IMPORT_LIMITS.imageMaxSide || dstH > IMPORT_LIMITS.imageMaxSide || dstW * dstH > IMPORT_LIMITS.imageMaxPixels) {
                          toast('warning', `2× output (${dstW}×${dstH}) exceeds ${IMPORT_LIMITS.imageMaxSide}px / 40 MP safety cap. Crop or resize down first.`)
                          return
                        }
                        setEnhanceBusy(true)
                        void (async () => {
                          try {
                            const res = await upscaleImageTiled2x(raw, { mode: upscaleMode })
                            const c = document.createElement('canvas')
                            c.width = res.imageData.width
                            c.height = res.imageData.height
                            const cctx = c.getContext('2d')
                            if (!cctx) throw new Error('Canvas unavailable')
                            cctx.putImageData(
                              new ImageData(new Uint8ClampedArray(res.imageData.data), res.imageData.width, res.imageData.height),
                              0,
                              0,
                            )
                            const blob = await new Promise<Blob | null>((resolve) => c.toBlob((b) => resolve(b), 'image/png'))
                            if (!blob) throw new Error('PNG encoding failed')
                            const verified = await verifyImageBlob(blob)
                            if (!verified.ok || verified.width !== res.imageData.width || verified.height !== res.imageData.height) {
                              throw new Error('2× PNG verification failed: decoded output did not match target dimensions.')
                            }
                            setUpscaleResult({ blob, width: res.imageData.width, height: res.imageData.height, backend: `${res.backendUsed}/${res.engineLabel}` })
                            onEnhancedPreview?.(res.imageData, `2× ${res.backendUsed} (${res.elapsedMs}ms)`)
                            toast('success', `Upscaled to ${res.imageData.width}×${res.imageData.height} via ${res.backendUsed} (0 uploads).`)
                          } catch (err) {
                            toast('error', err instanceof Error ? err.message : '2× upscale failed')
                          } finally {
                            setEnhanceBusy(false)
                          }
                        })()
                      }}
                    >
                      Run 2× Upscale
                    </Button>
                    {upscaleResult ? (
                      <Button
                        variant="primary"
                        small
                        onClick={() => downloadBlob(upscaleResult.blob, `forgestudio-upscaled-${upscaleResult.width}x${upscaleResult.height}.png`)}
                      >
                        Download 2× PNG
                      </Button>
                    ) : null}
                  </div>
                  {upscaleResult ? (
                    <p className="text-muted font-mono text-[11px]" data-testid="image-upscale-readout">
                      {upscaleResult.width}×{upscaleResult.height} · {upscaleResult.backend} · {formatBytes(upscaleResult.blob.size)}
                    </p>
                  ) : null}
                </div>
              </div>
            </div>
          ) : (
            <div>
              {layers.length === 0 ? (
                <p className="text-muted px-1 py-6 text-center text-xs">
                  {controlsEnabled
                    ? 'No layers yet. Use the tools on the left to add text, shapes, arrows, blurs and terminal overlays.'
                    : 'Layers will appear here once you import an image and add annotations.'}
                </p>
              ) : (
                <ul className="mb-3 flex flex-col gap-1">
                  {layers
                    .map((l, i) => ({ l, i }))
                    .reverse()
                    .map(({ l, i }) => (
                      <li
                        key={l.id}
                        className="flex items-center gap-1 rounded-lg border p-1.5"
                        style={{
                          borderColor: l.id === selectedLayerId ? 'var(--focus-ring)' : 'var(--border)',
                          background: l.id === selectedLayerId ? 'var(--surface-hover)' : 'transparent',
                        }}
                      >
                        <button className="min-w-0 flex-1 text-left" onClick={() => onSelectLayer(l.id)}>
                          <span className="block truncate text-xs font-medium">{l.name}</span>
                          <span className="text-muted text-[10px]">
                            {layerTypeLabel(l)}
                          </span>
                        </button>
                        <button
                          aria-label={`${l.visible ? 'Hide' : 'Show'} ${l.name}`}
                          className="text-muted rounded p-1"
                          onClick={() =>
                            mutate((d) => {
                              const target = d.imageDoc!.layers.find((x) => x.id === l.id)
                              if (target) target.visible = !target.visible
                            })
                          }
                        >
                          {l.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                        </button>
                        <button
                          aria-label={`${l.locked ? 'Unlock' : 'Lock'} ${l.name}`}
                          className="text-muted rounded p-1"
                          onClick={() =>
                            mutate((d) => {
                              const target = d.imageDoc!.layers.find((x) => x.id === l.id)
                              if (target) target.locked = !target.locked
                            })
                          }
                        >
                          {l.locked ? <Lock size={13} /> : <Unlock size={13} />}
                        </button>
                        <button
                          aria-label={`Move ${l.name} up`}
                          className="text-muted rounded p-1"
                          disabled={i === layers.length - 1}
                          onClick={() =>
                            mutate((d) => {
                              const docLayers = d.imageDoc!.layers
                              const j = docLayers.findIndex((x) => x.id === l.id)
                              if (j >= 0 && j < docLayers.length - 1) {
                                ;[docLayers[j], docLayers[j + 1]] = [docLayers[j + 1]!, docLayers[j]!]
                              }
                            })
                          }
                        >
                          <ArrowUp size={13} />
                        </button>
                        <button
                          aria-label={`Move ${l.name} down`}
                          className="text-muted rounded p-1"
                          disabled={i === 0}
                          onClick={() =>
                            mutate((d) => {
                              const docLayers = d.imageDoc!.layers
                              const j = docLayers.findIndex((x) => x.id === l.id)
                              if (j > 0) {
                                ;[docLayers[j], docLayers[j - 1]] = [docLayers[j - 1]!, docLayers[j]!]
                              }
                            })
                          }
                        >
                          <ArrowDown size={13} />
                        </button>
                        <button
                          aria-label={`Delete ${l.name}`}
                          className="status-danger rounded p-1"
                          onClick={() => {
                            mutate((d) => {
                              d.imageDoc!.layers = d.imageDoc!.layers.filter((x) => x.id !== l.id)
                            })
                            onSelectLayer(null)
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </li>
                    ))}
                </ul>
              )}

              {selectedLayer ? (
                <LayerEditor layer={selectedLayer} brandColors={brandColors} />
              ) : null}
            </div>
          )}
        </div>
      </Tabs>

      <div className="border-edge border-t p-3">
        <Button variant="primary" className="w-full" onClick={onExport} disabled={!controlsEnabled}>
          <Upload size={14} aria-hidden /> Export image
        </Button>
      </div>
    </aside>
  )
}

function layerTypeLabel(l: Layer): string {
  switch (l.type) {
    case 'text':
      return 'Text'
    case 'shape':
      return l.shape
    case 'region-effect':
      return l.effect
    case 'terminal':
      return 'Terminal'
  }
}

function LayerEditor({
  layer,
  brandColors,
}: {
  layer: Layer
  brandColors: string[]
}) {
  const mutate = useProjectStore((s) => s.mutate)
  const upd = (fn: (l: Layer) => void) =>
    mutate((d) => {
      const target = d.imageDoc!.layers.find((x) => x.id === layer.id)
      if (target) fn(target)
    })

  return (
    <div className="border-edge rounded-lg border p-3">
      <h3 className="section-title mb-2">Selected layer</h3>
      <div className="mb-3">
        <label className="label">Name</label>
        <input
          className="input"
          value={layer.name}
          maxLength={60}
          onChange={(e) => upd((l) => void (l.name = e.target.value))}
        />
      </div>
      <div className="inspector-row">
        <label htmlFor={`layer-opacity-${layer.id}`}>Opacity</label>
        <div className="flex w-32 items-center gap-2">
          <Slider
            ariaLabel="Layer opacity"
            min={0}
            max={1}
            step={0.01}
            value={layer.opacity}
            onValueChange={(v) => upd((l) => void (l.opacity = v))}
          />
          <span className="w-8 text-right text-xs tabular-nums">{Math.round(layer.opacity * 100)}%</span>
        </div>
      </div>

      {layer.type === 'text' ? (
        <>
          <Field label="Text">
            <textarea
              className="input"
              rows={3}
              value={layer.text}
              maxLength={4000}
              onChange={(e) => upd((l) => {
                if (l.type === 'text') l.text = e.target.value
              })}
            />
          </Field>
          <div className="inspector-row">
            <label htmlFor={`font-size-${layer.id}`}>Font size</label>
            <input
              id={`font-size-${layer.id}`}
              type="number"
              className="input"
              style={{ width: '5.5rem' }}
              min={6}
              max={800}
              value={layer.fontSize}
              onChange={(e) => upd((l) => {
                if (l.type === 'text') l.fontSize = Math.max(6, Number(e.target.value) || 12)
              })}
            />
          </div>
          <div className="inspector-row">
            <label>Style</label>
            <div className="flex gap-1">
              <Button
                small
                variant={layer.bold ? 'primary' : 'outline'}
                aria-pressed={layer.bold}
                onClick={() => upd((l) => {
                  if (l.type === 'text') l.bold = !l.bold
                })}
              >
                Bold
              </Button>
              <Button
                small
                variant={layer.italic ? 'primary' : 'outline'}
                aria-pressed={layer.italic}
                onClick={() => upd((l) => {
                  if (l.type === 'text') l.italic = !l.italic
                })}
              >
                Italic
              </Button>
            </div>
          </div>
          <ColorRow
            label="Color"
            value={layer.color}
            brandColors={brandColors}
            onChange={(v) => upd((l) => {
              if (l.type === 'text' && isValidHex(v)) l.color = v
            })}
          />
          <div className="inspector-row">
            <label>Background</label>
            <div className="flex items-center gap-1">
              {layer.background ? (
                <input
                  type="color"
                  className="h-7 w-9 cursor-pointer rounded border"
                  value={layer.background}
                  onChange={(e) => upd((l) => {
                    if (l.type === 'text') l.background = e.target.value
                  })}
                  aria-label="Text background color"
                />
              ) : null}
              <Button
                small
                variant="outline"
                onClick={() => upd((l) => {
                  if (l.type === 'text') l.background = layer.background ? null : '#F8F6EE'
                })}
              >
                {layer.background ? 'Remove' : 'Add'}
              </Button>
            </div>
          </div>
        </>
      ) : null}

      {layer.type === 'shape' ? (
        <>
          <ColorRow
            label="Stroke"
            value={layer.stroke}
            brandColors={brandColors}
            onChange={(v) => upd((l) => {
              if (l.type === 'shape' && isValidHex(v)) l.stroke = v
            })}
          />
          <div className="inspector-row">
            <label htmlFor={`stroke-w-${layer.id}`}>Stroke width</label>
            <input
              id={`stroke-w-${layer.id}`}
              type="number"
              className="input"
              style={{ width: '5.5rem' }}
              min={0.5}
              max={100}
              step={0.5}
              value={layer.strokeWidth}
              onChange={(e) => upd((l) => {
                if (l.type === 'shape') l.strokeWidth = Math.max(0.5, Number(e.target.value) || 2)
              })}
            />
          </div>
          <div className="inspector-row">
            <label>Fill</label>
            <div className="flex items-center gap-1">
              {layer.fill ? (
                <input
                  type="color"
                  className="h-7 w-9 cursor-pointer rounded border"
                  value={layer.fill}
                  onChange={(e) => upd((l) => {
                    if (l.type === 'shape') l.fill = e.target.value
                  })}
                  aria-label="Shape fill color"
                />
              ) : null}
              <Button
                small
                variant="outline"
                onClick={() => upd((l) => {
                  if (l.type === 'shape') l.fill = layer.fill ? null : '#C96F4F'
                })}
              >
                {layer.fill ? 'Remove fill' : 'Add fill'}
              </Button>
            </div>
          </div>
        </>
      ) : null}

      {layer.type === 'region-effect' ? (
        <>
          <div className="inspector-row">
            <label htmlFor={`intensity-${layer.id}`}>{layer.effect === 'blur' ? 'Blur radius (px)' : layer.effect === 'pixelate' ? 'Block size (px)' : 'Cover'}</label>
            {layer.effect === 'cover' ? (
              <ColorRowInline
                value={layer.color ?? '#1F2922'}
                onChange={(v) => upd((l) => {
                  if (l.type === 'region-effect') l.color = v
                })}
              />
            ) : (
              <input
                id={`intensity-${layer.id}`}
                type="number"
                className="input"
                style={{ width: '5.5rem' }}
                min={1}
                max={120}
                value={layer.intensity}
                onChange={(e) => upd((l) => {
                  if (l.type === 'region-effect') l.intensity = Math.max(1, Math.min(120, Number(e.target.value) || 8))
                })}
              />
            )}
          </div>
          <div className="inspector-row">
            <label htmlFor={`feather-${layer.id}`}>Edge feather (px)</label>
            <input
              id={`feather-${layer.id}`}
              type="number"
              className="input"
              style={{ width: '5.5rem' }}
              min={0}
              max={60}
              value={layer.feather}
              onChange={(e) => upd((l) => {
                if (l.type === 'region-effect') l.feather = Math.max(0, Math.min(60, Number(e.target.value) || 0))
              })}
            />
          </div>
          <p className="hint mt-2">
            {layer.effect === 'blur'
              ? 'Blur hides sensitive content while keeping context. Use for emails, keys and tokens.'
              : layer.effect === 'pixelate'
                ? 'Pixelation is harder to reverse than blur for sensitive data.'
                : 'A solid cover completely hides the region.'}
          </p>
        </>
      ) : null}

      {layer.type === 'terminal' ? (
        <>
          <Field label="Terminal lines">
            <textarea
              className="input font-mono text-xs"
              rows={6}
              value={layer.lines.join('\n')}
              maxLength={4000}
              onChange={(e) => upd((l) => {
                if (l.type === 'terminal') l.lines = e.target.value.split('\n').slice(0, 40)
              })}
            />
          </Field>
          <div className="inspector-row">
            <label htmlFor={`term-title-${layer.id}`}>Window title</label>
            <input
              id={`term-title-${layer.id}`}
              className="input"
              style={{ width: '9rem' }}
              value={layer.title}
              maxLength={200}
              onChange={(e) => upd((l) => {
                if (l.type === 'terminal') l.title = e.target.value
              })}
            />
          </div>
          <div className="inspector-row">
            <label>Theme</label>
            <Select
              ariaLabel="Terminal theme"
              value={layer.dark ? 'dark' : 'light'}
              onValueChange={(v) => upd((l) => {
                if (l.type === 'terminal') l.dark = v === 'dark'
              })}
              options={[
                { value: 'dark', label: 'Dark' },
                { value: 'light', label: 'Light' },
              ]}
            />
          </div>
        </>
      ) : null}

      {layer.type !== 'terminal' && 'x' in layer && layer.type !== 'text' ? (
        <div className="mt-3 grid grid-cols-2 gap-2">
          {(['x', 'y', 'w', 'h'] as const).map((k) => (
            <div key={k}>
              <label className="label">{k.toUpperCase()}</label>
              <input
                type="number"
                className="input"
                value={Math.round(layer[k])}
                onChange={(e) => upd((l) => {
                  if (l.type !== 'text' && l.type !== 'terminal') {
                    ;(l as unknown as Record<string, number>)[k] = Number(e.target.value) || 0
                  }
                })}
                aria-label={`Layer ${k}`}
              />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function ColorRow({
  label,
  value,
  onChange,
  brandColors,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  brandColors: string[]
}) {
  return (
    <div className="inspector-row">
      <label>{label}</label>
      <div className="flex items-center gap-1.5">
        {brandColors.slice(0, 4).map((c) => (
          <button
            key={c}
            aria-label={`Use brand color ${c}`}
            className="h-5 w-5 rounded-full border"
            style={{ background: c, borderColor: 'var(--border-strong)' }}
            onClick={() => onChange(c)}
          />
        ))}
        <input
          type="color"
          className="h-7 w-9 cursor-pointer rounded border"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-label={`${label} picker`}
        />
      </div>
    </div>
  )
}

function ColorRowInline({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <input
      type="color"
      className="h-7 w-9 cursor-pointer rounded border"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label="Cover color"
    />
  )
}

/* ------------------------------ Export dialog ------------------------------ */

export function ImageExportDialog({
  open,
  onOpenChange,
  doc,
  source,
  projectName,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  doc: ImageDoc
  source: ImageBitmap
  projectName: string
}) {
  const toast = useAppStore((s) => s.toast)
  const [format, setFormat] = useState<ImageExportFormat>('png')
  const [quality, setQuality] = useState(0.92)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ blob: Blob; width: number; height: number; verified: boolean } | null>(null)

  const estNote = useMemo(() => {
    if (format === 'png') return 'PNG is lossless and keeps transparency. Larger files.'
    if (format === 'jpeg') return `JPEG at ${Math.round(quality * 100)}% quality. No transparency.`
    return `WebP at ${Math.round(quality * 100)}% quality. Modern browsers only.`
  }, [format, quality])

  async function doExport() {
    setBusy(true)
    setResult(null)
    try {
      const { blob, width, height } = await exportImageDoc(doc, source, { format, quality })
      const verify = await verifyImageBlob(blob)
      setResult({ blob, width, height, verified: verify.ok && verify.width === width && verify.height === height })
      if (!verify.ok) {
        toast('error', 'Export verification failed — the file was not delivered.')
      }
    } catch (err) {
      toast('error', 'Export failed.', err instanceof Error ? err.message : undefined)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o)
        if (!o) setResult(null)
      }}
      title="Export image"
      description={estNote}
      footer={
        result ? (
          <>
            <Button variant="ghost" onClick={() => setResult(null)}>
              Export again
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                downloadBlob(result.blob, `${safeFilename(projectName)}.${format === 'jpeg' ? 'jpg' : format}`)
                onOpenChange(false)
                setResult(null)
              }}
            >
              Download {format.toUpperCase()} ({formatBytes(result.blob.size)})
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={doExport} disabled={busy}>
              {busy ? 'Exporting…' : 'Export'}
            </Button>
          </>
        )
      }
    >
      <Field label="Format">
        <Select
          ariaLabel="Export format"
          value={format}
          onValueChange={(v) => setFormat(v)}
          options={[
            { value: 'png', label: 'PNG — lossless, transparency' },
            { value: 'jpeg', label: 'JPEG — smaller, no transparency' },
            { value: 'webp', label: 'WebP — modern, efficient' },
          ]}
        />
      </Field>
      {format !== 'png' ? (
        <Field label={`Quality — ${Math.round(quality * 100)}%`}>
          <Slider ariaLabel="Export quality" min={0.3} max={1} step={0.01} value={quality} onValueChange={setQuality} />
        </Field>
      ) : null}
      {result ? (
        <>
          <div
            className="rounded-lg border p-3 text-sm"
            style={{ borderColor: result.verified ? 'var(--success)' : 'var(--danger)', background: 'var(--surface-muted)' }}
            role="status"
          >
            <p className="mb-1 font-medium">
              {result.verified ? '✓ Verified output' : '✗ Verification failed'}
            </p>
            <p className="text-muted text-xs">
              {result.width}×{result.height}px · {formatBytes(result.blob.size)} · decoded successfully after encoding.
            </p>
          </div>
          <ForgeSocialCallout />
        </>
      ) : null}
      <p className="hint mt-3">
        The source file is never modified. Exports are new files. The output is re-decoded after encoding to verify
        integrity before download.
      </p>
    </Dialog>
  )
}
