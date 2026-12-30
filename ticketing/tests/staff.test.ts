import { beforeEach, describe, expect, it } from 'vitest'
import type { BoxOfficeDay, DayTotals, OrderSearchResult, RefundDone, RefundPlan, SaleDone, StaffOrder, StaffQuote } from '../shared/api-staff'
import { sql } from '../server/db/index'
import { createStaff } from '../server/domain/auth'
import type { Role } from '../server/lib/http'
import { makeWorld, type World } from './helpers'

// The world starts on Wednesday 10 March 2027 at 09:00, in a venue on UTC that opens 10:00 to 18:00 with an entry time
// every 30 minutes for 5 people. An adult ticket is 20.00, a child 10.00; tax of 10% is added on top.
// The box office never adds the booking fee, so two adults come to 40.00 + 4.00 tax = 44.00.

let w: World
beforeEach(async () => { w = await makeWorld() })

const DAY = '2027-03-11'
const NEXT = '2027-03-12'
type Call = World['api']

/** another member of staff with their own sign-in, next to the owner the world signs in as */
async function staffMember(w: World, role: Role, name: string): Promise<Call> {
  const email = `${name.toLowerCase()}@example.test`, password = 'a-long-test-password'
  await createStaff(w.db, w.orgId, { email, name, role, password })
  const res = await w.app.fetch(new Request('http://test/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) }), { ip: '10.0.0.9' })
  if (res.status !== 200) throw new Error('sign-in failed for ' + name)
  const cookie = res.headers.getSetCookie()[0].split(';')[0]
  return (method, path, body, headers = {}) => w.api(method, path, body, { ...headers, cookie })
}

const adults = (w: World, qty: number) => [{ id: w.ids.adult, qty }]
const cash = (tendered: number, amount?: number) => ({ type: 'cash', tendered, ...(amount === undefined ? {} : { amount }) })
/** two adults at 11:00 tomorrow, paid with a 50.00 note, unless told otherwise */
const sale = (call: Call, w: World, body: Record<string, unknown> = {}) =>
  call('POST', '/api/staff/sales', { run_id: w.runId, access: 'timed', date: DAY, time: '11:00', tickets: adults(w, 2), tenders: [cash(5000)], ...body })
async function sold(call: Call, w: World, body: Record<string, unknown> = {}): Promise<SaleDone> {
  const r = await sale(call, w, body)
  if (r.status !== 200) throw new Error('the sale did not go through: ' + JSON.stringify(r.data))
  return r.data
}
const dayOf = async (w: World, date = DAY): Promise<BoxOfficeDay> => (await w.api('GET', `/api/staff/runs/${w.runId}/day?date=${date}`)).data
const left = async (w: World, time = '11:00', date = DAY) => (await dayOf(w, date)).day.slots.find(s => s.time === time)!.left
const orderCount = async (w: World) => (await w.db.one<{ n: number }>(sql`select count(*)::int as n from orders`))!.n
const orderOf = async (call: Call, id: string): Promise<StaffOrder> => (await call('GET', `/api/staff/orders/${id}`)).data
const search = async (w: World, body: Record<string, unknown>): Promise<OrderSearchResult> => (await w.api('POST', '/api/staff/orders/search', body)).data
const balanceOf = (w: World, code: string) => w.api('POST', '/api/staff/vouchers/check', { code })
/** sells a gift voucher for cash and answers with its code */
async function giftVoucher(w: World, amount = 2500): Promise<string> {
  const r = await w.api('POST', '/api/staff/voucher-sales', { run_id: w.runId, amount, tenders: [cash(amount)] })
  if (r.status !== 200) throw new Error('the voucher was not sold: ' + JSON.stringify(r.data))
  return (r.data as SaleDone).order.view.voucher!.code
}

describe('who may use the box office', () => {
  const everyRoute = (w: World): [string, string, unknown?][] => [
    ['GET', `/api/staff/runs/${w.runId}/day`],
    ['POST', '/api/staff/quote', {}],
    ['POST', '/api/staff/sales', {}],
    ['POST', '/api/staff/voucher-sales', {}],
    ['POST', '/api/staff/vouchers/check', {}],
    ['POST', '/api/staff/orders/search', {}],
    ['GET', '/api/staff/orders/ord_none'],
    ['POST', '/api/staff/orders/ord_none/move', {}],
    ['POST', '/api/staff/orders/ord_none/refund-preview', {}],
    ['POST', '/api/staff/orders/ord_none/refund', {}],
    ['POST', '/api/staff/orders/ord_none/resend', {}],
    ['POST', '/api/staff/orders/ord_none/notes', {}],
    ['GET', `/api/staff/runs/${w.runId}/totals`],
  ]

  it('answers 401 to everything when nobody is signed in', async () => {
    for (const [method, path, body] of everyRoute(w)) {
      const r = await w.api(method, path, body)
      expect(r.status, `${method} ${path}`).toBe(401)
    }
    expect((await sale(w.api, w)).status).toBe(401)
    expect(await orderCount(w)).toBe(0)
  })

  it('does not let a door account sell, look orders up or see the totals', async () => {
    const door = await staffMember(w, 'door', 'Door')
    for (const [method, path, body] of everyRoute(w)) {
      const r = await door(method, path, body)
      expect(r.status, `${method} ${path}`).toBe(403)
    }
    expect((await sale(door, w)).status).toBe(403)
    expect(await orderCount(w)).toBe(0)
  })

  it('lets a box office account sell', async () => {
    const cashier = await staffMember(w, 'box_office', 'Cashier')
    const done = await sold(cashier, w)
    expect(done.order.sold_by).toBe('Cashier')
    expect(done.order.payments[0].by).toBe('Cashier')
  })
})

describe('the day at the box office', () => {
  beforeEach(() => w.signIn())

  it('lists everything that can be sold in person, with the facts about fees, tax and vouchers', async () => {
    await w.db.run(sql`update ticket_types set online = false where id = ${w.ids.child}`)
    const day = await dayOf(w)
    expect(day.run).toMatchObject({ id: w.runId, currency: 'USD', timezone: 'UTC', today: '2027-03-10', now_time: '09:00', slot_minutes: 30 })
    expect(day.day.slots).toHaveLength(15)
    expect(day.day.day).toMatchObject({ left: 8 })
    expect(day.day.open).toMatchObject({ left: 50 })
    expect(day.tickets.map(t => [t.code, t.online])).toEqual(expect.arrayContaining([['adult', true], ['child', false], ['day', true], ['flex', true]]))
    expect(day.day.prices[w.ids.child]).toBe(1000)
    expect(day.addons.map(a => a.code).sort()).toEqual(['guide', 'photo-1'])
    expect(day.voucher?.amounts).toEqual([2500, 5000])
    expect(day.fee).toMatchObject({ per_ticket: 200, charged: false })
    expect(day.tax).toMatchObject({ mode: 'added', rate_bps: 1000 })
    // the guests' own store does not sell the child ticket any more; the box office still does
    const guests = await w.api('POST', '/api/quote', { run: w.slug, access: 'timed', date: DAY, time: '11:00', tickets: [{ id: w.ids.child, qty: 1 }] }, { cookie: '' })
    expect(guests.data.error.code).toBe('unknown_ticket')
    const done = await sold(w.api, w, { tickets: [{ id: w.ids.child, qty: 1 }] })
    expect(done.order.view.pricing.total).toBe(1100)
  })

  it('opens on today, or on the next day the doors are open, and offers the days after', async () => {
    const today = (await w.api('GET', `/api/staff/runs/${w.runId}/day`)).data as BoxOfficeDay
    expect(today.day.date).toBe('2027-03-10')
    expect(today.open_dates.slice(0, 5)).toEqual(['2027-03-10', '2027-03-11', '2027-03-12', '2027-03-13', '2027-03-15'])
    w.setNow('2027-03-14T12:00:00Z')   // a Sunday: closed
    const sunday = (await w.api('GET', `/api/staff/runs/${w.runId}/day`)).data as BoxOfficeDay
    expect(sunday.run.today).toBe('2027-03-14')
    expect(sunday.day.date).toBe('2027-03-15')
    expect((await w.api('GET', `/api/staff/runs/${w.runId}/day?date=2027-02-31`)).status).toBe(400)
  })

  it('keeps an entry time on sale until it ends, not until it starts', async () => {
    w.setNow('2027-03-10T11:10:00Z')
    const day = await dayOf(w, '2027-03-10')
    expect(day.day.slots.find(s => s.time === '10:30')!.state).toBe('past')
    expect(day.day.slots.find(s => s.time === '11:00')!.state).toBe('available')
    expect((await sale(w.api, w, { date: '2027-03-10', time: '11:00' })).status).toBe(200)
    const gone = await sale(w.api, w, { date: '2027-03-10', time: '10:30' })
    expect(gone.status).toBe(409)
    expect(gone.data.error.code).toBe('past')
  })

  it('prices a sale without the booking fee, and says why a promo code does not work', async () => {
    const q = (await w.api('POST', '/api/staff/quote', { run_id: w.runId, access: 'timed', date: DAY, time: '11:00', tickets: adults(w, 2), addons: [{ id: w.ids.guide, qty: 1 }], promo: 'test10' })).data as StaffQuote
    // tickets 4000 + guide 500; 10% off tickets = 400; tax 10% of 4100 = 410
    expect(q.pricing).toMatchObject({ subtotal: 4500, discount: 400, fees: 0, tax: 410, total: 4510, places: 2 })
    expect(q).toMatchObject({ promo_problem: null, vouchers: [], due: 4510 })
    const bad = (await w.api('POST', '/api/staff/quote', { run_id: w.runId, access: 'timed', date: DAY, time: '11:00', tickets: adults(w, 1), promo: 'NOPE' })).data as StaffQuote
    expect(bad.promo_problem).toBe('unknown')
    const noKind = await w.api('POST', '/api/staff/quote', { run_id: w.runId, date: DAY, time: '11:00', tickets: adults(w, 1) })
    expect(noKind.data.error.code).toBe('access_needed')
    expect((await w.api('POST', '/api/staff/quote', { run_id: 'run_none', tickets: [] })).status).toBe(404)
  })
})

describe('selling', () => {
  beforeEach(() => w.signIn())

  it('a cash sale makes a paid order with its tickets, takes the places and says the change', async () => {
    expect(await left(w)).toBe(5)
    const done = await sold(w.api, w)
    expect(done.order.view).toMatchObject({ status: 'paid', kind: 'tickets', channel: 'box_office', visit_date: DAY, visit_time: '11:00', paid: 4400, refunded: 0, buyer: { name: null, email: null } })
    expect(done.order.view.pricing).toMatchObject({ subtotal: 4000, fees: 0, tax: 400, total: 4400, places: 2 })
    expect(done).toMatchObject({ change: 600, repeat: false })
    expect(done.order.tickets).toHaveLength(2)
    for (const t of done.order.tickets) {
      expect(t).toMatchObject({ status: 'valid', admits: 1, price: 2000, access: 'timed', visit_date: DAY, visit_time: '11:00' })
      expect(t.id).toMatch(/^tkt_/)
      expect(t.code).toMatch(/^[A-Z0-9]{16}$/)
    }
    expect(done.order.payments).toHaveLength(1)
    expect(done.order.payments[0]).toMatchObject({ kind: 'charge', provider: 'cash', amount: 4400, tendered: 5000, change: 600, by: 'Owner', status: 'succeeded' })
    expect(done.order.sold_by).toBe('Owner')
    expect(done.order.audit.map(a => a.action)).toEqual(['order.paid'])
    expect(done.order.audit[0]).toMatchObject({ actor: 'Owner', detail: { total: 4400, by: ['cash'] } })
    expect(done.order.emails).toHaveLength(0)
    expect(done.order.can).toEqual({ resend: true, move: true, refund: true, refund_needs_manager: false })
    expect(await left(w)).toBe(3)
    expect(await orderCount(w)).toBe(1)
  })

  it('emails the tickets when the guest gives an address', async () => {
    const done = await sold(w.api, w, { buyer: { name: ' Example Guest ', email: 'Guest@Example.com' } })
    expect(done.order.view.buyer).toEqual({ name: 'Example Guest', email: 'guest@example.com' })
    expect(done.order.emails).toHaveLength(1)
    expect(done.order.emails[0]).toMatchObject({ to: 'guest@example.com', kind: 'confirmation', status: 'outbox' })
    const wrong = await sale(w.api, w, { buyer: { email: 'not an address' } })
    expect(wrong.status).toBe(400)
    expect(wrong.data.error.fields['buyer.email']).toBeTruthy()
  })

  it('refuses a sale that would overfill a time, and keeps nothing of it', async () => {
    await sold(w.api, w, { tickets: adults(w, 4), tenders: [cash(8800)] })
    expect(await left(w)).toBe(1)
    const over = await sale(w.api, w, { tickets: adults(w, 2) })
    expect(over.status).toBe(409)
    expect(over.data.error.code).toBe('sold_out')
    expect(await left(w)).toBe(1)
    expect(await orderCount(w)).toBe(1)
    // the last place can still be sold
    expect((await sale(w.api, w, { tickets: adults(w, 1) })).status).toBe(200)
    expect(await left(w)).toBe(0)
  })

  it('refuses too little cash, and a total that has changed since it was shown, and keeps nothing', async () => {
    const short = await sale(w.api, w, { tenders: [cash(4000)] })
    expect(short.status).toBe(400)
    expect(short.data.error.code).toBe('cash_short')
    const changed = await sale(w.api, w, { expect_total: 4000 })
    expect(changed.status).toBe(409)
    expect(changed.data.error.code).toBe('price_changed')
    const nothing = await sale(w.api, w, { tenders: [] })
    expect(nothing.status).toBe(402)
    expect(await orderCount(w)).toBe(0)
    expect(await left(w)).toBe(5)
    expect((await sale(w.api, w, { expect_total: 4400 })).status).toBe(200)
  })

  it('takes a card on the machine, and a sale split between card and cash', async () => {
    const card = await sold(w.api, w, { tenders: [{ type: 'card_terminal', reference: 'AUTH 1234' }] })
    expect(card.change).toBe(0)
    expect(card.order.payments[0]).toMatchObject({ provider: 'card_terminal', amount: 4400, reference: 'AUTH 1234', tendered: null, change: null })
    const split = await sold(w.api, w, { time: '11:30', tenders: [{ type: 'card_terminal', amount: 2000 }, cash(3000, 2400)] })
    expect(split.change).toBe(600)
    expect(split.order.payments.map(p => [p.provider, p.amount]).sort()).toEqual([['card_terminal', 2000], ['cash', 2400]])
    const unsure = await sale(w.api, w, { time: '12:00', tenders: [{ type: 'card_terminal' }, cash(3000)] })
    expect(unsure.data.error.code).toBe('tender_amounts')
    const wrong = await sale(w.api, w, { time: '12:00', tenders: [{ type: 'card_terminal', amount: 2000 }, cash(3000, 2000)] })
    expect(wrong.data.error.code).toBe('tender_total')
    expect(await orderCount(w)).toBe(2)
  })

  it('sells the same sale once when it is sent twice', async () => {
    const first = await sold(w.api, w, { key: 'sale-key-0001' })
    const again = await sold(w.api, w, { key: 'sale-key-0001' })
    expect(again).toMatchObject({ repeat: true, change: 600 })
    expect(again.order.id).toBe(first.order.id)
    expect(await orderCount(w)).toBe(1)
    expect(await left(w)).toBe(3)
    const other = await sold(w.api, w, { key: 'sale-key-0002' })
    expect(other.order.id).not.toBe(first.order.id)
  })

  it('lets a gift voucher pay part and cash the rest', async () => {
    const code = await giftVoucher(w)
    expect(code).toMatch(/^GIFT-/)
    expect((await balanceOf(w, code.toLowerCase())).data).toMatchObject({ code, balance: 2500, currency: 'USD' })
    const q = (await w.api('POST', '/api/staff/quote', { run_id: w.runId, access: 'timed', date: DAY, time: '11:00', tickets: adults(w, 2), vouchers: [code, 'GIFT-AAAA-BBBB-CCCC'] })).data as StaffQuote
    expect(q.pricing.total).toBe(4400)
    expect(q.vouchers[0]).toEqual({ code, balance: 2500, covers: 2500, problem: null })
    expect(q.vouchers[1]).toMatchObject({ covers: 0 })
    expect(q.vouchers[1].problem).toBeTruthy()
    expect(q.due).toBe(1900)

    // the voucher on its own does not cover it: nothing is sold and nothing is spent
    const alone = await sale(w.api, w, { tenders: [{ type: 'voucher', code }] })
    expect(alone.status).toBe(402)
    expect(alone.data.error.code).toBe('payment_needed')
    // staff were shown a different amount to collect than is really left
    const stale = await sale(w.api, w, { tenders: [{ type: 'voucher', code }, cash(2000, 1000)] })
    expect(stale.status).toBe(409)
    expect(stale.data.error.code).toBe('due_changed')
    expect((await balanceOf(w, code)).data.balance).toBe(2500)
    expect(await left(w)).toBe(5)

    const done = await sold(w.api, w, { tenders: [{ type: 'voucher', code }, cash(2000, 1900)] })
    expect(done.change).toBe(100)
    expect(done.order.payments.map(p => [p.provider, p.amount, p.reference]).sort()).toEqual([['cash', 1900, null], ['voucher', 2500, code]])
    expect(done.order.view.paid).toBe(4400)
    const spent = await balanceOf(w, code)
    expect(spent.status).toBe(400)
    expect(spent.data.error.code).toBe('voucher_empty')
  })

  it('gives change in full when a voucher covers everything, and leaves what is left on the voucher', async () => {
    const code = await giftVoucher(w, 5000)
    const done = await sold(w.api, w, { tenders: [{ type: 'voucher', code }] })
    expect(done.order.payments.map(p => [p.provider, p.amount])).toEqual([['voucher', 4400]])
    expect((await balanceOf(w, code)).data.balance).toBe(600)
  })

  it('makes a sale free of charge only for a manager, and only with a reason', async () => {
    const cashier = await staffMember(w, 'box_office', 'Cashier')
    const manager = await staffMember(w, 'manager', 'Manager')
    const comp = (reason?: string) => ({ tenders: [{ type: 'comp', ...(reason === undefined ? {} : { reason }) }] })
    expect((await sale(cashier, w, comp('press visit'))).status).toBe(403)
    expect((await sale(manager, w, comp())).status).toBe(400)
    expect((await sale(manager, w, comp('  '))).status).toBe(400)
    const mixed = await sale(manager, w, { tenders: [{ type: 'comp', reason: 'press visit' }, cash(100, 100)] })
    expect(mixed.data.error.code).toBe('comp_alone')
    expect(await orderCount(w)).toBe(0)

    const done = await sold(manager, w, comp('press visit'))
    expect(done.order.view).toMatchObject({ status: 'paid', paid: 4400 })
    expect(done.order.payments).toHaveLength(1)
    expect(done.order.payments[0]).toMatchObject({ provider: 'comp', amount: 4400, reference: 'press visit', by: 'Manager' })
    expect(done.order.tickets).toHaveLength(2)
    const entry = done.order.audit.find(a => a.action === 'order.comped')!
    expect(entry).toMatchObject({ actor: 'Manager', detail: { amount: 4400, reason: 'press visit' } })
    expect(await left(w)).toBe(3)
  })

  it('sells photo packages on their own', async () => {
    const r = await w.api('POST', '/api/staff/sales', { run_id: w.runId, addons: [{ id: w.ids.photo, qty: 2 }], tenders: [{ type: 'card_terminal' }] })
    expect(r.status).toBe(200)
    const done = r.data as SaleDone
    // 2 x 12.00 + 10% tax
    expect(done.order.view).toMatchObject({ kind: 'photos', status: 'paid', access: null, visit_date: null, visit_time: null, paid: 2640 })
    expect(done.order.view.token).toMatch(/^[a-z0-9]{32}$/)
    expect(done.order.view.packages).toHaveLength(1)
    expect(done.order.view.packages[0]).toMatchObject({ qty: 2, prints: 1, used: 0 })
    expect(done.order.tickets).toHaveLength(0)
    expect(done.order.can).toMatchObject({ move: false, refund: true })
    expect(await left(w)).toBe(5)
    // the photo booth finds the order by what its QR code says
    const found = await search(w, { q: `http://test/o/${done.order.view.token}` })
    expect(found.orders.map(o => o.id)).toEqual([done.order.id])
    const empty = await w.api('POST', '/api/staff/sales', { run_id: w.runId, tenders: [cash(100)] })
    expect(empty.data.error.code).toBe('empty')
  })

  it('sells a gift voucher, with or without the people it is for', async () => {
    const bare = await w.api('POST', '/api/staff/voucher-sales', { run_id: w.runId, amount: 4000, tenders: [cash(5000)] })
    expect(bare.status).toBe(200)
    const done = bare.data as SaleDone
    // any amount can be sold in person; a voucher carries no tax
    expect(done.order.view).toMatchObject({ kind: 'voucher', status: 'paid', paid: 4000, buyer: { name: null, email: null } })
    expect(done.order.view.voucher).toMatchObject({ initial: 4000, balance: 4000, status: 'active' })
    expect(done.change).toBe(1000)
    expect(done.order.emails).toHaveLength(0)

    const gift = (await w.api('POST', '/api/staff/voucher-sales', {
      run_id: w.runId, amount: 2500, buyer: { name: 'Example Guest', email: 'guest@example.com' }, recipient_name: 'Example Friend', recipient_email: 'friend@example.com', message: 'Enjoy', tenders: [{ type: 'card_terminal' }],
    })).data as SaleDone
    expect(gift.order.emails.map(m => [m.kind, m.to]).sort()).toEqual([['voucher', 'friend@example.com'], ['voucher_receipt', 'guest@example.com']])
    const found = await search(w, { q: gift.order.view.voucher!.code })
    expect(found.orders.map(o => o.id)).toEqual([gift.order.id])

    const withVoucher = await w.api('POST', '/api/staff/voucher-sales', { run_id: w.runId, amount: 2500, tenders: [{ type: 'voucher', code: done.order.view.voucher!.code }] })
    expect(withVoucher.data.error.code).toBe('voucher_for_voucher')
    expect((await w.api('POST', '/api/staff/voucher-sales', { run_id: w.runId, amount: 60000, tenders: [cash(60000)] })).data.error.code).toBe('amount')
    expect(await orderCount(w)).toBe(2)
  })
})

describe('finding orders', () => {
  beforeEach(() => w.signIn())

  it('finds an order by its number, an email, a name, a ticket code or a scanned link', async () => {
    const a = await sold(w.api, w, { buyer: { name: 'Example Guest', email: 'guest@example.com' } })
    const b = await sold(w.api, w, { date: NEXT, time: '12:00', tickets: adults(w, 1), buyer: { name: 'Another Visitor', email: 'visitor@example.com' } })
    const ids = async (body: Record<string, unknown>) => (await search(w, body)).orders.map(o => o.id)
    const number = a.order.view.number
    const byNumber = await search(w, { q: number })
    expect(byNumber.orders).toHaveLength(1)
    expect(byNumber.orders[0]).toMatchObject({ id: a.order.id, number, exact: true, status: 'paid', kind: 'tickets', channel: 'box_office', buyer_name: 'Example Guest', buyer_email: 'guest@example.com', visit_date: DAY, visit_time: '11:00', total: 4400, refunded: 0, tickets: 2, used: 0, run_id: w.runId, run_short: 'Test · Testville', currency: 'USD' })
    expect(byNumber.more).toBe(false)
    expect(await ids({ q: ' ' + number.replace('-', '').toLowerCase() + ' ' })).toEqual([a.order.id])
    expect(await ids({ q: number.slice(0, 4) })).toContain(a.order.id)
    expect(await ids({ q: 'GUEST@example.com' })).toEqual([a.order.id])
    expect(await ids({ q: 'example guest' })).toEqual([a.order.id])
    expect(await ids({ q: 'guest example' })).toEqual([a.order.id])
    expect(await ids({ q: 'visitor' })).toEqual([b.order.id])
    const code = a.order.tickets[1].code
    expect(await ids({ q: code })).toEqual([a.order.id])
    expect(await ids({ q: code.toLowerCase().replace(/(.{4})/g, '$1 ') })).toEqual([a.order.id])
    expect(await ids({ q: `https://tickets.example.com/t/${code}` })).toEqual([a.order.id])
    expect(await ids({ q: `http://test/o/${b.order.view.token}?from=email` })).toEqual([b.order.id])
    expect(await ids({ q: 'nobody-by-that-name' })).toEqual([])
    expect(await ids({ q: '100%' })).toEqual([])
    // with nothing typed: everything, newest first; the filters narrow it
    expect(await ids({})).toEqual([b.order.id, a.order.id])
    expect(await ids({ date: NEXT })).toEqual([b.order.id])
    expect(await ids({ run_id: w.runId, status: 'paid' })).toHaveLength(2)
    expect(await ids({ status: 'refunded' })).toEqual([])
    expect(await ids({ run_id: 'run_other' })).toEqual([])
    expect(await ids({ q: 'guest', date: NEXT })).toEqual([])
  })

  it('shows one order in full, and answers 404 for one that does not exist', async () => {
    const a = await sold(w.api, w, { buyer: { name: 'Example Guest', email: 'guest@example.com' } })
    const order = await orderOf(w.api, a.order.id)
    expect(order).toMatchObject({ id: a.order.id, sold_by: 'Owner', moved: 0, notes: null, refundable: 4400 })
    expect(order.run).toMatchObject({ id: w.runId, short: 'Test', timezone: 'UTC', today: '2027-03-10' })
    expect(order.view.number).toBe(a.order.view.number)
    // the same tickets as the guest's own view of the order, listed the same way every time (tickets made together share a time)
    const codes = order.tickets.map(t => t.code)
    expect([...codes].sort()).toEqual(order.view.tickets.map(t => t.code).sort())
    expect(codes).toEqual([...codes].sort())
    expect((await orderOf(w.api, a.order.id)).tickets.map(t => t.code)).toEqual(codes)
    expect(order.emails).toHaveLength(1)
    expect((await w.api('GET', '/api/staff/orders/ord_none')).status).toBe(404)
  })

  it('moves a booking to another time, and the places follow it', async () => {
    const a = await sold(w.api, w)
    const r = await w.api('POST', `/api/staff/orders/${a.order.id}/move`, { date: NEXT, time: '14:00' })
    expect(r.status).toBe(200)
    const moved = r.data as StaffOrder
    expect(moved.view).toMatchObject({ visit_date: NEXT, visit_time: '14:00', status: 'paid' })
    expect(moved.moved).toBe(1)
    expect(moved.tickets.every(t => t.visit_date === NEXT && t.visit_time === '14:00')).toBe(true)
    expect(moved.audit.find(x => x.action === 'order.moved')).toMatchObject({ actor: 'Owner', detail: { from: [DAY, '11:00'], to: [NEXT, '14:00'] } })
    expect(await left(w, '11:00', DAY)).toBe(5)
    expect(await left(w, '14:00', NEXT)).toBe(3)

    // a time with too few places left, a day the doors are shut, and a timed booking with no time
    await sold(w.api, w, { date: NEXT, time: '15:00', tickets: adults(w, 4), tenders: [cash(8800)] })
    const full = await w.api('POST', `/api/staff/orders/${a.order.id}/move`, { date: NEXT, time: '15:00' })
    expect(full.status).toBe(409)
    expect(full.data.error.code).toBe('sold_out')
    expect((await w.api('POST', `/api/staff/orders/${a.order.id}/move`, { date: '2027-03-14', time: '14:00' })).data.error.code).toBe('closed')
    expect((await w.api('POST', `/api/staff/orders/${a.order.id}/move`, { date: DAY })).data.error.code).toBe('time_needed')
    expect((await orderOf(w.api, a.order.id)).view).toMatchObject({ visit_date: NEXT, visit_time: '14:00' })
    expect(await left(w, '14:00', NEXT)).toBe(3)
  })

  it('sends the tickets again, to a corrected address when one is given', async () => {
    const a = await sold(w.api, w)
    const none = await w.api('POST', `/api/staff/orders/${a.order.id}/resend`, {})
    expect(none.status).toBe(400)
    expect(none.data.error.code).toBe('no_email')
    const sent = (await w.api('POST', `/api/staff/orders/${a.order.id}/resend`, { email: 'Guest@Example.com' })).data as StaffOrder
    expect(sent.view.buyer.email).toBe('guest@example.com')
    expect(sent.emails.map(m => [m.kind, m.to])).toEqual([['confirmation', 'guest@example.com']])
    expect(sent.audit.find(x => x.action === 'order.resent')).toMatchObject({ actor: 'Owner', detail: { address_corrected: true } })
    const again = (await w.api('POST', `/api/staff/orders/${a.order.id}/resend`, {})).data as StaffOrder
    expect(again.emails).toHaveLength(2)
    expect((await w.api('POST', `/api/staff/orders/${a.order.id}/resend`, { email: 'nope' })).status).toBe(400)
  })

  it('adds notes with who wrote them and when, one under the other', async () => {
    const cashier = await staffMember(w, 'box_office', 'Cashier')
    const a = await sold(w.api, w)
    const one = (await w.api('POST', `/api/staff/orders/${a.order.id}/notes`, { text: '  guest will arrive late  ' })).data as StaffOrder
    expect(one.notes).toBe('[10 Mar 2027, 09:00 · Owner] guest will arrive late')
    w.setNow('2027-03-10T15:30:00Z')
    const two = (await cashier('POST', `/api/staff/orders/${a.order.id}/notes`, { text: 'wheelchair space kept' })).data as StaffOrder
    expect(two.notes).toBe('[10 Mar 2027, 09:00 · Owner] guest will arrive late\n[10 Mar 2027, 15:30 · Cashier] wheelchair space kept')
    expect(two.audit.filter(x => x.action === 'order.note_added').map(x => x.actor)).toEqual(['Owner', 'Cashier'])
    expect((await w.api('POST', `/api/staff/orders/${a.order.id}/notes`, { text: '   ' })).status).toBe(400)
    // a note changes nothing else about the order
    expect(two.view).toMatchObject({ status: 'paid', paid: 4400, refunded: 0 })
  })
})

describe('refunds', () => {
  beforeEach(() => w.signIn())
  const three = (call: Call, w: World) => sold(call, w, { tickets: adults(w, 3), tenders: [cash(7000)], buyer: { email: 'guest@example.com' } })
  const preview = (call: Call, id: string, body: Record<string, unknown>) => call('POST', `/api/staff/orders/${id}/refund-preview`, body)
  const giveBack = (call: Call, id: string, body: Record<string, unknown>) => call('POST', `/api/staff/orders/${id}/refund`, body)

  it('shows exactly what a refund would do without doing it', async () => {
    const a = await three(w.api, w)   // 3 x 20.00 + tax = 66.00
    const [t1] = a.order.tickets
    const plan = (await preview(w.api, a.order.id, { kind: 'tickets', ticket_ids: [t1.id] })).data as RefundPlan
    expect(plan).toEqual({ amount: 2200, to: [{ provider: 'cash', reference: null, amount: 2200 }], tickets: [{ id: t1.id, code: t1.code, label: t1.label, admits: 1 }], places: 1, photos: 0, closes: false, refundable_after: 4400 })
    const all = (await preview(w.api, a.order.id, { kind: 'full' })).data as RefundPlan
    expect(all).toMatchObject({ amount: 6600, places: 3, closes: true, refundable_after: 0 })
    expect(all.tickets).toHaveLength(3)
    const some = (await preview(w.api, a.order.id, { kind: 'amount', amount: 500 })).data as RefundPlan
    expect(some).toMatchObject({ amount: 500, tickets: [], places: 0, closes: false, refundable_after: 6100 })
    // nothing happened: the money, the tickets, the places, the emails and the record of what was done are as they were
    const after = await orderOf(w.api, a.order.id)
    expect(after.view).toMatchObject({ status: 'paid', paid: 6600, refunded: 0 })
    expect(after.tickets.every(t => t.status === 'valid')).toBe(true)
    expect(after.payments).toHaveLength(1)
    expect(after.emails).toHaveLength(1)
    expect(after.audit.map(x => x.action)).toEqual(['order.paid'])
    expect(await left(w)).toBe(2)
  })

  it('refunds chosen tickets, then a set amount, then everything; the places come back', async () => {
    const a = await three(w.api, w)
    const [t1, t2, t3] = a.order.tickets
    expect(await left(w)).toBe(2)
    expect((await giveBack(w.api, a.order.id, { kind: 'tickets', ticket_ids: [t1.id] })).status).toBe(400)   // no reason given
    expect((await giveBack(w.api, a.order.id, { kind: 'tickets', ticket_ids: [t1.id], reason: ' ' })).status).toBe(400)

    const one = (await giveBack(w.api, a.order.id, { kind: 'tickets', ticket_ids: [t1.id], reason: 'one could not come' })).data as RefundDone
    expect(one.plan).toMatchObject({ amount: 2200, places: 1, closes: false })
    expect(one.order.view).toMatchObject({ status: 'paid', refunded: 2200 })
    expect(one.order.refundable).toBe(4400)
    expect(one.order.tickets.map(t => t.status)).toEqual(['void', 'valid', 'valid'])
    expect(one.order.payments[1]).toMatchObject({ kind: 'refund', provider: 'cash', amount: 2200, reason: 'one could not come', by: 'Owner' })
    expect(one.order.audit.find(x => x.action === 'order.refunded')).toMatchObject({ detail: { amount: 2200, tickets: 1, reason: 'one could not come', full: false } })
    expect(one.order.emails.map(m => m.kind)).toContain('refund')
    expect(await left(w)).toBe(3)

    // the same ticket again, and a ticket that is not on this order
    expect((await giveBack(w.api, a.order.id, { kind: 'tickets', ticket_ids: [t1.id], reason: 'again' })).data.error.code).toBe('ticket_used')
    const other = await sold(w.api, w, { time: '12:00' })
    expect((await giveBack(w.api, a.order.id, { kind: 'tickets', ticket_ids: [other.order.tickets[0].id], reason: 'wrong one' })).data.error.code).toBe('unknown_ticket')
    expect((await orderOf(w.api, other.order.id)).tickets.every(t => t.status === 'valid')).toBe(true)

    // money back without cancelling anything, and never more than was paid
    const goodwill = (await giveBack(w.api, a.order.id, { kind: 'amount', amount: 400, reason: 'long wait' })).data as RefundDone
    expect(goodwill.order.view.refunded).toBe(2600)
    expect(goodwill.order.tickets.map(t => t.status)).toEqual(['void', 'valid', 'valid'])
    expect((await giveBack(w.api, a.order.id, { kind: 'amount', amount: 4001, reason: 'too much' })).data.error.code).toBe('amount')
    expect(await left(w)).toBe(3)

    const rest = (await giveBack(w.api, a.order.id, { kind: 'full', reason: 'visit cancelled' })).data as RefundDone
    expect(rest.plan).toMatchObject({ amount: 4000, places: 2, closes: true, refundable_after: 0 })
    expect(rest.plan.tickets.map(t => t.id)).toEqual([t2.id, t3.id])
    expect(rest.order.view).toMatchObject({ status: 'refunded', paid: 6600, refunded: 6600 })
    expect(rest.order.tickets.every(t => t.status === 'void')).toBe(true)
    expect(rest.order.can).toEqual({ resend: false, move: false, refund: false, refund_needs_manager: false })
    expect(await left(w)).toBe(5)
    expect((await giveBack(w.api, a.order.id, { kind: 'full', reason: 'twice' })).data.error.code).toBe('not_paid')
  })

  it('puts money back on the gift voucher first, then the cash', async () => {
    const code = await giftVoucher(w)
    const a = await sold(w.api, w, { tenders: [{ type: 'voucher', code }, cash(1900, 1900)] })
    const plan = (await preview(w.api, a.order.id, { kind: 'full' })).data as RefundPlan
    expect(plan.to).toEqual([{ provider: 'voucher', reference: code, amount: 2500 }, { provider: 'cash', reference: null, amount: 1900 }])
    expect((await balanceOf(w, code)).status).toBe(400)   // still spent: that was only a look
    await giveBack(w.api, a.order.id, { kind: 'full', reason: 'visit cancelled' })
    expect((await balanceOf(w, code)).data.balance).toBe(2500)
  })

  it('gives back for a chosen ticket what was paid for that ticket: its part of a promo code, its fee and its tax, and nothing of an extra', async () => {
    const free = await w.api('POST', `/api/admin/runs/${w.runId}/promos`, { code: 'FREE', label: { en: 'Free', es: 'Gratis' }, kind: 'percent', value: 100, max_uses: null, starts_on: null, ends_on: null, scope: 'run', active: true })
    expect(free.status).toBe(200)
    const photo = [{ id: w.ids.photo, qty: 1 }]
    const both = async (o: StaffOrder) => (await giveBack(w.api, o.id, { kind: 'tickets', ticket_ids: o.tickets.map(t => t.id), reason: 'could not come' })).data as RefundDone

    // the tickets were free, the photo was not (12.00 + 1.20 tax): nothing goes back and the photo can still be taken
    const a = await sold(w.api, w, { addons: photo, promo: 'FREE', tenders: [cash(1320)] })
    const nothing = await both(a.order)
    expect(nothing.plan).toMatchObject({ amount: 0, places: 2, photos: 0, closes: false, refundable_after: 1320 })
    expect(nothing.order.view).toMatchObject({ status: 'paid', refunded: 0, packages: [{ qty: 1, used: 0 }] })

    // ten per cent off 40.00, with 3.60 tax: 39.60. The photo's 13.20 stays
    const b = await sold(w.api, w, { addons: photo, promo: 'TEST10', time: '12:00', tenders: [cash(5280)] })
    expect((await both(b.order)).plan).toMatchObject({ amount: 3960, closes: false, refundable_after: 1320 })

    // bought online the booking fee goes back with its ticket: an adult is (20.00 + 2.00) + 10%, a child (10.00 + 2.00) + 10%
    const made = (await w.api('POST', '/api/orders', { run: w.slug, access: 'timed', date: DAY, time: '13:00', tickets: [{ id: w.ids.adult, qty: 1 }, { id: w.ids.child, qty: 1 }], addons: photo, buyer: { name: 'Example Guest', email: 'guest@example.com' }, locale: 'en' }, { cookie: '' })).data
    const paid = (await w.api('POST', `/api/orders/${made.token}/pay`, { outcome: 'approve' }, { cookie: '' })).data
    expect(paid.paid).toBe(5060)
    const c = await orderOf(w.api, (await search(w, { q: paid.number })).orders[0].id)
    const [adult, child] = ['Adult', 'Child'].map(name => c.tickets.find(t => t.label.en === name)!)
    expect((await giveBack(w.api, c.id, { kind: 'tickets', ticket_ids: [child.id], reason: 'could not come' })).data.plan).toMatchObject({ amount: 1320, refundable_after: 3740 })
    expect((await giveBack(w.api, c.id, { kind: 'tickets', ticket_ids: [adult.id], reason: 'could not come' })).data.plan).toMatchObject({ amount: 2420, closes: false, refundable_after: 1320 })
    // the whole order gives back the photo too
    expect((await giveBack(w.api, c.id, { kind: 'full', reason: 'could not come' })).data.plan).toMatchObject({ amount: 1320, photos: 1, closes: true, refundable_after: 0 })
  })

  it('closes the order with its last ticket, however the total divides', async () => {
    await w.api('POST', `/api/admin/runs/${w.runId}/promos`, { code: 'ONEOFF', label: { en: 'One off', es: 'Uno menos' }, kind: 'amount', value: 100, max_uses: null, starts_on: null, ends_on: null, scope: 'run', active: true })
    // three adults, 1.00 off: 59.00 + 5.90 tax = 64.90, which does not divide by three
    const a = await sold(w.api, w, { tickets: adults(w, 3), promo: 'ONEOFF', tenders: [cash(6490)] })
    const back: RefundDone[] = []
    for (const t of a.order.tickets) back.push((await giveBack(w.api, a.order.id, { kind: 'tickets', ticket_ids: [t.id], reason: 'could not come' })).data)
    expect(back.map(b => b.plan.amount)).toEqual([2163, 2163, 2164])
    expect(back[2].plan).toMatchObject({ closes: true, refundable_after: 0 })
    expect(back[2].order.view).toMatchObject({ status: 'refunded', paid: 6490, refunded: 6490 })
  })

  /** a voucher as it stands, with what its own history adds up to */
  const voucherNow = (w: World, code: string) => w.db.one<{ status: string; balance: number; history: number }>(sql`
    select v.status, v.balance, (select sum(case x.kind when 'spend' then -x.amount else x.amount end) from voucher_tx x where x.voucher_id = v.id)::int as history from vouchers v where v.code = ${code}`)
  const sellVoucher = async (w: World) => (await w.api('POST', '/api/staff/voucher-sales', { run_id: w.runId, amount: 5000, tenders: [cash(5000)] })).data as SaleDone

  it('takes what goes back on a gift voucher order off the voucher, and never gives back more than is still on it', async () => {
    const a = await sellVoucher(w), code = a.order.view.voucher!.code
    const some = await giveBack(w.api, a.order.id, { kind: 'amount', amount: 1000, reason: 'a small apology' })
    expect(some.data.plan).toMatchObject({ amount: 1000, closes: false, refundable_after: 4000 })
    expect(await voucherNow(w, code)).toEqual({ status: 'active', balance: 4000, history: 4000 })

    // 22.00 of it buys a ticket: 18.00 can still go back, and no more
    await sold(w.api, w, { tickets: adults(w, 1), tenders: [{ type: 'voucher', code }] })
    expect((await orderOf(w.api, a.order.id)).refundable).toBe(1800)
    for (const ask of [{ kind: 'amount', amount: 1801 }, { kind: 'amount', amount: 4000 }, { kind: 'full' }]) {
      const no = await giveBack(w.api, a.order.id, { ...ask, reason: 'wants the money back' })
      expect([no.status, no.data.error?.code], JSON.stringify(ask)).toEqual([409, 'voucher_spent'])
    }
    const rest = await giveBack(w.api, a.order.id, { kind: 'amount', amount: 1800, reason: 'wants the money back' })
    expect(rest.data.plan).toMatchObject({ amount: 1800, closes: false, refundable_after: 0 })
    expect(rest.data.order).toMatchObject({ refundable: 0, can: { refund: false }, view: { status: 'paid', refunded: 2800 } })
    expect(await voucherNow(w, code)).toEqual({ status: 'active', balance: 0, history: 0 })
  })

  it('leaves a gift voucher that was switched off by hand switched off when part of its price goes back', async () => {
    const a = await sellVoucher(w), code = a.order.view.voucher!.code
    const { id } = (await w.db.one<{ id: string }>(sql`select id from vouchers where code = ${code}`))!
    expect((await w.api('POST', `/api/admin/ops/vouchers/${id}/status`, { status: 'void', reason: 'reported lost' })).status).toBe(200)
    expect((await giveBack(w.api, a.order.id, { kind: 'amount', amount: 1000, reason: 'a small apology' })).status).toBe(200)
    expect(await voucherNow(w, code)).toEqual({ status: 'void', balance: 4000, history: 4000 })
  })

  it('switches a gift voucher off when its whole price goes back, at the box office and in the back office alike', async () => {
    const ways: [string, Record<string, unknown>][] = [['staff', { kind: 'amount', amount: 5000 }], ['staff', { kind: 'full' }], ['admin', { mode: 'amount', amount: 5000 }], ['admin', { mode: 'full' }]]
    for (const [where, ask] of ways) {
      const a = await sellVoucher(w), code = a.order.view.voucher!.code
      const done = await w.api('POST', `/api/${where}/orders/${a.order.id}/refund`, { ...ask, reason: 'changed their mind' })
      expect(done.status, `${where} ${JSON.stringify(ask)}`).toBe(200)
      expect((await orderOf(w.api, a.order.id)).view).toMatchObject({ status: 'refunded', refunded: 5000 })
      expect(await voucherNow(w, code)).toEqual({ status: 'void', balance: 0, history: 0 })
      expect((await sale(w.api, w, { tenders: [{ type: 'voucher', code }] })).data.error?.code).toBe('voucher_unknown')
    }
  })

  it('gives the money back once when the same refund is sent twice', async () => {
    const a = await three(w.api, w)
    const some = { kind: 'amount', amount: 1000, reason: 'the guide was not working', key: 'refund-key-0001' }
    const [first, again] = await Promise.all([giveBack(w.api, a.order.id, some), giveBack(w.api, a.order.id, some)])
    expect([first.status, again.status]).toEqual([200, 200])
    expect(again.data.plan).toEqual(first.data.plan)
    expect(again.data.order.view.refunded).toBe(1000)
    // a refund of tickets answers the same again too, not that they were cancelled already
    const one = { kind: 'tickets', ticket_ids: [a.order.tickets[0].id], reason: 'one could not come', key: 'refund-key-0002' }
    const cancelled = await giveBack(w.api, a.order.id, one)
    expect(cancelled.data.plan).toMatchObject({ amount: 2200, tickets: [{ id: a.order.tickets[0].id }], places: 1 })
    expect((await giveBack(w.api, a.order.id, one)).data.plan).toEqual(cancelled.data.plan)
    // a key is good for one refund: another one with it is not taken for the first
    const other = await giveBack(w.api, a.order.id, { ...some, amount: 1500 })
    expect([other.status, other.data.error?.code]).toEqual([409, 'refund_made'])
    // the same amount again on purpose has a key of its own, and a key belongs to one order
    expect((await giveBack(w.api, a.order.id, { ...some, key: 'refund-key-0003' })).data.order.view.refunded).toBe(4200)
    const b = await sold(w.api, w, { time: '12:00' })
    expect((await giveBack(w.api, b.order.id, some)).data.order.view.refunded).toBe(1000)
    // a refund that did not go through leaves its key free
    expect((await giveBack(w.api, b.order.id, { ...some, amount: 9999, key: 'refund-key-0004' })).data.error?.code).toBe('amount')
    expect((await giveBack(w.api, b.order.id, { ...some, key: 'refund-key-0004' })).data.order.view.refunded).toBe(2000)
  })

  describe('of a booking whose tickets are for different times', () => {
    const TODAY = '2027-03-10'
    /** two people at 11:00: one is let in, staff move the other to 14:00 (where three more are booked), and the scan turns out to be a mistake */
    async function split(w: World): Promise<string> {
      w.setNow(`${TODAY}T10:50:00Z`)
      const a = await sold(w.api, w, { date: TODAY })
      await sold(w.api, w, { date: TODAY, time: '14:00', tickets: adults(w, 3), tenders: [cash(7000)] })
      const [t] = a.order.tickets
      expect((await w.api('POST', '/api/door/scan', { code: t.code, run_id: w.runId })).data.result).toBe('ok')
      expect((await w.api('POST', `/api/staff/orders/${a.order.id}/move`, { date: TODAY, time: '14:00' })).status).toBe(200)
      await w.db.run(sql`update tickets set status = 'valid', used_at = null, used_by = null where id = ${t.id}`)
      return a.order.id
    }
    const free = async (w: World) => Promise.all(['11:00', '14:00', '16:00'].map(time => left(w, time, TODAY)))

    it('puts each place back on sale at the time its ticket was for', async () => {
      const id = await split(w)
      expect(await free(w)).toEqual([4, 1, 5])
      expect((await giveBack(w.api, id, { kind: 'full', reason: 'they left' })).status).toBe(200)
      expect(await free(w)).toEqual([5, 2, 5])
    })

    it('moves every ticket that is left, each from where it was', async () => {
      const id = await split(w)
      const moved = await w.api('POST', `/api/staff/orders/${id}/move`, { date: TODAY, time: '16:00' })
      expect(moved.data.tickets.map((t: any) => t.visit_time)).toEqual(['16:00', '16:00'])
      expect(await free(w)).toEqual([5, 2, 3])
    })

    it('brings the booking together at its own time, or at the time of the one left behind, taking places only for whoever moves', async () => {
      const id = await split(w)
      const move = async (time: string) => { const r = await w.api('POST', `/api/staff/orders/${id}/move`, { date: TODAY, time }); expect(r.status, JSON.stringify(r.data)).toBe(200); return r.data.tickets.map((t: any) => t.visit_time) }
      // one place is free at 14:00, and one is all it takes: the other ticket is there already
      expect(await move('14:00')).toEqual(['14:00', '14:00'])
      expect(await free(w)).toEqual([5, 0, 5])
      // where nobody has to move, nothing changes
      const before = (await orderOf(w.api, id)).moved
      expect(await move('14:00')).toEqual(['14:00', '14:00'])
      expect((await orderOf(w.api, id)).moved).toBe(before)
      expect(await free(w)).toEqual([5, 0, 5])
    })
  })

  it('refuses refunds at the box office unless the company allows them', async () => {
    const cashier = await staffMember(w, 'box_office', 'Cashier')
    const manager = await staffMember(w, 'manager', 'Manager')
    const a = await three(cashier, w)
    expect(a.order.can).toMatchObject({ refund: false, refund_needs_manager: true })
    const look = await preview(cashier, a.order.id, { kind: 'full' })
    expect(look.status).toBe(403)
    const tried = await giveBack(cashier, a.order.id, { kind: 'full', reason: 'visit cancelled' })
    expect(tried.status).toBe(403)
    expect((await orderOf(cashier, a.order.id)).view).toMatchObject({ status: 'paid', refunded: 0 })
    expect(await left(w)).toBe(2)
    // a manager always may
    expect((await preview(manager, a.order.id, { kind: 'full' })).status).toBe(200)
    expect((await orderOf(manager, a.order.id)).can).toMatchObject({ refund: true, refund_needs_manager: false })

    await w.db.run(sql`update orgs set settings = settings || '{"box_office_refunds": true}'::jsonb where id = ${w.orgId}`)
    expect((await orderOf(cashier, a.order.id)).can).toMatchObject({ refund: true, refund_needs_manager: false })
    const done = await giveBack(cashier, a.order.id, { kind: 'full', reason: 'visit cancelled' })
    expect(done.status).toBe(200)
    expect((done.data as RefundDone).order.view).toMatchObject({ status: 'refunded', refunded: 6600 })
    expect((done.data as RefundDone).order.payments[1]).toMatchObject({ kind: 'refund', by: 'Cashier' })
    expect(await left(w)).toBe(5)

    await w.db.run(sql`update orgs set settings = settings || '{"box_office_refunds": false}'::jsonb where id = ${w.orgId}`)
    const b = await three(cashier, w)
    expect((await giveBack(cashier, b.order.id, { kind: 'full', reason: 'visit cancelled' })).status).toBe(403)
  })
})

describe("the day's totals", () => {
  const today = () => new Date().toISOString().slice(0, 10)
  const totals = async (w: World, date?: string): Promise<DayTotals> => (await w.api('GET', `/api/staff/runs/${w.runId}/totals${date ? `?date=${date}` : ''}`)).data
  const tender = (t: DayTotals, provider: string) => t.tenders.find(x => x.provider === provider)!

  it('add up: money by way of paying, refunds, the net, orders, tickets and where they were sold', async () => {
    // payments are stamped by the database's own clock, so this one test runs on the real date
    const day = today()
    w.setNow(new Date().toISOString())
    await w.signIn()
    const a = await sold(w.api, w)                                                                                  // 44.00 cash
    await sold(w.api, w, { time: '11:30', tickets: [{ id: w.ids.child, qty: 1 }], tenders: [{ type: 'card_terminal', reference: 'AUTH 1234' }] })   // 11.00 card
    const code = await giftVoucher(w)                                                                               // 25.00 cash, a voucher sold
    await sold(w.api, w, { time: '12:00', tickets: adults(w, 1), addons: [{ id: w.ids.guide, qty: 1 }], tenders: [{ type: 'voucher', code }, cash(250, 250)] })   // 27.50: 25.00 voucher + 2.50 cash
    await sold(w.api, w, { time: '12:30', tickets: adults(w, 1), tenders: [{ type: 'comp', reason: 'press visit' }] })                           // 22.00 free of charge
    const online = await w.api('POST', '/api/orders', { run: w.slug, access: 'timed', date: DAY, time: '13:00', tickets: adults(w, 1), addons: [], buyer: { name: 'Example Guest', email: 'guest@example.com' }, locale: 'en' }, { cookie: '' })
    expect((await w.api('POST', `/api/orders/${online.data.token}/pay`, { outcome: 'approve' }, { cookie: '' })).status).toBe(200)   // 24.20 practice card: the store adds its 2.00 fee
    await w.api('POST', `/api/staff/orders/${a.order.id}/refund`, { kind: 'tickets', ticket_ids: [a.order.tickets[0].id], reason: 'one could not come' })   // 22.00 back in cash
    await w.api('POST', '/api/orders', { run: w.slug, access: 'timed', date: DAY, time: '14:00', tickets: adults(w, 1), addons: [], buyer: { name: 'Example Guest', email: 'guest@example.com' }, locale: 'en' }, { cookie: '' })   // started, never paid: counts for nothing
    if (today() !== day) return   // the clock passed midnight while this ran: there is no one day to add up

    const t = await totals(w)
    expect(t).toMatchObject({ run_id: w.runId, date: day, timezone: 'UTC', currency: 'USD', from: `${day}T00:00:00.000Z` })
    expect(t.tenders.map(x => x.provider)).toEqual(['cash', 'card_terminal', 'practice', 'voucher', 'comp', 'invoice'])
    expect(tender(t, 'cash')).toEqual({ provider: 'cash', in: 7150, in_count: 3, refunds: 2200, refund_count: 1, net: 4950 })
    expect(tender(t, 'card_terminal')).toMatchObject({ in: 1100, in_count: 1, refunds: 0, net: 1100 })
    expect(tender(t, 'practice')).toMatchObject({ in: 2420, in_count: 1, net: 2420 })
    expect(tender(t, 'voucher')).toMatchObject({ in: 2500, in_count: 1, net: 2500 })
    expect(tender(t, 'comp')).toEqual({ provider: 'comp', in: 0, in_count: 1, refunds: 0, refund_count: 0, net: 0, worth: 2200 })   // counted, and no money
    expect(tender(t, 'invoice')).toMatchObject({ in: 0, in_count: 0, refunds: 0, refund_count: 0, net: 0 })
    expect(t).toMatchObject({ in: 13170, refunds: 2200, net: 10970 })
    expect(t.money).toEqual({ in: 10670, refunds: 2200, net: 8470 })
    // every line adds up to the totals
    expect(t.tenders.reduce((n, x) => n + x.in, 0)).toBe(t.in)
    expect(t.tenders.reduce((n, x) => n + x.refunds, 0)).toBe(t.refunds)
    expect(t.in - t.refunds).toBe(t.net)
    expect(t).toMatchObject({ orders: 6, tickets: 6, people: 5 })
    expect(t.ticket_types).toEqual([{ name: { en: 'Adult', es: 'Adult (es)' }, sold: 5, cancelled: 1 }, { name: { en: 'Child', es: 'Child (es)' }, sold: 1, cancelled: 0 }])
    expect(t.channels).toEqual([{ channel: 'box_office', orders: 5, tickets: 5, value: 10750 }, { channel: 'online', orders: 1, tickets: 1, value: 2420 }])
    expect(t.channels.reduce((n, x) => n + x.value, 0)).toBe(t.in)
    expect(t.addons).toEqual([{ name: { en: 'Audio guide', es: 'Audio guide (es)' }, qty: 1, value: 500 }])
    expect(t.vouchers_sold).toEqual({ count: 1, value: 2500 })

    // another day has nothing, and so has another exhibition's day
    const before = await totals(w, new Date(Date.now() - 86_400_000).toISOString().slice(0, 10))
    expect(before).toMatchObject({ in: 0, refunds: 0, net: 0, orders: 0, tickets: 0, people: 0, ticket_types: [], channels: [], addons: [], vouchers_sold: { count: 0, value: 0 } })
    expect(before.tenders.every(x => x.in === 0 && x.refunds === 0)).toBe(true)
    expect((await w.api('GET', `/api/staff/runs/${w.runId}/totals?date=tomorrow`)).status).toBe(400)
    expect((await w.api('GET', '/api/staff/runs/run_none/totals')).status).toBe(404)
  })

  it("uses the venue's own day, not the day in UTC", async () => {
    await w.signIn()
    await w.db.run(sql`update venues set timezone = 'America/Chicago'`)
    const t = await totals(w, '2027-03-10')   // Chicago is six hours behind UTC in early March
    expect(t).toMatchObject({ timezone: 'America/Chicago', from: '2027-03-10T06:00:00.000Z', to: '2027-03-11T06:00:00.000Z' })
    const spring = await totals(w, '2027-03-14')   // the clocks go forward that night: the day is 23 hours long
    expect(spring).toMatchObject({ from: '2027-03-14T06:00:00.000Z', to: '2027-03-15T05:00:00.000Z' })
    // with no date asked for it is today at the venue: 09:00 in UTC is still the 10th at 03:00 in Chicago, and 02:00 UTC is still the 9th
    expect((await totals(w)).date).toBe('2027-03-10')
    w.setNow('2027-03-10T02:00:00Z')
    expect((await totals(w)).date).toBe('2027-03-09')
  })
})
