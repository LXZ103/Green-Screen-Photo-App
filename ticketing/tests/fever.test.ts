// Fever's sales in our tables. Whatever way a sale comes in, and in whatever order, it counts once: out of a file, from fever itself, changed, paid back, or with only
// some of its tickets. Nothing here touches an order or a place of our own shop. The answers in fixtures/fever-feed.json are invented, and so are the people in them.
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import type { FeverFileCheck, FeverFileInput, FeverOrderIn, FeverPage, FeverTicketIn } from '../shared/api-marketing'
import { sql } from '../server/db/index'
import { seedOne } from '../server/db/seed/index'
import { feverAtDoor, saveFeverOrders, type Saved } from '../server/domain/fever'
import { feverStep, type AskFever } from '../server/domain/fever-feed'
import { readFeedOrders } from '../server/domain/fever-read'
import { FIXTURE, makeWorld, type World } from './helpers'

const FEED = JSON.parse(readFileSync(new URL('./fixtures/fever-feed.json', import.meta.url), 'utf8'))
const FIRST: any[] = [...FEED.page_0.data, ...FEED.page_1.data], LATER: any[] = FEED.later_page_0.data
/** the second answer with all tickets of each order, the way fever sends an order that is asked for by its number */
const WHOLE: any[] = LATER.map(o => (o.id === 70010001 ? { ...FIRST[0], updated_date_utc: o.updated_date_utc } : o))

// the world has one exhibition: Test Show in Testville, in US dollars, with the clock on UTC
let w: World
beforeEach(async () => { w = await makeWorld(); w.setNow('2027-03-21T09:00:00Z'); await w.signIn() })

const PATH = '/api/admin/marketing/fever', NOW = new Date('2027-03-21T09:00:00Z')
const read = (rows: any[]): FeverOrderIn[] => readFeedOrders(rows).orders
/** what fever sends, saved the way the feed saves it */
const hear = (orders: FeverOrderIn[], orgId = w.orgId, now = NOW): Promise<Saved> => saveFeverOrders(w.db, orgId, orders, { via: 'feed' }, now)
const said = (s: Saved | FeverFileCheck) => [s.fresh, s.changed, s.same, s.from_feed]

const line = (over: Partial<FeverTicketIn> = {}): FeverTicketIn => ({ ref: '1', name: 'Adult Ticket', kind: 'ticket', free: false, qty: 1, price: 3200, discount: 0, fee: 491, visit_date: '2027-03-25', visit_time: '14:00', state: 'valid', door_code: null, ...over })
/** one adult ticket for 32.00 and fever's fee, paid by card */
const sale = (ref: string, over: Partial<FeverOrderIn> = {}): FeverOrderIn => ({
  ref, parent_ref: null, show: { ref: '880001', name: 'Northlight', city: null, timezone: null }, sold_at: '2027-03-05T12:00:00.000Z', currency: 'USD', paid: 3691, paid_back: [], source: null, medium: null, campaign: null, content: null, term: null,
  site: null, channel: null, own_shop: false, promo: null, news: null, changed_at: null, tickets: [line()], ...over,
})
const part = (orders: FeverOrderIn[], over: Partial<FeverFileInput> = {}): FeverFileInput => ({
  filename: 'orders-march.csv', columns: {}, words: {}, zone: 'venue', dates: null, price_is: null, shows: [{ ref: '880001', name: 'Northlight', run_id: w.runId }], left_out: [], rows: orders.length, last: true, orders, ...over,
})
const send = (orders: FeverOrderIn[], over: Partial<FeverFileInput> = {}) => w.api('POST', `${PATH}/file`, part(orders, over))
async function load(orders: FeverOrderIn[], over: Partial<FeverFileInput> = {}): Promise<{ file_id: string } & FeverFileCheck> {
  const r = await send(orders, over)
  if (r.status !== 200) throw new Error('the file was not loaded: ' + JSON.stringify(r.data))
  return r.data
}
const page = async (): Promise<FeverPage> => (await w.api('GET', PATH)).data
const showId = async (ref = '880001', orgId = w.orgId): Promise<string> => (await w.db.one<{ id: string }>(sql`select id from fever_shows where org_id = ${orgId} and ref = ${ref}`))!.id
const match = async (input: object, ref?: string) => w.api('POST', `${PATH}/shows/${await showId(ref)}`, input)

/** everything the tables hold, but for what is new each time: our own numbers, and the moment we heard of it */
async function tables(orgId = w.orgId) {
  return {
    orders: await w.db.query(sql`select o.ref, s.ref as show, s.name, s.city, s.timezone, o.via, o.parent_ref, h.ref as first, o.sold_at, o.currency, o.source, o.medium, o.campaign, o.content, o.term, o.site, o.channel, o.own_shop, o.promo, o.news, o.paid, o.paid_back,
      o.taken, o.fee, o.back, o.tickets, o.lines, o.differs, o.no_amount, o.changed_at from fever_orders o join fever_shows s on s.id = o.show_id left join fever_orders h on h.id = o.first_id where o.org_id = ${orgId} order by o.ref`),
    tickets: await w.db.query(sql`select o.ref as "order", t.ref, t.name, t.kind, t.free, t.qty, t.price, t.discount, t.fee, t.visit_date, t.visit_time, t.state, t.door_code from fever_tickets t join fever_orders o on o.id = t.order_id where o.org_id = ${orgId} order by o.ref, t.ref`),
  }
}
/** what a report adds up. good: tickets that let somebody in */
const sums = async (orgId = w.orgId) => ({
  ...(await w.db.one(sql`select (count(*) filter (where o.first_id is null and o.lines > 0))::int as orders, coalesce(sum(o.taken), 0)::float8 as taken, coalesce(sum(o.fee), 0)::float8 as fee,
    coalesce(sum((select sum((b->>'amount')::int) from jsonb_array_elements(o.back) b)), 0)::float8 as back from fever_orders o where o.org_id = ${orgId}`))!,
  ...(await w.db.one(sql`select coalesce(sum(qty) filter (where kind = 'ticket'), 0)::int as good, coalesce(sum(qty) filter (where kind = 'extra'), 0)::int as extras from fever_tickets where org_id = ${orgId} and not free and state in ('valid', 'used')`))!,
})
const money = async (ref: string, orgId = w.orgId) => w.db.one(sql`select o.taken, o.fee, o.back, o.tickets, o.lines, o.differs, o.no_amount, h.ref as first from fever_orders o left join fever_orders h on h.id = o.first_id where o.org_id = ${orgId} and o.ref = ${ref}`)
const company = async (id: string) => { await w.db.run(sql`insert into orgs (id, slug, name) values (${id}, ${id}, 'Other Company')`); return id }

