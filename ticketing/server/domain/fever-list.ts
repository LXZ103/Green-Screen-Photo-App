import type { FeverOrderIn, FeverTicketIn } from '../../shared/api-marketing'

// An order out of a list from fever's partner site, held against what earlier lists have brought. A list has only numbers to know an order by, and it can be cut in every way:
// some days, one page, only what was paid back. Nothing in here touches the database.

/** an order as it is kept: its event, the exhibition that is, and its tickets in the order they came in */
export interface KeptSale {
  ref: string; via: 'feed' | 'file'; show_id: string; show_ref: string; run_id: string | null; sold_at: Date
  paid: number | null; paid_back: { at: string; amount: number }[]; tickets: FeverTicketIn[]
}
/** the event of an order in the list. id: '' while we have none like it */
export interface ListEvent { id: string; ref: string; run_id: string | null }

const DAY = 86_400_000
const groupBy = <T>(of: T[], key: (x: T) => string): Map<string, T[]> => { const m = new Map<string, T[]>(); for (const x of of) { const l = m.get(key(x)); if (l) l.push(x); else m.set(key(x), [x]) } return m }
/** one order number can stand for two events. The second one is kept as "500+2" */
export const plainNumber = (ref: string): string => ref.replace(/\+\d{1,2}$/, '')
/** the event is no other than the whole list's: staff have only said which exhibition that is */
export const onlySaid = (showRef: string): boolean => showRef.startsWith('run:')
export const sameEvent = (k: Pick<KeptSale, 'show_id' | 'run_id'>, e: ListEvent): boolean => k.show_id === e.id || (!!k.run_id && k.run_id === e.run_id)

/** what was sold, whatever became of it since */
const SOLD = ['name', 'kind', 'qty', 'price', 'discount', 'fee', 'visit_date', 'visit_time'] as const
const sold = (tickets: FeverTicketIn[]): string => tickets.map(t => JSON.stringify(SOLD.map(k => t[k]))).sort().join()
const apart = (k: KeptSale, o: FeverOrderIn): number => Math.abs(+k.sold_at - Date.parse(o.sold_at))
/** 03/04 was the 3rd of April and is the 4th of March now, because staff have changed their answer. At the venue it can be a day earlier or later than by the clock we keep */
const turned = (k: KeptSale, o: FeverOrderIn): boolean => [-DAY, 0, DAY].some(by => {
  const a = new Date(+k.sold_at + by), b = new Date(Date.parse(o.sold_at) + by)
  return a.getUTCFullYear() === b.getUTCFullYear() && a.getUTCDate() === b.getUTCMonth() + 1 && a.getUTCMonth() + 1 === b.getUTCDate()
})
/**
 * This number has stood for another sale until now: a line number, for example, that begins with 1 in every list. The moment of a sale never changes, but for some hours when a list is
 * read with another clock, and for its day and month when they are read the other way round. Whatever the moment, a ticket with the same code is the same sale
 */
export const otherSale = (k: KeptSale, o: FeverOrderIn): boolean =>
  (apart(k, o) > DAY || (apart(k, o) > DAY / 2 && sold(k.tickets) !== sold(o.tickets))) && !turned(k, o) && !k.tickets.some(t => t.door_code && o.tickets.some(x => x.door_code === t.door_code))

export type Seen = Pick<FeverTicketIn, 'name' | 'qty' | 'visit_date' | 'door_code'>
/** as many of each ticket now as before. What only one of the two lists says about its tickets is left out, and so are tickets the new one does not have: it may be a list of adults */
export function sameTickets(now: Seen[], before: Seen[]): boolean {
  const both = (['visit_date', 'door_code'] as const).filter(k => [...now, ...before].every(t => t[k])), names = new Set(now.map(t => t.name))
  const all = (l: Seen[]): string => [...groupBy(l, t => [t.name, ...both.map(k => t[k])].join())].map(([k, same]) => `${k}: ${same.reduce((n, t) => n + t.qty, 0)}`).sort().join('\n')
  return all(now) === all(before.filter(t => names.has(t.name)))
}

/**
 * The number each order of a list is kept under. Which of two events has the plain "500" depends on what else stood in that list. So a sale is found by its number and its event, and
 * never takes the place of another event's. kept: all there is with these numbers, also as "500+2"
 */
export function numbersFor(orders: FeverOrderIn[], kept: KeptSale[], eventOf: (o: FeverOrderIn) => ListEvent): Map<FeverOrderIn, string> {
  const out = new Map<FeverOrderIn, string>(), taken = new Set(kept.map(k => k.ref)), used = new Set<string>(), same = groupBy(kept, k => plainNumber(k.ref))
  const take = (o: FeverOrderIn, ref: string): void => { out.set(o, ref); used.add(ref) }
  /** the sales with this number that are still free, the one that is written just like it first */
  const free = (o: FeverOrderIn): KeptSale[] => (same.get(plainNumber(o.ref)) ?? []).filter(k => !used.has(k.ref)).sort((a, b) => +(b.ref === o.ref) - +(a.ref === o.ref))
  for (const o of orders) {
    const e = eventOf(o), list = free(o), k = list.find(x => x.via === 'feed' && x.ref === o.ref) ?? list.find(x => x.show_id === e.id) ?? list.find(x => sameEvent(x, e))
    if (k) take(o, k.ref)
  }
  // The wrong exhibition was chosen for a list, and now it comes again with the right one: its sales move there. Then most sales of those days are there. One alone is an order with a
  // ticket for each of two exhibitions
  const rest = orders.filter(o => !out.has(o)), at = (o: FeverOrderIn): number => Date.parse(o.sold_at)
  const moved = rest.flatMap(o => { const { ref } = eventOf(o), k = free(o).find(x => x.via === 'file' && (onlySaid(x.show_ref) || onlySaid(ref)) && apart(x, o) <= DAY && sold(x.tickets) === sold(o.tickets)); return k ? [{ o, k }] : [] })
  const days = moved.map(m => at(m.o)), those = rest.filter(o => at(o) >= Math.min(...days) && at(o) <= Math.max(...days))
  if (moved.length === rest.length || (moved.length > 1 && moved.length * 2 > those.length)) for (const { o, k } of moved) take(o, k.ref)
  for (const o of orders) {
    if (out.has(o)) continue
    let ref = o.ref
    for (let n = 2; taken.has(ref) || used.has(ref); n++) ref = `${plainNumber(o.ref)}+${n}`
    take(o, ref)
  }
  return out
}

