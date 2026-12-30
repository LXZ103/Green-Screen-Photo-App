// Asking fever itself. No test talks to fever: an invented one answers the way fever's notes say, checks every request it gets, and has a clock of its own, so that waiting
// takes no time. Its orders, its people and its name and password are invented.
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FeverPage, FeverStep } from '../shared/api-marketing'
import { sql } from '../server/db/index'
import { feedRow } from '../server/domain/fever'
import { feedStands, feverStep, latestFever, type AskFever, type FeverAnswer, type StepOptions } from '../server/domain/fever-feed'
import { feverMoment } from '../server/domain/fever-read'
import { makeWorld, type World } from './helpers'

const FEED = JSON.parse(readFileSync(new URL('./fixtures/fever-feed.json', import.meta.url), 'utf8'))
const FIRST: any[] = FEED.page_0.data.filter((o: any) => o.plan), SIGN = { username: 'invented-user', password: 'invented-password' }
/** the orders of the second answer, whole */
const LATER: any[] = FEED.later_page_0.data.map((o: any) => (o.id === 70010001 ? { ...FIRST[0], updated_date_utc: o.updated_date_utc } : o))
const START = Date.parse('2027-03-20T19:00:00Z'), SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR

let w: World, clock: number, waits: number[], fever: Invented
beforeEach(async () => { w = await makeWorld(); clock = START; waits = []; fever = invented(FIRST) })
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

/** an order like those of the sample, with one ticket for 32.00 */
const order = (id: number, created: string, over: object = {}): any => ({ ...FIRST[7], id, created_date_utc: created, updated_date_utc: created, coupon: null, surcharge: 0, payment_details: [], order_items: [{ ...FIRST[7].order_items[1], id: id * 10, status: 'ACTIVE', surcharge: 0, plan_code: null }], ...over })

/** An invented fever: it holds orders, searches them the way fever does, and writes down every request in a few words */
interface Invented {
  orders: any[]; log: string[]; times: number[]; tokens: number
  /** orders on a page · how often it says "still working on it" · how long a request takes · the most orders one answer may hold · whether we may see its desk */
  size: number; work: number; took: number; most: number; desk: boolean
  /** answers that come instead of its own, each once, for the first request that fits */
  wrong: [RegExp, Partial<FeverAnswer>][]
  /** what a test looks at while fever answers */
  during: (line: string) => Promise<void>
  ask: AskFever
}
function invented(orders: any[]): Invented {
  const searches: { rows: any[]; work: number }[] = []
  let inside = 0
  const f: Invented = {
    orders, log: [], times: [], size: 5, work: 1, took: 200, most: 5000, desk: true, tokens: 0, wrong: [], during: async () => {},
    ask: async (path, o) => {
      if (++inside > 1) throw new Error('two requests at the same time')
      try {
        const q = o.json as any
        const line = o.form ? 'sign in' : q ? (q.order_ids ? `orders ${q.order_ids.length > 5 ? q.order_ids.length : q.order_ids.join()}` : `${q.date_field.startsWith('C') ? 'made' : 'changed'} ${q.date_from} > ${q.date_to}${q.plan_ids ? ` of ${q.plan_ids}` : ''}`) : path.split('/').at(-1)!.replace('?page=', ' page ').replace('&included_fields=onsite', '')
        f.log.push(line); f.times.push(o.ms ?? NaN)
        clock += f.took
        await w.db.query(sql`select 1`)   // inside a transaction of ours this would wait for ever
        await f.during(line)
        const i = f.wrong.findIndex(([on]) => on.test(line))
        return { status: 200, body: null, retryAfter: null, ...(i < 0 ? answer(path, o) : f.wrong.splice(i, 1)[0][1]) }
      } finally { inside-- }
    },
  }
  const refuse = (status: number, detail: string) => ({ status, body: { detail } })
  function answer(path: string, o: Parameters<AskFever>[1]): Partial<FeverAnswer> {
    if (path === '/auth/token') {
      if (o.json || o.token || Object.keys(o.form!).join() !== 'username,password') return refuse(422, 'not a sign-in')
      return o.form!.username === SIGN.username && o.form!.password === SIGN.password ? { body: { access_token: `secret-token-${++f.tokens}`, token_type: 'bearer' } } : refuse(400, 'Incorrect username or password')
    }
    if (o.token !== `secret-token-${f.tokens}`) return refuse(401, 'Unauthorized')
    if (path === '/reports/order-items/search') {
      const { order_ids, plan_ids, date_field, date_from, date_to, include_merch_sales, ...strange } = o.json as any, moment = (s: string) => (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s) ? Date.parse(`${s.replace(' ', 'T')}Z`) : NaN)
      const numbers = (l: unknown) => l === undefined || (Array.isArray(l) && l.length > 0 && l.length <= 1000 && l.every(Number.isSafeInteger))
      const from = moment(date_from ?? ''), to = moment(date_to ?? ''), dated = from <= to && ['CREATED_DATE_UTC', 'UPDATED_DATE_UTC'].includes(date_field)
      if (Object.keys(strange).length || include_merch_sales !== 'FALSE' || !numbers(order_ids) || !numbers(plan_ids) || (order_ids ? date_field || date_from || date_to || plan_ids : !dated)) return refuse(422, 'Extra inputs are not permitted')
      const key = date_field === 'CREATED_DATE_UTC' ? 'created_date_utc' : 'updated_date_utc', within = (x: any) => { const at = +(feverMoment(x[key]) ?? NaN); return at >= from && at <= to && (!plan_ids || plan_ids.includes(x.plan.id)) }
      // a search by change may catch only part of an order
      searches.push({ work: f.work, rows: order_ids ? f.orders.filter(x => order_ids.includes(x.id)) : f.orders.filter(within).map(x => (key === 'updated_date_utc' ? { ...x, order_items: x.order_items.slice(0, 1) } : x)) })
      return { status: 202, body: { search_id: `search-${searches.length}` } }
    }
    const [, id, page, desk] = /^\/reports\/order-items\/search\/search-(\d+)\?page=(\d+)(&included_fields=onsite)?$/.exec(path) ?? [], s = searches[Number(id) - 1]
    if (!s) return refuse(404, 'no such search')
    if (desk && !f.desk) return refuse(403, 'You are not allowed to see the field: onsite')
    if (s.work-- > 0) return { status: 202, body: { status: 'processing' } }
    if (s.rows.length > f.most) return refuse(400, 'The response is too large')
    const pages = Math.max(1, Math.ceil(s.rows.length / f.size)), rows = (n: number) => s.rows.slice(n * f.size, (n + 1) * f.size)
    return { body: { data: rows(Number(page)), partition_info: page === '0' ? Array.from({ length: pages }, (_, n) => ({ partition_num: n, endpoint: `/x?page=${n}`, size: 100, rows: rows(n).length })) : null } }
  }
  return f
}

