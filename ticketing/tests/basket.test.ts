import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { OrderView } from '../shared/api'
import { api, ApiFailure } from '../web/lib/api'
import { askAgainIn, cartFrom, EMPTY, finish, loadCart, overForGood, rememberOrder, saveCart, shares, startAgain, waitingOrder, type Cart } from '../web/store/cart'
import { buyer, makeWorld, type World } from './helpers'

// The store's basket the way one browser tab uses it: the real server answers in memory, and the tab's own storage is a plain map.

let w: World
let tab: Map<string, string>
let connected: boolean
/** what the tab has asked the server for, so a test can say that something was not asked at all */
let asked: string[]
beforeEach(async () => {
  w = await makeWorld()   // Wednesday 10 March 2027, 09:00
  tab = new Map()
  connected = true
  asked = []
  vi.stubGlobal('sessionStorage', { getItem: (k: string) => tab.get(k) ?? null, setItem: (k: string, v: string) => void tab.set(k, v), removeItem: (k: string) => void tab.delete(k) })
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    asked.push(`${init?.method ?? 'GET'} ${path}`)
    if (!connected) throw new TypeError('no connection')
    return w.app.fetch(new Request('http://test' + path, init), { ip: '10.0.0.1' })
  })
})
afterEach(() => { vi.unstubAllGlobals() })

const DAY = '2027-03-11'
const TIME = '10:00'
/** what the guest had typed and chosen when they pressed "go to payment" */
const chosen = (): Cart => ({ qty: { [w.ids.adult]: 2 }, addons: { [w.ids.photo]: 1 }, promo: 'TEST10', name: buyer.name, email: buyer.email, phone: '555 0100', news: true })

/** what the booking page does when "go to payment" is pressed */
async function order(basket = chosen()): Promise<OrderView> {
  saveCart(w.slug, basket)
  const made = await api.post<OrderView>('/api/orders', {
    run: w.slug, access: 'timed', date: DAY, time: TIME, tickets: Object.entries(basket.qty).map(([id, qty]) => ({ id, qty })), addons: Object.entries(basket.addons).map(([id, qty]) => ({ id, qty })),
    promo: basket.promo || undefined, buyer: { name: basket.name, email: basket.email, phone: basket.phone }, locale: 'en',
  })
  rememberOrder(w.slug, made.token)
  return made
}
const pay = (o: OrderView) => api.post<OrderView>(`/api/orders/${o.token}/pay`, { outcome: 'approve' })
const statusOf = async (o: OrderView) => (await w.api('GET', `/api/orders/${o.token}`)).data.status as string
const placesLeft = async () => (await w.api('GET', `/api/runs/${w.slug}/day?date=${DAY}`)).data.slots.find((s: { time: string }) => s.time === TIME).left as number

