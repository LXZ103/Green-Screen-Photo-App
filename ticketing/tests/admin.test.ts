import { beforeEach, describe, expect, it } from 'vitest'
import { sql } from '../server/db/index'
import { migrate } from '../server/db/schema'
import { createStaff } from '../server/domain/auth'
import { adminRoutes } from '../server/routes/admin'
import { buyer, makeWorld, OWNER, type World } from './helpers'

let w: World
beforeEach(async () => { w = await makeWorld() })

type Api = World['api']
/** another person at another computer: their own cookies, their own address */
function visitor(w: World, ip: string): Api {
  let cookie = ''
  return async (method, path, body, headers = {}) => {
    const res = await w.app.fetch(new Request('http://test' + path, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(cookie ? { cookie } : {}), ...headers },
    }), { ip })
    const set = res.headers.getSetCookie?.()[0]
    if (set) cookie = set.split(';')[0]
    const type = res.headers.get('content-type') || ''
    return { status: res.status, data: type.includes('json') ? await res.json() : await res.arrayBuffer(), headers: res.headers }
  }
}
let nextIp = 20
async function signedIn(w: World, who: { email: string; password: string }): Promise<Api> {
  const api = visitor(w, `10.0.1.${nextIp++}`)
  const r = await api('POST', '/api/auth/login', who)
  if (r.status !== 200) throw new Error('sign-in failed: ' + JSON.stringify(r.data))
  return api
}
const PASSWORD = 'another-long-password'
async function person(w: World, role: 'owner' | 'manager' | 'box_office' | 'door', orgId = w.orgId): Promise<{ id: string; email: string; password: string; api: Api }> {
  const email = `${role}-${nextIp}@example.com`
  const id = await createStaff(w.db, orgId, { email, name: `Example ${role}`, role, password: PASSWORD })
  return { id, email, password: PASSWORD, api: await signedIn(w, { email, password: PASSWORD }) }
}

const L = (en: string, es = en + ' (es)') => ({ en, es })
const hours: [string, string][] = [['10:00', '18:00']]
const venueBody = (extra: Record<string, unknown> = {}) => ({
  name: 'Example Hall', city: 'Springfield', region: 'IL', country: 'us', address: '1 Example Street', timezone: 'UTC', currency: 'usd', locale: 'en',
  tax: { mode: 'none', rate_bps: 0, label: { en: '', es: '' } }, ...extra,
})
const exhibitionBody = (extra: Record<string, unknown> = {}) => ({
  slug: 'new-show', name: 'New Show', short: 'New',
  content: { tagline: L('A new show'), description: L('All about it'), highlights: [L('One thing')], ages: L('All ages'), good_to_know: [], faq: [{ q: L('Is it good?'), a: L('Yes') }] },
  art: { hero: '/exhibits/new-show/hero.jpg', card: '', tall: '', voucher: '' }, tint: '#203040', duration_minutes: 60, voucher: null, active: true, ...extra,
})
const runBody = (exhibition_id: string, venue_id: string, extra: Record<string, unknown> = {}) => ({
  exhibition_id, venue_id, slug: 'new-show-springfield', status: 'draft', starts_on: '2027-03-01', ends_on: '2027-05-31',
  weekly: { mon: hours, tue: hours, wed: hours, thu: hours, fri: hours, sat: hours, sun: [] }, closed_dates: [], peak_dates: [],
  slot_minutes: 30, slot_capacity: 5, last_entry_minutes: 60, day_capacity: null, open_capacity: null, fee_per_ticket: 100, fee_display: 'added',
  reschedule_cutoff_hours: 24, early_minutes: 15, late_minutes: 30, ...extra,
})
const ticketBody = (code: string, price: number, extra: Record<string, unknown> = {}) => ({
  code, name: L(code), description: null, access: 'timed', price, weekend_price: null, peak_price: null, admits: 1, online: true, active: true, ...extra,
})
const promoBody = (code: string, extra: Record<string, unknown> = {}) => ({ code, label: L('Spring offer'), kind: 'percent', value: 15, max_uses: null, starts_on: null, ends_on: null, scope: 'run', active: true, ...extra })

const timed = (w: World, qty: number, extra: Record<string, unknown> = {}) => ({ run: w.slug, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty }], addons: [], buyer, locale: 'en', ...extra })
const left = async (w: World, date = '2027-03-11', time = '11:00') => (await w.api('GET', `/api/runs/${w.slug}/day?date=${date}`)).data.slots.find((s: any) => s.time === time).left
/** a guest buys and pays; answers the order as the guest sees it */
async function buy(w: World, qty: number, extra: Record<string, unknown> = {}): Promise<any> {
  const guest = visitor(w, '10.0.2.1')
  const order = await guest('POST', '/api/orders', timed(w, qty, extra))
  if (order.status !== 200) throw new Error('could not order: ' + JSON.stringify(order.data))
  const paid = await guest('POST', `/api/orders/${order.data.token}/pay`, { outcome: 'approve' })
  if (paid.status !== 200) throw new Error('could not pay: ' + JSON.stringify(paid.data))
  return paid.data
}
/** the back office's id for an order, found the way a manager would: by its number */
async function adminOrder(api: Api, number: string): Promise<any> {
  const list = await api('GET', `/api/admin/orders?q=${encodeURIComponent(number)}`)
  expect(list.data.rows).toHaveLength(1)
  return (await api('GET', `/api/admin/orders/${list.data.rows[0].id}`)).data
}
const fixtureRun = async (api: Api) => (await api('GET', `/api/admin/runs/${w.runId}`)).data
const realDay = (offset = 0) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)

describe('who may come in', () => {
  const address = (path: string) => path.replace(/:[a-z_]+/g, 'x')
  it('keeps every route under /api/admin/, out of the part that belongs to operations, and never twice', () => {
    expect(adminRoutes.length).toBeGreaterThan(40)
    const seen = new Set<string>()
    for (const r of adminRoutes) {
      expect(r.path.startsWith('/api/admin/')).toBe(true)
      const first = r.path.slice('/api/admin/'.length).split('/')[0]
      expect(first).not.toBe('ops')
      expect(first.startsWith(':')).toBe(false)
      const key = `${r.method} ${r.path.replace(/:[a-z_]+/g, ':')}`
      expect(seen.has(key)).toBe(false)
      seen.add(key)
      expect(['manager', 'owner']).toContain(r.access)
    }
  })
  it('answers 401 to someone who has not signed in, on every route', async () => {
    const nobody = visitor(w, '10.0.3.1')
    for (const r of adminRoutes) {
      const res = await nobody(r.method, address(r.path), r.method === 'GET' ? undefined : {})
      expect(`${r.method} ${r.path} ${res.status}`).toBe(`${r.method} ${r.path} 401`)
    }
  })
  it('answers 403 to a box-office account and to a door account, on every route', async () => {
    for (const role of ['box_office', 'door'] as const) {
      const { api } = await person(w, role)
      expect((await api('GET', '/api/auth/me')).status).toBe(200)
      for (const r of adminRoutes) {
        const res = await api(r.method, address(r.path), r.method === 'GET' ? undefined : {})
        expect(`${role} ${r.method} ${r.path} ${res.status}`).toBe(`${role} ${r.method} ${r.path} 403`)
      }
    }
  })
  it('lets a manager in everywhere except staff accounts and changing the settings', async () => {
    const manager = await person(w, 'manager')
    for (const path of ['today', 'orders', 'exhibitions', 'venues', 'runs', 'settings', 'devices', 'emails', 'activity']) {
      expect(`${path} ${(await manager.api('GET', `/api/admin/${path}`)).status}`).toBe(`${path} 200`)
    }
    expect((await manager.api('GET', '/api/admin/staff')).status).toBe(403)
    expect((await manager.api('POST', '/api/admin/staff', { name: 'Example Person', email: 'new@example.com', role: 'door', password: PASSWORD })).status).toBe(403)
    expect((await manager.api('PATCH', `/api/admin/staff/${manager.id}`, { role: 'owner' })).status).toBe(403)
    expect((await manager.api('POST', `/api/admin/staff/${manager.id}/password`, { password: PASSWORD })).status).toBe(403)
    expect((await manager.api('PUT', '/api/admin/settings', { name: 'Mine now', box_office_refunds: true, support_email: null })).status).toBe(403)
    expect((await w.db.one<{ role: string }>(sql`select role from staff where id = ${manager.id}`))!.role).toBe('manager')
    expect(await w.db.query(sql`select id from staff where email = 'new@example.com'`)).toHaveLength(0)
  })
})

describe('staff accounts', () => {
  beforeEach(() => w.signIn())
  it('adds someone who can then sign in, and asks for a real password and an unused email', async () => {
    const made = await w.api('POST', '/api/admin/staff', { name: 'Example Seller', email: 'Seller@Example.com', role: 'box_office', password: PASSWORD })
    expect(made.status).toBe(200)
    expect(made.data).toMatchObject({ name: 'Example Seller', email: 'seller@example.com', role: 'box_office', active: true, you: false, sessions: 0 })
    const seller = await signedIn(w, { email: 'seller@example.com', password: PASSWORD })
    expect((await seller('GET', '/api/auth/me')).data).toMatchObject({ role: 'box_office' })
    const list = (await w.api('GET', '/api/admin/staff')).data
    expect(list).toHaveLength(2)
    expect(list.find((s: any) => s.email === OWNER.email)).toMatchObject({ role: 'owner', you: true })
    expect(list.find((s: any) => s.email === 'seller@example.com')).toMatchObject({ sessions: 1 })

    const short = await w.api('POST', '/api/admin/staff', { name: 'Example Two', email: 'two@example.com', role: 'door', password: 'short' })
    expect(short.status).toBe(400)
    expect(short.data.error.fields.password).toBe('use at least 10 characters')
    const again = await w.api('POST', '/api/admin/staff', { name: 'Example Three', email: 'seller@example.com', role: 'door', password: PASSWORD })
    expect(again.status).toBe(400)
    expect(again.data.error.fields).toHaveProperty('email')
    const odd = await w.api('POST', '/api/admin/staff', { name: '', email: 'nope', role: 'king', password: PASSWORD })
    expect(Object.keys(odd.data.error.fields).sort()).toEqual(['email', 'name', 'role'])
  })
  it('never lets the last owner be removed or downgraded, and nobody switch off or downgrade themselves', async () => {
    const me = (await w.api('GET', '/api/admin/staff')).data[0]
    const down = await w.api('PATCH', `/api/admin/staff/${me.id}`, { role: 'manager' })
    expect(down.status).toBe(409)
    expect(down.data.error.code).toBe('last_owner')
    const off = await w.api('PATCH', `/api/admin/staff/${me.id}`, { active: false })
    expect(off.data.error.code).toBe('last_owner')

    // with a second owner there is someone left, but it still cannot be done to yourself
    const second = await person(w, 'owner')
    expect((await w.api('PATCH', `/api/admin/staff/${me.id}`, { role: 'manager' })).data.error.code).toBe('yourself')
    expect((await w.api('PATCH', `/api/admin/staff/${me.id}`, { active: false })).data.error.code).toBe('yourself')
    expect((await w.api('PATCH', `/api/admin/staff/${me.id}`, { name: 'Example Owner' })).status).toBe(200)
    expect((await w.db.one<{ role: string; active: boolean }>(sql`select role, active from staff where id = ${me.id}`))).toEqual({ role: 'owner', active: true })

    // the other owner can do it, and is then the last one
    const gone = await second.api('PATCH', `/api/admin/staff/${me.id}`, { active: false })
    expect(gone.status).toBe(200)
    expect(gone.data).toMatchObject({ active: false, sessions: 0 })
    expect((await w.api('GET', '/api/admin/staff')).status).toBe(401)
    expect((await second.api('PATCH', `/api/admin/staff/${second.id}`, { role: 'manager' })).data.error.code).toBe('last_owner')
    expect((await second.api('PATCH', `/api/admin/staff/${second.id}`, { active: false })).data.error.code).toBe('last_owner')
    // an owner who is switched off does not count as an owner who is left
    expect((await second.api('PATCH', `/api/admin/staff/${me.id}`, { role: 'manager' })).status).toBe(200)
    expect((await second.api('PATCH', `/api/admin/staff/${second.id}`, { role: 'manager' })).data.error.code).toBe('last_owner')
  })
  it('signs someone out everywhere when their account is switched off', async () => {
    const seller = await person(w, 'box_office')
    const secondDevice = await signedIn(w, seller)
    expect((await secondDevice('GET', '/api/auth/me')).status).toBe(200)
    const off = await w.api('PATCH', `/api/admin/staff/${seller.id}`, { active: false })
    expect(off.data).toMatchObject({ active: false, sessions: 0 })
    expect((await seller.api('GET', '/api/auth/me')).status).toBe(401)
    expect((await secondDevice('GET', '/api/auth/me')).status).toBe(401)
    expect(await w.db.query(sql`select 1 as x from sessions where staff_id = ${seller.id}`)).toHaveLength(0)
    expect((await visitor(w, '10.0.4.1')('POST', '/api/auth/login', seller)).status).toBe(401)
    // switched on again, they sign in with the same password
    expect((await w.api('PATCH', `/api/admin/staff/${seller.id}`, { active: true })).data.active).toBe(true)
    expect((await visitor(w, '10.0.4.2')('POST', '/api/auth/login', seller)).status).toBe(200)
  })
  it('sets a new password, which signs them out everywhere and stops the old one working', async () => {
    const seller = await person(w, 'door')
    const weak = await w.api('POST', `/api/admin/staff/${seller.id}/password`, { password: 'too-short' })
    expect(weak.data.error.fields.password).toBe('use at least 10 characters')
    expect((await seller.api('GET', '/api/auth/me')).status).toBe(200)
    const set = await w.api('POST', `/api/admin/staff/${seller.id}/password`, { password: 'a-brand-new-password' })
    expect(set.data).toEqual({ ok: true, signed_out: 'everywhere' })
    expect((await seller.api('GET', '/api/auth/me')).status).toBe(401)
    expect((await visitor(w, '10.0.4.3')('POST', '/api/auth/login', seller)).status).toBe(401)
    expect((await visitor(w, '10.0.4.4')('POST', '/api/auth/login', { email: seller.email, password: 'a-brand-new-password' })).status).toBe(200)
    expect((await w.api('POST', '/api/admin/staff/stf_nobody/password', { password: 'a-brand-new-password' })).status).toBe(404)
  })
  it('keeps you signed in here when you change your own password, and signs your other devices out', async () => {
    const elsewhere = await signedIn(w, OWNER)
    const me = (await w.api('GET', '/api/admin/staff')).data.find((s: any) => s.you)
    expect(me.sessions).toBe(2)
    const set = await w.api('POST', `/api/admin/staff/${me.id}/password`, { password: 'my-own-new-password' })
    expect(set.data.signed_out).toBe('other_devices')
    expect((await w.api('GET', '/api/admin/staff')).status).toBe(200)
    expect((await elsewhere('GET', '/api/auth/me')).status).toBe(401)
  })
  it('changes a role, and writes who did it', async () => {
    const seller = await person(w, 'door')
    const up = await w.api('PATCH', `/api/admin/staff/${seller.id}`, { role: 'manager' })
    expect(up.data.role).toBe('manager')
    expect((await seller.api('GET', '/api/admin/runs')).status).toBe(200)
    const log = await w.db.one<{ actor: string; detail: any }>(sql`select actor, detail from audit_log where action = 'staff.role_changed' and entity_id = ${seller.id}`)
    expect(log!.detail.role).toEqual({ from: 'door', to: 'manager' })
    expect((await w.api('PATCH', '/api/admin/staff/stf_nobody', { role: 'door' })).status).toBe(404)
  })
})

