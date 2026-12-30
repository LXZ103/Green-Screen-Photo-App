// Places that two sellers share: fever sells some of them, we sell the others, and nobody ever sells one of the other's.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { createElement as h, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdminRun, CapacityPool } from '../shared/api-admin'
import { createApp } from '../server/app'
import { loadConfig } from '../server/config'
import { compile, sql, type Db, type Sql } from '../server/db/index'
import { capacityDay, saveRun, setCapacity, todayView } from '../server/domain/admin'
import { createDevice, createStaff } from '../server/domain/auth'
import { runById, type RunRow } from '../server/domain/catalog'
import { agreeWithFever, clashes, feverSold, keepForFever, setPlaces } from '../server/domain/places'
import { newId } from '../server/lib/ids'
import { buyer, cookieJar, FIXTURE, makeWorld, OWNER, type World } from './helpers'

// The pages are drawn once, as plain html, as in staff-screens.test.ts; a button is pressed by running what it would run.
const given = vi.hoisted(() => {
  // as soon as it is loaded, the router starts to listen to the back button
  Object.assign(globalThis, { window: { addEventListener() {} }, location: { pathname: '/', search: '', hash: '', host: 'test', origin: 'http://test' }, document: { referrer: '' } })
  return { query: '', drawing: false, answers: new Map<string, unknown>(), buttons: [] as { words: string; off: boolean; press: () => unknown }[], ask: (_method: string, _path: string, _body?: unknown): Promise<unknown> => Promise.resolve() }
})
vi.mock('../web/lib/router', async original => ({ ...(await original<object>()), useQuery: () => new URLSearchParams(given.query) }))
vi.mock('../web/lib/api', async original => ({ ...(await original<object>()), api: {
  get: (path: string) => (given.drawing ? given.answers.get(path) : given.ask('GET', path)), post: (path: string, body: unknown) => given.ask('POST', path, body), put: (path: string, body: unknown) => given.ask('PUT', path, body),
} }))
vi.mock('../web/lib/hooks', async original => ({ ...(await original<object>()), useLoad: (load: () => unknown) => { const data = load(); return { data, error: null, loading: !data, reload() {}, set() {} } } }))
vi.mock('../web/ui/kit', async original => {
  const kit = await original<typeof import('../web/ui/kit')>()
  return { ...kit, Button: (p: Parameters<typeof kit.Button>[0]) => { given.buttons.push({ words: [p.children].flat().join(''), off: !!p.disabled, press: () => p.onClick?.({} as never) }); return kit.Button(p) } }
})

import { ApiFailure } from '../web/lib/api'
import { FeverLine, figuresFrom, MarketingLines, TodayMarketing } from '../web/admin/marketing/attention'
import { orderWords, RunMarketingPage, shareWords, whole } from '../web/admin/marketing/run-marketing'
import RunCapacity, { feverWords, troubleAt } from '../web/admin/setup/run-capacity'
import { ToastHost } from '../web/ui/kit'

const TODAY = '2027-03-10', DAY = '2027-03-11', LATER = '2027-03-12', NOW = new Date('2027-03-10T09:00:00Z')

let w: World
beforeAll(() => {
  Reflect.deleteProperty(globalThis, 'window')   // everything is loaded now, and with a window around, the database in memory would take this for a browser
  const say = console.error
  vi.spyOn(console, 'error').mockImplementation((...a) => { if (!String(a[0]).includes('useLayoutEffect')) say(...a) })
})
beforeEach(async () => { w = await makeWorld(); await w.signIn() })

// ---- what the tests do ----

type Answer = { status: number; data: any }
const fine = (r: Answer) => { expect(r.status, JSON.stringify(r.data)).toBe(200); return r.data }
const refused = (r: Answer, code: string, words?: string) => { expect([r.status >= 400, r.data?.error?.code], JSON.stringify(r.data)).toEqual([true, code]); if (words !== undefined) expect(r.data.error.message).toBe(words) }

const tab = () => w.api('GET', `/api/admin/marketing/runs/${w.runId}`)
const save = (body: object) => w.api('PUT', `/api/admin/marketing/runs/${w.runId}`, body)
const keep = async (fever: { slot?: number; day?: number; open?: number }) => fine(await save({ fever }))
const agreed = (body: object = { kind: 'slot' }) => w.api('POST', `/api/admin/marketing/runs/${w.runId}/places/agreed`, body)
/** numbers of its own for one time, as the day's page sends them */
const place = (body: object) => w.api('PUT', `/api/admin/marketing/runs/${w.runId}/places`, { kind: 'slot', date: DAY, time: '11:00', hall: null, fever: null, ...body })
const daily = async (date = DAY) => fine(await w.api('GET', `/api/admin/marketing/runs/${w.runId}/places?date=${date}`))
const at = async (time = '11:00', date = DAY) => (await daily(date)).slots.find((s: any) => s.time === time)
const today = async () => fine(await w.api('GET', '/api/admin/marketing/today'))
const lines = async (): Promise<string[]> => (await today()).lines.map((l: any) => l.text)
/** more people come in at a time than the five of the invented exhibition */
const hall = (n: { slot?: number; day?: number; open?: number }) => w.db.run(sql`update runs set slot_capacity = ${n.slot ?? 5}, day_capacity = ${n.day ?? 8}, open_capacity = ${n.open ?? 50} where id = ${w.runId}`)
const run = (): Promise<RunRow> => runById(w.db, w.orgId, w.runId)
/** changes the run on the page with its details, where the hall stands too */
const details = async (change: object) => fine(await w.api('PUT', `/api/admin/runs/${w.runId}`, { ...fine(await w.api('GET', `/api/admin/runs/${w.runId}`)), ...change }))

let ip = 1
/** every guest sits at a computer of their own */
const guest = () => { ip++; return w.visitor(`10.1.${ip >> 8}.${ip & 255}`).api }
const wish = (qty: number, extra: object = {}) => ({ run: w.slug, access: 'timed', date: DAY, time: '11:00', tickets: [{ id: w.ids.adult, qty }], addons: [], buyer, locale: 'en', ...extra })
const order = (qty: number, extra: object = {}) => guest()('POST', '/api/orders', wish(qty, extra))
async function buy(qty: number, extra: object = {}): Promise<any> {
  const api = guest(), made = fine(await api('POST', '/api/orders', wish(qty, extra)))
  return fine(await api('POST', `/api/orders/${made.token}/pay`, { outcome: 'approve' }))
}
const dayTickets = (qty: number) => ({ access: 'day', time: undefined, tickets: [{ id: w.ids.day, qty }] })
const openTickets = (qty: number) => ({ access: 'open', date: undefined, time: undefined, tickets: [{ id: w.ids.flex, qty }] })
const desk = (qty: number, extra: object = {}) => w.api('POST', '/api/staff/sales', { run_id: w.runId, access: 'timed', date: DAY, time: '11:00', tickets: [{ id: w.ids.adult, qty }], tenders: [{ type: 'cash', tendered: 500_000 }], ...extra })
const idOf = async (number: string) => (await w.db.one<{ id: string }>(sql`select id from orders where number = ${number}`))!.id
/** everything taken at a time: what guests have, and what they are paying for right now */
const taken = async (time = '11:00', date = DAY, kind = 'slot') => (await w.db.one<{ n: number }>(sql`select sold + held as n from slots where kind = ${kind} and date = ${date} and time = ${time}`))?.n ?? 0

let nextSale = 1
interface Sale { run?: string | null; event?: string; name?: string; ticket?: string; people?: Record<string, number>; qty?: number; date?: string | null; time?: string | null; state?: string; kind?: string; free?: boolean; example?: boolean; ignored?: boolean; got?: string; via?: 'feed' | 'file'; org?: string }
/** a sale fever told us about: written down directly, because reading fever's files and answers is another part's work */
async function fever(o: Sale = {}): Promise<void> {
  const org = o.org ?? w.orgId, runId = o.run === undefined ? w.runId : o.run, ref = o.event ?? `event ${runId}`, id = newId('fvo')
  await w.db.run(sql`insert into fever_shows (id, org_id, ref, name, run_id, ignored, people, is_example) values (${newId('fvs')}, ${org}, ${ref}, ${o.name ?? 'Test Show'}, ${runId}, ${o.ignored ?? false}, ${sql.json(o.people ?? {})}, ${o.example ?? false})
    on conflict (org_id, ref) do update set people = excluded.people, ignored = excluded.ignored`)
  await w.db.run(sql`insert into fever_orders (id, org_id, show_id, via, ref, sold_at, currency, taken, tickets, lines, got, is_example)
    values (${id}, ${org}, (select id from fever_shows where org_id = ${org} and ref = ${ref}), ${o.via ?? 'file'}, ${`F${nextSale++}`}, '2027-03-01T10:00:00Z', 'USD', 2000, 1, 1, ${o.got ?? '2027-03-10T07:10:00Z'}, ${o.example ?? false})`)
  await w.db.run(sql`insert into fever_tickets (order_id, ref, org_id, name, kind, free, qty, price, visit_date, visit_time, state)
    values (${id}, '1', ${org}, ${o.ticket ?? 'general admission'}, ${o.kind ?? 'ticket'}, ${o.free ?? false}, ${o.qty ?? 1}, 2000, ${o.date === undefined ? DAY : o.date}, ${o.time === undefined ? '11:00' : o.time}, ${o.state ?? 'valid'})`)
}

// ---- nobody sells the other's places ----

describe('five places, three of them fever\'s: the third buyer is refused', () => {
  beforeEach(() => keep({ slot: 3 }))
  /** two people have the two places we may sell, whichever way they came in */
  const full = async (time = '11:00', date = DAY) => expect(await taken(time, date)).toBe(2)

  it('in the store', async () => {
    expect(fine(await w.api('GET', `/api/runs/${w.slug}/day?date=${DAY}`)).slots.find((s: any) => s.time === '11:00')).toMatchObject({ left: 2, capacity: 2 })
    fine(await order(1)); fine(await order(1))
    refused(await order(1), 'sold_out')
    await full()
    expect(fine(await w.api('GET', `/api/runs/${w.slug}/day?date=${DAY}`)).slots.find((s: any) => s.time === '11:00')).toMatchObject({ left: 0, state: 'sold_out' })
    refused(await order(3, { time: '12:00' }), 'sold_out')
  })
  it('at the desk', async () => {
    fine(await desk(2))
    refused(await desk(1), 'sold_out')
    await full()
  })
  it('at a kiosk', async () => {
    const { token } = await createDevice(w.db, w.orgId, { kind: 'kiosk', name: 'foyer', run_id: w.runId })
    const kiosk = (qty: number) => w.visitor('10.9.9.9').api('POST', '/api/orders', wish(qty, { date: TODAY, buyer: {} }), { authorization: `Bearer ${token}` })
    fine(await kiosk(2))
    refused(await kiosk(1), 'sold_out')
    await full('11:00', TODAY)
  })
  it('in a partner\'s list', async () => {
    const partner = fine(await w.api('POST', '/api/admin/ops/partners', { name: 'Example City Pass', code: 'citypass', commission_bps: 0, active: true }))
    const list = (codes: string[]) => ({ partner_id: partner.id, run_id: w.runId, filename: 'list.csv', csv: ['code,date,time', ...codes.map(c => `${c},${DAY},11:00`)].join('\n') })
    const checked = fine(await w.api('POST', '/api/admin/ops/partner-imports/check', list(['pass-0001', 'pass-0002', 'pass-0003'])))
    expect(checked).toMatchObject({ total: 3, created: 2, skipped: 1 })
    expect(fine(await w.api('POST', '/api/admin/ops/partner-imports', list(['pass-0001', 'pass-0002', 'pass-0003'])))).toMatchObject({ created: 2, skipped: 1 })
    refused(await w.api('POST', '/api/admin/ops/partner-imports', list(['pass-0004'])), 'nothing_to_import')
    await full()
  })
  it('in a move, by the guest and by staff', async () => {
    await buy(2)
    const other = await buy(1, { time: '12:00' }), id = await idOf(other.number)
    refused(await w.visitor('10.3.0.1').api('POST', `/api/orders/${other.token}/move`, { date: DAY, time: '11:00' }), 'sold_out')
    refused(await w.api('POST', `/api/staff/orders/${id}/move`, { date: DAY, time: '11:00' }), 'sold_out')
    refused(await w.api('POST', `/api/admin/orders/${id}/move`, { date: DAY, time: '11:00' }), 'sold_out')
    expect(fine(await w.api('GET', `/api/admin/orders/${id}/move-options?date=${DAY}`)).day.slots.find((s: any) => s.time === '11:00')).toMatchObject({ left: 0 })
    await full()
    expect(await taken('12:00')).toBe(1)
  })
  it('when they pay after their time ran out and the places are gone', async () => {
    const slow = guest(), late = fine(await slow('POST', '/api/orders', wish(1)))
    w.setNow('2027-03-10T09:30:00Z')
    await buy(2)
    refused(await slow('POST', `/api/orders/${late.token}/pay`, { outcome: 'approve' }), 'hold_expired')
    await full()
  })
  it('after a scan was undone', async () => {
    // both come in, one of them is refunded, which sells the place again, and then it turns out that this one never went in
    const first = await buy(1, { date: TODAY, time: '11:00' })
    w.setNow('2027-03-10T11:00:00Z')
    expect(fine(await w.api('POST', '/api/door/scan', { code: first.tickets[0].code, run_id: w.runId })).result).toBe('ok')
    const ticket = (await w.db.one<{ id: string }>(sql`select id from tickets where code = ${first.tickets[0].code}`))!.id
    fine(await w.api('POST', '/api/door/undo', { ticket_id: ticket }))
    fine(await desk(1, { date: TODAY }))
    refused(await desk(1, { date: TODAY }), 'sold_out')
    await full('11:00', TODAY)
  })
  it('when places come back: a refund and an order that is given up free ours, never fever\'s', async () => {
    const paid = await buy(2)
    refused(await order(1), 'sold_out')
    fine(await w.api('POST', `/api/admin/orders/${await idOf(paid.number)}/refund`, { mode: 'full', reason: 'they are ill' }))
    expect(await taken()).toBe(0)
    const api = guest(), waiting = fine(await api('POST', '/api/orders', wish(2)))
    refused(await order(1), 'sold_out')
    fine(await api('POST', `/api/orders/${waiting.token}/cancel`, {}))
    fine(await order(2))
    refused(await order(1), 'sold_out')
    await full()
  })
  it('with day tickets and open tickets, which have numbers of their own', async () => {
    await hall({ slot: 5, day: 5, open: 5 })
    await keep({ day: 3, open: 3 })
    for (const [kind, of] of [['day', dayTickets], ['open', openTickets]] as const) {
      fine(await order(2, of(2)))
      refused(await order(1, of(1)), 'sold_out')
      refused(await desk(1, of(1)), 'sold_out')
      expect(await taken('', kind === 'day' ? DAY : '', kind)).toBe(2)
    }
    fine(await order(2))   // an entry time is not touched by either of them
  })
  it('at the same moment: forty buyers in the store and at the desk', async () => {
    await hall({ slot: 20 })
    await keep({ slot: 7 })
    const tries = await Promise.all(Array.from({ length: 40 }, (_x, i) => (i % 4 === 3 ? desk(1) : order(1))))
    expect(tries.filter(r => r.status === 200)).toHaveLength(13)
    expect(new Set(tries.filter(r => r.status !== 200).map(r => r.data.error.code))).toEqual(new Set(['sold_out']))
    expect(await taken()).toBe(13)
  })
  it('at the same moment as staff keep more places for fever: never more than the smaller number and those who were there before', async () => {
    await hall({ slot: 40 })
    const [, , ...tries] = await Promise.all([order(1), order(1), keep({ slot: 30 }), ...Array.from({ length: 30 }, () => order(1))])
    const sold = 2 + tries.filter(r => 'status' in r && r.status === 200).length
    expect(await taken()).toBe(sold)
    // whoever was quicker than the change is never thrown out, and nobody else gets in behind them
    refused(await order(Math.min(20, Math.max(1, 11 - sold))), 'sold_out')
    expect((await tab()).data.too_many).toEqual(sold > 10 ? [expect.objectContaining({ over: sold - 10, most: 40 - sold })] : [])
  })
})

