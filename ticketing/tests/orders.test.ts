import { beforeEach, describe, expect, it } from 'vitest'
import { sql } from '../server/db/index'
import { moveOrder, refundOrder, settleOrder } from '../server/domain/orders'
import { buyer, makeWorld, type World } from './helpers'

let w: World
beforeEach(async () => { w = await makeWorld() })

const timed = (w: World, qty: number, extra: Record<string, unknown> = {}) => ({ run: w.slug, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty }], addons: [], buyer, locale: 'en', ...extra })
const left = async (w: World, date = '2027-03-11', time = '11:00') => (await w.api('GET', `/api/runs/${w.slug}/day?date=${date}`)).data.slots.find((s: any) => s.time === time).left

describe('the catalogue', () => {
  it('lists the exhibition with its cheapest single ticket', async () => {
    const { data } = await w.api('GET', '/api/runs')
    expect(data).toHaveLength(1)
    expect(data[0]).toMatchObject({ slug: w.slug, name: 'Test Show', from_price: 1000, currency: 'USD', state: 'open', access: ['timed', 'day', 'open'], is_example: true })
  })
  it('shows entry times from opening until an hour before closing, and none on a closed day', async () => {
    const day = (await w.api('GET', `/api/runs/${w.slug}/day?date=2027-03-11`)).data
    expect(day.slots[0].time).toBe('10:00')
    expect(day.slots.at(-1).time).toBe('17:00')
    expect(day.slots).toHaveLength(15)
    expect(day.day).toMatchObject({ left: 8, state: 'available' })
    const sunday = (await w.api('GET', `/api/runs/${w.slug}/day?date=2027-03-14`)).data
    expect(sunday.slots).toHaveLength(0)
  })
  it('charges the weekend price on a Saturday', async () => {
    const sat = (await w.api('GET', `/api/runs/${w.slug}/day?date=2027-03-13`)).data
    expect(sat.prices[w.ids.adult]).toBe(2500)
    expect(sat.prices[w.ids.child]).toBe(1000)
  })
  it('marks past and closed days in the month view', async () => {
    const cal = (await w.api('GET', `/api/runs/${w.slug}/calendar?access=timed&month=2027-03`)).data
    const state = (d: string) => cal.days.find((x: any) => x.date === d).state
    expect(state('2027-03-09')).toBe('past')
    expect(state('2027-03-10')).toBe('available')
    expect(state('2027-03-14')).toBe('closed')
    expect(cal.first_available).toBe('2027-03-10')
  })
  it('does not show an entry time that has started', async () => {
    w.setNow('2027-03-10T11:10:00Z')
    const day = (await w.api('GET', `/api/runs/${w.slug}/day?date=2027-03-10`)).data
    expect(day.slots.find((s: any) => s.time === '11:00').state).toBe('past')
    expect(day.slots.find((s: any) => s.time === '11:30').state).toBe('available')
  })
})

describe('prices', () => {
  it('adds the booking fee and the tax on top, once, on the whole order', async () => {
    const { data } = await w.api('POST', '/api/quote', { run: w.slug, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty: 2 }, { id: w.ids.child, qty: 1 }], addons: [{ id: w.ids.photo, qty: 1 }] })
    // tickets 5000 + photo 1200 = 6200; fee 3 x 200 = 600; tax 10% of 6800 = 680
    expect(data.pricing).toMatchObject({ subtotal: 6200, fees: 600, tax: 680, total: 7480, places: 3, discount: 0 })
  })
  it('takes a promo code off tickets only', async () => {
    const { data } = await w.api('POST', '/api/quote', { run: w.slug, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty: 2 }], addons: [{ id: w.ids.photo, qty: 1 }], promo: 'test10' })
    // 10% of 4000 = 400 off; taxable = 4000 + 1200 - 400 + 400 fee = 5200; tax 520
    expect(data.pricing).toMatchObject({ discount: 400, tax: 520, total: 5720 })
    expect(data.promo_problem).toBeNull()
  })
  it('says why a promo code does not work', async () => {
    const { data } = await w.api('POST', '/api/quote', { run: w.slug, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty: 1 }], promo: 'NOPE' })
    expect(data.promo_problem).toBe('unknown')
    expect(data.pricing.discount).toBe(0)
  })
  it('refuses tickets of different kinds in one order, and dates the doors are shut', async () => {
    const mixed = await w.api('POST', '/api/quote', { run: w.slug, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty: 1 }, { id: w.ids.day, qty: 1 }] })
    expect(mixed.status).toBe(400)
    const closed = await w.api('POST', '/api/quote', { run: w.slug, access: 'timed', date: '2027-03-14', time: '11:00', tickets: [{ id: w.ids.adult, qty: 1 }] })
    expect(closed.data.error.code).toBe('closed')
    const odd = await w.api('POST', '/api/quote', { run: w.slug, access: 'timed', date: '2027-03-11', time: '11:07', tickets: [{ id: w.ids.adult, qty: 1 }] })
    expect(odd.data.error.code).toBe('no_such_time')
  })
})

