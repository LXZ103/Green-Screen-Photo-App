import type { Locale } from '../../../shared/api'
import type { AdCompany, FeverTicketKind, FeverTicketState, Heard, LinkInput } from '../../../shared/api-marketing'
import { askText, newsText, waitingText } from '../../../shared/guest-words'
import { priceOn } from '../../../shared/pricing'
import { addonsOf, allRuns, hallOf, runState, slotTimesOn, ticketTypesOf, type RunRow } from '../../domain/catalog'
import { makeLink } from '../../domain/link-maker'
import { companyFacts, guestCompany, keepWords } from '../../domain/marketing'
import { agreeWithFever, keepForFever, lockRun } from '../../domain/places'
import { addressKey } from '../../domain/ratelimit'
import { visitDay } from '../../domain/source'
import { keyedHash } from '../../lib/crypto'
import { forLog } from '../../lib/http'
import { newId, newOrderToken } from '../../lib/ids'
import { addDays, minutesOf, todayIn, utcToZoned, weekdayOf, zonedToUtc } from '../../lib/tz'
import { sql, type Db, type Sql } from '../index'
import { openDay } from './index'

// Invented marketing for the example exhibitions, so that every page about it has something to show: links, where the example orders came from, fever's sales, places kept
// for fever, people on the news list, a show that is coming soon with people waiting for it, and answers to the privacy question. A season as it could be: some links sell
// and some do not, a few bookings are cancelled or changed, and of many orders nobody knows where they came from.
// It comes once into a database, also into one that was in use before. It adds rows and changes no order. Everything says what it is: by is_example, by an example
// exhibition, by "(example)" behind its name and by addresses on example.com. Without practice mode none of it is in any list or sum of real sales.

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR
/** the exhibitions the examples are about. In a database where they are gone, others take their place */
const SHOWS = ['titanic-chicago', 'banksy-london', 'king-tut-madrid']
const ago = (from: Date, days: number): Date => new Date(from.getTime() - days * DAY)

/** the same small random generator as in sales.ts: the same day and the same exhibitions give the same examples */
function seeded(seed: string): () => number {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619) }
  let a = h >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
type Shares<T> = readonly (readonly [T, number])[]
export function dice(seed: string) {
  const r = seeded(seed)
  const int = (min: number, max: number): number => min + Math.floor(r() * (max - min + 1))
  const weighted = <T>(shares: Shares<T>): T => {
    let at = r() * shares.reduce((n, [, w]) => n + w, 0)
    for (const [item, w] of shares) { at -= w; if (at < 0) return item }
    return shares[shares.length - 1][0]
  }
  const shuffled = <T>(list: readonly T[]): T[] => {
    const out = [...list]
    for (let i = out.length - 1; i > 0; i--) { const j = int(0, i); [out[i], out[j]] = [out[j], out[i]] }
    return out
  }
  /** hands things out in fixed parts, so that the numbers on a page come out alike every day and only who got what changes */
  const deal = <T, V>(list: readonly T[], shares: Shares<V>): [T, V][] => {
    const all = shares.reduce((n, [, w]) => n + w, 0)
    return shuffled(list).map((x, i) => {
      let at = (i + 0.5) / list.length * all
      return [x, (shares.find(([, w]) => (at -= w) < 0) ?? shares[shares.length - 1])[0]]
    })
  }
  return { r, int, weighted, shuffled, deal }
}

/** the words an order came with */
interface From { source?: string | null; medium?: string | null; campaign?: string | null; content?: string | null; ad?: AdCompany; site?: string }
/** words, ads and websites that are no links of ours. Some of them sell here and at fever */
const SEARCH: From = { source: 'google', medium: 'cpc', campaign: 'winter-search-example' }, FAMILY: From = { source: 'cityguide', medium: 'referral', campaign: 'family-weekend-example' }
const GIFTS: From = { source: 'facebook', medium: 'paid_social', campaign: 'gift-ideas-example' }, PICKS: From = { source: 'fever', medium: 'email', campaign: 'weekend-picks-example' }
const CITY_GUIDE: From = { site: 'cityguide.example.com' }, FAMILY_DAYS: From = { site: 'familydays.example.com' }, MUSEUM_BLOG: From = { site: 'museumblog.example.com' }
const ELSEWHERE: Shares<From> = [[SEARCH, 9], [FAMILY, 5], [GIFTS, 4], [{ ad: 'google' }, 5], [{ ad: 'meta' }, 4], [{ ad: 'tiktok' }, 1], [CITY_GUIDE, 11], [FAMILY_DAYS, 6], [MUSEUM_BLOG, 3]]
const HEARD: Shares<Heard> = [['friends', 26], ['social', 19], ['passing', 15], ['poster', 13], ['search', 10], ['press', 7], ['newsletter', 4], ['fever', 3], ['other', 3]]

