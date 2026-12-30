import { beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../server/app'
import { loadConfig } from '../server/config'
import { openDb, sql } from '../server/db/index'
import type { SeedExhibition } from '../server/db/seed/content/types'
import { seedOne } from '../server/db/seed/index'
import { seedExampleSales } from '../server/db/seed/sales'
import { createStaff } from '../server/domain/auth'
import { scanTicket } from '../server/domain/door'
import { refundOrder, type Acting } from '../server/domain/orders'
import { parseCsv, separatorOf } from '../server/domain/partners'
import { csvCell, toCsv } from '../server/domain/reports'
import { buyer, FIXTURE, makeWorld, OWNER, type World } from './helpers'

// The back office's reports, gift vouchers, group bookings, partner sellers and the example sales.
// The world starts on Wednesday 10 March 2027 at 09:00 in a venue on UTC that charges in USD:
// 10% tax added on top, a 200 booking fee per ticket online, 5 places per entry time, 8 day tickets a day.

let w: World
beforeEach(async () => { w = await makeWorld(); await w.signIn() })

const NOW = '2027-03-10T09:00:00Z'
const MARCH = 'from=2027-03-01&to=2027-03-31'
const acting = (iso: string): Acting => ({ now: new Date(iso), actor: 'test', staffId: null, deviceId: null, baseUrl: 'http://test', practice: true, holdMinutes: 10 })
const order = (w: World, extra: Record<string, unknown> = {}) => ({ run: w.slug, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty: 1 }], addons: [], buyer, locale: 'en', ...extra })

/** buys through the store, the way a guest does; answers the paid order */
async function buy(w: World, input: Record<string, unknown>, vouchers?: string[]): Promise<any> {
  const made = await w.api('POST', '/api/orders', input)
  expect(made.status, JSON.stringify(made.data)).toBe(200)
  const paid = await w.api('POST', `/api/orders/${made.data.token}/pay`, { outcome: 'approve', vouchers })
  expect(paid.status, JSON.stringify(paid.data)).toBe(200)
  return paid.data
}
const idOf = async (w: World, token: string): Promise<string> => (await w.db.one<{ id: string }>(sql`select id from orders where token = ${token}`))!.id
/** refunds an order in full at a moment. The order code stamps payments with the database's own clock, so the test moves the refund to that moment. */
async function refund(w: World, token: string, iso: string): Promise<void> {
  const id = await idOf(w, token)
  await refundOrder(w.db, id, { reason: 'changed their mind' }, acting(iso))
  await w.db.run(sql`update payments set created_at = ${new Date(iso)} where order_id = ${id} and kind = 'refund'`)
}
/** what the helpers below need of a world: enough to also fit a site made another way */
type Site = Pick<World, 'db' | 'api' | 'orgId'>
const report = async (w: Site, name: string, query = MARCH): Promise<any> => {
  const r = await w.api('GET', `/api/admin/ops/reports/${name}?${query}`)
  expect(r.status, JSON.stringify(r.data)).toBe(200)
  return r.data
}
/** a CSV download: its headers and its text, byte-order mark included */
async function download(w: World, path: string): Promise<{ type: string; file: string; text: string; rows: string[][] }> {
  const r = await w.api('GET', path)
  expect(r.status).toBe(200)
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(r.data)
  return { type: r.headers.get('content-type') ?? '', file: r.headers.get('content-disposition') ?? '', text, rows: parseCsv(text, ',') }
}
/** another exhibition somewhere else, so there are two currencies and two time zones */
async function addRun(w: World, slug: string, venue: Partial<SeedExhibition['venue']>, run: Partial<SeedExhibition['run']> = {}): Promise<{ id: string; slug: string; adult: string }> {
  const id = await seedOne(w.db, w.orgId, { ...FIXTURE, slug, name: `${slug} show`, promos: [], venue: { ...FIXTURE.venue, ...venue }, run: { ...FIXTURE.run, ...run } }, 1, new Date(NOW))
  const row = (await w.db.one<{ slug: string }>(sql`select slug from runs where id = ${id}`))!
  const detail = (await w.api('GET', `/api/runs/${row.slug}`)).data
  return { id, slug: row.slug, adult: detail.tickets.find((t: any) => t.code === 'adult').id }
}
const slot = (w: World, kind: string, date: string, time: string, runId = w.runId) =>
  w.db.one<{ sold: number; held: number }>(sql`select sold, held from slots where run_id = ${runId} and kind = ${kind} and date = ${date} and time = ${time}`)
/** what the audit log holds about one kind of thing, in alphabetical order (two entries can share a tick of the database's clock, so not in the order they were written) */
const logged = async (w: Site, entity: string): Promise<string[]> =>
  (await w.db.query<{ action: string }>(sql`select action from audit_log where org_id = ${w.orgId} and entity = ${entity} order by action`)).map(a => a.action)
const count = async (w: Site, table: 'orders' | 'tickets' | 'payments' | 'vouchers' | 'partner_imports' | 'emails'): Promise<number> =>
  (await w.db.one<{ n: number }>(sql`select count(*)::int as n from ${sql.raw(table)}`))!.n

