import { beforeEach, describe, expect, it } from 'vitest'
import { sql } from '../server/db/index'
import { createDevice, createStaff } from '../server/domain/auth'
import { runBySlug } from '../server/domain/catalog'
import { buildQuote } from '../server/domain/orders'
import type { Role } from '../server/lib/http'
import { seedOne } from '../server/db/seed/index'
import { offerFor, rightNow } from '../web/kiosk/today'
import { FIXTURE, makeWorld, type World } from './helpers'

let w: World
beforeEach(async () => { w = await makeWorld() })

const PASSWORD = 'a-long-test-password'
type Call = (method: string, path: string, body?: unknown) => ReturnType<World['api']>

/** a member of staff, signed in with cookies of their own, so several people can act in one test */
async function person(role: Role, orgId = w.orgId): Promise<Call> {
  const email = `${role}.${orgId}@example.test`.toLowerCase()
  await createStaff(w.db, orgId, { email, name: `Test ${role}`, role, password: PASSWORD })
  const res = await w.app.fetch(new Request('http://test/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }) }), { ip: '10.0.0.9' })
  if (res.status !== 200) throw new Error('sign-in failed: ' + (await res.text()))
  const cookie = res.headers.getSetCookie()[0].split(';')[0]
  return (method, path, body) => w.api(method, path, body, { cookie })
}
/** nobody signed in: the world's own cookie jar is never used to sign in here */
const stranger: Call = (method, path, body) => w.api(method, path, body)
/** a screen that sends a device key with everything it asks */
const screen = (token: string): Call => (method, path, body) => w.api(method, path, body, { authorization: `Bearer ${token}` })

async function makeKiosk(as?: Call, name = 'foyer left'): Promise<{ id: string; token: string }> {
  const r = await (as ?? await person('manager'))('POST', '/api/kiosk/devices', { name, run_id: w.runId })
  if (r.status !== 200) throw new Error('could not make a kiosk: ' + JSON.stringify(r.data))
  return r.data
}

// the world starts on Wednesday 10 March 2027 at 09:00 at the venue; a kiosk sells for today only
const TODAY = '2027-03-10'
/** what the kiosk screen sends for a buyer: nothing when the guest skips the email step, the address alone when one was typed */
const nobody = {}
/** what anyone else has to send: a name and an address */
const someone = { name: 'A Guest', email: 'guest@example.com' }
const today = (qty: number, time = '11:00', buyer: object = nobody) => ({ run: w.slug, access: 'timed', date: TODAY, time, tickets: [{ id: w.ids.adult, qty }], addons: [], buyer, locale: 'en' })
const left = async (time = '11:00') => (await stranger('GET', `/api/runs/${w.slug}/day?date=${TODAY}`)).data.slots.find((s: any) => s.time === time).left
const deviceRow = (id: string) => w.db.one<{ org_id: string; kind: string; name: string; token_hash: string; token_hint: string; run_id: string | null; active: boolean }>(sql`select org_id, kind, name, token_hash, token_hint, run_id, active from devices where id = ${id}`)
const orderRow = (token: string) => w.db.one<{ id: string; channel: string; device_id: string | null; fees: number; total: number; status: string }>(sql`select id, channel, device_id, fees, total, status from orders where token = ${token}`)

describe('setting a kiosk up', () => {
  it('needs a manager: nobody signed in gets 401, door and box-office accounts are refused', async () => {
    const body = { name: 'foyer left', run_id: w.runId }
    expect((await stranger('POST', '/api/kiosk/devices', body)).status).toBe(401)
    expect((await (await person('door'))('POST', '/api/kiosk/devices', body)).status).toBe(403)
    expect((await (await person('box_office'))('POST', '/api/kiosk/devices', body)).status).toBe(403)
    expect(await w.db.query(sql`select id from devices`)).toHaveLength(0)

    const made = await (await person('manager'))('POST', '/api/kiosk/devices', body)
    expect(made.status).toBe(200)
    expect(Object.keys(made.data).sort()).toEqual(['id', 'token'])
    expect((await (await person('owner'))('POST', '/api/kiosk/devices', { ...body, name: 'foyer right' })).status).toBe(200)
    expect(await w.db.query(sql`select id from devices where kind = 'kiosk'`)).toHaveLength(2)
  })

  it('a device key is not a way in either: a kiosk cannot make another kiosk', async () => {
    const kiosk = await makeKiosk()
    expect((await screen(kiosk.token)('POST', '/api/kiosk/devices', { name: 'copy', run_id: w.runId })).status).toBe(401)
    expect((await screen(kiosk.token)('POST', `/api/kiosk/devices/${kiosk.id}/revoke`)).status).toBe(401)
  })

  it('hands the key over once and keeps only its hash', async () => {
    const kiosk = await makeKiosk()
    expect(kiosk.token).toMatch(/^isd_[a-z0-9]{40}$/)
    const row = (await deviceRow(kiosk.id))!
    expect(row).toMatchObject({ org_id: w.orgId, kind: 'kiosk', name: 'foyer left', run_id: w.runId, active: true, token_hint: kiosk.token.slice(-4) })
    expect(row.token_hash).not.toContain(kiosk.token)
    expect(JSON.stringify(await w.db.query(sql`select * from devices`))).not.toContain(kiosk.token)
  })

  it('writes who made it to the audit log, without the key', async () => {
    const kiosk = await makeKiosk()
    const log = await w.db.query<{ actor: string; staff_id: string | null; action: string; entity: string; entity_id: string; detail: any }>(sql`select actor, staff_id, action, entity, entity_id, detail from audit_log where action like 'kiosk.%'`)
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ actor: 'Test manager', action: 'kiosk.created', entity: 'device', entity_id: kiosk.id, detail: { name: 'foyer left', run_id: w.runId, run: w.slug } })
    expect(log[0].staff_id).toBeTruthy()
    expect(JSON.stringify(log)).not.toContain(kiosk.token)
  })

  it('asks for a name and for a run that exists', async () => {
    const manager = await person('manager')
    const nameless = await manager('POST', '/api/kiosk/devices', { name: '   ', run_id: w.runId })
    expect(nameless.status).toBe(400)
    expect(nameless.data.error.fields).toHaveProperty('name')
    expect((await manager('POST', '/api/kiosk/devices', { name: 'foyer left' })).status).toBe(400)
    expect((await manager('POST', '/api/kiosk/devices', { name: 'foyer left', run_id: 'run_nothere' })).status).toBe(404)
    await w.db.run(sql`update runs set status = 'ended' where id = ${w.runId}`)
    expect((await manager('POST', '/api/kiosk/devices', { name: 'foyer left', run_id: w.runId })).data.error.code).toBe('ended')
    expect(await w.db.query(sql`select id from devices`)).toHaveLength(0)
  })
})

