// The invented marketing of a practice shop: it comes once, it fits together, it says what it is, and it is gone from every sum when practice mode is off.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app'
import { loadConfig, type Config } from '../server/config'
import { openDb, sql, type Db } from '../server/db/index'
import { seedExampleMarketing } from '../server/db/seed/marketing'
import { allRuns, hallOf, hoursOn, slotTimesOn, type RunRow } from '../server/domain/catalog'
import { clashes, crowded, soldAhead, soldTooMany } from '../server/domain/places'
import { newId } from '../server/lib/ids'
import { todayIn } from '../server/lib/tz'
import { cookieJar, makeWorld, OWNER } from './helpers'

const NOW = new Date('2027-03-10T15:20:00Z'), LATER = new Date('2027-03-30T08:00:00Z'), PRACTICE = { seedExamples: true, seedSales: true }

interface Shop { db: Db; org: string; api: (method: string, path: string, body?: unknown) => Promise<{ status: number; data: any }> }
/** the app started on a database, new or used, with somebody signed in */
async function start(db: Db, settings: Partial<Config> = {}, now = NOW): Promise<Shop> {
  const app = createApp(db, { ...loadConfig({}), ...PRACTICE, ownerEmail: OWNER.email, ownerPassword: OWNER.password, ...settings }, { now: () => now }), org = await app.ready(), jar = cookieJar(() => now)
  const api: Shop['api'] = async (method, path, body) => {
    const res = await app.fetch(new Request('http://test' + path, { method, headers: { 'content-type': 'application/json', cookie: jar.header(path) }, body: body === undefined ? undefined : JSON.stringify(body) }), { ip: '10.0.0.1' })
    jar.keep(res.headers)
    return { status: res.status, data: await res.json() }
  }
  expect((await api('POST', '/api/auth/login', OWNER)).status).toBe(200)
  return { db, org, api }
}
const fresh = async (settings?: Partial<Config>, now?: Date) => start(await openDb({}), settings, now)
/** a shop with the example sales, as it was before there was anything about marketing */
async function without(now = NOW): Promise<Shop> {
  const shop = await fresh({ practice: false }, now)
  return start(shop.db, { seedSales: false }, now)
}

const COUNTS = ['links', 'link_days', 'order_sources', 'fever_files', 'fever_shows', 'fever_orders', 'fever_tickets', 'news', 'waiting', 'privacy_answers'] as const
const counts = async (db: Db): Promise<Record<string, number>> => Object.fromEntries(await Promise.all(COUNTS.map(async t => [t, (await db.one<{ n: number }>(sql`select count(*)::int as n from ${sql.raw(t)}`))!.n])))
const NOTHING = Object.fromEntries(COUNTS.map(t => [t, 0]))
/** every row of some tables, to see that nothing in them has changed */
const rows = async (db: Db, tables: string[]): Promise<Record<string, string[]>> => Object.fromEntries(await Promise.all(tables.map(async t => [t, (await db.query<{ row: string }>(sql`select to_jsonb(x)::text as row from ${sql.raw(t)} x order by 1`)).map(r => r.row)])))
const number = async (db: Db, q: ReturnType<typeof sql>): Promise<number> => (await db.one<{ n: number }>(q))!.n
const run = async (shop: Shop, slug: string): Promise<RunRow> => (await allRuns(shop.db, shop.org)).find(r => r.slug === slug)!

afterEach(() => { vi.restoreAllMocks() })

