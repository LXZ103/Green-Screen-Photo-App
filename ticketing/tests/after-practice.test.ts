import { beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../server/app'
import { loadConfig } from '../server/config'
import type { OrderView } from '../shared/api'
import { sql } from '../server/db/index'
import { migrate } from '../server/db/schema'
import { buyer, makeWorld, OWNER, type World } from './helpers'

// In practice mode anyone can "pay" with a pretend card. The day the same database goes live, what was made that way must be worth nothing,
// and must not stand in the way of real guests: it keeps no places and is in no count.

let w: World
beforeEach(async () => { w = await makeWorld() })

const NOW = new Date('2027-03-10T10:00:00Z')
type Call = (method: string, path: string, body?: unknown) => Promise<{ status: number; data: any }>

/** the same database with practice mode off, and the owner signed in */
async function goLive(w: World): Promise<Call> {
  const live = createApp(w.db, { ...loadConfig({ PRACTICE_MODE: 'false' }), seedExamples: false }, { now: () => NOW })
  await live.ready()
  let cookie = ''
  const call: Call = async (method, path, body) => {
    const res = await live.fetch(new Request('http://test' + path, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) }), { ip: '10.0.0.3' })
    cookie = res.headers.getSetCookie()[0]?.split(';')[0] ?? cookie
    return { status: res.status, data: await res.json() }
  }
  expect((await call('POST', '/api/auth/login', OWNER)).status).toBe(200)
  return call
}

/** a gift voucher bought in the store with the pretend card */
async function practiceVoucher(w: World): Promise<{ code: string; token: string }> {
  const made = await w.api('POST', '/api/voucher-orders', { run: w.slug, amount: 5000, buyer, locale: 'en', recipient_name: 'Example Friend', recipient_email: 'friend@example.com' })
  const paid = await w.api('POST', `/api/orders/${made.data.token}/pay`, { outcome: 'approve' })
  expect(paid.data.status).toBe('paid')
  return { code: paid.data.voucher.code, token: made.data.token }
}
const adultsFor = (w: World, tenders: unknown[]) => ({ run_id: w.runId, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty: 1 }], tenders })
/** a visit booked in the store and paid for with the pretend card */
async function practiceVisit(w: World, visit: Record<string, unknown>): Promise<OrderView> {
  const made = await w.api('POST', '/api/orders', { run: w.slug, access: 'timed', date: '2027-03-11', time: '11:00', addons: [], buyer, locale: 'en', ...visit })
  const paid = await w.api('POST', `/api/orders/${made.data.token}/pay`, { outcome: 'approve' })
  expect(paid.data.status, JSON.stringify(paid.data)).toBe('paid')
  return paid.data
}

describe('a gift voucher bought in practice mode', () => {
  it('can be spent while practice mode is on', async () => {
    const { code } = await practiceVoucher(w)
    await w.signIn()
    expect((await w.api('POST', '/api/staff/vouchers/check', { code })).data.balance).toBe(5000)
    expect((await w.api('POST', '/api/staff/sales', adultsFor(w, [{ type: 'voucher', code }]))).status).toBe(200)
  })

  it('is worth nothing once practice mode is off, and staff are told why', async () => {
    const { code } = await practiceVoucher(w)
    const live = await goLive(w)
    const sale = await live('POST', '/api/staff/sales', adultsFor(w, [{ type: 'voucher', code }]))
    expect([sale.status, sale.data.error?.code]).toEqual([400, 'voucher_unknown'])
    expect(sale.data.error.message).toMatch(/practice mode/)
    expect((await live('POST', '/api/staff/vouchers/check', { code })).data.error?.message).toMatch(/practice mode/)
    // a guest who looks up what is left on it is told so too, and not a balance nobody will ever take
    const check = await live('POST', '/api/vouchers/check', { code })
    expect([check.status, check.data.error?.code]).toEqual([400, 'voucher_unknown'])
    const quote = (await live('POST', '/api/staff/quote', { ...adultsFor(w, []), vouchers: [code] })).data
    expect(quote).toMatchObject({ due: 2200, vouchers: [{ covers: 0, problem: expect.stringMatching(/practice mode/) }] })
    expect((await w.db.one<{ balance: number }>(sql`select balance from vouchers where code = ${code}`))!.balance).toBe(5000)
  })

  it('stays apart from one that was really paid for', async () => {
    const live = await goLive(w)
    const sold = await live('POST', '/api/staff/voucher-sales', { run_id: w.runId, amount: 5000, tenders: [{ type: 'cash', tendered: 5000 }] })
    expect(sold.status, JSON.stringify(sold.data)).toBe(200)
    const code = sold.data.order.view.voucher.code
    const tickets = await live('POST', '/api/staff/sales', adultsFor(w, [{ type: 'voucher', code }]))
    expect(tickets.status, JSON.stringify(tickets.data)).toBe(200)
    expect(tickets.data.order.view.practice).toBe(false)
  })

  it('and its order still says it was only practice', async () => {
    const { token } = await practiceVoucher(w)
    const live = await goLive(w)
    expect((await live('GET', `/api/orders/${token}`)).data.practice).toBe(true)
  })
})

