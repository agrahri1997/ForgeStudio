/**
 * Canonical JSON Schema (Draft 2020-12) generator for ForgeStudio Open Workflow
 * Contracts (.fsproject.json, .fsrecipe.json, .fsreport.json, .fsprofile.json, .fstemplate.json).
 */
import { z } from 'zod'
import {
  CANONICAL_CONTRACT_VERSION,
  fsProfileSchema,
  fsProjectContractSchema,
  fsRecipeSchema,
  fsReportSchema,
  fsTemplateSchema,
} from './schemas'

export const CONTRACT_SCHEMA_NAMES = [
  'fsproject',
  'fsrecipe',
  'fsreport',
  'fsprofile',
  'fstemplate',
] as const

export type ContractSchemaName = (typeof CONTRACT_SCHEMA_NAMES)[number]

const SCHEMA_MAP: Record<ContractSchemaName, z.ZodType> = {
  fsproject: fsProjectContractSchema,
  fsrecipe: fsRecipeSchema,
  fsreport: fsReportSchema,
  fsprofile: fsProfileSchema,
  fstemplate: fsTemplateSchema,
}

export function buildCanonicalJsonSchema(name: ContractSchemaName): Record<string, unknown> {
  const schema = SCHEMA_MAP[name]
  const raw = z.toJSONSchema(schema, {
    target: 'draft-2020-12',
    unrepresentable: 'any',
  }) as Record<string, unknown>

  return {
    $id: `https://studio.forgegrowai.com/schemas/${CANONICAL_CONTRACT_VERSION}/${name}.schema.json`,
    title: `ForgeStudio ${name} contract (${CANONICAL_CONTRACT_VERSION})`,
    ...raw,
  }
}

export function buildAllCanonicalJsonSchemas(): Record<ContractSchemaName, Record<string, unknown>> {
  return {
    fsproject: buildCanonicalJsonSchema('fsproject'),
    fsrecipe: buildCanonicalJsonSchema('fsrecipe'),
    fsreport: buildCanonicalJsonSchema('fsreport'),
    fsprofile: buildCanonicalJsonSchema('fsprofile'),
    fstemplate: buildCanonicalJsonSchema('fstemplate'),
  }
}