/** the same list in another order, the same one for the same seed */
function mixed<T>(list: T[], seed: number): T[] {
  const out = [...list]
  let n = seed * 7919 + 1
  for (let i = out.length - 1; i > 0; i--) { n = (n * 48271) % 2147483647; const j = n % (i + 1); [out[i], out[j]] = [out[j], out[i]] }
  return out
}

describe('what fever sends', () => {
  it('adds up to the figures of the sample, after the first answer and after the second', async () => {
    expect(said(await hear(read(FIRST)))).toEqual([8, 0, 0, 0])
    expect(await sums()).toEqual({ orders: 6, taken: 37140, fee: 4137, back: 6400, good: 10, extras: 1 })
    // (order 70010001 has only a new time stamp: that is no change to anybody)
    expect(said(await hear(read(LATER)))).toEqual([1, 1, 2, 0])
    expect(await sums()).toEqual({ orders: 6, taken: 39340, fee: 4487, back: 6400, good: 11, extras: 1 })
    // the second answer held only one of this order's four tickets: the others are still there
    expect((await tables()).tickets.filter(t => t.order === '70010001').map(t => t.ref)).toEqual(['81000001', '81000002', '81000003', '81000004'])
  })

  it('gives the same tables in whatever order and in however many parts it comes', async () => {
    await hear(read(FIRST)); await hear(read(WHOLE))
    const right = await tables()
    expect([right.orders.length, right.tickets.length]).toEqual([9, 20])
    for (const [seed, size] of [[1, 1], [2, 1], [3, 2], [4, 3], [5, 4], [6, 13]]) {
      // both answers in one heap: an older state of an order can come in after a newer one
      const org = await company(`org_${seed}`), heap = mixed([...read(FIRST), ...read(WHOLE)], seed)
      for (let i = 0; i < heap.length; i += size) await hear(heap.slice(i, i + size), org)
      expect(await tables(org), `order ${seed}, ${size} at a time`).toEqual(right)
    }
  })

  it('changes nothing when it comes again', async () => {
    await hear(read(FIRST))
    const before = await tables(), written = () => w.db.query(sql`select ref, got, id from fever_orders order by ref`), was = await written()
    expect(said(await hear(read(FIRST), w.orgId, new Date('2027-03-22T09:00:00Z')))).toEqual([0, 0, 8, 0])
    expect([await tables(), await written()]).toEqual([before, was])
  })

  it('does not go back to an older state', async () => {
    const at = (changed_at: string, over: Partial<FeverTicketIn>) => sale('1', { changed_at, tickets: [line(over)] })
    await hear([at('2027-03-08T10:00:00.000Z', { state: 'cancelled' })])
    expect(said(await hear([at('2027-03-07T10:00:00.000Z', { state: 'valid' })]))).toEqual([0, 0, 1, 0])
    expect((await tables()).tickets[0].state).toBe('cancelled')
    // twice in one answer: the later one counts, wherever it stands
    await hear([sale('2', { changed_at: '2027-03-08T10:00:00.000Z', tickets: [line({ state: 'used' })] }), sale('2', { changed_at: '2027-03-07T10:00:00.000Z' })])
    expect((await tables()).tickets.map(t => t.state)).toEqual(['cancelled', 'used'])
    // a scan at fever's door that is undone
    await hear([sale('2', { changed_at: '2027-03-09T10:00:00.000Z' })])
    expect((await tables()).tickets.map(t => t.state)).toEqual(['cancelled', 'valid'])
  })

  it('keeps a refund\'s day, and gives one without a day the day we first heard of it', async () => {
    await load([sale('1', { paid_back: [{ at: null, amount: 1000 }] })])
    expect((await money('1'))!.back).toEqual([{ day: '2027-03-21', amount: 1000 }])
    w.setNow('2027-03-24T09:00:00Z')
    await load([sale('1', { paid_back: [{ at: null, amount: 1000 }] })])
    expect((await money('1'))!.back).toEqual([{ day: '2027-03-21', amount: 1000 }])
    await load([sale('1', { paid_back: [{ at: null, amount: 3200 }] })])
    expect((await money('1'))!.back).toEqual([{ day: '2027-03-21', amount: 1000 }, { day: '2027-03-24', amount: 2200 }])
    // and once a day is told, that is it
    await load([sale('1', { paid_back: [{ at: '2027-03-06T10:00:00.000Z', amount: 3200 }] })])
    expect((await money('1'))!.back).toEqual([{ day: '2027-03-06', amount: 3200 }])
  })

  it('stands on the same day as its refund when both were on that day at the venue, whatever clock fever has for the event', async () => {
    await w.db.run(sql`update venues set timezone = 'America/Los_Angeles'`)
    // half past four in the afternoon there, and half past one in the night in Madrid
    await hear([sale('1', { show: { ref: '880001', name: 'Northlight', city: null, timezone: 'Europe/Madrid' }, sold_at: '2027-03-05T00:30:00.000Z', paid_back: [{ at: '2027-03-05T00:45:00.000Z', amount: 3691 }], tickets: [line({ state: 'cancelled', door_code: 'AB12CD34' })] })])
    await match({ run_id: w.runId })
    expect((await money('1'))!.back).toEqual([{ day: '2027-03-04', amount: 3200 }])
    const on = async (day: string) => (await w.api('GET', `/api/admin/marketing/sources?from=${day}&to=${day}&which=real`)).data.groups.map((g: any) => [g.total.taken, g.total.back])
    expect([await on('2027-03-04'), await on('2027-03-05')]).toEqual([[[3200, 3200]], []])
    // and the door says it in the time on its own wall
    await w.db.run(sql`update fever_orders set got = '2027-03-21T02:10:00Z'`)
    expect(await feverAtDoor(w.db, w.orgId, 'AB12CD34', NOW)).toContain('fever told us on sat 20 mar at 7:10 pm that it was cancelled.')
  })

  it('never stops at one order the database does not take: the others are in, and it is named', async () => {
    // each amount is a fine one, but a hundred of them are more than a whole number holds
    const heavy = (ref: string) => sale(ref, { paid: null, tickets: [line({ price: 2_000_000_000, qty: 100, fee: 0 })] })
    const orders = Array.from({ length: 20 }, (_, i) => (i === 3 || i === 17 ? heavy(String(i)) : sale(String(i)))), saved = await hear(orders)
    expect([said(saved), saved.orders, saved.odd.map(o => o.ref)]).toEqual([[18, 0, 0, 0], 20, ['3', '17']])
    expect(saved.odd[0].reason).toBe('our database does not take one of its amounts or words')
    expect(await sums()).toMatchObject({ orders: 18, taken: 18 * 3200 })
    // half an emoji, which no text column takes. (Reading an answer and a file already takes it out: this is the last net)
    expect((await hear([sale('30', { channel: 'a\ud83d' }), sale('31')])).odd.map(o => o.ref)).toEqual(['30'])
    expect((await money('31'))!.taken).toBe(3200)
  })

  it('is kept without a name, an address, a number of anybody, and without the code of a ticket', async () => {
    await hear(read([...FIRST, ...LATER]))
    await load([sale('9', { tickets: [line({ door_code: 'QQ11 WW22' })] })])
    const names = await w.db.query<{ name: string }>(sql`select table_name as name from information_schema.tables where table_schema = 'public'`)
    let all = ''
    for (const { name } of names) all += (await w.db.one<{ t: string }>(sql`select coalesce(json_agg(x), '[]')::text as t from ${sql.raw(name)} x`))!.t
    expect(all).toContain('70010011')
    for (const text of ['NLX7Q2M4A', 'QQ11', 'alma@', 'Alma', '555 01']) expect(all.includes(text), text).toBe(false)
    const people = new Set<string>(), look = (v: any, inPerson: boolean): void => {
      if (Array.isArray(v)) for (const x of v) look(x, inPerson)
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) look(x, inPerson || /^(buyer|owner|cashier|booking_questions|billing_zip_code|staff_notes)$/.test(k))
      else if (inPerson && typeof v === 'string' && v.length > 5) people.add(v)
    }
    look(FEED, false)
    const fever = JSON.stringify([await tables(), await w.db.query(sql`select * from fever_shows`)])
    expect([people.size > 5, [...people].filter(p => fever.includes(p) && !['Example', 'Invented'].includes(p))]).toEqual([true, []])
  })
})