describe('a group booking', () => {
  it('gets none of fever\'s places either', async () => {
    await hall({ slot: 20 })
    await keep({ slot: 10 })
    const ask = async (size: number) => {
      fine(await guest()('POST', '/api/groups', { run: w.slug, programme: 'school', group_name: 'Example School', contact_name: 'Example Teacher', contact_email: 'teacher@example.com', size, locale: 'en' }))
      const id = (await w.db.one<{ id: string }>(sql`select id from group_bookings where status = 'requested' order by created_at desc, ctid desc limit 1`))!.id
      return w.api('POST', `/api/admin/ops/groups/${id}/confirm`, { date: DAY, time: '11:00', size, pay: 'invoice' })
    }
    refused(await ask(11), 'no_room')
    fine(await ask(10))
    expect(await taken()).toBe(10)
    refused(await order(1), 'sold_out')
  })
})

// ---- one number for the whole run ----

describe('the number for the whole run', () => {
  it('a time with a hall of its own comes back as it was, whatever was tried in between', async () => {
    // the example that decided it: thirty people come in at 11:00 and ninety otherwise. Without a column for the hall it came back as 80
    await hall({ slot: 90 })
    const is = async (time = '11:00') => { const s = await at(time); return [s.hall, s.fever?.kept ?? 0, s.capacity] }
    fine(await w.api('POST', `/api/admin/runs/${w.runId}/capacity`, { date: DAY, kind: 'slot', time: '11:00', capacity: 30 }))
    expect(await is()).toEqual([30, 0, 30])
    for (const [n, own, others] of [[20, 10, 70], [40, 0, 50], [60, 0, 30], [0, 30, 90], [60, 0, 30], [10, 20, 80], [0, 30, 90]]) {
      await keep({ slot: n })
      expect([await is(), await is('12:00')]).toEqual([[30, n, own], [90, n, others]])
    }
  })
  it('a time that was made smaller before there was a column for the hall keeps that number as its hall', async () => {
    await hall({ slot: 90 })
    await w.db.run(sql`insert into slots (id, run_id, kind, date, time, capacity_override, sold) values (${newId('slt')}, ${w.runId}, 'slot', ${DAY}, '11:00', 30, 4)`)   // as version 4 wrote it
    for (const [n, ours] of [[20, 10], [40, 0], [0, 30]]) {
      await keep({ slot: n })
      expect(await at()).toMatchObject({ hall: 30, capacity: ours, booked: 4 })
    }
  })
  it('counts for times with bookings and for new ones, and a later change of the hall leaves fever\'s part alone', async () => {
    await buy(2)
    await keep({ slot: 1 })
    expect(await at()).toMatchObject({ booked: 2, hall: 5, capacity: 4, override: null, fever: { kept: 1, sold: 0, own: false } })
    const all = fine(await w.api('GET', `/api/admin/runs/${w.runId}`))
    fine(await w.api('PUT', `/api/admin/runs/${w.runId}`, { ...all, slot_capacity: 9 }))
    expect(await at()).toMatchObject({ hall: 9, capacity: 8, fever: { kept: 1 } })
    expect(await at('12:00')).toMatchObject({ hall: 9, capacity: 8 })
  })
  it('a time for which only fever\'s number was set gets bigger and smaller with the hall, so that no place is sold twice or lost. One with a hall of its own does not', async () => {
    await hall({ slot: 100 })
    await keep({ slot: 20 })
    fine(await place({ fever: 30 })); fine(await place({ time: '12:00', hall: 50, fever: 10 })); fine(await place({ time: '13:00', hall: 80 }))
    const is = async (time: string) => { const s = await at(time); return [s.hall, s.fever.kept, s.capacity] }, times = () => Promise.all(['11:00', '12:00', '13:00', '14:00'].map(is))
    expect(await times()).toEqual([[100, 30, 70], [50, 10, 40], [80, 20, 60], [100, 20, 80]])
    await details({ slot_capacity: 60 })
    expect(await times()).toEqual([[60, 30, 30], [50, 10, 40], [80, 20, 60], [60, 20, 40]])
    await buy(20); await buy(10)
    refused(await order(1), 'sold_out')   // thirty of ours and thirty of fever's in a hall for sixty
    await details({ slot_capacity: 200 })
    expect(await times()).toEqual([[200, 30, 170], [50, 10, 40], [80, 20, 60], [200, 20, 180]])
    // where it gets too full or too small now, it is said
    await details({ slot_capacity: 55 })
    expect((await tab()).data).toMatchObject({ too_many: [{ date: DAY, time: '11:00', over: 5, most: 25, hall: 55, fever: 30 }], too_small: [] })
    await details({ slot_capacity: 25 })
    expect((await tab()).data.too_small).toEqual([expect.objectContaining({ date: DAY, time: '11:00', hall: 25, fever: 30 })])
    expect(await lines()).toContain('test, testville (example) gets too full at 1 time if fever sells all its places')
  })
  it('a hall that was set for one time stays, also when the run\'s has been the same for a while', async () => {
    await hall({ slot: 100 })
    await keep({ slot: 5 })
    fine(await place({ hall: 60, fever: 10 })); fine(await place({ time: '12:00', fever: 10 }))
    await details({ slot_capacity: 60 })
    // the button "keep 12 for fever" says nothing about the hall: here it is the time's own, there the run's
    for (const time of ['11:00', '12:00']) fine(await place({ time, hall: undefined, fever: 12 }))
    await details({ slot_capacity: 80 })
    expect([await at(), await at('12:00')]).toEqual([expect.objectContaining({ hall: 60, capacity: 48 }), expect.objectContaining({ hall: 80, capacity: 68 })])
  })
  it('and so does one where staff have set the smaller number at fever', async () => {
    await hall({ slot: 20 })
    await buy(12)
    await keep({ slot: 10 })
    fine(await agreed())
    expect(await at()).toMatchObject({ hall: 20, capacity: 12, fever: { kept: 8 } })
    await details({ slot_capacity: 40 })
    expect([await at(), await at('12:00')]).toEqual([expect.objectContaining({ hall: 40, capacity: 32, fever: { kept: 8, sold: 0, own: true } }), expect.objectContaining({ hall: 40, capacity: 30 })])
  })
  it('and the day tickets of a day for which only fever\'s number was set', async () => {
    fine(await place({ kind: 'day', time: null, fever: 3 })); fine(await place({ kind: 'day', date: LATER, time: null, hall: 6, fever: 1 }))
    const is = async (date: string) => { const { day } = await daily(date); return [day.hall, day.fever.kept, day.capacity] }
    expect([await is(DAY), await is(LATER)]).toEqual([[8, 3, 5], [6, 1, 5]])
    await details({ day_capacity: 5 })
    expect([await is(DAY), await is(LATER)]).toEqual([[5, 3, 2], [6, 1, 5]])
    fine(await order(2, dayTickets(2)))
    refused(await order(1, dayTickets(1)), 'sold_out')
    await details({ day_capacity: null }); await details({ day_capacity: 30 })   // not sold for a while, and then again
    expect([await is(DAY), await is(LATER)]).toEqual([[30, 3, 27], [6, 1, 5]])
    expect(await at()).toMatchObject({ hall: 5, capacity: 5, override: null })   // an entry time is another kind
  })
  it('the hall cannot be made smaller than fever\'s part: not for entry times, not for day tickets, not for open ones', async () => {
    await keep({ slot: 3, day: 4, open: 20 })
    const all = fine(await w.api('GET', `/api/admin/runs/${w.runId}`)), put = (x: object) => w.api('PUT', `/api/admin/runs/${w.runId}`, { ...all, ...x })
    const no = await put({ slot_capacity: 2 })
    expect(no.status).toBe(400)
    expect(no.data.error.fields.slot_capacity).toContain('fever sells 3 places at each entry time. the hall cannot take fewer than that')
    expect((await put({ day_capacity: 3 })).data.error.fields.day_capacity).toContain('fever sells 4 day tickets for each day.')
    expect((await put({ day_capacity: null })).data.error.fields).toHaveProperty('day_capacity')
    expect((await put({ open_capacity: 19 })).data.error.fields.open_capacity).toContain('fever sells 20 open tickets.')
    expect((await put({ open_capacity: null })).data.error.fields).toHaveProperty('open_capacity')
    fine(await put({ slot_capacity: 3, day_capacity: 4, open_capacity: 20 }))
    refused(await order(1), 'sold_out')
    // and what fever sells does not look like something this form changed
    const log = await w.db.query<{ detail: any }>(sql`select detail from audit_log where action = 'run.updated'`)
    expect(log).toHaveLength(1)
    expect(JSON.stringify(log)).not.toContain('kept')
  })
  it('is refused where it cannot be: more than the hall, less than fever has sold, a kind the run does not have, nothing at all', async () => {
    refused(await save({ fever: { slot: 6 } }), 'too_big', 'the hall takes 5 at each time. fever cannot sell more than that.')
    refused(await save({ fever: { day: 9 } }), 'too_big', 'there are 8 day tickets for each day. fever cannot sell more than that.')
    refused(await save({ fever: { open: 51 } }), 'too_big', 'there are 50 open tickets. fever cannot sell more than that.')
    for (const n of [-1, 1.5, '3', null]) expect((await save({ fever: { slot: n } })).data.error.fields).toHaveProperty('fever.slot')
    for (const body of [{}, { fever: {} }]) refused(await save(body), 'nothing')
    await w.db.run(sql`update runs set day_capacity = null where id = ${w.runId}`)
    refused(await save({ fever: { day: 1 } }), 'not_sold')
    expect(await run()).toMatchObject({ kept_slot: 0, kept_day: 0, kept_open: 0 })

    await fever({ qty: 4 }); await fever({ qty: 2, time: '12:00' }); await fever({ qty: 5, date: '2027-03-09' })   // the last one was yesterday
    await keep({ slot: 5 })
    refused(await save({ fever: { slot: 3 } }), 'fever_sold_more', 'fever has already sold 4 for 11 am on 11 march. keep at least 4.')
    await keep({ slot: 4 })
    // a time with a number of its own does not follow this one, so it has no say in it
    fine(await place({ hall: 5, fever: 4 }))
    refused(await save({ fever: { slot: 1 } }), 'fever_sold_more', 'fever has already sold 2 for 12 pm on 11 march. keep at least 2.')
    await keep({ slot: 2 })
    expect(await at()).toMatchObject({ fever: { kept: 4, sold: 4, own: true } })
    // more is always better than what there is, also when it is not enough yet
    await fever({ qty: 5, time: '13:00' })
    await keep({ slot: 3 })
  })
  it('says which times get too full, writes down what staff have set at fever there, and nothing else', async () => {
    await hall({ slot: 20 })
    await buy(12); await buy(9, { time: '12:00' }); await buy(3, { time: '13:00' })
    const saved = await keep({ slot: 10 })
    expect(saved.run.places).toEqual({ slot: { hall: 20, fever: 10 }, day: { hall: 8, fever: 0 }, open: { hall: 50, fever: 0 } })
    expect([saved.too_many, saved.too_small]).toEqual([[{ kind: 'slot', date: DAY, time: '11:00', over: 2, most: 8, hall: 20, fever: 10, sold: 0 }], []])
    // the tab says the same when it is opened later, because the line on today's page leads there
    expect((await tab()).data).toMatchObject({ run_id: w.runId, places: saved.run.places, too_many: saved.too_many, too_small: [] })
    refused(await order(1), 'sold_out')
    const after = fine(await agreed())
    expect([after.too_many, after.too_small]).toEqual([[], []])
    expect(await at()).toMatchObject({ hall: 20, capacity: 12, booked: 12, fever: { kept: 8, own: true } })
    expect(await at('12:00')).toMatchObject({ hall: 20, capacity: 10, fever: { kept: 10, own: false } })
    refused(await order(1), 'sold_out')
    // pressed twice, or with nothing to write down, nothing happens
    fine(await agreed())
    const log = await w.db.query<{ detail: any }>(sql`select detail from audit_log where action = 'fever_places.changed' order by at`)
    expect(log.map(l => l.detail)).toEqual([{ run: w.slug, kind: 'entry times', from: 0, to: 10 }, { run: w.slug, kind: 'entry times', set_at_fever: ['11 march 11 am: 8'] }])
  })
  it('each kind is written down by itself: open tickets never get the number of an entry time', async () => {
    await hall({ slot: 20 })
    await buy(12)
    expect((await keep({ slot: 10, open: 30 })).too_many).toEqual([expect.objectContaining({ kind: 'slot', most: 8 })])
    const after = fine(await agreed({ kind: 'open' }))
    expect([after.too_many.length, after.run.places.open]).toEqual([1, { hall: 50, fever: 30 }])
  })
  it('a time that already has a number for fever of its own is written down too, so it does not stay in the list for ever', async () => {
    await hall({ slot: 20 })
    fine(await place({ hall: 20, fever: 15 }))
    // sold before anybody kept places there, as after a second change at the same moment
    await w.db.run(sql`update slots set sold = 9 where date = ${DAY} and time = '11:00'`)
    expect((await tab()).data.too_many).toEqual([expect.objectContaining({ over: 4, most: 11, fever: 15 })])
    expect(await lines()).toContain('test, testville (example) gets too full at 1 time if fever sells all its places')
    expect(fine(await agreed()).too_many).toEqual([])
    expect(await at()).toMatchObject({ hall: 20, capacity: 9, fever: { kept: 11, own: true } })
    expect(await lines()).toEqual([])
  })
  it('a hall that is smaller than fever\'s part is told apart from one that we have filled ourselves', async () => {
    await hall({ slot: 20 })
    await buy(2)
    fine(await w.api('POST', `/api/admin/runs/${w.runId}/capacity`, { date: DAY, kind: 'slot', time: '11:00', capacity: 6 }))
    const saved = await keep({ slot: 10 })
    expect([saved.too_many, saved.too_small]).toEqual([[], [{ kind: 'slot', date: DAY, time: '11:00', over: 6, most: 4, hall: 6, fever: 10, sold: 0 }]])
    refused(await order(1), 'sold_out')   // nothing is ours there as long as fever may sell ten of six
    expect(fine(await agreed()).too_small).toEqual([])
    expect(await at()).toMatchObject({ hall: 6, capacity: 2, booked: 2, fever: { kept: 4, own: true } })
  })
  it('writes down the numbers staff saw, not what would fit a moment later', async () => {
    await hall({ slot: 20 })
    const early = await buy(12)
    await keep({ slot: 10 })
    const [seen] = (await tab()).data.too_many
    fine(await w.api('POST', `/api/admin/orders/${await idOf(early.number)}/refund`, { mode: 'full', reason: 'they are ill' }))
    // eight were set at fever. That there would be room for twenty now is no news to fever
    fine(await agreed({ kind: 'slot', seen: [{ date: seen.date, time: seen.time, most: seen.most }] }))
    expect(await at()).toMatchObject({ booked: 0, hall: 20, capacity: 12, fever: { kept: 8, own: true } })
    // it only ever makes fever's part smaller, whatever is sent
    fine(await agreed({ kind: 'slot', seen: [{ date: DAY, time: '11:00', most: 19 }, { date: DAY, time: '09:59', most: 1 }] }))
    expect(await at()).toMatchObject({ capacity: 12, fever: { kept: 8 } })
    expect((await agreed({ kind: 'sideways' })).data.error.fields).toHaveProperty('kind')
  })
  it('open tickets are one number for the whole run: what was set at fever for them is the run\'s number from then on', async () => {
    await hall({ open: 20 })
    await buy(12, openTickets(12))
    const saved = await keep({ open: 10 })
    expect(saved.too_many).toEqual([{ kind: 'open', date: null, time: null, over: 2, most: 8, hall: 20, fever: 10, sold: 0 }])
    const after = fine(await agreed({ kind: 'open', seen: [{ date: null, time: null, most: 8 }] }))
    expect([after.too_many, after.run.places.open, after.own]).toEqual([[], { hall: 20, fever: 8 }, []])
    fine(await agreed({ kind: 'open', seen: [{ date: null, time: null, most: 19 }] }))   // only ever smaller, here too
    expect((await daily()).open).toMatchObject({ hall: 20, capacity: 12, booked: 12, fever: { kept: 8, own: false } })
    // so the number on the tab goes on being the one that counts
    await keep({ open: 0 })
    fine(await order(8, openTickets(8)))
    refused(await order(1, openTickets(1)), 'sold_out')
  })
  it('says which times keep a number of their own when the run\'s changes', async () => {
    await hall({ slot: 20 })
    await buy(12); await buy(12, { date: LATER, time: '12:00' })
    await keep({ slot: 10 })
    fine(await agreed())
    expect(fine(await agreed()).own).toEqual([{ kind: 'slot', date: DAY, time: '11:00', kept: 8 }, { kind: 'slot', date: LATER, time: '12:00', kept: 8 }])
    fine(await place({ date: LATER, time: '12:00', hall: null, fever: 9 }))
    fine(await place({ kind: 'day', date: LATER, time: null, hall: 8, fever: 3 }))
    fine(await place({ time: '14:00', hall: 15, fever: null }))   // a hall of its own, and the run's number for fever: that one follows
    const own = [{ kind: 'slot', date: DAY, time: '11:00', kept: 8 }, { kind: 'day', date: LATER, time: '', kept: 3 }, { kind: 'slot', date: LATER, time: '12:00', kept: 9 }]
    expect((await keep({ slot: 0 })).own).toEqual(own)
    expect([await at(), await at('14:00')]).toEqual([expect.objectContaining({ capacity: 12, fever: { kept: 8, sold: 0, own: true } }), expect.objectContaining({ capacity: 15, fever: null })])
    // not those that say the same as the run, not those that are over, and none for which nothing is sold any more
    expect((await keep({ slot: 9 })).own).toEqual([own[0], own[1]])
    w.setNow('2027-03-11T11:30:00Z')
    expect((await tab()).data.own).toEqual([own[1]])
    await w.db.run(sql`update runs set closed_dates = ${sql.json([LATER])} where id = ${w.runId}`)
    expect((await tab()).data.own).toEqual([])
  })
  it('looks at times to come only: not at yesterday, not at an entry time that is over, not at hours nobody is booked for any more', async () => {
    await hall({ slot: 20 })
    for (const [date, time, taken] of [['2027-03-09', '11:00', 15], [TODAY, '10:00', 15], [TODAY, '10:30', 14], [TODAY, '17:00', 13]] as const) {
      await w.db.run(sql`insert into slots (id, run_id, kind, date, time, sold) values (${newId('slt')}, ${w.runId}, 'slot', ${date}, ${time}, ${taken})`)
    }
    await w.db.run(sql`insert into slots (id, run_id, kind, date, time, hall, capacity_override) values (${newId('slt')}, ${w.runId}, 'slot', ${DAY}, '10:10', 2, 2)`)   // no entry then since the hours changed, and nobody booked
    w.setNow('2027-03-10T10:30:00Z')   // the 10 o'clock entry has just ended
    const saved = await keep({ slot: 10 })
    expect(saved.too_many.map((c: any) => [c.date, c.time, c.over])).toEqual([[TODAY, '10:30', 4], [TODAY, '17:00', 3]])
    expect(saved.too_small).toEqual([])
    // as soon as somebody has a ticket for it, it stands there
    await w.db.run(sql`update slots set sold = 1 where date = ${DAY} and time = '10:10'`)
    expect((await tab()).data.too_small.map((c: any) => [c.date, c.time, c.over])).toEqual([[DAY, '10:10', 9]])
  })
  it('a time for which we have sold more than the hall takes is no matter of fever\'s while it sells nothing there, and leaves nothing for it when it does', async () => {
    await hall({ slot: 20 })
    await buy(12)
    fine(await w.api('POST', `/api/admin/runs/${w.runId}/capacity`, { date: DAY, kind: 'slot', time: '11:00', capacity: 10 }))
    expect([(await tab()).data.too_many, (await tab()).data.too_small, await lines()]).toEqual([[], [], []])
    expect((await keep({ slot: 5 })).too_many).toEqual([expect.objectContaining({ over: 7, most: 0, hall: 10, fever: 5 })])
    const after = fine(await agreed())
    expect([after.too_many, after.own]).toEqual([[], [{ kind: 'slot', date: DAY, time: '11:00', kept: 0 }]])
    expect([await at(), await at('12:00')]).toEqual([expect.objectContaining({ hall: 10, capacity: 10, booked: 12, fever: { kept: 0, sold: 0, own: true } }), expect.objectContaining({ hall: 20, capacity: 15, fever: { kept: 5, sold: 0, own: false } })])
  })
  it('a kind of ticket the run does not sell any more asks for nothing', async () => {
    await buy(2, dayTickets(2))
    fine(await place({ kind: 'day', time: null, hall: 8, fever: 7 }))
    const before = fine(await tab())
    expect([before.too_many, before.own]).toEqual([[expect.objectContaining({ kind: 'day', over: 1, most: 6 })], [expect.objectContaining({ kind: 'day', kept: 7 })]])
    const all = fine(await w.api('GET', `/api/admin/runs/${w.runId}`))
    fine(await w.api('PUT', `/api/admin/runs/${w.runId}`, { ...all, day_capacity: null }))
    const after = fine(await tab())
    expect([after.too_many, after.too_small, after.own, after.places.day]).toEqual([[], [], [], null])
    expect(await lines()).toEqual([])
  })
  it('open tickets are over with the run\'s last day', async () => {
    await hall({ open: 20 })
    await buy(12, openTickets(12))
    expect((await keep({ open: 10 })).too_many).toHaveLength(1)
    const last = Date.parse(`${(await run()).ends_on}T12:00:00Z`), on = async (day: number) => { w.setNow(new Date(day).toISOString()); await w.signIn(); return fine(await tab()).too_many }
    expect(await on(last)).toHaveLength(1)
    expect(await on(last + 86_400_000)).toEqual([])
  })
  it('an order that nobody paid for in time does not make a time too full', async () => {
    await hall({ slot: 20 })
    fine(await order(12))
    expect((await keep({ slot: 10 })).too_many).toHaveLength(1)
    expect(await lines()).toHaveLength(1)
    w.setNow('2027-03-10T09:30:00Z')
    expect((await tab()).data.too_many).toEqual([])
    await keep({ slot: 0 }); fine(await order(12, { time: '12:00' })); await keep({ slot: 10 })
    expect(await lines()).toHaveLength(1)
    w.setNow('2027-03-10T10:00:00Z')
    expect(await lines()).toEqual([])
  })
})

