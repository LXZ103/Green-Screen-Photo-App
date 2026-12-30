import { readFileSync } from 'node:fs'
import { createElement as h, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OrderView } from '../shared/api'
import type { AdminEmailList, AdminOrder, AdminPromo, AdminRun, AdminRunRow, CapacityPool, MoveOptions, TodayView } from '../shared/api-admin'
import type { DoorBoard } from '../shared/api-door'
import type { CompanyPage } from '../shared/api-marketing'
import type { OpsGroup, OpsGroupList, OpsPartner, OpsVoucher, OpsVoucherList, PaymentsReport, VouchersReport } from '../shared/api-ops'
import type { BoxOfficeDay, DayTotals, Me, OrderSearchResult, SaleDone, StaffOrder, StaffRun } from '../shared/api-staff'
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
import { daysFrom, mailed, moneyFrom as opsMoneyFrom, reportDays } from '../web/admin/ops/ui'
import Partners, { kindsIn } from '../web/admin/ops/partners'
import Vouchers from '../web/admin/ops/vouchers'
import { MoveDialog, RefundDialog, ResendDialog } from '../web/admin/orders/actions'
import OrderDetail from '../web/admin/orders/detail'
import Orders from '../web/admin/orders/index'
import Today from '../web/admin/overview/today'
import { actionWords, Detail as LogDetail, linkFor } from '../web/admin/parts/log'
import { COMING, emailKind, entryTimes, isComing, moneyFrom, ROLE, RUN_STATUS } from '../web/admin/parts/words'
import Activity from '../web/admin/people/activity'
import { switchedWords } from '../web/admin/people/devices'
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
import { FindPanel } from '../web/staff/door/find'
import { Answer, Today as DoorToday, type Shown } from '../web/staff/door/parts'
import { HEADLINE, logWords, undoneLine } from '../web/staff/door/words'
import Day from '../web/staff/day/index'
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

  it('says which of the tickets the photo booth scans, for one ticket and for more, on the screen and on paper', async () => {
    const page = async (qty: number) => read(h(Done, { done: await sell({ tickets: [{ id: w.ids.child, qty }], addons: [{ id: w.ids.photo, qty: 1 }] }), money: moneyFor('USD', 'US'), mail: true, today: '2027-03-10', onNext: nothing })).match(/the photo booth scans [^.]*\./g)
    expect(await page(1)).toEqual(Array(2).fill('the photo booth scans this ticket.'))
    expect(await page(2)).toEqual(Array(2).fill('the photo booth scans any of these tickets.'))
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

  it('says what to type to find a guest in few enough letters for a phone, and in full to somebody who has it read out', () => {
    const find = draw(h(FindPanel, { runId: w.runId, timezone: 'UTC', today: DAY, changed: {}, active: true, busy: false, mayUndo: () => false, onCheck: nothing, onLetIn: nothing, onLetAll: nothing, onUndo: nothing, onFailure: nothing }))
    const [, hint, full] = find.match(/placeholder="([^"]*)" aria-label="([^"]*)"/)!
    expect([hint, full]).toEqual(['name or number', 'order number, name or email'])
    expect(find).toContain('an email address works too, typed whole.')   // what the hint has no room for stands under the field
    expect(readFileSync(new URL('../web/staff/door/door.css', import.meta.url), 'utf8')).toMatch(/\.staff-door-search \.btn \{ gap: 8px; padding: 0 14px; \}/)   // the button leaves room for them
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

describe('a time that belongs to no one venue', () => {
  it('is on the reader’s own clock, and a gift voucher and an imported list say so', async () => {
    const CLOCK = '\\d+ \\w+ 20\\d\\d, \\d\\d:\\d\\d \\(your clock\\)'
    const sold = await send<SaleDone>('/api/staff/voucher-sales', { run_id: w.runId, amount: 5000, tenders: cash(5000) })
    const { id } = (await w.api('GET', `/api/admin/ops/vouchers?q=${sold.order.view.voucher!.code}`)).data.rows[0]
    await send(`/api/admin/ops/vouchers/${id}/status`, { status: 'void', reason: 'lost' })
    await load<OpsVoucher>(`/api/admin/ops/vouchers/${id}`); await load('/api/admin/ops/vouchers')
    const one = read(h(Vouchers, { me, rest: `/${id}` }))
    for (const said of [`made ${CLOCK}`, `paid \\$50 on ${CLOCK}`, `switched off by Owner on ${CLOCK}: lost`, 'when \\(your clock\\) what']) expect(one).toMatch(new RegExp(said))
    expect(read(h(Vouchers, { me, rest: '' }))).toContain('state made (your clock)')
    const partner = await send<{ id: string }>('/api/admin/ops/partners', { name: 'Example Hotel', code: 'HOTEL', commission_bps: 0, active: true })
    const list = await send<{ id: string }>('/api/admin/ops/partner-imports', { partner_id: partner.id, run_id: w.runId, csv: 'code\nCLOCK-01', filename: 'list.csv' })
    await load(`/api/admin/ops/partner-imports/${list.id}`); await load('/api/admin/ops/partner-imports'); await load('/api/admin/ops/partners')
    expect(read(h(Partners, { me, rest: `/imports/${list.id}` })).match(new RegExp(`imported ${CLOCK}`, 'g'))).toHaveLength(2)
    expect(read(h(Partners, { me, rest: '/imports' }))).toContain('imported (your clock) partner')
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

describe('the report on ways of paying', () => {
  it('says what free tickets would have cost, and shows no money for them', async () => {
    given.query = 'from=2027-03-01&to=2027-03-31'
    await load('/api/admin/ops/runs')
    const none = { taken: 0, refunds: 0, net: 0 }, total = { payments: 1, taken: 2200, refunds: 0, net: 2200, money_in: 2200 }
    await load<PaymentsReport>('/api/admin/ops/reports/payments?from=2027-03-01&to=2027-03-31', r => ({ ...r, groups: [{ currency: 'USD', country: 'US', total, rows: [{ provider: 'cash', payments: 1, taken: 2200, refunds: 0, net: 2200 }, { provider: 'comp', payments: 3, ...none, worth: 3586 }, { provider: 'invoice', payments: 0, ...none }] }] }))
    expect(read(h(Reports, { me, rest: '/payments' }))).toMatch(/way of paying payments taken refunds net cash 1 \$22 – \$22 free of charge 3 orders, would have cost \$35\.86 invoice – – – – every way of paying 1 \$22 \$0 \$22/)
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
    // with a run chosen it is still about every voucher in that currency, and says so
    const WHOSE = 'a gift voucher belongs to a currency, not to an exhibition: these are all vouchers in USD , wherever they were bought or spent.'
    expect(page).not.toContain(WHOSE)
    given.query += `&run=${w.runId}`
    await load<VouchersReport>(`/api/admin/ops/reports/vouchers?run=${w.runId}&from=2027-03-01&to=2027-03-31`, r => ({ ...r, rows: [row] }))
    expect(read(h(Reports, { me, rest: '/vouchers' }))).toContain(WHOSE)
  })
})

describe('the days of a report', () => {
  it('end with the latest today of the venues and count back from the earliest, so that no run covers more alone than every run', () => {
    const west = { today: '2026-12-30' }, east = { today: '2026-12-31' }, days = (run: typeof west | null, from = '', to = '') => { const d = reportDays([east, west], run, { from, to }); return `${d.from} ${d.to} ${d.quick}` }
    expect([days(null), days(west), days(east)]).toEqual(['2026-12-17 2026-12-31 14', '2026-12-17 2026-12-30 14', '2026-12-18 2026-12-31 14'])
    for (const n of ['7', '14', '30', '90']) {
      const all = reportDays([east, west], null, { from: '', to: '' }).lastDays(n), one = reportDays([east, west], west, { from: '', to: '' }).lastDays(n)
      expect([all.from, days(null, all.from, all.to), days(west, one.from, one.to)]).toEqual([one.from, `${all.from} 2026-12-31 ${n}`, `${one.from} 2026-12-30 ${n}`])
    }
    // days chosen by hand stay as they are, and no length is marked for them
    expect([days(null, '2026-12-01', '2026-12-14'), days(null, '', '2026-12-14'), days(null, '2026-12-18', '2026-12-31')]).toEqual(['2026-12-01 2026-12-14 ', '2026-12-01 2026-12-14 ', '2026-12-18 2026-12-31 '])
    expect([daysFrom('2026-12-29', '2026-12-30'), daysFrom('2026-12-30', '2026-12-30')]).toEqual(['29 Dec 2026 to 30 Dec 2026', '30 Dec 2026'])   // one day is named once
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
    expect(page('quote', true)).toMatch(/the programme “[^”]+” is \$[\d.]+ a person/)
    for (const step of ['quote', 'confirm']) {
      expect(page(step, false)).toContain('no sending service is set up: the email is kept under emails, and the contact gets nothing.')
      expect(page(step, false)).not.toMatch(/emails (them to )?guest@example\.com/)
    }
  })

  it('say when somebody asked on the clock of the venue, as the notes beside it do, and name the place', async () => {
    const there = { created_at: '2027-03-10T09:16:00.000Z', timezone: 'America/Chicago' }
    const list = await load<OpsGroupList>('/api/admin/ops/groups', l => ({ ...l, rows: l.rows.map(g => ({ ...g, ...there })) }))
    expect(read(h(Groups, { me: at({}), rest: '' }))).toMatch(/10 Mar( 2027)?, 03:16 Chicago time/)
    await load<OpsGroup>(`/api/admin/ops/groups/${list.rows[0].id}`, g => ({ ...g, ...there }))
    expect(read(h(Groups, { me: at({}), rest: `/${list.rows[0].id}` }))).toContain('asked on 10 mar 2027, 03:16 (chicago time)')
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

describe('the exhibition a device works on', () => {
  it('is chosen by its city, which stands out as much as the show: one show can be in several cities', async () => {
    const own = await load('/api/staff/runs') as { id: string; name: string; city: string; venue: string }[]
    const two = [own[0], { ...own[0], id: 'run_other', city: 'Seattle', venue: 'Cannery Pier Exhibition Hall' }]
    given.answers.set('/api/staff/runs', two)
    const picks = draw(h(Staff)).split('staff-pick').slice(1)
    expect(picks).toHaveLength(2)
    two.forEach((r, i) => {
      const bold = [...picks[i].matchAll(/<span class="strong"[^>]*>([^<]*)</g)].map(m => words(m[1]))
      expect(bold).toEqual([words(r.name), words(r.city)])
    })
  })
})

describe('a run that is not on sale and that guests see as coming soon', () => {
  const stands = (status: string, announced: boolean) => w.db.run(sql`update runs set status = ${status}, announced = ${announced} where id = ${w.runId}`)
  afterAll(() => stands('on_sale', false))

  it('says so to staff and in the back office, where it leads to its page. A draft that nobody knows of stays a draft', async () => {
    for (const [status, announced, says, page] of [['draft', true, 'coming soon', true], ['paused', true, 'coming soon', true], ['draft', false, null, false], ['paused', false, null, true], ['on_sale', true, null, true]] as const) {
      const which = `${status} ${announced}`
      await stands(status, announced)
      await load('/api/staff/runs'); await load('/api/admin/runs'); await load(`/api/admin/runs/${w.runId}`)
      const list = draw(h(Runs, { me, rest: '' })), own = draw(h(Runs, { me, rest: `/${w.runId}/promos` }))
      for (const html of [draw(h(Staff)), list, own]) expect(/>coming soon</.test(html), which).toBe(!!says)
      for (const html of [list, own]) expect(html, which).toContain(`>${RUN_STATUS[status].label}<`)   // what it is for us stands beside it
      expect(own.includes('its page in the store'), which).toBe(page)
    }
  })

  it('is explained as what guests see, and only as long as they can see it', () => {
    const run = { announced: true, state: 'soon' } as const
    expect((['draft', 'on_sale', 'paused', 'ended'] as const).map(status => isComing(run, status))).toEqual([true, false, true, false])
    expect([isComing({ ...run, state: 'ended' }, 'draft'), isComing({ ...run, announced: false }, 'draft')]).toEqual([false, false])
    expect(COMING.means).toContain('guests see it as coming soon')
    expect(RUN_STATUS.draft.means).toContain('not in the store yet')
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
  it('says facts as people do: a share, money, several changes at once. What is empty is left out', () => {
    const said = (action: string, detail: object, currency?: string) => `${actionWords(action, detail)} | ${read(h(LogDetail, { action, detail, currency })).trim()}`
    expect(said('partner.created', { name: 'City Pass', code: 'CITY', commission_bps: 1000, active: true })).toBe('partner created | name: City Pass · code: CITY · commission: 10% · active: yes')
    expect(said('partner.changed', { name: 'City Pass', changed: { active: { from: true, to: false }, commission_bps: { from: 1000, to: 1250 } } }))
      .toBe('partner changed | name: City Pass · active: yes → no · commission: 10% → 12.5%')
    expect(said('company.changed', { changed: ['privacy page', 'address'] })).toBe('changed what guests see about the company | changed: privacy page, address')
    expect(said('voucher.adjusted', { code: 'GIFT-ABCD', amount: 500, currency: 'USD', to: 3000, from: 2500, reason: 'a mistake' })).toBe('voucher adjusted | code: GIFT-ABCD · amount: $5 · from: $25 · to: $30 · reason: a mistake')
    expect(said('voucher.switched_off', { code: 'GIFT-ABCD', reason: null })).toBe('voucher switched off | code: GIFT-ABCD')
    expect(said('order.refunded', { number: 'ABCD-EFGH', amount: 2000, tickets: 1, full: false }, 'USD')).toBe('order refunded | number: ABCD-EFGH · amount: $20 · tickets: 1')
    expect(said('order.refunded', { number: 'ABCD-EFGH', full: true }, 'USD')).toBe('order refunded | number: ABCD-EFGH · the whole order: yes')
    expect(said('order.comped', { number: 'ABCD-EFGH', amount: 2200, reason: 'a prize' }, 'USD')).toBe('gave an order free of charge | number: ABCD-EFGH · would have cost: $22 · reason: a prize')
    expect(said('kiosk.revoked', { name: 'Entrance' })).toBe('stopped a kiosk | name: Entrance')
    expect(said('ticket.admitted_anyway', { why: 'wrong_day', order: 'ABCD-EFGH' })).toBe('ticket admitted anyway | why: wrong day · order: ABCD-EFGH')
    expect(said('group.confirmed', { reference: 'GRP-ABCD', pay: 'comp' })).toBe('group confirmed | reference: GRP-ABCD · pay: free of charge')
    expect(said('ticket_type.updated', { code: 'child', name: { from: { en: 'Child', es: 'Niño' }, to: { en: 'Child', es: 'Infantil' } }, description: { from: null, to: { en: 'Up to 12', es: '' } } }))
      .toBe('ticket type updated | code: child · name: Child / Niño → Child / Infantil · description: nothing → Up to 12')
    expect(said('addon.updated', { code: 'photo', photo: { from: { prints: 1, digital: true }, to: null } })).toBe('addon updated | code: photo · photo: prints 1, digital yes → nothing')
    expect(said('venue.updated', { name: 'Hall', tax: { from: { mode: 'none', rate_bps: 0, label: { en: '', es: '' } }, to: { mode: 'added', rate_bps: 950, label: { en: 'Tax', es: '' } } } }))
      .toBe('venue updated | name: Hall · tax: mode none, rate 0%, label nothing → mode added, rate 9.5%, label Tax')
  })
  it('says what a promo code takes off as money or as a percentage, also when it turns from one into the other', async () => {
    const code = { label: { en: 'friends', es: 'amigos' }, max_uses: null, starts_on: null, ends_on: null, scope: 'all', active: true }, all = `/api/admin/runs/${w.runId}/promos`
    const { id } = await send(all, { ...code, code: 'FRIENDS', kind: 'amount', value: 500 })
    for (const next of [{ kind: 'amount', value: 700 }, { kind: 'percent', value: 15 }, { kind: 'percent', value: 20 }, { kind: 'percent', value: 20, max_uses: 9 }]) expect((await w.api('PUT', `${all}/${id}`, { ...code, code: 'FRIENDS', ...next })).status).toBe(200)
    await load('/api/admin/activity')
    const page = read(h(Activity))
    for (const line of ['promo created code: FRIENDS · kind: amount · scope: all · value: $5', 'code: FRIENDS · kind: amount · value: $5 → $7', 'code: FRIENDS · kind: amount → percent · value: $7 → 15%', 'code: FRIENDS · kind: percent · value: 15% → 20%', 'code: FRIENDS · max uses: nothing → 9']) expect(page).toContain(line)
  })
  it('names the run instead of its address, and says which places were changed or closed', async () => {
    const at = { date: NEXT, kind: 'slot', time: '16:00' }, day = { date: NEXT, kind: 'day' }
    for (const change of [{ ...at, capacity: 90 }, { ...at, capacity: 90 }, { ...at, capacity: null }, { ...at, capacity: null }, { ...at, closed: true }, { ...at, closed: false }, { ...day, closed: true }, { ...day, closed: false }]) await send(`/api/admin/runs/${w.runId}/capacity`, change)
    for (const closed of [true, false]) await send(`/api/admin/runs/${w.runId}/capacity/day`, { date: NEXT, closed })
    await load('/api/admin/activity')
    const page = read(h(Activity)), here = 'run: Test, Testville · date: 12 mar 2027', booked = /booked: \d+ · /g
    const lines = page.replace(/open the run /g, '').replace(booked, '').replace(/ · booked: \d+/g, '')
    expect(lines.match(/changed how many people fit .{0,60}time: 4 pm/g)).toHaveLength(2)   // the same number once more is no change
    for (const line of [`changed how many people fit ${here} · time: 4 pm · capacity: 90`, `changed how many people fit ${here} · time: 4 pm · capacity: back to the run's own`, `closed an entry time ${here} · time: 4 pm`, `opened an entry time again ${here} · time: 4 pm`,
      `closed the day tickets of one day ${here}`, `opened the day tickets of one day again ${here}`, `closed a whole day ${here}`, `opened a whole day again ${here}`]) expect(lines).toContain(line)
    expect(page).not.toContain(w.slug)
  })
})

describe('people and devices', () => {
  it('a role says all that it opens on the staff screens', async () => {
    await load('/api/staff/runs')
    const opens = (role: Me['role']) => { given.me = { ...me, role }; return [...draw(h(Staff)).matchAll(/staff-tile-label">([^<]*)</g)].map(m => words(m[1])) }
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(w.runId) })   // the exhibition this device works on
    try {
      expect([opens('door'), ROLE.door.can]).toEqual([['scan at the door'], 'scans tickets at the door'])
      expect([opens('box_office'), ROLE.box_office.can]).toEqual([['sell tickets', 'find an order', 'scan at the door', 'today\'s totals'], 'sells at the counter, looks up and moves orders, scans at the door, sees the day\'s totals'])
    } finally { given.me = me; vi.unstubAllGlobals() }
  })
  it('a kiosk that is switched on again may still have to be set up: only a photo booth simply works again', () => {
    expect([switchedWords({ name: 'Exit', kind: 'booth' }, true), switchedWords({ name: 'Entrance', kind: 'kiosk' }, true), switchedWords({ name: 'Entrance', kind: 'kiosk' }, false)])
      .toEqual(['Exit works again', 'Entrance is switched on. if it was stopped on its own screen, set it up there again.', 'Entrance is switched off'])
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

  it('of an order that was free of charge gives no money back, and nothing on its page says that somebody paid', async () => {
    const { order } = await sell({ time: '16:00', tickets: [{ id: w.ids.child, qty: 3 }], tenders: [{ type: 'comp', reason: 'press night' }] }), at = `/api/admin/orders/${order.id}`
    const office = async () => { const o = await load<AdminOrder>(at); return { o, page: read(h(OrderDetail, { id: o.id, me })) } }
    const sheet = async (o: AdminOrder, body: object) => {
      given.answers.set(`${at}/refund-preview`, await send(`${at}/refund-preview`, body))
      return read(h(RefundDialog, { order: o, mail: true, open: true, onDone: nothing, onClose: nothing }))
    }
    const { o, page } = await office()
    expect(page).toContain('total $33 given free of charge: nobody paid $0')
    expect(page).toMatch(/payments given free of charge .{0,40} · by Owner would have cost \$33/)
    const before = await sheet(o, { mode: 'full' })
    expect(before).toMatch(/everything chosen tickets given free of charge goes back to the guest nothing nobody paid for this order: it was given free of charge 3 tickets cancelled, and 3 places go back on sale .* cancel 3 tickets/)
    expect(before).not.toMatch(/an amount|\$/)
    await send(`${at}/refund`, { mode: 'tickets', ticket_ids: [o.tickets[0].id], reason: 'one stays at home' })
    const after = await office()
    expect(after.page).toContain('total $33 given free of charge: nobody paid $0 tickets')
    expect(after.page).toMatch(/no money to give back: it was free of charge .{0,40} · by Owner why: one stays at home/)
    expect(after.page).toContain('amount: $0 · reason: one stays at home · tickets: 1')
    expect(after.page).not.toMatch(/given back|paid by|\$11/)
    // the guest reads that a ticket was cancelled, and of no money
    const mail = (await w.api('GET', `/api/admin/emails/${after.o.emails.find(m => m.kind === 'refund')!.id}`)).data
    expect(mail.subject).toMatch(/^Your cancelled tickets for /)
    expect(mail.html).not.toMatch(/refunded|\$/)
    const own = (await w.api('GET', `/api/orders/${order.view.token}`)).data as OrderView
    expect([own.refunded, own.payments.map(p => [p.kind, p.provider])]).toEqual([0, [['charge', 'comp']]])
    await load('/api/admin/orders')
    expect(read(h(Orders, { me, rest: '' }))).toMatch(new RegExp(`${o.number}.{0,90}2 people \\$33 free of charge`))
  })

  it('of an order that was free of charge gives no money back at the box office either, and the totals of the day count it apart', async () => {
    const { order } = await sell({ time: '17:00', tickets: [{ id: w.ids.child, qty: 3 }], tenders: [{ type: 'comp', reason: 'a school prize' }] }), at = `/api/staff/orders/${order.id}`
    const run = (await w.api('GET', '/api/staff/runs')).data[0] as StaffRun
    const counter = async () => { await load(at); return read(h(BoxOfficeOrder, { me, run, id: order.id, onBack: nothing })) }
    const sheet = async (o: StaffOrder, body: object) => {
      given.answers.set(`${at}/refund-preview`, await send(`${at}/refund-preview`, body))
      return read(h(Refund, { order: o, money: moneyFor('USD', 'US'), mail: true, once: sendOnce(), onDone: nothing, onClose: nothing }))
    }
    expect(await counter()).toMatch(/\$33 given free of charge guest .* money given free of charge .{0,40} · Owner “a school prize” would have cost \$33/)
    const before = await sheet(order, { kind: 'full' })
    expect(before).toContain('everything chosen tickets the 3 tickets that have not been used are cancelled.')
    expect(before).not.toMatch(/an amount|goes back, and|\$/)
    await send(`${at}/refund`, { kind: 'tickets', ticket_ids: [order.tickets[0].id], reason: 'one stays at home' })
    const after = await counter()
    expect(after).toMatch(/no money to give back: it was free of charge .{0,60} “one stays at home”/)
    expect(after).toContain('1 ticket cancelled · “one stays at home”')
    expect(after).not.toMatch(/refunded|−\$/)
    // (the payments of this test were made on another day: here is what the server says of one that was free, among them)
    await load<DayTotals>(`/api/staff/runs/${run.id}/totals`, t => ({ ...t, tenders: [...t.tenders.filter(x => x.provider !== 'comp'), { provider: 'comp', in: 0, in_count: 1, refunds: 0, refund_count: 0, net: 0, worth: 3300 }] }))
    const day = read(h(Day, { me, run, rest: '', onExit: nothing }))
    expect(day).toContain('free of charge 1 order, would have cost $33')
    expect(day).toContain('with gift vouchers')
    expect(day).not.toContain('with gift vouchers and free of charge')
    // once nothing of it is left it is cancelled, also in the list of what was found
    const found = async () => { const { status, refunded } = (await send<OrderSearchResult>('/api/staff/orders/search', { q: order.view.number })).orders[0]; return [status, refunded] }
    expect(await found()).toEqual(['paid', 0])
    await send(`${at}/refund`, { kind: 'full', reason: 'nobody comes' })
    expect(await counter()).toMatch(/ cancelled practice \$33 given free of charge guest /)
    expect(await found()).toEqual(['cancelled', 0])
  })

  it('of a gift voucher speaks of no tickets, and one that was given away is only cancelled: the guest is told so', async () => {
    const gone = async (tenders: object[]) => {
      const { order } = await send<SaleDone>('/api/staff/voucher-sales', { run_id: w.runId, amount: 2500, buyer, tenders }), at = `/api/admin/orders/${order.id}`
      const o = await load<AdminOrder>(at)
      given.answers.set(`${at}/refund-preview`, await send(`${at}/refund-preview`, { mode: 'full' }))
      const sheet = read(h(RefundDialog, { order: o, mail: true, open: true, onDone: nothing, onClose: nothing }))
      const { order: done } = await send(`${at}/refund`, { mode: 'full', reason: 'a mistake' })
      const mail = (await w.api('GET', `/api/admin/emails/${(done as AdminOrder).emails.find(m => m.kind === 'refund')!.id}`)).data
      return { sheet, subject: mail.subject as string, words: words(mail.html) }
    }
    const paid = await gone(cash(2500)), free = await gone([{ type: 'comp', reason: 'a prize' }])
    for (const { sheet, words } of [paid, free]) {
      expect(sheet).toContain('the guest gets an email saying so')
      expect(sheet).not.toMatch(/no ticket is|every ticket/)
      expect(words).toContain('What was on this order can no longer be used.')
      expect(words).not.toMatch(/tickets on/i)
    }
    expect([paid.subject, paid.words]).toEqual([expect.stringMatching(/^Your refund for /), expect.stringContaining('We have refunded $25')])
    expect([free.subject, free.words]).toEqual([expect.stringMatching(/^Your cancelled order for /), expect.stringContaining('Your order has been cancelled')])
    expect(free.words).not.toMatch(/refunded|\$/)
    expect(free.sheet).toMatch(/goes back to the guest nothing nobody paid for this order.* cancel the voucher/)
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
    expect(words(empty)).toContain('guests see it under the news box and in emails that ask for news.')
    expect(words(empty)).toMatch(/what guests see about the company .*postal address .*privacy page .*remember where a guest came from until they say no/)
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
