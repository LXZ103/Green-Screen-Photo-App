// All shows side by side: the same numbers as the other reports, no currency mixed with another, and places by the shop's own rules.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { change, cityWords, currenciesIn, each, full, rowsOf, showWords, sortRows, stays, sumOf, tickets, type ShowCity, type ShowLine, type ShowsReport, type Sort } from '../shared/all-shows'
import type { TodayView } from '../shared/api-admin'
import type { SourcesReport } from '../shared/api-marketing'
import type { SalesReport } from '../shared/api-ops'
import { sql } from '../server/db/index'
import { seedOne } from '../server/db/seed/index'
import { capacityDay, todayView } from '../server/domain/admin'
import { runById, slotTimesOn } from '../server/domain/catalog'
import { setPlaces } from '../server/domain/places'
import { salesReport, type Scope } from '../server/domain/reports'
import { showsReport } from '../server/domain/shows-report'
import { newId } from '../server/lib/ids'
import { FIXTURE, makeWorld, type World } from './helpers'
import { anotherCity } from './shows.test'

const SHOWS = '/api/admin/ops/shows'
let w: World
const ask = async <T>(path: string): Promise<T> => {
  const r = await w.api('GET', path)
  if (r.status !== 200) throw new Error(`${path}: ${JSON.stringify(r.data)}`)
  return r.data
}
const report = (query = '') => ask<ShowsReport>(`${SHOWS}?${query}`)
const cityOf = (r: ShowsReport, run: string): ShowCity => r.shows.flatMap(s => s.cities).find(c => c.run_id === run)!
/** the same rolls every time, so that a test that fails can be looked at */
const dice = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }

interface Sold { run: string; at: string; currency?: string; total?: number; tickets?: number; by?: 'stripe' | 'comp' | 'voucher'; kind?: 'tickets' | 'photos' | 'voucher'; real?: boolean; back?: { at: string; amount: number }[] }
/** orders as the shop leaves them when they are paid, written at once */
async function sell(list: Sold[]): Promise<void> {
  const all = list.map(o => ({ currency: 'USD', total: 2000, tickets: 1, by: 'stripe', kind: 'tickets', real: true, back: [], ...o, id: newId('ord') })), org = w.orgId
  await w.db.run(sql`insert into orders (id, org_id, run_id, number, token, kind, status, channel, currency, subtotal, total, pricing, paid, practice, created_at, paid_at) values
    ${sql.rows(all.map(o => [o.id, org, o.run, o.id, o.id, o.kind, 'paid', 'online', o.currency, o.total, o.total, '{}', o.total, !o.real, o.at, o.at]))}`)
  const items = all.filter(o => o.tickets || o.kind === 'voucher')
  if (items.length) await w.db.run(sql`insert into order_items (id, order_id, kind, name, qty, unit_price, total) values
    ${sql.rows(items.map(o => [newId('itm'), o.id, o.kind === 'voucher' ? 'voucher' : 'ticket', '{}', o.tickets || 1, 0, o.total]))}`)
  await w.db.run(sql`insert into payments (id, org_id, order_id, kind, provider, amount, currency, created_at) values
    ${sql.rows(all.flatMap(o => [[newId('pay'), org, o.id, 'charge', o.by, o.total, o.currency, o.at], ...o.back.map(b => [newId('pay'), org, o.id, 'refund', o.by, b.amount, o.currency, b.at])]))}`)
}
/** an event at fever that is one of our exhibitions, and bookings of it as settleFever leaves them */
async function event(run: string | null, o: { ignored?: boolean } = {}): Promise<string> {
  const id = newId('fvs')
  await w.db.run(sql`insert into fever_shows (id, org_id, ref, name, run_id, ignored) values (${id}, ${w.orgId}, ${id}, 'an event', ${run}, ${o.ignored ?? false})`)
  return id
}
interface Booked { show: string; at?: string; currency?: string; taken?: number; tickets?: number; back?: { day: string; amount: number }[]; no_amount?: boolean; example?: boolean; visits?: { date: string | null; time: string | null; qty: number }[] }
async function fever(list: Booked[]): Promise<void> {
  const all = list.map(o => ({ at: '2027-03-09T12:00:00Z', currency: 'USD', taken: 4000, tickets: 2, back: [], no_amount: false, example: false, visits: [], ...o, id: newId('fvo') }))
  await w.db.run(sql`insert into fever_orders (id, org_id, show_id, via, ref, sold_at, currency, taken, tickets, lines, fee, back, no_amount, is_example) values
    ${sql.rows(all.map(o => [o.id, w.orgId, o.show, 'feed', o.id, o.at, o.currency, o.taken, o.tickets, o.tickets, 0, JSON.stringify(o.back), o.no_amount, o.example]))}`)
  const visits = all.flatMap(o => o.visits.map((v, i) => [o.id, String(i), w.orgId, 'ticket', v.qty, v.date, v.time, 'valid']))
  if (visits.length) await w.db.run(sql`insert into fever_tickets (order_id, ref, org_id, name, qty, visit_date, visit_time, state) values ${sql.rows(visits)}`)
}

type Sums = Record<string, { tickets: number; taken: number; back: number; stays: number }>
const nothing = () => ({ tickets: 0, taken: 0, back: 0, stays: 0 })
const quiet = (s: Sums): Sums => Object.fromEntries(Object.entries(s).filter(([, x]) => x.tickets || x.taken || x.back).sort(([a], [b]) => a.localeCompare(b)))
/** every city added up by currency. Tickets without a price are in no currency, so the caller says which one they were sold in */
function ofShows(cities: ShowCity[], untold: Record<string, number> = {}): Sums {
  const out: Sums = {}
  for (const m of cities.flatMap(c => c.money)) {
    const x = (out[m.currency] ??= nothing())
    x.tickets += m.tickets; x.taken += m.taken; x.back += m.back; x.stays += stays(m)
    expect(m.taken - m.back).toBe(stays(m))
  }
  for (const [currency, n] of Object.entries(untold)) (out[currency] ??= nothing()).tickets += n
  return quiet(out)
}
const ofSources = (r: SourcesReport): Sums => quiet(Object.fromEntries(r.groups.map(g => [g.currency, { tickets: g.total.tickets, taken: g.total.taken, back: g.total.back, stays: g.total.stays }])))
const ofSales = (r: SalesReport): Sums => quiet(Object.fromEntries(r.groups.map(({ currency, total: t }) => [currency, { tickets: t.tickets, taken: t.net + t.refunds, back: t.refunds, stays: t.net }])))
const added = (a: Sums, b: Sums): Sums => {
  const out: Sums = {}
  for (const s of [a, b]) for (const [c, x] of Object.entries(s)) { const y = (out[c] ??= nothing()); for (const k of ['tickets', 'taken', 'back', 'stays'] as const) y[k] += x[k] }
  return quiet(out)
}

