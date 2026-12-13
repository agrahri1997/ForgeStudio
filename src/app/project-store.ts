/**
 * Project store: the currently open project, its edit history,
 * autosave and selection state. All document edits flow through
 * `mutate` / `commitSnapshot` (history-tracked) or `mutateSilently`
 * (no history entry, used for transient state like playhead position).
 */
import { create } from 'zustand'
import type { Project } from '@/engine/projects/schema'
import { saveProject, writeHeartbeat, clearHeartbeat } from '@/engine/projects/io'
import { sharedCommandBus } from '@/engine/commands/bus'
import type { CommandInvocation, PreviewDiffResult, TransactionResult } from '@/engine/commands/types'
import type { CancelToken } from '@/shared/utils'

const HISTORY_LIMIT = 80

interface History {
  past: Project[]
  future: Project[]
}

const history = new Map<string, History>()

export type SaveState = 'saved' | 'dirty' | 'saving' | 'error'

interface ProjectState {
  project: Project | null
  saveState: SaveState
  lastSavedAt: number | null
  /** asset ids selected in the current studio's picker */
  selectedAssetId: string | null
  selectedLayerId: string | null
  selectedClipId: string | null
  recoveryNotice: string | null

  open: (project: Project, recoveryNotice?: string) => void
  close: (opts?: { discard?: boolean }) => void
  mutate: (fn: (draft: Project) => void, opts?: { label?: string }) => void
  mutateSilently: (fn: (draft: Project) => void) => void
  commitSnapshot: (before: Project, fn: (draft: Project) => void) => void
  previewTransaction: (invocations: CommandInvocation[]) => Promise<PreviewDiffResult | null>
  applyTransaction: (invocations: CommandInvocation[], cancelToken?: CancelToken) => Promise<TransactionResult | null>
  undo: () => void
  redo: () => void
  canUndo: () => boolean
  canRedo: () => boolean
  save: () => Promise<void>
  flushSave: () => Promise<void>
  setSaveState: (state: SaveState) => void
  selectAsset: (id: string | null) => void
  selectLayer: (id: string | null) => void
  selectClip: (id: string | null) => void
  markSaved: () => void
}

let autosaveTimer: ReturnType<typeof setTimeout> | null = null
let heartbeatTimer: ReturnType<typeof setInterval> | null = null
let revision = 0
let persistedRevision = 0
let saveQueue: Promise<void> = Promise.resolve()