describe('a gift voucher that staff gave away in practice mode', () => {
  const give = async (call: Call): Promise<string> => {
    const made = await call('POST', '/api/admin/ops/vouchers', { amount: 5000, currency: 'USD', recipient_name: 'Example Friend', recipient_email: 'friend@example.com', reason: 'to try it out', locale: 'en' })
    expect(made.status, JSON.stringify(made.data)).toBe(200)
    return made.data.code
  }

  it('is worth nothing once practice mode is off, and one given after that is good', async () => {
    await w.signIn()
    const code = await give(w.api)
    expect((await w.api('POST', '/api/staff/vouchers/check', { code })).data.balance).toBe(5000)
    const live = await goLive(w)
    for (const path of ['/api/vouchers/check', '/api/staff/vouchers/check']) {
      const check = await live('POST', path, { code })
      expect([check.status, check.data.error?.code]).toEqual([400, 'voucher_unknown'])
    }
    expect((await live('POST', '/api/staff/quote', { ...adultsFor(w, []), vouchers: [code] })).data).toMatchObject({ due: 2200, vouchers: [{ covers: 0, problem: expect.stringMatching(/practice mode/) }] })
    expect((await live('POST', '/api/staff/sales', adultsFor(w, [{ type: 'voucher', code }]))).data.error?.code).toBe('voucher_unknown')
    const good = await give(live)
    expect((await live('POST', '/api/staff/sales', adultsFor(w, [{ type: 'voucher', code: good }]))).status).toBe(200)
  })
})

