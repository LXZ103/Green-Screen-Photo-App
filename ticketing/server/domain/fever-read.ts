import type { FeverOrderIn, FeverTicketIn, FeverTicketKind } from '../../shared/api-marketing'
import { holdsAddress } from '../../shared/link-words'
import { currencyDigits } from '../../shared/money'
import { utcToZoned } from '../lib/tz'
import { cleanSite, cleanWord } from './source'

// One order of fever's official feed, read into our own words. Names, email addresses, phone numbers, birthdays, answers to questions and staff notes
// are never read, so they can never be kept. Nobody has seen a real answer yet: any field may be missing, or hold something else than fever says.

/** the answer of the feed, as far as we read it */
export interface FeedOrder {
  id?: string | number; parent_order_id?: string | number | null; created_date_utc?: string | null; updated_date_utc?: string | null; currency?: string | null; surcharge?: number | null
  purchase_channel?: string | null; channel?: string | null
  plan?: { id?: string | number; name?: string } | null
  coupon?: { code?: string | null } | null
  utm?: { source?: string | null; medium?: string | null; campaign?: string | null; content?: string | null; term?: string | null; referring_domain?: string | null } | null
  buyer?: { marketing_preference?: boolean | null } | null
  payment_details?: { payment_type?: string; payment_status?: string; payment_amount?: number | null; payment_date_utc?: string | null }[] | null
  onsite?: { cancellations?: { amount?: number | null; performed_at_utc?: string | null }[] | null } | null
  order_items?: FeedItem[] | null
}
export interface FeedItem {
  id?: string | number; status?: string | null; cancellation_type?: string | null; unitary_price?: number | null; discount?: number | null; surcharge?: number | null
  purchase_date_utc?: string | null; validated_date_utc?: string | null; is_invite?: boolean | null; guestlist?: unknown
  plan_code?: { id?: string | number; cd_barcode?: string | null; redeemed_date_utc?: string | null } | null
  session?: { name?: string | null; start_date_utc?: string | null; is_addon?: boolean | null; is_shop_product?: boolean | null; addon_category?: string | null; venue?: { city?: string | null; timezone?: string | null } | null } | null
}

/**
 * something that could not be read. ref: fever's order number, '' when there is none. The reason never says what stood there: it can be anything, also a guest's name.
 * Only a new state of a ticket is said, when it is written the way fever writes its states: ON_HOLD
 */
export interface Odd { ref: string; reason: string }
class Unreadable extends Error {}

