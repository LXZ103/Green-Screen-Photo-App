// Runs the platform on one computer: the API, and the built web app when there is one in dist/.
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { extname, join, normalize, resolve } from 'node:path'
import { createApp } from './app'
import { loadConfig } from './config'
import { staffWithExamplePassword } from './domain/auth'
import { openDb, sql } from './db/index'
import { SECURITY_HEADERS, sendResponse, toRequest } from './lib/nodehttp'

/** KEY=value lines from a file, without overriding what is already set */
function loadEnvFile(file: string): void {
  if (!existsSync(file)) return
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line)
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
  }
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json',
}

async function main(): Promise<void> {
  loadEnvFile(resolve('.env'))
  // First run on a developer's machine: the documented dev-only values. Only when started from the source code ("npm run dev");
  // the built server never reads them, so a real server cannot come up with an owner account whose password is printed in the repository.
  if (!existsSync(resolve('.env')) && /\.ts$/.test(process.argv[1] || '')) loadEnvFile(resolve('.env.example'))
  const config = loadConfig()
  const db = await openDb({ url: config.databaseUrl, dataDir: resolve(config.dataDir) })
  const app = createApp(db, config)
  const dist = resolve('dist')
  const hasWeb = existsSync(join(dist, 'index.html'))

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      const path = (req.url || '/').split('?')[0]
      if (path.startsWith('/api/')) {
        const { request, ip } = await toRequest(req, config.trustProxy)
        return await sendResponse(res, await app.fetch(request, { ip }))
      }
      if (!hasWeb) { res.statusCode = 404; res.end('the web app is not built: run "npm run build", or use "npm run dev"'); return }
      for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v)
      let file = normalize(join(dist, decodeURIComponent(path)))
      if (!file.startsWith(dist) || !existsSync(file) || statSync(file).isDirectory()) file = join(dist, 'index.html')   // every other address is a page of the app
      const ext = extname(file)
      res.setHeader('content-type', TYPES[ext] || 'application/octet-stream')
      res.setHeader('cache-control', path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : ext === '.html' ? 'no-cache' : 'public, max-age=3600')
      createReadStream(file).pipe(res)
    } catch (e) {
      console.error('[server]', e)
      if (!res.headersSent) res.statusCode = 500
      res.end()
    }
  }
  const port = Number(process.env.PORT) || 8787
  await app.ready()
  // An account that still has the example password must not be reachable from another computer:
  // until it is changed, the server answers on this computer only (both of its own addresses, old style and new).
  const example = await staffWithExamplePassword(db)
  const servers = (example.length ? ['127.0.0.1', '::1'] : [undefined]).map(host => {
    const server = createServer(handle)
    server.on('error', e => { if (host === '::1') return; console.error(`[server] could not listen on port ${port}:`, (e as Error).message); process.exit(1) })
    server.listen(port, host)
    return server
  })
  console.log(`imagination station tickets: http://localhost:${port}  (${db.engine === 'pglite' ? 'own database in ' + config.dataDir : 'postgres'}, ${config.practice ? 'practice mode' : 'live'})`)
  if (example.length) console.log(`  ${example.join(', ')} can still sign in with the example password, which anyone can look up: this server only answers on this computer.\n  Give ${example.length === 1 ? 'that account' : 'those accounts'} a password of your own (back office, staff) and start again to open it to other devices.`)
  if (!(await db.one<{ n: number }>(sql`select count(*)::int as n from staff`))?.n) console.log('  nobody can sign in yet: start again with OWNER_EMAIL and OWNER_PASSWORD set to make the first owner account.')
  const stop = () => { for (const s of servers) s.close(); void db.close().finally(() => process.exit(0)) }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}

if (process.argv[1] && /node\.(ts|mjs|js)$/.test(process.argv[1])) void main()