interface Link extends From { id: string; made: Date; promo: string | null; timezone: string }
/** how often the links were opened: by link, page and day */
type Visits = Map<string, number>
const count = (visits: Visits, link: string, page: 'own' | 'fever', day: string, n: number): void => { const key = `${link} ${page} ${day}`; visits.set(key, (visits.get(key) ?? 0) + n) }

async function insertAll(db: Db, into: Sql, rows: unknown[][]): Promise<void> {
  for (let i = 0; i < rows.length; i += 250) await db.run(sql`${into} values ${sql.rows(rows.slice(i, i + 250))}`)
}

/** invented links, sources, fever sales and waiting lists for the example exhibitions, once. A shop starts without them when they fail: nothing is half written, and the next start tries again */
export const seedExampleMarketing = (db: Db, orgId: string, now: Date): Promise<void> => seedOnce(db, orgId, now).catch(e => console.error('[examples]', forLog(e)))

async function seedOnce(db: Db, orgId: string, now: Date): Promise<void> {
  const done = (on: Db) => on.one(sql`select 1 as yes from meta where key = 'example_marketing'`)
  if (await done(db)) return
  const examples = (await allRuns(db, orgId)).filter(r => r.is_example)
  const timed = await db.query<{ run_id: string }>(sql`select distinct run_id from ticket_types where org_id = ${orgId} and run_id in ${sql.in(examples.map(r => r.id))} and active and access = 'timed' and admits = 1 and includes = '[]'::jsonb`)
  const open = examples.filter(r => r.status === 'on_sale' && runState(r, now) === 'open' && timed.some(t => t.run_id === r.id))
  const shows = [...SHOWS.flatMap(slug => open.filter(r => r.slug === slug)), ...open.filter(r => !SHOWS.includes(r.slug))].slice(0, SHOWS.length)
  if (!shows.length) return

  // both write rows that stay, whatever becomes of the transaction, so they come before it
  const { company } = guestCompany(await companyFacts(db, orgId), true), key = await addressKey(db)
  const kept = async (kind: 'ask' | 'news' | 'waiting', text: (l: Locale) => string): Promise<Record<Locale, string>> =>
    ({ en: (await keepWords(db, orgId, kind, 'en', text('en'))).id, es: (await keepWords(db, orgId, kind, 'es', text('es'))).id })
  const words = { ask: await kept('ask', l => askText(l, company.name, ['google', 'meta'])), news: await kept('news', l => newsText(l, company)), waiting: await kept('waiting', l => waitingText(l, company)) }

  await db.tx(async tx => {
    // two copies of the app may start at the same moment
    await tx.run(sql`select pg_advisory_xact_lock(hashtext(${`example_marketing:${orgId}`}))`)
    if (await done(tx)) return
    const orders = await exampleOrders(tx, orgId), visits: Visits = new Map()
    // what is ours to sell with the links belongs to the days of the example sales, and those may be some weeks old
    const then = new Date(Math.min(now.getTime(), ...orders.slice(-1).map(o => o.created_at.getTime() + HOUR)))
    const links = await makeLinks(tx, orgId, shows, then, now, visits)
    await sources(tx, orgId, shows, links, orders, visits)
    await feverSales(tx, orgId, shows, links, now, visits)
    await insertAll(tx, sql`insert into link_days (link_id, org_id, page, day, practice, visits)`, [...visits].map(([k, n]) => { const [link, page, day] = k.split(' '); return [link, orgId, page, day, true, n] }))
    const coming = await comingShow(tx, orgId, examples, shows, now)
    await people(tx, orgId, { orders, coming, shows, words, key }, now)
    await answers(tx, orgId, words.ask, now)
    await tx.run(sql`insert into meta (key, value) values ('example_marketing', ${sql.json(now.toISOString())})`)
  })
}

// ---- links, and where our own example orders came from ----

interface Order { id: string; run_id: string; channel: string; status: string; locale: Locale; buyer_email: string; marketing: boolean; created_at: Date; paid_at: Date }
/** the orders the example sales made, the oldest first. One that somebody made while trying the shop is never given a source it did not have */
async function exampleOrders(tx: Db, orgId: string): Promise<Order[]> {
  const rows = await tx.query<Order>(sql`select o.id, o.run_id, o.channel, o.status, o.locale, o.buyer_email, o.marketing, o.created_at, o.paid_at from orders o join runs r on r.id = o.run_id
    where o.org_id = ${orgId} and r.is_example and o.practice and o.kind = 'tickets' and o.paid_at is not null and o.staff_id is null and o.device_id is null
      and o.buyer_name like 'Example Guest %' and o.buyer_email like 'guest%@example.com' and not exists (select 1 from order_sources s where s.order_id = o.id) order by o.created_at, o.buyer_email`)
  return rows.map(o => ({ ...o, created_at: new Date(o.created_at), paid_at: new Date(o.paid_at) }))
}

