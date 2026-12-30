import type { Seller, SourcesReport } from './api-marketing'
import { mediumDate } from './format'

// All shows side by side: the shapes of the back office's page and the rules that the page and its file have in common.
// A show is an exhibition, a city is one of its runs. Amounts in different currencies are never added together, and never compared.

/** open to guests now · on sale before it opens · sales stopped · shown as coming soon · nobody sees it yet · over */
export type CityState = 'now' | 'soon' | 'paused' | 'coming' | 'draft' | 'ended'

/** what stayed with each seller: paid less paid back. tickets: those whose price we know, free ones too. Fever does not always tell */
export interface ShowMoney { currency: string; ours: number; fever: number; taken: number; back: number; tickets: number }
/** people with a ticket for today or one of the 13 days after it, and the places there are then, never fewer than people. places null: none are kept for fever, and only fever was asked for */
export interface NextDays {
  ours: number; fever: number; places: number | null
  /** open tickets belong to no day, so they are in none of the numbers above. places null: there is no number for them */
  open: { ours: number; fever: number; places: number | null } | null
}
export interface ShowNumbers {
  /** tickets sold on the days asked for · on as many days before them, null when none of the days has come yet */
  ours: number; fever: number; before: number | null
  money: ShowMoney[]
  /** null: closed on all of these days, or not on sale and nobody is booked */
  next: NextDays | null
}
export interface ShowCity extends ShowNumbers {
  run_id: string; city: string; venue: string; currency: string; is_example: boolean
  /** can_buy: guests find a ticket in the shop */
  state: CityState; can_buy: boolean; starts_on: string; ends_on: string
}
export interface ShowLine { id: string; name: string; short: string; /** in the order cityRank gives them */ cities: ShowCity[] }
export interface ShowsReport {
  range: { from: string; to: string }
  /** the day it is now at the venue furthest behind, and at the one furthest ahead */
  today: { first: string; last: string }
  sellers: Seller; which: 'real' | 'practice'; both: boolean; practice: boolean
  shows: ShowLine[]
  fever: SourcesReport['fever']
  /** orders of fever's that came without an amount, or in another currency than the exhibition's: tickets without money */
  without_amount: number
}

// ---- words ----

/** the order guests see cities in: go now, buy for later, nothing right now, only coming. What nobody sees, and what is over, stands last */
export const cityRank = (c: Pick<ShowCity, 'state' | 'can_buy'>): number =>
  c.state === 'ended' ? 5 : c.state === 'draft' ? 4 : c.state === 'coming' ? 3 : c.state === 'paused' || !c.can_buy ? 2 : c.state === 'soon' ? 1 : 0
/** what the page lists at first: what is on sale, and what is coming */
export const isListed = (c: Pick<ShowCity, 'state'>): boolean => c.state === 'now' || c.state === 'soon' || c.state === 'coming'

/** "15 May"; far away with its year */
const near = (date: string, today: string): string => (Math.abs(Date.parse(date) - Date.parse(today)) < 300 * 86_400_000 ? mediumDate(date, 'en').replace(/ \d{4}$/, '') : mediumDate(date, 'en'))
export function cityWords(c: Pick<ShowCity, 'state' | 'can_buy' | 'starts_on' | 'ends_on'>, today: string): string {
  const shop = c.can_buy ? '' : ', nothing to buy online'
  switch (c.state) {
    case 'now': return `on now until ${near(c.ends_on, today)}${shop}`
    case 'soon': return `on sale, opens ${near(c.starts_on, today)}${shop}`
    case 'coming': return 'coming soon'
    case 'paused': return 'sales paused'
    default: return c.state
  }
}
const BEST = ['on now', 'on sale', 'not on sale right now', 'coming soon', 'draft', 'ended']
/** a show with several cities says what the best of them does: "on now in 1 of 3 cities" */
export function showWords(cities: ShowCity[], today: string): string {
  if (cities.length === 1) return cityWords(cities[0], today)
  const best = Math.min(...cities.map(cityRank)), n = cities.filter(c => cityRank(c) === best).length, all = cities.length
  return `${BEST[best]} in ${n < all ? `${n} of ${all}` : all === 2 ? 'both' : `all ${all}`} cities`
}

// ---- sums ----

export const stays = (m: ShowMoney): number => m.ours + m.fever
/** money per ticket; null without a ticket to share it out over, or when more was paid back than taken */
export const each = (m: ShowMoney | undefined): number | null => (m && m.tickets > 0 && stays(m) >= 0 ? Math.round(stays(m) / m.tickets) : null)
export const tickets = (n: Pick<ShowNumbers, 'ours' | 'fever'>): number => n.ours + n.fever
export const change = (n: ShowNumbers): number | null => (n.before === null ? null : tickets(n) - n.before)
/** how full, from 0 to 1; null when there are no places to fill */
export const full = (d: NextDays | null): number | null => (d?.places ? (d.ours + d.fever) / d.places : null)

