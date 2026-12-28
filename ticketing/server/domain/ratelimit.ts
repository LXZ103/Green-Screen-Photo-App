import { sql, type Db } from '../db/index'
import { tooMany, type Limit } from '../lib/http'

/** counts tries per visitor in a fixed window, in the database so every running copy of the app sees the same count */
export async function checkLimit(db: Db, limit: Limit, who: string): Promise<void> {
  const key = `${limit.name}:${who}`
  const row = await db.one<{ count: number }>(sql`
    insert into rate_limits (key, count, window_start) values (${key}, 1, now())
    on conflict (key) do update set
      count = case when rate_limits.window_start < now() - make_interval(secs => ${limit.windowSec}) then 1 else rate_limits.count + 1 end,
      window_start = case when rate_limits.window_start < now() - make_interval(secs => ${limit.windowSec}) then now() else rate_limits.window_start end
    returning count`)
  if (row && row.count > limit.max) throw tooMany()
}

/** gives one try back: a try that turned out to be right is not held against the visitor */
export const forgiveTry = (db: Db, limit: Limit, who: string) =>
  db.run(sql`update rate_limits set count = greatest(count - 1, 0) where key = ${`${limit.name}:${who}`}`)

/** forget counters nobody has touched for a day */
export const sweepLimits = (db: Db) => db.run(sql`delete from rate_limits where window_start < now() - interval '1 day'`)
