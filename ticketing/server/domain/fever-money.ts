import type { FeverTicketState } from '../../shared/api-marketing'

// The money of a booking at fever. Fever makes a new order when a guest changes the day, and which of the two orders then carries the money is not
// known. So the rule is right in both ways: tried on 800,000 invented histories. All amounts in whole minor units.

/** price, discount and fee are for one ticket */
export interface MoneyTicket { price: number; discount: number; fee: number; qty: number; state: FeverTicketState }
export interface MoneyOrder {
  id: string; ref: string; parent_ref: string | null
  /** the day it was sold, as a number of days */
  day: number
  /** what the payment lines say was paid; null = fever did not say */
  paid: number | null
  back: { day: number; amount: number }[]
  tickets: MoneyTicket[]
}
export interface BookingMoney { taken: number; fee: number; back: { day: number; amount: number }[]; differs: boolean }

const sum = <T>(list: T[], of: (x: T) => number): number => list.reduce((n, x) => n + of(x), 0)
const within = (n: number, low: number, high: number): number => Math.max(low, Math.min(high, n))
const ended = (t: MoneyTicket): boolean => t.state === 'cancelled'
/** on a first order more off than the ticket costs takes fever's fee off as well: nobody is paid for coming. On a later one it can be the money of the old booking */
const notBelowZero = (t: MoneyTicket): MoneyTicket => (t.discount > t.price ? { ...t, discount: t.price, fee: Math.max(0, t.fee - (t.discount - t.price)) } : t)

/** what one booking brought in: an order and every order that took its place later, oldest first */
export function bookingMoney(orders: MoneyOrder[]): BookingMoney {
  const list = orders.map((o, i) => ({
    ...o, back: o.back.map(b => ({ ...b })), here: o.tickets.filter(t => t.state !== 'moved').map(t => (i ? t : notBelowZero(t))), gone: o.tickets.filter(t => t.state === 'moved'),
  }))
  const later = list.slice(1)
  // 1. money given back because of a change is no refund: it is paid again on the order that took the place, within a day
  let change = 0
  for (const o of list) {
    let most = sum(o.gone, t => (t.price + t.fee) * t.qty)
    const days = list.filter(x => x.parent_ref === o.ref).map(x => x.day)
    for (const b of o.back) if (days.some(d => Math.abs(b.day - d) <= 1)) { const n = Math.min(b.amount, most); b.amount -= n; most -= n; change += n }
  }
  // 2. on a later order a "discount" can be the money of the old booking. The payments say how much of it is
  const plain = sum(list, o => sum(o.here, t => (t.price - t.discount) * t.qty)), fee = sum(list, o => sum(o.here, t => t.fee * t.qty))
  const off = sum(later, o => sum(o.here, t => t.discount * t.qty))
  const known = list.every(o => o.paid !== null), paid = sum(list, o => o.paid ?? 0)
  let old = known ? within(paid - change - plain - fee, 0, off) : off
  const taken = plain + old
  // 3. all other money back: first the price of the tickets that ended, then fever's fee on them, then a favour
  let endedPrice = 0, endedFee = 0
  list.forEach((o, i) => {
    const discounts = sum(o.here, t => t.discount * t.qty), mine = i ? Math.min(old, discounts) : 0
    old -= mine
    endedPrice += sum(o.here.filter(ended), t => (t.price - t.discount) * t.qty + (discounts ? Math.round(mine * t.discount * t.qty / discounts) : 0))
    endedFee += sum(o.here.filter(ended), t => t.fee * t.qty)
  })
  const refunds = list.flatMap(o => o.back).filter(b => b.amount > 0).sort((a, b) => a.day - b.day)
  let feeBack = within(sum(refunds, b => b.amount) - endedPrice, 0, endedFee), left = taken
  for (const b of [...refunds].reverse()) { const n = Math.min(b.amount, feeBack); b.amount -= n; feeBack -= n }
  const back = refunds.map(b => { const n = Math.min(b.amount, left); left -= n; return { day: b.day, amount: n } }).filter(b => b.amount > 0)
  return { taken, fee, back, differs: known && Math.abs(paid - change - taken - fee) > 1 }
}

/** a line as it is kept. price and fee null = fever did not tell */
export interface KeptTicket { price: number | null; discount: number; fee: number | null; qty: number; state: FeverTicketState; kind: 'ticket' | 'extra' | 'fee'; free: boolean }
/**
 * a kept order as the rule reads it. Free lines bring nothing. A line that is fever's own charge is fee only.
 * Without any price the payments, less the fee, are spread evenly over the lines, so that a file with totals only works too.
 */
export function moneyOrder(o: Omit<MoneyOrder, 'tickets'>, kept: KeptTicket[]): MoneyOrder {
  const lines = kept.filter(t => !t.free), priced = lines.filter(t => t.kind !== 'fee'), fee = sum(lines, t => (t.fee ?? 0) * t.qty)
  const count = sum(priced, t => t.qty), spread = priced.every(t => t.price === null) && o.paid !== null && count > 0 ? Math.max(0, o.paid - fee) : null
  let given = 0, seen = 0
  return { ...o, tickets: lines.flatMap(t => {
    if (spread === null || t.kind === 'fee') return [{ price: t.kind === 'fee' ? 0 : t.price ?? 0, discount: t.kind === 'fee' ? 0 : t.discount, fee: t.fee ?? 0, qty: t.qty, state: t.state }]
    // one line for each piece, so that no cent gets lost
    return Array.from({ length: t.qty }, () => { const upTo = Math.round(spread * ++seen / count), price = upTo - given; given = upTo; return { price, discount: 0, fee: t.fee ?? 0, qty: 1, state: t.state } })
  }) }
}
/** nothing said what this order cost: neither its payments nor any of its lines */
export const saysNoAmount = (paid: number | null, kept: KeptTicket[]): boolean => paid === null && kept.filter(t => !t.free && t.kind !== 'fee').every(t => t.price === null)
/** nothing said what fever charged */
export const saysNoFee = (kept: KeptTicket[]): boolean => kept.every(t => t.fee === null)
