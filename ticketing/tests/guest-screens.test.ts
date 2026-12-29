import { readFileSync } from 'node:fs'
import { createElement as h, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DayView, Locale, OrderView, Pricing, RunCard, RunDetail } from '../shared/api'
import { hasKey, translate, type Key } from '../shared/i18n/index'
import { buyer, FIXTURE, makeWorld, type World } from './helpers'

// What a guest reads and can press in the store and at the kiosk: refusals, limits, prices, and forms that lose nothing.
// Pages are drawn once, as plain HTML, as in screens.test.ts; a button is pressed by running what it would run.

const given = vi.hoisted(() => {
  Object.assign(globalThis, { window: { addEventListener() {}, scrollTo() {} } })   // the router starts to listen to the back button as soon as it is loaded
  return { query: '', data: undefined as unknown, refused: null as unknown, actions: [] as ((...a: unknown[]) => Promise<unknown>)[], went: [] as string[], reloads: 0 }
})
vi.mock('../web/lib/router', async original => ({ ...(await original<object>()), useQuery: () => new URLSearchParams(given.query), usePath: () => '/find', navigate: (to: string) => void given.went.push(to) }))
vi.mock('../web/lib/hooks', async original => ({
  ...(await original<object>()),
  // the calendar never has its answer yet; everything else gets what the test gives
  useLoad: (load: unknown) => ({ data: String(load).includes('/calendar') ? undefined : given.data, error: null, loading: !given.data, reload() { given.reloads++ }, set() {} }),
  useAction: (run: (...a: unknown[]) => Promise<unknown>) => { given.actions.push(run); return { run, busy: false, error: String(run).includes('/pay') ? given.refused : null, clear() {} } },
}))

import { Done, Welcome, Who } from '../web/kiosk/steps'
import { offerFor } from '../web/kiosk/today'
import { say, wordsFor } from '../web/kiosk/words'
import { ApiFailure } from '../web/lib/api'
import { LocaleProvider } from '../web/lib/i18n'
import { Flow, tooSoon } from '../web/store/Book'
import { dayOver } from '../web/store/Calendar'
import { EMPTY, finish, loadCart, loadGift, NO_GIFT, overForGood, rememberGift, saveCart, saveGift, startAgain } from '../web/store/cart'
import Exhibition from '../web/store/Exhibition'
import { Balance, Gift, GiftBuy } from '../web/store/Gift'
import Groups from '../web/store/Groups'
import Home from '../web/store/Home'
import Store from '../web/store/index'
import Order from '../web/store/Order'
import { PriceSummary, showProblem, StoreConfig, useErrorText } from '../web/store/parts'
import Ticket from '../web/store/Ticket'

const draw = (page: ReactElement, locale: Locale = 'en') => { given.actions = []; return renderToStaticMarkup(h(LocaleProvider, { fixed: locale, children: page })) }
/** the words on a page, without the tags */
const words = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, '\'').replace(/&quot;/g, '"').replace(/\s+/g, ' ')
const count = (text: string, piece: string) => text.split(piece).length - 1
/** a page of the store while payments are pretend, or while they are not. mail: a sending service is set up */
const at = (practice: boolean, page: ReactElement, mail = false) => h(StoreConfig.Provider, { value: { org: 'imagine', practice, mail, hold_minutes: 10 }, children: page })

