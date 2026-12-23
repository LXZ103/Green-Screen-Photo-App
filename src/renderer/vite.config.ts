// Standalone web build (public demo): `npx vite build` from src/renderer (see docs/WEB-DEMO.md).
// Electron builds use electron.vite.config.ts at the repo root instead (it never ships the in-browser ai files below).
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve, join } from 'path'
import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from 'fs'
import sharp from 'sharp'

/**
 * Web demo only: self-host the in-browser ai cutout. onnxruntime-web (MIT) wasm runtime + the SAME u2netp.onnx model the desktop
 * app ships (Apache-2.0) are served/emitted under ./ort/ and ./models/ — read from node_modules and resources/models, so there is no
 * second copy in git and nothing reaches the Electron renderer build.
 */
function webAiFiles(): Plugin {
  const root = resolve(__dirname, '../..')
  const files: Record<string, string> = {
    'ort/ort-wasm-simd-threaded.wasm': join(root, 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm'),
    'ort/ort-wasm-simd-threaded.mjs': join(root, 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs'),
    'models/u2netp.onnx': join(root, 'resources/models/u2netp.onnx')
  }
  const mime = (f: string) => (f.endsWith('.wasm') ? 'application/wasm' : f.endsWith('.mjs') ? 'text/javascript' : 'application/octet-stream')
  return {
    name: 'web-ai-files',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0].replace(/^\//, '')
        const src = files[url]
        if (!src || !existsSync(src)) return next()
        res.setHeader('Content-Type', mime(url)); res.setHeader('Content-Length', statSync(src).size)
        createReadStream(src).pipe(res)
      })
    },
    generateBundle() {
      for (const [out, src] of Object.entries(files)) {
        if (!existsSync(src)) this.error(`web demo ai file missing: ${src} (run npm install)`)
        this.emitFile({ type: 'asset', fileName: out, source: readFileSync(src) })
      }
    }
  }
}

/**
 * Web demo only: the photo backdrops that come with the desktop app, at screen size. They are read from resources/exhibits (so
 * there is no second copy in git) and served under ./exhibits/ next to an index.json, which the demo's stand-in booth
 * (mockBooth.ts) reads to list the same exhibits and pictures a fresh install shows.
 */
function webExhibits(): Plugin {
  const dir = resolve(__dirname, '../../resources/exhibits')
  const PIC = /\.(jpe?g|png|webp)$/i, SAFE = /^[\w][\w.-]*$/
  const folders = () => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : [])
    .filter(d => d.isDirectory() && SAFE.test(d.name) && existsSync(join(dir, d.name, 'exhibit.json'))).map(d => d.name).sort()
  const pics = (folder: string) => readdirSync(join(dir, folder)).filter(f => PIC.test(f) && SAFE.test(f)).sort()
  /** a 4x6 print is 1800 px on its long side: enough for the demo's finished photo, a third of the weight of the booth's copy */
  const small = (file: string) => sharp(file).resize(1800, 1800, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 78, mozjpeg: true }).toBuffer()
  const index = async () => JSON.stringify(await Promise.all(folders().map(async folder => {
    const sizes: Record<string, [number, number]> = {}
    for (const f of pics(folder)) { const m = await sharp(join(dir, folder, f)).metadata(); sizes[f] = [m.width ?? 1, m.height ?? 1] }
    return { folder, manifest: JSON.parse(readFileSync(join(dir, folder, 'exhibit.json'), 'utf8')), sizes }
  })))
  const ready = new Map<string, Promise<Buffer>>()
  return {
    name: 'web-exhibits',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /^\/exhibits\/(?:(index\.json)|([^/]+)\/(thumbs\/)?([^/]+))$/.exec(decodeURIComponent((req.url ?? '').split('?')[0]))
        if (!m) return next()
        const send = (type: string, body: Buffer | string) => { res.setHeader('Content-Type', type); res.setHeader('Cache-Control', 'no-cache'); res.end(body) }
        if (m[1]) { index().then(j => send('application/json', j), next); return }
        const [, , folder, thumbs, file] = m
        if (!SAFE.test(folder) || !SAFE.test(file) || !PIC.test(file)) return next()
        const src = join(dir, folder, thumbs ? 'thumbs' : '', file)
        if (!existsSync(src)) return next()
        if (thumbs) return send('image/jpeg', readFileSync(src))
        if (!ready.has(src)) ready.set(src, small(src))
        ready.get(src)!.then(b => send('image/jpeg', b), next)
      })
    },
    async generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'exhibits/index.json', source: await index() })
      for (const folder of folders()) for (const f of pics(folder)) {
        this.emitFile({ type: 'asset', fileName: `exhibits/${folder}/${f}`, source: await small(join(dir, folder, f)) })
        const thumb = join(dir, folder, 'thumbs', f.replace(PIC, '') + '.jpg')
        if (existsSync(thumb)) this.emitFile({ type: 'asset', fileName: `exhibits/${folder}/thumbs/${f.replace(PIC, '')}.jpg`, source: readFileSync(thumb) })
      }
    }
  }
}

export default defineConfig({
  root: __dirname,
  base: './',
  plugins: [react(), webAiFiles(), webExhibits()],
  define: { __WEB_DEMO__: 'true' },
  resolve: { alias: { '@webai': resolve(__dirname, 'keying'), '@shared': resolve(__dirname, '../shared'), '@core': resolve(__dirname, '../core') } },
  server: { fs: { allow: [resolve(__dirname, '../..')] } },
  worker: { format: 'es' },
  build: { outDir: resolve(__dirname, '../../dist-web'), emptyOutDir: true }
})
