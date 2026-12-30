import { execFileSync } from 'node:child_process'
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { StartError } from '../config'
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

/** when a process began, as the system tells it, or '' when it does not say. Process ids are used again; an id together with this is not. */
function began(pid: number): string {
  try {
    if (process.platform === 'linux') return readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\) /s, '').split(' ')[19]
    if (process.platform === 'darwin') return execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { LC_ALL: 'C', TZ: 'UTC' } }).trim()
  } catch { /* it ended this moment, or is not ours to see */ }
  return ''
}
function runs(pid: number, since: string): boolean {
  try { process.kill(pid, 0) } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EPERM') return false }
  const now = began(pid)
  return !now || !since || now === since
}

/** how long to wait for a server that is just closing before saying no */
const PATIENCE_MS = 3_000

/**
 * Lets one process at a time into a database folder, and answers how to leave it. The embedded database keeps what it read in memory and
 * writes it back: two of them undo each other's work, and can leave a folder that never opens again. The lock is a file in the folder with
 * the id of the process that is in; one left behind by a process that no longer runs (it crashed, the power went) is taken over.
 */
async function enter(dir: string): Promise<() => void> {
  const file = join(dir, 'open.lock')
  const mine = `${process.pid} ${began(process.pid)}`
  const read = (): string | null => { try { return readFileSync(file, 'utf8') } catch { return null } }
  const until = Date.now() + PATIENCE_MS
  let cleared = false
  for (;;) {
    try {
      writeFileSync(file, mine, { flag: 'wx' })
      // two starts at the same moment may both have cleared an old lock away: only the one whose name stays in it is in
      if (cleared) await sleep(100)
      if (!cleared || read() === mine) return () => { if (read() === mine) unlinkSync(file) }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    }
    const theirs = read()
    if (theirs === null) continue
    const [, pid, since] = /^(\d+) ?(.*)$/.exec(theirs) ?? []
    // (without an id in it, somebody is writing it this moment, or the power went while somebody was)
    const inside = pid ? runs(Number(pid), since) : Date.now() < until
    if (!inside) { if (read() === theirs) { unlinkSync(file); cleared = true } }
    else if (Date.now() < until) await sleep(50)
    else throw new StartError(`the database in ${dir} is open in another process (${pid}), and only one at a time can have it: stop that one first. (If process ${pid} has nothing to do with this, delete ${file}.)`)
  }
}

/** an embedded Postgres. With a folder it keeps its data there, for one process at a time; without one it lives in memory (tests). */
export async function openPglite(dataDir?: string): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite')
  let leave = (): void => {}
  if (dataDir) { await mkdir(dataDir, { recursive: true }); leave = await enter(dataDir) }
  try {
    const pg = new PGlite(dataDir)
    await pg.waitReady
    return wrap(pg as unknown as Conn, fn => pg.transaction(t => fn(wrap(t as unknown as Conn, null, async () => {}))) as never, () => pg.close().finally(leave))
  } catch (e) { leave(); throw e }
}