const DAY = '2027-03-11'
let w: World
let run: RunDetail, card: RunCard, day: DayView
let tab: Map<string, string>
/** when set, the server answers every request with this refusal */
let refusal: { status: number; code: string } | null = null
beforeAll(async () => {
  Reflect.deleteProperty(globalThis, 'window')   // everything is loaded now, and with a window around, the database in memory would take this for a browser
  // drawing on a server cannot do what these effects are for, and says so each time
  const log = console.error
  vi.spyOn(console, 'error').mockImplementation((...a) => { if (!String(a[0]).includes('useLayoutEffect')) log(...a) })
  w = await makeWorld({ ...FIXTURE, run: { ...FIXTURE.run, slot_capacity: 100, day_capacity: 100 } })
  run = (await w.api('GET', `/api/runs/${w.slug}`)).data
  card = (await w.api('GET', '/api/runs')).data[0]
  day = (await w.api('GET', `/api/runs/${w.slug}/day?date=${DAY}`)).data
  vi.stubGlobal('window', { scrollTo() {} })
  vi.stubGlobal('document', { querySelector: () => null })
  vi.stubGlobal('requestAnimationFrame', () => 0)
  vi.stubGlobal('location', { origin: 'http://test' })
  vi.stubGlobal('sessionStorage', { getItem: (k: string) => tab.get(k) ?? null, setItem: (k: string, v: string) => void tab.set(k, v), removeItem: (k: string) => void tab.delete(k) })
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => refusal
    ? new Response(JSON.stringify({ error: { code: refusal.code, message: 'what the server wrote' } }), { status: refusal.status, headers: { 'content-type': 'application/json' } })
    : w.app.fetch(new Request('http://test' + path, init), { ip: '10.0.0.1' }))
})
beforeEach(() => { given.query = ''; given.data = undefined; given.refused = null; given.went = []; given.reloads = 0; refusal = null; tab = new Map() })

