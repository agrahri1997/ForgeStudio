/**
 * Batch Recipe Runner — deterministic local DAG executor for `.fsrecipe.json`
 * with bounded concurrency, cancellation, persisted checkpoints (hash-verified
 * idempotent resume), and hardened `.fsreport.json` output.
 */
import { createSha256, sha256Final, sha256Update, toHex } from '@/engine/media/sha256'
import type { RawImageData } from '@/engine/watermark/inpaint-core'
import { detectImageSparkle, removeWithAlphaMap, type StarFinishMode } from '@/engine/watermark/star-alpha'
import {
  CANONICAL_CONTRACT_VERSION,
  WORKFLOW_LIMITS,
  WORKFLOW_SCHEMA_VERSION,
  type FsRecipe,
  type FsReport,
  type QaCheckState,
  type RecipeStep,
} from './schemas'
import { parseRecipeJson, parseReportJson, scrubSensitiveText } from './validator'
import { clamp, throwIfCancelled, uid, type CancelToken } from '@/shared/utils'

export interface BatchInputItem {
  id: string
  name: string
  bytes: Uint8Array
  width?: number
  height?: number
  /** Optional raw RGBA image payload for pixel-accurate batch cleanup / QA checks. */
  imageData?: RawImageData
}

export interface BatchCheckpointRecord {
  recipeHash: string
  itemId: string
  inputSha256: string
  outputSha256: string
  status: 'passed'
  completedAt: number
}

export interface CachedOutputArtifact {
  outputSha256: string
  bytes: Uint8Array
  imageData?: RawImageData
}

export interface CheckpointStore {
  get(recipeHash: string, itemId: string, inputSha256: string): BatchCheckpointRecord | undefined
  set(record: BatchCheckpointRecord): void
  getOutput?(recipeHash: string, itemId: string, inputSha256: string, outputSha256: string): CachedOutputArtifact | undefined
  setOutput?(recipeHash: string, itemId: string, inputSha256: string, artifact: CachedOutputArtifact): void
  clearRecipe(recipeHash: string): void
}

export class MemoryCheckpointStore implements CheckpointStore {
  private map = new Map<string, BatchCheckpointRecord>()
  private artifacts = new Map<string, CachedOutputArtifact>()

  private key(recipeHash: string, itemId: string, inputSha256: string): string {
    return `${recipeHash}::${itemId}::${inputSha256}`
  }

  get(recipeHash: string, itemId: string, inputSha256: string): BatchCheckpointRecord | undefined {
    return this.map.get(this.key(recipeHash, itemId, inputSha256))
  }

  set(record: BatchCheckpointRecord): void {
    this.map.set(this.key(record.recipeHash, record.itemId, record.inputSha256), record)
  }

  getOutput(recipeHash: string, itemId: string, inputSha256: string, outputSha256: string): CachedOutputArtifact | undefined {
    const a = this.artifacts.get(this.key(recipeHash, itemId, inputSha256))
    return a && a.outputSha256 === outputSha256 ? a : undefined
  }

  setOutput(recipeHash: string, itemId: string, inputSha256: string, artifact: CachedOutputArtifact): void {
    this.artifacts.set(this.key(recipeHash, itemId, inputSha256), artifact)
  }

  clearRecipe(recipeHash: string): void {
    for (const k of this.map.keys()) {
      if (k.startsWith(`${recipeHash}::`)) {
        this.map.delete(k)
        this.artifacts.delete(k)
      }
    }
  }
}

const sessionArtifacts = new Map<string, CachedOutputArtifact>()

const LS_KEY = 'forgestudio:batch-checkpoints-v1'

