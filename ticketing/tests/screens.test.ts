import { createElement as h, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Locale, OrderView, RunDetail } from '../shared/api'
import type { TodayRun, TodayView } from '../shared/api-admin'
import { translate } from '../shared/i18n/index'
import { buyer, makeWorld, type World } from './helpers'

// What the screens draw, without a browser: pages are turned into plain HTML once, with the data a test gives them.
// What only a browser can show (where the focus goes, sizes, printing) is not here.

const given = vi.hoisted(() => {
  // as soon as they are loaded, the router starts to listen to the back button, and the store looks at the address and at how it was reached
  Object.assign(globalThis, { window: { addEventListener() {} }, location: { pathname: '/', search: '', hash: '', host: 'test', origin: 'http://test' }, document: { referrer: '' } })
  return { query: '', data: undefined as unknown, refused: null as unknown }
})
vi.mock('../web/lib/router', async original => ({ ...(await original<object>()), useQuery: () => new URLSearchParams(given.query) }))
vi.mock('../web/lib/hooks', async original => ({
  ...(await original<object>()),
  useLoad: () => ({ data: given.data, error: null, loading: !given.data, reload() {}, set() {} }),
  // only the pay button has been refused: the other buttons on the page have not been pressed
  useAction: (run: unknown) => ({ run, busy: false, error: String(run).includes('/pay') ? given.refused : null, clear() {} }),
}))

import Today from '../web/admin/overview/today'
import { ApiFailure } from '../web/lib/api'
import { LocaleProvider } from '../web/lib/i18n'
import { matchPath } from '../web/lib/router'
import { Flow } from '../web/store/Book'
import Order from '../web/store/Order'
import { Loading } from '../web/store/parts'
import { Loading as Circle, nextInside, Safely, ToastText, toastTime } from '../web/ui/kit'

const draw = (page: ReactElement, locale: Locale = 'en') => renderToStaticMarkup(h(LocaleProvider, { fixed: locale, children: page }))
/** the words on a page, without the tags */
const words = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, '\'').replace(/\s+/g, ' ')
const count = (text: string, piece: string | RegExp) => text.split(piece).length - 1

let w: World
let run: RunDetail
beforeAll(async () => {
  Reflect.deleteProperty(globalThis, 'window')   // everything is loaded now, and with a window around, the database in memory would take this for a browser
  // drawing on a server cannot do what these effects are for, and says so each time
  const say = console.error
  vi.spyOn(console, 'error').mockImplementation((...a) => { if (!String(a[0]).includes('useLayoutEffect')) say(...a) })
  w = await makeWorld()
  run = (await w.api('GET', `/api/runs/${w.slug}`)).data
})
beforeEach(() => { given.query = ''; given.data = undefined; given.refused = null })

describe('addresses', () => {
  it('reads what is in an address, and takes a mangled one for a page that does not exist', () => {
    expect(matchPath('/t/:code', '/t/caf%C3%A9')).toEqual({ code: 'café' })
    for (const bad of ['/t/%', '/t/%E0%A4%A', '/t/100%']) expect(matchPath('/t/:code', bad)).toBeNull()
  })

  it('shows something else when a page cannot be drawn', () => {
    const page = new Safely({ children: 'the page', instead: 'sorry' })
    expect(page.render()).toBe('the page')
    page.state = Safely.getDerivedStateFromError()
    expect(page.render()).toBe('sorry')
  })
})

