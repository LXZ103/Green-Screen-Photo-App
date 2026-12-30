import {
  AD_LABELS, HEARD_LABELS, SOURCE_KINDS,
  type AdCompany, type Heard, type LinkPlace, type OrderCameFrom, type Seller, type SourceKind, type SourceNumbers, type SourceRow, type SourcesReport,
} from '../../shared/api-marketing'
import type { Config } from '../config'
import { sql, type Db, type Sql } from '../db/index'
import { addDays, todayIn } from '../lib/tz'
import { dayAlone } from './fever'
import { companyFacts, MAKER_COMPANY, makersInUse } from './marketing'
import { currenciesOf, money, n, toCsv, type Cell, type Scope } from './reports'

// Where sales came from: our own orders and fever's, each order once, under the best answer we have. The report, a link's page and the line on an
// order all read the two statements below, so they can never disagree.

/**
 * the link an order belongs to: by its campaign word (l), else by its promo code (p). Needs the source joined as s.
 * invented: whether this sale is an example or was made in practice mode. Only then can it belong to an example link, so no real sale ever stands under an invented name
 */
const LINKS = (org: Sql, promo: Sql, invented: Sql): Sql => sql`left join links l on l.org_id = ${org} and l.campaign = lower(s.campaign) and (${invented} or not l.is_example)
  left join links p on l.id is null and p.org_id = ${org} and p.promo = upper(${promo}) and (${invented} or not p.is_example)`
/** the first of these that is known */
const OUR_KIND = sql`case when l.id is not null or p.id is not null then 'link' when coalesce(s.source, s.medium, s.campaign) is not null then 'words' when s.ad is not null then 'ad'
  when s.site is not null then 'site' when s.heard is not null then 'heard' when s.came then 'straight' else 'unknown' end`
const FEVER_KIND = sql`case when l.id is not null or p.id is not null then 'link' when coalesce(s.source, s.medium, s.campaign) is not null then 'words'
  when s.own_shop then 'shop' when s.site is not null then 'site' else 'unknown' end`
/** what makes two orders of one kind stand on the same line */
const WORDS_KEY = sql`lower(coalesce(s.campaign, s.medium, '') || '|' || coalesce(s.source, ''))`
const OUR_KEY = sql`case ${OUR_KIND} when 'link' then coalesce(l.id, p.id) when 'words' then ${WORDS_KEY} when 'ad' then s.ad when 'site' then s.site when 'heard' then s.heard else '' end`
const FEVER_KEY = sql`case ${FEVER_KIND} when 'link' then coalesce(l.id, p.id) when 'words' then ${WORDS_KEY} when 'site' then s.site else '' end`

// An order of ours has a run of ours. Both are asked for by their id alone: with the company as well, a database without statistics reads all runs, or all payments, again for every order.
const OUR_PLACE = sql`join runs r on r.id = o.run_id join venues v on v.id = r.venue_id left join order_sources s on s.order_id = o.id ${LINKS(sql`o.org_id`, sql`o.promo_code`, sql`o.practice`)}`
/** an event of fever's counts once somebody has said which exhibition it is */
const FEVER_PLACE = sql`fever_orders s join fever_shows w on w.id = s.show_id and not w.ignored join runs r on r.id = w.run_id join venues v on v.id = r.venue_id ${LINKS(sql`s.org_id`, sql`s.promo`, sql`s.is_example`)}`

const dayOf = (at: Sql): Sql => sql`to_char(${at} at time zone v.timezone, 'YYYY-MM-DD')`
/** days: null = all there are. runs: some of them, instead of the one or all of them */
export interface SourceScope { orgId: string; runId: string | null; runs?: string[]; days: { from: string; to: string } | null; practice: boolean; seller: Seller; since: string | null }
const ofRuns = (run: Sql, s: SourceScope): Sql => (s.runs ? sql`and ${run} in ${sql.in(s.runs)}` : s.runId ? sql`and ${run} = ${s.runId}` : sql``)
const inDays = (at: Sql, s: SourceScope): Sql => (s.days ? sql`and ${at} >= ${addDays(s.days.from, -1) + 'T00:00:00Z'}::timestamptz and ${at} < ${addDays(s.days.to, 2) + 'T00:00:00Z'}::timestamptz and ${dayOf(at)} between ${s.days.from} and ${s.days.to}` : sql``)
/** since: when we began to ask buyers where they came from. Practice sales and examples reach back further than that, and "before we began to ask" would hide why nobody knows */
export const sourceScope = (s: Scope, seller: Seller, practice: boolean, since: string | null): SourceScope => ({ orgId: s.orgId, runId: s.run?.id ?? null, days: { from: s.from, to: s.to }, practice, seller, since: practice ? null : since })