describe('reports', () => {
  it('add up against the orders made, with a refund, a promo code and a gift voucher payment', async () => {
    // tickets 5000 + photo 1200; fee 3 x 200; tax 10% of 6800 = 680 → 7480
    const a = await buy(w, order(w, { tickets: [{ id: w.ids.adult, qty: 2 }, { id: w.ids.child, qty: 1 }], addons: [{ id: w.ids.photo, qty: 1 }] }))
    // 10% off the tickets = 400; tax 520 → 5720
    const b = await buy(w, order(w, { time: '11:30', tickets: [{ id: w.ids.adult, qty: 2 }], addons: [{ id: w.ids.photo, qty: 1 }], promo: 'TEST10' }))
    // a gift voucher for 50.00, then a day ticket paid for with it: 3000 + fee 200 + tax 320 = 3520
    const gift = await w.api('POST', '/api/voucher-orders', { run: w.slug, amount: 5000, buyer, locale: 'en', recipient_name: 'Example Guest 2', recipient_email: 'guest2@example.com' })
    await w.api('POST', `/api/orders/${gift.data.token}/pay`, { outcome: 'approve' })
    const code = (await w.db.one<{ code: string }>(sql`select code from vouchers where org_id = ${w.orgId}`))!.code
    const d = await buy(w, order(w, { access: 'day', time: undefined, tickets: [{ id: w.ids.day, qty: 1 }] }), [code])
    // one adult for the next day, 2420, given back in full
    const e = await buy(w, order(w, { date: '2027-03-12', time: '10:00' }))
    await refund(w, e.token, NOW)
    await w.db.run(sql`update voucher_tx set created_at = ${new Date(NOW)}`)

    const sold = [a, b, d, e]
    const sum = (key: 'subtotal' | 'discount' | 'fees' | 'tax' | 'total') => sold.reduce((n, o) => n + o.pricing[key], 0)
    expect([sum('subtotal'), sum('discount'), sum('fees'), sum('tax'), sum('total')]).toEqual([16400, 400, 1400, 1740, 19140])

    const sales = await report(w, 'sales', `run=${w.runId}&${MARCH}`)
    expect(sales.groups).toHaveLength(1)
    expect(sales.groups[0]).toMatchObject({ currency: 'USD', country: 'US' })
    expect(sales.groups[0].total).toEqual({ orders: 4, tickets: 7, gross: sum('subtotal'), discounts: sum('discount'), fees: sum('fees'), tax: sum('tax'), tax_added: sum('tax'), refunds: 2420, net: sum('total') - 2420 })
    expect(sales.groups[0].rows).toHaveLength(31)
    expect(sales.groups[0].rows.find((r: any) => r.date === '2027-03-10')).toEqual({ date: '2027-03-10', ...sales.groups[0].total })
    expect(sales.groups[0].rows.filter((r: any) => r.orders || r.refunds)).toHaveLength(1)
    // net is what guests paid less what went back
    const t = sales.groups[0].total
    expect(t.net).toBe(t.gross - t.discounts + t.fees + t.tax_added - t.refunds)

    const channels = (await report(w, 'channels')).groups[0]
    expect(channels.rows.map((r: any) => r.channel)).toEqual(['online', 'box_office', 'kiosk', 'group'])
    expect(channels.rows[0]).toEqual({ channel: 'online', orders: 4, tickets: 7, taken: 19140, refunds: 2420, net: 16720 })
    expect(channels.rows.slice(1).every((r: any) => r.orders === 0 && r.taken === 0)).toBe(true)
    expect(channels.total).toEqual({ orders: 4, tickets: 7, taken: 19140, refunds: 2420, net: 16720 })

    // ways of paying: the gift voucher sale is money in; what the voucher paid for is not new money
    const pay = (await report(w, 'payments')).groups[0]
    const by = (provider: string) => pay.rows.find((r: any) => r.provider === provider)
    expect(by('practice')).toEqual({ provider: 'practice', payments: 4, taken: 7480 + 5720 + 5000 + 2420, refunds: 2420, net: 18200 })
    expect(by('voucher')).toEqual({ provider: 'voucher', payments: 1, taken: 3520, refunds: 0, net: 3520 })
    expect(by('cash')).toEqual({ provider: 'cash', payments: 0, taken: 0, refunds: 0, net: 0 })
    expect(pay.total).toEqual({ payments: 5, taken: 24140, refunds: 2420, net: 21720, money_in: 18200 })

    const promos = (await report(w, 'promos')).groups[0]
    expect(promos.rows).toEqual([{ code: 'TEST10', label: { en: 'Ten off', es: 'Ten off (es)' }, uses: 1, discount: 400, sales: 5720 }])

    const tickets = (await report(w, 'tickets')).groups[0]
    expect(tickets.rows.map((r: any) => [r.code, r.qty, r.people, r.cancelled, r.amount])).toEqual([['adult', 5, 5, 1, 10000], ['day', 1, 1, 0, 3000], ['child', 1, 1, 0, 1000]])
    expect(tickets.total).toEqual({ qty: 7, people: 7, cancelled: 1, amount: 14000 })
    const addons = (await report(w, 'addons')).groups[0]
    expect(addons.rows.map((r: any) => [r.code, r.qty, r.amount])).toEqual([['photo-1', 2, 2400]])
    expect(tickets.total.amount + addons.total.amount).toBe(sum('subtotal'))

    const vouchers = await report(w, 'vouchers')
    expect(vouchers.rows).toEqual([{ currency: 'USD', country: 'US', sold_count: 1, sold: 5000, given_count: 0, given: 0, spent: 3520, refunded: 0, given_back: 0, adjusted: 0, outstanding_count: 1, outstanding: 1480 }])

    // the same numbers as a file: plain decimals, a currency column, dates as YYYY-MM-DD
    const file = await download(w, `/api/admin/ops/reports/sales.csv?run=${w.runId}&${MARCH}`)
    expect(file.type).toBe('text/csv; charset=utf-8')
    expect(file.file).toBe('attachment; filename="sales_test-show-testville_2027-03-01_2027-03-31.csv"')
    expect(file.rows[0]).toEqual(['date', 'currency', 'orders', 'tickets', 'gross', 'discounts', 'fees', 'tax', 'refunds', 'net'])
    expect(file.rows).toHaveLength(32)
    expect(file.text).toContain('\r\n2027-03-10,USD,4,7,164.00,4.00,14.00,17.40,24.20,167.20\r\n')
    expect(file.text).toContain('\r\n2027-03-09,USD,0,0,0.00,0.00,0.00,0.00,0.00,0.00\r\n')
  })

  it('count tickets given free of charge as tickets and people, never as money', async () => {
    // at the box office there is no booking fee, and 10% tax on top: two adults are 4400
    const sell = async (body: Record<string, unknown>): Promise<string> => {
      const r = await w.api('POST', '/api/staff/sales', { run_id: w.runId, access: 'timed', date: '2027-03-11', time: '11:00', ...body })
      expect(r.status, JSON.stringify(r.data)).toBe(200)
      return r.data.order.view.token
    }
    const free = { tenders: [{ type: 'comp', reason: 'press night' }] }
    await sell({ tickets: [{ id: w.ids.adult, qty: 1 }], tenders: [{ type: 'cash', tendered: 5000 }] })
    await sell({ tickets: [{ id: w.ids.adult, qty: 2 }], addons: [{ id: w.ids.photo, qty: 1 }], promo: 'TEST10', ...free })
    const back = await sell({ time: '12:00', tickets: [{ id: w.ids.adult, qty: 2 }], ...free })
    await refund(w, back, NOW)                                   // a free order that is cancelled gives no money back either

    const sales = (await report(w, 'sales')).groups[0].total
    expect(sales).toEqual({ orders: 3, tickets: 5, gross: 2000, discounts: 0, fees: 0, tax: 200, tax_added: 200, refunds: 0, net: 2200 })
    const channels = (await report(w, 'channels')).groups[0]
    expect(channels.rows.find((r: any) => r.channel === 'box_office')).toEqual({ channel: 'box_office', orders: 3, tickets: 5, taken: 2200, refunds: 0, net: 2200 })
    // the ways of paying have a line for the free ones: how many, and what they would have cost. It is in no sum, and neither is what was cancelled of it
    const pay = (await report(w, 'payments')).groups[0]
    expect(pay.rows.find((r: any) => r.provider === 'comp')).toEqual({ provider: 'comp', payments: 2, taken: 0, refunds: 0, net: 0, worth: 9680 })
    expect(pay.total).toEqual({ payments: 1, taken: 2200, refunds: 0, net: 2200, money_in: 2200 })
    const file = await download(w, `/api/admin/ops/reports/payments.csv?${MARCH}`)
    expect(file.rows[0]).toEqual(['paid by', 'currency', 'payments', 'taken', 'refunds', 'net', 'would have cost'])
    expect(file.rows.filter(r => ['cash', 'free of charge'].includes(r[0]))).toEqual([['cash', 'USD', '1', '22.00', '0.00', '22.00', ''], ['free of charge', 'USD', '2', '0.00', '0.00', '0.00', '96.80']])
    const tickets = (await report(w, 'tickets')).groups[0].total, addons = (await report(w, 'addons')).groups[0].total
    expect(tickets).toEqual({ qty: 5, people: 5, cancelled: 2, amount: 2000 })
    expect(addons).toMatchObject({ qty: 1, amount: 0 })
    expect((await report(w, 'promos')).groups[0].total).toEqual({ uses: 1, discount: 0, sales: 0 })
    // the people are expected at the door like anybody else
    expect((await report(w, 'attendance')).total).toMatchObject({ booked: 3 })
  })

  it('never add different currencies together', async () => {
    const euro = await addRun(w, 'euro', { city: 'Euroville', country: 'ES', currency: 'EUR' })
    await buy(w, order(w, { tickets: [{ id: w.ids.adult, qty: 2 }] }))                 // 4000 + 400 + 440 = 4840 USD
    await buy(w, order(w, { run: euro.slug, tickets: [{ id: euro.adult, qty: 1 }] }))  // 2000 + 200 + 220 = 2420 EUR

    const sales = await report(w, 'sales')
    expect(sales.groups.map((g: any) => [g.currency, g.country, g.total.orders, g.total.gross, g.total.net])).toEqual(expect.arrayContaining([['USD', 'US', 1, 4000, 4840], ['EUR', 'ES', 1, 2000, 2420]]))
    expect(sales.groups).toHaveLength(2)
    for (const name of ['channels', 'payments', 'tickets']) {
      const groups = (await report(w, name)).groups
      expect(groups.map((g: any) => g.currency).sort(), name).toEqual(['EUR', 'USD'])
      // no group holds the two added together, whatever the report calls its total
      for (const g of groups) expect(Object.values(g.total), name).not.toContain(4840 + 2420)
    }
    expect((await report(w, 'payments')).groups.find((g: any) => g.currency === 'EUR').total).toMatchObject({ payments: 1, taken: 2420, money_in: 2420 })

    // with one run chosen there is only that run's money
    const one = await report(w, 'sales', `run=${euro.id}&${MARCH}`)
    expect(one.groups.map((g: any) => [g.currency, g.total.net])).toEqual([['EUR', 2420]])

    // the file has a currency on every line, and no line for the two together
    const file = await download(w, `/api/admin/ops/reports/channels.csv?${MARCH}`)
    const lines = file.rows.slice(1).filter(r => r[0] === 'online')
    expect(lines.map(r => [r[1], r[4]]).sort()).toEqual([['EUR', '24.20'], ['USD', '48.40']])
    expect(file.rows.slice(1).every(r => r[1] === 'EUR' || r[1] === 'USD')).toBe(true)
  })

  it('put an order on the venue\'s own day, whatever the server\'s clock says', async () => {
    const sydney = await addRun(w, 'sydney', { city: 'Sydney', country: 'AU', currency: 'AUD', timezone: 'Australia/Sydney' })
    const inSydney = { run: sydney.slug, date: '2027-03-12', tickets: [{ id: sydney.adult, qty: 1 }] }
    w.setNow('2027-03-10T12:30:00Z')   // 23:30 on the 10th in Sydney
    const late = await buy(w, order(w, inSydney))
    w.setNow('2027-03-10T13:30:00Z')   // 00:30 on the 11th in Sydney, still the 10th in UTC
    await buy(w, order(w, inSydney))
    w.setNow('2027-03-10T23:30:00Z')   // 23:30 on the 10th at the venue on UTC
    await buy(w, order(w))
    await refund(w, late.token, '2027-03-11T13:30:00Z')   // 00:30 on the 12th in Sydney

    const days = async (runId: string) => Object.fromEntries((await report(w, 'sales', `run=${runId}&from=2027-03-09&to=2027-03-12`)).groups[0].rows.map((r: any) => [r.date, [r.orders, r.refunds]]))
    expect(await days(sydney.id)).toEqual({ '2027-03-09': [0, 0], '2027-03-10': [1, 0], '2027-03-11': [1, 0], '2027-03-12': [0, 2420] })
    expect(await days(w.runId)).toEqual({ '2027-03-09': [0, 0], '2027-03-10': [1, 0], '2027-03-11': [0, 0], '2027-03-12': [0, 0] })

    // every run together: each order still on its own venue's day
    const all = await report(w, 'sales', 'from=2027-03-10&to=2027-03-10')
    expect(all.groups.map((g: any) => [g.currency, g.total.orders]).sort()).toEqual([['AUD', 1], ['USD', 1]])
    // asked for with no dates: the last 14 days, ending today at the venue (the 11th in Sydney)
    const usual = await report(w, 'sales', `run=${sydney.id}`)
    expect(usual.range).toEqual({ run: sydney.id, from: '2027-02-26', to: '2027-03-11' })
    // every run ends with the latest day it is anywhere and counts back from the earliest: no exhibition has a day alone that is missing here
    expect((await report(w, 'sales', '')).range).toEqual({ run: null, from: '2027-02-25', to: '2027-03-11' })
    expect((await report(w, 'sales', `run=${w.runId}`)).range).toEqual({ run: w.runId, from: '2027-02-25', to: '2027-03-10' })
  })

  it('count people booked against people let in, and no-shows once the day is over', async () => {
    const three = await buy(w, order(w, { tickets: [{ id: w.ids.adult, qty: 1 }, { id: w.ids.child, qty: 2 }] }))
    await buy(w, order(w, { time: '11:30', tickets: [{ id: w.ids.family, qty: 1 }] }))   // one ticket, four people
    const day = await buy(w, order(w, { access: 'day', time: undefined, tickets: [{ id: w.ids.day, qty: 1 }] }))
    const flex = await buy(w, order(w, { access: 'open', date: undefined, time: undefined, tickets: [{ id: w.ids.flex, qty: 1 }] }))
    const at = { now: new Date('2027-03-11T11:05:00Z'), staffId: null }
    for (const code of [three.tickets[0].code, three.tickets[1].code, day.tickets[0].code, flex.tickets[0].code]) {
      expect((await scanTicket(w.db, w.orgId, { code, run_id: w.runId }, at)).result).toBe('ok')
    }

    // on the day itself nobody is a no-show yet
    w.setNow('2027-03-11T15:00:00Z')
    const during = await report(w, 'attendance', `run=${w.runId}&from=2027-03-10&to=2027-03-12`)
    expect(during.days.find((d: any) => d.date === '2027-03-11')).toEqual({ date: '2027-03-11', booked: 8, admitted: 3, no_show: null, open_admitted: 1 })
    expect(during.day.date).toBe('2027-03-11')

    w.setNow('2027-03-12T09:00:00Z')
    const after = await report(w, 'attendance', `run=${w.runId}&from=2027-03-10&to=2027-03-12&day=2027-03-11`)
    expect(after.days.find((d: any) => d.date === '2027-03-11')).toEqual({ date: '2027-03-11', booked: 8, admitted: 3, no_show: 5, open_admitted: 1 })
    expect(after.total).toEqual({ booked: 8, admitted: 3, no_show: 5, open_admitted: 1 })
    const line = (label: string) => after.day.lines.find((l: any) => l.label === label)
    expect(after.day.lines.filter((l: any) => l.kind === 'time')).toHaveLength(15)
    expect(line('11:00')).toEqual({ kind: 'time', label: '11:00', booked: 3, admitted: 2, no_show: 1 })
    expect(line('11:30')).toEqual({ kind: 'time', label: '11:30', booked: 4, admitted: 0, no_show: 4 })
    expect(line('10:00')).toEqual({ kind: 'time', label: '10:00', booked: 0, admitted: 0, no_show: 0 })
    expect(line('day tickets')).toEqual({ kind: 'day', label: 'day tickets', booked: 1, admitted: 1, no_show: 0 })
    expect(line('open tickets')).toEqual({ kind: 'open', label: 'open tickets', booked: 0, admitted: 1, no_show: null })

    const file = await download(w, `/api/admin/ops/reports/attendance.csv?run=${w.runId}&from=2027-03-10&to=2027-03-12`)
    expect(file.rows).toEqual([['date', 'booked', 'let in', 'no-shows', 'let in on open tickets'], ['2027-03-10', '0', '0', '0', '0'], ['2027-03-11', '8', '3', '5', '1'], ['2027-03-12', '0', '0', '', '0']])
    const times = await download(w, `/api/admin/ops/reports/attendance-day.csv?run=${w.runId}&from=2027-03-10&to=2027-03-12&day=2027-03-11`)
    expect(times.rows).toContainEqual(['2027-03-11', '11:00', '3', '2', '1'])
  })

  it('open attendance on the day that people are coming in, not on the one that only the venue furthest ahead has reached', async () => {
    const sydney = await addRun(w, 'sydney', { city: 'Sydney', country: 'AU', currency: 'AUD', timezone: 'Australia/Sydney' })
    w.setNow('2027-03-10T14:00:00Z')   // two in the afternoon where the fixture is, one in the morning of the 11th in Sydney
    const day = async (query: string) => (await report(w, 'attendance', query)).day.date
    expect([await day(''), await day(`run=${w.runId}`), await day(`run=${sydney.id}`)]).toEqual(['2027-03-10', '2027-03-10', '2027-03-11'])
    // days that somebody chose: today when it is among them, for the venue that has it, and otherwise the last one
    expect([await day('from=2027-03-11&to=2027-03-12'), await day('from=2027-03-12&to=2027-03-14'), await day('from=2027-03-01&to=2027-03-05')]).toEqual(['2027-03-11', '2027-03-14', '2027-03-05'])
    expect(await day('from=2027-03-01&to=2027-03-14&day=2027-03-13')).toBe('2027-03-13')
  })

  it('refuse dates that make no sense', async () => {
    expect((await w.api('GET', '/api/admin/ops/reports/sales?from=2027-03-10&to=2027-03-01')).status).toBe(400)
    expect((await w.api('GET', '/api/admin/ops/reports/sales?from=10/03/2027')).status).toBe(400)
    expect((await w.api('GET', '/api/admin/ops/reports/sales?from=2025-01-01&to=2027-03-01')).data.error.code).toBe('too_long')
    expect((await w.api('GET', '/api/admin/ops/reports/nonsense')).status).toBe(404)
    expect((await w.api('GET', '/api/admin/ops/reports/nonsense.csv')).status).toBe(404)
    expect((await w.api('GET', '/api/admin/ops/reports/sales?run=run_nobody')).status).toBe(404)
  })
})