const config = () => ({ ...w.app.config, fever: SIGN })
const step = (o: StepOptions = {}): Promise<FeverStep> => feverStep(w.db, config(), () => new Date(clock), { ask: fever.ask, wait: async ms => { waits.push(ms); clock += ms }, ...o })
/** step after step, the way the page asks: five seconds between two, until there is no more */
async function all(o: StepOptions = {}, most = 60): Promise<FeverStep[]> {
  const said: FeverStep[] = []
  while (said.length < most) { said.push(await step(said.length ? { ms: o.ms } : o)); if (!said.at(-1)!.more) return said; clock += 5 * SECOND }
  throw new Error(`it never ends: ${said.map(s => s.words).slice(-3).join(' | ')}`)
}
const state = async () => (await feedRow(w.db, w.orgId))!
/** the fever page, as the server answers it */
const page = async (): Promise<FeverPage> => { w.app.config.fever = SIGN; w.setNow(new Date(clock).toISOString()); await w.signIn(); return (await w.api('GET', '/api/admin/marketing/fever')).data }
const refs = async () => (await w.db.query<{ ref: string }>(sql`select ref from fever_orders where org_id = ${w.orgId} order by ref`)).map(o => o.ref)
/** what was asked, without the pages and without what is asked again because fever is still working */
const asked = () => fever.log.filter(l => !l.startsWith('search-'))
const sums = () => w.db.one(sql`select sum(taken)::int as taken, sum(fee)::int as fee, (count(*) filter (where first_id is null and lines > 0))::int as orders from fever_orders`)
const FIRST_DAY = { first_day: '2027-03-01' }

describe('asking fever', () => {
  it('begins with the past, week by week, and then asks for what has changed', async () => {
    const s = await step(FIRST_DAY)
    expect(s).toEqual({ more: false, words: 'done: 8 new orders, 0 changed.', fresh: 8, changed: 0, error: null })
    // two weeks share a minute, because nobody says whether the first and the last one count
    expect(asked()).toEqual(['sign in', 'made 2027-03-01 00:00 > 2027-03-08 00:00', 'made 2027-03-07 23:59 > 2027-03-15 00:00', 'made 2027-03-14 23:59 > 2027-03-20 00:00', 'changed 2027-03-19 19:00 > 2027-03-20 19:00'])
    // each search is looked at until it is ready, and then page after page
    expect(fever.log.filter(l => l.startsWith('search-'))).toEqual(['search-1 page 0', 'search-1 page 0', 'search-2 page 0', 'search-2 page 0', 'search-3 page 0', 'search-3 page 0', 'search-4 page 0', 'search-4 page 0'])
    expect(await sums()).toEqual({ orders: 6, taken: 37140, fee: 4137 })
    expect(await state()).toMatchObject({ first_day: '2027-03-01', loaded_to: '2027-03-20', newest_at: new Date(START), busy_until: null, last_ok_at: new Date(clock), last_error: null, without: [] })
  })

  it('and the page knows when fever last sent all it had, which is later than its newest sale', async () => {
    await step(FIRST_DAY)
    const heard = new Date(clock).toISOString(), first = await page()
    expect(first).toMatchObject({ got: heard, feed_state: { ok_at: heard } })
    expect(Date.parse(first.newest!)).toBeLessThan(Date.parse(heard))
    // to be refused two hours later is no answer
    clock += 2 * HOUR; fever.wrong = [[/changed/, { status: 401 }], [/changed/, { status: 401 }]]
    expect((await step({ pressed: true })).error).toBe('login')
    expect(await page()).toMatchObject({ got: heard, feed_state: { ok_at: heard, error: 'login' } })
  })

  it('goes on two hours later exactly as in the sample: a day back from the newest change, and changed orders in full', async () => {
    await step(FIRST_DAY)
    await w.db.run(sql`update fever_feed set newest_at = '2027-03-20 18:10:00Z'`)   // (as if the past had been loaded before)
    fever.orders = [...FIRST.filter(o => !LATER.some(x => x.id === o.id)), ...LATER]; fever.log.length = 0; clock = Date.parse('2027-03-20T21:00:00Z')
    expect(await step()).toEqual({ more: false, words: 'done: 1 new order, 1 changed.', fresh: 1, changed: 1, error: null })
    const { date_from, date_to } = FEED.later_request
    // 70010008 is among the answers too, and is not asked for: we have it in this state
    expect(asked()).toEqual(['sign in', `changed ${date_from} > ${date_to}`, 'orders 70010001,70010004,70010011'])
    expect(await sums()).toEqual({ orders: 6, taken: 39340, fee: 4487 })
    // the mark is fever's own newest change, not our clock
    expect((await state()).newest_at).toEqual(new Date('2027-03-20T20:05:31.000Z'))
    expect((await w.db.query(sql`select ref from fever_tickets where order_id in (select id from fever_orders where ref = '70010001')`)).length).toBe(4)
  })

  it('reads every page of an answer, and saves each before it asks for the next', async () => {
    fever.orders = Array.from({ length: 23 }, (_, i) => order(5000 + i, `2027-03-02 10:${10 + i}:00`))
    const held: number[] = []
    fever.during = async line => { if (/page [1-9]/.test(line)) held.push((await refs()).length) }
    await step({ first_day: '2027-03-01' })
    expect(fever.log.slice(2, 8)).toEqual(['search-1 page 0', 'search-1 page 0', 'search-1 page 1', 'search-1 page 2', 'search-1 page 3', 'search-1 page 4'])
    expect([held, (await refs()).length]).toEqual([[5, 10, 15, 20], 23])
  })

  it('asks for a thousand changed orders at a time at most, and for none it holds in that state', async () => {
    fever.orders = Array.from({ length: 2300 }, (_, i) => order(5000 + i, '2027-03-20 12:00:00')); fever.size = 1500
    await all({ first_day: '2027-03-20' })
    expect(asked()).toEqual(['sign in', 'changed 2027-03-19 19:00 > 2027-03-20 19:00', 'orders 1000', 'orders 1000', 'orders 300'])
    expect((await refs()).length).toBe(2300)
    fever.log.length = 0; clock += 2 * HOUR
    fever.orders[7] = { ...fever.orders[7], updated_date_utc: '2027-03-20 20:00:00' }
    await all()
    expect(asked().slice(-1)).toEqual(['orders 5007'])
  })

  it('is left alone without a name and a password, before anybody has said from which day on, and while the last answer is new', async () => {
    expect(await feverStep(w.db, w.app.config, () => new Date(clock), { ask: fever.ask, pressed: true, first_day: '2027-03-01' })).toEqual({ more: false, words: '', fresh: 0, changed: 0, error: null })
    expect(await step()).toEqual({ more: false, words: '', fresh: 0, changed: 0, error: null })
    expect([fever.log, await feedRow(w.db, w.orgId)]).toEqual([[], undefined])
    await step(FIRST_DAY); fever.log.length = 0
    clock += 50 * MINUTE
    expect([(await step()).words, fever.log]).toEqual(['', []])
    // the button asks at any time, and everybody after an hour
    expect([(await step({ pressed: true })).words, asked().length]).toEqual(['done: nothing new.', 2])   // (its token has run out by now)
    clock += 56 * MINUTE
    expect((await step()).words).toBe('done: nothing new.')
  })

  it('begins a year back when somebody presses the button without a day, and begins again for an earlier day', async () => {
    fever.orders = [order(1, '2026-06-01 10:00:00'), order(2, '2026-01-01 10:00:00')]
    await all({ pressed: true })
    expect([(await state()).first_day, await refs()]).toEqual(['2026-03-20', ['1']])
    const { newest_at } = await state()
    fever.log.length = 0
    const said = await all({ first_day: '2025-12-29' })
    expect([(await state()).first_day, await refs(), asked()[0], said.at(-1)!.words]).toEqual(['2025-12-29', ['1', '2'], 'made 2025-12-29 00:00 > 2026-01-05 00:00', 'done: 1 new order, 0 changed.'])
    expect((await state()).newest_at).toEqual(newest_at)   // changes since the first time are not forgotten
    // a later day than before changes nothing
    await all({ first_day: '2026-02-01' })
    expect((await state()).first_day).toBe('2025-12-29')
  })
})