describe('booking tickets', () => {
  it('starts at the calendar when a link asks for a later step without a day in it', () => {
    for (const step of ['who', 'you']) {
      given.query = `step=${step}`
      const html = draw(h(Flow, { run }))
      expect(words(html)).toContain(translate('en', 'book.whenTitle'))
      expect(html).toContain('aria-current="step"')
      expect(count(html, 'aria-current="step"')).toBe(1)
      expect(html).toMatch(/<li class="now" aria-current="step"><span class="num">1</)
    }
  })

  it('still waits for a day that was asked for', () => {
    given.query = 'date=2027-03-11&time=10:00&step=who'
    expect(words(draw(h(Flow, { run })))).not.toContain(translate('en', 'book.whenTitle'))
  })

  it('never cuts off the sentence that says what to do next', () => {
    for (const locale of ['en', 'es'] as const) {
      for (const [query, key] of [['', 'book.chooseDate'], ['date=2027-03-11', 'book.chooseTime']] as const) {
        given.query = query
        const [, classes] = draw(h(Flow, { run }), locale).match(new RegExp(`<span class="([^"]*)">${translate(locale, key)}</span>`))!
        expect(classes).not.toContain('store-clip')
      }
    }
  })

  it('has a heading the keyboard can be sent to', () => {
    expect(draw(h(Flow, { run }))).toMatch(/<h1 tabindex="-1">/)
  })
})

describe('an order whose payment is refused', () => {
  let order: OrderView
  beforeAll(async () => {
    order = (await w.api('POST', '/api/orders', { run: w.slug, access: 'timed', date: '2027-03-11', time: '10:00', tickets: [{ id: w.ids.adult, qty: 2 }], promo: 'TEST10', buyer, locale: 'en' })).data
  })
  const page = (status: number, code: string, locale: Locale) => {
    given.data = order
    given.refused = new ApiFailure(status, code, 'what the server wrote')
    return draw(h(Order, { token: order.token }), locale)
  }

  it('says why and offers to choose again when it can never be paid', () => {
    for (const locale of ['en', 'es'] as const) {
      const html = page(409, 'promo_over', locale)
      const text = words(html)
      expect(text).toContain(translate(locale, 'err.promo_over'))
      expect(text).toContain(translate(locale, 'pay.overText'))
      expect(text).toContain(translate(locale, 'pay.chooseAgain'))
      // pressing pay again would not help, and the places are not promised any more
      expect(text).not.toContain(translate(locale, 'pay.practiceText'))
      expect(text).not.toContain(translate(locale, 'pay.tryDecline'))
      expect(text).not.toContain(translate(locale, 'pay.holding'))
      expect(count(html, 'btn primary')).toBe(1)
    }
  })

  it('speaks Spanish on a Spanish page, also about a refusal it has no words for', () => {
    expect(words(page(409, 'past', 'es'))).toContain(translate('es', 'err.past'))
    const unknown = words(page(409, 'something_new', 'es'))
    expect(unknown).toContain(translate('es', 'pay.over'))
    expect(unknown).not.toContain('what the server wrote')
  })

  it('leaves the pay button where it is when the card was declined', () => {
    const text = words(page(402, 'declined', 'en'))
    expect(text).toContain('what the server wrote')
    expect(text).toContain(translate('en', 'pay.tryDecline'))
    expect(text).not.toContain(translate('en', 'pay.chooseAgain'))
  })
})

describe('waiting', () => {
  it('is said in the language of the page', () => {
    expect(draw(h(Loading), 'es')).toContain('aria-label="Cargando"')
    expect(draw(h(Loading), 'en')).toContain('aria-label="Loading"')
    expect(draw(h(Circle))).toContain('aria-label="loading"')   // the staff screens have no language of their own
  })
})

describe('messages that come and go', () => {
  it('stay as long as it takes to read them', () => {
    expect(toastTime('Saved')).toBe(3200)
    expect(toastTime('Not saved', true)).toBe(6000)
    const long = 'x'.repeat(100)
    expect(toastTime(long)).toBeGreaterThanOrEqual(8000)
    expect(toastTime(long, true)).toBe(toastTime(long))
    expect(toastTime('x'.repeat(1000))).toBe(12_000)   // and never for ever
  })

  it('keep the capitals of codes, currencies and addresses, and of nothing else', () => {
    const kept = (text: string) => {
      const html = draw(h(ToastText, { text }))
      expect(html.replace(/<[^>]*>/g, '')).toBe(text)
      return [...html.matchAll(/<span class="keep">([^<]*)<\/span>/g)].map(m => m[1])
    }
    expect(kept('Order 7K4Q-9XWD is paid')).toEqual(['7K4Q-9XWD'])
    expect(kept('Voucher GIFT-MGDC-GM26-RYWY has AED 65 left')).toEqual(['GIFT-MGDC-GM26-RYWY', 'AED'])
    expect(kept('MX$120 given back')).toEqual(['MX$'])
    expect(kept('Sent again to Tina.Toast@example.com')).toEqual(['Tina.Toast@example.com'])
    expect(kept('Your visit has been moved to 13 January at 10:15')).toEqual([])
  })
})