// ---- one time by hand ----

describe('numbers of its own for one time', () => {
  it('the hall, fever\'s part, or both; and back to the run\'s own', async () => {
    await hall({ slot: 20 })
    await keep({ slot: 5 })
    expect(fine(await place({ hall: 12, fever: 4 })).slots.find((s: any) => s.time === '11:00')).toMatchObject({ hall: 12, capacity: 8, override: 8, fever: { kept: 4, own: true } })
    fine(await place({ hall: 12, fever: null }))
    expect(await at()).toMatchObject({ hall: 12, capacity: 7, fever: { kept: 5, own: false } })
    await keep({ slot: 6 })
    expect(await at()).toMatchObject({ hall: 12, capacity: 6, fever: { kept: 6, own: false } })   // it follows the run's number, the hall does not
    fine(await place({ hall: null, fever: 9 }))
    expect(await at()).toMatchObject({ hall: 20, capacity: 11, fever: { kept: 9, own: true } })
    fine(await place({}))
    expect(await at()).toMatchObject({ hall: 20, capacity: 14, override: null, fever: { kept: 6, own: false } })
    // written down is the number that changed: a smaller hall is no change of what fever sells, and the same numbers once more are no change at all
    fine(await place({}))
    const log = async (action: string) => (await w.db.query<{ detail: any }>(sql`select detail from audit_log where action = ${action} order by at`)).map(l => l.detail)
    const back = 'back to the run\'s own', here = { run: w.slug, date: DAY, time: '11:00' }
    expect(await log('capacity.changed')).toEqual([{ ...here, capacity: 12 }, { ...here, capacity: back }])
    expect((await log('fever_places.changed')).filter(d => d.date)).toEqual([{ ...here, fever: 4 }, { ...here, fever: back }, { ...here, fever: 9 }, { ...here, fever: back }])
  })
  it('for the day tickets of one day, and for the open tickets of the run', async () => {
    await keep({ day: 2, open: 10 })
    expect(fine(await place({ kind: 'day', time: null, hall: 6, fever: 5 })).day).toMatchObject({ hall: 6, capacity: 1, fever: { kept: 5, own: true } })
    expect((await daily(LATER)).day).toMatchObject({ hall: 8, capacity: 6, fever: { kept: 2, own: false } })
    expect((await w.db.query<{ detail: any }>(sql`select detail from audit_log where detail->>'date' is not null order by action`)).map(l => l.detail)).toEqual([{ run: w.slug, date: DAY, day_tickets: true, capacity: 6 }, { run: w.slug, date: DAY, kind: 'day tickets', fever: 5 }])
    // open tickets have no day of their own: it is the run's number, and the date only says which day to answer with
    const open = fine(await place({ kind: 'open', date: LATER, time: null, fever: 49 }))
    expect([open.date, open.open, open.kept.open]).toEqual([LATER, expect.objectContaining({ hall: 50, capacity: 1, override: null, fever: { kept: 49, sold: 0, own: false } }), 49])
    expect((await tab()).data.places.open).toEqual({ hall: 50, fever: 49 })
    expect((await w.db.query<{ detail: any }>(sql`select detail from audit_log where action = 'fever_places.changed' order by at`)).at(-1)!.detail).toEqual({ run: w.slug, kind: 'open tickets', from: 10, to: 49 })
    fine(await order(1, openTickets(1)))
    refused(await order(1, openTickets(1)), 'sold_out')
    fine(await order(1, dayTickets(1)))
    refused(await order(1, dayTickets(1)), 'sold_out')
  })
  it('is refused where it cannot be', async () => {
    await keep({ slot: 3 })
    refused(await place({ hall: 4, fever: 5 }), 'too_big', 'the hall takes 4 at that time. fever cannot sell more than that.')
    refused(await place({ hall: null, fever: 6 }), 'too_big')
    refused(await place({ kind: 'day', time: null, fever: 9 }), 'too_big', 'there are 8 day tickets for that day. fever cannot sell more than that.')
    refused(await place({ kind: 'open', time: null, fever: 51 }), 'too_big', 'there are 50 open tickets. fever cannot sell more than that.')
    refused(await place({ kind: 'open', time: null, hall: 30, fever: 5 }), 'invalid', 'how many open tickets there are is set in the run\'s details')
    refused(await place({ kind: 'open', time: null }), 'nothing')
    for (const [body, field] of [[{ time: '11:07' }, 'time'], [{ date: '2028-01-05' }, 'date'], [{ time: null }, 'time'], [{ date: null }, 'date'], [{ hall: -1 }, 'hall'], [{ fever: 1.2 }, 'fever'], [{ kind: 'week' }, 'kind']] as const) {
      expect((await place({ fever: 1, ...body })).data.error.fields, JSON.stringify(body)).toHaveProperty(field)
    }
    for (const [body, words] of [[{ date: null }, 'say which day'], [{ time: null }, 'say which entry time'], [{ time: '11:07' }, 'there is no entry at that time on that date'], [{ date: '2028-01-05' }, 'that date is outside this run']] as const) {
      expect(Object.values((await place({ fever: 1, ...body })).data.error.fields)).toEqual([words])
    }
    await w.db.run(sql`update runs set day_capacity = null, open_capacity = null where id = ${w.runId}`)
    expect((await place({ kind: 'day', time: null, hall: 3 })).data.error.fields).toEqual({ kind: 'this run does not sell day tickets' })
    expect((await place({ kind: 'open', time: null, fever: 1 })).data.error.fields).toEqual({ kind: 'this run does not sell open tickets' })
    await fever({ qty: 3 })
    refused(await place({ hall: 5, fever: 2 }), 'fever_sold_more', 'fever has already sold 3 for 11 am on 11 march. keep at least 3.')
    // back to the run's number is a smaller number too
    fine(await place({ hall: 5, fever: 4 }))
    await w.db.run(sql`update fever_tickets set qty = 4`)
    refused(await place({}), 'fever_sold_more')
    expect(await at()).toMatchObject({ fever: { kept: 4, own: true } })
    // one more is better than before, also when it is not enough yet
    await w.db.run(sql`update fever_tickets set qty = 9`)
    fine(await place({ hall: 5, fever: 5 }))
    expect((await w.api('GET', `/api/admin/marketing/runs/${w.runId}/places?date=soon`)).status).toBe(400)
  })
  it('the old question, how many people come in, keeps its meaning: fever\'s part of them stays', async () => {
    await hall({ slot: 20 })
    await keep({ slot: 5 })
    const old = (capacity: number | null, kind = 'slot') => w.api('POST', `/api/admin/runs/${w.runId}/capacity`, { date: DAY, kind, ...(kind === 'slot' ? { time: '11:00' } : {}), capacity })
    expect(fine(await old(9)).slots.find((s: any) => s.time === '11:00')).toMatchObject({ hall: 9, capacity: 4, override: 4 })
    fine(await place({ hall: 9, fever: 2 }))
    fine(await old(12))
    expect(await at()).toMatchObject({ hall: 12, capacity: 10, fever: { kept: 2, own: true } })
    fine(await old(null))
    expect(await at()).toMatchObject({ hall: 20, capacity: 18, fever: { kept: 2, own: true } })
    await keep({ day: 3 })
    fine(await old(4, 'day'))
    expect((await daily()).day).toMatchObject({ hall: 4, capacity: 1 })
  })
  it('is worked out from the run\'s numbers of this moment, also when the page was opened before they changed', async () => {
    await hall({ slot: 20 })
    const before = await run()
    await keep({ slot: 15 })
    await w.db.tx(async tx => { await setCapacity(tx, before, { date: DAY, kind: 'slot', time: '11:00', capacity: 16 }) })
    expect(await at()).toMatchObject({ hall: 16, capacity: 1 })
    await w.db.tx(tx => setPlaces(tx, before, { kind: 'slot', date: DAY, time: '12:00' }, 17, null))
    expect(await at('12:00')).toMatchObject({ hall: 17, capacity: 2 })
  })
  it('two people who change the same time at the same moment wait for each other: every way of saving takes hold of the run first, and only then reads', async () => {
    const first: string[] = []
    /** the same database. It keeps the first question of each transaction */
    const watched = { ...w.db, tx: (fn: (db: Db) => Promise<unknown>) => w.db.tx(tx => {
      let begun = false
      const noted = (ask: (q: Sql) => Promise<unknown>) => (q: Sql) => { if (!begun) first.push(compile(q).text); begun = true; return ask(q) }
      const same = { ...tx, query: noted(tx.query), one: noted(tx.one), run: noted(tx.run), tx: (more: (db: Db) => Promise<unknown>) => more(same) } as Db
      return fn(same)
    }) } as Db
    const app = createApp(watched, w.app.config, { now: () => NOW }), all = fine(await w.api('GET', `/api/admin/runs/${w.runId}`)), marketing = `marketing/runs/${w.runId}`
    await app.ready()
    for (const [method, path, body] of [
      ['PUT', marketing, { fever: { slot: 2 } }], ['PUT', `${marketing}/places`, { kind: 'slot', date: DAY, time: '11:00', hall: null, fever: 1 }], ['POST', `${marketing}/places/agreed`, { kind: 'slot' }],
      ['POST', `runs/${w.runId}/capacity`, { date: DAY, kind: 'slot', time: '11:00', capacity: 4 }], ['PUT', `runs/${w.runId}`, { ...all, slot_capacity: 6 }],
    ] as const) {
      first.length = 0
      const r = await app.fetch(new Request(`http://test/api/admin/${path}`, { method, headers: { cookie: w.jar.header('/api/admin'), 'content-type': 'application/json' }, body: JSON.stringify(body) }), { ip: '10.0.0.1' })
      expect([r.status, first.length], path).toEqual([200, 1])
      expect(first[0], path).toMatch(/^\s*select id.* from runs where .*for no key update$/s)
    }
    expect(await at()).toMatchObject({ hall: 4, capacity: 3, fever: { kept: 1, own: true } })
  })
  it('closing a time stops our sales and leaves the numbers as they are', async () => {
    await hall({ slot: 20 })
    await keep({ slot: 5 })
    fine(await place({ hall: 10, fever: 3 }))
    const close = (closed: boolean) => w.api('POST', `/api/admin/runs/${w.runId}/capacity`, { date: DAY, kind: 'slot', time: '11:00', closed })
    fine(await close(true))
    expect(await at()).toMatchObject({ closed: true, hall: 10, capacity: 7, fever: { kept: 3, own: true } })
    refused(await order(1), 'sold_out')
    fine(await close(false))
    expect(await at()).toMatchObject({ closed: false, hall: 10, capacity: 7, fever: { kept: 3, own: true } })
    fine(await order(7))
    refused(await order(1), 'sold_out')
    fine(await w.api('POST', `/api/admin/runs/${w.runId}/capacity/day`, { date: DAY, closed: true }))
    expect(await at('12:00')).toMatchObject({ closed: true, hall: 20, capacity: 15, fever: { kept: 5 } })
  })
})

