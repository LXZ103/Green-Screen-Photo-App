// The whole API as one Vercel function. The pages themselves are plain files that Vercel serves on its own.
// Needs DATABASE_URL (a Postgres address, for example Neon): the embedded database cannot live on a serverless host.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { attachDatabasePool } from '@vercel/functions'
import { createApp, type App } from './app'
import { EXAMPLE_OWNER_PASSWORD, loadConfig } from './config'
import { openPostgres } from './db/postgres'
import { sendResponse, toRequest } from './lib/nodehttp'

let starting: Promise<App> | null = null

/** one app for as long as this copy of the function lives, so the database pool is reused between requests */
function start(): Promise<App> {
  return (starting ??= (async () => {
    const config = loadConfig()
    if (!config.databaseUrl) throw new Error('DATABASE_URL is not set')
    // a site on the internet must never make its first owner with the password that is printed in .env.example
    if (config.ownerPassword === EXAMPLE_OWNER_PASSWORD) throw new Error('OWNER_PASSWORD is the example password: set a long one of your own')
    // Vercel pauses a copy of the function between requests, and a paused copy cannot notice that its database connections have gone stale.
    // attachDatabasePool keeps the copy awake just long enough for idle connections to close first, so every request starts with a live one.
    const app = createApp(await openPostgres(config.databaseUrl, { idleMs: 5_000, onPool: pool => attachDatabasePool(pool) }), config)
    await app.ready()
    return app
  })().catch(e => { starting = null; throw e }))
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const app = await start()
    const { request, ip } = await toRequest(req, app.config.trustProxy)
    await sendResponse(res, await app.fetch(request, { ip }))
  } catch (e) {
    console.error('[function]', e)
    if (!res.headersSent) { res.statusCode = 500; res.setHeader('content-type', 'application/json') }
    res.end(JSON.stringify({ error: { code: 'server', message: 'something went wrong on our side' } }))
  }
}
