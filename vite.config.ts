import type { NormalizedOutputOptions, OutputBundle } from 'rollup'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { type ConfigEnv, defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
export default defineConfig(({ command, mode }: ConfigEnv) => ({
  envDir: false,
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom/client', 'react-dom', 'react-router-dom'],
          data: ['zod', 'ts-fsrs', 'idb-keyval'],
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
      generateBundle(_: NormalizedOutputOptions, bundle: OutputBundle) {
        const assets = JSON.stringify(Object.keys(bundle).filter((k: string) => k.startsWith('assets/')))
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