describe('setting up something to sell', () => {
  beforeEach(() => w.signIn())
  async function newRun(): Promise<{ venue: any; exhibition: any; run: any }> {
    const venue = await w.api('POST', '/api/admin/venues', venueBody())
    const exhibition = await w.api('POST', '/api/admin/exhibitions', exhibitionBody())
    const run = await w.api('POST', '/api/admin/runs', runBody(exhibition.data.id, venue.data.id))
    for (const r of [venue, exhibition, run]) if (r.status !== 200) throw new Error(JSON.stringify(r.data))
    return { venue: venue.data, exhibition: exhibition.data, run: run.data }
  }

  it('sells a new run with two ticket types through the public store', async () => {
    const { venue, exhibition, run } = await newRun()
    expect(venue).toMatchObject({ country: 'US', currency: 'USD', timezone: 'UTC', runs: 0, has_orders: false })
    expect(exhibition).toMatchObject({ slug: 'new-show', active: true, runs: 0 })
    expect(run).toMatchObject({ status: 'draft', slug: 'new-show-springfield', currency: 'USD', ticket_types: 0, orders: 0 })
    const guest = visitor(w, '10.0.5.1')
    // a draft is not in the store, and a run with nothing to buy cannot go on sale
    expect((await guest('GET', '/api/runs/new-show-springfield')).status).toBe(404)
    const early = await w.api('PUT', `/api/admin/runs/${run.id}`, { ...run, status: 'on_sale' })
    expect(early.status).toBe(400)
    expect(early.data.error.fields).toHaveProperty('status')

    const adult = await w.api('POST', `/api/admin/runs/${run.id}/ticket-types`, ticketBody('adult', 2500))
    const child = await w.api('POST', `/api/admin/runs/${run.id}/ticket-types`, ticketBody('child', 1200, { weekend_price: 1500 }))
    expect(adult.data).toMatchObject({ code: 'adult', price: 2500, sold: 0, sort: 0 })
    expect(child.data).toMatchObject({ code: 'child', weekend_price: 1500, sort: 1 })
    expect((await w.api('POST', `/api/admin/runs/${run.id}/ticket-types`, ticketBody('adult', 999))).data.error.fields).toHaveProperty('code')
    const onSale = await w.api('PUT', `/api/admin/runs/${run.id}`, { ...run, status: 'on_sale' })
    expect(onSale.data).toMatchObject({ status: 'on_sale', ticket_types: 2 })

    const shown = (await guest('GET', '/api/runs/new-show-springfield')).data
    expect(shown.tickets.map((t: any) => t.code)).toEqual(['adult', 'child'])
    const basket = { run: 'new-show-springfield', access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: adult.data.id, qty: 2 }, { id: child.data.id, qty: 1 }], addons: [], buyer, locale: 'en' }
    // 2 x 2500 + 1200 = 6200, plus 3 x 100 booking fee, and this venue has no tax
    expect((await guest('POST', '/api/quote', basket)).data.pricing).toMatchObject({ subtotal: 6200, fees: 300, tax: 0, total: 6500 })
    const order = await guest('POST', '/api/orders', basket)
    expect(order.status).toBe(200)
    const paid = (await guest('POST', `/api/orders/${order.data.token}/pay`, { outcome: 'approve' })).data
    expect(paid.status).toBe('paid')
    expect(paid.tickets).toHaveLength(3)

    // and the back office sees it
    const detail = await adminOrder(w.api, paid.number)
    expect(detail).toMatchObject({ status: 'paid', paid: 6500, refundable: 6500, visit_date: '2027-03-11', visit_time: '11:00', places: 3 })
    expect(detail.run).toMatchObject({ id: run.id, slug: 'new-show-springfield', venue: 'Example Hall' })
    expect((await w.api('GET', `/api/admin/runs/${run.id}/ticket-types`)).data.map((t: any) => [t.code, t.sold])).toEqual([['adult', 2], ['child', 1]])
    expect((await w.api('GET', `/api/admin/runs/${run.id}`)).data).toMatchObject({ orders: 1, upcoming_people: 3, people: 3, last_booked_date: '2027-03-11' })
    // once there are orders, the run stays where it is
    const other = await w.api('POST', '/api/admin/venues', venueBody({ name: 'Other Hall' }))
    const moved = await w.api('PUT', `/api/admin/runs/${run.id}`, { ...onSale.data, venue_id: other.data.id })
    expect(moved.data.error.fields).toHaveProperty('venue_id')
  })

  it('refuses online orders for a run that is paused, and takes them again when it is back on sale', async () => {
    const run = await fixtureRun(w.api)
    expect((await w.api('PUT', `/api/admin/runs/${w.runId}`, { ...run, status: 'paused' })).data.status).toBe('paused')
    const guest = visitor(w, '10.0.5.2')
    const no = await guest('POST', '/api/orders', timed(w, 1))
    expect(no.status).toBe(409)
    expect(no.data.error.code).toBe('not_on_sale')
    expect((await w.api('PUT', `/api/admin/runs/${w.runId}`, { ...run, status: 'on_sale' })).data.status).toBe('on_sale')
    expect((await guest('POST', '/api/orders', timed(w, 1))).status).toBe(200)
    const log = await w.db.query<{ detail: any }>(sql`select detail from audit_log where action = 'run.updated' order by at`)
    expect(log.map(l => l.detail.status)).toEqual([{ from: 'on_sale', to: 'paused' }, { from: 'paused', to: 'on_sale' }])
  })

  it('does not call an exhibition "coming soon" again because its sale was stopped: only when staff say so', async () => {
    const run = await fixtureRun(w.api)
    const save = async (status: string) => { expect((await w.api('PUT', `/api/admin/runs/${w.runId}`, { ...run, status })).data.status).toBe(status) }
    const announce = async () => { expect((await w.api('PUT', `/api/admin/marketing/runs/${w.runId}`, { announced: true })).data.run.announced).toBe(true) }
    const shown = async () => { const { chosen } = (await visitor(w, '10.0.5.5')('GET', `/api/shows/${w.slug}`)).data; return { coming: chosen.coming, can_buy: chosen.can_buy } }
    await save('draft')
    await announce()
    await save('draft')   // whatever else is changed before the sale begins, it stays announced
    expect(await shown()).toEqual({ coming: true, can_buy: false })
    await save('on_sale')
    expect(await shown()).toEqual({ coming: false, can_buy: true })
    await save('paused')
    expect(await shown()).toEqual({ coming: false, can_buy: false })
    await announce()
    await save('paused')
    expect(await shown()).toEqual({ coming: true, can_buy: false })
  })

  it('refuses a time zone, a currency or a country that does not exist', async () => {
    const zone = await w.api('POST', '/api/admin/venues', venueBody({ timezone: 'Mars/Phobos' }))
    expect(zone.status).toBe(400)
    expect(zone.data.error.fields).toHaveProperty('timezone')
    for (const timezone of ['Chicago', 'GMT+5', '+05:00', '']) expect((await w.api('POST', '/api/admin/venues', venueBody({ timezone }))).data.error.fields).toHaveProperty('timezone')
    const money = await w.api('POST', '/api/admin/venues', venueBody({ currency: 'ZZZ' }))
    expect(money.status).toBe(400)
    expect(money.data.error.fields).toHaveProperty('currency')
    expect((await w.api('POST', '/api/admin/venues', venueBody({ currency: 'dollars' }))).data.error.fields).toHaveProperty('currency')
    expect((await w.api('POST', '/api/admin/venues', venueBody({ country: 'XX' }))).data.error.fields).toHaveProperty('country')
    const tax = await w.api('POST', '/api/admin/venues', venueBody({ tax: { mode: 'added', rate_bps: 0, label: { en: '', es: '' } } }))
    expect(Object.keys(tax.data.error.fields).sort()).toEqual(['tax.label.en', 'tax.rate_bps'])
    expect(await w.db.query(sql`select id from venues where name = 'Example Hall'`)).toHaveLength(0)
    // a real one is kept the way the world writes it
    const good = await w.api('POST', '/api/admin/venues', venueBody({ timezone: 'america/mexico_city', currency: 'mxn', country: 'mx', tax: { mode: 'included', rate_bps: 1600, label: { en: 'VAT', es: 'IVA' } } }))
    expect(good.data).toMatchObject({ timezone: 'America/Mexico_City', currency: 'MXN', country: 'MX', tax: { mode: 'included', rate_bps: 1600 } })
    const changed = await w.api('PUT', `/api/admin/venues/${good.data.id}`, venueBody({ timezone: 'Europe/Madrid', currency: 'EUR', country: 'ES' }))
    expect(changed.data).toMatchObject({ timezone: 'Europe/Madrid', currency: 'EUR' })
    expect((await w.api('PUT', `/api/admin/venues/${good.data.id}`, venueBody({ timezone: 'Nowhere/Place' }))).status).toBe(400)
  })

  it('does not let a venue change currency once orders have been taken there', async () => {
    await buy(w, 1)
    const venue = (await w.api('GET', '/api/admin/venues')).data[0]
    expect(venue).toMatchObject({ currency: 'USD', has_orders: true, runs: 1 })
    const no = await w.api('PUT', `/api/admin/venues/${venue.id}`, { ...venue, currency: 'EUR' })
    expect(no.data.error.fields).toHaveProperty('currency')
    const yes = await w.api('PUT', `/api/admin/venues/${venue.id}`, { ...venue, name: 'Renamed Hall' })
    expect(yes.data).toMatchObject({ name: 'Renamed Hall', currency: 'USD' })
  })

  it('checks a run\'s dates, hours and address before saving it', async () => {
    const { venue, exhibition, run } = await newRun()
    const body = runBody(exhibition.id, venue.id, { slug: 'second-run' })
    const save = (extra: Record<string, unknown>) => w.api('POST', '/api/admin/runs', { ...body, ...extra })
    expect((await save({ ends_on: '2027-02-01' })).data.error.fields).toHaveProperty('ends_on')
    expect((await save({ starts_on: '2027-02-30' })).data.error.fields).toHaveProperty('starts_on')
    expect((await save({ weekly: { ...body.weekly, mon: [['18:00', '10:00']] } })).data.error.fields['weekly.mon']).toBe('closing has to be after opening')
    expect((await save({ weekly: { ...body.weekly, tue: [['10:00', '14:00'], ['13:00', '18:00']] } })).data.error.fields['weekly.tue']).toBe('these hours overlap')
    expect((await save({ slug: 'Not A Slug' })).data.error.fields).toHaveProperty('slug')
    expect((await save({ slug: run.slug })).data.error.fields).toHaveProperty('slug')
    expect((await save({ exhibition_id: 'exh_nothing' })).data.error.fields).toHaveProperty('exhibition_id')
    expect((await save({ venue_id: 'ven_nothing' })).data.error.fields).toHaveProperty('venue_id')
    expect((await save({ slot_capacity: 0 })).data.error.fields).toHaveProperty('slot_capacity')
    // two sets of hours in a day, given out of order, are kept in order; closed dates are kept once each
    const split = await save({ weekly: { ...body.weekly, wed: [['14:00', '18:00'], ['09:00', '12:00']] }, closed_dates: ['2027-04-02', '2027-03-20', '2027-04-02'] })
    expect(split.status).toBe(200)
    expect(split.data.weekly.wed).toEqual([['09:00', '12:00'], ['14:00', '18:00']])
    expect(split.data.closed_dates).toEqual(['2027-03-20', '2027-04-02'])
  })

  it('keeps the addresses of shows and of their cities apart: with the same one, nobody could open the show and choose a city', async () => {
    const { venue, exhibition, run } = await newRun()
    const why = 'that is the address of an exhibition\'s own page, where guests choose the city: add the city, like titanic-chicago'
    for (const slug of ['new-show', 'test-show']) {   // the show it belongs to, and another one
      expect((await w.api('POST', '/api/admin/runs', runBody(exhibition.id, venue.id, { slug }))).data.error.fields).toEqual({ slug: why })
      expect((await w.api('PUT', `/api/admin/runs/${run.id}`, { ...run, slug })).data.error.fields).toEqual({ slug: why })
    }
    expect((await w.api('POST', '/api/admin/exhibitions', exhibitionBody({ slug: run.slug }))).data.error.fields).toHaveProperty('slug')
    expect((await w.api('PUT', `/api/admin/exhibitions/${exhibition.id}`, { ...exhibition, slug: w.slug })).data.error.fields).toHaveProperty('slug')
    // where it is so already, everything else about the two can still be saved
    await w.db.run(sql`update runs set slug = 'new-show' where id = ${run.id}`)
    expect((await w.api('PUT', `/api/admin/runs/${run.id}`, { ...run, slug: 'new-show', slot_capacity: 6 })).data).toMatchObject({ slug: 'new-show', slot_capacity: 6 })
    expect((await w.api('PUT', `/api/admin/exhibitions/${exhibition.id}`, { ...exhibition, name: 'New Show, Again' })).data).toMatchObject({ slug: 'new-show', name: 'New Show, Again' })
  })

  it('says who is left stranded when dates or hours shrink, and cancels nothing', async () => {
    const thursday = await buy(w, 2)                                                       // Thursday 11 March at 11:00
    await buy(w, 1, { date: '2027-03-20', time: '17:00' })                                 // Saturday 20 March at 17:00
    const run = await fixtureRun(w.api)
    const none = await w.api('POST', `/api/admin/runs/${w.runId}/impact`, run)
    expect(none.data).toEqual({ closed_day_people: 0, no_time_people: 0, orders: 0, dates: [] })
    // ending on the 15th strands the Saturday; opening at noon strands the 11:00
    const shorter = { ...run, ends_on: '2027-03-15', weekly: { ...run.weekly, thu: [['12:00', '18:00']] } }
    const impact = await w.api('POST', `/api/admin/runs/${w.runId}/impact`, shorter)
    expect(impact.data).toEqual({ closed_day_people: 1, no_time_people: 2, orders: 2, dates: ['2027-03-11', '2027-03-20'] })
    expect((await w.api('PUT', `/api/admin/runs/${w.runId}`, shorter)).status).toBe(200)
    expect(await w.db.query(sql`select id from tickets where status = 'valid'`)).toHaveLength(3)
    expect((await adminOrder(w.api, thursday.number)).status).toBe('paid')
    // the time that no longer exists is still shown with its bookings, so nobody is forgotten
    const day = (await w.api('GET', `/api/admin/runs/${w.runId}/capacity?date=2027-03-11`)).data
    expect(day.slots[0]).toMatchObject({ time: '11:00', booked: 2 })
    expect(day.slots[1].time).toBe('12:00')
  })

  it('saves a run without touching the places fever sells, and lets the hall get no smaller than they are', async () => {
    await w.db.run(sql`update runs set kept_slot = 2, kept_day = 3 where id = ${w.runId}`)
    const run = await fixtureRun(w.api), save = (extra: Record<string, unknown>) => w.api('PUT', `/api/admin/runs/${w.runId}`, { ...run, ...extra }), kept = () => w.db.one(sql`select kept_slot, kept_day, kept_open from runs where id = ${w.runId}`)
    expect((await save({ slot_capacity: 6 })).status).toBe(200)
    expect(await kept()).toEqual({ kept_slot: 2, kept_day: 3, kept_open: 0 })
    // the log says what somebody changed, and nothing of fever's places, which are no part of this form
    expect((await w.db.one<{ detail: any }>(sql`select detail from audit_log where action = 'run.updated'`))!.detail).toEqual({ slug: w.slug, slot_capacity: { from: 5, to: 6 } })
    expect((await save({ slot_capacity: 1 })).data.error.fields).toEqual({ slot_capacity: 'fever sells 2 places at each entry time. the hall cannot take fewer than that: lower the number at fever first, and then under "guests and fever"' })
    expect(Object.keys((await save({ day_capacity: 2 })).data.error.fields)).toEqual(['day_capacity'])
    expect(Object.keys((await save({ day_capacity: null })).data.error.fields)).toEqual(['day_capacity'])
    expect(await fixtureRun(w.api)).toMatchObject({ slot_capacity: 6, day_capacity: 8 })
    // exactly as many as fever sells is allowed: then we sell none
    expect((await save({ slot_capacity: 2 })).status).toBe(200)
    expect(await left(w)).toBe(0)
  })

  it('keeps ticket types, add-ons and programmes of a run, in the order they are put in', async () => {
    const base = `/api/admin/runs/${w.runId}`
    const types = (await w.api('GET', `${base}/ticket-types`)).data
    expect(types.map((t: any) => t.code)).toEqual(['adult', 'child', 'family', 'day', 'flex'])
    const family = types.find((t: any) => t.code === 'family')
    const edited = await w.api('PUT', `${base}/ticket-types/${family.id}`, { ...family, price: 6400, online: false, description: { en: 'Two adults and two children', es: '' } })
    expect(edited.data).toMatchObject({ price: 6400, online: false, description: { en: 'Two adults and two children', es: '' } })
    expect((await visitor(w, '10.0.5.3')('GET', `/api/runs/${w.slug}`)).data.tickets.map((t: any) => t.code)).not.toContain('family')
    const order = [...types].reverse().map((t: any) => t.id)
    expect((await w.api('POST', `${base}/sort`, { what: 'ticket_types', ids: order })).status).toBe(200)
    expect((await w.api('GET', `${base}/ticket-types`)).data.map((t: any) => t.code)).toEqual(['flex', 'day', 'family', 'child', 'adult'])
    expect((await w.api('POST', `${base}/sort`, { what: 'ticket_types', ids: order.slice(1) })).status).toBe(409)
    expect((await w.api('PUT', `${base}/ticket-types/typ_nothing`, family)).status).toBe(404)

    const pack = await w.api('POST', `${base}/addons`, { code: 'photo-3', kind: 'photo_package', name: L('Three photos'), description: L('Three prints'), price: 2500, photo: { prints: 3, digital: false }, active: true })
    expect(pack.data).toMatchObject({ code: 'photo-3', kind: 'photo_package', photo: { prints: 3, digital: false }, sold: 0 })
    const empty = await w.api('POST', `${base}/addons`, { code: 'photo-0', kind: 'photo_package', name: L('Nothing'), description: L('Nothing'), price: 100, photo: { prints: 0, digital: false }, active: true })
    expect(empty.data.error.fields).toHaveProperty('photo.prints')
    const guide = await w.api('POST', `${base}/addons`, { code: 'big-guide', kind: 'audio_guide', name: L('Big guide'), description: L('Listen more'), price: 900, photo: { prints: 2, digital: true }, active: true })
    expect(guide.data.photo).toBeNull()
    expect((await w.api('PUT', `${base}/addons/${pack.data.id}`, { ...pack.data, price: 2700, active: false })).data).toMatchObject({ price: 2700, active: false })
    expect((await w.api('GET', `${base}/addons`)).data).toHaveLength(4)

    const programme = await w.api('POST', `${base}/programmes`, { code: 'groups', kind: 'group', name: L('Group visit'), description: L('Come together'), price_per_head: 1500, min_size: 12, active: true })
    expect(programme.data).toMatchObject({ code: 'groups', kind: 'group', min_size: 12, requests: 0 })
    expect((await w.api('POST', `${base}/programmes`, { ...programme.data, code: 'school' })).data.error.fields).toHaveProperty('code')
    expect((await w.api('PUT', `${base}/programmes/${programme.data.id}`, { ...programme.data, price_per_head: 1400 })).data.price_per_head).toBe(1400)
    expect((await w.api('GET', `${base}/programmes`)).data.map((p: any) => p.code)).toEqual(['school', 'groups'])
  })

  it('does not sell a day or open ticket in a run that has no such tickets', async () => {
    const { run } = await newRun()
    const day = await w.api('POST', `/api/admin/runs/${run.id}/ticket-types`, ticketBody('day', 3000, { access: 'day' }))
    expect(day.data.error.fields).toHaveProperty('access')
    expect((await w.api('POST', `/api/admin/runs/${run.id}/ticket-types`, ticketBody('flex', 3000, { access: 'open' }))).data.error.fields).toHaveProperty('access')
    expect((await w.api('PUT', `/api/admin/runs/${run.id}`, { ...run, day_capacity: 40 })).data.day_capacity).toBe(40)
    expect((await w.api('POST', `/api/admin/runs/${run.id}/ticket-types`, ticketBody('day', 3000, { access: 'day' }))).status).toBe(200)
  })

  it('edits an exhibition, and will not switch it off while one of its runs is on sale', async () => {
    const list = (await w.api('GET', '/api/admin/exhibitions')).data
    expect(list).toHaveLength(1)
    const show = list[0]
    expect(show).toMatchObject({ slug: 'test-show', runs: 1, runs_on_sale: 1, currencies: ['USD'] })
    const edited = await w.api('PUT', `/api/admin/exhibitions/${show.id}`, { ...show, name: 'Test Show, Again', art: { ...show.art, hero: '/exhibits/test/hero.jpg' }, voucher: { title: L('A gift'), blurb: L('Give it'), amounts: [3000, 6000] } })
    expect(edited.data).toMatchObject({ name: 'Test Show, Again', voucher: { amounts: [3000, 6000] } })
    expect((await visitor(w, '10.0.5.4')('GET', `/api/runs/${w.slug}`)).data.name).toBe('Test Show, Again')
    expect((await w.api('PUT', `/api/admin/exhibitions/${show.id}`, { ...show, art: { ...show.art, hero: 'https://elsewhere.example.com/a.jpg' } })).data.error.fields).toHaveProperty('art.hero')
    expect((await w.api('PUT', `/api/admin/exhibitions/${show.id}`, { ...show, tint: 'red' })).data.error.fields).toHaveProperty('tint')
    expect((await w.api('PUT', `/api/admin/exhibitions/${show.id}`, { ...show, content: { ...show.content, tagline: { en: '', es: '' } } })).data.error.fields).toHaveProperty('content.tagline.en')

    const off = await w.api('PATCH', `/api/admin/exhibitions/${show.id}`, { active: false })
    expect(off.status).toBe(400)
    expect(off.data.error.fields).toHaveProperty('active')
    const run = await fixtureRun(w.api)
    await w.api('PUT', `/api/admin/runs/${w.runId}`, { ...run, status: 'paused' })
    // nor while guests see it as coming soon: they would wait for something that cannot go on sale
    const announce = (announced: boolean) => w.api('PUT', `/api/admin/marketing/runs/${w.runId}`, { announced })
    await announce(true)
    expect((await w.api('PATCH', `/api/admin/exhibitions/${show.id}`, { active: false })).data.error.fields.active).toContain('coming soon')
    await announce(false)
    expect((await w.api('PATCH', `/api/admin/exhibitions/${show.id}`, { active: false })).data.active).toBe(false)
    expect((await announce(true)).data.error.code).toBe('switched_off')
    // and a run of an exhibition that is off cannot go on sale
    const back = await w.api('PUT', `/api/admin/runs/${w.runId}`, { ...run, status: 'on_sale' })
    expect(back.data.error.fields).toHaveProperty('status')
    expect((await w.api('POST', '/api/admin/exhibitions', exhibitionBody({ slug: 'test-show' }))).data.error.fields).toHaveProperty('slug')
  })
})