describe('the keyboard in a panel', () => {
  // a panel with three things to stop at, one of them hidden, and one button on the page behind it
  const thing = (shown = true) => ({ getClientRects: () => (shown ? [{}] : []) })
  const [first, hidden, last, behind] = [thing(), thing(false), thing(), thing()]
  const panel = (stops: object[]) => { const p = { querySelectorAll: () => stops, contains: (x: object) => x === p || stops.includes(x) }; return p }
  const full = panel([first, hidden, last])
  const next = (p: object, at: object | null, back = false) => nextInside(p as HTMLElement, at as Element | null, back)

  it('goes round instead of on to the page behind', () => {
    expect(next(full, last)).toBe(first)
    expect(next(full, first, true)).toBe(last)
    expect(next(full, full, true)).toBe(last)   // right after opening, the panel itself has the focus
  })
  it('is left alone in between', () => {
    expect(next(full, first)).toBeNull()
    expect(next(full, last, true)).toBeNull()
    expect(next(full, full)).toBeNull()
  })
  it('comes back in when it got out', () => {
    expect(next(full, behind)).toBe(first)
    expect(next(full, null, true)).toBe(last)
    const empty = panel([])
    expect(next(empty, behind)).toBe(empty)
  })
})

describe('the back office\'s today page', () => {
  const run = (over: Partial<TodayRun>): TodayRun => ({
    id: 'run_1', slug: 'a', name: 'A Show', short: 'A', tint: '#102030', venue: 'A Hall', city: 'Aville', country: 'AE', currency: 'AED', timezone: 'UTC', today: '2027-03-10', state: 'open',
    starts_on: '2027-01-01', ends_on: '2027-12-31', hours: [['10:00', '18:00']], booked: 3, capacity: 10, left: 7, admitted: 1, admitted_open: 0, taken: 6500, days: [], ...over,
  })
  const view = (runs: TodayRun[]): TodayView => ({ runs, attention: { group_requests: 0, failed_emails: 0, ending: [] }, runs_total: runs.length })
  /** the classes around each piece of text that starts with the letters of a currency */
  const around = (html: string) => [...html.matchAll(/<\w+ class="([^"]*)"[^>]*>(?:AED|MX\$)[^<]*</g)].map(m => m[1].split(' '))

  it('keeps the capitals of money with letters in it, wherever it is shown', () => {
    given.data = view([run({}), run({ id: 'run_2', country: 'MX', currency: 'MXN', taken: 462_000 })])
    const several = around(draw(h(Today)))
    expect(several).toHaveLength(4)   // both in "taken today, in each currency", and one on each run
    given.data = view([run({})])
    const one = around(draw(h(Today)))
    expect(one).toHaveLength(2)   // with a single currency it is one of the big numbers at the top
    for (const classes of [...several, ...one]) expect(classes).toContain('keep')
  })
  it('says why more people were let in than booked, and how many places can still be sold', () => {
    given.data = view([run({ booked: 6, capacity: 90, left: 24, admitted: 9, admitted_open: 3 })])
    const text = draw(h(Today)).replace(/<[^>]+>/g, '|').replace(/\|+/g, '|')
    expect(text.match(/9\|let in so far, 3 with open tickets/g)).toHaveLength(2)   // at the top, and on the exhibition's own card
    expect(text).toContain('24|places left today')
    given.data = view([run({ admitted_open: 1 })])
    expect(draw(h(Today))).toContain('let in so far, 1 with an open ticket')
  })
})