describe('a guest who comes back from the pay page', () => {
  it('finds the order that waits to be paid, and the basket as it was', async () => {
    const made = await order()
    expect((await waitingOrder(w.slug))?.token).toBe(made.token)
    expect(loadCart(w.slug)).toEqual(chosen())
    expect(await placesLeft()).toBe(3)
  })

  it('finds it on a phone whose clock is a quarter of an hour fast, too', async () => {
    const made = await order()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-03-10T09:15:00Z'))
    onTestFinished(() => clock.mockRestore())   // also when it fails: the database in memory never comes back from a clock that stands still
    const found = await waitingOrder(w.slug)
    clock.mockRestore()
    expect(found?.token).toBe(made.token)
    expect(await statusOf(made)).toBe('pending')
  })

  it('has an empty basket and nothing waiting once the order is paid', async () => {
    finish(await pay(await order()))
    expect(loadCart(w.slug)).toEqual(EMPTY)
    expect(await waitingOrder(w.slug)).toBeNull()
    expect(tab.size).toBe(0)
  })

  it('has an empty basket too when the order was paid in another tab', async () => {
    await pay(await order())
    expect(await waitingOrder(w.slug)).toBeNull()
    expect(loadCart(w.slug)).toEqual(EMPTY)
  })

  it('keeps the basket when the time to pay is over, and the order gives its places back', async () => {
    const made = await order()
    w.setNow('2027-03-10T09:11:00Z')
    expect(await waitingOrder(w.slug)).toBeNull()
    expect(loadCart(w.slug)).toEqual(chosen())
    expect(await statusOf(made)).not.toBe('pending')
    expect(await placesLeft()).toBe(5)
    // and it is not asked about again
    asked = []
    expect(await waitingOrder(w.slug)).toBeNull()
    expect(asked).toEqual([])
  })

  it('is not told anything while there is no connection, and is asked again the next time', async () => {
    const made = await order()
    connected = false
    expect(await waitingOrder(w.slug)).toBeNull()
    expect(loadCart(w.slug)).toEqual(chosen())
    connected = true
    expect((await waitingOrder(w.slug))?.token).toBe(made.token)
  })

  it('has not ticked the news box when the basket was kept by an older version of the store, whatever was ticked there', () => {
    tab.set(`is_cart_${w.slug}`, JSON.stringify({ qty: { [w.ids.adult]: 2 }, addons: {}, promo: '', name: buyer.name, email: buyer.email, phone: '', marketing: true }))
    expect(loadCart(w.slug)).toMatchObject({ qty: { [w.ids.adult]: 2 }, name: buyer.name, news: false })
  })

  it('is not asked about an order the server does not know', async () => {
    saveCart(w.slug, chosen())
    rememberOrder(w.slug, 'abcdefabcdefabcdefabcdefabcdefab')
    expect(await waitingOrder(w.slug)).toBeNull()
    expect(tab.has(`is_unpaid_${w.slug}`)).toBe(false)
    expect(loadCart(w.slug)).toEqual(chosen())
  })
})

describe('choosing again', () => {
  it('cancels the unpaid order, frees its places and fills everything in again', async () => {
    const made = await order()
    expect(await placesLeft()).toBe(3)
    const to = new URL(await startAgain(made), 'http://test')
    expect(to.pathname).toBe(`/e/${w.slug}/book`)
    expect(Object.fromEntries(to.searchParams)).toEqual({ access: 'timed', date: DAY, time: TIME, step: 'who' })
    expect(loadCart(w.slug)).toEqual(chosen())
    expect(await statusOf(made)).toBe('cancelled')
    expect(await placesLeft()).toBe(5)
    expect(await waitingOrder(w.slug)).toBeNull()
  })

  it('fills in what the order says when this tab has no basket for it, as from a link in another browser', async () => {
    const made = await order()
    tab.clear()
    await startAgain(made)
    expect(loadCart(w.slug)).toEqual({ ...chosen(), phone: '', news: false })
  })

  it('shows the tickets instead when the order was paid on another screen a moment ago', async () => {
    const made = await order()
    await pay(made)
    expect(await startAgain(made)).toBe(`/o/${made.token}`)
    expect(await statusOf(made)).toBe('paid')
  })

  it('needs no answer from the server for an order that is over already', async () => {
    const over = await api.post<OrderView>(`/api/orders/${(await order()).token}/cancel`)
    connected = false
    expect(await startAgain(over)).toContain(`/e/${w.slug}/book?`)
    expect(cartFrom(over, EMPTY).qty).toEqual({ [w.ids.adult]: 2 })
  })

  it('goes back to the gift page for a gift voucher', async () => {
    const gift = await api.post<OrderView>('/api/voucher-orders', { run: w.slug, amount: 2500, locale: 'en', recipient_name: 'A Friend', recipient_email: 'friend@example.com', buyer })
    expect(await startAgain(gift)).toBe(`/e/${w.slug}/gift`)
    expect(await statusOf(gift)).toBe('cancelled')
  })

  it('leaves the basket of a newer order alone when an older one is finished', async () => {
    const older = await order()
    const newer = await order({ ...chosen(), qty: { [w.ids.child]: 1 } })
    finish(await pay(older))
    expect(loadCart(w.slug).qty).toEqual({ [w.ids.child]: 1 })
    expect((await waitingOrder(w.slug))?.token).toBe(newer.token)
  })
})

