// Runs the platform on one computer: the API, and the built web app when there is one in dist/.
import { existsSync, realpathSync, statSync } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as createPlainServer, type Server } from 'node:net'
import { extname, join, resolve, sep } from 'node:path'
import type { Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { createApp } from './app'
import { EXAMPLE_OWNER_PASSWORD, loadConfig, loadEnvFile, StartError } from './config'
import { staffWithExamplePassword } from './domain/auth'
import { keepSending } from './domain/emails'
import { latestFever } from './domain/fever-feed'
import { sweepMarketing } from './domain/marketing'
import { knowPictures, previewAt, previewFor, tidied } from './domain/preview'
import { forgetAddresses } from './domain/ratelimit'
import { openDb, sql } from './db/index'
import { SHOP, withPreview } from './lib/head'
import { pageHeaders } from './lib/headers'
import { decoded, errorResponse, forLog, HttpError } from './lib/http'
import { sendResponse, toRequest } from './lib/nodehttp'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json',
}
/** addresses of files, never of a page: when such a file is gone the answer says so, instead of showing a page in its place */
const FILES = /^\/(assets|exhibits|fonts|logo)\/|\.[a-z0-9]+$/i

/** the file an address stands for: one inside the folder of built pages, or null */
function fileAt(folder: string, path: string): string | null {
  const name = decoded(path)
  if (name === undefined || name.includes('\0')) return null
  try {
    const file = realpathSync(join(folder, name))
    return file.startsWith(realpathSync(folder) + sep) && statSync(file).isFile() ? file : null
  } catch { return null }
}

/** the visitor left: in the middle, or before the first byte */
const LEFT = ['ERR_STREAM_PREMATURE_CLOSE', 'ERR_STREAM_UNABLE_TO_PIPE']
/** sends an open file and closes it whatever happens. One that is left open, because its visitor was gone too soon, ends the whole server when Node clears up its memory */
export async function handOut(file: FileHandle, res: Writable): Promise<void> {
  const from = file.createReadStream()
  try { await pipeline(from, res) } catch (e) { if (!LEFT.includes((e as NodeJS.ErrnoException).code ?? '')) throw e } finally { from.destroy() }
}

/** listens, or says in words why that is not possible. Answers false when this computer has no such address (no IPv6). */
const listen = (server: Server, port: number, host?: string): Promise<boolean> => new Promise((done, fail) => {
  const refused = (e: NodeJS.ErrnoException) => host === '::1' && e.code !== 'EADDRINUSE' ? done(false)
    : fail(new StartError(`could not listen on port ${port}: ${e.code === 'EADDRINUSE' ? 'another program is using it. Stop that one, or choose another port with PORT' : e.message}`))
  server.once('error', refused).listen(port, host, () => { server.off('error', refused); done(true) })
})
/** this computer's own two addresses, old style and new: whoever listens only there cannot be reached from another one */
const HERE = ['127.0.0.1', '::1']

/**
 * Does something now, and again and again for as long as the server runs, never twice at the same time.
 * Answers what ends it: nothing new is begun, and what is being done is waited for.
 */
function keepDoing(what: string, everyMs: number, work: () => Promise<void>): () => Promise<void> {
  let round: Promise<void> | null = null, ended = false
  const go = () => { if (!ended) round ??= work().catch(e => console.error(`[${what}]`, forLog(e))).finally(() => { round = null }) }
  go()
  const timer = setInterval(go, everyMs).unref()
  return async () => { ended = true; clearInterval(timer); await round }
}
const HOUR = 3_600_000

/** how long people who are being served when the server is told to stop may take (Docker loses its patience after ten seconds) */
const FINISH_MS = 8_000

