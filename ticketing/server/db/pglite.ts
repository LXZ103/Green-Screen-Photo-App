import { mkdir } from 'node:fs/promises'
import { compile, type Db, type Sql } from './index'

type Conn = { query(text: string, values?: unknown[]): Promise<{ rows: unknown[]; affectedRows?: number }>; exec(text: string): Promise<unknown> }

function wrap(conn: Conn, begin: (<T>(fn: (db: Db) => Promise<T>) => Promise<T>) | null, close: () => Promise<void>): Db {
  const self: Db = {
    engine: 'pglite',
    async query<T>(q: Sql) { const c = compile(q); return (await conn.query(c.text, c.values)).rows as T[] },
    async one<T>(q: Sql) { return (await self.query<T>(q))[0] },
    async run(q: Sql) { const c = compile(q); return (await conn.query(c.text, c.values)).affectedRows ?? 0 },
    async exec(text: string) { await conn.exec(text) },
    tx<T>(fn: (db: Db) => Promise<T>) { return begin ? begin(fn) : fn(self) },
    close,
  }
  return self
}

/** an embedded Postgres. With a folder it keeps its data there; without one it lives in memory (tests). */
export async function openPglite(dataDir?: string): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite')
  if (dataDir) await mkdir(dataDir, { recursive: true })
  const pg = new PGlite(dataDir)
  await pg.waitReady
  return wrap(pg as unknown as Conn, fn => pg.transaction(t => fn(wrap(t as unknown as Conn, null, async () => {}))) as never, () => pg.close())
}
