// The whole API as one Vercel function. The pages themselves are plain files that Vercel serves on its own, all but the ones about a show: their
// shared links look like the show, and only the database knows how. Needs DATABASE_URL (a Postgres address, for example Neon): the embedded database cannot live on a serverless host.
import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import { attachDatabasePool, ipAddress } from '@vercel/functions'
import { createApp, type App } from './app'
import { EXAMPLE_OWNER_PASSWORD, loadConfig, StartError } from './config'
import { staffWithExamplePassword } from './domain/auth'
import { sendWaiting } from './domain/emails'
import { latestFever } from './domain/fever-feed'
import { sweepMarketing } from './domain/marketing'
import { knowPictures, previewAt, previewFor, SHOW_PAGE, tidied } from './domain/preview'
import { forgetAddresses } from './domain/ratelimit'
import { sql } from './db/index'
import { openPostgres } from './db/postgres'
import { withPreview } from './lib/head'
import { errorResponse, forLog, HttpError, json } from './lib/http'
import { sendResponse, toRequest } from './lib/nodehttp'

/** what scripts/build-vercel.mjs laid beside the function, which cannot see the site's files: the built page with the shop's own card in it, and the names of all pictures */
const beside = (name: string): string | null => { try { return readFileSync(join(__dirname, name), 'utf8') } catch { return null } }
const PAGE = beside('index.html'), PICTURES = new Set<string>(JSON.parse(beside('pictures.json') ?? '[]'))
knowPictures(path => PICTURES.has(path))

let connecting: Promise<App> | null = null, starting: Promise<App> | null = null

/** one app for as long as this copy of the function lives, so the database pool is reused between requests */
function connect(): Promise<App> {
  return (connecting ??= (async () => {
    const config = loadConfig()
    if (!config.databaseUrl) throw new StartError('DATABASE_URL is not set')
    // a site on the internet must never make its first owner with the password that is printed in .env.example
    if (config.ownerPassword === EXAMPLE_OWNER_PASSWORD) throw new StartError('OWNER_PASSWORD is the example password: set a long one of your own')
    // Vercel pauses a copy of the function between requests, and a paused copy cannot notice that its database connections have gone stale.
    // attachDatabasePool keeps the copy awake just long enough for idle connections to close first, so every request starts with a live one.
    return createApp(await openPostgres(config.databaseUrl, { idleMs: 5_000, onPool: pool => attachDatabasePool(pool) }), config)
  })().catch(e => { connecting = null; throw e }))
}
/** the same app, with its tables made and looked over: what everything but a page needs */
function start(): Promise<App> {
  return (starting ??= (async () => {
    const app = await connect()
    try {
      await app.ready()
      // nor may an account have it that was made elsewhere: somebody tried the app on their own computer with this database
      const example = await staffWithExamplePassword(app.db)
      if (example.length) throw new StartError(`${example.join(', ')} still ${example.length === 1 ? 'has' : 'have'} the example password, which anyone can look up. Start the app on your own computer with this DATABASE_URL (npm run dev), sign in there and set a password of your own (back office, staff)`)
      return app
    } catch (e) { connecting = null; await app.db.close().catch(() => {}); throw e }
  })().catch(e => { starting = null; throw e }))
}

/**
 * A page about a show, with the show's own card in it. The rest of the page is the same for everybody, so Vercel may keep it for a few minutes. It asks as little as it can,
 * because a program that makes a card may be the first to come by in hours, and it goes out with the shop's own card when the database is away, slow or not set.
 * No security headers here: the hosted rules put them on every address, and two of a kind would be one too many.
 */
async function page(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = req.url || '/', clean = tidied(url)
  let site = ''
  const preview = clean ? null : await previewFor(url.split('?')[0], req.headers['user-agent'], async slug => {
    const { db, config } = await connect(), org = await db.one<{ id: string }>(sql`select id from orgs where slug = ${config.orgSlug}`)
    site = config.publicUrl
    return org ? previewAt(db, org.id, slug, new Date()) : null
  })
  if (clean) res.setHeader('location', clean)
  res.statusCode = clean ? 302 : PAGE ? 200 : 503
  res.setHeader('content-type', PAGE ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8')
  // only a page with the show's own card is kept: the next one to ask may be the phone of the friend the link was sent to
  res.setHeader('cache-control', preview ? 'public, max-age=0, s-maxage=300, stale-while-revalidate=600' : clean || !PAGE ? 'no-store' : 'no-cache')
  res.end(clean ? '' : !PAGE ? 'try again in a moment' : preview ? withPreview(PAGE, preview, site) : PAGE)
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const began = Date.now()
  try {
    if (SHOW_PAGE.test((req.url || '/').split('?')[0])) return await page(req, res)
    const app = await start()
    const { request, ip } = await toRequest(req, app.config.proxies)
    const path = new URL(request.url).pathname
    // Nothing runs here between requests, so Vercel asks for these two once a day each (crons in scripts/build-vercel.mjs). Anybody may: they only send,
    // fetch and forget what is due anyway, say nothing about it, and stop well before the function's own time is up.
    if (path === '/api/cron/emails') {
      await forgetAddresses(app.db, new Date())
      await sendWaiting(app.db, app.config, AbortSignal.timeout(20_000))
      return await sendResponse(res, json({ ok: true }))
    }
    if (path === '/api/cron/fever') {
      // what we promised to delete goes first: a slow answer from fever must not be able to stop that. Fever is asked nothing later than 20 seconds into the call
      await sweepMarketing(app.db, new Date())
      await latestFever(app.db, app.config, Math.max(0, began + 20_000 - Date.now()))
      return await sendResponse(res, json({ ok: true }))
    }
    // the visitor's address from Vercel's own header, which no visitor can write. Nobody is ever "on this computer" here.
    await sendResponse(res, await app.fetch(request, { ip: ipAddress(request) || ip }))
  } catch (e) {
    if (e instanceof HttpError) return sendResponse(res, errorResponse(e))
    console.error('[function]', e instanceof StartError ? e.message : forLog(e))
    if (!res.headersSent) { res.statusCode = 500; res.setHeader('content-type', 'application/json') }
    res.end(JSON.stringify({ error: { code: 'server', message: 'something went wrong on our side' } }))
  }
}