describe('capacity and closures', () => {
  beforeEach(() => w.signIn())
  const capacity = (body: Record<string, unknown>) => w.api('POST', `/api/admin/runs/${w.runId}/capacity`, body)
  const slot = (day: any, time: string) => day.slots.find((s: any) => s.time === time)

  it('stops sales for an entry time that is closed, and allows them again when it is reopened', async () => {
    const guest = visitor(w, '10.0.6.1')
    const closed = await capacity({ date: '2027-03-11', kind: 'slot', time: '11:00', closed: true })
    expect(closed.status).toBe(200)
    expect(slot(closed.data, '11:00')).toMatchObject({ closed: true, booked: 0, capacity: 5 })
    expect(slot(closed.data, '11:30')).toMatchObject({ closed: false })
    const no = await guest('POST', '/api/orders', timed(w, 1))
    expect(no.status).toBe(409)
    expect(no.data.error.code).toBe('sold_out')
    expect(await left(w)).toBe(0)
    expect((await guest('POST', '/api/orders', timed(w, 1, { time: '11:30' }))).status).toBe(200)
    const open = await capacity({ date: '2027-03-11', kind: 'slot', time: '11:00', closed: false })
    expect(slot(open.data, '11:00')).toMatchObject({ closed: false })
    expect((await guest('POST', '/api/orders', timed(w, 1))).status).toBe(200)
    expect(await left(w)).toBe(4)
  })

  it('cancels nothing when a time with bookings is closed, and says how many are booked', async () => {
    const paid = await buy(w, 2)
    const closed = await capacity({ date: '2027-03-11', kind: 'slot', time: '11:00', closed: true })
    expect(slot(closed.data, '11:00')).toMatchObject({ closed: true, booked: 2 })
    const still = await adminOrder(w.api, paid.number)
    expect(still.status).toBe('paid')
    expect(still.tickets.map((t: any) => t.status)).toEqual(['valid', 'valid'])
    const log = await w.db.one<{ detail: any }>(sql`select detail from audit_log where action = 'capacity.closed'`)
    expect(log!.detail).toMatchObject({ date: '2027-03-11', time: '11:00', booked: 2 })
    // the count of people booked is exactly what it was
    expect((await w.db.one<{ sold: number }>(sql`select sold from slots where date = '2027-03-11' and time = '11:00'`))!.sold).toBe(2)
  })

  it('takes a change to one entry time\'s capacity at once', async () => {
    const guest = visitor(w, '10.0.6.2')
    const smaller = await capacity({ date: '2027-03-11', kind: 'slot', time: '13:00', capacity: 2 })
    expect(slot(smaller.data, '13:00')).toMatchObject({ capacity: 2, override: 2, booked: 0, hall: 2, fever: null })
    expect(await left(w, '2027-03-11', '13:00')).toBe(2)
    expect((await guest('POST', '/api/orders', timed(w, 3, { time: '13:00' }))).data.error.code).toBe('sold_out')
    expect((await guest('POST', '/api/orders', timed(w, 2, { time: '13:00' }))).status).toBe(200)
    expect((await guest('POST', '/api/orders', timed(w, 1, { time: '13:00' }))).status).toBe(409)
    const held = (await w.api('GET', `/api/admin/runs/${w.runId}/capacity?date=2027-03-11`)).data
    expect(slot(held, '13:00')).toMatchObject({ held: 2, booked: 0, capacity: 2 })
    const bigger = await capacity({ date: '2027-03-11', kind: 'slot', time: '13:00', capacity: 9 })
    expect(slot(bigger.data, '13:00')).toMatchObject({ capacity: 9, override: 9 })
    expect((await guest('POST', '/api/orders', timed(w, 5, { time: '13:00' }))).status).toBe(200)
    // back to what the run says
    const back = await capacity({ date: '2027-03-11', kind: 'slot', time: '13:00', capacity: null })
    expect(slot(back.data, '13:00')).toMatchObject({ capacity: 5, override: null, held: 7, hall: 5, fever: null })
    expect(await left(w, '2027-03-11', '13:00')).toBe(0)
  })

  it('says how many people come in and how many of them fever sells, and a change of the first leaves the second', async () => {
    await w.db.run(sql`update runs set kept_slot = 2, kept_day = 3 where id = ${w.runId}`)
    const guest = visitor(w, '10.0.6.4'), before = (await w.api('GET', `/api/admin/runs/${w.runId}/capacity?date=2027-03-11`)).data
    expect(before).toMatchObject({ slot_capacity: 5, day: { hall: 8, capacity: 5, fever: { kept: 3, sold: 0, own: false } }, open: { hall: 50, capacity: 50, fever: null } })
    expect(slot(before, '13:00')).toMatchObject({ hall: 5, capacity: 3, override: null, fever: { kept: 2, sold: 0, own: false } })
    const bigger = await capacity({ date: '2027-03-11', kind: 'slot', time: '13:00', capacity: 6 })
    expect(slot(bigger.data, '13:00')).toMatchObject({ hall: 6, capacity: 4, override: 4, fever: { kept: 2, own: false } })
    expect((await guest('POST', '/api/orders', timed(w, 5, { time: '13:00' }))).data.error.code).toBe('sold_out')
    expect((await guest('POST', '/api/orders', timed(w, 4, { time: '13:00' }))).status).toBe(200)
    // closed and open again, both numbers are what they were; so is fever's for a whole day
    await capacity({ date: '2027-03-11', kind: 'slot', time: '13:00', closed: true })
    const open = await capacity({ date: '2027-03-11', kind: 'slot', time: '13:00', closed: false })
    expect(slot(open.data, '13:00')).toMatchObject({ hall: 6, capacity: 4, closed: false, fever: { kept: 2, own: false } })
    const day = await w.api('POST', `/api/admin/runs/${w.runId}/capacity/day`, { date: '2027-03-11', closed: true })
    expect(day.data.slots.map((s: any) => s.fever.kept)).toEqual(Array(15).fill(2))
    const back = await capacity({ date: '2027-03-11', kind: 'slot', time: '13:00', capacity: null })
    expect(slot(back.data, '13:00')).toMatchObject({ hall: 5, capacity: 3, override: null })
  })

  it('closes and reopens a whole day, day tickets included', async () => {
    const guest = visitor(w, '10.0.6.3')
    const paid = await buy(w, 1, { date: '2027-03-12', time: '15:00' })
    const closed = await w.api('POST', `/api/admin/runs/${w.runId}/capacity/day`, { date: '2027-03-12', closed: true })
    expect(closed.status).toBe(200)
    expect(closed.data.slots).toHaveLength(15)
    expect(closed.data.slots.every((s: any) => s.closed)).toBe(true)
    expect(closed.data.day).toMatchObject({ closed: true, capacity: 8 })
    expect((await guest('POST', '/api/orders', timed(w, 1, { date: '2027-03-12', time: '10:00' }))).data.error.code).toBe('sold_out')
    expect((await guest('POST', '/api/orders', { run: w.slug, access: 'day', date: '2027-03-12', tickets: [{ id: w.ids.day, qty: 1 }], addons: [], buyer, locale: 'en' })).data.error.code).toBe('sold_out')
    expect((await adminOrder(w.api, paid.number)).tickets[0].status).toBe('valid')
    expect((await w.db.one<{ detail: any }>(sql`select detail from audit_log where action = 'capacity.day_closed'`))!.detail).toMatchObject({ date: '2027-03-12', entry_times: 15, booked: 1 })
    const open = await w.api('POST', `/api/admin/runs/${w.runId}/capacity/day`, { date: '2027-03-12', closed: false })
    expect(open.data.slots.some((s: any) => s.closed)).toBe(false)
    expect((await guest('POST', '/api/orders', timed(w, 1, { date: '2027-03-12', time: '10:00' }))).status).toBe(200)
    // only the day tickets of one date
    const dayOnly = await capacity({ date: '2027-03-12', kind: 'day', closed: true })
    expect(dayOnly.data.day.closed).toBe(true)
    expect(dayOnly.data.slots.some((s: any) => s.closed)).toBe(false)
  })

  it('refuses a date outside the run, a time that does not exist and a day with nothing to close', async () => {
    expect((await capacity({ date: '2028-01-05', kind: 'slot', time: '11:00', closed: true })).data.error.fields).toHaveProperty('date')
    expect((await capacity({ date: '2027-03-11', kind: 'slot', time: '11:07', closed: true })).data.error.fields).toHaveProperty('time')
    expect((await capacity({ date: '2027-03-11', kind: 'slot', closed: true })).data.error.fields).toHaveProperty('time')
    expect((await capacity({ date: '2027-03-11', kind: 'slot', time: '11:00' })).status).toBe(400)
    expect((await capacity({ date: '2027-03-11', kind: 'slot', time: '11:00', capacity: -1 })).data.error.fields).toHaveProperty('capacity')
    expect((await w.api('POST', `/api/admin/runs/${w.runId}/capacity/day`, { date: '2027-03-14', closed: true })).status).toBe(409)   // a Sunday: not open anyway
    expect((await w.api('GET', `/api/admin/runs/${w.runId}/capacity?date=2027-03-14`)).data).toMatchObject({ slots: [], hours: [] })
    expect((await w.api('GET', `/api/admin/runs/${w.runId}/capacity?date=nope`)).status).toBe(400)
    expect(await w.db.query(sql`select id from slots`)).toHaveLength(0)
  })
})

