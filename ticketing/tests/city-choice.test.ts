import { createElement as h, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Locale, RunCard, RunDetail } from '../shared/api'
import { wholeAddress } from '../shared/format'
import { hold, showsOf, showWith } from './browser'
import { FIXTURE, makeWorld } from './helpers'

// One page for a show with several cities: what it says before a city is chosen, what choosing does, and what an address of a city says where nothing can be bought.
// The rules of the server are in not-on-sale.test.ts.

const given = vi.hoisted(() => {
  Object.assign(globalThis, { window: { addEventListener() {}, scrollTo() {} }, location: { pathname: '/', search: '', hash: '', host: 'test', origin: 'http://test' }, document: { referrer: '' } })
  return { data: undefined as unknown, failed: null as unknown, reloads: 0, went: [] as [string, object | undefined][], opened: [] as unknown[][], seen: [] as string[], suggested: [] as string[], actions: [] as (() => Promise<unknown>)[] }
})
vi.mock('react', async original => (await import('./browser')).reactThatHolds(await original()))
vi.mock('../web/lib/router', async original => ({ ...(await original<object>()), useQuery: () => new URLSearchParams(), usePath: () => '/', navigate: (to: string, how?: object) => void given.went.push([to, how]) }))
vi.mock('../web/lib/hooks', async original => ({
  ...(await original<object>()),
  useLoad: () => ({ data: given.data, error: given.failed, loading: given.data === undefined, reload() { given.reloads++ }, set() {} }),
  useAction: (run: () => Promise<unknown>) => { given.actions.push(run); return { run, busy: false, error: null, clear() {} } },
}))
vi.mock('../web/lib/i18n', async original => { const real = await original<typeof import('../web/lib/i18n')>(); return { ...real, useI18n: () => ({ ...real.useI18n(), suggest: (l: string) => void given.suggested.push(l) }) } })
vi.mock('../web/store/arrival', async original => ({ ...(await original<object>()), showOpened: (...a: unknown[]) => void given.opened.push(a) }))
vi.mock('../web/store/trackers', async original => ({ ...(await original<object>()), showSeen: (r: { slug: string }) => void given.seen.push(r.slug) }))

import { LocaleProvider } from '../web/lib/i18n'
import { Select } from '../web/ui/kit'
import { Flow } from '../web/store/Book'
import { CityChoice, NotHere, saleStopped, useCity } from '../web/store/Cities'
import Exhibition from '../web/store/Exhibition'
import { Gift, GiftBuy } from '../web/store/Gift'
import Groups from '../web/store/Groups'
import Home from '../web/store/Home'
import { NO_CONFIG, StoreConfig } from '../web/store/parts'

const draw = (page: ReactElement, locale: Locale = 'en') => renderToStaticMarkup(h(LocaleProvider, { fixed: locale, children: page }))
const words = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, '\'').replace(/\s+/g, ' ')
const held = (page: ReactElement) => hold(() => (page.type as (p: object) => ReactElement)(page.props as object), Held => draw(h(Held)))
const links = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map(m => m[1])

let run: RunDetail
/** the same show in another city */
const inCity = (city: string, o: Partial<RunDetail> = {}, country = 'US'): RunDetail => ({ ...run, slug: `mars-${city.toLowerCase().replaceAll(' ', '-')}`, ...o, venue: { ...run.venue, name: `${city} Hall`, city, region: '', country } })
const SOON = { state: 'soon', starts_on: '2027-05-01' } as const, COMING = { ...SOON, coming: true, on_sale: false, can_buy: false, from_price: null, tickets: [] } as Partial<RunDetail>
const STOPPED = { on_sale: false, can_buy: false } as const, OVER = { state: 'ended', can_buy: false } as const
let houston: RunDetail, denver: RunDetail, boston: RunDetail, paris: RunDetail
beforeAll(async () => {
  Reflect.deleteProperty(globalThis, 'window')
  const log = console.error
  vi.spyOn(console, 'error').mockImplementation((...a) => { if (!String(a[0]).includes('useLayoutEffect')) log(...a) })
  const w = await makeWorld(FIXTURE)
  run = { ...(await w.api('GET', `/api/runs/${w.slug}`)).data, exhibition: 'mars', name: 'Destination Mars', short: 'Mars' }
  ;[houston, denver, boston, paris] = [inCity('Houston'), inCity('Denver', { ...SOON, from_price: 1800 }), inCity('Boston', COMING), inCity('Paris', { currency: 'EUR', from_price: 2100 }, 'FR')]
  vi.stubGlobal('window', { scrollTo() {} })
  vi.stubGlobal('document', { querySelector: () => null, getElementById: () => null })
})
beforeEach(() => { Object.assign(given, { data: undefined, failed: null, reloads: 0, went: [], opened: [], seen: [], suggested: [], actions: [] }) })
/** the page of the show at an address */
const page = (slug: string, cities: RunCard[], chosen: RunDetail | null = null) => { given.data = showWith(run, cities, chosen); return h(Exhibition, { slug }) }