describe('CSV files', () => {
  it('quote commas, quotes and line breaks', () => {
    expect(csvCell('plain')).toBe('plain')
    expect(csvCell('Guest, Example')).toBe('"Guest, Example"')
    expect(csvCell('say "hi"')).toBe('"say ""hi"""')
    expect(csvCell('two\nlines')).toBe('"two\nlines"')
    expect(csvCell('a;b')).toBe('"a;b"')
    expect(csvCell(' padded ')).toBe('" padded "')
    expect(csvCell(null)).toBe('')
    expect(csvCell(undefined)).toBe('')
    expect(toCsv(['a', 'b'], [['1', 'x,y'], ['2', null]])).toBe('\uFEFFa,b\r\n1,"x,y"\r\n2,\r\n')
  })
  it('put a single quote in front of anything a spreadsheet would run as a formula', () => {
    expect(csvCell('=1+1')).toBe("'=1+1")
    expect(csvCell('+44 20 7946 0000')).toBe("'+44 20 7946 0000")
    expect(csvCell('-2+3')).toBe("'-2+3")
    expect(csvCell('@SUM(A1:A9)')).toBe("'@SUM(A1:A9)")
    expect(csvCell('\t=1+1')).toBe("'\t=1+1")
    expect(csvCell('\rx')).toBe('"\'\rx"')
    expect(csvCell('  =1+1')).toBe("'  =1+1")
    expect(csvCell('=HYPERLINK("http://example.com","click")')).toBe('"\'=HYPERLINK(""http://example.com"",""click"")"')
    // ordinary text that only has those characters further in is left alone
    expect(csvCell('guest-14@example.com')).toBe('guest-14@example.com')
    expect(csvCell('2027-03-10')).toBe('2027-03-10')
  })
  it('keep what guests typed harmless all the way to the download, and keep a negative amount a number', async () => {
    const partner = (await w.api('POST', '/api/admin/ops/partners', { name: '=cmd|calc', code: 'evil', commission_bps: 0, active: true })).data
    const csv = ['code,name,type', 'EVIL-0001,"=HYPERLINK(""http://example.com"",""click"")",+VIP', 'EVIL-0002,@SUM(A1),-1+2', 'EVIL-0003,"Guest, ""Example"" 14\nsecond line",Adult'].join('\n')
    expect((await w.api('POST', '/api/admin/ops/partner-imports', { partner_id: partner.id, run_id: w.runId, csv })).data.created).toBe(3)
    const file = await download(w, `/api/admin/ops/reports/partner-tickets.csv?${MARCH}`)
    expect(file.text.charCodeAt(0)).toBe(0xfeff)
    const cell = (code: string, column: string) => file.rows.find(r => r.includes(code))![file.rows[0].indexOf(column)]
    expect(cell('EVIL-0001', 'partner')).toBe("'=cmd|calc")
    expect(cell('EVIL-0001', 'name')).toBe('\'=HYPERLINK("http://example.com","click")')
    expect(cell('EVIL-0001', 'type')).toBe("'+VIP")
    expect(cell('EVIL-0002', 'name')).toBe("'@SUM(A1)")
    expect(cell('EVIL-0002', 'type')).toBe("'-1+2")
    expect(cell('EVIL-0003', 'name')).toBe('Guest, "Example" 14\nsecond line')
    // no line of the file starts a cell with a formula character
    for (const row of file.rows) for (const c of row) expect(/^[=+\-@\t\r]/.test(c), c).toBe(false)

    // an amount the server worked out stays a number, minus sign and all
    const v = (await w.api('POST', '/api/admin/ops/vouchers', { amount: 5000, currency: 'USD', recipient_name: 'Example Guest 3', recipient_email: 'guest3@example.com', reason: 'goodwill', locale: 'en' })).data
    await w.api('POST', `/api/admin/ops/vouchers/${v.id}/adjust`, { amount: -1250, reason: 'issued too much' })
    await w.db.run(sql`update voucher_tx set created_at = ${new Date(NOW)}`)   // stamped by the database's clock: moved to the day of the test
    const money = await download(w, `/api/admin/ops/reports/vouchers.csv?${MARCH}`)
    expect(money.rows[1][money.rows[0].indexOf('changed by hand')]).toBe('-12.50')
    expect(money.rows[1][money.rows[0].indexOf('outstanding')]).toBe('37.50')
  })
})

