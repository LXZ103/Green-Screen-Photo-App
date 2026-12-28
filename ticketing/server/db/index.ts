// One small database interface with two engines behind it:
//   - Postgres over the network (Neon or any Postgres) when DATABASE_URL is set,
//   - an embedded Postgres (PGlite) kept in a folder, or in memory for tests, otherwise.
// Both speak the same SQL. To keep their answers identical, queries here never return bigint, numeric or date columns:
// counts are cast to ::int, sums to ::float8, and calendar dates are stored as text.

/** a piece of SQL with its values kept apart, so values can never be read as SQL */
export class Sql {
  constructor(readonly strings: readonly string[], readonly values: readonly unknown[]) {}
}

/** sql`select * from orders where id = ${id}`: values become $1, $2 … and other sql`` pieces are spliced in */
export function sql(strings: TemplateStringsArray, ...values: unknown[]): Sql {
  return new Sql(strings, values)
}
/** text that is trusted to be SQL (a column name picked from a fixed list). Never pass input here. */
sql.raw = (text: string): Sql => new Sql([text], [])
sql.join = (parts: Sql[], separator: Sql = sql`, `): Sql => {
  if (!parts.length) return new Sql([''], [])
  const strings: string[] = ['']
  const values: unknown[] = []
  parts.forEach((p, i) => { if (i) { values.push(separator); strings.push('') } values.push(p); strings.push('') })
  return new Sql(strings, values)
}
/** (a, b, c) for "where id in …"; an empty list matches nothing */
sql.in = (list: readonly unknown[]): Sql => (list.length ? sql`(${sql.join(list.map(v => sql`${v}`))})` : sql`(null)`)
sql.json = (value: unknown): Sql => sql`${JSON.stringify(value ?? null)}::jsonb`
/** a list of (…),(…) rows for one insert */
sql.rows = (rows: unknown[][]): Sql => sql.join(rows.map(r => sql`(${sql.join(r.map(v => (v instanceof Sql ? v : sql`${v}`)))})`))

export function compile(q: Sql): { text: string; values: unknown[] } {
  const values: unknown[] = []
  const walk = (s: Sql): string => {
    let text = s.strings[0]
    s.values.forEach((v, i) => {
      if (v instanceof Sql) text += walk(v)
      else { values.push(v instanceof Date ? v.toISOString() : v); text += `$${values.length}` }
      text += s.strings[i + 1]
    })
    return text
  }
  return { text: walk(q), values }
}

export interface Db {
  readonly engine: 'postgres' | 'pglite'
  query<T = Record<string, any>>(q: Sql): Promise<T[]>
  one<T = Record<string, any>>(q: Sql): Promise<T | undefined>
  /** runs a statement and answers how many rows it changed */
  run(q: Sql): Promise<number>
  /** several statements at once, without values: for the schema only */
  exec(text: string): Promise<void>
  /** all or nothing. Inside a transaction, calling tx again just carries on in the same one. */
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>
  close(): Promise<void>
}

export type DbOptions = { url?: string; dataDir?: string }

export async function openDb(opts: DbOptions): Promise<Db> {
  if (opts.url) return (await import('./postgres')).openPostgres(opts.url)
  return (await import('./pglite')).openPglite(opts.dataDir)
}
