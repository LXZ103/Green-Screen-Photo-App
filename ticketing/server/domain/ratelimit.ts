import { sql, type Db } from '../db/index'
import { keyedHash, newHashKey } from '../lib/crypto'
import { tooMany, type Limit } from '../lib/http'

/** who counts as one visitor: an address, and of the new long ones (IPv6) the whole network, because a single connection has billions of those to choose from */
export function oneVisitor(ip: string): string {
  const old = /^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)(?::\d+)?$/i.exec(ip)   // also written the new way, or with a port behind it
  if (old) return old[1]
  if (!ip.includes(':')) return ip
  const [front, back] = ip.toLowerCase().split('::')   // "::" stands for all the zeros that were left out
  const parts = front ? front.split(':') : [], end = back ? back.split(':') : []
  while (parts.length + end.length < 8) parts.push('0')
  return [...parts, ...end].slice(0, 4).map(p => p.replace(/^0+(?=.)/, '')).join(':') + '::/64'
}

/** counts one more try per visitor in a fixed window, in the database so every running copy of the app sees the same count, and says how many that makes */
export async function countTry(db: Db, limit: Limit, who: string): Promise<number> {
  const key = `${limit.name}:${who}`
  const row = await db.one<{ count: number }>(sql`
    insert into rate_limits (key, count, window_start) values (${key}, 1, now())
    on conflict (key) do update set
      count = case when rate_limits.window_start < now() - make_interval(secs => ${limit.windowSec}) then 1 else rate_limits.count + 1 end,
      window_start = case when rate_limits.window_start < now() - make_interval(secs => ${limit.windowSec}) then now() else rate_limits.window_start end
    returning count`)
  return row?.count ?? 0
}

/** counts a try and refuses it when there have been too many */
export async function checkLimit(db: Db, limit: Limit, who: string): Promise<void> {
  if (await countTry(db, limit, who) > limit.max) throw tooMany()
}

/** gives one try back: a try that turned out to be right is not held against the visitor */
export const forgiveTry = (db: Db, limit: Limit, who: string) =>
  db.run(sql`update rate_limits set count = greatest(count - 1, 0) where key = ${`${limit.name}:${who}`}`)

/** the random key of this installation that addresses, and codes of other sellers, are hashed with. Read once by whoever has thousands of them to hash */
export async function addressKey(db: Db): Promise<string> {
  const read = () => db.one<{ value: string }>(sql`select value from meta where key = 'address_key'`)
  let key = await read()
  if (!key) {
    // two requests may both find none: the first key that is written counts, and both go on with that one
    await db.run(sql`insert into meta (key, value) values ('address_key', ${sql.json(newHashKey())}) on conflict (key) do nothing`)
    key = (await read())!
  }
  return key.value
}
/** an internet or email address the way it may be written down beside an order or a count: hashed with that key */
export const blurred = async (db: Db, address: string): Promise<string> => keyedHash(await addressKey(db), address)

/** how many different people one visitor can have emails sent to in a day */
const PEOPLE = 10
/** whether an email a visitor causes may go to this person. Somebody who had one today is not counted again; an eleventh person gets none */
export async function mayWriteTo(db: Db, visitor: string, person: string): Promise<boolean> {
  const limit = { name: `wrote:${await blurred(db, visitor)}`, max: 1, windowSec: 86_400 }, who = await blurred(db, person)
  return db.tx(async tx => {
    // one at a time for a visitor: two emails at the same moment would both be the tenth
    await tx.run(sql`select pg_advisory_xact_lock(hashtext(${limit.name}))`)
    const today = await tx.query<{ key: string }>(sql`select key from rate_limits where key like ${`${limit.name}:%`} and window_start >= now() - make_interval(secs => ${limit.windowSec})`)
    if (today.some(r => r.key === `${limit.name}:${who}`)) return true
    if (today.length >= PEOPLE) return false
    await countTry(tx, limit, who)
    return true
  })
}

/**
 * Forgets which address something came from once nobody needs to know: counters nobody has touched for a day, and orders whose time to pay is over.
 * Those orders are let go by whoever looks at their exhibition next (releaseExpiredHolds), but nobody may ever look at it again.
 */
export async function forgetAddresses(db: Db, now: Date): Promise<void> {
  await db.run(sql`delete from rate_limits where window_start < now() - interval '1 day'`)
  // an order somebody is busy with is left for the next time, so this never stands in a guest's way
  await db.run(sql`update orders set held_from = null where id in (select id from orders where held_from is not null and hold_expires_at < ${now} for update skip locked)`)
}