describe('a refusal', () => {
  /** what the guest routes answer with, read from the routes themselves. today_only is said to a kiosk alone, which has its own words */
  const written = [...readFileSync(new URL('../server/routes/public.ts', import.meta.url), 'utf8').matchAll(/(?:\b(?:bad|conflict)\(|HttpError\(\d+, )'([a-z_]+)'/g)].map(m => m[1]).filter(code => code !== 'today_only')
  /** … and what the order rules and the server itself answer */
  const met = ['invalid', 'bad_text', 'too_big', 'server', 'not_found', 'slow_down', 'held_limit', 'mail_limit', 'closed', 'past', 'sold_out', 'no_such_time', 'date_needed', 'time_needed', 'unknown_ticket', 'unknown_addon', 'mixed', 'too_many',
    'too_much', 'empty', 'no_vouchers', 'amount', 'voucher_unknown', 'voucher_expired', 'voucher_currency', 'voucher_empty', 'voucher_for_voucher', 'no_email', 'not_on_sale', 'no_payments', 'order_closed', 'hold_expired', 'too_old', 'promo_over',
    'declined', 'payment_needed', 'price_changed', 'cannot_move', 'too_late', 'costs_more', 'not_paid']
  const codes = [...new Set([...written, ...met])]
  const Says = ({ code, otherwise }: { code: string; otherwise?: Key }) => h('p', null, useErrorText()(new ApiFailure(400, code, 'what the server wrote'), otherwise))

  it('has words in both languages', () => {
    expect(written.length).toBeGreaterThan(4)
    expect(codes.filter(code => !hasKey(`err.${code}`))).toEqual([])
    for (const code of codes) expect(translate('es', `err.${code}` as Key), code).not.toBe(translate('en', `err.${code}` as Key))
  })

  it('is never in English on a Spanish page', () => {
    for (const code of codes) expect(words(draw(h(Says, { code }), 'es'))).toContain(translate('es', `err.${code}` as Key))
    expect(words(draw(h(Says, { code: 'something_new' }), 'es'))).toContain(translate('es', 'err.server'))
    expect(words(draw(h(Says, { code: 'something_new', otherwise: 'pay.over' }), 'es'))).toContain(translate('es', 'pay.over'))
  })

  it('says in English what the guest can do now, where the server only says what is wrong', () => {
    for (const code of ['held_limit', 'mail_limit', 'no_payments', 'not_on_sale', 'unknown_ticket', 'bad_text', 'too_big', 'promo_over']) expect(words(draw(h(Says, { code })))).toContain(translate('en', `err.${code}` as Key))
    expect(words(draw(h(Says, { code: 'voucher_currency' })))).toContain('what the server wrote')   // it names the currency, which our own words cannot
  })

  it('is brought onto the screen: the field that needs another look, or else the words that say why', () => {
    const done: string[] = []
    const showing = (...parts: string[]) => vi.stubGlobal('document', { querySelector: (s: string) => (parts.includes(s) ? { focus: () => done.push(`on ${s}`), scrollIntoView: () => done.push(`to ${s}`) } : null) })
    showing('form .note.bad'); showProblem()
    showing('form .note.bad', '.input.bad'); showProblem()
    showing(); showProblem()
    expect(done).toEqual(['to form .note.bad', 'on .input.bad'])
  })

  it('that no second try can change ends an order; anything else leaves the pay button', () => {
    for (const code of ['closed', 'past', 'no_such_time', 'not_on_sale', 'sold_out', 'too_old', 'promo_over', 'hold_expired', 'order_closed']) expect(overForGood({ status: 400, code }), code).toBe(true)
    for (const code of ['no_payments', 'voucher_empty', 'bad_text', 'slow_down', 'server']) expect(overForGood({ status: 400, code }), code).toBe(false)
  })
})

describe('booking', () => {
  const basket = () => ({ ...EMPTY, qty: { [w.ids.adult]: 2 }, addons: { [w.ids.photo]: 1 }, name: buyer.name, email: buyer.email, phone: '555 0100' })
  const who = (qty: Record<string, number>, locale: Locale = 'en') => { saveCart(w.slug, { ...EMPTY, qty }); given.query = `date=${DAY}&time=10:00&step=who`; given.data = day; return draw(h(Flow, { run }), locale) }
  /** can one more of a ticket be added? */
  const more = (html: string, name: string) => !new RegExp(`aria-label="${translate('en', 'common.more')}: ${name}"[^>]*disabled`).test(html)
  const goesOn = (html: string) => !new RegExp(`disabled=""[^>]*>${translate('en', 'common.continue')}<`).test(html)
  const most = (locale: Locale) => translate(locale, 'book.most', { n: 20 })

  it('is for up to 20 people, and a family ticket counts as many as it lets in', () => {
    const { adult, family } = w.ids
    let html = who({ [family]: 4 })                    // 16
    expect([more(html, 'Family'), more(html, 'Adult'), goesOn(html)]).toEqual([true, true, true])
    expect(words(html)).not.toContain(most('en'))
    html = who({ [family]: 4, [adult]: 3 })            // 19: another adult fits, another family does not, and the page says why
    expect([more(html, 'Family'), more(html, 'Adult'), goesOn(html)]).toEqual([false, true, true])
    expect(words(html)).toContain(most('en'))
    html = who({ [family]: 5 })                        // 20
    expect([more(html, 'Family'), more(html, 'Adult'), goesOn(html)]).toEqual([false, false, true])
    html = who({ [family]: 6 })                        // a basket from before the rule
    expect(goesOn(html)).toBe(false)
    expect(html).toMatch(/<div class="note bad" role="alert">One order is for up to 20 people\./)
    expect(words(who({ [family]: 5 }, 'es'))).toContain(most('es'))
  })

  it('goes back to the times with everything kept when those places cannot be had', async () => {
    given.data = day
    for (const code of ['held_limit', 'sold_out', 'past', 'closed', 'no_such_time']) {
      saveCart(w.slug, basket())
      given.query = `date=${DAY}&time=10:00&step=you`
      given.went = []; given.reloads = 0; refusal = { status: code === 'held_limit' ? 429 : 409, code }
      draw(h(Flow, { run }))
      await given.actions[0]()
      expect(given.went, code).toEqual([`/e/${w.slug}/book?date=${DAY}`])
      expect(given.reloads, code).toBe(1)
      expect(loadCart(w.slug)).toEqual(basket())
    }
  })

  it('stays with the form for a refusal another time would not cure', async () => {
    saveCart(w.slug, basket())
    given.query = `date=${DAY}&time=10:00&step=you`; given.data = day; refusal = { status: 501, code: 'no_payments' }
    draw(h(Flow, { run }))
    await expect(given.actions[0]()).rejects.toMatchObject({ code: 'no_payments' })
    expect(given.went).toEqual([])
    expect(loadCart(w.slug)).toEqual(basket())
  })

  it('takes the second tap of a double tap for what it is', () => {
    expect(tooSoon(1000, 1322)).toBe(true)
    expect(tooSoon(1000, 1599)).toBe(true)
    expect(tooSoon(1000, 1600)).toBe(false)
  })

  it('says why a day has no tickets', () => {
    const like = (state: string, hours: [string, string][] = [['10:00', '18:00']]) => dayOver({ ...day, hours, day: { left: 0, capacity: 8, state } as DayView['day'] })
    expect(like('closed')).toBe('book.closedDay')
    expect(like('past', [])).toBe('book.closedDay')
    expect(like('past')).toBe('book.noTimesLeft')
    expect(like('sold_out')).toBe('book.dayGone')
  })

  it('says that the exhibition is over, not that open tickets are sold out, after the last entry', () => {
    given.query = 'access=open'
    const openTo = (state: string) => { given.data = { ...day, date: run.today, open: { left: 0, capacity: 50, state } }; return words(draw(h(Flow, { run }))) }
    expect(openTo('past')).toContain(translate('en', 'show.ended'))
    expect(openTo('past')).not.toContain(translate('en', 'book.openGone'))
    expect(openTo('sold_out')).toContain(translate('en', 'book.openGone'))
  })
})

describe('the pay page', () => {
  let order: OrderView, gift: OrderView
  beforeAll(async () => {
    order = (await w.api('POST', '/api/orders', { run: w.slug, access: 'timed', date: DAY, time: '10:00', tickets: [{ id: w.ids.adult, qty: 2 }], buyer, locale: 'en' })).data
    gift = (await w.api('POST', '/api/voucher-orders', { run: w.slug, amount: 2500, locale: 'en', recipient_name: 'A Friend', recipient_email: 'friend@example.com', buyer })).data
  })
  const page = (over: Partial<OrderView> = {}, locale: Locale = 'en') => { given.data = { ...order, ...over }; return draw(h(Order, { token: order.token }), locale) }
  const free = (): Pricing => ({ ...order.pricing, discount: order.pricing.subtotal, fees: 0, tax: 0, total: 0 })

  it('says where to buy when nobody can be charged, instead of offering a button that is always refused', () => {
    for (const locale of ['en', 'es'] as const) {
      const html = page({ practice: false }, locale)
      expect(words(html)).toContain(translate(locale, 'err.no_payments'))
      expect(words(html)).not.toContain(translate(locale, 'pay.practiceCard'))
      expect(count(html, 'btn primary')).toBe(0)
      expect(words(html)).toContain(translate(locale, 'pay.voucherAsk'))   // a gift voucher can still pay for all of it
    }
  })

  it('completes an order with nothing to pay, practice mode or not', () => {
    for (const practice of [true, false]) {
      const html = page({ practice, pricing: free() })
      expect(words(html)).toContain(translate('en', 'pay.complete'))
      expect(count(html, 'btn primary')).toBe(1)
      expect(words(html)).not.toContain(translate('en', 'pay.voucherAsk'))
      expect(words(html)).not.toContain(translate('en', 'err.no_payments'))
      expect(words(html)).not.toContain(translate('en', 'pay.practiceText'))
    }
  })

  it('offers to choose again after a late payment that was refused, with practice mode off too', () => {
    for (const [status, code] of [[400, 'closed'], [409, 'not_on_sale'], [409, 'past'], [409, 'too_old']] as const) {
      given.refused = new ApiFailure(status, code, 'what the server wrote')
      const html = page({ practice: false }, 'es')
      expect(words(html)).toContain(translate('es', `err.${code}`))
      expect(words(html)).toContain(translate('es', 'pay.chooseAgain'))
      expect(count(html, 'btn primary')).toBe(1)
    }
  })

  it('counts the time left by the server\'s clock, on a phone that is a quarter of an hour fast too', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(order.now) + 15 * 60_000)
    const html = words(page())
    clock.mockRestore()
    expect(html).toContain(`${translate('en', 'pay.holding')} 10:00`)
    expect(html).not.toContain(translate('en', 'pay.holdOver'))
    expect(words(page({ now: '2027-03-10T09:10:01Z' }))).toContain(translate('en', 'pay.holdOver'))
  })

  it('tells who bought a gift voucher whether it is sent, and what to do if it does not arrive', async () => {
    const paid = (await w.api('POST', `/api/orders/${gift.token}/pay`, { outcome: 'approve' })).data as OrderView
    const email = 'friend@example.com'
    for (const locale of ['en', 'es'] as const) {
      const kept = words(page(paid, locale))   // nothing sends emails here
      expect(kept).toContain(paid.voucher!.code)
      expect(kept).toContain(translate(locale, 'paid.voucherKept', { email }).replace(email, ` ${email} `).replace(/\s+/g, ' ').trim())
      expect(kept).not.toContain(translate(locale, 'paid.voucherSent').split('{email}')[1])
      const sent = words(page({ ...paid, voucher: { ...paid.voucher!, mailed: true } }, locale))
      expect(sent).toContain(translate(locale, 'paid.voucherSent').split('{email}')[1])
    }
  })
})

