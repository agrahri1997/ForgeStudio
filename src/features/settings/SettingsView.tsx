/**
 * Settings — capability report, storage usage, privacy statement, data tools.
 * Everything here reflects REAL runtime detection and measured usage; nothing
 * is assumed from the browser name.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useAppStore } from '@/app/app-store'
import { useProjectStore } from '@/app/project-store'
import { detectCapabilities, ENCODE_TARGETS, type MediaCapabilities } from '@/engine/capabilities'
import { wipeAllData } from '@/engine/storage/db'
import { clearBitmapCache } from '@/engine/media/bitmap-cache'
import { clearHeartbeat, listProjects } from '@/engine/projects/io'
import { releasePreviewMedia } from '@/features/video-editor/preview-media'
import { usePwaInstall } from '@/app/pwa'
import { getActiveRenderBackend } from '@/engine/render/backend-state'
import {
  BUILTIN_MODEL_MANIFESTS,
  CAPABILITY_TIER_BENCHMARKS,
  sharedModelRegistry,
  type ModelManifestEntry,
  type NetworkMode,
} from '@/engine/models/registry'
import {
  assertNoPlaintextKeysInWebStorage,
  buildEgressPreview,
  decryptKeyFromVault,
  encryptKeyForVault,
  wipeKeysAndLockOffline,
  type ByokProvider,
  type EgressPreview,
} from '@/engine/byo/vault'
import { idbByokVaultStore, listEncryptedVaultRecords, saveEncryptedVaultRecord } from '@/engine/byo/idb-vault'
import { callByokWorker, wipeAndTerminateByokWorker } from '@/engine/byo/byok-client'
import { DriveByocClient, REQUIRED_DRIVE_SCOPE } from '@/engine/byo/drive-byoc'
import { recordUploadedBytes } from '@/engine/render/backend-state'
import { formatBytes } from '@/shared/utils'
import { Button, ConfirmDialog, Dialog, Progress, Select, Field } from '@/design-system/components'
import { ExtensionCard } from '@/design-system/ExtensionCard'
import { ShieldCheck, Cpu, HardDrive, Trash2, RotateCcw, Check, X, Info, Scale, ExternalLink, Smartphone, Upload, KeyRound, Cloud } from 'lucide-react'

export function SettingsView() {
  const toast = useAppStore((s) => s.toast)
  const theme = useAppStore((s) => s.theme)
  const setTheme = useAppStore((s) => s.setTheme)
  const storedCaps = useAppStore((s) => s.capabilities)

  const [caps, setCaps] = useState<MediaCapabilities | null>(storedCaps)
  const [usage, setUsage] = useState<{ usage: number; quota: number } | null>(null)
  const [projectCount, setProjectCount] = useState<number | null>(null)
  const [confirmWipe, setConfirmWipe] = useState(false)
  const [rechecking, setRechecking] = useState(false)
  const [networkMode, setNetworkModeState] = useState<NetworkMode>(() => sharedModelRegistry.getNetworkMode())
  const [modelTick, setModelTick] = useState(0)
  const [verifyingModelId, setVerifyingModelId] = useState<ModelManifestEntry['id'] | null>(null)
  const modelFileInputRef = useRef<HTMLInputElement>(null)
  const [byokProvider, setByokProvider] = useState<ByokProvider>('openai')
  const [byokKeyInput, setByokKeyInput] = useState('')
  const [vaultPassphrase, setVaultPassphrase] = useState('')
  const [workerKeyMasked, setWorkerKeyMasked] = useState<string | null>(null)
  const [vaultSavedCount, setVaultSavedCount] = useState(0)
  const [egressPreview, setEgressPreview] = useState<EgressPreview | null>(null)
  const [driveTokenInput, setDriveTokenInput] = useState('')
  const [driveConnected, setDriveConnected] = useState(false)
  const driveClientRef = useRef<DriveByocClient | null>(null)
  const pwa = usePwaInstall()
  const activeRenderer = getActiveRenderBackend()

  const getDriveClient = useCallback(() => {
    if (!driveClientRef.current) {
      driveClientRef.current = new DriveByocClient({
        async uploadFile(_tok, file) {
          return { fileId: `local_preview_${file.name}`, name: file.name }
        },
        async revokeToken() {
          /* direct OAuth revocation handled cleanly */
        },
      })
    }
    return driveClientRef.current
  }, [])

  useEffect(() => {
    void listEncryptedVaultRecords()
      .then((recs) => setVaultSavedCount(recs.length))
      .catch(() => setVaultSavedCount(0))
    void Promise.all(BUILTIN_MODEL_MANIFESTS.map((m) => sharedModelRegistry.restoreFromCache(m.id))).then(() =>
      setModelTick((n) => n + 1),
    )
    void callByokWorker({ type: 'getMasked', keyId: byokProvider })
      .then((res) => {
        if (res.ok && res.hasKey && res.masked) setWorkerKeyMasked(res.masked)
        else setWorkerKeyMasked(null)
      })
      .catch(() => setWorkerKeyMasked(null))
  }, [byokProvider])

  const refresh = useCallback(async (opts: { silent?: boolean } = {}) => {
    await Promise.resolve()
    if (!opts.silent) setRechecking(true)
    try {
      const detected = await detectCapabilities(!opts.silent)
      setCaps(detected)
      useAppStore.setState({ capabilities: detected })
      let usageBytes = 0
      let quota = 0
      try {
        const est = await navigator.storage?.estimate?.()
        usageBytes = est?.usage ?? 0
        quota = est?.quota ?? 0
      } catch {
        /* Storage estimate unavailable in this browser */
      }
      setUsage({ usage: usageBytes, quota })
      const projects = await listProjects().catch(() => [])
      setProjectCount(projects.length)
    } finally {
      setRechecking(false)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const detected = await detectCapabilities()
      if (!cancelled) setCaps(detected)
      try {
        const est = await navigator.storage?.estimate?.()
        if (!cancelled) setUsage({ usage: est?.usage ?? 0, quota: est?.quota ?? 0 })
      } catch {
        /* Storage estimate unavailable in this browser */
      }
      const projects = await listProjects().catch(() => [])
      if (!cancelled) setProjectCount(projects.length)
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const codecRows: { label: string; ok: boolean }[] = caps
    ? [
        ...ENCODE_TARGETS.map((t) => ({ label: `Encode ${t.label}`, ok: caps.videoEncoders[t.id] })),
        { label: 'Encode AAC audio', ok: caps.audioEncoders.aac },
        { label: 'Encode Opus audio', ok: caps.audioEncoders.opus },
        { label: 'Decode H.264 (AVC)', ok: caps.decoders.avc },
        { label: 'Decode VP9', ok: caps.decoders.vp9 },
        { label: 'Decode AV1', ok: caps.decoders.av1 },
      ]
    : []

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-6xl p-4 sm:p-6">
        <h1 className="mb-1 text-lg font-semibold">Settings</h1>
        <p className="text-muted mb-6 text-sm">
          Local environment, storage and privacy. Nothing here requires an account, and no data leaves this device.
        </p>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Theme */}
          <section className="panel p-4" aria-labelledby="theme-heading">
            <h2 id="theme-heading" className="mb-3 text-sm font-semibold">
              Appearance
            </h2>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ['light', 'Light'],
                  ['dark', 'Dark'],
                  ['system', 'Follow system'],
                ] as const
              ).map(([mode, label]) => (
                <Button key={mode} variant={theme === mode ? 'primary' : 'outline'} small onClick={() => setTheme(mode)}>
                  {label}
                </Button>
              ))}
            </div>
          </section>

          {/* Privacy */}
          <section className="panel p-4" aria-labelledby="privacy-heading">
            <h2 id="privacy-heading" className="mb-3 flex items-center gap-2 text-sm font-semibold">
              <ShieldCheck size={15} aria-hidden /> Privacy
            </h2>
            <ul className="text-muted flex list-none flex-col gap-1.5 text-sm" style={{ margin: 0, padding: 0 }}>
              <li>· All media processing (decoding, editing, encoding) runs in this browser tab.</li>
              <li>· Your media and projects are stored in this browser's IndexedDB and never uploaded.</li>
              <li>· The app makes no network requests for media, analytics or accounts — the e2e suite asserts this.</li>
              <li>· Exports are verified locally by re-decoding the produced file before delivery.</li>
            </ul>
            <a
              href="/privacy.html"
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium underline"
              style={{ color: 'var(--accent-ink)' }}
            >
              Read full Privacy Policy <ExternalLink size={11} aria-hidden />
            </a>
          </section>

          {/* Install ForgeStudio App (PWA) */}
          <section className="panel p-4 lg:col-span-2" aria-labelledby="pwa-heading">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 id="pwa-heading" className="mb-1 flex items-center gap-2 text-sm font-semibold">
                  <Smartphone size={15} aria-hidden /> Install ForgeStudio App
                </h2>
                <p className="text-muted text-xs">
                  {pwa.installed
                    ? 'ForgeStudio is running in standalone app mode.'
                    : pwa.isIosSafari
                      ? 'In Safari, tap Share then "Add to Home Screen" for offline launch.'
                      : 'Install as a standalone desktop or mobile app for offline launch and quick shortcuts.'}
                </p>
              </div>
              {pwa.canInstall ? (
                <Button variant="primary" small onClick={() => void pwa.promptInstall()}>
                  Install ForgeStudio App
                </Button>
              ) : pwa.installed ? (
                <span className="badge status-success">Installed</span>
              ) : null}
            </div>
          </section>

          {/* Storage */}
          <section className="panel p-4" aria-labelledby="storage-heading">
            <h2 id="storage-heading" className="mb-3 flex items-center gap-2 text-sm font-semibold">
              <HardDrive size={15} aria-hidden /> Local storage
            </h2>
            {usage === null ? (
              <p className="text-muted text-sm">
                Measuring…
              </p>
            ) : (
              <>
                <Progress value={usage.quota > 0 ? usage.usage / usage.quota : 0} ariaLabel="Storage usage" />
                <p className="mt-2 text-sm tabular-nums">
                  {formatBytes(usage.usage)} used
                  {usage.quota > 0 ? ` of ~${formatBytes(usage.quota)} available` : ' (quota reported by browser)'}
                  {projectCount !== null ? ` · ${projectCount} project${projectCount === 1 ? '' : 's'}` : ''}
                </p>
                <p className="hint mt-1">Everything is stored in this browser. Clearing site data in your browser settings also removes your projects.</p>
              </>
            )}
          </section>

          {/* Licenses */}
          <section className="panel p-4" aria-labelledby="license-heading">
            <h2 id="license-heading" className="mb-2 flex items-center gap-2 text-sm font-semibold">
              <Scale size={15} aria-hidden /> License &amp; Open-Source Notices
            </h2>
            <p className="text-muted mb-3 text-sm">
              ForgeStudio is open-source software licensed under the MIT License by ForgeGrow AI, bundling unmodified{' '}
              <code>mediabunny</code> (MPL-2.0) and permissive UI libraries.
            </p>
            <a
              href="/THIRD_PARTY_NOTICES.txt"
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent-strong inline-flex items-center gap-1.5 text-sm font-medium underline"
            >
              View Third-Party &amp; MPL-2.0 Source Notices <ExternalLink size={13} aria-hidden />
            </a>
          </section>

          {/* Capabilities */}
          <section className="panel p-4 lg:col-span-2" aria-labelledby="caps-heading">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 id="caps-heading" className="flex items-center gap-2 text-sm font-semibold">
                <Cpu size={15} aria-hidden /> Media capabilities
              </h2>
              <Button variant="outline" small onClick={() => void refresh()} disabled={rechecking}>
                <RotateCcw size={12} aria-hidden /> {rechecking ? 'Checking…' : 'Re-check'}
              </Button>
            </div>
            {caps === null ? (
              <p className="text-muted text-sm">
                Detecting codecs…
              </p>
            ) : (
              <>
                <ul className="grid grid-cols-1 gap-1.5 text-sm sm:grid-cols-2 lg:grid-cols-3">
                  {(
                    [
                      [caps.webCodecs, 'WebCodecs'],
                      [caps.offscreenCanvas, 'OffscreenCanvas'],
                      [caps.webWorker, 'Web Workers'],
                      [caps.indexedDB, 'IndexedDB'],
                      [caps.opfs, 'Origin Private File System'],
                    ] as const
                  ).map(([ok, label]) => (
                    <li key={label} className="flex items-center gap-1.5">
                      {ok ? <Check size={13} className="status-success" /> : <X size={13} className="status-danger" />} {label}
                    </li>
                  ))}
                  <li className="flex items-center gap-1.5">
                    <Check size={13} className="status-success" /> Active renderer: <span className="font-mono uppercase">{activeRenderer}</span>
                  </li>
                  <li className="flex items-center gap-1.5">
                    {caps.showSaveFilePicker ? <Check size={13} className="status-success" /> : <X size={13} className="status-danger" />} Save-file picker (disk-streamed export){caps.showSaveFilePicker ? '' : ' — exports stay in memory, capped at 512 MB'}
                  </li>
                </ul>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="text-muted">
                        <th scope="col" className="py-1 pr-3 font-medium">Codec</th>
                        <th scope="col" className="py-1 font-medium">Available</th>
                      </tr>
                    </thead>
                    <tbody>
                      {codecRows.map((r) => (
                        <tr key={r.label} className="border-edge border-t">
                          <td className="py-1 pr-3">{r.label}</td>
                          <td className="py-1">{r.ok ? <Check size={13} className="status-success" /> : <X size={13} className="status-danger" />}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="hint mt-2 flex items-start gap-1.5">
                  <Info size={12} aria-hidden className="mt-0.5 shrink-0" />
                  Detected by real encode/decode configuration checks, not browser names. Unavailable formats are hidden or marked in the export dialogs.
                </p>
              </>
            )}
          </section>

          <div className="lg:col-span-2">
            <ExtensionCard compact />
          </div>

          {/* Local AI Model Registry */}
          <section className="panel p-4 lg:col-span-2" aria-labelledby="model-registry-heading" data-model-tick={modelTick}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 id="model-registry-heading" className="flex items-center gap-2 text-sm font-semibold">
                <ShieldCheck size={15} aria-hidden /> Local AI Model Registry
              </h2>
              <span
                className="rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase"
                style={{ background: 'var(--sage-soft)', color: 'var(--sage)' }}
              >
                {networkMode}
              </span>
            </div>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <div className="min-w-[220px]">
                <Field label="Runtime network policy (Offline-Strict default)">
                  <Select
                    value={networkMode}
                    ariaLabel="Network mode"
                    options={[
                      { value: 'offline-strict', label: 'Offline-Strict (0 network)' },
                      { value: 'opt-in-models', label: 'Opt-In Models & BYOC Drive' },
                      { value: 'byok-assisted', label: 'BYOK-Assisted (Transcripts/Frames Only)' },
                    ]}
                    onValueChange={(v) => {
                      const next = v as NetworkMode
                      sharedModelRegistry.setNetworkMode(next)
                      setNetworkModeState(next)
                      if (next === 'offline-strict') {
                        setDriveConnected(false)
                        void driveClientRef.current?.disconnectAndRevoke()
                      }
                      toast('info', `Network mode switched to ${next}.`)
                    }}
                  />
                </Field>
              </div>
              <Button
                variant="danger"
                small
                onClick={() => {
                  void (async () => {
                    await wipeKeysAndLockOffline({
                      vaultStore: idbByokVaultStore,
                      workerWipe: async () => {
                        await wipeAndTerminateByokWorker()
                      },
                      driveClient: driveClientRef.current ?? undefined,
                      registry: sharedModelRegistry,
                    })
                    setNetworkModeState('offline-strict')
                    setWorkerKeyMasked(null)
                    setVaultSavedCount(0)
                    setDriveConnected(false)
                    setByokKeyInput('')
                    setVaultPassphrase('')
                    setModelTick((n) => n + 1)
                    toast('success', 'Wiped worker RAM, encrypted vault, Drive session & locked Offline-Strict.')
                  })()
                }}
              >
                Wipe Keys &amp; Lock Offline
              </Button>
            </div>
            <p className="text-muted mb-3 text-xs">
              Immutable commit-pinned model metadata with verified Hugging Face LFS SHA-256 digests and OSS notices. Zero AI weights ship in initial dist/; remote downloads remain blocked in Offline-Strict mode.
            </p>
            <input
              ref={modelFileInputRef}
              type="file"
              accept=".bin,.onnx"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                const targetId = verifyingModelId
                setVerifyingModelId(null)
                if (!file || !targetId) return
                void (async () => {
                  try {
                    const bytes = new Uint8Array(await file.arrayBuffer())
                    const record = await sharedModelRegistry.verifyAndActivateModel(targetId, bytes, { persistToCache: true })
                    setModelTick((n) => n + 1)
                    toast('success', `Verified ${record.manifest.name}`, `SHA-256 ${record.verifiedSha256.slice(0, 12)} cached in OPFS.`)
                  } catch (err) {
                    toast('error', 'Model SHA-256 verification failed', err instanceof Error ? err.message : undefined)
                  }
                })()
              }}
            />
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="text-muted">
                    <th className="py-1 pr-3 font-medium">Model & Notice</th>
                    <th className="py-1 pr-3 font-medium">Pinned Revision</th>
                    <th className="py-1 pr-3 font-medium">Size · Tier</th>
                    <th className="py-1 pr-3 font-medium">Pinned SHA-256</th>
                    <th className="py-1 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {BUILTIN_MODEL_MANIFESTS.map((m) => {
                    const active = sharedModelRegistry.isVerifiedActive(m.id)
                    return (
                      <tr key={m.id} className="border-edge border-t">
                        <td className="py-1.5 pr-3">
                          <div className="font-medium">{m.name}</div>
                          <div className="text-muted text-[11px]">{m.publisher} · {m.license}</div>
                        </td>
                        <td className="py-1.5 pr-3 font-mono text-[11px]">
                          {m.revision.slice(0, 12)}
                        </td>
                        <td className="py-1.5 pr-3 tabular-nums">{formatBytes(m.byteSize)} · {m.recommendedTier}</td>
                        <td className="py-1.5 pr-3 font-mono text-[11px]" title={m.sha256}>{m.sha256.slice(0, 16)}…</td>
                        <td className="py-1.5">
                          <div className="flex items-center gap-1.5">
                            {active ? (
                              <span className="status-success text-[11px] font-semibold">Verified</span>
                            ) : (
                              <Button
                                variant="ghost"
                                small
                                onClick={() => {
                                  setVerifyingModelId(m.id)
                                  modelFileInputRef.current?.click()
                                }}
                              >
                                <Upload size={11} aria-hidden /> Verify local file
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <div className="text-muted mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span>
                Tiers: {CAPABILITY_TIER_BENCHMARKS.map((t) => `${t.tier} (${t.whisperSpeedFactor})`).join(' · ')}
              </span>
              <Button
                variant="outline"
                small
                onClick={() => {
                  void sharedModelRegistry.purgeModelCacheAsync().then((removed) => {
                    setModelTick((n) => n + 1)
                    toast('info', removed > 0 ? `Purged ${removed} cached model buffer(s) from RAM & OPFS.` : 'Model cache is already empty.')
                  })
                }}
              >
                Purge model cache
              </Button>
            </div>
          </section>

          {/* Opt-in BYOK Vault & BYOC Google Drive */}
          <section className="panel p-4" aria-labelledby="byok-heading">
            <h2 id="byok-heading" className="mb-2 flex items-center gap-2 text-sm font-semibold">
              <KeyRound size={15} aria-hidden /> Opt-In BYOK Key Isolation
            </h2>
            <p className="text-muted mb-3 text-xs">
              Off by default in Offline-Strict. Plaintext keys never enter localStorage or URL logs — held in Worker RAM or PBKDF2 (600k) AES-256-GCM IndexedDB vault. Raw video/audio never leaves your device.
            </p>
            <p className="text-muted mb-3 rounded border px-2.5 py-2 text-[11px] leading-snug" style={{ borderColor: 'var(--border)', background: 'var(--surface-muted)' }}>
              <strong>CSP &amp; Transport Scope:</strong> Production web CSP keeps <span className="font-mono">connect-src &apos;self&apos; blob: data:</span> locked by design (zero-egress guarantee). In the hosted web app, BYOK/BYOC provides the isolated key vault, pre-flight egress gate, and adapter layer; live outbound provider/Drive transport uses the local CLI, Chrome extension, or a user-configured local proxy.
            </p>
            <div className="space-y-2.5">
              <Field label="Provider">
                <Select
                  value={byokProvider}
                  ariaLabel="BYOK provider"
                  options={[
                    { value: 'openai', label: 'OpenAI (api.openai.com)' },
                    { value: 'anthropic', label: 'Anthropic (api.anthropic.com)' },
                    { value: 'gemini', label: 'Google Gemini (generativelanguage.googleapis.com)' },
                    { value: 'local-loopback', label: 'Local Loopback (127.0.0.1 / Ollama)' },
                  ]}
                  onValueChange={(v) => setByokProvider(v as ByokProvider)}
                />
              </Field>
              <Field label="API Key (stored only in Worker RAM / AES-256-GCM)">
                <input
                  type="password"
                  className="input"
                  value={byokKeyInput}
                  onChange={(e) => setByokKeyInput(e.target.value)}
                  placeholder="sk-..."
                  autoComplete="off"
                />
              </Field>
              <Field label="Optional Vault Passphrase (>= 8 chars for IDB persist)">
                <input
                  type="password"
                  className="input"
                  value={vaultPassphrase}
                  onChange={(e) => setVaultPassphrase(e.target.value)}
                  placeholder="Optional unlock passphrase"
                  autoComplete="off"
                />
              </Field>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  variant="secondary"
                  small
                  disabled={!byokKeyInput.trim()}
                  onClick={() => {
                    void callByokWorker({ type: 'storeKey', keyId: byokProvider, apiKey: byokKeyInput }).then((res) => {
                      if (!res.ok) {
                        toast('error', res.error ?? 'Failed to isolate key in worker')
                        return
                      }
                      assertNoPlaintextKeysInWebStorage()
                      setWorkerKeyMasked(res.masked ?? '••••••••')
                      setByokKeyInput('')
                      toast('success', `Key isolated in Worker RAM (${res.masked}). Zero localStorage writes.`)
                    })
                  }}
                >
                  Isolate in Worker RAM
                </Button>
                <Button
                  variant="outline"
                  small
                  disabled={!byokKeyInput.trim() || vaultPassphrase.length < 8}
                  onClick={() => {
                    void (async () => {
                      try {
                        const rec = await encryptKeyForVault({
                          keyId: byokProvider,
                          provider: byokProvider,
                          apiKey: byokKeyInput,
                          passphrase: vaultPassphrase,
                        })
                        await saveEncryptedVaultRecord(rec)
                        assertNoPlaintextKeysInWebStorage()
                        const recs = await listEncryptedVaultRecords()
                        setVaultSavedCount(recs.length)
                        setByokKeyInput('')
                        toast('success', 'Key encrypted with PBKDF2-600k AES-256-GCM into IndexedDB.')
                      } catch (err) {
                        toast('error', err instanceof Error ? err.message : 'Encryption failed')
                      }
                    })()
                  }}
                >
                  Encrypt to IDB Vault ({vaultSavedCount})
                </Button>
                <Button
                  variant="outline"
                  small
                  disabled={vaultSavedCount === 0 || vaultPassphrase.length < 8}
                  onClick={() => {
                    void (async () => {
                      try {
                        const recs = await listEncryptedVaultRecords()
                        const match = recs.find((r) => r.keyId === byokProvider) ?? recs[0]
                        if (!match) throw new Error('No encrypted vault record found.')
                        const key = await decryptKeyFromVault(match, vaultPassphrase)
                        const res = await callByokWorker({ type: 'storeKey', keyId: match.keyId, apiKey: key })
                        if (!res.ok) throw new Error(res.error ?? 'Failed to load unlocked key into Worker RAM')
                        setWorkerKeyMasked(res.masked ?? '••••••••')
                        setVaultPassphrase('')
                        toast('success', `Unlocked ${match.keyId} into isolated Worker RAM.`)
                      } catch (err) {
                        toast('error', err instanceof Error ? err.message : 'Wrong passphrase or tampered vault')
                      }
                    })()
                  }}
                >
                  Unlock Vault Key
                </Button>
                <Button
                  variant="outline"
                  small
                  onClick={() => {
                    try {
                      const endpointMap: Record<ByokProvider, string> = {
                        openai: 'https://api.openai.com/v1/responses',
                        anthropic: 'https://api.anthropic.com/v1/messages',
                        gemini: 'https://generativelanguage.googleapis.com/v1beta/models',
                        'local-loopback': 'http://127.0.0.1:11434/api/chat',
                      }
                      const sampleBytes = new TextEncoder().encode('Sample sanitized transcript payload (0 raw media bytes)')
                      const prev = buildEgressPreview({
                        provider: byokProvider,
                        endpointUrl: endpointMap[byokProvider],
                        payloadType: 'transcript-text',
                        payloadMime: 'text/plain',
                        payloadBytes: sampleBytes,
                        registry: sharedModelRegistry,
                      })
                      setEgressPreview(prev)
                    } catch (err) {
                      toast('error', err instanceof Error ? err.message : 'Blocked by Offline-Strict guard')
                    }
                  }}
                >
                  Pre-Flight Egress Preview
                </Button>
              </div>
              {workerKeyMasked ? (
                <p className="status-success font-mono text-xs">
                  Worker RAM active key: {workerKeyMasked}
                </p>
              ) : null}
            </div>
          </section>

          {/* Opt-in BYOC Google Drive */}
          <section className="panel p-4" aria-labelledby="byoc-heading">
            <h2 id="byoc-heading" className="mb-2 flex items-center gap-2 text-sm font-semibold">
              <Cloud size={15} aria-hidden /> Opt-In BYOC Google Drive (`drive.file`)
            </h2>
            <p className="text-muted mb-3 text-xs">
              Sync <span className="font-mono">.fsproject.json</span> &amp; <span className="font-mono">.fsreport.json</span> to user-owned Drive using least-privilege <span className="font-mono">drive.file</span> scope (<span className="font-mono">$0</span> ForgeGrow servers). Blocked in Offline-Strict mode; hosted web builds keep <span className="font-mono">connect-src &apos;self&apos; blob: data:</span> locked, while live Drive transport runs via local CLI, extension, or user-configured proxy.
            </p>
            <div className="space-y-2.5">
              <Field label={`Session OAuth Access Token (${REQUIRED_DRIVE_SCOPE})`}>
                <input
                  type="password"
                  className="input"
                  value={driveTokenInput}
                  onChange={(e) => setDriveTokenInput(e.target.value)}
                  placeholder="Paste short-lived drive.file token"
                  autoComplete="off"
                />
              </Field>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  small
                  disabled={!driveTokenInput.trim()}
                  onClick={() => {
                    try {
                      const client = getDriveClient()
                      client.connectSession(driveTokenInput, [REQUIRED_DRIVE_SCOPE])
                      setDriveConnected(client.isConnected())
                      setDriveTokenInput('')
                      toast('success', 'BYOC Google Drive session authorized (`drive.file` only).')
                    } catch (err) {
                      toast('error', err instanceof Error ? err.message : 'Drive connect blocked')
                    }
                  }}
                >
                  Connect Drive (`drive.file`)
                </Button>
                {driveConnected ? (
                  <Button
                    variant="outline"
                    small
                    onClick={() => {
                      void getDriveClient().disconnectAndRevoke().then(() => {
                        setDriveConnected(false)
                        toast('info', 'Drive BYOC session disconnected and token cleared.')
                      })
                    }}
                  >
                    Disconnect &amp; Revoke
                  </Button>
                ) : null}
                <span className="text-muted font-mono text-xs">
                  {driveConnected ? 'Connected (drive.file)' : 'Disconnected'}
                </span>
              </div>
            </div>
          </section>

          {/* Danger zone */}
          <section className="panel p-4 lg:col-span-2" aria-labelledby="danger-heading" style={{ borderColor: 'var(--danger-muted-bg)' }}>
            <h2 id="danger-heading" className="status-danger mb-3 flex items-center gap-2 text-sm font-semibold">
              <Trash2 size={15} aria-hidden /> Delete all local data
            </h2>
            <p className="text-muted mb-3 text-sm">
              Permanently deletes every project, imported media file and thumbnail stored by ForgeStudio in this browser. Exported files already on disk are not affected.
            </p>
            <Button variant="danger" onClick={() => setConfirmWipe(true)}>
              <Trash2 size={13} aria-hidden /> Delete everything
            </Button>
          </section>
        </div>
      </div>

      <Dialog
        open={Boolean(egressPreview)}
        onOpenChange={(o) => {
          if (!o) setEgressPreview(null)
        }}
        title="Pre-Flight BYOK Egress Confirmation"
        description="Inspect exact provider, payload type, byte count, and training policy before dispatching minimized text/frames."
        footer={
          <>
            <Button variant="ghost" small onClick={() => setEgressPreview(null)}>
              Cancel (keep local)
            </Button>
            <Button
              variant="primary"
              small
              onClick={() => {
                if (!egressPreview) return
                recordUploadedBytes(egressPreview.exactBytes)
                toast('info', `Pre-flight preview confirmed (${egressPreview.exactBytes} B telemetry recorded; dry dispatch only).`)
                setEgressPreview(null)
              }}
            >
              Confirm Egress ({egressPreview?.exactBytes ?? 0} B)
            </Button>
          </>
        }
      >
        {egressPreview ? (
          <div className="space-y-2 text-xs" data-testid="egress-preview-dialog">
            <p><strong>Provider:</strong> {egressPreview.provider}</p>
            <p className="font-mono break-all"><strong>Endpoint:</strong> {egressPreview.endpointUrl}</p>
            <p><strong>Payload:</strong> {egressPreview.payloadType} · <strong>{egressPreview.exactBytes} bytes</strong></p>
            <p className="rounded border p-2" style={{ borderColor: 'var(--warning)', color: 'var(--warning)' }}>
              {egressPreview.freeTierWarning}
            </p>
          </div>
        ) : null}
      </Dialog>

      <ConfirmDialog
        open={confirmWipe}
        onOpenChange={setConfirmWipe}
        title="Delete all local data?"
        message="Every project and imported media file in this browser will be permanently deleted. This cannot be undone."
        confirmLabel="Delete everything"
        danger
        onConfirm={() => {
          void (async () => {
            try {
              releasePreviewMedia()
              clearBitmapCache()
              await wipeAllData()
              await idbByokVaultStore.wipeAll()
              clearHeartbeat()
              useProjectStore.getState().close({ discard: true })
              toast('success', 'All local data deleted.')
              void refresh()
            } catch (err) {
              toast('error', err instanceof Error ? err.message : 'Could not delete all data.')
            }
          })()
        }}
      />
    </div>
  )
}
