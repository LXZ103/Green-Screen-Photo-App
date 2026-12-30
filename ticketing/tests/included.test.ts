import { beforeEach, describe, expect, it } from 'vitest'
import { sql } from '../server/db/index'
import { migrate, SCHEMA_VERSION } from '../server/db/schema'
import { EXHIBITIONS } from '../server/db/seed/content/index'
import { seedOne } from '../server/db/seed/index'
import { createDevice } from '../server/domain/auth'
import { refundOrder } from '../server/domain/orders'
import { es } from '../shared/i18n/es'
import { buyer, FIXTURE, makeWorld, type World } from './helpers'

// Tickets that come with something: a VIP ticket has a photo at the booth inside its price.

const L = (en: string) => ({ en, es: en + ' (es)' })
let w: World
let vip = ''
const acting = () => ({ now: new Date('2027-03-10T09:00:00Z'), practice: true, baseUrl: 'http://test', actor: 'test', holdMinutes: 12 })

beforeEach(async () => {
  w = await makeWorld({ ...FIXTURE, tickets: [...FIXTURE.tickets, { code: 'vip', name: L('VIP'), description: L('Go first'), access: 'timed', price: 4000, admits: 1, includes: ['photo-1'] }] })
  vip = (await detail()).tickets.find((t: any) => t.code === 'vip').id
})

const detail = async () => (await w.api('GET', `/api/runs/${w.slug}`)).data
const want = (tickets: { id: string; qty: number }[], extra: Record<string, unknown> = {}) => ({ run: w.slug, access: 'timed', date: '2027-03-11', time: '11:00', tickets, addons: [], buyer, locale: 'en', ...extra })
async function buy(tickets: { id: string; qty: number }[], extra: Record<string, unknown> = {}): Promise<any> {
  const order = await w.api('POST', '/api/orders', want(tickets, extra))
  expect(order.status).toBe(200)
  return (await w.api('POST', `/api/orders/${order.data.token}/pay`, { outcome: 'approve' })).data
}
const idOf = async (number: string) => (await w.db.one<{ id: string }>(sql`select id from orders where number = ${number}`))!.id
const ticketIds = async (order: string) => (await w.db.query<{ id: string }>(sql`select id from tickets where order_id = ${order} and status = 'valid' order by id`)).map(t => t.id)
const photosOf = (order: string) => w.db.query<any>(sql`select qty, used, status, prints, digital, label, addon_id from entitlements where order_id = ${order} order by created_at, id`)

