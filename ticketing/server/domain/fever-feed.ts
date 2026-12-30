import type { FeverError, FeverStep } from '../../shared/api-marketing'
import { longDate } from '../../shared/format'
import type { Config } from '../config'
import { sql, type Db } from '../db/index'
import { addDays } from '../lib/tz'
import { dropCovered, feedCompany, feedRow, learnSizes, MOST_ORDERS, saveFeverOrders, type FeedRow } from './fever'
import { feverMoment, plainRef, readFeedOrders, type FeedOrder, type Odd } from './fever-read'

// Fever's official feed of its sales. It is asked only when the server has the name and the password for it, only at its one address, by one of us at a time, and never
// inside a transaction. Fever's answers come in pages. Each page is saved before the next one is asked for, and how far it got is written down in fever_feed.step:
// a step that breaks off is gone on with by the next one, and saving a page twice changes nothing. The name, the password and the token stand in no table, answer or log.

const FEVER = 'https://data-reporting-api.prod.feverup.com/v1'

export interface FeverAnswer { status: number; body: any; retryAfter: number | null }
/** the one place that talks to fever; tests hand in their own. ms: how long it may take. status 0: no answer */
export type AskFever = (path: string, o: { form?: Record<string, string>; json?: unknown; token?: string; ms?: number }) => Promise<FeverAnswer>

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
/** a page waits 35 seconds for a step. So: no new request after ten, a request may take twenty, and all of it 28 */
const STEP_MS = 10_000, REQUEST_MS = 20_000, LAST_MS = 18_000
/** whoever asks has the right to it for a minute, and longer with every set of orders that is in */
const LEASE_MS = MINUTE
/**
 * fever's own limits: a token lasts 30 minutes, 1,000 order numbers go into one request, and in a minute it takes 200 calls and 20 sign-ins. Whose minute, it does not say.
 * Any 60 seconds touch two of ours at most, so in one of ours it is half of that
 */
const TOKEN_MS = 25 * MINUTE, MOST_IDS = 1000, MOST_CALLS = 90, MOST_SIGNS = 10
/** the last good answer is new enough for this long. A little less than an hour, or an own server that asks every hour would skip every second time */
const FRESH_MS = 55 * MINUTE
/** after no answer, nobody but a press of the button asks again for so long · a search that takes longer than this is lost, and nobody stays on a page for a longer wait */
const PAUSE_MS = 5 * MINUTE, MOST_WAIT = 10 * MINUTE
/** a look for changes with more orders than this is cut into smaller ones, because their numbers are written down on the way */
const MOST_CHANGES = 20_000
const MOST_ODD = 200

/** the days that are asked for. When fever finds them too many, `to` comes closer, and the rest up to `until` comes afterwards */
interface Days { by: 'CREATED_DATE_UTC' | 'UPDATED_DATE_UTC'; from: string; to: string; until: string; /** even an hour is too much: event by event */ plans: string[] | null; /** all pages are in */ read: boolean }
/** a search at fever. pages: their numbers; page: how many of them are in; rows: how many orders fever announced; seen: how many came */
interface Search { id: string; began: string; pages: number[] | null; page: number; rows: number; seen: number }
/** how far it got, as it stands in fever_feed.step */
interface Stand {
  /** the past is loaded week by week up to this day, which is not part of it. null: it is in */
  past: string | null
  days: Days | null
  /** the numbers of changed orders that still have to be asked for in full · those that are asked for now · how many at a time */
  ids: string[]; asked: string[]; each: number
  search: Search | null
  /** orders were missing in the answer, so it is asked a second time · searches fever has lost · times without an answer, one after the other */
  again: boolean; lost: number; fails: number
  /** the newest change seen in this look */
  newest: string | null
  /** nobody asks before this moment · what fever was asked in this minute */
  wait: string | null; minute: { from: number; calls: number; signs: number }
  stopped: { error: FeverError; at: string } | null
  /** of this round · orders saved in all, and how many of them the database has learned about */
  fresh: number; changed: number; saved: number; learned: number
  missing: { rows: number; seen: number } | null
  odd: Odd[]
}
const BEGIN: Stand = {
  past: null, days: null, ids: [], asked: [], each: MOST_IDS, search: null, again: false, lost: 0, fails: 0, newest: null, wait: null, minute: { from: 0, calls: 0, signs: 0 }, stopped: null,
  fresh: 0, changed: 0, saved: 0, learned: 0, missing: null, odd: [],
}

