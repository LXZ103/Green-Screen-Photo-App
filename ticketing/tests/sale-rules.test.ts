// What an order itself holds to, whatever a screen still shows: an amount off stays in its own currency, one order from the website is for twenty people
// at most, the box office sells day tickets until the doors close, nothing is started that nobody can pay for, and a gift voucher is spent once.
import { beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../server/app'
import { loadConfig } from '../server/config'
import { sql } from '../server/db/index'
import { seedOne } from '../server/db/seed/index'
import { createDevice } from '../server/domain/auth'
import { buyer, FIXTURE, makeWorld, type World } from './helpers'

let w: World
beforeEach(async () => { w = await makeWorld(); await w.signIn() })
const guest = { cookie: '' }
const promo = (code: string, extra: Record<string, unknown> = {}) => w.api('POST', `/api/admin/runs/${w.runId}/promos`, { code, label: { en: 'Off', es: 'Menos' }, kind: 'amount', value: 1000, max_uses: null, starts_on: null, ends_on: null, scope: 'all', active: true, ...extra })
const quote = (run: string, ticket: string, code: string) => w.api('POST', '/api/quote', { run, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: ticket, qty: 2 }], addons: [], promo: code }, guest)

describe('an order', () => {
  it('never takes an amount off in another currency', async () => {
    expect((await promo('TENOFF')).status).toBe(200)
    expect((await promo('TENPC', { kind: 'percent', value: 10 })).status).toBe(200)
    // a venue in yen is added later
    const id = await seedOne(w.db, w.orgId, { ...FIXTURE, slug: 'yen-show', promos: [], venue: { ...FIXTURE.venue, currency: 'JPY' } }, 1, new Date('2027-03-10T09:00:00Z'))
    const run = (await w.db.one<{ slug: string }>(sql`select slug from runs where id = ${id}`))!.slug
    const adult = (await w.api('GET', `/api/runs/${run}`)).data.tickets.find((t: any) => t.code === 'adult').id
    const yen = (await quote(run, adult, 'TENOFF')).data
    expect([yen.promo_problem, yen.pricing.discount]).toEqual(['other_exhibition', 0])
    expect((await quote(run, adult, 'TENPC')).data).toMatchObject({ promo_problem: null, pricing: { discount: 400 } })
    expect((await quote(w.slug, w.ids.adult, 'TENOFF')).data).toMatchObject({ promo_problem: null, pricing: { discount: 1000 } })
    // the codes an exhibition starts with say it as well, and one that says no currency is in the run's own
    expect(await w.db.query(sql`select code, currency from promo_codes where code in ('FIVER', 'TEST10') order by code`)).toEqual([{ code: 'FIVER', currency: 'USD' }, { code: 'TEST10', currency: null }])
    await w.db.run(sql`update promo_codes set currency = null where code = 'FIVER'`)
    expect((await quote(w.slug, w.ids.adult, 'FIVER')).data).toMatchObject({ promo_problem: null, pricing: { discount: 500 } })
  })
  it('takes no amount off once the venue has another currency, until the code is saved again', async () => {
    const made = (await promo('TAKE7', { value: 700, scope: 'run' })).data
    const venue = (await w.api('GET', '/api/admin/venues')).data[0]
    await w.api('PUT', `/api/admin/venues/${venue.id}`, { ...venue, currency: 'JPY' })
    expect((await quote(w.slug, w.ids.adult, 'TAKE7')).data.promo_problem).toBe('other_exhibition')
    await w.api('PUT', `/api/admin/runs/${w.runId}/promos/${made.id}`, { ...made, active: true })
    expect((await quote(w.slug, w.ids.adult, 'TAKE7')).data).toMatchObject({ promo_problem: null, pricing: { discount: 700 } })
  })
  it('from the website or a kiosk is for up to twenty people, not twenty family tickets', async () => {
    const ask = (path: string, tickets: { id: string; qty: number }[], headers = guest) => w.api('POST', path, { run: w.slug, access: 'timed', date: '2027-03-11', time: '11:00', tickets, addons: [], buyer, locale: 'en' }, headers)
    const family = (qty: number) => [{ id: w.ids.family, qty }]
    expect((await ask('/api/quote', family(5))).data.pricing.places).toBe(20)
    for (const path of ['/api/quote', '/api/orders']) {
      const no = await ask(path, family(6))
      expect([no.status, no.data.error.code]).toEqual([400, 'too_many'])
      expect((await ask(path, [...family(5), { id: w.ids.child, qty: 1 }])).data.error.code).toBe('too_many')
    }
    const kiosk = await createDevice(w.db, w.orgId, { kind: 'kiosk', name: 'foyer', run_id: w.runId })
    const there = (qty: number) => w.api('POST', '/api/quote', { run: w.slug, access: 'timed', date: '2027-03-10', time: '11:00', tickets: family(qty), addons: [] }, { authorization: `Bearer ${kiosk.token}`, cookie: '' })
    expect((await there(5)).data.pricing.places).toBe(20)
    expect((await there(6)).data.error.code).toBe('too_many')
    const staff = await w.api('POST', '/api/staff/quote', { run_id: w.runId, access: 'timed', date: '2027-03-11', time: '11:00', tickets: family(20), addons: [] })
    expect([staff.status, staff.data.error ?? null]).toEqual([200, null])
  })
  it('for a day ticket is taken at the box office until the doors close, and not until midnight', async () => {
    const sale = () => w.api('POST', '/api/staff/sales', { run_id: w.runId, access: 'day', date: '2027-03-10', tickets: [{ id: w.ids.day, qty: 1 }], tenders: [{ type: 'cash', tendered: 5000 }] })
    w.setNow('2027-03-10T17:30:00Z'); expect((await sale()).status).toBe(200)
    w.setNow('2027-03-10T18:00:00Z'); expect((await sale()).status).toBe(200)
    w.setNow('2027-03-10T18:01:00Z'); expect((await sale()).data.error).toMatchObject({ code: 'past' })
    w.setNow('2027-03-10T23:30:00Z'); expect((await sale()).status).toBe(409)
  })
  it('forgets the internet address it came from when it is paid or cancelled', async () => {
    const start = async () => (await w.api('POST', '/api/orders', { run: w.slug, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty: 1 }], addons: [], buyer, locale: 'en' }, guest)).data.token
    const paid = await start(), cancelled = await start(), open = await start()
    await w.api('POST', `/api/orders/${paid}/pay`, { outcome: 'approve' }, guest)
    await w.api('POST', `/api/orders/${cancelled}/cancel`, undefined, guest)
    expect((await w.db.query<{ token: string }>(sql`select token from orders where held_from is not null`)).map(o => o.token)).toEqual([open])
  })
})