describe('tickets from a practice order', () => {
  it('still say so on their own page, on the order\'s and in the email that is sent again', async () => {
    const order = await w.api('POST', '/api/orders', { run: w.slug, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty: 1 }], addons: [], buyer, locale: 'en' })
    const paid = (await w.api('POST', `/api/orders/${order.data.token}/pay`, { outcome: 'approve' })).data
    const live = await goLive(w)
    expect((await live('GET', `/api/tickets/${paid.tickets[0].code}`)).data.practice).toBe(true)
    expect((await live('GET', `/api/orders/${paid.token}`)).data.practice).toBe(true)
    expect((await live('POST', `/api/orders/${paid.token}/resend`, {})).status).toBe(200)
    const mails = await w.db.query<{ html: string }>(sql`select html from emails order by created_at`)
    expect(mails.map(m => m.html.includes('Practice mode'))).toEqual([true, true])
    // one that was sold for money does not
    const sold = await live('POST', '/api/staff/sales', adultsFor(w, [{ type: 'cash', tendered: 5000 }]))
    expect((await live('GET', `/api/tickets/${sold.data.order.view.tickets[0].code}`)).data.practice).toBe(false)
  })

  it('let their pages tell apart that it is all practice, and that practice is over', async () => {
    const paid = await practiceVisit(w, { tickets: [{ id: w.ids.adult, qty: 1 }] })
    const pages = [`/api/orders/${paid.token}`, `/api/tickets/${paid.tickets[0].code}`]
    const said = (call: Call) => Promise.all(pages.map(async p => (await call('GET', p)).data.practice_over))
    expect(await said(w.api)).toEqual([false, false])
    const live = await goLive(w)
    expect(await said(live)).toEqual([true, true])
    const sold = (await live('POST', '/api/staff/sales', adultsFor(w, [{ type: 'cash', tendered: 5000 }]))).data.order.view
    pages.splice(0, 2, `/api/orders/${sold.token}`, `/api/tickets/${sold.tickets[0].code}`)
    expect(await said(live)).toEqual([false, false])
  })

  it('give their places back when practice mode is switched off, and only once', async () => {
    const { adult, family, day, flex } = w.ids
    const full = await practiceVisit(w, { tickets: [{ id: family, qty: 1 }, { id: adult, qty: 1 }] })
    await practiceVisit(w, { access: 'day', time: undefined, tickets: [{ id: day, qty: 2 }] })
    await practiceVisit(w, { access: 'open', date: undefined, time: undefined, tickets: [{ id: flex, qty: 3 }] })
    const left = async (call: Call) => { const d = (await call('GET', `/api/runs/${w.slug}/day?date=2027-03-11`)).data; return [d.slots.find((s: any) => s.time === '11:00').left, d.day.left, d.open.left] }
    expect(await left(w.api)).toEqual([0, 6, 47])
    const live = await goLive(w)
    expect(await left(live)).toEqual([5, 8, 50])
    const sold = await live('POST', '/api/staff/sales', { ...adultsFor(w, [{ type: 'cash', tendered: 20000 }]), tickets: [{ id: family, qty: 1 }, { id: adult, qty: 1 }] })
    expect(sold.status, JSON.stringify(sold.data)).toBe(200)
    // neither the next start nor cancelling the practice booking frees them again: they are a real guest's now
    const next = await goLive(w)
    const id = (await w.db.one<{ id: string }>(sql`select id from orders where token = ${full.token}`))!.id
    expect((await next('POST', `/api/staff/orders/${id}/refund`, { kind: 'full', reason: 'only practice' })).status).toBe(200)
    expect(await left(next)).toEqual([0, 8, 50])
  })

  it('cannot be moved any more, by the guest or by staff', async () => {
    const paid = await practiceVisit(w, { tickets: [{ id: w.ids.adult, qty: 1 }] })
    expect(paid).toMatchObject({ can_move: true, move_until: expect.any(String) })
    const live = await goLive(w)
    expect((await live('GET', `/api/orders/${paid.token}`)).data).toMatchObject({ can_move: false, move_until: null })
    const id = (await w.db.one<{ id: string }>(sql`select id from orders where token = ${paid.token}`))!.id
    expect([(await live('GET', `/api/staff/orders/${id}`)).data.can.move, (await live('GET', `/api/admin/orders/${id}`)).data.can.move]).toEqual([false, false])
    for (const path of [`/api/orders/${paid.token}/move`, `/api/staff/orders/${id}/move`, `/api/admin/orders/${id}/move`]) {
      const no = await live('POST', path, { date: '2027-03-12', time: '11:00' })
      expect([path, no.status, no.data.error?.code]).toEqual([path, 409, 'cannot_move'])
      expect(no.data.error.message).toMatch(/practice mode/)
    }
  })

  it('are only cancelled when staff refund them: nobody hands out money that was never taken', async () => {
    await w.signIn()
    const sell = async () => (await w.api('POST', '/api/staff/sales', { ...adultsFor(w, [{ type: 'cash', tendered: 5000 }]), tickets: [{ id: w.ids.adult, qty: 2 }], buyer })).data.order
    const [one, two] = [await sell(), await sell()]
    const live = await goLive(w)
    expect((await live('GET', `/api/staff/orders/${one.id}`)).data).toMatchObject({ refundable: 0, can: { refund: true } })
    expect((await live('GET', `/api/admin/orders/${two.id}`)).data).toMatchObject({ refundable: 0, can: { refund: true } })
    const plan = (await live('POST', `/api/staff/orders/${one.id}/refund-preview`, { kind: 'full' })).data
    expect(plan).toMatchObject({ amount: 0, to: [], closes: true })
    expect(plan.tickets).toHaveLength(2)
    expect((await live('POST', `/api/staff/orders/${one.id}/refund`, { kind: 'full', reason: 'only practice' })).data.plan.amount).toBe(0)
    const some = { mode: 'tickets', ticket_ids: [two.tickets[0].id] }
    expect((await live('POST', `/api/admin/orders/${two.id}/refund-preview`, some)).data).toMatchObject({ amount: 0, back_to: [], tickets_cancelled: 1, closes_order: false, left_after: 0 })
    expect((await live('POST', `/api/admin/orders/${two.id}/refund`, { ...some, reason: 'only practice', expect: 0 })).data.refund.amount).toBe(0)
    expect((await live('POST', `/api/admin/orders/${two.id}/refund`, { mode: 'amount', amount: 100, reason: 'only practice' })).data.error?.code).toBe('amount')
    expect((await w.db.one<{ n: number }>(sql`select count(*)::int as n from payments where kind = 'refund'`))!.n).toBe(0)
    expect((await live('GET', `/api/orders/${one.view.token}`)).data).toMatchObject({ status: 'refunded', refunded: 0 })
    const mails = await w.db.query<{ subject: string; html: string; body_text: string }>(sql`select subject, html, body_text from emails where kind = 'refund'`)
    expect(mails).toHaveLength(2)
    for (const m of mails) {
      expect(m.subject).toMatch(/^Your cancelled tickets for/)
      expect(m.html + m.body_text).not.toMatch(/refunded|\$0|goes back/)
    }
  })

  it('are in no report and no count once practice mode is off', async () => {
    const today = { run_id: w.runId, access: 'timed', date: '2027-03-10', time: '10:00', tickets: [{ id: w.ids.adult, qty: 1 }], tenders: [{ type: 'cash', tendered: 5000 }] }
    await w.signIn()
    w.setNow(NOW.toISOString())
    /** what the pages of the run say: people in all, still to come and on a day that a new timetable would close; adult tickets, photo packages, uses of the code */
    const onItsPages = async (call: Call) => {
      const page = `/api/admin/runs/${w.runId}`
      const [list, run, types, addons, promos] = await Promise.all(['/api/admin/runs', page, `${page}/ticket-types`, `${page}/addons`, `${page}/promos`].map(async path => (await call('GET', path)).data))
      const behind = (await call('POST', `${page}/impact`, { ...run, closed_dates: ['2027-03-11'] })).data
      const of = (rows: any[], id: string) => rows.find(x => x.id === id || x.code === id)
      return [list[0].people, run.upcoming_people, behind.closed_day_people, of(types, w.ids.adult).sold, of(addons, w.ids.photo).sold, of(promos, 'TEST10').used]
    }
    /** what the back office, the box office and the door count, in one line each */
    const counts = async (call: Call) => {
      // payments and voucher changes are stamped by the database's own clock: moved to the day of the test
      for (const table of ['payments', 'voucher_tx']) await w.db.run(sql`update ${sql.raw(table)} set created_at = ${NOW}`)
      await w.db.run(sql`update vouchers set created_at = ${NOW}`)
      const get = async (path: string) => { const r = await call('GET', path); expect(r.status, path + JSON.stringify(r.data)).toBe(200); return r.data }
      const report = (name: string) => get(`/api/admin/ops/reports/${name}?from=2027-03-09&to=2027-03-12`)
      const total = async (name: string) => (await report(name)).groups[0]?.total
      const [vouchers, attendance, till, first, board] = [(await report('vouchers')).rows[0], (await report('attendance')).total, await get(`/api/staff/runs/${w.runId}/totals?date=2027-03-10`), (await get('/api/admin/today')).runs[0], await get(`/api/door/board?run_id=${w.runId}`)]
      return {
        sales: (await total('sales'))?.orders ?? 0, tickets: (await total('tickets'))?.qty ?? 0, addons: (await total('addons'))?.qty ?? 0, channels: (await total('channels'))?.orders ?? 0,
        payments: (await total('payments'))?.payments ?? 0, promos: (await total('promos'))?.uses ?? 0,
        vouchers: vouchers ? [vouchers.sold_count, vouchers.given_count, vouchers.outstanding_count] : [0, 0, 0],
        attendance: [attendance.booked, attendance.admitted], till: [till.orders, till.tickets, till.in, till.vouchers_sold.count],
        today: [first.admitted, first.taken], door: [board.total.booked, board.total.inside], run: await onItsPages(call),
      }
    }
    const sold = (await w.api('POST', '/api/staff/sales', today)).data.order
    expect((await w.api('POST', '/api/door/scan', { run_id: w.runId, code: sold.view.tickets[0].code })).data.result).toBe('ok')
    await practiceVisit(w, { tickets: [{ id: w.ids.adult, qty: 2 }], addons: [{ id: w.ids.photo, qty: 1 }], promo: 'TEST10' })
    await practiceVoucher(w)
    await w.api('POST', '/api/admin/ops/vouchers', { amount: 5000, currency: 'USD', recipient_name: 'Example Friend', recipient_email: 'friend@example.com', reason: 'to try it out', locale: 'en' })
    expect(await counts(w.api)).toEqual({
      sales: 2, tickets: 3, addons: 1, channels: 2, payments: 3, promos: 1, vouchers: [1, 1, 2], attendance: [3, 1], till: [3, 3, 12_920, 1], today: [1, 12_920], door: [1, 1], run: [3, 2, 2, 3, 1, 1],
    })
    const live = await goLive(w)
    expect(await counts(live)).toEqual({ sales: 0, tickets: 0, addons: 0, channels: 0, payments: 0, promos: 0, vouchers: [0, 0, 0], attendance: [0, 0], till: [0, 0, 0, 0], today: [0, 0], door: [0, 0], run: [0, 0, 0, 0, 0, 0] })
    await live('POST', '/api/staff/sales', today)
    expect(await counts(live)).toEqual({ sales: 1, tickets: 1, addons: 0, channels: 1, payments: 1, promos: 0, vouchers: [0, 0, 0], attendance: [1, 0], till: [1, 1, 2200, 0], today: [0, 2200], door: [1, 0], run: [1, 1, 0, 1, 0, 0] })
  })
})

