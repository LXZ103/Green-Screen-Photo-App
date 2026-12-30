import type { Me } from '../../shared/api-staff'
import { sql } from '../db/index'
import { signIn, signOut } from '../domain/auth'
import { blurred, countTry, forgiveTry } from '../domain/ratelimit'
import { HttpError, route, tooMany, z, zEmail, type Ctx, type Limit, type Route } from '../lib/http'

async function me(c: Ctx): Promise<Me> {
  const s = c.staff!
  const org = await c.db.one<{ name: string }>(sql`select name from orgs where id = ${s.org_id}`)
  return { id: s.id, name: s.name, email: s.email, role: s.role, org: org?.name ?? '', practice: c.config.practice, mail: c.config.email.provider !== 'outbox' }
}

// Only wrong tries are counted: a venue's tablets all sign in from one address when the doors open, and that must lock nobody out.
// Eight a quarter of an hour from one address is plenty for a person and far too few for a guesser. Of an IPv6 connection that is one network
// (/64), and whoever rents a /48 has 65,536 of those: so the /48 is counted as well. It may have more, because on some phone networks it is
// shared by strangers.
const FROM_ONE_ADDRESS: Limit = { name: 'login', max: 8, windowSec: 900 }
const FROM_ONE_BLOCK: Limit = { name: 'login-48', max: 24, windowSec: 900 }
// Nor may a stranger lock somebody out by guessing at their account all day: after twelve wrong tries at one account an address still gets
// three that are looked at, as long as its /48 has not had more either, and learns nothing about a wrong one. (Who mistypes three times just
// then has to wait like the guesser.)
const AT_ONE_ACCOUNT: Limit = { name: 'login-to', max: 12, windowSec: 900 }
const HARDLY = 3
// That alone would let somebody with many addresses go on guessing, three tries from each. So 200 wrong tries in an hour at one account make
// everybody wait, also its owner with the right password, for a quarter of an hour at most. Tries that were not looked at do not count here:
// one address cannot bring this about.
const AT_ONE_ACCOUNT_AN_HOUR: Limit = { name: 'login-to-hour', max: 200, windowSec: 3600 }
const WAIT_SEC = 900

/** the /48 around an IPv6 network, which comes as oneVisitor writes it (domain/ratelimit.ts); any other address stands for itself */
const blockOf = (ip: string): string => (ip.endsWith('::/64') ? `${ip.split(':').slice(0, 3).join(':')}::/48` : ip)

export const authRoutes: Route[] = [
  route('POST', '/api/auth/login', 'public', async c => {
    const { email, password } = await c.body(z.object({ email: zEmail, password: z.string().min(1).max(200) }))
    const account = await blurred(c.db, email) // already tidied: no spaces around it, no capitals. The counters keep nobody's address
    const block = blockOf(c.ip)
    // every try is counted before it is looked at, so many tries sent at once are all counted; a right one is given back
    const giveBack = () => Promise.all([forgiveTry(c.db, FROM_ONE_ADDRESS, c.ip), forgiveTry(c.db, FROM_ONE_BLOCK, block), forgiveTry(c.db, AT_ONE_ACCOUNT, account)])
    const here = await countTry(c.db, FROM_ONE_ADDRESS, c.ip)
    if (here > FROM_ONE_ADDRESS.max) throw tooMany()
    const around = block === c.ip ? here : await countTry(c.db, FROM_ONE_BLOCK, block)
    if (around > FROM_ONE_BLOCK.max) throw tooMany()
    const full = await countTry(c.db, AT_ONE_ACCOUNT, account) > AT_ONE_ACCOUNT.max
    if (full && Math.max(here, around) > HARDLY) throw tooMany()
    if (await countTry(c.db, AT_ONE_ACCOUNT_AN_HOUR, account) > AT_ONE_ACCOUNT_AN_HOUR.max) {
      // the hour is over a quarter of an hour after the first try too many, if it was not nearly over anyway. Nobody pays for having tried meanwhile
      await c.db.run(sql`update rate_limits set window_start = least(window_start, now() - make_interval(secs => ${AT_ONE_ACCOUNT_AN_HOUR.windowSec - WAIT_SEC})) where key = ${`${AT_ONE_ACCOUNT_AN_HOUR.name}:${account}`}`)
      await giveBack()
      throw tooMany()
    }
    try { c.staff = await signIn(c, email, password) } catch (e) { throw full && e instanceof HttpError ? tooMany() : e }
    await Promise.all([giveBack(), forgiveTry(c.db, AT_ONE_ACCOUNT_AN_HOUR, account)])
    return me(c)
  }),
  route('POST', '/api/auth/logout', 'public', async c => { await signOut(c); return { ok: true } }),
  route('GET', '/api/auth/me', 'door', c => me(c)),
]
