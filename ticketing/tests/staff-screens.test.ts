import { readFileSync } from 'node:fs'
import { createElement as h, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OrderView } from '../shared/api'
import type { AdminEmailList, AdminOrder, AdminPromo, AdminRun, AdminRunRow, CapacityPool, MoveOptions, TodayView } from '../shared/api-admin'
import type { DoorBoard } from '../shared/api-door'
import type { CompanyPage } from '../shared/api-marketing'
import type { OpsPartner, OpsVoucher, OpsVoucherList, VouchersReport } from '../shared/api-ops'
import type { BoxOfficeDay, Me, OrderSearchResult, SaleDone, StaffOrder, StaffRun } from '../shared/api-staff'
import { sql } from '../server/db/index'
import { runById, slotTimesOn } from '../server/domain/catalog'
import { buyer, makeWorld, type World } from './helpers'

// What the box office, the door and the back office draw, without a browser. A page asks for its data as it always does,
// and gets what the server answered to that same question a moment before ("answers"). What only a press can show is not here.

const given = vi.hoisted(() => {
  // as soon as they are loaded, the router starts to listen to the back button, and the store looks at the address and at how it was reached
  Object.assign(globalThis, { window: { addEventListener() {} }, location: { pathname: '/', search: '', hash: '', host: 'test', origin: 'http://test' }, document: { referrer: '' } })
  return { query: '', path: '/staff', answers: new Map<string, unknown>(), me: null as unknown }
})
vi.mock('../web/lib/router', async original => ({ ...(await original<object>()), useQuery: () => new URLSearchParams(given.query), usePath: () => given.path }))
vi.mock('../web/lib/session', async original => ({ ...(await original<object>()), StaffOnly: (p: { children: (me: unknown, signOut: () => void) => ReactNode }) => p.children(given.me, () => {}) }))
vi.mock('../web/lib/api', async original => ({ ...(await original<object>()), api: { get: (path: string) => given.answers.get(path), post: (path: string) => given.answers.get(path) } }))
vi.mock('../web/lib/hooks', async original => ({
  ...(await original<object>()),
  useLoad: (load: () => unknown) => {
    const data = load()
    return { data: data instanceof Promise ? null : data, error: null, loading: !data, reload() {}, set() {} }
  },
}))

import { Broken } from '../web/App'
import Admin from '../web/admin/index'
import Groups from '../web/admin/ops/groups'
import Reports from '../web/admin/ops/reports'
import { mailed, moneyFrom as opsMoneyFrom } from '../web/admin/ops/ui'
import Partners, { kindsIn } from '../web/admin/ops/partners'
import Vouchers from '../web/admin/ops/vouchers'
import { MoveDialog, RefundDialog, ResendDialog } from '../web/admin/orders/actions'
import OrderDetail from '../web/admin/orders/detail'
import Orders from '../web/admin/orders/index'
import Today from '../web/admin/overview/today'
import { actionWords, Detail as LogDetail, linkFor } from '../web/admin/parts/log'
import { emailKind, entryTimes, moneyFrom } from '../web/admin/parts/words'
import Emails, { copyStays } from '../web/admin/people/emails'
import RunCapacity from '../web/admin/setup/run-capacity'
import RunPromos from '../web/admin/setup/run-promos'
import Runs from '../web/admin/setup/runs'
import Settings from '../web/admin/setup/settings'
import { ApiFailure } from '../web/lib/api'
import { elsewhere, placesOf } from '../web/lib/booking'
import { mailState, mailWords } from '../web/lib/mail'
import { sendOnce } from '../web/lib/once'
import { matchPath } from '../web/lib/router'
import { PracticeStrip } from '../web/lib/session'
import Staff from '../web/staff/index'
import { Answer, Today as DoorToday, type Shown } from '../web/staff/door/parts'
import { HEADLINE, logWords, undoneLine } from '../web/staff/door/words'
import { Move, Refund, Resend } from '../web/staff/orders/actions'
import { Hit } from '../web/staff/orders/Search'
import { Detail as BoxOfficeOrder } from '../web/staff/orders/Detail'
import { Done } from '../web/staff/sell/Done'
import Sell from '../web/staff/sell/index'
import { leftOut, moneyFor } from '../web/staff/sell/parts'
import { Field, Note, ToastHost } from '../web/ui/kit'

const draw = (page: ReactElement) => renderToStaticMarkup(h(ToastHost, null, page))
/** the words on a page, without the tags */
const words = (html: string) => html.replace(/<style[^>]*>.*?<\/style>/gs, '').replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, '\'').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
const read = (page: ReactElement) => words(draw(page))
const nothing = () => {}
const DAY = '2027-03-11'
const NEXT = '2027-03-12'

let w: World
let me: Me
/** the same person where a sending service is set up, and outside practice mode */
const at = (o: Partial<Pick<Me, 'mail' | 'practice'>>): Me => ({ ...me, ...o })

/** asks the server, and keeps the answer for the page that will ask the same */
async function load<T>(path: string, change?: (answer: T) => T): Promise<T> {
  const r = await w.api('GET', path)
  if (r.status !== 200) throw new Error(`${path}: ${JSON.stringify(r.data)}`)
  const answer = change ? change(r.data) : r.data
  given.answers.set(path, answer)
  return answer
}
async function send<T = any>(path: string, body: unknown = {}): Promise<T> {
  const r = await w.api('POST', path, body)
  if (r.status !== 200) throw new Error(`${path}: ${JSON.stringify(r.data)}`)
  return r.data
}
const cash = (tendered: number) => [{ type: 'cash', tendered }]
/** a child's ticket at the counter for 10.00 and 1.00 tax, for tomorrow at eleven unless told otherwise */
const sell = (body: Record<string, unknown> = {}) =>
  send<SaleDone>('/api/staff/sales', { run_id: w.runId, access: 'timed', date: DAY, time: '11:00', tickets: [{ id: w.ids.child, qty: 1 }], tenders: cash(10000), buyer, ...body })

beforeAll(async () => {
  Reflect.deleteProperty(globalThis, 'window')   // everything is loaded now, and with a window around, the database in memory would take this for a browser
  const say = console.error
  vi.spyOn(console, 'error').mockImplementation((...a) => { if (!String(a[0]).includes('useLayoutEffect')) say(...a) })
  w = await makeWorld()
  await w.signIn()
  await w.db.run(sql`update runs set slot_capacity = 100 where id = ${w.runId}`)   // every test sells something, and none is about running out
  me = given.me = (await w.api('GET', '/api/auth/me')).data
  // what a panel and a link look at while they are drawn
  Object.assign(globalThis, { document: { activeElement: null }, location: { origin: 'http://test', pathname: '/', search: '' }, history: { state: null } })
})
beforeEach(() => { given.query = ''; given.path = '/staff'; given.answers.clear() })