describe('with practice mode off and no payment company', () => {
  /** the same database, with an app that takes no pretend payments */
  const live = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; data: any }> => {
    const app = createApp(w.db, { ...loadConfig({ PRACTICE_MODE: 'false' }), seedExamples: false }, { now: () => new Date('2027-03-10T09:00:00Z') })
    const res = await app.fetch(new Request('http://test' + path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers } }), { ip: '10.0.0.4' })
    return { status: res.status, data: await res.json() }
  }
  const wanted = (extra: Record<string, unknown> = {}) => ({ run: w.slug, access: 'timed', date: '2027-03-10', time: '11:00', tickets: [{ id: w.ids.adult, qty: 2 }], addons: [], buyer, locale: 'en', ...extra })
  const left = async () => (await live('GET', `/api/runs/${w.slug}/day?date=2027-03-10`)).data.slots.find((s: any) => s.time === '11:00').left

  it('an order that costs something is refused before it takes a place, from the website and at a kiosk', async () => {
    const kiosk = await createDevice(w.db, w.orgId, { kind: 'kiosk', name: 'foyer', run_id: w.runId })
    const no = { status: 501, data: { error: { code: 'no_payments' } } }
    expect(await live('POST', '/api/orders', wanted())).toMatchObject(no)
    expect(await live('POST', '/api/orders', wanted({ buyer: {} }), { authorization: `Bearer ${kiosk.token}` })).toMatchObject(no)
    expect(await live('POST', '/api/voucher-orders', { run: w.slug, amount: 2500, buyer, locale: 'en', recipient_name: 'Example Friend', recipient_email: 'friend@example.com' })).toMatchObject(no)
    expect(await left()).toBe(5)
    expect(await w.db.query(sql`select id from orders`)).toHaveLength(0)
  })

  it('one that costs nothing goes through, and is not marked as practice', async () => {
    await w.db.run(sql`update ticket_types set price = 0, weekend_price = null`)
    await w.db.run(sql`update runs set fee_per_ticket = 0`)
    const order = await live('POST', '/api/orders', wanted())
    expect([order.status, order.data.pricing?.total]).toEqual([200, 0])
    const paid = await live('POST', `/api/orders/${order.data.token}/pay`, { outcome: 'approve' })
    expect(paid.data).toMatchObject({ status: 'paid', practice: false, payments: [], tickets: [{ status: 'valid' }, { status: 'valid' }] })
    expect(await left()).toBe(3)
    // with an extra that has its price it costs something again
    expect((await live('POST', '/api/orders', wanted({ addons: [{ id: w.ids.photo, qty: 1 }] }))).status).toBe(501)
  })
})