describe('a kiosk asking about itself', () => {
  it('gets its name, the run it sells and the server clock', async () => {
    const kiosk = await makeKiosk()
    const me = await screen(kiosk.token)('GET', '/api/kiosk/me')
    expect(me.status).toBe(200)
    expect(me.data).toEqual({
      id: kiosk.id, name: 'foyer left', practice: true, hold_minutes: 10, now: '2027-03-10T09:00:00.000Z',
      run: { slug: w.slug, name: 'Test Show', city: 'Testville', early_minutes: 15, last_entry_minutes: 60, slot_minutes: 30 },
    })
  })

  it('is refused without a key, with a made-up key, and with a booth computer\'s key', async () => {
    await makeKiosk()
    expect((await stranger('GET', '/api/kiosk/me')).status).toBe(401)
    expect((await screen('isd_' + 'x'.repeat(40))('GET', '/api/kiosk/me')).status).toBe(401)
    const booth = await createDevice(w.db, w.orgId, { kind: 'booth', name: 'booth one' })
    expect((await screen(booth.token)('GET', '/api/kiosk/me')).status).toBe(401)
    // being signed in as staff is not being a kiosk
    expect((await (await person('owner'))('GET', '/api/kiosk/me')).status).toBe(401)
  })

  it('has nothing to sell while its run is a draft', async () => {
    const kiosk = await makeKiosk()
    await w.db.run(sql`update runs set status = 'draft' where id = ${w.runId}`)
    const me = await screen(kiosk.token)('GET', '/api/kiosk/me')
    expect(me.status).toBe(200)
    expect(me.data.run).toBeNull()
  })
})