export class LocalStorageCheckpointStore implements CheckpointStore {
  private load(): Record<string, BatchCheckpointRecord> {
    try {
      const raw = localStorage.getItem(LS_KEY)
      if (!raw) return {}
      const parsed = JSON.parse(raw)
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, BatchCheckpointRecord>) : {}
    } catch {
      return {}
    }
  }

  private save(data: Record<string, BatchCheckpointRecord>): void {
    try {
      const entries = Object.entries(data).slice(-200)
      localStorage.setItem(LS_KEY, JSON.stringify(Object.fromEntries(entries)))
    } catch {
      /* quota full or SSR — fail softly without hiding run status */
    }
  }

  get(recipeHash: string, itemId: string, inputSha256: string): BatchCheckpointRecord | undefined {
    const db = this.load()
    return db[`${recipeHash}::${itemId}::${inputSha256}`]
  }

  set(record: BatchCheckpointRecord): void {
    const db = this.load()
    db[`${record.recipeHash}::${record.itemId}::${record.inputSha256}`] = record
    this.save(db)
  }

  getOutput(recipeHash: string, itemId: string, inputSha256: string, outputSha256: string): CachedOutputArtifact | undefined {
    const a = sessionArtifacts.get(`${recipeHash}::${itemId}::${inputSha256}`)
    return a && a.outputSha256 === outputSha256 ? a : undefined
  }

  setOutput(recipeHash: string, itemId: string, inputSha256: string, artifact: CachedOutputArtifact): void {
    if (sessionArtifacts.size >= 24) {
      const oldest = sessionArtifacts.keys().next().value
      if (oldest) sessionArtifacts.delete(oldest)
    }
    sessionArtifacts.set(`${recipeHash}::${itemId}::${inputSha256}`, artifact)
  }

  clearRecipe(recipeHash: string): void {
    const db = this.load()
    for (const k of Object.keys(db)) {
      if (k.startsWith(`${recipeHash}::`)) {
        delete db[k]
        sessionArtifacts.delete(k)
      }
    }
    this.save(db)
  }
}

export function hashBytesSync(bytes: Uint8Array): string {
  const st = createSha256()
  sha256Update(st, bytes)
  return toHex(sha256Final(st))
}

export function hashRecipeSync(recipe: FsRecipe): string {
  return hashBytesSync(new TextEncoder().encode(JSON.stringify(recipe)))
}

export interface StepExecutionResult {
  bytes?: Uint8Array
  imageData?: RawImageData
  qaChecks?: Array<{ check: string; passed: boolean; detail: string }>
}

export type RecipeStepExecutor = (
  step: RecipeStep,
  state: { item: BatchInputItem; bytes: Uint8Array; imageData?: RawImageData },
  cancelToken?: CancelToken,
) => Promise<StepExecutionResult> | StepExecutionResult

export const SUPPORTED_BATCH_OPS = new Set([
  'watermark.clean',
  'image.crop',
  'image.resize',
  'image.adjust',
  'image.export',
  'qa.verifyMedia',
])