describe('a gift voucher', () => {
  const voucher = async (amount = 10_000): Promise<string> => {
    const sold = await w.api('POST', '/api/staff/voucher-sales', { run_id: w.runId, amount, tenders: [{ type: 'cash', tendered: amount }] })
    expect(sold.status, JSON.stringify(sold.data)).toBe(200)
    return sold.data.order.view.voucher.code
  }
  const balance = async (code: string) => (await w.db.one<{ balance: number }>(sql`select balance from vouchers where code = ${code}`))!.balance
  const visit = () => ({ access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty: 1 }], addons: [] })

  it('named twice pays once, however it is written', async () => {
    const code = await voucher(), other = await voucher()
    const spellings = [code, code.toLowerCase().replaceAll('-', ' '), code.replace('GIFT-', '')]
    const order = await w.api('POST', '/api/orders', { run: w.slug, ...visit(), tickets: [{ id: w.ids.adult, qty: 5 }], buyer, locale: 'en' }, guest)
    // five adults, their fees and the tax: 12100
    const paid = await w.api('POST', `/api/orders/${order.data.token}/pay`, { outcome: 'approve', vouchers: [...spellings, other] }, guest)
    expect(paid.data.payments.map((p: any) => [p.provider, p.amount])).toEqual([['voucher', 10_000], ['voucher', 2_100]])
    expect([await balance(code), await balance(other)]).toEqual([0, 7_900])

    const third = await voucher(1_000)
    const quote = await w.api('POST', '/api/staff/quote', { run_id: w.runId, ...visit(), vouchers: [third, third.toLowerCase()] })
    expect(quote.data).toMatchObject({ due: 1_200, vouchers: [{ covers: 1_000 }] })
    const sale = await w.api('POST', '/api/staff/sales', { run_id: w.runId, ...visit(), date: '2027-03-12', tenders: [{ type: 'voucher', code: third }, { type: 'voucher', code: third.replace('GIFT-', '') }, { type: 'cash', tendered: 1_200 }] })
    expect(sale.data.order.view.payments.map((p: any) => [p.provider, p.amount])).toEqual([['voucher', 1_000], ['cash', 1_200]])
  })

  it('that was switched off takes no money back: the refund says so and gives nothing out', async () => {
    const code = await voucher()
    const sale = (await w.api('POST', '/api/staff/sales', { run_id: w.runId, ...visit(), tenders: [{ type: 'voucher', code }] })).data.order
    const id = (await w.db.one<{ id: string }>(sql`select id from vouchers where code = ${code}`))!.id
    const turn = (status: string) => w.api('POST', `/api/admin/ops/vouchers/${id}/status`, { status })
    const giveBack = () => w.api('POST', `/api/staff/orders/${sale.id}/refund`, { kind: 'full', reason: 'could not come' })
    expect((await turn('void')).status).toBe(200)
    const no = await giveBack()
    expect([no.status, no.data.error?.code]).toEqual([409, 'voucher_off'])
    expect(no.data.error.message).toContain(code)
    expect(await w.db.query(sql`select id from tickets where order_id = ${sale.id} and status = 'valid'`)).toHaveLength(1)
    expect(await balance(code)).toBe(7_800)
    // a manager switches it on, and then the money has somewhere to go
    expect((await turn('active')).status).toBe(200)
    expect((await giveBack()).data.order.view.status).toBe('refunded')
    expect(await balance(code)).toBe(10_000)
  })
})