describe('a sale or a refund that is sent twice', () => {
  /** sends one, and tells how it ended for the screen: the server does its part even when its answer is lost on the way */
  const press = (once: ReturnType<typeof sendOnce>, path: string, body: Record<string, unknown>, lost = false) => once(async key => {
    const r = await w.api('POST', path, { ...body, key })
    if (lost) throw new ApiFailure(0, 'offline', 'no connection: check the internet and try again')
    if (r.status !== 200) throw new ApiFailure(r.status, r.data.error.code, r.data.error.message)
    return r.data
  }).then(() => 'done', (e: ApiFailure) => e.code)

  it('carries the same key until the server says that it is spent', async () => {
    const once = sendOnce()
    const keys: string[] = []
    const end = (e?: ApiFailure) => once(async key => { keys.push(key); if (e) throw e }).catch(() => {})
    for (const e of [new ApiFailure(0, 'timeout', ''), new ApiFailure(500, 'server', ''), new ApiFailure(400, 'amount', ''), undefined]) await end(e)
    expect(keys[0]).toMatch(/^[A-Za-z0-9_-]{8,80}$/)
    expect(new Set(keys).size).toBe(1)
    await end(new ApiFailure(409, 'refund_made', ''))   // the one after it has a key of its own, and so has the one after that
    await end()
    expect(new Set(keys).size).toBe(3)
  })

  it('gives the money back once, in both offices, even when the reason is changed after a lost answer', async () => {
    for (const [office, lamp] of [['staff', { kind: 'amount', amount: 500, reason: 'a broken lamp' }], ['admin', { mode: 'amount', amount: 500, expect: 500, reason: 'a broken lamp' }]] as const) {
      const { order } = await sell({ tickets: [{ id: w.ids.child, qty: 2 }] })
      const path = `/api/${office}/orders/${order.id}/refund`, once = sendOnce()
      const refunded = async () => (await w.api('GET', `/api/staff/orders/${order.id}`)).data.view.refunded
      expect(await press(once, path, lamp, true)).toBe('offline')
      expect(await press(once, path, lamp)).toBe('done')
      expect(await refunded()).toBe(500)
      expect(await press(once, path, lamp)).toBe('done')   // the same again, on purpose
      expect(await refunded()).toBe(1000)
      expect(await press(once, path, lamp, true)).toBe('offline')
      expect(await press(once, path, { ...lamp, reason: 'a broken lamp in room two' })).toBe('refund_made')
      expect(await refunded()).toBe(1500)
    }
  })

  it('sells once, even when another note is chosen after a lost answer', async () => {
    const orders = async () => (await w.db.query(sql`select id from orders`)).length
    const sale = { run_id: w.runId, access: 'timed', date: DAY, time: '11:00', tickets: [{ id: w.ids.child, qty: 1 }], tenders: cash(2000), buyer }
    const once = sendOnce(), before = await orders()
    expect(await press(once, '/api/staff/sales', sale, true)).toBe('offline')
    expect(await press(once, '/api/staff/sales', { ...sale, tenders: cash(5000) })).toBe('sale_made')
    expect(await orders()).toBe(before + 1)
    expect(await press(once, '/api/staff/sales', sale)).toBe('done')   // the next guest, with the same basket
    expect(await orders()).toBe(before + 2)
  })
})

describe('what became of an email', () => {
  const now = Date.parse('2027-03-10T09:00:00Z')
  const soon = '2027-03-10T09:05:00Z'
  const say = (status: 'outbox' | 'sent' | 'failed', send_after: string | null, mail: boolean, error?: string) => mailWords({ status, send_after, error }, mail, 'America/Mexico_City', now)

  it('is said by whether anything can send it, and not by practice mode', () => {
    expect(say('sent', null, true)).toBe('sent')
    expect(say('failed', null, true, 'no such address')).toBe('failed')
    expect(say('outbox', null, true)).toBe('kept, not sent')
    expect(say('outbox', null, false)).toBe('kept, not sent')
    expect(say('outbox', soon, false)).toBe('kept, not sent')
    expect(say('outbox', soon, true)).toBe('waiting, tries again at 03:05')
    expect(say('outbox', soon, true, 'the key is not accepted')).toBe('refused, tries again at 03:05')
    expect(say('outbox', '2027-03-10T08:59:00Z', true)).toBe('waiting, tries again soon')
  })

  it('has a next try only while it is waiting', () => {
    expect(mailState({ status: 'outbox', send_after: soon }, true, 'UTC', now)).toEqual({ label: 'waiting', tone: 'warn', next: 'tries again at 09:05' })
    for (const m of [{ status: 'sent', send_after: null }, { status: 'failed', send_after: null }, { status: 'outbox', send_after: null }] as const) expect(mailState(m, true, 'UTC', now).next).toBeUndefined()
  })

  it('is not promised by the strip over the staff screens when emails really go out', () => {
    expect(read(h(PracticeStrip, { mail: false }))).toContain('payments are pretend and emails stay in the back office')
    expect(read(h(PracticeStrip, { mail: true }))).not.toContain('emails')
  })

  it('is told to the cashier after a sale', async () => {
    const done = await sell()
    const page = (mail: boolean, change: (d: SaleDone) => SaleDone = d => d) => read(h(Done, { done: change(done), money: moneyFor('USD', 'US'), mail, today: '2027-03-10', onNext: nothing }))
    const as = (status: 'outbox' | 'sent' | 'failed', send_after: string | null) => (d: SaleDone): SaleDone => ({ ...d, order: { ...d.order, emails: d.order.emails.map(e => ({ ...e, status, send_after })) } })
    expect(page(false)).toContain('tickets for guest@example.com : kept, not sent')
    expect(page(false)).toContain('print the tickets, or let the guest take a picture of the codes')
    expect(page(true, as('sent', null))).toContain('tickets emailed to guest@example.com')
    expect(page(true, as('sent', null))).not.toContain('print the tickets')
    expect(page(true, as('outbox', '2020-01-01T00:00:00Z'))).toContain('tickets for guest@example.com : waiting, tries again soon')
    expect(page(true, as('failed', null))).toContain('tickets for guest@example.com : failed')
    expect(page(true, as('failed', null))).toContain('print the tickets')
  })

  it('is told before something is done to an order, at the box office and in the back office', async () => {
    const { order } = await sell()
    const path = `/api/admin/orders/${order.id}`
    const admin = await load<AdminOrder>(path)
    await load(`${path}/move-options?date=${DAY}`)
    await load(`/api/staff/runs/${w.runId}/day?date=${DAY}`)
    const sheets = (mail: boolean) => {
      const counter = { order, mail, onDone: nothing, onClose: nothing }
      const office = { order: admin, mail, open: true, onDone: nothing, onClose: nothing }
      return { resend: read(h(Resend, counter)), move: read(h(Move, counter)), officeResend: read(h(ResendDialog, office)) }
    }
    const kept = sheets(false), sent = sheets(true)
    expect(kept.resend).toContain('emails are kept in the back office and not sent: the guest gets nothing')
    expect(kept.move).toContain('tell the guest the new time: emails are kept, not sent')
    expect(kept.officeResend).toContain('no sending service is set up')
    expect(sent.resend).not.toContain('kept in the back office')
    expect(sent.move).toContain('the guest is emailed the new time, at guest@example.com')
    expect(sent.officeResend).not.toContain('no sending service')
  })

  it('is on the page of all emails, with the reason and the next try', async () => {
    await sell()
    const { rows } = await load<AdminEmailList>('/api/admin/emails')
    const page = (who: Me) => read(h(Emails, { me: who, rest: '' }))
    expect(page(at({ mail: false }))).toContain('no sending service is set up, so emails are kept here instead of being sent. nobody receives anything.')
    expect(page(at({ mail: false }))).toContain('kept, not sent')
    // a service in practice mode really sends: a manager must not take the page for a safe place to try things
    expect(page(at({ mail: true, practice: true }))).toContain('practice mode: emails really are sent')
    expect(page(at({ mail: true, practice: true }))).not.toContain('nobody receives anything')
    expect(page(at({ mail: true, practice: false }))).not.toContain('practice mode')
    Object.assign(rows[0], { send_after: '2020-01-01T00:00:00Z', error: 'the address is not accepted' })
    const refused = page(at({ mail: true, practice: false }))
    expect(refused).toContain('the address is not accepted')
    expect(refused).toContain('refused')
    expect(refused).toContain('tries again soon')

    const one = await load<Record<string, unknown>>(`/api/admin/emails/${rows[0].id}`, m => ({ ...m, send_after: '2020-01-01T00:00:00Z', error: 'the address is not accepted' }))
    expect(one.status).toBe('outbox')
    const single = read(h(Emails, { me: at({ mail: true, practice: false }), rest: `/${rows[0].id}` }))
    expect(single).toContain('this email was refused: the address is not accepted . it tries again soon, by itself.')
    expect(single).toContain('try it now')
  })

  it('can be tried in practice mode: its buttons open a new tab. Those of a real one belong to the guest and do nothing here', async () => {
    await sell()
    const { rows } = await load<AdminEmailList>('/api/admin/emails')
    await load(`/api/admin/emails/${rows[0].id}`)
    const page = (practice: boolean) => draw(h(Emails, { me: at({ mail: true, practice }), rest: `/${rows[0].id}` }))
    const frame = (html: string) => { const f = /<iframe[^>]*>/.exec(html)![0]; return [/sandbox="([^"]*)"/.exec(f)![1], /srcDoc="&lt;base target=&quot;_blank&quot;&gt;&lt;!doctype html&gt;/i.test(f)] }
    expect(frame(page(true))).toEqual(['allow-popups allow-popups-to-escape-sandbox', true])
    expect(page(true)).not.toContain('the buttons in here')
    expect(frame(page(false))).toEqual(['', true])   // nothing opens, and the email stays where it is
    expect(words(page(false))).toContain('the buttons in here do nothing: only the guest can press them.')
  })

  it('is not promised of a copy that will only be kept', () => {
    const service = { mail: true, practice: true }
    expect(copyStays('voucher', at(service))).toContain('nobody receives it')
    expect(copyStays('confirmation', at(service))).toBeNull()
    expect(copyStays('voucher', at({ ...service, practice: false }))).toBeNull()
    expect(copyStays('confirmation', at({ mail: false, practice: false }))).toContain('nobody receives it')
  })

  it('is on the order, with the same words in both places', async () => {
    const { order } = await sell()
    await load(`/api/staff/orders/${order.id}`)
    await load(`/api/admin/orders/${order.id}`)
    const run = (await w.api('GET', '/api/staff/runs')).data[0]
    const counter = (who: Me) => read(h(BoxOfficeOrder, { me: who, run, id: order.id, onBack: nothing }))
    const office = (who: Me) => read(h(OrderDetail, { id: order.id, me: who }))
    for (const page of [counter(at({ mail: false, practice: false })), office(at({ mail: false, practice: false }))]) expect(page).toContain('kept, not sent')
    for (const page of [counter(me), office(me)]) expect(page).not.toMatch(/waiting to go/)
  })

  it('is in the history of the order at the box office: sent again, and whether to a corrected address, whoever corrected it and however long ago', async () => {
    const run = (await w.api('GET', '/api/staff/runs')).data[0]
    for (const from of ['staff', 'admin', 'before']) {
      const { order } = await sell(), office = from === 'admin' ? 'admin' : 'staff'
      await send(`/api/${office}/orders/${order.id}/resend`)
      await send(`/api/${office}/orders/${order.id}/resend`, { email: 'right@example.com' })
      if (from === 'before') await w.db.run(sql`update audit_log set detail = jsonb_build_object('number', detail->'number', 'corrected', detail->'address_corrected') where action = 'order.resent' and entity_id = ${order.id}`)
      await load(`/api/staff/orders/${order.id}`)
      expect(read(h(BoxOfficeOrder, { me, run, id: order.id, onBack: nothing })).match(/sent again( · address corrected)?/g)?.sort(), from).toEqual(['sent again', 'sent again · address corrected'])
    }
  })

  it('is on the today page when it was refused, with the reason and the next try', async () => {
    await sell()
    const { rows } = (await w.api('GET', '/api/admin/emails')).data as AdminEmailList
    const page = async (failed_emails: number, newest: Partial<AdminEmailList['rows'][number]>) => {
      await load<TodayView>('/api/admin/today', v => ({ ...v, attention: { ...v.attention, failed_emails } }))
      await load<AdminEmailList>('/api/admin/emails?status=failed', list => ({ ...list, rows: [{ ...rows[0], ...newest }] }))
      return read(h(Today, { me: at({ mail: true }), rest: '' }))
    }
    expect(await page(2, { send_after: '2020-01-01T00:00:00Z', error: 'the key is not accepted' })).toContain('2 emails were refused and have not gone out the newest: refused, tries again soon · the key is not accepted')
    expect(await page(1, { status: 'failed', error: 'the address is not accepted' })).toContain('1 email was refused and has not gone out failed · the address is not accepted')
    expect(await page(0, {})).not.toContain('refused')
  })
})

