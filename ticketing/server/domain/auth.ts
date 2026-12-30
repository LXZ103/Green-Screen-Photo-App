import { sql, type Db } from '../db/index'
import { hashPassword, newSessionToken, sha256, verifyPassword } from '../lib/crypto'
import { newDeviceToken, newId } from '../lib/ids'
import { bad, cookie, parseCookies, unauthorized, type Ctx, type Device, type Role, type StaffUser } from '../lib/http'
import { EXAMPLE_OWNER_PASSWORD, PASSWORD_LENGTH, type Config } from '../config'

export const SESSION_COOKIE = 'is_session'

export async function staffFromRequest(db: Db, req: Request): Promise<StaffUser | null> {
  const token = parseCookies(req.headers.get('cookie'))[SESSION_COOKIE]
  if (!token) return null
  const row = await db.one<StaffUser>(sql`
    select s.id, s.org_id, s.email, s.name, s.role from sessions x join staff s on s.id = x.staff_id
    where x.token_hash = ${sha256(token)} and x.expires_at > now() and s.active`)
  return row ?? null
}

export async function deviceFromRequest(db: Db, req: Request): Promise<Device | null> {
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') || '')
  if (!m) return null
  const row = await db.one<Device>(sql`select id, org_id, kind, name, run_id from devices where token_hash = ${sha256(m[1])} and active`)
  if (row) await db.run(sql`update devices set last_seen_at = now() where id = ${row.id} and (last_seen_at is null or last_seen_at < now() - interval '1 minute')`)
  return row ?? null
}

/** checks an email and password. The answer is the same whether the email or the password was wrong. */
export async function signIn(c: Ctx, email: string, password: string): Promise<StaffUser> {
  // the example password is printed in the repository: whatever account still has it, it opens nothing from anywhere but the server's own computer
  if (password === EXAMPLE_OWNER_PASSWORD && !c.local) throw unauthorized('that is the example password: it only works on the computer the server runs on')
  const row = await c.db.one<StaffUser & { password_hash: string; active: boolean }>(sql`select id, org_id, email, name, role, password_hash, active from staff where email = ${email}`)
  // check a password even when there is no such account, so the time taken says nothing
  const ok = await verifyPassword(password, row?.password_hash ?? 'scrypt$16384$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=')
  if (!row || !ok || !row.active) throw unauthorized('that email and password do not match')
  const token = newSessionToken()
  const days = c.config.sessionDays
  await c.db.run(sql`insert into sessions (token_hash, staff_id, expires_at, user_agent)
    values (${sha256(token)}, ${row.id}, now() + make_interval(days => ${days}), ${(c.req.headers.get('user-agent') || '').slice(0, 200)})`)
  await c.db.run(sql`update staff set last_login_at = now() where id = ${row.id}`)
  await c.db.run(sql`delete from sessions where expires_at < now()`)
  c.setHeaders.append('set-cookie', cookie(SESSION_COOKIE, token, { maxAgeSec: days * 86400, secure: c.url.protocol === 'https:' }))
  return { id: row.id, org_id: row.org_id, email: row.email, name: row.name, role: row.role }
}

export async function signOut(c: Ctx): Promise<void> {
  const token = parseCookies(c.req.headers.get('cookie'))[SESSION_COOKIE]
  if (token) await c.db.run(sql`delete from sessions where token_hash = ${sha256(token)}`)
  c.setHeaders.append('set-cookie', cookie(SESSION_COOKIE, '', { maxAgeSec: 0, secure: c.url.protocol === 'https:' }))
}

export function checkPassword(password: string): void {
  const why = password.length < PASSWORD_LENGTH ? `use at least ${PASSWORD_LENGTH} characters` : password === EXAMPLE_OWNER_PASSWORD ? 'that is the example password, which anyone can look up: choose one of your own' : ''
  if (why) throw bad('weak_password', why, { password: why })
}

export async function createStaff(db: Db, orgId: string, input: { email: string; name: string; role: Role; password: string }): Promise<string> {
  checkPassword(input.password)
  const id = newId('stf')
  await db.run(sql`insert into staff (id, org_id, email, name, role, password_hash) values (${id}, ${orgId}, ${input.email.toLowerCase()}, ${input.name}, ${input.role}, ${await hashPassword(input.password)})`)
  return id
}

/** makes a key for a booth computer or a kiosk. The key itself is returned once and never stored. */
export async function createDevice(db: Db, orgId: string, input: { kind: 'booth' | 'kiosk'; name: string; run_id?: string | null }): Promise<{ id: string; token: string }> {
  const id = newId('dev')
  const token = newDeviceToken()
  await db.run(sql`insert into devices (id, org_id, kind, name, token_hash, token_hint, run_id) values (${id}, ${orgId}, ${input.kind}, ${input.name}, ${sha256(token)}, ${token.slice(-4)}, ${input.run_id ?? null})`)
  return { id, token }
}

/**
 * Staff who still have the password from .env.example, which anyone can look up. Every account is looked at. Checking one password takes
 * a moment on purpose, so the ones found to be fine are remembered (by a print of what is stored): a function on Vercel asks at every start.
 */
export async function staffWithExamplePassword(db: Db): Promise<string[]> {
  const rows = await db.query<{ email: string; password_hash: string }>(sql`select email, password_hash from staff where active order by created_at, id`)
  const known = (await db.one<{ value: string[] }>(sql`select value from meta where key = 'own_passwords'`))?.value ?? []
  const found: string[] = [], fine: string[] = []
  for (const r of rows) {
    const print = sha256(r.password_hash).slice(0, 24)
    if (!known.includes(print) && await verifyPassword(EXAMPLE_OWNER_PASSWORD, r.password_hash)) found.push(r.email)
    else fine.push(print)
  }
  if (fine.some(p => !known.includes(p))) await db.run(sql`insert into meta (key, value) values ('own_passwords', ${sql.json(fine)}) on conflict (key) do update set value = excluded.value`)
  return found
}

/** the company and the first owner, made once on an empty database */
export async function bootstrap(db: Db, config: Config): Promise<string> {
  let org = await db.one<{ id: string }>(sql`select id from orgs where slug = ${config.orgSlug}`)
  if (!org) {
    org = { id: newId('org') }
    await db.run(sql`insert into orgs (id, slug, name) values (${org.id}, ${config.orgSlug}, ${config.orgName}) on conflict (slug) do nothing`)
    org = (await db.one<{ id: string }>(sql`select id from orgs where slug = ${config.orgSlug}`))!
  }
  if (config.ownerEmail && config.ownerPassword) {
    const any = await db.one(sql`select 1 as x from staff where org_id = ${org.id} limit 1`)
    if (!any) {
      await db.run(sql`insert into staff (id, org_id, email, name, role, password_hash)
        values (${newId('stf')}, ${org.id}, ${config.ownerEmail.toLowerCase()}, 'Owner', 'owner', ${await hashPassword(config.ownerPassword)}) on conflict (email) do nothing`)
    }
  }
  return org.id
}