describe('gift vouchers on the pay page', () => {
  it('shows what each one pays, the same as the server then takes from it', async () => {
    const codes: string[] = []
    for (let i = 0; i < 2; i++) codes.push((await pay(await api.post<OrderView>('/api/voucher-orders', { run: w.slug, amount: 5000, locale: 'en', recipient_name: 'A Friend', recipient_email: 'friend@example.com', buyer }))).voucher!.code)
    const made = await order({ ...EMPTY, qty: { [w.ids.adult]: 2, [w.ids.child]: 1 }, name: buyer.name, email: buyer.email })
    const total = made.pricing.total
    expect(total).toBeGreaterThan(5000)
    const shown = shares(total, codes.map(code => ({ code, balance: 5000 })))
    expect(shown.reduce((sum, s) => sum + s.takes, 0)).toBe(total)
    expect(shown[1]).toEqual({ code: codes[1], takes: total - 5000, stays: 10_000 - total })
    const paid = await api.post<OrderView>(`/api/orders/${made.token}/pay`, { outcome: 'approve', vouchers: codes })
    expect(paid.payments.map(p => p.amount)).toEqual(shown.map(s => s.takes))
    expect((await api.post<{ balance: number }>('/api/vouchers/check', { code: codes[1], currency: 'USD' })).balance).toBe(shown[1].stays)
  })

  it('never takes more than is owed, and nothing from a voucher that is not needed', () => {
    expect(shares(7704, [{ code: 'A', balance: 5000 }, { code: 'B', balance: 5000 }])).toEqual([{ code: 'A', takes: 5000, stays: 0 }, { code: 'B', takes: 2704, stays: 2296 }])
    expect(shares(3000, [{ code: 'A', balance: 5000 }, { code: 'B', balance: 5000 }])).toEqual([{ code: 'A', takes: 3000, stays: 2000 }, { code: 'B', takes: 0, stays: 5000 }])
    expect(shares(9000, [{ code: 'A', balance: 5000 }])).toEqual([{ code: 'A', takes: 5000, stays: 0 }])
  })
})

describe('when the server says no', () => {
  const refusal = async (work: Promise<unknown>): Promise<ApiFailure> => work.then(() => { throw new Error('it was not refused') }, e => e as ApiFailure)

  it('knows a card that was declined from an order that can never be paid', async () => {
    const made = await order()
    const declined = await refusal(api.post(`/api/orders/${made.token}/pay`, { outcome: 'decline' }))
    expect(declined.status).toBe(402)
    expect(overForGood(declined)).toBe(false)
    // the time to pay runs out, and somebody else takes every place that is left
    w.setNow('2027-03-10T09:11:00Z')
    expect((await w.api('POST', '/api/orders', { run: w.slug, access: 'timed', date: DAY, time: TIME, tickets: [{ id: w.ids.adult, qty: 5 }], buyer, locale: 'en' })).status).toBe(200)
    const late = await refusal(pay(made))
    expect(late.status).toBe(409)
    expect(overForGood(late)).toBe(true)
    // the guest does not have to fill anything in again
    expect(await startAgain(made)).toContain('step=who')
    expect(loadCart(w.slug)).toEqual(chosen())
  })

  it('takes every 409 as final, also one this page has never heard of, and nothing that may pass', () => {
    for (const code of ['promo_over', 'hold_expired', 'past', 'sold_out', 'order_closed', 'something_new']) expect(overForGood({ status: 409, code })).toBe(true)
    expect(overForGood({ status: 400, code: 'closed' })).toBe(true)
    for (const e of [{ status: 0, code: 'offline' }, { status: 429, code: 'slow_down' }, { status: 500, code: 'server' }, { status: 400, code: 'voucher_empty' }]) expect(overForGood(e)).toBe(false)
  })

  it('asks again for a price that did not arrive, soon at first, and not at all when the answer would be the same', () => {
    expect([1, 2, 3, 4, 9].map(tries => askAgainIn({ status: 0 }, tries))).toEqual([4000, 8000, 16_000, 30_000, 30_000])
    expect(askAgainIn({ status: 503 }, 1)).toBe(4000)
    expect(askAgainIn({ status: 429 }, 1)).toBe(30_000)
    expect(askAgainIn({ status: 409 }, 1)).toBeNull()
    expect(askAgainIn({ status: 400 }, 1)).toBeNull()
  })
})
