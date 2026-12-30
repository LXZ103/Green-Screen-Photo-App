// Bundles the server into one file for "npm start": dist-server/node.mjs.
// The packages it uses stay in node_modules (the embedded database ships its own files), so run it from this folder.
import { build } from 'esbuild'
import { rmSync } from 'node:fs'

rmSync('dist-server', { recursive: true, force: true })
await build({
  entryPoints: ['server/node.ts'],
  outfile: 'dist-server/node.mjs',
  bundle: true,
  packages: 'external',
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  logLevel: 'warning',
})
console.log('server: dist-server/node.mjs')
