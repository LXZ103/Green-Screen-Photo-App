// What a server does with settings, addresses, proxies and odd requests: the parts that decide who can reach what.
// Starting, stopping and the files it serves are in running-server.test.ts, which starts real ones.
import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, type App } from '../server/app'
import { EXAMPLE_OWNER_PASSWORD, loadConfig } from '../server/config'
import { openDb, sql, type Db } from '../server/db/index'
import { createDevice, createStaff, staffWithExamplePassword } from '../server/domain/auth'
import { queueEmail } from '../server/domain/emails'
import { oneVisitor } from '../server/domain/ratelimit'
import { hashPassword } from '../server/lib/crypto'
import { parseCookies, type Role } from '../server/lib/http'
import { toRequest } from '../server/lib/nodehttp'
import { FIXTURE, makeWorld, OWNER, type World } from './helpers'
import { seedOne } from '../server/db/seed/index'

// the function on Vercel only ever speaks to a Postgres over the network: here it gets a database in memory instead
const postgres = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('../server/db/postgres', () => ({ openPostgres: async () => postgres.db }))
// and nobody here asks fever for anything: this only notes when it would have been asked, and for how long
const fever = vi.hoisted(() => ({ asked: [] as (number | undefined)[], meanwhile: async (): Promise<void> => {} }))
vi.mock('../server/domain/fever-feed', async original => ({ ...(await original<object>()), latestFever: async (_db: unknown, _config: unknown, ms?: number) => { fever.asked.push(ms); await fever.meanwhile() } }))

let w: World
beforeEach(async () => { w = await makeWorld() })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

const SITE = 'https://tickets.example.com'
const VISITOR = '203.0.113.50'
type Answer = { status: number; data: any; cookie: string }

/** what Node hands the server for one request. `from` is who made the connection: a proxy on this computer unless said otherwise. */
const incoming = (method: string, url: string, headers: Record<string, string> = {}, body?: unknown, from = '127.0.0.1') => ({
  method, url, headers: { host: 'tickets.example.com', ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, socket: { remoteAddress: from },
  async *[Symbol.asyncIterator]() { if (body !== undefined) yield Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)) },
}) as unknown as IncomingMessage

async function answer(app: App, req: Request, info: { ip?: string; local?: boolean } = { ip: '10.0.0.5' }): Promise<Answer> {
  const res = await app.fetch(req, info)
  return { status: res.status, data: (res.headers.get('content-type') || '').includes('json') ? await res.json() : await res.text(), cookie: res.headers.getSetCookie()[0] ?? '' }
}
const ask = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}, info?: { ip?: string; local?: boolean }, app = w.app) =>
  answer(app, new Request('http://test' + path, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) }), info)
const signIn = (email: string, password: string, info?: { ip?: string; local?: boolean }, headers: Record<string, string> = {}) => ask('POST', '/api/auth/login', { email, password }, headers, info)
/** an account the back office would never make: it has the password that is printed in the repository */
async function withExamplePassword(db: Db, orgId: string, email = 'example@example.test', role: Role = 'owner'): Promise<void> {
  await db.run(sql`insert into staff (id, org_id, email, name, role, password_hash) values (${'stf_' + email}, ${orgId}, ${email}, 'Example', ${role}, ${await hashPassword(EXAMPLE_OWNER_PASSWORD)})`)
}

