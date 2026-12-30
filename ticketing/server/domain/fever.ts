import type { FeverError, FeverFileCheck, FeverFileInput, FeverFileRow, FeverOrderIn, FeverPage, FeverShowRow, FeverTicketIn } from '../../shared/api-marketing'
import { codeFromScan } from '../../shared/codes'
import { clock, shortDate } from '../../shared/format'
import { holdsAddress } from '../../shared/link-words'
import type { Config } from '../config'
import { sql, type Db, type Sql } from '../db/index'
import { keyedHash } from '../lib/crypto'
import { conflict, notFound, type Ctx } from '../lib/http'
import { newId } from '../lib/ids'
import { addDays, daysBetween, isDate, isTime, todayIn, utcToZoned } from '../lib/tz'
import { audit } from './audit'
import { allRuns, runById, runState } from './catalog'
import { losesSome, numbersFor, onlySaid, otherCodes, otherSale, plainNumber, sameEvent, sameTickets, withOthers, type KeptSale, type ListEvent, type Seen } from './fever-list'
import { bookingMoney, moneyOrder, saysNoAmount, saysNoFee, type KeptTicket } from './fever-money'
import { MOST_AMOUNT, plainName, plainRef, plainShowRef, plainText, type Odd } from './fever-read'
import { addressKey } from './ratelimit'
import { cleanSite, cleanWord } from './source'

// Fever's sales in tables of their own. A file and the feed fill them through the same function, and nothing here ever touches an order or a place of our shop.
// Kept are numbers, words and money. No name, no email address, no phone number; the code of a ticket only as a hash.

/** so many orders go in with one transaction, and in one request from the browser */
export const MOST_ORDERS = 500
/** as many left-out rows are kept with a file. The count goes on */
const MOST_PROBLEMS = 500
/** so many events can have an order of the same number */
const MOST_EVENTS = 20

export type FeverFrom = { via: 'feed' } | { via: 'file'; file_id: string }
/** odd: what was left out, by the number of its order */
export interface Saved extends FeverFileCheck { odd: Odd[] }

/** one at a time for a company: two files, or a file and the feed, that write the same booking would each work it out without the other's half */
const oneAtATime = (tx: Db, orgId: string) => tx.run(sql`select pg_advisory_xact_lock(hashtext(${`fever:${orgId}`}))`)

// ---- saving ----

type OrderRow = Omit<FeverOrderIn, 'show' | 'tickets' | 'paid_back'> & { show_id: string; paid_back: { at: string; amount: number }[] }
type KeptOrder = Omit<OrderRow, 'sold_at' | 'changed_at'> & { id: string; via: 'feed' | 'file'; is_example: boolean; sold_at: Date; changed_at: Date | null; show_ref: string; run_id: string | null }
type KeptLine = FeverTicketIn & { order_id: string }
const ORDER = ['show_id', 'parent_ref', 'sold_at', 'currency', 'source', 'medium', 'campaign', 'content', 'term', 'site', 'channel', 'own_shop', 'promo', 'news', 'paid'] as const
const TICKET = ['name', 'kind', 'free', 'qty', 'price', 'discount', 'fee', 'visit_date', 'visit_time', 'state', 'door_code'] as const
/** the same text for what is kept and for what would be written, so that the two can be compared */
const orderText = (o: OrderRow | KeptOrder): string => JSON.stringify([...ORDER.map(k => (o[k] as unknown) instanceof Date ? (o[k] as unknown as Date).toISOString() : o[k]), ...o.paid_back.map(b => `${new Date(b.at).toISOString()} ${b.amount}`).sort()])
const ticketText = (t: FeverTicketIn): string => JSON.stringify(TICKET.map(k => t[k]))
const time = (at: Date | string | null): number => (at === null ? 0 : +new Date(at))

/**
 * A file can say how much went back without saying when. What we knew before keeps its day, and the rest counts from the day we first hear of it:
 * the order's last change, when that is told, else today
 */
function withDays(back: FeverOrderIn['paid_back'], kept: { at: string; amount: number }[], first: string): { at: string; amount: number }[] {
  const out = back.flatMap(b => (b.at === null || b.amount <= 0 ? [] : [{ at: b.at, amount: b.amount }])), old = kept.map(b => ({ ...b }))
  for (const b of out) { const i = old.findIndex(k => k.amount === b.amount && time(k.at) === time(b.at)); if (i >= 0) old.splice(i, 1) }
  let left = back.reduce((n, b) => n + (b.at === null ? Math.max(0, b.amount) : 0), 0)
  for (const k of old) { const n = Math.min(k.amount, left); if (n > 0) { const same = out.find(b => time(b.at) === time(k.at)); if (same) same.amount += n; else out.push({ at: k.at, amount: n }); left -= n } }
  return left > 0 ? [...out, { at: first, amount: left }] : out
}
/** the same order twice in one set, for example on two pages: the later state counts, and tickets that only one of the two holds are kept */
function oncePerNumber(orders: FeverOrderIn[]): FeverOrderIn[] {
  const out = new Map<string, FeverOrderIn>()
  for (const o of orders) {
    const was = out.get(o.ref), [older, newer] = was && time(was.changed_at) > time(o.changed_at) ? [o, was] : [was, o]
    out.set(o.ref, older ? { ...newer, tickets: [...new Map([...older.tickets, ...newer.tickets].map(t => [t.ref, t])).values()] } : o)
  }
  return [...out.values()]
}

interface Show { id: string; ref: string; run_id: string | null; currency: string | null }
/** what fever's own answers cover: sales on these days, of these events and of every other event that is the same exhibition of ours */
interface Covered { from: number; to: number; shows: Set<string>; runs: Set<string> }
async function covered(tx: Db, orgId: string): Promise<Covered | null> {
  const f = await tx.one<{ first_day: string | null; loaded_to: string | null; last_ok_at: Date | null; past: string | null }>(sql`select first_day, loaded_to, last_ok_at, step->>'past' as past from fever_feed where org_id = ${orgId}`)
  if (!f?.first_day || !f.loaded_to) return null
  const known = await tx.query<{ id: string; run_id: string | null }>(sql`select w.id, w.run_id from fever_shows w where w.org_id = ${orgId} and exists (select 1 from fever_orders o where o.show_id = w.id and o.via = 'feed')`)
  // once the past is in, the changes bring everything up to the last good answer
  const to = f.past === null && f.last_ok_at ? Math.max(+f.last_ok_at, Date.parse(f.loaded_to)) : Date.parse(f.loaded_to)
  return { from: Date.parse(f.first_day), to, shows: new Set(known.map(w => w.id)), runs: new Set(known.flatMap(w => w.run_id ?? [])) }
}
const covers = (c: Covered, show: { id: string | null; run_id: string | null }, sold: number): boolean =>
  sold >= c.from && sold < c.to && ((!!show.id && c.shows.has(show.id)) || (!!show.run_id && c.runs.has(show.run_id)))

