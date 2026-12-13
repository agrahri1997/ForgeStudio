#!/usr/bin/env node
/**
 * Build standalone Node CLI bundle -> dist-cli/forgestudio.mjs (`npx forgestudio`).
 * Adds 0 KB to the browser `dist/` bundle.
 */
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const outDir = join(root, 'dist-cli')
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
    ssr: join(root, 'src', 'cli', 'forgestudio-cli.ts'),
    rollupOptions: {
      output: {
        entryFileNames: 'forgestudio.mjs',
        format: 'es',
      },
    },
  },
})

const cliOut = join(outDir, 'forgestudio.mjs')
const body = readFileSync(cliOut, 'utf8')
if (!body.startsWith('#!/usr/bin/env node')) {
  writeFileSync(cliOut, `#!/usr/bin/env node\n${body}`, 'utf8')
}
console.log(`Built ForgeStudio Node CLI -> ${cliOut}`)
