import { defineConfig } from 'vite';

// `npm run dev:web` shows the changes as they are saved and sends the requests to the API that is already running.
export default defineConfig({
  build: { outDir: '../dist/web', emptyOutDir: true, assetsInlineLimit: 0 },
  server: { proxy: { '/api': 'http://localhost:3000' } },
});