describe('one at a time', () => {
  it('asks fever: a second one is told to wait, and nothing is asked twice', async () => {
    const second: FeverStep[] = []
    fever.during = async line => { if (line === 'search-2 page 0') second.push(await step({ pressed: true })) }
    const first = await step(FIRST_DAY)
    expect([first.more, second.length, second[0]]).toEqual([false, 2, { more: true, words: 'asking fever…', fresh: 0, changed: 0, error: null }])
    expect(new Set(asked()).size).toBe(asked().length)
  })

  it('has the right to it for a minute after the last thing it wrote down, in case it never comes back', async () => {
    await step({ ...FIRST_DAY, ms: 500 })
    // the server was stopped in the middle of a step: nobody has given the right back
    await w.db.run(sql`update fever_feed set busy_until = ${new Date(clock + MINUTE)}`)
    const n = fever.log.length
    expect([(await step()).words, fever.log.length]).toEqual(['asking fever…', n])
    clock += MINUTE
    expect([(await step()).words, (await refs()).length]).toEqual(['done: 8 new orders, 0 changed.', 8])
  })

  it('gives the right back at the end, whatever happened', async () => {
    fever.during = async line => { if (line === 'search-2 page 0') throw new Error('the database is gone') }
    await expect(step(FIRST_DAY)).rejects.toThrow('the database is gone')
    expect((await state()).busy_until).toBeNull()
    fever.during = async () => {}
    expect((await step()).words).toBe('done: 8 new orders, 0 changed.')
  })

  it('writes nothing more once somebody else has taken over', async () => {
    const theirs = new Date(START + 10 * MINUTE)
    fever.during = async line => { if (line === 'search-2 page 0') await w.db.run(sql`update fever_feed set busy_until = ${theirs}, step = '{"past": "2027-03-20", "lost": 2}'`) }
    expect(await step(FIRST_DAY)).toMatchObject({ more: true, error: null })
    expect(await state()).toMatchObject({ busy_until: theirs, step: { past: '2027-03-20', lost: 2 } })
  })
})

