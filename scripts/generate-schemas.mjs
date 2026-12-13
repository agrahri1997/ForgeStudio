#!/usr/bin/env node
/**
 * Generate version-controlled Draft 2020-12 JSON Schemas under docs/schemas/
 * directly from Zod contracts in src/engine/workflows/json-schemas.ts.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const outDir = join(root, 'docs', 'schemas')
mkdirSync(outDir, { recursive: true })

const server = await createServer({
  configFile: false,
  root,
  logLevel: 'silent',
  server: { middlewareMode: true },
  appType: 'custom',
  resolve: { alias: { '@': join(root, 'src') } },
})

try {
  const mod = await server.ssrLoadModule('/src/engine/workflows/json-schemas.ts')
  const schemas = mod.buildAllCanonicalJsonSchemas()
  for (const [name, schema] of Object.entries(schemas)) {
    const outPath = join(outDir, `${name}.schema.json`)
    writeFileSync(outPath, `${JSON.stringify(schema, null, 2)}\n`, 'utf8')
    console.log(`Wrote ${name}.schema.json (${outPath})`)
  }
} finally {
  await server.close()
}