describe('a changed booking', () => {
  const old = (over: Partial<FeverOrderIn> = {}) => sale('1', { tickets: [line({ state: 'moved' })], ...over })
  const next = (over: Partial<FeverOrderIn> = {}) => sale('2', { parent_ref: '1', paid: 0, sold_at: '2027-03-07T12:00:00.000Z', ...over })

  it('is one order, also when the first half comes in later', async () => {
    await hear([next()])
    expect(await money('2')).toMatchObject({ taken: 3200, tickets: 1, first: null })
    await hear([old()])
    expect([await money('1'), await money('2')]).toEqual([
      { taken: 3200, fee: 491, back: [], tickets: 1, lines: 1, differs: false, no_amount: false, first: null },
      { taken: 0, fee: 0, back: [], tickets: 0, lines: 0, differs: false, no_amount: false, first: '1' },
    ])
    expect(await sums()).toMatchObject({ orders: 1, taken: 3200, good: 1 })
  })

  it('that points at itself in a ring ends', async () => {
    await hear([sale('1', { parent_ref: '3' }), sale('2', { parent_ref: '1' }), sale('3', { parent_ref: '2' }), sale('4', { parent_ref: '4' })])
    expect((await tables()).orders.map(o => [o.ref, o.first])).toEqual([['1', null], ['2', '1'], ['3', '1'], ['4', null]])
    expect((await sums()).orders).toBe(2)
  })

  it('falls apart again when fever takes the link back', async () => {
    await hear([old(), next()])
    expect((await sums()).orders).toBe(1)
    await hear([sale('2', { changed_at: '2027-03-10T00:00:00.000Z', sold_at: '2027-03-07T12:00:00.000Z' })])
    // (what the first order was paid for has moved, and the second one stands for itself)
    expect([(await money('2'))!.first, (await money('1'))!.lines]).toEqual([null, 0])
  })

  /** An invented fever. A look for changes answers with only some of an order's tickets, as the real one may. An order asked for by its number comes whole */
  const invented = (whole: any[], some: any[]) => {
    const searches: any[] = []
    const ask: AskFever = async (path, o) => {
      if (o.form) return { status: 200, body: { access_token: 'invented' }, retryAfter: null }
      if (o.json) { searches.push(o.json); return { status: 202, body: { search_id: `s${searches.length - 1}` }, retryAfter: null } }
      const q = searches[Number(/\/s(\d+)\?/.exec(path)![1])], rows = q.order_ids ? whole.filter(x => q.order_ids.includes(x.id)) : q.date_field === 'UPDATED_DATE_UTC' ? some : []
      return { status: 200, body: { data: rows, partition_info: [{ partition_num: 0, rows: rows.length }] }, retryAfter: null }
    }
    return { ask, searches }
  }
  const listen = async (fever: { ask: AskFever }) => {
    let clock = +NOW
    const step = await feverStep(w.db, { ...w.app.config, fever: { username: 'invented', password: 'invented' } }, () => new Date(clock), { pressed: true, first_day: '2027-03-21', ask: fever.ask, wait: async ms => { clock += ms } })
    expect([step.more, step.error]).toEqual([false, null])
  }

  it('of which fever sends one ticket only keeps its fee: the order is asked for once more, in full', async () => {
    await hear(read(FIRST))
    expect((await money('70010001'))!.fee).toBe(1332)
    // only the photo comes back, with the fee of the whole order on it
    const now = { ...FIRST[0], updated_date_utc: '2027-03-20 19:30:00' }, photo = { ...now, order_items: now.order_items.filter((t: any) => t.id === 81000004) }, fever = invented([now], [photo])
    await listen(fever)
    expect(fever.searches.at(-1)).toEqual({ order_ids: [70010001], include_merch_sales: 'FALSE' })
    expect(await money('70010001')).toMatchObject({ taken: 8940, fee: 1332, tickets: 3, lines: 4, differs: false })
    // saved the way it came, the fee would have counted twice
    const org = await company('org_wrong')
    await hear(read(FIRST), org); await hear(read([photo]), org)
    expect((await money('70010001', org))!.fee).toBe(2664)
  })

  it('of which fever sends one ticket only keeps what was paid for it', async () => {
    // two tickets for 25.00 and 22.00, and a fee of 4.00 on the order. The booking is changed: the new order holds both, and nothing more is paid
    const item = (id: number, price: number, over: object = {}) => ({ ...FIRST[0].order_items[1], id, unitary_price: price, discount: 0, surcharge: null, plan_code: null, ...over })
    const order = (id: number, over: object) => ({ ...FIRST[0], id, coupon: null, surcharge: 4, ...over })
    const paid = [{ payment_type: 'purchase', payment_status: 'success', payment_amount: 51, payment_date_utc: '2027-03-01 15:04:07' }]
    const one = order(1, { payment_details: paid, updated_date_utc: '2027-03-01 16:00:00', order_items: [item(11, 25), item(12, 22)] })
    await hear(read([one]))
    expect(await money('1')).toMatchObject({ taken: 4700, fee: 400, differs: false })
    const moved = { status: 'CANCELLED', cancellation_type: 'RESCHEDULE' }, changed = { updated_date_utc: '2027-03-20 12:00:00' }
    const before = { ...one, ...changed, order_items: [item(11, 25, moved), item(12, 22, moved)] }, after = order(2, { ...changed, parent_order_id: 1, created_date_utc: '2027-03-20 12:00:00', payment_details: [], order_items: [item(21, 25), item(22, 22)] })
    await listen(invented([before, after], [{ ...before, order_items: before.order_items.slice(1) }, { ...after, order_items: after.order_items.slice(1) }]))
    expect([await money('1'), await money('2')]).toEqual([{ taken: 4700, fee: 400, back: [], tickets: 2, lines: 2, differs: false, no_amount: false, first: null }, { taken: 0, fee: 0, back: [], tickets: 0, lines: 0, differs: false, no_amount: false, first: '1' }])
  })
})

