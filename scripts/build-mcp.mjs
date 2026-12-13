#!/usr/bin/env node
/**
 * Build standalone OWASP-hardened stdio MCP server -> dist-mcp/forgestudio-mcp.mjs.
 * Also emits docs/schemas/mcp-tools.manifest.json pinning tool schemas + SHA-256 hash.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, createServer } from 'vite'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const outDir = join(root, 'dist-mcp')
rmSync(outDir, { recursive: true, force: true })

await build({
  configFile: false,
  root,
  publicDir: false,
  logLevel: 'silent',
  resolve: { alias: { '@': join(root, 'src') } },
  build: {
    outDir,
    emptyOutDir: true,
    sourcemap: false,
    minify: false,
    ssr: join(root, 'src', 'mcp', 'server.ts'),
    rollupOptions: {
      output: {
        entryFileNames: 'forgestudio-mcp.mjs',
        format: 'es',
      },
    },
  },
})

const mcpOut = join(outDir, 'forgestudio-mcp.mjs')
const body = readFileSync(mcpOut, 'utf8')
if (!body.startsWith('#!/usr/bin/env node')) {
  writeFileSync(mcpOut, `#!/usr/bin/env node\n${body}`, 'utf8')
}

const server = await createServer({
  configFile: false,
  root,
  logLevel: 'silent',
  server: { middlewareMode: true },
  appType: 'custom',
  resolve: { alias: { '@': join(root, 'src') } },
})
try {
  const mod = await server.ssrLoadModule('/src/mcp/tool-manifest.ts')
  const tools = mod.exportMcpToolsListPayload()
  const stats = mod.computeMcpToolsManifestHash()
  const manifestDir = join(root, 'docs', 'schemas')
  mkdirSync(manifestDir, { recursive: true })
  const manifestPath = join(manifestDir, 'mcp-tools.manifest.json')
  const doc = {
    server: 'forgestudio-mcp',
    version: '2.0.0',
    toolCount: stats.toolCount,
    schemaBytes: stats.schemaBytes,
    estimatedTokens: stats.estimatedTokens,
    toolsSha256: stats.hash,
    tools,
  }
  const serialized = `${JSON.stringify(doc, null, 2)}\n`
  writeFileSync(manifestPath, serialized, 'utf8')
  const fileSha = createHash('sha256').update(serialized).digest('hex')
  console.log(`Built forgestudio-mcp -> ${mcpOut} (toolsSha256=${stats.hash.slice(0, 12)}, manifestSha256=${fileSha.slice(0, 12)}, tokens~=${stats.estimatedTokens})`)
} finally {
  await server.close()
}