async function booth(): Promise<(path: string, body: unknown) => Promise<{ status: number; data: any }>> {
  const key = (await createDevice(w.db, w.orgId, { kind: 'booth', name: 'by the exit' })).token
  return async (path, body) => {
    const res = await w.app.fetch(new Request('http://test' + path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` } }), { ip: '10.0.7.1' })
    return { status: res.status, data: await res.json() }
  }
}

describe('what a ticket comes with', () => {
  it('is shown with the ticket, and is inside its price', async () => {
    const shown = (await detail()).tickets
    expect(shown.find((t: any) => t.code === 'vip').includes).toEqual([{ id: w.ids.photo, code: 'photo-1', kind: 'photo_package', name: L('One photo'), photo: { prints: 1, digital: true } }])
    expect(shown.find((t: any) => t.code === 'adult').includes).toEqual([])
    const { data } = await w.api('POST', '/api/quote', want([{ id: vip, qty: 2 }, { id: w.ids.adult, qty: 1 }]))
    // two VIP 8000 + one adult 2000; three booking fees and the tax on top; nothing for the photos
    expect(data.pricing).toMatchObject({ subtotal: 10000, fees: 600, tax: 1060, total: 11660 })
    expect(data.pricing.lines).toHaveLength(2)
    expect(data.pricing.lines[0]).toMatchObject({ code: 'vip', qty: 2, total: 8000, includes: [L('One photo')] })
    expect(data.pricing.lines[1]).not.toHaveProperty('includes')
  })

  it('is given out when the order is paid: one photo for each VIP ticket, used at the booth like any other', async () => {
    const paid = await buy([{ id: vip, qty: 2 }, { id: w.ids.adult, qty: 1 }])
    expect(paid.packages).toHaveLength(1)
    expect(paid.packages[0]).toMatchObject({ label: L('One photo'), prints: 1, digital: true, qty: 2, used: 0 })
    const ask = await booth()
    const found = (await ask('/api/booth/lookup', { code: paid.tickets[0].code })).data
    expect(found.packages).toHaveLength(1)
    expect(found.packages[0]).toMatchObject({ label: 'One photo', qty: 2, remaining: 2 })
    expect((await ask('/api/booth/redeem', { entitlementId: found.packages[0].id })).status).toBe(200)
    expect((await photosOf(await idOf(paid.number)))[0]).toMatchObject({ used: 1, qty: 2, status: 'active' })
    const mail = (await w.db.one<{ html: string }>(sql`select html from emails where kind = 'confirmation'`))!
    expect(mail.html).toContain('Comes with: One photo')
    expect(mail.html).toContain('Your photo package is paid for')
  })

  it('is kept apart from photos bought on their own', async () => {
    const paid = await buy([{ id: vip, qty: 1 }], { addons: [{ id: w.ids.photo, qty: 2 }, { id: w.ids.guide, qty: 1 }] })
    expect(paid.packages.map((p: any) => p.qty).sort()).toEqual([1, 2])
    expect(paid.pricing.subtotal).toBe(4000 + 2 * 1200 + 500)
  })

  it('stays with the ticket when the photo is no longer sold on its own', async () => {
    await w.db.run(sql`update addons set active = false where id = ${w.ids.photo}`)
    const run = await detail()
    expect(run.addons.map((a: any) => a.code)).toEqual(['guide'])
    expect(run.tickets.find((t: any) => t.code === 'vip').includes).toHaveLength(1)
    expect((await buy([{ id: vip, qty: 1 }])).packages).toHaveLength(1)
  })

  it('is what it was when the guest booked, whatever is changed before they pay', async () => {
    const order = (await w.api('POST', '/api/orders', want([{ id: vip, qty: 1 }]))).data
    await w.db.run(sql`update ticket_types set includes = '[]'::jsonb where id = ${vip}`)
    const paid = (await w.api('POST', `/api/orders/${order.token}/pay`, { outcome: 'approve' })).data
    expect(paid.packages).toHaveLength(1)
    expect((await buy([{ id: vip, qty: 1 }])).packages).toHaveLength(0)
  })
})

describe('giving a VIP ticket back', () => {
  it('takes back the photo that came with it, one for each ticket', async () => {
    const order = await idOf((await buy([{ id: vip, qty: 3 }, { id: w.ids.adult, qty: 1 }])).number)
    const vips = (await w.db.query<{ id: string }>(sql`select id from tickets where order_id = ${order} and ticket_type_id = ${vip} order by id`)).map(t => t.id)
    const adult = (await ticketIds(order)).find(id => !vips.includes(id))!
    await refundOrder(w.db, order, { ticket_ids: [adult], reason: 'one adult less' }, acting())
    expect((await photosOf(order))[0]).toMatchObject({ qty: 3, status: 'active' })
    await refundOrder(w.db, order, { ticket_ids: [vips[0]], reason: 'one less' }, acting())
    expect((await photosOf(order))[0]).toMatchObject({ qty: 2, status: 'active' })
    await refundOrder(w.db, order, { ticket_ids: vips.slice(1), reason: 'nobody' }, acting())
    expect((await photosOf(order))[0].status).toBe('void')
  })

  it('never takes back a photo that has been taken, and leaves photos bought on their own alone', async () => {
    const order = await idOf((await buy([{ id: vip, qty: 2 }], { addons: [{ id: w.ids.photo, qty: 1 }] })).number)
    await w.db.run(sql`update entitlements set used = 1 where order_id = ${order} and qty = 2`)
    await refundOrder(w.db, order, { ticket_ids: [(await ticketIds(order))[0]], reason: 'one less' }, acting())
    const after = await photosOf(order)
    expect(after.map(p => [p.qty, p.used, p.status]).sort()).toEqual([[1, 0, 'active'], [1, 1, 'active']])
  })

  it('is said before it happens: the back office counts the photos that stop working', async () => {
    const order = await idOf((await buy([{ id: vip, qty: 2 }])).number)
    await w.signIn()
    const [one] = await ticketIds(order)
    const preview = await w.api('POST', `/api/admin/orders/${order}/refund-preview`, { mode: 'tickets', ticket_ids: [one] })
    expect(preview.data).toMatchObject({ tickets_cancelled: 1, packages_cancelled: 1 })
    expect((await photosOf(order))[0]).toMatchObject({ qty: 2, status: 'active' })
    expect((await w.api('POST', `/api/admin/orders/${order}/refund-preview`, { mode: 'full' })).data).toMatchObject({ tickets_cancelled: 2, packages_cancelled: 2 })
    // and so does the box office
    const atTheTill = async (body: Record<string, unknown>) => (await w.api('POST', `/api/staff/orders/${order}/refund-preview`, body)).data
    expect(await atTheTill({ kind: 'tickets', ticket_ids: [one] })).toMatchObject({ photos: 1 })
    expect(await atTheTill({ kind: 'full' })).toMatchObject({ photos: 2 })
    expect(await atTheTill({ kind: 'amount', amount: 100 })).toMatchObject({ photos: 0 })
  })
})

describe('setting it up in the back office', () => {
  const body = (extra: Record<string, unknown> = {}) => ({ code: 'gold', name: L('Gold'), description: null, access: 'timed', price: 5000, weekend_price: null, peak_price: null, admits: 1, online: true, active: true, ...extra })
  const types = () => `/api/admin/runs/${w.runId}/ticket-types`
  beforeEach(async () => { await w.signIn() })

  it('takes any add-ons of the same run, once each, and says so in the activity log', async () => {
    const made = await w.api('POST', types(), body({ includes: [w.ids.photo, w.ids.guide, w.ids.photo] }))
    expect(made.data.includes).toEqual([w.ids.photo, w.ids.guide])
    expect((await detail()).tickets.find((t: any) => t.code === 'gold').includes.map((a: any) => a.code)).toEqual(['photo-1', 'guide'])
    const less = await w.api('PUT', `${types()}/${made.data.id}`, body({ includes: [w.ids.guide] }))
    expect(less.data.includes).toEqual([w.ids.guide])
    const log = await w.db.query<{ action: string; detail: any }>(sql`select action, detail from audit_log where entity_id = ${made.data.id} order by at`)
    expect(log[0].detail.includes).toEqual(['photo-1', 'guide'])
    expect(log[1].detail.includes).toEqual({ from: ['photo-1', 'guide'], to: ['guide'] })
    // the guide is handed over at the desk; only photos are kept for the booth
    const paid = await buy([{ id: made.data.id, qty: 1 }])
    expect(paid.packages).toHaveLength(0)
    expect(paid.pricing.lines[0].includes).toEqual([L('Audio guide')])
  })

  it('keeps what a ticket comes with when a page that knows nothing of it saves the ticket', async () => {
    const made = await w.api('POST', types(), body({ includes: [w.ids.photo] }))
    const saved = await w.api('PUT', `${types()}/${made.data.id}`, body({ price: 5500 }))
    expect(saved.data).toMatchObject({ price: 5500, includes: [w.ids.photo] })
  })

  it('refuses an extra of another run, or one that does not exist', async () => {
    const other = await seedOne(w.db, w.orgId, { ...FIXTURE, slug: 'other-show', name: 'Other Show' }, 1, new Date('2027-03-10T09:00:00Z'))
    const theirs = (await w.db.one<{ id: string }>(sql`select id from addons where run_id = ${other} and code = 'photo-1'`))!.id
    for (const id of ['add_nothing', theirs]) {
      const no = await w.api('POST', types(), body({ includes: [id] }))
      expect(no.status).toBe(400)
      expect(no.data.error.fields).toHaveProperty('includes')
    }
  })
})

describe('the examples', () => {
  it('sell a VIP ticket at every exhibition, with a photo that exhibition really has', () => {
    for (const ex of EXHIBITIONS) {
      const it = ex.tickets.find(t => t.code === 'vip')
      expect(it, ex.slug).toBeDefined()
      expect(it!.includes, ex.slug).toHaveLength(1)
      const photo = ex.addons.find(a => a.code === it!.includes![0])
      expect(photo?.kind, ex.slug).toBe('photo_package')
      // worth it: never dearer than the plain ticket and the photo bought apart by more than a tenth, never cheaper than the plain one
      const same = ex.tickets.filter(t => t.code !== 'vip' && t.admits === 1 && t.access === it!.access)
      const plain = Math.max(...(same.length ? same : ex.tickets.filter(t => t.admits === 1)).map(t => t.price))
      expect(it!.price, ex.slug).toBeGreaterThan(plain)
      expect(it!.price, ex.slug).toBeLessThanOrEqual((plain + photo!.price) * 1.1)
      // a ticket that draws on a pool the run has
      if (it!.access !== 'timed') expect(it!.access === 'open' ? ex.run.open_capacity : ex.run.day_capacity, ex.slug).toBeGreaterThan(0)
    }
  })

  it('say tickets, fees and the phone in Spanish as the shop around them does', () => {
    expect([es['show.tickets'], es['sum.fees'], es['form.phoneOptional']]).toEqual(['Entradas', 'Gastos de gestión', 'Teléfono (opcional)'])
    for (const ex of EXHIBITIONS) expect(JSON.stringify(ex).match(/[^"]*(\bbolet[oa]s?\b|boletería|cargos? por servicio|\bcelular|\bmóvil\b)[^"]*/gi), ex.slug).toBeNull()
  })
})

describe('a database from before this existed', () => {
  it('gets the new column on its next start and keeps its tickets', async () => {
    await w.db.exec('alter table ticket_types drop column includes')
    await w.db.run(sql`update meta set value = '2'::jsonb where key = 'schema'`)
    await migrate(w.db)
    const types = await w.db.query<{ code: string; includes: string[] }>(sql`select code, includes from ticket_types order by sort`)
    expect(types).toHaveLength(6)
    expect(types.every(t => Array.isArray(t.includes) && !t.includes.length)).toBe(true)
    expect((await w.db.one<{ value: number }>(sql`select value from meta where key = 'schema'`))!.value).toBe(SCHEMA_VERSION)
    expect((await buy([{ id: w.ids.adult, qty: 1 }])).tickets).toHaveLength(1)
  })
})