describe('a file and fever itself', () => {
  /** the same sales as in the sample, the way a file tells them: no numbers for the tickets, one state for all */
  const file = (refs: (ref: string) => string = r => r) => read(FIRST).filter(o => !o.parent_ref).map(o => sale(refs(o.ref), { sold_at: o.sold_at, paid: null, tickets: o.tickets.map((t, i) => line({ ...t, ref: String(i + 1), state: 'valid' })) }))
  /** an invented fever that has the sample's orders */
  const fever = (): AskFever => {
    const searches: any[] = [], at = (o: any) => String(o.created_date_utc ?? '').replace('T', ' ').slice(0, 16)
    return async (path, o) => {
      if (o.form) return { status: 200, body: { access_token: 'invented' }, retryAfter: null }
      if (o.json) { searches.push(o.json); return { status: 202, body: { search_id: `s${searches.length - 1}` }, retryAfter: null } }
      const q = searches[Number(/\/s(\d+)\?/.exec(path)![1])], rows = q.date_field === 'CREATED_DATE_UTC' ? FIRST.filter(x => x.plan && at(x) >= q.date_from && at(x) <= q.date_to) : []
      return { status: 200, body: { data: rows, partition_info: [{ partition_num: 0, rows: rows.length }] }, retryAfter: null }
    }
  }
  /** one step at a time: each has time for one week only */
  const stepper = () => {
    let clock = +NOW
    const ask = fever()
    return (first_day?: string) => feverStep(w.db, { ...w.app.config, fever: { username: 'invented', password: 'invented' } }, () => new Date(clock), {
      first_day, ms: 2000, ask: async (path, o) => { clock += o.form ? 0 : 1400; return ask(path, o) }, wait: async ms => { clock += ms },
    })
  }

  it('count once when fever sends what a file brought, and again when the file is loaded after that', async () => {
    await load(file())
    expect(await sums()).toMatchObject({ orders: 6 })
    expect(said(await hear(read(FIRST)))).toEqual([1, 7, 0, 0])
    const org = await company('org_feed')
    await hear(read(FIRST), org)
    // nothing of the file is left in them: not its places as ticket numbers, not its states
    expect((await tables()).tickets).toEqual((await tables(org)).tickets)
    expect(await sums()).toEqual(await sums(org))
    const before = await tables()
    expect(said((await w.api('POST', `${PATH}/file/check`, { orders: file() })).data)).toEqual([0, 0, 0, 7])
    expect(said(await load(file(), { filename: 'again.csv' }))).toEqual([0, 0, 0, 7])
    expect(await tables()).toEqual(before)
  })

  it('count once when the file writes the numbers in another way: after each week fever has sent, the file\'s orders of that week go', async () => {
    const theirs = { ref: 'n:northlight', name: 'Northlight', city: null, timezone: null }, shows = [{ ref: theirs.ref, name: theirs.name, run_id: w.runId }]
    const orders = file(r => `FV-${r}`).map(o => ({ ...o, show: theirs }))
    await load(orders, { shows })
    // fever's own event has to be the same exhibition of ours, or nobody could know that the two are one
    await hear([sale('70009999', { sold_at: '2027-02-01T00:00:00.000Z' })]); await match({ run_id: w.runId })
    const days = async () => (await w.db.query<{ via: string; days: string }>(sql`select via, string_agg(to_char(sold_at at time zone 'utc', 'MM-DD'), ' ' order by sold_at) as days from fever_orders group by via order by via`)).map(x => `${x.via}: ${x.days}`)
    expect(await days()).toEqual(['feed: 02-01', 'file: 03-01 03-02 03-03 03-08 03-09 03-11 03-13'])
    const step = stepper(), seen = new Map<string, string>()
    for (let more = (await step('2027-02-22')).more, i = 0; more && i < 60; i++) {
      const to = (await w.db.one<{ loaded_to: string }>(sql`select loaded_to from fever_feed`))!.loaded_to, now = await days()
      seen.set(to, now.find(x => x.startsWith('file')) ?? 'file:')
      more = (await step()).more
    }
    // week after week: what is left of the file is what fever has not sent yet
    expect([...seen]).toEqual([
      ['2027-03-01', 'file: 03-01 03-02 03-03 03-08 03-09 03-11 03-13'], ['2027-03-08', 'file: 03-08 03-09 03-11 03-13'], ['2027-03-15', 'file:'], ['2027-03-21', 'file:'],
    ])
    expect(await days()).toEqual(['feed: 02-01 03-01 03-02 03-03 03-08 03-09 03-10 03-11 03-13'])
    // a file that comes after that has nothing to add for these days up to fever's last answer, and does for a day before them
    const late = await load([...orders, sale('FV-1', { show: theirs, sold_at: '2027-02-20T12:00:00.000Z' }), sale('FV-2', { show: theirs, sold_at: '2027-03-21T08:59:00.000Z' })], { filename: 'c.csv', shows })
    expect(said(late)).toEqual([1, 0, 0, 8])
    // somebody chooses an earlier day to begin with: until fever has sent those weeks, the file is all there is
    expect((await step('2027-02-01')).words).toContain('done up to 7 february 2027')
    expect(said(await load([sale('FV-3', { show: theirs, sold_at: '2027-02-03T12:00:00.000Z' }), sale('FV-4', { show: theirs, sold_at: '2027-02-18T12:00:00.000Z' })], { filename: 'd.csv', shows }))).toEqual([1, 0, 0, 1])
  })

  it('count once when staff say only later that the two events are the same exhibition', async () => {
    const theirs = { ref: 'n:northlight', name: 'Northlight', city: null, timezone: null }
    await load(file(r => `FV-${r}`).map(o => ({ ...o, show: theirs })), { shows: [{ ref: theirs.ref, name: theirs.name, run_id: w.runId }] })
    const step = stepper()
    for (let more = (await step('2027-02-22')).more, i = 0; more && i < 60; i++) more = (await step()).more
    // both are in the tables, but fever's event is no exhibition of ours yet, so it stands in no report
    expect((await w.db.query(sql`select s.run_id is not null as ours, count(*)::int as n from fever_orders o join fever_shows s on s.id = o.show_id group by 1 order by 1`))).toEqual([{ ours: false, n: 8 }, { ours: true, n: 7 }])
    expect((await match({ run_id: w.runId })).status).toBe(200)
    expect((await w.db.query(sql`select o.via, count(*)::int as n from fever_orders o group by 1`))).toEqual([{ via: 'feed', n: 8 }])
    expect((await sums()).orders).toBe(6)
  })
})