describe('a step', () => {
  it('that ends in the middle is gone on with, and nothing is asked for a second time', async () => {
    fever.work = 0; fever.size = 2
    const said = await all({ ...FIRST_DAY, ms: 100 })   // time for one request in each step
    expect(said.length).toBe(fever.log.length)
    expect([new Set(fever.log).size, said.every(s => s.error === null), await sums()]).toEqual([fever.log.length, true, { orders: 6, taken: 37140, fee: 4137 }])
    expect(said.at(-1)!.words).toBe('done: 8 new orders, 0 changed.')
    // what staff read meanwhile
    expect(said[0].words).toBe('loading the past. it goes on while this page is open, and again every day.')
    expect(said.map(s => s.words)).toContain('loading the past: done up to 7 march 2027. it goes on while this page is open, and again every day.')
  })

  it('says which page it is at, and how many changed orders are still to come', async () => {
    fever.orders = []; await step({ first_day: '2027-03-20' })
    fever.orders = Array.from({ length: 12 }, (_, i) => order(5000 + i, `2027-03-20 20:${10 + i}:00`)); clock += 2 * HOUR; fever.work = 0
    // (two requests in a step: sign in and search, two pages, the last page and the next search, two pages, the last page)
    expect((await all({ ms: 400 })).map(s => s.words)).toEqual(['asking fever…', 'page 3 of 3…', 'asking for 12 changed orders…', 'page 3 of 3…', 'done: 12 new orders, 0 changed.'])
  })

  it('begins no request later than ten seconds after it began, and is over within thirty', async () => {
    // each request takes four seconds; what it may take at most gets shorter the later it begins
    fever.took = 4 * SECOND; fever.work = 0
    const began = clock
    expect((await step(FIRST_DAY)).more).toBe(true)
    expect([fever.log.length, clock - began, fever.times]).toEqual([3, 12 * SECOND, [20 * SECOND, 20 * SECOND, 20 * SECOND]])
    fever.took = 9.9 * SECOND; fever.log.length = fever.times.length = 0
    await step()
    expect([fever.log.length, 9.9 * SECOND + fever.times[1] <= 28 * SECOND]).toEqual([2, true])
  })

  it('waits a second before it looks again whether fever is ready, and gives a search up after ten minutes', async () => {
    fever.work = 4; fever.orders = []
    await step({ first_day: '2027-03-20' })
    expect(waits).toEqual([1000, 1000, 1000, 1000])
    fever.work = Infinity; clock += 2 * HOUR; fever.log.length = 0
    // three times once more, and then staff are told, and it rests
    const said = await all({}, 400)
    expect([asked().filter(l => l !== 'sign in').length, said.at(-1)]).toEqual([1 + 3, { more: false, words: 'fever did not answer. try again in a few minutes.', fresh: 0, changed: 0, error: 'no_answer' }])
    expect([await step(), fever.log.length]).toEqual([{ more: false, words: '', fresh: 0, changed: 0, error: 'no_answer' }, fever.log.length])
    clock += 5 * MINUTE; fever.work = 0
    expect((await step()).words).toBe('done: nothing new.')
  })
})