describe('a fresh practice shop', () => {
  let shop: Shop, db: Db
  beforeAll(async () => { shop = await fresh(); db = shop.db })

  it('gets a season: links, sources, two sellers, a list for news, a waiting list, and answers', async () => {
    const got = await counts(db)
    expect(got).toMatchObject({ links: 6, fever_files: 1, fever_shows: 4, news: 40, waiting: 30, privacy_answers: 300 })
    expect(got.fever_orders).toBeGreaterThan(280)
    expect(got.order_sources).toBeGreaterThan(700)
    expect(await db.query(sql`select r.slug, count(*)::int as orders from fever_orders o join fever_shows w on w.id = o.show_id left join runs r on r.id = w.run_id group by r.slug order by orders desc`))
      .toEqual([{ slug: 'titanic-chicago', orders: 160 }, { slug: 'banksy-london', orders: 89 }, { slug: 'king-tut-madrid', orders: 30 }, { slug: null, orders: 12 }])
    expect((await db.query<{ slug: string; kept: number }>(sql`select slug, kept_slot as kept from runs where kept_slot + kept_day + kept_open > 0 order by slug`)))
      .toEqual([{ slug: 'banksy-london', kept: 15 }, { slug: 'king-tut-madrid', kept: 12 }, { slug: 'titanic-chicago', kept: 10 }])
  })

  it('a second start adds nothing, and neither does the function itself', async () => {
    const all = [...COUNTS, 'runs', 'venues', 'slots', 'orders', 'ticket_types', 'addons', 'guest_words'], before = await rows(db, all), said = vi.spyOn(console, 'error').mockImplementation(() => {})
    // with another address the texts for guests read differently, and still nobody has answered to them
    await db.run(sql`update orgs set settings = ${sql.json({ postal_address: '1 Other Street, Chicago', support_email: 'help@example.com', privacy_url: 'https://example.com/privacy' })}`)
    await start(db, {}, LATER)
    await seedExampleMarketing(db, shop.org, LATER)
    await db.run(sql`update orgs set settings = '{}'::jsonb`)
    expect(await rows(db, all)).toEqual(before)
    expect(said).not.toHaveBeenCalled()   // it saw that they are there, and did not stumble over them
  })

  // ---- places ----

  it('nothing is sold twice: no time is sold past our part, none gets too full, and fever keeps to its places but for one time tomorrow', async () => {
    expect(await number(db, sql`select count(*)::int as n from slots s join runs r on r.id = s.run_id where s.kind = 'slot' and s.sold + s.held > coalesce(s.capacity_override, r.slot_capacity - r.kept_slot)`)).toBe(0)
    const runs = await allRuns(db, shop.org), ahead = await soldAhead(db, runs, NOW, true)
    expect(await clashes(db, runs, NOW)).toEqual([])
    expect((await soldTooMany(db, runs, NOW, ahead)).map(s => ({ run: s.run.slug, date: s.date, time: s.time, sold: s.sold, kept: s.kept }))).toEqual([{ run: 'titanic-chicago', date: '2027-03-11', time: '14:00', sold: 12, kept: 10 }])
    // the days behind us too, counted by hand: a family pack brings four
    const people = await db.query<{ slug: string; date: string; time: string; people: number; ours: number }>(sql`
      select r.slug, t.visit_date as date, t.visit_time as time, sum(t.qty * case when t.name = 'Family pack' then 4 else 1 end)::int as people,
        coalesce((select s.sold + s.held from slots s where s.run_id = r.id and s.kind = 'slot' and s.date = t.visit_date and s.time = t.visit_time), 0)::int as ours
      from fever_tickets t join fever_orders o on o.id = t.order_id join fever_shows w on w.id = o.show_id join runs r on r.id = w.run_id
      where t.kind = 'ticket' and t.state in ('valid', 'used') group by r.id, r.slug, t.visit_date, t.visit_time`)
    const bySlug = new Map(runs.map(r => [r.slug, r]))
    expect(people.length).toBeGreaterThan(150)
    expect(people.filter(p => !slotTimesOn(bySlug.get(p.slug)!, p.date).includes(p.time))).toEqual([])
    expect(people.filter(p => p.people > bySlug.get(p.slug)!.kept_slot).map(p => `${p.slug} ${p.date} ${p.time}`)).toEqual(['titanic-chicago 2027-03-11 14:00'])
    expect(people.filter(p => p.people + p.ours > hallOf(bySlug.get(p.slug)!, 'slot'))).toEqual([])
  })

  it('today says so in words, and what waits for somebody', async () => {
    const { lines, runs } = (await shop.api('GET', '/api/admin/marketing/today')).data
    expect(lines.map((l: any) => l.text)).toEqual([
      'fever has sold 12 for 2 pm tomorrow at titanic, chicago (example), and only 10 places are kept',
      '1 fever event (example) has no exhibition yet · 12 orders are waiting',
    ])
    expect(runs.map((r: any) => r.kept).sort()).toEqual([10, 12, 15])
    expect(runs.some((r: any) => r.people > 0 && r.got)).toBe(true)
  })

  // ---- the money ----

  it('fever\'s bookings come to what the money rule says, written out here once more', async () => {
    interface O { id: string; ref: string; parent_ref: string | null; first_id: string | null; paid: number | null; paid_back: { amount: number }[]; back: { amount: number }[]; taken: number; fee: number | null; tickets: number; lines: number; no_amount: boolean; differs: boolean }
    interface T { order_id: string; kind: string; free: boolean; qty: number; price: number | null; discount: number; fee: number | null; state: string }
    const orders = await db.query<O>(sql`select * from fever_orders`), tickets = await db.query<T>(sql`select * from fever_tickets`), add = (list: T[], of: (t: T) => number) => list.reduce((n, t) => n + of(t) * t.qty, 0)
    for (const o of orders) {
      const mine = tickets.filter(t => t.order_id === o.id), later = orders.filter(x => x.first_id === o.id), all = [...mine, ...tickets.filter(t => later.some(x => x.id === t.order_id))]
      const sold = all.filter(t => !t.free && t.state !== 'moved'), known = all.some(t => t.price !== null)
      expect({ ref: o.ref, no_amount: o.no_amount, differs: o.differs }).toEqual({ ref: o.ref, no_amount: !known, differs: false })
      // a changed booking stands on its first order, and the later ones count nothing by themselves
      if (o.first_id) { expect([o.taken, o.fee, o.tickets, o.lines, o.back, orders.find(x => x.id === o.first_id)!.ref]).toEqual([0, 0, 0, 0, [], o.parent_ref]); continue }
      expect({ ref: o.ref, taken: o.taken, fee: o.fee, tickets: o.tickets, lines: o.lines }).toEqual({
        ref: o.ref, taken: add(sold, t => (t.price ?? 0) - t.discount), fee: known ? add(sold, t => t.fee ?? 0) : null, tickets: add(sold.filter(t => t.kind === 'ticket'), () => 1), lines: add(sold, () => 1),
      })
      if (known) expect([o.ref, o.paid]).toEqual([o.ref, add(mine.filter(t => !t.free), t => t.price! - t.discount + (t.fee ?? 0))])
      expect(o.back.reduce((n, b) => n + b.amount, 0)).toBeLessThanOrEqual(o.taken)
    }
    const states = (state: string) => orders.filter(o => tickets.some(t => t.order_id === o.id && t.state === state))
    expect({
      refunds: orders.filter(o => o.back.length).length, changed: orders.filter(o => o.first_id).length, moved: states('moved').length, kept_after_cancelling: states('cancelled').filter(o => !o.back.length).length,
      free: add(tickets.filter(t => t.free), () => 1), without_amount: orders.filter(o => o.no_amount).length,
    }).toEqual({ refunds: 3, changed: 1, moved: 1, kept_after_cancelling: 1, free: 2, without_amount: 9 })
  })

  it('nothing in it is newer than its file, and nobody was let in before their time', async () => {
    expect(await number(db, sql`select count(*)::int as n from fever_orders o join fever_files f on f.id = o.file_id where o.sold_at > f.created_at or o.got <> f.created_at or f.created_at > ${NOW}`)).toBe(0)
    expect(await number(db, sql`select count(*)::int as n from fever_files f where f.fresh <> (select count(*) from fever_orders) or f.rows <> f.left_out + (select count(*) from fever_tickets) or f.left_out <> jsonb_array_length(f.problems)`)).toBe(0)
    expect(await number(db, sql`select count(*)::int as n from fever_tickets t join fever_orders o on o.id = t.order_id join fever_shows w on w.id = o.show_id
      where t.state = 'used' and ((t.visit_date || ' ' || t.visit_time)::timestamp at time zone w.timezone) > ${NOW}::timestamptz`)).toBe(0)
    expect(await number(db, sql`select count(*)::int as n from fever_tickets where state = 'used'`)).toBeGreaterThan(100)
  })

  // ---- something to see on every page ----

  it('links: some are opened often and sell little, others the other way round, and one cannot be counted', async () => {
    const links = Object.fromEntries((await db.query<{ name: string; visits: number; ours: number; fever: number; active: boolean; code: boolean }>(sql`
      select l.name, l.active, l.promo is not null as code, coalesce((select sum(visits)::int from link_days d where d.link_id = l.id), 0) as visits,
        (select count(*)::int from order_sources s where s.campaign = l.campaign) as ours, (select count(*)::int from fever_orders o where o.campaign = l.campaign or o.promo = l.promo) as fever from links l`)).map(l => [l.name, l]))
    expect(Object.keys(links).sort()).toEqual(['city hotel page (example)', 'february newsletter (example)', 'front page flyer (example)', 'google ad, king tut (example)', 'instagram, opening week (example)', 'winter poster, main station (example)'])
    const { 'instagram, opening week (example)': social, 'city hotel page (example)': hotel, 'winter poster, main station (example)': poster, 'google ad, king tut (example)': ad, 'front page flyer (example)': flyer, 'february newsletter (example)': letter } = links
    expect(social.visits).toBeGreaterThan(400)
    expect(social.ours / social.visits).toBeLessThan(0.05)
    expect(hotel.fever / hotel.visits).toBeGreaterThan(0.1)
    expect([poster.ours > 0, poster.fever > 0, letter.ours > 0, letter.fever > 0, letter.code]).toEqual([true, true, true, true, true])
    expect([ad.visits, ad.fever > 0]).toEqual([0, true])
    expect([flyer.active, flyer.ours > 0]).toEqual([false, true])
    expect(await number(db, sql`select count(distinct day)::int as n from link_days`)).toBeGreaterThan(20)
    // every sale by a link was a visit to it first, and not before there was a link
    expect(await number(db, sql`select count(*)::int as n from order_sources s join orders o on o.id = s.order_id join links l on l.campaign = s.campaign where o.created_at < l.created_at or s.arrived_on < to_char(l.created_at at time zone 'UTC', 'YYYY-MM-DD')
      or not exists (select 1 from link_days d where d.link_id = l.id and d.page = 'own')`)).toBe(0)
  })

  it('where orders came from: every kind there is, and for many nobody knows, as in life', async () => {
    const said = (await db.one<Record<string, number>>(sql`select count(*) filter (where s.campaign in (select campaign from links))::int as link, count(*) filter (where s.campaign is not null and s.campaign not in (select campaign from links))::int as words,
      count(*) filter (where s.ad is not null)::int as ad, count(*) filter (where s.site is not null)::int as site, count(*) filter (where s.heard is not null)::int as heard,
      count(*) filter (where s.came and coalesce(s.source, s.ad, s.site) is null)::int as straight, count(*) filter (where s.order_id is null or (not s.came and s.heard is null))::int as unknown, count(*)::int as all
      from orders o left join order_sources s on s.order_id = o.id where o.channel = 'online' and o.kind = 'tickets'`))!
    for (const [kind, n] of Object.entries(said)) expect([kind, n > 20]).toEqual([kind, true])
    expect(said.unknown / said.all).toBeGreaterThan(0.25)
    expect(said.unknown / said.all).toBeLessThan(0.45)
    expect(await number(db, sql`select count(distinct heard)::int as n from order_sources`)).toBe(9)
    // at the door and at the kiosk there is only the question, and most do not answer it
    const door = (await db.one<{ asked: number; all: number; came: number }>(sql`select count(s.heard)::int as asked, count(*)::int as all, count(*) filter (where s.came)::int as came from orders o left join order_sources s on s.order_id = o.id where o.channel <> 'online'`))!
    expect([door.came, Math.round(10 * door.asked / door.all)]).toEqual([0, 4])
    const fever = (await db.one<Record<string, number>>(sql`select count(*) filter (where campaign in (select campaign from links))::int as link, count(*) filter (where campaign is not null)::int as words, count(site)::int as site, count(promo)::int as code,
      count(*) filter (where own_shop)::int as own, count(*) filter (where campaign is null and site is null and promo is null and not own_shop)::int as unknown from fever_orders`))!
    for (const [kind, n] of Object.entries(fever)) expect([kind, n > 5]).toEqual([kind, true])
  })

  it('fever: an event without an exhibition, a family pack nobody has explained, a file with rows that were left out, and who wants news', async () => {
    expect(await db.query(sql`select w.name, count(o.id)::int as waiting from fever_shows w join fever_orders o on o.show_id = w.id where w.run_id is null and not w.ignored group by w.id`)).toEqual([{ name: 'Winter Light Trail (example)', waiting: 12 }])
    expect(await db.query(sql`select w.name, w.people from fever_shows w where w.run_id is not null and exists (select 1 from fever_tickets t join fever_orders o on o.id = t.order_id where o.show_id = w.id and t.name = 'Family pack') and w.people = '{}'::jsonb`)).toEqual([{ name: 'Titanic in Chicago (example)', people: {} }])
    expect(await db.query(sql`select filename, left_out, changed, problems->0->>'reason' as why from fever_files`)).toEqual([{ filename: 'orders-example.csv', left_out: 2, changed: 0, why: 'there is no order number' }])
    expect(await number(db, sql`select count(distinct news)::int as n from fever_orders`)).toBe(2)
  })

  it('news: 28 on the list, 6 who have not confirmed, 6 who stopped, and older ticks beside them', async () => {
    expect(await db.query(sql`select place, confirmed_by, stopped_by, count(*)::int as n from news group by 1, 2, 3 order by 1, 2, 3 nulls first`)).toEqual([
      { place: 'online', confirmed_by: 'order', stopped_by: null, n: 22 }, { place: 'online', confirmed_by: 'order', stopped_by: 'guest', n: 4 }, { place: 'online', confirmed_by: 'order', stopped_by: 'staff', n: 2 },
      { place: 'waiting', confirmed_by: 'email', stopped_by: null, n: 6 }, { place: 'waiting', confirmed_by: null, stopped_by: null, n: 6 },
    ])
    expect(await number(db, sql`select count(distinct email_key)::int as n from news`)).toBe(40)
    // whoever is on it by an order said yes in that order; every row has the words they saw; nothing lies in the future
    expect(await number(db, sql`select count(*)::int as n from news n left join orders o on o.id = n.order_id where n.place = 'online' and (o.id is null or not o.marketing or o.buyer_email <> n.email)`)).toBe(0)
    expect(await number(db, sql`select count(*)::int as n from news n join guest_words g on g.id = n.words_id and g.kind = 'news' and g.locale = n.locale`)).toBe(40)
    expect(await number(db, sql`select count(*)::int as n from news where greatest(asked_at, confirmed_at, stopped_at) > ${NOW} or stopped_at < confirmed_at or confirmed_at < asked_at`)).toBe(0)
    expect(await number(db, sql`select count(*)::int as n from orders o where o.marketing and not exists (select 1 from news n where n.order_id = o.id)`)).toBeGreaterThan(50)
  })

  it('a show that is coming: guests see it, nothing of it is on sale, and thirty people wait', async () => {
    const card = (await shop.api('GET', '/api/runs')).data.find((r: any) => r.slug === 'mars-denver')
    expect(card).toMatchObject({ coming: true, on_sale: false, is_example: true, from_price: null, venue: { city: 'Denver' } })
    const mars = await run(shop, 'mars-denver'), first = await run(shop, 'mars-houston')
    expect({ status: mars.status, starts: mars.starts_on, kept: mars.kept_slot, slot: mars.slot_capacity }).toEqual({ status: 'draft', starts: '2027-05-09', kept: 0, slot: first.slot_capacity })
    const types = (id: string) => db.query(sql`select code, price, admits, jsonb_array_length(includes) as extras, (select count(*)::int from addons a where a.run_id = t.run_id and t.includes ? a.id) as found from ticket_types t where run_id = ${id} order by code`)
    expect(await types(mars.id)).toEqual(await types(first.id))
    expect(await number(db, sql`select count(*)::int as n from waiting where run_id = ${mars.id} and told_at is null and stopped_at is null and created_at < ${NOW}`)).toBe(30)
    expect((await shop.api('GET', `/api/admin/marketing/runs/${mars.id}`)).data).toMatchObject({ announced: true, waiting: 30 })
  })

  it('ad trackers: three hundred answers of the last thirty days, most of them yes to something and many no to everything', async () => {
    expect(await db.query(sql`select link, stats, ads, count(*)::int as n from privacy_answers where at > ${NOW}::timestamptz - interval '30 days' and at <= ${NOW} group by 1, 2, 3 order by n desc`)).toEqual([
      { link: false, stats: false, ads: false, n: 126 }, { link: true, stats: true, ads: true, n: 123 }, { link: true, stats: false, ads: false, n: 36 }, { link: true, stats: true, ads: false, n: 15 },
    ])
    // the examples switch no tracker on
    expect(await number(db, sql`select count(*)::int as n from runs where trackers is not null`)).toBe(0)
    expect((await db.one<{ settings: any }>(sql`select settings from orgs`))!.settings).toEqual({})
  })

  // ---- it says what it is ----

  it('everything is marked, named "(example)" where it has a name, and leads nowhere but to example.com', async () => {
    for (const t of ['links', 'fever_files', 'fever_shows', 'fever_orders', 'news', 'waiting']) expect([t, await number(db, sql`select count(*)::int as n from ${sql.raw(t)} where not is_example`)]).toEqual([t, 0])
    for (const t of ['link_days', 'news', 'waiting', 'privacy_answers']) expect([t, await number(db, sql`select count(*)::int as n from ${sql.raw(t)} where not practice`)]).toEqual([t, 0])
    expect(await number(db, sql`select count(*)::int as n from runs where (announced or kept_slot > 0) and not is_example`)).toBe(0)
    expect(await number(db, sql`select count(*)::int as n from (select name from links union all select name from fever_shows) x where name not like '%(example)'`)).toBe(0)
    expect(await number(db, sql`select count(*)::int as n from fever_orders where ref not like 'example-%' or campaign not like '%example'`)).toBe(0)
    expect(await number(db, sql`select count(*)::int as n from order_sources where campaign not like '%example' or ad_click is not null or tell is not null`)).toBe(0)
    expect(await number(db, sql`select count(*)::int as n from fever_tickets where door_code is not null`)).toBe(0)
    const written = Object.entries(await rows(db, [...COUNTS, 'guest_words'])).flatMap(([t, list]) => list.map(row => ({ t, row })))
    const hosts = written.flatMap(({ t, row }) => [...row.matchAll(/(?:https?:\/\/|@|"site": ")([\w-]+(?:\.[\w-]+)*)/g)].map(m => `${t}: ${m[1]}`)).filter(h => !/: (\w+\.)*example\.com$/.test(h))
    expect([...new Set(hosts)]).toEqual([])
  })

  it('in no sum of real sales, and nowhere once practice mode is off', async () => {
    const live = await start(db, { practice: false })
    const today = (await live.api('GET', '/api/admin/marketing/today')).data
    expect(today.runs.map((r: any) => [r.people, r.got])).toEqual(today.runs.map(() => [0, null]))
    expect(today.lines.filter((l: any) => /fever|waiting/.test(l.text))).toEqual([])
    const titanic = await run(live, 'titanic-chicago'), mars = await run(live, 'mars-denver')
    expect((await live.api('GET', `/api/admin/marketing/runs/${mars.id}`)).data.waiting).toBe(0)
    expect((await live.api('GET', `/api/admin/marketing/runs/${titanic.id}`)).data.fever_sells).toBe(false)
    const day = (await live.api('GET', `/api/admin/marketing/runs/${titanic.id}/places?date=2027-03-11`)).data
    expect(day.slots.map((s: any) => s.fever?.sold ?? 0).filter(Boolean)).toEqual([])
    // the sources belong to orders that are practice themselves
    expect(await number(db, sql`select count(*)::int as n from order_sources s join orders o on o.id = s.order_id where not o.practice`)).toBe(0)
  })
})

describe('when they come', () => {
  it('only into a practice shop with example exhibitions and example sales', async () => {
    for (const settings of [{ practice: false }, { seedSales: false }, { seedExamples: false }]) {
      const { db } = await fresh(settings)
      expect([settings, await counts(db), await db.one(sql`select 1 as x from meta where key = 'example_marketing'`)]).toEqual([settings, NOTHING, undefined])
      expect(await number(db, sql`select count(*)::int as n from runs where (announced and slug <> 'titanic-boston') or kept_slot > 0`)).toBe(0)
    }
  })

  it('into a shop that was in use before: what is there stays as it is, and a tester\'s own orders get no invented source', async () => {
    const shop = await without(), { db } = shop, titanic = await run(shop, 'titanic-chicago'), banksy = await run(shop, 'banksy-london')
    const adult = (await shop.api('GET', '/api/runs/titanic-chicago')).data.tickets.find((t: any) => t.code === 'adult').id
    const testers: string[] = []
    for (const buyer of [{ name: 'Example Guest 5', email: 'tester@example.com' }, { name: 'A Tester', email: 'guest5@example.com' }]) {
      const made = await shop.api('POST', '/api/orders', { run: 'titanic-chicago', access: 'timed', date: '2027-04-02', time: '12:00', tickets: [{ id: adult, qty: 2 }], addons: [], buyer, locale: 'en' })
      expect((await shop.api('POST', `/api/orders/${made.data.token}/pay`, { outcome: 'approve' })).data.status).toBe('paid')
      testers.push(made.data.token)
    }
    // and eight at the desk, by somebody of the staff who typed what the example guests are called
    for (let i = 0; i < 8; i++) {
      const desk = await shop.api('POST', '/api/staff/sales', { run_id: titanic.id, access: 'timed', date: '2027-04-02', time: '13:00', tickets: [{ id: adult, qty: 1 }], buyer: { name: 'Example Guest 5', email: 'guest5@example.com' }, tenders: [{ type: 'cash', tendered: 500_000 }] })
      expect(desk.status).toBe(200)
    }
    testers.push(...(await db.query<{ token: string }>(sql`select token from orders where staff_id is not null`)).map(o => o.token))
    // an older version kept nothing about where they came from, and of a yes to news only the tick
    await db.run(sql`delete from order_sources`)
    await db.run(sql`update orders set marketing = true where token in ${sql.in(testers)}`)
    // but for one of the example orders somebody has asked since then
    await db.run(sql`insert into order_sources (order_id, org_id, heard, heard_at) select id, org_id, 'press', ${NOW} from orders where buyer_name like 'Example Guest %' and channel = 'online' and token not in ${sql.in(testers)} order by number limit 1`)
    const said = await db.one<{ order_id: string }>(sql`select * from order_sources`)
    // somebody has closed a day, made one time smaller and filled another, and said how many places fever sells of the second exhibition, where three days are nearly full
    const day = `/api/admin/marketing/runs/${titanic.id}/places`
    expect((await shop.api('POST', `/api/admin/runs/${titanic.id}/capacity/day`, { date: '2027-03-31', closed: true })).status).toBe(200)
    expect((await shop.api('PUT', day, { kind: 'slot', date: '2027-03-31', time: '15:00', hall: 20, fever: null })).status).toBe(200)
    await db.run(sql`insert into slots (id, run_id, kind, date, time, sold) values ('slt_full', ${titanic.id}, 'slot', '2027-04-01', '14:00', 37) on conflict (run_id, kind, date, time) do update set sold = 37`)
    expect((await shop.api('PUT', `/api/admin/marketing/runs/${banksy.id}`, { fever: { slot: 7 } })).status).toBe(200)
    const full = ['2027-04-01', '2027-04-02', '2027-04-03'].flatMap(date => slotTimesOn(banksy, date).map(time => [newId('slt'), banksy.id, 'slot', date, time, hallOf(banksy, 'slot') - 2]))
    await db.run(sql`insert into slots (id, run_id, kind, date, time, sold) values ${sql.rows(full)} on conflict (run_id, kind, date, time) do update set sold = excluded.sold`)

    const same = ['orders', 'order_items', 'payments', 'tickets', 'orgs', 'exhibitions', 'promo_codes'], before = await rows(db, same)
    const later = await start(db, {}, LATER)
    expect(await rows(db, same)).toEqual(before)
    expect(await counts(db)).toMatchObject({ links: 6, fever_shows: 4, news: 40, waiting: 30, privacy_answers: 300 })
    expect(await number(db, sql`select count(*)::int as n from orders where token in ${sql.in(testers)} and marketing`)).toBe(10)
    expect(await number(db, sql`select count(*)::int as n from order_sources s join orders o on o.id = s.order_id where o.token in ${sql.in(testers)}`)).toBe(0)
    expect(await number(db, sql`select count(*)::int as n from news n join orders o on o.id = n.order_id where o.token in ${sql.in(testers)}`)).toBe(0)
    expect(await db.one(sql`select * from order_sources where order_id = ${said!.order_id}`)).toEqual(said)

    // the links are as old as the example sales they sold; fever's figures are of today
    expect(await number(db, sql`select count(*)::int as n from links l where l.created_at > ${NOW}::timestamptz`)).toBe(0)
    expect(await number(db, sql`select count(*)::int as n from order_sources s join links l on l.campaign = s.campaign join orders o on o.id = s.order_id where o.created_at < l.created_at`)).toBe(0)
    expect(await number(db, sql`select count(*)::int as n from fever_orders where sold_at > ${NOW}::timestamptz`)).toBeGreaterThan(200)

    // its places are found around what was there: none on the closed day, three at the full time, ten of twenty at the small one, and the number somebody had set stays
    const at = async (date: string, time: string) => (await later.api('GET', `${day}?date=${date}`)).data.slots.find((s: any) => s.time === time)
    expect((await later.api('GET', `${day}?date=2027-03-31`)).data.slots.map((s: any) => [s.closed, s.fever.sold]).filter((s: any) => !s[0] || s[1])).toEqual([])
    expect((await at('2027-04-01', '14:00'))).toMatchObject({ hall: 40, booked: 37, capacity: 37, fever: { kept: 3 } })
    expect((await at('2027-04-01', '14:00')).fever.sold).toBeLessThanOrEqual(3)
    expect((await at('2027-03-31', '15:00'))).toMatchObject({ hall: 20, capacity: 10, fever: { kept: 10 } })
    expect((await run(later, 'banksy-london')).kept_slot).toBe(7)
    // nobody has set the smaller numbers at fever for the full days, so the page goes on asking for it; and the examples bring no more than two people there
    const runs = await allRuns(db, later.org), ahead = await soldAhead(db, runs, LATER, true)
    expect((await clashes(db, runs, LATER)).map(c => [c.run_id, c.over])).toEqual(full.map(() => [banksy.id, 5]))
    expect(ahead.filter(s => s.run_id === banksy.id && full.some(f => f[3] === s.date)).length).toBeGreaterThan(3)
    expect(await crowded(db, runs, LATER, ahead)).toEqual([])
    expect((await soldTooMany(db, runs, LATER, ahead)).map(s => [s.run.slug, s.sold - s.kept])).toEqual([['titanic-chicago', 2]])
  })

  it('once, also when two copies of the app start at the same moment', async () => {
    const { db, org } = await without(), said = vi.spyOn(console, 'error').mockImplementation(() => {})
    await Promise.all([start(db), seedExampleMarketing(db, org, NOW), seedExampleMarketing(db, org, NOW)])
    expect(said).not.toHaveBeenCalled()
    expect(await counts(db)).toMatchObject({ links: 6, fever_files: 1, fever_shows: 4, news: 40, waiting: 30, privacy_answers: 300 })
    expect(await number(db, sql`select count(*)::int as n from runs where slug = 'mars-denver'`)).toBe(1)
  })
})

describe('when the usual exhibitions are not there', () => {
  it('others take their place, and with none that is open nothing is written: the next start may find one', async () => {
    const shop = await without(), { db, org } = shop
    await db.run(sql`update runs set status = 'paused' where slug in ('titanic-chicago', 'king-tut-madrid')`)
    const before = await rows(db, ['runs'])
    await db.run(sql`update runs set status = 'paused'`)
    await seedExampleMarketing(db, org, NOW)
    expect([await counts(db), await db.one(sql`select 1 as x from meta where key = 'example_marketing'`)]).toEqual([NOTHING, undefined])
    for (const { id, status } of before.runs.map(r => JSON.parse(r))) await db.run(sql`update runs set status = ${status} where id = ${id}`)
    await seedExampleMarketing(db, org, NOW)
    const sells = (await db.query<{ slug: string }>(sql`select r.slug from fever_shows w join runs r on r.id = w.run_id`)).map(r => r.slug)
    expect(sells.length).toBe(3)
    expect(sells).toContain('banksy-london')
    expect(sells).not.toContain('titanic-chicago')
    expect(await number(db, sql`select count(*)::int as n from fever_shows w join runs r on r.id = w.run_id where r.status <> 'on_sale' or not r.is_example`)).toBe(0)
  })

  it('a coming show of the same name that somebody made is left alone, and then nobody waits for it', async () => {
    const { db, org } = await without()
    await db.run(sql`update runs set slug = 'mars-denver' where slug = (select min(slug) from runs where slug like 'steampunk%')`)
    const before = await rows(db, ['venues', 'ticket_types'])
    await seedExampleMarketing(db, org, NOW)
    expect(await counts(db)).toMatchObject({ links: 6, fever_shows: 4, news: 40, waiting: 0, privacy_answers: 300 })
    expect(await rows(db, ['venues', 'ticket_types'])).toEqual(before)
    expect(await number(db, sql`select count(*)::int as n from runs where announced and slug <> 'titanic-boston'`)).toBe(0)
  })

  it('one small exhibition without any sales is enough', async () => {
    const w = await makeWorld(), now = new Date('2027-03-10T09:00:00Z')
    await seedExampleMarketing(w.db, w.orgId, now)
    expect(await counts(w.db)).toMatchObject({ links: 6, order_sources: 0, fever_files: 1, fever_shows: 2, news: 40, waiting: 30, privacy_answers: 300 })
    expect(await number(w.db, sql`select count(distinct email_key)::int as n from news`)).toBe(40)
    const runs = await allRuns(w.db, w.orgId), only = runs.find(r => r.id === w.runId)!
    expect([only.kept_slot, runs.map(r => r.slug).sort()]).toEqual([2, ['test-show-denver', 'test-show-testville']])
    expect((await soldTooMany(w.db, runs, now, await soldAhead(w.db, runs, now, true))).map(s => [s.sold, s.kept])).toEqual([[4, 2]])
    // a real exhibition is never touched
    const real = await makeWorld()
    await real.db.run(sql`update runs set is_example = false`)
    await seedExampleMarketing(real.db, real.orgId, now)
    expect(await counts(real.db)).toEqual(NOTHING)
  })
})

describe('when they cannot be written', () => {
  it('the shop starts all the same, nothing is half there, and the next start brings them', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {}), { db } = await without()
    await db.run(sql`alter table privacy_answers rename to away`)
    const shop = await start(db)
    expect(said).toHaveBeenCalledWith('[examples]', expect.anything())
    expect((await shop.api('GET', '/api/runs')).data.length).toBeGreaterThan(20)
    await db.run(sql`alter table away rename to privacy_answers`)
    expect(await counts(db)).toEqual(NOTHING)
    expect(await number(db, sql`select count(*)::int as n from runs where (announced and slug <> 'titanic-boston') or kept_slot > 0`)).toBe(0)
    await start(db)
    expect(await counts(db)).toMatchObject({ links: 6, news: 40 })
  })
})

it('any day and any hour will do: a closed day, the last evening of a month, the night the clocks change', async () => {
  // monday in chicago · new year's eve · 14 march 2027, when the clocks change there · 28 march, when they change in europe
  for (const iso of ['2027-01-11T13:00:00Z', '2026-12-31T23:59:30Z', '2027-03-14T07:59:00Z', '2027-03-28T01:00:00Z']) {
    const now = new Date(iso), { db, org } = await fresh({}, now), runs = await allRuns(db, org)
    expect([iso, await counts(db)]).toEqual([iso, expect.objectContaining({ links: 6, fever_shows: 4, news: 40, waiting: 30, privacy_answers: 300 })])
    expect(await clashes(db, runs, now)).toEqual([])
    const many = await soldTooMany(db, runs, now, await soldAhead(db, runs, now, true))
    expect([iso, many.map(s => [s.run.slug, s.sold - s.kept, s.date! > todayIn(s.run.timezone, now)])]).toEqual([iso, [['titanic-chicago', 2, true]]])
    expect(await number(db, sql`select count(*)::int as n from fever_orders where sold_at > got or got > ${now}`)).toBe(0)
  }
})

// one test for each weekday: every one of them makes a shop of its own, and all seven together take a slow machine more than half a minute
it.each(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((day, i) => [day, i] as const))('every example show opens and ends on a day it is open when they are made on a %s', async (_day, i) => {
  // eleven at night in greenwich: already tomorrow in singapore and sydney, afternoon in america
  const now = new Date(Date.UTC(2027, 2, 8 + i, 23)), { db, org } = await fresh({}, now), runs = await allRuns(db, org)
  expect(runs.length).toBe(28)
  expect(runs.flatMap(r => [r.starts_on, r.ends_on].filter(day => !hoursOn(r, day).length).map(day => `${r.slug} ${day}, made on ${todayIn(r.timezone, now)}`))).toEqual([])
  // and the invented sales fit them: ours and fever's
  expect(await number(db, sql`select count(*)::int as n from orders o join runs r on r.id = o.run_id where o.visit_date not between r.starts_on and r.ends_on`)).toBe(0)
  expect(await number(db, sql`select count(*)::int as n from fever_tickets t join fever_orders o on o.id = t.order_id join fever_shows w on w.id = o.show_id join runs r on r.id = w.run_id where t.visit_date not between r.starts_on and r.ends_on`)).toBe(0)
  expect(await clashes(db, runs, now)).toEqual([])
})
