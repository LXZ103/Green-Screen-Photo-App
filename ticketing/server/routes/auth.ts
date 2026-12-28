import type { Me } from '../../shared/api-staff'
import { sql } from '../db/index'
import { signIn, signOut } from '../domain/auth'
import { checkLimit, forgiveTry } from '../domain/ratelimit'
import { route, z, zEmail, type Ctx, type Limit, type Route } from '../lib/http'

async function me(c: Ctx): Promise<Me> {
  const s = c.staff!
  const org = await c.db.one<{ name: string }>(sql`select name from orgs where id = ${s.org_id}`)
  return { id: s.id, name: s.name, email: s.email, role: s.role, org: org?.name ?? '', practice: c.config.practice }
}

// eight wrong tries a quarter of an hour from one address is plenty for a person and far too few for a guesser;
// the second count is per account, so guessing one person's password from many addresses is slowed just the same.
// Only wrong tries are counted: a venue's tablets all sign in from one address when the doors open, and that must lock nobody out.
const FROM_ONE_ADDRESS: Limit = { name: 'login', max: 8, windowSec: 900 }
const AT_ONE_ACCOUNT: Limit = { name: 'login-to', max: 12, windowSec: 900 }

export const authRoutes: Route[] = [
  route('POST', '/api/auth/login', 'public', async c => {
    const { email, password } = await c.body(z.object({ email: zEmail, password: z.string().min(1).max(200) }))
    const account = email // already tidied: no spaces around it, no capitals
    // every try is counted before it is looked at, so many tries sent at once are all counted; a right one is given back
    await checkLimit(c.db, FROM_ONE_ADDRESS, c.ip)
    await checkLimit(c.db, AT_ONE_ACCOUNT, account)
    c.staff = await signIn(c, email, password)
    await Promise.all([forgiveTry(c.db, FROM_ONE_ADDRESS, c.ip), forgiveTry(c.db, AT_ONE_ACCOUNT, account)])
    return me(c)
  }),
  route('POST', '/api/auth/logout', 'public', async c => { await signOut(c); return { ok: true } }),
  route('GET', '/api/auth/me', 'door', c => me(c)),
]
