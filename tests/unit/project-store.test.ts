// @vitest-environment node
/**
 * Tests for project-store serialized autosave revisions, drag undo coalescing,
 * and discard-on-close lifecycle.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createProject, type Project } from '@/engine/projects/schema'

const saveCalls: { id: string; revName: string; resolve: () => void }[] = []

vi.mock('@/engine/projects/io', () => ({
  saveProject: vi.fn((project: Project) => {
    return new Promise<void>((resolve) => {
      saveCalls.push({ id: project.id, revName: project.name, resolve })
    })
  }),
  writeHeartbeat: vi.fn(),
  clearHeartbeat: vi.fn(),
}))

import { useProjectStore } from '@/app/project-store'

describe('useProjectStore autosave serialization & history', () => {
  beforeEach(() => {
    saveCalls.length = 0
    useProjectStore.getState().close({ discard: true })
  })

  it('tracks dirty revision if a newer edit lands while a save is in flight', async () => {
    const p = createProject({ id: 'p_store_1', name: 'Init', kind: 'image' })
    useProjectStore.getState().open(p)

    useProjectStore.getState().mutate((d) => {
      d.name = 'Rev 1'
    })
    const firstSave = useProjectStore.getState().save()
    expect(useProjectStore.getState().saveState).toBe('saving')
    await Promise.resolve()
    expect(saveCalls).toHaveLength(1)

    // Mutate again BEFORE firstSave finishes resolving
    useProjectStore.getState().mutate((d) => {
      d.name = 'Rev 2'
    })
    expect(useProjectStore.getState().saveState).toBe('dirty')

    saveCalls[0]!.resolve()
    await firstSave
    // Must stay dirty because Rev 2 has not been persisted yet!
    expect(useProjectStore.getState().saveState).toBe('dirty')

    const flush = useProjectStore.getState().flushSave()
    await Promise.resolve()
    expect(saveCalls).toHaveLength(2)
    expect(saveCalls[1]!.revName).toBe('Rev 2')
    saveCalls[1]!.resolve()
    await flush
    expect(useProjectStore.getState().saveState).toBe('saved')
  })

  it('coalesces silent drag moves into a single undo entry via commitSnapshot', () => {
    const p = createProject({ id: 'p_store_2', name: 'Before Drag', kind: 'image' })
    useProjectStore.getState().open(p)
    const before = structuredClone(useProjectStore.getState().project!)

    useProjectStore.getState().mutateSilently((d) => {
      d.name = 'Drag frame 1'
    })
    useProjectStore.getState().mutateSilently((d) => {
      d.name = 'Drag frame 2'
    })
    useProjectStore.getState().commitSnapshot(before, (d) => {
      d.name = 'After Drag'
    })

    expect(useProjectStore.getState().project?.name).toBe('After Drag')
    useProjectStore.getState().undo()
    expect(useProjectStore.getState().project?.name).toBe('Before Drag')
    useProjectStore.getState().redo()
    expect(useProjectStore.getState().project?.name).toBe('After Drag')
  })

  it('does not enqueue an IndexedDB write when closing with { discard: true }', () => {
    const p = createProject({ id: 'p_store_3', name: 'Dirty Wipe', kind: 'image' })
    useProjectStore.getState().open(p)
    useProjectStore.getState().mutate((d) => {
      d.name = 'Modified before wipe'
    })
    useProjectStore.getState().close({ discard: true })
    expect(saveCalls).toHaveLength(0)
    expect(useProjectStore.getState().project).toBeNull()
  })
})