describe('gift vouchers', () => {
  const issue = (w: World, extra: Record<string, unknown> = {}) => w.api('POST', '/api/admin/ops/vouchers', { amount: 3000, currency: 'USD', recipient_name: 'Example Guest 5', recipient_email: 'Guest5@Example.com', reason: 'their visit was cut short', message: 'Sorry about the lift.', locale: 'en', ...extra })

  it('issue one without a sale: it emails the recipient, keeps the reason, and pays for an order', async () => {
    const made = await issue(w)
    expect(made.status).toBe(200)
    const v = made.data
    expect(v).toMatchObject({ currency: 'USD', initial: 3000, balance: 3000, status: 'active', source: 'issued', recipient_email: 'guest5@example.com', order: null })
    expect(v.code).toMatch(/^GIFT-/)
    expect(v.history).toHaveLength(1)
    expect(v.history[0]).toMatchObject({ kind: 'issue', change: 3000, reason: 'their visit was cut short', by: 'Owner', order_number: null })
    const mail = await w.db.one<{ to_email: string; kind: string; body_text: string }>(sql`select to_email, kind, body_text from emails where org_id = ${w.orgId} and kind = 'voucher'`)
    expect(mail).toMatchObject({ to_email: 'guest5@example.com' })
    expect(mail!.body_text).toContain(v.code)
    const log = await w.db.one<{ detail: any; actor: string }>(sql`select detail, actor from audit_log where org_id = ${w.orgId} and action = 'voucher.issued'`)
    expect(log!.detail).toMatchObject({ code: v.code, amount: 3000, currency: 'USD', reason: 'their visit was cut short' })

    // one adult is 2420: the voucher pays all of it, and 580 stays on it
    const paid = await buy(w, order(w), [v.code])
    expect(paid.status).toBe('paid')
    expect(paid.payments.map((p: any) => [p.provider, p.amount])).toEqual([['voucher', 2420]])
    const after = (await w.api('GET', `/api/admin/ops/vouchers/${v.id}`)).data
    expect(after.balance).toBe(580)
    expect(after.history.map((h: any) => [h.kind, h.change, h.order_number])).toEqual([['issue', 3000, null], ['spend', -2420, paid.number]])

    // it is found by code (with or without the dashes), and by who it was for
    const find = async (q: string) => (await w.api('GET', `/api/admin/ops/vouchers?q=${encodeURIComponent(q)}`)).data
    expect((await find(v.code.toLowerCase())).rows.map((r: any) => r.id)).toEqual([v.id])
    expect((await find(v.code.replace(/-/g, '').slice(4))).total).toBe(1)
    expect((await find('guest5@')).total).toBe(1)
    expect((await find('Example Guest 5')).total).toBe(1)
    expect((await find('nobody')).rows).toEqual([])
    // the page sends the word in the body, and what else it was asked for as it stands in its address
    const sent = async (body: object) => { const r = await w.api('POST', '/api/admin/ops/vouchers/find', body); expect(r.status, JSON.stringify(r.data)).toBe(200); return r.data }
    expect((await sent({ q: 'guest5@example.com', status: 'active' })).rows.map((r: any) => r.id)).toEqual([v.id])
    expect(await sent({ q: 'guest5@example.com', status: 'void' })).toEqual({ rows: [], total: 0 })
    expect(await sent({ q: 'guest5@example.com', offset: '100' })).toEqual({ rows: [], total: 1 })
    expect((await find('%')).rows).toEqual([])
  })

  it('cannot be spent while it is switched off', async () => {
    const v = (await issue(w)).data
    const off = await w.api('POST', `/api/admin/ops/vouchers/${v.id}/status`, { status: 'void', reason: 'sent to the wrong person' })
    expect(off.data).toMatchObject({ status: 'void', balance: 3000, switched_off: { by: 'Owner', reason: 'sent to the wrong person' } })
    expect((await w.api('POST', '/api/vouchers/check', { code: v.code })).status).toBe(400)
    const made = (await w.api('POST', '/api/orders', order(w))).data
    const refused = await w.api('POST', `/api/orders/${made.token}/pay`, { outcome: 'approve', vouchers: [v.code] })
    expect(refused.status).toBe(400)
    expect(refused.data.error.code).toBe('voucher_unknown')
    expect((await w.api('GET', `/api/orders/${made.token}`)).data.status).toBe('pending')
    expect((await w.api('GET', `/api/admin/ops/vouchers/${v.id}`)).data.balance).toBe(3000)

    // back on, it pays
    const on = await w.api('POST', `/api/admin/ops/vouchers/${v.id}/status`, { status: 'active' })
    expect(on.data).toMatchObject({ status: 'active', switched_off: null })
    expect((await w.api('POST', `/api/orders/${made.token}/pay`, { outcome: 'approve', vouchers: [v.code] })).data.status).toBe('paid')
    expect(await logged(w, 'voucher')).toEqual(['voucher.issued', 'voucher.switched_off', 'voucher.switched_on'])
  })

  it('can have its balance put up or down with a reason, and never below zero', async () => {
    const v = (await issue(w)).data
    const up = await w.api('POST', `/api/admin/ops/vouchers/${v.id}/adjust`, { amount: 500, reason: 'a little extra' })
    expect(up.data.balance).toBe(3500)
    const down = await w.api('POST', `/api/admin/ops/vouchers/${v.id}/adjust`, { amount: -1500, reason: 'typed too much' })
    expect(down.data).toMatchObject({ balance: 2000, initial: 3000 })
    expect(down.data.history.map((h: any) => [h.kind, h.change, h.reason])).toEqual([['issue', 3000, 'their visit was cut short'], ['adjust', 500, 'a little extra'], ['adjust', -1500, 'typed too much']])
    const tooMuch = await w.api('POST', `/api/admin/ops/vouchers/${v.id}/adjust`, { amount: -2001, reason: 'too far' })
    expect(tooMuch.status).toBe(409)
    expect(tooMuch.data.error.code).toBe('below_zero')
    expect((await w.api('POST', `/api/admin/ops/vouchers/${v.id}/adjust`, { amount: -100 })).status).toBe(400)   // a reason is needed
    expect((await w.api('POST', `/api/admin/ops/vouchers/${v.id}/adjust`, { amount: 0, reason: 'nothing' })).status).toBe(400)
    expect((await w.api('GET', `/api/admin/ops/vouchers/${v.id}`)).data.balance).toBe(2000)
    expect((await w.api('POST', `/api/admin/ops/vouchers/${v.id}/adjust`, { amount: -2000, reason: 'all of it' })).data.balance).toBe(0)
  })

  it('add up in their report: one made free of charge was given, not sold, and one that was refunded is no longer out there', async () => {
    const make = async (tender: Record<string, unknown>): Promise<string> => {
      const r = await w.api('POST', '/api/staff/voucher-sales', { run_id: w.runId, amount: 5000, tenders: [tender] })
      expect(r.status, JSON.stringify(r.data)).toBe(200)
      return r.data.order.id
    }
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
    const row = async () => (await report(w, 'vouchers', `from=${day(-1)}&to=${day(1)}`)).rows[0]
    /** what came and went on these days is what is still out there: every voucher here was made on them */
    const adds = (r: any) => r.sold + r.given - r.spent + r.refunded - r.given_back + r.adjusted

    await make({ type: 'comp', reason: 'a prize' })
    expect(await row()).toMatchObject({ sold_count: 0, sold: 0, given_count: 1, given: 5000, adjusted: 0, outstanding: 5000 })
    const back = await make({ type: 'cash', tendered: 5000 })
    expect(await row()).toMatchObject({ sold_count: 1, sold: 5000, given: 5000, adjusted: 0, outstanding: 10000 })
    const done = await w.api('POST', `/api/staff/orders/${back}/refund`, { kind: 'full', reason: 'bought by mistake' })
    expect(done.status, JSON.stringify(done.data)).toBe(200)
    const after = await row()
    // what went back to the buyer is not mixed up with changes by hand
    expect(after).toMatchObject({ sold: 5000, given: 5000, given_back: 5000, adjusted: 0, outstanding: 5000 })
    expect(adds(after)).toBe(after.outstanding)
    // a voucher switched off by hand, or changed by hand, is counted the way it was
    const given = (await issue(w)).data
    await w.api('POST', `/api/admin/ops/vouchers/${given.id}/adjust`, { amount: -1000, reason: 'typed too much' })
    const last = await row()
    expect(last).toMatchObject({ given_count: 2, given: 8000, given_back: 5000, adjusted: -1000, outstanding: 7000 })
    expect(adds(last)).toBe(last.outstanding)
    const file = (await download(w, `/api/admin/ops/reports/vouchers.csv?from=${day(-1)}&to=${day(1)}`)).rows
    expect(['given back to buyers', 'changed by hand'].map(column => file[1][file[0].indexOf(column)])).toEqual(['50.00', '-10.00'])
    // part of a price given back counts the same way, and so does a refund from before they were written into the voucher's history
    const part = await make({ type: 'cash', tendered: 5000 })
    expect((await w.api('POST', `/api/staff/orders/${part}/refund`, { kind: 'amount', amount: 2000, reason: 'a smaller one after all' })).status).toBe(200)
    await w.db.run(sql`delete from voucher_tx where kind = 'adjust' and order_id = ${back}`)
    const both = await row()
    expect(both).toMatchObject({ sold: 10000, given_back: 7000, adjusted: -1000, outstanding: 10000 })
    expect(adds(both)).toBe(both.outstanding)
  })

  it('are listed a hundred at a time, from wherever the list is asked to go on', async () => {
    await issue(w)
    const from = async (offset: string) => { const r = await w.api('GET', `/api/admin/ops/vouchers?offset=${offset}`); return [r.status, r.data.rows?.length] }
    expect(await from('0')).toEqual([200, 1])
    expect(await from('0.5')).toEqual([200, 1])
    expect(await from('1.5')).toEqual([200, 0])
    expect(await from('-3')).toEqual([200, 1])
    expect(await from('soon')).toEqual([200, 1])
  })

  it('begin in the currency most venues use, and not in the first of the alphabet', async () => {
    await addRun(w, 'gulf', { name: 'Gulf Hall', city: 'Gulfville', country: 'AE', currency: 'AED' }); await addRun(w, 'north', { name: 'North Hall', city: 'Northville' })
    expect((await w.api('GET', '/api/admin/ops/currencies')).data.map((c: any) => c.currency)).toEqual(['USD', 'AED'])
  })

  it('are only issued in a currency one of the venues uses', async () => {
    expect((await w.api('GET', '/api/admin/ops/currencies')).data).toEqual([{ currency: 'USD', country: 'US' }])
    const no = await issue(w, { currency: 'JPY' })
    expect(no.status).toBe(400)
    expect((await issue(w, { amount: 0 })).status).toBe(400)
    expect((await issue(w, { reason: '' })).status).toBe(400)
    expect(await count(w, 'vouchers')).toBe(0)
  })
})