/** where nobody said how many places there are, there are as many as people */
const known = (d: { ours: number; fever: number; places: number | null }): number => d.places ?? d.ours + d.fever
const both = <T extends { ours: number; fever: number; places: number | null }>(a: T, b: T) =>
  ({ ours: a.ours + b.ours, fever: a.fever + b.fever, places: a.places === null && b.places === null ? null : known(a) + known(b) })
/** several cities as one: every number added up, money by currency */
export function sumOf(cities: ShowNumbers[]): ShowNumbers {
  const out: ShowNumbers = { ours: 0, fever: 0, before: null, money: [], next: null }
  for (const c of cities) {
    out.ours += c.ours; out.fever += c.fever
    if (c.before !== null) out.before = (out.before ?? 0) + c.before
    for (const m of c.money) {
      const had = out.money.find(x => x.currency === m.currency)
      if (had) { had.ours += m.ours; had.fever += m.fever; had.taken += m.taken; had.back += m.back; had.tickets += m.tickets }
      else out.money.push({ ...m })
    }
    if (c.next) out.next = out.next ? { ...both(out.next, c.next), open: out.next.open && c.next.open ? both(out.next.open, c.next.open) : out.next.open ?? c.next.open } : c.next
  }
  return out
}

// ---- rows ----

/** a show, or one of its cities. currency: the one it stands with when money is compared, which is the one it sold most tickets in */
export interface ShowRow { id: string; name: string; short: string; cities: ShowCity[]; numbers: ShowNumbers; currency: string; parts: ShowRow[] }
const rowOf = (id: string, name: string, short: string, cities: ShowCity[]): ShowRow => {
  const numbers = sumOf(cities), most = [...numbers.money].sort((a, b) => b.tickets - a.tickets)[0]
  return { id, name, short, cities, numbers, currency: most?.tickets ? most.currency : cities[0].currency, parts: cities.length > 1 ? cities.map(c => rowOf(c.run_id, c.city, c.city, [c])) : [] }
}
/** what is listed, each show once, with only those of its cities that are listed: so its numbers are always the sum of what stands below it */
export const rowsOf = (shows: ShowLine[], everything: boolean): ShowRow[] =>
  shows.flatMap(s => { const cities = everything ? s.cities : s.cities.filter(isListed); return cities.length ? [rowOf(s.id, s.name, s.short, cities)] : [] })

/** the busiest currency first. Never the one with the most money, which cannot be compared */
export function currenciesIn(rows: ShowRow[]): string[] {
  const sold = new Map<string, number>()
  for (const r of rows) { for (const m of r.numbers.money) sold.set(m.currency, (sold.get(m.currency) ?? 0) + m.tickets); if (!sold.has(r.currency)) sold.set(r.currency, 0) }
  return [...sold].sort(([a, x], [b, y]) => y - x || a.localeCompare(b)).map(([currency]) => currency)
}

export const SORTS = ['show', 'status', 'tickets', 'change', 'money', 'each', 'next'] as const
export type Sort = (typeof SORTS)[number]
/** sorted by an amount, rows stand together by currency, because only within one can they be compared */
export const byMoney = (by: Sort): boolean => by === 'money' || by === 'each'
/** up: the smallest first. What has no number stands last either way, and equal ones stay in the order they came in: what is on now first, then as the server has them */
export function sortRows(rows: ShowRow[], by: Sort, up: boolean, order: string[] = currenciesIn(rows)): ShowRow[] {
  const money = (r: ShowRow) => r.numbers.money.find(m => m.currency === r.currency)
  // a city can have a currency that nothing was sold in yet
  const place = (r: ShowRow) => (order.includes(r.currency) ? order.indexOf(r.currency) : order.length)
  const rank = (r: ShowRow) => Math.min(...r.cities.map(cityRank))
  const value = (r: ShowRow): number | string | null => {
    switch (by) {
      case 'show': return r.name
      case 'status': return rank(r)
      case 'tickets': return tickets(r.numbers)
      case 'change': return change(r.numbers)
      case 'money': { const m = money(r); return m ? stays(m) : null }
      case 'each': return each(money(r))
      case 'next': return full(r.numbers.next)
    }
  }
  const compare = (a: ShowRow, b: ShowRow): number => {
    const x = value(a), y = value(b)
    if (x === null || y === null) return +(x === null) - +(y === null)
    return (typeof x === 'string' ? x.localeCompare(String(y)) : x - Number(y)) * (up ? 1 : -1)
  }
  return rows.map(r => ({ ...r, parts: sortRows(r.parts, by, up, order) }))
    .sort((a, b) => (byMoney(by) ? place(a) - place(b) : 0) || compare(a, b) || tickets(b.numbers) - tickets(a.numbers) || rank(a) - rank(b))
}