describe('the lists of the back office and the box office', () => {
  it('say which orders and vouchers were only practice, as soon as that makes a difference', async () => {
    const visit = await practiceVisit(w, { tickets: [{ id: w.ids.adult, qty: 1 }] })
    const { code } = await practiceVoucher(w)
    const marks = async (call: Call) => {
      const [orders, vouchers] = await Promise.all(['/api/admin/orders', '/api/admin/ops/vouchers'].map(async path => (await call('GET', path)).data.rows as any[]))
      const pages = await Promise.all([...orders.map(o => `/api/admin/orders/${o.id}`), ...vouchers.map(v => `/api/admin/ops/vouchers/${v.id}`)].map(async path => (await call('GET', path)).data))
      const found = Object.fromEntries([...orders, ...vouchers].map(x => [x.number ?? x.code, x.practice_over]))
      expect(Object.fromEntries(pages.map(x => [x.number ?? x.code, x.practice_over]))).toEqual(found)
      const hits = (await call('POST', '/api/staff/orders/search', {})).data.orders as any[]
      expect(hits.map(o => [o.number, o.practice_over])).toEqual(orders.map(o => [o.number, o.practice_over]))
      return found
    }
    const voucherOrder = (await w.db.one<{ number: string }>(sql`select number from orders where kind = 'voucher'`))!.number
    await w.signIn()
    expect(await marks(w.api)).toEqual({ [visit.number]: false, [voucherOrder]: false, [code]: false })
    const live = await goLive(w)
    const real = (await live('POST', '/api/staff/sales', adultsFor(w, [{ type: 'cash', tendered: 5000 }]))).data.order.view.number
    expect(await marks(live)).toEqual({ [visit.number]: true, [voucherOrder]: true, [code]: true, [real]: false })
  })
})

