import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The web app lives in web/. While developing, anything under /api goes to the API running next to it.
export default defineConfig({
  root: 'web',
  publicDir: '../public',
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true, target: 'es2020', chunkSizeWarningLimit: 700 },
  server: { port: 5173, strictPort: false, proxy: { '/api': { target: `http://localhost:${process.env.API_PORT || 8787}`, changeOrigin: false } } },
})