describe('groups and schools', () => {
  let big: World
  beforeEach(async () => { big = await makeWorld({ ...FIXTURE, run: { ...FIXTURE.run, slot_capacity: 40 } }); await big.signIn() })
  const ask = async (w: World, extra: Record<string, unknown> = {}): Promise<any> => {
    const r = await w.api('POST', '/api/groups', { run: w.slug, programme: 'school', group_name: 'Example School', contact_name: 'Example Guest 7', contact_email: 'guest7@example.com', size: 12, preferred_date: '2027-03-11', preferred_time: '11:00', notes: 'Two wheelchair users.', locale: 'es', ...extra })
    expect(r.status, JSON.stringify(r.data)).toBe(200)
    return (await w.api('GET', '/api/admin/ops/groups')).data.rows.find((g: any) => g.reference === r.data.reference)
  }

  it('go from a request to a quote to a paid order with a ticket for everyone at the agreed price', async () => {
    const asked = await ask(big)
    expect(asked).toMatchObject({ status: 'requested', size: 12, price_per_head: 900, currency: 'USD', kind: 'school', preferred_date: '2027-03-11' })
    const detail = (await big.api('GET', `/api/admin/ops/groups/${asked.id}`)).data
    expect(detail).toMatchObject({ notes: 'Two wheelchair users.', locale: 'es', programme: { code: 'school', price_per_head: 900, min_size: 10 }, booking: { access: 'timed', ticket: { en: 'Child' } }, order: null })

    // the quote goes out in the contact's language
    const quoted = await big.api('POST', `/api/admin/ops/groups/${asked.id}/quote`, { price_per_head: 800, staff_notes: 'agreed by phone', message: 'Con mucho gusto.' })
    expect(quoted.data).toMatchObject({ status: 'quoted', price_per_head: 800 })
    // the note says when on the venue's own clock, and whose clock that is: "asked on" beside it does the same
    expect([quoted.data.timezone, quoted.data.staff_notes]).toEqual(['UTC', '10 mar 2027, 09:00 (utc time) · Owner: agreed by phone'])
    const mail = await big.db.one<{ to_email: string; subject: string; body_text: string; html: string }>(sql`select to_email, subject, body_text, html from emails where org_id = ${big.orgId} and kind = 'group_quote'`)
    expect(mail!.to_email).toBe('guest7@example.com')
    expect(mail!.subject).toBe(`Tu presupuesto de grupo para Test Show · ${asked.reference}`)
    // 12 x 8.00 = 96.00, plus 10% tax
    expect(mail!.body_text).toContain('Example School: 12 personas')
    expect(mail!.body_text).toContain('Fecha solicitada: jueves, 11 de marzo de 2027 · 11:00')
    expect(mail!.body_text).toContain('Precio por persona: $8')
    expect(mail!.body_text).toContain('Total para 12 personas: $105.60 (incluye $9.60 sales tax (es))')
    expect(mail!.html).toContain('Modo de práctica')
    expect(mail!.html).toContain('Con mucho gusto.')

    // the day's places, for choosing the entry time
    const day = (await big.api('GET', `/api/admin/ops/groups/${asked.id}/day?date=2027-03-11`)).data
    expect(day.slots.find((s: any) => s.time === '11:00')).toMatchObject({ left: 40, capacity: 40 })

    const done = await big.api('POST', `/api/admin/ops/groups/${asked.id}/confirm`, { date: '2027-03-11', time: '11:00', size: 12, pay: 'invoice', reference: 'PO-1234' })
    expect(done.status, JSON.stringify(done.data)).toBe(200)
    expect(done.data).toMatchObject({ status: 'confirmed', size: 12, order: { status: 'paid', total: 10560, paid: 10560, tickets: 12, provider: 'invoice', visit_date: '2027-03-11', visit_time: '11:00' } })
    const o = (await big.db.one<any>(sql`select * from orders where id = ${done.data.order.id}`))!
    expect(o).toMatchObject({ channel: 'group', status: 'paid', group_booking_id: asked.id, buyer_email: 'guest7@example.com', locale: 'es', subtotal: 9600, fees: 0, tax: 960, total: 10560, places: 12 })
    const items = await big.db.query<any>(sql`select kind, qty, unit_price, total from order_items where order_id = ${o.id}`)
    expect(items).toEqual([{ kind: 'ticket', qty: 12, unit_price: 800, total: 9600 }])
    const tickets = await big.db.query<any>(sql`select status, admits, visit_date, visit_time, access from tickets where order_id = ${o.id}`)
    expect(tickets).toHaveLength(12)
    expect(tickets.every(t => t.status === 'valid' && t.admits === 1 && t.visit_date === '2027-03-11' && t.visit_time === '11:00' && t.access === 'timed')).toBe(true)
    expect(await big.db.query(sql`select provider, amount, reference, kind from payments where order_id = ${o.id}`)).toEqual([{ provider: 'invoice', amount: 10560, reference: 'PO-1234', kind: 'charge' }])
    expect(await slot(big, 'slot', '2027-03-11', '11:00')).toEqual({ sold: 12, held: 0 })
    // the contact gets the usual confirmation, with every ticket
    expect((await big.db.one<{ n: number }>(sql`select count(*)::int as n from emails where order_id = ${o.id} and to_email = 'guest7@example.com'`))!.n).toBe(1)
    expect(await logged(big, 'group_booking')).toEqual(['group.confirmed', 'group.quoted', 'group.requested'])
    // it shows up in the reports as a group sale
    const channels = (await report(big, 'channels')).groups[0].rows.find((r: any) => r.channel === 'group')
    expect(channels).toEqual({ channel: 'group', orders: 1, tickets: 12, taken: 10560, refunds: 0, net: 10560 })
    expect((await report(big, 'payments')).groups[0].rows.find((r: any) => r.provider === 'invoice')).toMatchObject({ payments: 1, taken: 10560 })

    // confirming twice does nothing more
    expect((await big.api('POST', `/api/admin/ops/groups/${asked.id}/confirm`, { date: '2027-03-11', time: '11:30', size: 12, pay: 'cash' })).status).toBe(409)
    expect(await count(big, 'orders')).toBe(1)

    // cancelling a confirmed booking leaves the order alone
    const cancelled = await big.api('POST', `/api/admin/ops/groups/${asked.id}/cancel`, { note: 'the school closed for snow' })
    expect(cancelled.data).toMatchObject({ status: 'cancelled', order: { status: 'paid', refunded: 0, tickets: 12 } })
    expect(cancelled.data.staff_notes).toContain('cancelled: the school closed for snow')
  })

  it('refuse to confirm when there is no room, and change nothing', async () => {
    const first = await ask(big)
    await big.api('POST', `/api/admin/ops/groups/${first.id}/confirm`, { date: '2027-03-11', time: '11:00', size: 12, pay: 'cash' })
    const second = await ask(big, { group_name: 'Example College', size: 30 })
    const before = { orders: await count(big, 'orders'), tickets: await count(big, 'tickets'), payments: await count(big, 'payments'), emails: await count(big, 'emails') }

    // 40 places, 12 taken: 30 more do not fit
    const no = await big.api('POST', `/api/admin/ops/groups/${second.id}/confirm`, { date: '2027-03-11', time: '11:00', size: 30, pay: 'invoice' })
    expect(no.status).toBe(409)
    expect(no.data.error.code).toBe('no_room')
    expect(no.data.error.message).toContain('not enough places for 30 people at 11 am')
    expect({ orders: await count(big, 'orders'), tickets: await count(big, 'tickets'), payments: await count(big, 'payments'), emails: await count(big, 'emails') }).toEqual(before)
    expect(await slot(big, 'slot', '2027-03-11', '11:00')).toEqual({ sold: 12, held: 0 })
    expect((await big.api('GET', `/api/admin/ops/groups/${second.id}`)).data).toMatchObject({ status: 'requested', order: null, size: 30 })

    // 28 do
    const yes = await big.api('POST', `/api/admin/ops/groups/${second.id}/confirm`, { date: '2027-03-11', time: '11:00', size: 28, pay: 'comp' })
    expect(yes.data).toMatchObject({ status: 'confirmed', size: 28, order: { tickets: 28, provider: 'comp' } })
    expect(await slot(big, 'slot', '2027-03-11', '11:00')).toEqual({ sold: 40, held: 0 })
  })

  it('can be declined with a note, and a closed request cannot be confirmed', async () => {
    const asked = await ask(big)
    expect((await big.api('POST', `/api/admin/ops/groups/${asked.id}/decline`, { note: '' })).status).toBe(400)
    const declined = await big.api('POST', `/api/admin/ops/groups/${asked.id}/decline`, { note: 'no guides free that week' })
    expect(declined.data.status).toBe('declined')
    expect((await big.api('POST', `/api/admin/ops/groups/${asked.id}/confirm`, { date: '2027-03-11', time: '11:00', size: 12, pay: 'cash' })).status).toBe(409)
    expect((await big.api('POST', `/api/admin/ops/groups/${asked.id}/quote`, { price_per_head: 700 })).status).toBe(409)
    const list = (await big.api('GET', '/api/admin/ops/groups?status=declined')).data
    expect(list.rows.map((g: any) => g.id)).toEqual([asked.id])
    expect(list.counts).toEqual({ requested: 0, quoted: 0, confirmed: 0, declined: 1, cancelled: 0 })
    expect((await big.api('GET', '/api/admin/ops/groups?status=requested')).data.rows).toEqual([])
    // a date and a time are needed for an exhibition with entry times
    const other = await ask(big)
    expect((await big.api('POST', `/api/admin/ops/groups/${other.id}/confirm`, { size: 12, pay: 'cash' })).status).toBe(400)
    expect((await big.api('POST', `/api/admin/ops/groups/${other.id}/confirm`, { date: '2027-03-14', time: '11:00', size: 12, pay: 'cash' })).data.error.code).toBe('closed')
  })
})