describe('find my tickets', () => {
  it('leaves out what was only ordered in practice mode', async () => {
    const mail = async (call: Call) => {
      expect((await call('POST', '/api/find', { email: buyer.email, locale: 'en' })).status).toBe(200)
      return (await w.db.one<{ body_text: string }>(sql`select body_text from emails where kind = 'find' order by created_at desc, id desc limit 1`))!.body_text
    }
    const visit = await practiceVisit(w, { tickets: [{ id: w.ids.adult, qty: 1 }] })
    expect(await mail(w.api)).toContain(visit.number)
    const live = await goLive(w)
    expect(await mail(live)).toMatch(/^We found no bookings/)
    const real = (await live('POST', '/api/staff/sales', { ...adultsFor(w, [{ type: 'cash', tendered: 5000 }]), buyer })).data.order.view.number
    const text = await mail(live)
    expect([text.includes(real), text.includes(visit.number)]).toEqual([true, false])
  })
})

describe('orders and vouchers from before this was written down', () => {
  /** the database as an older version left it */
  async function older(): Promise<void> {
    for (const table of ['orders', 'vouchers']) await w.db.exec(`alter table ${table} drop column practice`)
    await w.db.run(sql`update meta set value = '3'::jsonb where key = 'schema'`)
  }

  /** … and one that staff gave away, which has no order to look at */
  const given = async (): Promise<string> => {
    await w.signIn()
    return (await w.api('POST', '/api/admin/ops/vouchers', { amount: 5000, currency: 'USD', recipient_name: 'Example Friend', recipient_email: 'friend@example.com', reason: 'to try it out', locale: 'en' })).data.code
  }

  it('count as practice when practice mode is on during the update, and stay so once it is off', async () => {
    const codes = [(await practiceVoucher(w)).code, await given()]
    await older()
    await migrate(w.db)
    const live = await goLive(w)
    for (const code of codes) expect((await live('POST', '/api/staff/vouchers/check', { code })).data.error?.message).toMatch(/practice mode/)
  })

  it('count as real when it was off already: that voucher was paid for', async () => {
    const { code, token } = await practiceVoucher(w)
    await w.db.run(sql`update payments set provider = 'card_terminal'`)
    const gift = await given()
    await older()
    const live = await goLive(w)   // the first start of the new version makes the update
    for (const c of [code, gift]) expect((await live('POST', '/api/staff/vouchers/check', { code: c })).data.balance).toBe(5000)
    expect((await live('GET', `/api/orders/${token}`)).data.practice).toBe(false)
    expect((await live('POST', '/api/staff/sales', adultsFor(w, [{ type: 'voucher', code }]))).status).toBe(200)
  })

  it('but never what the pretend card paid for, nor what was bought with a gift voucher from such an order', async () => {
    const { code } = await practiceVoucher(w)
    await w.signIn()
    const visit = await practiceVisit(w, { tickets: [{ id: w.ids.adult, qty: 2 }] })
    const withVoucher = await w.api('POST', '/api/staff/sales', adultsFor(w, [{ type: 'voucher', code }]))
    const inCash = await w.api('POST', '/api/staff/sales', adultsFor(w, [{ type: 'cash', tendered: 5000 }]))
    expect([withVoucher.status, inCash.status], JSON.stringify([withVoucher.data, inCash.data])).toEqual([200, 200])
    await older()
    const live = await goLive(w)   // updated and switched to live in one go
    expect((await live('POST', '/api/staff/vouchers/check', { code })).data.error?.message).toMatch(/practice mode/)
    const kept = await w.db.query<{ id: string; practice: boolean }>(sql`select id, practice from orders where status = 'paid'`)
    const practice = (id: string) => kept.find(o => o.id === id)?.practice
    expect([practice(withVoucher.data.order.id), practice(inCash.data.order.id)]).toEqual([true, false])
    expect((await live('GET', `/api/orders/${visit.token}`)).data.practice).toBe(true)
    // only the sale nobody can tell apart still has its place
    expect((await w.db.one<{ sold: number }>(sql`select sum(sold)::int as sold from slots`))?.sold).toBe(1)
  })
})
