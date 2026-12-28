// Prepares a database before anyone uses it: tables, the company, the first owner and the examples.
//   DATABASE_URL=postgres://… OWNER_EMAIL=… OWNER_PASSWORD=… npm run db:setup
// The server does the same on its first request; running this first means the first visitor does not wait for it.
import { resolve } from 'node:path'
import { createApp } from './app'
import { loadConfig } from './config'
import { openDb, sql } from './db/index'

async function main(): Promise<void> {
  const config = loadConfig()
  const db = await openDb({ url: config.databaseUrl, dataDir: resolve(config.dataDir) })
  try {
    const app = createApp(db, config)
    const started = Date.now()
    const orgId = await app.ready()
    const count = async (table: string) => (await db.one<{ n: number }>(sql`select count(*)::int as n from ${sql.raw(table)} where org_id = ${orgId}`))?.n ?? 0
    console.log(`ready in ${Date.now() - started} ms · ${db.engine === 'pglite' ? 'own database in ' + config.dataDir : 'postgres'} · ${config.practice ? 'practice mode' : 'live'}`)
    console.log(`  exhibitions ${await count('exhibitions')} · runs ${await count('runs')} · staff ${await count('staff')} · orders ${await count('orders')}`)
  } finally {
    await db.close()
  }
}

void main().catch(e => { console.error(e); process.exit(1) })
