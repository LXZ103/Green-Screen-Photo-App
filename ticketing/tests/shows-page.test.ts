// "all shows" drawn from invented numbers: what stands on the page, in the table, in the chart and on a phone. How the numbers come about is checked in shows-report.test.ts.
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextDays, ShowCity, ShowLine, ShowsReport } from '../shared/all-shows'

const given = vi.hoisted(() => {
  // the router listens to the back button as soon as it is loaded
  Object.assign(globalThis, { window: { addEventListener() {} }, location: { pathname: '/', search: '' } })
  return { query: '', report: undefined as unknown, asked: [] as string[], latest: false, error: null as unknown }
})
vi.mock('../web/lib/router', async original => ({ ...(await original<object>()), useQuery: () => new URLSearchParams(given.query) }))
vi.mock('../web/lib/api', async original => ({ ...(await original<object>()), api: { get: (path: string) => { given.asked.push(path); return given.report } } }))
vi.mock('../web/lib/hooks', async original => ({
  ...(await original<object>()), useLoad: (load: () => unknown) => { const data = load(); return { data, error: given.error, loading: data === undefined, reload() {}, set() {} } },
}))
vi.mock('../web/admin/marketing/latest', () => ({ useFeverLatest: (when: boolean) => { given.latest = when; return { busy: false, words: '', again() {} } } }))
import Shows from '../web/admin/ops/shows'
import { ApiFailure } from '../web/lib/api'

type Numbers = Partial<ShowCity> & { cash?: number; theirs?: number; back?: number }
let runs = 0
const city = (name: string, o: Numbers = {}): ShowCity => {
  const { cash = 0, theirs = 0, back = 0, ...rest } = o, currency = o.currency ?? 'USD', ours = o.ours ?? 0, fever = o.fever ?? 0
  return {
    run_id: `run_${++runs}`, city: name, venue: `${name} Hall`, currency, is_example: false, state: 'now', can_buy: true, starts_on: '2026-11-01', ends_on: '2027-05-15', ours, fever, before: 0,
    money: ours || fever || cash || back ? [{ currency, ours: cash, fever: theirs, taken: cash + theirs + back, back, tickets: ours + fever }] : [], next: null, ...rest,
  }
}
const show = (name: string, ...cities: ShowCity[]): ShowLine => ({ id: `exh_${name.toLowerCase().replace(/\W+/g, '_')}`, name, short: name, cities })
const next = (ours: number, fever: number, places: number | null, open: NextDays['open'] = null): NextDays => ({ ours, fever, places, open })
const report = (shows: ShowLine[], o: Partial<ShowsReport> = {}): ShowsReport => ({
  range: { from: '2026-12-01', to: '2026-12-30' }, today: { first: '2026-12-30', last: '2026-12-30' }, sellers: 'all', which: 'real', both: false, practice: false, shows, fever: null, without_amount: 0, ...o,
})
const plain = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/[\s\u00a0]+/g, ' ').trim()
const draw = (of: ShowsReport, query = ''): string => { given.query = query; given.report = of; return renderToStaticMarkup(h(Shows, {} as never)) }
/** the rows of the table, heads first, each cell in words */
const table = (html: string): string[][] => [...(/<table[\s\S]*<\/table>/.exec(html)?.[0] ?? '').matchAll(/<tr[\s\S]*?<\/tr>/g)].map(r => [...r[0].matchAll(/<(?:td|th)[^>]*>([\s\S]*?)<\/(?:td|th)>/g)].map(c => plain(c[1])))
const bars = (html: string): string[] => [...html.matchAll(/class="admin-shows-bar"[^>]*aria-label="([^"]*)"/g)].map(m => plain(m[1]))
/** how long the parts of each bar are, of the whole way */
const lengths = (html: string): number[][] => (html.split('class="admin-shows-bars"')[1]?.split('</ul>')[0] ?? '').split('class="admin-shows-bar"').slice(1).map(b => [...b.matchAll(/--part:([\d.e-]+)/g)].map(m => Math.round(Number(m[1]) * 1000) / 1000))

beforeEach(() => { given.asked = []; given.error = null; runs = 0 })
afterEach(() => { delete (globalThis as { matchMedia?: unknown }).matchMedia })