describe('when fever answers something else', () => {
  /** the last words of a whole look, after these answers */
  const after = async (...wrong: [RegExp, Partial<FeverAnswer>][]) => { fever.wrong = wrong; return (await all(FIRST_DAY)).at(-1)! }

  it('401: signs in once more, and stops when that does not help', async () => {
    expect((await after([/made/, { status: 401 }])).words).toBe('done: 8 new orders, 0 changed.')
    expect(fever.log.slice(0, 4)).toEqual(['sign in', 'made 2027-03-01 00:00 > 2027-03-08 00:00', 'sign in', 'made 2027-03-01 00:00 > 2027-03-08 00:00'])
    clock += 2 * HOUR; fever.wrong = [[/changed/, { status: 401 }], [/changed/, { status: 401 }]]
    expect(await step()).toEqual({ more: false, words: 'fever did not accept our name and password. ask the person who runs this site to check them.', fresh: 0, changed: 0, error: 'login' })
    expect((await state()).last_error).toBe('login')
    // nobody tries again before the next day, or before somebody presses the button. A wrong password sent again and again gets an account locked
    fever.log.length = 0; clock += HOUR
    expect([await step(), fever.log]).toEqual([{ more: false, words: '', fresh: 0, changed: 0, error: 'login' }, []])
    clock = Date.parse('2027-03-21T00:01:00Z')
    expect([(await step()).error, (await state()).last_error]).toEqual([null, null])
  })

  it('a refused sign-in: the same', async () => {
    const wrong = { ...config(), fever: { ...SIGN, password: 'another' } }, o = { ask: fever.ask, wait: async () => {} }
    expect(await feverStep(w.db, wrong, () => new Date(clock), { ...o, ...FIRST_DAY })).toMatchObject({ more: false, error: 'login' })
    expect((await feverStep(w.db, wrong, () => new Date(clock), o)).error).toBe('login')
    expect(fever.log).toEqual(['sign in'])
    expect((await step({ pressed: true })).words).toBe('done: 8 new orders, 0 changed.')
    // a sign-in without a token in it is no answer at all
    clock += 2 * HOUR; fever.wrong = [[/sign in/, { body: { access_token: 'two\nlines' } }]]
    expect((await step()).error).toBe('no_answer')
  })

  it('403 that names the desk: goes on without it, for good', async () => {
    fever.desk = false
    const paths: string[] = [], ask = fever.ask
    fever.ask = (path, o) => { paths.push(path); return ask(path, o) }
    expect((await step(FIRST_DAY)).words).toBe('done: 8 new orders, 0 changed.')
    expect([paths.filter(p => p.includes('onsite')).length, (await state()).without]).toEqual([1, ['onsite']])
    // the button tries again: by now fever may show it to us
    fever.desk = true; clock += 2 * HOUR
    await step(); expect((await state()).without).toEqual(['onsite'])
    await step({ pressed: true }); expect((await state()).without).toEqual([])
  })

  it('403 otherwise, and 422: stops, and says whose turn it is', async () => {
    expect(await after([/made/, { status: 403, body: { detail: 'no permission' } }])).toMatchObject({ error: 'no_access', words: 'fever does not let us see the orders yet. ask your contact at fever.' })
    fever.log.length = 0
    expect([(await step()).error, fever.log.length]).toEqual(['no_access', 0])
    fever.wrong = [[/made/, { status: 422 }]]
    expect(await step({ pressed: true })).toMatchObject({ error: 'our_mistake', words: 'something is wrong on our side. tell the person who runs this site.' })
    expect((await step({ pressed: true })).words).toBe('done: 8 new orders, 0 changed.')
  })

  it('404 or 410: the search is gone, so the same days are searched again', async () => {
    expect((await after([/search-1 page/, { status: 404 }], [/search-3 page/, { status: 410 }])).words).toBe('done: 8 new orders, 0 changed.')
    expect(asked().filter(l => l.startsWith('made 2027-03-01')).length + asked().filter(l => l.startsWith('made 2027-03-07')).length).toBe(4)
  })

  it('429: waits as long as fever says, inside the step when that fits', async () => {
    expect((await after([/made/, { status: 429, retryAfter: 3 }])).words).toBe('done: 8 new orders, 0 changed.')
    expect([waits[0], fever.log.slice(1, 3)]).toEqual([3000, ['made 2027-03-01 00:00 > 2027-03-08 00:00', 'made 2027-03-01 00:00 > 2027-03-08 00:00']])
    // longer: it is written down, and until then nobody asks, not even with the button
    clock += 2 * HOUR; fever.wrong = [[/changed/, { status: 429 }]]
    expect(await step()).toEqual({ more: true, words: 'fever asks us to wait a little. it goes on by itself in a minute.', fresh: 0, changed: 0, error: 'too_many' })
    fever.log.length = 0; clock += 50 * SECOND
    expect([(await step({ pressed: true })).error, fever.log.length]).toEqual(['too_many', 0])
    clock += 11 * SECOND
    expect([(await step()).words, (await state()).last_error]).toEqual(['done: nothing new.', null])
    // nobody stays on a page for an hour
    clock += 2 * HOUR; fever.wrong = [[/changed/, { status: 429, retryAfter: 3600 }]]
    expect(await step()).toMatchObject({ more: false, words: 'fever asks us to wait a while. try again later.', error: 'too_many' })
    expect(await step()).toMatchObject({ more: false, error: 'too_many' })
    // and for no answer in the world longer than a day
    clock += 2 * HOUR; fever.wrong = [[/changed/, { status: 429, retryAfter: 1e15 }]]
    expect(await step()).toMatchObject({ more: false, error: 'too_many' })
    clock += DAY
    expect((await step()).words).toBe('done: nothing new.')
  })

  it('500, 504 or nothing: the same again with the next step, three times, and then a rest', async () => {
    fever.wrong = [[/made/, { status: 500 }], [/made/, { status: 504 }]]
    const said = await all(FIRST_DAY)
    expect(said.map(s => [s.more, s.error])).toEqual([[true, 'no_answer'], [true, 'no_answer'], [false, null]])
    expect(new Set(asked().slice(1, 4)).size).toBe(1)   // fever says that asking for less does not help
    clock += 2 * HOUR; fever.wrong = [0, 0, 0].map(status => [/changed/, { status }])
    expect((await all()).map(s => s.more)).toEqual([true, true, false])
    expect(await state()).toMatchObject({ last_error: 'no_answer', newest_at: new Date(START) })
    fever.log.length = 0; clock += 4 * MINUTE
    expect([await step(), fever.log.length]).toEqual([{ more: false, words: '', fresh: 0, changed: 0, error: 'no_answer' }, 0])
    clock += 2 * MINUTE
    expect((await step()).words).toBe('done: nothing new.')
  })

  it('too large: half the days, and half of that, down to an hour', async () => {
    // 40 orders in four hours of one day, and an answer holds 12
    fever.orders = [...Array.from({ length: 40 }, (_, i) => order(5000 + i, `2027-03-03 ${10 + Math.floor(i / 10)}:${10 + (i % 10)}:00`)), order(6000, '2027-03-06 10:00:00')]; fever.most = 12; fever.work = 0
    const said = await all(FIRST_DAY)
    expect([said.at(-1)!.error, (await refs()).length, (await state()).loaded_to]).toEqual([null, 41, '2027-03-20'])
    const made = asked().filter(l => l.startsWith('made'))
    expect(made.slice(0, 4)).toEqual(['made 2027-03-01 00:00 > 2027-03-08 00:00', 'made 2027-03-01 00:00 > 2027-03-04 12:00', 'made 2027-03-01 00:00 > 2027-03-02 18:00', 'made 2027-03-02 17:59 > 2027-03-04 12:00'])
    // the week after it is asked for in one piece again
    expect(made.at(-1)).toBe('made 2027-03-14 23:59 > 2027-03-20 00:00')
  })

  it('too large even for an hour: event by event, and it never skips one in silence', async () => {
    const plan = (id: number) => ({ plan: { id, name: `Event ${id}` } })
    fever.orders = Array.from({ length: 30 }, (_, i) => order(5000 + i, `2027-03-20 10:${10 + i}:00`, plan(1 + (i % 3)))); fever.most = 11; fever.work = 0
    for (const n of ['1', '2', '3']) await w.db.run(sql`insert into fever_shows (id, org_id, ref, name) values (${`fvs_${n}`}, ${w.orgId}, ${n}, 'Event')`)
    clock = Date.parse('2027-03-21T09:00:00Z')
    const said = await all({ first_day: '2027-03-20' })
    expect([said.at(-1)!.error, (await refs()).length]).toEqual([null, 30])
    expect(asked().filter(l => l.includes(' of ')).slice(0, 3)).toEqual(['1', '2', '3'].map(n => `made 2027-03-20 09:59 > 2027-03-20 11:00 of ${n}`))
    expect(feedStands(await state())).toContain('2027-03-20 10:00 utc had more orders than fever sends at once, so they came event by event')
    // and when even that is too much, it stops there
    await w.db.run(sql`update fever_feed set first_day = null, loaded_to = null, step = null`); fever.most = 9
    expect((await all({ first_day: '2027-03-20' })).at(-1)).toMatchObject({ error: 'no_answer', more: false })
    expect((await state()).loaded_to).toBe('2027-03-20')
  })

  it('too large for the changed orders: fewer at a time, and one that is too large alone is named', async () => {
    fever.orders = []; await step({ first_day: '2027-03-20' })
    fever.orders = Array.from({ length: 9 }, (_, i) => order(5000 + i, `2027-03-20 20:0${i}:00`)); clock += 2 * HOUR; fever.work = 0
    fever.wrong = [[/orders 9/, { status: 400, body: { detail: 'Response too large' } }]]
    await all()
    expect([asked().slice(-2), (await refs()).length]).toEqual([['orders 5000,5001,5002,5003,5004', 'orders 5005,5006,5007,5008'], 9])
    fever.orders = [order(7000, '2027-03-20 22:00:00')]; clock += 2 * HOUR
    fever.wrong = [[/orders 7000/, { status: 408 }]]
    expect((await all()).at(-1)!.error).toBeNull()
    expect(feedStands(await state())).toBe('something was left out of 1 order. order 7000: it is too large for fever to send.')
    // once it does come, nobody reads about it any more
    clock += 2 * HOUR; await all()
    expect([feedStands(await state()), (await refs()).includes('7000')]).toEqual([null, true])
  })

  it('a page that is no answer of fever\'s, or one without orders in it', async () => {
    for (const body of [null, '<html>', [], { data: 'none' }, { data: null }]) expect((await after([/search-1 page/, { body }])).error, JSON.stringify(body)).toBeNull()
    clock += 2 * HOUR; fever.wrong = [[/changed/, { status: 202, body: { search_id: '../../elsewhere' } }]]
    expect((await step()).error).toBe('no_answer')
    clock += 2 * HOUR; fever.wrong = [[/changed/, { status: 301 }]]
    expect((await step()).error).toBe('no_answer')
  })

  it('no orders: that is an answer too', async () => {
    fever.orders = []
    expect(await step(FIRST_DAY)).toEqual({ more: false, words: 'done: nothing new.', fresh: 0, changed: 0, error: null })
  })
})

