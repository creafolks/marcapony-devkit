import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // A dashboard app is served at the root of its own address and never under a
  // site's `/_apps/<slug>/` path, so assets and the app's own `/api` routes use
  // absolute paths. That is what lets the app have real paths such as
  // `/reservations/123`, which the dashboard keeps in its URL.
  base: '/',
  build: {
    // `marcapony.json` uploads this directory as the app's static assets.
    outDir: 'dist/client',
    emptyOutDir: true,
  },
  server: {
    // `bun run dev` serves the Hono app on 8787; in production the platform
    // routes /api/* to the server instead (see routes.server in marcapony.json).
    proxy: { '/api': 'http://localhost:8787' },
  },
})