describe('partner sellers', () => {
  let partner: any
  beforeEach(async () => { partner = (await w.api('POST', '/api/admin/ops/partners', { name: 'Example City Pass', code: 'citypass', commission_bps: 1250, active: true })).data })
  const send = (w: World, path: string, csv: string, extra: Record<string, unknown> = {}) => w.api('POST', `/api/admin/ops/partner-imports${path}`, { partner_id: partner.id, run_id: w.runId, csv, filename: 'list.csv', ...extra })
  const problems = (data: any) => Object.fromEntries(data.problems.map((p: any) => [p.row, p.problem]))

  it('are listed, added and changed, with a code no other partner has', async () => {
    expect(partner).toMatchObject({ name: 'Example City Pass', code: 'CITYPASS', commission_bps: 1250, active: true, imported: 0, used: 0 })
    expect((await w.api('POST', '/api/admin/ops/partners', { name: 'Another', code: 'CityPass', commission_bps: 0, active: true })).status).toBe(409)
    expect((await w.api('POST', '/api/admin/ops/partners', { name: 'Another', code: 'x y', commission_bps: 0, active: true })).status).toBe(400)
    expect((await w.api('POST', '/api/admin/ops/partners', { name: 'Another', code: 'OTHER', commission_bps: 10001, active: true })).status).toBe(400)
    const changed = await w.api('PATCH', `/api/admin/ops/partners/${partner.id}`, { commission_bps: 1500, active: false })
    expect(changed.data).toMatchObject({ name: 'Example City Pass', code: 'CITYPASS', commission_bps: 1500, active: false })
    expect((await w.api('GET', '/api/admin/ops/partners')).data).toHaveLength(1)
    expect(await logged(w, 'partner')).toEqual(['partner.changed', 'partner.created'])
    const entry = await w.db.one<{ detail: any }>(sql`select detail from audit_log where org_id = ${w.orgId} and action = 'partner.changed'`)
    expect(entry!.detail.changed).toEqual({ commission_bps: { from: 1250, to: 1500 }, active: { from: true, to: false } })
    // a partner that is switched off takes no lists
    expect((await send(w, '/check', 'code\nABCD-1')).data.error.code).toBe('partner_off')
  })

  it('read an awkward file: a byte-order mark, semicolons, quotes with commas and line breaks, blank lines, any order of columns', async () => {
    expect(separatorOf('code;name\nA;B')).toBe(';')
    expect(separatorOf('code,name\nA;B')).toBe(',')
    expect(separatorOf('code\tname')).toBe('\t')
    expect(separatorOf('"a;b",c')).toBe(',')
    expect(parseCsv('\uFEFFa,b\r\n"x, ""y""","two\nlines"\r\n\r\nlast', ',')).toEqual([['a', 'b'], ['x, "y"', 'two\nlines'], [''], ['last']])
    expect(() => parseCsv('a,b\n"open,c', ',')).toThrow(/never closed/)

    const csv = '\uFEFFAdmits;NAME; Code ;Time;Date;Type;ignored\r\n' +
      '2;"Guest; ""Example"" 1";pass-0001;11:00;2027-03-11;Adult;x\r\n' +   // row 2
      '\r\n' +                                                                 // row 3 is blank
      ';"Example Guest 2\nsecond line";https://tickets.example.com/t/pass-0002;10:30:00;2027-03-12;;\r\n' +   // row 4: a link for a code, and a time with seconds
      ';;PASS 0003;;2027-03-11;Day pass;\r\n' +                                // row 5: a day ticket
      ';;pass-0004;;;;\r\n'                                                    // row 6: an open ticket
    const checked = await send(w, '/check', csv)
    expect(checked.status, JSON.stringify(checked.data)).toBe(200)
    expect(checked.data).toEqual({ total: 4, created: 4, skipped: 0, people: 5, by_access: { timed: 2, day: 1, open: 1 }, problems: [] })
    // checking saved nothing
    expect(await count(w, 'tickets')).toBe(0)
    expect(await count(w, 'partner_imports')).toBe(0)
    expect(await slot(w, 'slot', '2027-03-11', '11:00')).toBeUndefined()

    const done = await send(w, '', csv)
    expect(done.data).toMatchObject({ total: 4, created: 4, skipped: 0, people: 5 })
    const made = await w.db.query<any>(sql`select code, holder_name, label, admits, access, visit_date, visit_time, status, source, partner_id, import_id, order_id from tickets where org_id = ${w.orgId} order by code`)
    expect(made).toEqual([
      { code: 'PASS-0001', holder_name: 'Guest; "Example" 1', label: { en: 'Adult', es: 'Adult' }, admits: 2, access: 'timed', visit_date: '2027-03-11', visit_time: '11:00', status: 'valid', source: 'partner', partner_id: partner.id, import_id: done.data.id, order_id: null },
      { code: 'PASS-0002', holder_name: 'Example Guest 2\nsecond line', label: { en: 'Partner ticket', es: 'Entrada de socio' }, admits: 1, access: 'timed', visit_date: '2027-03-12', visit_time: '10:30', status: 'valid', source: 'partner', partner_id: partner.id, import_id: done.data.id, order_id: null },
      { code: 'PASS0003', holder_name: null, label: { en: 'Day pass', es: 'Day pass' }, admits: 1, access: 'day', visit_date: '2027-03-11', visit_time: null, status: 'valid', source: 'partner', partner_id: partner.id, import_id: done.data.id, order_id: null },
      { code: 'PASS-0004', holder_name: null, label: { en: 'Partner ticket', es: 'Entrada de socio' }, admits: 1, access: 'open', visit_date: null, visit_time: null, status: 'valid', source: 'partner', partner_id: partner.id, import_id: done.data.id, order_id: null },
    ].sort((a, b) => (a.code < b.code ? -1 : 1)))
  })

  it('refuse a list with no code column, an empty one, and more than 5,000 rows', async () => {
    expect((await send(w, '/check', 'name,date\nExample Guest 1,2027-03-11')).data.error.code).toBe('no_code_column')
    expect((await send(w, '/check', 'code,name\n\n')).data.error.code).toBe('empty')
    const many = 'code\n' + Array.from({ length: 5001 }, (_, i) => `BULK-${String(i).padStart(5, '0')}`).join('\n')
    const no = await send(w, '', many)
    expect(no.status).toBe(400)
    expect(no.data.error).toMatchObject({ code: 'too_many_rows' })
    expect(no.data.error.message).toContain('5,001 rows')
    expect(await count(w, 'tickets')).toBe(0)
    // exactly 5,000 open tickets go in, when the run sells that many
    await w.db.run(sql`update runs set open_capacity = 5000 where id = ${w.runId}`)
    const most = await send(w, '', many.slice(0, many.lastIndexOf('\n')))
    expect(most.data).toMatchObject({ total: 5000, created: 5000, skipped: 0 })
    expect(await count(w, 'tickets')).toBe(5000)
  })

  it('make tickets the door lets in once, skip what is wrong or already there, and respect the places left', async () => {
    const own = await buy(w, order(w, { time: '12:00', tickets: [{ id: w.ids.adult, qty: 3 }] }))   // 3 of the 5 places at 12:00 are ours
    const csv = [
      'code,name,date,time,type,admits',
      'cp-1001,Example Guest 1,2027-03-11,11:00,Adult,1',     // 2
      'CP-1002,Example Guest 2,2027-03-11,11:00,,2',          // 3
      'cp-1001,Example Guest 3,2027-03-11,11:00,,1',          // 4: the same code again
      'CP-1003,Example Guest 4,2028-01-01,11:00,,1',          // 5: after the exhibition ends
      'CP-1004,Example Guest 5,2027-03-14,,,1',               // 6: a Sunday, closed
      'CP-1005,Example Guest 6,2027-03-11,11:07,,1',          // 7: not an entry time
      'CP-1006,Example Guest 7,2027-03-11,11:00,,3',          // 8: 3 more do not fit in the 2 places left
      'CP-1007,Example Guest 8,2027-03-11,11:00,,2',          // 9: 2 do
      'CP-1008,Example Guest 9,2027-03-11,12:00,,2',          // 10: fills 12:00
      'CP-1009,Example Guest 10,2027-03-11,12:00,,1',         // 11: 12:00 is full
      'CP-1010,Example Guest 11,,,,21',                       // 12: too many people on one ticket
      'CP-1011,Example Guest 12,,14:00,,1',                   // 13: a time without a date
      'CP-1012,Example Guest 13,11/03/2027,,,1',              // 14: a date written another way
      `${own.tickets[0].code},Example Guest 14,,,,1`,         // 15: one of our own tickets
      ',Example Guest 15,,,,1',                               // 16: no code
      'CP-1013,Example Guest 16,,,,1',                        // 17: an open ticket
    ].join('\n')
    const expected = {
      4: 'the same code is already in row 2',
      5: "2028-01-01 is outside the exhibition's dates (2027-03-01 to 2027-06-09)",
      6: 'the exhibition is closed on 2027-03-14',
      7: 'there is no entry at 11:07 on 2027-03-11',
      8: 'not enough places left at 11:00',
      11: 'not enough places left at 12:00',
      12: 'admits must be a whole number from 1 to 20',
      13: 'a time needs a date',
      14: 'write the date like 2027-03-15',
      15: 'a ticket with this code already exists',
      16: 'no code',
    }
    const checked = await send(w, '/check', csv)
    expect(checked.data).toMatchObject({ total: 16, created: 5, skipped: 11, people: 8, by_access: { timed: 4, day: 0, open: 1 } })
    expect(problems(checked.data)).toEqual(expected)
    expect(await count(w, 'tickets')).toBe(3)

    const done = await send(w, '', csv)
    expect(done.status, JSON.stringify(done.data)).toBe(200)
    expect(done.data).toMatchObject({ total: 16, created: 5, skipped: 11, people: 8 })
    expect(problems(done.data)).toEqual(expected)
    expect((await w.db.query<{ code: string }>(sql`select code from tickets where import_id = ${done.data.id} order by code`)).map(t => t.code)).toEqual(['CP-1001', 'CP-1002', 'CP-1007', 'CP-1008', 'CP-1013'])
    // the places are taken from the same entry times as our own sales, and never past what the time holds
    expect(await slot(w, 'slot', '2027-03-11', '11:00')).toEqual({ sold: 5, held: 0 })
    expect(await slot(w, 'slot', '2027-03-11', '12:00')).toEqual({ sold: 5, held: 0 })
    const day = (await w.api('GET', `/api/runs/${w.slug}/day?date=2027-03-11`)).data
    expect(day.slots.find((s: any) => s.time === '11:00')).toMatchObject({ left: 0, state: 'sold_out' })
    expect((await w.api('POST', '/api/orders', order(w))).data.error.code).toBe('sold_out')
    // our own ticket was not touched
    expect(await w.db.one(sql`select source, status from tickets where code = ${own.tickets[0].code}`)).toEqual({ source: 'own', status: 'valid' })

    // the import is written down, with its problems
    const record = (await w.api('GET', `/api/admin/ops/partner-imports/${done.data.id}`)).data
    expect(record).toMatchObject({ partner: 'Example City Pass', run: 'Test Show', filename: 'list.csv', total: 16, created: 5, skipped: 11, used: 0, voided: 0, undone: false, can_undo: true, by: 'Owner' })
    expect(problems(record)).toEqual(expected)
    expect((await w.db.one<{ detail: any }>(sql`select detail from audit_log where org_id = ${w.orgId} and action = 'partner.imported'`))!.detail).toMatchObject({ partner: 'Example City Pass', created: 5, skipped: 11 })

    // at the door: in once, and only once. The scanner sends lower case; the code is the same ticket.
    const at = { now: new Date('2027-03-11T11:05:00Z'), staffId: null }
    const first = await scanTicket(w.db, w.orgId, { code: 'cp-1002', run_id: w.runId }, at)
    expect(first).toMatchObject({ result: 'ok', reason: 'admitted', message: 'admit 2', ticket: { source: 'partner', partner: 'Example City Pass', holder_name: 'Example Guest 2' } })
    const again = await scanTicket(w.db, w.orgId, { code: 'CP-1002', run_id: w.runId }, at)
    expect(again).toMatchObject({ result: 'reject', reason: 'already_used' })
    expect((await scanTicket(w.db, w.orgId, { code: 'CP-1006', run_id: w.runId }, at)).reason).toBe('not_found')

    // the same list again: everything is already there, nothing is overwritten
    const twice = await send(w, '/check', csv)
    expect(twice.data).toMatchObject({ created: 0, skipped: 16 })
    expect(problems(twice.data)[2]).toBe('a ticket with this code already exists')
    expect((await send(w, '', csv)).data.error.code).toBe('nothing_to_import')
    expect(await count(w, 'partner_imports')).toBe(1)

    // the redemption report, and the partner's own numbers
    const redeemed = await report(w, 'partners', `partner=${partner.id}&${MARCH}`)
    expect(redeemed.rows).toEqual([{ partner_id: partner.id, partner: 'Example City Pass', code: 'CITYPASS', run_id: w.runId, run: 'Test Show', city: 'Testville', imported: 5, used: 1, not_used: 4 }])
    expect((await w.api('GET', '/api/admin/ops/partners')).data[0]).toMatchObject({ imported: 5, used: 1 })
    const file = await download(w, `/api/admin/ops/reports/partners.csv?${MARCH}`)
    expect(file.rows).toEqual([['partner', 'partner code', 'exhibition', 'city', 'imported', 'used', 'not used'], ['Example City Pass', 'CITYPASS', 'Test Show', 'Testville', '5', '1', '4']])
    // partner tickets count as people booked and let in
    w.setNow('2027-03-12T09:00:00Z')
    expect((await report(w, 'attendance', `run=${w.runId}&from=2027-03-11&to=2027-03-11`)).days[0]).toEqual({ date: '2027-03-11', booked: 10, admitted: 2, no_show: 8, open_admitted: 0 })

    // one of its tickets has been used, so this list can no longer be undone
    const undo = await w.api('POST', `/api/admin/ops/partner-imports/${done.data.id}/undo`)
    expect(undo.status).toBe(409)
    expect(undo.data.error.code).toBe('used')
    expect(await slot(w, 'slot', '2027-03-11', '11:00')).toEqual({ sold: 5, held: 0 })
  })

  it('can be undone while none of the tickets has been used: the tickets are cancelled and the places come back', async () => {
    const csv = 'code,date,time,admits\nUNDO-01,2027-03-11,13:00,2\nUNDO-02,2027-03-11,13:00,3\nUNDO-03,2027-03-11,,4\nUNDO-04,,,1'
    const done = (await send(w, '', csv)).data
    expect(done.created).toBe(4)
    expect(await slot(w, 'slot', '2027-03-11', '13:00')).toEqual({ sold: 5, held: 0 })
    expect(await slot(w, 'day', '2027-03-11', '')).toEqual({ sold: 4, held: 0 })

    const undone = await w.api('POST', `/api/admin/ops/partner-imports/${done.id}/undo`)
    expect(undone.status, JSON.stringify(undone.data)).toBe(200)
    expect(undone.data).toMatchObject({ created: 4, used: 0, voided: 4, undone: true, can_undo: false })
    expect(await slot(w, 'slot', '2027-03-11', '13:00')).toEqual({ sold: 0, held: 0 })
    expect(await slot(w, 'day', '2027-03-11', '')).toEqual({ sold: 0, held: 0 })
    expect((await w.db.query<{ status: string }>(sql`select status from tickets where import_id = ${done.id}`)).every(t => t.status === 'void')).toBe(true)
    // a cancelled ticket does not get in, and the places can be sold again
    expect(await scanTicket(w.db, w.orgId, { code: 'UNDO-01', run_id: w.runId }, { now: new Date('2027-03-11T13:00:00Z'), staffId: null })).toMatchObject({ result: 'reject', reason: 'void' })
    expect((await buy(w, order(w, { time: '13:00', tickets: [{ id: w.ids.adult, qty: 5 }] }))).status).toBe('paid')
    expect((await w.api('POST', `/api/admin/ops/partner-imports/${done.id}/undo`)).data.error.code).toBe('undone')
    expect((await w.api('GET', '/api/admin/ops/partner-imports')).data.map((i: any) => [i.id, i.undone])).toEqual([[done.id, true]])
    expect(await logged(w, 'partner_import')).toEqual(['partner.import_undone', 'partner.imported'])
    expect((await w.db.one<{ detail: any }>(sql`select detail from audit_log where org_id = ${w.orgId} and action = 'partner.import_undone'`))!.detail).toMatchObject({ partner: 'Example City Pass', run: w.slug, tickets: 4, people: 10 })
  })
})