/** the values the database takes are known (2xxxx: this value is not one of them). Anything else is no fault of the order: a lost connection, or two transactions in each other's way */
const refused = (e: unknown): boolean => /^2[1-3]/.test((e as { code?: string } | null)?.code ?? '')

/**
 * Adds and changes orders, 500 at most, all in one transaction. When the database refuses the set, it goes in by halves and in the end one by one, so that a single
 * strange order is left out and named and the others are kept. dry: only counts. runs: for a dry count, which exhibition staff have just chosen for an event.
 */
export async function saveFeverOrders(db: Db, orgId: string, orders: FeverOrderIn[], from: FeverFrom, now: Date, o: { dry?: boolean; runs?: Map<string, string | null> } = {}): Promise<Saved> {
  const key = await addressKey(db), list = oncePerNumber(orders).map(x => ({ ...x, tickets: x.tickets.map(t => ({ ...t, door_code: doorHash(key, t.door_code) })) }))
  if (o.dry) return putOrders(db, orgId, list, from, now, o.runs ?? new Map(), true)
  return db.tx(async tx => {
    await oneAtATime(tx, orgId)
    const put = async (some: FeverOrderIn[]): Promise<Saved> => {
      if (!some.length) return nothing()
      await tx.exec('savepoint fever_set')
      try {
        const saved = await putOrders(tx, orgId, some, from, now, new Map(), false)
        await tx.exec('release savepoint fever_set')
        return saved
      } catch (e) {
        if (!refused(e)) throw e
        await tx.exec('rollback to savepoint fever_set; release savepoint fever_set')
        if (some.length === 1) return { ...nothing(), orders: 1, odd: [{ ref: some[0].ref, reason: 'our database does not take one of its amounts or words' }] }
        const half = Math.ceil(some.length / 2)
        return added(await put(some.slice(0, half)), await put(some.slice(half)))
      }
    }
    return put(list)
  })
}
const nothing = (): Saved => ({ orders: 0, fresh: 0, changed: 0, same: 0, from_feed: 0, fewer: 0, other: 0, again: 0, again_in: null, odd: [] })
const added = (a: Saved, b: Saved): Saved => ({
  orders: a.orders + b.orders, fresh: a.fresh + b.fresh, changed: a.changed + b.changed, same: a.same + b.same, from_feed: a.from_feed + b.from_feed,
  fewer: a.fewer + b.fewer, other: a.other + b.other, again: a.again + b.again, again_in: a.again_in ?? b.again_in, odd: [...a.odd, ...b.odd],
})
/** the code at fever's door opens that door, so only its hash is kept: with the key of this installation, and written the way our own scanner writes a code */
export const doorHash = (key: string, code: string | null): string | null => { const s = code ? codeFromScan(code) : ''; return s ? keyedHash(key, s) : null }