type Links = Record<'poster' | 'newsletter' | 'social' | 'ad' | 'hotel' | 'flyer', Link>
async function makeLinks(tx: Db, orgId: string, [first, second = first, third = second]: RunRow[], then: Date, now: Date, visits: Visits): Promise<Links> {
  const d = dice('example-links'), who = { orgId, staffId: null, actor: 'examples' }
  const promo = await tx.one<{ code: string }>(sql`select code from promo_codes where org_id = ${orgId} and run_id = ${first.id} and active and kind = 'percent' order by code limit 1`)
  const make = async (run: RunRow | null, made: Date, input: Omit<LinkInput, 'run_id' | 'fever_url' | 'promo'> & { promo?: string }, active = true): Promise<Link> => {
    const id = await makeLink(tx, who, { promo: null, ...input, run_id: run?.id ?? null, fever_url: run && input.opens !== 'own' ? `https://example.com/fever/${run.slug}` : null }, { example: true })
    const row = await tx.one<Omit<Link, 'made' | 'timezone'>>(sql`update links set created_at = ${made}, active = ${active} where id = ${id} and org_id = ${orgId} returning id, source, medium, campaign, content, promo`)
    return { ...row!, made, timezone: run?.timezone ?? 'UTC' }
  }
  /** a day has its own number, more at the weekend. from: how many days before "end" the link was first opened */
  const opened = (link: Link, page: 'own' | 'fever', end: Date, from: number, perDay: (day: number) => number) => {
    const last = todayIn(link.timezone, end)
    for (let i = 0; i <= from; i++) {
      const day = addDays(last, i - from), n = Math.round(perDay(i) * (weekdayOf(day) % 6 ? 1 : 1.7) * (0.7 + d.r() * 0.6))
      if (n) count(visits, link.id, page, day, n)
    }
  }
  const sent = ago(then, 16), month = new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: first.timezone }).format(sent).toLowerCase()
  const links: Links = {
    flyer: await make(null, ago(then, 25), { place: 'poster', detail: 'tourist office', name: 'front page flyer (example)', opens: 'own' }, false),
    poster: await make(first, ago(then, 24), { place: 'poster', detail: 'main station', name: 'winter poster, main station (example)', opens: 'both' }),
    hotel: await make(second, ago(then, 19), { place: 'partner', detail: 'city hotel', name: 'city hotel page (example)', opens: 'fever' }),
    newsletter: await make(first, sent, { place: 'newsletter', detail: null, name: `${month} newsletter (example)`, opens: 'own', promo: promo?.code }),
    social: await make(second, ago(then, 13), { place: 'social', detail: 'instagram', name: 'instagram, opening week (example)', opens: 'own' }),
    ad: await make(third, ago(then, 10), { place: 'ad', detail: 'google', name: `google ad, ${third.short.toLowerCase()} (example)`, opens: 'fever' }),
  }
  // a poster is opened a little every day, a newsletter on the day it is sent, a post while it is new. An ad that opens fever's page goes straight there: nobody can count that
  opened(links.poster, 'own', then, 24, () => 9)
  opened(links.poster, 'fever', now, 21, () => 6)
  opened(links.newsletter, 'own', then, 16, i => 110 / (1 + i) ** 1.6)
  opened(links.social, 'own', then, 13, i => (i < 8 ? 62 : 14))
  opened(links.hotel, 'fever', now, 19, () => 2)
  opened(links.flyer, 'own', then, 25, i => (i < 12 ? 3 : 0.4))
  return links
}

