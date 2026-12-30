import type { OrderView } from '../../shared/api'
import { api, ApiFailure, qs } from '../lib/api'

// What a guest has chosen, kept for this tab only: the basket of each exhibition, and which order was made from it for as long as
// that order waits to be paid. A basket is let go when its order is paid or cancelled by the guest, never just because it was ordered.
// The same goes for a gift voucher that is being filled in.

export interface Cart { qty: Record<string, number>; addons: Record<string, number>; promo: string; name: string; email: string; phone: string; /** the news box is ticked */ news: boolean }
export const EMPTY: Cart = { qty: {}, addons: {}, promo: '', name: '', email: '', phone: '', news: false }

const read = (key: string): string | null => { try { return sessionStorage.getItem(key) } catch { return null } }
/** null takes it away */
const write = (key: string, value: string | null): void => {
  try { if (value === null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, value) } catch { /* private mode: kept until the page is left */ }
}

export function loadCart(slug: string): Cart {
  try { return { ...EMPTY, ...(JSON.parse(read(`is_cart_${slug}`) || '{}') as Partial<Cart>) } } catch { return EMPTY }
}
export const saveCart = (slug: string, cart: Cart | null): void => write(`is_cart_${slug}`, cart && JSON.stringify(cart))
/** the order this tab's basket was turned into */
export const rememberOrder = (slug: string, token: string | null): void => write(`is_unpaid_${slug}`, token)

export interface GiftDraft { amount: number | null; recipient_name: string; recipient_email: string; message: string; name: string; email: string }
export const NO_GIFT: GiftDraft = { amount: null, recipient_name: '', recipient_email: '', message: '', name: '', email: '' }
export function loadGift(slug: string): GiftDraft {
  try { return { ...NO_GIFT, ...(JSON.parse(read(`is_gift_${slug}`) || '{}') as Partial<GiftDraft>) } } catch { return NO_GIFT }
}
export const saveGift = (slug: string, gift: GiftDraft | null): void => write(`is_gift_${slug}`, gift && JSON.stringify(gift))
export const rememberGift = (slug: string, token: string | null): void => write(`is_unpaid_gift_${slug}`, token)

/** the order is paid, or the guest cancelled it: its basket has done its work. A basket that belongs to another order is left alone. */
export function finish(order: OrderView): void {
  const { slug } = order.run
  if (order.kind === 'voucher') {
    if (read(`is_unpaid_gift_${slug}`) === order.token) { saveGift(slug, null); rememberGift(slug, null) }
    return
  }
  if (read(`is_unpaid_${slug}`) !== order.token) return
  saveCart(slug, null)
  rememberOrder(slug, null)
}

const cancel = (order: OrderView): Promise<OrderView> => api.post<OrderView>(`/api/orders/${encodeURIComponent(order.token)}/cancel`)

/** the order made in this tab that still waits to be paid, if there is one. One whose time is over, by the server's clock, is let go, and the basket stays for another try. */
export async function waitingOrder(slug: string): Promise<OrderView | null> {
  const token = read(`is_unpaid_${slug}`)
  if (!token) return null
  try {
    const order = await api.get<OrderView>(`/api/orders/${encodeURIComponent(token)}`)
    if (order.status === 'pending') {
      if (!order.hold_expires_at || Date.parse(order.hold_expires_at) > Date.parse(order.now)) return order
      await cancel(order)   // it may still be holding places the guest wants to choose again
    }
    if (order.status === 'paid') finish(order)
    rememberOrder(slug, null)
  } catch (e) {
    if (e instanceof ApiFailure && e.status === 404) rememberOrder(slug, null)
    // no answer: carry on with the basket, and ask again the next time
  }
  return null
}

/** the basket an order was made from. What an order does not say (phone, news by email) comes from what is still kept. */
export function cartFrom(order: OrderView, kept: Cart): Cart {
  const count = (kind: 'ticket' | 'addon') => {
    const out: Record<string, number> = {}
    for (const l of order.pricing.lines) if (l.kind === kind) out[l.id] = (out[l.id] ?? 0) + l.qty
    return out
  }
  return { ...kept, qty: count('ticket'), addons: count('addon'), promo: order.pricing.promo?.code ?? '', name: order.buyer.name ?? kept.name, email: order.buyer.email ?? kept.email }
}

/**
 * Opens an order up again: gives the address to choose from, with everything that was on the order filled in.
 * An unpaid order is cancelled first, so its places are free and the guest does not find their own time sold out.
 */
export async function startAgain(order: OrderView): Promise<string> {
  const { slug } = order.run
  if (order.status === 'pending' && (await cancel(order)).status === 'paid') return `/o/${order.token}`   // paid a moment ago, on another screen
  if (order.kind === 'voucher') {
    // an unpaid order does not say who the gift is for: that is only known in the tab it was filled in
    const kept = read(`is_unpaid_gift_${slug}`) === order.token ? loadGift(slug) : NO_GIFT
    saveGift(slug, { ...kept, amount: order.pricing.total, name: order.buyer.name ?? kept.name, email: order.buyer.email ?? kept.email })
    rememberGift(slug, null)
    return `/e/${slug}/gift`
  }
  saveCart(slug, cartFrom(order, loadCart(slug)))
  rememberOrder(slug, null)
  return `/e/${slug}/book${qs({ access: order.access, date: order.visit_date, time: order.visit_time, step: 'who' })}`
}

/** what each gift voucher pays and what stays on it, the way the server takes it: one after the other, each only as much as is still owed */
export function shares(total: number, vouchers: { code: string; balance: number }[]): { code: string; takes: number; stays: number }[] {
  let owed = total
  return vouchers.map(v => {
    const takes = Math.min(v.balance, owed)
    owed -= takes
    return { code: v.code, takes, stays: v.balance - takes }
  })
}

/** true when an order can never be paid any more: its places, its time or its promo code are gone, sales have stopped, or it is closed. Pressing pay again would not help. */
export const overForGood = (e: { status: number; code: string }): boolean =>
  e.status === 409 || ['promo_over', 'hold_expired', 'too_old', 'sold_out', 'closed', 'past', 'no_such_time', 'not_on_sale', 'order_closed'].includes(e.code)

/** how long to wait before a price that did not arrive is asked for again, in ms: soon at first, then less often. null = the answer would be the same. */
export const askAgainIn = (e: { status: number }, tries: number): number | null =>
  e.status === 429 ? 30_000 : e.status === 0 || e.status >= 500 ? Math.min(30_000, 4000 * 2 ** (tries - 1)) : null