/** how many tickets these are. Fever's own fee, in a row of its own, is none */
export const pieces = (tickets: FeverTicketIn[]): number => tickets.reduce((n, t) => n + (t.kind === 'fee' ? 0 : t.qty), 0)
const byCode = (tickets: FeverTicketIn[]): Map<string, FeverTicketIn[]> => groupBy(tickets, t => t.door_code ?? '')
const worth = (tickets: FeverTicketIn[]): number => tickets.reduce((n, t) => n + (t.price === null ? 1 : t.price - t.discount) * t.qty, 0), ended = (t: FeverTicketIn): boolean => t.state === 'cancelled'

/** as many of every ticket as before, whatever their codes */
function asMany(o: FeverOrderIn, k: KeptSale): boolean {
  const bare = (l: FeverTicketIn[]): Seen[] => l.filter(t => t.kind !== 'fee').map(t => ({ ...t, door_code: null }))
  return pieces(o.tickets) === pieces(k.tickets) && sameTickets(bare(o.tickets), bare(k.tickets))
}
const codeInBoth = (o: FeverOrderIn, k: KeptSale): boolean => k.tickets.some(t => t.door_code && o.tickets.some(x => x.door_code === t.door_code))
/**
 * The orders of a list that comes again with another column as the ticket code, so that no ticket counts a second time: nearly all orders of those days have as many tickets as before, and
 * not one code that is known. A single one is an order that the end of a page has cut in two. known: which sale each order is
 */
export function otherCodes(orders: FeverOrderIn[], known: Map<FeverOrderIn, KeptSale>): Set<FeverOrderIn> {
  const other = [...known].filter(([o, k]) => !codeInBoth(o, k) && asMany(o, k)).map(([o]) => o), at = (o: FeverOrderIn): number => Date.parse(o.sold_at), days = other.map(at)
  const those = orders.filter(o => at(o) >= Math.min(...days) && at(o) <= Math.max(...days))
  return new Set(other.length > 1 && other.length >= those.length * .8 ? other : [])
}

/**
 * A list can hold only some tickets of an order. With a code on every ticket the others are known: they stay, with what was paid for them and what went back, as they do when fever sends
 * an order itself. The order as the list has it, when nothing says which tickets are missing, or when none is and some have got a new code
 */
export function withOthers(o: FeverOrderIn, k: KeptSale): FeverOrderIn {
  const here = byCode(o.tickets), before = byCode(k.tickets), both = [...o.tickets, ...k.tickets].filter(t => t.kind !== 'fee')
  if (!both.every(t => t.door_code) || [...before.keys()].every(c => !c || here.has(c)) || [...here].some(([c, l]) => pieces(l) < pieces(before.get(c) ?? [])) || (codeInBoth(o, k) && asMany(o, k))) return o
  // an amount that was paid can be the whole order's or that of the tickets in the list. Where every ticket has a price, nobody has to know
  const more = [...here.keys()].some(c => c && !before.has(c)), all = k.paid === o.paid || (!more && k.paid !== null && k.paid > (o.paid ?? 0))
  if (!all && both.some(t => t.price === null)) return o
  // what went back for the tickets that are not in this list. What it says about one that had gone back before is no news
  const back = (l: { amount: number }[]): number => l.reduce((n, b) => n + b.amount, 0), gone = o.tickets.filter(ended), known = gone.filter(t => before.get(t.door_code ?? '')?.every(ended))
  const stays = back(k.paid_back) - Math.round(back(o.paid_back) * (worth(gone) ? worth(known) / worth(gone) : 1))
  // a fee for the whole order stands at the first ticket a list has of it. That one is known already, at another ticket
  const fees = (l: FeverTicketIn[]): number => l.reduce((n, t) => n + (t.fee ?? 0) * t.qty, 0), sameFee = !more && fees(o.tickets) === fees(k.tickets)
  const tickets = [...new Set([...before.keys(), ...here.keys()])].flatMap(c => {
    const now = here.get(c) ?? [], was = before.get(c) ?? []
    return now.length && (c || now.length >= was.length) ? now.map((t, i) => (sameFee && was[i] ? { ...t, fee: was[i].fee } : t)) : was
  })
  return { ...o, paid: all ? k.paid : null, paid_back: stays > 0 ? [...o.paid_back, { at: null, amount: stays }] : o.paid_back, tickets: tickets.map((t, i) => ({ ...t, ref: String(i + 1) })) }
}
/** whether tickets that are known would go with this order: there are fewer now, or, where every ticket has a code, other ones */
export function losesSome(o: FeverOrderIn, k: KeptSale): boolean {
  const here = byCode(o.tickets.filter(t => t.kind !== 'fee'))
  return pieces(o.tickets) < pieces(k.tickets) || (!here.has('') && k.tickets.some(t => t.door_code && !here.has(t.door_code)) && !asMany(o, k))
}
