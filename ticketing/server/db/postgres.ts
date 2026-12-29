import pg from 'pg'
import { compile, type Db, type Sql } from './index'

// keep answers the same as the embedded engine: whole numbers as numbers
pg.types.setTypeParser(20, v => Number(v))     // bigint
pg.types.setTypeParser(1700, v => Number(v))   // numeric

type Conn = { query(text: string, values?: unknown[]): Promise<{ rows: unknown[]; rowCount: number | null }> }

function wrap(conn: Conn, begin: (<T>(fn: (db: Db) => Promise<T>) => Promise<T>) | null, close: () => Promise<void>): Db {
  const self: Db = {
    engine: 'postgres',
    async query<T>(q: Sql) { const c = compile(q); return (await conn.query(c.text, c.values)).rows as T[] },
    async one<T>(q: Sql) { return (await self.query<T>(q))[0] },
    async run(q: Sql) { const c = compile(q); return (await conn.query(c.text, c.values)).rowCount ?? 0 },
    async exec(text: string) { await conn.query(text) },
    tx<T>(fn: (db: Db) => Promise<T>) { return begin ? begin(fn) : fn(self) },
    close,
  }
  return self
}

/**
 * Two transactions that wait for each other: Postgres stops one of them (40P01), and nothing of that one has happened. So it runs again from its start.
 * That is safe because a transaction here touches nothing but the database: emails, for one, are only written down in it.
 */
const STOPPED = new Set(['40P01', '40001'])
const TRIES = 4

export interface PostgresOptions {
  /** how long a connection nobody is using stays open */
  idleMs?: number
  /** handed the pool as soon as it exists, for hosts that need to know about it (see server/vercel.ts) */
  onPool?: (pool: pg.Pool) => void
}

export async function openPostgres(url: string, opts: PostgresOptions = {}): Promise<Db> {
  // a small pool: on a serverless host every running copy of the app has its own.
  // allowExitOnIdle: connections that are only waiting must never be what keeps a process, or a serverless request, from finishing.
  const pool = new pg.Pool({ connectionString: url, max: 4, idleTimeoutMillis: opts.idleMs ?? 20_000, connectionTimeoutMillis: 10_000, allowExitOnIdle: true })
  pool.on('error', err => console.error('[db] idle connection error:', err.message))
  opts.onPool?.(pool)
  const once = async <T>(fn: (db: Db) => Promise<T>): Promise<T> => {
    const client = await pool.connect()
    try {
      await client.query('begin')
      const out = await fn(wrap(client, null, async () => {}))
      await client.query('commit')
      return out
    } catch (err) {
      try { await client.query('rollback') } catch { /* the connection is gone; nothing to undo */ }
      throw err
    } finally {
      client.release()
    }
  }
  const begin = async <T>(fn: (db: Db) => Promise<T>): Promise<T> => {
    for (let n = 1; ; n++) {
      try { return await once(fn) } catch (err) {
        if (n === TRIES || !STOPPED.has((err as { code?: string } | null)?.code ?? '')) throw err
        await new Promise(done => setTimeout(done, Math.random() * 40 * n))   // not both at the same moment again
      }
    }
  }
  return wrap(pool, begin, () => pool.end())
}