describe('an order that is paid for', () => {
  let paid: OrderView
  beforeAll(async () => {
    const made = (await w.api('POST', '/api/orders', { run: w.slug, access: 'timed', date: DAY, time: '10:00', tickets: [{ id: w.ids.adult, qty: 2 }], buyer, locale: 'en' })).data
    paid = (await w.api('POST', `/api/orders/${made.token}/pay`, { outcome: 'approve' })).data
  })
  const page = (over: Partial<OrderView> = {}, locale: Locale = 'en') => { given.data = { ...paid, ...over }; return draw(h(Order, { token: paid.token }), locale) }

  it('says that its tickets were emailed only when they were', async () => {
    expect(paid.mailed).toBe(false)   // without a sending service every email is only kept
    for (const locale of ['en', 'es'] as const) {
      const [kept, sent] = [words(page({}, locale)), words(page({ mailed: true }, locale))]
      expect(kept).toContain(translate(locale, 'paid.here'))
      expect(kept).not.toContain(translate(locale, 'paid.sentTo'))
      expect(sent).toContain(`${translate(locale, 'paid.sentTo')} ${buyer.email}`)
      expect(sent).not.toContain(translate(locale, 'paid.here'))
    }
  })

  it('says at the kiosk too that this screen is all there is, when no email goes out', () => {
    const last = (emailed: string | null, order = paid) => words(renderToStaticMarkup(h(Done, { w: wordsFor('en', 'USD', 'US'), run, order, emailed })))
    expect(last(null)).toContain('this screen is the only place they are shown')
    expect(last(null, { ...paid, tickets: paid.tickets.slice(1) })).toContain('this screen is the only place it is shown')
    expect(last(buyer.email)).not.toContain('this screen is the only place')
  })

  it('from practice mode promises nothing any more once that is over, nor does its ticket', () => {
    for (const locale of ['en', 'es'] as const) {
      for (const status of ['paid', 'refunded'] as const) {
        const html = page({ status, practice_over: true, can_move: false, move_until: null }, locale)
        expect(words(html)).toContain(translate(locale, 'closed.practiceText'))
        for (const key of ['paid.title', 'paid.showAtDoor', 'paid.calendar', 'paid.move', 'paid.resend', 'closed.refunded'] as const) expect(words(html), key).not.toContain(translate(locale, key))
      }
      const ticket = (practice_over: boolean) => { given.data = { ticket: paid.tickets[0], run: paid.run, order_number: paid.number, practice: true, practice_over }; return words(draw(h(Ticket, { code: paid.tickets[0].code }), locale)) }
      expect(ticket(true)).toContain(translate(locale, 'closed.practiceText'))
      expect(ticket(true)).not.toContain(translate(locale, 'ticket.bright'))
      expect(ticket(false)).not.toContain(translate(locale, 'closed.practiceText'))
    }
  })

  it('for an invented exhibition says so, and so does its ticket', () => {
    for (const is_example of [true, false]) {
      const about = { ...paid.run, is_example }
      expect(words(page({ run: about })).includes(translate('en', 'show.example'))).toBe(is_example)
      given.data = { ticket: paid.tickets[0], run: about, order_number: paid.number, practice: false, practice_over: false }
      expect(words(draw(h(Ticket, { code: paid.tickets[0].code }))).includes(translate('en', 'show.example'))).toBe(is_example)
    }
  })

  it('and given back, though nothing was ever paid, is called cancelled', () => {
    const over = words(page({ status: 'refunded', refunded: 0 }))
    expect(over).toContain(translate('en', 'closed.cancelledText'))
    expect(over).not.toContain('$0.00 was refunded')
  })
})

