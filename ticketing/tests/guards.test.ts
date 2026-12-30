// Who may call what. These tests walk every address the API has, so a new one cannot be left open by accident.
import { beforeAll, describe, expect, it } from 'vitest'
import { ROUTES } from '../server/app'
import { createDevice, createStaff } from '../server/domain/auth'
import { ROLE_LEVEL, type Role, type Route } from '../server/lib/http'
import { sql } from '../server/db/index'
import { makeWorld, OWNER, type World } from './helpers'

let w: World
const cookies: Partial<Record<Role, string>> = {}
let boothKey = '', kioskKey = ''

/** the route's address with something in place of each :name */
const pathOf = (r: Route) => r.path.replace(/:([a-z_]+)/g, 'x')
const call = (r: Route, headers: Record<string, string> = {}) => w.app.fetch(new Request('http://test' + pathOf(r), {
  method: r.method, headers: { ...(r.method === 'GET' ? {} : { 'content-type': 'application/json' }), ...headers }, body: r.method === 'GET' ? undefined : '{}',
}), { ip: '10.9.9.9' })
const code = async (res: Response) => (res.headers.get('content-type')?.includes('json') ? ((await res.json()) as any)?.error?.code : undefined)

beforeAll(async () => {
  w = await makeWorld()
  for (const role of ['door', 'box_office', 'manager'] as Role[]) {
    await createStaff(w.db, w.orgId, { email: `${role}@example.test`, name: role, role, password: 'a-long-test-password' })
  }
  for (const role of ['door', 'box_office', 'manager', 'owner'] as Role[]) {
    const res = await w.app.fetch(new Request('http://test/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: role === 'owner' ? OWNER.email : `${role}@example.test`, password: OWNER.password }) }), { ip: `10.1.1.${ROLE_LEVEL[role]}` })
    expect(res.status, role).toBe(200)
    cookies[role] = res.headers.getSetCookie()[0].split(';')[0]
  }
  boothKey = (await createDevice(w.db, w.orgId, { kind: 'booth', name: 'Booth 1' })).token
  kioskKey = (await createDevice(w.db, w.orgId, { kind: 'kiosk', name: 'Kiosk 1', run_id: w.runId })).token
})

describe('every address says who may call it', () => {
  it('and the ones open to anyone are exactly the ones meant to be', () => {
    const open = ROUTES.filter(r => r.access === 'public').map(r => `${r.method} ${r.path}`).sort()
    expect(open).toEqual([
      'GET /api/config',
      'GET /api/news/:token',
      'GET /api/orders/:token',
      'GET /api/orders/:token/calendar.ics',
      'GET /api/runs',
      'GET /api/runs/:slug',
      'GET /api/runs/:slug/calendar',
      'GET /api/runs/:slug/day',
      'GET /api/shows',
      'GET /api/shows/:slug',
      'GET /api/tickets/:code',
      'GET /api/tickets/:code/qr.png',
      'GET /api/trackers',
      'GET /go/:code',
      'GET /go/:code/fever',
      'POST /api/auth/login',
      'POST /api/auth/logout',
      'POST /api/find',
      'POST /api/from',
      'POST /api/groups',
      'POST /api/news/:token',
      'POST /api/orders',
      'POST /api/orders/:token/cancel',
      'POST /api/orders/:token/heard',
      'POST /api/orders/:token/move',
      'POST /api/orders/:token/pay',
      'POST /api/orders/:token/resend',
      'POST /api/orders/:token/told',
      'POST /api/privacy',
      'POST /api/quote',
      'POST /api/voucher-orders',
      'POST /api/vouchers/check',
      'POST /api/waiting',
    ])
  })

  it('and whatever marketing opened to guests has a limit on tries, all but the named links', async () => {
    const marketing = ['/go/:code', '/go/:code/fever', '/api/from', '/api/privacy', '/api/trackers', '/api/waiting', '/api/news/:token', '/api/orders/:token/told', '/api/orders/:token/heard']
    const without = ROUTES.filter(r => marketing.includes(r.path) && !r.limit).map(r => r.path)
    // a whole station or phone network can stand behind one internet address: a guest who met a limit there would read a line of raw text instead of the exhibition
    expect(without).toEqual(['/go/:code', '/go/:code/fever'])
    const seen = new Set<number>()
    for (let i = 0; i < 310; i++) seen.add((await w.app.fetch(new Request('http://test/go/K7QM2X'), { ip: '10.9.9.8' })).status)
    expect([...seen]).toEqual([302])
  })

  it('and a crowd behind one internet address stays under it: nobody\'s visit is lost, everybody can answer, and a full venue can sell', async () => {
    // what is done now and then lets 25 families through in ten minutes, like every limit for guests
    for (const r of ROUTES.filter(r => r.limit && ['/api/waiting', '/api/news/:token', '/api/orders/:token/told'].includes(r.path))) expect(r.limit!.max * 600 / r.limit!.windowSec, `${r.method} ${r.path}`).toBeGreaterThanOrEqual(25)
    const ask = async (path: string, body?: object) => (await w.app.fetch(new Request('http://test' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}), { ip: '10.9.9.7' }))
    const words = (await (await ask('/api/config')).json() as any).privacy.words.en.id, seen = new Set<string>()
    const all: [string, object?][] = [['/api/from', { query: 'utm_source=poster', site: null }], ['/api/privacy', { link: false, stats: false, ads: false, words }], ['/api/trackers'], ['/api/orders/x/heard', { heard: 'poster' }]]
    for (let i = 0; i < 310; i++) for (const [path, body] of all) seen.add(`${path} ${(await ask(path, body)).status}`)
    expect([...seen].filter(s => s.endsWith(' 429'))).toEqual([])
    expect([...seen]).toEqual(expect.arrayContaining(['/api/from 200', '/api/privacy 200']))
  })

  it('and about marketing managers decide, but the company\'s own data and the ad trackers belong to the owner', () => {
    const marketing = ROUTES.filter(r => r.path.startsWith('/api/admin/marketing/'))
    expect(marketing.length).toBeGreaterThan(1)
    for (const r of marketing) {
      const owners = r.method !== 'GET' && /^\/api\/admin\/marketing\/(company|trackers)(\/|$)/.test(r.path)
      expect(r.access, `${r.method} ${r.path}`).toBe(owners ? 'owner' : 'manager')
    }
  })

  it('keeps each part of the API under its own address', () => {
    for (const r of ROUTES) {
      const where = `${r.method} ${r.path}`
      if (r.access === 'booth') expect(r.path.startsWith('/api/booth/'), where).toBe(true)
      if (r.access === 'kiosk') expect(r.path.startsWith('/api/kiosk/'), where).toBe(true)
      if (r.path.startsWith('/api/admin/')) expect(['manager', 'owner'], where).toContain(r.access)
      if (r.path.startsWith('/api/staff/') || r.path.startsWith('/api/door/')) expect(['door', 'box_office', 'manager', 'owner'], where).toContain(r.access)
    }
  })

  it('turns away anyone who is not signed in from everything that is not public', async () => {
    const closed = ROUTES.filter(r => r.access !== 'public')
    expect(closed.length).toBeGreaterThan(40)
    for (const r of closed) {
      const res = await call(r)
      expect(res.status, `${r.method} ${r.path}`).toBe(401)
    }
  })

  it('turns away staff whose role is too low, and lets the right role through the door', async () => {
    const roles: Role[] = ['door', 'box_office', 'manager', 'owner']
    for (const r of ROUTES.filter(r => roles.includes(r.access as Role))) {
      for (const role of roles) {
        const res = await call(r, { cookie: cookies[role]! })
        const where = `${role} → ${r.method} ${r.path}`
        if (ROLE_LEVEL[role] < ROLE_LEVEL[r.access as Role]) expect(res.status, where).toBe(403)
        else { expect(res.status, where).not.toBe(401); expect(await code(res), where).not.toBe('forbidden') }   // past the guard: whatever the handler then says about our made-up request
      }
    }
  })

  it('does not take a staff sign-in for a device key, or one kind of device for another', async () => {
    for (const r of ROUTES.filter(r => r.access === 'booth' || r.access === 'kiosk')) {
      const where = `${r.method} ${r.path}`
      expect((await call(r, { cookie: cookies.owner! })).status, where).toBe(401)
      expect((await call(r, { authorization: 'Bearer isd_notakey' })).status, where).toBe(401)
      expect((await call(r, { authorization: `Bearer ${r.access === 'booth' ? kioskKey : boothKey}` })).status, where).toBe(401)
      expect((await call(r, { authorization: `Bearer ${r.access === 'booth' ? boothKey : kioskKey}` })).status, where).not.toBe(401)
    }
  })

  it('does not let a device key open staff pages', async () => {
    for (const r of ROUTES.filter(r => ['door', 'box_office', 'manager', 'owner'].includes(r.access))) {
      expect((await call(r, { authorization: `Bearer ${boothKey}` })).status, `${r.method} ${r.path}`).toBe(401)
    }
  })
})

describe('requests that change something', () => {
  it('must come from this site, not from a page somewhere else', async () => {
    const order = { run: w.slug, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty: 1 }], addons: [], buyer: { name: 'A Guest', email: 'a@example.com' }, locale: 'en' }
    const from = (origin: string) => w.app.fetch(new Request('http://test/api/orders', { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(order) }))
    expect((await from('http://evil.example')).status).toBe(403)
    expect((await from('http://test')).status).toBe(200)
  })

  it('must be JSON, so a plain form on another site cannot send them', async () => {
    for (const type of ['application/x-www-form-urlencoded', 'text/plain', 'multipart/form-data; boundary=x']) {
      const res = await w.app.fetch(new Request('http://test/api/auth/login', { method: 'POST', headers: { 'content-type': type }, body: 'email=a@example.com&password=x' }))
      expect(res.status, type).toBe(415)
    }
    const broken = await w.app.fetch(new Request('http://test/api/quote', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{not json' }))
    expect(broken.status).toBe(400)
    expect(await code(broken)).toBe('bad_json')
  })

  it('say which fields are wrong without running anything', async () => {
    const res = await w.api('POST', '/api/orders', { run: w.slug, access: 'timed', tickets: 'two', buyer: { name: '', email: 'nope' }, locale: 'fr' })
    expect(res.status).toBe(400)
    expect(Object.keys(res.data.error.fields).sort()).toEqual(['buyer.email', 'buyer.name', 'locale', 'tickets'])
  })
})

describe('answers', () => {
  it('are never cached and never guessed at by the browser', async () => {
    const res = await w.app.fetch(new Request('http://test/api/runs'))
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('say "nothing here" for addresses that do not exist, without a stack trace', async () => {
    const res = await w.app.fetch(new Request('http://test/api/nothing/here'))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: { code: 'not_found', message: 'there is nothing at that address' } })
  })

  it('keep one guest out of another guest\'s order: the link is the key, the order number is not', async () => {
    const made = await w.api('POST', '/api/orders', { run: w.slug, access: 'timed', date: '2027-03-11', time: '12:00', tickets: [{ id: w.ids.adult, qty: 1 }], addons: [], buyer: { name: 'A Guest', email: 'a@example.com' }, locale: 'en' })
    expect(made.data.token).toMatch(/^[a-z0-9]{32}$/)
    expect((await w.api('GET', `/api/orders/${made.data.number}`)).status).toBe(404)
    // one character different (the last one, changed to something it is not)
    expect((await w.api('GET', `/api/orders/${made.data.token.slice(0, 31)}${made.data.token.endsWith('x') ? 'y' : 'x'}`)).status).toBe(404)
  })
})

describe('signing in', () => {
  it('gives the same answer for a wrong password and for an account that does not exist', async () => {
    const tryIt = (email: string, ip: string) => w.app.fetch(new Request('http://test/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'wrong-password-here' }) }), { ip })
    const a = await tryIt(OWNER.email, '10.2.0.1'), b = await tryIt('nobody@example.test', '10.2.0.2')
    expect(a.status).toBe(401)
    expect(await a.json()).toEqual(await b.json())
  })

  it('keeps the session in a cookie pages cannot read, marked secure on https', async () => {
    const login = (url: string, ip: string) => w.app.fetch(new Request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(OWNER) }), { ip })
    const plain = (await login('http://test/api/auth/login', '10.3.0.1')).headers.getSetCookie()[0]
    expect(plain).toMatch(/^is_session=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+$/)
    const secure = (await login('https://test/api/auth/login', '10.3.0.2')).headers.getSetCookie()[0]
    expect(secure).toMatch(/; Secure$/)
  })

  it('stops a guesser after a few tries, from one address or against one account', async () => {
    const tryIt = (email: string, ip: string) => w.app.fetch(new Request('http://test/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'wrong-password-here' }) }), { ip })
    const fromOne: number[] = []
    for (let i = 0; i < 10; i++) fromOne.push((await tryIt(`someone${i}@example.test`, '10.4.0.1')).status)
    expect(fromOne).toEqual([401, 401, 401, 401, 401, 401, 401, 401, 429, 429])
    const atOne: number[] = []
    for (let i = 0; i < 14; i++) atOne.push((await tryIt('victim@example.test', `10.5.0.${i}`)).status)
    expect(atOne.slice(0, 12).every(s => s === 401)).toBe(true)
    expect(atOne.slice(12)).toEqual([429, 429])
  })

  it('counts only wrong tries: a venue signing in on every tablet from one address locks nobody out', async () => {
    const tryIt = (body: unknown, ip: string) => w.app.fetch(new Request('http://test/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), { ip })
    const right: number[] = []
    for (let i = 0; i < 20; i++) right.push((await tryIt(OWNER, '10.7.0.1')).status)
    expect(right.every(s => s === 200)).toBe(true)
    // wrong tries from that same address are still counted, eight and no more
    const wrong: number[] = []
    for (let i = 0; i < 10; i++) wrong.push((await tryIt({ email: `someone${i}@example.test`, password: 'wrong-password-here' }, '10.7.0.1')).status)
    expect(wrong).toEqual([401, 401, 401, 401, 401, 401, 401, 401, 429, 429])
    // and while that address is shut out, the right password from it waits too
    expect((await tryIt(OWNER, '10.7.0.1')).status).toBe(429)
    expect((await tryIt(OWNER, '10.7.0.2')).status).toBe(200)
    // many wrong tries sent at the same moment are all counted
    const burst = await Promise.all(Array.from({ length: 12 }, (_, i) => tryIt({ email: `burst${i}@example.test`, password: 'wrong-password-here' }, '10.7.0.9')))
    expect(burst.filter(r => r.status === 401)).toHaveLength(8)
    expect(burst.filter(r => r.status === 429)).toHaveLength(4)
  })

  it('ends when signing out: the old cookie opens nothing', async () => {
    const res = await w.app.fetch(new Request('http://test/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(OWNER) }), { ip: '10.6.0.1' })
    const cookie = res.headers.getSetCookie()[0].split(';')[0]
    const me = () => w.app.fetch(new Request('http://test/api/auth/me', { headers: { cookie } }))
    expect((await me()).status).toBe(200)
    await w.app.fetch(new Request('http://test/api/auth/logout', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{}' }))
    expect((await me()).status).toBe(401)
  })

  it('stops working the moment an account is switched off', async () => {
    const { sql } = await import('../server/db/index')
    const me = () => w.app.fetch(new Request('http://test/api/auth/me', { headers: { cookie: cookies.door! } }))
    expect((await me()).status).toBe(200)
    await w.db.run(sql`update staff set active = false where email = 'door@example.test'`)
    expect((await me()).status).toBe(401)
  })
})

describe('a guest with no email', () => {
  const order = (buyer?: unknown) => ({ run: w.slug, access: 'timed', date: '2027-03-10', time: '13:00', tickets: [{ id: w.ids.adult, qty: 1 }], addons: [], locale: 'en', ...(buyer === undefined ? {} : { buyer }) })

  it('cannot buy online', async () => {
    expect((await w.api('POST', '/api/orders', order())).status).toBe(400)
    expect((await w.api('POST', '/api/orders', order({ name: 'A Guest' }))).status).toBe(400)
  })

  it('can buy at a kiosk, and nothing is emailed anywhere', async () => {
    const { sql } = await import('../server/db/index')
    const before = (await w.db.one<{ n: number }>(sql`select count(*)::int as n from emails`))!.n
    const made = await w.api('POST', '/api/orders', order(), { authorization: `Bearer ${kioskKey}` })
    expect(made.status).toBe(200)
    expect(made.data).toMatchObject({ channel: 'kiosk', buyer: { name: null, email: null } })
    const paid = await w.api('POST', `/api/orders/${made.data.token}/pay`, { outcome: 'approve' }, { authorization: `Bearer ${kioskKey}` })
    expect(paid.data).toMatchObject({ status: 'paid' })
    expect(paid.data.tickets).toHaveLength(1)
    expect((await w.db.one<{ n: number }>(sql`select count(*)::int as n from emails`))!.n).toBe(before)
  })
})

describe('with practice mode switched off', () => {
  it('takes no pretend payment anywhere: not online, not at a kiosk, not at the box office', async () => {
    const { createApp } = await import('../server/app')
    const { loadConfig } = await import('../server/config')
    // the same database, started the way a company would start it once it takes real money
    const real = createApp(w.db, { ...loadConfig({}), practice: false, seedExamples: false, ownerEmail: OWNER.email, ownerPassword: OWNER.password }, { now: () => new Date('2027-03-10T09:00:00Z') })
    await real.ready()
    const ask = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
      const res = await real.fetch(new Request('http://test' + path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers } }), { ip: '10.9.9.8' })
      return { status: res.status, data: (await res.json()) as any }
    }
    const visit = (extra: Record<string, unknown>) => ({ access: 'timed', date: '2027-03-11', time: '14:00', tickets: [{ id: w.ids.adult, qty: 1 }], addons: [], ...extra })
    expect((await ask('GET', '/api/config')).data.practice).toBe(false)
    // the tests above this one paid in practice mode: what counts is that nothing more is added from here on
    const pretended = async () => (await w.db.one<{ n: number }>(sql`select count(*)::int as n from payments where provider = 'practice'`))!.n
    const before = await pretended()

    // online: there is no way to pay, so an order is not even started, and one from before cannot be paid for
    const wanted = visit({ run: w.slug, buyer: { name: 'A Guest', email: 'guest@example.com' }, locale: 'en' })
    expect(await ask('POST', '/api/orders', wanted)).toMatchObject({ status: 501, data: { error: { code: 'no_payments' } } })
    const order = (await w.api('POST', '/api/orders', wanted)).data
    expect(order.status).toBe('pending')
    for (const outcome of ['approve', 'decline']) {
      const pay = await ask('POST', `/api/orders/${order.token}/pay`, { outcome })
      expect(pay.status, outcome).toBe(501)
      expect(pay.data.error.code).toBe('no_payments')
    }
    expect((await ask('GET', `/api/orders/${order.token}`)).data).toMatchObject({ status: 'pending', tickets: [] })

    // a kiosk is told so, and starts no order either
    const kiosk = { authorization: `Bearer ${kioskKey}` }
    expect((await ask('GET', '/api/kiosk/me', undefined, kiosk)).data.practice).toBe(false)
    expect((await ask('POST', '/api/orders', visit({ run: w.slug, date: '2027-03-10', buyer: {}, locale: 'en' }), kiosk)).status).toBe(501)

    // the box office still takes cash, which is real money in a real till; it has never had a pretend way of paying to offer
    const staff = { cookie: cookies.box_office! }
    const pretend = await ask('POST', '/api/staff/sales', visit({ run_id: w.runId, tenders: [{ type: 'practice' }] }), staff)
    expect(pretend.status).toBe(400)
    const cash = await ask('POST', '/api/staff/sales', visit({ run_id: w.runId, tenders: [{ type: 'cash', tendered: 5000 }] }), staff)
    expect(cash.status).toBe(200)
    expect(cash.data.order.view.status).toBe('paid')
    expect(await pretended()).toBe(before)
  })
})

describe('the example password', () => {
  it('is the one written in .env.example, so the two cannot drift apart', async () => {
    const { readFileSync } = await import('node:fs')
    const { EXAMPLE_OWNER_PASSWORD } = await import('../server/config')
    const line = readFileSync(new URL('../.env.example', import.meta.url), 'utf8').split('\n').find(l => l.startsWith('OWNER_PASSWORD='))
    expect(line).toBe(`OWNER_PASSWORD=${EXAMPLE_OWNER_PASSWORD}`)
  })

  it('is noticed on any account that can still sign in with it, and on no other', async () => {
    const { EXAMPLE_OWNER_PASSWORD } = await import('../server/config')
    const { staffWithExamplePassword } = await import('../server/domain/auth')
    expect(await staffWithExamplePassword(w.db)).toEqual([])
    // nobody can be given it any more, so this is an account from before that rule
    const { hashPassword } = await import('../server/lib/crypto')
    const id = await createStaff(w.db, w.orgId, { email: 'forgotten@example.test', name: 'Forgotten', role: 'manager', password: 'a-long-test-password' })
    await w.db.run(sql`update staff set password_hash = ${await hashPassword(EXAMPLE_OWNER_PASSWORD)} where id = ${id}`)
    expect(await staffWithExamplePassword(w.db)).toEqual(['forgotten@example.test'])
    // switched off, the account cannot sign in, so it no longer counts
    await w.db.run(sql`update staff set active = false where id = ${id}`)
    expect(await staffWithExamplePassword(w.db)).toEqual([])
  })
})