async function sources(tx: Db, orgId: string, [first, second]: RunRow[], links: Links, orders: Order[], visits: Visits): Promise<void> {
  const rows: unknown[][] = [], runs = [...new Set(orders.map(o => o.run_id))]
  for (const run of runs) {
    const mine = orders.filter(o => o.run_id === run), d = dice(`example-sources:${mine.length}:${runs.indexOf(run)}`)
    const online = mine.filter(o => o.channel === 'online'), all = online.length
    let left = d.shuffled(online)
    /** a part of the online orders, as far as there are some that fit */
    const take = (percent: number, fits: (o: Order) => boolean = () => true): Order[] => {
      const some = left.filter(fits).slice(0, Math.round(all * percent / 100))
      left = left.filter(o => !some.includes(o))
      return some
    }
    /** heard: how many of a hundred also answered how they heard about us */
    const note = (o: Order, heard: number, from: From | null = null, arrived: Date | null = null) => {
      const said = d.r() * 100 < heard ? d.weighted(HEARD) : null
      if (from || said) rows.push([o.id, orgId, !!from, from?.source, from?.medium, from?.campaign, from?.content, from?.ad, from?.site, arrived && visitDay(arrived), said, said && new Date(o.paid_at.getTime() + d.int(1, 2) * MIN)].map(v => v ?? null))
    }
    /** most people buy at once, others some days after their first visit */
    const visit = (o: Order, since: Date): Date => new Date(Math.max(since.getTime() + MIN, o.created_at.getTime() - (d.r() < 0.6 ? 0 : d.int(1, 7)) * DAY - d.int(2, 15) * MIN))
    const byLink = (link: Link, percent: number) => {
      for (const o of take(percent, o => o.created_at.getTime() > link.made.getTime() + HOUR)) {
        const at = visit(o, link.made)
        count(visits, link.id, 'own', todayIn(link.timezone, at), 1)
        note(o, 15, link, at)
      }
    }
    if (run === first.id) { byLink(links.poster, 15); byLink(links.newsletter, 17) }
    if (run === second?.id) byLink(links.social, 12)
    if (run !== first.id && run !== second?.id) byLink(links.flyer, 1)
    for (const [o, from] of d.deal(take(run === first.id ? 18 : run === second?.id ? 38 : 48), ELSEWHERE)) note(o, 15, from, visit(o, ago(o.created_at, 30)))
    for (const o of take(10)) note(o, 15, {})
    for (const o of left) note(o, 25)
    for (const [o, said] of d.deal(mine.filter(o => o.channel !== 'online'), [[100, 40], [0, 60]])) note(o, said)
  }
  await insertAll(tx, sql`insert into order_sources (order_id, org_id, came, source, medium, campaign, content, ad, site, arrived_on, heard, heard_at)`, rows)
}

// ---- fever's sales ----

interface Line { name: string; qty: number; price: number | null; fee: number | null; date: string; time: string; state: FeverTicketState; kind?: FeverTicketKind; free?: boolean; discount?: number }
interface Booking {
  show: string; currency: string; sold: Date; lines: Line[]; from?: From; own_shop?: boolean; channel?: string; promo?: string | null; news?: boolean | null
  /** money that went back, and whether it was part of a change */
  back?: { at: Date; amount: number; day: string; change?: true }[]
  /** the order this one took the place of. Its money stands on that one */
  instead_of?: { id: string; ref: string }
}
const sum = (lines: Line[], of: (l: Line) => number): number => lines.reduce((n, l) => n + of(l) * l.qty, 0)