export const useProjectStore = create<ProjectState>((set, get) => ({
  project: null,
  saveState: 'saved',
  lastSavedAt: null,
  selectedAssetId: null,
  selectedLayerId: null,
  selectedClipId: null,
  recoveryNotice: null,

  open: (project, recoveryNotice) => {
    stopAutosave()
    const prevId = get().project?.id
    if (prevId && prevId !== project.id) history.delete(prevId)
    history.delete(project.id)
    revision++
    persistedRevision = revision
    set({
      project,
      saveState: 'saved',
      lastSavedAt: project.updatedAt,
      selectedAssetId: null,
      selectedLayerId: null,
      selectedClipId: null,
      recoveryNotice: recoveryNotice ?? null,
    })
    writeHeartbeat(project.id)
    heartbeatTimer = setInterval(() => {
      const p = get().project
      if (p) writeHeartbeat(p.id)
    }, 5000)
  },

  close: (opts) => {
    const prev = get().project
    const shouldFlush = !opts?.discard && prev && revision > persistedRevision
    if (shouldFlush) {
      void enqueueSave(prev, revision, set, get).catch(() => undefined)
    }
    stopAutosave()
    clearHeartbeat()
    if (prev) history.delete(prev.id)
    revision++
    persistedRevision = revision
    set({
      project: null,
      saveState: 'saved',
      lastSavedAt: null,
      selectedAssetId: null,
      selectedLayerId: null,
      selectedClipId: null,
      recoveryNotice: null,
    })
  },

  mutate: (fn) => {
    const current = get().project
    if (!current) return
    const draft = structuredClone(current)
    fn(draft)
    const h = history.get(current.id) ?? { past: [], future: [] }
    h.past.push(current)
    if (h.past.length > HISTORY_LIMIT) h.past.shift()
    h.future = []
    history.set(current.id, h)
    revision++
    set({ project: draft, saveState: 'dirty' })
    scheduleAutosave(set, get)
  },

  mutateSilently: (fn) => {
    const current = get().project
    if (!current) return
    const draft = structuredClone(current)
    fn(draft)
    set({ project: draft })
  },

  commitSnapshot: (before, fn) => {
    const current = get().project
    if (!current || current.id !== before.id) return
    const draft = structuredClone(current)
    fn(draft)
    const h = history.get(before.id) ?? { past: [], future: [] }
    h.past.push(before)
    if (h.past.length > HISTORY_LIMIT) h.past.shift()
    h.future = []
    history.set(before.id, h)
    revision++
    set({ project: draft, saveState: 'dirty' })
    scheduleAutosave(set, get)
  },

  previewTransaction: async (invocations) => {
    const current = get().project
    if (!current) return null
    return sharedCommandBus.previewDiff(current, invocations)
  },

  applyTransaction: async (invocations, cancelToken) => {
    const current = get().project
    if (!current) return null
    const startRev = revision
    const res = await sharedCommandBus.runTransaction(current, invocations, cancelToken)
    if (get().project?.id !== current.id || revision !== startRev) {
      return {
        ...res,
        ok: false,
        project: get().project ?? res.beforeSnapshot,
        rolledBackState: true,
        error: 'Concurrent edit invalidated transaction; please retry.',
      }
    }
    if (res.ok && res.changes.length > 0) {
      const h = history.get(current.id) ?? { past: [], future: [] }
      h.past.push(res.beforeSnapshot)
      if (h.past.length > HISTORY_LIMIT) h.past.shift()
      h.future = []
      history.set(current.id, h)
      revision++
      set({ project: res.project, saveState: 'dirty' })
      scheduleAutosave(set, get)
    }
    return res
  },

  undo: () => {
    const current = get().project
    if (!current) return
    const h = history.get(current.id)
    if (!h || h.past.length === 0) return
    const prev = h.past.pop()!
    h.future.push(current)
    revision++
    set({ project: prev, saveState: 'dirty' })
    scheduleAutosave(set, get)
  },

  redo: () => {
    const current = get().project
    if (!current) return
    const h = history.get(current.id)
    if (!h || h.future.length === 0) return
    const next = h.future.pop()!
    h.past.push(current)
    revision++
    set({ project: next, saveState: 'dirty' })
    scheduleAutosave(set, get)
  },

  canUndo: () => {
    const p = get().project
    return !!p && (history.get(p.id)?.past.length ?? 0) > 0
  },

  canRedo: () => {
    const p = get().project
    return !!p && (history.get(p.id)?.future.length ?? 0) > 0
  },

  save: async () => {
    if (autosaveTimer) {
      clearTimeout(autosaveTimer)
      autosaveTimer = null
    }
    const p = get().project
    if (!p) return
    const targetRev = revision
    await enqueueSave(p, targetRev, set, get)
  },

  flushSave: async () => {
    if (autosaveTimer) {
      clearTimeout(autosaveTimer)
      autosaveTimer = null
    }
    const p = get().project
    if (p && revision > persistedRevision) {
      await enqueueSave(p, revision, set, get)
    } else {
      await saveQueue
    }
  },

  setSaveState: (state) => set({ saveState: state }),

  selectAsset: (id) => set({ selectedAssetId: id, selectedLayerId: null }),
  selectLayer: (id) => set({ selectedLayerId: id }),
  selectClip: (id) => set({ selectedClipId: id }),

  markSaved: () => {
    persistedRevision = revision
    set({ saveState: 'saved', lastSavedAt: Date.now() })
  },
}))

function enqueueSave(
  snapshot: Project,
  targetRevision: number,
  set: (partial: Partial<ProjectState>) => void,
  get: () => ProjectState,
): Promise<void> {
  if (get().project?.id === snapshot.id) set({ saveState: 'saving' })
  const run = async () => {
    if (get().project?.id === snapshot.id) set({ saveState: 'saving' })
    try {
      await saveProject(snapshot)
      persistedRevision = Math.max(persistedRevision, targetRevision)
      if (get().project?.id === snapshot.id) {
        set({
          saveState: revision > persistedRevision ? 'dirty' : 'saved',
          lastSavedAt: Date.now(),
        })
      }
    } catch (err) {
      if (get().project?.id === snapshot.id) set({ saveState: 'error' })
      throw err
    }
  }
  const next = saveQueue.then(run, run)
  saveQueue = next.catch(() => undefined)
  return next
}

function scheduleAutosave(
  set: (partial: Partial<ProjectState>) => void,
  get: () => ProjectState,
): void {
  if (autosaveTimer) clearTimeout(autosaveTimer)
  const expectedRevision = revision
  autosaveTimer = setTimeout(() => {
    autosaveTimer = null
    const p = get().project
    if (!p) return
    void enqueueSave(p, expectedRevision, set, get).catch(() => undefined)
  }, 1200)
}

function stopAutosave(): void {
  if (autosaveTimer) {
    clearTimeout(autosaveTimer)
    autosaveTimer = null
  }
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer)
    heartbeatTimer = null
  }
}