// ---- what fever has sold ----

describe('fever\'s sales, held against the places kept for it', () => {
  const sold = async (from = TODAY, to?: string) => (await feverSold(w.db, [await run()], { from, to }, true)).map(s => [s.kind, s.date, s.time, s.people])

  it('a ticket counts one person until somebody says how many it lets in', async () => {
    await fever({ ticket: 'family pack', qty: 2 }); await fever({ qty: 3 })
    expect(await sold()).toEqual([['slot', DAY, '11:00', 5]])
    await w.db.run(sql`update fever_shows set people = ${sql.json({ 'family pack': 4 })}`)
    expect(await sold()).toEqual([['slot', DAY, '11:00', 11]])
  })
  it('counts those who come: a guest of honour, somebody who is in already; not a ticket that was cancelled or changed, no extra and no fee', async () => {
    await fever({ free: true }); await fever({ state: 'used' })
    await fever({ state: 'cancelled' }); await fever({ state: 'moved' }); await fever({ kind: 'extra' }); await fever({ kind: 'fee' })
    expect(await sold()).toEqual([['slot', DAY, '11:00', 2]])
    await w.db.run(sql`update fever_shows set ignored = true`)
    expect(await sold()).toEqual([])
  })
  it('a time that is not one of ours counts for our entry time before it, and one before we open for the first', async () => {
    await fever({ time: '11:29' }); await fever({ time: '11:30' }); await fever({ time: '09:15' }); await fever({ time: '17:45' })
    expect(await sold()).toEqual([['slot', DAY, '10:00', 1], ['slot', DAY, '11:00', 1], ['slot', DAY, '11:30', 1], ['slot', DAY, '17:00', 1]])
    expect((await at('17:00')).fever.sold).toBe(1)
  })
  it('a day without a time counts for the day tickets, no day at all for the open ones', async () => {
    await fever({ time: null, qty: 2 }); await fever({ date: null, time: null, qty: 3 }); await fever({ date: LATER, time: null })
    expect(await sold()).toEqual([['open', '', '', 3], ['day', DAY, '', 2], ['day', LATER, '', 1]])
    expect(await sold(DAY, DAY)).toEqual([['open', '', '', 3], ['day', DAY, '', 2]])
    const d = await daily()
    expect([d.day.fever, d.open.fever]).toEqual([{ kept: 0, sold: 2, own: false }, { kept: 0, sold: 3, own: false }])
  })
  it('a run without day tickets still shows who comes without a time, and holds the whole day against what is kept on it', async () => {
    await w.db.run(sql`update runs set day_capacity = null, open_capacity = null where id = ${w.runId}`)
    await keep({ slot: 2 })   // 15 entry times: 30 places a day
    await fever({ time: null, qty: 28 }); await fever({ qty: 2 }); await fever({ date: null, time: null })
    const d = await daily()
    expect([d.day, d.open]).toEqual([expect.objectContaining({ hall: 0, capacity: 0, fever: { kept: 0, sold: 28, own: false } }), expect.objectContaining({ hall: 0, fever: { kept: 0, sold: 1, own: false } })])
    expect(await lines()).toEqual([])
    await fever({ time: null })
    expect(await lines()).toEqual(['fever has sold 31 for tomorrow at test, testville (example), and only 30 places are kept'])
    expect((await daily(LATER)).day).toBeNull()
  })
  it('people of whom fever told only the day keep their places among all of that day\'s: there too fever\'s number cannot be made smaller than what it has sold', async () => {
    await w.db.run(sql`update runs set day_capacity = null where id = ${w.runId}`)
    await keep({ slot: 1 })   // 15 entry times: 15 places a day
    await fever({ date: LATER, time: null, qty: 3 })
    const no = await save({ fever: { slot: 0 } }), words = 'fever has already sold 3 for 12 march, without telling us an entry time. keep at least 1 at each entry time.'
    refused(no, 'fever_sold_more', words)
    expect(no.data.error.fields).toEqual({ slot: words })
    fine(await place({ date: LATER, time: '10:00', fever: 0 }))   // fourteen are enough for three
    fine(await place({ date: LATER, time: '10:00', fever: 0, hall: 4 }))
    await fever({ date: LATER, qty: 12 })
    refused(await place({ date: LATER, time: '10:30', fever: 0 }), 'fever_sold_more', 'fever has already sold 15 for 12 march, 3 of them without telling us an entry time. keep at least 2 at 10:30 am.')
    // a number of its own counts for the whole day too: five places at 11 for five people who come that day
    fine(await place({ date: LATER, time: '11:00', fever: 5 }))
    refused(await save({ fever: { slot: 0 } }), 'fever_sold_more', 'fever has already sold 15 for 12 march, 3 of them without telling us an entry time. keep at least 1 at each entry time.')
    await w.db.run(sql`update fever_tickets set qty = 2 where qty = 12`)
    fine(await save({ fever: { slot: 0 } }))
    expect(await lines()).toEqual([])
    // today's page and the refusal count the same people, also those whose entry time is over
    await fever({ date: TODAY, time: '10:00', qty: 9 }); await fever({ date: TODAY, time: null, qty: 7 })
    await keep({ slot: 2 })
    w.setNow('2027-03-10T14:00:00Z'); await w.signIn()
    refused(await save({ fever: { slot: 1 } }), 'fever_sold_more', 'fever has already sold 16 for 10 march, 7 of them without telling us an entry time. keep at least 2 at each entry time.')
    // on a day we are closed no number helps
    await w.db.run(sql`update runs set closed_dates = ${sql.json([TODAY])} where id = ${w.runId}`)
    fine(await save({ fever: { slot: 1 } }))
  })
  it('in a run without entry times everybody counts for the day, or for the open tickets, whatever time fever tells', async () => {
    const only = async (codes: string[], change: object = {}) => {
      w = await makeWorld({ ...FIXTURE, run: { ...FIXTURE.run, ...change }, tickets: FIXTURE.tickets.filter(t => codes.includes(t.code)) })
      await w.signIn()
    }
    await only(['day'], { open_capacity: null })
    expect((await tab()).data.places).toEqual({ slot: null, day: { hall: 8, fever: 0 }, open: null })
    refused(await save({ fever: { slot: 1 } }), 'not_sold')
    await keep({ day: 3 })
    await fever({ time: '14:00', qty: 2 }); await fever({ time: '15:30' })
    expect(await sold()).toEqual([['day', DAY, '', 3]])
    expect((await daily()).day).toMatchObject({ hall: 8, capacity: 5, fever: { kept: 3, sold: 3 } })
    expect(await lines()).toEqual([])
    await fever({ time: '10:00' })
    expect(await lines()).toEqual(['fever has sold 4 day tickets for tomorrow at test, testville (example), and only 3 places are kept'])
    refused(await save({ fever: { day: 2 } }), 'fever_sold_more', 'fever has already sold 4 day tickets for 11 march. keep at least 4.')

    await only(['flex'], { day_capacity: null })
    await keep({ open: 5 })
    await fever({ time: '14:00', qty: 4 }); await fever({ date: null, time: null, qty: 2 })
    expect(await sold()).toEqual([['open', '', '', 6]])
    expect(await lines()).toEqual(['fever has sold 6 open tickets at test, testville (example), and only 5 places are kept'])
  })
  it('a run that has no ticket types yet will have entry times; types that are switched off do not count beside ones that are on', async () => {
    const empty = await saveRun(w.db, w.orgId, null, { ...fine(await w.api('GET', `/api/admin/runs/${w.runId}`)), slug: 'without-tickets', status: 'draft' })
    expect(fine(await w.api('GET', `/api/admin/marketing/runs/${empty.id}`)).places.slot).toEqual({ hall: 5, fever: 0 })
    await w.db.run(sql`update ticket_types set active = false where run_id = ${w.runId} and access = 'timed'`)
    expect((await tab()).data.places.slot).toBeNull()
    await w.db.run(sql`update ticket_types set active = false where run_id = ${w.runId}`)
    expect((await tab()).data.places.slot).toEqual({ hall: 5, fever: 0 })
    await w.db.run(sql`update ticket_types set active = true where run_id = ${w.runId}`)
    await keep({ slot: 2 })
    await w.db.run(sql`update ticket_types set active = false where run_id = ${w.runId} and access = 'timed'`)
    expect((await tab()).data.places.slot).toEqual({ hall: 5, fever: 2 })   // a number that is kept can always be seen and taken back
  })
  it('invented sales are never added to real ones, and are gone when practice mode is off', async () => {
    await fever({ event: 'invented', example: true, qty: 4 })
    const live = async () => feverSold(w.db, [await run()], { from: TODAY }, false)
    expect([await sold(), await live()]).toEqual([[['slot', DAY, '11:00', 4]], []])
    expect((await at()).fever.sold).toBe(4)
    await fever({ qty: 1 })
    expect(await sold()).toEqual([['slot', DAY, '11:00', 1]])
    expect((await live()).map(s => s.people)).toEqual([1])
    // the other address for a day knows nothing of the mode, so it never tells an invented number
    await w.db.run(sql`delete from fever_tickets where order_id in (select id from fever_orders where not is_example)`)
    await w.db.run(sql`delete from fever_orders where not is_example`)
    expect((await capacityDay(w.db, await run(), DAY, NOW)).slots.find(s => s.time === '11:00')!.fever).toEqual({ kept: 0, sold: 0, own: false })
  })
})