describe('the same numbers as the other reports', () => {
  // five venues on two different days: at 17:00 in London it is already tomorrow in Tokyo
  const NOW = '2027-03-10T17:00:00Z', DAYS = 'from=2027-03-01&to=2027-03-11'
  const ZONES: Record<string, { currency: string; timezone: string }> = {}
  const UNTOLD: Record<string, number> = {}   // fever's tickets of a real sale without an amount, in the days asked for
  beforeAll(async () => {
    w = await makeWorld(); await w.signIn(); w.setNow(NOW)
    ZONES[w.runId] = { currency: 'USD', timezone: 'UTC' }
    for (const [city, currency, timezone] of [['madrid', 'EUR', 'Europe/Madrid'], ['tokyo', 'JPY', 'Asia/Tokyo'], ['los-angeles', 'USD', 'America/Los_Angeles']]) {
      await anotherCity(w, city, {}, { currency, timezone }); ZONES[`run_${city}`] = { currency, timezone }
    }
    const other = await seedOne(w.db, w.orgId, { ...FIXTURE, slug: 'other-show', name: 'Other Show', venue: { ...FIXTURE.venue, city: 'Bogota', currency: 'COP', timezone: 'America/Bogota' } }, 1, new Date(NOW))
    ZONES[other] = { currency: 'COP', timezone: 'America/Bogota' }

    const roll = dice(7), pick = <T>(list: T[]): T => list[Math.floor(roll() * list.length)], runs = Object.keys(ZONES)
    // any second from 1 February to now, so that many fall into the hours in which two venues have different days
    const first = Date.parse('2027-02-01T00:00:00Z'), last = Date.parse(NOW), moment = (from = first) => new Date(from + Math.floor(roll() * (last - from))).toISOString()
    const ours: Sold[] = Array.from({ length: 420 }, () => {
      const run = pick(runs), at = moment(), total = 1 + Math.floor(roll() * 90_000), kind = pick<Sold['kind']>(['tickets', 'tickets', 'tickets', 'tickets', 'tickets', 'photos', 'voucher'])
      const first = Math.floor(roll() * total), parts = roll() < .25 ? [first, ...(roll() < .3 ? [total - first] : [])].filter(Boolean) : []
      return {
        run, at, total, kind, tickets: kind === 'tickets' ? 1 + Math.floor(roll() * 6) : 0, currency: roll() < .03 ? 'GBP' : ZONES[run].currency, real: roll() < .7,
        by: roll() < .12 ? 'comp' : roll() < .1 ? 'voucher' : 'stripe', back: parts.map(amount => ({ at: moment(Date.parse(at)), amount })),
      }
    })
    await sell(ours)
    const events = await Promise.all([...runs, runs[0]].map(run => event(run))), nobodys = await event(null), ignored = await event(runs[1], { ignored: true })
    await fever([
      ...Array.from({ length: 260 }, () => {
        const i = Math.floor(roll() * events.length), currency = ZONES[runs[i] ?? runs[0]].currency, at = moment(), taken = Math.floor(roll() * 60_000), foreign = roll() < .06, example = roll() < .3
        const o = { show: events[i], at, currency: foreign ? 'CHF' : currency, taken: foreign ? 0 : taken, no_amount: foreign, tickets: 1 + Math.floor(roll() * 5), example, back: !foreign && taken && roll() < .2 ? [{ day: moment(Date.parse(at)).slice(0, 10), amount: 1 + Math.floor(roll() * taken) }] : [] }
        const zone = ZONES[runs[i] ?? runs[0]].timezone, day = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date(at))
        if (foreign && !example && day >= '2027-03-01' && day <= '2027-03-11') UNTOLD.CHF = (UNTOLD.CHF ?? 0) + o.tickets
        return o
      }),
      { show: nobodys, tickets: 90 }, { show: ignored, tickets: 90 },
    ])
  }, 60_000)
  afterAll(async () => { await w.db.close() })

  it('as "where sales came from", to the cent: every city, every seller, real and practised', async () => {
    for (const which of ['real', 'practice']) {
      for (const seller of ['all', 'ours', 'fever']) {
        const r = await report(`${DAYS}&which=${which}&seller=${seller}`), cities = r.shows.flatMap(s => s.cities)
        expect(r).toMatchObject({ which, both: true, sellers: seller, range: { from: '2027-03-01', to: '2027-03-11' }, today: { first: '2027-03-10', last: '2027-03-11' } })
        const all = ofSources(await ask<SourcesReport>(`/api/admin/marketing/sources?${DAYS}&which=${which}&seller=${seller}`))
        if (which === 'real') expect(ofShows(cities, seller === 'ours' ? {} : UNTOLD), `${which} ${seller}`).toEqual(all)
        expect(cities.reduce((n, c) => n + tickets(c), 0)).toBe(Object.values(all).reduce((n, x) => n + x.tickets, 0))
        for (const c of cities) {
          const one = ofSources(await ask<SourcesReport>(`/api/admin/marketing/sources?${DAYS}&which=${which}&seller=${seller}&run=${c.run_id}`))
          expect(tickets(c), c.city).toBe(Object.values(one).reduce((n, x) => n + x.tickets, 0))
          expect(Object.fromEntries(c.money.filter(m => m.taken || m.back).map(m => [m.currency, [m.taken, m.back, stays(m)]])), c.city).toEqual(Object.fromEntries(Object.entries(one).filter(([, x]) => x.taken || x.back).map(([k, x]) => [k, [x.taken, x.back, x.stays]])))
        }
      }
    }
  }, 60_000)

  it('the change is against as many days before as the venue has had, by the same count', async () => {
    const r = await report(`${DAYS}&which=real`)
    for (const c of r.shows.flatMap(s => s.cities)) {
      const from = c.run_id === 'run_tokyo' ? '2027-02-18' : '2027-02-19'   // the last day has only begun in Tokyo: eleven days there, ten elsewhere
      const old = ofSources(await ask<SourcesReport>(`/api/admin/marketing/sources?from=${from}&to=2027-02-28&which=real&run=${c.run_id}`))
      expect(c.before, c.city).toBe(Object.values(old).reduce((n, x) => n + x.tickets, 0))
      expect(change(c)).toBe(tickets(c) - c.before!)
    }
  }, 60_000)

  it('as "sales by day": real and practised together in practice mode, and only the real ones without it', async () => {
    const own = async (which: string) => ofShows((await report(`${DAYS}&which=${which}&seller=ours`)).shows.flatMap(s => s.cities))
    expect(added(await own('real'), await own('practice'))).toEqual(ofSales(await ask<SalesReport>(`/api/admin/ops/reports/sales?${DAYS}`)))
    const s: Scope = { orgId: w.orgId, run: null, from: '2027-03-01', to: '2027-03-11', now: new Date(NOW), practice: false }
    const r = await showsReport(w.db, s, 'ours', undefined, { fever: null })
    expect(r).toMatchObject({ which: 'real', both: false, practice: false })
    expect(ofShows(r.shows.flatMap(x => x.cities))).toEqual(ofSales(await salesReport(w.db, s)))
    // asked for one run, "sales by day" shows its own currency only
    for (const c of r.shows.flatMap(x => x.cities)) expect(ofShows([{ ...c, money: c.money.filter(m => m.currency === c.currency) }]), c.city).toEqual(ofSales(await salesReport(w.db, { ...s, run: await runById(w.db, w.orgId, c.run_id) })))
  }, 60_000)

  it('as "today", for the one day it is at each venue', async () => {
    const now = new Date(NOW), today: TodayView = await todayView(w.db, w.orgId, now, false)
    let some = 0, vouchers = 0
    for (const run of today.runs) {
      // "today" is the money that came in: a gift voucher is in it when it is bought. In the reports, and here, it counts when it is spent
      const day = run.id === 'run_tokyo' ? '2027-03-11' : '2027-03-10'
      const r = await showsReport(w.db, { orgId: w.orgId, run: null, from: day, to: day, now, practice: false }, 'ours', undefined, { fever: null }), c = cityOf(r, run.id)
      expect(c.money.filter(m => m.currency !== c.currency), run.city).toEqual([])
      const { n: bought } = (await w.db.one<{ n: number }>(sql`select coalesce(sum(p.amount * case p.kind when 'charge' then 1 else -1 end * case o.kind when 'voucher' then 1 else -1 end), 0)::float8 as n
        from payments p join orders o on o.id = p.order_id where o.run_id = ${run.id} and not o.practice and p.provider <> 'comp' and (o.kind = 'voucher') <> (p.provider = 'voucher')
          and to_char(p.created_at at time zone ${run.timezone}, 'YYYY-MM-DD') = ${day}`))!
      expect(c.money.reduce((n, m) => n + stays(m), 0) + bought, run.city).toBe(run.taken)
      some += Math.abs(run.taken); vouchers += Math.abs(bought)
    }
    expect(Math.min(some, vouchers)).toBeGreaterThan(0)
  }, 60_000)

  it('the file has the same sums, and its columns can be added up', async () => {
    const r = await w.api('GET', `${SHOWS}.csv?${DAYS}&which=real&list=all`), text = new TextDecoder().decode(r.data)
    expect(r.headers.get('content-disposition')).toContain('all-shows-2027-03-01-2027-03-11.csv')
    const [head, ...rows] = text.replace(/^\uFEFF/, '').trim().split('\r\n').map(l => l.split(',')), at = (name: string) => { expect(head).toContain(name); return head.indexOf(name) }
    const sum = (name: string, of = rows) => of.reduce((n, x) => n + Math.round(Number(x[at(name)]) * 100), 0) / 100
    const all = (await report(`${DAYS}&which=real`)).shows.flatMap(s => s.cities), money = ofShows(all)
    expect(sum('tickets')).toBe(all.reduce((n, c) => n + tickets(c), 0))
    expect(sum('sold by us') + sum('sold by fever')).toBe(sum('tickets'))
    expect(sum('tickets on as many days before')).toBe(all.reduce((n, c) => n + c.before!, 0))
    for (const currency of ['USD', 'EUR', 'JPY', 'COP', 'GBP']) {
      const mine = rows.filter(x => x[at('currency')] === currency), unit = currency === 'JPY' ? 1 : 100
      expect(Math.round(sum('taken', mine) * unit), currency).toBe(money[currency].taken)
      expect(Math.round(sum('after refunds', mine) * unit), currency).toBe(money[currency].stays)
    }
    expect((await w.api('GET', `${SHOWS}.csv?${DAYS}&which=practice&seller=fever`)).headers.get('content-disposition')).toContain('all-shows-practice-fever-2027-03-01-2027-03-11.csv')
  }, 60_000)
})