/** what staff read when it goes no further. From when the figures are, the page adds */
const SAID: Record<FeverError, string> = {
  login: 'fever did not accept our name and password. ask the person who runs this site to check them.',
  no_access: 'fever does not let us see the orders yet. ask your contact at fever.',
  our_mistake: 'something is wrong on our side. tell the person who runs this site.',
  no_answer: 'fever did not answer. try again in a few minutes.',
  too_many: 'fever asks us to wait a little. it goes on by itself in a minute.',
}
const ASKING = 'asking fever…', LONG_WAIT = 'fever asks us to wait a while. try again later.', NOT_ALL = 'fever did not send all the orders it has. try again in a few minutes.'
const QUIET: FeverStep = { more: false, words: '', fresh: 0, changed: 0, error: null }
const number = (n: number): string => n.toLocaleString('en')

/** ends a step before all is in. final: we have tried again often enough already, so the next step does not either */
class Halt extends Error { constructor(readonly why: FeverError | 'time', readonly final = false) { super(why) } }

export interface StepOptions { pressed?: boolean; first_day?: string; ask?: AskFever; /** no request is begun later than this after the step began */ ms?: number; wait?: (ms: number) => Promise<void> }
interface Round { db: Db; orgId: string; sign: NonNullable<Config['fever']>; ask: AskFever; wait: (ms: number) => Promise<void>; now: () => Date; began: number; ms: number; busy: Date; f: FeedRow; s: Stand }

const sleep = (ms: number): Promise<void> => new Promise(done => setTimeout(done, ms))
const iso = (at: number | Date): string => new Date(at).toISOString()
const midnight = (day: string): string => `${day}T00:00:00.000Z`
/** the way fever wants a moment: 2027-03-01 00:00, utc */
const minute = (at: number): string => iso(at).slice(0, 16).replace('T', ' ')

const askFever: AskFever = async (path, o) => {
  try {
    const r = await fetch(FEVER + path, {
      method: o.form || o.json ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(o.ms ?? REQUEST_MS), body: o.form ? new URLSearchParams(o.form) : o.json ? JSON.stringify(o.json) : undefined,
      headers: { accept: 'application/json', ...(o.json ? { 'content-type': 'application/json' } : {}), ...(o.token ? { authorization: `Bearer ${o.token}` } : {}) },
    })
    const text = await r.text(), after = r.headers.get('retry-after') ?? '', sec = /^\d+$/.test(after) ? Number(after) : Math.ceil((Date.parse(after) - Date.now()) / 1000)
    let body: unknown = null
    try { body = JSON.parse(text) } catch { /* a proxy's page, or nothing: the number of the answer says enough */ }
    return { status: r.status, body, retryAfter: sec >= 0 ? sec : null }
  } catch { return { status: 0, body: null, retryAfter: null } }   // (what went wrong is not written down: it can repeat what we sent)
}

// ---- one request, within the time and the limits ----

/** waits when that fits into this step. Otherwise it is written down until when nobody asks */
async function pause(r: Round, ms: number): Promise<void> {
  if (+r.now() - r.began + ms >= r.ms) { r.s.wait = iso(+r.now() + ms); throw new Halt('too_many') }
  await r.wait(ms)
}
async function send(r: Round, path: string, o: { form?: Record<string, string>; json?: unknown; token?: string }): Promise<FeverAnswer> {
  for (;;) {
    if (+r.now() - r.began >= r.ms) throw new Halt('time')
    const m = r.s.minute, over = m.from + MINUTE - +r.now()
    if (over <= 0 || over > MINUTE) Object.assign(m, { from: +r.now(), calls: 0, signs: 0 })
    else if (o.form ? m.signs >= MOST_SIGNS : m.calls >= MOST_CALLS) { await pause(r, over); continue }
    if (o.form) m.signs++; else m.calls++
    const a = await r.ask(path, { ...o, ms: Math.min(REQUEST_MS, r.ms + LAST_MS - (+r.now() - r.began)) })
    if (a.status === 429) { await pause(r, Math.min((a.retryAfter ?? 60) * 1000, DAY)); continue }   // (a day at most, whatever stands there)
    if (a.status < 200 || a.status >= 500 || (a.status >= 300 && a.status < 400)) throw new Halt('no_answer')
    r.s.wait = null; r.f.last_error = null
    return a
  }
}