describe('what the kiosk\'s own panel tells staff about right now', () => {
  /** worked out from the same offer the welcome screen shows guests, at a moment of the venue's day (the test hall is on UTC) */
  async function at(token: string, iso: string): Promise<string> {
    w.setNow(iso)
    const kiosk = screen(token)
    const { run: rules } = (await kiosk('GET', '/api/kiosk/me')).data
    const run = (await kiosk('GET', `/api/runs/${w.slug}`)).data
    const day = (await kiosk('GET', `/api/runs/${w.slug}/day?date=${run.today}`)).data
    return rightNow(offerFor(run, day, rules, Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16)), 1).nothing)
  }

  it('says it sells tickets only while there is something to sell', async () => {
    const { token } = await makeKiosk()
    expect(await at(token, '2027-03-10T12:00:00Z')).toBe('selling tickets for today')
    expect(await at(token, '2027-03-10T17:45:00Z')).toBe('nothing to sell: last entry for today has passed')
    expect(await at(token, '2027-03-14T12:00:00Z')).toBe('nothing to sell: the exhibition is closed today')   // a Sunday
  })

  it('gives the reason when the kiosk is closed altogether', () => {
    expect(rightNow('run')).toBe('closed: its exhibition is not on sale')
    expect(rightNow('card')).toBe('closed: card payments are not connected yet')
    expect(rightNow('trouble')).toBe('cannot reach the server')
    expect(rightNow(null)).toBe('selling tickets for today')
  })
})