// ---- the pages that show it ----

describe('what staff see', () => {
  it('a day shows both sellers, and looks as it always did where fever sells nothing', async () => {
    expect(await at()).toEqual({ time: '11:00', booked: 0, held: 0, capacity: 5, override: null, closed: false, hall: 5, fever: null, past: false })
    await buy(1); fine(await order(1))
    await fever({ qty: 2 })
    // fever sells and nothing is kept: that is what the page has to show, at every time
    expect(await at()).toMatchObject({ booked: 1, held: 1, hall: 5, capacity: 5, fever: { kept: 0, sold: 2, own: false } })
    expect(await at('12:00')).toMatchObject({ fever: { kept: 0, sold: 0, own: false } })
    await keep({ slot: 2 })
    expect(await at()).toMatchObject({ booked: 1, held: 1, hall: 5, capacity: 3, fever: { kept: 2, sold: 2 } })
    expect((await daily()).slot_capacity).toBe(5)
  })
  it('people of fever\'s who come on a day we are closed, or at hours we do not have any more, stand there too', async () => {
    const sunday = '2027-03-14'
    await fever({ date: sunday, time: '13:00', qty: 3 })
    expect((await daily(sunday)).slots).toEqual([expect.objectContaining({ time: '13:00', booked: 0, fever: { kept: 0, sold: 3, own: false } })])
    const said = ['fever has sold 3 for 1 pm on 14 march at test, testville (example), and the exhibition is closed then']
    expect(await lines()).toEqual(said)
    await keep({ slot: 5 })   // that there would be places for them changes nothing, and they hold nobody back from a smaller number
    expect(await lines()).toEqual(said)
    await keep({ slot: 0 })
  })
  it('today counts the places we sell, not the ones fever does', async () => {
    const card = async () => (await todayView(w.db, w.orgId, NOW, true)).runs[0]
    expect((await card()).capacity).toBe(15 * 5 + 8)
    await keep({ slot: 2, day: 3 })
    expect((await card()).capacity).toBe(15 * 3 + 5)
    expect((await card()).days[0]).toMatchObject({ date: DAY, capacity: 15 * 3 + 5 })
    fine(await place({ hall: 10, fever: 1 }))
    expect((await card()).days[0].capacity).toBe(14 * 3 + 9 + 5)
  })
  it('today says what fever has sold for the day, how old that is, and how much it may sell', async () => {
    const card = async () => (await today()).runs
    expect(await card()).toEqual([])
    await fever({ date: TODAY, time: '10:00', qty: 2 }); await fever({ date: TODAY, time: null }); await fever({ got: '2027-03-10T08:20:00Z' })
    expect(await card()).toEqual([{ run_id: w.runId, people: 3, got: '2027-03-10T08:20:00.000Z', kept: null, kept_day: null }])
    await keep({ slot: 3, day: 4 })
    expect(await card()).toEqual([expect.objectContaining({ people: 3, kept: 3, kept_day: 4 })])
    await w.db.run(sql`delete from fever_tickets`); await w.db.run(sql`delete from fever_orders`)
    expect(await card()).toEqual([{ run_id: w.runId, people: 0, got: null, kept: 3, kept_day: 4 }])
    await w.db.run(sql`update runs set ends_on = '2027-03-09' where id = ${w.runId}`)
    expect(await card()).toEqual([])
  })
})