/** in memory only, and only as long as it lasts */
const tokens = new WeakMap<Db, { token: string; until: number }>()
async function signIn(r: Round): Promise<string> {
  const held = tokens.get(r.db)
  if (held && held.until > +r.now()) return held.token
  const a = await send(r, '/auth/token', { form: { username: r.sign.username, password: r.sign.password } }), token = a.body?.access_token
  if (a.status >= 400) throw new Halt('login')
  if (typeof token !== 'string' || !/^[\x21-\x7e]{1,8000}$/.test(token)) throw new Halt('no_answer')
  tokens.set(r.db, { token, until: +r.now() + TOKEN_MS })
  return token
}
/** a request that needs the token. 400, 404, 408 and 410 come back: what to do about them depends on what was asked */
async function call(r: Round, path: () => string, json?: unknown): Promise<FeverAnswer> {
  for (let refused = false; ;) {
    const a = await send(r, path(), { token: await signIn(r), ...(json === undefined ? {} : { json }) })
    if (a.status === 401) {
      tokens.delete(r.db)
      if (refused) throw new Halt('login')
      refused = true
    } else if (a.status === 403) {
      // fever shows its desk to some organisers only, and its answer names what it does not show: from now on without it
      if (!path().includes('onsite') || !/onsite/i.test(JSON.stringify(a.body) ?? '')) throw new Halt('no_access')
      r.f.without = [...r.f.without, 'onsite']
      await keep(r)
    } else if (a.status >= 400 && ![400, 404, 408, 410].includes(a.status)) throw new Halt('our_mistake')
    else return a
  }
}

/** writes down how far it got, and holds the right to ask for another minute. When somebody else has it by now, this step has nothing more to say */
async function keep(r: Round): Promise<void> {
  const busy = new Date(+r.now() + LEASE_MS), { f, s } = r
  const mine = await r.db.run(sql`update fever_feed set step = ${sql.json(s)}, first_day = ${f.first_day}, loaded_to = ${f.loaded_to}, newest_at = ${f.newest_at}, last_ok_at = ${f.last_ok_at}, last_error = ${f.last_error},
    without = ${sql.json(f.without)}, busy_until = ${busy} where org_id = ${r.orgId} and busy_until = ${r.busy}`)
  if (!mine) throw new Halt('time')
  r.busy = busy
}

// ---- one search: ask, wait until it is ready, fetch its pages ----

const tooLarge = (a: FeverAnswer): boolean => a.status === 408 || (a.status === 400 && /too (large|big|many|long)|size|exceed/i.test(JSON.stringify(a.body) ?? ''))

async function startSearch(r: Round): Promise<void> {
  const { s } = r, d = s.days!, whole = { include_merch_sales: 'FALSE' }
  s.missing = null
  if (d.read && !s.asked.length) { s.asked = s.ids.slice(0, s.each); s.ids = s.ids.slice(s.each) }
  // whether fever counts the first and the last minute in is not told, so two pieces share one
  const from = Date.parse(d.from) - (d.by === 'CREATED_DATE_UTC' && d.from > midnight(r.f.first_day!) ? MINUTE : 0)
  const a = await call(r, () => '/reports/order-items/search', d.read ? { order_ids: s.asked.map(Number), ...whole }
    : { ...(d.plans ? { plan_ids: [Number(d.plans[0])] } : {}), date_field: d.by, date_from: minute(from), date_to: minute(Date.parse(d.to)), ...whole })
  if (tooLarge(a)) return smaller(r)
  if (a.status >= 400) throw new Halt('our_mistake')
  const id = plainRef(a.body?.search_id)
  if (!id || !/^[\w-]+$/.test(id)) throw new Halt('no_answer')
  s.search = { id, began: iso(r.now()), pages: null, page: 0, rows: 0, seen: 0 }
  await keep(r)
}

