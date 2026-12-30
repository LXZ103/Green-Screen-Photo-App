import { readFileSync } from 'node:fs'
import { createElement as h, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { Access, CalendarView, DayView, Locale, OrderView, Pricing, PublicConfig, RunCard, RunDetail } from '../shared/api'
import { hasKey, translate, type Key } from '../shared/i18n/index'
import { sql } from '../server/db/index'
import { hold } from './browser'
import { buyer, FIXTURE, makeWorld, type World } from './helpers'

// What a guest reads and can press in the store and at the kiosk: refusals, limits, prices, and forms that lose nothing.
// Pages are drawn once, as plain HTML, as in screens.test.ts; a button is pressed by running what it would run.

const given = vi.hoisted(() => {
  // as soon as they are loaded, the router starts to listen to the back button, and the store looks at the address and at how it was reached
  Object.assign(globalThis, { window: { addEventListener() {}, scrollTo() {} }, location: { pathname: '/', search: '', hash: '', host: 'test', origin: 'http://test' }, document: { referrer: '' } })
  return {
    query: '', data: undefined as unknown, failed: null as unknown, refused: null as null | (Error & { fields?: object }), actions: [] as ((...a: unknown[]) => Promise<unknown>)[], went: [] as string[], reloads: 0, cleared: 0, visit: {}, sent: [] as unknown[],
    /** the calendar's month, and which other kind of ticket still has a day: neither has its answer yet, unless a test gives one. load: what the calendar asks for */
    month: undefined as unknown, other: undefined as unknown, load: null as null | (() => Promise<unknown>),
    /** what comes up for a moment at the edge of the screen */
    said: [] as string[],
  }
})
vi.mock('react', async original => (await import('./browser')).reactThatHolds(await original()))
vi.mock('../web/lib/router', async original => ({ ...(await original<object>()), useQuery: () => new URLSearchParams(given.query), usePath: () => '/find', navigate: (to: string) => void given.went.push(to) }))
vi.mock('../web/store/arrival', async original => ({ ...(await original<object>()), visit: () => given.visit }))
vi.mock('../web/lib/hooks', async original => {
  const { showsOf, showWith } = await import('./browser')
  /** a test gives a page its run, and the front page its runs. Where the page asks for shows it gets them as such */
  const shaped = (asks: string, data: unknown) => (!data || 'chosen' in (data as object) || !asks.includes('/api/shows') ? data : asks.includes('/api/shows/') ? showWith(data as RunDetail) : showsOf(data as RunCard[]))
  return {
    ...(await original<object>()),
    useLoad: (load: () => Promise<unknown>) => {
      const asks = String(load), month = asks.includes('loadMonth'), data = month ? given.month : asks.includes('stillFree') ? given.other : shaped(asks, given.data)
      if (month) given.load = load
      return { data, error: given.failed, loading: data === undefined, reload() { given.reloads++ }, set() {} }
    },
    useAction: (run: (...a: unknown[]) => Promise<unknown>) => { given.actions.push(run); return { run, busy: false, error: String(run).includes('/pay') || given.refused?.fields ? given.refused : null, clear() { given.cleared++ } } },
  }
})
vi.mock('../web/ui/kit', async original => ({ ...(await original<object>()), useToast: () => (text: string) => void given.said.push(text) }))

import { Done, Welcome, When, Who } from '../web/kiosk/steps'
import { offerFor } from '../web/kiosk/today'
import { say, wordsFor } from '../web/kiosk/words'
import { ApiFailure } from '../web/lib/api'
import { LocaleProvider } from '../web/lib/i18n'
import { Segmented, Select } from '../web/ui/kit'
import { Flow, tooSoon } from '../web/store/Book'
import { dayOver, MonthCalendar, stillFree } from '../web/store/Calendar'
import { EMPTY, finish, loadCart, loadGift, NO_GIFT, overForGood, rememberGift, saveCart, saveGift, startAgain } from '../web/store/cart'
import { ComingSoon } from '../web/store/ComingSoon'
import Exhibition from '../web/store/Exhibition'
import Find from '../web/store/Find'
import { Balance, Gift, GiftBuy } from '../web/store/Gift'
import Groups from '../web/store/Groups'
import Home from '../web/store/Home'
import Store from '../web/store/index'
import Order from '../web/store/Order'
import { ConfigState, moveInGroup, NO_CONFIG, PriceSummary, showProblem, StoreConfig, useErrorText } from '../web/store/parts'
import { Thanks } from '../web/store/Thanks'
import Ticket from '../web/store/Ticket'

const draw = (page: ReactElement, locale: Locale = 'en') => { given.actions = []; return renderToStaticMarkup(h(LocaleProvider, { fixed: locale, children: page })) }
/** the words on a page, without the tags */
const words = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, '\'').replace(/&quot;/g, '"').replace(/\s+/g, ' ')
const count = (text: string, piece: string) => text.split(piece).length - 1
/** a page of the store while payments are pretend, or while they are not. mail: a sending service is set up */
const at = (practice: boolean, page: ReactElement, mail = false) => h(StoreConfig.Provider, { value: { ...NO_CONFIG, org: 'imagine', practice, mail }, children: page })
/** a page that keeps what is typed and pressed there from one drawing to the next */
const held = (page: ReactElement, locale: Locale = 'en', config: PublicConfig = { ...NO_CONFIG, org: 'imagine' }) =>
  hold(() => (page.type as (p: object) => ReactElement)(page.props), Held => draw(h(StoreConfig.Provider, { value: config, children: h(Held) }), locale))
