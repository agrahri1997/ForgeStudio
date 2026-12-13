/**
 * Lazy studio project helper: allows any studio to render a clean empty state
 * when navigated directly via the rail, creating/persisting a project only when
 * the user imports media or begins real work.
 */
import { createProject, type Project, type ProjectKind, type starterWorkflowSchema } from '@/engine/projects/schema'
import { useProjectStore } from './project-store'
import { uid } from '@/shared/utils'

type StarterId = (typeof starterWorkflowSchema)['options'][number]

const DEFAULT_NAMES: Record<ProjectKind, string> = {
  image: 'Untitled image project',
  video: 'Untitled video project',
  gif: 'Untitled GIF project',
  watermark: 'Watermark Studio',
}

export async function ensureStudioProject(
  kind: ProjectKind,
  opts: { starter?: StarterId; name?: string } = {},
): Promise<Project> {
  const store = useProjectStore.getState()
  if (store.project && store.project.kind === kind) return store.project

  await store.flushSave()
  const project = createProject({
    id: uid('proj'),
    name: opts.name?.trim() || DEFAULT_NAMES[kind],
    kind,
    starter: opts.starter,
  })
  useProjectStore.getState().open(project)
  await useProjectStore.getState().save()
  return project
}