describe('the mark up to which all is in', () => {
  it('never moves before the orders are saved', async () => {
    fever.size = 2; fever.work = 0
    // at every request fever gets: whatever was made before our mark, we hold
    fever.during = async () => {
      const f = await feedRow(w.db, w.orgId), have = await refs()
      for (const o of FIRST) if (+feverMoment(o.created_date_utc)! < Date.parse(f!.loaded_to!)) expect(have, `up to ${f!.loaded_to}`).toContain(String(o.id))
    }
    await all({ ...FIRST_DAY, ms: 600 })
    expect((await state()).loaded_to).toBe('2027-03-20')
  })

  it('stays where it is while orders are missing: they are asked for once more, and then staff read it', async () => {
    // fever announces five orders for the first week, and sends three
    const short = { body: { data: FIRST.slice(0, 3), partition_info: [{ partition_num: 0, rows: 5 }] } }, once: [RegExp, Partial<FeverAnswer>] = [/search-\d+ page 0/, short]
    fever.work = 0; fever.wrong = [once]
    expect((await step(FIRST_DAY)).words).toBe('done: 8 new orders, 0 changed.')
    expect(asked().slice(1, 3)).toEqual(['made 2027-03-01 00:00 > 2027-03-08 00:00', 'made 2027-03-01 00:00 > 2027-03-08 00:00'])
    await w.db.run(sql`update fever_feed set first_day = null, loaded_to = null, step = null`)
    fever.wrong = [once, once]
    expect(await step(FIRST_DAY)).toMatchObject({ more: false, words: 'fever did not send all the orders it has. try again in a few minutes.', error: 'no_answer' })
    const f = await state()
    expect([f.loaded_to, feedStands(f)]).toEqual(['2027-03-01', 'fever says it has 5 orders for these days and sent 3. what came is in, and we ask again.'])
    fever.wrong = []; clock += 5 * MINUTE
    expect([(await step()).words, (await state()).loaded_to, feedStands(await state())]).toEqual(['done: nothing new.', '2027-03-20', null])   // (the orders were in from the first time)
  })

  it('is what staff read after an error, and not that it goes on', async () => {
    fever.work = 0; fever.wrong = [[/sign in/, { status: 400 }]]
    expect([(await step(FIRST_DAY)).error, feedStands(await state())]).toEqual(['login', null])
    fever.wrong = [[/> 2027-03-15/, { status: 403 }]]
    expect([(await step({ pressed: true })).error, feedStands(await state())]).toEqual(['no_access', 'what fever sold up to 7 march 2027 is in. the rest is still missing.'])
    // a minute's wait is no error: the page does go on
    fever.wrong = [[/> 2027-03-15/, { status: 429 }]]
    expect([(await step({ pressed: true })).error, feedStands(await state())]).toEqual(['too_many', 'loading the past: done up to 7 march 2027. it goes on while this page is open, and again every day.'])
  })

  it('is never pushed into the future by a strange date', async () => {
    const strange = order(1, '2027-03-20 12:00:00', { updated_date_utc: '2035-01-01 00:00:00' })
    fever.orders = [strange]; fever.work = 0; fever.wrong = [[/search-1 page 0/, { body: { data: [strange], partition_info: [{ partition_num: 0, rows: 1 }] } }]]
    await step({ first_day: '2027-03-20' })
    expect([await refs(), (await state()).newest_at!.getTime() <= clock]).toEqual([['1'], true])
    expect(feedStands(await state())).toBe('something was left out of 1 order. order 1: its last change is dated in the future: that date is left out.')
    // and it is no reason to believe nothing that comes afterwards
    fever.orders = [order(1, '2027-03-20 12:00:00', { updated_date_utc: '2027-03-20 20:00:00', order_items: [{ ...strange.order_items[0], status: 'CANCELLED' }] })]; clock += 2 * HOUR
    await step()
    expect([await w.db.query(sql`select state from fever_tickets`), feedStands(await state())]).toEqual([[{ state: 'cancelled' }], null])
  })

  it('does not wait for an order that fever names and then does not send. It is said', async () => {
    fever.orders = []; await step({ first_day: '2027-03-20' }); clock += 2 * HOUR; fever.work = 0
    fever.orders = [order(5001, '2027-03-20 20:00:00'), order(5002, '2027-03-20 20:01:00')]
    fever.wrong = [[/search-3 page 0/, { body: { data: [fever.orders[0]], partition_info: [{ partition_num: 0, rows: 1 }] } }]]
    expect((await step()).error).toBeNull()
    expect([await refs(), feedStands(await state())]).toEqual([['5001'], 'something was left out of 1 order. order 5002: fever says that it changed, and does not send it.'])
    // the same order is named once, with what was wrong the last time
    const odd = { payment_currency: 'coins', currency: 'coins', updated_date_utc: '2027-03-20 21:30:00' }
    clock += 2 * HOUR; fever.wrong = []; fever.orders = [order(5002, '2027-03-20 20:01:00', odd)]
    await step()
    const strange = feedStands(await state())!
    clock += 2 * HOUR; fever.orders = [order(5002, '2027-03-20 20:01:00', { ...odd, updated_date_utc: '2027-03-20 23:30:00' })]
    fever.wrong = [[/orders 5002/, { status: 202, body: { search_id: 'search-1' } }]]   // (a search in which it is not)
    await step()
    expect([strange, feedStands(await state())]).toEqual(['something was left out of 1 order. order 5002: its currency is none we know.', 'something was left out of 1 order. order 5002: fever says that it changed, and does not send it.'])
  })
})

