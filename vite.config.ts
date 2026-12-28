import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
export default defineConfig(({ command, mode }) => ({
  envDir: false,
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom/client', 'react-dom', 'react-router-dom'],
          markdown: ['react-markdown', 'remark-gfm'],
          data: ['zod', 'ts-fsrs', 'idb-keyval'],
          portable: ['fflate', 'yaml'],
        },
      },
    },
  },
  define: { __DEMO__: JSON.stringify(command === 'serve' && mode === 'demo') },
  plugins: [
    react(),
    tailwind(),
    {
      name: 'offline',
      apply: 'build',
      generateBundle(_, bundle) {
        const assets = JSON.stringify(Object.keys(bundle).filter((k) => k.startsWith('assets/')))
        const hash = createHash('sha256').update(assets).digest('hex').slice(0, 12)
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: readFileSync('scripts/sw.js', 'utf8')
            .replace('BUILD_ID', hash)
            .replace('ASSETS', assets),
        })
      },
    },
  ],
}))