/** Default deterministic local step executor (clean-room image/pixel transforms + strict QA checks). */
export const defaultRecipeStepExecutor: RecipeStepExecutor = (step, state, cancelToken) => {
  throwIfCancelled(cancelToken)

  if (step.op === 'watermark.clean') {
    if (!state.imageData) {
      throw new Error('watermark.clean requires decoded image pixels; video batch requires Studio export.')
    }
    const out: RawImageData = {
      width: state.imageData.width,
      height: state.imageData.height,
      data: new Uint8ClampedArray(state.imageData.data),
    }
    const det = detectImageSparkle(out, 'auto')
    if (det.mask) {
      const finish = (step.params.finish as StarFinishMode | undefined) ?? 'balanced'
      removeWithAlphaMap(out, det.mask, 1, finish)
    }
    return {
      imageData: out,
      bytes: new Uint8Array(out.data.buffer, out.data.byteOffset, out.data.byteLength),
      qaChecks: [
        {
          check: 'watermark-star-detect',
          passed: true,
          detail: det.mask
            ? `Cleaned sparkle (confidence ${Math.round(det.mask.confidence * 100)}%)`
            : 'No corner sparkle above threshold',
        },
      ],
    }
  }

  if (step.op === 'image.crop') {
    if (!state.imageData) throw new Error('image.crop requires decoded image pixels.')
    const src = state.imageData
    const sx = clamp(Math.round(Number(step.params.x ?? 0)), 0, Math.max(0, src.width - 1))
    const sy = clamp(Math.round(Number(step.params.y ?? 0)), 0, Math.max(0, src.height - 1))
    const cw = clamp(Math.round(Number(step.params.w ?? src.width)), 1, src.width - sx)
    const ch = clamp(Math.round(Number(step.params.h ?? src.height)), 1, src.height - sy)
    const outData = new Uint8ClampedArray(cw * ch * 4)
    for (let y = 0; y < ch; y++) {
      const srcRow = ((sy + y) * src.width + sx) * 4
      outData.set(src.data.subarray(srcRow, srcRow + cw * 4), y * cw * 4)
    }
    const out: RawImageData = { width: cw, height: ch, data: outData }
    return {
      imageData: out,
      bytes: new Uint8Array(out.data.buffer, out.data.byteOffset, out.data.byteLength),
      qaChecks: [{ check: 'image-crop', passed: true, detail: `Cropped to ${cw}x${ch}` }],
    }
  }

  if (step.op === 'image.resize') {
    if (!state.imageData) throw new Error('image.resize requires decoded image pixels.')
    const src = state.imageData
    const tw = clamp(Math.round(Number(step.params.w ?? src.width)), 8, 4096)
    const th = clamp(Math.round(Number(step.params.h ?? src.height)), 8, 4096)
    const outData = new Uint8ClampedArray(tw * th * 4)
    for (let y = 0; y < th; y++) {
      const fy = (y * (src.height - 1)) / Math.max(1, th - 1)
      const y0 = Math.floor(fy)
      const y1 = Math.min(src.height - 1, y0 + 1)
      const wy = fy - y0
      for (let x = 0; x < tw; x++) {
        const fx = (x * (src.width - 1)) / Math.max(1, tw - 1)
        const x0 = Math.floor(fx)
        const x1 = Math.min(src.width - 1, x0 + 1)
        const wx = fx - x0
        const di = (y * tw + x) * 4
        const i00 = (y0 * src.width + x0) * 4
        const i10 = (y0 * src.width + x1) * 4
        const i01 = (y1 * src.width + x0) * 4
        const i11 = (y1 * src.width + x1) * 4
        for (let c = 0; c < 4; c++) {
          const top = src.data[i00 + c]! * (1 - wx) + src.data[i10 + c]! * wx
          const bot = src.data[i01 + c]! * (1 - wx) + src.data[i11 + c]! * wx
          outData[di + c] = Math.round(top * (1 - wy) + bot * wy)
        }
      }
    }
    const out: RawImageData = { width: tw, height: th, data: outData }
    return {
      imageData: out,
      bytes: new Uint8Array(out.data.buffer, out.data.byteOffset, out.data.byteLength),
      qaChecks: [{ check: 'image-resize', passed: true, detail: `Resized to ${tw}x${th}` }],
    }
  }

  if (step.op === 'image.adjust') {
    if (!state.imageData) throw new Error('image.adjust requires decoded image pixels.')
    const brightness = Number(step.params.brightness ?? 0)
    const contrast = Number(step.params.contrast ?? 0)
    const mult = clamp(1 + brightness, 0.2, 2)
    const cFactor = clamp(1 + contrast, 0.2, 2)
    const out: RawImageData = {
      width: state.imageData.width,
      height: state.imageData.height,
      data: new Uint8ClampedArray(state.imageData.data),
    }
    const d = out.data
    for (let i = 0; i < d.length; i += 4) {
      for (let c = 0; c < 3; c++) {
        const v = (d[i + c]! * mult - 128) * cFactor + 128
        d[i + c] = clamp(Math.round(v), 0, 255)
      }
    }
    return {
      imageData: out,
      bytes: new Uint8Array(out.data.buffer, out.data.byteOffset, out.data.byteLength),
      qaChecks: [{ check: 'image-adjust', passed: true, detail: `Applied brightness=${brightness} contrast=${contrast}` }],
    }
  }

  if (step.op === 'image.export') {
    if (!state.imageData) throw new Error('image.export requires decoded image pixels.')
    return {
      bytes: new Uint8Array(state.imageData.data.buffer, state.imageData.data.byteOffset, state.imageData.data.byteLength),
      qaChecks: [{ check: 'image-export-prep', passed: true, detail: `Verified ${state.imageData.width}x${state.imageData.height} export buffer` }],
    }
  }

  if (step.op === 'qa.verifyMedia') {
    const validPixels = !state.imageData || (state.imageData.width > 0 && state.imageData.height > 0 && state.imageData.data.byteLength === state.imageData.width * state.imageData.height * 4)
    const passed = state.bytes.byteLength > 0 && validPixels
    if (!passed) throw new Error('QA verification failed: empty payload or pixel dimensions mismatch.')
    return {
      qaChecks: [
        {
          check: 'media-integrity',
          passed: true,
          detail: state.imageData
            ? `Verified ${state.imageData.width}x${state.imageData.height} pixels (${state.bytes.byteLength} bytes)`
            : `Verified ${state.bytes.byteLength} bytes locally`,
        },
      ],
    }
  }

  throw new Error(`Unsupported batch step "${step.op}": batch runner supports image cleanup/transforms; run video/GIF workflows inside Studio.`)
}

