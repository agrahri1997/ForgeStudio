/**
 * 1-Click "Export to CI & AI Agent" Generators (Agency Differentiator #3).
 * Produces ready-to-paste:
 *   1. `.github/workflows/forgestudio-qa.yml` (runs headless CLI + uploads QA certificates)
 *   2. Scoped `forgestudio-mcp` client JSON config (`stdio` transport, zero secrets)
 */
import type { FsRecipe } from './schemas'

function sanitizeSlug(raw: string): string {
  const s = raw.replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 64)
  return s || 'forgestudio-recipe'
}

function sanitizeSafePathSegment(raw: string, fallback: string): string {
  const trimmed = raw.trim()
  if (
    !trimmed ||
    trimmed.length > 160 ||
    trimmed.includes('..') ||
    trimmed.startsWith('/') ||
    trimmed.includes('\\') ||
    !/^[a-zA-Z0-9._/-]+$/.test(trimmed)
  ) {
    return fallback
  }
  return trimmed
}

export function generateGithubActionsWorkflowYaml(
  recipe: FsRecipe,
  opts: { recipeFileName?: string; inputDir?: string; outDir?: string } = {},
): string {
  const slug = sanitizeSlug(recipe.id)
  const recipeFile = sanitizeSafePathSegment(opts.recipeFileName ?? `${slug}.fsrecipe.json`, `${slug}.fsrecipe.json`)
  const inputDir = sanitizeSafePathSegment(opts.inputDir ?? 'media-in', 'media-in')
  const outDir = sanitizeSafePathSegment(opts.outDir ?? 'media-out', 'media-out')

  return `name: ForgeStudio Local QA (${slug})

on:
  pull_request:
  workflow_dispatch:

permissions:
  contents: read

jobs:
  media-qa:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: "22"
      - name: Install ffmpeg for video QA
        run: sudo apt-get update && sudo-apt-get install -y ffmpeg || sudo apt-get install -y ffmpeg
      - name: Validate & Run ForgeStudio Recipe
        run: |
          npx --yes forgestudio@2.0.0 validate "${recipeFile}"
          npx --yes forgestudio@2.0.0 run "${recipeFile}" --input "${inputDir}" --out "${outDir}" --report "${outDir}/${slug}.fsreport.json"
          npx --yes forgestudio@2.0.0 report verify "${outDir}/${slug}.fsreport.json" --out "${outDir}"
      - name: Upload Client QA Certificate (.fsreport.html + .fsreport.json)
        if: always()
        uses: actions/upload-artifact@v4
        with:
          name: forgestudio-qa-report-${slug}
          path: |
            ${outDir}/${slug}.fsreport.json
            ${outDir}/${slug}.fsreport.html
`
}

export function generateScopedMcpClientConfig(opts: { workspacePlaceholder?: string } = {}): string {
  const rawWs = (opts.workspacePlaceholder ?? '${workspaceFolder}').trim()
  const ws = !rawWs || /[\0\r\n]/.test(rawWs) || rawWs.length > 240 ? '${workspaceFolder}' : rawWs
  return `${JSON.stringify(
    {
      mcpServers: {
        forgestudio: {
          command: 'npx',
          args: ['-y', 'forgestudio-mcp'],
          env: {
            FORGESTUDIO_WORKSPACE: ws,
          },
          disabledTools: [],
        },
      },
    },
    null,
    2,
  )}\n`
}
