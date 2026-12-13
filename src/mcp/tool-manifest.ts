/**
 * Exact 10-Tool Schema Manifest & Hash-Pinning for `forgestudio-mcp`.
 * Kept intentionally lean and structured to stay well below `mcp-waste` schema bloat ceilings.
 */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { McpToolName } from './policy'

export interface McpToolDefinition {
  name: McpToolName
  readOnlyHint: boolean
  destructiveHint: boolean
  description: string
  zodSchema: z.ZodObject<z.ZodRawShape>
}

export const TOOL_ARG_SCHEMAS: Record<McpToolName, z.ZodObject<z.ZodRawShape>> = {
  list_workspace: z.object({
    subpath: z.string().max(180).optional(),
  }),
  inspect_media: z.object({
    path: z.string().min(1).max(200),
  }),
  get_capabilities: z.object({}),
  validate_recipe: z.object({
    path: z.string().min(1).max(200),
  }),
  get_job_status: z.object({
    jobId: z.string().min(1).max(80),
  }),
  get_report: z.object({
    path: z.string().min(1).max(200),
    outDir: z.string().max(200).optional(),
  }),
  create_project: z.object({
    path: z.string().min(1).max(200),
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
    name: z.string().min(1).max(120),
    kind: z.enum(['image', 'video', 'gif', 'watermark']),
    confirmOverwrite: z.boolean().optional(),
  }),
  run_recipe: z.object({
    recipePath: z.string().min(1).max(200),
    inputPath: z.string().min(1).max(200),
    outDir: z.string().min(1).max(200),
    profile: z.string().max(80).optional(),
    resume: z.boolean().optional(),
    dryRun: z.boolean().optional(),
    confirmed: z.boolean().optional(),
    async: z.boolean().optional(),
  }),
  export_media: z.object({
    recipePath: z.string().min(1).max(200),
    inputFile: z.string().min(1).max(200),
    outDir: z.string().min(1).max(200),
    confirmed: z.boolean().optional(),
  }),
  cancel_job: z.object({
    jobId: z.string().min(1).max(80),
  }),
}

export const MCP_TOOL_DEFINITIONS: readonly McpToolDefinition[] = [
  { name: 'list_workspace', readOnlyHint: true, destructiveHint: false, description: 'List files inside the approved workspace.', zodSchema: TOOL_ARG_SCHEMAS.list_workspace },
  { name: 'inspect_media', readOnlyHint: true, destructiveHint: false, description: 'Inspect media headers, SHA-256, or contract metadata.', zodSchema: TOOL_ARG_SCHEMAS.inspect_media },
  { name: 'get_capabilities', readOnlyHint: true, destructiveHint: false, description: 'Read local runtime mode and tier limits.', zodSchema: TOOL_ARG_SCHEMAS.get_capabilities },
  { name: 'validate_recipe', readOnlyHint: true, destructiveHint: false, description: 'Validate a .fsrecipe, .fsproject, .fsprofile, or .fstemplate JSON file.', zodSchema: TOOL_ARG_SCHEMAS.validate_recipe },
  { name: 'get_job_status', readOnlyHint: true, destructiveHint: false, description: 'Read status of a tracked local recipe job.', zodSchema: TOOL_ARG_SCHEMAS.get_job_status },
  { name: 'get_report', readOnlyHint: true, destructiveHint: false, description: 'Verify and return a .fsreport.json QA summary.', zodSchema: TOOL_ARG_SCHEMAS.get_report },
  { name: 'create_project', readOnlyHint: false, destructiveHint: false, description: 'Create a validated .fsproject.json inside the workspace.', zodSchema: TOOL_ARG_SCHEMAS.create_project },
  { name: 'run_recipe', readOnlyHint: false, destructiveHint: false, description: 'Execute a validated .fsrecipe.json locally and write .fsreport.json.', zodSchema: TOOL_ARG_SCHEMAS.run_recipe },
  { name: 'export_media', readOnlyHint: false, destructiveHint: false, description: 'Export a single workspace file through an approved recipe.', zodSchema: TOOL_ARG_SCHEMAS.export_media },
  { name: 'cancel_job', readOnlyHint: false, destructiveHint: false, description: 'Cancel an active tracked local job.', zodSchema: TOOL_ARG_SCHEMAS.cancel_job },
]

export function exportMcpToolsListPayload() {
  return MCP_TOOL_DEFINITIONS.map((t) => ({
    name: t.name,
    description: t.description,
    annotations: {
      readOnlyHint: t.readOnlyHint,
      destructiveHint: t.destructiveHint,
    },
    inputSchema: z.toJSONSchema(t.zodSchema.strict(), { target: 'draft-2020-12' }),
  }))
}

export function computeMcpToolsManifestHash(): { hash: string; schemaBytes: number; estimatedTokens: number; toolCount: number } {
  const payload = exportMcpToolsListPayload()
  const json = JSON.stringify(payload)
  const hash = createHash('sha256').update(json).digest('hex')
  const schemaBytes = Buffer.byteLength(json, 'utf8')
  const estimatedTokens = Math.ceil(schemaBytes / 4)
  return { hash, schemaBytes, estimatedTokens, toolCount: payload.length }
}