export type Which = 'real' | 'practice'
/**
 * Real sales, or sales made in practice mode and examples: never both in one sum. asked: what the page wants to see; else the real ones as soon as there is one. both: there is something of each to look at.
 * Once practice mode is off there is nothing to choose, because what was only sold in it is in no report any more.
 */
export async function whichSales(db: Db, orgId: string, practiceMode: boolean, asked?: Which): Promise<{ which: Which; both: boolean }> {
  if (!practiceMode) return { which: 'real', both: false }
  const there = (await db.one<{ sold: boolean; opened: boolean; invented: boolean }>(sql`select
    exists (select 1 from orders where org_id = ${orgId} and paid_at is not null and not practice)
      or exists (select 1 from fever_orders s join fever_shows w on w.id = s.show_id and not w.ignored where s.org_id = ${orgId} and not s.is_example) as sold,
    exists (select 1 from link_days d join links l on l.id = d.link_id and l.org_id = d.org_id where d.org_id = ${orgId} and not d.practice and not l.is_example) as opened,
    exists (select 1 from orders where org_id = ${orgId} and paid_at is not null and practice) or exists (select 1 from fever_orders where org_id = ${orgId} and is_example)
      or exists (select 1 from links where org_id = ${orgId} and is_example) or exists (select 1 from link_days where org_id = ${orgId} and practice) as invented`))!
  return { which: asked ?? (there.sold ? 'real' : 'practice'), both: (there.sold || there.opened) && there.invented }
}

/** one part of a line: what one seller sold, or paid back, for one run under one answer. reason: why it is not known, when it is not. untold: tickets among them that came without a price */
export interface SourcePart {
  seller: 'ours' | 'fever'; run_id: string; kind: SourceKind; key: string; currency: string; reason: 'desk' | 'online' | 'before' | 'fever'; orders: number; tickets: number; untold: number; taken: number; back: number
}