describe('a show and its cities', () => {
  beforeEach(async () => { w = await makeWorld(); await w.signIn(); return async () => { await w.db.close() } })
  const words = (r: ShowsReport) => r.shows[0].cities.map(c => [c.city, c.state, cityWords(c, r.today.last)])

  it('one city: the show is that city', async () => {
    await sell([{ run: w.runId, at: '2027-03-09T10:00:00Z', total: 3100, tickets: 2 }, { run: w.runId, at: '2027-03-09T10:00:00Z', total: 5000, tickets: 1, by: 'comp' }])
    const r = await report('which=real'), [row, ...none] = rowsOf(r.shows, false)
    expect(none).toEqual([])
    expect(row).toMatchObject({ name: 'Test Show', currency: 'USD', parts: [], numbers: { ours: 3, fever: 0, before: 0, money: [{ currency: 'USD', ours: 3100, fever: 0, taken: 3100, back: 0, tickets: 3 }] } })
    expect(showWords(row.cities, r.today.last)).toBe('on now until 9 Jun')
    expect(each(row.numbers.money[0])).toBe(1033)   // the free ticket is a ticket too
  })

  it('names what each city is, in words and in the order guests see them', async () => {
    await anotherCity(w, 'later', { starts_on: '2027-04-01', ends_on: '2028-02-01' })
    await anotherCity(w, 'coming', { status: 'draft', announced: true, starts_on: '2027-05-01', ends_on: '2027-08-01' })
    await anotherCity(w, 'secret', { status: 'draft', announced: false, starts_on: '2027-05-01', ends_on: '2027-08-01' })
    await anotherCity(w, 'paused', { status: 'paused' })
    await anotherCity(w, 'over', { starts_on: '2026-01-01', ends_on: '2026-08-01' })
    await anotherCity(w, 'stopped', { status: 'ended' })
    await anotherCity(w, 'empty', {})
    await w.db.run(sql`update ticket_types set online = false where run_id = 'run_empty'`)
    const r = await report()
    expect(words(r)).toEqual([
      ['Testville', 'now', 'on now until 9 Jun'], ['later', 'soon', 'on sale, opens 1 Apr'], ['empty', 'now', 'on now until 9 Jun, nothing to buy online'], ['paused', 'paused', 'sales paused'],
      ['coming', 'coming', 'coming soon'], ['secret', 'draft', 'draft'], ['over', 'ended', 'ended'], ['stopped', 'ended', 'ended'],
    ])
    // at first only what is on sale or coming, and the numbers of a show are those of the cities below it
    expect(rowsOf(r.shows, false)[0].cities.map(c => c.city)).toEqual(['Testville', 'later', 'empty', 'coming'])
    expect(rowsOf(r.shows, true)[0].cities).toHaveLength(8)
    expect(showWords(rowsOf(r.shows, false)[0].cities, r.today.last)).toBe('on now in 1 of 4 cities')
    const some = (list: string[]) => showWords(r.shows[0].cities.filter(c => list.includes(c.city)), r.today.last)
    expect(some(['later', 'coming'])).toBe('on sale in 1 of 2 cities')
    expect(some(['over', 'stopped'])).toBe('ended in both cities')
    expect(some(['over', 'stopped', 'secret'])).toBe('draft in 1 of 3 cities')
    // the file lists the same: four cities, or all eight
    const file = async (q: string) => new TextDecoder().decode((await w.api('GET', `${SHOWS}.csv?${q}`)).data).trim().split('\r\n').length - 1
    expect([await file(''), await file('list=all')]).toEqual([4, 8])
  })

  it('three cities and two currencies: every currency has its own sum', async () => {
    await anotherCity(w, 'madrid', {}, { currency: 'EUR', timezone: 'Europe/Madrid' })
    await anotherCity(w, 'houston', {}, { timezone: 'America/Chicago' })
    const at = '2027-03-09T10:00:00Z'
    await sell([{ run: w.runId, at, total: 1000 }, { run: 'run_houston', at, total: 500, tickets: 3 }, { run: 'run_madrid', at, total: 9000, tickets: 2, currency: 'EUR', back: [{ at, amount: 4000 }] }])
    const [row] = rowsOf((await report('which=real')).shows, false)
    expect(row.numbers).toMatchObject({ ours: 6, money: [{ currency: 'USD', taken: 1500, back: 0, tickets: 4 }, { currency: 'EUR', taken: 9000, back: 4000, ours: 5000, tickets: 2 }] })
    expect(row.currency).toBe('USD')   // the one it sold most tickets in, not the one with the bigger number
    expect(row.parts.map(p => p.name)).toEqual(['houston', 'madrid', 'Testville'])
  })

  it('nothing sold at all, and nothing before to compare with', async () => {
    const quietly = await report(), [row] = rowsOf(quietly.shows, false)
    expect(quietly.range).toEqual({ from: '2027-02-09', to: '2027-03-10' })   // thirty days, today among them
    expect(row.numbers).toMatchObject({ ours: 0, fever: 0, before: 0, money: [] })
    expect([change(row.numbers), each(row.numbers.money[0]), currenciesIn([row])]).toEqual([0, null, ['USD']])
    // days that have not begun anywhere cannot be compared with anything
    expect(rowsOf((await report('from=2027-03-11&to=2027-03-20')).shows, false)[0].numbers.before).toBe(null)
    await w.db.run(sql`update runs set status = 'ended'`)
    expect(rowsOf((await report()).shows, false)).toEqual([])
  })

  it('the last thirty days are those of the venues that have a show', async () => {
    w.setNow('2027-03-10T10:30:00Z')
    for (const [id, timezone] of [['ven_ahead', 'Pacific/Kiritimati'], ['ven_behind', 'Pacific/Pago_Pago']]) await w.db.run(sql`insert into venues select (jsonb_populate_record(null::venues, to_jsonb(v) || jsonb_build_object('id', ${id}::text, 'timezone', ${timezone}::text))).* from venues v limit 1`)
    expect(await report()).toMatchObject({ range: { from: '2027-02-09', to: '2027-03-10' }, today: { first: '2027-03-10', last: '2027-03-10' } })
    // with a show there they have: it is a day later at the one, and a day earlier at the other
    for (const id of ['ven_ahead', 'ven_behind']) { await anotherCity(w, id, {}); await w.db.run(sql`update runs set venue_id = ${id} where id = ${`run_${id}`}`) }
    expect(await report()).toMatchObject({ range: { from: '2027-02-08', to: '2027-03-11' }, today: { first: '2027-03-09', last: '2027-03-11' } })
    expect([(await report('to=2027-02-28')).range, (await report('from=2027-03-05')).range]).toEqual([{ from: '2027-01-30', to: '2027-02-28' }, { from: '2027-03-05', to: '2027-03-11' }])
  })

  it('a day is the venue’s own day, also when the clocks change', async () => {
    await anotherCity(w, 'chicago', {}, { timezone: 'America/Chicago' })
    w.setNow('2027-03-16T12:00:00Z')
    // on 14 March the clocks go forward there: half past eleven at night is 05:30 UTC before it, and 04:30 after it
    await sell([{ run: 'run_chicago', at: '2027-03-14T05:30:00Z', total: 100 }, { run: 'run_chicago', at: '2027-03-15T04:30:00Z', total: 10 }, { run: 'run_chicago', at: '2027-03-15T05:30:00Z', total: 1 }])
    await fever([{ show: await event('run_chicago'), at: '2027-03-15T04:59:00Z', taken: 1000, tickets: 1, back: [{ day: '2027-03-15', amount: 400 }] }])
    const on = async (from: string, to = from) => { const c = cityOf(await report(`from=${from}&to=${to}&which=real`), 'run_chicago'); return [tickets(c), c.before, c.money.reduce((n, m) => n + stays(m), 0)] }
    expect(await on('2027-03-13')).toEqual([1, 0, 100])
    expect(await on('2027-03-14')).toEqual([2, 1, 1010])
    expect(await on('2027-03-15')).toEqual([1, 2, -399])   // what fever paid back that day is more than what was sold
    expect(await on('2027-03-14', '2027-03-15')).toEqual([3, 1, 611])
  })

  it('real and practised sales are never in one sum, and the page says that there are both', async () => {
    const at = '2027-03-09T10:00:00Z', show = await event(w.runId)
    await sell([{ run: w.runId, at, total: 700, real: false }])
    expect(await report()).toMatchObject({ which: 'practice', both: false, practice: true })
    await sell([{ run: w.runId, at, total: 1000 }])
    await fever([{ show, taken: 50, tickets: 5 }, { show, taken: 9, tickets: 9, example: true }])
    const real = await report(), practice = await report('which=practice')
    expect([real.which, real.both, cityOf(real, w.runId).ours, cityOf(real, w.runId).fever]).toEqual(['real', true, 1, 5])
    expect([practice.which, practice.both, cityOf(practice, w.runId).ours, cityOf(practice, w.runId).fever]).toEqual(['practice', true, 1, 9])
  })

  it('fever’s orders without an amount add tickets and no money, and do not make a ticket look cheaper', async () => {
    const show = await event(w.runId), nobodys = await event(null)
    await fever([{ show, taken: 4000, tickets: 2 }, { show, taken: 0, tickets: 3, no_amount: true }, { show, taken: 0, tickets: 1, currency: 'EUR', no_amount: true }, { show: nobodys, tickets: 7 }])
    const r = await report('which=real&seller=fever'), c = cityOf(r, w.runId)
    expect(c).toMatchObject({ ours: 0, fever: 6, money: [{ currency: 'USD', taken: 4000, tickets: 2 }] })
    expect(each(c.money[0])).toBe(2000)
    expect(r).toMatchObject({ without_amount: 2, fever: { waiting: 1 } })
  })

  it('a city that somebody adds while the page is counting is there the next time, and breaks nothing', async () => {
    const at = '2027-03-09T10:00:00Z', real = w.db, late = async () => { await anotherCity(w, 'late', {}); await sell([{ run: 'run_late', at, total: 900 }]) }
    let done = false
    // the sale comes in between: after the list of runs was read, before the sales are
    const db: typeof real = Object.assign(Object.create(real), { query: async (q: Parameters<typeof real.query>[0]) => { const rows = await real.query(q); if (!done && rows.some(r => 'exhibition_id' in (r as object))) { done = true; await late() } return rows } })
    const s: Scope = { orgId: w.orgId, run: null, from: '2027-03-01', to: '2027-03-10', now: new Date('2027-03-10T09:00:00Z'), practice: true }
    expect((await showsReport(db, s, 'all', 'real', { fever: null })).shows[0].cities.map(c => [c.city, tickets(c)])).toEqual([['Testville', 0]])
    expect(done).toBe(true)
    expect(tickets(cityOf(await showsReport(real, s, 'all', 'real', { fever: null }), 'run_late'))).toBe(1)
  })

  it('is for managers and owners, about their own company, and asks for sensible days', async () => {
    expect((await w.visitor().api('GET', SHOWS)).status).toBe(401)
    for (const q of ['seller=somebody', 'which=both', 'list=some', 'from=2027-02-30', 'from=2027-03-10&to=2027-03-01', 'from=2020-01-01']) expect((await w.api('GET', `${SHOWS}?${q}`)).status, q).toBe(400)
    await w.db.run(sql`insert into orgs select (jsonb_populate_record(null::orgs, to_jsonb(o) || '{"id":"org_other","slug":"other"}')).* from orgs o where o.id = ${w.orgId}`)
    const strange = await seedOne(w.db, 'org_other', { ...FIXTURE, slug: 'strange-show' }, 0, new Date('2027-03-10T09:00:00Z'))
    expect((await report()).shows.map(s => s.name)).toEqual(['Test Show'])
    expect(strange).not.toBe(w.runId)
  })
})