describe('a gift voucher that is being filled in', () => {
  const draft = { amount: 2500, recipient_name: 'A Friend', recipient_email: 'friend@example.com', message: 'Enjoy it', name: buyer.name, email: buyer.email }
  /** the gift page, opened in this tab, and its button pressed */
  const press = async () => {
    given.data = run
    draw(at(true, h(GiftBuy, { slug: w.slug })))
    await given.actions[0]()
    const token = given.went.at(-1)!.split('/').pop()!
    return (await w.api('GET', `/api/orders/${token}`)).data as OrderView
  }

  it('is still there for a guest who comes back from the pay page', async () => {
    saveGift(w.slug, draft)
    const order = await press()
    expect(order.pricing.total).toBe(2500)
    expect(loadGift(w.slug)).toEqual(draft)
    const html = draw(at(true, h(GiftBuy, { slug: w.slug })))
    for (const value of ['A Friend', 'friend@example.com', buyer.name, buyer.email]) expect(html).toContain(`value="${value}"`)
    expect(html).toContain('>Enjoy it</textarea>')
    expect(html).toMatch(/aria-checked="true"[^>]*>\$25</)
  })

  it('is let go when it is paid for', async () => {
    saveGift(w.slug, draft)
    const order = await press()
    finish((await w.api('POST', `/api/orders/${order.token}/pay`, { outcome: 'approve' })).data)
    expect(tab.size).toBe(0)
  })

  it('is filled in again after "choose again": all of it in the tab it was typed in, and what the order says anywhere else', async () => {
    saveGift(w.slug, draft)
    expect(await startAgain(await press())).toBe(`/e/${w.slug}/gift`)
    expect(loadGift(w.slug)).toEqual(draft)
    const order = await press()
    tab.clear()
    await startAgain(order)
    expect(loadGift(w.slug)).toEqual({ ...NO_GIFT, amount: 2500, name: buyer.name, email: buyer.email })
  })

  it('is left alone when an older voucher is paid for', async () => {
    saveGift(w.slug, draft)
    const older = await press()
    saveGift(w.slug, { ...draft, recipient_name: 'Another Friend' })
    rememberGift(w.slug, 'a newer order')
    finish((await w.api('POST', `/api/orders/${older.token}/pay`, { outcome: 'approve' })).data)
    expect(loadGift(w.slug).recipient_name).toBe('Another Friend')
  })

  it('takes an amount that is no longer sold for none, and asks for the amounts again when the server refuses one', async () => {
    saveGift(w.slug, { ...draft, amount: 9900 })
    given.data = run
    expect(draw(at(true, h(GiftBuy, { slug: w.slug })))).toMatch(/aria-checked="true"[^>]*>\$50</)
    refusal = { status: 400, code: 'amount' }
    await expect(given.actions[0]()).rejects.toMatchObject({ code: 'amount' })
    expect(given.reloads).toBe(1)
  })

  it('says beforehand that practice mode sends nothing to the other person', () => {
    given.data = run
    for (const locale of ['en', 'es'] as const) {
      const says = (practice: boolean, mail: boolean) => words(draw(at(practice, h(GiftBuy, { slug: w.slug }), mail), locale))
      for (const mail of [true, false]) expect(says(true, mail)).toContain(translate(locale, 'gift.theirEmailKept'))
      expect(says(false, true)).toContain(translate(locale, 'gift.theirEmailHint'))
      // the buyer's own address gets it, when emails really go out
      saveGift(w.slug, { ...draft, recipient_email: draft.email.toUpperCase() })
      expect(says(true, true)).toContain(translate(locale, 'gift.theirEmailHint'))
      expect(says(true, false)).toContain(translate(locale, 'gift.theirEmailKept'))
      tab.clear()
    }
  })
})

