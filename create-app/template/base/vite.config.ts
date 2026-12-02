import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // Relative asset URLs, so the app works on its own host and under a site's
  // `/_apps/<slug>/` address. Call your own server with `api/...`, not `/api/...`.
  // This holds for pages at the app root: with a client router use hash routing
  // or flat paths, because a nested path breaks `./assets/...` under the mount.
  base: './',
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