describe('which exhibition an event is', () => {
  it('is said by staff, never guessed from its name', async () => {
    await hear([sale('1', { show: { ref: '5', name: 'Test Show', city: 'Testville', timezone: 'America/New_York' } })])
    expect((await page()).shows).toEqual([{ id: await showId('5'), ref: '5', name: 'Test Show', city: 'Testville', currency: 'USD', run_id: null, run: null, ignored: false, is_example: false, orders: 1, tickets: 1 }])
    const r = await match({ run_id: w.runId }, '5')
    expect([r.status, r.data.shows[0].run, r.data.shows[0].run_id]).toEqual([200, 'Test, Testville', w.runId])
    expect((await match({ ignored: true }, '5')).data.shows[0]).toMatchObject({ run_id: null, run: null, ignored: true })
    expect((await match({ run_id: null }, '5')).data.shows[0]).toMatchObject({ run_id: null, ignored: false })
    const log = await w.db.query<{ detail: unknown }>(sql`select detail from audit_log where action = 'fever_show.matched' order by at`)
    expect(log.map(x => x.detail)).toEqual([{ event: 'Test Show', run: 'Test, Testville' }, { event: 'Test Show', run: 'not one of ours' }, { event: 'Test Show', run: 'no exhibition' }])
    expect([(await match({ run_id: 'run_not_there' }, '5')).status, (await w.api('POST', `${PATH}/shows/fvs_not_there`, { run_id: w.runId })).status]).toEqual([404, 404])
  })

  it('has to have the same currency', async () => {
    await hear([sale('1', { currency: 'EUR' }), sale('2', { currency: 'EUR' }), sale('3')])
    const r = await match({ run_id: w.runId })
    expect([r.status, r.data.error]).toEqual([409, { code: 'other_currency', message: 'fever sells this in euros, and that exhibition is priced in US dollars' }])
    expect((await page()).shows[0]).toMatchObject({ run_id: null, currency: 'EUR' })
    // the same in a file, before its first order is in
    const file = await send([sale('9', { currency: 'EUR', show: { ref: '6', name: 'Other', city: null, timezone: null } })], { shows: [{ ref: '6', name: 'Other', run_id: w.runId }] })
    expect([file.status, file.data.error.code, (await tables()).orders.length, (await page()).files.length, (await page()).shows.length]).toEqual([409, 'other_currency', 3, 0, 1])
    // and in a file with new prices for an event that has been ours for a while
    await load([sale('10')])
    const later = await send([sale('11', { currency: 'EUR' })])
    expect([later.status, later.data.error.code, (await tables()).orders.map(o => o.ref)]).toEqual([409, 'other_currency', ['1', '10', '2', '3']])
  })

  it('keeps the visitors of the odd order in another currency, not its money, and says so', async () => {
    await hear([sale('1'), sale('2')]); await match({ run_id: w.runId })
    const s = await hear([sale('3', { currency: 'EUR', paid_back: [{ at: '2027-03-06T00:00:00.000Z', amount: 100 }] })])
    expect([s.fresh, s.odd]).toEqual([1, [{ ref: '3', reason: 'it was paid in another currency than the exhibition has: its tickets count, its money does not' }]])
    expect(await money('3')).toEqual({ taken: 0, fee: null, back: [], tickets: 1, lines: 1, differs: false, no_amount: true, first: null })
    expect((await sums()).taken).toBe(6400)
    // before the event was matched it was one of three in its own currency. Matching sorts that out too, and taking the match back undoes it
    await match({ run_id: null })
    expect((await money('3'))!.taken).toBe(3200)
    await match({ run_id: w.runId })
    expect((await money('3'))!.taken).toBe(0)
  })

  it('counts the people a ticket lets in once somebody says how many', async () => {
    await hear([sale('1', { tickets: [line({ name: 'Family Pack', qty: 2 }), line({ ref: '2' })] }), sale('2', { tickets: [line({ name: 'Family Pack' }), line({ ref: '2', name: 'Family Pack', state: 'cancelled' })] })])
    expect((await page()).people).toEqual([])   // nobody is asked about an event that is none of ours yet
    await match({ run_id: w.runId })
    const id = await showId(), pack = { show_id: id, show: 'Northlight', ticket: 'Family Pack', sold: 3, people: null }
    expect((await page()).people).toEqual([pack])
    expect((await match({ people: { ticket: 'Family Pack', people: 4 } })).data.people).toEqual([{ ...pack, people: 4 }])
    // an answer can be given for any ticket, and changed. One for a ticket nobody has sold is a mistake
    expect((await match({ people: { ticket: 'Adult Ticket', people: 1 } })).data.people.map((p: any) => [p.ticket, p.people])).toEqual([['Family Pack', 4], ['Adult Ticket', 1]])
    expect([(await match({ people: { ticket: 'Pair', people: 2 } })).status, (await match({ people: { ticket: 'Family Pack', people: 0 } })).status]).toEqual([404, 400])
    expect((await w.db.query(sql`select detail from audit_log where action = 'fever_ticket.counted' order by at`)).length).toBe(2)
  })

  it('belongs to one company', async () => {
    const org = await company('org_other')
    await hear(read(FIRST), org)
    const theirs = await showId('880001', org)
    expect(await page()).toMatchObject({ has_any: false, newest: null, shows: [], files: [], people: [], no_places: [], differs: 0 })
    await hear([sale('70010003')])
    expect((await money('70010003'))!.lines).toBe(1)
    expect([(await w.api('POST', `${PATH}/shows/${theirs}`, { run_id: w.runId })).status, (await money('70010003', org))!.taken]).toEqual([404, 5400])
    await w.db.run(sql`insert into fever_files (id, org_id, filename) values ('fvf_theirs', ${org}, 'theirs.csv')`)
    expect((await w.api('POST', `${PATH}/files/fvf_theirs/take-back`, {})).status).toBe(404)
    expect((await send([sale('1')], { file_id: 'fvf_theirs' })).status).toBe(409)
  })
})