describe('promo codes', () => {
  beforeEach(() => w.signIn())
  const base = () => `/api/admin/runs/${w.runId}/promos`
  const quote = (promo: string) => visitor(w, '10.0.7.1')('POST', '/api/quote', { run: w.slug, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty: 2 }], addons: [], promo })

  it('makes a code that works in the store', async () => {
    const made = await w.api('POST', base(), promoBody(' spring 15 '))
    expect(made.status).toBe(200)
    expect(made.data).toMatchObject({ code: 'SPRING15', kind: 'percent', value: 15, scope: 'run', run_id: w.runId, used: 0, starts_on: null, ends_on: null })
    const q = await quote('spring15')
    // 15% of 2 x 2000
    expect(q.data.promo_problem).toBeNull()
    expect(q.data.pricing.discount).toBe(600)
    // an amount off, too
    await w.api('POST', base(), promoBody('TAKE7', { kind: 'amount', value: 700 }))
    expect((await quote('TAKE7')).data.pricing.discount).toBe(700)
  })
  it('counts how often a code has been used', async () => {
    await w.api('POST', base(), promoBody('ONCE', { max_uses: 1 }))
    await buy(w, 1, { promo: 'once' })
    const list = (await w.api('GET', base())).data
    expect(list.find((p: any) => p.code === 'ONCE')).toMatchObject({ used: 1, max_uses: 1 })
    expect(list.map((p: any) => p.code).sort()).toEqual(['FIVER', 'ONCE', 'TEST10'])
    expect((await quote('ONCE')).data.promo_problem).toBe('used_up')
  })
  it('starts and ends a code with the venue\'s own days', async () => {
    const made = await w.api('POST', base(), promoBody('LATER', { starts_on: '2027-03-12', ends_on: '2027-03-13' }))
    expect(made.data).toMatchObject({ starts_on: '2027-03-12', ends_on: '2027-03-13' })
    expect((await quote('LATER')).data.promo_problem).toBe('not_yet')
    w.setNow('2027-03-12T00:00:01Z')
    expect((await quote('LATER')).data.promo_problem).toBeNull()
    w.setNow('2027-03-13T23:59:00Z')
    expect((await quote('LATER')).data.promo_problem).toBeNull()
    w.setNow('2027-03-14T00:00:01Z')
    expect((await quote('LATER')).data.promo_problem).toBe('ended')
  })
  it('edits a code, switches it off, and refuses one that is taken or makes no sense', async () => {
    const made = (await w.api('POST', base(), promoBody('SPRING15'))).data
    expect((await w.api('POST', base(), promoBody('spring15'))).data.error.fields).toHaveProperty('code')
    expect((await w.api('POST', base(), promoBody('TEST10'))).data.error.fields).toHaveProperty('code')
    expect((await w.api('POST', base(), promoBody('BIG', { value: 150 }))).data.error.fields).toHaveProperty('value')
    expect((await w.api('POST', base(), promoBody('X'))).data.error.fields).toHaveProperty('code')
    expect((await w.api('POST', base(), promoBody('BACKWARDS', { starts_on: '2027-04-02', ends_on: '2027-04-01' }))).data.error.fields).toHaveProperty('ends_on')
    const all = await w.api('PUT', `${base()}/${made.id}`, { ...made, value: 20, scope: 'all' })
    expect(all.data).toMatchObject({ value: 20, scope: 'all', run_id: null })
    expect((await quote('SPRING15')).data.pricing.discount).toBe(800)
    const off = await w.api('PUT', `${base()}/${made.id}`, { ...all.data, active: false })
    expect(off.data.active).toBe(false)
    expect((await quote('SPRING15')).data.promo_problem).toBe('unknown')
    expect((await w.api('PUT', `${base()}/prm_nothing`, made)).status).toBe(404)
  })
  it('keeps an amount off to one run when the company sells in more than one currency', async () => {
    const venue = await w.api('POST', '/api/admin/venues', venueBody({ currency: 'EUR', timezone: 'Europe/Madrid', country: 'ES' }))
    const show = (await w.api('GET', '/api/admin/exhibitions')).data[0]
    expect((await w.api('POST', '/api/admin/runs', runBody(show.id, venue.data.id))).status).toBe(200)
    const no = await w.api('POST', base(), promoBody('TENOFF', { kind: 'amount', value: 1000, scope: 'all' }))
    expect(no.data.error.fields).toHaveProperty('scope')
    expect((await w.api('POST', base(), promoBody('TENOFF', { kind: 'amount', value: 1000, scope: 'run' }))).status).toBe(200)
    expect((await w.api('POST', base(), promoBody('TENPC', { kind: 'percent', value: 10, scope: 'all' }))).status).toBe(200)
  })

  /** the currency a code belongs to, as it is kept */
  const currencyOf = async (code: string) => (await w.db.one<{ currency: string | null }>(sql`select currency from promo_codes where code = ${code}`))!.currency
  /** a second run, at a venue with another currency, added after the codes were made */
  async function runInEuros(): Promise<string> {
    const venue = await w.api('POST', '/api/admin/venues', venueBody({ currency: 'EUR', timezone: 'Europe/Madrid', country: 'ES' }))
    const show = (await w.api('GET', '/api/admin/exhibitions')).data[0]
    const run = await w.api('POST', '/api/admin/runs', runBody(show.id, venue.data.id))
    expect(run.status).toBe(200)
    return `/api/admin/runs/${run.data.id}/promos`
  }
  it('gives an amount off the currency it was typed in, and a venue added later does not change what it means', async () => {
    const all = (await w.api('POST', base(), promoBody('TENOFF', { kind: 'amount', value: 1000, scope: 'all' }))).data
    await w.api('POST', base(), promoBody('TENPC', { kind: 'percent', value: 10, scope: 'all' }))
    expect([await currencyOf('TENOFF'), await currencyOf('TENPC')]).toEqual(['USD', null])
    const euros = await runInEuros()
    // ten dollars off is not ten euros off: over there the code is off, and cannot be switched on. A percentage works everywhere
    const there = (await w.api('GET', euros)).data
    expect(there.map((p: any) => [p.code, p.active]).sort()).toEqual([['TENOFF', false], ['TENPC', true]])
    expect((await w.api('PUT', `${euros}/${all.id}`, { ...all, active: true })).data.error.fields).toHaveProperty('scope')
    expect(await currencyOf('TENOFF')).toBe('USD')
    // at home it still works, for every run in dollars, and can still be changed and switched off
    expect((await quote('TENOFF')).data.pricing.discount).toBe(1000)
    expect((await w.api('PUT', `${base()}/${all.id}`, { ...all, value: 1200 })).data).toMatchObject({ value: 1200, scope: 'all', active: true })
    expect((await w.api('PUT', `${base()}/${all.id}`, { ...all, active: false })).data.active).toBe(false)
    // changed into a percentage it belongs to no currency
    expect((await w.api('PUT', `${base()}/${all.id}`, { ...all, kind: 'percent', value: 10 })).status).toBe(200)
    expect(await currencyOf('TENOFF')).toBeNull()
  })
  it('switches an amount off when its venue gets another currency, until it is saved again', async () => {
    const made = (await w.api('POST', base(), promoBody('TAKE7', { kind: 'amount', value: 700 }))).data
    const venue = (await w.api('GET', '/api/admin/venues')).data[0]
    expect((await w.api('PUT', `/api/admin/venues/${venue.id}`, { ...venue, currency: 'JPY' })).status).toBe(200)
    const now = (await w.api('GET', base())).data.find((p: any) => p.code === 'TAKE7')
    expect(now.active).toBe(false)
    expect((await w.api('PUT', `${base()}/${made.id}`, { ...now, active: true })).data).toMatchObject({ code: 'TAKE7', active: true })
    expect(await currencyOf('TAKE7')).toBe('JPY')
  })
  it('finds out the currency of the amounts off a database already had', async () => {
    await w.api('POST', base(), promoBody('TENOFF', { kind: 'amount', value: 1000, scope: 'all' }))
    await w.db.exec('alter table promo_codes drop column currency')
    await w.db.run(sql`update meta set value = '3'::jsonb where key = 'schema'`)
    await migrate(w.db)
    expect(await w.db.query(sql`select code, currency from promo_codes order by code`)).toEqual([
      { code: 'FIVER', currency: 'USD' }, { code: 'TENOFF', currency: 'USD' }, { code: 'TEST10', currency: null }])
  })
})