/** sends the form of such a page, and waits until everything that follows from it is over */
const send = async (page: ReturnType<typeof held>) => {
  page.parts().find(p => p.type === 'form')!.props.onSubmit({ preventDefault() {} })
  for (let still = 0; still < 3; still = asking ? 0 : still + 1) await new Promise(r => setTimeout(r, 1))
}

const DAY = '2027-03-11'
let w: World
let run: RunDetail, card: RunCard, day: DayView
let tab: Map<string, string>
/** when set, the server answers every request with this refusal */
let refusal: { status: number; code: string; fields?: Record<string, string> } | null = null
/** requests that have no answer yet */
let asking = 0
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
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (init?.body) given.sent.push(JSON.parse(String(init.body)))
    if (refusal) return new Response(JSON.stringify({ error: { code: refusal.code, message: 'what the server wrote', fields: refusal.fields } }), { status: refusal.status, headers: { 'content-type': 'application/json' } })
    asking++
    try { return await w.app.fetch(new Request('http://test' + path, init), { ip: '10.0.0.1' }) } finally { asking-- }
  })
})
beforeEach(() => { Object.assign(given, { query: '', data: undefined, failed: null, refused: null, went: [], reloads: 0, cleared: 0, visit: {}, sent: [], month: undefined, other: undefined }); refusal = null; tab = new Map() })