/** the numbers of the pages, and how many orders there are. Fever says so on the first page only */
function announced(body: any): { pages: number[]; rows: number } {
  const count = (n: unknown): number => (Number.isSafeInteger(n) && (n as number) > 0 ? n as number : 0)
  const rows = new Map<number, number>((Array.isArray(body.partition_info) ? body.partition_info : []).filter((p: any) => Number.isSafeInteger(p?.partition_num) && p.partition_num >= 0).map((p: any) => [p.partition_num, count(p.rows)]))
  return { pages: [0, ...[...rows.keys()].filter(n => n > 0).sort((a, b) => a - b)], rows: [...rows.values()].reduce((n, x) => n + x, 0) }
}

async function fetchPage(r: Round): Promise<void> {
  const { s, f } = r, d = s.days!, q = s.search!
  const a = await call(r, () => `/reports/order-items/search/${q.id}?page=${q.pages?.[q.page] ?? 0}${f.without.includes('onsite') ? '' : '&included_fields=onsite'}`)
  if (tooLarge(a)) return smaller(r)
  if (a.status >= 400) return startAgain(r)
  // "still working on it" is a 202, and can be a 200 that holds no orders
  if (a.status === 202 || !Array.isArray(a.body?.data)) return +r.now() - Date.parse(q.began) > MOST_WAIT ? startAgain(r) : r.wait(1000)
  if (!q.pages) {
    Object.assign(q, announced(a.body))
    if (!d.read && !d.plans && d.by === 'UPDATED_DATE_UTC' && q.rows > MOST_CHANGES && Date.parse(d.to) - Date.parse(d.from) > HOUR) return smaller(r)
  }
  const rows: (FeedOrder | null)[] = a.body.data
  if (d.read || d.by === 'CREATED_DATE_UTC') await save(r, rows)
  else await learnChanges(r, rows)
  if (d.read) { const came = new Set(rows.map(x => plainRef(x?.id))); s.asked = s.asked.filter(id => !came.has(id)) }
  q.seen += rows.length; q.page++; s.fails = 0
  if (q.page < q.pages!.length) return keep(r)

  // all pages are in. Are all orders? If not, the same is asked once more, and then staff are told. Nothing moves the mark until they are
  s.search = null; s.lost = 0
  if (q.seen < q.rows && !(d.read && !s.asked.length)) {
    s.again = !s.again
    if (s.again) return keep(r)
    s.missing = { rows: q.rows, seen: q.seen }
    throw new Halt('no_answer', true)
  }
  s.again = false
  // asked for by its number, and not in an answer that is complete: that is said, or nobody would ever know
  if (d.read) { remember(s, s.asked, s.asked.map(ref => ({ ref, reason: 'fever says that it changed, and does not send it' }))); s.asked = [] }
  d.read = true
  await keep(r)
}

/** fever has forgotten the search, or does not come to an end with it: the same once more, three times at most */
async function startAgain(r: Round): Promise<void> {
  r.s.search = null
  if (++r.s.lost > 3) { r.s.lost = 0; throw new Halt('no_answer', true) }
  await keep(r)
}

/** the answer is too large for fever. The same again would fail the same way: half the days, down to one hour, then event by event */
async function smaller(r: Round): Promise<void> {
  const { s } = r, d = s.days!, from = Date.parse(d.from), size = Date.parse(d.to) - from
  s.search = null; s.again = false
  if (d.read) {
    if (s.asked.length > 1) { s.each = Math.ceil(s.asked.length / 2); s.ids = [...s.asked, ...s.ids] }
    else remember(s, s.asked, s.asked.map(ref => ({ ref, reason: 'it is too large for fever to send' })))
    s.asked = []
  } else if (size > HOUR) d.to = iso(from + Math.max(HOUR, Math.floor(size / 2 / HOUR) * HOUR))
  else if (d.plans) throw new Halt('no_answer', true)   // one event, one hour, and still too much: skipping it would lose orders in silence
  else {
    d.plans = (await r.db.query<{ ref: string }>(sql`select ref from fever_shows where org_id = ${r.orgId} and not is_example and ref ~ '^[0-9]{1,15}$' order by ref`)).map(w => w.ref)
    if (!d.plans.length) throw new Halt('no_answer', true)
    remember(s, [], [{ ref: '', reason: `${minute(from)} utc had more orders than fever sends at once, so they came event by event: one of an event that was new to us may be missing` }])
  }
  await keep(r)
}