describe('selling from a kiosk', () => {
  it('records the order as a kiosk sale made by that kiosk', async () => {
    const kiosk = await makeKiosk()
    const order = await screen(kiosk.token)('POST', '/api/orders', today(2))
    expect(order.status).toBe(200)
    expect(order.data).toMatchObject({ channel: 'kiosk', status: 'pending', visit_date: TODAY, visit_time: '11:00', buyer: { name: null, email: null } })
    expect(await orderRow(order.data.token)).toMatchObject({ channel: 'kiosk', device_id: kiosk.id })
    // an address the guest typed is kept, still with no name
    const emailed = await screen(kiosk.token)('POST', '/api/orders', today(1, '11:00', { email: 'guest@example.com' }))
    expect(emailed.data).toMatchObject({ channel: 'kiosk', buyer: { name: null, email: 'guest@example.com' } })
    // without the key nobody may leave the buyer out; with a name and an address the same request is an ordinary online order
    expect((await stranger('POST', '/api/orders', today(1))).status).toBe(400)
    const online = await stranger('POST', '/api/orders', today(1, '11:00', someone))
    expect(online.data.channel).toBe('online')
    expect(await orderRow(online.data.token)).toMatchObject({ channel: 'online', device_id: null })
  })

  it('charges the booking fee like an online order, which the box office does not', async () => {
    const kiosk = await makeKiosk()
    const atKiosk = (await screen(kiosk.token)('POST', '/api/orders', today(2))).data
    const online = (await stranger('POST', '/api/orders', today(2, '11:30', someone))).data
    // two adults at 2000 = 4000; fee 2 x 200 = 400; tax 10% of 4400 = 440
    expect(atKiosk.pricing).toMatchObject({ subtotal: 4000, fees: 400, tax: 440, total: 4840 })
    expect(atKiosk.pricing).toEqual(online.pricing)
    expect(await orderRow(atKiosk.token)).toMatchObject({ fees: 400, total: 4840 })
    const quoted = (await screen(kiosk.token)('POST', '/api/quote', { ...today(2), buyer: undefined, locale: undefined })).data
    expect(quoted.pricing).toMatchObject({ fees: 400, total: 4840 })
    // the same tickets sold by staff at the box office carry no booking fee
    const run = await runBySlug(w.db, w.orgId, w.slug)
    const desk = await buildQuote(w.db, run, { run: w.slug, access: 'timed', date: TODAY, time: '11:00', tickets: [{ id: w.ids.adult, qty: 2 }], addons: [] }, { channel: 'box_office', now: new Date('2027-03-10T09:00:00Z') })
    expect(desk.pricing).toMatchObject({ fees: 0, total: 4400 })
  })

  it('hands out tickets when the card is approved, and the sale is logged under the kiosk\'s name', async () => {
    const kiosk = await makeKiosk()
    const as = screen(kiosk.token)
    const order = (await as('POST', '/api/orders', today(2))).data
    expect(await left()).toBe(3)
    const declined = await as('POST', `/api/orders/${order.token}/pay`, { outcome: 'decline' })
    expect(declined.status).toBe(402)
    expect((await as('GET', `/api/orders/${order.token}`)).data.status).toBe('pending')
    const paid = await as('POST', `/api/orders/${order.token}/pay`, { outcome: 'approve' })
    expect(paid.data).toMatchObject({ status: 'paid', channel: 'kiosk' })
    expect(paid.data.tickets).toHaveLength(2)
    expect(paid.data.tickets[0]).toMatchObject({ status: 'valid', visit_date: TODAY, visit_time: '11:00' })
    expect(await left()).toBe(3)
    const log = await w.db.one<{ actor: string }>(sql`select actor from audit_log where action = 'order.paid'`)
    expect(log!.actor).toBe('kiosk: foyer left')
  })

  it('gives the places back when the guest walks away', async () => {
    const kiosk = await makeKiosk()
    const as = screen(kiosk.token)
    const order = (await as('POST', '/api/orders', today(4))).data
    expect(await left()).toBe(1)
    expect((await as('POST', `/api/orders/${order.token}/cancel`)).data.status).toBe('cancelled')
    expect(await left()).toBe(5)
  })

  it('cannot sell more places than an entry time has left, nor an entry time that has ended', async () => {
    const kiosk = await makeKiosk()
    const as = screen(kiosk.token)
    expect((await as('POST', '/api/orders', today(5))).status).toBe(200)
    const full = await as('POST', '/api/orders', today(1))
    expect(full.status).toBe(409)
    expect(full.data.error.code).toBe('sold_out')
    w.setNow('2027-03-10T12:00:00Z')
    const ended = await as('POST', '/api/orders', today(1, '11:30'))
    expect(ended.status).toBe(409)
    expect(ended.data.error.code).toBe('past')
    expect((await as('POST', '/api/orders', today(1, '12:00'))).status).toBe(200)
  })

  it('stands at the door, so it still sells the entry time that is running; a guest at home is not offered it', async () => {
    const kiosk = await makeKiosk()
    const as = screen(kiosk.token)
    w.setNow('2027-03-10T11:40:00Z')
    const state = (day: any, time: string) => day.slots.find((s: any) => s.time === time).state
    const atDoor = (await as('GET', `/api/runs/${w.slug}/day?date=2027-03-10`)).data
    expect(state(atDoor, '11:00')).toBe('past')
    expect(state(atDoor, '11:30')).toBe('available')
    expect(state(atDoor, '12:00')).toBe('available')
    const atHome = (await w.api('GET', `/api/runs/${w.slug}/day?date=2027-03-10`)).data
    expect(state(atHome, '11:30')).toBe('past')
    // the kiosk sells it; the same order without the kiosk's key is refused
    const running = await as('POST', '/api/orders', today(2, '11:30'))
    expect(running.status).toBe(200)
    expect(running.data).toMatchObject({ channel: 'kiosk', visit_time: '11:30' })
    const paid = await as('POST', `/api/orders/${running.data.token}/pay`, { outcome: 'approve' })
    expect(paid.data.tickets).toHaveLength(2)
    const online = await w.api('POST', '/api/orders', { ...today(1, '11:30'), buyer: { name: 'Example Guest', email: 'guest@example.com' } })
    expect(online.status).toBe(409)
    expect(online.data.error.code).toBe('past')
    // the door lets those tickets in without a warning: the entry time is still running
    await w.signIn()
    const scan = await w.api('POST', '/api/door/scan', { code: paid.data.tickets[0].code, run_id: w.runId })
    expect(scan.data).toMatchObject({ result: 'ok', reason: 'admitted' })
  })
})