describe('the table', () => {
  const three = () => show('Titanic', city('Chicago', { ours: 30, fever: 70, before: 50, cash: 90_000, theirs: 210_000, back: 3_000, next: next(40, 60, 200) }), city('Madrid', { ours: 10, currency: 'EUR', cash: 24_050, before: 10, next: next(5, 0, 100) }), city('Lima', { state: 'coming', can_buy: false, currency: 'PEN', before: null, starts_on: '2027-05-01' }))
  const one = () => show('Banksy', city('London', { ours: 200, currency: 'GBP', cash: 400_000, before: 3, next: next(12, 0, null) }))

  it('a show with one city is one row, one with three has them below it, and the total adds up each currency by itself', () => {
    const html = draw(report([three(), one()])), rows = table(html)
    expect(rows[0].map(w => w.replace(/ [↑↓]$/, ''))).toEqual(['show', 'status', 'tickets', 'change', 'after refunds', 'per ticket', 'booked, next 14 days'])
    expect(rows.slice(1).map(r => r[0])).toEqual(['Banksy London', 'Titanic', 'Chicago Chicago Hall', 'Madrid Madrid Hall', 'Lima Lima Hall', 'all together'])
    const [banksy, titanic, chicago, madrid, lima, all] = rows.slice(1)
    expect(banksy.slice(1)).toEqual(['on now until 15 May', '200', '+197 was 3', '£4,000', '£20', '12 booked'])
    expect(titanic.slice(1)).toEqual(['on now in 2 of 3 cities', '110 70 at fever', '+50 +83%', '$3,000 €240.50', '$30 €24.05', '35% 105 of 300'])
    expect(chicago.slice(1)).toEqual(['on now until 15 May', '100 70 at fever', '+50 +100%', '$3,000', '$30', '50% 100 of 200'])
    expect(madrid.slice(1)).toEqual(['on now until 15 May', '10', '0 the same', '€240.50', '€24.05', '5% 5 of 100'])
    expect(lima.slice(1)).toEqual(['coming soon', '–', '–', '–', '–', '–'])
    expect(all.slice(1)).toEqual(['310 70 at fever', '+247 +392%', '£4,000 $3,000 €240.50', '£20 $30 €24.05', '38% 117 of 312'])
    // one city: the way to its run. Several: to the show, and from each city to its run
    expect([...html.matchAll(/href="(\/admin\/(?:runs|exhibitions)\/[^"]+)"/g)].map(m => m[1])).toEqual(['/admin/runs/run_4', '/admin/exhibitions/exh_titanic', '/admin/runs/run_1', '/admin/runs/run_2', '/admin/runs/run_3'])
  })
  it('sorted by money, each currency has its heading, and a city that sold nothing stands last', () => {
    const html = draw(report([one(), three(), show('Mars', city('Houston', { ours: 1, cash: 900_000 }))]), 'sort=money')
    expect(table(html).slice(1, -1).map(r => r[0])).toEqual(['GBP', 'Banksy London', 'USD', 'Mars Houston', 'Titanic', 'Chicago Chicago Hall', 'Madrid Madrid Hall', 'Lima Lima Hall'])
    expect(html.match(/aria-sort="(\w+)"/g)).toEqual(['aria-sort="descending"'])
    expect(/<th[^>]*aria-sort="descending"[^>]*>(.*?)<\/th>/.exec(html)![1]).toContain('after refunds')
    // the other way round, and by name, which begins with a
    expect(table(draw(report([one(), three()]), 'sort=tickets&up=1')).slice(1).map(r => r[0]).filter(n => /^(Banksy|Titanic)/.test(n))).toEqual(['Titanic', 'Banksy London'])
    expect(draw(report([one(), three()]), 'sort=show')).toContain('aria-sort="ascending"')
    expect(table(draw(report([three(), one()]), 'sort=nonsense'))[1][0]).toBe('Banksy London')
  })
  it('a name of sixty letters stands there in full, and money of a second currency is never taken for the first', () => {
    const name = 'Steam, Brass and Wonder: The Great Machines of a Lost Century'
    const html = draw(report([show(name, city('Mexico City', { ours: 2, currency: 'MXN', cash: 50_000 }), city('Denver', { ours: 2, cash: 5_000 }))]))
    expect(table(html)[1][0]).toBe(name)
    expect(table(html)[1][4]).toBe('MX$500 $50')
  })
  it('what there was before: a handful in numbers, more in per cent, nothing without a wrong sum', () => {
    const change = (o: Numbers) => table(draw(report([show('A', city('X', o))])))[1][3]
    expect([change({ ours: 12, before: 31 }), change({ ours: 1, before: 19 }), change({ ours: 5, before: 0 }), change({ ours: 0, before: 40 })]).toEqual(['−19 −61%', '−18 was 19', '+5 none before', '−40 −100%'])
    expect([change({ ours: 0, before: 0 }), change({ ours: 9, before: null }), change({ ours: 1001, before: 1000 }), change({ ours: 3926, before: 32 })]).toEqual(['–', '–', '+1 under 1%', '+3,894 was 32'])
  })
  it('more paid back than taken: said as it is, and no price of a ticket made of it', () => {
    expect(table(draw(report([show('A', city('X', { ours: 1, cash: -9_900, back: 12_900 }))])))[1].slice(4, 6)).toEqual(['-$99', '–'])
  })
  it('open tickets stand by themselves, and only a full house is a hundred per cent', () => {
    const last = (d: NextDays) => table(draw(report([show('A', city('X', { ours: 1, next: d }))])))[1][6]
    expect(last(next(30, 0, 2100, { ours: 4, fever: 1, places: 50 }))).toBe('1% 30 of 2,100 5 open tickets')
    expect(last(next(0, 0, 0, { ours: 322, fever: 0, places: 20_000 }))).toBe('322 of 20,000 open tickets')
    expect([last(next(999, 0, 1000)), last(next(1000, 0, 1000)), last(next(1, 0, 1000)), last(next(0, 0, 1000))].map(w => w.split(' ')[0])).toEqual(['99%', '100%', 'under', '0%'])
  })
  it('on a phone every show is a card with the same numbers, and says nothing where there is nothing', () => {
    Object.assign(globalThis, { matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }) })
    const html = draw(report([three(), one()])), cards = html.split('<article').slice(1).map(c => plain(`<article${c}`))
    expect(html).not.toContain('<table')
    expect(cards[0]).toBe('Banksy London on now until 15 May tickets 200 change +197 was 3 after refunds £4,000 per ticket £20 booked, next 14 days 12 booked')
    expect(cards[1]).toContain('Titanic on now in 2 of 3 cities tickets 110 70 at fever change +50 +83% after refunds $3,000 €240.50')
    expect(cards[1]).toMatch(/Lima Lima Hall coming soon tickets –$/)
    // the last one stands among cards too: outside, its small words stick to the numbers
    expect(html).toMatch(/<div class="admin-shows-cards"><article class="[^"]*"><h2>all together/)
    expect(cards[2]).toContain('all together tickets 310 70 at fever')
    expect(plain(html)).toContain('sort by')
    expect(plain(html)).toContain('highest first')
  })
})