// ---- what is done with the orders ----

/** what could not be read, by its number, so that staff can look it up at fever. An order that has come in well since is not named any more */
function remember(s: Stand, read: (string | null)[], odd: Odd[]): void {
  const now = new Set(read), said = new Set<string>()
  s.odd = [...s.odd.filter(x => !x.ref || !now.has(x.ref)), ...odd].filter(x => { const k = `${x.ref} ${x.reason}`; return !said.has(k) && !!said.add(k) }).slice(-MOST_ODD)
}

async function save(r: Round, rows: (FeedOrder | null)[]): Promise<void> {
  const { s } = r, read = readFeedOrders(rows, r.now()), odd = [...read.odd]
  for (let i = 0; i < read.orders.length; i += MOST_ORDERS) {
    const done = await saveFeverOrders(r.db, r.orgId, read.orders.slice(i, i + MOST_ORDERS), { via: 'feed' }, r.now())
    s.fresh += done.fresh; s.changed += done.changed; s.saved += done.orders; odd.push(...done.odd)
    if (s.saved >= Math.max(1000, 2 * s.learned)) { await learnSizes(r.db); s.learned = s.saved }
    await keep(r)
  }
  remember(s, rows.map(x => plainRef(x?.id)), odd)
}

/** An answer about changes can hold only some of an order's tickets. So it only tells which orders have changed since we last saw them, and those are asked for in full */
async function learnChanges(r: Round, rows: (FeedOrder | null)[]): Promise<void> {
  const { s } = r, now = +r.now(), here = rows.map(x => ({ x, ref: plainRef(x?.id), at: feverMoment(x?.updated_date_utc) }))
  const refs = here.flatMap(h => h.ref ?? []), kept = new Map<string, number>(), ids = new Set(s.ids), odd: (FeedOrder | null)[] = []
  for (let i = 0; i < refs.length; i += 1000)
    for (const k of await r.db.query<{ ref: string; changed_at: Date }>(sql`select ref, changed_at from fever_orders where org_id = ${r.orgId} and via = 'feed' and changed_at is not null and ref in ${sql.in(refs.slice(i, i + 1000))}`)) kept.set(k.ref, +k.changed_at)
  for (const { x, ref, at } of here) {
    // (a day that has not come yet would push the mark into the future, and no change would ever be seen again)
    if (at && Math.min(+at, now) > Date.parse(s.newest ?? midnight('1970-01-01'))) s.newest = iso(Math.min(+at, now))
    if (ref && at && (kept.get(ref) ?? -1) >= +at) continue
    if (ref && /^\d{1,15}$/.test(ref)) ids.add(ref)
    else odd.push(x)
  }
  s.ids = [...ids]
  if (odd.length) await save(r, odd)   // without a number nobody can ask for it: it is taken as it is, or named
}

// ---- which days come next ----

function nextDays(r: Round): Days {
  const { f, s } = r, days = (by: Days['by'], from: string, to: string): Days => ({ by, from, to, until: to, plans: null, read: false })
  if (s.past) { const to = addDays(f.loaded_to!, 7); return days('CREATED_DATE_UTC', midnight(f.loaded_to!), midnight(to < s.past ? to : s.past)) }
  s.newest = null
  return days('UPDATED_DATE_UTC', iso(+(f.newest_at ?? r.now()) - DAY), iso(r.now()))
}