describe('a strange order', () => {
  it('never stops the others: what we cannot read of it is left out and named', async () => {
    const zone = (timezone: string) => ({ order_items: [{ ...FIRST[7].order_items[1], id: 1, session: { ...FIRST[7].order_items[1].session, venue: { city: 'Exampleville', timezone } } }] })
    // the 200th sign of this name is the first half of an emoji
    const long = `${'x'.repeat(199)}\u{1F3AD}${'y'.repeat(10)}`
    fever.orders = [
      ...FIRST, order(1, '2027-03-02 10:00:00', zone('Atlantis/Sunken_City')), order(2, '2027-03-02 10:01:00', { plan: { id: 77, name: long } }), order(3, '2027-03-02 10:02:00', { plan: null }), null as any, order(4, '2027-03-02 10:03:00', { order_items: 'none' }),
    ].filter(Boolean)
    const s = await all(FIRST_DAY)
    expect(s.at(-1)).toMatchObject({ error: null, words: 'done: 10 new orders, 0 changed.' })
    expect(await refs()).toEqual(['1', '2', ...FIRST.map(o => String(o.id))])
    expect((await state()).loaded_to).toBe('2027-03-20')
    expect([...(await w.db.one<{ name: string }>(sql`select name from fever_shows where ref = '77'`))!.name]).toHaveLength(200)
    const words = (await page()).feed_state!.step!
    expect(words).toMatch(/^something was left out of 3 orders\. /)
    for (const n of ['order 1:', 'order 3: it does not say which event it is for', 'order 4:']) expect(words).toContain(n)
  })

  it('that the database refuses is left out alone, and the mark moves on', async () => {
    // a price that is a fine number, a thousand times in one order: more than a whole number holds
    const item = { ...FIRST[7].order_items[1], unitary_price: 21_000_000, discount: 0, surcharge: 0 }
    fever.orders = [...FIRST, order(9, '2027-03-02 10:00:00', { order_items: Array.from({ length: 200 }, (_, i) => ({ ...item, id: i + 1 })) })]
    expect((await all(FIRST_DAY)).at(-1)).toMatchObject({ error: null, words: 'done: 8 new orders, 0 changed.' })
    expect([(await refs()).length, (await state()).loaded_to]).toEqual([8, '2027-03-20'])
    expect((await page()).feed_state!.step).toBe('something was left out of 1 order. order 9: our database does not take one of its amounts or words.')
  })
})

describe('fever\'s own limits', () => {
  /** the most that fall into any sixty seconds */
  const inAMinute = (times: number[]) => Math.max(...times.map(at => times.filter(t => t >= at && t < at + MINUTE).length))

  it('are kept: 200 requests in any minute, counted from step to step', async () => {
    fever.took = 10; fever.work = 2000
    const times: number[] = [], ask = fever.ask, said: FeverStep[] = []
    fever.ask = (path, o) => { if (!o.form) times.push(clock); return ask(path, o) }
    // (looking once a second for fifty seconds, and then twenty times a second, with a second between two steps)
    for (let i = 0; i < 220; i++) { said.push(await feverStep(w.db, config(), () => new Date(clock), { ...(i ? {} : FIRST_DAY), ask: fever.ask, wait: async ms => { clock += ms === 1000 && clock > START + 50 * SECOND ? 40 : ms } })); clock += SECOND }
    expect([times.length > 200, inAMinute(times) > 90, inAMinute(times) <= 180]).toEqual([true, true, true])
    // the first ones are ninety, though no step asked so many: the count goes on in the next step
    expect(times.filter(t => t < times[0] + MINUTE).length).toBe(90)
    expect(said.some(s => s.error === 'too_many' && s.more)).toBe(true)
  })

  it('are kept: 20 sign-ins in any minute, however often somebody presses the button', async () => {
    const wrong = { ...config(), fever: { ...SIGN, password: 'another' } }, times: number[] = [], ask = fever.ask
    fever.ask = (path, o) => { times.push(clock); return ask(path, o) }
    for (let i = 0; i < 100; i++) { await feverStep(w.db, wrong, () => new Date(clock), { ask: fever.ask, wait: async ms => { clock += ms }, pressed: true }); clock += SECOND }
    expect([times.length > 15, inAMinute(times) <= 20, times.filter(t => t < times[0] + MINUTE).length]).toEqual([true, true, 10])
  })

  it('a token is used for as long as it lasts, and then fetched again', async () => {
    await step(FIRST_DAY); await step({ pressed: true })
    expect(fever.log.filter(l => l === 'sign in').length).toBe(1)
    clock += 26 * MINUTE; await step({ pressed: true })
    expect(fever.log.filter(l => l === 'sign in').length).toBe(2)
  })
})