describe('a refusal', () => {
  /** what the guest routes answer with, read from the routes themselves. today_only is said to a kiosk alone, which has its own words */
  const written = [...readFileSync(new URL('../server/routes/public.ts', import.meta.url), 'utf8').matchAll(/(?:\b(?:bad|conflict)\(|HttpError\(\d+, )'([a-z_]+)'/g)].map(m => m[1]).filter(code => code !== 'today_only')
  /** … and what the order rules and the server itself answer */
  const met = ['invalid', 'bad_text', 'too_big', 'server', 'not_found', 'slow_down', 'held_limit', 'mail_limit', 'closed', 'past', 'sold_out', 'no_such_time', 'date_needed', 'time_needed', 'unknown_ticket', 'unknown_addon', 'mixed', 'too_many',
    'too_much', 'empty', 'no_vouchers', 'amount', 'voucher_unknown', 'voucher_expired', 'voucher_currency', 'voucher_empty', 'voucher_for_voucher', 'no_email', 'not_on_sale', 'no_payments', 'order_closed', 'hold_expired', 'too_old', 'promo_over',
    'declined', 'payment_needed', 'price_changed', 'cannot_move', 'too_late', 'costs_more', 'not_paid', 'words_old', 'heard_closed']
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

  it('asks for another time after those places went only while there is one', async () => {
    given.data = day
    saveCart(w.slug, basket())
    given.query = `date=${DAY}&time=10:00&step=you`; refusal = { status: 409, code: 'sold_out' }
    const page = held(h(Flow, { run }), 'es')
    await send(page)
    given.query = `date=${DAY}`
    expect(words(page.draw())).toContain(translate('es', 'err.sold_out'))
    page.parts().find(p => p.type === MonthCalendar)!.props.onNone()
    given.other = null
    expect(words(page.draw())).toContain(translate('es', 'cal.none'))
    expect(words(page.draw())).not.toContain(translate('es', 'err.sold_out'))
  })

  it('stays with the form for a refusal another time would not cure', async () => {
    saveCart(w.slug, basket())
    given.query = `date=${DAY}&time=10:00&step=you`; given.data = day; refusal = { status: 501, code: 'no_payments' }
    draw(h(Flow, { run }))
    await expect(given.actions[0]()).rejects.toMatchObject({ code: 'no_payments' })
    expect(given.went).toEqual([])
    expect(loadCart(w.slug)).toEqual(basket())
  })

  it('says with the order how this visit began', async () => {
    given.visit = { straight: false, arrival: { query: 'utm_source=poster', site: null } }
    saveCart(w.slug, basket())
    given.query = `date=${DAY}&time=10:00&step=you`; given.data = day
    draw(h(Flow, { run }))
    await given.actions[0]()
    expect(given.sent.at(-1)).toMatchObject({ run: w.slug, ...given.visit })
    expect(given.went).toEqual([expect.stringMatching(/^\/o\//)])
    // so do a gift order (below) and a group request, whose form nobody can fill in here
    expect(readFileSync(new URL('../web/store/Groups.tsx', import.meta.url), 'utf8')).toMatch(/'\/api\/groups', \{[^}]*, \.\.\.visit\(\),/)
  })

  it('takes the second tap of a double tap for what it is', () => {
    expect(tooSoon(1000, 1322)).toBe(true)
    expect(tooSoon(1000, 1599)).toBe(true)
    expect(tooSoon(1000, 1600)).toBe(false)
  })

  it('writes the whole day and time under the price in the bar at the foot, on a phone in two lines if need be, and never half a time', async () => {
    given.data = day
    for (const locale of ['en', 'es'] as const) {
      saveCart(w.slug, basket())
      given.query = `date=${DAY}&time=10:00&step=you`
      const page = held(h(Flow, { run }), locale), bar = () => page.draw().split('<div class="store-bar ')[1]
      page.stands()
      await vi.waitFor(() => expect(bar()).toContain('$'))
      expect(words(bar())).toContain(locale === 'en' ? '2 tickets · Thu 11 Mar · 10 am' : '2 entradas · jue 11 mar · 10:00')
    }
    expect(readFileSync(new URL('../web/store/store.css', import.meta.url), 'utf8')).not.toContain('text-overflow')   // no style of the store cuts words off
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

  it('says in the place of the calendar that nothing is left, and names another kind of ticket only while that has a free day', () => {
    for (const locale of ['en', 'es'] as const) {
      const t = (key: Key, vars?: Record<string, string>) => translate(locale, key, vars)
      /** the sentences on the page, and in the bar at its foot what there is to do */
      const says = (html: string) => {
        const [page, bar] = html.split('class="store-bar no-print"').map(words), among = (text: string, ...keys: Key[]) => keys.filter(key => text.includes(t(key)))
        return [...among(page, 'cal.none', 'book.kindGone', 'book.openGone', 'book.tryDate'), ...among(bar, 'cal.soldOut', 'book.chooseDate')]
      }
      given.query = ''; given.data = undefined
      const page = held(h(Flow, { run }), locale), calendar = () => page.parts().find(p => p.type === MonthCalendar)
      expect(says(page.draw())).toEqual(['book.chooseDate'])
      calendar()!.props.onNone()
      expect(calendar()).toBeUndefined()
      expect(says(page.draw())).toEqual(['book.kindGone', 'cal.soldOut'])   // it is not known yet whether another kind has a day
      given.other = 'open'
      expect(words(page.draw())).toContain(`${t('book.kindGone')} ${t('book.tryKind', { kind: t('way.open.title') })}`)
      given.other = null
      expect(says(page.draw())).toEqual(['cal.none', 'cal.soldOut'])
      // chosen once more, it is looked for anew
      page.parts().find(p => p.props.role === 'radio' && p.props['aria-checked'])!.props.onClick()
      expect(calendar()).toBeDefined()
      // any day, without a place left: "try choosing a date instead" only when there is one
      given.query = 'access=open'; given.data = { ...day, date: run.today, open: { left: 0, capacity: 50, state: 'sold_out' } }
      for (const [other, sentences] of [[undefined, ['book.openGone', 'cal.soldOut']], ['timed', ['book.openGone', 'book.tryDate', 'cal.soldOut']], [null, ['cal.none', 'cal.soldOut']]] as const) {
        given.other = other
        expect(says(draw(h(Flow, { run }), locale)), String(other)).toEqual(sentences)
      }
      // and where there is no other kind, it is all there is to say
      given.other = undefined
      expect(says(draw(h(Flow, { run: { ...run, access: ['open'] } }), locale))).toEqual(['cal.none', 'cal.soldOut'])
    }
  })

  it('looks at every month once before it says that nothing is left, and stops at the first one with a free day', async () => {
    const search = async (access: Access, value: string | null = null, moving = false) => {
      const seen: string[] = []
      let none = 0
      const calendar = held(h(MonthCalendar, { slug: w.slug, access, country: 'US', from: run.today, until: run.ends_on, value, onPick() {}, ...(moving ? {} : { onNone: () => { none++ } }) }))
      for (let same = false; !same && !none;) {
        given.month = undefined
        calendar.draw()
        const month = given.month = await given.load!() as CalendarView
        same = seen.includes(month.month)
        if (!same) seen.push(month.month)
        calendar.stands()
      }
      return [seen, none]
    }
    const free = (kinds: Access[]) => stillFree(w.slug, kinds, run.today, run.ends_on), all = ['2027-03', '2027-04', '2027-05', '2027-06']
    expect([run.today, run.ends_on.slice(0, 7), await search('timed'), await free(['open', 'day'])]).toEqual(['2027-03-10', '2027-06', [['2027-03'], 0], 'open'])
    // another seller has them all but the day tickets of the last month
    await w.db.run(sql`update runs set kept_slot = slot_capacity, kept_open = open_capacity where id = ${w.runId}`)
    await w.db.run(sql`insert into slots (id, run_id, kind, date, time, closed) select 'shut' || d, ${w.runId}, 'day', to_char(date '2027-03-01' + d, 'YYYY-MM-DD'), '', true from generate_series(0, 91) d`)
    const found = [await search('timed'), await search('open'), await search('day'), await free(['timed', 'open']), await free(['open', 'day'])]
    // so it looks for a guest who had chosen a day already, in a link or before somebody else took the places
    const chosen = [await search('timed', '2027-04-20'), await search('day', DAY)]
    // and never where a booked visit is moved: its day stays in view
    const booked = await search('timed', '2027-04-20', true)
    await w.db.run(sql`delete from slots where id like 'shut%'`)
    await w.db.run(sql`update runs set kept_slot = 0, kept_open = 0 where id = ${w.runId}`)
    expect([found, chosen, booked]).toEqual([[[all, 1], [all, 1], [all, 0], null, 'day'], [[['2027-04', '2027-03', '2027-05', '2027-06'], 1], [all, 0]], [['2027-04'], 0]])
  })

  it('takes the arrow keys to choose in a group where one is always chosen, and Tab stops there once', () => {
    given.data = run
    for (const page of [h(Flow, { run }), h(Groups, { slug: w.slug }), h(GiftBuy, { slug: w.slug })]) {
      const screen = held(page)
      screen.stands()
      const group = screen.parts().find(p => p.props.role === 'radiogroup')!, radios = screen.parts(group).filter(p => p.props.role === 'radio')
      expect(radios.map(r => [r.props['aria-checked'], r.props.tabIndex])).toEqual(radios.map(r => (r.props['aria-checked'] ? [true, 0] : [false, -1])))
      expect([radios.filter(r => r.props['aria-checked']).length, group.props.onKeyDown]).toEqual([1, moveInGroup])
    }
    const page = { activeElement: null as unknown }, chosen: string[] = []
    const group = ['date', 'day', 'any day'].map(name => { const button = { focus: () => { page.activeElement = button }, click: () => void chosen.push(name) }; return button })
    vi.stubGlobal('document', page)
    const press = (key: string, more = {}) => { let kept = true; moveInGroup({ key, currentTarget: { querySelectorAll: () => group }, preventDefault: () => { kept = false }, ...more } as never); return kept }
    group[0].focus()
    expect(['ArrowRight', 'ArrowDown', 'ArrowRight', 'ArrowLeft', 'ArrowUp'].map(key => press(key))).toEqual(Array(5).fill(false))   // the page does not scroll as well
    expect([chosen, page.activeElement]).toEqual([['day', 'any day', 'date', 'any day', 'day'], group[1]])
    expect([press('Tab'), press('a'), press('ArrowLeft', { altKey: true }), chosen.length]).toEqual([true, true, true, 5])   // alt and left is the way back in the browser
  })

  it('makes a new page of every step, so that its heading is read out and the keyboard goes on from there', () => {
    const key = (query: string) => { given.query = query; given.data = day; saveCart(w.slug, basket()); return held(h(Flow, { run })).parts().find(p => ['section', 'form'].includes(p.type as string))!.key ?? 'form' }
    expect(['', `date=${DAY}&time=10:00&step=who`, `date=${DAY}&time=10:00&step=you`].map(key)).toEqual(['when', 'who', 'form'])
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

  it('puts the focus on the words that say why, when the places are gone and the pay button with them', () => {
    const done: string[] = []
    given.data = order
    // (the page of an order draws this part of it while it waits to be paid for)
    const pay = held(held(h(Order, { token: order.token })).parts()[0])
    vi.useFakeTimers()   // the seconds that are left are not waited for
    for (const [refused, focus] of [[null, 0], [new ApiFailure(402, 'declined', 'the card said no'), 0], [new ApiFailure(409, 'sold_out', 'those places are gone'), 1]] as const) {
      given.refused = refused
      for (const part of pay.parts()) if (part.ref) part.ref.current = { focus: () => void done.push(words(renderToStaticMarkup(part)).trim()) }
      pay.stands()
      expect(done.length, refused?.code).toBe(focus)
    }
    vi.clearAllTimers(); vi.useRealTimers()
    expect(done).toEqual(['those places are gone'])
  })

  it('takes the focus on into the field for a voucher, which opens in place of the button that was pressed. So does the field for a promo code, but not when a guest comes back to it', () => {
    given.data = order
    const pay = held(held(h(Order, { token: order.token })).parts()[0]), into = (html: string) => /<input[^>]* autofocus=""[^>]* aria-label="([^"]*)"/i.exec(html)?.[1]
    const press = (page: ReturnType<typeof held>, key: Key) => { page.parts().find(p => p.props.children === translate('en', key))!.props.onClick(); return into(page.draw()) }
    expect([into(pay.draw()), press(pay, 'pay.voucherAsk')]).toEqual([undefined, translate('en', 'pay.voucherCode')])
    given.data = day; given.query = `date=${DAY}&time=10:00&step=who`
    const book = held(h(Flow, { run })), code = `aria-label="${translate('en', 'book.promo')}"`
    expect(press(book, 'book.promoAsk')).toBe(translate('en', 'book.promo'))
    book.stands()   // the next step, and back
    expect([book.draw().includes(code), into(book.draw())]).toEqual([true, undefined])
    saveCart(w.slug, { ...EMPTY, promo: 'SPRING' })
    const again = held(h(Flow, { run })).draw()
    expect([again.includes(code), into(again)]).toEqual([true, undefined])
  })

  it('counts the time left by the server\'s clock, on a phone that is a quarter of an hour fast too', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(order.now) + 15 * 60_000)
    onTestFinished(() => clock.mockRestore())   // also when it fails: the database in memory never comes back from a statement while the clock stands still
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

  it('shows its tickets at once, and only where a sale is told to an ad\'s company waits until that is done', () => {
    const code = paid.tickets[0].code
    /** the page as it is drawn first. here: the store's settings have come */
    const first = (privacy: object, here = true) => {
      given.data = paid
      return draw(h(ConfigState.Provider, { value: { here, reload() {} }, children: h(StoreConfig.Provider, { value: { ...NO_CONFIG, privacy: { ...NO_CONFIG.privacy, ...privacy } }, children: h(Order, { token: paid.token }) }) }))
    }
    expect(words(first({}))).toContain(code)
    for (const waits of [first({ stats: true }), first({ ads: ['Meta'] }), first({}, false)]) {
      expect(waits.includes(code)).toBe(false)
      expect(waits).toContain(`aria-label="${translate('en', 'common.loading')}"`)
    }
  })

  it('never takes them off the screen again: not while the settings are asked for once more, and not for a tracker these bring late', () => {
    given.data = paid
    let here = true, privacy = {}
    const page = hold(() => Order({ token: paid.token }), Held => draw(h(ConfigState.Provider, { value: { here, reload() {} }, children: h(StoreConfig.Provider, { value: { ...NO_CONFIG, privacy: { ...NO_CONFIG.privacy, ...privacy } }, children: h(Held) }) })))
    page.stands()
    for (const [now, set] of [[true, {}], [false, {}], [true, { stats: true, ads: ['Meta'] }]] as const) {
      here = now; privacy = set
      expect(words(page.draw()), JSON.stringify([now, set])).toContain(paid.tickets[0].code)
    }
  })

  it('is moved with a button that comes into view, under the long list of times, as soon as one is chosen', () => {
    given.data = paid
    const page = held(held(h(Order, { token: paid.token })).parts()[0])
    page.parts().find(p => p.props.children === translate('en', 'paid.move'))!.props.onClick()
    given.data = { ...run, ...day }   // what the sheet asks for: the exhibition, and the day that is booked
    const sheet = held(page.parts().find(p => p.props.onMoved)!)
    const pick = (time: string) => sheet.parts().find(p => p.props.day)!.props.onPick(time)
    /** does it stand in view, and can it be pressed? */
    const foot = () => { const [, stands, button] = /<div class="store-move-foot stack (chosen)?"><button([^>]*)>/.exec(sheet.draw())!; return [!!stands, !button.includes('disabled')] }
    expect(foot()).toEqual([false, false])   // the visit as it is booked: nothing to press, and the first times are not covered
    pick(day.slots.find(s => s.time !== paid.visit_time)!.time); expect(foot()).toEqual([true, true])
    pick(paid.visit_time!); expect(foot()).toEqual([false, false])
    expect(readFileSync(new URL('../web/store/store.css', import.meta.url), 'utf8')).toMatch(/\.store-move-foot\.chosen \{ position: sticky; bottom: /)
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
    given.visit = { straight: false, arrival: { query: 'utm_source=poster', site: null } }
    const order = await press()
    expect(given.sent.at(-1)).toMatchObject({ amount: 2500, ...given.visit })   // with how this visit began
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

describe('a mistake in a form', () => {
  it('is not complained about any more once the guest types there again, and the other mistakes stay marked', async () => {
    const { waiting } = (await w.api('GET', '/api/config')).data, clock = vi.spyOn(performance, 'now').mockReturnValue(60_000)   // (a form takes no press in its first moments)
    onTestFinished(() => clock.mockRestore())
    saveCart(w.slug, { ...EMPTY, qty: { [w.ids.adult]: 2 } })
    for (const [name, page, wrong] of [['booking', h(Flow, { run }), 2], ['gift', h(GiftBuy, { slug: w.slug }), 4], ['groups', h(Groups, { slug: w.slug }), 4], ['find', h(Find), 1], ['coming soon', h(ComingSoon, { run }), 1]] as const) {
      given.query = name === 'booking' ? `date=${DAY}&time=10:00&step=you` : ''; given.data = name === 'booking' ? day : run
      const screen = held(page, 'en', { ...NO_CONFIG, org: 'imagine', waiting })
      if (name === 'groups') screen.stands()   // (it chooses the first programme by itself)
      await send(screen)
      const marked = () => { const html = screen.draw(); return [screen.parts().filter(p => p.props.bad).length, count(html, 'aria-invalid="true"'), count(html, 'class="error"')] }
      expect(marked(), name).toEqual([wrong, wrong, wrong])
      for (let left = wrong - 1; left >= 0; left--) {
        screen.parts().find(p => p.props.bad)!.props.onChange({ target: { value: 'a' } })
        expect(marked(), `${name} ${left}`).toEqual([left, left, left])
      }
    }
    expect(given.sent).toEqual([])
  })

  it('with a voucher\'s code goes too, where a voucher is looked up and where one pays with it', async () => {
    const order = (await w.api('POST', '/api/orders', { run: w.slug, access: 'timed', date: DAY, time: '10:00', tickets: [{ id: w.ids.adult, qty: 1 }], buyer, locale: 'en' })).data
    for (const [data, asks, page] of [[[card], null, () => held(h(Gift))], [order, 'pay.voucherAsk', () => held(held(h(Order, { token: order.token })).parts()[0])]] as const) {
      Object.assign(given, { data, cleared: 0 })
      const screen = page()
      if (asks) screen.parts().find(p => p.props.children === translate('en', asks))!.props.onClick()
      screen.parts().find(p => p.props.placeholder?.startsWith('GIFT-'))!.props.onChange({ target: { value: 'GIFT-1' } })
      expect(given.cleared).toBe(1)
    }
  })

  it('that only the server found goes with its sentence', async () => {
    const { waiting } = (await w.api('GET', '/api/config')).data
    saveCart(w.slug, { ...EMPTY, qty: { [w.ids.adult]: 2 } })
    given.refused = new ApiFailure(400, 'invalid', 'what the server wrote', { email: 'x' })
    for (const [name, page] of [['booking', h(Flow, { run })], ['gift', h(GiftBuy, { slug: w.slug })], ['groups', h(Groups, { slug: w.slug })], ['coming soon', h(ComingSoon, { run })]] as const) {
      given.query = name === 'booking' ? `date=${DAY}&time=10:00&step=you` : ''; given.data = name === 'booking' ? day : run; given.cleared = 0
      const screen = held(page, 'en', { ...NO_CONFIG, org: 'imagine', waiting })
      expect(name === 'coming soon' ? screen.parts().some(p => p.props.bad) : words(screen.draw()).includes('what the server wrote'), name).toBe(true)   // (one field alone says it itself)
      screen.parts().find(p => p.props.name === 'email')!.props.onChange({ target: { value: 'a' } })
      expect(given.cleared, name).toBe(1)
    }
  })

  it('that only the server found is marked at its field in a group\'s request, the date, the time and the phone number too', async () => {
    const page = held(h(Groups, { slug: w.slug })), fields = ['preferred_date', 'preferred_time', 'contact_phone']
    given.data = run
    page.stands()
    const inputs = page.parts().filter(p => p.props.onChange && 'value' in p.props)
    for (const [i, value] of ['A Class', '12', '2027-03-20', '10:00', 'A Teacher', 'teacher@example.com', '1'].entries()) inputs[i].props.onChange({ target: { value } })
    refusal = { status: 400, code: 'invalid', fields: Object.fromEntries(fields.map(f => [f, 'x'])) }
    page.draw()
    await expect(given.actions[0]()).rejects.toMatchObject({ code: 'invalid' })
    expect(page.parts().filter(p => p.props.bad).map(p => p.props.type)).toEqual(['date', 'time', 'tel'])
  })
})

describe('the front page', () => {
  it('stands there at once as the guest left it when they step back to it, so that they find their place again', () => {
    given.data = [card, { ...card, exhibition: 'abroad', slug: 'abroad', venue: { ...card.venue, country: 'MX' } }, { ...card, exhibition: 'abroad-soon', slug: 'abroad-soon', coming: true, venue: { ...card.venue, country: 'MX' } }]
    const before = held(h(Home)), choose = (country: string, show: string) => {
      before.parts().find(p => p.type === Select)!.props.onChange({ target: { value: country } })
      before.parts().find(p => p.type === Segmented)!.props.onChange(show)
      before.stands()
    }
    choose('MX Testville', 'soon')
    given.data = undefined   // the list is asked for again, and has not come yet
    const back = draw(h(Home)), tiles = back.slice(back.indexOf('store-grid'), back.indexOf('store-bands'))
    expect([tiles.match(/href="[^"]*"/g), back.includes('<option value="MX Testville" selected="">'), back.includes('spinner')]).toEqual([['href="/e/abroad-soon"'], true, false])
    choose('', 'all')
  })
})

describe('the styles of the store', () => {
  const css = (name: string) => readFileSync(new URL(`../web/store/${name}.css`, import.meta.url), 'utf8')

  it('scroll what the keyboard stands on out from under the header and the bar at the foot', () => {
    expect(css('store')).toMatch(/html:has\(\.store-top\) \{ scroll-padding-top: 84px; \}\nhtml:has\(\.store-bar\) \{ scroll-padding-bottom: 104px; \}/)
  })

  it('leave the chosen day of the calendar white under the mouse too: its number is black, and nobody could read that on grey', () => {
    expect(css('store').match(/\.store-cal-day[^{},]*:hover/g)).toEqual([".store-cal-day:not([aria-pressed='true']):not(:disabled):hover"])
  })

  it('let a long button take two lines on the narrowest screens, so that the page does not move sideways', () => {
    expect(css('store')).toMatch(/\.store-block \.btn \{ max-width: 100%; white-space: normal;/)
  })

  it('leave 44 px to press on the name over a ticket and on the line of the news box', async () => {
    given.data = { ticket: { code: 'IS-TEST', label: { en: 'Adult', es: 'Adulto' }, admits: 1, status: 'valid', used_at: null }, run, order_number: null, practice: true, practice_over: false }
    expect(draw(h(Ticket, { code: 'IS-TEST' }))).toMatch(/<a [^>]*class="no-print store-brand"/)
    expect(css('store')).toMatch(/\.store-brand \{[^}]*min-height: 44px;/)
    expect(css('news')).toMatch(/\.store-news \{[^}]*gap: 12px;/)   // (the line reaches 12 px over its words on each side, where nothing stands closer)
  })
})

describe('prices', () => {
  const inPesos = <T extends RunCard>(r: T): T => ({ ...r, exhibition: 'pesos', slug: 'pesos', currency: 'MXN', venue: { ...r.venue, country: 'MX', currency: 'MXN' } })
  const inDirhams = <T extends RunCard>(r: T): T => ({ ...r, exhibition: 'dirhams', slug: 'dirhams', currency: 'AED', venue: { ...r.venue, country: 'AE', currency: 'AED' } })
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

describe('an exhibition that is coming, before its tickets are on sale', () => {
  let soon: RunDetail, tile: RunCard
  beforeAll(async () => {
    const set = (status: string, announced: boolean) => w.db.run(sql`update runs set status = ${status}, announced = ${announced} where id = ${w.runId}`)
    await set('draft', true)
    soon = (await w.api('GET', `/api/runs/${w.slug}`)).data
    tile = (await w.api('GET', '/api/runs')).data[0]
    await set('on_sale', false)
  })

  it('is shown as coming, with no price and nothing to buy', () => {
    expect([soon.coming, tile.coming]).toEqual([true, true])
    for (const locale of ['en', 'es'] as const) {
      given.data = soon
      const html = draw(h(Exhibition, { slug: w.slug }), locale)
      expect(words(html)).toContain(translate(locale, 'soon.badge'))
      expect(html).not.toMatch(/\$|\/book"|id="prices"/)
      expect(words(html)).not.toContain(translate(locale, 'run.paused'))
      expect(words(html)).not.toContain(translate(locale, 'show.paused'))
      given.data = [card, { ...tile, exhibition: 'coming', slug: 'coming' }]
      const home = draw(h(Home), locale)
      expect(home.match(/<span class="store-tile-flag">.*?<\/span><\/span>/g)?.map(words)).toEqual([expect.stringContaining(translate(locale, 'soon.badge'))])
      expect(count(home, 'class="btn primary big"')).toBe(1)
    }
  })

  it('has the form for an address before everything else on its page, so that it is seen on a phone too. One on sale has its box after what there is to see', () => {
    const parts = (data: RunDetail) => { given.data = data; return draw(h(Exhibition, { slug: w.slug })).match(/(?<=store-show-)(side|main)/g) }
    expect([parts(soon), parts(run)]).toEqual([['side', 'main', 'main'], ['main', 'side', 'main']])
  })

  it('says that something went wrong, and offers another try, when the store\'s settings did not come. That is not a shop without a list', () => {
    const says = (config: PublicConfig) => words(draw(h(StoreConfig.Provider, { value: config, children: h(ComingSoon, { run: soon }) })))
    expect(says(NO_CONFIG)).toContain(`${translate('en', 'err.server')} ${translate('en', 'common.tryAgain')}`)
    expect(says(NO_CONFIG)).not.toContain(translate('en', 'soon.later'))
    expect(says({ ...NO_CONFIG, org: 'imagine' })).toContain(translate('en', 'soon.later'))
  })

  it('leads to its page and does not promise tickets, when nothing else is on', () => {
    given.data = [tile]
    const html = draw(h(Home))
    expect(words(html)).toContain(translate('en', 'home.soonIn', { city: 'Testville' }))
    expect(html).toMatch(new RegExp(`href="/e/${w.slug}" class="btn primary big">${translate('en', 'paid.about', { name: tile.short })}<`))
    expect(words(html)).not.toContain(translate('en', 'home.getTickets'))
  })
})

describe('before the store\'s settings have come', () => {
  it('nothing is asked and nothing is offered, and nobody is told anything', () => {
    expect(NO_CONFIG).toMatchObject({ news: null, waiting: null, mail: false, privacy: { ask: 'no', stats: false, ads: [], answer: null } })
  })
})

describe('an email', () => {
  /** every sentence of the store that says that one was sent or will come */
  const PROMISES: Key[] = ['book.youTitle', 'book.emailHint', 'book.emailNote', 'find.again', 'find.sentTitle', 'find.sentText', 'find.sentHint', 'gift.theirEmailHint', 'gift.yourEmailHint', 'soon.done', 'soon.check', 'thanks.alone', 'order.missingText', 'ticket.missingText']
  /** the end of a sentence, after what is filled in */
  const end = (locale: Locale, key: Key) => translate(locale, key).split(/\{\w+\}/).at(-1)!.trim()
  let guest = '', guests = 0
  /** the pages that speak of emails, as they are in such a shop */
  const pages = async (locale: Locale, over: Partial<PublicConfig>) => {
    const config = { ...(await w.api('GET', '/api/config')).data as PublicConfig, ...over }, out: Record<string, string> = {}
    const on = (page: ReactElement, data?: unknown, failed: unknown = null, query = '') => { Object.assign(given, { data, failed, query }); return held(page, locale, config) }
    const type = (screen: ReturnType<typeof held>, name: string, value: string) => screen.parts().filter(p => p.props.onChange && (p.props.name === name || p.props.type === name))[0]?.props.onChange({ target: { value } })
    guest = `guest${++guests}@example.com`   // to one address tickets are not sent again and again
    saveCart(w.slug, { ...EMPTY, qty: { [w.ids.adult]: 2 } })
    out.home = on(h(Home), [card]).draw()
    out.booking = on(h(Flow, { run }), day, null, `date=${DAY}&time=10:00&step=you`).draw()
    out.gifts = on(h(Gift), [card]).draw()
    out.gift = on(h(GiftBuy, { slug: w.slug }), run).draw()
    out.order = on(h(Order, { token: 'x' }), undefined, new ApiFailure(404, 'not_found', 'x')).draw()
    out.ticket = on(h(Ticket, { code: 'x' }), undefined, new ApiFailure(404, 'not_found', 'x')).draw()
    vi.stubGlobal('history', { state: null })
    out.thanks = on(h(Thanks)).draw()
    const find = on(h(Find))
    out.find = find.draw()
    if (out.find.includes('<form')) { type(find, 'email', guest); await send(find); out.found = find.draw() }
    await set('draft', true)
    const list = on(h(ComingSoon, { run: (await w.api('GET', `/api/runs/${w.slug}`)).data }))
    type(list, 'email', guest)
    list.parts().find(p => p.props.onTick)?.props.onTick(true)
    await send(list)
    out.listed = list.draw()
    return Object.fromEntries(Object.entries(out).map(([name, html]) => [name, words(html)]))
  }
  const promised = (locale: Locale, text: string) => PROMISES.filter(key => text.includes(end(locale, key)))
  const set = (status: string, announced: boolean) => w.db.run(sql`update runs set status = ${status}, announced = ${announced} where id = ${w.runId}`)
  afterEach(() => set('on_sale', false))

  it('is spoken of where emails go out, in practice mode too', async () => {
    for (const locale of ['en', 'es'] as const) {
      for (const practice of [true, false]) {
        const all = await pages(locale, { mail: true, practice })
        expect(PROMISES.filter(key => !Object.values(all).some(text => promised(locale, text).includes(key))), locale).toEqual(practice ? ['gift.theirEmailHint'] : [])   // (in practice mode only the buyer gets one)
        for (const text of Object.values(all)) for (const key of ['mail.practice', 'mail.none', 'gift.theirEmailNone'] as const) expect(text).not.toContain(translate(locale, key))
      }
    }
  })

  it('is promised nowhere while nothing sends any. In practice mode the pages say where it can be read instead', async () => {
    for (const locale of ['en', 'es'] as const) {
      const all = await pages(locale, { mail: false, practice: true })
      expect(Object.entries(all).map(([name, text]) => [name, promised(locale, text)])).toEqual(Object.keys(all).map(name => [name, []]))
      expect(Object.keys(all).filter(name => all[name].includes(translate(locale, 'mail.practice')))).toEqual(['booking', 'gift', 'thanks', 'find', 'found', 'listed'])
      expect(all.listed).toContain(translate(locale, 'soon.listed', { email: guest }))
    }
  })

  it('is promised nowhere by a real shop that sends none: everything is on the page of the order', async () => {
    for (const locale of ['en', 'es'] as const) {
      const all = await pages(locale, { mail: false, practice: false })
      expect(Object.entries(all).map(([name, text]) => [name, promised(locale, text)])).toEqual(Object.keys(all).map(name => [name, []]))
      expect(Object.keys(all).filter(name => all[name].includes(translate(locale, 'mail.none')))).toEqual(['booking', 'gift', 'thanks', 'find'])
      expect([all.gift.includes(translate(locale, 'gift.theirEmailNone')), 'found' in all]).toEqual([true, false])   // nor is there a form that would send tickets again
      for (const text of Object.values(all)) expect(text).not.toContain(translate(locale, 'mail.practice'))
    }
  })

  it('can be asked for once more on the page of an order wherever one goes out. In practice mode it is said where it is kept, and a shop that sends none does not offer it', async () => {
    for (const locale of ['en', 'es'] as const) {
      for (const [practice, mail, said] of [[true, false, 'mail.practice'], [true, true, 'paid.noMail'], [false, true, 'paid.noMail'], [false, false, null]] as const) {
        const made = (await w.api('POST', '/api/orders', { run: w.slug, access: 'timed', date: DAY, time: '10:00', tickets: [{ id: w.ids.adult, qty: 1 }], buyer: { name: 'Ana Example', email: `again${++guests}@example.com` }, locale })).data
        const paid = (await w.api('POST', `/api/orders/${made.token}/pay`, { outcome: 'approve' })).data as OrderView
        given.data = { ...paid, practice }; given.said = []
        const config = { ...NO_CONFIG, org: 'imagine', practice, mail }
        const button = held(held(h(Order, { token: paid.token }), locale, config).parts()[0], locale, config).parts().find(p => p.props.children === translate(locale, 'paid.resend'))
        await button?.props.onClick()
        for (let still = 0; still < 3; still = asking ? 0 : still + 1) await new Promise(r => setTimeout(r, 1))
        expect(given.said, `${locale} ${practice} ${mail}`).toEqual(said ? [translate(locale, said)] : [])   // (none can be sent from here)
      }
    }
  })

  it('is not denied before anybody knows: as long as the settings are not there, no page says that none are sent', () => {
    for (const [page, data] of [[h(GiftBuy, { slug: w.slug }), run], [h(Find), undefined]] as const) {
      given.data = data
      for (const key of ['mail.practice', 'mail.none'] as const) expect(words(draw(page))).not.toContain(translate('en', key))
    }
  })

  it('with an answer comes from the team itself, so a group is told to wait for one. Only practice mode says that none will come', async () => {
    for (const [practice, mail, key] of [[true, true, 'groups.sentText'], [true, false, 'mail.practice'], [false, false, 'groups.sentText']] as const) {
      given.data = run
      const page = held(h(Groups, { slug: w.slug }), 'es', { ...NO_CONFIG, org: 'imagine', practice, mail })
      page.stands()
      const fields = page.parts().filter(p => p.props.onChange && 'value' in p.props)
      for (const [i, value] of ['A Class', '12', '', '', 'A Teacher', 'teacher@example.com'].entries()) fields[i].props.onChange({ target: { value } })
      await send(page)
      const said = words(page.draw())
      expect((['groups.sentText', 'mail.practice', 'mail.none'] as const).filter(k => said.includes(translate('es', k)))).toEqual([key])
    }
  })
})

describe('the strip over the store in practice mode', () => {
  it('says that no emails are sent while nothing can send them, whatever the pages under it say about email', () => {
    const strip = (locale: Locale, config: object) => {
      vi.stubGlobal('location', { origin: 'http://test', search: `?lang=${locale}` })   // the store itself picks its language
      given.data = { ...NO_CONFIG, org: 'imagine', ...config }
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
      given.data = [card, { ...card, exhibition: 'real', slug: 'real', is_example: false }]
      const mark = page.type === Home ? `>${translate('en', 'run.example')}<` : ` · ${translate('en', 'run.example')}<`
      expect(count(draw(page), mark)).toBe(1)
    }
  })
})

describe('the kiosk', () => {
  const en = wordsFor('en', 'USD', 'US')
  const offer = () => offerFor(run, day, { slug: w.slug, name: run.name, city: 'Testville', early_minutes: 15, last_entry_minutes: 60, slot_minutes: 30 }, 9 * 60, 1)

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

  it('has a bar at the foot that is as high before the first press on + as after it, so that the second press hits: one row in a wide window, and room for the total from the start', () => {
    const css = readFileSync(new URL('../web/kiosk/kiosk.css', import.meta.url), 'utf8')
    expect(css).toMatch(/@media \(orientation: landscape\) and \(min-width: 1000px\)[^{]*\{\s*\.kiosk-bottom \{ flex-wrap: nowrap; \}/)
    expect(css).toMatch(/\.kiosk-foot:has\(\.kiosk-total\) \{ flex-basis: 100%; \}/)   // where the width is not there: always two rows, not one or two
    expect(css).toMatch(/\.kiosk-total \{ flex: none; width: 12\.5em; \}/)
  })

  it('says that an exhibition is invented, in the language of the screen', () => {
    for (const locale of ['en', 'es'] as const) {
      const welcome = (is_example: boolean) => words(draw(h(Welcome, { w: wordsFor(locale, 'USD', 'US'), run: { ...run, is_example }, offer: offer(), from: 1000, reopens: null, practice: false, busy: false, onBegin() {}, onLocale() {} })))
      expect(welcome(true)).toContain(say(locale, 'welcome.example'))
      expect(welcome(false)).not.toContain(say(locale, 'welcome.example'))
    }
  })

  it('sends nobody who is thrown back to choose another time where the sale was stopped', () => {
    const when = (r: RunDetail) => words(draw(h(When, { w: en, run: r, offer: offerFor(r, day, { slug: w.slug, name: run.name, city: 'Testville', early_minutes: 15, last_entry_minutes: 60, slot_minutes: 30 }, 9 * 60, 1), choice: null, need: 1, notice: 'pay.changed', problem: null, reopens: null, onChoose() {} })))
    expect(when(run)).toContain(say('en', 'pay.changed'))
    const stopped = when({ ...run, on_sale: false })
    expect(stopped).toContain(say('en', 'none.paused'))
    expect(stopped).not.toContain(say('en', 'pay.changed'))
  })
})
