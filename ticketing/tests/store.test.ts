// What a guest can do in the store beyond buying a ticket: gift vouchers, moving a booking, finding tickets again, asking about a group visit.
import { beforeEach, describe, expect, it } from 'vitest'
import { sql } from '../server/db/index'
import { translate } from '../shared/i18n/index'
import { buyer, makeWorld, type World } from './helpers'

let w: World
beforeEach(async () => { w = await makeWorld() })

const timed = (w: World, qty: number, extra: Record<string, unknown> = {}) => ({ run: w.slug, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty }], addons: [], buyer, locale: 'en', ...extra })
const left = async (w: World, date: string, time: string) => (await w.api('GET', `/api/runs/${w.slug}/day?date=${date}`)).data.slots.find((s: any) => s.time === time).left
const emails = (w: World, kind?: string) => w.db.query<{ to_email: string; kind: string; subject: string; body_text: string }>(kind ? sql`select to_email, kind, subject, body_text from emails where kind = ${kind} order by created_at` : sql`select to_email, kind, subject, body_text from emails order by created_at`)

async function paidOrder(w: World, input: Record<string, unknown>): Promise<any> {
  const made = await w.api('POST', '/api/orders', input)
  expect(made.status).toBe(200)
  const paid = await w.api('POST', `/api/orders/${made.data.token}/pay`, { outcome: 'approve' })
  expect(paid.data.status).toBe('paid')
  return paid.data
}

async function voucher(w: World, amount = 5000): Promise<{ code: string; token: string }> {
  const made = await w.api('POST', '/api/voucher-orders', { run: w.slug, amount, buyer, locale: 'en', recipient_name: 'Friend', recipient_email: 'friend@example.com', message: 'Enjoy' })
  expect(made.status).toBe(200)
  const paid = await w.api('POST', `/api/orders/${made.data.token}/pay`, { outcome: 'approve' })
  return { code: paid.data.voucher.code, token: made.data.token }
}