describe('the next 14 days', () => {
  beforeEach(async () => { w = await makeWorld(); await w.signIn(); return async () => { await w.db.close() } })
  // fifteen entry times a day for five people each, and eight day tickets. Closed on Sundays, so twelve days of the fourteen are open
  const DAY = 15 * 5 + 8, ALL = 12 * DAY
  const next = async (seller = 'all', run = w.runId) => cityOf(await report(`seller=${seller}`), run).next
  const slot = (o: { date?: string; time?: string; kind?: string; sold?: number; override?: number | null; hall?: number | null; kept?: number | null; closed?: boolean; run?: string }) =>
    w.db.run(sql`insert into slots (id, run_id, kind, date, time, sold, capacity_override, hall, kept, closed) values (${newId('slt')}, ${o.run ?? w.runId}, ${o.kind ?? 'slot'}, ${o.date ?? '2027-03-12'}, ${o.kind && o.kind !== 'slot' ? '' : o.time ?? '11:00'}, ${o.sold ?? 0}, ${o.override ?? null}, ${o.hall ?? null}, ${o.kept ?? null}, ${o.closed ?? false})
      on conflict (run_id, kind, date, time) do update set sold = excluded.sold, capacity_override = excluded.capacity_override, hall = excluded.hall, kept = excluded.kept, closed = excluded.closed`)

  it('every entry time and day ticket the opening hours offer, today and the 13 days after it', async () => {
    expect(await next()).toEqual({ ours: 0, fever: 0, places: ALL, open: { ours: 0, fever: 0, places: 50 } })
    expect(full(await next())).toBe(0)
    await w.db.run(sql`update runs set closed_dates = '["2027-03-12", "2027-03-14"]'`)   // one of them is a Sunday anyway
    expect((await next())!.places).toBe(ALL - DAY)
    await w.db.run(sql`update runs set closed_dates = '[]', starts_on = '2027-03-22'`)   // opens on the 13th day
    expect((await next())!.places).toBe(2 * DAY)
    await w.db.run(sql`update runs set starts_on = '2027-06-01', open_capacity = null`)   // later than that: there is nothing to say yet
    expect(await next()).toBe(null)
  })

  it('a time’s own number counts, a closed one only holds who has booked, and there are never fewer places than people', async () => {
    await slot({ time: '11:00', sold: 4, override: 9 })
    await slot({ time: '11:30', sold: 3, closed: true })
    await slot({ time: '12:00', sold: 7, override: 2 })
    await slot({ time: '19:00', sold: 2 })                       // a time the opening hours no longer have
    await slot({ date: '2027-03-14', time: '11:00', sold: 1 })   // a day that is closed now
    await slot({ kind: 'day', sold: 9 })
    await slot({ date: '2027-03-24', sold: 5 })                  // the 15th day is not in it
    await slot({ date: '2027-03-09', sold: 5 })                  // nor yesterday
    await slot({ kind: 'open', date: '', sold: 12 })
    expect(await next()).toEqual({ ours: 4 + 3 + 7 + 2 + 1 + 9, fever: 0, places: ALL + (9 - 5) + (3 - 5) + (7 - 5) + 2 + 1 + (9 - 8), open: { ours: 12, fever: 0, places: 50 } })
  })

  it('what fever sells is part of the room: together, each alone, and for one time by itself', async () => {
    await w.db.run(sql`update runs set kept_slot = 2, kept_day = 3, kept_open = 10`)
    await slot({ time: '11:00', sold: 3 })
    await slot({ time: '12:00', sold: 1, hall: 9, kept: 4, override: 5 })
    await fever([{ show: await event(w.runId), visits: [{ date: '2027-03-12', time: '11:00', qty: 2 }, { date: '2027-03-12', time: '12:10', qty: 6 }, { date: '2027-03-13', time: null, qty: 1 }, { date: null, time: null, qty: 3 }, { date: '2027-03-24', time: '11:00', qty: 9 }] }])
    // six people at a time where fever sells four: there is still room, because one of our own five places is taken
    expect(await next()).toEqual({ ours: 4, fever: 9, places: ALL + 4, open: { ours: 0, fever: 3, places: 50 } })
    expect(await next('ours')).toEqual({ ours: 4, fever: 0, places: 12 * (15 * 3 + 5) + 2, open: { ours: 0, fever: 0, places: 40 } })
    expect(await next('fever')).toEqual({ ours: 0, fever: 9, places: 12 * (15 * 2 + 3) + 2 + 2, open: { ours: 0, fever: 3, places: 10 } })
  })

  it('fever told a day and no time, and there are no day tickets: these people take any place that is free that day', async () => {
    await w.db.run(sql`update runs set day_capacity = null, open_capacity = null`)
    await w.db.run(sql`update ticket_types set active = false where access <> 'timed'`)
    const show = await event(w.runId)
    await fever([{ show, visits: [{ date: '2027-03-12', time: null, qty: 70 }] }])
    expect(await next()).toEqual({ ours: 0, fever: 70, places: 12 * 75, open: null })
    await fever([{ show, visits: [{ date: '2027-03-12', time: null, qty: 10 }, { date: '2027-03-14', time: null, qty: 2 }] }])   // five more than there are places, and two on a day that is closed
    expect(await next()).toEqual({ ours: 0, fever: 82, places: 12 * 75 + 5 + 2, open: null })
    // no places are kept for fever, so alone it has people and no number to fill
    expect(await next('fever')).toEqual({ ours: 0, fever: 82, places: null, open: null })
    expect(full(await next('fever'))).toBe(null)
  })

  it('nobody can fill a show that is not on sale yet, but who has booked is counted', async () => {
    await anotherCity(w, 'coming', { status: 'draft', announced: true })
    await anotherCity(w, 'paused', { status: 'paused' })
    await anotherCity(w, 'over', { status: 'ended' })
    expect([await next('all', 'run_coming'), await next('all', 'run_over')]).toEqual([null, null])
    expect((await next('all', 'run_paused'))!.places).toBe(ALL)
    await slot({ run: 'run_coming', sold: 2 })
    expect(await next('all', 'run_coming')).toMatchObject({ ours: 2, places: ALL })
  })

  it('in practice mode only the tickets of the kind that is shown are in it, and with it off only the real ones there are', async () => {
    await slot({ sold: 5 }); await slot({ kind: 'open', date: '', sold: 3 })
    const at = '2027-03-09T10:00:00Z', slots = await w.db.query<{ id: string; kind: string }>(sql`select id, kind from slots`), of = (kind: string) => slots.find(s => s.kind === kind)!.id
    await sell([{ run: w.runId, at, real: false }, { run: w.runId, at }])
    const order = async (practice: boolean) => (await w.db.one<{ id: string }>(sql`select id from orders where practice = ${practice}`))!.id
    const ticket = (order_id: string | null, kind: string, admits: number, status = 'valid') => w.db.run(sql`insert into tickets (id, org_id, run_id, order_id, code, label, admits, access, slot_id, visit_date, status)
      values (${newId('tkt')}, ${w.orgId}, ${w.runId}, ${order_id}, ${newId('cod')}, '{}', ${admits}, ${kind === 'open' ? 'open' : 'timed'}, ${of(kind)}, ${kind === 'open' ? null : '2027-03-12'}, ${status})`)
    const practised = await order(true), real = await order(false)
    // five at eleven: three practised, one real, one from a partner seller, whose tickets belong to neither. One that was given back holds no place
    await ticket(practised, 'slot', 3); await ticket(real, 'slot', 1); await ticket(null, 'slot', 1); await ticket(practised, 'slot', 4, 'void')
    await ticket(practised, 'open', 2, 'used'); await ticket(real, 'open', 1)
    const seen = async (which: string) => { const n = cityOf(await report(`which=${which}`), w.runId).next!; return [n.ours, n.places, n.open!.ours] }
    expect(await seen('real')).toEqual([2, ALL, 1])
    expect(await seen('practice')).toEqual([4, ALL, 2])
    const off = await showsReport(w.db, { orgId: w.orgId, run: null, from: '2027-03-01', to: '2027-03-10', now: new Date('2027-03-10T09:00:00Z'), practice: false }, 'all', undefined, { fever: null })
    expect(cityOf(off, w.runId).next!.ours).toBe(5)
  })

  it('is the same as "today" and the seven days after it, whatever staff changed', async () => {
    const roll = dice(11), now = new Date('2027-03-10T09:00:00Z')
    await anotherCity(w, 'tokyo', { day_capacity: null, kept_slot: 1, closed_dates: ['2027-03-13'], ends_on: '2027-03-17' }, { timezone: 'Asia/Tokyo' })
    await w.db.run(sql`update runs set ends_on = '2027-03-17' where id = ${w.runId}`)   // so that both look at the same days
    for (const run of [w.runId, 'run_tokyo']) {
      for (let d = 10; d <= 17; d++) {
        for (let i = 0; i < 18; i++) if (roll() < .5) await slot({ run, date: `2027-03-${d}`, time: `${10 + (i >> 1)}:${i % 2 ? '30' : '00'}`, sold: Math.floor(roll() * 8), override: roll() < .3 ? Math.floor(roll() * 9) : null, closed: roll() < .15 })
        if (roll() < .7) await slot({ run, kind: 'day', date: `2027-03-${d}`, sold: Math.floor(roll() * 10), override: roll() < .3 ? Math.floor(roll() * 12) : null, closed: roll() < .2 })
      }
    }
    const today = await todayView(w.db, w.orgId, now, false)
    const r = await showsReport(w.db, { orgId: w.orgId, run: null, from: '2027-03-10', to: '2027-03-10', now, practice: false }, 'ours', undefined, { fever: null })
    expect(today.runs).toHaveLength(2)
    for (const run of today.runs) {
      const n = cityOf(r, run.id).next!, days = [run, ...run.days]
      expect([n.ours, n.places], run.city).toEqual([days.reduce((sum, d) => sum + d.booked, 0), days.reduce((sum, d) => sum + d.capacity, 0)])
      expect(n.ours).toBeGreaterThan(50)
    }
  })

  it('is the same as the capacity page of each of these days, with what fever sells of the places and has sold', async () => {
    const roll = dice(5), now = new Date('2027-03-10T09:00:00Z'), upTo = (most: number) => Math.floor(roll() * (most + 1)), maybe = (part: number, most: number) => (roll() < part ? upTo(most) : null)
    await w.db.run(sql`update runs set kept_slot = 1, kept_day = 2, kept_open = 5`)
    await anotherCity(w, 'madrid', { kept_slot: 3, kept_day: 1, closed_dates: ['2027-03-13'] }, { timezone: 'Europe/Madrid' })
    for (const id of [w.runId, 'run_madrid']) {
      const run = await runById(w.db, w.orgId, id), visits: Booked['visits'] = [{ date: null, time: null, qty: 4 }]
      for (let d = 10; d <= 24; d++) {
        const date = `2027-03-${d}`
        for (const time of ['', '10:00', '11:30', '14:00', '17:00', '19:00']) {   // '': the day tickets. At seven the doors are closed
          if (roll() < .5) {
            const kind = time ? 'slot' as const : 'day' as const
            await setPlaces(w.db, run, { kind, date, time }, maybe(.4, 12), maybe(.4, 6))
            await w.db.run(sql`update slots set sold = ${upTo(6)}, closed = ${roll() < .2} where run_id = ${id} and kind = ${kind} and date = ${date} and time = ${time}`)
          }
          if (roll() < .4) visits.push({ date, time: time && time.replace(':00', ':10'), qty: 1 + upTo(4) })
        }
      }
      await fever([{ show: await event(id), visits }])
    }
    const r = await report()
    for (const id of [w.runId, 'run_madrid']) {
      const run = await runById(w.db, w.orgId, id), sum = { ours: 0, fever: 0, places: 0 }
      let open = null
      for (let d = 10; d <= 23; d++) {
        const c = await capacityDay(w.db, run, `2027-03-${d}`, now, true), offered = slotTimesOn(run, c.date)
        for (const p of [...c.slots.map(x => ({ ...x, there: offered.includes(x.time) })), { ...c.day!, there: c.hours.length > 0 }]) {
          const people = p.booked + p.fever!.sold
          sum.ours += p.booked; sum.fever += p.fever!.sold; sum.places += Math.max(people, p.there && !p.closed ? p.capacity + Math.min(p.fever!.kept, p.hall!) : 0)
        }
        open = { ours: c.open!.booked, fever: c.open!.fever!.sold, places: 50 }
      }
      expect(cityOf(r, id).next, id).toEqual({ ...sum, open })
      expect(Math.min(sum.ours, sum.fever), id).toBeGreaterThan(50)
    }
  })
})