/** the largest whole number a column takes */
export const MOST_AMOUNT = 2_147_483_647
const MOST_NAME = 200, MOST_REF = 64, MOST_TICKETS = 2000
/** the first so many signs: never half an emoji, which the database refuses together with everything that is saved with it */
const cut = (s: string, most: number): string => [...s].slice(0, most).join('')
/** text out of a stranger's answer: control signs, signs that turn a line around and halves of an emoji out, one space between words. Anything but text or a number is nothing */
export const plainText = (v: unknown): string =>
  (typeof v === 'string' || typeof v === 'number' ? String(v) : '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]|\p{Cs}/gu, '').replace(/\s+/g, ' ').trim()
/** the name of an event, a ticket or a city. "jazz @ the hall" is fine there; what holds an email address is thrown away */
export function plainName(v: unknown, most = MOST_NAME): string | null {
  const s = plainText(v)
  return s && !holdsAddress(s.replace(/\s@|@\s/g, ' ')) ? cut(s, most) : null
}
/** a number that names something: an order, an event, a ticket */
export function plainRef(v: unknown): string | null {
  const s = plainText(v)
  return s && s.length <= MOST_REF && !holdsAddress(s) ? s : null
}
/** the number of an event. A file without such a column has only names: there "n:" and the name stand for it */
export function plainShowRef(v: unknown): string | null {
  const s = plainText(v), name = s.startsWith('n:') ? plainName(s.slice(2)) : null
  return s.startsWith('n:') ? name && `n:${name}` : plainRef(s)
}
const word = (v: unknown): string | null => cleanWord(plainText(v))
/** a time zone this computer knows, else none. Only names: "+02:00" means the opposite in the database */
export function plainZone(v: unknown): string | null {
  const s = plainText(v)
  if (!/^[A-Za-z][A-Za-z0-9_+/-]{1,63}$/.test(s)) return null
  try { utcToZoned(new Date(0), s); return s } catch { return null }
}

/** every way fever writes a moment. All are utc, also those that do not say so; javascript would read some of them as the computer's own time */
export function feverMoment(v: unknown): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?\s*Z?$/.exec(plainText(v))
  if (!m || +m[1] >= 2099 || +(m[4] ?? 0) > 23 || +(m[5] ?? 0) > 59 || +(m[6] ?? 0) > 60) return null
  const at = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)))
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toISOString().slice(0, 10) === `${m[1]}-${m[2]}-${m[3]}` ? at : null   // 31 february is no day
}
/** extras that are a charge of fever's own, not something the guest gets. Not told by fever in so many words: ask */
export const FEE_LIKE = new Set(['premium_refund_policy', 'transaction_fee', 'cancellation_insurance'])
/** the dates that mean "no date": 2025-01-01, and everything from 2099 on */
const noDate = (v: unknown): boolean => /^(2025-01-01|2099|2[1-9]\d\d|[3-9]\d{3})/.test(plainText(v))
/** the states fever names. Every other word counts as a good ticket too, and is said */
const STATES = new Set(['', 'ACTIVE', 'PURCHASED', 'TRANSFERRED', 'CANCELLED', 'CANCELED']), ENDINGS = new Set(['', 'REFUND', 'RESCHEDULE'])
const known = <T>(v: T | null | undefined): v is T => v !== null && v !== undefined
/** an amount that is not told is not nought: free is something else than "we do not know" */
const told = (v: unknown): boolean => v !== null && v !== undefined && v !== ''
const upper = (v: unknown): string => plainText(v).toUpperCase()
const listOf = <T>(v: T[] | null | undefined): T[] => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : [])
const sum = (l: { amount: number }[]): number => l.reduce((n, x) => n + x.amount, 0)

interface Back { at: string | null; amount: number }
/**
 * what went back at fever's desk and stands in no payment line. A card refund at the desk stands in both lists, cash only in the desk's. The same one is it when a card
 * refund of the same amount and day stands beside it, also when one of the lists has it in one sum and the other ticket by ticket. All others count
 */
function onlyAtDesk(cards: Back[], desk: Back[], day: (at: string) => string): Back[] {
  const beside = (a: Back, b: Back): boolean => a.at === null || b.at === null || day(a.at) === day(b.at) || Math.abs(Date.parse(a.at) - Date.parse(b.at)) < 3_600_000
  const left = [...cards]
  const rest = desk.filter(d => { const i = left.findIndex(c => c.amount === d.amount && beside(c, d)); if (i >= 0) left.splice(i, 1); return i < 0 })
  return rest.filter(d => sum(left.filter(c => beside(c, d))) !== d.amount && !left.some(c => beside(c, d) && sum(rest.filter(x => beside(c, x))) === c.amount))
}

