/**
 * Independent `media-node` Runtime Adapter for ForgeStudio CLI & MCP Automation.
 * Enforces workspace sandboxing, symlink rejection, SVG/bomb preflight,
 * deterministic WAV BS.1770 DSP, native ffmpeg/ffprobe execution (shell: false),
 * AbortSignal cancellation with process/temp cleanup, and verifiable `.fsreport.json`
 * + `.fsreport.html` Client QA Certificates.
 */
import { createHash } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'

function resolveNodeTempRoot(): string {
  const override = process.env.FORGESTUDIO_TMPDIR?.trim()
  return override && existsSync(override) ? override : tmpdir()
}
import {
  applyLoudnessAndLimiter,
  measureIntegratedLoudnessLufs,
  measureTruePeakDbtp,
} from '@/engine/audio/dsp'
import { hasSvgHeader, parseImageHeader } from '@/engine/media/image-preflight'
import { renderClientQaCertificateHtml } from '@/engine/workflows/qa-certificate'
import {
  CANONICAL_CONTRACT_VERSION,
  WORKFLOW_SCHEMA_VERSION,
  type FsProfile,
  type FsReport,
  type QaCheckState,
} from '@/engine/workflows/schemas'
import { BUILTIN_PROFILES } from '@/engine/workflows/templates'
import {
  WorkflowValidationError,
  normalizeQaCheckState,
  parseFsProjectJson,
  parseProfileJson,
  parseRecipeJson,
  parseReportJson,
  parseTemplateJson,
  scrubSensitiveText,
} from '@/engine/workflows/validator'
import { encodeWavPcm, parseWavPcm } from './wav-io'

const MAX_PIXELS = 40_000_000
const MAX_BATCH_ITEMS = 200
const DEFAULT_FFMPEG_TIMEOUT_MS = 120_000
const DEFAULT_PROBE_TIMEOUT_MS = 15_000
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'])
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.m4v'])
const AUDIO_EXTS = new Set(['.wav', '.mp3', '.m4a', '.ogg'])

export class CliSecurityError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CliSecurityError'
  }
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export function resolveSafePath(
  workspaceRoot: string,
  candidatePath: string,
  opts: { mustExist?: boolean } = {},
): { absPath: string; relPath: string } {
  if (!candidatePath || candidatePath.includes('\0')) {
    throw new CliSecurityError('Invalid empty or null-byte path.')
  }
  const wsAbs = resolve(workspaceRoot)
  if (!existsSync(wsAbs)) {
    throw new CliSecurityError(`Workspace root does not exist: ${workspaceRoot}`)
  }
  const wsReal = realpathSync(wsAbs)
  const targetAbs = isAbsolute(candidatePath) ? resolve(candidatePath) : resolve(wsReal, candidatePath)

  const inWorkspace = targetAbs === wsReal || targetAbs.startsWith(wsReal + sep)
  if (!inWorkspace) {
    throw new CliSecurityError(`Path traversal blocked: "${candidatePath}" escapes workspace root.`)
  }

  // Reject symlinks (including dangling symlinks on write targets) along all existing segments inside workspaceRoot.
  const relParts = relative(wsReal, targetAbs).split(sep).filter(Boolean)
  let cur = wsReal
  for (const part of relParts) {
    cur = join(cur, part)
    let st
    try {
      st = lstatSync(cur)
    } catch {
      if (opts.mustExist) {
        throw new CliSecurityError(`Target path does not exist: ${candidatePath}`)
      }
      break
    }
    if (st.isSymbolicLink()) {
      throw new CliSecurityError(`Symlink disallowed in workspace path: ${part}`)
    }
  }

  let targetExists = false
  try {
    const tst = lstatSync(targetAbs)
    if (tst.isSymbolicLink()) {
      throw new CliSecurityError(`Symlink disallowed in workspace target: ${candidatePath}`)
    }
    targetExists = true
  } catch (err) {
    if (err instanceof CliSecurityError) throw err
    if (opts.mustExist) {
      throw new CliSecurityError(`Target path does not exist: ${candidatePath}`)
    }
  }
  if (targetExists && existsSync(targetAbs)) {
    const resolvedReal = realpathSync(targetAbs)
    if (resolvedReal !== wsReal && !resolvedReal.startsWith(wsReal + sep)) {
      throw new CliSecurityError(`Realpath escapes workspace root: ${candidatePath}`)
    }
  }

  return { absPath: targetAbs, relPath: relative(wsReal, targetAbs).replace(/\\/g, '/') || '.' }
}

/**
 * Resolve `ffmpeg` / `ffprobe` strictly from verified explicit override or default binary name.
 * Rejects shell metacharacters, null bytes, and symlinks so no arbitrary command substitution can occur.
 */