/** one set. Each step is one statement for all of it, because every statement travels to the database and back */
async function putOrders(tx: Db, orgId: string, list: FeverOrderIn[], from: FeverFrom, now: Date, runs: Map<string, string | null>, dry: boolean): Promise<Saved> {
  const out: Saved = { ...nothing(), orders: list.length }, file = from.via === 'file'
  if (!list.length) return out
  const shows = await showsOf(tx, orgId, list, !file, dry), showOf = (o: FeverOrderIn): Show => shows.get(o.show.ref) ?? { id: '', ref: o.show.ref, run_id: null, currency: null }
  const eventOf = (o: FeverOrderIn): ListEvent => { const { id, ref, run_id } = showOf(o); return { id, ref, run_id: runs.get(ref) ?? run_id } }
  const read = (refs: string[]) => tx.query<KeptOrder>(sql`select o.id, o.via, o.is_example, o.ref, o.show_id, w.ref as show_ref, w.run_id, o.parent_ref, o.sold_at, o.currency, o.source, o.medium, o.campaign, o.content, o.term, o.site, o.channel, o.own_shop,
      o.promo, o.news, o.paid, o.paid_back, o.changed_at from fever_orders o join fever_shows w on w.id = o.show_id where o.org_id = ${orgId} and o.ref in ${sql.in([...new Set(refs)])}`)
  const kept = new Map((await read(list.flatMap(o => (file ? [o.ref, plainNumber(o.ref), `${plainNumber(o.ref)}+2`] : [o.ref])))).map(k => [k.ref, k]))
  // a number that stands for two events: all its orders have to be here to say which of them one is
  const shared = !file ? [] : list.filter(o => {
    const n = plainNumber(o.ref), k = kept.get(n)
    return o.ref !== n || kept.has(`${n}+2`) || (k && k.via === 'file' && !k.is_example && !sameEvent(k, eventOf(o)))
  }).map(o => plainNumber(o.ref))
  if (shared.length) for (const k of await read(shared.flatMap(ref => Array.from({ length: MOST_EVENTS - 1 }, (_, i) => `${ref}+${i + 2}`)))) kept.set(k.ref, k)
  const examples = [...kept.values()].filter(k => k.is_example)   // an invented sale with this number makes room for the real one
  for (const k of examples) kept.delete(k.ref)
  if (examples.length && !dry) await tx.run(sql`delete from fever_orders where id in ${sql.in(examples.map(k => k.id))}`)
  const lines = new Map<string, Map<string, KeptLine>>()
  if (kept.size) for (const t of await tx.query<KeptLine>(sql`select order_id, ref, name, kind, free, qty, price, discount, fee, visit_date, visit_time, state, door_code from fever_tickets where order_id in ${sql.in([...kept.values()].map(k => k.id))}
    order by length(ref), ref`)) lines.set(t.order_id, (lines.get(t.order_id) ?? new Map()).set(t.ref, t))
  const cover = file ? await covered(tx, orgId) : null
  const saleOf = (k: KeptOrder): KeptSale => ({ ...k, tickets: [...(lines.get(k.id)?.values() ?? [])] }), numbers = shared.length ? numbersFor(list, [...kept.values()].map(saleOf), eventOf) : null

  if (numbers) list = list.map(o => ({ ...o, ref: numbers.get(o)! }))
  const recoded = file ? otherCodes(list, new Map(list.flatMap(o => { const k = kept.get(o.ref); return k ? [[o, saleOf(k)]] : [] }))) : null

  const rows: (OrderRow & { id: string })[] = [], tickets: KeptLine[] = [], emptied: string[] = [], fresh: FeverOrderIn[] = [], known: string[] = [], settle = new Set<string>()
  for (let o of list) {
    const was = kept.get(o.ref), show = showOf(o)
    // the feed knows better than a file, also when the file writes the numbers in another way
    if (file && (was?.via === 'feed' || (cover && covers(cover, eventOf(o), time(o.sold_at))))) { out.from_feed++; continue }
    if (show.currency && show.currency !== o.currency) out.odd.push({ ref: o.ref, reason: 'it was paid in another currency than the exhibition has: its tickets count, its money does not' })
    if (was?.changed_at && o.changed_at && time(o.changed_at) < time(was.changed_at)) { out.same++; continue }
    if (file && was) {
      const sale = saleOf(was)
      if (otherSale(sale, o)) out.other++
      else if (!recoded!.has(o)) { o = withOthers(o, sale); if (losesSome(o, sale)) out.fewer++ }
    }
    const { show: _, tickets: theirs, paid_back, ...rest } = o
    const row: OrderRow = { ...rest, show_id: show.id, paid_back: withDays(paid_back, was?.paid_back ?? [], o.changed_at ?? now.toISOString()) }
    // An answer of the feed can hold only some of an order's tickets, so it never takes one away. The tickets of a file have no numbers of fever's: they all make room for
    // those that are known now, also when the feed brings the order for the first time
    const had = (was && lines.get(was.id)) ?? new Map<string, KeptLine>(), whole = file || was?.via === 'file'
    const differs = !was || was.via !== from.via || orderText(row) !== orderText(was) || (whole && had.size !== theirs.length) || theirs.some(t => { const h = had.get(t.ref); return !h || ticketText(h) !== ticketText(t) })
    out[!was ? 'fresh' : differs ? 'changed' : 'same']++
    if (was) known.push(was.id); else fresh.push(o)
    if (dry || (!differs && time(row.changed_at) === time(was!.changed_at))) continue
    const id = was?.id ?? newId('fvo')
    rows.push({ ...row, id })
    if (!differs) continue   // only fever's own mark of the last change has moved
    if (was && whole) emptied.push(id)
    tickets.push(...theirs.map(t => ({ ...t, order_id: id })))
    settle.add(o.ref)
    if (was?.parent_ref && was.parent_ref !== o.parent_ref) settle.add(was.parent_ref)
  }
  if (dry && file) return { ...out, ...await inAlready(tx, orgId, fresh, known, eventOf) }
  if (!rows.length) return out
  await tx.run(sql`insert into fever_orders (id, org_id, show_id, via, file_id, ref, parent_ref, sold_at, currency, source, medium, campaign, content, term, site, channel, own_shop, promo, news, paid, paid_back, changed_at, got)
    select x.id, ${orgId}, x.show_id, ${from.via}, ${from.via === 'file' ? from.file_id : null}, x.ref, x.parent_ref, x.sold_at, x.currency, x.source, x.medium, x.campaign, x.content, x.term, x.site, x.channel, x.own_shop, x.promo, x.news, x.paid, x.paid_back, x.changed_at, ${now}::timestamptz
    from jsonb_to_recordset(${sql.json(rows)}) as x(id text, show_id text, ref text, parent_ref text, sold_at timestamptz, currency text, source text, medium text, campaign text, content text, term text, site text, channel text,
      own_shop boolean, promo text, news boolean, paid int, paid_back jsonb, changed_at timestamptz)
    on conflict (org_id, ref) do update set show_id = excluded.show_id, via = excluded.via, parent_ref = excluded.parent_ref, sold_at = excluded.sold_at, currency = excluded.currency, source = excluded.source, medium = excluded.medium,
      campaign = excluded.campaign, content = excluded.content, term = excluded.term, site = excluded.site, channel = excluded.channel, own_shop = excluded.own_shop, promo = excluded.promo, news = excluded.news, paid = excluded.paid,
      paid_back = excluded.paid_back, changed_at = excluded.changed_at, got = excluded.got`)
  if (emptied.length) await tx.run(sql`delete from fever_tickets where order_id in ${sql.in(emptied)}`)
  // empty values are written too: a scan at fever's door can be undone
  if (tickets.length) await tx.run(sql`insert into fever_tickets (order_id, ref, org_id, name, kind, free, qty, price, discount, fee, visit_date, visit_time, state, door_code)
    select x.order_id, x.ref, ${orgId}, x.name, x.kind, x.free, x.qty, x.price, x.discount, x.fee, x.visit_date, x.visit_time, x.state, x.door_code
    from jsonb_to_recordset(${sql.json(tickets)}) as x(order_id text, ref text, name text, kind text, free boolean, qty int, price int, discount int, fee int, visit_date text, visit_time text, state text, door_code text)
    on conflict (order_id, ref) do update set name = excluded.name, kind = excluded.kind, free = excluded.free, qty = excluded.qty, price = excluded.price, discount = excluded.discount, fee = excluded.fee,
      visit_date = excluded.visit_date, visit_time = excluded.visit_time, state = excluded.state, door_code = excluded.door_code`)
  // the event's currency is the one most of its orders have, as long as nobody has said which exhibition it is
  const open = [...shows.values()].filter(w => !w.run_id).map(w => w.id)
  if (open.length) await tx.run(sql`update fever_shows w set currency = c.currency
    from (select distinct on (show_id) show_id, currency from fever_orders where show_id in ${sql.in(open)} group by show_id, currency order by show_id, count(*) desc, currency) c where c.show_id = w.id and w.currency is distinct from c.currency`)
  await settleFever(tx, orgId, [...settle])
  return out
}

/**
 * How many of these new orders seem to be in already under another number. That is so when a list was loaded with a wrong column as its order number, and comes again with the right one:
 * the same event, the same moments, and at each of them as many of every ticket. Where a list knows only days many sales look alike, and the next page of a list begins with the day on which
 * the last one ended. So most of the moments that both have must be alike, and one alone says nothing, unless it is all of this list or all that the other file brought.
 * known: the orders this list knows by their number. They are none of the new ones
 */
