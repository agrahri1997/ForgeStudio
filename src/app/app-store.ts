/**
 * App shell store: routing, theme, capabilities, toasts, project library.
 */
import { create } from 'zustand'
import type { ProjectKind } from '@/engine/projects/schema'
import { detectBasicCapabilities, detectCapabilities, type MediaCapabilities } from '@/engine/capabilities'
import { uid } from '@/shared/utils'

export type Route =
  | { view: 'hub' }
  | { view: 'image' }
  | { view: 'video' }
  | { view: 'gif' }
  | { view: 'watermark' }
  | { view: 'settings' }

export type ThemeMode = 'light' | 'dark' | 'system'

export interface Toast {
  id: string
  kind: 'info' | 'success' | 'warning' | 'error'
  message: string
  /** Optional recovery hint shown under the message. */
  detail?: string
}

interface AppState {
  route: Route
  theme: ThemeMode
  capabilities: MediaCapabilities | null
  toasts: Toast[]
  busyMessage: string | null
  templatesOpen: boolean
  batchRunnerOpen: boolean
  mcpExportOpen: boolean
  paletteOpen: boolean

  navigate: (route: Route) => void
  setTheme: (theme: ThemeMode) => void
  initTheme: () => void
  initCapabilities: () => Promise<void>
  initFullCapabilities: (force?: boolean) => Promise<MediaCapabilities>
  toast: (kind: Toast['kind'], message: string, detail?: string) => void
  dismissToast: (id: string) => void
  setBusy: (message: string | null) => void
  setTemplatesOpen: (open: boolean) => void
  setBatchRunnerOpen: (open: boolean) => void
  setMcpExportOpen: (open: boolean) => void
  setPaletteOpen: (open: boolean) => void
}

const THEME_KEY = 'forgestudio:theme'

function applyTheme(mode: ThemeMode): void {
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
  const dark = mode === 'dark' || (mode === 'system' && prefersDark)
  document.documentElement.classList.toggle('dark', dark)
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', dark ? '#0F1F17' : '#14281D')
}

export const useAppStore = create<AppState>((set, get) => ({
  route: { view: 'hub' },
  theme: 'system',
  capabilities: null,
  toasts: [],
  busyMessage: null,
  templatesOpen: false,
  batchRunnerOpen: false,
  mcpExportOpen: false,
  paletteOpen: false,

  navigate: (route) => set({ route }),

  setTheme: (theme) => {
    localStorage.setItem(THEME_KEY, theme)
    applyTheme(theme)
    set({ theme })
  },

  initTheme: () => {
    const stored = (localStorage.getItem(THEME_KEY) as ThemeMode | null) ?? 'system'
    applyTheme(stored)
    set({ theme: stored })
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      applyTheme(get().theme)
    })
  },

  initCapabilities: async () => {
    const caps = await detectBasicCapabilities()
    set((s) => (s.capabilities?.codecProbed ? {} : { capabilities: caps }))
  },

  initFullCapabilities: async (force = false) => {
    const caps = await detectCapabilities(force)
    set({ capabilities: caps })
    return caps
  },

  toast: (kind, message, detail) => {
    const id = uid('toast')
    set((s) => ({ toasts: [...s.toasts, { id, kind, message, detail }].slice(-2) }))
    const ttl = kind === 'error' ? 9000 : 3200
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
    }, ttl)
  },

  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  setBusy: (message) => set({ busyMessage: message }),
  setTemplatesOpen: (templatesOpen) => set({ templatesOpen }),
  setBatchRunnerOpen: (batchRunnerOpen) => set({ batchRunnerOpen }),
  setMcpExportOpen: (mcpExportOpen) => set({ mcpExportOpen }),
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
}))

/** Route view for a project kind (starter workflow routing). */
export function routeForKind(kind: ProjectKind): Route {
  switch (kind) {
    case 'image':
      return { view: 'image' }
    case 'video':
      return { view: 'video' }
    case 'gif':
      return { view: 'gif' }
    case 'watermark':
      return { view: 'watermark' }
  }
}