describe('settings', () => {
  const said = (env: Record<string, string>): string => { try { loadConfig(env); return '' } catch (e) { return (e as Error).message } }

  it('that cannot be meant stop the start, and the message names them all', () => {
    for (const [name, value] of [['PRACTICE_MODE', 'maybe'], ['PRACTICE_MODE', 'y'], ['SEED_EXAMPLES', 'nein'], ['TRUST_PROXY', '2'], ['SESSION_DAYS', '0.5'], ['SESSION_DAYS', '0'], ['HOLD_MINUTES', '-5'], ['HOLD_MINUTES', 'ten'],
      ['PORT', 'abc'], ['PORT', '70000'], ['PUBLIC_URL', 'tickets.example.com'], ['PUBLIC_URL', 'https://example.com/tickets'], ['EMAIL_PROVIDER', 'sendmail'], ['OWNER_EMAIL', 'owner'],
      ['EMAIL_BULK_A_DAY', 'many'], ['EMAIL_BULK_A_DAY', '-1'], ['AD_TRACKERS', 'google, bing']]) {
      expect(said({ [name]: value }), `${name}=${value}`).toContain(`${name} is "${value}"`)
    }
    const all = said({ PORT: 'abc', PRACTICE_MODE: 'maybe', OWNER_PASSWORD: 'tiny' })
    expect(all).toContain('PORT'); expect(all).toContain('PRACTICE_MODE'); expect(all).toContain('OWNER_PASSWORD is too short')
    expect(all).not.toContain('tiny')   // a password never ends up in a log
  })

  it('that are fine are taken as they are written', () => {
    expect(loadConfig({ PRACTICE_MODE: 'No', SEED_EXAMPLES: '0', SEED_SALES: ' on ', PORT: '8801', HOLD_MINUTES: '15', SESSION_DAYS: '1', PUBLIC_URL: 'https://Tickets.example.com/', DATABASE_URL: '' }))
      .toMatchObject({ practice: false, seedExamples: false, seedSales: true, port: 8801, holdMinutes: 15, sessionDays: 1, publicUrl: SITE, databaseUrl: undefined })
    expect(loadConfig({})).toMatchObject({ practice: true, port: 8787, publicUrl: '', proxies: 0, email: { provider: 'outbox', bulkADay: 60 }, adTrackers: [], fever: null })
    expect(loadConfig({ AD_TRACKERS: ' Meta,google, ', EMAIL_BULK_A_DAY: '0' })).toMatchObject({ adTrackers: ['google', 'meta'], email: { bulkADay: 0 } })
  })

  it('for fever\'s sales are a name and a password, or neither: half of them stops the start, and nothing of them is said', () => {
    expect(loadConfig({ FEVER_USERNAME: 'reports', FEVER_PASSWORD: 'not-a-real-one' }).fever).toEqual({ username: 'reports', password: 'not-a-real-one' })
    expect(loadConfig({ FEVER_USERNAME: '', FEVER_PASSWORD: ' ' }).fever).toBeNull()
    for (const [given, missing] of [[{ FEVER_USERNAME: 'reports' }, 'FEVER_PASSWORD'], [{ FEVER_PASSWORD: 'not-a-real-one' }, 'FEVER_USERNAME']] as [Record<string, string>, string][]) {
      const all = said(given)
      expect(all).toContain(`${missing} is not set`)
      expect(all).not.toMatch(/reports|not-a-real-one/)
    }
  })

  it('for real email need a key, a sender and the address links are made from; without them nothing starts, instead of nothing being sent', () => {
    const all = said({ EMAIL_PROVIDER: 'resend' })
    expect(all).toContain('RESEND_API_KEY'); expect(all).toContain('EMAIL_FROM'); expect(all).toContain('PUBLIC_URL')
    expect(loadConfig({ EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_test', EMAIL_FROM: 'Tickets <tickets@example.com>', PUBLIC_URL: SITE }).email).toEqual({ provider: 'resend', from: 'Tickets <tickets@example.com>', resendKey: 're_test', bulkADay: 60 })
  })

  it('behind a proxy need the address links are made from as well; Vercel knows it by itself', () => {
    expect(said({ TRUST_PROXY: 'true' })).toContain('PUBLIC_URL is not set')
    expect(said({ VERCEL: '1' })).toContain('PUBLIC_URL is not set')
    expect(loadConfig({ VERCEL: '1', VERCEL_PROJECT_PRODUCTION_URL: 'name.example.com' })).toMatchObject({ publicUrl: 'https://name.example.com', proxies: 1 })
    expect(loadConfig({ VERCEL: '1', VERCEL_PROJECT_PRODUCTION_URL: 'name.example.com', PUBLIC_URL: SITE }).publicUrl).toBe(SITE)
    expect(loadConfig({ TRUST_PROXY: 'true', PUBLIC_URL: SITE }).proxies).toBe(1)
    expect(loadConfig({ TRUSTED_PROXIES: '2', PUBLIC_URL: SITE }).proxies).toBe(2)
    expect(loadConfig({ TRUST_PROXY: 'false', TRUSTED_PROXIES: '2' }).proxies).toBe(0)
  })
})

describe('behind a proxy', () => {
  /** the proxy adds the address it was called from to whatever the visitor sent */
  const passedOn = (typed?: string) => ({ 'x-forwarded-for': typed ? `${typed}, ${VISITOR}` : VISITOR })

  it('the visitor is who the proxy saw, not who they say they are', async () => {
    expect((await toRequest(incoming('GET', '/api/config', passedOn('1.2.3.4')), 1)).ip).toBe(VISITOR)
    expect((await toRequest(incoming('GET', '/api/config', { 'x-forwarded-for': `1.2.3.4, ${VISITOR}, 198.51.100.7` }), 2)).ip).toBe(VISITOR)   // two proxies: the second from the end
    expect((await toRequest(incoming('GET', '/api/config', {}), 1)).ip).toBe('127.0.0.1')
    expect((await toRequest(incoming('GET', '/api/config', passedOn(), undefined, '198.51.100.9'), 0)).ip).toBe('198.51.100.9')   // no proxy: nobody is believed
  })

  it('and the address of the site is never what a visitor says it is', async () => {
    const { request } = await toRequest(incoming('GET', '/api/config', { ...passedOn(), 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'https' }), 1)
    expect(request.url).toBe('https://tickets.example.com/api/config')
  })

  it('so typing a new address each time does not lift the limit on wrong sign-ins, and typing the venue\'s does not lock its staff out', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 12; i++) {
      const { request, ip } = await toRequest(incoming('POST', '/api/auth/login', passedOn(`192.0.2.${i % 2 ? i : 1}`), { email: `staff${i}@example.test`, password: 'a-wrong-guess' }), 1)
      statuses.push((await answer(w.app, request, { ip })).status)
    }
    expect(statuses).toEqual([...Array(8).fill(401), ...Array(4).fill(429)])
    expect((await signIn(OWNER.email, OWNER.password, { ip: '192.0.2.1' })).status).toBe(200)
  })

  it('that asks for the server by a name of its own, the site\'s pages still work and their session is for HTTPS only', async () => {
    const app = createApp(w.db, { ...w.app.config, publicUrl: SITE })
    const send = async (origin: string) => {
      const { request, ip } = await toRequest(incoming('POST', '/api/auth/login', { host: '127.0.0.1:8787', origin, ...passedOn() }, OWNER), 1)
      return answer(app, request, { ip })
    }
    const hint = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const mine = await send(SITE)
    expect(mine.status).toBe(200)
    expect(mine.cookie).toMatch(/; Secure$/)
    expect(hint).not.toHaveBeenCalled()
    // any other site is refused, and the log says once what to look at in case it was not another site after all
    for (const other of ['https://evil.example', 'https://www.tickets.example.com', 'https://evil.example']) expect((await send(other)).status, other).toBe(403)
    expect(hint).toHaveBeenCalledTimes(1)
    expect(String(hint.mock.calls[0][0])).toContain('PUBLIC_URL')
  })
})

describe('the example password, which anyone can look up', () => {
  beforeEach(() => withExamplePassword(w.db, w.orgId))
  const here = { ip: '127.0.0.1', local: true }

  it('opens an account on the server\'s own computer and from nowhere else', async () => {
    expect((await signIn('example@example.test', EXAMPLE_OWNER_PASSWORD, here)).status).toBe(200)
    const away = await signIn('example@example.test', EXAMPLE_OWNER_PASSWORD, { ip: VISITOR })
    expect(away.status).toBe(401)
    expect(away.cookie).toBe('')
    // and says nothing about which accounts have it
    expect((await signIn('nobody@example.test', EXAMPLE_OWNER_PASSWORD, { ip: VISITOR })).data).toEqual(away.data)
  })

  it('a proxy or a tunnel on the same computer does not make a visitor local', async () => {
    const local = async (headers: Record<string, string>, from = '127.0.0.1', more: object = {}) => (await toRequest(Object.assign(incoming('GET', '/api/config', { host: 'localhost:8787', ...headers }, undefined, from), more), 0)).local
    for (const from of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) expect(await local({}, from), from).toBe(true)
    for (const host of ['127.0.0.1:8787', '[::1]:8787', 'localhost']) expect(await local({ host }), host).toBe(true)
    for (const header of ['forwarded', 'x-forwarded-for', 'via', 'x-real-ip']) expect(await local({ [header]: '1.1 something' }), header).toBe(false)
    expect(await local({ host: 'tickets.example.com' })).toBe(false)              // passed on without a word, but by the site's own name
    expect(await local({}, '127.0.0.1', { httpVersion: '1.0' })).toBe(false)      // nginx told nothing but where to go
    expect(await local({}, '198.51.100.20')).toBe(false)
  })

  it('can be given to nobody: not to a new account, not to an old one', async () => {
    const cookie = (await signIn(OWNER.email, OWNER.password)).cookie.split(';')[0]
    const made = await ask('POST', '/api/admin/staff', { name: 'A Colleague', email: 'colleague@example.test', role: 'manager', password: EXAMPLE_OWNER_PASSWORD }, { cookie })
    expect(made.status).toBe(400)
    expect(made.data.error.fields.password).toContain('example password')
    const other = await createStaff(w.db, w.orgId, { email: 'other@example.test', name: 'Other', role: 'manager', password: 'a-long-test-password' })
    expect((await ask('POST', `/api/admin/staff/${other}/password`, { password: EXAMPLE_OWNER_PASSWORD }, { cookie })).status).toBe(400)
    expect(await staffWithExamplePassword(w.db)).toEqual(['example@example.test'])
  })

  it('is looked for on every account, also the thirtieth, and again when a password has changed', async () => {
    const fine = await hashPassword('a-long-test-password')
    for (let i = 0; i < 30; i++) await w.db.run(sql`insert into staff (id, org_id, email, name, role, password_hash, created_at) values (${'stf_' + i}, ${w.orgId}, ${`s${i}@example.test`}, 'S', 'door', ${fine}, now() - interval '1 day')`)
    expect(await staffWithExamplePassword(w.db)).toEqual(['example@example.test'])   // the last of 32
    expect(await staffWithExamplePassword(w.db)).toEqual(['example@example.test'])
    await w.db.run(sql`update staff set password_hash = ${await hashPassword(EXAMPLE_OWNER_PASSWORD)} where id = 'stf_7'`)
    expect(await staffWithExamplePassword(w.db)).toEqual(['s7@example.test', 'example@example.test'])
  })
})

describe('a kiosk whose key was switched off', () => {
  it('is told so, and staff can still sign in at it, stop it and sign out', async () => {
    const kiosk = await createDevice(w.db, w.orgId, { kind: 'kiosk', name: 'Foyer', run_id: w.runId })
    const headers = { authorization: `Bearer ${kiosk.token}` }
    await w.db.run(sql`update devices set active = false where id = ${kiosk.id}`)
    expect((await ask('GET', `/api/runs/${w.slug}`, undefined, headers)).status).toBe(401)
    const inside = await signIn(OWNER.email, OWNER.password, undefined, headers)
    expect(inside.status).toBe(200)
    const cookie = inside.cookie.split(';')[0]
    expect((await ask('POST', `/api/kiosk/devices/${kiosk.id}/revoke`, {}, { ...headers, cookie })).status).toBe(200)
    // "back to the kiosk" must not leave the session behind on a screen guests use
    expect((await ask('POST', '/api/auth/logout', {}, { ...headers, cookie })).status).toBe(200)
    expect((await ask('GET', '/api/auth/me', undefined, { ...headers, cookie })).status).toBe(401)
  })
})

describe('a request that is a little off', () => {
  it('because another site on the same domain set a cookie with a stray % in it: staff stay signed in', async () => {
    const cookie = (await signIn(OWNER.email, OWNER.password)).cookie.split(';')[0]
    for (const stray of ['promo=50%', 'name=Jos%E9', 'x=%u00e9']) {
      expect((await ask('GET', '/api/auth/me', undefined, { cookie: `${stray}; ${cookie}; theme=dark` })).status, stray).toBe(200)
    }
    expect((await ask('POST', '/api/auth/logout', {}, { cookie: `promo=50%; ${cookie}` })).status).toBe(200)
    expect(parseCookies('promo=50%; plain=a%20b')).toEqual({ promo: '50%', plain: 'a b' })
  })

  it('is refused in a few words, never with "something went wrong on our side", and is nothing for the log', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const order = (name: string) => ({ run: w.slug, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty: 1 }], addons: [], buyer: { name, email: 'guest@example.com' }, locale: 'en' })
    for (const path of ['/api/orders/%00', '/api/tickets/%00', '/api/runs/a%00b', '/api/orders/%E0%A4%A', '/api/runs/50%']) expect((await ask('GET', path)).status, path).toBe(404)
    expect((await ask('POST', '/api/orders', order('A\u0000B'))).status).toBe(400)
    expect((await ask('POST', '/api/find', { email: 'a\u0000b@example.com', locale: 'en' })).status).toBe(400)
    expect((await ask('POST', '/api/auth/logout', {}, { origin: 'not a url' })).status).toBe(403)
    // an address with something the database cannot keep in its question: refused there, and still not a crash
    const cookie = (await signIn(OWNER.email, OWNER.password)).cookie.split(';')[0]
    expect((await ask('GET', '/api/staff/orders?q=%00', undefined, { cookie })).status).toBeLessThan(500)
    // a backslash somebody really typed in front of u0000 is only text
    expect((await ask('POST', '/api/orders', order('A \\u0000 B'))).status).toBe(200)
    expect(log.mock.calls.map(c => c.map(String).join(' '))).toEqual([])
  })

  it('or cannot be read at all is refused before the app sees it', async () => {
    const refusal = (req: IncomingMessage) => toRequest(req, 0).then(() => 200, e => e.status)
    expect(await refusal(incoming('GET', '/api/config', { host: 'not a host' }))).toBe(400)
    expect(await refusal(incoming('TRACE', '/api/config'))).toBe(400)
    expect(await refusal(incoming('POST', '/api/quote', { 'content-length': '9000000' }, '{}'))).toBe(413)
    expect(await refusal(incoming('POST', '/api/quote', {}, 'x'.repeat(2_600_000)))).toBe(413)
  })
})