describe('prices', () => {
  const inPesos = <T extends RunCard>(r: T): T => ({ ...r, slug: 'pesos', currency: 'MXN', venue: { ...r.venue, country: 'MX', currency: 'MXN' } })
  const inDirhams = <T extends RunCard>(r: T): T => ({ ...r, slug: 'dirhams', currency: 'AED', venue: { ...r.venue, country: 'AE', currency: 'AED' } })
  /** the pieces of text of a page, each with the classes of everything around it */
  const pieces = (html: string): { text: string; inside: string }[] => {
    const open: string[] = [], out: { text: string; inside: string }[] = []
    for (const [, end, , rest, text] of html.matchAll(/<(\/?)([\w-]+)([^>]*)>|([^<]+)/g)) {
      if (text !== undefined) out.push({ text, inside: open.join(' ') })
      else if (end) open.pop()
      else if (!rest.endsWith('/')) open.push(/class="([^"]*)"/.exec(rest)?.[1] ?? '')
    }
    return out
  }

  it('are short on a page with one currency, and carry letters only where two of them meet', () => {
    given.data = [inPesos(card)]
    expect(draw(h(Home))).toContain('<span class="num">$10</span>')
    for (const page of [h(Home), h(Gift)]) {
      given.data = [card]
      expect(draw(page)).not.toMatch(/USD|store-cur/)
      given.data = [card, inPesos(card)]
      const both = words(draw(page))
      expect(both).toContain('USD')
      expect(both).toContain('MXN')
    }
    given.data = inPesos(run)
    const page = draw(h(Exhibition, { slug: 'pesos' }))
    expect(page).toContain('<span class="num">$10</span>')
    expect(page).not.toMatch(/MX\$|MXN/)
    expect(draw(h(PriceSummary, { pricing: { ...(run as unknown as Pricing), lines: [], discount: 0, fees: 0, tax: 0, tax_mode: 'none', tax_rate_bps: 0, tax_label: { en: '', es: '' }, currency: 'MXN', total: 39000 }, country: 'MX' }))).toContain('<span class="num">$390</span>')
    expect(wordsFor('en', 'MXN', 'MX').money(39000)).toBe('$390')
  })

  it('are written on a voucher as on the exhibitions it is for', () => {
    const left = (currency: string, runs: RunCard[]) => words(draw(h(Balance, { voucher: { code: 'GIFT-1', currency, balance: 150000 }, runs }), 'es'))
    expect(left('MXN', [card, inPesos(card)])).toContain('$1,500 MXN')
    expect(left('MXN', [inPesos(card)])).not.toContain('MXN')
    expect(left('JPY', [card])).toContain('JPY')   // nothing with this currency is on sale any more
  })

  it('that need letters keep their capitals on a page written in lowercase', async () => {
    const order = (await w.api('POST', '/api/orders', { run: w.slug, access: 'timed', date: DAY, time: '10:30', tickets: [{ id: w.ids.adult, qty: 1 }], buyer, locale: 'en' })).data as OrderView
    const dirhams = { ...order, currency: 'AED', pricing: { ...order.pricing, currency: 'AED', tax_mode: 'included' as const }, run: { ...order.run, venue: { ...order.run.venue, country: 'AE' } } }
    const r = { ...inDirhams(run), slug: w.slug }
    saveCart(w.slug, { ...EMPTY, qty: { [w.ids.adult]: 1 } })
    const pages: [string, unknown, ReactElement, string][] = [
      ['home', [inDirhams(card), card], h(Home), ''], ['exhibition', r, h(Exhibition, { slug: r.slug }), ''], ['groups', r, h(Groups, { slug: r.slug }), ''], ['gift', r, at(true, h(GiftBuy, { slug: r.slug })), ''],
      ['when', undefined, h(Flow, { run: r }), ''], ['who', day, h(Flow, { run: r }), `date=${DAY}&time=10:00&step=who`],
      ['pay', dirhams, h(Order, { token: 'x' }), ''], ['paid', { ...dirhams, status: 'paid', refunded: 100, payments: [] }, h(Order, { token: 'x' }), ''], ['refunded', { ...dirhams, status: 'refunded', refunded: 100 }, h(Order, { token: 'x' }), ''],
    ]
    for (const [name, data, page, query] of pages) {
      given.data = data; given.query = query
      const priced = pieces(draw(page)).filter(p => p.text.includes('AED'))
      expect(priced.length, name).toBeGreaterThan(0)
      expect(priced.filter(p => !/\b(num|keep)\b/.test(p.inside)).map(p => p.text), name).toEqual([])
    }
  })
})