describe('the chart', () => {
  it('one bar a show, the longest first, with both sellers in words, and a show a hundred times bigger leaves the others a bar', () => {
    const html = draw(report([show('Small', city('A', { ours: 9, before: 4 })), show('Big', city('B', { ours: 300, fever: 700, before: null })), show('None', city('C'))]))
    expect(bars(html)).toEqual(['Big: 1,000. 300 our own sales, 700 fever', 'Small: 9. 4 on as many days before'])
    expect(lengths(html)).toEqual([[.3, .7], [.009]])
    expect(plain(html)).toContain('our own sales fever Big')
    expect(plain(html)).toContain('None sold nothing on these days.')
  })
  it('no legend where fever sold nothing', () => {
    expect(draw(report([show('A', city('X', { ours: 9 }))]))).not.toContain('admin-shows-legend')
  })
  it('money in one currency at a time, the busiest first', () => {
    const shows = [show('A', city('X', { ours: 9, cash: 9_000 }), city('Y', { ours: 1, cash: 500, currency: 'EUR' })), show('B', city('Z', { ours: 1, cash: -100, back: 700 }))]
    expect(bars(draw(report(shows), 'chart=money'))).toEqual(['A: $90', 'B: -$1. $7 was paid back'])
    expect(lengths(draw(report(shows), 'chart=money'))).toEqual([[1], []])
    expect(bars(draw(report(shows), 'chart=money&cur=EUR'))).toEqual(['A: €5'])
    expect(bars(draw(report(shows), 'chart=money&cur=JPY'))).toHaveLength(2)
  })
  it('how full: against all places, and who has none is named', () => {
    const html = draw(report([show('A', city('X', { next: next(10, 30, 100) })), show('B', city('Y', { next: next(60, 0, 100) })), show('C', city('Z')), show('D', city('Q', { next: next(5, 0, null) }))]), 'chart=full')
    expect(bars(html)).toEqual(['B: 60%. 60 of 100 places', 'A: 40%. 10 our own sales, 30 fever. 40 of 100 places'])
    expect(lengths(html)).toEqual([[.6], [.1, .3]])
    expect(plain(html)).toContain('no places to fill on these days: C and D.')
  })
  it('more than twelve shows: the first twelve, and a way to see all', () => {
    const html = draw(report(Array.from({ length: 15 }, (_, i) => show(`Show ${i}`, city('X', { ours: i + 1 })))))
    expect(bars(html)).toHaveLength(12)
    expect(plain(html)).toContain('show all 15')
    expect(plain(draw(report([show('A', city('X', { ours: 1 })), ...Array.from({ length: 6 }, (_, i) => show(`Quiet ${i}`, city('Y')))])))).toContain('6 shows sold nothing on these days.')
  })
})