describe('orders', () => {
  beforeEach(() => w.signIn())
  const list = async (query = '') => (await w.api('GET', `/api/admin/orders${query}`)).data

  it('finds an order by number, email, name or ticket code', async () => {
    const one = await buy(w, 2)
    const two = await buy(w, 1, { time: '12:00', buyer: { name: 'Example Visitor', email: 'visitor@example.com' } })
    expect((await list()).rows.map((r: any) => r.number)).toEqual([two.number, one.number])
    const find = async (q: string) => (await list(`?q=${encodeURIComponent(q)}`)).rows.map((r: any) => r.number)
    expect(await find(one.number)).toEqual([one.number])
    expect(await find(one.number.toLowerCase().replace('-', ' '))).toEqual([one.number])
    expect(await find(one.number.slice(0, 5))).toEqual([one.number])
    expect(await find('VISITOR@example')).toEqual([two.number])
    expect(await find('example visitor')).toEqual([two.number])
    expect(await find('example')).toEqual([two.number, one.number])
    expect(await find(two.tickets[0].code)).toEqual([two.number])
    expect(await find(`http://test/t/${one.tickets[1].code}`)).toEqual([one.number])
    expect(await find('nobody-at-all')).toEqual([])
    expect(await find('%')).toEqual([])
    expect(await find('_')).toEqual([])
  })
  it('finds the same orders and emails when the word comes in the body, as the pages send it, so that no server’s log has the guest’s address', async () => {
    const one = await buy(w, 1), two = await buy(w, 1, { time: '12:00', buyer: { name: 'Example Visitor', email: 'visitor@example.com' } })
    const found = async (what: string, body: object) => { const r = await w.api('POST', `/api/admin/${what}/find`, body); expect(r.status, JSON.stringify(r.data)).toBe(200); return r.data }
    expect((await found('orders', { q: 'visitor@example.com' })).rows.map((r: any) => r.number)).toEqual([two.number])
    // the filters go along as they stand in the address of the page: as text
    expect(await found('orders', { q: 'example', status: 'paid', page: '0' })).toMatchObject({ total: 2, page: 0, rows: [{ number: two.number }, { number: one.number }] })
    expect((await found('orders', { q: 'example', status: 'refunded' })).rows).toEqual([])
    expect((await found('emails', { to: 'VISITOR@' })).rows.map((r: any) => r.to_email)).toEqual(['visitor@example.com'])
    expect((await found('emails', { to: '@example.com', kind: 'refund' })).total).toBe(0)
    expect((await w.api('POST', '/api/admin/orders/find', { q: 'x', status: 'nonsense' })).data.error.fields).toHaveProperty('status')
    // a page that was open during an update still asks the old way
    expect((await w.api('GET', '/api/admin/emails?to=visitor%40example.com')).data.total).toBe(1)
    const door = await person(w, 'door')
    for (const what of ['orders', 'emails']) expect((await door.api('POST', `/api/admin/${what}/find`, {})).status, what).toBe(403)
  })
  it('filters by run, status, channel, the day of the visit and the day it was bought', async () => {
    const paid = await buy(w, 1)
    const later = await buy(w, 1, { date: '2027-03-18' })
    const guest = visitor(w, '10.0.8.1')
    const pending = (await guest('POST', '/api/orders', timed(w, 1, { time: '14:00' }))).data
    const numbers = async (query: string) => (await list(query)).rows.map((r: any) => r.number).sort()
    const all = [paid.number, later.number, pending.number].sort()
    expect(await numbers('')).toEqual(all)
    expect(await numbers(`?run=${w.runId}`)).toEqual(all)
    expect(await numbers('?run=run_other')).toEqual([])
    expect(await numbers('?status=paid')).toEqual([paid.number, later.number].sort())
    expect(await numbers('?status=pending')).toEqual([pending.number])
    expect(await numbers('?channel=online')).toEqual(all)
    expect(await numbers('?channel=box_office')).toEqual([])
    expect(await numbers('?visit_from=2027-03-12')).toEqual([later.number])
    expect(await numbers('?visit_to=2027-03-12')).toEqual([paid.number, pending.number].sort())
    expect(await numbers('?visit_from=2027-03-11&visit_to=2027-03-11&status=paid')).toEqual([paid.number])
    // "bought" is the real day the order was made
    expect(await numbers(`?bought_from=${realDay(-1)}&bought_to=${realDay(1)}`)).toEqual(all)
    expect(await numbers(`?bought_to=${realDay(-2)}`)).toEqual([])
    expect(await numbers(`?bought_from=${realDay(2)}`)).toEqual([])
    expect((await w.api('GET', '/api/admin/orders?status=nonsense')).status).toBe(400)
    expect((await w.api('GET', '/api/admin/orders?visit_from=soon')).data.error.fields).toHaveProperty('visit_from')
    // an order nobody paid for in time shows as expired, and is found that way
    w.setNow('2027-03-10T09:30:00Z')
    expect(await numbers('?status=pending')).toEqual([])
    expect(await numbers('?status=expired')).toEqual([pending.number])
    expect((await list()).rows.find((r: any) => r.number === pending.number).status).toBe('expired')
  })
  it('shows fifty at a time, newest first', async () => {
    const times = ['10:00', '10:30', '11:00', '11:30', '12:00', '12:30', '13:00', '13:30', '14:00', '14:30', '15:00']
    const made: string[] = []
    for (let i = 0; i < 52; i++) {
      // the store only takes so many orders from one address in ten minutes, so these come from several
      const guest = visitor(w, `10.0.8.${100 + Math.floor(i / 20)}`)
      const r = await guest('POST', '/api/orders', timed(w, 1, { time: times[i % times.length], date: i < 26 ? '2027-03-11' : '2027-03-12' }))
      expect(r.status).toBe(200)
      made.push(r.data.number)
    }
    const first = await list()
    expect(first).toMatchObject({ page: 0, per_page: 50, total: 52, has_more: true })
    expect(first.rows).toHaveLength(50)
    const second = await list('?page=1')
    expect(second).toMatchObject({ page: 1, total: 52, has_more: false })
    expect(second.rows).toHaveLength(2)
    expect(new Set([...first.rows, ...second.rows].map((r: any) => r.number))).toEqual(new Set(made))
    const stamps = [...first.rows, ...second.rows].map((r: any) => r.created_at)
    expect(stamps).toEqual([...stamps].sort().reverse())
    expect((await list('?page=2')).rows).toEqual([])
  })
  it('shows everything about one order', async () => {
    const paid = await buy(w, 2, { addons: [{ id: w.ids.photo, qty: 1 }], promo: 'TEST10' })
    const o = await adminOrder(w.api, paid.number)
    // tickets 4000 + photo 1200, 10% off the tickets = 400, fee 2 x 200, tax 10% of 5200
    expect(o).toMatchObject({ status: 'paid', channel: 'online', currency: 'USD', paid: 5720, refunded: 0, refundable: 5720, promo_code: 'TEST10', places: 2, moved: 0, notes: null })
    expect(o.buyer).toMatchObject({ name: 'Example Guest', email: 'guest@example.com' })
    expect(o.pricing).toMatchObject({ subtotal: 5200, discount: 400, fees: 400, tax: 520, total: 5720 })
    expect(o.lines.map((l: any) => [l.kind, l.code, l.qty, l.total])).toEqual([['ticket', 'adult', 2, 4000], ['addon', 'photo-1', 1, 1200]])
    expect(o.payments).toHaveLength(1)
    expect(o.payments[0]).toMatchObject({ kind: 'charge', provider: 'practice', amount: 5720, status: 'succeeded', by: null })
    expect(o.tickets.map((t: any) => [t.status, t.visit_time, t.used_at])).toEqual([['valid', '11:00', null], ['valid', '11:00', null]])
    expect(o.packages).toEqual([expect.objectContaining({ qty: 1, used: 0, prints: 1, digital: true, status: 'active' })])
    expect(o.emails.map((m: any) => [m.kind, m.to_email])).toEqual([['confirmation', 'guest@example.com']])
    expect(o.activity.map((a: any) => a.action)).toEqual(['order.paid'])
    expect(o.can).toEqual({ resend: true, move: true, refund: true })
    expect((await w.api('GET', '/api/admin/orders/ord_nothing')).status).toBe(404)
  })
  it('says who let each ticket in and when', async () => {
    const paid = await buy(w, 1, { date: '2027-03-10', time: '10:00' })
    const door = await person(w, 'door')
    w.setNow('2027-03-10T10:05:00Z')
    const scan = await door.api('POST', '/api/door/scan', { code: paid.tickets[0].code, run_id: w.runId })
    expect(scan.data.result).toBe('ok')
    const o = await adminOrder(w.api, paid.number)
    expect(o.tickets[0]).toMatchObject({ status: 'used', used_at: '2027-03-10T10:05:00.000Z', used_by: 'Example door' })
  })

  it('shows exactly how much a refund gives back before it is made, and gives back exactly that', async () => {
    const paid = await buy(w, 2, { addons: [{ id: w.ids.photo, qty: 1 }] })
    const o = await adminOrder(w.api, paid.number)
    // tickets 4000 + photo 1200 + fees 400 + tax 560
    expect(o.paid).toBe(6160)
    const before = JSON.stringify(await adminOrder(w.api, paid.number))
    const preview = await w.api('POST', `/api/admin/orders/${o.id}/refund-preview`, { mode: 'full' })
    expect(preview.data).toEqual({ amount: 6160, currency: 'USD', back_to: [{ provider: 'practice', reference: null, amount: 6160 }], tickets_cancelled: 2, places_freed: 2, packages_cancelled: 1, closes_order: true, left_after: 0 })
    // looking changed nothing at all
    expect(JSON.stringify(await adminOrder(w.api, paid.number))).toBe(before)
    expect(await left(w)).toBe(3)
    expect(await w.db.query(sql`select id from payments where kind = 'refund'`)).toHaveLength(0)
    expect(await w.db.query(sql`select id from emails where kind <> 'confirmation'`)).toHaveLength(0)

    const noReason = await w.api('POST', `/api/admin/orders/${o.id}/refund`, { mode: 'full', reason: ' ', expect: 6160 })
    expect(noReason.data.error.fields).toHaveProperty('reason')
    const done = await w.api('POST', `/api/admin/orders/${o.id}/refund`, { mode: 'full', reason: 'the guest was ill', expect: 6160 })
    expect(done.status).toBe(200)
    expect(done.data.refund).toEqual(preview.data)
    expect(done.data.order).toMatchObject({ status: 'refunded', refunded: 6160, refundable: 0, can: { resend: false, move: false, refund: false } })
    expect(done.data.order.tickets.map((t: any) => t.status)).toEqual(['void', 'void'])
    expect(done.data.order.packages[0].status).toBe('void')
    expect(done.data.order.payments.at(-1)).toMatchObject({ kind: 'refund', amount: 6160, reason: 'the guest was ill', by: 'Owner' })
    expect(done.data.order.activity[0]).toMatchObject({ action: 'order.refunded', detail: { amount: 6160, reason: 'the guest was ill' } })
    expect(await left(w)).toBe(5)
    expect((await w.api('POST', `/api/admin/orders/${o.id}/refund`, { mode: 'full', reason: 'again' })).status).toBe(409)
  })
  it('refunds chosen tickets and leaves the rest', async () => {
    const paid = await buy(w, 3)
    const o = await adminOrder(w.api, paid.number)
    // 3 x 2000 + 600 fees + 660 tax = 7260; one ticket's share is a third
    expect(o.paid).toBe(7260)
    const one = [o.tickets[0].id]
    const preview = await w.api('POST', `/api/admin/orders/${o.id}/refund-preview`, { mode: 'tickets', ticket_ids: one })
    expect(preview.data).toMatchObject({ amount: 2420, tickets_cancelled: 1, places_freed: 1, packages_cancelled: 0, closes_order: false, left_after: 4840 })
    // if the order changed since the amount was shown, nothing happens
    const stale = await w.api('POST', `/api/admin/orders/${o.id}/refund`, { mode: 'tickets', ticket_ids: one, reason: 'one cannot come', expect: 2000 })
    expect(stale.status).toBe(409)
    expect(stale.data.error.code).toBe('changed')
    expect((await adminOrder(w.api, paid.number)).refunded).toBe(0)
    expect(await left(w)).toBe(2)
    const done = await w.api('POST', `/api/admin/orders/${o.id}/refund`, { mode: 'tickets', ticket_ids: one, reason: 'one cannot come', expect: 2420 })
    expect(done.data.order).toMatchObject({ status: 'paid', refunded: 2420, refundable: 4840 })
    expect(done.data.order.tickets.map((t: any) => t.status)).toEqual(['void', 'valid', 'valid'])
    expect(await left(w)).toBe(3)
    const strangers = await w.api('POST', `/api/admin/orders/${o.id}/refund`, { mode: 'tickets', ticket_ids: ['tkt_someone_elses'], reason: 'x' })
    expect(strangers.data.error.fields).toHaveProperty('ticket_ids')
    expect((await w.api('POST', `/api/admin/orders/${o.id}/refund`, { mode: 'tickets', ticket_ids: [], reason: 'x' })).data.error.fields).toHaveProperty('ticket_ids')
  })
  it('counts the people who can still come: without cancelled tickets once it is paid, and all of them before', async () => {
    const people = async (number: string) => [(await adminOrder(w.api, number)).places, (await w.api('GET', `/api/admin/orders?q=${number}`)).data.rows[0].places]
    const { number } = await buy(w, 1, { tickets: [{ id: w.ids.family, qty: 1 }, { id: w.ids.child, qty: 1 }] }), o = await adminOrder(w.api, number)
    const back = async (body: object) => expect((await w.api('POST', `/api/admin/orders/${o.id}/refund`, { ...body, reason: 'cannot come' })).status).toBe(200)
    expect(await people(number)).toEqual([5, 5])
    await back({ mode: 'tickets', ticket_ids: [o.tickets.find((t: any) => t.admits === 1).id] })
    expect(await people(number)).toEqual([4, 4])
    await back({ mode: 'amount', amount: 500 })
    expect(await people(number)).toEqual([4, 4])
    await back({ mode: 'full' })
    expect(await people(number)).toEqual([0, 0])
    const waiting = await visitor(w, '10.0.2.2')('POST', '/api/orders', timed(w, 2))
    expect(await people(waiting.data.number)).toEqual([2, 2])
  })
  it('gives back an amount set by hand without cancelling anything, and never more than was paid', async () => {
    const paid = await buy(w, 1)
    const o = await adminOrder(w.api, paid.number)
    expect(o.paid).toBe(2420)
    const preview = await w.api('POST', `/api/admin/orders/${o.id}/refund-preview`, { mode: 'amount', amount: 500 })
    expect(preview.data).toMatchObject({ amount: 500, tickets_cancelled: 0, places_freed: 0, closes_order: false, left_after: 1920 })
    const done = await w.api('POST', `/api/admin/orders/${o.id}/refund`, { mode: 'amount', amount: 500, reason: 'the lift was broken', expect: 500 })
    expect(done.data.order).toMatchObject({ status: 'paid', refunded: 500, refundable: 1920 })
    expect(done.data.order.tickets[0].status).toBe('valid')
    const tooMuch = await w.api('POST', `/api/admin/orders/${o.id}/refund`, { mode: 'amount', amount: 5000, reason: 'too generous' })
    expect(tooMuch.status).toBeGreaterThanOrEqual(400)
    expect((await adminOrder(w.api, paid.number)).refunded).toBe(500)
    expect((await w.api('POST', `/api/admin/orders/${o.id}/refund`, { mode: 'amount', amount: 0, reason: 'nothing' })).data.error.fields).toHaveProperty('amount')
    expect((await w.api('POST', `/api/admin/orders/${o.id}/refund`, { mode: 'everything', reason: 'x' })).status).toBe(400)
  })
  it('gives the money back once when the same refund is sent twice', async () => {
    const paid = await buy(w, 2)
    const o = await adminOrder(w.api, paid.number)
    const send = (ask: Record<string, unknown> = {}) => w.api('POST', `/api/admin/orders/${o.id}/refund`, { mode: 'amount', amount: 500, reason: 'the lift was broken', expect: 500, key: 'made-by-the-screen', ...ask })
    const refunded = async () => (await adminOrder(w.api, paid.number)).refunded
    // one that was refused leaves its key free
    expect((await send({ expect: 400 })).data.error.code).toBe('changed')
    const both = await Promise.all([send(), send()])   // a double press
    expect(both.map(r => r.status)).toEqual([200, 200])
    expect(both[1].data.refund).toEqual(both[0].data.refund)
    expect((await send()).data.refund).toEqual(both[0].data.refund)   // the answer got lost, and the person pressed again
    expect(await refunded()).toBe(500)
    expect((await w.api('GET', '/api/admin/emails?kind=refund')).data.total).toBe(1)
    // the key of a refund that was made is not good for another one, and a new key is
    expect((await send({ amount: 600, expect: 600 })).data.error.code).toBe('refund_made')
    expect((await send({ key: 'made-for-the-next-one' })).status).toBe(200)
    expect(await refunded()).toBe(1000)
    expect((await send({ key: 'short' })).status).toBe(400)
  })
  it('offers of a gift voucher\'s price only what is still on the voucher', async () => {
    const guest = visitor(w, '10.0.2.1')
    const made = await guest('POST', '/api/voucher-orders', { run: w.slug, amount: 5000, buyer, locale: 'en', recipient_name: 'Friend', recipient_email: 'friend@example.com' })
    const { number } = (await guest('POST', `/api/orders/${made.data.token}/pay`, { outcome: 'approve' })).data
    expect(await adminOrder(w.api, number)).toMatchObject({ paid: 5000, refundable: 5000, can: { refund: true } })
    await w.db.run(sql`update vouchers set balance = 1800`)   // 32.00 of it has been spent
    const o = await adminOrder(w.api, number)
    expect(o.refundable).toBe(1800)
    expect((await w.api('POST', `/api/admin/orders/${o.id}/refund-preview`, { mode: 'amount', amount: 300 })).data).toMatchObject({ amount: 300, closes_order: false, left_after: 1500 })
    expect((await w.api('POST', `/api/admin/orders/${o.id}/refund`, { mode: 'amount', amount: 1800, reason: 'wants the money back' })).data.order).toMatchObject({ status: 'paid', refundable: 0, can: { refund: false } })
  })

  it('moves a booking to another time, past the guest\'s own deadline, into places only staff can use', async () => {
    const paid = await buy(w, 2, { date: '2027-03-10', time: '15:00' })
    const o = await adminOrder(w.api, paid.number)
    // on the day itself a guest can no longer move it (24 hours' notice), but a manager can
    w.setNow('2027-03-10T12:10:00Z')
    const options = await w.api('GET', `/api/admin/orders/${o.id}/move-options?date=2027-03-10`)
    expect(options.data).toMatchObject({ places_needed: 2, access: 'timed' })
    expect(options.data.day.slots.find((s: any) => s.time === '12:00').state).not.toBe('past')   // started, but staff may still use it
    expect(options.data.day.slots.find((s: any) => s.time === '11:30').state).toBe('past')
    const moved = await w.api('POST', `/api/admin/orders/${o.id}/move`, { date: '2027-03-10', time: '12:00' })
    expect(moved.status).toBe(200)
    expect(moved.data).toMatchObject({ visit_date: '2027-03-10', visit_time: '12:00', moved: 1 })
    expect(moved.data.tickets.map((t: any) => t.visit_time)).toEqual(['12:00', '12:00'])
    expect(moved.data.activity[0]).toMatchObject({ action: 'order.moved', actor: 'Owner' })
    expect(moved.data.emails[0].kind).toBe('moved')
    const slots = await w.db.query<{ time: string; sold: number }>(sql`select time, sold from slots where date = '2027-03-10' order by time`)
    expect(slots).toEqual([{ time: '12:00', sold: 2 }, { time: '15:00', sold: 0 }])
    expect((await w.api('POST', `/api/admin/orders/${o.id}/move`, { date: '2027-03-14', time: '12:00' })).data.error.code).toBe('closed')
    expect((await w.api('POST', `/api/admin/orders/${o.id}/move`, { date: '2027-03-11' })).data.error.code).toBe('time_needed')
    expect((await w.api('GET', `/api/admin/orders/${o.id}/move-options`)).data.error.fields).toHaveProperty('date')
  })
  it('sends the tickets again, to a corrected address when one is given', async () => {
    const paid = await buy(w, 1)
    const o = await adminOrder(w.api, paid.number)
    const again = await w.api('POST', `/api/admin/orders/${o.id}/resend`, {})
    expect(again.data.emails.map((m: any) => m.to_email)).toEqual(['guest@example.com', 'guest@example.com'])
    const fixed = await w.api('POST', `/api/admin/orders/${o.id}/resend`, { email: ' Right@Example.com ' })
    expect(fixed.data.buyer.email).toBe('right@example.com')
    expect(fixed.data.emails).toHaveLength(3)
    expect(fixed.data.emails.filter((m: any) => m.to_email === 'right@example.com')).toHaveLength(1)
    expect(fixed.data.activity.filter((a: any) => a.action === 'order.resent').map((a: any) => a.detail.address_corrected).sort()).toEqual([false, true])
    expect((await w.api('POST', `/api/admin/orders/${o.id}/resend`, { email: 'not-an-address' })).data.error.fields).toHaveProperty('email')
    // an order that was never paid has nothing to send
    const pending = (await visitor(w, '10.0.8.3')('POST', '/api/orders', timed(w, 1))).data
    const row = (await list(`?q=${pending.number}`)).rows[0]
    expect((await w.api('POST', `/api/admin/orders/${row.id}/resend`, {})).status).toBe(409)
  })
  it('adds a note with who wrote it', async () => {
    const paid = await buy(w, 1)
    const o = await adminOrder(w.api, paid.number)
    const one = await w.api('POST', `/api/admin/orders/${o.id}/notes`, { note: '  rang to say they will be late  ' })
    expect(one.data.notes).toMatch(/· Owner: rang to say they will be late$/)
    const two = await w.api('POST', `/api/admin/orders/${o.id}/notes`, { note: 'wheelchair space needed' })
    expect(two.data.notes.split('\n')).toHaveLength(2)
    expect(two.data.notes).toContain('rang to say they will be late')
    expect(two.data.activity[0]).toMatchObject({ action: 'order.note_added', actor: 'Owner' })
    expect((await w.api('POST', `/api/admin/orders/${o.id}/notes`, { note: '   ' })).data.error.fields).toHaveProperty('note')
  })
})

