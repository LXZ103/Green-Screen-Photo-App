import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The web app lives in web/. While developing, anything under /api, and the short links under /go, goes to the API running next to it.
const api = { target: `http://localhost:${process.env.API_PORT || 8787}`, changeOrigin: false }
export default defineConfig({
  root: 'web',
  publicDir: '../public',
  plugins: [react()],
  build: {
    outDir: '../dist', emptyOutDir: true, target: 'es2020', chunkSizeWarningLimit: 700,
    // names that say nothing: an ad blocker that refuses a file called "privacy-….css" would take the whole store away
    rollupOptions: { output: { chunkFileNames: 'assets/[hash].js', assetFileNames: 'assets/[hash][extname]' } },
  },
  server: { port: 5173, strictPort: false, proxy: { '/api': api, '/go/': api } },
})
