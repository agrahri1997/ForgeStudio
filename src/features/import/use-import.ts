/**
 * File import hook — shared by the project hub and all studios.
 * Handles validation, dedupe, progress, errors and project registration.
 */
import { useCallback, useState } from 'react'
import { importFile, ImportRejectedError, IMPORT_LIMITS } from '@/engine/media/import'
import type { AssetRef } from '@/engine/projects/schema'
import { useProjectStore } from '@/app/project-store'
import { useAppStore } from '@/app/app-store'

export interface ImportSummary {
  imported: AssetRef[]
  deduplicated: number
  rejected: { name: string; reason: string }[]
  warnings: string[]
}

export function useImportFiles() {
  const [importing, setImporting] = useState(false)
  const mutate = useProjectStore((s) => s.mutate)
  const toast = useAppStore((s) => s.toast)

  const importFiles = useCallback(
    async (files: File[], opts: { registerToProject?: boolean } = {}): Promise<ImportSummary> => {
      const summary: ImportSummary = { imported: [], deduplicated: 0, rejected: [], warnings: [] }
      if (files.length > IMPORT_LIMITS.maxFilesAtOnce) {
        files = files.slice(0, IMPORT_LIMITS.maxFilesAtOnce)
        summary.warnings.push(`Only the first ${IMPORT_LIMITS.maxFilesAtOnce} files were processed.`)
      }
      setImporting(true)
      try {
        const existingIds = new Set((useProjectStore.getState().project?.assets ?? []).map((a) => a.id))
        for (const file of files) {
          try {
            const result = await importFile(file)
            if (result.deduplicated) {
              if (existingIds.has(result.ref.id)) {
                summary.deduplicated++
              } else {
                existingIds.add(result.ref.id)
                summary.imported.push(result.ref)
              }
            } else {
              existingIds.add(result.ref.id)
              summary.imported.push(result.ref)
            }
            if (result.warning && !summary.warnings.includes(result.warning)) summary.warnings.push(result.warning)
          } catch (err) {
            const reason =
              err instanceof ImportRejectedError
                ? err.message
                : `Could not read this file${err instanceof Error ? `: ${err.message}` : ''}.`
            summary.rejected.push({ name: file.name, reason })
          }
        }
        if (opts.registerToProject !== false && summary.imported.length > 0) {
          const store = useProjectStore.getState()
          if (store.project) {
            mutate((d) => {
              for (const ref of summary.imported) {
                if (!d.assets.some((a) => a.id === ref.id)) d.assets.push(ref)
              }
            })
          }
        }
      } finally {
        setImporting(false)
      }
      return summary
    },
    [mutate],
  )

  const importAndToast = useCallback(
    async (files: File[], opts?: { registerToProject?: boolean }) => {
      const summary = await importFiles(files, opts)
      if (summary.imported.length > 0) {
        toast('success', `Imported ${summary.imported.length} file${summary.imported.length > 1 ? 's' : ''}.`)
      }
      if (summary.deduplicated > 0) {
        toast('info', `${summary.deduplicated} file${summary.deduplicated > 1 ? 's' : ''} already in this project — reused.`)
      }
      for (const w of summary.warnings) toast('warning', w)
      for (const r of summary.rejected.slice(0, 3)) {
        toast('error', `${r.name}: ${r.reason}`)
      }
      if (summary.rejected.length > 3) {
        toast('error', `${summary.rejected.length - 3} more files could not be imported.`)
      }
      return summary
    },
    [importFiles, toast],
  )

  return { importFiles, importAndToast, importing }
}