/** exactly the sums of channelsReport: paid orders on the day they were paid, refunds on the day they went back, free orders without money, no gift vouchers */
async function ourParts(db: Db, s: SourceScope, onlyLinks: boolean): Promise<SourcePart[]> {
  const mine = sql`o.org_id = ${s.orgId} ${ofRuns(sql`o.run_id`, s)} and o.practice = ${s.practice} and o.kind <> 'voucher' ${onlyLinks ? sql`and (l.id is not null or p.id is not null)` : sql``}`
  const reason = sql`case when ${s.since}::timestamptz is not null and o.created_at < ${s.since}::timestamptz then 'before' when o.channel <> 'online' then 'desk' else 'online' end`
  const [sold, back] = await Promise.all([
    db.query<SourcePart>(sql`select 'ours' as seller, run_id, kind, key, currency, reason, count(*)::int as orders, sum(tickets)::int as tickets, 0 as untold, sum(taken)::float8 as taken, 0::float8 as back from (
        select o.run_id, ${OUR_KIND} as kind, ${OUR_KEY} as key, o.currency, ${reason} as reason,
          (select coalesce(sum(i.qty), 0) from order_items i where i.order_id = o.id and i.kind = 'ticket') as tickets,
          case when exists (select 1 from payments f where f.order_id = o.id and f.provider = 'comp' and f.kind = 'charge' and f.status = 'succeeded') then 0 else o.total end as taken
        from orders o ${OUR_PLACE} where ${mine} and o.paid_at is not null ${inDays(sql`o.paid_at`, s)}) x group by run_id, kind, key, currency, reason`),
    db.query<SourcePart>(sql`select 'ours' as seller, run_id, kind, key, currency, reason, 0 as orders, 0 as tickets, 0 as untold, 0::float8 as taken, sum(amount)::float8 as back from (
        select o.run_id, ${OUR_KIND} as kind, ${OUR_KEY} as key, o.currency, ${reason} as reason, y.amount from payments y join orders o on o.id = y.order_id and o.org_id = y.org_id ${OUR_PLACE}
        where ${mine} and y.kind = 'refund' and y.provider <> 'comp' and y.status = 'succeeded' ${inDays(sql`y.created_at`, s)}) x group by run_id, kind, key, currency, reason`),
  ])
  return [...sold, ...back]
}
/** a booking of fever's stands on its first order: its money, its tickets, its day, its words. settleFever has worked them out, so no ticket is read here */
async function feverParts(db: Db, s: SourceScope, onlyLinks: boolean): Promise<SourcePart[]> {
  const theirs = sql`s.org_id = ${s.orgId} ${ofRuns(sql`w.run_id`, s)} and s.is_example = ${s.practice} and s.first_id is null ${onlyLinks ? sql`and (l.id is not null or p.id is not null)` : sql``}`
  const [sold, back] = await Promise.all([
    db.query<SourcePart>(sql`select 'fever' as seller, run_id, kind, key, currency, 'fever' as reason, (count(*) filter (where lines > 0))::int as orders, sum(tickets)::int as tickets,
          coalesce(sum(tickets) filter (where no_amount), 0)::int as untold, sum(taken)::float8 as taken, 0::float8 as back from (
        select w.run_id, ${FEVER_KIND} as kind, ${FEVER_KEY} as key, s.currency, s.taken, s.lines, s.tickets, s.no_amount from ${FEVER_PLACE} where ${theirs} ${inDays(sql`s.sold_at`, s)}) x
        where lines > 0 or taken > 0 group by run_id, kind, key, currency`),
    db.query<SourcePart>(sql`select 'fever' as seller, run_id, kind, key, currency, 'fever' as reason, 0 as orders, 0 as tickets, 0 as untold, 0::float8 as taken, sum(amount)::float8 as back from (
        select w.run_id, ${FEVER_KIND} as kind, ${FEVER_KEY} as key, s.currency, (b.value->>'amount')::float8 as amount from ${FEVER_PLACE} cross join lateral jsonb_array_elements(s.back) b
        where ${theirs} and s.back <> '[]'::jsonb ${s.days ? sql`and b.value->>'day' between ${s.days.from} and ${s.days.to}` : sql``}) x group by run_id, kind, key, currency`),
  ])
  return [...sold, ...back]
}
export async function sourceParts(db: Db, s: SourceScope, onlyLinks = false): Promise<SourcePart[]> {
  const [ours, fever] = await Promise.all([s.seller === 'fever' ? [] : ourParts(db, s, onlyLinks), s.seller === 'ours' ? [] : feverParts(db, s, onlyLinks)])
  return [...ours, ...fever]
}
/** what the page says about fever's part: its fee, and what fever did not tell */
export async function feverNotes(db: Db, s: SourceScope): Promise<{ currency: string; fee: number; fee_unknown: number; without_amount: number }[]> {
  if (s.seller === 'ours') return []
  return db.query(sql`select s.currency, coalesce(sum(s.fee), 0)::float8 as fee, (count(*) filter (where s.fee is null and not s.no_amount))::int as fee_unknown, (count(*) filter (where s.no_amount))::int as without_amount
    from fever_orders s join fever_shows w on w.id = s.show_id and not w.ignored join runs r on r.id = w.run_id join venues v on v.id = r.venue_id
    where s.org_id = ${s.orgId} ${s.runId ? sql`and w.run_id = ${s.runId}` : sql``} and s.is_example = ${s.practice} and s.first_id is null and s.lines > 0 ${inDays(sql`s.sold_at`, s)} group by s.currency`)
}

/** how often each link was opened, towards the page of the seller asked for. A visit to an example link is as invented as the link */
export async function linkVisits(db: Db, s: SourceScope): Promise<{ link_id: string; page: 'own' | 'fever'; visits: number }[]> {
  return db.query(sql`select d.link_id, d.page, sum(d.visits)::int as visits from link_days d join links l on l.id = d.link_id and l.org_id = d.org_id
    where d.org_id = ${s.orgId} and (d.practice or l.is_example) = ${s.practice} ${s.runId ? sql`and l.run_id = ${s.runId}` : sql``} ${s.days ? sql`and d.day between ${s.days.from} and ${s.days.to}` : sql``}
      ${s.seller === 'all' ? sql`` : sql`and d.page = ${s.seller === 'ours' ? 'own' : 'fever'}`} group by d.link_id, d.page`)
}
/** what says whether the visits to a link can be counted. counted: one to its fever page has been, at any time */
export interface LinkFacts { id: string; name: string; place: LinkPlace; run_id: string | null; currency: string | null; own_page: boolean; fever_page: boolean; counted: boolean }
export const LINK_FACTS = sql`l.id, l.name, l.place, l.run_id, v.currency, l.own_page, l.fever_url is not null as fever_page,
  exists (select 1 from link_days d where d.link_id = l.id and d.page = 'fever' and d.visits > 0) as counted`
