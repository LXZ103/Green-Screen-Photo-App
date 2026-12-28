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
  const begin = async <T>(fn: (db: Db) => Promise<T>): Promise<T> => {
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
  return wrap(pool, begin, () => pool.end())
}
