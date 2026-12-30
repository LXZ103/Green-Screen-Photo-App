// The whole API as one Vercel function. The pages themselves are plain files that Vercel serves on its own.
// Needs DATABASE_URL (a Postgres address, for example Neon): the embedded database cannot live on a serverless host.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { attachDatabasePool, ipAddress } from '@vercel/functions'
import { createApp, type App } from './app'
import { EXAMPLE_OWNER_PASSWORD, loadConfig, StartError } from './config'
import { staffWithExamplePassword } from './domain/auth'
import { sendWaiting } from './domain/emails'
import { latestFever } from './domain/fever-feed'
import { sweepMarketing } from './domain/marketing'
import { forgetAddresses } from './domain/ratelimit'
import { openPostgres } from './db/postgres'
import { errorResponse, forLog, HttpError, json } from './lib/http'
import { sendResponse, toRequest } from './lib/nodehttp'

let starting: Promise<App> | null = null

/** one app for as long as this copy of the function lives, so the database pool is reused between requests */
function start(): Promise<App> {
  return (starting ??= (async () => {
    const config = loadConfig()
    if (!config.databaseUrl) throw new StartError('DATABASE_URL is not set')
    // a site on the internet must never make its first owner with the password that is printed in .env.example
    if (config.ownerPassword === EXAMPLE_OWNER_PASSWORD) throw new StartError('OWNER_PASSWORD is the example password: set a long one of your own')
    // Vercel pauses a copy of the function between requests, and a paused copy cannot notice that its database connections have gone stale.
    // attachDatabasePool keeps the copy awake just long enough for idle connections to close first, so every request starts with a live one.
    const db = await openPostgres(config.databaseUrl, { idleMs: 5_000, onPool: pool => attachDatabasePool(pool) })
    try {
      const app = createApp(db, config)
      await app.ready()
      // nor may an account have it that was made elsewhere: somebody tried the app on their own computer with this database
      const example = await staffWithExamplePassword(db)
      if (example.length) throw new StartError(`${example.join(', ')} still ${example.length === 1 ? 'has' : 'have'} the example password, which anyone can look up. Start the app on your own computer with this DATABASE_URL (npm run dev), sign in there and set a password of your own (back office, staff)`)
      return app
    } catch (e) { await db.close().catch(() => {}); throw e }
  })().catch(e => { starting = null; throw e }))
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const began = Date.now()
  try {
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