describe('devices', () => {
  beforeEach(() => w.signIn())
  const ping = (key: string) => visitor(w, '10.0.9.1')('GET', '/api/booth/ping', undefined, { authorization: `Bearer ${key}` })

  it('makes a booth key that works until the device is switched off', async () => {
    const made = await w.api('POST', '/api/admin/devices', { name: 'Booth by the exit' })
    expect(made.status).toBe(200)
    const key: string = made.data.key
    expect(key.length).toBeGreaterThan(30)
    expect(made.data.device).toMatchObject({ kind: 'booth', name: 'Booth by the exit', active: true, key_hint: key.slice(-4), last_seen_at: null })
    const ok = await ping(key)
    expect(ok.status).toBe(200)
    expect(ok.data).toMatchObject({ ok: true, device: { id: made.data.device.id, name: 'Booth by the exit' } })
    expect((await ping(key + 'x')).status).toBe(401)
    const shown = (await w.api('GET', '/api/admin/devices')).data
    expect(shown).toHaveLength(1)
    expect(shown[0].last_seen_at).not.toBeNull()

    const off = await w.api('PATCH', `/api/admin/devices/${made.data.device.id}`, { active: false })
    expect(off.data.active).toBe(false)
    expect((await ping(key)).status).toBe(401)
    expect((await w.api('PATCH', `/api/admin/devices/${made.data.device.id}`, { active: true })).data.active).toBe(true)
    expect((await ping(key)).status).toBe(200)
    expect((await w.api('PATCH', '/api/admin/devices/dev_nothing', { active: false })).status).toBe(404)
    expect((await w.api('POST', '/api/admin/devices', { name: '' })).data.error.fields).toHaveProperty('name')
    const log = await w.db.query<{ action: string }>(sql`select action from audit_log where entity = 'device' order by at, id`)
    expect(log.map(l => l.action)).toEqual(['device.created', 'device.switched_off', 'device.switched_on'])
  })
})

