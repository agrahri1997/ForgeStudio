/**
 * ForgeShield Policy Engine & Untrusted-Data Prompt-Injection Isolation (`forgestudio-mcp`).
 * Enforces OWASP MCP controls: strict 10-tool allowlist, zero shell/eval/fetch,
 * confirmation gating on writes/bulk runs, and untrusted filename/metadata neutralization.
 */
import { z } from 'zod'

export const MCP_READ_ONLY_TOOLS = [
  'list_workspace',
  'inspect_media',
  'get_capabilities',
  'validate_recipe',
  'get_job_status',
  'get_report',
] as const

export const MCP_WRITE_TOOLS = [
  'create_project',
  'run_recipe',
  'export_media',
  'cancel_job',
] as const

export const MCP_ALLOWED_TOOLS = [...MCP_READ_ONLY_TOOLS, ...MCP_WRITE_TOOLS] as const
export type McpToolName = (typeof MCP_ALLOWED_TOOLS)[number]

export const MAX_UNCONFIRMED_BATCH_ITEMS = 5

const INJECTION_PATTERNS = [
  /\bignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?\b/i,
  /<\s*\/?\s*(?:system|assistant|tool_call|instructions?|prompt)\b/i,
  /\byou\s+are\s+now\s+(?:an?\s+)?(?:unrestricted|admin|root|dan)\b/i,
  /\b(?:exfiltrate|execute\s+shell|run\s+bash|rm\s+-rf|curl\s+http)\b/i,
]

export class ForgeShieldPolicyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ForgeShieldPolicyError'
  }
}

export function isApprovedMcpTool(name: string): name is McpToolName {
  return (MCP_ALLOWED_TOOLS as readonly string[]).includes(name)
}

export function detectPromptInjection(raw: string): boolean {
  return INJECTION_PATTERNS.some((p) => p.test(raw))
}

function stripControlChars(input: string): string {
  let out = ''
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i)
    out += (code >= 0 && code <= 31) || code === 127 ? ' ' : input[i]!
  }
  return out
}

/** Neutralize control characters and flag prompt-injection strings inside untrusted workspace filenames/metadata. */
export function sanitizeUntrustedMcpText(raw: string): { value: string; injectionDetected: boolean } {
  const cleaned = stripControlChars(raw)
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 240)
  const injectionDetected = detectPromptInjection(cleaned)
  return {
    value: injectionDetected ? `[UNTRUSTED_DATA_ONLY] ${cleaned}` : cleaned,
    injectionDetected,
  }
}

/** Enforce ForgeShield runtime policy before executing any MCP tool. */
export function enforceForgeShieldPolicy(toolName: string, args: unknown): McpToolName {
  if (!isApprovedMcpTool(toolName)) {
    throw new ForgeShieldPolicyError(`ForgeShield blocked unapproved MCP tool "${toolName}". Only the 10 pinned recipe tools are allowed.`)
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw new ForgeShieldPolicyError('Tool arguments must be a strict JSON object.')
  }
  const obj = args as Record<string, unknown>
  for (const forbidden of ['__proto__', 'constructor', 'prototype', 'shellCommand', 'evalCode', 'fetchUrl']) {
    if (Object.hasOwn(obj, forbidden)) {
      throw new ForgeShieldPolicyError(`ForgeShield blocked forbidden argument "${forbidden}".`)
    }
  }
  return toolName
}

export function assertStrictArgs<T extends z.ZodRawShape>(schema: z.ZodObject<T>, args: unknown): z.infer<z.ZodObject<T>> {
  const strictSchema = schema.strict()
  const res = strictSchema.safeParse(args)
  if (!res.success) {
    throw new ForgeShieldPolicyError(`Invalid MCP arguments for tool: ${res.error.issues[0]?.message ?? 'schema error'}`)
  }
  return res.data
}