async function feverSales(tx: Db, orgId: string, shows: RunRow[], links: Links, now: Date, visits: Visits): Promise<void> {
  const [first, second = first, third = second] = shows
  /** when the invented file was loaded. Nothing in it is newer */
  const got = new Date(Math.floor((now.getTime() - 95 * MIN) / MIN) * MIN), file = newId('fvf')
  const orderRows: unknown[][] = [], lineRows: unknown[][] = [], showRows: unknown[][] = []
  /**
   * Writes a booking down with what it comes to, as the money rule of fever's sales has it: taken = the price less the discount of every ticket and extra that was not changed for
   * another one, also of cancelled ones, with fever's own fee apart. told: for a changed booking, the tickets that count in the end.
   */
  const book = (b: Booking, told: Line[] = b.lines): { id: string; ref: string } => {
    const id = newId('fvo'), ref = `example-${70001 + orderRows.length}`, sold = told.filter(l => !l.free), known = sold.every(l => l.price !== null), later = b.instead_of
    const cost = (lines: Line[]) => sum(lines, l => (l.price ?? 0) - (l.discount ?? 0)), fee = (lines: Line[]) => sum(lines, l => l.fee ?? 0), paying = b.lines.filter(l => !l.free)
    orderRows.push([id, orgId, b.show, 'file', file, ref, later?.ref, b.sold, b.currency, b.from?.source, b.from?.medium, b.from?.campaign, b.from?.content, b.from?.site, b.channel ?? (b.own_shop ? 'fever-marketplace' : 'website'), !!b.own_shop,
      b.promo, b.news, known ? cost(paying) + fee(paying) : null, sql.json((b.back ?? []).map(x => ({ at: x.at.toISOString(), amount: x.amount }))),
      later?.id, later ? 0 : cost(sold), later ? 0 : known ? fee(sold) : null, sql.json((b.back ?? []).filter(x => !x.change).map(x => ({ day: x.day, amount: x.amount }))),
      later ? 0 : sum(sold.filter(l => (l.kind ?? 'ticket') === 'ticket'), () => 1), later ? 0 : sum(sold, () => 1), !known, got, true].map(v => v ?? null))
    b.lines.forEach((l, i) => lineRows.push([id, String(i + 1), orgId, l.name, l.kind ?? 'ticket', !!l.free, l.qty, l.price, l.discount ?? 0, l.fee, l.date, l.time, l.state]))
    return { id, ref }
  }
  const event = (run: RunRow | null, name: string, people: Record<string, number> = {}): string => {
    const id = newId('fvs'), where = run ?? first
    showRows.push([id, orgId, `example-${run?.slug ?? 'other'}`, `${name} (example)`, where.city, run?.id ?? null, sql.json(people), where.timezone, where.currency, true])
    return id
  }

  for (const run of new Set(shows)) {
    const d = dice(`example-fever:${run.slug}`), part = Math.ceil(hallOf(run, 'slot') / 4)
    await lockRun(tx, run)
    // somebody may have said how many places fever sells before the examples came: then that stays
    const kept = run.kept_slot || part
    if (!run.kept_slot) { await keepForFever(tx, run, 'slot', kept); await agreeWithFever(tx, { ...run, kept_slot: kept }, 'slot', now) }
    const types = await ticketTypesOf(tx, run.id), singles = types.filter(t => t.access === 'timed' && t.admits === 1 && !t.includes.length), family = types.find(t => t.access === 'timed' && t.admits > 1), photo = (await addonsOf(tx, run.id))[0]
    const slots = new Map((await tx.query<{ date: string; time: string; ours: number; hall: number | null; kept: number | null; closed: boolean }>(sql`
      select date, time, sold + held as ours, hall, kept, closed from slots where run_id = ${run.id} and kind = 'slot'`)).map(s => [`${s.date} ${s.time}`, s]))
    const left = new Map<string, number>(), here = utcToZoned(now, run.timezone), today = here.date
    /** how many more people fever may bring at a time */
    const room = (date: string, time: string): number => {
      const at = `${date} ${time}`, s = slots.get(at)
      return left.get(at) ?? (s?.closed ? 0 : Math.max(0, Math.min(s?.kept ?? kept, (s?.hall ?? hallOf(run, 'slot')) - (s?.ours ?? 0))))
    }
    const seat = (date: string, people: number, after: string): string | null => {
      const free = slotTimesOn(run, date).filter(t => t > after && room(date, t) >= people)
      if (!free.length) return null
      const time = d.weighted(free.map(t => [t, 1 + 3 * Math.exp(-(((minutesOf(t) - 13 * 60) / 150) ** 2))] as const))
      left.set(`${date} ${time}`, room(date, time) - people)
      return time
    }
    const over = (date: string, time: string) => zonedToUtc(date, time, run.timezone).getTime() < now.getTime() - 30 * MIN
    /** what a party of so many buys. A family pack counts one person until somebody has said how many it lets in, and has room for all of them here */
    const party = (people: number, date: string, time: string, packs = true): Line[] => {
      const state = (): FeverTicketState => (over(date, time) && d.r() < 0.93 ? 'used' : 'valid')
      const line = (name: string, type: (typeof types)[number], qty: number): Line => { const price = priceOn(type, date, run.peak_dates); return { name, qty, price, fee: Math.round(price / 10), date, time, state: state() } }
      const out: Line[] = [], pack = packs && !!family && people >= family.admits && d.r() < 0.7, rest = pack ? people - family!.admits : people
      if (pack) out.push(line('Family pack', family!, 1))
      const children = singles[1] && rest > 1 ? d.int(0, Math.floor(rest / 2)) : 0
      if (rest) out.push(line(`${singles[0].name.en} ticket`, singles[0], rest - children))
      if (children) out.push(line(`${singles[1].name.en} ticket`, singles[1], children))
      return out
    }
    const size = () => d.weighted([[1, 13], [2, 45], [3, 17], [4, 18], [5, 7]] as const)
    /** a moment somebody bought at, some days ago, by daylight at the venue */
    const soldAt = (days: number): Date => new Date(Math.min(zonedToUtc(addDays(today, -Math.floor(d.r() ** 1.25 * days)), `${String(d.int(8, 22)).padStart(2, '0')}:${String(d.int(0, 59)).padStart(2, '0')}`, run.timezone).getTime(), got.getTime() - d.int(6, 240) * MIN))
    /** the first day on or after one that is open and has room, with a time */
    const seats = (sold: Date, lead: number, people: number): { date: string; time: string } | null => {
      const at = utcToZoned(sold, run.timezone), start = addDays(at.date, lead), from = start < run.starts_on ? run.starts_on : start
      for (let i = 0; i < 12; i++) {
        const date = addDays(from, i), time = seat(date, people, date === at.date ? at.time : '')
        if (time) return { date, time }
      }
      return null
    }
    const lead = () => d.weighted([[0, 10], [d.int(1, 3), 40], [d.int(4, 7), 30], [d.int(8, 13), 20]] as const)
    const news = () => d.weighted([[true, 28], [false, 62], [null, 10]] as const)
    const show = event(run, `${run.short} in ${run.city}`, run === first ? {} : { 'Family pack': family?.admits ?? 4 }), base = { show, currency: run.currency }
    const back = (sold: Date, days: number, amount: number) => { const at = new Date(Math.min(sold.getTime() + days * DAY, got.getTime() - 3 * MIN)); return [{ at, amount, day: todayIn(run.timezone, at) }] }

    if (run === first) {
      // at one time tomorrow, or on the next day that will do, fever has sold two people more than it has places, as if somebody had set another number there
      const fits = (date: string) => slotTimesOn(run, date).filter(t => { const s = slots.get(`${date} ${t}`); return !s?.closed && s?.kept == null && s?.hall == null && (s?.ours ?? 0) + kept + 2 <= hallOf(run, 'slot') })
        .sort((a, b) => Math.abs(minutesOf(a) - 14 * 60) - Math.abs(minutesOf(b) - 14 * 60))[0]
      const day = Array.from({ length: 10 }, (_, i) => addDays(today, i + 1)).find(fits), time = day && fits(day)
      if (day && time) {
        left.set(`${day} ${time}`, 0)
        for (let more = kept + 2; more > 0;) {
          const people = more > 4 ? d.int(2, 3) : more
          book({ ...base, sold: soldAt(6), own_shop: true, news: news(), lines: party(people, day, time, false) })
          more -= people
        }
      }
    }

    // about a quarter of them came nobody knows how, as in life
    const LINK: Partial<Record<string, Shares<{ link?: Link; code?: Link; from?: From; shop?: boolean }>>> = {
      [third.id]: [[{ link: links.ad }, 60], [{ shop: true }, 22], [{}, 18]],
      [second.id]: [[{ link: links.hotel }, 13], [{ from: PICKS }, 11], [{ from: GIFTS }, 6], [{ from: MUSEUM_BLOG }, 7], [{ shop: true }, 36], [{}, 27]],
      [first.id]: [[{ link: links.poster }, 14], [{ code: links.newsletter }, 5], [{ from: PICKS }, 9], [{ from: SEARCH }, 7], [{ from: CITY_GUIDE }, 6], [{ shop: true }, 34], [{}, 25]],
    }
    const many = run === first ? 145 : run === second ? 83 : 30, days = run === third && run !== second ? 10 : 21
    for (const [, how] of d.deal(Array.from({ length: many }), LINK[run.id]!)) {
      const sold = soldAt(days), people = size(), at = seats(sold, lead(), people)
      if (!at) continue
      const link = how.link && how.link.made < sold ? how.link : undefined, code = how.code?.promo && how.code.made < sold ? how.code.promo : null, lines = party(people, at.date, at.time)
      if (code) for (const l of lines) l.discount = Math.round(l.price! / 10)
      if (photo && d.r() < 0.1) lines.push({ name: `${photo.name.en}`, kind: 'extra', qty: 1, price: photo.price, fee: 0, date: at.date, time: at.time, state: lines[0].state })
      if (link && how.link !== links.ad) count(visits, link.id, 'fever', todayIn(run.timezone, sold), 1)
      book({ ...base, sold, lines, from: link ?? how.from, own_shop: how.shop || !!link || !!code, promo: code, news: news() })
    }
    // some come through a reseller, who does not say what was paid
    for (let i = 0; i < (run === first ? 6 : run === second ? 3 : 0); i++) {
      const sold = soldAt(14), at = seats(sold, d.int(1, 6), 2)
      if (at) book({ ...base, sold, channel: 'reseller', lines: party(2, at.date, at.time).map(l => ({ ...l, price: null, fee: null })) })
    }

    if (run === first) {
      // a booking that was paid back, two invitations, and one that was changed to another day: its first tickets do not count, its new ones do
      const early = ago(got, 9), one = seats(early, 13, 0), two = seats(early, 12, 2), other = seats(early, 16, 2)
      if (one) { const lines = party(2, one.date, one.time, false).map(l => ({ ...l, state: 'cancelled' as const })); book({ ...base, sold: early, own_shop: true, news: false, lines, back: back(early, 2, sum(lines, l => l.price!)) }) }
      if (two) book({ ...base, sold: ago(got, 4), channel: 'guest list', lines: [{ name: 'Guest list', qty: 2, price: 0, fee: 0, free: true, date: two.date, time: two.time, state: 'valid' }] })
      if (other && one) {
        const before = party(2, one.date, one.time, false).map(l => ({ ...l, state: 'moved' as const })), after = party(2, other.date, other.time, false).map(l => ({ ...l, state: 'valid' as const })), changed = ago(got, 5)
        const old = book({ ...base, sold: early, own_shop: true, news: true, lines: before, back: [{ at: changed, day: todayIn(run.timezone, changed), amount: sum(before, l => l.price! + l.fee!), change: true }] }, after)
        book({ ...base, sold: changed, own_shop: true, news: true, lines: after, instead_of: old })
      }
    }
    if (run === second && run !== first) {
      // two more refunds, a whole booking and one ticket of three, and a booking that was cancelled too late: that money stays
      const early = ago(got, 7), one = seats(early, 11, 0), two = seats(early, 12, 2)
      if (one) for (const days of [1, null]) {
        const lines = party(2, one.date, one.time, false).map(l => ({ ...l, state: 'cancelled' as const }))
        book({ ...base, sold: ago(early, days ?? 3), own_shop: true, news: false, lines, back: days ? back(early, days, sum(lines, l => l.price!)) : [] })
      }
      if (two) { const [line] = party(1, two.date, two.time, false); book({ ...base, sold: early, from: PICKS, news: true, lines: [{ ...line, qty: 2 }, { ...line, state: 'cancelled' }], back: back(early, 3, line.price!) }) }
    }
  }

  // an event nobody has matched with an exhibition yet: it waits on the page "fever", in no report
  const trail = event(null, 'Winter Light Trail'), d = dice('example-fever:trail'), tonight = todayIn(first.timezone, now)
  for (let i = 0; i < 12; i++) {
    const time = `${d.int(17, 20)}:${d.r() < 0.5 ? '00' : '30'}`
    book({ show: trail, currency: first.currency, sold: new Date(got.getTime() - d.int(1, 10 * 24) * HOUR), own_shop: d.r() < 0.6, news: d.r() < 0.3, lines: [{ name: 'Adult ticket', qty: d.int(1, 3), price: 1800, fee: 180, date: addDays(tonight, d.int(1, 14)), time, state: 'valid' }] })
  }

  const problems = [{ row: 118, reason: 'there is no order number' }, { row: 263, reason: '“31/02/2027” is not a day' }]
  await tx.run(sql`insert into fever_files (id, org_id, filename, rows, fresh, changed, left_out, problems, created_at, finished_at, is_example)
    values (${file}, ${orgId}, 'orders-example.csv', ${lineRows.length + problems.length}, ${orderRows.length}, 0, ${problems.length}, ${sql.json(problems)}, ${got}, ${got}, true)`)
  await insertAll(tx, sql`insert into fever_shows (id, org_id, ref, name, city, run_id, people, timezone, currency, is_example)`, showRows)
  await insertAll(tx, sql`insert into fever_orders (id, org_id, show_id, via, file_id, ref, parent_ref, sold_at, currency, source, medium, campaign, content, site, channel, own_shop,
    promo, news, paid, paid_back, first_id, taken, fee, back, tickets, lines, no_amount, got, is_example)`, orderRows)
  await insertAll(tx, sql`insert into fever_tickets (order_id, ref, org_id, name, kind, free, qty, price, discount, fee, visit_date, visit_time, state)`, lineRows)
}