/** these days are in. true: so is everything */
async function finish(r: Round): Promise<boolean> {
  const { f, s } = r, d = s.days!, past = d.by === 'CREATED_DATE_UTC'
  s.each = MOST_IDS
  if (d.plans && d.plans.length > 1) s.days = { ...d, plans: d.plans.slice(1), read: false }
  else if (d.to < d.until) s.days = { ...d, from: d.to, to: iso(Math.min(Date.parse(d.until), 2 * Date.parse(d.to) - Date.parse(d.from))), plans: null, read: false }
  else {
    // only now the mark moves, and it moves by fever's clock, never by ours
    s.days = null
    if (past) { f.loaded_to = d.until.slice(0, 10); if (f.loaded_to >= s.past!) s.past = null }
    else { if (s.newest && Date.parse(s.newest) > +(f.newest_at ?? 0)) f.newest_at = new Date(s.newest); f.last_ok_at = r.now() }
    await keep(r)
    await dropCovered(r.db, r.orgId)
    return !past
  }
  await keep(r)
  return false
}

// ---- a step ----

/** there is nothing to do, or nothing may be done: the answer without asking fever. null: there is something to do */
function resting(f: FeedRow | undefined, at: Date, o: StepOptions): FeverStep | null {
  const s = f?.step as Partial<Stand> | null | undefined, wait = s?.wait ? Date.parse(s.wait) - +at : 0, stop = s?.stopped
  if (wait > 0) return { ...QUIET, more: wait <= MOST_WAIT, words: wait <= MOST_WAIT ? SAID.too_many : LONG_WAIT, error: 'too_many' }
  if (o.pressed || o.first_day) return null
  if (!f?.first_day) return QUIET   // the page asks from which day on. Before somebody has answered, nobody asks fever for anything
  if (stop && (stop.error === 'no_answer' ? +at < Date.parse(stop.at) + PAUSE_MS : iso(at).slice(0, 10) === stop.at.slice(0, 10))) return { ...QUIET, error: stop.error }
  return s?.past || s?.days || !f.last_ok_at || +at - +f.last_ok_at >= FRESH_MS ? null : QUIET
}

function begin(r: Round, o: StepOptions): void {
  const { f } = r, today = iso(r.now()).slice(0, 10)
  r.s.stopped = null
  // a round begins. With the button it asks for everything once more: fever may show us its desk by now
  if (!r.s.past && !r.s.days) { r.s.fresh = r.s.changed = 0; if (o.pressed) f.without = [] }
  const first = o.first_day && (!f.first_day || o.first_day < f.first_day) ? o.first_day : f.first_day ? null : addDays(today, -365)
  if (!first) return
  // an earlier day than before begins the past again. What is in already is found to be the same
  f.first_day = f.loaded_to = first
  f.newest_at ??= r.now()
  const { saved, learned, minute, odd } = r.s
  r.s = { ...BEGIN, saved, learned, minute, odd, past: first < today ? today : null }
}

/** the last day of the past that is in: "7 march 2027" */
const lastIn = (f: FeedRow): string | null => (f.loaded_to! > f.first_day! ? longDate(addDays(f.loaded_to!, -1), 'en').replace(/^\S+ /, '').toLowerCase() : null)
const pastWords = (f: FeedRow): string => { const day = lastIn(f); return `loading the past${day ? `: done up to ${day}` : ''}. it goes on while this page is open, and again every day.` }
function progress({ f, s }: Round): string {
  const pages = s.search?.pages?.length ?? 0, n = s.asked.length + s.ids.length
  return s.past ? pastWords(f) : pages > 1 ? `page ${s.search!.page + 1} of ${pages}…` : s.days?.read && n ? `asking for ${number(n)} changed order${n === 1 ? '' : 's'}…` : ASKING
}

async function halted(r: Round, { why, final }: Halt): Promise<FeverStep> {
  const { f, s } = r, answer = (more: boolean, words: string, error: FeverError | null): FeverStep => ({ more, words, fresh: s.fresh, changed: s.changed, error })
  // (what is written down may be somebody else's by now)
  const note = () => keep(r).catch(e => { if (!(e instanceof Halt)) throw e })
  if (why === 'time') { await note(); return answer(true, progress(r), null) }
  // no answer: the same again with the next step, and after the third time a rest. Everything else but a short wait is for a person to look at
  if (final || (why === 'no_answer' ? ++s.fails >= 3 : why !== 'too_many')) { s.fails = 0; s.stopped = { error: why, at: iso(r.now()) } }
  f.last_error = why
  await note()
  const long = why === 'too_many' && Date.parse(s.wait!) - +r.now() > MOST_WAIT
  return answer(!s.stopped && !long, long ? LONG_WAIT : why === 'no_answer' && s.missing ? NOT_ALL : SAID[why], why)
}