/** a link with its run and its venue, for LINK_FACTS */
export const LINK_PLACE = sql`links l left join runs r on r.id = l.run_id and r.org_id = l.org_id left join venues v on v.id = r.venue_id`
/**
 * whether people go to fever by the link's long address, past us, so that nobody can count them: an online ad, a shop in practice mode, whose own address may still change,
 * and a code that was printed then. The last one shows by itself: fever sold under the link, and nobody was ever seen on the way there
 */
export const straightToFever = (l: LinkFacts, practiceMode: boolean, soldAtFever: boolean): boolean => l.fever_page && (l.place === 'ad' || practiceMode || (!l.counted && soldAtFever))

/** the words of a line. link: the name of the link with this id */
export function sourceLabel(kind: SourceKind, key: string, link?: string): string {
  if (kind === 'link') return link ?? 'a link'
  if (kind === 'words') return key.split('|').filter(Boolean).join(' · ')
  if (kind === 'ad') return AD_LABELS[key as AdCompany] ?? key
  if (kind === 'heard') return HEARD_LABELS[key as Heard] ?? key
  return kind === 'site' ? key : kind === 'shop' ? 'fever’s own shop' : kind === 'straight' ? 'came straight to us' : 'we don’t know'
}
export const kindOrder = (kind: SourceKind): number => SOURCE_KINDS.indexOf(kind)

/** the line "came from" on one of our orders, and what its buyer said about news */
export async function cameFrom(db: Db, orgId: string, orderId: string): Promise<OrderCameFrom | undefined> {
  const r = await db.one<{ kind: SourceKind; key: string; link: string | null; heard: Heard | null; ticked: boolean; news: 'on' | 'waiting' | 'stopped' | null }>(sql`
    select ${OUR_KIND} as kind, ${OUR_KEY} as key, coalesce(l.name, p.name) as link, s.heard,
      o.marketing and o.status in ('paid', 'refunded') and o.created_at < (select (value #>> '{}')::timestamptz from meta where key = 'sources_since') as ticked,
      (select case when n.stopped_at is not null then 'stopped' when n.confirmed_at is not null then 'on' else 'waiting' end from news n where n.order_id = o.id and o.status in ('paid', 'refunded') order by n.asked_at desc limit 1) as news
    from orders o ${OUR_PLACE} where o.org_id = ${orgId} and o.id = ${orderId}`)
  return r && { source: { kind: r.kind, label: sourceLabel(r.kind, r.key, r.link ?? undefined), link_id: r.kind === 'link' ? r.key : null, heard: r.heard }, news: r.news ?? (r.ticked ? 'ticked' : null) }
}

// ---- the report, and the same as a file ----

/** the most lines the page draws. The file holds them all */
const MOST_LINES = 200
/** of these there can be any number. Of the others there is a handful, and none of them is ever among the lines left out: least of all "we don't know" */
const ENDLESS: SourceKind[] = ['link', 'words', 'site']

const nothing = (): SourceNumbers => ({ orders: 0, tickets: 0, taken: 0, back: 0, stays: 0 })
function add(to: SourceNumbers, p: Pick<SourceNumbers, 'orders' | 'tickets' | 'taken' | 'back'>): void {
  to.orders += p.orders; to.tickets += p.tickets; to.taken += p.taken; to.back += p.back; to.stays += p.taken - p.back
}
interface Line extends SourceRow { by: { ours: SourceNumbers; fever: SourceNumbers } }
interface Group { currency: string; lines: Line[]; parts: SourcePart[] }
const largest = (a: SourceRow, b: SourceRow): number => b.stays - a.stays || b.orders - a.orders || (b.visits ?? 0) - (a.visits ?? 0) || a.label.localeCompare(b.label) || a.key.localeCompare(b.key)
const asShown = (a: SourceRow, b: SourceRow): number => kindOrder(a.kind) - kindOrder(b.kind) || largest(a, b)