/** the order in our words, and what of it had to be left out. Throws with the reason when the whole order has to be */
function read(o: FeedOrder, now: Date | null, say: (reason: string) => void): FeverOrderIn {
  const ref = plainRef(o.id)
  // the same ticket number twice is the same ticket: the last one counts. One without a number is a ticket of its own
  const items = [...new Map(listOf(o.order_items).filter(t => t.session?.is_shop_product !== true).map((t, i) => [plainRef(t.id) ?? i, t] as const)).values()]
  if (!ref) throw new Unreadable('it has no order number')
  const showRef = plainRef(o.plan?.id)
  if (!showRef) throw new Unreadable('it does not say which event it is for')
  const currency = upper(o.currency)
  if (!/^[A-Z]{3}$/.test(currency)) throw new Unreadable(currency ? 'its currency is none we know' : 'it does not say in which currency it was paid')
  const sold = feverMoment(o.created_date_utc) ?? items.map(t => feverMoment(t.purchase_date_utc)).filter(known).sort((a, b) => +a - +b)[0]
  if (!sold || sold.getUTCFullYear() < 2000) throw new Unreadable('it does not say on which day it was sold')
  if (now && +sold > +now + 86_400_000) throw new Unreadable('its day of sale has not come yet')
  if (!items.length) throw new Unreadable('there is no ticket in it')
  if (items.length > MOST_TICKETS) throw new Unreadable('it has more tickets than one order can have')
  const digits = currencyDigits(currency)
  /** in the smallest unit. Fever writes numbers; a number written as text is one too */
  const whole = (v: unknown): number => {
    const n = !told(v) ? 0 : typeof v === 'string' && v.trim() ? Number(v) : v, out = typeof n === 'number' ? Math.round(n * 10 ** digits) : NaN
    if (!(Math.abs(out) <= MOST_AMOUNT)) throw new Unreadable('one of its amounts cannot be read')
    return out || 0
  }
  const price = (v: unknown): number => { const n = whole(v); if (n < 0) throw new Unreadable('one of its prices is below zero'); return n }
  const at = (v: unknown): string | null => feverMoment(v)?.toISOString() ?? null
  const venues = items.map(t => t.session?.venue).filter(known), zone = venues.map(v => plainZone(v.timezone)).find(known) ?? null
  if (!zone && venues.some(v => plainText(v.timezone))) say('its time zone is none we know: the order is in, its visit days are left out')

  // money: only payments that went through
  const parent = plainRef(o.parent_order_id)
  const lines = listOf(o.payment_details).filter(p => upper(p.payment_status) === 'SUCCESS'), bought = lines.filter(p => upper(p.payment_type) === 'PURCHASE')
  const paid = !bought.length ? (parent ? 0 : null) : bought.some(p => !told(p.payment_amount)) ? null : bought.reduce((n, p) => n + price(p.payment_amount), 0)
  if (paid !== null && paid > MOST_AMOUNT) throw new Unreadable('one of its amounts cannot be read')
  const cards = lines.filter(p => upper(p.payment_type) === 'REFUND').map(p => ({ at: at(p.payment_date_utc), amount: Math.abs(whole(p.payment_amount)) })).filter(b => b.amount)
  const desk = listOf(o.onsite?.cancellations).map(c => ({ at: at(c.performed_at_utc), amount: Math.abs(whole(c.amount)) })).filter(b => b.amount)

  // fever's fee stands on the tickets, or once on the order when no ticket has one: then on the first that was sold and is still there
  const isFree = (t: FeedItem): boolean => t.is_invite === true || !!t.guestlist, moved = (t: FeedItem): boolean => upper(t.cancellation_type) === 'RESCHEDULE'
  const orderFee = told(o.surcharge) && !items.some(t => whole(t.surcharge)) ? price(o.surcharge) : null, sellable = items.filter(t => !isFree(t))
  const carries = orderFee === null ? undefined : sellable.find(t => !moved(t)) ?? sellable[0]
  const seen = new Set<string>()
  const tickets = items.map((t, i): FeverTicketIn => {
    const begins = t.session?.start_date_utc, starts = noDate(begins) ? null : feverMoment(begins), when = starts && zone ? utcToZoned(starts, zone) : null
    if (!starts && plainText(begins) && !noDate(begins)) say('one of its visit days cannot be read and is left out')
    const state = upper(t.status), ending = upper(t.cancellation_type)
    if (!STATES.has(state) || !ENDINGS.has(ending)) say(`fever has a word for a ticket that we do not know${[t.status, t.cancellation_type].map(plainText).filter(w => !STATES.has(upper(w)) && !ENDINGS.has(upper(w)) && /^[A-Z][A-Z_]{2,29}$/.test(w)).map(w => `, “${w.toLowerCase()}”`).join('')}: it counts as a good one`)
    const kind: FeverTicketKind = t.session?.is_addon !== true ? 'ticket' : FEE_LIKE.has(plainText(t.session.addon_category)) ? 'fee' : 'extra', free = isFree(t)
    let fee = told(t.surcharge) ? price(t.surcharge) : null
    if (kind === 'fee') fee = Math.max(0, (fee ?? 0) + price(t.unitary_price) - Math.abs(whole(t.discount)))
    if (t === carries) fee = (fee ?? 0) + orderFee!
    // one code can stand for several tickets, so its number alone does not tell them apart
    const number = plainRef(t.id) ?? plainRef(t.plan_code?.id) ?? `line-${i + 1}`
    let mine = number
    for (let n = 2; seen.has(mine); n++) mine = `${number.slice(0, MOST_REF - 6)}-${n}`
    seen.add(mine)
    return {
      ref: mine, name: plainName(t.session?.name) ?? 'ticket', kind, free, qty: 1,
      price: free || kind === 'fee' ? 0 : told(t.unitary_price) ? price(t.unitary_price) : null, discount: free || kind === 'fee' ? 0 : Math.abs(whole(t.discount)), fee: free ? 0 : fee,
      visit_date: when?.date ?? null, visit_time: when?.time ?? null,
      // A change comes first, then a refund or a cancellation. Every other word counts as a good ticket. That is a guess for TRANSFERRED: fever calls it "no longer
      // usable", and whoever it was passed on to may have a ticket of their own. Then one visitor counts as two. It is question 4 of the message to fever
      state: ending === 'RESCHEDULE' ? 'moved' : ending === 'REFUND' || /^CANCELL?ED$/.test(state) ? 'cancelled' : feverMoment(t.plan_code?.redeemed_date_utc) || feverMoment(t.validated_date_utc) ? 'used' : 'valid',
      door_code: cut(plainText(t.plan_code?.cd_barcode), 200) || null,
    }
  })
  const day = (moment: string): string => utcToZoned(new Date(moment), zone ?? 'UTC').date, channel = word(o.channel) ?? word(o.purchase_channel)
  // the newer state of an order counts. A change dated years ahead would be the newest one for all that time
  const told_at = at(o.updated_date_utc), early = !!now && !!told_at && Date.parse(told_at) > +now + 86_400_000
  if (early) say('its last change is dated in the future: that date is left out')
  return {
    ref, parent_ref: parent,
    show: { ref: showRef, name: plainName(o.plan?.name) ?? `event ${showRef}`, city: venues.map(v => plainName(v.city, 100)).find(known) ?? null, timezone: zone },
    // no payment line: not told. Except on a booking that was changed: there it means nothing more was paid
    sold_at: sold.toISOString(), currency, paid, paid_back: [...cards, ...onlyAtDesk(cards, desk, day)],
    source: word(o.utm?.source), medium: word(o.utm?.medium), campaign: word(o.utm?.campaign), content: word(o.utm?.content), term: word(o.utm?.term), site: cleanSite(plainText(o.utm?.referring_domain), ''),
    channel, own_shop: channel === 'fever-marketplace', promo: word(o.coupon?.code)?.toUpperCase() ?? null, news: typeof o.buyer?.marketing_preference === 'boolean' ? o.buyer.marketing_preference : null,
    changed_at: early ? null : told_at, tickets,
  }
}

/**
 * A page of the feed. Each order is read on its own, so that a strange one is left out and named and never stops the others. left_out: whole orders;
 * odd also names orders that are in, with a part of them left out. An order that is left out goes in when fever sends it again in full.
 */
export function readFeedOrders(rows: unknown, now: Date | null = null): { orders: FeverOrderIn[]; left_out: number; odd: Odd[] } {
  const orders: FeverOrderIn[] = [], odd: Odd[] = []
  let left_out = 0
  for (const row of Array.isArray(rows) ? rows as (FeedOrder | null)[] : []) {
    const ref = plainRef(row?.id) ?? '', said = new Set<string>()
    try { orders.push(read(row ?? {}, now, reason => said.add(reason))); odd.push(...[...said].map(reason => ({ ref, reason }))) }
    catch (e) { left_out++; odd.push({ ref, reason: e instanceof Unreadable ? e.message : 'it is written in a way we cannot read' }) }
  }
  return { orders, left_out, odd }
}
/** null: an order without a number, an event, a currency or a day of sale, or with an amount that is none */
export const readFeedOrder = (o: FeedOrder): FeverOrderIn | null => readFeedOrders([o]).orders[0] ?? null