/** does as much as fits into ten seconds, writes down where it stands, and says whether there is more */
export async function feverStep(db: Db, config: Config, now: () => Date, o: StepOptions = {}): Promise<FeverStep> {
  const org = config.fever ? await feedCompany(db, config) : undefined
  if (!config.fever || !org) return QUIET
  const at = now(), rest = resting(await feedRow(db, org.id), at, o)
  if (rest) return rest
  const busy = new Date(+at + LEASE_MS)
  const f = await db.one<FeedRow>(sql`insert into fever_feed (org_id, busy_until) values (${org.id}, ${busy}) on conflict (org_id) do update set busy_until = excluded.busy_until
    where fever_feed.busy_until is null or fever_feed.busy_until <= ${at} returning first_day, loaded_to, newest_at, step, busy_until, last_ok_at, last_error, without`)
  if (!f) return { ...QUIET, more: true, words: ASKING }   // somebody else is asking
  const r: Round = { db, orgId: org.id, sign: config.fever, ask: o.ask ?? askFever, wait: o.wait ?? sleep, now, began: +at, ms: o.ms ?? STEP_MS, busy, f, s: structuredClone({ ...BEGIN, ...f.step }) }
  try {
    const done = resting(f, at, o)   // they may have finished between the two looks
    if (done) return done
    begin(r, o)
    await keep(r)
    for (;;) {
      const { s } = r
      s.days ??= nextDays(r)
      if (s.search) await fetchPage(r)
      else if (!s.days.read || s.asked.length || s.ids.length) await startSearch(r)
      else if (await finish(r)) break
    }
    const { fresh, changed } = r.s
    return { more: false, words: fresh || changed ? `done: ${number(fresh)} new order${fresh === 1 ? '' : 's'}, ${number(changed)} changed.` : 'done: nothing new.', fresh, changed, error: null }
  } catch (e) {
    if (!(e instanceof Halt)) throw e
    return await halted(r, e)
  } finally {
    await db.run(sql`update fever_feed set busy_until = null where org_id = ${org.id} and busy_until = ${r.busy}`)
  }
}

/** how it stands, for the fever page: what is still to come, and what could not be read */
export function feedStands(f: FeedRow): string | null {
  const s = f.step as Partial<Stand> | null, odd = s?.odd ?? [], said: string[] = []
  if (s?.past && !s.stopped) said.push(pastWords(f))
  else if (s?.past && lastIn(f)) said.push(`what fever sold up to ${lastIn(f)} is in. the rest is still missing.`)   // nobody goes on until the error is gone, and the page says which
  if (s?.missing) said.push(`fever says it has ${number(s.missing.rows)} orders for these days and sent ${number(s.missing.seen)}. what came is in, and we ask again.`)
  if (odd.length) said.push(`something was left out of ${odd.length === MOST_ODD ? 'more than ' : ''}${number(odd.length)} order${odd.length === 1 ? '' : 's'}. ${odd.slice(-3).map(x => `${x.ref ? `order ${x.ref}` : 'an order'}: ${x.reason}`).join('. ')}.`)
  return said.join(' ') || null
}

/** step after step until there is no more: for the daily call, and every hour on an own server. ms: no request is begun later than this after the call */
export async function latestFever(db: Db, config: Config, ms = HOUR / 2): Promise<void> {
  const began = Date.now(), left = (): number => began + ms - Date.now()
  while (left() > 0) {
    const from = Date.now(), step = await feverStep(db, config, () => new Date(), { ms: Math.min(STEP_MS, left()) })
    if (!step.more) return
    // somebody else is asking, or fever said wait: not faster than a page asks
    if (Date.now() - from < 5_000) await sleep(Math.max(0, Math.min(5_000, left())))
  }
}