describe('switching a kiosk off', () => {
  it('needs a manager: nobody signed in gets 401 and box-office accounts are refused', async () => {
    const kiosk = await makeKiosk()
    expect((await stranger('POST', `/api/kiosk/devices/${kiosk.id}/revoke`)).status).toBe(401)
    expect((await (await person('box_office'))('POST', `/api/kiosk/devices/${kiosk.id}/revoke`)).status).toBe(403)
    expect((await deviceRow(kiosk.id))!.active).toBe(true)
    expect((await screen(kiosk.token)('GET', '/api/kiosk/me')).status).toBe(200)
  })

  it('stops the key: the kiosk is told 401 from then on', async () => {
    const manager = await person('manager')
    const kiosk = await makeKiosk(manager)
    expect((await screen(kiosk.token)('GET', '/api/kiosk/me')).status).toBe(200)
    const off = await manager('POST', `/api/kiosk/devices/${kiosk.id}/revoke`)
    expect(off.status).toBe(200)
    expect(off.data).toEqual({ ok: true, id: kiosk.id })
    expect((await deviceRow(kiosk.id))!.active).toBe(false)
    const me = await screen(kiosk.token)('GET', '/api/kiosk/me')
    expect(me.status).toBe(401)
    expect(me.data.error.code).toBe('unauthorized')
  })

  it('refuses everything a switched-off key sends, the guest addresses included: the kiosk stops, it does not carry on as an ordinary guest', async () => {
    const manager = await person('manager')
    const kiosk = await makeKiosk(manager)
    const as = screen(kiosk.token)
    const before = (await as('POST', '/api/orders', today(1))).data
    expect(before.channel).toBe('kiosk')
    await manager('POST', `/api/kiosk/devices/${kiosk.id}/revoke`)

    const asked: [string, string, unknown?][] = [
      ['GET', `/api/runs/${w.slug}`], ['GET', `/api/runs/${w.slug}/day?date=${TODAY}`], ['POST', '/api/quote', today(1, '11:30')],
      ['POST', '/api/orders', today(1, '11:30')], ['POST', '/api/orders', today(1, '11:30', someone)], ['POST', `/api/orders/${before.token}/pay`, { outcome: 'approve' }],
    ]
    for (const [method, path, body] of asked) {
      const r = await as(method, path, body)
      expect(r.status, `${method} ${path}`).toBe(401)
      expect(r.data.error.code).toBe('unauthorized')
    }
    expect(await left('11:30')).toBe(5)
    expect((await orderRow(before.token))!.status).toBe('pending')
    // so is a key nobody ever made
    expect((await screen('isd_neverwasakeyandneverwillbe00000000000000')('GET', `/api/runs/${w.slug}`)).status).toBe(401)
    // a booth computer's key is no kiosk's: it is served as any guest is, who must give a name and an address
    const booth = await createDevice(w.db, w.orgId, { kind: 'booth', name: 'booth one' })
    expect((await screen(booth.token)('POST', '/api/orders', today(1, '11:30'))).status).toBe(400)
    // anything else in that header is not a key of ours, and not ours to judge
    expect((await w.api('GET', `/api/runs/${w.slug}`, undefined, { authorization: 'Basic not-one-of-ours' })).status).toBe(200)
    // the same order without the key is an ordinary online order
    const after = await stranger('POST', '/api/orders', today(1, '11:30', someone))
    expect(after.status).toBe(200)
    expect(after.data.channel).toBe('online')
    expect(await orderRow(after.data.token)).toMatchObject({ channel: 'online', device_id: null })
    // the order it started while it was a kiosk stays a kiosk order
    expect(await orderRow(before.token)).toMatchObject({ channel: 'kiosk', device_id: kiosk.id })
    expect(await w.db.query(sql`select id from orders where device_id = ${kiosk.id}`)).toHaveLength(1)
  })

  it('sells the exhibition it was set up for and no other', async () => {
    const otherRun = await seedOne(w.db, w.orgId, { ...FIXTURE, slug: 'other-show', name: 'Other Show', short: 'Other' }, 1, new Date('2027-03-10T09:00:00Z'))
    const other = (await w.db.one<{ slug: string }>(sql`select slug from runs where id = ${otherRun}`))!.slug
    const adult = (await stranger('GET', `/api/runs/${other}`)).data.tickets.find((t: any) => t.code === 'adult').id
    const theirs = (buyer: object) => ({ run: other, access: 'timed', date: TODAY, time: '11:00', tickets: [{ id: adult, qty: 1 }], addons: [], buyer, locale: 'en' })
    const kiosk = await makeKiosk()
    const as = screen(kiosk.token)
    const asked: [string, string, unknown?][] = [
      ['GET', `/api/runs/${other}`], ['GET', `/api/runs/${other}/day?date=${TODAY}`], ['POST', '/api/quote', theirs(nobody)],
      ['POST', '/api/orders', theirs(nobody)], ['POST', '/api/orders', theirs(someone)],
    ]
    for (const [method, path, body] of asked) {
      const r = await as(method, path, body)
      expect(r.status, `${method} ${path}`).toBe(403)
      expect(r.data.error.code).toBe('forbidden')
    }
    expect(await w.db.query(sql`select id from orders`)).toHaveLength(0)
    // its own exhibition sells as before, and a guest with no key buys the other one as anyone can
    expect((await as('POST', '/api/orders', today(1))).data.channel).toBe('kiosk')
    expect((await stranger('POST', '/api/orders', theirs(someone))).data.channel).toBe('online')
  })

  it('is written to the audit log once, however often it is pressed', async () => {
    const manager = await person('manager')
    const kiosk = await makeKiosk(manager)
    expect((await manager('POST', `/api/kiosk/devices/${kiosk.id}/revoke`)).status).toBe(200)
    expect((await manager('POST', `/api/kiosk/devices/${kiosk.id}/revoke`)).status).toBe(200)
    const log = await w.db.query<{ actor: string; entity_id: string; detail: any }>(sql`select actor, entity_id, detail from audit_log where action = 'kiosk.revoked'`)
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ actor: 'Test manager', entity_id: kiosk.id, detail: { name: 'foyer left' } })
  })

  it('answers 404 for a kiosk that does not exist, and leaves booth computers alone', async () => {
    const manager = await person('manager')
    expect((await manager('POST', '/api/kiosk/devices/dev_nothere/revoke')).status).toBe(404)
    const booth = await createDevice(w.db, w.orgId, { kind: 'booth', name: 'booth one' })
    expect((await manager('POST', `/api/kiosk/devices/${booth.id}/revoke`)).status).toBe(404)
    expect((await deviceRow(booth.id))!.active).toBe(true)
    expect((await screen(booth.token)('GET', '/api/booth/ping')).status).toBe(200)
  })
})