describe('the page of a show with several cities', () => {
  it('chooses nothing for the guest: every city is offered, and nothing leads to a booking', () => {
    const html = draw(page('mars', [houston, denver, boston]))
    expect(html.match(/role="radio" aria-checked="(true|false)"/g)).toEqual(Array(3).fill('role="radio" aria-checked="false"'))
    expect(html.match(/tabindex="(0|-1)" class="store-city"/g)).toEqual(['tabindex="0" class="store-city"', 'tabindex="-1" class="store-city"', 'tabindex="-1" class="store-city"'])
    expect(links(html).filter(l => /book|gift|groups/.test(l))).toEqual([])
    expect(html.match(/>choose your city</gi)).toHaveLength(3)   // over the choice, beside the page and at the foot of a phone
    expect(html).not.toContain('id="prices"')
    expect(words(html)).toContain('On now, until')
    expect(words(html)).toContain('Coming soon, opens')
    expect(html.indexOf('store-city-grid')).toBeLessThan(html.indexOf('store-show-main'))
  })
  it('shows the prices and sells for the city that is chosen, and names it', () => {
    const html = draw(page('mars-denver', [houston, denver, boston], denver))
    expect(html.match(/aria-checked="true"/g)).toHaveLength(1)
    expect(html).toMatch(/aria-checked="true" tabindex="0"[^>]*>(?:(?!<\/button>).)*Denver/)
    expect(html).toContain('id="prices"')
    expect(links(html).filter(l => l.endsWith('/book'))).toEqual(['/e/mars-denver/book', '/e/mars-denver/book'])
    expect(html.match(/Book tickets for Denver/g)).toHaveLength(2)
    expect(words(draw(page('mars-denver', [houston, denver], denver), 'es'))).toContain('Reservar entradas para Denver')
  })
  it('says the price and offers the booking at once, while everything else about that city is still on its way', () => {
    const html = draw(page('mars-houston', [houston, denver], null))
    expect(html).toContain('spinner')
    expect(links(html)).toContain('/e/mars-houston/book')
    given.failed = Object.assign(new Error('gone'), { status: 0 })
    expect(words(draw(page('mars-houston', [houston, denver], null)))).toContain('Try again')
  })
  it('offers no booking for a city that cannot be bought, and says why', () => {
    for (const [city, says] of [[inCity('Denver', STOPPED), 'Tickets for Denver are not on sale right now.'], [inCity('Denver', OVER), 'This exhibition has ended in Denver.']] as const) {
      const html = draw(page('mars-denver', [houston, city], city))
      expect(words(html)).toContain(says)
      expect(html).toContain('See the other cities')
      expect(links(html).filter(l => /book|gift|groups/.test(l))).toEqual([])
      expect(html).not.toContain('store-bar')
      expect(html.indexOf('store-show-side')).toBeLessThan(html.indexOf('store-show-main'))   // on a phone the reason comes first
      expect(html.includes('>Until ')).toBe(city.state === 'open')   // "until" a day beside "has ended" would only puzzle
    }
    const coming = draw(page('mars-boston', [houston, boston], boston))
    expect(coming.indexOf('store-show-side')).toBeLessThan(coming.indexOf('store-show-main'))
    expect(links(coming).filter(l => l.includes('/book'))).toEqual([])
  })
  it('counts at the foot of the page only the cities the price stands for', () => {
    const foot = (...cities: RunDetail[]) => words(draw(page('mars', cities)).split('store-bar-in')[1] ?? '')
    expect(foot(houston, denver, boston)).toContain('In 2 cities')
    expect(foot(houston, boston)).toMatch(/Houston .*Choose your city/)
    expect(foot(boston, inCity('Austin', COMING))).toContain('In 2 cities')
  })
  it('says when a coming city opens only while that day is ahead, as the preview of a link does', () => {
    const says = (city: RunDetail) => words(draw(page('mars', [houston, city]))).match(/Coming soon[^<]*?2\d{3}|Coming soon/)![0]
    expect(says(boston)).toBe('Coming soon, opens 1 May 2027')
    expect(says({ ...boston, state: 'open', starts_on: '2026-12-01' })).toBe('Coming soon')
  })
  it('says of an invented city beside a real one that it is an example, and once where all of them are', () => {
    const says = (city: RunDetail, ...all: RunCard[]) => words(draw(page(city.slug, all, city))).split('Example exhibition').length - 1
    const real = { ...houston, is_example: false }, invented = { ...denver, is_example: true }
    expect([says(real, real, invented), says(invented, real, invented), says(invented, { ...houston, is_example: true }, invented)]).toEqual([0, 1, 1])
  })
  it('marks the hours of today only where the doors are open', () => {
    const marks = (city: RunDetail) => draw(page('mars-denver', [houston, city], city)).includes('class="today"')
    expect([marks(inCity('Denver')), marks(denver), marks(inCity('Denver', OVER))]).toEqual([true, false, false])
  })
  it('keeps a city that has ended in the choice once an address has named it: nothing jumps when the guest goes on to another one', () => {
    const ended = inCity('Denver', OVER)
    let slug = 'mars-denver'
    const at = hold(() => Exhibition({ slug }), Held => draw(h(Held)))
    given.data = showWith(run, [houston, ended], ended); at.draw()
    // from here on the server names it no more
    slug = 'mars-houston'; given.data = showWith(run, [houston], houston)
    const html = at.draw()
    expect(html.match(/aria-checked="(true|false)"/g)).toEqual(['aria-checked="true"', 'aria-checked="false"'])
    expect(words(html)).toMatch(/Denver Denver Hall|Denver .*Has ended/)
    expect(links(html)).toContain('/e/mars-houston/book')
    // and back to it, before the server has answered
    slug = 'mars-denver'
    expect(at.draw().match(/aria-checked="(true|false)"/g)).toEqual(['aria-checked="false"', 'aria-checked="true"'])
  })
  it('stays as it was with one city: no choice to make', () => {
    for (const slug of ['mars', 'mars-houston']) {
      const html = draw(page(slug, [houston], houston))
      expect(html).not.toContain('store-city-grid')
      expect(links(html)).toContain('/e/mars-houston/book')
      expect(html).not.toContain('Book tickets for')
    }
  })
  it('says of a coming city that its own tickets are not on sale yet, over the words "this exhibition": in another city they may be', () => {
    const text = { id: 'wrd_1', text: 'email me once when tickets for this exhibition go on sale.\nsmall print' }
    const says = (cities: RunDetail[], list: boolean, locale: Locale = 'en') =>
      words(draw(h(StoreConfig.Provider, { value: { ...NO_CONFIG, org: 'imagine', waiting: list ? { en: text, es: text } : null }, children: page('mars-boston', cities, boston) }), locale))
    for (const list of [true, false]) {
      expect(says([houston, boston], list).match(/not on sale yet/g)).toHaveLength(1)
      expect(says([houston, boston], list)).toContain('Tickets for Boston are not on sale yet.')
      expect(says([houston, boston], list, 'es')).toContain('Las entradas para Boston aún no están a la venta.')
      expect(says([boston], list)).not.toContain('Tickets for Boston')   // with one city there is nothing to tell apart
    }
  })
  it('puts the chosen city in the address, without a step for the back button and without a jump', () => {
    const at = held(page('mars', [houston, denver]))
    at.parts().find(p => p.type === CityChoice)!.props.onChoose(denver)
    expect(given.went).toEqual([['/e/mars-denver', { replace: true, keepScroll: true }]])
  })
  it('writes prices with the letters of their currency where the cities have different ones, and puts no two currencies into one "from"', () => {
    const html = draw(page('mars', [houston, paris]))
    expect(words(html)).toContain('USD')
    expect(html).not.toContain('store-side-price')
    expect(draw(page('mars', [houston, denver]))).toContain('store-side-price')
  })
  it('counts the strictest city as long as none is chosen, suggests a language only where all have the same one, and tells no tracker of a view yet', () => {
    held(page('mars', [houston, { ...paris, locale: 'es' }])).stands()
    expect([given.opened, given.seen, given.suggested]).toEqual([[['mars', 'US', 'FR']], [], []])
    held(page('mars', [houston, denver])).stands()
    expect(given.suggested).toEqual(['en'])
    Object.assign(given, { opened: [], suggested: [] })
    const at = held(page('mars-paris', [houston, { ...paris, locale: 'es' }], paris))
    at.stands(); at.stands()
    expect([given.opened.at(-1), given.seen, given.suggested[0]]).toEqual([['mars-paris', 'FR'], ['mars-paris'], 'es'])
  })
  it('is not there under an address nobody knows', () => {
    given.failed = Object.assign(new Error('no'), { status: 404 })
    expect(words(draw(h(Exhibition, { slug: 'nothing' })))).toContain('We could not find that exhibition')
    // nor is a city that staff took off the site while its show was on the screen: no price and no booking stay behind
    const html = draw(page('mars-denver', [houston, denver]))
    expect(words(html)).toContain('We could not find that exhibition')
    expect(links(html)).toEqual(['/'])
  })
})

