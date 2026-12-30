// The other cities of two example exhibitions: they come once, they fit together, and the first cities stay as they are.
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app'
import { loadConfig, type Config } from '../server/config'
import { openDb, sql, type Db } from '../server/db/index'
import { seedExampleCities } from '../server/db/seed/cities'
import { allRuns, capacityOf, hoursOn, isComing, slotTimesOn, type RunRow } from '../server/domain/catalog'
import { todayIn } from '../server/lib/tz'
import type { RunDetail, ShowCard, ShowDetail } from '../shared/api'
import { OWNER } from './helpers'

const NOW = new Date('2027-03-10T15:20:00Z'), LATER = new Date('2027-03-30T08:00:00Z')
const CITIES = ['titanic-seattle', 'titanic-boston', 'banksy-paris']

interface Shop { db: Db; org: string; get: <T>(path: string) => Promise<T> }
async function start(db: Db, settings: Partial<Config> = {}, now = NOW): Promise<Shop> {
  const app = createApp(db, { ...loadConfig({}), seedExamples: true, seedSales: true, ownerEmail: OWNER.email, ownerPassword: OWNER.password, ...settings }, { now: () => now }), org = await app.ready()
  return { db, org, get: async path => (await app.fetch(new Request('http://test' + path), { ip: '10.0.0.1' })).json() }
}
const runs = async (shop: Shop): Promise<RunRow[]> => allRuns(shop.db, shop.org)
/** every row of some tables that has to do with the runs that were there first */
const old = async (db: Db): Promise<Record<string, string[]>> => Object.fromEntries(await Promise.all(['runs', 'slots', 'orders', 'tickets', 'ticket_types', 'addons', 'promo_codes', 'links', 'waiting'].map(async t => {
  const of = t === 'runs' ? sql`x.id` : sql`x.run_id`
  return [t, (await db.query<{ row: string }>(sql`select to_jsonb(x)::text as row from ${sql.raw(t)} x where not exists (select 1 from runs r where r.id = ${of} and r.slug in ${sql.in(CITIES)}) order by 1`)).map(r => r.row)]
})))

describe('a fresh practice shop', () => {
  let shop: Shop
  beforeAll(async () => { shop = await start(await openDb({})) })

  it('shows titanic in three cities and banksy in two, each with what counts there', async () => {
    const shows = await shop.get<ShowCard[]>('/api/shows'), of = (slug: string) => shows.find(s => s.slug === slug)!.cities.map(c => [c.slug, c.state, c.coming, c.can_buy, c.currency, c.from_price])
    expect(of('titanic')).toEqual([['titanic-chicago', 'open', false, true, 'USD', 2290], ['titanic-seattle', 'soon', false, true, 'USD', 2390], ['titanic-boston', 'soon', true, false, 'USD', null]])
    expect(of('banksy')).toEqual([['banksy-london', 'open', false, true, 'GBP', 1250], ['banksy-paris', 'soon', false, true, 'EUR', 1450]])
    expect(shows.every(s => s.is_example)).toBe(true)
  })

  it('opens and closes them on days with their doors open, a friday and a sunday', async () => {
    for (const r of (await runs(shop)).filter(x => CITIES.includes(x.slug))) {
      expect([r.slug, new Date(r.starts_on).getUTCDay(), new Date(r.ends_on).getUTCDay()]).toEqual([r.slug, 5, 0])
      for (const day of [r.starts_on, r.ends_on]) expect(hoursOn(r, day).length, `${r.slug} on ${day}`).toBeGreaterThan(0)
    }
    const starts = Object.fromEntries((await runs(shop)).map(r => [r.slug, r.starts_on]))
    expect(starts).toMatchObject({ 'titanic-seattle': '2027-04-23', 'titanic-boston': '2027-06-11', 'banksy-paris': '2027-04-09' })
  })

  it('sells the same things there as in the first city, at prices of its own', async () => {
    const show = (slug: string) => shop.get<ShowDetail>(`/api/shows/${slug}`), codes = (r: RunDetail) => [...r.tickets, ...r.addons, ...r.programmes].map(x => x.code)
    const [chicago, seattle, london, paris] = await Promise.all(['titanic-chicago', 'titanic-seattle', 'banksy-london', 'banksy-paris'].map(async s => (await show(s)).chosen!))
    expect(codes(seattle)).toEqual(codes(chicago)); expect(codes(paris)).toEqual(codes(london))
    expect(seattle.tickets.find(t => t.code === 'vip')!.includes.map(a => a.code)).toEqual(['portrait'])
    expect(new Set([...seattle.tickets, ...paris.tickets].map(t => t.id)).size).toBe(seattle.tickets.length + paris.tickets.length)
    expect(paris.tickets.find(t => t.code === 'adult')).toMatchObject({ price: 2250, weekend_price: 2600 })
    // boston tells nobody a price before it is on sale, and still has everything ready in the back office
    expect((await show('titanic-boston')).chosen).toMatchObject({ tickets: [], from_price: null, coming: true })
    const boston = (await runs(shop)).find(r => r.slug === 'titanic-boston')!
    expect([boston.status, isComing(boston, NOW)]).toEqual(['draft', true])
    expect((await shop.db.one<{ n: number }>(sql`select count(*)::int as n from ticket_types where run_id = ${boston.id}`))!.n).toBe(chicago.tickets.length)
  })

  it('has some orders for seattle and paris, all of them possible', async () => {
    const per = await shop.db.query<{ slug: string; orders: number }>(sql`select r.slug, count(*)::int as orders from orders o join runs r on r.id = o.run_id where r.slug in ${sql.in(CITIES)} group by r.slug order by r.slug`)
    expect(per).toEqual([{ slug: 'banksy-paris', orders: 31 }, { slug: 'titanic-seattle', orders: 42 }])
    for (const run of (await runs(shop)).filter(r => ['titanic-seattle', 'banksy-paris'].includes(r.slug))) {
      const orders = await shop.db.query<any>(sql`select o.*, (select sum(admits)::int from tickets t where t.order_id = o.id) as people, (select sum(total)::int from order_items i where i.order_id = o.id) as items,
        (select sum(amount)::int from payments p where p.order_id = o.id) as charged from orders o where o.run_id = ${run.id}`)
      for (const o of orders) {
        expect(o).toMatchObject({ status: 'paid', channel: 'online', practice: true, currency: run.currency, people: o.places, items: o.subtotal, charged: o.total, paid: o.total })
        expect(o.pricing.total).toBe(o.total)
        expect(new Date(o.paid_at).getTime()).toBeLessThan(NOW.getTime()); expect(new Date(o.created_at).getTime()).toBeLessThan(new Date(o.paid_at).getTime())
        if (o.visit_date) expect(hoursOn(run, o.visit_date).length).toBeGreaterThan(0)
        if (o.visit_time) expect(slotTimesOn(run, o.visit_date)).toContain(o.visit_time)
      }
      const slots = await shop.db.query<any>(sql`select s.*, (select sum(admits)::int from tickets t where t.slot_id = s.id) as taken from slots s where s.run_id = ${run.id}`)
      for (const s of slots) { expect(s.taken).toBe(s.sold); expect(s.sold).toBeLessThanOrEqual(capacityOf(run, s.kind)) }
    }
  })

  it('adds nothing at a second start, and neither do two at once', async () => {
    const count = async () => (await shop.db.one<{ n: number }>(sql`select (select count(*) from runs)::int + (select count(*) from orders)::int + (select count(*) from venues)::int as n`))!.n, before = await count()
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    await start(shop.db, {}, LATER)
    await Promise.all([seedExampleCities(shop.db, shop.org, LATER), seedExampleCities(shop.db, shop.org, LATER)])
    expect(await count()).toBe(before); expect(said).not.toHaveBeenCalled()
    said.mockRestore()
  })
})

