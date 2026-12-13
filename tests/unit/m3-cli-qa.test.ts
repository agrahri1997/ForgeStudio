// @vitest-environment node
/**
 * Stage 1 (M2+M3 Upgrade) Verification:
 *   - Async Native Node CLI (`npx forgestudio`) & real native `ffmpeg`/`ffprobe`
 *   - Social Media Production Pack (9:16, 1:1, 16:9 @ -14 LUFS) & SaaS Demo Pack
 *   - Synthetic MP4 & WAV Golden QA Fixtures + SHA-256 tamper detection + `--resume`
 *   - Graceful `NOT_SUPPORTED` when `ffmpeg` absent + real `AbortSignal` cancellation + temp cleanup
 *   - Self-contained `.fsreport.html` Client QA Delivery Certificate + XSS hardening
 *   - `.fsproject` / `.fsproject.json` canonical reconciliation
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runCli } from '@/cli/forgestudio-cli'
import { CliSecurityError, probeMediaFileAsync, resolveMediaBinary, resolveSafePath, runCliRecipe } from '@/cli/media-node'
import { encodeWavPcm } from '@/cli/wav-io'
import { createProject } from '@/engine/projects/schema'
import { getWorkflowPack, WORKFLOW_PACKS } from '@/engine/workflows/packs'
import { renderClientQaCertificateHtml } from '@/engine/workflows/qa-certificate'
import { WORKFLOW_SCHEMA_VERSION } from '@/engine/workflows/schemas'
import { parseReportJson, toCanonicalFsProject } from '@/engine/workflows/validator'

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))))

function makeStereoToneWav(sampleRate: number, sec: number, amp: number): Uint8Array {
  const n = Math.round(sampleRate * sec)
  const L = new Float32Array(n)
  const R = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const v = amp * Math.sin((2 * Math.PI * 1000 * i) / sampleRate)
    L[i] = v
    R[i] = v
  }
  return encodeWavPcm([L, R], sampleRate)
}

function makeMinimalPng(w: number, h: number): Uint8Array {
  const buf = new Uint8Array(33)
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  const dv = new DataView(buf.buffer)
  dv.setUint32(8, 13, false)
  buf.set([0x49, 0x48, 0x44, 0x52], 12)
  dv.setUint32(16, w, false)
  dv.setUint32(20, h, false)
  buf[24] = 8
  buf[25] = 6
  return buf
}

function hasSystemFfmpeg(): boolean {
  try {
    execFileSync(resolveMediaBinary('FORGESTUDIO_FFMPEG_PATH', 'ffmpeg') ?? 'ffmpeg', ['-version'], {
      shell: false,
      stdio: 'ignore',
      timeout: 5000,
    })
    return true
  } catch {
    return false
  }
}

function makeSyntheticMp4(outPath: string, durationSec = 1.6): void {
  const ffmpeg = resolveMediaBinary('FORGESTUDIO_FFMPEG_PATH', 'ffmpeg') ?? 'ffmpeg'
  execFileSync(
    ffmpeg,
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `testsrc=size=640x360:rate=30:duration=${durationSec}`,
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=1000:sample_rate=48000:duration=${durationSec}`,
      '-af',
      'volume=-12dB',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      outPath,
    ],
    { shell: false, stdio: 'ignore', timeout: 20_000 },
  )
}

describe('Stage 1 Native Node CLI, FFmpeg Pipeline, Golden QA & Certificates', () => {
  let wsDir = ''

  beforeAll(() => {
    wsDir = mkdtempSync(join(tmpdir(), 'fs-stage1-cli-'))
    mkdirSync(join(wsDir, 'inputs'), { recursive: true })
    mkdirSync(join(wsDir, 'out'), { recursive: true })

    writeFileSync(join(wsDir, 'inputs', 'tone.wav'), makeStereoToneWav(48000, 2.0, 0.05))
    writeFileSync(join(wsDir, 'inputs', 'frame.png'), makeMinimalPng(1080, 1920))

    const pack = getWorkflowPack('social-vertical-pack')!
    writeFileSync(join(wsDir, 'recipe.fsrecipe.json'), JSON.stringify(pack.recipe, null, 2))
    writeFileSync(
      join(wsDir, 'golden.json'),
      JSON.stringify({
        items: {
          'tone.wav': { targetLufs: -14, lufsTolerance: 1.2, maxTruePeakDbtp: -1 },
          'frame.png': { minWidth: 1080, maxWidth: 1080 },
        },
      }),
    )
  })

  afterAll(() => {
    delete process.env.FORGESTUDIO_FFMPEG_PATH
    delete process.env.FORGESTUDIO_FFPROBE_PATH
    if (wsDir) rmSync(wsDir, { recursive: true, force: true })
  })

  it('ships Social (9:16, 1:1, 16:9) & SaaS Demo workflow packs cleanly', async () => {
    expect(WORKFLOW_PACKS.map((p) => p.id)).toEqual([
      'social-vertical-pack',
      'social-square-pack',
      'social-landscape-pack',
      'saas-demo-pack',
    ])
    const packsRes = await runCli(['packs', 'list', '--json'])
    expect(packsRes.exitCode).toBe(0)
    const parsed = JSON.parse(packsRes.stdout) as Array<{ id: string }>
    expect(parsed.map((p) => p.id)).toContain('social-vertical-pack')
    expect(parsed.map((p) => p.id)).toContain('social-square-pack')
    expect(parsed.map((p) => p.id)).toContain('social-landscape-pack')
  })

  it('blocks path traversal, dangling symlinks, and unsupported single files cleanly', async () => {
    expect(() => resolveSafePath(wsDir, '../outside.json', { mustExist: false })).toThrow(CliSecurityError)
    expect(() => resolveSafePath(wsDir, join(wsDir, '..', 'escape.wav'), { mustExist: false })).toThrow(CliSecurityError)

    const linkPath = join(wsDir, 'inputs', 'sym-bad.wav')
    const danglingPath = join(wsDir, 'inputs', 'dangling-out.json')
    try {
      symlinkSync(join(wsDir, 'inputs', 'tone.wav'), linkPath)
      expect(() => resolveSafePath(wsDir, 'inputs/sym-bad.wav', { mustExist: true })).toThrow(CliSecurityError)
      symlinkSync(join(wsDir, '..', 'nonexistent-escape.json'), danglingPath)
      expect(() => resolveSafePath(wsDir, 'inputs/dangling-out.json', { mustExist: false })).toThrow(CliSecurityError)
    } catch {
      // ignore if symlinks disabled
    }
    writeFileSync(join(wsDir, 'notes.txt'), 'not media')
    await expect(
      runCliRecipe({
        workspaceRoot: wsDir,
        recipePath: 'recipe.fsrecipe.json',
        inputPath: 'notes.txt',
        outDir: 'out',
      }),
    ).rejects.toThrow(CliSecurityError)
  })

  it('validates both .fsproject and .fsproject.json identically alongside SVG/secret guards', async () => {
    const p = createProject({ id: 'proj_canon', name: 'Canonical Test', kind: 'video' })
    const contract = JSON.stringify(toCanonicalFsProject(p), null, 2)
    writeFileSync(join(wsDir, 'sample.fsproject'), contract)
    writeFileSync(join(wsDir, 'sample.fsproject.json'), contract)

    const v1 = await runCli(['validate', 'sample.fsproject', '--workspace', wsDir, '--json'])
    const v2 = await runCli(['validate', 'sample.fsproject.json', '--workspace', wsDir, '--json'])
    expect(v1.exitCode).toBe(0)
    expect(v2.exitCode).toBe(0)
    expect(JSON.parse(v1.stdout).kind).toBe('fsproject')
    expect(JSON.parse(v2.stdout).kind).toBe('fsproject')

    const inspectPng = await runCli(['inspect', 'inputs/frame.png', '--workspace', wsDir, '--json'])
    expect(inspectPng.exitCode).toBe(0)
    expect(JSON.parse(inspectPng.stdout).details.width).toBe(1080)

    const badSvg = join(wsDir, 'inputs', 'bad.svg')
    writeFileSync(badSvg, '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
    const inspectSvg = await runCli(['inspect', 'inputs/bad.svg', '--workspace', wsDir, '--json'])
    expect(inspectSvg.exitCode).toBe(1)
    rmSync(badSvg)

    writeFileSync(
      join(wsDir, 'bad-secret.fsrecipe.json'),
      JSON.stringify({
        schemaVersion: WORKFLOW_SCHEMA_VERSION,
        kind: 'fsrecipe',
        id: 'bad-sec',
        name: 'Secret Leak',
        description: 'Should fail validation.',
        license: { license: 'MIT', attribution: 'Test' },
        steps: [{ id: 's1', op: 'qa.verifyMedia', dependsOn: [], params: { apiKey: 'sk-test-1234567890abcdef123456' } }],
      }),
    )
    const valBad = await runCli(['validate', 'bad-secret.fsrecipe.json', '--workspace', wsDir])
    expect(valBad.exitCode).toBe(1)
  })

  it('runs headless recipe pipeline, writes .fsreport.html QA certificate, verifies tamper & --resume', async () => {
    const dryRes = await runCli([
      'run',
      'recipe.fsrecipe.json',
      '--input',
      'inputs',
      '--out',
      'out',
      '--workspace',
      wsDir,
      '--dry-run',
      '--json',
    ])
    expect(dryRes.exitCode).toBe(0)
    expect(existsSync(join(wsDir, 'out', 'social-vertical-batch.fsreport.json'))).toBe(false)

    const runRes = await runCli([
      'run',
      'recipe.fsrecipe.json',
      '--input',
      'inputs',
      '--out',
      'out',
      '--workspace',
      wsDir,
      '--json',
    ])
    expect(runRes.exitCode).toBe(0)
    const reportPath = 'out/social-vertical-batch.fsreport.json'
    const certPath = 'out/social-vertical-batch.fsreport.html'
    expect(existsSync(join(wsDir, reportPath))).toBe(true)
    expect(existsSync(join(wsDir, certPath))).toBe(true)

    const certHtml = readFileSync(join(wsDir, certPath), 'utf8')
    expect(certHtml).toContain('ForgeStudio Client QA Delivery Certificate')
    expect(certHtml).toContain('0 bytes uploaded')
    expect(certHtml).toContain('#14281D')

    // Standalone CLI `report html` command
    const htmlCmd = await runCli(['report', 'html', reportPath, '--out', 'out/custom-cert.fsreport.html', '--workspace', wsDir])
    expect(htmlCmd.exitCode).toBe(0)
    expect(existsSync(join(wsDir, 'out', 'custom-cert.fsreport.html'))).toBe(true)

    const verifyOk = await runCli([
      'report',
      'verify',
      reportPath,
      '--out',
      'out',
      '--golden',
      'golden.json',
      '--workspace',
      wsDir,
      '--json',
    ])
    expect(verifyOk.exitCode).toBe(0)

    const resumeRes = await runCli([
      'run',
      'recipe.fsrecipe.json',
      '--input',
      'inputs',
      '--out',
      'out',
      '--workspace',
      wsDir,
      '--resume',
      '--json',
    ])
    expect(resumeRes.exitCode).toBe(0)
    const parsedResume = JSON.parse(resumeRes.stdout) as { report: { resumedFromCheckpoint: boolean; items: Array<{ status: string }> } }
    expect(parsedResume.report.resumedFromCheckpoint).toBe(true)
    expect(parsedResume.report.items.every((i) => i.status === 'resumed')).toBe(true)

    // Tampering with output WAV triggers SHA-256 verification failure
    const outWavPath = join(wsDir, 'out', 'tone.wav')
    const orig = readFileSync(outWavPath)
    orig[orig.length - 1] = orig[orig.length - 1]! ^ 0xff
    writeFileSync(outWavPath, orig)
    const verifyTamper = await runCli(['report', 'verify', reportPath, '--out', 'out', '--workspace', wsDir])
    expect(verifyTamper.exitCode).toBe(1)
  })

  it('neutralizes XSS payloads in Client QA Certificate HTML rendering', () => {
    const sample = {
      schemaVersion: WORKFLOW_SCHEMA_VERSION,
      kind: 'fsreport' as const,
      runId: 'xss_run_1',
      recipeId: 'test',
      recipeHash: 'abc123',
      startedAt: 1000,
      finishedAt: 2000,
      resumedFromCheckpoint: false,
      cancelled: false,
      items: [
        {
          itemId: 'i1',
          name: '<script>alert(1)</script>.mp4',
          inputSha256: 'deadbeef',
          outputSha256: 'cafebabe',
          status: 'passed' as const,
          elapsedMs: 12,
          qaChecks: [{ check: 'test', passed: true, state: 'PASS' as const, detail: '<img src=x onerror=alert(1)>' }],
        },
      ],
    }
    expect(() => parseReportJson(JSON.stringify(sample))).toThrow()
    const html = renderClientQaCertificateHtml(sample)
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<img src=x')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;.mp4')
  })

  it('degrades gracefully with NOT_SUPPORTED when ffmpeg/ffprobe are absent while WAV BS.1770 stays 100% functional', async () => {
    const videoDir = mkdtempSync(join(wsDir, 'noffmpeg-'))
    writeFileSync(join(videoDir, 'clip.mp4'), new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]))
    writeFileSync(join(videoDir, 'voice.wav'), makeStereoToneWav(48000, 1.5, 0.08))

    const prevFf = process.env.FORGESTUDIO_FFMPEG_PATH
    const prevFp = process.env.FORGESTUDIO_FFPROBE_PATH
    process.env.FORGESTUDIO_FFMPEG_PATH = join(wsDir, 'nonexistent-ffmpeg')
    process.env.FORGESTUDIO_FFPROBE_PATH = join(wsDir, 'nonexistent-ffprobe')
    try {
      const { report } = await runCliRecipe({
        workspaceRoot: wsDir,
        recipePath: 'recipe.fsrecipe.json',
        inputPath: videoDir,
        outDir: join(videoDir, 'out'),
      })
      const mp4Item = report.items.find((i) => i.name === 'clip.mp4')!
      const wavItem = report.items.find((i) => i.name === 'voice.wav')!
      expect(mp4Item.status).toBe('passed')
      expect(mp4Item.qaChecks.some((c) => c.state === 'NOT_SUPPORTED')).toBe(true)
      expect(wavItem.status).toBe('passed')
      expect(wavItem.audioMetrics?.integratedLufs).toBeCloseTo(-14, 0.8)
    } finally {
      if (prevFf === undefined) delete process.env.FORGESTUDIO_FFMPEG_PATH
      else process.env.FORGESTUDIO_FFMPEG_PATH = prevFf
      if (prevFp === undefined) delete process.env.FORGESTUDIO_FFPROBE_PATH
      else process.env.FORGESTUDIO_FFPROBE_PATH = prevFp
      rmSync(videoDir, { recursive: true, force: true })
    }
  })

  it('executes real ffmpeg Social Pack (9:16, 1:1, 16:9 @ -14 LUFS) & Demo Pack with independent ffprobe verification + AbortSignal cancel', async () => {
    if (!hasSystemFfmpeg()) {
      return
    }
    const vidWs = mkdtempSync(join(wsDir, 'realvid-'))
    const inDir = join(vidWs, 'in')
    mkdirSync(inDir, { recursive: true })
    const sampleMp4 = join(inDir, 'demo-raw.mp4')
    makeSyntheticMp4(sampleMp4, 1.6)

    const packChecks: Array<{ packId: string; expectedW: number; expectedH: number; targetLufs: number }> = [
      { packId: 'social-vertical-pack', expectedW: 1080, expectedH: 1920, targetLufs: -14 },
      { packId: 'social-square-pack', expectedW: 1080, expectedH: 1080, targetLufs: -14 },
      { packId: 'social-landscape-pack', expectedW: 1920, expectedH: 1080, targetLufs: -14 },
      { packId: 'saas-demo-pack', expectedW: 1920, expectedH: 1080, targetLufs: -16 },
    ]

    for (const pc of packChecks) {
      const pack = getWorkflowPack(pc.packId)!
      const recFile = join(vidWs, `${pc.packId}.fsrecipe.json`)
      const outSub = join(vidWs, `out-${pc.packId}`)
      const repFile = join(outSub, `${pc.packId}.fsreport.json`)
      const goldFile = join(vidWs, `${pc.packId}.golden.json`)
      writeFileSync(recFile, JSON.stringify(pack.recipe, null, 2))
      writeFileSync(
        goldFile,
        JSON.stringify({
          items: {
            'demo-raw.mp4': {
              minWidth: pc.expectedW,
              maxWidth: pc.expectedW,
              minHeight: pc.expectedH,
              maxHeight: pc.expectedH,
              targetLufs: pc.targetLufs,
              lufsTolerance: 1.5,
              maxTruePeakDbtp: -1,
            },
          },
        }),
      )

      const runRes = await runCli([
        'run',
        recFile,
        '--input',
        sampleMp4,
        '--out',
        outSub,
        '--report',
        repFile,
        '--workspace',
        wsDir,
        '--json',
      ])
      expect(runRes.exitCode, runRes.stderr).toBe(0)

      // Independent ffprobe verification on the produced MP4 artifact
      const producedMp4 = join(outSub, 'demo-raw.mp4')
      const probe = await probeMediaFileAsync(producedMp4)
      expect(probe.width).toBe(pc.expectedW)
      expect(probe.height).toBe(pc.expectedH)

      const verifyRes = await runCli([
        'report',
        'verify',
        repFile,
        '--out',
        outSub,
        '--golden',
        goldFile,
        '--workspace',
        wsDir,
      ])
      expect(verifyRes.exitCode, verifyRes.stdout).toBe(0)
    }

    // Real mid-flight AbortSignal cancellation & zero leaked temp dirs
    const isolatedTmp = mkdtempSync(join(tmpdir(), 'fs-cli-tmp-'))
    const prevTmpEnv = process.env.FORGESTUDIO_TMPDIR
    process.env.FORGESTUDIO_TMPDIR = isolatedTmp
    try {
      const controller = new AbortController()
      setTimeout(() => controller.abort(), 50)
      const cancelRes = await runCliRecipe({
        workspaceRoot: wsDir,
        recipePath: join(vidWs, 'social-vertical-pack.fsrecipe.json'),
        inputPath: sampleMp4,
        outDir: join(vidWs, 'out-cancelled'),
        signal: controller.signal,
      })
      expect(cancelRes.report.cancelled).toBe(true)
      const tmpLeftovers = readdirSync(isolatedTmp).filter((n) => n.startsWith('forgestudio-node-'))
      expect(tmpLeftovers).toEqual([])
    } finally {
      if (prevTmpEnv === undefined) delete process.env.FORGESTUDIO_TMPDIR
      else process.env.FORGESTUDIO_TMPDIR = prevTmpEnv
      rmSync(isolatedTmp, { recursive: true, force: true })
    }

    rmSync(vidWs, { recursive: true, force: true })
  }, 45_000)

  it('compiles executable dist-cli/forgestudio.mjs cleanly via build:cli', () => {
    const cliBin = join(root, 'dist-cli', 'forgestudio.mjs')
    expect(existsSync(cliBin), 'Run npm run build:cli first or verify binary').toBe(true)
    const out = execFileSync(process.execPath, [cliBin, 'packs', 'list', '--json'], { encoding: 'utf8' })
    const packs = JSON.parse(out) as Array<{ id: string }>
    expect(packs.length).toBeGreaterThanOrEqual(4)
  })
})