describe('gift vouchers', () => {
  it('are sold at face value, with no fee and no tax, and exist only once paid for', async () => {
    const made = await w.api('POST', '/api/voucher-orders', { run: w.slug, amount: 5000, buyer, locale: 'en', recipient_name: 'Friend', recipient_email: 'friend@example.com', message: 'Enjoy' })
    expect(made.data).toMatchObject({ kind: 'voucher', status: 'pending', voucher: null })
    expect(made.data.pricing).toMatchObject({ total: 5000, fees: 0, tax: 0 })
    const paid = await w.api('POST', `/api/orders/${made.data.token}/pay`, { outcome: 'approve' })
    expect(paid.data.voucher).toMatchObject({ currency: 'USD', initial: 5000, balance: 5000, status: 'active', recipient_name: 'Friend', recipient_email: 'friend@example.com', message: 'Enjoy' })
    expect(paid.data.voucher.code).toMatch(/^GIFT-/)
    // the friend gets the voucher, the buyer gets a receipt
    expect((await emails(w, 'voucher')).map(e => e.to_email)).toEqual(['friend@example.com'])
    expect((await emails(w, 'voucher_receipt')).map(e => e.to_email)).toEqual([buyer.email])
  })

  it('only come in the amounts on offer', async () => {
    const odd = await w.api('POST', '/api/voucher-orders', { run: w.slug, amount: 1234, buyer, locale: 'en', recipient_name: 'Friend', recipient_email: 'friend@example.com' })
    expect(odd.status).toBe(400)
    expect(odd.data.error.code).toBe('amount')
  })

  it('pay for part of an order, and the rest goes on the card', async () => {
    const v = await voucher(w, 2500)
    const order = (await w.api('POST', '/api/orders', timed(w, 2))).data        // 4000 + 400 fee + 440 tax = 4840
    expect(order.pricing.total).toBe(4840)
    const paid = await w.api('POST', `/api/orders/${order.token}/pay`, { outcome: 'approve', vouchers: [v.code] })
    expect(paid.data.status).toBe('paid')
    expect(paid.data.payments.map((p: any) => [p.provider, p.amount])).toEqual([['voucher', 2500], ['practice', 2340]])
    const check = await w.api('POST', '/api/vouchers/check', { code: v.code })
    expect(check.data.error.code).toBe('voucher_empty')
  })

  it('cannot be bought with another gift voucher, as at the box office', async () => {
    const v = await voucher(w, 5000)
    const second = (await w.api('POST', '/api/voucher-orders', { run: w.slug, amount: 2500, buyer, locale: 'en', recipient_name: 'Friend', recipient_email: 'friend@example.com' })).data
    const no = await w.api('POST', `/api/orders/${second.token}/pay`, { outcome: 'approve', vouchers: [v.code] })
    expect([no.status, no.data.error.code]).toEqual([400, 'voucher_for_voucher'])
    // nothing was taken off the first, and the second is still waiting for its money
    expect((await w.api('POST', '/api/vouchers/check', { code: v.code })).data.balance).toBe(5000)
    expect((await w.api('GET', `/api/orders/${second.token}`)).data).toMatchObject({ status: 'pending', voucher: null })
    expect((await w.api('POST', `/api/orders/${second.token}/pay`, { outcome: 'approve' })).data.voucher).toMatchObject({ balance: 2500 })
  })

  it('keep what is not spent for next time', async () => {
    const v = await voucher(w, 5000)
    const order = (await w.api('POST', '/api/orders', timed(w, 1))).data        // 2000 + 200 + 220 = 2420
    const paid = await w.api('POST', `/api/orders/${order.token}/pay`, { outcome: 'approve', vouchers: [v.code] })
    expect(paid.data.payments.map((p: any) => [p.provider, p.amount])).toEqual([['voucher', 2420]])
    expect((await w.api('POST', '/api/vouchers/check', { code: v.code, currency: 'USD' })).data).toMatchObject({ balance: 2580, currency: 'USD' })
  })

  it('can be typed in small letters, with spaces, or without the dashes', async () => {
    const v = await voucher(w)
    for (const typed of [` ${v.code.toLowerCase().replace(/-/g, ' ')} `, v.code.replace(/-/g, ''), v.code.slice(5).toLowerCase()]) {
      expect((await w.api('POST', '/api/vouchers/check', { code: typed })).data, typed).toMatchObject({ code: v.code, balance: 5000 })
    }
  })

  it('are refused when the code is wrong or the exhibition is priced in other money', async () => {
    const v = await voucher(w)
    expect((await w.api('POST', '/api/vouchers/check', { code: 'GIFT-AAAA-BBBB-CCCC' })).data.error.code).toBe('voucher_unknown')
    expect((await w.api('POST', '/api/vouchers/check', { code: v.code, currency: 'EUR' })).data.error.code).toBe('voucher_currency')
  })

  it('leave the order unpaid, and themselves untouched, when another code on the order is wrong', async () => {
    const v = await voucher(w, 2500)
    const order = (await w.api('POST', '/api/orders', timed(w, 2))).data        // 4840: more than the voucher, so the second code is needed
    const bad = await w.api('POST', `/api/orders/${order.token}/pay`, { outcome: 'approve', vouchers: [v.code, 'GIFT-AAAA-BBBB-CCCC'] })
    expect(bad.data.error.code).toBe('voucher_unknown')
    expect((await w.api('GET', `/api/orders/${order.token}`)).data.status).toBe('pending')
    expect((await w.api('POST', '/api/vouchers/check', { code: v.code })).data.balance).toBe(2500)
  })

  it('cannot be spent twice by pressing pay twice', async () => {
    const v = await voucher(w, 2500)
    const order = (await w.api('POST', '/api/orders', timed(w, 1))).data
    const [a, b] = await Promise.all([1, 2].map(() => w.api('POST', `/api/orders/${order.token}/pay`, { outcome: 'approve', vouchers: [v.code] })))
    expect([a.data.status, b.data.status]).toEqual(['paid', 'paid'])
    expect((await w.api('POST', '/api/vouchers/check', { code: v.code })).data.balance).toBe(80)
    const taken = await w.db.one<{ n: number }>(sql`select count(*)::int as n from payments where kind = 'charge' and status = 'succeeded' and provider = 'voucher'`)
    expect(taken?.n).toBe(1)
  })
})

