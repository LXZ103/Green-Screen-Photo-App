import type { Access, DayView, RunDetail, SlotView, TicketTypeView } from '../../shared/api'
import type { KioskRun } from '../../shared/api-kiosk'
import { lastEntryOf, minutesOf, timeOf } from './time'

// What a kiosk can sell right now. A kiosk sells for today only: never another day.
// The server decides who really gets a place; this only decides what to offer on the screen.

/** what the guest picked on the "when" screen */
export type Choice = { access: 'timed'; time: string } | { access: 'day' } | { access: 'open' }

export type Nothing = 'paused' | 'soon' | 'ended' | 'closed' | 'last' | 'soldout' | 'nothing'

export interface Offer {
  /** today's entry times that have not ended, soonest first */
  times: SlotView[]
  /** the soonest entry time with room for the whole party */
  next: SlotView | null
  /** the door already lets people in for that time, so it is "go in now" */
  nextIsNow: boolean
  /** minutes until that entry time starts */
  nextIn: number
  /** day tickets: come in at any time today */
  day: { left: number; from: number | null; lastEntry: string } | null
  /** open tickets: no entry time. Offered only while the doors still let people in today. */
  open: { left: number; from: number | null } | null
  /** set when there is nothing at all to buy today: why */
  nothing: Nothing | null
}

const buyable = (state: SlotView['state']) => state === 'available' || state === 'low'

/** the cheapest price today of the ticket types sold for a way of visiting */
function fromPrice(types: TicketTypeView[], access: Access, prices: DayView['prices']): number | null {
  const all = types.filter(t => t.access === access && t.admits === 1).map(t => prices[t.id] ?? t.price)
  const any = all.length ? all : types.filter(t => t.access === access).map(t => prices[t.id] ?? t.price)
  return any.length ? Math.min(...any) : null
}

/**
 * @param minutesNow the venue's clock, as minutes after midnight
 * @param need how many people are in the party so far (1 before anyone has chosen)
 */
export function offerFor(run: RunDetail, day: DayView, rules: KioskRun, minutesNow: number, need: number): Offer {
  const none: Offer = { times: [], next: null, nextIsNow: false, nextIn: 0, day: null, open: null, nothing: null }
  if (run.state === 'ended') return { ...none, nothing: 'ended' }
  if (run.state === 'soon') return { ...none, nothing: 'soon' }
  if (!run.on_sale) return { ...none, nothing: 'paused' }
  if (!day.hours.length) return { ...none, nothing: 'closed' }

  const lastEntry = lastEntryOf(day, rules)
  const doorsStillOpen = lastEntry !== null && minutesNow <= lastEntry
  const has = (access: Access) => run.tickets.some(t => t.access === access)
  const party = Math.max(1, need)

  // a kiosk stands at the door, so an entry time is sold until it ends: the one that is running can still be walked into.
  // The server says which those are (anything it has stopped selling is 'past'); the clock here only drops one that ended since.
  const times = has('timed') ? day.slots.filter(s => s.state !== 'past' && minutesOf(s.time) + rules.slot_minutes > minutesNow) : []
  const next = times.find(s => buyable(s.state) && s.left >= party) ?? null
  const nextIn = next ? minutesOf(next.time) - minutesNow : 0

  const dayTickets = has('day') && day.day && buyable(day.day.state) && day.day.left > 0 && doorsStillOpen
    ? { left: day.day.left, from: fromPrice(run.tickets, 'day', day.prices), lastEntry: timeOf(lastEntry!) } : null
  const openTickets = has('open') && day.open && buyable(day.open.state) && day.open.left > 0 && doorsStillOpen
    ? { left: day.open.left, from: fromPrice(run.tickets, 'open', day.prices) } : null

  let nothing: Nothing | null = null
  if (!times.some(s => buyable(s.state) && s.left > 0) && !dayTickets && !openTickets) {
    const soldOut = times.some(s => s.state === 'sold_out') || (has('day') && day.day?.state === 'sold_out') || (has('open') && day.open?.state === 'sold_out')
    nothing = !doorsStillOpen ? 'last' : soldOut ? 'soldout' : has('timed') && !times.length ? 'last' : 'nothing'
  }
  return { times, next, nextIsNow: !!next && nextIn <= rules.early_minutes, nextIn, day: dayTickets, open: openTickets, nothing }
}

/** how many places are left for what the guest picked; 0 when it can no longer be bought */
export function leftFor(choice: Choice, offer: Offer): number {
  if (choice.access === 'day') return offer.day?.left ?? 0
  if (choice.access === 'open') return offer.open?.left ?? 0
  const slot = offer.times.find(s => s.time === choice.time)
  return slot && buyable(slot.state) ? slot.left : 0
}

/** the most tickets one kiosk order can hold (the server's rule for kiosks) */
export const MOST_TICKETS = 20
/** the most of one extra in an order */
export const MOST_EXTRAS = 20

export interface Basket { tickets: Record<string, number>; extras: Record<string, number> }

/** how many tickets, and how many people they let in */
export function partyOf(types: TicketTypeView[], access: Access, tickets: Basket['tickets']): { count: number; places: number } {
  let count = 0, places = 0
  for (const t of types) {
    if (t.access !== access) continue
    const qty = tickets[t.id] ?? 0
    count += qty
    places += qty * t.admits
  }
  return { count, places }
}

export const sameChoice = (a: Choice | null, b: Choice | null): boolean =>
  !!a && !!b && a.access === b.access && (a.access !== 'timed' || (b.access === 'timed' && a.time === b.time))