describe('moving a booking whose tickets are for different times', () => {
  // one of three was scanned, the other two went to three o'clock, and then the scan was undone
  let order: StaffOrder
  let admin: AdminOrder
  const split = <T extends { tickets: { visit_time: string | null }[] }>(o: T): T => ({ ...o, tickets: o.tickets.map((t, i) => (i ? t : { ...t, visit_time: '11:00' })) })
  beforeAll(async () => {
    const sold = (await sell({ time: '15:00', tickets: [{ id: w.ids.child, qty: 3 }] })).order
    order = split(sold)
    admin = split((await w.api('GET', `/api/admin/orders/${sold.id}`)).data)
  })
  const button = (html: string, time: string) => html.replace(/\u00a0/g, ' ').match(new RegExp(`<button[^>]*>(?:(?!</button>).)*${time}(?:(?!</button>).)*</button>`))![0]

  it('counts only what moves', () => {
    expect(placesOf(elsewhere(order.tickets, DAY, '15:00'))).toBe(1)
    expect(placesOf(elsewhere(order.tickets, DAY, '11:00'))).toBe(2)
    expect(placesOf(elsewhere(order.tickets, DAY, '16:00'))).toBe(3)
    expect(elsewhere(order.tickets.map(t => ({ ...t, status: 'used' as const })), DAY, '16:00')).toEqual([])
    expect(placesOf(elsewhere([{ status: 'valid', admits: 4, visit_date: DAY, visit_time: null }], NEXT, null))).toBe(4)
  })

  it('offers its own time at the box office', async () => {
    // the 3 pm entry has room for exactly the one ticket that is astray
    await load<BoxOfficeDay>(`/api/staff/runs/${w.runId}/day?date=${DAY}`, d => ({ ...d, day: { ...d.day, slots: d.day.slots.map(s => (s.time === '15:00' ? { ...s, left: 1, state: 'low' } : s)) } }))
    const html = draw(h(Move, { order, mail: true, onDone: nothing, onClose: nothing }))
    expect(words(html)).toContain('1 ticket of this booking is for tomorrow · 11 am. choose the booking\'s own time to bring it along')
    expect(button(html, '3 pm')).toContain('its own time')
    expect(button(html, '3 pm')).not.toContain('disabled')
    const whole = draw(h(Move, { order: { ...order, tickets: order.tickets.map(t => ({ ...t, visit_time: '15:00' })) }, mail: true, onDone: nothing, onClose: nothing }))
    expect(words(whole)).not.toContain('bring it along')
    expect(button(whole, '3 pm')).toContain('booked now')
    expect(button(whole, '3 pm')).toContain('disabled')
  })

  it('offers its own time in the back office', async () => {
    await load<MoveOptions>(`/api/admin/orders/${admin.id}/move-options?date=${DAY}`, o => ({ ...o, day: { ...o.day, slots: o.day.slots.map(s => (s.time === '15:00' ? { ...s, left: 1, state: 'low' } : s)) } }))
    const html = draw(h(MoveDialog, { order: admin, mail: true, open: true, onClose: nothing, onDone: nothing }))
    expect(words(html)).toContain('1 ticket of this booking is for Thu 11 Mar, 11 am. choose the booking\'s own time to bring it along')
    expect(button(html, '3 pm')).toContain('its own time')
    expect(button(html, '3 pm')).not.toContain('disabled')
    const whole = draw(h(MoveDialog, { order: { ...admin, tickets: admin.tickets.map(t => ({ ...t, visit_time: '15:00' })) }, mail: true, open: true, onClose: nothing, onDone: nothing }))
    expect(button(whole, '3 pm')).toContain('where it is now')
    expect(button(whole, '3 pm')).toContain('disabled')
  })

  it('is something the server does', async () => {
    const eleven = await w.db.one<{ id: string }>(sql`insert into slots (id, run_id, kind, date, time, sold) values ('slot_astray', ${w.runId}, 'slot', ${DAY}, '11:00', 1)
      on conflict (run_id, kind, date, time) do update set sold = slots.sold + 1 returning id`)
    await w.db.run(sql`update tickets set visit_time = '11:00', slot_id = ${eleven!.id} where id = ${order.tickets[0].id}`)
    const next = await send<StaffOrder>(`/api/staff/orders/${order.id}/move`, { date: DAY, time: '15:00' })
    expect(elsewhere(next.tickets, DAY, '15:00')).toEqual([])
  })
})