/** every line there is, in one group for each currency: the run's own first, else the busiest, never the one with the most money, which cannot be compared */
async function linesOf(db: Db, s: Scope, scope: SourceScope): Promise<Group[]> {
  const [parts, opened] = await Promise.all([sourceParts(db, scope), linkVisits(db, scope)])
  const visits = new Map<string, number>()
  for (const v of opened) visits.set(v.link_id, (visits.get(v.link_id) ?? 0) + v.visits)
  const ids = new Set([...visits.keys(), ...parts.filter(p => p.kind === 'link').map(p => p.key)])
  const links = new Map((ids.size ? await db.query<LinkFacts>(sql`select ${LINK_FACTS} from ${LINK_PLACE} where l.org_id = ${s.orgId} and l.id in ${sql.in([...ids])}`) : []).map(l => [l.id, l]))

  const groups = new Map<string, { orders: number; lines: Map<string, Line>; parts: SourcePart[] }>()
  const groupOf = (currency: string) => {
    let g = groups.get(currency)
    if (!g) groups.set(currency, g = { orders: 0, lines: new Map(), parts: [] })
    return g
  }
  const lineOf = (currency: string, kind: SourceKind, key: string): Line => {
    const all = groupOf(currency).lines, id = `${kind}|${key}`
    let l = all.get(id)
    if (!l) all.set(id, l = { kind, key, label: sourceLabel(kind, key, links.get(key)?.name), visits: null, why: null, ours: 0, fever: 0, ...nothing(), by: { ours: nothing(), fever: nothing() } })
    return l
  }
  const busiest = (): string[] => [...groups].sort(([a, x], [b, y]) => +(b === s.run?.currency) - +(a === s.run?.currency) || y.orders - x.orders || a.localeCompare(b)).map(([currency]) => currency)

  if (s.run) groupOf(s.run.currency)
  for (const p of parts) {
    const l = lineOf(p.currency, p.kind, p.key), g = groupOf(p.currency)
    add(l, p); add(l.by[p.seller], p)
    l[p.seller] += p.orders; g.orders += p.orders; g.parts.push(p)
  }
  // a link that was opened and sold nothing is worth knowing too. It stands with the money of its own exhibition; one to the front page has none, and stands with the busiest
  for (const id of visits.keys()) { const home = links.get(id)?.currency; if (home) lineOf(home, 'link', id) }
  const first = busiest()[0] ?? (visits.size ? (await currenciesOf(db, s.orgId))[0]?.currency : undefined)
  for (const id of visits.keys()) if (first && links.get(id)?.currency === null) lineOf(first, 'link', id)

  return busiest().map(currency => {
    const g = groups.get(currency)!, lines = [...g.lines.values()]
    for (const l of lines) {
      const link = l.kind === 'link' ? links.get(l.key) : undefined
      if (!link) continue
      const seen = visits.get(link.id) ?? 0, pastUs = scope.seller !== 'ours' && straightToFever(link, s.practice, l.fever > 0)
      l.why = s.run && link.run_id !== s.run.id ? 'elsewhere' : (scope.seller === 'ours' && !link.own_page) || (scope.seller === 'fever' && !link.fever_page) ? 'page' : !pastUs ? null : seen ? 'partly' : 'straight'
      l.visits = l.why && l.why !== 'partly' ? null : seen
    }
    return { currency, lines: lines.sort(asShown), parts: g.parts }
  })
}

/** when we began to keep where buyers came from: the moment this database got its tables for it */
const askedSince = async (db: Db): Promise<string | null> => (await db.one<{ at: string }>(sql`select value #>> '{}' as at from meta where key = 'sources_since'`))?.at ?? null

/** how far fever's figures reach, and how many of its orders, from any day, are in no report until somebody says which exhibition they belong to */
export async function feverState(db: Db, s: Scope, practice: boolean, feed: boolean): Promise<SourcesReport['fever']> {
  const r = (await db.one<{ newest: Date | null; newest_day: string | null; loaded: Date | null; heard: Date | null; waiting: number }>(sql`select y.newest, ${dayAlone(s.orgId, sql`${practice}`, sql`y.newest`)} as newest_day,
    (select max(finished_at) from fever_files where org_id = ${s.orgId} and is_example = ${practice}) as loaded,
    (select last_ok_at from fever_feed where org_id = ${s.orgId} and not ${practice}) as heard,
    (select count(*)::int from fever_orders s join fever_shows w on w.id = s.show_id and not w.ignored and w.run_id is null where s.org_id = ${s.orgId} and s.is_example = ${practice} and s.first_id is null and s.lines > 0) as waiting
    from (select max(s.sold_at) as newest from fever_orders s join fever_shows w on w.id = s.show_id and not w.ignored where s.org_id = ${s.orgId} and s.is_example = ${practice}) y`))!
  if (!r.newest && (practice || !feed)) return null
  const got = Math.max(r.loaded?.getTime() ?? 0, r.heard?.getTime() ?? 0)
  return { newest: r.newest?.toISOString() ?? null, newest_day: r.newest_day, got: got ? new Date(got).toISOString() : null, waiting: r.waiting, feed: feed && !practice }
}