describe('over the wire', () => {
  /** the invented fever behind fetch. What was asked, as it went out */
  const wired = () => {
    const out: { url: string; init: any }[] = []
    vi.stubGlobal('fetch', async (url: string, init: any) => {
      out.push({ url, init })
      const base = 'https://data-reporting-api.prod.feverup.com/v1'
      if (!String(url).startsWith(`${base}/`)) throw new Error('nobody but fever is asked')
      const token = /^Bearer (.+)$/.exec(init.headers.authorization ?? '')?.[1], body = init.body
      const a = await fever.ask(String(url).slice(base.length), { token, form: body instanceof URLSearchParams ? Object.fromEntries(body) : undefined, json: typeof body === 'string' ? JSON.parse(body) : undefined })
      clock = Date.now()
      return new Response(typeof a.body === 'string' ? a.body : JSON.stringify(a.body), { status: a.status, headers: a.retryAfter === null ? {} : { 'retry-after': String(a.retryAfter) } })
    })
    return out
  }
  const page = (): Promise<{ status: number; data: any }> => w.api('GET', '/api/admin/marketing/fever')
  const press = (body: object) => w.api('POST', '/api/admin/marketing/fever/latest', body)

  it('nothing that opens fever\'s door gets out: not into an answer, the log of the server or the database', async () => {
    const said: unknown[] = []
    for (const kind of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, kind).mockImplementation((...a) => { said.push(...a.map(x => (x instanceof Error ? `${x.stack} ${JSON.stringify(x)}` : x))) })
    const out = wired()
    w.app.config.fever = SIGN; await w.signIn(); fever.work = 0
    w.setNow(new Date().toISOString())
    const today = new Date().toISOString().slice(0, 10), answers: unknown[] = []
    fever.orders = [order(1, `${today} 00:00:01`)]
    answers.push((await press({ first_day: today })).data)
    fever.wrong = [[/changed/, { status: 403, body: { detail: `${SIGN.username} may not` } }]]; answers.push((await press({ pressed: true })).data)
    fever.wrong = [[/changed/, { status: 500, body: SIGN.password }]]; answers.push((await press({ pressed: true })).data)
    fever.wrong = [[/changed/, { status: 401 }], [/sign in/, { status: 400, body: { detail: `no such user ${SIGN.username} ${SIGN.password}` } }]]; answers.push((await press({ pressed: true })).data)
    fever.during = async () => { throw new Error(`connect failed for ${SIGN.username}:${SIGN.password}`) }; answers.push((await press({ pressed: true })).data)
    answers.push((await page()).data)
    expect(answers.map((a: any) => a.error)).toEqual([null, 'no_access', 'no_answer', 'login', 'no_answer', undefined])
    const names = await w.db.query<{ name: string }>(sql`select table_name as name from information_schema.tables where table_schema = 'public'`)
    for (const { name } of names) said.push((await w.db.one<{ t: string }>(sql`select coalesce(json_agg(x), '[]')::text as t from ${sql.raw(name)} x`))!.t)
    const all = JSON.stringify([answers, said])
    for (const secret of [SIGN.username, SIGN.password, 'secret-token']) expect(all.includes(secret), secret).toBe(false)
    // name and password go out once for each sign-in, in the form and nowhere else. No request may be sent on to another address
    for (const { url, init } of out) expect([url.includes('invented'), init.redirect, init.signal instanceof AbortSignal, JSON.stringify(init.headers).includes(SIGN.password)]).toEqual([false, 'error', true, false])
    expect(out.map(x => new URL(x.url).host)).toEqual(out.map(() => 'data-reporting-api.prod.feverup.com'))
  })

  it('no answer, a page of a proxy and a day to wait until are understood', async () => {
    w.app.config.fever = SIGN; await w.signIn(); w.setNow(new Date().toISOString())
    const today = new Date().toISOString().slice(0, 10)
    vi.stubGlobal('fetch', async () => { throw new TypeError('fetch failed') })
    expect((await press({ first_day: today })).data).toMatchObject({ error: 'no_answer', more: true })
    vi.stubGlobal('fetch', async () => new Response('<html>bad gateway</html>', { status: 502 }))
    expect((await press({ pressed: true })).data).toMatchObject({ error: 'no_answer', more: true })
    vi.stubGlobal('fetch', async () => new Response('', { status: 429, headers: { 'retry-after': new Date(Date.now() + 5 * MINUTE).toUTCString() } }))
    expect((await press({ pressed: true })).data).toMatchObject({ error: 'too_many', more: true })
    const { wait } = (await state()).step as { wait: string }
    expect(Math.abs(Date.parse(wait) - Date.now() - 5 * MINUTE)).toBeLessThan(10 * SECOND)
  })

  it('the day to begin with is written into the list of activity, once', async () => {
    wired(); w.app.config.fever = SIGN; await w.signIn(); w.setNow(new Date().toISOString()); fever.work = 0; fever.orders = []
    const today = new Date().toISOString().slice(0, 10)
    await press({ first_day: today }); await press({ first_day: today }); await press({ pressed: true })
    expect(await w.db.query(sql`select entity, detail from audit_log where action = 'fever_sales.asked_for'`)).toEqual([{ entity: 'fever', detail: { from: today } }])
  })

  it('the daily call goes on until all is in, asks nobody before a day was chosen, and ends in time', async () => {
    const out = wired(); fever.work = 0
    await latestFever(w.db, config())
    expect([out.length, await feedRow(w.db, w.orgId)]).toEqual([0, undefined])
    const day = new Date(Date.now() - 20 * DAY).toISOString().slice(0, 10)
    fever.orders = [order(1, `${day} 10:00:00`)]
    await w.db.run(sql`insert into fever_feed (org_id, first_day, loaded_to, newest_at, step) values (${w.orgId}, ${day}, ${day}, now(), ${sql.json({ past: new Date().toISOString().slice(0, 10) })})`)
    await latestFever(w.db, config(), 0)
    expect(out.length).toBe(0)   // there is no time left
    await latestFever(w.db, config())
    expect([await refs(), (await state()).last_ok_at !== null, asked().at(-1)!.startsWith('changed')]).toEqual([['1'], true, true])
    out.length = 0
    await latestFever(w.db, config())
    expect(out.length).toBe(0)   // the last good answer is a moment old
  })
})