describe('selling at the box office', () => {
  it('says why today no longer sells a day ticket, and the last day no open ticket', async () => {
    const run = (await w.api('GET', '/api/staff/runs')).data[0] as StaffRun
    const page = async (access: 'day' | 'open', state: 'available' | 'past') => {
      await load<BoxOfficeDay>(`/api/staff/runs/${w.runId}/day`, d => ({ ...d, run: { ...d.run, today: d.day.date }, tickets: d.tickets.filter(t => t.access === access), day: { ...d.day, [access]: { left: 3, capacity: 8, state } } }))
      return read(h(Sell, { me, run, rest: '', onExit: nothing }))
    }
    expect(await page('day', 'available')).toContain('3 left.')
    expect(await page('day', 'past')).toContain('the doors have closed for today.')
    expect(await page('open', 'available')).toContain('3 left.')
    expect(await page('open', 'past')).toContain('this exhibition has ended.')
    for (const access of ['day', 'open'] as const) expect(await page(access, 'past')).not.toContain('3 left')
  })

  it('names the tickets of every kind under the switch, so that nobody looks for one that another kind holds', async () => {
    const run = (await w.api('GET', '/api/staff/runs')).data[0] as StaffRun
    const day = await load<BoxOfficeDay>(`/api/staff/runs/${w.runId}/day`)
    const page = () => read(h(Sell, { me, run, rest: '', onExit: nothing }))
    expect(page()).toContain('timed entry: Adult, Child, Family · any time that day: Day ticket · any open day: Flex ticket')
    given.answers.set(`/api/staff/runs/${w.runId}/day`, { ...day, tickets: day.tickets.filter(t => t.access === 'timed') })
    expect(page()).not.toContain('timed entry: Adult')   // one kind alone has no switch, and needs no line
  })

  it('says what fell out of the sale when another kind of ticket is pressed', () => {
    const says = (what: string) => `one sale holds one kind of ticket: ${what} not in it any more. take payment for one kind first, then start a second sale.`
    expect(leftOut([{ qty: 1, name: 'Adult' }])).toBe(says('1 × Adult is'))
    expect(leftOut([{ qty: 2, name: 'Adult' }])).toBe(says('2 × Adult are'))
    expect(leftOut([{ qty: 1, name: 'Adult' }, { qty: 1, name: 'Child' }])).toBe(says('1 × Adult, 1 × Child are'))
    expect(leftOut([])).toBeNull()
  })
})

describe('the list of orders at the box office', () => {
  it('counts no tickets where there are none yet', async () => {
    const waiting = await send<OrderView>('/api/orders', { run: w.slug, access: 'timed', date: DAY, time: '12:00', tickets: [{ id: w.ids.child, qty: 2 }], buyer, locale: 'en' })
    const row = async (number: string) => read(h(Hit, { o: (await send<OrderSearchResult>('/api/staff/orders/search', { q: number })).orders[0], today: DAY, other: false }))
    expect(await row(waiting.number)).toContain('no tickets yet')
    await send(`/api/orders/${waiting.token}/pay`, { outcome: 'approve' })
    expect(await row(waiting.number)).toContain('2 tickets')
  })
})

describe('an order at the box office', () => {
  const run = async () => (await w.api('GET', '/api/staff/runs')).data[0] as StaffRun

  it('writes the names of colleagues as they are written, where they sold it, took the money, added a note and did something to it', async () => {
    const { order } = await sell()
    await send(`/api/staff/orders/${order.id}/notes`, { text: 'Comes with a wheelchair' })
    await load(`/api/staff/orders/${order.id}`)
    const page = draw(h(BoxOfficeOrder, { me, run: await run(), id: order.id, onBack: nothing }))
    expect(page).toMatch(/ · <span class="keep">Owner<\/span><\/dd>/)
    expect(page).toMatch(/<div class="keep">Comes with a wheelchair<\/div><div class="small muted">10 Mar 2027, 09:00 · <span class="keep">Owner<\/span><\/div>/)
    expect(page.match(/ · <span class="keep">Owner<\/span><\/div>/g)).toHaveLength(4)
    expect(page.replace(/<span class="keep">Owner<\/span>/g, '')).not.toContain('Owner')
    await load('/api/staff/runs')
    expect(draw(h(Staff))).toMatch(/<span class="[^"]*\bkeep\b[^"]*">Owner<\/span>/)
  })

  it('says of a card that was refused that nothing was paid with it, and so does the back office', async () => {
    const made = await send<OrderView>('/api/orders', { run: w.slug, access: 'timed', date: DAY, time: '12:00', tickets: [{ id: w.ids.child, qty: 1 }], buyer, locale: 'en' })
    expect((await w.api('POST', `/api/orders/${made.token}/pay`, { outcome: 'decline' })).status).toBe(402)
    await send(`/api/orders/${made.token}/pay`, { outcome: 'approve' })
    const { id } = (await w.db.one<{ id: string }>(sql`select id from orders where number = ${made.number}`))!
    await load(`/api/staff/orders/${id}`)
    await load(`/api/admin/orders/${id}`)
    const counter = read(h(BoxOfficeOrder, { me, run: await run(), id, onBack: nothing })), office = read(h(OrderDetail, { id, me }))
    // one was tried right after the other: which of them is written first does not matter
    const money = counter.slice(counter.indexOf(' money '), counter.indexOf(' emails '))
    expect(money).toMatch(/ did not go through · practice card /)
    expect(money.match(/ paid · practice card /g)).toHaveLength(1)
    expect(office).toMatch(/not paid by practice card.*?: it did not go through .*? tried by the guest /)
    expect(office.match(/ paid by the guest /g)).toHaveLength(1)
  })
})