describe('another company on the same platform', () => {
  const OTHER = 'org_othercompany'
  beforeEach(async () => { await w.db.run(sql`insert into orgs (id, slug, name) values (${OTHER}, 'other-company', 'Other Company')`) })

  it('cannot switch this company\'s kiosk off', async () => {
    const kiosk = await makeKiosk()
    const theirManager = await person('manager', OTHER)
    const tried = await theirManager('POST', `/api/kiosk/devices/${kiosk.id}/revoke`)
    expect(tried.status).toBe(404)
    expect((await deviceRow(kiosk.id))!.active).toBe(true)
    expect((await screen(kiosk.token)('GET', '/api/kiosk/me')).status).toBe(200)
    expect((await screen(kiosk.token)('POST', '/api/orders', today(1))).data.channel).toBe('kiosk')
    expect(await w.db.query(sql`select id from audit_log where action = 'kiosk.revoked'`)).toHaveLength(0)
    // not even their owner
    expect((await (await person('owner', OTHER))('POST', `/api/kiosk/devices/${kiosk.id}/revoke`)).status).toBe(404)
  })

  it('cannot set up a kiosk for this company\'s exhibition', async () => {
    const theirManager = await person('manager', OTHER)
    expect((await theirManager('POST', '/api/kiosk/devices', { name: 'theirs', run_id: w.runId })).status).toBe(404)
    expect(await w.db.query(sql`select id from devices`)).toHaveLength(0)
  })

  it('has kiosks that see only its own exhibitions', async () => {
    const theirs = await createDevice(w.db, OTHER, { kind: 'kiosk', name: 'their foyer', run_id: w.runId })
    const me = await screen(theirs.token)('GET', '/api/kiosk/me')
    expect(me.status).toBe(200)
    expect(me.data.run).toBeNull()
    expect((await screen(theirs.token)('GET', `/api/runs/${w.slug}`)).status).toBe(404)
    expect((await screen(theirs.token)('POST', '/api/orders', today(1))).status).toBe(404)
  })
})