describe('the strip over the store in practice mode', () => {
  it('says that no emails are sent while nothing can send them, whatever the pages under it say about email', () => {
    const strip = (locale: Locale, config: object) => {
      vi.stubGlobal('location', { origin: 'http://test', search: `?lang=${locale}` })   // the store itself picks its language
      given.data = { org: 'imagine', hold_minutes: 10, ...config }
      return /<div class="practice[^>]*>(.*?)<\/div>/.exec(draw(h(Store)))?.[1] ?? ''
    }
    for (const [locale, sent] of [['en', 'no emails are sent'], ['es', 'no se envían correos']] as const) {
      expect(strip(locale, { practice: true, mail: false })).toContain(sent)
      expect(strip(locale, { practice: true, mail: true })).toContain(translate(locale, 'practice.text'))
      expect(strip(locale, { practice: false, mail: false })).toBe('')
    }
    vi.stubGlobal('location', { origin: 'http://test' })
  })
})

describe('an invented exhibition', () => {
  it('says so itself, practice mode or not, and a real one does not', () => {
    const line = translate('en', 'show.example')
    for (const practice of [true, false]) {
      for (const [name, data, page] of [
        ['home', (is_example: boolean) => [{ ...card, is_example }], () => h(Home)],
        ['exhibition', (is_example: boolean) => ({ ...run, is_example }), () => h(Exhibition, { slug: w.slug })],
        ['groups', (is_example: boolean) => ({ ...run, is_example }), () => h(Groups, { slug: w.slug })],
        ['gift', (is_example: boolean) => ({ ...run, is_example }), () => h(GiftBuy, { slug: w.slug })],
        ['booking', () => undefined, (is_example: boolean) => h(Flow, { run: { ...run, is_example } })],
      ] as [string, (is: boolean) => unknown, (is: boolean) => ReactElement][]) {
        given.data = data(true)
        expect(words(draw(at(practice, page(true)))), name).toContain(line)
        given.data = data(false)
        expect(words(draw(at(practice, page(false)))), name).not.toContain(line)
      }
    }
    expect(translate('es', 'show.example')).not.toBe(line)
  })

  it('is marked in the lists', () => {
    for (const page of [h(Home), h(Gift)]) {
      given.data = [card, { ...card, slug: 'real', is_example: false }]
      const mark = page.type === Home ? `>${translate('en', 'run.example')}<` : ` · ${translate('en', 'run.example')}<`
      expect(count(draw(page), mark)).toBe(1)
    }
  })
})