describe('the door', () => {
  it('has large words of its own for the code of an order', () => {
    expect(HEADLINE.order_code).toBe('the order, not a ticket')
    expect(logWords('order_code')).toEqual({ tone: 'no', text: 'the order, not a ticket' })
    for (const [result, text] of [['already_used', 'already used'], ['void', 'cancelled'], ['not_found', 'not our ticket'], ['wrong_exhibition', 'another exhibition']]) expect(logWords(result)).toEqual({ tone: 'no', text })
  })

  it('keeps the capitals of an order number inside a sentence', () => {
    const shown: Shown = { id: 1, tone: 'no', reason: 'order_code', headline: HEADLINE.order_code, sentence: 'this is the code of order GG9Z-W4KX, not a ticket', details: [], note: null, source: 'camera', code: null, undo: null, confirm: null, retry: null }
    expect(draw(h(Answer, { shown, busy: false, onClose: nothing, onUndo: nothing }))).toContain('order <span class="keep">GG9Z-W4KX</span>, not a ticket')
  })

  it('writes a name as people write it: the guest\'s, the partner\'s who sold the ticket, and that of whoever let it in', async () => {
    const shown: Shown = { id: 1, tone: 'no', reason: 'already_used', headline: HEADLINE.already_used, sentence: 'at 11:05 am · 35 min ago', by: 'Dana Example', details: [{ kind: 'when', text: 'today at 11 am' }, { kind: 'name', text: 'Tina Example' }], note: null, source: 'camera', code: null, undo: null, confirm: null, retry: null }
    const answer = draw(h(Answer, { shown, busy: false, onClose: nothing, onUndo: nothing }))
    expect(answer).toContain('35 min ago\u00a0· by <span class="keep">Dana Example</span></p>')
    expect(answer).toContain('>today at 11 am</li>')
    expect(answer).toContain('><span class="keep">Tina Example</span></li>')
    expect(words(draw(h(Answer, { shown: { ...shown, by: null }, busy: false, onClose: nothing, onUndo: nothing })))).not.toMatch(/·\s*by/)

    const { order } = await sell()
    await send('/api/door/scan', { code: order.tickets[0].code, run_id: w.runId, confirm: true })
    const board = await load<DoorBoard>(`/api/door/board?run_id=${w.runId}`)
    const scans = (myName: string) => draw(h(DoorToday, { board, split: false, list: 'scans', onList: nothing, myName, manager: true, onUndo: nothing }))
    expect(scans('Dana Example')).toContain('<span class="keep">Owner</span>')
    expect(scans('Owner')).not.toContain('Owner')   // nobody needs to be told of themselves
  })

  it('draws a bar only where people are booked ahead, so it crosses no words', async () => {
    const board = await load<DoorBoard>(`/api/door/board?run_id=${w.runId}`, b => ({ ...b, slots: [], day: { inside: 1, booked: 4 }, open: { inside: 2 }, other: { inside: 3 } }))
    const rows = draw(h(DoorToday, { board, split: false, list: 'times', onList: nothing, myName: 'Owner', manager: true, onUndo: nothing })).match(/<li[^>]*staff-door-time-row(?:(?!<\/li>).)*<\/li>/g)!
    const bar = (name: string) => rows.find(r => r.includes(name))!.includes('staff-door-bar')
    expect([bar('day tickets'), bar('open tickets'), bar('tickets for another day')]).toEqual([true, false, false])
  })

  it('says what an undone scan leaves', async () => {
    const { order } = await sell({ time: '12:00' })
    const [ticket] = order.tickets
    const scan = () => send('/api/door/scan', { code: ticket.code, run_id: w.runId, confirm: true })
    const undo = async () => undoneLine((await send('/api/door/undo', { ticket_id: ticket.id })).ticket)
    expect((await scan()).result).toBe('ok')
    expect(await undo()).toBe('this ticket can be used again')
    await scan()
    await send(`/api/staff/orders/${order.id}/refund`, { kind: 'amount', amount: 1100, reason: 'the lift was broken' })
    expect(await undo()).toBe('this order was refunded, so the ticket is cancelled')
  })
})

describe('amounts typed in the back office', () => {
  it('may have their thousands marked, on every page', () => {
    for (const [text, currency, amount] of [['1,250', 'USD', 125000], ['1,250.50', 'USD', 125050], ['42.000', 'COP', 4200000], ['2,800', 'JPY', 2800], ['12.5', 'USD', 1250]] as const) {
      const problems = {}
      expect(moneyFrom(text, currency, 'price', problems)).toBe(amount)
      expect(problems).toEqual({})
      expect(opsMoneyFrom(text, currency)).toEqual({ amount })
    }
  })

  it('are asked for again when they can mean two things', () => {
    for (const [text, currency, example] of [['1.250', 'USD', '12.50'], ['3.5', 'JPY', '1250']] as const) {
      const problems: Record<string, string> = {}
      expect(moneyFrom(text, currency, 'price', problems)).toBeNull()
      expect(problems.price).toBe(`use an amount like ${example}`)
      expect(opsMoneyFrom(text, currency)).toEqual({ problem: `use an amount like ${example}` })
    }
  })
})

describe('prices', () => {
  it('keep the capitals of their currency on every page', () => {
    // the one rule every price leans on: everything else on a page is written small
    const css = readFileSync(new URL('../web/ui/base.css', import.meta.url), 'utf8')
    const [, names] = css.match(/([^{}]*)\{ text-transform: none; \}/)!
    expect(names).toMatch(/\.num\b/)
    expect(names).toMatch(/\.keep\b/)
  })

  it('keep them inside a sentence too', () => {
    const kept = '<span class="keep">MX$</span>390.00'
    expect(draw(h(Note, null, 'up to MX$390.00 of it'))).toContain(kept)
    expect(draw(h(Field, { label: 'how much', hint: 'up to MX$390.00' } as never, h('input')))).toContain(kept)
    expect(draw(h(Field, { label: 'how much', error: 'only MX$390.00 is left' } as never, h('input')))).toContain(kept)
  })
})

describe('entry times in the back office', () => {
  it('are the ones the server sells, also when the last entry is at closing time', async () => {
    const run = await runById(w.db, w.orgId, w.runId)
    for (const last_entry_minutes of [0, 30, 60]) {
      const times = slotTimesOn({ ...run, last_entry_minutes }, DAY)
      expect(entryTimes([['10:00', '18:00']], run.slot_minutes, last_entry_minutes)).toEqual(times)
    }
    expect(entryTimes([['10:00', '18:00']], 30, 0).at(-1)).toBe('17:30')
  })

  it('say on a narrow screen too that they are closed, full or fever\'s alone. that they are on sale goes without saying', async () => {
    given.query = `date=${DAY}`
    const run = (await w.api('GET', `/api/admin/runs/${w.runId}`)).data as AdminRun
    const says = async (pool: Partial<CapacityPool>) => {
      await load<any>(`/api/admin/marketing/runs/${w.runId}/places?date=${DAY}`, d => ({ ...d, day: null, slots: [{ ...d.slots[0], booked: 0, held: 0, ...pool }] }))
      const [, quiet, state] = draw(h(RunCapacity, { run })).match(/<span class="state (quiet)?">(.*?)<\/span><span class="acts">/)!
      return `${words(state).trim()}${quiet ? ', only where there is room' : ''}`
    }
    expect(await says({ closed: true })).toBe('closed')
    expect(await says({ booked: 100 })).toBe('full')
    expect(await says({ capacity: 0, fever: { kept: 100, sold: 0, own: false } })).toBe('only fever')
    expect(await says({})).toBe('on sale, only where there is room')
  })
})

describe('addresses in the back office', () => {
  it('are read in one place, and a stray % belongs to no page', () => {
    expect(matchPath('/:id/*', '/ord_1/more')).toEqual({ id: 'ord_1' })
    expect(matchPath('/:id/*', '/a%20b')).toEqual({ id: 'a b' })
    for (const rest of ['/%', '/ord_1/%', '/%E0%A4%A']) expect(matchPath('/:id/*', rest)).toBeNull()
    expect(matchPath('/:id/*', '')).toBeNull()
  })

  it('show the list when they are mangled, and never an empty screen', async () => {
    for (const [page, path] of [[Orders, '/api/admin/orders'], [Emails, '/api/admin/emails'], [Vouchers, '/api/admin/ops/vouchers'], [Groups, '/api/admin/ops/groups'], [Runs, '/api/admin/runs']] as const) {
      await load(path)
      expect(draw(h(page, { me, rest: '/%' })).length, path).toBeGreaterThan(500)
    }
  })
})

describe('a screen that cannot be drawn', () => {
  it('leaves a sentence and a plain link to its own start', () => {
    for (const home of ['/', '/staff', '/admin', '/kiosk'] as const) {
      const html = draw(h(Broken, { home }))
      expect(html).toContain('role="alert"')
      expect(html).toContain(`<a class="btn big" href="${home}">`)
    }
  })

  it('speaks both languages to guests, and tells staff to look before they pay again', () => {
    for (const home of ['/', '/kiosk'] as const) {
      const text = read(h(Broken, { home }))
      expect(text).toContain('please start again')
      expect(text).toContain('empieza de nuevo')
    }
    expect(read(h(Broken, { home: '/staff' }))).toContain('look the order up first')
  })
})

