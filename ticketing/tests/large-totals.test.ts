import { beforeEach, describe, expect, it } from 'vitest'
import { sql } from '../server/db/index'
import { FIXTURE, makeWorld, type World } from './helpers'

// Money is kept in 32-bit whole numbers of the smallest unit. In a currency with large numbers a big group can come to more
// than that holds: whoever types it must be told so, not that something went wrong on our side.

const DAY = '2027-03-11'
const PRICE = 4_200_000   // 42,000 Colombian pesos, which are kept with two decimals
let w: World
let group = ''

beforeEach(async () => {
  const label = { en: 'VAT', es: 'IVA' }
  w = await makeWorld({
    ...FIXTURE,
    venue: { ...FIXTURE.venue, country: 'CO', currency: 'COP', tax: { mode: 'included', rate_bps: 1900, label } },
    run: { ...FIXTURE.run, day_capacity: 600, fee: { per_ticket: 0, display: 'included' } },
    tickets: FIXTURE.tickets.filter(t => t.code === 'day').map(t => ({ ...t, price: PRICE })),
  })
  const asked = await w.api('POST', '/api/groups', { run: w.slug, programme: 'school', group_name: 'Example School', contact_name: 'Example Teacher', contact_email: 'teacher@example.com', size: 600, locale: 'es' })
  expect(asked.status, JSON.stringify(asked.data)).toBe(200)
  await w.signIn()
  group = (await w.api('GET', '/api/admin/ops/groups')).data.rows[0].id
})

const quote = (price_per_head: number) => w.api('POST', `/api/admin/ops/groups/${group}/quote`, { price_per_head })
const confirm = (size: number) => w.api('POST', `/api/admin/ops/groups/${group}/confirm`, { date: DAY, size, pay: 'invoice' })
const count = async (table: 'orders' | 'emails') => (await w.db.one<{ n: number }>(sql`select count(*)::int as n from ${sql.raw(table)}`))!.n

describe('a group that comes to more than an order can hold', () => {
  it('is not quoted, and staff are told why', async () => {
    const before = await count('emails')
    const no = await quote(PRICE + 1)   // 600 x 4,200,001 = 2,520,000,600
    expect([no.status, no.data.error.code]).toEqual([400, 'too_much'])
    expect(no.data.error.message).toMatch(/600 people/)
    // the request is as it was, at the price of the programme they asked for
    expect((await w.api('GET', `/api/admin/ops/groups/${group}`)).data).toMatchObject({ status: 'requested', price_per_head: FIXTURE.programmes[0].price_per_head })
    expect(await count('emails')).toBe(before)
  })

  it('is not booked either, and the same group in two parts is', async () => {
    // a price agreed before this was checked
    await w.db.run(sql`update group_bookings set status = 'quoted', price_per_head = ${PRICE} where id = ${group}`)
    const no = await confirm(600)
    expect([no.status, no.data.error.code]).toEqual([400, 'too_much'])
    expect(await count('orders')).toBe(0)
    expect((await w.api('GET', `/api/admin/ops/groups/${group}`)).data.status).toBe('quoted')
    // the most that fits: 511 x 4,200,000 = 2,146,200,000
    const yes = await confirm(511)
    expect(yes.status, JSON.stringify(yes.data)).toBe(200)
    expect(yes.data.order).toMatchObject({ status: 'paid', total: 2_146_200_000, tickets: 511 })
  })

  it('counts the tax when it is added on top', async () => {
    await w.db.run(sql`update venues set tax = tax || '{"mode": "added"}'::jsonb`)
    expect((await quote(3_500_000)).data.error?.code).toBe('too_much')   // 2,100,000,000, and 19% on top
    expect((await quote(3_000_000)).status).toBe(200)                    // 1,800,000,000, and 19% on top
  })
})

describe('an order that comes to more than an order can hold', () => {
  it('is refused with its price, before any place is taken', async () => {
    await w.db.run(sql`update ticket_types set price = 100000000 where id = ${w.ids.day}`)
    const items = { run_id: w.runId, access: 'day', date: DAY, tickets: [{ id: w.ids.day, qty: 22 }] }
    expect((await w.api('POST', '/api/staff/quote', items)).data.error).toMatchObject({ code: 'too_much' })
    expect((await w.api('POST', '/api/staff/sales', { ...items, tenders: [{ type: 'card_terminal' }] })).data.error).toMatchObject({ code: 'too_much' })
    expect((await w.api('POST', '/api/staff/quote', { ...items, tickets: [{ id: w.ids.day, qty: 21 }] })).data.pricing.total).toBe(2_100_000_000)
  })
})
