// Prepares a database before anyone uses it: tables, the company, the first owner and the examples.
//   DATABASE_URL=postgres://… OWNER_EMAIL=… OWNER_PASSWORD=… npm run db:setup
// Settings that are not given like that come from .env, as they do for the server (or from the file named with --env-file, and then from nowhere else).
// The server does the same on its first request; running this first means the first visitor does not wait for it.
import { resolve } from 'node:path'
import { createApp } from './app'
import { loadConfig, loadEnvFile, StartError, type Config } from './config'
import { staffWithExamplePassword } from './domain/auth'
import { openDb, sql } from './db/index'
import { forLog } from './lib/http'

/** which database, without the name and password in its address */
function where(config: Config): string {
  if (!config.databaseUrl) return `own database in ${config.dataDir}`
  try { const u = new URL(config.databaseUrl); return `postgres, ${u.pathname.slice(1)} at ${u.host}` } catch { return 'postgres' }
}

async function main(): Promise<void> {
  loadEnvFile(resolve('.env'))
  const config = loadConfig()
  // said before anything is written: the wrong database, or examples nobody wanted, are much easier to stop than to take out again
  console.log(`setting up: ${where(config)}\n  examples: ${config.seedExamples ? `yes, into an empty database${config.seedSales ? ', with three weeks of invented sales' : ''}` : 'no'} · first owner: ${config.ownerEmail && config.ownerPassword ? `${config.ownerEmail}, when there is no staff yet` : 'none (OWNER_EMAIL and OWNER_PASSWORD are not set)'}`)
  const db = await openDb({ url: config.databaseUrl, dataDir: resolve(config.dataDir) })
  try {
    const app = createApp(db, config)
    const started = Date.now()
    const orgId = await app.ready()
    const count = async (table: string) => (await db.one<{ n: number }>(sql`select count(*)::int as n from ${sql.raw(table)} where org_id = ${orgId}`))?.n ?? 0
    console.log(`ready in ${Date.now() - started} ms · ${config.practice ? 'practice mode' : 'live'}`)
    console.log(`  exhibitions ${await count('exhibitions')} · runs ${await count('runs')} · staff ${await count('staff')} · orders ${await count('orders')}`)
    const example = await staffWithExamplePassword(db)
    if (example.length) console.log(`  ${example.join(', ')} ${example.length === 1 ? 'has' : 'have'} the example password: it opens nothing from another computer, and a site on Vercel does not start with it.`)
  } finally {
    await db.close()
  }
}

void main().catch(e => { console.error(e instanceof StartError ? e.message : forLog(e)); process.exit(1) })