describe('gift vouchers in the back office', () => {
  it('are promised by email only when one is really sent', async () => {
    await load('/api/admin/ops/currencies')
    const page = (who: Me) => read(h(Vouchers, { me: who, rest: '/new' }))
    expect(page(at({ mail: true, practice: false }))).toContain('make it and email it')
    for (const [who, why] of [[at({ mail: false, practice: false }), 'no sending service is set up'], [at({ mail: true, practice: true }), 'practice mode sends no voucher to somebody who did not buy it']] as const) {
      expect(page(who)).toContain(why)
      expect(page(who)).toContain('give them the code yourself')
      expect(page(who)).not.toContain('email it')
    }
  })

  it('say which dollars they are in where several currencies stand together, and a new one starts in the one used most', async () => {
    await send('/api/admin/ops/vouchers', { amount: 2500, currency: 'USD', recipient_name: 'Friend', recipient_email: 'friend@example.com', reason: 'a prize', locale: 'en' })
    const { rows: [one] } = await load<OpsVoucherList>('/api/admin/ops/vouchers')
    const amounts = (venues: string[], ...of: [currency: string, country: string][]) => {
      given.answers.set('/api/admin/ops/currencies', venues.map(currency => ({ currency, country: currency.slice(0, 2) })))
      given.answers.set('/api/admin/ops/vouchers', { rows: of.map(([currency, country], i) => ({ ...one, id: `vch_${i}`, currency, country })), total: of.length })
      return [...draw(h(Vouchers, { me, rest: '' })).matchAll(/<small>of (.*?)<\/small>/g)].map(m => words(m[1]).trim())
    }
    const all = ['USD', 'CAD', 'COP']
    expect(amounts(all, ['USD', 'US'], ['CAD', 'CA'], ['COP', 'CO'])).toEqual(['$25 · USD', '$25 · CAD', expect.stringMatching(/COP/)])
    expect(amounts(all, ['USD', 'US'], ['COP', 'CO'])[1]).not.toMatch(/COP.*COP/)   // said once
    expect(amounts(all, ['CAD', 'CA'])).toEqual(['$25 · CAD'])   // the only one that a search has found
    expect(amounts(['CAD'], ['CAD', 'CA'], ['CAD', 'CA'])).toEqual(['$25', '$25'])
    // its own page stands alone, so it always says so
    const page = async (currency: string, country: string) => { await load<OpsVoucher>(`/api/admin/ops/vouchers/${one.id}`, v => ({ ...v, currency, country })); return read(h(Vouchers, { me, rest: `/${one.id}` })) }
    expect(await page('CAD', 'CA')).toContain('gift voucher in CAD · given by staff')
    expect(await page('AED', 'AE')).toContain('gift voucher · given by staff')

    given.answers.set('/api/admin/ops/currencies', [{ currency: 'USD', country: 'US' }, { currency: 'AED', country: 'AE' }])
    expect(/<option value="(\w+)" selected/.exec(draw(h(Vouchers, { me, rest: '/new' })))![1]).toBe('USD')
  })

  it('tell what a refund took off them apart from changes by hand', async () => {
    const sold = await send<SaleDone>('/api/staff/voucher-sales', { run_id: w.runId, amount: 5000, tenders: cash(5000) })
    const code = sold.order.view.voucher!.code
    const { rows } = (await w.api('GET', `/api/admin/ops/vouchers?q=${code}`)).data
    await send(`/api/admin/ops/vouchers/${rows[0].id}/adjust`, { amount: -1000, reason: 'a slip at the counter' })
    await send(`/api/staff/orders/${sold.order.id}/refund`, { kind: 'amount', amount: 4000, reason: 'bought by mistake' })
    const v = await load<OpsVoucher>(`/api/admin/ops/vouchers/${rows[0].id}`)
    expect(v.history.filter(x => x.kind === 'adjust').map(x => [x.change, !!x.order_id]).sort()).toEqual([[-1000, false], [-4000, true]])
    const text = read(h(Vouchers, { me, rest: `/${rows[0].id}` }))
    expect(text).toContain('$50 started with $0 spent on orders $40 given back to the buyer $10 taken off by hand')
    expect(text).toContain('changed by hand −$10')
    expect(text).toContain('given back to the buyer −$40')
  })
})

describe('sending the email of an order again', () => {
  it('speaks of tickets only where there are some, in both places', async () => {
    const gift = await send<SaleDone>('/api/staff/voucher-sales', { run_id: w.runId, amount: 2500, buyer, tenders: cash(2500) })
    for (const [{ order }, title, what] of [[await sell(), 'send the tickets again', ': every ticket, with its code.'], [gift, 'send the confirmation again', '.']] as const) {
      const admin = (await w.api('GET', `/api/admin/orders/${order.id}`)).data as AdminOrder
      expect(read(h(Resend, { order, mail: true, onDone: nothing, onClose: nothing }))).toContain(title)
      const office = read(h(ResendDialog, { order: admin, mail: true, open: true, onDone: nothing, onClose: nothing }))
      expect(office).toContain(title)
      expect(office).toContain(`the same email as when they bought${what}`)
    }
  })
})

describe('the report on gift vouchers', () => {
  it('has a place of its own for what went back to buyers', async () => {
    given.query = 'from=2027-03-01&to=2027-03-31'
    await load('/api/admin/ops/runs')
    const row = { currency: 'USD', country: 'US', sold_count: 1, sold: 5000, given_count: 0, given: 0, spent: 0, refunded: 0, given_back: 4000, adjusted: -1000, outstanding_count: 0, outstanding: 0 }
    await load<VouchersReport>('/api/admin/ops/reports/vouchers?from=2027-03-01&to=2027-03-31', r => ({ ...r, rows: [row] }))
    const page = read(h(Reports, { me, rest: '/vouchers' }))
    expect(page).toContain('put back by refunds given back to buyers changed by hand')
    expect(page).toMatch(/\$40\b/)
  })
})

describe('groups in the back office', () => {
  it('are told what really happens to the email', async () => {
    const { reference } = await send('/api/groups', { run: w.slug, programme: 'school', group_name: 'Example School', contact_name: 'Example Guest', contact_email: 'guest@example.com', size: 10, locale: 'en' })
    const id = (await w.api('GET', '/api/admin/ops/groups')).data.rows.find((g: { reference: string }) => g.reference === reference).id
    await load(`/api/admin/ops/groups/${id}`)
    const page = (step: string, mail: boolean) => read(h(Groups, { me: at({ mail }), rest: `/${id}/${step}` }))
    expect(page('quote', true)).toContain('emails guest@example.com the price')
    expect(page('confirm', true)).toContain('and emails them to guest@example.com')
    for (const step of ['quote', 'confirm']) {
      expect(page(step, false)).toContain('no sending service is set up: the email is kept under emails, and the contact gets nothing.')
      expect(page(step, false)).not.toMatch(/emails (them to )?guest@example\.com/)
    }
  })

  it('and afterwards whether it went out, for a sending service can refuse it', async () => {
    const to = 'guest@example.com'
    const after = async (change: Partial<AdminEmailList['rows'][number]>) => {
      const l = await send<AdminEmailList>('/api/admin/emails/find', { to })
      given.answers.set('/api/admin/emails/find', { ...l, rows: [{ ...l.rows[0], id: 'eml_other', to_email: `another.${to}`, status: 'sent' }, { ...l.rows[0], to_email: to, ...change }, ...l.rows] })
      return mailed(to)
    }
    expect(await after({ status: 'sent' })).toBe('emailed to guest@example.com')
    expect(await after({ status: 'outbox', send_after: '2099-01-01T12:00:00.000Z', error: 'the sending service answered 401' })).toMatch(/^email to guest@example\.com: refused, tries again at \d\d:\d\d$/)
    expect(await after({ status: 'failed', error: 'the sending service answered 422' })).toBe('email to guest@example.com: failed')
    given.answers.clear()
    expect(await mailed(to)).toBe('look under emails whether it was sent')
  })
})