async function main(): Promise<void> {
  loadEnvFile(resolve('.env'))
  // First run on a developer's machine: the documented dev-only values. Only when started from the source code ("npm run dev");
  // the built server never reads them, so a real server cannot come up with an owner account whose password is printed in the repository.
  const developing = /\.ts$/.test(process.argv[1] || '')
  if (!existsSync(resolve('.env')) && developing) loadEnvFile(resolve('.env.example'))
  const config = loadConfig()
  const { port } = config
  // the port first: a second start by mistake must end here, before it has touched the database of the one that is running
  for (const host of [undefined, ...HERE]) {
    const probe = createPlainServer(socket => socket.destroy())
    if (await listen(probe, port, host)) await new Promise(done => probe.close(done))
  }

  const db = await openDb({ url: config.databaseUrl, dataDir: resolve(config.dataDir) })
  const app = createApp(db, config)
  const dist = resolve('dist')
  // (while developing the pictures are still where they were made)
  knowPictures(path => [dist, ...(developing ? [resolve('public')] : [])].some(folder => fileAt(folder, path)))
  const servers: Server[] = []
  const answering = new Set<ServerResponse>()
  let stopping = 0
  let knocked = 0
  /** what ends the work that goes on beside the requests: emails, fever's sales, the daily clean-up */
  let ends: (() => Promise<void>)[] = []

  /** the address of this site as the visitor asked for it, unless it is set. One that nobody can read is no reason to keep a page back: it then goes without its picture */
  const siteOf = async (req: IncomingMessage): Promise<string> =>
    config.publicUrl || (/^(GET|HEAD)$/.test(req.method!) ? toRequest(req, config.proxies).then(r => new URL(r.request.url).origin, () => '') : '')
  const page = async (path: string, req: IncomingMessage, res: ServerResponse): Promise<void> => {
    for (const [k, v] of Object.entries(pageHeaders(path, config.adTrackers))) res.setHeader(k, v)
    const clean = tidied(req.url!)
    if (clean) return void res.writeHead(302, { location: clean, 'cache-control': 'no-store' }).end()
    const own = FILES.test(path)
    const file = fileAt(dist, path) ?? (own ? null : fileAt(dist, 'index.html'))   // every other address is a page of the app
    // opened before anything is promised: while "npm run build" runs, the old files are gone and the new ones not there yet
    const opened = file ? await open(file).catch(() => null) : null
    if (!file || !opened) {
      res.writeHead(own ? 404 : 503, { 'content-type': TYPES['.txt'], 'cache-control': 'no-store', ...(own ? {} : { 'retry-after': '2' }) })
      res.end(own ? 'there is no such file' : 'try again in a moment. (If it stays like this, the web app is not built: run "npm run build", or use "npm run dev".)')
      return
    }
    const ext = extname(file)
    res.setHeader('content-type', TYPES[ext] || 'application/octet-stream')
    res.setHeader('cache-control', path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : ext === '.html' ? 'no-cache' : 'public, max-age=3600')
    if (ext !== '.html') return await handOut(opened, res)
    const html = await opened.readFile('utf8').finally(() => opened.close())
    const preview = await previewFor(path, req.headers['user-agent'], async slug => previewAt(db, await app.ready(), slug, new Date()))
    res.end(withPreview(html, preview ?? SHOP, await siteOf(req)))
  }
  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    answering.add(res)
    res.once('close', () => answering.delete(res))
    if (stopping) res.setHeader('connection', 'close')
    try {
      const path = (req.url || '/').split('?')[0]
      if (!path.startsWith('/api/') && !/^\/go\//i.test(path)) return await page(path, req, res)
      const { request, ip, local } = await toRequest(req, config.proxies)
      await sendResponse(res, await app.fetch(request, { ip, local }))
    } catch (e) {
      // a request nobody can read is the sender's mistake, and nothing for the log
      if (e instanceof HttpError) return sendResponse(res, errorResponse(e))
      console.error('[server]', forLog(e))
      if (!res.headersSent) res.statusCode = 500
      res.end()
    }
  }
  /** nobody new, an answer for everybody who is waiting for one, and only then the database is closed */
  const stop = async (code: number): Promise<void> => {
    // one ctrl-C can arrive more than once (npm and tsx pass it on); only another one a moment later means "now"
    if (stopping) { if (Date.now() - stopping > 1_000) process.exit(1); return }
    stopping = Date.now()
    for (const res of answering) if (!res.headersSent) res.setHeader('connection', 'close')
    // whoever is at the door already still gets in: a busy server takes one connection at a time, and closing now would cut off the rest
    for (let before = -1; before !== knocked && Date.now() - stopping < 1_000;) { before = knocked; await sleep(20) }
    for (const s of servers) s.close()
    let busy = true
    void Promise.all(ends.map(end => end())).then(() => { busy = false })
    while ((answering.size || busy) && Date.now() - stopping < FINISH_MS) await sleep(20)
    await db.close().catch(e => console.error('[server]', forLog(e)))
    process.exit(code)
  }

  try {
    // Without PUBLIC_URL, links in emails and QR codes can only be made from what a request says, and anybody can make that up. That is fine
    // while nobody but this computer gets an answer: in development, or as long as an account has the example password. Otherwise it is
    // needed, and that is said before anything is written, so that an empty database stays empty.
    const missing = () => new StartError(`PUBLIC_URL is not set. Links in emails and QR codes are made from it, so a server that other devices can reach does not start without it: set it to the address people open, like https://tickets.example.com (or http://localhost:${port} just to try it here).`)
    if (!config.publicUrl && !developing && config.ownerPassword !== EXAMPLE_OWNER_PASSWORD && !(await staffWithExamplePassword(db).catch(() => [])).length) throw missing()
    await app.ready()
    const example = await staffWithExamplePassword(db)
    const onlyHere = example.length > 0 || (developing && !config.publicUrl)
    if (!config.publicUrl && !onlyHere) throw missing()
    for (const host of onlyHere ? HERE : [undefined]) {
      // (no request may take the server down with it)
      const server = createServer((req, res) => { handle(req, res).catch(e => console.error('[server]', forLog(e))) })
      if (await listen(server, port, host)) servers.push(server.on('connection', () => { knocked++ }).on('error', e => console.error('[server]', forLog(e))))
    }
    console.log(`imagination station tickets: http://localhost:${port}  (${db.engine === 'pglite' ? 'own database in ' + config.dataDir : 'postgres'}, ${config.practice ? 'practice mode' : 'live'}, emails ${config.email.provider === 'resend' ? 'are sent' : 'stay in the back office'})`)
    if (example.length) console.log(`  ${example.join(', ')} still ${example.length === 1 ? 'has' : 'have'} the example password, which anyone can look up. So this server listens on this computer only:\n  do not put a proxy or a tunnel in front of it. To open it to other devices, give ${example.length === 1 ? 'that account' : 'those accounts'} a password of your own (back office, staff)${config.publicUrl ? '' : ', set PUBLIC_URL'} and start again.`)
    else if (onlyHere) console.log('  started from the source code, so it listens on this computer only. Set PUBLIC_URL to open it to other devices.')
    ends = [
      keepSending(db, config),
      keepDoing('fever', HOUR, () => latestFever(db, config)),
      keepDoing('marketing', 24 * HOUR, () => sweepMarketing(db, new Date())),
    ]
    setInterval(() => { forgetAddresses(db, new Date()).catch(e => console.error('[server]', forLog(e))) }, HOUR).unref()
    if (!(await db.one<{ n: number }>(sql`select count(*)::int as n from staff`))?.n) console.log('  nobody can sign in yet: start again with OWNER_EMAIL and OWNER_PASSWORD set to make the first owner account.')
  } catch (e) {
    await db.close().catch(() => {})
    throw e
  }
  process.on('SIGINT', () => void stop(0))
  process.on('SIGTERM', () => void stop(0))
  // whatever nobody thought of still ends with the database closed properly
  process.on('uncaughtException', e => { console.error('[server]', forLog(e)); void stop(1) })
}

if (process.argv[1] && /node\.(ts|mjs|js)$/.test(process.argv[1])) main().catch(e => { console.error(e instanceof StartError ? e.message : forLog(e)); process.exit(1) })