describe('what is never shown', () => {
  it('keeps passwords and keys out of every answer that lists things, and out of the activity log', async () => {
    await w.signIn()
    const first = 'first-secret-password', second = 'second-secret-password'
    const staff = (await w.api('POST', '/api/admin/staff', { name: 'Example Seller', email: 'seller@example.com', role: 'box_office', password: first })).data
    await w.api('POST', `/api/admin/staff/${staff.id}/password`, { password: second })
    await w.api('POST', '/api/admin/staff', { name: 'Example Short', email: 'short@example.com', role: 'door', password: 'tiny-pw' })
    const device = (await w.api('POST', '/api/admin/devices', { name: 'Booth one' })).data
    await w.api('PATCH', `/api/admin/devices/${device.device.id}`, { active: false })
    await w.api('PATCH', `/api/admin/staff/${staff.id}`, { role: 'door' })
    const paid = await buy(w, 1)
    const order = await adminOrder(w.api, paid.number)

    const hashes = [
      ...(await w.db.query<{ v: string }>(sql`select password_hash as v from staff`)),
      ...(await w.db.query<{ v: string }>(sql`select token_hash as v from devices`)),
      ...(await w.db.query<{ v: string }>(sql`select token_hash as v from sessions`)),
    ].map(r => r.v)
    expect(hashes.length).toBeGreaterThanOrEqual(4)
    const secrets = [first, second, 'tiny-pw', OWNER.password, device.key, ...hashes]
    const cookie = (await w.api('GET', '/api/auth/me')).headers   // the session itself never comes back in a body either

    const answers: string[] = []
    for (const r of adminRoutes.filter(r => r.method === 'GET')) {
      const path = r.path.replace('/orders/:id', `/orders/${order.id}`).replace('/runs/:id', `/runs/${w.runId}`)
      if (path.includes(':')) continue
      const res = await w.api('GET', path + (path.endsWith('/capacity') ? '?date=2027-03-11' : path.endsWith('/move-options') ? '?date=2027-03-11' : ''))
      expect(`${path} ${res.status}`).toBe(`${path} 200`)
      answers.push(JSON.stringify(res.data))
    }
    expect(answers.length).toBeGreaterThanOrEqual(16)
    const log = JSON.stringify(await w.db.query(sql`select * from audit_log`))
    for (const secret of secrets) {
      for (const answer of answers) expect(answer.includes(secret)).toBe(false)
      expect(log.includes(secret)).toBe(false)
    }
    expect(log).toContain('staff.password_set')
    expect(log).toContain('device.created')
    // the list of devices shows the last four characters and nothing more
    const listed = answers.find(a => a.includes('"key_hint"'))!
    expect(listed).toContain(device.key.slice(-4))
    expect(Object.keys((await w.api('GET', '/api/admin/staff')).data[0]).sort()).toEqual(['active', 'created_at', 'email', 'id', 'last_login_at', 'name', 'role', 'sessions', 'you'])
    expect(Object.keys((await w.api('GET', '/api/admin/devices')).data[0]).sort()).toEqual(['active', 'created_at', 'id', 'key_hint', 'kind', 'last_seen_at', 'name', 'run_id', 'run_name'])
    expect(cookie).toBeDefined()
  })
})

describe('emails', () => {
  beforeEach(() => w.signIn())
  it('lists every email, opens one, and queues a copy to go again', async () => {
    const paid = await buy(w, 1)
    await buy(w, 1, { time: '12:00', buyer: { name: 'Example Visitor', email: 'visitor@example.com' } })
    const order = await adminOrder(w.api, paid.number)
    await w.api('POST', `/api/admin/orders/${order.id}/refund`, { mode: 'full', reason: 'changed plans' })
    const all = (await w.api('GET', '/api/admin/emails')).data
    expect(all).toMatchObject({ total: 3, page: 0, has_more: false })
    expect(all.kinds).toEqual(['confirmation', 'refund'])
    expect(all.rows[0]).not.toHaveProperty('html')
    expect(all.rows.find((m: any) => m.kind === 'refund')).toMatchObject({ to_email: 'guest@example.com', status: 'outbox', order_number: paid.number, order_id: order.id })
    const rows = async (query: string) => (await w.api('GET', `/api/admin/emails${query}`)).data.rows
    expect(await rows('?kind=refund')).toHaveLength(1)
    expect(await rows('?to=VISITOR')).toHaveLength(1)
    expect(await rows('?status=failed')).toHaveLength(0)
    expect(await rows('?status=outbox&kind=confirmation')).toHaveLength(2)
    expect((await w.api('GET', '/api/admin/emails?status=lost')).status).toBe(400)

    const first = (await rows('?kind=refund'))[0]
    const open = (await w.api('GET', `/api/admin/emails/${first.id}`)).data
    expect(open.html).toContain('<')
    expect(open.body_text.length).toBeGreaterThan(10)
    expect((await w.api('GET', '/api/admin/emails/eml_nothing')).status).toBe(404)

    const copy = await w.api('POST', `/api/admin/emails/${first.id}/requeue`)
    expect(copy.status).toBe(200)
    expect(copy.data).toMatchObject({ kind: 'refund', to_email: 'guest@example.com', status: 'outbox', order_id: order.id })
    expect(copy.data.id).not.toBe(first.id)
    expect((await w.api('GET', '/api/admin/emails')).data.total).toBe(4)
    expect((await w.db.one<{ detail: any }>(sql`select detail from audit_log where action = 'email.queued_again'`))!.detail).toMatchObject({ copy_of: first.id, kind: 'refund' })
    expect((await w.api('POST', '/api/admin/emails/eml_nothing/requeue')).status).toBe(404)
  })
})

describe('the activity log', () => {
  beforeEach(() => w.signIn())
  it('lists what was done, newest first, by who, what and when', async () => {
    const manager = await person(w, 'manager')
    await w.api('POST', '/api/admin/venues', venueBody())
    await manager.api('POST', '/api/admin/venues', venueBody({ name: 'Second Hall' }))
    await manager.api('POST', '/api/admin/devices', { name: 'Booth two' })
    const all = (await w.api('GET', '/api/admin/activity')).data
    expect(all.rows.map((r: any) => r.action)).toEqual(['device.created', 'venue.created', 'venue.created'])
    expect(all.rows[0]).toMatchObject({ actor: 'Example manager', entity: 'device', detail: { name: 'Booth two', kind: 'booth' } })
    expect(all.actors).toEqual(['Example manager', 'Owner'])
    expect(all.actions).toEqual(['device.created', 'venue.created'])
    const actions = async (query: string) => (await w.api('GET', `/api/admin/activity${query}`)).data.rows.map((r: any) => `${r.actor}: ${r.action}`)
    expect(await actions(`?who=${encodeURIComponent('Owner')}`)).toEqual(['Owner: venue.created'])
    expect(await actions('?what=venue.created')).toEqual(['Example manager: venue.created', 'Owner: venue.created'])
    expect(await actions('?what=venue.')).toHaveLength(2)
    expect(await actions('?what=device.created&who=Owner')).toEqual([])
    expect(await actions(`?from=${realDay(-1)}&to=${realDay(1)}`)).toHaveLength(3)
    expect(await actions(`?to=${realDay(-2)}`)).toEqual([])
    expect(await actions(`?from=${realDay(2)}&tz=America/Chicago`)).toEqual([])
    expect((await w.api('GET', '/api/admin/activity?from=yesterday')).status).toBe(400)
  })
  it('names no guest: not where tickets were sent again, not what a note says, not whom a gift voucher is for', async () => {
    const o = await adminOrder(w.api, (await buy(w, 1)).number)
    const done = async (path: string, body: object) => { const r = await w.api('POST', path, body); expect(r.status, `${path}: ${JSON.stringify(r.data)}`).toBe(200) }
    for (const office of ['admin', 'staff']) await done(`/api/${office}/orders/${o.id}/resend`, { email: `rosa.${office}@example.com` })
    await done(`/api/admin/orders/${o.id}/notes`, { note: 'ring Rosa Example, +1 555 0100' })
    await done(`/api/staff/orders/${o.id}/notes`, { text: 'ring Rosa Example, +1 555 0100' })
    await done('/api/admin/ops/vouchers', { amount: 2500, currency: 'USD', recipient_name: 'Rosa Example', recipient_email: 'rosa@example.com', reason: 'a prize', locale: 'en' })
    const { rows } = (await w.api('GET', '/api/admin/activity')).data
    expect(rows.map((r: any) => r.action).sort()).toEqual(['order.note_added', 'order.note_added', 'order.paid', 'order.resent', 'order.resent', 'voucher.issued'])
    expect(JSON.stringify(rows)).not.toMatch(/@|rosa|555/i)
    // the note stands where it is needed
    expect((await adminOrder(w.api, o.number)).notes).toMatch(/ring Rosa Example, \+1 555 0100\n.*ring Rosa Example, \+1 555 0100$/)
  })
})

describe('settings', () => {
  it('are read by a manager and changed by an owner', async () => {
    await w.signIn()
    await w.db.run(sql`update orgs set settings = settings || '{"something_else": 7}'::jsonb where id = ${w.orgId}`)
    const manager = await person(w, 'manager')
    const before = (await manager.api('GET', '/api/admin/settings')).data
    expect(before).toMatchObject({ box_office_refunds: false, support_email: null })
    expect(before.name.length).toBeGreaterThan(0)
    const saved = await w.api('PUT', '/api/admin/settings', { name: 'Example Exhibitions', box_office_refunds: true, support_email: 'Help@Example.com' })
    expect(saved.data).toEqual({ name: 'Example Exhibitions', box_office_refunds: true, support_email: 'help@example.com' })
    expect((await manager.api('GET', '/api/admin/settings')).data).toEqual(saved.data)
    const org = await w.db.one<{ name: string; settings: any }>(sql`select name, settings from orgs where id = ${w.orgId}`)
    expect(org).toEqual({ name: 'Example Exhibitions', settings: { something_else: 7, box_office_refunds: true, support_email: 'help@example.com' } })
    expect((await w.api('PUT', '/api/admin/settings', { name: '', box_office_refunds: true, support_email: 'nope' })).data.error.fields).toHaveProperty('name')
    expect((await w.api('PUT', '/api/admin/settings', { name: 'Example Exhibitions', box_office_refunds: false, support_email: '' })).data).toMatchObject({ box_office_refunds: false, support_email: null })
    const log = await w.db.query<{ detail: any }>(sql`select detail from audit_log where action = 'settings.updated' order by at, id`)
    expect(log[0].detail.box_office_refunds).toEqual({ from: false, to: true })
  })
})