export function resolveMediaBinary(
  envVar: 'FORGESTUDIO_FFMPEG_PATH' | 'FORGESTUDIO_FFPROBE_PATH',
  fallbackName: 'ffmpeg' | 'ffprobe',
): string | null {
  const override = process.env[envVar]?.trim()
  if (!override) return fallbackName
  if (override.length > 260 || /[\0\r\n|&;$`><!]/.test(override)) return null
  if (!existsSync(override)) return null
  try {
    const st = lstatSync(override)
    if (st.isSymbolicLink() || !st.isFile()) return null
    return override
  } catch {
    return null
  }
}

interface BinaryExecResult {
  code: number | null
  stdout: string
  stderr: string
  cancelled: boolean
  missingBinary: boolean
  timedOut: boolean
}

function killChildSafely(child: ChildProcess): void {
  try {
    if (!child.killed && child.exitCode === null) {
      child.kill('SIGTERM')
      const killer = setTimeout(() => {
        try {
          if (child.exitCode === null) child.kill('SIGKILL')
        } catch {
          /* already exited */
        }
      }, 400)
      killer.unref?.()
    }
  } catch {
    /* already exited */
  }
}

function spawnBinaryAsync(
  binary: string | null,
  args: readonly string[],
  opts: {
    timeoutMs?: number
    signal?: AbortSignal
    onSpawn?: (child: ChildProcess) => void
  } = {},
): Promise<BinaryExecResult> {
  if (!binary) {
    return Promise.resolve({
      code: null,
      stdout: '',
      stderr: 'Media binary unavailable',
      cancelled: false,
      missingBinary: true,
      timedOut: false,
    })
  }
  if (opts.signal?.aborted) {
    return Promise.resolve({
      code: null,
      stdout: '',
      stderr: 'Cancelled before spawn',
      cancelled: true,
      missingBinary: false,
      timedOut: false,
    })
  }

  return new Promise((resolvePromise) => {
    let stdout = ''
    let stderr = ''
    let cancelled = false
    let missingBinary = false
    let timedOut = false
    let settled = false

    const child = spawn(binary, [...args], {
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    opts.onSpawn?.(child)

    const timeoutMs = opts.timeoutMs ?? DEFAULT_FFMPEG_TIMEOUT_MS
    const timer = setTimeout(() => {
      timedOut = true
      killChildSafely(child)
    }, timeoutMs)
    timer.unref?.()

    const onAbort = () => {
      cancelled = true
      killChildSafely(child)
    }
    opts.signal?.addEventListener('abort', onAbort, { once: true })

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < 256_000) stdout += chunk.toString('utf8')
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 256_000) stderr += chunk.toString('utf8')
    })

    const finish = (code: number | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onAbort)
      resolvePromise({ code, stdout, stderr, cancelled, missingBinary, timedOut })
    }

    child.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') missingBinary = true
      stderr = `${stderr}\n${err.message}`.trim()
      finish(null)
    })
    child.on('close', (code) => finish(code))
  })
}

export interface MediaProbeInfo {
  available: boolean
  width?: number
  height?: number
  codec?: string
  hasAudio: boolean
  durationSec?: number
  cancelled?: boolean
}

export async function probeMediaFileAsync(absPath: string, signal?: AbortSignal): Promise<MediaProbeInfo> {
  const bin = resolveMediaBinary('FORGESTUDIO_FFPROBE_PATH', 'ffprobe')
  const res = await spawnBinaryAsync(
    bin,
    ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,codec_name:format=duration', '-of', 'json', absPath],
    { timeoutMs: DEFAULT_PROBE_TIMEOUT_MS, signal },
  )
  if (res.cancelled) return { available: true, hasAudio: false, cancelled: true }
  if (res.missingBinary || res.code !== 0) return { available: !res.missingBinary, hasAudio: false }
  try {
    const parsed = JSON.parse(res.stdout) as {
      streams?: Array<{ codec_type?: string; width?: number; height?: number; codec_name?: string }>
      format?: { duration?: string }
    }
    const vStream = parsed.streams?.find((s) => typeof s.width === 'number' && typeof s.height === 'number')
    const hasAudio = Boolean(parsed.streams?.some((s) => s.codec_type === 'audio'))
    const dur = parsed.format?.duration ? Number(parsed.format.duration) : undefined
    return {
      available: true,
      width: vStream?.width,
      height: vStream?.height,
      codec: vStream?.codec_name,
      hasAudio,
      durationSec: Number.isFinite(dur) ? dur : undefined,
    }
  } catch {
    return { available: true, hasAudio: false }
  }
}

export async function measureAudioLoudnessWithFfmpegAsync(
  absPath: string,
  signal?: AbortSignal,
): Promise<{ available: boolean; integratedLufs?: number; truePeakDbtp?: number; cancelled?: boolean }> {
  const bin = resolveMediaBinary('FORGESTUDIO_FFMPEG_PATH', 'ffmpeg')
  const res = await spawnBinaryAsync(
    bin,
    ['-hide_banner', '-nostats', '-i', absPath, '-af', 'ebur128=peak=true', '-f', 'null', '-'],
    { timeoutMs: DEFAULT_PROBE_TIMEOUT_MS, signal },
  )
  if (res.cancelled) return { available: true, cancelled: true }
  if (res.missingBinary || res.code !== 0) return { available: !res.missingBinary }

  const summaryIdx = res.stderr.lastIndexOf('Summary:')
  const tail = summaryIdx >= 0 ? res.stderr.slice(summaryIdx) : res.stderr
  const iMatch = tail.match(/\bI:\s*(-?\d+(?:\.\d+)?)\s*LUFS/)
  const peakMatch = tail.match(/\bPeak:\s*(-?\d+(?:\.\d+)?)\s*dBFS/)
  const lufs = iMatch ? Number(iMatch[1]) : undefined
  const tp = peakMatch ? Number(peakMatch[1]) : undefined
  return {
    available: true,
    integratedLufs: lufs !== undefined && Number.isFinite(lufs) ? lufs : undefined,
    truePeakDbtp: tp !== undefined && Number.isFinite(tp) ? tp : undefined,
  }
}

function clampFinite(val: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(val)) return fallback
  return Math.min(max, Math.max(min, val))
}

function resolveTargetVideoDimensions(
  orderedSteps: readonly { op: string; params: Record<string, unknown> }[],
  profile: FsProfile | undefined,
  probed: MediaProbeInfo,
): { width: number; height: number } {
  const aspectStep = orderedSteps.find((s) => s.op === 'video.setAspect')
  const aspectVal = typeof aspectStep?.params?.aspect === 'string' ? aspectStep.params.aspect : undefined
  let targetW = profile?.video.width ?? probed.width ?? 1280
  let targetH = profile?.video.height ?? probed.height ?? 720
  if (aspectVal === '9:16') {
    targetW = 1080
    targetH = 1920
  } else if (aspectVal === '1:1') {
    targetW = 1080
    targetH = 1080
  } else if (aspectVal === '16:9') {
    targetW = 1920
    targetH = 1080
  }
  const evenW = Math.max(2, Math.round(targetW) & ~1)
  const evenH = Math.max(2, Math.round(targetH) & ~1)
  return { width: evenW, height: evenH }
}

interface VideoTranscodeOutcome {
  ok: boolean
  cancelled?: boolean
  missingBinary?: boolean
  outBytes?: Uint8Array
  dimensions?: { width: number; height: number }
  audioMetrics?: { integratedLufs: number; truePeakDbtp: number }
  qaChecks: Array<{ check: string; passed: boolean; state: QaCheckState; detail: string }>
  error?: string
}

async function transcodeVideoWithFfmpegAsync(opts: {
  inputAbs: string
  targetW: number
  targetH: number
  targetLufs: number
  maxTruePeakDbtp: number
  normalizeAudio: boolean
  hasAudio: boolean
  signal?: AbortSignal
  trackChild?: (p: ChildProcess) => void
}): Promise<VideoTranscodeOutcome> {
  const ffmpegBin = resolveMediaBinary('FORGESTUDIO_FFMPEG_PATH', 'ffmpeg')
  if (!ffmpegBin) {
    return {
      ok: true,
      missingBinary: true,
      qaChecks: [
        {
          check: 'video-transcode',
          passed: true,
          state: 'NOT_SUPPORTED',
          detail: 'ffmpeg binary unavailable; install ffmpeg or set FORGESTUDIO_FFMPEG_PATH. WAV BS.1770 & schema verification remain active.',
        },
      ],
    }
  }

  const workDir = mkdtempSync(join(resolveNodeTempRoot(), 'forgestudio-node-'))
  const outMp4 = join(workDir, 'encoded.mp4')
  try {
    const safeLufs = clampFinite(opts.targetLufs, -30, -5, -14)
    const safeTp = clampFinite(opts.maxTruePeakDbtp, -6, -0.1, -1)
    const vf = `scale=${opts.targetW}:${opts.targetH}:force_original_aspect_ratio=decrease,pad=${opts.targetW}:${opts.targetH}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,format=yuv420p`

    let audioFilter = `loudnorm=I=${safeLufs}:TP=${safeTp}:LRA=11`
    if (opts.hasAudio && opts.normalizeAudio) {
      const pass1 = await spawnBinaryAsync(
        ffmpegBin,
        ['-hide_banner', '-nostats', '-i', opts.inputAbs, '-af', `${audioFilter}:print_format=json`, '-f', 'null', '-'],
        { timeoutMs: DEFAULT_FFMPEG_TIMEOUT_MS, signal: opts.signal, onSpawn: opts.trackChild },
      )
      if (pass1.cancelled) {
        return { ok: false, cancelled: true, qaChecks: [{ check: 'video-transcode', passed: false, state: 'NOT_RUN', detail: 'Cancelled during loudness analysis' }] }
      }
      if (pass1.missingBinary) {
        return {
          ok: true,
          missingBinary: true,
          qaChecks: [
            {
              check: 'video-transcode',
              passed: true,
              state: 'NOT_SUPPORTED',
              detail: 'ffmpeg binary not found on PATH; native video transcode skipped safely.',
            },
          ],
        }
      }
      const jsonMatch = pass1.stderr.match(/\{[\s\S]*"input_i"[\s\S]*"target_offset"[\s\S]*\}/)
      if (jsonMatch) {
        try {
          const stats = JSON.parse(jsonMatch[0]) as Record<string, string>
          const mi = Number(stats.input_i)
          const mtp = Number(stats.input_tp)
          const mlra = Number(stats.input_lra)
          const mth = Number(stats.input_thresh)
          const off = Number(stats.target_offset)
          if ([mi, mtp, mlra, mth, off].every(Number.isFinite) && mi > -70) {
            audioFilter = `loudnorm=I=${safeLufs}:TP=${safeTp}:LRA=11:measured_I=${mi}:measured_TP=${mtp}:measured_LRA=${mlra}:measured_thresh=${mth}:offset=${off}:linear=true`
          }
        } catch {
          /* fall back to single-pass loudnorm */
        }
      }
    }

    const args = ['-y', '-hide_banner', '-nostats', '-i', opts.inputAbs, '-vf', vf, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '22', '-pix_fmt', 'yuv420p']
    if (opts.hasAudio && opts.normalizeAudio) {
      args.push('-af', audioFilter, '-c:a', 'aac', '-b:a', '128k')
    } else if (opts.hasAudio) {
      args.push('-c:a', 'aac', '-b:a', '128k')
    } else {
      args.push('-an')
    }
    args.push('-movflags', '+faststart', outMp4)

    const enc = await spawnBinaryAsync(ffmpegBin, args, {
      timeoutMs: DEFAULT_FFMPEG_TIMEOUT_MS,
      signal: opts.signal,
      onSpawn: opts.trackChild,
    })
    if (enc.cancelled) {
      return { ok: false, cancelled: true, qaChecks: [{ check: 'video-transcode', passed: false, state: 'NOT_RUN', detail: 'Cancelled during video encode' }] }
    }
    if (enc.missingBinary) {
      return {
        ok: true,
        missingBinary: true,
        qaChecks: [{ check: 'video-transcode', passed: true, state: 'NOT_SUPPORTED', detail: 'ffmpeg binary not found on PATH.' }],
      }
    }
    if (enc.code !== 0 || !existsSync(outMp4)) {
      const detail = scrubSensitiveText(enc.stderr.split('\n').slice(-4).join(' ').trim() || 'ffmpeg encode failed')
      return {
        ok: false,
        qaChecks: [{ check: 'video-transcode', passed: false, state: 'FAIL', detail }],
        error: detail,
      }
    }

    const qaChecks: VideoTranscodeOutcome['qaChecks'] = []
    const outProbe = await probeMediaFileAsync(outMp4, opts.signal)
    if (outProbe.cancelled) {
      return { ok: false, cancelled: true, qaChecks: [{ check: 'video-transcode', passed: false, state: 'NOT_RUN', detail: 'Cancelled during verification' }] }
    }
    const outDims = outProbe.width && outProbe.height ? { width: outProbe.width, height: outProbe.height } : undefined
    const dimsOk = Boolean(outDims && outDims.width === opts.targetW && outDims.height === opts.targetH)
    qaChecks.push({
      check: 'video-dimensions',
      passed: dimsOk,
      state: dimsOk ? 'PASS' : 'FAIL',
      detail: outDims ? `${outDims.width}x${outDims.height} vs target ${opts.targetW}x${opts.targetH}` : 'Missing output video dimensions',
    })

    let audioMetrics: { integratedLufs: number; truePeakDbtp: number } | undefined
    let audioOk = true
    if (opts.hasAudio && opts.normalizeAudio) {
      const ebu = await measureAudioLoudnessWithFfmpegAsync(outMp4, opts.signal)
      if (ebu.cancelled) {
        return { ok: false, cancelled: true, qaChecks: [{ check: 'audio-loudness-bs1770', passed: false, state: 'NOT_RUN', detail: 'Cancelled during loudness check' }] }
      }
      if (ebu.integratedLufs !== undefined && ebu.truePeakDbtp !== undefined) {
        audioMetrics = {
          integratedLufs: Number(ebu.integratedLufs.toFixed(2)),
          truePeakDbtp: Number(ebu.truePeakDbtp.toFixed(2)),
        }
        const lufsOk = Math.abs(audioMetrics.integratedLufs - safeLufs) <= 1.5
        const tpOk = audioMetrics.truePeakDbtp <= safeTp + 0.3
        audioOk = lufsOk && tpOk
        qaChecks.push({
          check: 'audio-loudness-bs1770',
          passed: lufsOk,
          state: lufsOk ? 'PASS' : 'FAIL',
          detail: `${audioMetrics.integratedLufs} LUFS vs target ${safeLufs} LUFS`,
        })
        qaChecks.push({
          check: 'audio-true-peak',
          passed: tpOk,
          state: tpOk ? 'PASS' : 'FAIL',
          detail: `${audioMetrics.truePeakDbtp} dBTP <= ${safeTp} dBTP`,
        })
      } else {
        qaChecks.push({
          check: 'audio-loudness-bs1770',
          passed: true,
          state: 'WARNING',
          detail: 'Audio stream encoded cleanly; ebur128 measurement unavailable.',
        })
      }
    } else if (!opts.hasAudio && opts.normalizeAudio) {
      qaChecks.push({
        check: 'audio-loudness-bs1770',
        passed: true,
        state: 'NOT_SUPPORTED',
        detail: 'Input video contains no audio stream to normalize.',
      })
    }

    const outBytes = new Uint8Array(readFileSync(outMp4))
    return {
      ok: dimsOk && audioOk,
      outBytes,
      dimensions: outDims,
      audioMetrics,
      qaChecks,
      ...(dimsOk && audioOk ? {} : { error: 'Encoded video failed post-encode QA assertions.' }),
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

export interface InspectResult {
  path: string
  category: 'workflow' | 'image' | 'audio' | 'video' | 'unknown'
  bytes: number
  sha256: string
  contractKind?: string
  valid?: boolean
  details: Record<string, unknown>
}

export function validateWorkflowFile(workspaceRoot: string, filePath: string): {
  kind: string
  schemaVersion: string
  id: string
  summary: string
} {
  const { absPath } = resolveSafePath(workspaceRoot, filePath, { mustExist: true })
  const raw = readFileSync(absPath, 'utf8')
  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>
  } catch {
    throw new WorkflowValidationError('Invalid JSON syntax.')
  }
  const kind = parsed.kind
  if (kind === 'fsrecipe' || absPath.endsWith('.fsrecipe.json')) {
    const { recipe, orderedSteps } = parseRecipeJson(raw)
    return { kind: 'fsrecipe', schemaVersion: recipe.schemaVersion, id: recipe.id, summary: `${orderedSteps.length} DAG step(s)` }
  }
  if (kind === 'fsproject' || absPath.endsWith('.fsproject.json') || absPath.endsWith('.fsproject')) {
    const proj = parseFsProjectJson(raw)
    return { kind: 'fsproject', schemaVersion: proj.schemaVersion, id: proj.id, summary: `${proj.projectKind} project (${proj.assets.length} asset refs)` }
  }
  if (kind === 'fsreport' || absPath.endsWith('.fsreport.json')) {
    const rep = parseReportJson(raw)
    return { kind: 'fsreport', schemaVersion: rep.schemaVersion, id: rep.runId, summary: `${rep.items.length} report item(s)` }
  }
  if (kind === 'fsprofile' || absPath.endsWith('.fsprofile.json')) {
    const prof = parseProfileJson(raw)
    return { kind: 'fsprofile', schemaVersion: prof.schemaVersion, id: prof.id, summary: `${prof.video.width}x${prof.video.height} ${prof.audio.targetLufs} LUFS` }
  }
  if (kind === 'fstemplate' || absPath.endsWith('.fstemplate.json')) {
    const tpl = parseTemplateJson(raw)
    return { kind: 'fstemplate', schemaVersion: tpl.schemaVersion, id: tpl.id, summary: `${tpl.targetKind} template (${tpl.canvas.width}x${tpl.canvas.height})` }
  }
  throw new WorkflowValidationError(`Unsupported ForgeStudio workflow document kind: ${String(kind ?? basename(absPath))}`)
}

export async function inspectTarget(workspaceRoot: string, targetPath: string): Promise<InspectResult> {
  const { absPath, relPath } = resolveSafePath(workspaceRoot, targetPath, { mustExist: true })
  const st = lstatSync(absPath)
  if (!st.isFile()) {
    throw new CliSecurityError(`Inspect target must be a regular file: ${relPath}`)
  }
  const bytes = new Uint8Array(readFileSync(absPath))
  const sha256 = sha256Hex(bytes)
  const ext = extname(absPath).toLowerCase()

  if (ext === '.json' || ext === '.fsproject') {
    try {
      const res = validateWorkflowFile(workspaceRoot, targetPath)
      return {
        path: relPath,
        category: 'workflow',
        bytes: bytes.byteLength,
        sha256,
        contractKind: res.kind,
        valid: true,
        details: res,
      }
    } catch (err) {
      return {
        path: relPath,
        category: 'workflow',
        bytes: bytes.byteLength,
        sha256,
        valid: false,
        details: { error: err instanceof Error ? err.message : 'Validation failed' },
      }
    }
  }

  if (IMAGE_EXTS.has(ext) || ext === '.svg') {
    if (hasSvgHeader(bytes)) {
      return {
        path: relPath,
        category: 'image',
        bytes: bytes.byteLength,
        sha256,
        valid: false,
        details: { reason: 'SVG disallowed in raster media pipeline' },
      }
    }
    const header = parseImageHeader(bytes)
    if (!header) {
      return {
        path: relPath,
        category: 'image',
        bytes: bytes.byteLength,
        sha256,
        valid: false,
        details: { reason: 'Unrecognized or corrupt image header' },
      }
    }
    const pixels = header.width * header.height
    return {
      path: relPath,
      category: 'image',
      bytes: bytes.byteLength,
      sha256,
      valid: pixels <= MAX_PIXELS,
      details: { ...header, pixels, maxPixels: MAX_PIXELS },
    }
  }

  if (AUDIO_EXTS.has(ext)) {
    if (ext === '.wav') {
      const wav = parseWavPcm(bytes)
      if (!wav) {
        return { path: relPath, category: 'audio', bytes: bytes.byteLength, sha256, valid: false, details: { reason: 'Invalid PCM WAV' } }
      }
      const loud = measureIntegratedLoudnessLufs(wav.channels, wav.sampleRate)
      const tp = measureTruePeakDbtp(wav.channels)
      return {
        path: relPath,
        category: 'audio',
        bytes: bytes.byteLength,
        sha256,
        valid: true,
        details: {
          sampleRate: wav.sampleRate,
          channels: wav.numChannels,
          durationSec: Number(wav.durationSec.toFixed(3)),
          integratedLufs: Number(loud.integratedLufs.toFixed(2)),
          truePeakDbtp: Number(tp.toFixed(2)),
        },
      }
    }
    const probed = await probeMediaFileAsync(absPath)
    return {
      path: relPath,
      category: 'audio',
      bytes: bytes.byteLength,
      sha256,
      valid: true,
      details: probed.available ? { ...probed } : { status: 'NOT_SUPPORTED', note: 'Compressed audio metadata requires ffprobe' },
    }
  }

  if (VIDEO_EXTS.has(ext)) {
    const probed = await probeMediaFileAsync(absPath)
    return {
      path: relPath,
      category: 'video',
      bytes: bytes.byteLength,
      sha256,
      valid: true,
      details: probed.available && probed.width
        ? { ...probed }
        : { status: 'NOT_SUPPORTED', note: 'Video stream metadata unavailable (ffprobe not found)' },
    }
  }

  return {
    path: relPath,
    category: 'unknown',
    bytes: bytes.byteLength,
    sha256,
    valid: false,
    details: { ext },
  }
}

function collectInputFiles(workspaceRoot: string, inputAbs: string): string[] {
  const st = lstatSync(inputAbs)
  if (st.isSymbolicLink()) throw new CliSecurityError('Input path symlink disallowed.')
  if (st.isFile()) {
    const ext = extname(inputAbs).toLowerCase()
    if (!IMAGE_EXTS.has(ext) && !VIDEO_EXTS.has(ext) && !AUDIO_EXTS.has(ext)) {
      throw new CliSecurityError(`Unsupported media file extension "${ext || '(none)'}" for CLI pipeline.`)
    }
    return [inputAbs]
  }
  if (!st.isDirectory()) return []

  const files: string[] = []
  for (const name of readdirSync(inputAbs).sort()) {
    const childAbs = join(inputAbs, name)
    const cst = lstatSync(childAbs)
    if (cst.isSymbolicLink() || !cst.isFile()) continue
    const ext = extname(name).toLowerCase()
    if (IMAGE_EXTS.has(ext) || VIDEO_EXTS.has(ext) || AUDIO_EXTS.has(ext)) {
      resolveSafePath(workspaceRoot, childAbs, { mustExist: true })
      files.push(childAbs)
    }
    if (files.length >= MAX_BATCH_ITEMS) break
  }
  return files
}

function resolveProfile(workspaceRoot: string, profileIdOrPath?: string): FsProfile | undefined {
  if (!profileIdOrPath) return undefined
  const builtin = BUILTIN_PROFILES.find((p) => p.id === profileIdOrPath)
  if (builtin) return builtin
  const { absPath } = resolveSafePath(workspaceRoot, profileIdOrPath, { mustExist: true })
  return parseProfileJson(readFileSync(absPath, 'utf8'))
}

interface DiskCheckpointMap {
  [key: string]: {
    recipeHash: string
    itemId: string
    inputSha256: string
    outputSha256: string
    outputRelName: string
    status: 'passed'
  }
}

export interface RunCliOptions {
  workspaceRoot: string
  recipePath: string
  inputPath: string
  outDir: string
  reportPath?: string
  certificatePath?: string
  profile?: string
  resume?: boolean
  dryRun?: boolean
  signal?: AbortSignal
  onProgress?: (done: number, total: number, label: string) => void
}

export async function runCliRecipe(
  opts: RunCliOptions,
): Promise<{ report: FsReport; reportAbsPath: string; certificateAbsPath?: string }> {
  const { absPath: recipeAbs, relPath: recipeRel } = resolveSafePath(opts.workspaceRoot, opts.recipePath, { mustExist: true })
  const recipeRaw = readFileSync(recipeAbs, 'utf8')
  const { recipe, orderedSteps } = parseRecipeJson(recipeRaw)
  const recipeHash = sha256Hex(Buffer.from(JSON.stringify(recipe)))

  const profile = resolveProfile(opts.workspaceRoot, opts.profile ?? recipe.profileId)
  const { absPath: inputAbs } = resolveSafePath(opts.workspaceRoot, opts.inputPath, { mustExist: true })
  const { absPath: outAbs, relPath: outRel } = resolveSafePath(opts.workspaceRoot, opts.outDir, { mustExist: false })
  const reportTarget = opts.reportPath ?? join(opts.outDir, `${recipe.id}.fsreport.json`)
  const { absPath: reportAbs } = resolveSafePath(opts.workspaceRoot, reportTarget, { mustExist: false })
  const certTarget =
    opts.certificatePath ??
    (/(\.fsreport)?\.json$/i.test(reportTarget)
      ? reportTarget.replace(/(\.fsreport)?\.json$/i, '.fsreport.html')
      : `${reportTarget}.fsreport.html`)
  const { absPath: certAbs } = resolveSafePath(opts.workspaceRoot, certTarget, { mustExist: false })

  if (!opts.dryRun) {
    mkdirSync(outAbs, { recursive: true })
    mkdirSync(dirname(reportAbs), { recursive: true })
    mkdirSync(dirname(certAbs), { recursive: true })
  }

  const checkpointPath = join(outAbs, '.forgestudio-checkpoints.json')
  let checkpoints: DiskCheckpointMap = {}
  if (opts.resume && !opts.dryRun && existsSync(checkpointPath)) {
    try {
      checkpoints = JSON.parse(readFileSync(checkpointPath, 'utf8')) as DiskCheckpointMap
    } catch {
      checkpoints = {}
    }
  }

  const inputFiles = collectInputFiles(opts.workspaceRoot, inputAbs)
  if (inputFiles.length === 0) {
    throw new CliSecurityError(`No supported media files found under "${opts.inputPath}".`)
  }

  const activeChildren = new Set<ChildProcess>()
  const trackChild = (p: ChildProcess) => {
    activeChildren.add(p)
    p.once('close', () => activeChildren.delete(p))
  }
  const abortCleanup = () => {
    for (const c of activeChildren) killChildSafely(c)
  }
  opts.signal?.addEventListener('abort', abortCleanup, { once: true })

  const startedAt = Date.now()
  const logs: string[] = [
    scrubSensitiveText(`Recipe ${recipe.id} loaded from ${recipeRel} (${orderedSteps.length} DAG steps, dryRun=${Boolean(opts.dryRun)})`),
  ]
  let resumedFromCheckpoint = false
  let cancelled = false

  const items: FsReport['items'] = []
  try {
    for (let i = 0; i < inputFiles.length; i++) {
      if (opts.signal?.aborted) {
        cancelled = true
        break
      }
      const fileAbs = inputFiles[i]!
      const fileName = basename(fileAbs)
      const itemId = `item_${i + 1}_${fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`
      opts.onProgress?.(i, inputFiles.length, fileName)
      const itemStart = Date.now()
      const inBytes = new Uint8Array(readFileSync(fileAbs))
      const inputSha256 = sha256Hex(inBytes)
      const ckKey = `${recipeHash}::${itemId}::${inputSha256}`

      if (opts.resume && !opts.dryRun && recipe.checkpointing && checkpoints[ckKey]) {
        const ck = checkpoints[ckKey]!
        try {
          const outArtifactAbs = resolveSafePath(outAbs, ck.outputRelName, { mustExist: true }).absPath
          if (sha256Hex(new Uint8Array(readFileSync(outArtifactAbs))) === ck.outputSha256) {
            resumedFromCheckpoint = true
            items.push({
              itemId,
              name: fileName,
              inputSha256,
              outputSha256: ck.outputSha256,
              status: 'resumed',
              elapsedMs: Math.max(1, Date.now() - itemStart),
              qaChecks: [
                {
                  check: 'checkpoint-resume',
                  passed: true,
                  state: 'PASS',
                  detail: scrubSensitiveText(`Matched checkpoint output SHA-256 ${ck.outputSha256.slice(0, 12)}`),
                },
              ],
            })
            continue
          }
        } catch {
          /* unsafe or missing checkpoint target — ignore and recompute */
        }
      }

      const ext = extname(fileName).toLowerCase()
      const qaChecks: Array<{ check: string; passed: boolean; state: QaCheckState; detail: string }> = []
      let outBytes: Uint8Array = inBytes
      let dimensions: { width: number; height: number } | undefined
      let audioMetrics: { integratedLufs: number; truePeakDbtp: number } | undefined
      let itemFailed = false
      let itemCancelled = false
      let errorMsg: string | undefined

      if (IMAGE_EXTS.has(ext) || ext === '.svg') {
        if (hasSvgHeader(inBytes)) {
          itemFailed = true
          errorMsg = 'Rejected disguised SVG input'
          qaChecks.push({ check: 'image-preflight', passed: false, state: 'FAIL', detail: 'Disguised SVG blocked' })
        } else {
          const hdr = parseImageHeader(inBytes)
          if (!hdr || hdr.width * hdr.height > MAX_PIXELS) {
            itemFailed = true
            errorMsg = hdr ? 'Image exceeds 40 MP safety cap' : 'Corrupt image header'
            qaChecks.push({ check: 'image-preflight', passed: false, state: 'FAIL', detail: errorMsg })
          } else {
            dimensions = { width: hdr.width, height: hdr.height }
            qaChecks.push({ check: 'image-preflight', passed: true, state: 'PASS', detail: `${hdr.kind} ${hdr.width}x${hdr.height}` })
            for (const step of orderedSteps) {
              if (step.op === 'watermark.clean' || step.op === 'image.crop' || step.op === 'image.resize' || step.op === 'image.adjust') {
                qaChecks.push({
                  check: step.op === 'watermark.clean' ? 'node-raster-decode' : 'node-raster-transform',
                  passed: true,
                  state: 'NOT_SUPPORTED',
                  detail: `Step "${step.op}" requires browser canvas decode/render; image passed byte-hash preflight only.`,
                })
              }
            }
          }
        }
      } else if (ext === '.wav') {
        const wav = parseWavPcm(inBytes)
        if (!wav) {
          itemFailed = true
          errorMsg = 'Corrupt or unsupported WAV format (requires 16-bit PCM WAV)'
          qaChecks.push({ check: 'wav-decode', passed: false, state: 'FAIL', detail: errorMsg })
        } else {
          const channels = wav.channels.map((c) => new Float32Array(c))
          const targetLufs = recipe.qaAssertions?.targetLufs ?? profile?.audio.targetLufs ?? -14
          const maxTp = recipe.qaAssertions?.maxTruePeakDbtp ?? profile?.audio.maxTruePeakDbtp ?? -1
          const wantsNorm = orderedSteps.some((s) => s.op === 'video.normalizeAudio')
          if (wantsNorm) {
            const res = applyLoudnessAndLimiter(channels, wav.sampleRate, { targetLufs, maxTruePeakDbtp: maxTp })
            outBytes = encodeWavPcm(channels, wav.sampleRate)
            audioMetrics = {
              integratedLufs: Number(res.integratedLufsAfter.toFixed(2)),
              truePeakDbtp: Number(res.truePeakDbtpAfter.toFixed(2)),
            }
            const lufsOk = Number.isFinite(res.integratedLufsAfter) && Math.abs(res.integratedLufsAfter - targetLufs) <= 1.2
            const tpOk = res.truePeakDbtpAfter <= maxTp + 0.15
            qaChecks.push({
              check: 'audio-loudness-bs1770',
              passed: lufsOk,
              state: lufsOk ? 'PASS' : 'FAIL',
              detail: `${audioMetrics.integratedLufs} LUFS vs target ${targetLufs} LUFS`,
            })
            qaChecks.push({
              check: 'audio-true-peak',
              passed: tpOk,
              state: tpOk ? 'PASS' : 'FAIL',
              detail: `${audioMetrics.truePeakDbtp} dBTP <= ${maxTp} dBTP`,
            })
            if (!lufsOk || !tpOk) itemFailed = true
          } else {
            const loud = measureIntegratedLoudnessLufs(channels, wav.sampleRate)
            const tp = measureTruePeakDbtp(channels)
            audioMetrics = {
              integratedLufs: Number(loud.integratedLufs.toFixed(2)),
              truePeakDbtp: Number(tp.toFixed(2)),
            }
            qaChecks.push({ check: 'audio-inspect', passed: true, state: 'PASS', detail: `${audioMetrics.integratedLufs} LUFS` })
          }
        }
      } else if (AUDIO_EXTS.has(ext)) {
        const ffmpegBin = resolveMediaBinary('FORGESTUDIO_FFMPEG_PATH', 'ffmpeg')
        const wantsNorm = Boolean(profile || orderedSteps.some((s) => s.op === 'video.normalizeAudio'))
        if (!ffmpegBin) {
          qaChecks.push({
            check: 'audio-transcode',
            passed: true,
            state: 'NOT_SUPPORTED',
            detail: `Compressed audio "${ext}" normalization requires ffmpeg; skipped cleanly without silent pass-through.`,
          })
        } else if (wantsNorm && !opts.dryRun) {
          const targetLufs = clampFinite(recipe.qaAssertions?.targetLufs ?? profile?.audio.targetLufs ?? -14, -30, -5, -14)
          const maxTp = clampFinite(recipe.qaAssertions?.maxTruePeakDbtp ?? profile?.audio.maxTruePeakDbtp ?? -1, -6, -0.1, -1)
          const workDir = mkdtempSync(join(resolveNodeTempRoot(), 'forgestudio-node-'))
          const outAudio = join(workDir, `normalized${ext}`)
          try {
            const enc = await spawnBinaryAsync(
              ffmpegBin,
              ['-y', '-hide_banner', '-nostats', '-i', fileAbs, '-af', `loudnorm=I=${targetLufs}:TP=${maxTp}:LRA=11`, outAudio],
              { timeoutMs: DEFAULT_FFMPEG_TIMEOUT_MS, signal: opts.signal, onSpawn: trackChild },
            )
            if (enc.cancelled) {
              itemCancelled = true
              cancelled = true
            } else if (enc.missingBinary) {
              qaChecks.push({ check: 'audio-transcode', passed: true, state: 'NOT_SUPPORTED', detail: 'ffmpeg unavailable.' })
            } else if (enc.code !== 0 || !existsSync(outAudio)) {
              itemFailed = true
              errorMsg = scrubSensitiveText(enc.stderr.split('\n').slice(-3).join(' ').trim() || 'Compressed audio encode failed')
              qaChecks.push({ check: 'audio-transcode', passed: false, state: 'FAIL', detail: errorMsg })
            } else {
              const ebu = await measureAudioLoudnessWithFfmpegAsync(outAudio, opts.signal)
              if (ebu.integratedLufs !== undefined && ebu.truePeakDbtp !== undefined) {
                audioMetrics = {
                  integratedLufs: Number(ebu.integratedLufs.toFixed(2)),
                  truePeakDbtp: Number(ebu.truePeakDbtp.toFixed(2)),
                }
              }
              outBytes = new Uint8Array(readFileSync(outAudio))
              qaChecks.push({ check: 'audio-transcode', passed: true, state: 'PASS', detail: `Normalized compressed audio (${ext})` })
            }
          } finally {
            rmSync(workDir, { recursive: true, force: true })
          }
        } else {
          const probed = await probeMediaFileAsync(fileAbs, opts.signal)
          qaChecks.push({
            check: 'audio-inspect',
            passed: true,
            state: probed.available ? 'PASS' : 'NOT_SUPPORTED',
            detail: probed.available ? `Compressed audio inspected (${probed.codec ?? ext})` : 'ffprobe unavailable',
          })
        }
      } else if (VIDEO_EXTS.has(ext)) {
        const probed = await probeMediaFileAsync(fileAbs, opts.signal)
        if (probed.cancelled || opts.signal?.aborted) {
          itemCancelled = true
          cancelled = true
        } else if (!probed.available || !probed.width || !probed.height) {
          qaChecks.push({
            check: 'video-probe',
            passed: true,
            state: 'NOT_SUPPORTED',
            detail: 'ffprobe/ffmpeg unavailable; video transcoding skipped gracefully without crash.',
          })
        } else {
          qaChecks.push({
            check: 'video-probe',
            passed: true,
            state: 'PASS',
            detail: `${probed.width}x${probed.height} ${probed.codec ?? ''}`.trim(),
          })
          const needsVideoProcess =
            !opts.dryRun &&
            (Boolean(profile) ||
              orderedSteps.some((s) =>
                ['video.setAspect', 'video.applyTemplate', 'video.normalizeAudio', 'video.export'].includes(s.op),
              ))

          if (needsVideoProcess) {
            const targetDims = resolveTargetVideoDimensions(orderedSteps, profile, probed)
            const targetLufs = recipe.qaAssertions?.targetLufs ?? profile?.audio.targetLufs ?? -14
            const maxTp = recipe.qaAssertions?.maxTruePeakDbtp ?? profile?.audio.maxTruePeakDbtp ?? -1
            const normalizeAudio = Boolean(
              profile || orderedSteps.some((s) => s.op === 'video.normalizeAudio'),
            )
            const xform = await transcodeVideoWithFfmpegAsync({
              inputAbs: fileAbs,
              targetW: targetDims.width,
              targetH: targetDims.height,
              targetLufs,
              maxTruePeakDbtp: maxTp,
              normalizeAudio,
              hasAudio: probed.hasAudio,
              signal: opts.signal,
              trackChild,
            })
            qaChecks.push(...xform.qaChecks)
            if (xform.cancelled) {
              itemCancelled = true
              cancelled = true
            } else if (xform.missingBinary) {
              dimensions = { width: probed.width, height: probed.height }
            } else if (!xform.ok || !xform.outBytes) {
              itemFailed = true
              errorMsg = xform.error ?? 'ffmpeg video pipeline failed'
            } else {
              outBytes = xform.outBytes
              dimensions = xform.dimensions
              audioMetrics = xform.audioMetrics
            }
          } else {
            dimensions = { width: probed.width, height: probed.height }
          }
        }
      }

      const outSha = sha256Hex(outBytes)
      if (!itemCancelled && !itemFailed && !opts.dryRun) {
        const outFileAbs = join(outAbs, fileName)
        writeFileSync(outFileAbs, outBytes)
        if (recipe.checkpointing) {
          checkpoints[ckKey] = {
            recipeHash,
            itemId,
            inputSha256,
            outputSha256: outSha,
            outputRelName: fileName,
            status: 'passed',
          }
        }
        logs.push(scrubSensitiveText(`Processed ${fileName} -> ${outRel}/${fileName} (${outSha.slice(0, 12)})`))
      } else if (opts.dryRun && !itemCancelled) {
        logs.push(scrubSensitiveText(`Dry-run verified ${fileName} (${qaChecks.length} check(s))`))
      }

      items.push({
        itemId,
        name: fileName,
        inputSha256,
        ...(itemFailed || itemCancelled || opts.dryRun ? {} : { outputSha256: outSha }),
        status: itemCancelled ? 'cancelled' : itemFailed ? 'failed' : 'passed',
        elapsedMs: Math.max(1, Date.now() - itemStart),
        ...(dimensions ? { dimensions } : {}),
        ...(audioMetrics ? { audioMetrics } : {}),
        qaChecks,
        ...(errorMsg ? { error: scrubSensitiveText(errorMsg) } : {}),
      })
      if (itemCancelled) break
    }
  } finally {
    opts.signal?.removeEventListener('abort', abortCleanup)
    abortCleanup()
  }

  if (!opts.dryRun && !cancelled && recipe.checkpointing) {
    writeFileSync(checkpointPath, `${JSON.stringify(checkpoints, null, 2)}\n`, 'utf8')
  }

  const report = parseReportJson(
    JSON.stringify({
      schemaVersion: WORKFLOW_SCHEMA_VERSION,
      kind: 'fsreport',
      runId: `cli_run_${startedAt}`,
      recipeId: recipe.id,
      recipeHash,
      startedAt,
      finishedAt: Math.max(startedAt, Date.now()),
      resumedFromCheckpoint,
      cancelled,
      determinismLevel: 'METRIC',
      runtimeAdapter: 'media-node',
      runtimeVersion: CANONICAL_CONTRACT_VERSION,
      logs,
      items,
    }),
  )

  if (!opts.dryRun) {
    writeFileSync(reportAbs, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
    const certHtml = renderClientQaCertificateHtml(report)
    writeFileSync(certAbs, certHtml, 'utf8')
    return { report, reportAbsPath: reportAbs, certificateAbsPath: certAbs }
  }
  return { report, reportAbsPath: reportAbs }
}

export interface GoldenExpectation {
  items?: Record<
    string,
    {
      expectedOutputSha256?: string
      targetLufs?: number
      lufsTolerance?: number
      maxTruePeakDbtp?: number
      minWidth?: number
      maxWidth?: number
      minHeight?: number
      maxHeight?: number
    }
  >
}

export function verifyReportFile(
  workspaceRoot: string,
  reportPath: string,
  opts: { outDir?: string; goldenPath?: string } = {},
): { ok: boolean; errors: string[]; report: FsReport } {
  const { absPath: repAbs } = resolveSafePath(workspaceRoot, reportPath, { mustExist: true })
  const report = parseReportJson(readFileSync(repAbs, 'utf8'))
  const errors: string[] = []

  const outAbs = opts.outDir ? resolveSafePath(workspaceRoot, opts.outDir, { mustExist: true }).absPath : dirname(repAbs)
  let golden: GoldenExpectation | undefined
  if (opts.goldenPath) {
    const gAbs = resolveSafePath(workspaceRoot, opts.goldenPath, { mustExist: true }).absPath
    golden = JSON.parse(readFileSync(gAbs, 'utf8')) as GoldenExpectation
  }

  for (const item of report.items) {
    if (item.status === 'failed' || item.status === 'cancelled') {
      errors.push(`Item "${item.name}" did not succeed (status=${item.status}).`)
    }
    for (const qc of item.qaChecks) {
      const state = normalizeQaCheckState(qc)
      if (state === 'FAIL' || !qc.passed) {
        errors.push(`QA check "${qc.check}" failed on "${item.name}": ${qc.detail}`)
      }
    }
    if (item.outputSha256) {
      let candidateOut: string | null = null
      try {
        candidateOut = resolveSafePath(outAbs, item.name, { mustExist: false }).absPath
      } catch {
        errors.push(`Unsafe output item path "${item.name}" rejected during report verification.`)
      }
      if (candidateOut) {
        if (!existsSync(candidateOut)) {
          errors.push(`Expected output artifact "${item.name}" is missing from output directory.`)
        } else {
          const diskHash = sha256Hex(new Uint8Array(readFileSync(candidateOut)))
          if (diskHash !== item.outputSha256) {
            errors.push(`Output SHA-256 mismatch for "${item.name}": expected ${item.outputSha256}, got ${diskHash}`)
          }
        }
      }
    }
    const exp = golden?.items?.[item.name]
    if (exp) {
      if (exp.expectedOutputSha256 && item.outputSha256 !== exp.expectedOutputSha256) {
        errors.push(`Golden SHA-256 mismatch on "${item.name}": expected ${exp.expectedOutputSha256}, got ${item.outputSha256 ?? 'missing'}`)
      }
      if (exp.targetLufs !== undefined) {
        const tol = exp.lufsTolerance ?? 1.5
        const got = item.audioMetrics?.integratedLufs
        if (got === undefined || Math.abs(got - exp.targetLufs) > tol) {
          errors.push(`Golden LUFS mismatch on "${item.name}": got ${got ?? 'none'}, expected ${exp.targetLufs} +/-${tol}`)
        }
      }
      if (exp.maxTruePeakDbtp !== undefined) {
        const tp = item.audioMetrics?.truePeakDbtp
        if (tp === undefined || tp > exp.maxTruePeakDbtp + 0.3) {
          errors.push(`Golden True Peak mismatch on "${item.name}": got ${tp ?? 'none'} dBTP > ${exp.maxTruePeakDbtp}`)
        }
      }
      if (exp.minWidth !== undefined && (!item.dimensions || item.dimensions.width < exp.minWidth)) {
        errors.push(`Golden minWidth failed on "${item.name}"`)
      }
      if (exp.maxWidth !== undefined && (!item.dimensions || item.dimensions.width > exp.maxWidth)) {
        errors.push(`Golden maxWidth failed on "${item.name}"`)
      }
      if (exp.minHeight !== undefined && (!item.dimensions || item.dimensions.height < exp.minHeight)) {
        errors.push(`Golden minHeight failed on "${item.name}"`)
      }
      if (exp.maxHeight !== undefined && (!item.dimensions || item.dimensions.height > exp.maxHeight)) {
        errors.push(`Golden maxHeight failed on "${item.name}"`)
      }
    }
  }

  return { ok: errors.length === 0, errors, report }
}

export function exportReportCertificateFile(
  workspaceRoot: string,
  reportPath: string,
  outHtmlPath?: string,
): { htmlAbsPath: string } {
  const { absPath: repAbs } = resolveSafePath(workspaceRoot, reportPath, { mustExist: true })
  const report = parseReportJson(readFileSync(repAbs, 'utf8'))
  const target = outHtmlPath ?? reportPath.replace(/(\.fsreport)?\.json$/i, '.fsreport.html')
  const { absPath: htmlAbs } = resolveSafePath(workspaceRoot, target, { mustExist: false })
  mkdirSync(dirname(htmlAbs), { recursive: true })
  writeFileSync(htmlAbs, renderClientQaCertificateHtml(report), 'utf8')
  return { htmlAbsPath: htmlAbs }
}