describe('a file', () => {
  it('is checked first, which saves nothing', async () => {
    const check = await w.api('POST', `${PATH}/file/check`, { orders: [sale('1'), sale('2')] })
    expect([check.status, check.data]).toEqual([200, { orders: 2, fresh: 2, changed: 0, same: 0, from_feed: 0, fewer: 0, other: 0, again: 0, again_in: null }])
    expect([(await tables()).orders, (await page()).shows, (await page()).has_any]).toEqual([[], [], false])
  })

  it('counts as new once: loaded a second time it changes nothing, and a newer one only what is new in it', async () => {
    await load([sale('1'), sale('2')])
    const before = await tables()
    expect(said((await w.api('POST', `${PATH}/file/check`, { orders: [sale('1'), sale('2')] })).data)).toEqual([0, 0, 2, 0])
    expect(said(await load([sale('1'), sale('2')]))).toEqual([0, 0, 2, 0])
    expect(await tables()).toEqual(before)
    // the newer file is cut to other days: order 1 is not in it, and stays. Order 2 has lost a ticket, order 3 is new
    expect(said(await load([sale('2', { tickets: [line({ state: 'cancelled' })] }), sale('3')], { filename: 'newer.csv' }))).toEqual([1, 1, 0, 0])
    expect((await tables()).tickets.map(t => [t.order, t.state])).toEqual([['1', 'valid'], ['2', 'cancelled'], ['3', 'valid']])
    // an order that comes with fewer tickets than before has fewer
    await load([sale('4', { tickets: [line(), line({ ref: '2' })] })]); await load([sale('4')])
    expect((await money('4'))!.tickets).toBe(1)
  })

  it('with only some tickets of an order leaves the others there, as long as every ticket has a code', async () => {
    const plain = { price: null, fee: null }, coded = (code: string, over: Partial<FeverTicketIn> = {}): FeverTicketIn => line({ door_code: code, ...over }), look = async (o: FeverOrderIn) => (await w.api('POST', `${PATH}/file/check`, { orders: [o] })).data as FeverFileCheck
    const states = async (ref: string) => (await tables()).tickets.filter(t => t.order === ref).map(t => [t.ref, t.state])
    // only what was paid for all three is known, or, in the shorter list, for this one
    await load([sale('1', { paid: 9000, tickets: [coded('AAAA1'), coded('AAAA2'), coded('AAAA3')].map(t => ({ ...t, ...plain })) })])
    const gone = sale('1', { paid: 3000, paid_back: [{ at: '2027-03-09T12:00:00.000Z', amount: 3000 }], tickets: [coded('AAAA2', { ...plain, state: 'cancelled' })] })
    expect(await look(gone)).toMatchObject({ changed: 1, fewer: 0 })
    await load([gone])
    expect([await states('1'), await money('1')]).toMatchObject([[['1', 'valid'], ['2', 'cancelled'], ['3', 'valid']], { taken: 9000, back: [{ day: '2027-03-09', amount: 3000 }], tickets: 3, differs: false }])
    expect(await look(gone)).toMatchObject({ changed: 0, same: 1, fewer: 0 })
    // the next page has two more tickets with their prices, and what was paid for those two: nobody can say what was paid in all, and the prices do
    await load([sale('2', { tickets: [coded('BBBB1')] })]); await load([sale('2', { paid: 7382, tickets: [coded('BBBB2'), coded('BBBB3')] })])
    expect(await money('2')).toMatchObject({ taken: 9600, fee: 1473, tickets: 3, differs: false })
    // fever's fee in a row of its own has no code, and stays with the order
    const fee = line({ name: 'Booking fee', kind: 'fee', price: 0, fee: 700, visit_date: null, visit_time: null })
    await load([sale('3', { paid: 7100, tickets: [coded('CCCC1', { fee: null }), coded('CCCC2', { fee: null }), fee] })]); await load([sale('3', { paid: 3200, paid_back: [{ at: null, amount: 3200 }], tickets: [coded('CCCC1', { fee: null, state: 'cancelled' })] })])
    expect(await money('3')).toMatchObject({ taken: 6400, fee: 700, back: [{ day: '2027-03-21', amount: 3200 }], tickets: 2, differs: false })
    // one code for three visitors, and a list that has one of them: it does not say what became of the others
    await load([sale('4', { tickets: [coded('DDDD1', { qty: 3 })] })])
    expect(await look(sale('4', { tickets: [coded('DDDD1', { state: 'cancelled' })] }))).toMatchObject({ changed: 1, fewer: 1 })
    // and so it is without a price, when what was paid is another amount on each page
    await load([sale('5', { paid: 6000, tickets: [coded('EEEE1', plain), coded('EEEE2', plain)] })])
    expect(await look(sale('5', { paid: 3000, tickets: [coded('EEEE3', plain)] }))).toMatchObject({ changed: 1, fewer: 1 })
  })

  it('that brings a number for another sale says so, and takes a sale read with another clock for the same', async () => {
    const child = [line({ name: 'Child Ticket' })]
    await load(['1', '2', '3', '4'].map(ref => sale(ref)))
    const check = (await w.api('POST', `${PATH}/file/check`, { orders: [
      sale('1', { sold_at: '2027-03-05T22:00:00.000Z' }), sale('2', { sold_at: '2027-03-06T12:00:00.000Z', tickets: child }), sale('3', { sold_at: '2027-03-08T12:00:00.000Z' }), sale('4', { tickets: child }),
    ] })).data
    expect(check).toMatchObject({ fresh: 0, changed: 4, other: 2, fewer: 0 })
  })

  it('comes in parts, is written down once, and is remembered for the next one', async () => {
    const all = Array.from({ length: 1100 }, (_, i) => sale(String(5000 + i))), said_ = { columns: { ref: 'Order', sold_at: 'Date' }, words: { void: 'back' as const }, zone: 'utc' as const, dates: 'dmy' as const, price_is: 'row' as const, rows: 1103 }
    const a = await load(all.slice(0, 500), { ...said_, last: false, left_out: [{ row: 18, reason: 'there is no order number' }] })
    expect((await page()).files[0]).toMatchObject({ fresh: 500, left_out: 1, problems: [{ row: 0, reason: 'the last part of this file never came. load it once more, then it is complete' }, { row: 18, reason: 'there is no order number' }] })
    await load(all.slice(500, 1000), { ...said_, last: false, file_id: a.file_id })
    await load(all.slice(1000), { ...said_, file_id: a.file_id, left_out: [{ row: 77, reason: '“31/02/2027” is not a day' }] })
    const p = await page()
    expect(p.files).toEqual([{ id: a.file_id, filename: 'orders-march.csv', by: 'Owner', at: '2027-03-21T09:00:00.000Z', fresh: 1100, changed: 0, left_out: 2, can_take_back: true, is_example: false, problems: [{ row: 18, reason: 'there is no order number' }, { row: 77, reason: '“31/02/2027” is not a day' }] }])
    expect([p.has_any, p.newest, p.got, p.shows[0].orders]).toEqual([true, '2027-03-05T12:00:00.000Z', '2027-03-21T09:00:00.000Z', 1100])
    expect(p.file_settings).toEqual({ columns: said_.columns, words: said_.words, zone: 'utc', dates: 'dmy', price_is: 'row' })
    expect(await w.db.query(sql`select entity, entity_id, detail from audit_log where action = 'fever_file.loaded'`)).toEqual([{ entity: 'fever', entity_id: a.file_id, detail: { filename: 'orders-march.csv', fresh: 1100, changed: 0, left_out: 2 } }])
    expect((await send([sale('1')], { file_id: a.file_id })).data.error.code).toBe('file_closed')
  })

  it('keeps five hundred reasons at most, and counts them all', async () => {
    const left_out = (from: number) => Array.from({ length: 300 }, (_, i) => ({ row: from + i, reason: 'there is no order number' }))
    const { file_id } = await load([sale('1')], { rows: 601, last: false, left_out: left_out(1) })
    await load([], { rows: 601, file_id, left_out: left_out(301) })
    const [file] = (await page()).files
    expect([file.left_out, file.problems.length, file.problems.at(-1)!.row]).toEqual([600, 500, 500])
  })

  it('that broke off is gone on with when it is loaded again', async () => {
    const all = [sale('1'), sale('2'), sale('3')], first = await load(all.slice(0, 2), { rows: 3, last: false })
    // (the tab was closed here)
    const again = await load(all, { rows: 3 })
    expect([again.file_id, said(again), (await page()).files.map(f => [f.fresh, f.problems.length])]).toEqual([first.file_id, [1, 0, 2, 0], [[3, 0]]])
  })

  it('can be taken back while it is the newest: what it brought goes, what it changed stays', async () => {
    const a = await load([sale('1'), sale('2')], { filename: 'a.csv' })
    w.setNow('2027-03-21T10:00:00Z')
    const b = await load([sale('2', { tickets: [line({ state: 'cancelled' })] }), sale('3'), sale('4', { parent_ref: null })], { filename: 'b.csv' })
    expect((await page()).files.map(f => [f.filename, f.can_take_back])).toEqual([['b.csv', true], ['a.csv', false]])
    const early = await w.api('POST', `${PATH}/files/${a.file_id}/take-back`, {})
    expect([early.status, early.data.error]).toEqual([409, { code: 'not_newest', message: 'only the newest file can be taken back' }])
    // fever has sent one of its orders itself in the meantime: that one is fever's now
    await hear([sale('4')])
    expect((await w.api('POST', `${PATH}/files/${b.file_id}/take-back`, {})).data).toEqual({ removed: 1 })
    expect((await tables()).tickets.map(t => [t.order, t.state])).toEqual([['1', 'valid'], ['2', 'cancelled'], ['4', 'valid']])
    expect(await w.db.query(sql`select detail from audit_log where action = 'fever_file.taken_back'`)).toEqual([{ detail: { filename: 'b.csv', removed: 1 } }])
    expect((await w.api('POST', `${PATH}/files/${a.file_id}/take-back`, {})).data).toEqual({ removed: 2 })
    expect((await tables()).orders.map(o => o.ref)).toEqual(['4'])
    expect((await w.api('POST', `${PATH}/files/${a.file_id}/take-back`, {})).status).toBe(404)
  })

  it('takes an event along when it goes, unless somebody has said which exhibition it is', async () => {
    const { file_id } = await load([sale('1'), sale('2', { show: { ref: '99', name: 'Harbour Lights', city: null, timezone: null } })]), events = async () => (await w.db.query<{ ref: string }>(sql`select ref from fever_shows order by ref`)).map(x => x.ref)
    expect(await events()).toEqual(['880001', '99'])
    await w.api('POST', `${PATH}/files/${file_id}/take-back`, {})
    expect(await events()).toEqual(['880001'])
  })

  it('is cleaned once more, whatever a browser sends', async () => {
    const r = await load([
      sale('9', { show: { ref: '880002', name: 'Evening of anna@example.com', city: null, timezone: null } }), sale('anna@example.com'), sale('2', { show: { ref: '880001', name: 'Northlight for anna@example.com', city: null, timezone: null } }), sale('3', { currency: 'dollars' }), sale('4', { paid: -5 }), sale('5', { sold_at: 'yesterday' }), sale('6', { sold_at: '2031-01-01T00:00:00.000Z' }),
      sale('7', { content: 'anna@example.com', campaign: 'March Letter', channel: 'fever-marketplace', own_shop: false, tickets: [line({ name: 'Ticket of anna@example.com', visit_date: '2027-02-31', state: 'used' })] }), sale('8', { tickets: [line({ qty: 1.5 })] }),
    ], { rows: 10, filename: 'for-anna@example.com.csv', columns: { ref: 'anna@example.com', sold_at: 'Date' }, left_out: [{ row: 10, reason: '“anna@example.com” is not a day' }, { row: 11, reason: 'what stands there\n is not a day' }] })
    expect([r.orders, r.fresh, (await page()).files[0].left_out, (await page()).shows.map(s => s.name).sort()]).toEqual([3, 3, 8, ['Northlight', 'an event without a name']])
    expect((await page()).files[0]).toMatchObject({ filename: 'a file', problems: [
      { row: 10, reason: 'it cannot be read' }, { row: 11, reason: 'what stands there is not a day' },
      { row: 0, reason: 'order without a number: its number cannot be read' }, { row: 0, reason: 'order 3: its currency is none we know' }, { row: 0, reason: 'order 4: one of its amounts cannot be read' },
      { row: 0, reason: 'order 5: the day it was sold cannot be read' }, { row: 0, reason: 'order 6: its day of sale has not come yet' }, { row: 0, reason: 'order 8: how many tickets it has cannot be read' },
    ] })
    const { orders, tickets } = await tables()
    expect(orders.map(o => [o.ref, o.campaign, o.content, o.own_shop])).toEqual([['2', null, null, false], ['7', 'march letter', null, true], ['9', null, null, false]])
    expect(tickets.map(t => [t.name, t.visit_date, t.visit_time])).toEqual([['Adult Ticket', '2027-03-25', '14:00'], ['ticket', null, null], ['Adult Ticket', '2027-03-25', '14:00']])
    expect((await page()).file_settings!.columns).toEqual({ sold_at: 'Date' })
    expect(JSON.stringify([orders, tickets, await page(), await w.db.query(sql`select * from audit_log`)])).not.toContain('anna@')
  })

  it('that is no file of ours is refused as a whole', async () => {
    const status = async (body: unknown) => (await w.api('POST', `${PATH}/file`, body)).status, good = part([sale('1')])
    expect(await status({ ...good, orders: Array.from({ length: 501 }, (_, i) => sale(String(i))) })).toBe(400)
    expect([await status({ ...good, orders: [{ ...sale('1'), tickets: [{ ...line(), kind: 'person' }] }] }), await status({ ...good, rows: 20_001 }), await status({}), await status({ ...good, columns: Object.fromEntries(Array.from({ length: 61 }, (_, i) => [`c${i}`, 'x'])) })]).toEqual([400, 400, 400, 400])
    expect((await w.api('POST', `${PATH}/file`, { ...good, shows: [{ ref: '1', name: 'x', run_id: 'run_not_there' }] })).status).toBe(404)
    expect([(await tables()).orders, (await page()).files]).toEqual([[], []])
  })
})