async function inAlready(tx: Db, orgId: string, fresh: FeverOrderIn[], known: string[], eventOf: (o: FeverOrderIn) => ListEvent): Promise<Pick<Saved, 'again' | 'again_in'>> {
  const there = new Map<string, (Seen & { id: string; file: string | null; brought: number | null })[]>(), at = (event: string | null, sold: Date | string): string => `${event} ${time(sold)}`
  if (fresh.length) for (const k of await tx.query<Seen & { id: string; show_id: string; run_id: string | null; sold_at: Date; file: string | null; brought: number | null }>(sql`
    select o.id, o.show_id, w.run_id, o.sold_at, t.name, t.qty, t.visit_date, t.door_code, f.filename as file, f.fresh as brought
    from fever_orders o join fever_shows w on w.id = o.show_id join fever_tickets t on t.order_id = o.id left join fever_files f on f.id = o.file_id
    where o.org_id = ${orgId} and o.via = 'file' and not o.is_example and o.sold_at in ${sql.in([...new Set(fresh.map(o => o.sold_at))])} ${known.length ? sql`and o.id not in ${sql.in(known)}` : sql``}
    order by f.created_at desc nulls last`))
    for (const event of [k.show_id, k.run_id]) if (event) push(there, at(event, k.sold_at), k)
  const moments = new Map<string, FeverOrderIn[]>()
  for (const o of fresh) { const e = eventOf(o), key = [at(e.id, o.sold_at), at(e.run_id, o.sold_at)].find(k => there.has(k)); if (key) push(moments, key, o) }
  const alike = [...moments].filter(([key, orders]) => sameTickets(orders.flatMap(o => o.tickets), there.get(key)!)), again = alike.flatMap(([, orders]) => orders), before = alike.flatMap(([key]) => there.get(key)!)
  const whole = again.length === fresh.length || new Set(before.map(t => t.id)).size === before[0]?.brought
  return alike.length * 2 > moments.size && (alike.length > 1 || whole) ? { again: again.length, again_in: before[0].file } : { again: 0, again_in: null }
}

/** the events of these orders. One we have not seen gets a row; the feed also brings name, city and time zone up to date. currency: only once it is an exhibition of ours */
async function showsOf(tx: Db, orgId: string, orders: FeverOrderIn[], feed: boolean, dry: boolean): Promise<Map<string, Show>> {
  const news = new Map<string, FeverOrderIn['show']>()
  for (const o of orders) { const was = news.get(o.show.ref); news.set(o.show.ref, { ...o.show, city: o.show.city ?? was?.city ?? null, timezone: o.show.timezone ?? was?.timezone ?? null }) }
  if (!dry) await tx.run(sql`insert into fever_shows (id, org_id, ref, name, city, timezone) values ${sql.rows([...news.values()].map(w => [newId('fvs'), orgId, w.ref, w.name, w.city, w.timezone]))}
    on conflict (org_id, ref) do ${feed ? sql`update set name = excluded.name, city = coalesce(excluded.city, fever_shows.city), timezone = coalesce(excluded.timezone, fever_shows.timezone), is_example = false
      where (fever_shows.name, fever_shows.city, fever_shows.timezone, fever_shows.is_example) is distinct from (excluded.name, coalesce(excluded.city, fever_shows.city), coalesce(excluded.timezone, fever_shows.timezone), false)` : sql`update set is_example = false where fever_shows.is_example`}`)
  const rows = await tx.query<Show>(sql`select w.id, w.ref, w.run_id, v.currency from fever_shows w left join runs r on r.id = w.run_id and r.org_id = w.org_id left join venues v on v.id = r.venue_id
    where w.org_id = ${orgId} and w.ref in ${sql.in([...news.keys()])}`)
  return new Map(rows.map(w => [w.ref, w]))
}

// ---- which orders are one booking, and what it brought ----

const EPOCH = '1970-01-01'
const push = <T>(m: Map<string, T[]>, key: string, x: T): void => { const l = m.get(key); if (l) l.push(x); else m.set(key, [x]) }
/** works out every booking these orders belong to and writes taken, fee, back, tickets, lines, differs, no_amount and first_id */
export async function settleFever(tx: Db, orgId: string, refs: string[]): Promise<void> {
  for (let i = 0; i < refs.length; i += MOST_ORDERS) await settle(tx, orgId, refs.slice(i, i + MOST_ORDERS))
}
async function settle(tx: Db, orgId: string, refs: string[]): Promise<void> {
  // At fever a change of day makes a new order that points back to the old one. "union", not "union all": orders that point at each other in a ring must end
  const orders = await tx.query<{ id: string; ref: string; parent_ref: string | null; sold_at: Date; paid: number | null; paid_back: { at: string; amount: number }[]; zone: string; foreign: boolean }>(sql`
    with recursive up as (
      select id, ref, parent_ref from fever_orders where org_id = ${orgId} and ref in ${sql.in(refs)}
      union select p.id, p.ref, p.parent_ref from up join fever_orders p on p.org_id = ${orgId} and p.ref = up.parent_ref),
    down as (
      select id, ref, parent_ref from up
      union select k.id, k.ref, k.parent_ref from down join fever_orders k on k.org_id = ${orgId} and k.parent_ref = down.ref)
    select o.id, o.ref, o.parent_ref, o.sold_at, o.paid, o.paid_back, coalesce(v.timezone, w.timezone, 'UTC') as zone, coalesce(o.currency <> v.currency, false) as foreign
    from down join fever_orders o on o.id = down.id join fever_shows w on w.id = o.show_id left join runs r on r.id = w.run_id left join venues v on v.id = r.venue_id`)
  if (!orders.length) return
  const lines = new Map<string, KeptTicket[]>()
  for (const t of await tx.query<KeptTicket & { order_id: string }>(sql`select order_id, price, discount, fee, qty, state, kind, free from fever_tickets where order_id in ${sql.in(orders.map(o => o.id))}`))
    push(lines, t.order_id, t)

  const byRef = new Map(orders.map(o => [o.ref, o])), head = new Map(orders.map(o => [o.ref, o.ref]))
  const top = (ref: string): string => { let at = ref; while (head.get(at) !== at) at = head.get(at)!; head.set(ref, at); return at }
  for (const o of orders) if (o.parent_ref && byRef.has(o.parent_ref)) head.set(top(o.ref), top(o.parent_ref))
  const bookings = new Map<string, typeof orders>()
  for (const o of orders) push(bookings, top(o.ref), o)

  const day = (at: Date | string, zone: string): number => daysBetween(EPOCH, utcToZoned(new Date(at), zone).date), sum = (l: KeptTicket[]): number => l.reduce((n, t) => n + t.qty, 0)
  const results: { id: string; first_id: string | null; taken: number; fee: number | null; back: { day: string; amount: number }[]; tickets: number; lines: number; differs: boolean; no_amount: boolean }[] = []
  for (const booking of bookings.values()) {
    const list = booking.sort((a, b) => +a.sold_at - +b.sold_at || (a.ref < b.ref ? -1 : 1)), kept = list.map(o => lines.get(o.id) ?? [])
    const money = bookingMoney(list.map((o, i) => moneyOrder({ id: o.id, ref: o.ref, parent_ref: o.parent_ref, paid: o.paid, day: day(o.sold_at, o.zone), back: o.paid_back.map(b => ({ day: day(b.at, o.zone), amount: b.amount })) }, kept[i])))
    const sold = kept.flat().filter(t => !t.free && t.state !== 'moved' && t.kind !== 'fee'), any = sold.length > 0
    // euros cannot be added to dollars: whoever paid in another currency than the exhibition's still comes, and what they paid is in no sum
    const foreign = list.some(o => o.foreign)
    list.forEach((o, i) => results.push(i ? { id: o.id, first_id: list[0].id, taken: 0, fee: 0, back: [], tickets: 0, lines: 0, differs: false, no_amount: false } : {
      id: o.id, first_id: null, taken: foreign ? 0 : money.taken, fee: foreign || saysNoFee(kept.flat()) ? null : money.fee, back: foreign ? [] : money.back.map(b => ({ day: addDays(EPOCH, b.day), amount: b.amount })),
      tickets: sum(sold.filter(t => t.kind === 'ticket')), lines: sum(sold), differs: any && !foreign && money.differs,
      // on an order that took another one's place "nothing paid" only means nothing more
      no_amount: any && (foreign || list.every((x, n) => saysNoAmount(n && !x.paid ? null : x.paid, kept[n]))),
    }))
  }
  await tx.run(sql`update fever_orders o set first_id = x.first_id, taken = x.taken, fee = x.fee, back = x.back, tickets = x.tickets, lines = x.lines, differs = x.differs, no_amount = x.no_amount
    from jsonb_to_recordset(${sql.json(results)}) as x(id text, first_id text, taken int, fee int, back jsonb, tickets int, lines int, differs boolean, no_amount boolean)
    where o.id = x.id and (o.first_id, o.taken, o.fee, o.back, o.tickets, o.lines, o.differs, o.no_amount) is distinct from (x.first_id, x.taken, x.fee, x.back, x.tickets, x.lines, x.differs, x.no_amount)`)
}

