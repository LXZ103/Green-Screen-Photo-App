// Lays the built app out the way Vercel reads it (Build Output API, version 3), ready for "vercel deploy --prebuilt":
//   .vercel/output/static              the pages, pictures and fonts from dist/
//   .vercel/output/functions/api.func  the whole API as one function
//   .vercel/output/config.json         which address goes where, and the security headers
// It is built on this computer, not on Vercel, because the exhibition pictures are made here and are not in the repository.
import { build } from 'esbuild'
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const stop = why => { console.error(why); process.exit(1) }

// Addresses that point at this project but must not show the site: VERCEL_CLOSED_HOSTS=name.vercel.app,other.example
// (for a practice site that lives at an unlisted address, close the project's own guessable one this way).
const closed = (process.env.VERCEL_CLOSED_HOSTS || '').split(',').map(h => h.trim().toLowerCase()).filter(Boolean)
// Without PUBLIC_URL the function makes its links from the project's own address (server/config.ts). When that is the closed one, every link in
// an email and every QR code leads to nothing, and the first to notice would be a guest.
const address = (process.env.PUBLIC_URL || '').trim()
const host = /^https?:\/\/([^/?#@:]+)(:\d+)?\/*$/i.exec(address)?.[1].toLowerCase()
if (!host || closed.includes(host)) {
  stop(`PUBLIC_URL is ${address ? `"${address}"` : 'not set'}${host ? ', an address that VERCEL_CLOSED_HOSTS closes' : ''}. Links in emails and QR codes are made from it: set it to the address people open, with nothing after it, like https://tickets.example.com, here and in the project's settings on Vercel. Then build again.`)
}

if (!existsSync('dist/index.html')) stop('dist/ is missing: run "vite build" first (npm run build:vercel does)')
if (!existsSync('dist/exhibits')) stop('dist/exhibits is missing: run "npm run art" first, then build again')

const out = '.vercel/output'
rmSync(out, { recursive: true, force: true })
mkdirSync(join(out, 'functions/api.func'), { recursive: true })
cpSync('dist', join(out, 'static'), { recursive: true })

await build({
  entryPoints: ['server/vercel.ts'],
  outfile: join(out, 'functions/api.func/index.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  // the embedded database is never used on Vercel, and pg's optional native driver is not installed
  external: ['@electric-sql/pglite', 'pg-native'],
  footer: { js: 'module.exports = module.exports.default;' },
  logLevel: 'warning',
})
// the bundle is CommonJS whatever the package around it says
writeFileSync(join(out, 'functions/api.func/package.json'), JSON.stringify({ type: 'commonjs' }))
writeFileSync(join(out, 'functions/api.func/.vc-config.json'), JSON.stringify({
  runtime: 'nodejs22.x',
  handler: 'index.js',
  launcherType: 'Nodejs',
  shouldAddHelpers: false,
  // send the answer the moment it is written; without this the launcher holds it until nothing at all is left running
  supportsResponseStreaming: true,
  maxDuration: 30,
  regions: [process.env.VERCEL_FUNCTION_REGION || 'iad1'],
}, null, 2))

// the same headers the self-hosted server sends (server/lib/nodehttp.ts), plus: keep search engines away from a practice site
const headers = {
  'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; media-src 'self' blob:; frame-ancestors 'self'; base-uri 'self'; form-action 'self'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'permissions-policy': 'camera=(self), microphone=(), geolocation=()',
  'x-robots-tag': 'noindex, nofollow',
}
if (closed.length) writeFileSync(join(out, 'static/_closed.txt'), 'there is nothing at this address\n')
writeFileSync(join(out, 'static/_missing.txt'), 'there is no such file\n')

// once a day, the most the free plan allows, Vercel asks the function to send the emails that are still waiting (server/vercel.ts)
const cron = '/api/cron/emails'

writeFileSync(join(out, 'config.json'), JSON.stringify({
  version: 3,
  crons: [{ path: cron, schedule: '0 13 * * *' }],
  routes: [
    { src: '/(.*)', headers, continue: true },
    // Vercel asks at the project's own address, also when that one is closed
    { src: cron, has: [{ type: 'header', key: 'user-agent', value: 'vercel-cron/.*' }], dest: '/api' },
    ...closed.map(host => ({ src: '/(.*)', has: [{ type: 'host', value: host.replace(/[.]/g, '\\.') }], dest: '/_closed.txt', status: 404 })),
    { src: '/assets/(.*)', headers: { 'cache-control': 'public, max-age=31536000, immutable' }, continue: true },
    { src: '/(exhibits|fonts|logo)/(.*)', headers: { 'cache-control': 'public, max-age=86400' }, continue: true },
    { src: '/api/(.*)', dest: '/api' },
    { handle: 'filesystem' },
    // A script or picture that is not there (its name changed with the last build) must say so. Shown the page instead, a browser would keep
    // that page under the script's name for a year. What is said here goes over what was said about these addresses above.
    { src: '/(assets|exhibits|fonts|logo)/(.*)', headers: { 'cache-control': 'no-store' }, dest: '/_missing.txt', status: 404 },
    { src: '/(.*)', dest: '/index.html' },   // every other address is a page of the app
  ],
}, null, 2))

const size = dir => readdirSync(dir, { withFileTypes: true }).reduce((n, f) => n + (f.isDirectory() ? size(join(dir, f.name)) : statSync(join(dir, f.name)).size), 0)
const mb = n => (n / 1024 / 1024).toFixed(1) + ' MB'
console.log(`vercel: ${out}  ·  pages ${mb(size(join(out, 'static')))}  ·  function ${mb(size(join(out, 'functions')))}${closed.length ? `  ·  closed: ${closed.join(', ')}` : ''}`)