export async function sourcesReport(db: Db, s: Scope, seller: Seller, asked: Which | undefined, config: Pick<Config, 'fever' | 'adTrackers'>): Promise<SourcesReport> {
  const { which, both } = await whichSales(db, s.orgId, s.practice, asked), practice = which === 'practice'
  const since = await askedSince(db), scope = sourceScope(s, seller, practice, since)
  const [groups, notes, countries, fever, makers] = await Promise.all([
    linesOf(db, s, scope), feverNotes(db, scope), currenciesOf(db, s.orgId), feverState(db, s, practice, !!config.fever),
    companyFacts(db, s.orgId).then(facts => makersInUse(db, s.orgId, facts, config.adTrackers)),
  ])
  return {
    range: { run: s.run?.id ?? null, from: s.from, to: s.to }, sellers: seller, which, both, since: scope.since && todayIn(s.run?.timezone ?? 'UTC', new Date(scope.since)),
    groups: groups.map(({ currency, lines, parts }) => {
      const total = { ...nothing(), visits: 0, ours: 0, fever: 0 }, unknown = { desk: 0, online: 0, before: 0, fever: 0 }
      for (const l of lines) { add(total, l); total.visits += l.visits ?? 0; total.ours += l.ours; total.fever += l.fever }
      for (const p of parts) if (p.kind === 'unknown') unknown[p.reason] += p.orders
      const many = lines.filter(l => ENDLESS.includes(l.kind)).sort(largest), few = lines.filter(l => !ENDLESS.includes(l.kind))
      const left = many.splice(MOST_LINES - few.length), rest = nothing()
      for (const l of left) add(rest, l)
      const told = notes.find(x => x.currency === currency)
      return {
        currency, country: s.run?.currency === currency ? s.run.country : countries.find(c => c.currency === currency)?.country ?? null,
        rows: [...many, ...few].sort(asShown).map(({ by: _by, ...row }) => row), more: left.length ? { ...rest, rows: left.length } : null, total,
        known: total.orders - unknown.desk - unknown.online - unknown.before - unknown.fever, unknown,
        fever_fee: told?.fee ?? 0, fever_fee_unknown: told?.fee_unknown ?? 0, without_amount: told?.without_amount ?? 0,
      }
    }),
    fever, trackers: [...new Set(makers.map(m => MAKER_COMPANY[m]))], practice: s.practice,
  }
}

/** the heading a line stands under on the page */
const KIND_NAMES: Record<SourceKind, string> = {
  link: 'your links', words: 'other links and ads', ad: 'other links and ads', site: 'other websites', shop: 'other websites', heard: 'what guests told us', straight: 'came straight to us', unknown: 'we don’t know',
}
/** the report as a file, with every line. One that sold through us and through fever has two rows, so that every column can be added up; how often it was opened therefore stands in its first row only */
export async function sourcesCsv(db: Db, s: Scope, seller: Seller, asked: Which | undefined): Promise<{ filename: string; text: string; rows: number }> {
  const { which } = await whichSales(db, s.orgId, s.practice, asked), practice = which === 'practice'
  const rows: Cell[][] = [], opened = new Set<string>()
  for (const { currency, lines } of await linesOf(db, s, sourceScope(s, seller, practice, null))) {
    for (const l of lines) {
      const sellers = (['ours', 'fever'] as const).filter(k => l.by[k].orders || l.by[k].tickets || l.by[k].taken || l.by[k].back)
      for (const by of sellers.length ? sellers : [null]) {
        const x = by ? l.by[by] : nothing(), visits = l.visits !== null && !opened.has(l.key) ? n(l.visits) : ''
        if (l.kind === 'link') opened.add(l.key)
        rows.push([l.label, KIND_NAMES[l.kind], by, currency, visits, n(x.orders), n(x.tickets), money(x.taken, currency), money(x.back, currency), money(x.stays, currency)])
      }
    }
  }
  return {
    // two files of the same days, one of them with invented sales, must not look alike in a folder
    filename: `where-sales-came-from-${practice ? 'practice-' : ''}${s.from}-${s.to}.csv`, rows: rows.length,
    text: toCsv(['where from', 'kind', 'seller', 'currency', 'visits', 'orders', 'tickets', 'taken', 'paid back', 'after refunds'], rows),
  }
}
