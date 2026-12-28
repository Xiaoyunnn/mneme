import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: 'tests',
  testMatch: '*.spec.ts',
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:5173',
    channel: process.env.CI ? 'chromium' : 'chrome',
    deviceScaleFactor: 2,
    launchOptions: { args: ['--disable-gpu'] },
  },
  webServer: [
    { command: 'npm run demo -- --host 127.0.0.1 --strictPort', url: 'http://127.0.0.1:5173' },
    {
      command:
        'VITE_SUPABASE_URL=http://127.0.0.1:54321 VITE_SUPABASE_PUBLISHABLE_KEY=test vite build --outDir .local/browser && vite preview --outDir .local/browser --host 127.0.0.1 --port 5175 --strictPort',
      url: 'http://127.0.0.1:5175',
    },
  ],
})