// ---- a show that is coming, the people waiting for it, and the news list ----

/** a second run of an example exhibition, not on sale yet and shown as coming soon. It has the tickets and extras of the first one */
async function comingShow(tx: Db, orgId: string, examples: RunRow[], shows: RunRow[], now: Date): Promise<string | null> {
  const like = examples.find(r => r.ex_slug === 'mars') ?? examples.find(r => !shows.includes(r)) ?? shows[0], slug = `${like.ex_slug}-denver`, id = newId('run'), venue = newId('ven')
  if (await tx.one(sql`select 1 as yes from runs where org_id = ${orgId} and slug = ${slug}`)) return null
  const starts = openDay(like.weekly, addDays(todayIn('America/Denver', now), 60), 1), ends = openDay(like.weekly, addDays(starts, 120), -1)
  await tx.run(sql`insert into venues (id, org_id, name, city, region, country, address, timezone, currency, locale, tax)
    values (${venue}, ${orgId}, 'Foothill Exhibition Hall', 'Denver', 'Colorado', 'US', 'Five Points, Denver', 'America/Denver', 'USD', 'en', ${sql.json({ mode: 'none', rate_bps: 0, label: { en: 'tax', es: 'impuesto' } })})`)
  await tx.run(sql`insert into runs (id, org_id, exhibition_id, venue_id, slug, status, starts_on, ends_on, weekly, slot_minutes, slot_capacity, last_entry_minutes, day_capacity, open_capacity, fee_per_ticket, fee_display, reschedule_cutoff_hours, early_minutes, late_minutes, is_example, announced)
    values (${id}, ${orgId}, ${like.exhibition_id}, ${venue}, ${slug}, 'draft', ${starts}, ${ends}, ${sql.json(like.weekly)}, ${like.slot_minutes}, ${like.slot_capacity}, ${like.last_entry_minutes}, ${like.day_capacity}, ${like.open_capacity},
      ${like.fee_per_ticket}, ${like.fee_display}, ${like.reschedule_cutoff_hours}, ${like.early_minutes}, ${like.late_minutes}, true, true)`)
  const addons = await addonsOf(tx, like.id, true), twin = new Map(addons.map(a => [a.id, newId('add')])), types = await ticketTypesOf(tx, like.id, true)
  await insertAll(tx, sql`insert into addons (id, org_id, run_id, code, kind, name, description, price, photo, active, sort)`,
    addons.map(a => [twin.get(a.id), orgId, id, a.code, a.kind, sql.json(a.name), sql.json(a.description), a.price, sql.json(a.photo), a.active, a.sort]))
  await insertAll(tx, sql`insert into ticket_types (id, org_id, run_id, code, name, description, access, price, weekend_price, peak_price, admits, online, active, includes, sort)`,
    types.map(t => [newId('typ'), orgId, id, t.code, sql.json(t.name), sql.json(t.description), t.access, t.price, t.weekend_price, t.peak_price, t.admits, t.online, t.active, sql.json(t.includes.map(a => twin.get(a.id))), t.sort]))
  return id
}