describe('around them', () => {
  const nothing = [show('A', city('X')), show('B', city('Y', { state: 'soon', starts_on: '2027-02-06' }))]
  it('no sales at all: the page stands, and no number is made of nothing', () => {
    for (const query of ['', 'chart=money', 'chart=full', 'sort=each', 'sort=change&up=1']) {
      const html = draw(report(nothing), query)
      expect(html, query).not.toMatch(/NaN|Infinity|undefined|null/)
      expect(plain(html)).toContain('on sale, opens 6 Feb')
    }
    for (const chart of ['tickets', 'money']) expect(plain(draw(report(nothing), `chart=${chart}`))).toContain('no sales on these days.')
    expect(plain(draw(report([])))).toContain('there are no shows yet. add an exhibition and a venue first, then a run brings them together.')
  })
  it('what is not on sale and not announced is counted below, and stands there when asked for', () => {
    const shows = [show('A', city('X', { ours: 5 }), city('Y', { state: 'paused', can_buy: false, ours: 3 })), show('B', city('Z', { state: 'ended', can_buy: false, ours: 40 })), show('C', city('W', { state: 'draft', can_buy: false }))]
    const few = draw(report(shows))
    expect(table(few).slice(1).map(r => [r[0], r[2]])).toEqual([['A X', '5']])
    expect(plain(few)).toContain('3 more cities are not on sale, not announced or over, with 43 tickets sold on these days. show everything')
    const all = draw(report(shows), 'list=all')
    expect(table(all).slice(1).map(r => r.slice(0, 3))).toEqual([['B Z', 'ended', '40'], ['A', 'on now in 1 of 2 cities', '8'], ['X X Hall', 'on now until 15 May', '5'], ['Y Y Hall', 'sales paused', '3'], ['C W', 'draft', '–'], ['all together', '48', expect.any(String)]])
    expect(plain(all)).not.toContain('show everything')
    expect(plain(draw(report(shows.slice(1))))).toContain('nothing is on sale or coming.')
  })
  it('asks the server for the days, the seller and the kind of sales, and gives the file the same', () => {
    const html = draw(report(nothing, { which: 'practice', both: true, practice: true }), 'from=2026-12-01&to=2026-12-07&seller=ours&list=all&sort=money')
    expect(given.asked).toEqual(['/api/admin/ops/shows?from=2026-12-01&to=2026-12-07&seller=ours'])
    expect(html).toContain('href="/api/admin/ops/shows.csv?from=2026-12-01&amp;to=2026-12-07&amp;seller=ours&amp;which=practice&amp;list=all"')
    expect(plain(html)).toContain('real sales practice and examples')
    expect(plain(draw(report(nothing)))).not.toContain('practice and examples')
  })
  it('the connection is lost: the last numbers stay with their own days above them, and there is a way to try again', () => {
    given.error = new ApiFailure(0, 'offline', 'no connection')
    const html = draw(report(nothing), 'from=2026-12-24&to=2026-12-30'), words = plain(html)
    expect(words).toContain('1 Dec 2026 to 30 Dec 2026')
    expect(html).toContain('value="2026-12-24"')
    expect(words).toContain('no connection try again')
    expect(html).toContain('opacity:0.6')
    // days that make no sense do not become better by asking again
    given.error = new ApiFailure(400, 'too_long', 'choose a year or less')
    expect(plain(draw(report(nothing)))).not.toContain('try again')
  })
  it('says when these are practice sales, and what fever has not told us', () => {
    const sold = [show('A', city('X', { ours: 2, fever: 5, cash: 100, theirs: 100 }))], fever = { newest: null, newest_day: null, got: '2020-01-01T12:00:00.000Z', waiting: 3, feed: true }
    const html = plain(draw(report(sold, { which: 'practice', practice: true, fever, without_amount: 2 })))
    expect(html).toContain('these are practice sales and examples, not real ones.')
    expect(html).toContain('3 fever orders are in no show yet')
    expect(html).toContain('2 fever orders came without an amount')
    // whoever compares with a list of their own should know who is counted where
    expect(html).toContain('fever’s invitations are not counted.')
    expect(html).toContain('13 days after it, from partner sellers too, and the places')
    expect(given.latest).toBe(true)
    const own = plain(draw(report(sold, { fever, sellers: 'ours' }), 'seller=ours'))
    expect(own).not.toContain('fever orders')
    expect(own).not.toContain('invitations')
    expect(given.latest).toBe(false)
    expect(plain(draw(report(nothing, { sellers: 'fever' }), 'seller=fever'))).toContain('there are no fever sales here yet.')
    // who sold it is said only where there are two
    expect(table(draw(report([show('A', city('X', { fever: 5 }))], { fever, sellers: 'fever' }), 'seller=fever'))[1][2]).toBe('5')
  })
})