describe('the front page', () => {
  /** the cards on it, each with its link, the cities and the words */
  const tiles = (html: string) => html.split('class="store-tile"').slice(1).map((t, i, all) => ({ to: links(html.split('class="store-tile"')[i].slice(-200) + '>').at(-1), text: words(all[i]) }))
  const other = (r: RunCard): RunCard => ({ ...r, exhibition: 'banksy', slug: 'banksy-london', name: 'Banksy', venue: { ...r.venue, city: 'London', country: 'GB' } })

  it('has one card for a show, with its cities and what matters most', () => {
    given.data = showsOf([houston, denver, boston, other(inCity('London', COMING))])
    const html = draw(h(Home)), [mars, banksy] = tiles(html)
    expect([mars.to, banksy.to]).toEqual(['/e/mars', '/e/banksy-london'])
    expect(mars.text).toContain('Houston · Denver · Boston')
    expect(mars.text).toContain('Now in Houston')
    expect(mars.text).toContain('from $10')
    expect(banksy.text).toMatch(/^[^>]*> coming soon/i)
  })
  it('says which city a date belongs to, where there are several', () => {
    given.data = showsOf([denver, boston, other(denver)])
    const [mars, banksy] = tiles(draw(h(Home)))
    expect(mars.text).toContain('Denver: Opens 1 May 2027')
    expect(banksy.text).toMatch(/[^:] Opens 1 May 2027/)
    // a big picture without a city that sells: the one that is coming, not the one whose sale was stopped
    given.data = showsOf([inCity('Austin', STOPPED), boston])
    expect(words(draw(h(Home)))).toMatch(/^ *Coming soon to Boston/)
  })
  it('names two of many cities and counts the rest, in both languages', () => {
    given.data = showsOf(['Houston', 'Denver', 'Miami', 'Austin', 'Seattle', 'Portland', 'Phoenix'].map(c => inCity(c)))
    expect(tiles(draw(h(Home)))[0].text).toContain('Houston, Denver and 5 more')
    expect(tiles(draw(h(Home)))[0].text).toContain('Now in 7 cities')
    expect(tiles(draw(h(Home), 'es'))[0].text).toContain('Houston, Denver y 5 más')
    // two halls in one city are one city
    given.data = showsOf([houston, { ...houston, slug: 'mars-houston-2' }])
    expect(tiles(draw(h(Home)))[0].text).toContain('Now in Houston')
  })
  it('has no price on the card of a show that sells in two currencies', () => {
    given.data = showsOf([houston, paris])
    expect(tiles(draw(h(Home)))[0].text).not.toMatch(/from/i)
  })
  it('offers countries with their cities, and leads to the city of the place that was chosen', () => {
    given.data = showsOf([houston, denver, paris])
    const at = held(h(Home)), where = () => at.parts().find(p => p.type === Select)!, choose = (value: string) => { where().props.onChange({ target: { value } }); at.stands() }
    expect([...draw(h(Home)).matchAll(/<optgroup label="([^"]*)">(.*?)<\/optgroup>/g)].map(m => [m[1], words(m[2]).trim()])).toEqual([['France', 'Paris'], ['United States', 'United States: every city Denver Houston']])
    choose('US Denver')
    expect(tiles(at.draw())).toMatchObject([{ to: '/e/mars-denver' }])
    choose('US')
    expect(tiles(at.draw())).toMatchObject([{ to: '/e/mars' }])   // two cities there, so the guest still has to choose
    choose('FR Paris')
    expect(tiles(at.draw())).toMatchObject([{ to: '/e/mars-paris' }])
    choose('')
  })
  it('opens with a show that is on now and can be bought', () => {
    given.data = showsOf([other(denver), houston])
    const html = draw(h(Home))
    expect(links(html)[0]).toBe('/e/mars-houston')
    expect(words(html)).toMatch(/^ *Now in Houston/)
  })
})

describe('the address of one city', () => {
  const At = ({ slug, page }: { slug: string; page: 'book' | 'gift' | 'groups' }) => { const c = useCity(slug, page); return h('p', null, `${c.run?.slug ?? 'nobody'} ${c.several}`) }
  it('that names only the show leads to the choice, or on to its one city', () => {
    const at = (slug: string, cities: RunDetail[], chosen: RunDetail | null) => { given.data = showWith(run, cities, chosen); given.went = []; const p = held(h(At, { slug, page: 'gift' })); p.stands(); return [words(p.draw()).trim(), given.went[0]?.[0]] }
    expect(at('mars', [houston, denver], null)).toEqual(['nobody true', '/e/mars'])
    expect(at('mars', [houston], houston)).toEqual(['nobody false', '/e/mars-houston/gift'])
    expect(at('mars-houston', [houston, denver], houston)).toEqual(['mars-houston true', undefined])
    // a day that stands in the address comes along
    Object.assign(location, { search: '?date=2027-03-12' })
    expect(at('mars', [houston], houston)[1]).toBe('/e/mars-houston/gift?date=2027-03-12')
    Object.assign(location, { search: '' })
  })
  it('says in plain words why nothing can be bought there, and leads on', () => {
    const says = (city: RunDetail, several: boolean, locale: Locale = 'en') => { const html = draw(h(NotHere, { run: city, several }), locale); return [words(html), links(html)] as const }
    const ended = says(inCity('Denver', OVER), true), paused = says(inCity('Denver', STOPPED), true), coming = says(boston, true), alone = says(inCity('Denver', STOPPED), false)
    expect(ended[0]).toContain('This exhibition has ended in Denver.')
    expect(ended[1]).toEqual(['/e/mars'])
    expect(paused[0]).toContain('Tickets for Denver are not on sale right now.')
    expect(paused[1]).toEqual(['/e/mars-denver', '/e/mars'])
    expect(coming[0]).toContain('Tickets for Boston are not on sale yet.')
    expect(coming[0]).toContain('Opens')
    expect(coming[1]).toEqual(['/e/mars-boston', '/e/mars'])
    expect(alone[1]).toEqual(['/e/mars-denver'])
    expect(says(boston, true, 'es')[0]).toContain('Las entradas para Boston aún no están a la venta.')
  })
  it('is all that the gift voucher and the group visit show where the sale is stopped', () => {
    const stopped = inCity('Denver', STOPPED)
    for (const Page of [GiftBuy, Groups]) {
      given.data = showWith(run, [houston, stopped], stopped)
      const html = draw(h(Page, { slug: 'mars-denver' }))
      expect(html).not.toContain('<form')
      expect(words(html)).toContain('Tickets for Denver are not on sale right now.')
    }
  })
  it('keeps the city in sight while booking, with the way to another one where there is one', () => {
    const several = draw(h(Flow, { run: houston, several: true })), alone = draw(h(Flow, { run: houston }))
    expect(several).toMatch(/store-city-line.*Houston.*Houston Hall.*href="\/e\/mars"[^>]*>Another city</)
    expect(several).toMatch(/store-bar-city">Houston</)
    expect(alone).toContain('store-city-line')
    expect(alone).not.toContain('Another city')
  })
  it('looks again when the server no longer sells there', () => {
    expect(['not_on_sale', 'past', 'not_found', 'sold_out', 'slow_down'].map(code => saleStopped({ code }))).toEqual([true, true, true, false, false])
    expect(saleStopped(null)).toBe(false)
  })
})

describe('a place on an order, in an email and in a calendar', () => {
  it('has its city beside the street, once', () => {
    expect(wholeAddress({ address: 'Pier 5, Waterfront', city: 'Seattle' })).toBe('Pier 5, Waterfront, Seattle')
    expect(wholeAddress({ address: 'South Loop, Chicago', city: 'Chicago' })).toBe('South Loop, Chicago')
    expect(wholeAddress({ address: '', city: 'Paris' })).toBe('Paris')
  })
})

describe('gift vouchers', () => {
  it('are listed once for a show and currency, with the cities they are sold in', () => {
    const gift = (r: RunDetail): RunCard => ({ ...r, gift: true })
    given.data = showsOf([houston, denver, paris, boston].map(gift))
    const html = draw(h(Gift)), cards = html.split('class="store-giftcard"').slice(1).map(words)
    expect(links(html)).toEqual(['/e/mars-houston/gift', '/e/mars-paris/gift'])
    expect(cards[0]).toContain('Houston · Denver')
    expect(cards[0]).toContain('USD')
    expect(cards[1]).toContain('EUR')
  })
})