/** takes orders away. What is left of their bookings is worked out again */
async function dropOrders(tx: Db, orgId: string, which: Sql): Promise<number> {
  const gone = await tx.query<{ ref: string; parent_ref: string | null }>(sql`delete from fever_orders o where o.org_id = ${orgId} and ${which} returning o.ref, o.parent_ref`)
  if (!gone.length) return 0
  const refs = gone.map(o => o.ref), left: string[] = gone.flatMap(o => o.parent_ref ?? [])
  for (let i = 0; i < refs.length; i += MOST_ORDERS) left.push(...(await tx.query<{ ref: string }>(sql`select ref from fever_orders where org_id = ${orgId} and parent_ref in ${sql.in(refs.slice(i, i + MOST_ORDERS))}`)).map(o => o.ref))
  await settleFever(tx, orgId, [...new Set(left)])
  return gone.length
}
/**
 * Orders from files that fever's own answers cover by now go: the same exhibition, sold on a day that is loaded. A file may write the numbers in another way than the feed,
 * and then a sale would count twice. Called after each part of the past, after each look for changes, and when an event gets its exhibition
 */
export async function dropCoveredFiles(tx: Db, orgId: string): Promise<number> {
  const c = await covered(tx, orgId)
  if (!c || (!c.shows.size && !c.runs.size)) return 0
  return dropOrders(tx, orgId, sql`o.via = 'file' and not o.is_example and o.sold_at >= ${new Date(c.from)}::timestamptz and o.sold_at < ${new Date(c.to)}::timestamptz
    and o.show_id in (select id from fever_shows where org_id = ${orgId} and (id in ${sql.in([...c.shows])} or run_id in ${sql.in([...c.runs])}))`)
}
/** after each good answer of the feed, in a transaction of its own */
export const dropCovered = (db: Db, orgId: string): Promise<number> => db.tx(async tx => { await oneAtATime(tx, orgId); return dropCoveredFiles(tx, orgId) })

/** a table that has just been filled has no statistics yet, and then the database takes minutes for what is a tenth of a second's work */
export const learnSizes = (db: Db): Promise<void> => db.exec('analyze fever_orders; analyze fever_tickets')

// ---- which exhibition of ours an event is ----

export interface ShowInput { run_id?: string | null; ignored?: boolean; people?: { ticket: string; people: number } }
/** "euros", "US dollars", "yen" */
const moneyWords = (currency: string): string => {
  try { return new Intl.NumberFormat('en', { style: 'currency', currency, currencyDisplay: 'name' }).formatToParts(2).find(p => p.type === 'currency')?.value ?? currency } catch { return currency }
}
/** staff say which exhibition an event is, that it is none of ours, or how many people a ticket lets in. Nothing is ever matched by its name alone */
export async function matchShow(db: Db, orgId: string, showId: string, input: ShowInput): Promise<void> {
  await db.tx(async tx => {
    await oneAtATime(tx, orgId)
    const w = await tx.one<{ ref: string; run_id: string | null; ignored: boolean; currency: string | null; timezone: string | null; run_zone: string | null }>(sql`select w.ref, w.run_id, w.ignored, w.currency, w.timezone, v.timezone as run_zone
      from fever_shows w left join runs r on r.id = w.run_id left join venues v on v.id = r.venue_id where w.id = ${showId} and w.org_id = ${orgId}`)
    if (!w) throw notFound('that event is not there any more')
    if (input.people) {
      if (!await tx.one(sql`select 1 as ok from fever_tickets t join fever_orders o on o.id = t.order_id where o.show_id = ${showId} and t.name = ${input.people.ticket} limit 1`)) throw notFound('fever has not sold a ticket with that name')
      await tx.run(sql`update fever_shows set people = people || ${sql.json({ [input.people.ticket]: input.people.people })} where id = ${showId}`)
    }
    if (input.run_id === undefined && input.ignored === undefined) return
    const run = input.run_id ? await runById(tx, orgId, input.run_id) : null
    if (run && w.currency && w.currency !== run.currency) throw conflict('other_currency', `fever sells this in ${moneyWords(w.currency)}, and that exhibition is priced in ${moneyWords(run.currency)}`)
    // fever's own time zone stays. One that came from the exhibition chosen before goes with it
    const zone = !w.timezone || w.timezone === w.run_zone ? run?.timezone ?? w.timezone : w.timezone
    // A list that names no event is known by the exhibition that was chosen for it. With another answer it is not that one's any more: the next list for it would take these sales along
    const ref = onlySaid(w.ref) && w.ref !== `run:${run?.id}` ? `run:${showId}` : w.ref
    await tx.run(sql`update fever_shows set ref = ${ref}, run_id = ${run?.id ?? null}, ignored = ${!run && !!input.ignored}, timezone = ${zone} where id = ${showId}`)
    if ((run?.id ?? null) === w.run_id) return
    // the days of what went back are days at the venue, and money in another currency than the exhibition's is in no sum
    const again = await tx.query<{ ref: string }>(sql`select ref from fever_orders where show_id = ${showId} and (paid_back <> '[]'::jsonb or no_amount or currency is distinct from ${run?.currency ?? null})`)
    await settleFever(tx, orgId, again.map(o => o.ref))
    await dropCoveredFiles(tx, orgId)
  })
}

// ---- files ----