describe('moving a booking', () => {
  it('lets a guest move to another time: the tickets keep their codes and the old places go back on sale', async () => {
    const order = await paidOrder(w, timed(w, 2))
    expect(order.can_move).toBe(true)
    expect(order.move_until).toBe('2027-03-10T11:00:00.000Z')                    // a day before the visit
    expect(await left(w, '2027-03-11', '11:00')).toBe(3)
    const moved = await w.api('POST', `/api/orders/${order.token}/move`, { date: '2027-03-12', time: '15:30' })
    expect(moved.data).toMatchObject({ visit_date: '2027-03-12', visit_time: '15:30', status: 'paid' })
    expect(moved.data.tickets.map((t: any) => t.code).sort()).toEqual(order.tickets.map((t: any) => t.code).sort())
    expect(moved.data.tickets.every((t: any) => t.visit_date === '2027-03-12' && t.visit_time === '15:30')).toBe(true)
    expect(await left(w, '2027-03-11', '11:00')).toBe(5)
    expect(await left(w, '2027-03-12', '15:30')).toBe(3)
    expect((await emails(w, 'moved')).map(e => e.to_email)).toEqual([buyer.email])
  })

  it('does not let a guest move to a day that costs more', async () => {
    const order = await paidOrder(w, timed(w, 1))                                // a Thursday at 2000
    const moved = await w.api('POST', `/api/orders/${order.token}/move`, { date: '2027-03-13', time: '11:00' })   // a Saturday at 2500
    expect(moved.status).toBe(409)
    expect(moved.data.error.code).toBe('costs_more')
    expect((await w.api('GET', `/api/orders/${order.token}`)).data).toMatchObject({ visit_date: '2027-03-11', visit_time: '11:00' })
  })

  it('lets a guest move to a cheaper day without giving money back, and says both before they choose', async () => {
    const order = await paidOrder(w, timed(w, 1, { date: '2027-03-13' }))        // Saturday, 2500
    const moved = await w.api('POST', `/api/orders/${order.token}/move`, { date: '2027-03-15', time: '11:00' })
    expect(moved.data).toMatchObject({ visit_date: '2027-03-15', paid: order.paid, refunded: 0 })
    expect(translate('en', 'move.text')).toContain('at the same price or lower. We do not pay back the difference.')
    expect(translate('es', 'move.text')).toContain('al mismo precio o más barato. No devolvemos la diferencia.')
  })

  it('stops a day before the visit', async () => {
    const order = await paidOrder(w, timed(w, 1))
    w.setNow('2027-03-10T11:00:01Z')
    expect((await w.api('GET', `/api/orders/${order.token}`)).data.can_move).toBe(false)
    const moved = await w.api('POST', `/api/orders/${order.token}/move`, { date: '2027-03-12', time: '11:00' })
    expect(moved.data.error.code).toBe('too_late')
  })

  it('needs room at the new time, and a time the doors are open', async () => {
    await paidOrder(w, timed(w, 4, { date: '2027-03-12', time: '12:00' }))
    const order = await paidOrder(w, timed(w, 2))
    expect((await w.api('POST', `/api/orders/${order.token}/move`, { date: '2027-03-12', time: '12:00' })).data.error.code).toBe('sold_out')
    expect((await w.api('POST', `/api/orders/${order.token}/move`, { date: '2027-03-14', time: '12:00' })).data.error.code).toBe('closed')
    expect((await w.api('POST', `/api/orders/${order.token}/move`, { date: '2027-03-12', time: '12:10' })).data.error.code).toBe('no_such_time')
    expect((await w.api('POST', `/api/orders/${order.token}/move`, { date: '2027-03-09', time: '12:00' })).data.error.code).toBe('past')
    // nothing moved, and nothing leaked: the places are where they were
    expect(await left(w, '2027-03-11', '11:00')).toBe(3)
    expect(await left(w, '2027-03-12', '12:00')).toBe(1)
  })

  it('moves a day ticket to another day, and has nothing to move for an any-day ticket', async () => {
    const day = await paidOrder(w, { run: w.slug, access: 'day', date: '2027-03-11', tickets: [{ id: w.ids.day, qty: 2 }], addons: [], buyer, locale: 'en' })
    const moved = await w.api('POST', `/api/orders/${day.token}/move`, { date: '2027-03-16' })
    expect(moved.data).toMatchObject({ visit_date: '2027-03-16', visit_time: null })
    const open = await paidOrder(w, { run: w.slug, access: 'open', tickets: [{ id: w.ids.flex, qty: 1 }], addons: [], buyer, locale: 'en' })
    expect(open.can_move).toBe(false)
    expect((await w.api('POST', `/api/orders/${open.token}/move`, { date: '2027-03-16' })).data.error.code).toBe('cannot_move')
  })

  it('is not offered for an order that was never paid', async () => {
    const order = (await w.api('POST', '/api/orders', timed(w, 1))).data
    expect(order.can_move).toBe(false)
    expect((await w.api('POST', `/api/orders/${order.token}/move`, { date: '2027-03-12', time: '11:00' })).data.error.code).toBe('cannot_move')
  })
})

describe('an order that is over', () => {
  it('cannot be paid after the guest cancelled it', async () => {
    const order = (await w.api('POST', '/api/orders', timed(w, 2))).data
    expect((await w.api('POST', `/api/orders/${order.token}/cancel`)).data.status).toBe('cancelled')
    expect(await left(w, '2027-03-11', '11:00')).toBe(5)
    const pay = await w.api('POST', `/api/orders/${order.token}/pay`, { outcome: 'approve' })
    expect(pay.status).toBe(409)
    expect(pay.data.error.code).toBe('order_closed')
  })

  it('stays paid when someone presses cancel afterwards', async () => {
    const order = await paidOrder(w, timed(w, 1))
    const after = await w.api('POST', `/api/orders/${order.token}/cancel`)
    expect(after.data.status).toBe('paid')
    expect(after.data.tickets).toHaveLength(1)
  })
})