describe('example sales', () => {
  /** a platform in memory with the 24 example exhibitions and no sales yet (start-up is told to leave them out), signed in as the owner */
  async function exampleSite(): Promise<Site> {
    const db = await openDb({})
    const app = createApp(db, { ...loadConfig({}), seedExamples: true, seedSales: false, ownerEmail: OWNER.email, ownerPassword: OWNER.password }, { now: () => new Date(NOW) })
    const orgId = await app.ready()
    let cookie = ''
    const api: World['api'] = async (method, path, body) => {
      const res = await app.fetch(new Request('http://test' + path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(cookie ? { cookie } : {}) } }), { ip: '10.0.0.1' })
      const set = res.headers.getSetCookie?.()[0]
      if (set) cookie = set.split(';')[0]
      return { status: res.status, data: (res.headers.get('content-type') || '').includes('json') ? await res.json() : await res.arrayBuffer(), headers: res.headers }
    }
    expect((await api('POST', '/api/auth/login', OWNER)).status).toBe(200)
    return { db, api, orgId }
  }

  it('are consistent, and loading them twice adds nothing', async () => {
    const now = new Date(NOW)
    const w = await exampleSite()
    expect((await w.api('GET', '/api/admin/ops/runs')).data).toHaveLength(27)   // twenty-four exhibitions, and three more cities (db/seed/cities.ts)
    const made = await w.api('POST', '/api/admin/ops/example-sales')
    expect(made.status, JSON.stringify(made.data)).toBe(200)
    const orders = made.data.orders
    expect(orders).toBeGreaterThan(1200)
    expect(orders).toBeLessThan(1900)
    expect(await count(w, 'orders')).toBe(orders)

    const none = async (q: ReturnType<typeof sql>, what: string) => expect(await w.db.query(q), what).toEqual([])
    await none(sql`select s.id, s.sold, coalesce(t.n, 0) as people from slots s
      left join (select slot_id, sum(admits)::int as n from tickets where status <> 'void' group by slot_id) t on t.slot_id = s.id
      where s.sold <> coalesce(t.n, 0)`, 'an entry time whose count is not the people holding tickets for it')
    await none(sql`select s.id from slots s join runs r on r.id = s.run_id
      where s.sold + s.held > coalesce(s.capacity_override, case s.kind when 'slot' then r.slot_capacity when 'day' then coalesce(r.day_capacity, 0) else coalesce(r.open_capacity, 0) end)`, 'an entry time over its capacity')
    await none(sql`select o.id from orders o
      left join (select order_id, coalesce(sum(amount) filter (where kind = 'charge'), 0)::float8 as charged, coalesce(sum(amount) filter (where kind = 'refund'), 0)::float8 as back
                 from payments where status = 'succeeded' group by order_id) p on p.order_id = o.id
      where o.total <> coalesce(p.charged, 0) or o.paid <> o.total or o.refunded <> coalesce(p.back, 0)`, 'an order whose total is not what was paid')
    await none(sql`select o.id from orders o where not exists (select 1 from order_items i where i.order_id = o.id)`, 'an order with nothing on it')
    await none(sql`select o.id from orders o
      where (select coalesce(sum(i.qty), 0) from order_items i where i.order_id = o.id and i.kind = 'ticket') <> (select count(*) from tickets t where t.order_id = o.id)`, 'an order without all its tickets')
    await none(sql`select i.id from order_items i join orders o on o.id = i.order_id
      where i.kind = 'ticket' and jsonb_array_length(coalesce(i.meta->'includes', '[]'::jsonb)) > 0 and o.status = 'paid'
        and (select coalesce(sum(e.qty) filter (where e.status = 'active'), 0) from entitlements e where e.order_item_id = i.id)
          <> (select count(*) from tickets t where t.order_item_id = i.id and t.status <> 'void')`, 'a ticket without the photo it came with')
    await none(sql`select o.id from orders o where o.subtotal <> (select sum(i.total) from order_items i where i.order_id = o.id) or o.total <> (o.pricing->>'total')::int`, 'an order whose lines do not add up')
    await none(sql`select t.id from tickets t where t.status = 'used' and (t.used_at is null or t.used_at > ${now} or not exists (select 1 from checkins c where c.ticket_id = t.id and c.result = 'admitted' and c.at = t.used_at))`, 'a used ticket with no scan')
    await none(sql`select o.id from orders o where o.status not in ('paid', 'refunded') or o.paid_at is null or o.paid_at > ${now} or o.created_at > o.paid_at`, 'an order that is not paid, or paid in the future')
    await none(sql`select v.id from vouchers v where v.balance <> (select sum(case x.kind when 'spend' then -x.amount else x.amount end) from voucher_tx x where x.voucher_id = v.id)`, 'a gift voucher whose balance is not its history')
    await none(sql`select o.id from orders o where o.buyer_email !~ '^guest[0-9]+@example\\.com$' or o.buyer_name !~ '^Example Guest [0-9]+$'`, 'a buyer who is not an example guest')

    // a spread: every channel and way of paying, some refunds, some promo codes, some photo packages
    const seen = async (q: ReturnType<typeof sql>) => (await w.db.query<{ k: string }>(q)).map(r => r.k).sort()
    expect(await seen(sql`select distinct channel as k from orders`)).toEqual(['box_office', 'kiosk', 'online'])
    expect(await seen(sql`select distinct provider as k from payments`)).toEqual(['card_terminal', 'cash', 'comp', 'invoice', 'practice', 'voucher'])
    expect(await seen(sql`select distinct status as k from tickets`)).toEqual(['used', 'valid', 'void'])
    const some = async (q: ReturnType<typeof sql>) => (await w.db.one<{ n: number }>(q))!.n
    expect(await some(sql`select count(*)::int as n from orders where status = 'refunded'`)).toBeGreaterThan(5)
    expect(await some(sql`select count(*)::int as n from orders where promo_code is not null`)).toBeGreaterThan(10)
    expect(await some(sql`select count(*)::int as n from entitlements`)).toBeGreaterThan(50)
    expect(await some(sql`select count(*)::int as n from order_items where kind = 'ticket' and code = 'vip'`)).toBeGreaterThan(30)
    expect(await some(sql`select count(distinct currency)::int as n from orders`)).toBeGreaterThan(5)

    // the reports show them, one group per currency, each adding up to its own orders; the free ones are counted, at no money
    // paid for up to a fortnight before the first visits, three weeks back
    const sales = await report(w, 'sales', 'from=2027-01-20&to=2027-03-11')
    expect(sales.groups.length).toBeGreaterThan(5)
    for (const g of sales.groups) {
      const direct = (await w.db.one<{ gross: number; n: number }>(sql`
        select coalesce(sum(subtotal) filter (where not exists (select 1 from payments p where p.order_id = o.id and p.provider = 'comp')), 0)::float8 as gross, count(*)::int as n
        from orders o where org_id = ${w.orgId} and currency = ${g.currency} and kind <> 'voucher'`))!
      expect([g.currency, g.total.orders, g.total.gross]).toEqual([g.currency, direct.n, direct.gross])
    }

    // every report says the same about the same money, to the cent: by day, by channel, by way of paying, and the vouchers sold beside them
    const all = async (name: string) => new Map<string, any>((await report(w, name, 'from=2027-01-20&to=2027-03-11')).groups.map((g: any) => [g.currency, g])), [channels, payments] = [await all('channels'), await all('payments')]
    const gifts = new Map<string, number>((await report(w, 'vouchers', 'from=2027-01-20&to=2027-03-11')).rows.map((r: any) => [r.currency, r.sold]))
    let free = 0
    for (const g of sales.groups) {
      const c = channels.get(g.currency).total, p = payments.get(g.currency), row = (provider: string) => p.rows.find((r: any) => r.provider === provider)
      expect([g.currency, c.net, c.refunds, c.taken]).toEqual([g.currency, g.total.net, g.total.refunds, g.total.gross - g.total.discounts + g.total.fees + g.total.tax_added])
      expect([g.currency, p.total.taken, p.total.net, p.total.money_in]).toEqual([g.currency, c.taken + (gifts.get(g.currency) ?? 0), p.total.taken - p.total.refunds, p.total.net - row('voucher').net])
      free += row('comp').payments
    }
    expect(free).toBe(await some(sql`select count(*)::int as n from payments where provider = 'comp' and kind = 'charge'`))
    // and so do the totals of the box office and today, for each exhibition on its own day
    const todays = (await w.api('GET', '/api/admin/today')).data.runs
    let given = 0
    for (const r of todays) for (const date of [r.today, new Date(Date.parse(r.today) - 86_400_000).toISOString().slice(0, 10)]) {
      const t = (await w.api('GET', `/api/staff/runs/${r.id}/totals?date=${date}`)).data, on = `run=${r.id}&from=${date}&to=${date}`, p = (await report(w, 'payments', on)).groups[0], c = (await report(w, 'channels', on)).groups[0].total
      const comp = t.tenders.find((x: any) => x.provider === 'comp'), value = t.channels.reduce((n: number, x: any) => n + x.value, 0)
      expect([r.slug, date, t.in, t.refunds, t.net, t.money.net]).toEqual([r.slug, date, p.total.taken, p.total.refunds, p.total.net, p.total.money_in])
      expect([r.slug, date, value, value - t.vouchers_sold.value, t.orders - t.vouchers_sold.count]).toEqual([r.slug, date, t.in, c.taken, c.orders])
      expect([comp.in, comp.net, comp.in_count, comp.worth]).toEqual([0, 0, ...(({ payments, worth }) => [payments, worth])(p.rows.find((x: any) => x.provider === 'comp'))])
      if (date === r.today) expect([r.slug, r.taken]).toEqual([r.slug, t.money.net])
      given += comp.in_count
    }
    expect(given).toBeGreaterThan(0)

    // again: nothing more
    const before = { orders: await count(w, 'orders'), tickets: await count(w, 'tickets'), payments: await count(w, 'payments') }
    expect((await w.api('POST', '/api/admin/ops/example-sales')).data.orders).toBe(0)
    expect(await seedExampleSales(w.db, w.orgId, now)).toBe(0)
    expect({ orders: await count(w, 'orders'), tickets: await count(w, 'tickets'), payments: await count(w, 'payments') }).toEqual(before)
  })

  it('do nothing when the company already has an order', async () => {
    // the exhibition every test starts with is an example one too
    expect((await w.api('GET', '/api/admin/ops/runs')).data.map((r: any) => r.is_example)).toEqual([true])
    await buy(w, order(w))
    expect(await seedExampleSales(w.db, w.orgId, new Date(NOW))).toBe(0)
    expect(await count(w, 'orders')).toBe(1)
  })
})