describe('the key of a sale at the box office', () => {
  const sell = (extra: Record<string, unknown> = {}) => w.api('POST', '/api/staff/sales', { run_id: w.runId, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty: 2 }], addons: [{ id: w.ids.guide, qty: 1 }], tenders: [{ type: 'cash', tendered: 10_000 }], key: 'sale-key-0001', ...extra })
  const orders = async () => (await w.db.query(sql`select id from orders`)).length

  it('is good for one sale: with anything else in it staff are told, and not shown the tickets of the guest before', async () => {
    const first = await sell()
    expect(first.data).toMatchObject({ repeat: false, order: { view: { status: 'paid' } } })
    const others = [{ tickets: [{ id: w.ids.adult, qty: 1 }] }, { addons: [] }, { time: '11:30' }, { date: '2027-03-12' }, { access: 'open', tickets: [{ id: w.ids.flex, qty: 2 }] }, { expect_total: 1 },
      { tenders: [{ type: 'cash', tendered: 5000 }] }, { tenders: [{ type: 'card_terminal' }] }, { buyer: { name: 'Another Guest' } }]
    for (const other of others) {
      const no = await sell(other)
      expect([other, no.status, no.data.error?.code]).toEqual([other, 409, 'sale_made'])
      expect(no.data.error.message).toContain(first.data.order.view.number)
    }
    const gift = await w.api('POST', '/api/staff/voucher-sales', { run_id: w.runId, amount: 2500, tenders: [{ type: 'cash', tendered: 2500 }], key: 'sale-key-0001' })
    expect(gift.data.error?.code).toBe('sale_made')
    const again = await sell()
    expect(again.data).toMatchObject({ repeat: true, change: first.data.change, order: { id: first.data.order.id } })
    expect(await orders()).toBe(1)
  })

  it('shows the first sale again even when it had no need of everything that was handed over', async () => {
    const gift = async () => (await w.api('POST', '/api/staff/voucher-sales', { run_id: w.runId, amount: 10_000, tenders: [{ type: 'cash', tendered: 10_000 }] })).data.order.view.voucher.code
    const tenders = [{ type: 'voucher', code: await gift() }, { type: 'voucher', code: await gift() }]
    const first = await sell({ tenders })
    expect(first.data.order.view.payments).toHaveLength(1)
    expect((await sell({ tenders })).data).toMatchObject({ repeat: true, order: { id: first.data.order.id } })
  })

  it('is good for one gift voucher too', async () => {
    const gift = (amount: number) => w.api('POST', '/api/staff/voucher-sales', { run_id: w.runId, amount, tenders: [{ type: 'cash', tendered: 5000 }], key: 'gift-key-0001' })
    const first = await gift(2500)
    expect((await gift(2500)).data).toMatchObject({ repeat: true, order: { id: first.data.order.id } })
    expect((await gift(5000)).data.error?.code).toBe('sale_made')
    expect(await orders()).toBe(1)
  })
})