/** an order out of a file, cleaned once more: whatever a browser sends, no address of a person gets into the tables. A text: why it cannot be kept */
function fromFile(o: FeverOrderIn, now: Date): FeverOrderIn | string {
  const ref = plainRef(o.ref), show = plainShowRef(o.show.ref), sold = Date.parse(o.sold_at)
  if (!ref) return 'its number cannot be read'
  if (!show) return 'the name of its event cannot be read'
  if (!(sold >= Date.UTC(2000, 0, 1))) return 'the day it was sold cannot be read'
  if (sold > +now + 86_400_000) return 'its day of sale has not come yet'
  if (!/^[A-Z]{3}$/.test(o.currency)) return 'its currency is none we know'
  const fine = (n: number | null): boolean => n === null || (Number.isSafeInteger(n) && n >= 0 && n <= MOST_AMOUNT)
  if (![...o.paid_back.map(b => b.amount), o.paid, ...o.tickets.flatMap(t => [t.price, t.discount, t.fee])].every(fine)) return 'one of its amounts cannot be read'
  if (!o.tickets.length) return 'there is no ticket in it'
  if (!o.tickets.every(t => fine(t.qty) && t.qty > 0 && t.qty <= 10_000)) return 'how many tickets it has cannot be read'
  const channel = cleanWord(o.channel)
  return {
    ref, parent_ref: null, show: { ref: show, name: plainName(o.show.name) ?? 'an event without a name', city: null, timezone: null }, sold_at: new Date(sold).toISOString(), currency: o.currency,
    paid: o.paid, paid_back: o.paid_back.map(b => ({ at: b.at && !Number.isNaN(Date.parse(b.at)) ? new Date(b.at).toISOString() : null, amount: b.amount })),
    source: cleanWord(o.source), medium: cleanWord(o.medium), campaign: cleanWord(o.campaign), content: cleanWord(o.content), term: cleanWord(o.term), site: cleanSite(o.site, ''),
    channel, own_shop: channel === 'fever-marketplace', promo: cleanWord(o.promo)?.toUpperCase() ?? null, news: o.news, changed_at: null,
    tickets: o.tickets.map((t, i) => ({
      ...t, ref: String(i + 1), name: plainName(t.name) ?? 'ticket', door_code: plainText(t.door_code) || null,
      visit_date: isDate(t.visit_date) ? t.visit_date : null, visit_time: isDate(t.visit_date) && isTime(t.visit_time) ? t.visit_time : null,
    })),
  }
}
function cleaned(orders: FeverOrderIn[], now: Date): { good: FeverOrderIn[]; odd: Odd[] } {
  const good: FeverOrderIn[] = [], odd: Odd[] = []
  for (const o of orders) { const c = fromFile(o, now); if (typeof c === 'string') odd.push({ ref: plainRef(o.ref) ?? '', reason: c }); else good.push(c) }
  return { good, odd }
}
const counts = ({ odd: _, ...n }: Saved): FeverFileCheck => n
/** what loading these orders would do. Saves nothing */
export async function checkFile(db: Db, orgId: string, orders: FeverOrderIn[], shows: { ref: string; run_id: string | null }[], now: Date): Promise<FeverFileCheck> {
  return counts(await saveFeverOrders(db, orgId, cleaned(orders, now).good, { via: 'file', file_id: '' }, now, { dry: true, runs: new Map(shows.map(w => [w.ref, w.run_id])) }))
}

type Who = { orgId: string; staffId?: string | null; actor: string }
interface FileRow { id: string; filename: string; rows: number; fresh: number; changed: number; left_out: number; problems: { row: number; reason: string }[]; created_at: Date; finished_at: Date | null; is_example: boolean; by: string | null }

/**
 * One part of a file: 500 orders at most. The first part opens it, writes down what staff matched, for the next file, and which exhibition each event is; the last one closes it.
 * A file whose last part never came stays open with what it brought. Loading it again goes on with it, so that its numbers are those of the whole file.
 */