describe('finding tickets again', () => {
  it('always gives the same answer, and emails the links only to the address that booked', async () => {
    const order = await paidOrder(w, timed(w, 1))
    const known = await w.api('POST', '/api/find', { email: buyer.email.toUpperCase(), locale: 'en' })
    const unknown = await w.api('POST', '/api/find', { email: 'nobody@example.com', locale: 'en' })
    expect(known.data).toEqual(unknown.data)
    expect(known.status).toBe(unknown.status)
    const sent = await emails(w, 'find')
    expect(sent.find(e => e.to_email === buyer.email)?.body_text).toContain(`/o/${order.token}`)
    expect(sent.find(e => e.to_email === 'nobody@example.com')?.body_text).not.toContain('/o/')
  })

  it('does not let one address be flooded with emails', async () => {
    const codes: number[] = []
    for (let i = 0; i < 5; i++) codes.push((await w.api('POST', '/api/find', { email: buyer.email, locale: 'en' })).status)
    expect(codes).toEqual([200, 200, 200, 429, 429])
    expect(await emails(w, 'find')).toHaveLength(3)
  })

  it('sends the confirmation again when asked, a few times at most', async () => {
    const order = await paidOrder(w, timed(w, 1))
    const before = (await emails(w, 'confirmation')).length
    const codes: number[] = []
    for (let i = 0; i < 4; i++) codes.push((await w.api('POST', `/api/orders/${order.token}/resend`)).status)
    expect(codes).toEqual([200, 200, 200, 429])
    expect((await emails(w, 'confirmation')).length).toBe(before + 3)
  })
})

describe('a ticket on its own', () => {
  it('opens from the address in its QR code, and from the bare code', async () => {
    const order = await paidOrder(w, timed(w, 1))
    const code = order.tickets[0].code
    const page = await w.api('GET', `/api/tickets/${code}`)
    expect(page.data).toMatchObject({ order_number: order.number, ticket: { code, status: 'valid', visit_date: '2027-03-11', visit_time: '11:00' }, run: { slug: w.slug } })
    expect((await w.api('GET', `/api/tickets/${encodeURIComponent(`http://test/t/${code}`)}`)).data.ticket.code).toBe(code)
    expect((await w.api('GET', '/api/tickets/NOTATICKET')).status).toBe(404)
  })

  it('has a QR picture for emails', async () => {
    const order = await paidOrder(w, timed(w, 1))
    const png = await w.api('GET', `/api/tickets/${order.tickets[0].code}/qr.png`)
    expect(png.headers.get('content-type')).toBe('image/png')
    expect(new Uint8Array(png.data).slice(1, 4)).toEqual(new Uint8Array([0x50, 0x4e, 0x47]))
  })

  it('goes into a calendar at the right moment', async () => {
    const order = await paidOrder(w, timed(w, 1))
    const res = await w.app.fetch(new Request(`http://test/api/orders/${order.token}/calendar.ics`))
    expect(res.headers.get('content-type')).toContain('text/calendar')
    const ics = await res.text()
    expect(ics).toContain('DTSTART:20270311T110000Z')
    expect(ics).toContain('DTEND:20270311T120000Z')                              // the fixture's visit takes an hour
    expect(ics).toContain('SUMMARY:Test Show')
  })
})

describe('asking about a group visit', () => {
  const ask = (extra: Record<string, unknown> = {}) => ({ run: w.slug, programme: 'school', group_name: 'Hill School', contact_name: 'Sam Teacher', contact_email: 'sam@example.com', size: 24, preferred_date: '2027-04-01', preferred_time: '10:30', notes: 'Year 5', locale: 'en', ...extra })

  it('gives a reference, emails the teacher, and waits for the team', async () => {
    const res = await w.api('POST', '/api/groups', ask())
    expect(res.status).toBe(200)
    expect(res.data.reference).toMatch(/^GRP-/)
    const row = await w.db.one<{ status: string; size: number; group_name: string; kind: string }>(sql`select status, size, group_name, kind from group_bookings where reference = ${res.data.reference}`)
    expect(row).toMatchObject({ status: 'requested', size: 24, group_name: 'Hill School', kind: 'school' })
    expect((await emails(w, 'group')).map(e => e.to_email)).toEqual(['sam@example.com'])
    // asking sells nothing and holds nothing
    expect(await left(w, '2027-04-01', '10:30')).toBe(5)
  })

  it('says so when the group is too small, or the visit is not one on offer', async () => {
    const small = await w.api('POST', '/api/groups', ask({ size: 4 }))
    expect(small.data.error).toMatchObject({ code: 'too_small', fields: { size: 'at least 10' } })
    expect((await w.api('POST', '/api/groups', ask({ programme: 'nope' }))).data.error.code).toBe('unknown_programme')
    expect((await w.api('POST', '/api/groups', ask({ contact_email: 'not-an-email' }))).data.error.code).toBe('invalid')
  })
})
