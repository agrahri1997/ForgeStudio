/**
 * ForgeStudio application shell.
 * Official product: ForgeStudio by ForgeGrow AI.
 */
import { lazy, Suspense, useEffect, useRef } from 'react'
import { useAppStore, routeForKind } from './app-store'
import { useProjectStore } from './project-store'
import { TooltipRoot } from '@/design-system/components'
import { ProjectHub } from '@/features/project-hub/ProjectHub'
import { StudioHeader } from './StudioHeader'
import { ErrorBoundary } from './ErrorBoundary'
import { TelemetryPill } from './TelemetryPill'
import { House, Image as ImageIcon, Clapperboard, Eraser, Film, Settings, Sun, Moon, Smartphone, Command } from 'lucide-react'

const LazyVideoStudio = lazy(() =>
  import('@/features/video-editor/VideoStudio').then((m) => ({ default: m.VideoStudio })),
)
const LazyImageStudio = lazy(() =>
  import('@/features/image-editor/ImageStudio').then((m) => ({ default: m.ImageStudio })),
)
const LazyWatermarkStudio = lazy(() =>
  import('@/features/watermark/WatermarkStudio').then((m) => ({ default: m.WatermarkStudio })),
)
const LazyGifMaker = lazy(() =>
  import('@/features/gif-maker/GifMaker').then((m) => ({ default: m.GifMaker })),
)
const LazySettingsView = lazy(() =>
  import('@/features/settings/SettingsView').then((m) => ({ default: m.SettingsView })),
)
const LazyTemplateGalleryModal = lazy(() =>
  import('@/features/workflows/TemplateGallery').then((m) => ({ default: m.TemplateGalleryModal })),
)
const LazyRecipeRunnerModal = lazy(() =>
  import('@/features/workflows/RecipeRunnerPanel').then((m) => ({ default: m.RecipeRunnerModal })),
)
const LazyMcpQuickExportModal = lazy(() =>
  import('@/features/workflows/RecipeRunnerPanel').then((m) => ({ default: m.McpQuickExportModal })),
)
const LazyCommandPaletteModal = lazy(() =>
  import('@/features/workflows/CommandPalette').then((m) => ({ default: m.CommandPaletteModal })),
)