export async function saveFilePart(db: Db, who: Who, input: FeverFileInput, now: Date): Promise<{ file_id: string } & FeverFileCheck> {
  const orgId = who.orgId, { good, odd } = cleaned(input.orders, now)
  // (the key that codes are hashed with is made outside: a transaction that is undone would take it along)
  await addressKey(db)
  const out = await db.tx(async tx => {
    await oneAtATime(tx, orgId)
    const file = input.file_id ? await openFile(tx, orgId, input.file_id) : await newFile(tx, who, input, now)
    if (!input.file_id) await matchFile(tx, who, input, good)
    const saved = await saveFeverOrders(tx, orgId, good, { via: 'file', file_id: file.id }, now)
    const left = [...input.left_out.map(p => ({ row: p.row, reason: plainName(p.reason) ?? 'it cannot be read' })), ...[...odd, ...saved.odd].map(p => ({ row: 0, reason: `order ${p.ref || 'without a number'}: ${p.reason}` }))]
    const after = { fresh: file.fresh + saved.fresh, changed: file.changed + saved.changed, left_out: file.left_out + left.length }
    await tx.run(sql`update fever_files set fresh = ${after.fresh}, changed = ${after.changed}, left_out = ${after.left_out}, problems = ${sql.json([...file.problems, ...left].slice(0, MOST_PROBLEMS))},
      finished_at = ${input.last ? now : null} where id = ${file.id}`)
    if (input.last) await audit(tx, who, 'fever_file.loaded', 'fever', file.id, { filename: file.filename, ...after })
    return { file_id: file.id, ...counts(saved), grown: Math.floor(after.fresh / 1000) > Math.floor(file.fresh / 1000) }
  })
  const { grown, ...answer } = out
  if (grown) await learnSizes(db)
  return answer
}
async function openFile(tx: Db, orgId: string, id: string): Promise<FileRow> {
  const file = await tx.one<FileRow>(sql`select id, filename, rows, fresh, changed, left_out, problems from fever_files where id = ${id} and org_id = ${orgId} and finished_at is null`)
  if (!file) throw conflict('file_closed', 'that file is not open any more. load it once more')
  return file
}
async function newFile(tx: Db, who: Who, input: FeverFileInput, now: Date): Promise<FileRow> {
  const { columns, words, zone, dates, price_is } = input
  // what stands in a file can be anybody's: a heading or a word with an email address in it is not written down
  const safe = <T>(o: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(o).filter(([k, v]) => !holdsAddress(`${k} ${v}`)))
  await tx.run(sql`update orgs set settings = settings || ${sql.json({ fever: { columns: safe(columns), words: safe(words), zone, dates, price_is } })} where id = ${who.orgId}`)
  const filename = plainName(input.filename) ?? 'a file'
  const open = await tx.one<FileRow>(sql`update fever_files set left_out = 0, problems = '[]'::jsonb, staff_id = ${who.staffId ?? null}, created_at = ${now} where id = (
    select id from fever_files where org_id = ${who.orgId} and filename = ${filename} and rows = ${input.rows} and finished_at is null and not is_example order by created_at desc limit 1)
    returning id, filename, rows, fresh, changed, left_out, problems`)
  if (open) return open
  const id = newId('fvf')
  await tx.run(sql`insert into fever_files (id, org_id, filename, rows, staff_id, created_at) values (${id}, ${who.orgId}, ${filename}, ${input.rows}, ${who.staffId ?? null}, ${now})`)
  return { id, filename, rows: input.rows, fresh: 0, changed: 0, left_out: 0, problems: [], created_at: now, finished_at: null, is_example: false, by: null }
}
/** the events of a file, and the exhibition staff chose for each. The currency has to fit before the first order goes in */
async function matchFile(tx: Db, who: Who, input: FeverFileInput, orders: FeverOrderIn[]): Promise<void> {
  for (const s of input.shows) {
    const ref = plainShowRef(s.ref), theirs = orders.filter(o => o.show.ref === ref)
    if (!ref) continue
    const most = [...theirs.reduce((m, o) => m.set(o.currency, (m.get(o.currency) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
    await tx.run(sql`insert into fever_shows (id, org_id, ref, name, currency) values (${newId('fvs')}, ${who.orgId}, ${ref}, ${plainName(s.name) ?? 'an event without a name'}, ${most})
      on conflict (org_id, ref) do update set is_example = false, currency = coalesce(excluded.currency, fever_shows.currency)`)
    const w = (await tx.one<{ id: string; name: string; run_id: string | null; ignored: boolean }>(sql`select id, name, run_id, ignored from fever_shows where org_id = ${who.orgId} and ref = ${ref}`))!
    if (s.run_id ? w.run_id === s.run_id : w.ignored) { if (s.run_id && most) await sameMoney(tx, who.orgId, s.run_id, most); continue }
    await matchShow(tx, who.orgId, w.id, s.run_id ? { run_id: s.run_id } : { ignored: true })
    await auditMatch(tx, who, w.id)
  }
}
async function sameMoney(tx: Db, orgId: string, runId: string, currency: string): Promise<void> {
  const run = await runById(tx, orgId, runId)
  if (run.currency !== currency) throw conflict('other_currency', `fever sells this in ${moneyWords(currency)}, and that exhibition is priced in ${moneyWords(run.currency)}`)
}
/** which exhibition an event is now, in the list of what staff did */
export async function auditMatch(tx: Db, who: Who, showId: string): Promise<void> {
  const w = await tx.one<{ name: string; run: string | null; ignored: boolean }>(sql`select w.name, e.short || ', ' || v.city as run, w.ignored from fever_shows w
    left join runs r on r.id = w.run_id left join venues v on v.id = r.venue_id left join exhibitions e on e.id = r.exhibition_id where w.id = ${showId} and w.org_id = ${who.orgId}`)
  if (w) await audit(tx, who, 'fever_show.matched', 'fever', showId, { event: w.name, run: w.run ?? (w.ignored ? 'not one of ours' : 'no exhibition') })
}

const NEWEST = (orgId: string): Sql => sql`select id from fever_files where org_id = ${orgId} and not is_example order by created_at desc, ctid desc limit 1`
/** takes back what the newest file brought. Orders it only changed stay as they are now, and so do those that fever has sent directly since. Answers how many went */
export async function takeFileBack(db: Db, orgId: string, fileId: string): Promise<number> {
  return db.tx(async tx => {
    await oneAtATime(tx, orgId)
    if (!await tx.one(sql`select 1 as ok from fever_files where id = ${fileId} and org_id = ${orgId}`)) throw notFound('that file is not there any more')
    if ((await tx.one<{ id: string }>(NEWEST(orgId)))?.id !== fileId) throw conflict('not_newest', 'only the newest file can be taken back')
    const gone = await dropOrders(tx, orgId, sql`o.file_id = ${fileId} and o.via = 'file'`)
    await tx.run(sql`update fever_orders set file_id = null where org_id = ${orgId} and file_id = ${fileId}`)
    await tx.run(sql`delete from fever_files where id = ${fileId}`)
    // an event nobody has said anything about goes with its last order. One with an answer stays for the next file
    await tx.run(sql`delete from fever_shows w where w.org_id = ${orgId} and w.run_id is null and not w.ignored and w.people = '{}'::jsonb and not exists (select 1 from fever_orders o where o.show_id = w.id)`)
    return gone
  })
}

// ---- the page ----

/** the company fever's name and password belong to: the one this site is for */
export const feedCompany = (db: Db, config: Config) => db.one<{ id: string }>(sql`select id from orgs where slug = ${config.orgSlug}`)
export interface FeedRow { first_day: string | null; loaded_to: string | null; newest_at: Date | null; step: Record<string, unknown> | null; busy_until: Date | null; last_ok_at: Date | null; last_error: FeverError | null; without: string[] }
export const feedRow = (db: Db, orgId: string) => db.one<FeedRow>(sql`select first_day, loaded_to, newest_at, step, busy_until, last_ok_at, last_error, without from fever_feed where org_id = ${orgId}`)

/** names of tickets that look like more than one person */
const FOR_MANY = /famil|group|grupo|pack|couple|pareja|duo|twin|\d\s?x\b|\bx\s?\d|\b(for|para) \d/i
const MOST_FILES = 20

/** the day of the sale that was made at this moment, when it came in a list that has days and no times. Such a sale stands at noon at its venue, and nobody has told us that it was noon */
export const dayAlone = (orgId: string, example: Sql, at: Sql): Sql => sql`(select max(to_char(n.sold_at at time zone v.timezone, 'YYYY-MM-DD')) from fever_orders n join fever_shows x on x.id = n.show_id join runs r on r.id = x.run_id join venues v on v.id = r.venue_id
  where n.org_id = ${orgId} and n.is_example = ${example} and n.via = 'file' and n.sold_at = ${at} and (n.sold_at at time zone v.timezone)::time = '12:00')`

/** everything the fever page shows. Invented sales are in it only in practice mode, and as soon as there is a real one no sum counts them */
export async function feverPage(c: Ctx, stands: (step: FeedRow) => string | null = () => null): Promise<FeverPage> {
  const { db, orgId, now } = c, shown = (t: Sql): Sql => (c.config.practice ? sql`` : sql`and not ${t}.is_example`), w = sql`w`, f = sql`f`
  const feed = !!c.config.fever && (await feedCompany(db, c.config))?.id === orgId
  const [state, all, org, shows, people, sums, files, coming] = await Promise.all([
    feed ? feedRow(db, orgId) : undefined, allRuns(db, orgId), db.one<{ fever: FeverPage['file_settings'] }>(sql`select settings->'fever' as fever from orgs where id = ${orgId}`),
    db.query<FeverShowRow>(sql`select w.id, w.ref, w.name, w.city, w.currency, w.run_id, null as run, w.ignored, w.is_example, coalesce(n.orders, 0)::int as orders, coalesce(n.tickets, 0)::int as tickets
      from fever_shows w left join (select show_id, count(*) filter (where first_id is null and lines > 0) as orders, sum(tickets) as tickets from fever_orders where org_id = ${orgId} group by show_id) n on n.show_id = w.id
      where w.org_id = ${orgId} ${shown(w)} order by orders desc, w.name, w.id`),
    db.query<{ show_id: string; show: string; ticket: string; sold: number; people: number | null }>(sql`select w.id as show_id, w.name as show, t.name as ticket, sum(t.qty)::int as sold, max((w.people->>t.name)::int)::int as people
      from fever_shows w join fever_orders o on o.show_id = w.id join fever_tickets t on t.order_id = o.id
      where w.org_id = ${orgId} and w.run_id is not null and not w.ignored and t.kind = 'ticket' and t.state in ('valid', 'used') ${shown(w)} group by w.id, w.name, t.name order by w.name, sold desc, t.name`),
    db.query<{ is_example: boolean; newest: Date | null; newest_day: string | null; differs: number }>(sql`select y.*, ${dayAlone(orgId, sql`y.is_example`, sql`y.newest`)} as newest_day
      from (select is_example, max(sold_at) as newest, (count(*) filter (where differs))::int as differs from fever_orders where org_id = ${orgId} group by is_example) y`),
    db.query<FileRow>(sql`select f.id, f.filename, f.rows, f.fresh, f.changed, f.left_out, f.problems, f.created_at, f.finished_at, f.is_example, s.name as by from fever_files f left join staff s on s.id = f.staff_id and s.org_id = f.org_id
      where f.org_id = ${orgId} ${shown(f)} order by f.created_at desc, f.ctid desc limit ${MOST_FILES}`),
    db.query<{ run_id: string; last: string | null; any_day: boolean }>(sql`select w.run_id, max(t.visit_date) as last, bool_or(t.visit_date is null) as any_day from fever_shows w join fever_orders o on o.show_id = w.id join fever_tickets t on t.order_id = o.id
      where w.org_id = ${orgId} and w.run_id is not null and not w.ignored and t.kind = 'ticket' and t.state in ('valid', 'used') ${shown(w)} group by w.run_id`),
  ])
  const real = sums.find(s => !s.is_example), sum = real ?? (c.config.practice ? sums[0] : undefined), runs = new Map(all.map(r => [r.id, r])), newest = files.find(x => !x.is_example)
  const label = (id: string): string => { const r = runs.get(id); return r ? `${r.short}, ${r.city}` : 'an exhibition' }
  const loaded = files.filter(x => x.is_example === !newest).map(x => x.finished_at ?? x.created_at), heard = [...loaded, ...(state?.last_ok_at ? [state.last_ok_at] : [])].map(Number)
  return {
    has_any: !!sum || !!files.length, feed, newest: sum?.newest?.toISOString() ?? null, newest_day: sum?.newest_day ?? null, got: heard.length ? new Date(Math.max(...heard)).toISOString() : null,
    feed_state: feed ? { loaded_to: state?.loaded_to ?? null, first_day: state?.first_day ?? null, step: state ? stands(state) : null, busy: !!state?.busy_until && +state.busy_until > +now, error: state?.last_error ?? null, without: state?.without ?? [], ok_at: state?.last_ok_at?.toISOString() ?? null } : null,
    file_settings: org?.fever ?? null,
    shows: shows.map(s => ({ ...s, run: s.run_id ? label(s.run_id) : null })),
    people: people.filter(p => p.people !== null || FOR_MANY.test(p.ticket)),
    no_places: coming.flatMap(x => {
      const r = runs.get(x.run_id)
      return r && !r.kept_slot && !r.kept_day && !r.kept_open && runState(r, now) !== 'ended' && (x.any_day || (x.last ?? '') >= todayIn(r.timezone, now)) ? [{ run_id: r.id, run: label(r.id) }] : []
    }),
    files: files.map((x): FeverFileRow => ({
      id: x.id, filename: x.filename, by: x.by, at: (x.finished_at ?? x.created_at).toISOString(), fresh: x.fresh, changed: x.changed, left_out: x.left_out,
      problems: [...(x.finished_at || x.is_example ? [] : [{ row: 0, reason: 'the last part of this file never came. load it once more, then it is complete' }]), ...x.problems], can_take_back: x.id === newest?.id, is_example: x.is_example,
    })),
    differs: sum?.differs ?? 0,
    runs: all.filter(r => c.config.practice || !r.is_example).map(r => ({ id: r.id, name: r.name, city: r.city, currency: r.currency, timezone: r.timezone, ended: r.status === 'ended' || runState(r, now) === 'ended' })),
  }
}

/**
 * What to say when somebody holds up a ticket that fever sold, or null when it is none of fever's that we know. It is only a sentence that helps:
 * what fever tells us runs behind, so it never lets anybody in.
 */
export async function feverAtDoor(db: Db, orgId: string, code: string, now: Date): Promise<string | null> {
  const hash = doorHash(await addressKey(db), code)
  const t = hash ? await db.one<{ show: string; visit_date: string | null; visit_time: string | null; state: FeverTicketIn['state']; got: Date; zone: string }>(sql`select w.name as show, t.visit_date, t.visit_time, t.state, o.got, coalesce(v.timezone, w.timezone, 'UTC') as zone
    from fever_tickets t join fever_orders o on o.id = t.order_id join fever_shows w on w.id = o.show_id left join runs r on r.id = w.run_id left join venues v on v.id = r.venue_id
    where t.org_id = ${orgId} and t.door_code = ${hash} order by (t.state in ('valid', 'used')) desc, o.sold_at desc, t.ref limit 1`) : undefined
  if (!t) return null
  const visit = t.visit_date ? `, ${shortDate(t.visit_date, 'en')}${t.visit_time ? ` at ${clock(t.visit_time, 'en')}` : ''}` : '', heard = utcToZoned(t.got, t.zone)
  const ended = t.state === 'cancelled' ? 'was cancelled' : t.state === 'moved' ? 'was changed for another one' : null
  const told = ended ? ` fever told us ${heard.date === todayIn(t.zone, now) ? 'today' : `on ${shortDate(heard.date, 'en')}`} at ${clock(heard.time, 'en')} that it ${ended}.` : ''
  return `for ${t.show}${visit}. fever's own scanner checks it.${told}`.toLowerCase()
}