describe('buying', () => {
  it('holds the places, then turns them into tickets when paid', async () => {
    const order = (await w.api('POST', '/api/orders', timed(w, 2))).data
    expect(order).toMatchObject({ status: 'pending', tickets: [], visit_date: '2027-03-11', visit_time: '11:00' })
    expect(order.hold_expires_at).toBe('2027-03-10T09:10:00.000Z')
    expect(await left(w)).toBe(3)
    const paid = (await w.api('POST', `/api/orders/${order.token}/pay`, { outcome: 'approve' })).data
    expect(paid.status).toBe('paid')
    expect(paid.tickets).toHaveLength(2)
    expect(paid.tickets[0]).toMatchObject({ status: 'valid', visit_time: '11:00', admits: 1 })
    expect(paid.tickets[0].code).toMatch(/^[A-Z2-9]{16}$/)
    expect(paid.paid).toBe(paid.pricing.total)
    expect(await left(w)).toBe(3)
    const mail = await w.db.query(sql`select to_email, kind, subject, html from emails`)
    expect(mail).toHaveLength(1)
    expect(mail[0]).toMatchObject({ to_email: 'guest@example.com', kind: 'confirmation' })
    expect(mail[0].html).toContain(paid.tickets[0].code)
  })
  it('pays once even when the pay button is pressed twice', async () => {
    const order = (await w.api('POST', '/api/orders', timed(w, 1))).data
    const [a, b] = await Promise.all([w.api('POST', `/api/orders/${order.token}/pay`, { outcome: 'approve' }), w.api('POST', `/api/orders/${order.token}/pay`, { outcome: 'approve' })])
    expect(a.status).toBe(200); expect(b.status).toBe(200)
    expect((await w.db.query(sql`select id from tickets`))).toHaveLength(1)
    expect((await w.db.query(sql`select id from payments where status = 'succeeded'`))).toHaveLength(1)
    expect(await left(w)).toBe(4)
  })
  it('never sells more places than there are, however many people ask at once', async () => {
    const tries = await Promise.all(Array.from({ length: 12 }, () => w.api('POST', '/api/orders', timed(w, 1))))
    expect(tries.filter(t => t.status === 200)).toHaveLength(5)
    expect(tries.filter(t => t.status === 409 && t.data.error.code === 'sold_out')).toHaveLength(7)
    expect(await left(w)).toBe(0)
    const day = (await w.api('GET', `/api/runs/${w.slug}/day?date=2027-03-11`)).data
    expect(day.slots.find((s: any) => s.time === '11:00').state).toBe('sold_out')
  })
  it('counts a family ticket as four places', async () => {
    const fam = await w.api('POST', '/api/orders', { ...timed(w, 0), tickets: [{ id: w.ids.family, qty: 1 }] })
    expect(fam.data.pricing.places).toBe(4)
    expect(await left(w)).toBe(1)
    expect((await w.api('POST', '/api/orders', timed(w, 2))).status).toBe(409)
    const paid = (await w.api('POST', `/api/orders/${fam.data.token}/pay`, { outcome: 'approve' })).data
    expect(paid.tickets).toHaveLength(1)
    expect(paid.tickets[0].admits).toBe(4)
  })
  it('puts the places back on sale when the time to pay runs out', async () => {
    const order = (await w.api('POST', '/api/orders', timed(w, 5))).data
    expect(await left(w)).toBe(0)
    w.setNow('2027-03-10T09:11:00Z')
    expect(await left(w)).toBe(5)
    expect((await w.api('GET', `/api/orders/${order.token}`)).data.status).toBe('expired')
  })
  it('still lets a late payer through if the places are free, and not if they have gone', async () => {
    const slow = (await w.api('POST', '/api/orders', timed(w, 3))).data
    w.setNow('2027-03-10T09:11:00Z')
    expect(await left(w)).toBe(5)
    const ok = await w.api('POST', `/api/orders/${slow.token}/pay`, { outcome: 'approve' })
    expect(ok.data.status).toBe('paid')
    expect(await left(w)).toBe(2)

    const slow2 = (await w.api('POST', '/api/orders', timed(w, 2))).data
    w.setNow('2027-03-10T09:30:00Z')
    const quick = (await w.api('POST', '/api/orders', timed(w, 2))).data
    await w.api('POST', `/api/orders/${quick.token}/pay`, { outcome: 'approve' })
    const late = await w.api('POST', `/api/orders/${slow2.token}/pay`, { outcome: 'approve' })
    expect(late.status).toBe(409)
    expect(late.data.error.code).toBe('hold_expired')
    expect(await left(w)).toBe(0)
  })
  it('charges nothing when the practice card is declined, and the order can be tried again', async () => {
    const order = (await w.api('POST', '/api/orders', timed(w, 1))).data
    const no = await w.api('POST', `/api/orders/${order.token}/pay`, { outcome: 'decline' })
    expect(no.status).toBe(402)
    expect((await w.api('GET', `/api/orders/${order.token}`)).data.status).toBe('pending')
    expect((await w.api('POST', `/api/orders/${order.token}/pay`, { outcome: 'approve' })).data.status).toBe('paid')
  })
  it('gives the places back when a guest gives up', async () => {
    const order = (await w.api('POST', '/api/orders', timed(w, 2))).data
    const gone = await w.api('POST', `/api/orders/${order.token}/cancel`)
    expect(gone.data.status).toBe('cancelled')
    expect(await left(w)).toBe(5)
  })
  it('sells day tickets and open tickets from their own pools', async () => {
    const day = await w.api('POST', '/api/orders', { run: w.slug, access: 'day', date: '2027-03-11', tickets: [{ id: w.ids.day, qty: 8 }], addons: [], buyer, locale: 'en' })
    expect(day.status).toBe(200)
    expect(day.data.visit_time).toBeNull()
    expect((await w.api('POST', '/api/orders', { run: w.slug, access: 'day', date: '2027-03-11', tickets: [{ id: w.ids.day, qty: 1 }], addons: [], buyer, locale: 'en' })).status).toBe(409)
    expect(await left(w)).toBe(5)
    const flex = await w.api('POST', '/api/orders', { run: w.slug, access: 'open', tickets: [{ id: w.ids.flex, qty: 2 }], addons: [], buyer, locale: 'en' })
    const paid = (await w.api('POST', `/api/orders/${flex.data.token}/pay`, { outcome: 'approve' })).data
    expect(paid.tickets[0]).toMatchObject({ access: 'open', visit_date: null })
    expect((await w.api('GET', `/api/runs/${w.slug}/day?date=2027-03-11`)).data.open.left).toBe(48)
  })
  it('refuses a date that has passed and an entry time that has started', async () => {
    expect((await w.api('POST', '/api/orders', timed(w, 1, { date: '2027-03-09' }))).data.error.code).toBe('past')
    w.setNow('2027-03-10T11:00:00Z')
    expect((await w.api('POST', '/api/orders', timed(w, 1, { date: '2027-03-10', time: '11:00' }))).data.error.code).toBe('past')
    expect((await w.api('POST', '/api/orders', timed(w, 1, { date: '2027-03-10', time: '11:30' }))).status).toBe(200)
  })
  it('asks for a real name and email', async () => {
    const r = await w.api('POST', '/api/orders', timed(w, 1, { buyer: { name: '', email: 'nope' } }))
    expect(r.status).toBe(400)
    expect(r.data.error.fields).toHaveProperty('buyer.email')
  })
  it('counts a promo code as used only when the order is paid', async () => {
    const order = (await w.api('POST', '/api/orders', timed(w, 2, { promo: 'FIVER' }))).data
    expect(order.pricing.discount).toBe(500)
    expect((await w.db.one<{ used: number }>(sql`select used from promo_codes where code = 'FIVER'`))!.used).toBe(0)
    await w.api('POST', `/api/orders/${order.token}/pay`, { outcome: 'approve' })
    expect((await w.db.one<{ used: number }>(sql`select used from promo_codes where code = 'FIVER'`))!.used).toBe(1)
  })
  it('keeps one guest out of another guest\'s order', async () => {
    expect((await w.api('GET', '/api/orders/not-a-real-token')).status).toBe(404)
  })
  it('lists tickets the way they were bought, every one of a kind together, and the same each time they are shown', async () => {
    const order = (await w.api('POST', '/api/orders', { ...timed(w, 0), tickets: [{ id: w.ids.child, qty: 2 }, { id: w.ids.adult, qty: 2 }] })).data
    const paid = (await w.api('POST', `/api/orders/${order.token}/pay`, { outcome: 'approve' })).data
    const kinds: string[] = paid.pricing.lines.filter((l: any) => l.kind === 'ticket').map((l: any) => l.name.en)
    expect(kinds).toHaveLength(2)
    expect(paid.tickets.map((t: any) => t.label.en)).toEqual([kinds[0], kinds[0], kinds[1], kinds[1]])
    const codes: string[] = paid.tickets.map((t: any) => t.code)
    expect(codes.slice(0, 2)).toEqual([...codes.slice(0, 2)].sort())
    expect(codes.slice(2)).toEqual([...codes.slice(2)].sort())
    expect((await w.api('GET', `/api/orders/${order.token}`)).data.tickets.map((t: any) => t.code)).toEqual(codes)
    // the confirmation email lists them the same way
    const mail = (await w.db.one<{ html: string }>(sql`select html from emails where kind = 'confirmation'`))!
    const at = codes.map(c => mail.html.indexOf(c))
    expect(at.every(i => i >= 0)).toBe(true)
    expect(at).toEqual([...at].sort((x, y) => x - y))
  })
  it('does not take a date that is not in the calendar', async () => {
    for (const date of ['2027-02-31', '2027-13-01', '2027-00-10', '2027-04-31']) {
      const res = await w.api('POST', '/api/quote', { run: w.slug, access: 'timed', date, time: '11:00', tickets: [{ id: w.ids.adult, qty: 1 }] })
      expect(res.status, date).toBe(400)
    }
    expect((await w.api('GET', `/api/runs/${w.slug}/day?date=2027-02-31`)).status).toBe(400)
  })
  it('keeps one company out of another company\'s orders, in the order rules themselves', async () => {
    const order = (await w.api('POST', '/api/orders', timed(w, 1))).data
    const row = (await w.db.one<{ id: string }>(sql`select id from orders where token = ${order.token}`))!
    const who = { now: new Date('2027-03-10T09:01:00Z'), actor: 'test', baseUrl: 'http://test', practice: true, holdMinutes: 10 }
    const stranger = { ...who, orgId: 'org_someone_else' }
    await expect(settleOrder(w.db, row.id, [{ provider: 'practice' }], stranger)).rejects.toMatchObject({ status: 404 })
    expect((await w.api('GET', `/api/orders/${order.token}`)).data.status).toBe('pending')
    // the company the order belongs to can pay for it
    expect((await settleOrder(w.db, row.id, [{ provider: 'practice' }], { ...who, orgId: w.orgId })).status).toBe('paid')
    await expect(moveOrder(w.db, row.id, { date: '2027-03-12', time: '11:00' }, { ...stranger, byStaff: true })).rejects.toMatchObject({ status: 404 })
    await expect(refundOrder(w.db, row.id, { reason: 'test' }, stranger)).rejects.toMatchObject({ status: 404 })
    expect((await w.api('GET', `/api/orders/${order.token}`)).data).toMatchObject({ status: 'paid', visit_date: '2027-03-11', refunded: 0 })
  })
})

describe('photo packages bought with a ticket', () => {
  it('become something the booth can look up and use', async () => {
    const order = (await w.api('POST', '/api/orders', timed(w, 1, { addons: [{ id: w.ids.photo, qty: 2 }, { id: w.ids.guide, qty: 1 }] }))).data
    const paid = (await w.api('POST', `/api/orders/${order.token}/pay`, { outcome: 'approve' })).data
    expect(paid.packages).toHaveLength(1)
    expect(paid.packages[0]).toMatchObject({ qty: 2, used: 0, prints: 1, digital: true })
  })
})