describe('who may use the back office', () => {
  const GETS = ['/api/admin/ops/runs', '/api/admin/ops/currencies', '/api/admin/ops/reports/sales', '/api/admin/ops/reports/sales.csv', '/api/admin/ops/vouchers', '/api/admin/ops/groups', '/api/admin/ops/partners', '/api/admin/ops/partner-imports']
  const POSTS = ['/api/admin/ops/vouchers', '/api/admin/ops/vouchers/find', '/api/admin/ops/partners', '/api/admin/ops/partner-imports/check', '/api/admin/ops/partner-imports', '/api/admin/ops/example-sales', '/api/admin/ops/groups/grp_x/confirm', '/api/admin/ops/vouchers/vch_x/adjust']
  const everything = async (who: World) => [
    ...await Promise.all(GETS.map(async p => (await who.api('GET', p)).status)),
    ...await Promise.all(POSTS.map(async p => (await who.api('POST', p, {})).status)),
  ]

  it('nobody who is not signed in', async () => {
    const stranger = await makeWorld()
    expect(new Set(await everything(stranger))).toEqual(new Set([401]))
  })
  it('not a box-office account, and only an owner may load the example sales', async () => {
    const other = await makeWorld()
    await createStaff(other.db, other.orgId, { email: 'boxoffice@example.test', name: 'Box Office', role: 'box_office', password: 'another-long-password' })
    expect((await other.api('POST', '/api/auth/login', { email: 'boxoffice@example.test', password: 'another-long-password' })).status).toBe(200)
    expect(new Set(await everything(other))).toEqual(new Set([403]))

    const third = await makeWorld()
    await createStaff(third.db, third.orgId, { email: 'manager@example.test', name: 'Manager', role: 'manager', password: 'another-long-password' })
    expect((await third.api('POST', '/api/auth/login', { email: 'manager@example.test', password: 'another-long-password' })).status).toBe(200)
    expect((await third.api('GET', '/api/admin/ops/reports/sales')).status).toBe(200)
    expect((await third.api('GET', '/api/admin/ops/partners')).status).toBe(200)
    expect((await third.api('POST', '/api/admin/ops/example-sales')).status).toBe(403)
  })
  it('and never another company\'s rows, even by their id', async () => {
    // a second company with a run, a voucher, a partner with an import, and a group request of its own
    const otherOrg = 'org_other'
    await w.db.run(sql`insert into orgs (id, slug, name) values (${otherOrg}, 'other', 'Other Company')`)
    const theirRun = await seedOne(w.db, otherOrg, { ...FIXTURE, slug: 'theirs', name: 'Their Show', promos: [], venue: { ...FIXTURE.venue, city: 'Elsewhere', currency: 'CAD', country: 'CA' } }, 0, new Date(NOW))
    await w.db.run(sql`insert into vouchers (id, org_id, code, currency, initial, balance) values ('vch_theirs', ${otherOrg}, 'GIFT-THEI-RSXX-XXXX', 'CAD', 5000, 5000)`)
    await w.db.run(sql`insert into partners (id, org_id, name, code) values ('ptn_theirs', ${otherOrg}, 'Their Partner', 'THEIRS')`)
    await w.db.run(sql`insert into partner_imports (id, org_id, partner_id, run_id, total, created) values ('imp_theirs', ${otherOrg}, 'ptn_theirs', ${theirRun}, 1, 1)`)
    await w.db.run(sql`insert into tickets (id, org_id, run_id, code, label, access, source, partner_id, import_id) values ('tkt_theirs', ${otherOrg}, ${theirRun}, 'THEIRS-0001', ${sql.json({ en: 'x', es: 'x' })}, 'open', 'partner', 'ptn_theirs', 'imp_theirs')`)
    await w.db.run(sql`insert into group_bookings (id, org_id, run_id, reference, kind, group_name, contact_name, contact_email, size, price_per_head) values ('grp_theirs', ${otherOrg}, ${theirRun}, 'GRP-THEIRS', 'group', 'Their Group', 'Example Guest 9', 'guest9@example.com', 10, 500)`)
    const mine = (await w.api('POST', '/api/admin/ops/partners', { name: 'Mine', code: 'MINE', commission_bps: 0, active: true })).data

    const gets = ['/api/admin/ops/vouchers/vch_theirs', '/api/admin/ops/groups/grp_theirs', '/api/admin/ops/groups/grp_theirs/day?date=2027-03-11', '/api/admin/ops/partners/ptn_theirs', '/api/admin/ops/partner-imports/imp_theirs',
      `/api/admin/ops/reports/sales?run=${theirRun}`, '/api/admin/ops/reports/partners?partner=ptn_theirs', '/api/admin/ops/partner-imports?partner=ptn_theirs']
    for (const path of gets) expect((await w.api('GET', path)).status, path).toBe(404)
    const posts: [string, string, unknown][] = [
      ['POST', '/api/admin/ops/vouchers/vch_theirs/status', { status: 'void' }],
      ['POST', '/api/admin/ops/vouchers/vch_theirs/adjust', { amount: -5000, reason: 'not mine' }],
      ['POST', '/api/admin/ops/groups/grp_theirs/quote', { price_per_head: 1 }],
      ['POST', '/api/admin/ops/groups/grp_theirs/confirm', { date: '2027-03-11', time: '11:00', size: 10, pay: 'comp' }],
      ['POST', '/api/admin/ops/groups/grp_theirs/decline', { note: 'not mine' }],
      ['POST', '/api/admin/ops/groups/grp_theirs/cancel', { note: 'not mine' }],
      ['PATCH', '/api/admin/ops/partners/ptn_theirs', { active: false }],
      ['POST', '/api/admin/ops/partner-imports/imp_theirs/undo', undefined],
      ['POST', '/api/admin/ops/partner-imports/check', { partner_id: 'ptn_theirs', run_id: w.runId, csv: 'code\nABCD-1' }],
      ['POST', '/api/admin/ops/partner-imports', { partner_id: mine.id, run_id: theirRun, csv: 'code\nABCD-1' }],
    ]
    for (const [method, path, body] of posts) expect((await w.api(method, path, body)).status, path).toBe(404)
    // nothing of theirs changed, and none of it is in my lists
    expect(await w.db.one(sql`select balance, status from vouchers where id = 'vch_theirs'`)).toEqual({ balance: 5000, status: 'active' })
    expect(await w.db.one(sql`select status from group_bookings where id = 'grp_theirs'`)).toEqual({ status: 'requested' })
    expect(await w.db.one(sql`select status from tickets where id = 'tkt_theirs'`)).toEqual({ status: 'valid' })
    expect((await w.api('GET', '/api/admin/ops/vouchers')).data).toEqual({ rows: [], total: 0 })
    expect((await w.api('GET', '/api/admin/ops/groups')).data.rows).toEqual([])
    expect((await w.api('GET', '/api/admin/ops/partners')).data.map((p: any) => p.code)).toEqual(['MINE'])
    expect((await w.api('GET', '/api/admin/ops/partner-imports')).data).toEqual([])
    expect((await w.api('GET', '/api/admin/ops/runs')).data.map((r: any) => r.slug)).toEqual([w.slug])
    expect((await w.api('GET', '/api/admin/ops/currencies')).data).toEqual([{ currency: 'USD', country: 'US' }])
    expect((await report(w, 'partners')).rows).toEqual([])
    expect((await report(w, 'vouchers')).rows).toEqual([])
    // their ticket code is still theirs: a list of mine cannot take it
    const taken = await w.api('POST', '/api/admin/ops/partner-imports/check', { partner_id: mine.id, run_id: w.runId, csv: 'code\ntheirs-0001' })
    expect(taken.data).toMatchObject({ created: 0, skipped: 1, problems: [{ row: 2, code: 'THEIRS-0001', problem: 'a ticket with this code already exists' }] })
  })
})