describe('today', () => {
  beforeEach(() => w.signIn())
  it('shows bookings against capacity, people let in, and the week ahead for every run on sale', async () => {
    const empty = (await w.api('GET', '/api/admin/today')).data
    expect(empty.runs).toHaveLength(1)
    // Wednesday: 15 entry times of 5, and 8 day tickets
    expect(empty.runs[0]).toMatchObject({ id: w.runId, name: 'Test Show', is_example: true, today: '2027-03-10', currency: 'USD', booked: 0, capacity: 83, left: 83, admitted: 0, admitted_open: 0, taken: 0, hours: [['10:00', '18:00']] })
    expect(empty.runs[0].days.map((d: any) => d.date)).toEqual(['2027-03-11', '2027-03-12', '2027-03-13', '2027-03-14', '2027-03-15', '2027-03-16', '2027-03-17'])
    expect(empty.runs[0].days[3]).toEqual({ date: '2027-03-14', open: false, booked: 0, capacity: 0 })   // Sunday
    expect(empty.attention).toEqual({ group_requests: 0, failed_emails: 0, ending: [] })

    const now = await buy(w, 3, { date: '2027-03-10', time: '10:00' })
    await buy(w, 2, { date: '2027-03-12', time: '11:00' })
    const guest = visitor(w, '10.0.10.1')
    const day = await guest('POST', '/api/orders', { run: w.slug, access: 'day', date: '2027-03-10', tickets: [{ id: w.ids.day, qty: 2 }], addons: [], buyer, locale: 'en' })
    await guest('POST', `/api/orders/${day.data.token}/pay`, { outcome: 'approve' })
    await w.api('POST', `/api/admin/runs/${w.runId}/capacity`, { date: '2027-03-10', kind: 'slot', time: '10:00', closed: true })   // closed with 3 booked: counts as 3 of 3
    await w.api('POST', `/api/admin/runs/${w.runId}/capacity`, { date: '2027-03-10', kind: 'slot', time: '10:30', capacity: 9 })
    const door = await person(w, 'door')
    w.setNow('2027-03-10T10:02:00Z')
    for (const t of now.tickets.slice(0, 2)) expect((await door.api('POST', '/api/door/scan', { code: t.code, run_id: w.runId })).data.result).toBe('ok')
    const busy = (await w.api('GET', '/api/admin/today')).data.runs[0]
    expect(busy).toMatchObject({ booked: 5, capacity: 83 - 5 + 3 - 5 + 9, left: 83 - 5 - 5 + 9 - 2, admitted: 2, admitted_open: 0 })
    expect(busy.days[1]).toEqual({ date: '2027-03-12', open: true, booked: 2, capacity: 83 })
    // the places fever sells are not ours to fill: 15 times 3, and 5 day tickets
    await w.db.run(sql`update runs set kept_slot = 2, kept_day = 3 where id = ${w.runId}`)
    expect((await w.api('GET', '/api/admin/today')).data.runs[0].days[1]).toEqual({ date: '2027-03-12', open: true, booked: 2, capacity: 50 })
  })
  it('counts as left what the box office can still sell today, minute by minute, and says who came with an open ticket', async () => {
    const at = async (time: string) => { w.setNow(`2027-03-10T${time}:00Z`); return (await w.api('GET', '/api/admin/today')).data.runs[0] }
    /** the same day as the box office sees it */
    const desk = async () => {
      const day = (await w.api('GET', `/api/staff/runs/${w.runId}/day?date=2027-03-10`)).data.day, on = (s: any) => ['available', 'low'].includes(s?.state) ? s.left : 0
      return day.slots.reduce((n: number, s: any) => n + on(s), on(day.day))
    }
    await buy(w, 3, { date: '2027-03-10', time: '15:00' })
    const left: number[] = []
    for (const time of ['09:00', '10:29', '10:30', '15:00', '17:00', '17:29', '17:30', '18:00', '18:01']) { left.push((await at(time)).left); expect(await desk(), time).toBe(left.at(-1)) }
    expect(left).toEqual([80, 80, 75, 30, 13, 13, 8, 8, 0])
    // somebody with an open ticket was booked for no day, and is let in today
    w.setNow('2027-03-10T10:05:00Z')
    const guest = visitor(w, '10.0.10.2'), open = await guest('POST', '/api/orders', { run: w.slug, access: 'open', tickets: [{ id: w.ids.flex, qty: 1 }], addons: [], buyer, locale: 'en' })
    const paid = await guest('POST', `/api/orders/${open.data.token}/pay`, { outcome: 'approve' })
    expect((await (await person(w, 'door')).api('POST', '/api/door/scan', { code: paid.data.tickets[0].code, run_id: w.runId })).data.result).toBe('ok')
    expect(await at('10:06')).toMatchObject({ booked: 3, admitted: 1, admitted_open: 1 })
  })
  it('adds up the money taken today, less refunds, and leaves out a run that is not on sale', async () => {
    const a = await buy(w, 1)                 // 2420
    await buy(w, 2, { time: '12:00' })        // 4840
    const order = await adminOrder(w.api, a.number)
    await w.api('POST', `/api/admin/orders/${order.id}/refund`, { mode: 'amount', amount: 420, reason: 'a small apology' })
    // payments carry the real moment they were made, so look at today as the real clock has it
    w.setNow(new Date().toISOString())
    const today = (await w.api('GET', '/api/admin/today')).data
    expect(today.runs[0]).toMatchObject({ state: 'soon', taken: 2420 + 4840 - 420, booked: 0 })
    const run = await fixtureRun(w.api)
    await w.api('PUT', `/api/admin/runs/${w.runId}`, { ...run, status: 'paused' })
    expect((await w.api('GET', '/api/admin/today')).data).toMatchObject({ runs: [], runs_total: 1 })
  })
  it('points at what needs attention: group requests, emails that failed, runs about to end', async () => {
    const guest = visitor(w, '10.0.10.2')
    const asked = await guest('POST', '/api/groups', { run: w.slug, programme: 'school', group_name: 'Example School', contact_name: 'Example Teacher', contact_email: 'teacher@example.com', size: 24, preferred_date: '2027-03-18', locale: 'en' })
    expect(asked.status).toBe(200)
    await buy(w, 1)
    await w.db.run(sql`update emails set status = 'failed', error = 'the sending service answered 500'`)
    const run = await fixtureRun(w.api)
    await w.api('PUT', `/api/admin/runs/${w.runId}`, { ...run, ends_on: '2027-03-20' })
    const { attention } = (await w.api('GET', '/api/admin/today')).data
    expect(attention.group_requests).toBe(1)
    expect(attention.failed_emails).toBe(2)
    expect(attention.ending).toEqual([{ id: w.runId, name: 'Test Show', venue: 'Test Hall', city: 'Testville', ends_on: '2027-03-20', days_left: 10 }])
  })
})

describe('another company', () => {
  it('cannot read or change this company\'s run, or anything else of it', async () => {
    await w.signIn()
    const paid = await buy(w, 1)
    const order = await adminOrder(w.api, paid.number)
    const device = (await w.api('POST', '/api/admin/devices', { name: 'Our booth' })).data
    const mine = await fixtureRun(w.api)
    const types = (await w.api('GET', `/api/admin/runs/${w.runId}/ticket-types`)).data
    const promo = (await w.api('GET', `/api/admin/runs/${w.runId}/promos`)).data[0]
    const venue = (await w.api('GET', '/api/admin/venues')).data[0]
    const show = (await w.api('GET', '/api/admin/exhibitions')).data[0]
    const email = (await w.api('GET', '/api/admin/emails')).data.rows[0]
    const owner = (await w.api('GET', '/api/admin/staff')).data[0]
    const snapshot = async () => JSON.stringify([
      await w.db.query(sql`select * from runs order by id`), await w.db.query(sql`select * from ticket_types order by id`), await w.db.query(sql`select * from promo_codes order by id`),
      await w.db.query(sql`select * from venues order by id`), await w.db.query(sql`select * from exhibitions order by id`), await w.db.query(sql`select * from slots order by id`),
      await w.db.query(sql`select id, status, refunded, notes, buyer_email, visit_time from orders order by id`), await w.db.query(sql`select id, role, active, password_hash from staff where org_id = ${w.orgId} order by id`),
      await w.db.query(sql`select id, active from devices order by id`), await w.db.query(sql`select id from emails where org_id = ${w.orgId} order by id`),
    ])
    const before = await snapshot()

    await w.db.run(sql`insert into orgs (id, slug, name) values ('org_other', 'other-company', 'Other Company')`)
    const them = await person(w, 'owner', 'org_other')
    expect((await them.api('GET', '/api/auth/me')).data.org).toBe('Other Company')

    // their lists are empty: nothing of ours leaks into them
    for (const path of ['runs', 'exhibitions', 'venues', 'devices']) expect(`${path} ${JSON.stringify((await them.api('GET', `/api/admin/${path}`)).data)}`).toBe(`${path} []`)
    for (const path of ['orders', 'emails']) expect((await them.api('GET', `/api/admin/${path}`)).data).toMatchObject({ rows: [], total: 0 })
    expect((await them.api('GET', `/api/admin/orders?q=${paid.number}`)).data.rows).toEqual([])
    expect((await them.api('GET', `/api/admin/orders?run=${w.runId}`)).data.rows).toEqual([])
    expect((await them.api('GET', '/api/admin/today')).data).toMatchObject({ runs: [], runs_total: 0 })
    expect((await them.api('GET', '/api/admin/staff')).data.map((s: any) => s.id)).toEqual([them.id])
    expect((await them.api('GET', '/api/admin/settings')).data.name).toBe('Other Company')

    // and every address of ours answers as if it were not there
    const base = `/api/admin/runs/${w.runId}`
    const tries: [string, string, unknown?][] = [
      ['GET', base], ['PUT', base, { ...mine, status: 'ended' }], ['POST', `${base}/impact`, mine],
      ['GET', `${base}/ticket-types`], ['POST', `${base}/ticket-types`, ticketBody('theirs', 1)], ['PUT', `${base}/ticket-types/${types[0].id}`, { ...types[0], price: 1 }],
      ['GET', `${base}/addons`], ['POST', `${base}/addons`, { code: 'theirs', kind: 'other', name: L('x'), description: L('x'), price: 1, photo: null, active: true }],
      ['GET', `${base}/programmes`], ['GET', `${base}/promos`], ['POST', `${base}/promos`, promoBody('THEIRS')], ['PUT', `${base}/promos/${promo.id}`, { ...promo, value: 99 }],
      ['POST', `${base}/sort`, { what: 'ticket_types', ids: types.map((t: any) => t.id) }],
      ['GET', `${base}/capacity?date=2027-03-11`], ['POST', `${base}/capacity`, { date: '2027-03-11', kind: 'slot', time: '11:00', closed: true }], ['POST', `${base}/capacity/day`, { date: '2027-03-11', closed: true }],
      ['GET', `/api/admin/venues/${venue.id}`], ['PUT', `/api/admin/venues/${venue.id}`, { ...venue, name: 'Theirs' }],
      ['GET', `/api/admin/exhibitions/${show.id}`], ['PUT', `/api/admin/exhibitions/${show.id}`, { ...show, name: 'Theirs' }], ['PATCH', `/api/admin/exhibitions/${show.id}`, { active: false }],
      ['GET', `/api/admin/orders/${order.id}`], ['POST', `/api/admin/orders/${order.id}/resend`, { email: 'them@example.com' }], ['GET', `/api/admin/orders/${order.id}/move-options?date=2027-03-11`],
      ['POST', `/api/admin/orders/${order.id}/move`, { date: '2027-03-11', time: '12:00' }], ['POST', `/api/admin/orders/${order.id}/refund-preview`, { mode: 'full' }],
      ['POST', `/api/admin/orders/${order.id}/refund`, { mode: 'full', reason: 'theirs' }], ['POST', `/api/admin/orders/${order.id}/notes`, { note: 'theirs' }],
      ['PATCH', `/api/admin/staff/${owner.id}`, { active: false }], ['POST', `/api/admin/staff/${owner.id}/password`, { password: 'their-own-password' }],
      ['PATCH', `/api/admin/devices/${device.device.id}`, { active: false }],
      ['GET', `/api/admin/emails/${email.id}`], ['POST', `/api/admin/emails/${email.id}/requeue`],
    ]
    for (const [method, path, body] of tries) {
      const res = await them.api(method, path, body)
      expect(`${method} ${path} ${res.status}`).toBe(`${method} ${path} 404`)
    }
    // a run of their own cannot be hung on our exhibition or our venue
    const hung = await them.api('POST', '/api/admin/runs', runBody(show.id, venue.id, { slug: 'theirs' }))
    expect(hung.status).toBe(400)
    expect(hung.data.error.fields).toHaveProperty('exhibition_id')
    expect(await snapshot()).toBe(before)
    expect((await w.api('GET', '/api/admin/activity')).data.rows.every((r: any) => r.actor !== 'Example owner')).toBe(true)

    // they can use the same address and code names as us without a clash, and we cannot see theirs
    const theirVenue = await them.api('POST', '/api/admin/venues', venueBody())
    const theirShow = await them.api('POST', '/api/admin/exhibitions', exhibitionBody({ slug: 'test-show' }))
    expect(theirShow.status).toBe(200)
    const theirRun = await them.api('POST', '/api/admin/runs', runBody(theirShow.data.id, theirVenue.data.id, { slug: 'their-run' }))
    expect(theirRun.status).toBe(200)
    expect((await w.api('GET', `/api/admin/runs/${theirRun.data.id}`)).status).toBe(404)
    expect((await w.api('GET', '/api/admin/runs')).data.map((r: any) => r.id)).toEqual([w.runId])
    expect((await w.api('GET', '/api/admin/venues')).data).toHaveLength(1)
  })
})