describe('the lines on today\'s page', () => {
  const name = 'test, testville (example)'
  const first = async () => (await today()).lines[0]

  it('nothing at all for a company that never sold with fever', async () => {
    await buy(1)
    expect(await today()).toEqual({ lines: [], runs: [], ask_fever: false })
  })
  it('fever has sold more than is kept: the next time first, the others counted, and gone when the number is right', async () => {
    await keep({ slot: 2 })
    await fever({ qty: 2 })
    expect(await lines()).toEqual([])
    await fever({ qty: 2 })
    expect(await first()).toEqual({ text: `fever has sold 4 for 11 am tomorrow at ${name}, and only 2 places are kept`, to: `/admin/runs/${w.runId}/capacity?date=${DAY}`, tone: 'ask' })
    await fever({ qty: 3, date: LATER, time: '12:00' }); await fever({ qty: 3, date: '2027-04-03', time: '10:30' })
    expect((await first()).text).toBe(`fever has sold 4 for 11 am tomorrow at ${name}, and only 2 places are kept · and at 2 more times`)
    await fever({ qty: 5, date: TODAY, time: '10:00' })
    expect((await first()).text).toBe(`fever has sold 5 for 10 am today at ${name}, and only 2 places are kept · and at 3 more times`)
    w.setNow('2027-03-10T10:30:00Z')   // that entry is over
    expect((await first()).text).toContain('11 am tomorrow')
    // "keep 4 for fever" on that day, and the other two
    fine(await place({ hall: null, fever: 4 }))
    fine(await place({ date: LATER, time: '12:00', hall: null, fever: 3 }))
    expect((await first()).text).toBe(`fever has sold 3 for 10:30 am on 3 april at ${name}, and only 2 places are kept`)
    await keep({ slot: 3 })
    expect(await lines()).toEqual([])
    fine(await place({ date: LATER, hall: 4, fever: 0 }))
    await fever({ date: LATER })
    expect(await lines()).toEqual([`fever has sold 1 for 11 am on 12 march at ${name}, and no places are kept`])
  })
  it('more people than the hall takes, ours and fever\'s together: the worst line, whatever the reason was', async () => {
    await buy(4)
    await fever({ qty: 1 })
    expect(await lines()).toEqual([`fever sells ${name}, and no places are kept for it`])   // five of five: nobody too many yet
    await fever({ qty: 2 })
    expect(await first()).toEqual({ text: `there are 2 people too many for 11 am tomorrow at ${name}`, to: `/admin/runs/${w.runId}/capacity?date=${DAY}`, tone: 'ask' })
    // keeping the right number for fever makes nobody fewer
    await keep({ slot: 3 })
    expect(await lines()).toEqual([`there are 2 people too many for 11 am tomorrow at ${name}`, `${name} gets too full at 1 time if fever sells all its places`])
    await fever({ qty: 6, date: LATER, time: '12:00' })
    expect((await first()).text).toBe(`there are 2 people too many for 11 am tomorrow at ${name} · and at 1 more time`)
    // a smaller hall for one time, and one that takes them all
    fine(await place({ date: LATER, time: '12:00', hall: 6, fever: 6 }))
    expect((await first()).text).toBe(`there are 2 people too many for 11 am tomorrow at ${name}`)
    fine(await w.api('POST', `/api/admin/runs/${w.runId}/capacity`, { date: LATER, kind: 'slot', time: '12:00', capacity: 5 }))
    expect((await first()).text).toContain('and at 1 more time')
    w.setNow('2027-03-11T11:30:00Z')   // tomorrow has come, and that entry is over
    expect((await first()).text).toBe(`there is 1 person too many for 12 pm tomorrow at ${name}`)
    fine(await place({ date: LATER, time: '12:00', hall: 7, fever: 7 }))
    expect(await lines()).toEqual([])
  })
  it('too many with day tickets and with open ones, and not because of somebody who never paid', async () => {
    await hall({ open: 10 })
    await keep({ day: 1, open: 1 })
    await fever({ time: null, qty: 2 }); await fever({ date: null, time: null, qty: 2 })
    fine(await order(7, dayTickets(7))); fine(await order(9, openTickets(9)))
    expect((await first())).toMatchObject({ text: `there is 1 person too many with open tickets at ${name} · and at 1 more time`, to: `/admin/runs/${w.runId}/capacity` })
    w.setNow('2027-03-10T09:30:00Z')
    expect((await lines()).filter(l => l.startsWith('there'))).toEqual([])
    fine(await order(7, dayTickets(7)))
    expect((await first()).text).toBe(`there is 1 person too many for tomorrow at ${name}`)
  })
  it('too full if fever sells all its places', async () => {
    await buy(4); await buy(5, { date: LATER }); await buy(8, { ...dayTickets(8), date: LATER })
    await keep({ slot: 1, day: 1 })
    expect(await first()).toEqual({ text: `${name} gets too full at 1 time and on 1 day if fever sells all its places`, to: `/admin/runs/${w.runId}/marketing`, tone: 'ask' })
    await keep({ slot: 2 })
    expect(await lines()).toEqual([`${name} gets too full at 2 times and on 1 day if fever sells all its places`])
    fine(await agreed()); fine(await agreed({ kind: 'day' }))
    expect(await lines()).toEqual([])
  })
  it('nothing is kept for what fever sells', async () => {
    await fever({ qty: 1 })
    expect(await first()).toEqual({ text: `fever sells ${name}, and no places are kept for it`, to: `/admin/runs/${w.runId}/marketing`, tone: 'ask' })
    await keep({ slot: 1 })
    expect(await lines()).toEqual([])
    await fever({ time: null }); await fever({ date: null, time: null })
    expect(await lines()).toEqual([`fever sells open tickets and day tickets for ${name}, and no places are kept for them`])
    await keep({ day: 1, open: 1 })
    expect(await lines()).toEqual([])
    // what is over needs no places, and an exhibition that is over needs nobody
    await keep({ slot: 1, day: 1, open: 1 })
    await w.db.run(sql`update runs set kept_slot = 0, kept_day = 0, kept_open = 0 where id = ${w.runId}`)
    await w.db.run(sql`update fever_tickets set visit_date = '2027-03-09'`)
    expect(await lines()).toEqual([])
    await w.db.run(sql`update fever_tickets set visit_date = null, visit_time = null`)
    expect(await lines()).toHaveLength(1)
    await w.db.run(sql`update runs set ends_on = '2027-03-09' where id = ${w.runId}`)
    expect(await lines()).toEqual([])
  })
  it('a fever event without an exhibition', async () => {
    await fever({ run: null, event: 'a', qty: 2 })
    expect(await first()).toEqual({ text: '1 fever event has no exhibition yet · 1 order is waiting', to: '/admin/fever', tone: 'ask' })
    await fever({ run: null, event: 'a' }); await fever({ run: null, event: 'b' })
    await w.db.run(sql`update fever_orders set first_id = 'fvo_another' where ref = (select max(ref) from fever_orders where show_id = (select id from fever_shows where ref = 'a'))`)   // a later order of the same booking
    expect(await lines()).toEqual(['2 fever events have no exhibition yet · 2 orders are waiting'])
    await w.db.run(sql`update fever_shows set ignored = true`)
    expect(await lines()).toEqual([])
    // invitations only: there is no order that waits
    await fever({ run: null, event: 'guest list' })
    await w.db.run(sql`update fever_orders set lines = 0 where show_id = (select id from fever_shows where ref = 'guest list')`)
    expect(await lines()).toEqual([])
    await w.db.run(sql`update fever_shows set ignored = true`)
    await fever({ run: null, event: 'invented', example: true })
    expect(await lines()).toEqual(['1 fever event (example) has no exhibition yet · 1 order is waiting'])
    await fever({ run: null, event: 'c' }); await fever({ run: null, event: 'c' })
    expect(await lines()).toEqual(['1 fever event has no exhibition yet · 2 orders are waiting'])
  })
  it('tickets are on sale and people are waiting to be told', async () => {
    await w.db.run(sql`insert into guest_words (id, org_id, kind, locale, body) values ('gw_test', ${w.orgId}, 'waiting', 'en', 'tell me')`)
    const waits = (n: number, o: { practice?: boolean; example?: boolean } = {}) => w.db.run(sql`insert into waiting (id, org_id, run_id, email, email_key, locale, words_id, token, practice, is_example)
      values ${sql.rows(Array.from({ length: n }, (_x, i) => [newId('wai'), w.orgId, w.runId, `guest${i}@example.com`, `${o.practice ?? true} ${i}`, 'en', 'gw_test', newId('tok'), o.practice ?? true, o.example ?? false]))}`)
    await waits(3); await waits(5, { practice: false })
    expect(await first()).toEqual({ text: `tickets for ${name} are on sale · 3 people are waiting to be told`, to: '/admin/news', tone: 'ask' })
    expect((await tab()).data.waiting).toBe(3)
    await w.db.run(sql`update waiting set told_at = now() where email = 'guest0@example.com' and practice`)
    await w.db.run(sql`update waiting set stopped_at = now() where email = 'guest1@example.com' and practice`)
    expect(await lines()).toEqual([`tickets for ${name} are on sale · 1 person is waiting to be told`])
    await w.db.run(sql`update runs set status = 'paused' where id = ${w.runId}`)
    expect(await lines()).toEqual([])
  })

  /** the same company once practice mode is off, or with fever's name and password on the server */
  async function live(change: object): Promise<{ lines: () => Promise<string[]>; today: () => Promise<any>; at: (path: string) => Promise<any> }> {
    let now = NOW
    const base = loadConfig({}), app = createApp(w.db, { ...base, seedExamples: false, ownerEmail: OWNER.email, ownerPassword: OWNER.password, ...change }, { now: () => now }), jar = cookieJar(() => now)
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await app.fetch(new Request('http://test' + path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'content-type': 'application/json', cookie: jar.header(path) } }), { ip: '10.8.8.8' })
      jar.keep(res.headers)
      return { status: res.status, data: await res.json() }
    }
    fine(await call('POST', '/api/auth/login', OWNER))
    const see = async (path: string) => fine(await call('GET', path)), day = () => see('/api/admin/marketing/today')
    return { today: day, lines: async () => (await day()).lines.map((l: any) => l.text), at: see }
  }
  it('fever did not accept our password, and its figures are old', async () => {
    await fever({ via: 'feed' }); await keep({ slot: 2 })
    const feed = await live({ fever: { username: 'example', password: 'example' } })
    const says = (ok: string | null, error: string | null = null) => w.db.run(sql`insert into fever_feed (org_id, last_ok_at, last_error) values (${w.orgId}, ${ok}, ${error}) on conflict (org_id) do update set last_ok_at = excluded.last_ok_at, last_error = excluded.last_error`)
    await says('2027-03-10T08:30:00Z')
    expect(await feed.today()).toMatchObject({ lines: [], ask_fever: false, runs: [{ got: '2027-03-10T08:30:00.000Z' }] })   // nothing new for this run, but we have asked since
    await says('2027-03-10T07:59:00Z')
    expect(await feed.today()).toMatchObject({ lines: [], ask_fever: true })
    await says('2027-03-08T09:00:00Z', 'no_answer')
    expect(await feed.lines()).toEqual(['fever\'s figures are 2 days old'])
    await says('2027-03-08T09:01:00Z', 'login')
    expect(await feed.today()).toMatchObject({ lines: [{ text: 'fever did not accept our name and password', to: '/admin/fever', tone: 'ask' }], ask_fever: false })
    // a server that has no name and password can do nothing about either
    expect(await today()).toMatchObject({ lines: [], ask_fever: false })
  })
  it('files are old after eight days, as long as fever sells something that is still to come', async () => {
    await fever(); await keep({ slot: 2 })
    const file = (at: string, example = false) => w.db.run(sql`insert into fever_files (id, org_id, filename, finished_at, is_example) values (${newId('fvf')}, ${w.orgId}, 'orders.csv', ${at}, ${example})`)
    await file('2027-03-02T09:01:00Z'); await file('2027-02-01T09:00:00Z')
    expect(await lines()).toEqual([])
    w.setNow('2027-03-11T09:01:00Z')
    expect(await first()).toEqual({ text: 'fever\'s figures are 9 days old', to: '/admin/fever', tone: 'info' })
    await file('2027-03-05T09:00:00Z')
    expect(await lines()).toEqual([])
    await w.db.run(sql`update fever_files set finished_at = '2027-02-01T09:00:00Z'`)
    expect(await lines()).toHaveLength(1)
    await file('2027-03-11T09:00:00Z', true)   // an invented file brings nothing up to date
    expect(await lines()).toHaveLength(1)
    await w.db.run(sql`update runs set ends_on = '2027-03-10' where id = ${w.runId}`)
    expect(await lines()).toEqual([])
  })
  it('what another company has sold, asked for or brought in changes nothing here', async () => {
    await w.db.run(sql`insert into orgs (id, name, slug, settings) values ('org_other', 'Other Company', 'other', '{}'::jsonb)`)
    // they have an event without an exhibition, their password is wrong, and their file is of today
    await fever({ org: 'org_other', run: null, event: 'theirs' })
    await w.db.run(sql`insert into fever_feed (org_id, last_error) values ('org_other', 'login')`)
    const file = (org: string, at: string) => w.db.run(sql`insert into fever_files (id, org_id, filename, finished_at) values (${newId('fvf')}, ${org}, 'orders.csv', ${at})`)
    await file('org_other', '2027-03-10T08:00:00Z')
    const feed = await live({ fever: { username: 'example', password: 'example' } })
    expect([await lines(), await feed.lines()]).toEqual([[], []])
    // our invented event still stands there, because it is not the same as their real one
    await fever({ run: null, event: 'invented', example: true })
    expect(await lines()).toEqual(['1 fever event (example) has no exhibition yet · 1 order is waiting'])
    await fever({ run: null, event: 'ours' }); await file(w.orgId, '2027-03-01T08:00:00Z')
    expect(await lines()).toEqual(['1 fever event has no exhibition yet · 1 order is waiting', 'fever\'s figures are 9 days old'])
  })
  it('guests cannot ask for news: only once practice mode is off, with what is missing', async () => {
    const real = await live({ practice: false }), set = (s: object) => w.db.run(sql`update orgs set settings = settings || ${sql.json(s)} where id = ${w.orgId}`)
    expect(await lines()).toEqual([])
    const all = 'guests cannot ask for news yet: the company\'s address, the support email and the privacy page are missing'
    await set({ postal_address: '', support_email: '', privacy_url: '' })
    expect((await real.today()).lines).toEqual([{ text: all, to: '/admin/settings', tone: 'info' }])
    await set({ support_email: 'hello@example.com' })
    expect(await real.lines()).toEqual(['guests cannot ask for news yet: the company\'s address and the privacy page are missing'])
    await set({ postal_address: '1 Example Street' })
    expect(await real.lines()).toEqual(['guests cannot ask for news yet: the privacy page is missing'])
    await set({ privacy_url: 'https://example.com/privacy' })
    expect(await real.lines()).toEqual([])
  })
  it('without practice mode nothing invented stands anywhere', async () => {
    await fever({ example: true, qty: 9 }); await fever({ run: null, event: 'invented', example: true }); await fever({ example: true, date: TODAY })
    await w.db.run(sql`insert into guest_words (id, org_id, kind, locale, body) values ('gw_test', ${w.orgId}, 'waiting', 'en', 'tell me')`)
    await w.db.run(sql`insert into waiting (id, org_id, run_id, email, email_key, locale, words_id, token, practice, is_example) values (${newId('wai')}, ${w.orgId}, ${w.runId}, 'guest1@example.com', 'x', 'en', 'gw_test', 'token', false, true)`)
    await w.db.run(sql`update orgs set settings = settings || ${sql.json({ postal_address: 'x', support_email: 'x', privacy_url: 'x' })} where id = ${w.orgId}`)
    expect((await lines()).map(l => l.split(' ').slice(0, 3).join(' '))).toEqual(['there are 4', 'fever sells test,', '1 fever event'])
    const real = await live({ practice: false })
    expect(await real.today()).toEqual({ lines: [], runs: [], ask_fever: false })
    expect(await real.at(`/api/admin/marketing/runs/${w.runId}`)).toMatchObject({ fever_sells: false, waiting: 0 })
    expect((await real.at(`/api/admin/marketing/runs/${w.runId}/places?date=${DAY}`)).slots.every((s: any) => s.fever === null)).toBe(true)
  })
})

// ---- coming soon ----

describe('shown as coming soon', () => {
  const status = (s: string, ends = '2027-06-18') => w.db.run(sql`update runs set status = ${s}, ends_on = ${ends} where id = ${w.runId}`)
  it('can be switched on for a draft and a paused run, and off at any time; guests see it at once', async () => {
    refused(await save({ announced: true }), 'on_sale', 'tickets are on sale already, so it is not coming soon any more.')
    for (const s of ['draft', 'paused']) {
      await status(s)
      expect(fine(await save({ announced: true })).run).toMatchObject({ announced: true, status: s })
      expect(fine(await w.visitor().api('GET', `/api/runs/${w.slug}`))).toMatchObject({ coming: true })
      expect(fine(await save({ announced: false })).run).toMatchObject({ announced: false })
    }
    await status('draft', '2027-03-09')
    refused(await save({ announced: true }), 'over')
    await status('ended')
    refused(await save({ announced: true }), 'over')
    await w.db.run(sql`update runs set announced = true where id = ${w.runId}`)
    fine(await save({ announced: false }))
    const log = await w.db.query<{ detail: any }>(sql`select detail from audit_log where action = 'run.announced' order by at`)
    expect(log.map(l => l.detail)).toEqual([true, false, true, false, false].map(on => ({ run: w.slug, on })))
    fine(await save({ announced: false }))   // no change, no line
    expect(await w.db.query(sql`select id from audit_log where action = 'run.announced'`)).toHaveLength(5)
  })
  it('a refusal undoes everything that was sent with it', async () => {
    refused(await save({ announced: true, fever: { slot: 2 } }), 'on_sale')
    expect(await run()).toMatchObject({ kept_slot: 0, announced: false })
    expect(await w.db.query(sql`select id from audit_log where action = 'fever_places.changed'`)).toEqual([])
  })
})

// ---- who may ask, and for whom ----