describe('somebody else guessing at an account', () => {
  it('does not keep its owner from signing in, and gets nowhere', async () => {
    const guess = (ip: string) => signIn(OWNER.email, 'a-wrong-guess', { ip })
    for (let i = 0; i < 8; i++) await guess('203.0.113.1')
    for (let i = 0; i < 6; i++) await guess('203.0.113.2')
    // the account's count is full: the right password still gets in from a place that has not been guessing, as often as it is needed
    for (let i = 0; i < 5; i++) expect((await signIn(OWNER.email, OWNER.password, { ip: '10.0.0.7' })).status).toBe(200)
    // the guessers do not, not even with the right one, and a wrong one says nothing more than "wait"
    for (const ip of ['203.0.113.1', '203.0.113.2']) expect((await signIn(OWNER.email, OWNER.password, { ip })).status, ip).toBe(429)
    const fresh = await Promise.all([1, 2, 3, 4, 5].map(() => guess('203.0.113.3')))
    expect(fresh.map(r => r.status)).toEqual(Array(5).fill(429))
    expect((await signIn(OWNER.email, OWNER.password, { ip: '203.0.113.3' })).status).toBe(429)
  })

  it('is one visitor, whichever of the billion addresses of an IPv6 connection each try comes from', async () => {
    const statuses: number[] = []
    for (let i = 1; i <= 12; i++) statuses.push((await signIn(`staff${i}@example.test`, 'a-wrong-guess', { ip: `2001:db8:0:7:${i}::${i}` })).status)
    expect(statuses).toEqual([...Array(8).fill(401), ...Array(4).fill(429)])
    expect((await signIn(OWNER.email, OWNER.password, { ip: '2001:db8:0:8::1' })).status).toBe(200)   // the neighbours are somebody else
    expect(['2001:db8::1', '2001:0DB8:0:0:1:2:3:4', '::ffff:192.0.2.1', '192.0.2.1:55012', '192.0.2.1', '::1', 'unknown'].map(oneVisitor))
      .toEqual(['2001:db8:0:0::/64', '2001:db8:0:0::/64', '192.0.2.1', '192.0.2.1', '192.0.2.1', '0:0:0:0::/64', 'unknown'])
  })
})