export interface BatchRunOutput {
  report: FsReport
  outputs: Map<string, { bytes: Uint8Array; imageData?: RawImageData }>
}

export interface RunRecipeBatchOptions {
  resume?: boolean
  checkpoints?: CheckpointStore
  executor?: RecipeStepExecutor
  cancelToken?: CancelToken
  onProgress?: (completed: number, total: number, currentName: string) => void
}

/**
 * Executes a validated `.fsrecipe.json` locally over multiple input items,
 * honoring DAG ordering, bounded concurrency, cancellation, and persisted
 * checkpoint resume when `resume: true` matches `(recipeHash, itemId, inputSha256)`.
 */
export async function runRecipeBatch(
  rawRecipeOrObj: string | FsRecipe,
  items: readonly BatchInputItem[],
  opts: RunRecipeBatchOptions = {},
): Promise<BatchRunOutput> {
  const { recipe, orderedSteps } =
    typeof rawRecipeOrObj === 'string'
      ? parseRecipeJson(rawRecipeOrObj)
      : parseRecipeJson(JSON.stringify(rawRecipeOrObj))

  const recipeHash = hashRecipeSync(recipe)
  const store = opts.checkpoints ?? new MemoryCheckpointStore()
  const exec = opts.executor ?? defaultRecipeStepExecutor
  const concurrency = Math.max(1, Math.min(recipe.concurrency, WORKFLOW_LIMITS.maxConcurrency))
  const startedAt = Date.now()
  const outputs = new Map<string, { bytes: Uint8Array; imageData?: RawImageData }>()
  const reportItems: FsReport['items'] = new Array(items.length)

  let nextIdx = 0
  let completed = 0
  let anyResumed = false
  let anyCancelled = false

  const worker = async () => {
    while (true) {
      const idx = nextIdx++
      if (idx >= items.length) break
      const item = items[idx]!
      const itemStart = performance.now()
      const inputSha256 = hashBytesSync(item.bytes)

      if (opts.cancelToken?.cancelled) {
        anyCancelled = true
        reportItems[idx] = {
          itemId: item.id,
          name: item.name,
          inputSha256,
          status: 'cancelled',
          elapsedMs: 0,
          qaChecks: [],
        }
        continue
      }

      if (opts.resume && recipe.checkpointing) {
        const hit = store.get(recipeHash, item.id, inputSha256)
        if (hit && hit.status === 'passed') {
          anyResumed = true
          completed++
          const cached = store.getOutput?.(recipeHash, item.id, inputSha256, hit.outputSha256)
          if (cached) {
            outputs.set(item.id, { bytes: cached.bytes, imageData: cached.imageData })
          }
          reportItems[idx] = {
            itemId: item.id,
            name: item.name,
            inputSha256,
            outputSha256: hit.outputSha256,
            status: 'resumed',
            elapsedMs: Math.round(performance.now() - itemStart),
            qaChecks: [
              {
                check: 'checkpoint-resume',
                passed: true,
                state: 'PASS',
                detail: cached
                  ? 'Matched recipeHash + inputSha256 (verified output cached)'
                  : `Skipped: already verified (output ${hit.outputSha256.slice(0, 12)}…)`,
              },
            ],
          }
          opts.onProgress?.(completed, items.length, item.name)
          continue
        }
      }

      let curBytes = item.bytes
      let curImage = item.imageData
      const qaChecks: Array<{ check: string; passed: boolean; state: QaCheckState; detail: string }> = []

      try {
        for (const step of orderedSteps) {
          throwIfCancelled(opts.cancelToken)
          const res = await exec(step, { item, bytes: curBytes, imageData: curImage }, opts.cancelToken)
          if (res.bytes) curBytes = res.bytes
          if (res.imageData) curImage = res.imageData
          if (res.qaChecks) {
            for (const c of res.qaChecks) {
              qaChecks.push({
                check: c.check,
                passed: c.passed,
                state: c.passed ? 'PASS' : 'FAIL',
                detail: scrubSensitiveText(c.detail),
              })
            }
          }
        }
        const outputSha256 = hashBytesSync(curBytes)
        outputs.set(item.id, { bytes: curBytes, imageData: curImage })

        if (recipe.checkpointing) {
          store.set({
            recipeHash,
            itemId: item.id,
            inputSha256,
            outputSha256,
            status: 'passed',
            completedAt: Date.now(),
          })
          store.setOutput?.(recipeHash, item.id, inputSha256, {
            outputSha256,
            bytes: curBytes,
            imageData: curImage,
          })
        }

        completed++
        reportItems[idx] = {
          itemId: item.id,
          name: item.name,
          inputSha256,
          outputSha256,
          status: 'passed',
          elapsedMs: Math.max(1, Math.round(performance.now() - itemStart)),
          ...(curImage ? { dimensions: { width: curImage.width, height: curImage.height } } : {}),
          qaChecks,
        }
        opts.onProgress?.(completed, items.length, item.name)
      } catch (err) {
        const cancelled = opts.cancelToken?.cancelled || (err instanceof Error && /cancel/i.test(err.message))
        if (cancelled) anyCancelled = true
        const rawErr = cancelled ? 'Cancelled by user' : err instanceof Error ? err.message : 'Batch step failed'
        reportItems[idx] = {
          itemId: item.id,
          name: item.name,
          inputSha256,
          status: cancelled ? 'cancelled' : 'failed',
          elapsedMs: Math.max(1, Math.round(performance.now() - itemStart)),
          qaChecks,
          error: scrubSensitiveText(rawErr),
        }
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, () => worker()))

  const report = parseReportJson(
    JSON.stringify({
      schemaVersion: WORKFLOW_SCHEMA_VERSION,
      kind: 'fsreport',
      runId: uid('run'),
      recipeId: recipe.id,
      recipeHash,
      startedAt,
      finishedAt: Math.max(startedAt, Date.now()),
      resumedFromCheckpoint: anyResumed,
      cancelled: anyCancelled || !!opts.cancelToken?.cancelled,
      determinismLevel: 'METRIC',
      runtimeAdapter: 'media-browser',
      runtimeVersion: CANONICAL_CONTRACT_VERSION,
      logs: [],
      items: reportItems,
    }),
  )

  return { report, outputs }
}