export function App() {
  const route = useAppStore((s) => s.route)
  const theme = useAppStore((s) => s.theme)
  const setTheme = useAppStore((s) => s.setTheme)
  const initTheme = useAppStore((s) => s.initTheme)
  const initCapabilities = useAppStore((s) => s.initCapabilities)
  const navigate = useAppStore((s) => s.navigate)
  const project = useProjectStore((s) => s.project)
  const toasts = useAppStore((s) => s.toasts)
  const dismissToast = useAppStore((s) => s.dismissToast)
  const templatesOpen = useAppStore((s) => s.templatesOpen)
  const batchRunnerOpen = useAppStore((s) => s.batchRunnerOpen)
  const mcpExportOpen = useAppStore((s) => s.mcpExportOpen)
  const paletteOpen = useAppStore((s) => s.paletteOpen)
  const setPaletteOpen = useAppStore((s) => s.setPaletteOpen)

  useEffect(() => {
    initTheme()
    void initCapabilities()
    const studio = new URLSearchParams(window.location.search).get('studio')
    if (studio === 'watermark' || studio === 'video' || studio === 'image' || studio === 'gif') {
      navigate({ view: studio })
    }
  }, [initTheme, initCapabilities, navigate])

  /* ---------------------- Global keyboard shortcuts ------------------------ */
  const undo = useProjectStore((s) => s.undo)
  const redo = useProjectStore((s) => s.redo)
  const save = useProjectStore((s) => s.save)
  useEffect(() => {
    const isTyping = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false
      return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable
    }
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        const st = useAppStore.getState()
        st.setPaletteOpen(!st.paletteOpen)
        return
      }
      if (isTyping(e.target)) return
      if (mod && e.key.toLowerCase() === 'z') {
        const store = useProjectStore.getState()
        if (!store.project) return
        e.preventDefault()
        if (e.shiftKey) {
          store.redo()
          toastIfSave('info', 'Redo')
        } else {
          store.undo()
          toastIfSave('info', 'Undo')
        }
      } else if (mod && e.key.toLowerCase() === 'y') {
        const store = useProjectStore.getState()
        if (!store.project) return
        e.preventDefault()
        store.redo()
        toastIfSave('info', 'Redo')
      } else if (mod && e.key.toLowerCase() === 's') {
        const store = useProjectStore.getState()
        if (!store.project) return
        e.preventDefault()
        void store
          .save()
          .then(() => toastIfSave('success', 'Project saved'))
          .catch(() => toastIfSave('error', 'Could not save — storage may be full.'))
      }
    }
    // Local shim: reuses the toast store when present (no-op otherwise).
    const toastIfSave = (kind: 'info' | 'success' | 'error', message: string) => {
      useAppStore.getState().toast(kind, message)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo, redo, save])

  // Opening a project routes to its studio once. Navigating back to the hub
  // afterwards must STICK (the project stays open in the background), so this
  // tracks the project id rather than reacting to every route change.
  const lastOpenedProjectRef = useRef<string | null>(null)
  useEffect(() => {
    const openedId = project?.id ?? null
    if (openedId && openedId !== lastOpenedProjectRef.current) {
      lastOpenedProjectRef.current = openedId
      navigate(routeForKind(project!.kind))
    }
    if (!openedId) lastOpenedProjectRef.current = null
  }, [project, navigate])

  const inStudio = route.view !== 'hub' && route.view !== 'settings'
  const isDarkActive =
    theme === 'dark' || (theme === 'system' && typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches)

  const STUDIO_NAV = [
    ['hub', House, 'Home'],
    ['watermark', Eraser, 'Watermark'],
    ['video', Clapperboard, 'Video'],
    ['image', ImageIcon, 'Image'],
    ['gif', Film, 'GIF'],
  ] as const

  return (
    <TooltipRoot>
      <div className="flex h-full flex-col" style={{ background: 'var(--background)', color: 'var(--foreground)' }}>
        {/* ------------------------- Top bar (Deep Forest Anchor) ------------------------- */}
        <header
          className="safe-top flex min-h-14 shrink-0 items-center gap-2 border-b px-3 pb-1.5 sm:gap-3"
          style={{ borderColor: 'var(--topbar-border)', background: 'var(--topbar-bg)', color: 'var(--topbar-fg)' }}
        >
          <div className={`flex shrink-0 items-center gap-1.5 ${inStudio ? 'max-md:hidden' : ''}`}>
            <button
              className="topbar-btn flex items-center gap-2 px-2 py-1 font-semibold"
              onClick={() => navigate({ view: 'hub' })}
              aria-label="ForgeStudio home"
              style={{ color: 'var(--topbar-fg)' }}
            >
              <picture className="shrink-0">
                <source srcSet="/icons/brand-mark-64.webp" type="image/webp" />
                <img
                  src="/icons/brand-mark-64.png"
                  alt=""
                  width={24}
                  height={24}
                  className="h-6 w-6 rounded-md object-contain"
                  aria-hidden="true"
                />
              </picture>
              <span className="text-[15px] tracking-tight">ForgeStudio</span>
            </button>
            <a
              href="https://www.forgegrowai.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="hidden rounded px-1 py-0.5 text-xs font-normal hover:underline sm:inline"
              style={{ color: 'var(--topbar-muted)' }}
            >
              by ForgeGrow AI
            </a>
          </div>

          {inStudio ? <StudioHeader /> : null}

          <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-1.5">
            <TelemetryPill inStudio={inStudio} />
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="Command palette"
              title="Command palette (Ctrl+K / Cmd+K)"
              className="topbar-btn hidden items-center gap-1 border px-2 py-1 text-xs sm:inline-flex"
              style={{ borderColor: 'var(--topbar-border)', background: 'var(--topbar-pill)', color: 'var(--topbar-fg)' }}
            >
              <Command size={12} aria-hidden /> K
            </button>
            {/* Single-tap compact toggle on mobile (<md) */}
            <button
              type="button"
              onClick={() => setTheme(isDarkActive ? 'light' : 'dark')}
              aria-label={isDarkActive ? 'Light theme' : 'Dark theme'}
              className="topbar-btn flex h-9 w-9 items-center justify-center border md:hidden"
              style={{ borderColor: 'var(--topbar-border)', background: 'var(--topbar-pill)', color: 'var(--topbar-fg)' }}
            >
              {isDarkActive ? <Sun size={15} aria-hidden /> : <Moon size={15} aria-hidden />}
            </button>
            {/* Full 3-mode selector on desktop (md+) */}
            <div
              className="hidden items-center rounded-lg border p-0.5 md:flex"
              style={{ borderColor: 'var(--topbar-border)', background: 'var(--topbar-pill)' }}
              role="group"
              aria-label="Theme"
            >
              {(
                [
                  ['light', Sun, 'Light theme'],
                  ['dark', Moon, 'Dark theme'],
                  ['system', Smartphone, 'System theme'],
                ] as const
              ).map(([mode, Icon, label]) => (
                <button
                  key={mode}
                  onClick={() => setTheme(mode)}
                  aria-label={label}
                  aria-pressed={theme === mode}
                  className="rounded-md px-2 py-1"
                  style={{
                    color: theme === mode ? 'var(--primary-foreground)' : 'var(--topbar-muted)',
                    background: theme === mode ? 'var(--primary)' : 'transparent',
                  }}
                >
                  <Icon size={14} aria-hidden />
                </button>
              ))}
            </div>
            <button
              onClick={() => navigate({ view: 'settings' })}
              aria-label="Settings"
              className="topbar-btn flex h-9 w-9 items-center justify-center"
              style={{
                color: route.view === 'settings' ? 'var(--primary-foreground)' : 'var(--topbar-fg)',
                background: route.view === 'settings' ? 'var(--primary)' : 'transparent',
              }}
            >
              <Settings size={15} aria-hidden />
            </button>
          </div>
        </header>

        {/* ------------------------- Body ------------------------- */}
        <div className="flex min-h-0 flex-1">
          {/* Desktop Left Rail (Deep Forest Anchor) */}
          <nav
            className="flex w-20 shrink-0 flex-col gap-1.5 border-r p-2 max-md:hidden"
            style={{ borderColor: 'var(--topbar-border)', background: 'var(--topbar-bg)' }}
            aria-label="Studios"
          >
            {STUDIO_NAV.map(([view, Icon, label]) => (
              <button
                key={view}
                className="rail-btn"
                data-active={route.view === view}
                onClick={() => {
                  void useProjectStore.getState().flushSave()
                  navigate({ view })
                }}
                aria-current={route.view === view ? 'page' : undefined}
                title={view === 'hub' ? 'Project home' : `Open ${label} studio`}
              >
                <Icon size={18} aria-hidden />
                <span>{label}</span>
              </button>
            ))}
            <div className="mt-auto px-1 pb-1 text-center text-[10px] leading-tight" style={{ color: 'var(--topbar-muted)' }}>
              local-first
              <br />
              MIT licensed
            </div>
          </nav>

          <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <ErrorBoundary onResetToHub={() => navigate({ view: 'hub' })}>
              <Suspense
                fallback={
                  <div className="text-muted flex flex-1 items-center justify-center p-8 text-sm">
                    Loading studio…
                  </div>
                }
              >
                {route.view === 'hub' ? <ProjectHub /> : null}
                {route.view === 'image' ? <LazyImageStudio /> : null}
                {route.view === 'video' ? <LazyVideoStudio /> : null}
                {route.view === 'watermark' ? <LazyWatermarkStudio /> : null}
                {route.view === 'gif' ? <LazyGifMaker /> : null}
                {route.view === 'settings' ? <LazySettingsView /> : null}
              </Suspense>
            </ErrorBoundary>
          </main>
        </div>

        {/* Native Mobile Bottom Tab Bar (<md, 60px + safe-area, frosted glass) */}
        <nav
          className="border-edge glass-dock safe-bottom flex min-h-15 shrink-0 items-center justify-around border-t px-1 pt-1 md:hidden"
          aria-label="Mobile navigation"
        >
          {STUDIO_NAV.map(([view, Icon, label]) => {
            const active = route.view === view
            return (
              <button
                key={view}
                className="flex min-h-12 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1 text-[11px] font-medium active:scale-[0.96]"
                style={{
                  color: active ? 'var(--accent-ink)' : 'var(--muted-foreground)',
                }}
                onClick={() => {
                  void useProjectStore.getState().flushSave()
                  navigate({ view })
                }}
                aria-current={active ? 'page' : undefined}
              >
                <span
                  className="flex h-7 w-11 items-center justify-center rounded-full transition-colors"
                  style={{ background: active ? 'var(--accent-soft)' : 'transparent' }}
                >
                  <Icon size={20} aria-hidden />
                </span>
                <span className={active ? 'font-semibold' : ''}>{label}</span>
              </button>
            )
          })}
        </nav>

        {/* ------------------------- Toasts ------------------------- */}
        <div className="pointer-events-none fixed bottom-16 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 flex-col gap-2 md:bottom-4" role="status" aria-live="polite">
          {toasts.map((t) => (
            <button
              key={t.id}
              onClick={() => dismissToast(t.id)}
              className="pointer-events-auto rounded-lg border p-3 text-left text-sm shadow-lg"
              style={{
                background: 'var(--surface)',
                borderColor:
                  t.kind === 'error'
                    ? 'var(--danger)'
                    : t.kind === 'success'
                      ? 'var(--success)'
                      : t.kind === 'warning'
                        ? 'var(--warning)'
                        : 'var(--border-strong)',
                color: 'var(--foreground)',
              }}
            >
              <span className="mr-2 font-medium capitalize">
                {t.kind === 'error' ? 'Error' : t.kind === 'success' ? 'Done' : t.kind === 'warning' ? 'Note' : 'Info'}
              </span>
              {t.message}
              {t.detail ? (
                <span className="text-muted mt-1 block text-xs">
                  {t.detail}
                </span>
              ) : null}
            </button>
          ))}
        </div>

        <Suspense fallback={null}>
          {templatesOpen ? <LazyTemplateGalleryModal /> : null}
          {batchRunnerOpen ? <LazyRecipeRunnerModal /> : null}
          {mcpExportOpen ? <LazyMcpQuickExportModal /> : null}
          {paletteOpen ? <LazyCommandPaletteModal /> : null}
        </Suspense>
      </div>
    </TooltipRoot>
  )
}