interface Crowd { orders: Order[]; coming: string | null; shows: RunRow[]; words: Record<'ask' | 'news' | 'waiting', Record<Locale, string>>; key: string }
/** forty people who asked for news: 28 are on the list, 6 have not confirmed, 6 stopped. Twelve of them ticked the box on the waiting list of the coming show, where 30 wait */
async function people(tx: Db, orgId: string, { orders, coming, shows, words, key }: Crowd, now: Date): Promise<void> {
  const d = dice('example-people'), news: unknown[][] = [], waiting: unknown[][] = []
  const asked = (n: { email: string; locale: Locale; run: string; order?: string; place: 'online' | 'waiting'; at: Date; yes: Date | null; stopped?: Date; by?: 'guest' | 'staff' }) => news.push([newId('nws'), orgId, n.email, keyedHash(key, n.email), n.locale,
    n.run, n.order ?? null, n.place, words.news[n.locale], newOrderToken(), true, true, n.at, n.yes, n.yes && (n.place === 'online' ? 'order' : 'email'), n.stopped ?? null, n.by ?? null])
  // the newest buyers who said yes. Those before them are the ones from whom only a tick was kept
  const buyers = [...new Map(orders.filter(o => o.marketing && o.channel === 'online' && o.status === 'paid').map(o => [o.buyer_email, o])).values()].sort((a, b) => b.paid_at.getTime() - a.paid_at.getTime())
  const emails = [...new Set([...buyers.map(o => o.buyer_email), ...Array.from({ length: 40 }, (_, i) => `guest${i + 1}@example.com`)])]
  for (let i = 0; i < (coming ? 28 : 40); i++) {
    const o = buyers[i], at = o?.created_at ?? ago(now, 1 + i / 2), yes = o?.paid_at ?? new Date(at.getTime() + 4 * MIN), stopped = i >= (coming ? 22 : 34)
    asked({ email: emails[i], locale: o?.locale ?? 'en', run: o?.run_id ?? shows[0].id, order: o?.id, place: 'online', at, yes,
      ...(stopped ? { stopped: new Date(yes.getTime() + (now.getTime() - yes.getTime()) * (0.3 + d.r() * 0.6)), by: i % 3 ? 'guest' : 'staff' } : {}) })
  }
  if (coming) for (let i = 0; i < 30; i++) {
    const email = `waiting${i + 1}@example.com`, locale: Locale = i % 8 === 5 ? 'es' : 'en', at = new Date(now.getTime() - Math.round((0.1 + d.r() * 16) * DAY))
    waiting.push([newId('wai'), orgId, coming, email, keyedHash(key, email), locale, words.waiting[locale], newOrderToken(), true, true, at])
    if (i < 12) asked({ email, locale, run: coming, place: 'waiting', at, yes: i < 6 ? new Date(at.getTime() + d.int(1, 90) * MIN) : null })
  }
  await insertAll(tx, sql`insert into news (id, org_id, email, email_key, locale, run_id, order_id, place, words_id, token, practice, is_example, asked_at, confirmed_at, confirmed_by, stopped_at, stopped_by)`, news)
  await insertAll(tx, sql`insert into waiting (id, org_id, run_id, email, email_key, locale, words_id, token, practice, is_example, created_at)`, waiting)
}

/** what 300 visitors answered in the last 30 days, to the question as it reads once trackers are set up */
async function answers(tx: Db, orgId: string, words: Record<Locale, string>, now: Date): Promise<void> {
  const d = dice('example-answers'), said = d.deal(Array.from({ length: 300 }), [[[true, true, true], 41], [[true, true, false], 5], [[true, false, false], 12], [[false, false, false], 42]] as const)
  await insertAll(tx, sql`insert into privacy_answers (id, org_id, words_id, link, stats, ads, practice, at)`,
    said.map(([, a]) => [newId('ans'), orgId, words[d.r() < 0.15 ? 'es' : 'en'], ...a, true, new Date(now.getTime() - Math.floor(d.r() * 29.9 * DAY) - MIN)]))
}