describe('sums and order', () => {
  const city = (o: Partial<ShowCity> & { sold?: number; cash?: number }): ShowCity => {
    const { sold = 0, cash = 0, ...rest } = o, currency = o.currency ?? 'USD'
    return { run_id: o.city ?? 'x', city: 'x', venue: 'v', currency, is_example: false, state: 'now', can_buy: true, starts_on: '2027-01-01', ends_on: '2027-05-15', ours: sold, fever: 0, before: 0, money: sold || cash ? [{ currency, ours: cash, fever: 0, taken: cash, back: 0, tickets: sold }] : [], next: null, ...rest }
  }
  const show = (name: string, ...cities: ShowCity[]): ShowLine => ({ id: name, name, short: name, cities })
  const names = (shows: ShowLine[], by: Sort, up = false) => sortRows(rowsOf(shows, true), by, up).map(r => r.name)

  it('sorted by money, each currency stands together, the busiest first, and nothing is compared across them', () => {
    const shows = [show('a', city({ sold: 5, cash: 500 })), show('b', city({ sold: 90, cash: 100, currency: 'JPY' })), show('c', city({ sold: 1, cash: 900 })), show('d', city({ sold: 2, cash: 999_999, currency: 'JPY' })), show('e', city({ currency: 'EUR' }))]
    expect(names(shows, 'money')).toEqual(['d', 'b', 'c', 'a', 'e'])
    expect(names(shows, 'money', true)).toEqual(['b', 'd', 'a', 'c', 'e'])
    expect(names(shows, 'each')).toEqual(['d', 'b', 'c', 'a', 'e'])
    expect(names(shows, 'tickets')).toEqual(['b', 'a', 'd', 'c', 'e'])
    expect(names(shows, 'show', true)).toEqual(['a', 'b', 'c', 'd', 'e'])
  })
  it('what has no number stands last either way, and equal ones in the same order every time', () => {
    const next = (ours: number, places: number | null) => ({ ours, fever: 0, places, open: null })
    const shows = [show('none', city({})), show('half', city({ next: next(5, 10) })), show('full', city({ next: next(10, 10) })), show('unknown', city({ next: next(7, null) }))]
    expect(names(shows, 'next')).toEqual(['full', 'half', 'none', 'unknown'])
    expect(names(shows, 'next', true)).toEqual(['half', 'full', 'none', 'unknown'])
    expect(names([show('new', city({ sold: 9, before: null })), show('less', city({ sold: 1, before: 5 })), show('more', city({ sold: 3, before: 1 }))], 'change')).toEqual(['more', 'less', 'new'])
    expect(names([show('draft', city({ state: 'draft', can_buy: false })), show('now', city({})), show('soon', city({ state: 'soon' }))], 'status', true)).toEqual(['now', 'soon', 'draft'])
  })
  it('the cities of a show are sorted the same way, and a show in two currencies stands with the one it sold most in', () => {
    const [row, other] = sortRows(rowsOf([show('one', city({ sold: 9, cash: 9 })), show('both', city({ city: 'madrid', sold: 1, cash: 99_000, currency: 'EUR' }), city({ city: 'houston', sold: 20, cash: 100 }))], true), 'money', false)
    expect([row.name, row.currency, row.parts.map(p => p.name)]).toEqual(['both', 'USD', ['houston', 'madrid']])
    expect(other.name).toBe('one')
    // one whose currency nothing was sold in yet comes after them
    const [quiet] = sortRows(rowsOf([show('three', city({ city: 'lima', currency: 'PEN' }), city({ city: 'madrid', sold: 1, cash: 99_000, currency: 'EUR' }), city({ city: 'houston', sold: 20, cash: 100 }))], true), 'money', false)
    expect(quiet.parts.map(p => p.name)).toEqual(['houston', 'madrid', 'lima'])
  })
  it('equal ones: what is on now first, and the cities in the order guests see them', () => {
    const soon = (name: string, starts_on: string) => city({ city: name, state: 'soon', starts_on }), shows = [show('b', city({ state: 'coming' })), show('c', city({})), show('d', soon('oslo', '2027-02-01'), soon('bern', '2027-03-01'), city({ city: 'aarhus', state: 'coming' }))]
    expect(names(shows, 'tickets')).toEqual(['c', 'd', 'b'])
    expect(sortRows(rowsOf(shows, true), 'tickets', true)[1].parts.map(p => p.name)).toEqual(['oslo', 'bern', 'aarhus'])
  })
  it('no price of a ticket out of more paid back than taken', () => {
    expect([each({ currency: 'USD', ours: -9900, fever: 0, taken: 0, back: 9900, tickets: 1 }), each({ currency: 'USD', ours: 0, fever: 0, taken: 0, back: 0, tickets: 4 })]).toEqual([null, 0])
  })
  it('cities added up: places where there are some, people where nobody said how many places there are', () => {
    const next = (ours: number, places: number | null, open: { ours: number; places: number } | null = null) => ({ ours, fever: 0, places, open: open && { ...open, fever: 0 } })
    const sum = sumOf([city({ next: next(5, 10, { ours: 1, places: 50 }) }), city({ next: next(7, null) }), city({ next: null }), city({ next: next(1, 4, { ours: 2, places: 5 }) })]).next
    expect(sum).toEqual({ ours: 13, fever: 0, places: 21, open: { ours: 3, fever: 0, places: 55 } })
    expect(sumOf([city({ next: next(7, null) }), city({ next: next(1, null) })]).next).toMatchObject({ ours: 8, places: null })
    expect(sumOf([]).next).toBe(null)
  })
})