describe('a promo code in another currency', () => {
  it('shows its own amount, says why it is off here and cannot be switched on', async () => {
    const run = (await w.api('GET', `/api/admin/runs/${w.runId}`)).data as AdminRun
    await load<AdminPromo[]>(`/api/admin/runs/${w.runId}/promos`, rows => rows.map(p => (p.code === 'FIVER' ? { ...p, value: 1500000, currency: 'COP', active: false, scope: 'all' } : p)))
    const html = draw(h(RunPromos, { run }))
    expect(words(html)).toContain('COP 15,000')
    expect(words(html)).toContain('every run · off here, where prices are in USD')
    const [off, on] = ['FIVER', 'TEST10'].map(code => html.match(new RegExp(`<button[^>]*role="switch"[^>]*>(?:(?!</button>).)*${code} on|<label[^>]*>(?:(?!</label>).)*${code} on`))![0])
    expect(off).toContain('disabled')
    expect(on).not.toContain('disabled')
  })
})

describe('invented exhibitions', () => {
  it('say so in the list of runs and on their own page, in practice mode or not', async () => {
    const mark = (html: string) => />example</.test(html)
    for (const is_example of [true, false]) {
      await load<AdminRunRow[]>('/api/admin/runs', rows => rows.map(r => ({ ...r, is_example })))
      await load<AdminRun>(`/api/admin/runs/${w.runId}`, r => ({ ...r, is_example }))
      for (const practice of [true, false]) {
        expect(mark(draw(h(Runs, { me: at({ practice }), rest: '' })))).toBe(is_example)
        expect(mark(draw(h(Runs, { me: at({ practice }), rest: `/${w.runId}/promos` })))).toBe(is_example)
      }
    }
  })

  it('say so wherever staff choose one, too', async () => {
    await send('/api/admin/ops/partners', { name: 'Example City Pass', code: 'citypass', commission_bps: 0, active: true })
    for (const is_example of [true, false]) {
      await w.db.run(sql`update runs set is_example = ${is_example} where id = ${w.runId}`)
      expect((await load<StaffRun[]>('/api/staff/runs')).map(r => r.is_example)).toEqual([is_example])
      for (const path of ['/api/admin/runs', '/api/admin/ops/runs', '/api/admin/ops/partners', '/api/admin/orders']) await load(path)
      for (const [where, page] of Object.entries({ staff: h(Staff), orders: h(Orders, { me, rest: '' }), partners: h(Partners, { me, rest: '/import' }) })) {
        expect(/>example<| · example/.test(draw(page)), where).toBe(is_example)
      }
    }
    await w.db.run(sql`update runs set is_example = false where id = ${w.runId}`)
  })
})

describe('orders and vouchers from practice mode, once it is over', () => {
  it('are marked in the lists of both offices and on their own pages', async () => {
    const { order } = await sell({ time: '16:00' })
    const gift = await send<SaleDone>('/api/staff/voucher-sales', { run_id: w.runId, amount: 5000, tenders: cash(5000) })
    const voucher = (await w.api('GET', `/api/admin/ops/vouchers?q=${gift.order.view.voucher!.code}`)).data.rows[0]
    await load('/api/admin/runs')
    for (const practice_over of [false, true]) {
      const marked = <T extends object>(x: T): T => ({ ...x, practice_over })
      await load<{ rows: object[] }>('/api/admin/orders', list => ({ ...list, rows: list.rows.map(marked) }))
      await load<{ rows: object[] }>('/api/admin/ops/vouchers', list => ({ ...list, rows: list.rows.map(marked) }))
      await load<AdminOrder>(`/api/admin/orders/${order.id}`, marked)
      await load<OpsVoucher>(`/api/admin/ops/vouchers/${voucher.id}`, marked)
      const pages = { orders: h(Orders, { me, rest: '' }), order: h(OrderDetail, { id: order.id, me }), vouchers: h(Vouchers, { me, rest: '' }), voucher: h(Vouchers, { me, rest: `/${voucher.id}` }) }
      for (const [where, page] of Object.entries(pages)) expect(read(page).includes('only practice'), where).toBe(practice_over)
      expect(read(pages.order).includes('nobody paid for this')).toBe(practice_over)
      expect(read(pages.voucher).includes('can be spent')).toBe(!practice_over)

      const [run] = await load<StaffRun[]>('/api/staff/runs')
      await load<StaffOrder>(`/api/staff/orders/${order.id}`, o => ({ ...o, view: marked(o.view) }))
      const counter = read(h(BoxOfficeOrder, { me, run, id: order.id, onBack: nothing }))
      expect(['only practice', 'nobody paid for this'].map(x => counter.includes(x))).toEqual([practice_over, practice_over])
      const [hit] = (await send<OrderSearchResult>('/api/staff/orders/search', { q: order.view.number })).orders
      expect(read(h(Hit, { o: marked(hit), today: DAY, other: false })).includes('only practice')).toBe(practice_over)

      // nobody takes a gift voucher to the door, and there are no tickets to cancel
      await load<AdminOrder>(`/api/admin/orders/${gift.order.id}`, marked)
      await load<StaffOrder>(`/api/staff/orders/${gift.order.id}`, o => ({ ...o, view: marked(o.view) }))
      for (const page of [h(OrderDetail, { id: gift.order.id, me }), h(BoxOfficeOrder, { me, run, id: gift.order.id, onBack: nothing })]) {
        expect(['the gift voucher cannot be spent', 'the door'].map(x => read(page).includes(x))).toEqual([practice_over, false])
      }
    }
  })
})

describe('the activity log', () => {
  it('leaves out what only the server needs', () => {
    const detail = { number: 'ABCD-EFGH', order_id: 'ord_1', asked: { kind: 'full' }, answer: { amount: 1100, tickets: ['a', 'b'] } }
    expect(read(h(LogDetail, { action: 'refund.made', detail, currency: 'USD' })).trim()).toBe('number: ABCD-EFGH')
    expect(read(h(LogDetail, { action: 'sale.made', detail: { number: 'ABCD-EFGH', order_id: 'ord_1', change: 3200, asked: 'e3b0c442' }, currency: 'USD' })).trim()).toBe('number: ABCD-EFGH')
    expect(read(h(LogDetail, { action: 'voucher.adjusted', detail: { code: 'GIFT-ABCD', tx: 'vtx_1' }, currency: 'USD' })).trim()).toBe('code: GIFT-ABCD')
    expect(read(h(LogDetail, { action: 'something.else', detail: { answer: 'yes' }, currency: 'USD' }))).toContain('answer: yes')
  })
})

describe('a list from a partner', () => {
  it('is counted in words for one ticket and for many', () => {
    expect(kindsIn({ timed: 0, day: 0, open: 1 })).toBe('1 open ticket')
    expect(kindsIn({ timed: 1200, day: 1, open: 2 })).toBe('1,200 timed entry · 1 day ticket · 2 open tickets')
    expect(kindsIn({ timed: 0, day: 0, open: 0 })).toBe('')
  })
})

