/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const CSP_PLACEHOLDER = '<!-- CSP_META -->'
const CSP_PROD = `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self' blob: data:; worker-src 'self' blob:; base-uri 'self'; form-action 'self'; object-src 'none'">`
const CSP_DEV = `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self' blob: data: ws:; worker-src 'self' blob:; base-uri 'self'; form-action 'self'; object-src 'none'">`

function cspInjector(): import('vite').Plugin {
  return {
    name: 'forgestudio-csp',
    transformIndexHtml(html, ctx) {
      const meta = ctx.server ? CSP_DEV : CSP_PROD
      if (!html.includes(CSP_PLACEHOLDER)) throw new Error('CSP placeholder missing from index.html')
      return html.replace(CSP_PLACEHOLDER, meta)
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), cspInjector()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    sourcemap: false,
    modulePreload: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('react-dom') || /[\\/]react[\\/]/.test(id)) return 'vendor-react'
            if (id.includes('mediabunny')) return 'vendor-media'
            if (id.includes('@radix-ui') || id.includes('lucide-react')) return 'vendor-ui'
            return 'vendor-misc'
          }
          if (
            id.includes('/app/ensure-project') ||
            id.includes('/engine/image/render') ||
            id.includes('/engine/video/video-frame') ||
            id.includes('/engine/video/verify') ||
            id.includes('/features/import/sample-media') ||
            id.includes('/features/import/use-import') ||
            id.includes('/features/video-editor/VideoExportDialog')
          ) {
            return 'studio-core'
          }
          return undefined
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    include: ['tests/unit/**/*.test.{ts,tsx}'],
    globals: false,
    reporters: ['default'],
  },
})