describe('somebody guessing at one account from many places', () => {
  const wrong = (ip: string, email = OWNER.email) => signIn(email, 'a-wrong-guess', { ip })
  const right = async (ip: string) => (await signIn(OWNER.email, OWNER.password, { ip })).status
  /** lets some minutes go by for these counts: they use the database's own clock */
  const later = (minutes: number, keys = '%') => w.db.run(sql`update rate_limits set window_start = window_start - make_interval(mins => ${minutes}) where key like ${keys}`)

  it('gets no further with the many networks of one IPv6 block than with one address', async () => {
    // three tries from each of four networks: the account has had its twelve
    for (let network = 1; network <= 4; network++) for (let i = 0; i < 3; i++) expect((await wrong(`2001:db8:5:${network}::1`)).status).toBe(401)
    // a fifth network of that block is not listened to any more, not even with the right password
    expect((await wrong('2001:db8:5:5::1')).status).toBe(429)
    expect(await right('2001:db8:5:6::1')).toBe(429)
    // the account's owner is somewhere else
    expect(await right('2001:db8:6:1::1')).toBe(200)
    expect(await right('10.0.0.7')).toBe(200)
  })

  it('nor by trying many accounts: a block has 24 wrong tries, a network eight of them', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 28; i++) statuses.push((await wrong(`2001:db8:5:${Math.floor(i / 7)}::1`, `staff${i}@example.test`)).status)
    expect(statuses).toEqual([...Array(24).fill(401), ...Array(4).fill(429)])
    expect(await right('2001:db8:6:1::1')).toBe(200)
  })

  it('makes everybody wait after 200 wrong tries in an hour, for a quarter of an hour at most', async () => {
    const tries = async () => (await w.db.one<{ count: number }>(sql`select count from rate_limits where key like 'login-to-hour:%'`))?.count
    for (let i = 0; i < 20; i++) await wrong('203.0.113.1')
    expect(await tries()).toBe(8)   // one address alone never gets there: what is not looked at does not count
    await w.db.run(sql`update rate_limits set count = 199 where key like 'login-to-hour:%'`)
    expect(await right('10.0.0.7')).toBe(200)
    expect((await wrong('203.0.113.2')).status).toBe(401)
    expect(await tries()).toBe(200)
    // the counters know an account only by a code of their own: nobody's address stands in them
    expect((await w.db.query<{ key: string }>(sql`select key from rate_limits`)).filter(r => r.key.includes('@'))).toEqual([])

    for (let i = 0; i < 10; i++) expect(await right('10.0.0.7')).toBe(429)
    await later(14, 'login-to-hour:%')
    expect(await right('10.0.0.7')).toBe(429)
    await later(1, 'login-to-hour:%')
    // nobody pays for having tried in the meantime, and the count begins again
    expect(await right('10.0.0.7')).toBe(200)
    expect((await wrong('203.0.113.3')).status).toBe(401)
    expect(await tries()).toBe(1)
  })
})