describe('the fever page', () => {
  it('is empty at first, and says whether fever can be asked', async () => {
    expect(await page()).toEqual({
      has_any: false, feed: false, newest: null, newest_day: null, got: null, feed_state: null, file_settings: null, shows: [], people: [], no_places: [], files: [], differs: 0,
      runs: [{ id: w.runId, name: 'Test Show', city: 'Testville', currency: 'USD', timezone: 'UTC', ended: false }],
    })
    const no = await w.api('POST', `${PATH}/latest`, { pressed: true })
    expect([no.status, no.data.error]).toEqual([409, { code: 'no_feed', message: 'fever\'s name and password are not set on the server' }])
    w.app.config.fever = { username: 'invented', password: 'invented' }
    expect(await page()).toMatchObject({ feed: true, feed_state: { loaded_to: null, first_day: null, step: null, busy: false, error: null, without: [], ok_at: null } })
    // which day to begin with: one that has been, within reason
    for (const first_day of ['2027-03-23', '2010-01-01', '2027-02-30']) expect([(await w.api('POST', `${PATH}/latest`, { first_day })).status, first_day]).toEqual([400, first_day])
  })

  it('warns while nobody keeps places for fever, as long as somebody can still come', async () => {
    await hear([sale('1')])
    expect((await page()).no_places).toEqual([])
    await match({ run_id: w.runId })
    expect((await page()).no_places).toEqual([{ run_id: w.runId, run: 'Test, Testville' }])
    w.setNow('2027-03-26T09:00:00Z')
    expect((await page()).no_places).toEqual([])
    await hear([sale('2', { tickets: [line({ visit_date: null, visit_time: null })] })])
    expect((await page()).no_places).toHaveLength(1)
    await w.db.run(sql`update runs set kept_slot = 10`)
    expect((await page()).no_places).toEqual([])
  })

  it('counts the orders that do not add up', async () => {
    await hear([sale('1'), sale('2', { paid: 1000 })])
    expect([(await page()).differs, (await money('2'))!.taken]).toEqual([1, 3200])
  })

  it('shows invented sales in practice mode only, and none of them in a sum once there is a real one', async () => {
    w.app.config.practice = true
    await w.db.run(sql`insert into fever_shows (id, org_id, ref, name, run_id, is_example) values ('fvs_example', ${w.orgId}, '880001', 'Invented event', ${w.runId}, true)`)
    await w.db.run(sql`insert into fever_files (id, org_id, filename, is_example, finished_at) values ('fvf_example', ${w.orgId}, 'example.csv', true, now())`)
    for (const ref of ['1', '2']) await w.db.run(sql`insert into fever_orders (id, org_id, show_id, via, file_id, ref, sold_at, currency, taken, fee, tickets, lines, differs, is_example) values (${`fvo_${ref}`}, ${w.orgId}, 'fvs_example', 'file', 'fvf_example', ${ref}, '2027-03-20T00:00:00Z', 'USD', 100, 0, 1, 1, true, true)`)
    expect(await page()).toMatchObject({ has_any: true, newest: '2027-03-20T00:00:00.000Z', differs: 2, files: [{ id: 'fvf_example', can_take_back: false, is_example: true }], shows: [{ name: 'Invented event', is_example: true }] })
    // a real sale with the number of an invented one takes its place, and the event is a real one from now on
    expect(said(await load([sale('1')]))).toEqual([1, 0, 0, 0])
    expect(await page()).toMatchObject({ newest: '2027-03-05T12:00:00.000Z', differs: 0, files: [{ is_example: false, can_take_back: true }, { is_example: true, can_take_back: false }], shows: [{ is_example: false }] })
    expect(await w.db.query(sql`select ref, is_example from fever_orders order by ref`)).toEqual([{ ref: '1', is_example: false }, { ref: '2', is_example: true }])
    // the same for an invented event that a file holds without anybody having said which exhibition it is
    await w.db.run(sql`insert into fever_shows (id, org_id, ref, name, is_example) values ('fvs_second', ${w.orgId}, '99', 'Second invented event', true)`)
    await load([sale('3', { show: { ref: '99', name: 'Harbour Lights', city: null, timezone: null } })], { shows: [], filename: 'b.csv' })
    expect(await w.db.query(sql`select ref, is_example from fever_shows order by ref`)).toEqual([{ ref: '880001', is_example: false }, { ref: '99', is_example: false }])
    w.app.config.practice = false
    expect((await page()).files.map(f => f.filename)).toEqual(['b.csv', 'orders-march.csv'])
  })

  it('says when an exhibition is over, in a second city too', async () => {
    const id = await seedOne(w.db, w.orgId, { ...FIXTURE, slug: 'old-show', name: 'Old Show', short: 'Old', run: { ...FIXTURE.run, starts_in_days: -200, length_days: 20 } }, 1, NOW)
    expect((await page()).runs.find(r => r.id === id)).toMatchObject({ name: 'Old Show', ended: true })
  })
})