describe('the kiosk', () => {
  const en = wordsFor('en', 'USD', 'US')
  const offer = () => offerFor(run, day, { slug: w.slug, name: run.name, early_minutes: 15, last_entry_minutes: 60, slot_minutes: 30 }, 9 * 60, 1)

  it('counts people too: 20 in one order, whatever kind of ticket', () => {
    const { adult, family } = w.ids
    // one kind of ticket at a time: how many fit beside each other depends on the size of the screen
    const who = (id: string, tickets: Record<string, number>) => draw(h(Who, {
      w: en, day, run: { ...run, tickets: [...run.tickets].sort((a, b) => Number(b.id === id) - Number(a.id === id)) }, choice: { access: 'timed', time: '10:00' }, basket: { tickets, extras: {} }, left: 100, problem: null, onQty() {},
    }))
    const more = (html: string) => !/aria-label="one more: [^"]*"[^>]*disabled/.test(html)
    const most = say('en', 'who.most', { n: 20 })
    expect(more(who(family, { [family]: 4 }))).toBe(true)
    expect(words(who(family, { [family]: 4 }))).not.toContain(most)
    const nineteen = { [family]: 4, [adult]: 3 }
    expect([more(who(family, nineteen)), more(who(adult, nineteen))]).toEqual([false, true])
    expect(words(who(family, nineteen))).toContain(most)
    expect([more(who(family, { [family]: 5 })), more(who(adult, { [family]: 5 }))]).toEqual([false, false])
  })

  it('says that an exhibition is invented, in the language of the screen', () => {
    for (const locale of ['en', 'es'] as const) {
      const welcome = (is_example: boolean) => words(draw(h(Welcome, { w: wordsFor(locale, 'USD', 'US'), run: { ...run, is_example }, offer: offer(), from: 1000, reopens: null, practice: false, busy: false, onBegin() {}, onLocale() {} })))
      expect(welcome(true)).toContain(say(locale, 'welcome.example'))
      expect(welcome(false)).not.toContain(say(locale, 'welcome.example'))
    }
  })
})