describe('on Vercel', () => {
  let copies = 0
  /** one request to a new copy of the function, the way Vercel starts one */
  async function visit(env: Record<string, string>, db: Db, path: string, headers: Record<string, string> = {}, body?: unknown): Promise<{ status: number; data: any }> {
    for (const [k, v] of Object.entries({ VERCEL: '1', DATABASE_URL: 'postgres://db.example/tickets', SEED_EXAMPLES: 'false', OWNER_EMAIL: OWNER.email, OWNER_PASSWORD: OWNER.password, PUBLIC_URL: '', VERCEL_PROJECT_PRODUCTION_URL: '', ...env })) vi.stubEnv(k, v)
    postgres.db = Object.assign(Object.create(db), { close: async () => {} })   // (a refused start closes its database; this one is still needed)
    const { default: handler } = await import(/* @vite-ignore */ `../server/vercel.ts?copy=${copies++}`)
    const server = createServer((req, res) => void handler(req, res))
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
    try {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
      return { status: res.status, data: await res.json() }
    } finally { server.close() }
  }

  it('it does not answer while any account has the example password, whatever OWNER_PASSWORD says', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const site = { PUBLIC_URL: SITE }
    expect((await visit(site, w.db, '/api/config')).status).toBe(200)
    await withExamplePassword(w.db, w.orgId)
    expect((await visit(site, w.db, '/api/config')).status).toBe(500)
    expect(log.mock.calls.flat().join(' ')).toContain('example@example.test')
  })

  it('links carry the site\'s own address, and without one it does not answer', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await visit({}, w.db, '/api/config')).status).toBe(500)
    expect(log.mock.calls.flat().join(' ')).toContain('PUBLIC_URL is not set')
    expect((await visit({ VERCEL_PROJECT_PRODUCTION_URL: 'name.example.com' }, w.db, '/api/find', { 'x-forwarded-host': 'evil.example' }, { email: 'guest@example.com', locale: 'en' })).status).toBe(200)
    const mail = await w.db.one<{ html: string }>(sql`select html from emails order by created_at desc limit 1`)
    expect([...mail!.html.matchAll(/(?:href|src)="(https?:\/\/[^/"]+)/g)].map(m => m[1]).filter(a => a !== 'https://name.example.com')).toEqual([])
    expect(mail!.html).not.toContain('evil.example')
  })

  it('the request that comes once a day sends the emails that are still waiting', async () => {
    const real = globalThis.fetch
    const handed: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (!String(url).startsWith('https://api.resend.com/')) return real(url, init)
      handed.push(JSON.parse(String(init!.body)).to[0])
      return new Response('{}')
    })
    for (let i = 0; i < 6; i++) await queueEmail(w.db, w.orgId, { to: `guest${i}@example.test`, subject: 'your tickets', html: '<p>x</p>', text: 'x', kind: 'confirmation' })
    const mail = { PUBLIC_URL: SITE, EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 'not-a-real-key', EMAIL_FROM: 'tickets@example.test' }
    expect((await visit(mail, w.db, '/api/config')).status).toBe(200)
    expect(handed).toEqual([])
    expect(await visit(mail, w.db, '/api/cron/emails', { 'user-agent': 'vercel-cron/1.0' })).toEqual({ status: 200, data: { ok: true } })
    expect(handed.sort()).toEqual([0, 1, 2, 3, 4, 5].map(i => `guest${i}@example.test`))
  })

  it('the other one that comes once a day first deletes what need not be kept, and only then asks fever, which gets no request later than 20 seconds into the call', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const site = { PUBLIC_URL: SITE }, daily = { 'user-agent': 'vercel-cron/1.0' }
    const old = async () => {
      await w.db.run(sql`insert into guest_words (id, org_id, kind, locale, body) values ('gw_old', ${w.orgId}, 'ask', 'en', 'x') on conflict (id) do nothing`)
      await w.db.run(sql`insert into privacy_answers (id, org_id, words_id, link, stats, ads, at) values ('pa_old', ${w.orgId}, 'gw_old', true, false, false, now() - interval '3 years')`)
    }
    const left = async () => (await w.db.one<{ n: number }>(sql`select count(*)::int as n from privacy_answers`))!.n
    fever.asked = []
    await old()
    let then = -1
    fever.meanwhile = async () => { then = await left() }
    expect(await visit(site, w.db, '/api/cron/fever', daily)).toEqual({ status: 200, data: { ok: true } })
    expect(then).toBe(0)
    expect(fever.asked).toHaveLength(1)
    expect(fever.asked[0]).toBeLessThanOrEqual(20_000); expect(fever.asked[0]).toBeGreaterThan(0)
    // whatever fever does to us, what we promised to delete is gone
    await old()
    fever.meanwhile = async () => { throw new Error('fever is away') }
    await visit(site, w.db, '/api/cron/fever', daily)
    expect(await left()).toBe(0)
  })

  it('a visitor is who Vercel says, not who the visitor says', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 10; i++) statuses.push((await visit({ PUBLIC_URL: SITE }, w.db, '/api/auth/login', { 'x-forwarded-for': `192.0.2.${i}`, 'x-real-ip': VISITOR }, { email: `staff${i}@example.test`, password: 'a-wrong-guess' })).status)
    expect(statuses).toEqual([...Array(8).fill(401), 429, 429])
  })
})