describe('refund sheets', () => {
  it('open on everything that is left, at the box office and in the back office', async () => {
    const { order } = await sell({ time: '16:00' })
    const admin = (await w.api('GET', `/api/admin/orders/${order.id}`)).data as AdminOrder
    expect(read(h(Refund, { order, money: moneyFor('USD', 'US'), mail: true, once: sendOnce(), onDone: nothing, onClose: nothing }))).toContain('everything that is left on this order goes back')
    expect(read(h(RefundDialog, { order: admin, mail: true, open: true, onDone: nothing, onClose: nothing }))).toContain('paid $11')
  })

  it('offer no amount where nothing can go back, only the tickets', async () => {
    const { order } = await sell({ time: '16:00', tickets: [{ id: w.ids.child, qty: 2 }] })
    const admin = (await w.api('GET', `/api/admin/orders/${order.id}`)).data as AdminOrder
    const page = (refundable: number) => read(h(RefundDialog, { order: { ...admin, refundable }, mail: true, open: true, onDone: nothing, onClose: nothing }))
    expect(page(2200)).toMatch(/everything chosen tickets an amount/)
    expect(page(0)).toMatch(/everything chosen tickets (?!an amount)/)
    const counter = read(h(Refund, { order: { ...order, refundable: 0 }, money: moneyFor('USD', 'US'), mail: true, once: sendOnce(), onDone: nothing, onClose: nothing }))
    expect(counter).toContain('chosen tickets the 2 tickets that have not been used are cancelled.')
    expect(counter).not.toMatch(/goes back, and|an amount/)
  })
})

describe('marketing in the back office', () => {
  it('has its own part of the menu, and every address there leads to its own page', () => {
    const menu = (path: string) => { given.path = path; return draw(h(Admin)) }
    const groups = [...menu('/admin').matchAll(/admin-group">([^<]*)</g)].map(m => m[1])
    expect(groups).toEqual(['overview', 'sales', 'marketing', 'set up', 'people and devices'])
    const PAGES = { 'reports/sources': 'where sales came from', links: 'links and qr codes', fever: 'fever', news: 'news and waiting lists', trackers: 'ad trackers' }
    for (const [path, label] of Object.entries(PAGES)) {
      for (const at of [`/admin/${path}`, `/admin/${path}/one`]) {
        const html = menu(at)
        expect(html.match(/<a[^>]*aria-current="page"[^>]*>.*?<\/a>/g)!.map(words).map(x => x.trim()), at).toEqual([label])
        expect(html, at).not.toContain('there is no page at this address')
      }
    }
    expect(menu('/admin/reports')).toMatch(/<a href="\/admin\/reports"[^>]*aria-current="page"/)   // the longer address of the other report does not take this one
  })

  it('says in the settings what guests see while something is missing, and lets only an owner change it', async () => {
    await load('/api/admin/settings')
    const page = async (change: Partial<CompanyPage>, practice = true) => {
      await load<CompanyPage>('/api/admin/marketing/company', c => ({ ...c, ...change }))
      return draw(h(Settings, { me: at({ practice }), rest: '' }))
    }
    const EXAMPLE = /practice mode: guests see an example ([^<]*)</
    const empty = await page({})
    expect(words(empty)).toMatch(/what guests see about the company .*postal address .*privacy page .*keep the link for guests who have not answered/)
    expect(EXAMPLE.exec(empty)![1]).toBe('address until you fill this in.')
    expect(EXAMPLE.exec(await page({ missing: ['support_email'] }))![1]).toBe('support email until you fill it in above.')   // the only one with its field in the form above
    expect(await page({ missing: [] })).not.toMatch(EXAMPLE)
    // for real nobody is shown an example, and what is off because of it is said here
    const OFF = /news, waiting lists and ad trackers are off: ([^<]*)</
    expect(await page({}, false)).not.toMatch(EXAMPLE)
    expect(OFF.exec(await page({}, false))![1]).toBe('the postal address, a support email and the privacy page are missing.')
    expect(OFF.exec(await page({ missing: ['support_email'] }, false))![1]).toBe('a support email is missing.')
    expect(await page({ missing: [] }, false)).not.toMatch(OFF)
    expect(empty).not.toMatch(OFF)
    // (in practice mode the example stands in for it, and guests do see the news box)
    expect(words(empty)).toMatch(/support email (?!.{0,12}optional).*for real guests, news, waiting lists and ad trackers stay off until it is there\..*privacy page .*for real guests, news, waiting lists and ad trackers stay off until it is there\./)
    const buttons = (html: string) => html.match(/<button[^>]*>(?:(?!<\/button>).)*save<\/button>/g)!
    expect(buttons(empty).map(b => /btn primary/.test(b))).toEqual([true, false])   // one red button on a page
    const manager = await page({ can_change: false })
    expect(buttons(manager)).toHaveLength(1)
    expect(words(manager)).toContain('only an owner can change this.')
    expect(manager.match(/<(?:textarea|input|button)[^>]*disabled[^>]*>/g)!.length).toBeGreaterThanOrEqual(3)
  })

  it('hangs a page into every run, says where fever\'s sales are, and warns before they are loaded in the wrong place', async () => {
    await load(`/api/admin/runs/${w.runId}`)
    const run = draw(h(Runs, { me, rest: `/${w.runId}/marketing` }))
    expect(run).toContain(`<a href="/admin/runs/${w.runId}/marketing" aria-current="page">guests and fever</a>`)
    expect(run).not.toContain('there is no page at this address')

    given.query = 'from=2027-03-01&to=2027-03-31'
    await load('/api/admin/ops/runs')
    await sell()
    await load('/api/admin/ops/reports/channels?from=2027-03-01&to=2027-03-31')
    expect(draw(h(Reports, { me, rest: '/channels' }))).toMatch(/fever&#x27;s sales are not in here\. see <a[^>]*href="\/admin\/reports\/sources"[^>]*>where sales came from<\/a>\./)

    const { id } = await send('/api/admin/ops/partners', { name: 'Other Pass', code: 'otherpass', commission_bps: 0, active: true })
    const form = async (name: string) => { await load<OpsPartner>(`/api/admin/ops/partners/${id}`, p => ({ ...p, name })); return read(h(Partners, { me, rest: `/${id}` })) }
    expect(await form('Fever Marketplace')).toContain('fever\'s sales go in on the fever page . loaded here as well, they would take places twice.')
    expect(await form('Other Pass')).not.toContain('fever')
  })

  it('draws the part "needs someone" on today also when it is empty, for what arrives later', async () => {
    const page = async (group_requests: number) => { await load<TodayView>('/api/admin/today', v => ({ ...v, attention: { group_requests, failed_emails: 0, ending: [] } })); return draw(h(Today, { me, rest: '' })) }
    expect(await page(0)).toMatch(/<div class="bo-attention"><\/div>/)
    expect(await page(2)).toMatch(/<div class="bo-attention"><a /)
    // and what is empty is not seen
    expect(readFileSync(new URL('../web/admin/marketing/marketing.css', import.meta.url), 'utf8')).toContain('.admin-section:has(> .bo-attention:empty) { display: none; }')
    expect(await page(0)).toMatch(/<section class="admin-section"[^>]*>(?:(?!<\/section>).)*<div class="bo-attention">/)
  })

  it('writes down what was done in sentences, with a way to the thing itself', () => {
    expect(['link.made', 'link.put_away', 'sources.downloaded', 'news.taken_off', 'waiting.told', 'fever_file.taken_back', 'fever_places.changed', 'run.announced', 'trackers.changed', 'company.changed'].map(actionWords))
      .toEqual(['made a link', 'put a link away', 'downloaded where sales came from', 'took people off the news list', 'told a waiting list that tickets are on sale', 'took a file from fever back',
        'changed the places fever sells', 'changed whether an exhibition is shown as coming soon', 'changed the ad trackers', 'changed what guests see about the company'])
    expect(actionWords('order.refunded')).toBe('order refunded')
    expect(['link', 'fever', 'news', 'trackers', 'org'].map(entity => linkFor({ entity, entity_id: 'x_1' }))).toEqual(['/admin/links/x_1', '/admin/fever', '/admin/news', '/admin/trackers', null])
    expect(['news_confirm', 'on_sale'].map(emailKind)).toEqual(['news: please confirm', 'tickets are on sale'])
  })
})