describe('another company, and other staff', () => {
  it('nobody but a manager', async () => {
    for (const role of ['door', 'box_office'] as const) {
      await createStaff(w.db, w.orgId, { email: `${role}@example.com`, name: 'Example', role, password: 'another-long-password' })
      const api = w.visitor('10.7.0.1').api
      fine(await api('POST', '/api/auth/login', { email: `${role}@example.com`, password: 'another-long-password' }))
      for (const [method, path, body] of [['GET', `runs/${w.runId}`], ['PUT', `runs/${w.runId}`, { fever: { slot: 1 } }], ['GET', `runs/${w.runId}/places?date=${DAY}`], ['PUT', `runs/${w.runId}/places`, {}], ['POST', `runs/${w.runId}/places/agreed`, { kind: 'slot' }], ['GET', 'today']] as const) {
        expect((await api(method, `/api/admin/marketing/${path}`, body)).status, `${role} ${method} ${path}`).toBe(403)
      }
    }
  })
  it('never sees or changes the other one\'s places, and its sales never count here', async () => {
    await w.db.run(sql`insert into orgs (id, name, slug, settings) values ('org_other', 'Other Company', 'other', '{}'::jsonb)`)
    await createStaff(w.db, 'org_other', { email: 'other@example.com', name: 'Other', role: 'owner', password: 'another-long-password' })
    const other = w.visitor('10.7.0.2').api
    fine(await other('POST', '/api/auth/login', { email: 'other@example.com', password: 'another-long-password' }))
    await keep({ slot: 1 }); await fever({ qty: 4 })
    for (const [method, path, body] of [['GET', `runs/${w.runId}`], ['PUT', `runs/${w.runId}`, { fever: { slot: 0 } }], ['GET', `runs/${w.runId}/places?date=${DAY}`],
      ['PUT', `runs/${w.runId}/places`, { kind: 'slot', date: DAY, time: '11:00', hall: 1, fever: 0 }], ['POST', `runs/${w.runId}/places/agreed`, { kind: 'slot' }]] as const) {
      expect((await other(method, `/api/admin/marketing/${path}`, body)).status, `${method} ${path}`).toBe(404)
    }
    expect(fine(await other('GET', '/api/admin/marketing/today'))).toEqual({ lines: [], runs: [], ask_fever: false })
    // an event of theirs that points at our run, as no page of ours would ever write it
    await w.db.run(sql`insert into fever_shows (id, org_id, ref, name, run_id) values ('fvs_other', 'org_other', 'theirs', 'Theirs', ${w.runId})`)
    await fever({ org: 'org_other', event: 'theirs', qty: 90 })
    expect((await at()).fever).toEqual({ kept: 1, sold: 4, own: false })
    const row = (await w.db.one<{ org_id: string }>(sql`select org_id from fever_shows where ref = 'theirs'`))!
    expect(row.org_id).toBe('org_other')
    await w.db.run(sql`update runs set kept_slot = 1 where id = ${w.runId}`)
    await w.db.tx(async tx => { await keepForFever(tx, { id: w.runId, org_id: 'org_other' }, 'slot', 5) })
    expect((await run()).kept_slot).toBe(1)
  })
})

// ---- the pages, drawn ----