describe('links', () => {
  it('in emails, calendar files and answers are the site\'s own, whatever name a request asks for', async () => {
    const db = await openDb({})
    const app = createApp(db, { ...loadConfig({ PUBLIC_URL: SITE }), seedExamples: false, ownerEmail: OWNER.email, ownerPassword: OWNER.password }, { now: () => new Date('2027-03-10T09:00:00Z') })
    await seedOne(db, await app.ready(), FIXTURE, 0, new Date('2027-03-10T09:00:00Z'))
    const evil = async (method: string, path: string, body?: unknown) => {
      const { request, ip } = await toRequest(incoming(method, path, { host: 'evil.example', 'x-forwarded-host': 'evil.example' }, body), 1)
      return answer(app, request, { ip })
    }
    const adult = (await evil('GET', `/api/runs/${w.slug}`)).data.tickets.find((t: any) => t.code === 'adult').id
    const { token } = (await evil('POST', '/api/orders', { run: w.slug, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: adult, qty: 1 }], addons: [], buyer: { name: 'A Guest', email: 'guest@example.com' }, locale: 'en' })).data
    expect((await evil('POST', `/api/orders/${token}/pay`, { outcome: 'approve' })).data.status).toBe('paid')
    expect((await evil('POST', '/api/find', { email: 'guest@example.com', locale: 'en' })).status).toBe(200)
    expect((await evil('GET', `/api/orders/${token}/calendar.ics`)).data.replace(/\r\n /g, '')).toContain(`${SITE}/o/${token}`)
    const mails = await db.query<{ kind: string; html: string; body_text: string }>(sql`select kind, html, body_text from emails`)
    expect(mails.map(m => m.kind).sort()).toEqual(['confirmation', 'find'])
    for (const m of mails) { expect(m.html + m.body_text).toContain(`${SITE}/o/${token}`); expect(m.html + m.body_text).not.toContain('evil.example') }
  })
})

describe('the README', () => {
  const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
  const readme = read('README.md')

  it('names every place that keeps search engines away, so going live misses none', () => {
    for (const [file, sign] of [['scripts/build-vercel.mjs', /x-robots-tag/], ['web/index.html', /name="robots"[^>]*noindex/], ['public/robots.txt', /Disallow: \/\s/]] as const) {
      if (sign.test(read(file))) expect(readme.includes(file), file).toBe(true)
    }
  })

  it('has every setting the server reads, and the start command for one server has PUBLIC_URL in it', () => {
    const names = new Set([...read('server/config.ts').matchAll(/(?:text|flag|whole)\('([A-Z_]+)'|env\.([A-Z_]+)/g)].map(m => m[1] ?? m[2]).filter(n => !n.startsWith('VERCEL')))
    expect(names.size).toBeGreaterThan(15)
    expect([...names].filter(name => !readme.includes(name))).toEqual([])
    expect(/PUBLIC_URL=\S+ .*npm start/.test(readme)).toBe(true)
  })
})