describe('a shop that is there already', () => {
  it('gets them beside its examples, and nothing of the first cities changes', async () => {
    // as it was before there were more cities: the examples, their sales and their marketing
    const db = await openDb({}), first = await start(db, { seedExamples: true })
    await db.run(sql`delete from meta where key = 'example_cities'`)
    const gone = sql`select id from runs where slug in ${sql.in(CITIES)}`
    for (const t of ['entitlements', 'tickets']) await db.run(sql`delete from ${sql.raw(t)} where run_id in (${gone})`)
    await db.run(sql`delete from payments where order_id in (select id from orders where run_id in (${gone}))`)
    await db.run(sql`delete from order_items where order_id in (select id from orders where run_id in (${gone}))`)
    for (const t of ['orders', 'slots', 'ticket_types', 'addons', 'programmes', 'promo_codes']) await db.run(sql`delete from ${sql.raw(t)} where run_id in (${gone})`)
    await db.run(sql`delete from runs where slug in ${sql.in(CITIES)}`)
    const before = await old(db)
    expect((await runs(first)).some(r => CITIES.includes(r.slug))).toBe(false)
    const shop = await start(db, {}, LATER)
    expect((await runs(shop)).filter(r => CITIES.includes(r.slug)).map(r => r.slug).sort()).toEqual([...CITIES].sort())
    expect(await old(db)).toEqual(before)
  })

  it('without practice mode, without examples, or beside an exhibition of its own with the same name: none', async () => {
    const cities = async (shop: Shop) => (await runs(shop)).filter(r => CITIES.includes(r.slug)).length
    expect(await cities(await start(await openDb({}), { practice: false }))).toBe(0)
    const none = await start(await openDb({}), { seedExamples: false })
    expect(await cities(none)).toBe(0)
    const own = await start(await openDb({}), { practice: false, seedSales: false })
    await own.db.run(sql`update runs set is_example = false`)
    await seedExampleCities(own.db, own.org, NOW)
    expect(await cities(own)).toBe(0)
  })

  it('nobody was given money back on the first day of a copy: made in the middle of the night, a day would open with money gone and none taken', async () => {
    const midnight = new Date('2027-03-10T06:20:00Z'), shop = await start(await openDb({}), {}, midnight)
    const back = await shop.db.query<{ slug: string; at: Date; tz: string; paid: Date }>(sql`select r.slug, p.created_at as at, v.timezone as tz, o.paid_at as paid
      from payments p join orders o on o.id = p.order_id join runs r on r.id = o.run_id join venues v on v.id = r.venue_id where p.org_id = ${shop.org} and p.kind = 'refund'`)
    expect(back.length).toBeGreaterThan(20)
    for (const p of back) {
      expect(todayIn(p.tz, new Date(p.at)) < todayIn(p.tz, midnight), `${p.slug} ${p.at}`).toBe(true)
      expect(new Date(p.at).getTime()).toBeGreaterThan(new Date(p.paid).getTime())
    }
  })

  it('without the example sales they come without orders', async () => {
    const shop = await start(await openDb({}), { seedSales: false })
    expect((await shop.db.one<{ n: number }>(sql`select count(*)::int as n from orders`))!.n).toBe(0)
    expect((await runs(shop)).filter(r => CITIES.includes(r.slug))).toHaveLength(3)
  })
})