/** the words on a page, without the tags, in the small letters the pages are shown in */
const words = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, '\'').replace(/&quot;/g, '"').replace(/\s+/g, ' ').replace(/ ([.,])/g, '$1').trim().toLowerCase()
const NEVER = /\b(utm|source\/medium|attribution|last click|conversion|pixel|tag|container|consent mode|opt-in|feed|sync|endpoint|token|api|allotment|override|column mapping)\b/i
/** draws a page with what the server says right now. No page has two red buttons, or one of the words that nobody should have to know */
async function draw(page: ReactElement, ...asks: string[]): Promise<string> {
  given.answers.clear(); given.buttons = []; given.ask = async () => { throw new Error('a page that is only looked at sends nothing') }
  for (const path of asks) given.answers.set(path, fine(await w.api('GET', path)))
  given.drawing = true
  let html = ''
  try { html = renderToStaticMarkup(h(ToastHost, null, page)) } finally { given.drawing = false }
  expect(words(html)).not.toMatch(NEVER)
  expect(html.match(/class="btn primary/g)?.length ?? 0).toBeLessThan(2)
  return html
}
const button = (name: string) => given.buttons.find(b => b.words === name)
/** presses a button of the page that was drawn last; the server does what it is asked. Answers with what the page sent, without what it only looked up */
async function press(name: string): Promise<unknown[][]> {
  const sent: unknown[][] = []
  given.ask = async (method, path, body) => {
    if (method !== 'GET') sent.push([method, path.replace(w.runId, 'RUN'), body])
    const r = await w.api(method, path, body)
    if (r.status !== 200) throw new ApiFailure(r.status, r.data.error.code, r.data.error.message)
    return r.data
  }
  expect(button(name), `${name}, among: ${given.buttons.map(b => b.words).join(' | ')}`).toBeDefined()
  await button(name)!.press()
  await vi.waitFor(() => { if (sent.length) return; throw new Error('nothing sent') }, { timeout: 200, interval: 10 }).catch(() => {})
  return sent
}
const theRun = async () => fine(await w.api('GET', `/api/admin/runs/${w.runId}`)) as AdminRun
const drawTab = async () => draw(h(RunMarketingPage, { run: await theRun(), onChanged() {} }), `/api/admin/marketing/runs/${w.runId}`)
const drawDay = async (date = DAY) => { given.query = `date=${date}`; return draw(h(RunCapacity, { run: await theRun() }), `/api/admin/marketing/runs/${w.runId}/places?date=${date}`) }
/** the lines of the day's page, each as one text */
const rows = (html: string) => html.split('<div class="bo-card"')[0].split(/<div class="bo-cap-row[^>]*>/).slice(1).map(words)
const row = (html: string, name: string) => rows(html).find(t => t.startsWith(name))!

describe('the words that are worked out on a page', () => {
  it('says what a number means while it is typed, and which of the two sides goes first', () => {
    expect([' 12 ', '0', '', '1.5', '-1', 'ten', '1e3'].map(whole)).toEqual([12, 0, null, null, null, null, null])
    expect(shareWords('slot', 300, '60')).toBe('the hall takes 300 at each time: 240 for us, 60 for fever. set the same number at fever.')
    expect(shareWords('slot', 300, '0')).toBe('the hall takes 300 at each time, and we sell all of them.')
    expect(shareWords('slot', 300, '300')).toBe('the hall takes 300 at each time: all of them for fever, and we sell none. set the same number at fever.')
    for (const not of ['301', '', 'x']) expect(shareWords('slot', 300, not)).toBe('the hall takes 300 at each time.')
    expect(shareWords('day', 80, '20')).toBe('there are 80 day tickets for each day: 60 for us, 20 for fever. set the same number at fever.')
    expect(shareWords('open', 50, '5')).toBe('there are 50 open tickets: 45 for us, 5 for fever. set the same number at fever.')
    // whoever gives up places goes first
    expect([[10, 12], [10, 4], [10, 10], [10, null]].map(([a, b]) => orderWords(a!, b))).toEqual(['save here first, then raise the number at fever.', 'first lower the number at fever, then save here.', '', ''])
  })
  it('names what is wrong between the two sellers at a time, with the number that puts it right', () => {
    const pool = (o: { ours?: number; kept?: number; sold?: number; hall?: number }): CapacityPool => ({ booked: o.ours ?? 0, held: 0, capacity: Math.max(0, (o.hall ?? 40) - (o.kept ?? 0)), override: null, closed: false, hall: o.hall ?? 40, fever: { kept: o.kept ?? 0, sold: o.sold ?? 0, own: false } })
    const said = (o: Parameters<typeof pool>[0], kind: 'slot' | 'day' | 'open' = 'slot') => troubleAt(kind, pool(o), '14:00')
    expect(said({ ours: 30, kept: 10, sold: 10 })).toEqual([])
    expect(troubleAt('slot', { ...pool({ ours: 90 }), fever: null }, '14:00')).toEqual([])   // full of our own guests: nothing between two sellers
    expect(said({ kept: 10, sold: 12 })).toEqual([{ text: 'fever has sold 12, and only 10 places are kept for it.', keep: 12 }])
    expect(said({ kept: 1, sold: 2 })[0].text).toBe('fever has sold 2, and only 1 place is kept for it.')
    expect(said({ sold: 2 })).toEqual([{ text: 'fever has sold 2, and no places are kept for it.', keep: 2 }])
    // more than the hall: that many cannot be kept, and it stands there as what it is
    expect(said({ kept: 40, sold: 45 })).toEqual([{ text: 'fever has sold 45, and only 40 places are kept for it.' }, { text: 'there are 5 people too many at 2\u00a0pm. move some of our orders, or ask fever to move theirs.' }])
    expect(said({ ours: 34, kept: 10, sold: 2 })).toEqual([{ text: '2\u00a0pm is 4 people too full if fever sells all its places. set 6 at fever for it.', agreed: 6 }])
    // never fewer than fever has sold
    expect(said({ ours: 39, kept: 10, sold: 2 })).toEqual([{ text: '2\u00a0pm is 9 people too full if fever sells all its places. set 2 at fever for it.', agreed: 2 }, { text: 'there is 1 person too many at 2\u00a0pm. move some of our orders, or ask fever to move theirs.' }])
    expect(said({ ours: 34, kept: 10 }, 'day')[0].text).toBe('this day is 4 people too full if fever sells all its day tickets. set 6 at fever for it.')
    expect(said({ ours: 41, kept: 10, sold: 10 }, 'open').map(t => t.text)).toEqual(['the run is 11 people too full if fever sells all its open tickets. set 10 at fever for it.', 'there are 11 people too many with open tickets. move some of our orders, or ask fever to move theirs.'].slice(1))
  })
  it('says how many fever sells and has sold, and how old that is', () => {
    expect([null, undefined, { kept: 0, sold: 0, own: false }, { kept: 0, sold: 0, own: true }, { kept: 0, sold: 2, own: false }, { kept: 10, sold: 0, own: true }, { kept: 10, sold: 3, own: false }].map(feverWords)).toEqual(['', '', '', 'fever sells none', 'fever has sold 2', 'fever sells 10', 'fever sells 10, and has sold 3'])
    // on the clock of the run, which it names. Two in the morning in UTC is still the evening before in Chicago
    const at = (zone: string) => ['2027-03-10T07:10:00Z', '2027-03-10T02:10:00Z', '2027-03-09T03:10:00Z'].map(d => figuresFrom(d, zone, new Date('2027-03-10T16:00:00Z')))
    expect([at('UTC'), at('America/Chicago'), at('America/New_York')[0]]).toEqual([['7:10\u00a0am (UTC time)', '2:10\u00a0am (UTC time)', 'Tue 9 Mar'], ['1:10\u00a0am (Chicago time)', 'Tue 9 Mar', 'Mon 8 Mar'], '2:10\u00a0am (New York time)'])
  })
})

describe('the tab "guests and fever"', () => {
  it('with nothing in it: everything is ours, and nothing asks for anything', async () => {
    const html = await drawTab(), text = words(html)
    for (const part of ['at each entry time', 'the hall takes 5 at each time, and we sell all of them.', 'there are 8 day tickets for each day, and we sell all of them.', 'there are 50 open tickets, and we sell all of them.', 'ad trackers for this exhibition']) expect(text).toContain(part)
    expect(text).not.toMatch(/too full|of its own|waiting|coming soon|sells this exhibition already|set these/)
    expect(button('save')).toMatchObject({ off: true })   // nothing was typed yet
    await w.db.run(sql`update runs set day_capacity = null, open_capacity = null where id = ${w.runId}`)
    expect(words(await drawTab())).not.toMatch(/day tickets|open tickets/)
  })
  it('warns while fever sells and no number stands here', async () => {
    await fever({ event: 'put aside', ignored: true })
    expect(words(await drawTab())).not.toContain('sells this exhibition already')
    await fever()
    expect(words(await drawTab())).toContain('fever sells this exhibition already, and no places are kept for it. as long as there is no number here, the same place can be sold twice.')
    await keep({ slot: 1 })
    expect(words(await drawTab())).not.toContain('sells this exhibition already')
    expect(words(await drawTab())).toContain('to sell fever\'s places yourself, first lower the number at fever, then here.')
  })
  it('names the times with a number of their own, and leads to their day', async () => {
    await keep({ slot: 2 }); fine(await place({ hall: 5, fever: 1 })); fine(await place({ kind: 'day', time: null, fever: 4 }))
    const html = await drawTab()
    expect(words(html)).toContain('at 1 time and on 1 day fever has a number of its own, and keeps it when you change the one above. you can change it on the page of that day:')
    expect(html).toContain(`href="/admin/runs/${w.runId}/capacity?date=${DAY}"`)
    expect(words(html)).toMatch(/thu 11 mar, 11 am · 1 .*thu 11 mar, day tickets · 4|thu 11 mar, day tickets · 4 .*thu 11 mar, 11 am · 1/)
    for (const time of ['10:00', '10:30', '11:30', '12:00', '12:30', '13:00']) fine(await place({ time, fever: 1 }))
    expect(words(await drawTab())).toContain('and 2 more')
  })
  it('says which numbers to set at fever, and writes them down when that is done', async () => {
    await hall({ slot: 20 })
    await buy(12); await buy(8, { ...dayTickets(8), date: LATER }); await fever({ qty: 3 }); await buy(19, { date: LATER }); await fever({ qty: 2, date: LATER })
    await keep({ slot: 10, day: 1 })
    const text = words(await drawTab())
    expect(text).toContain('at 2 times and on 1 day the hall gets too full when fever sells all its places. our tickets stay good, and we sell no more there. set these numbers at fever:')
    expect(text).toContain('thu 11 mar, 11 am 12 of 20 places are ours already fever 8 instead of 10')
    expect(text).toContain('fri 12 mar, 11 am 19 of 20 places are ours already fever 2 instead of 10')   // only one would fit, and fever has sold two
    expect(text).toContain('fri 12 mar, day tickets 8 of 8 places are ours already fever 0 instead of 1')
    expect(text).toContain('at 1 time there are too many people already, whatever fever sells from now on. move some of our orders, or ask fever to move theirs. fri 12 mar, 11 am · 1 person too many')
    expect(await press('i have set these at fever')).toEqual([
      ['POST', '/api/admin/marketing/runs/RUN/places/agreed', { kind: 'slot', seen: [{ date: DAY, time: '11:00', most: 8 }, { date: LATER, time: '11:00', most: 2 }] }],
      ['POST', '/api/admin/marketing/runs/RUN/places/agreed', { kind: 'day', seen: [{ date: LATER, time: null, most: 0 }] }],
    ])
    const after = words(await drawTab())
    expect(after).not.toMatch(/gets too full|set these numbers/)
    expect(after).toContain('fri 12 mar, 11 am · 1 person too many')   // no number makes that go away
    expect(button('i have set these at fever')).toBeUndefined()
  })
  it('a smaller hall at one time: the hall takes fewer than fever sells', async () => {
    await keep({ slot: 3 })
    fine(await w.api('POST', `/api/admin/runs/${w.runId}/capacity`, { date: DAY, kind: 'slot', time: '11:00', capacity: 2 }))
    const text = words(await drawTab())
    expect(text).toContain('at 1 time the hall takes fewer people than fever sells. set these numbers at fever: thu 11 mar, 11 am the hall takes 2 then fever 2 instead of 3')
  })
  it('coming soon and the waiting list, only where they mean something', async () => {
    await w.db.run(sql`update runs set status = 'draft' where id = ${w.runId}`)
    const html = await drawTab()
    expect(html).toMatch(/role="switch" aria-checked="false"/)
    expect(words(html)).toContain('show it as coming soon guests see the exhibition and can leave their email. nothing is sold.')
    expect(words(html)).not.toContain('waiting')
    await w.db.run(sql`insert into guest_words (id, org_id, kind, locale, body) values ('gw_test', ${w.orgId}, 'waiting', 'en', 'tell me')`)
    for (const n of [1, 2]) await w.db.run(sql`insert into waiting (id, org_id, run_id, email, email_key, locale, words_id, token, practice) values (${newId('wai')}, ${w.orgId}, ${w.runId}, ${`guest${n}@example.com`}, ${`k${n}`}, 'en', 'gw_test', ${`token ${n}`}, true)`)
    fine(await save({ announced: true }))
    const on = await drawTab()
    expect(on).toMatch(/role="switch" aria-checked="true"/)
    expect(words(on)).toContain('2 people are waiting.')
    await w.db.run(sql`update runs set status = 'on_sale' where id = ${w.runId}`)
    expect(words(await drawTab())).toContain('waiting for tickets 2 people are waiting to be told that tickets are on sale.')
    expect(await drawTab()).not.toContain('role="switch"')
  })
})

describe('the page of one day', () => {
  it('looks as it always did while fever has nothing to do with the run', async () => {
    await buy(1)
    const html = await drawDay()
    expect(words(html)).not.toContain('fever')
    expect(row(html, '11 am')).toBe('11 am 1 booked · of 5 on sale capacity close')
    expect(row(html, 'day tickets')).toBe('day tickets 0 booked · of 8 on sale capacity close')
    // nobody has booked it: closed at once
    given.buttons = given.buttons.slice(given.buttons.findIndex(b => b.words === 'close'))
    expect(await press('close')).toEqual([['POST', '/api/admin/runs/RUN/capacity', { date: DAY, kind: 'slot', time: '10:00', closed: true }]])
  })
  it('shows both sellers in every line, and what each of them can still sell', async () => {
    await buy(1); await fever({ qty: 2 }); await fever({ time: null, qty: 1 }); await fever({ date: null, time: null, qty: 3 })
    await keep({ slot: 2, day: 3, open: 4 })
    const html = await drawDay(), text = words(html)
    expect(row(html, '11 am')).toBe('11 am 1 booked · of 3 · fever sells 2, and has sold 2 on sale capacity close')
    expect(row(html, '12 pm')).toBe('12 pm 0 booked · of 3 · fever sells 2 on sale capacity close')
    expect(row(html, 'day tickets')).toBe('day tickets 0 booked · of 5 · fever sells 3, and has sold 1 on sale capacity close')
    expect(text).toContain('1 person booked · 3 more at fever')
    expect(text).toContain('0 sold · of 46 · fever sells 4, and has sold 3')
    // fever sells it too, so closing it asks first, although nobody has booked it with us
    given.buttons = given.buttons.slice(given.buttons.findIndex(b => b.words === 'close'))
    expect(await press('close')).toEqual([])
    fine(await place({ hall: 4, fever: 4 }))
    expect(row(await drawDay(), '11 am')).toContain('1 booked · of 0 · fever sells 4, and has sold 2 (the run\'s own is 5, with 2 for fever) full')
    fine(await place({ time: '12:00', hall: 4, fever: 4 }))
    fine(await place({ time: '13:00', hall: null, fever: 0 }))
    const own = await drawDay()
    expect(row(own, '12 pm')).toContain('only fever')
    expect(row(own, '1 pm')).toBe('1 pm 0 booked · of 5 · fever sells none (the run\'s own is 5, with 2 for fever) on sale capacity close')
  })
  it('a number that is wrong stands at its time, with a button that puts it right', async () => {
    await hall({ slot: 20 })
    await keep({ slot: 3 }); await fever({ qty: 4 })
    expect(row(await drawDay(), '11 am')).toContain('fever has sold 4, and only 3 places are kept for it. keep 4 for fever')
    expect(await press('keep 4 for fever')).toEqual([['PUT', '/api/admin/marketing/runs/RUN/places', { kind: 'slot', date: DAY, time: '11:00', fever: 4 }]])
    expect(await at()).toMatchObject({ hall: 20, capacity: 16, fever: { kept: 4, sold: 4, own: true } })
    expect(row(await drawDay(), '11 am')).not.toContain('places are kept')

    await buy(10, { date: LATER }); await keep({ slot: 12 })
    expect(row(await drawDay(LATER), '11 am')).toContain('11 am is 2 people too full if fever sells all its places. set 10 at fever for it. i have set 10 at fever')
    expect(await press('i have set 10 at fever')).toEqual([['POST', '/api/admin/marketing/runs/RUN/places/agreed', { kind: 'slot', seen: [{ date: LATER, time: '11:00', most: 10 }] }]])
    expect(await at('11:00', LATER)).toMatchObject({ hall: 20, capacity: 10, fever: { kept: 10, own: true } })
    expect(row(await drawDay(LATER), '11 am')).not.toContain('too full')
    // nothing is said about a time that is over
    await fever({ date: TODAY, time: '10:00', qty: 15 })
    expect(row(await drawDay(TODAY), '10 am')).toContain('only 12 places are kept')
    w.setNow('2027-03-10T10:30:00Z')
    expect(row(await drawDay(TODAY), '10 am')).toMatch(/fever sells 12, and has sold 15 over$/)
  })
  it('keeps a hall that is as big as it was set for that time', async () => {
    fine(await place({ hall: 9, fever: 1 })); await fever({ qty: 3 })
    await drawDay()
    expect(await press('keep 3 for fever')).toEqual([['PUT', '/api/admin/marketing/runs/RUN/places', { kind: 'slot', date: DAY, time: '11:00', fever: 3 }]])
    expect(await at()).toMatchObject({ hall: 9, capacity: 6, fever: { kept: 3 } })
  })
  it('day tickets and open tickets have the same buttons', async () => {
    await keep({ day: 1, open: 1 }); await fever({ time: null, qty: 2 }); await fever({ date: null, time: null, qty: 5 })
    const text = words(await drawDay())
    expect(text).toContain('fever has sold 2, and only 1 place is kept for it. keep 2 for fever')
    expect(await press('keep 2 for fever')).toEqual([['PUT', '/api/admin/marketing/runs/RUN/places', { kind: 'day', date: DAY, time: null, fever: 2 }]])
    await drawDay()
    expect((await press('keep 5 for fever'))[0]).toEqual(['PUT', '/api/admin/marketing/runs/RUN/places', expect.objectContaining({ kind: 'open', time: null, fever: 5 })])
    expect(await run()).toMatchObject({ kept_day: 1, kept_open: 5 })
    expect(words(await drawDay())).not.toContain('kept for it')
  })
  it('people of fever\'s without an entry time, without a day, and on a day we are closed', async () => {
    await w.db.run(sql`update runs set day_capacity = null, open_capacity = null where id = ${w.runId}`)
    await fever({ time: null, qty: 2 }); await fever({ date: null, time: null, qty: 1 })
    let text = words(await drawDay())
    expect(text).toContain('fever has sold 2 for this day without telling us an entry time. that makes 2 from fever in all, and no places are kept for it on this day. keep more at the times they will come.')
    expect(text).toContain('fever has sold 1 without telling us a day.')
    await keep({ slot: 1 })
    text = words(await drawDay())
    expect(text).toContain('fever has sold 2 for this day without telling us an entry time.')
    expect(text).not.toContain('keep more at the times')
    await fever({ date: '2027-03-14', time: '13:00', qty: 3 })
    text = words(await drawDay('2027-03-14'))
    expect(text).toContain('fever has sold 3 for this day, and the exhibition is closed then. ask fever to move them, or open the day in the run\'s details.')
    expect(text).toContain('1 pm fever has sold 3 closed')
    expect(button('close the whole day')).toBeUndefined()
  })
  it('with nothing in it: a day on which nothing is sold, day tickets neither, unless somebody has one already', async () => {
    let text = words(await drawDay('2027-03-14'))
    expect(text).toContain('there are no entry times on this date.')
    expect(text).not.toMatch(/day tickets|on sale/)
    expect(given.buttons.map(b => b.words)).not.toContain('close the whole day')
    await buy(2, dayTickets(2))
    await w.db.run(sql`update runs set closed_dates = ${sql.json([DAY])} where id = ${w.runId}`)
    text = words(await drawDay())
    expect(text).toContain('one of the run\'s closed dates')
    expect(text).toContain('day tickets 2 booked · of 8')
  })
})

describe('fever on today\'s page', () => {
  const page = () => h(TodayMarketing, null, h('section', null, h(MarketingLines)), h('aside', null, h(FeverLine, { runId: w.runId, zone: 'UTC' })))
  const drawToday = () => draw(page(), '/api/admin/marketing/today')
  it('is not there at all for a company without fever, and while the answer cannot be had', async () => {
    for (const html of [await drawToday(), await draw(page())]) expect(html).toMatch(/^<section><\/section><aside><\/aside>/)
  })
  it('each line leads to where it is put right, and under the run stands what fever sold for today', async () => {
    await keep({ slot: 2, day: 3 }); await fever({ qty: 4 }); await fever({ date: TODAY, time: '15:00', qty: 1 })
    const html = await drawToday()
    expect(html).toContain(`<section><a href="/admin/runs/${w.runId}/capacity?date=${DAY}"`)
    expect(words(html)).toContain('fever has sold 4 for 11 am tomorrow at test, testville (example), and only 2 places are kept')
    expect(words(html)).toMatch(/and 1 person from fever · figures from .* fever sells up to 2 at each time and 3 day tickets a day$/)
    await w.db.run(sql`update runs set kept_slot = 0, kept_day = 0 where id = ${w.runId}`)
    expect(words(await drawToday())).toMatch(/and 1 person from fever · figures from [^.]*$/)
    expect(words(await drawToday())).not.toContain('sells up to')
  })
  it('says how much fever may sell also before it has sold anything', async () => {
    await keep({ slot: 2 })
    expect(words(await drawToday())).toBe('fever sells up to 2 at each time')
  })
})

// ---- so that nobody forgets fever's part ----

describe('every way of selling asks the same question', () => {
  it('no other file of the server counts places by itself', () => {
    const root = join(__dirname, '..', 'server')
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(f => (f.isDirectory() ? files(join(dir, f.name)) : f.name.endsWith('.ts') ? [join(dir, f.name)] : []))
    const all = new Map(files(root).map(f => [relative(root, f).replaceAll('\\', '/'), readFileSync(f, 'utf8')]))
    const names = [...all].filter(([name, text]) => /capacity_override|slot_capacity/.test(text) && !name.startsWith('db/seed/')).map(([name]) => name).sort()
    // a file that is new here sells or counts places: it has to ask capacityOf (catalog.ts), and only then it may stand in this list
    const known = ['db/schema.ts', 'domain/admin.ts', 'domain/catalog.ts', 'domain/door.ts', 'domain/orders.ts', 'domain/partners.ts', 'domain/places.ts', 'domain/shows-report.ts', 'routes/admin.ts', 'routes/public.ts']
    expect(names.filter(n => !known.includes(n))).toEqual([])
    expect(names).toContain('domain/catalog.ts')
    for (const name of names.filter(n => all.get(n)!.includes('capacity_override') && !['db/schema.ts', 'domain/places.ts'].includes(n))) expect(all.get(name), name).toContain('capacityOf(')
  })
})

describe('the functions themselves', () => {
  it('clashes and agreeWithFever go by the run they are given', async () => {
    await hall({ slot: 20 })
    await buy(12)
    await w.db.tx(async tx => { await keepForFever(tx, await runById(tx, w.orgId, w.runId), 'slot', 10) })
    expect(await clashes(w.db, [], NOW)).toEqual([])
    expect(await clashes(w.db, [await run()], NOW)).toHaveLength(1)
    expect(await w.db.tx(async tx => agreeWithFever(tx, await runById(tx, w.orgId, w.runId), 'day', NOW))).toEqual([])
    expect(await w.db.tx(async tx => agreeWithFever(tx, await runById(tx, w.orgId, w.runId), 'slot', NOW))).toEqual([{ date: DAY, time: '11:00', kept: 8 }])
  })
  it('a new run begins with nothing kept', async () => {
    const all = fine(await w.api('GET', `/api/admin/runs/${w.runId}`))
    await keep({ slot: 5 })
    const { id } = await saveRun(w.db, w.orgId, null, { ...all, slug: 'second-show', status: 'draft', slot_capacity: 1 })
    expect(await runById(w.db, w.orgId, id)).toMatchObject({ kept_slot: 0, kept_day: 0, kept_open: 0, announced: false })
  })
})
