// The report "where sales came from": every order once, under the best answer there is, and the same money as in the other reports.
import { createElement as h, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { SOURCE_KINDS, type LinkInput, type LinkView, type OrderCameFrom, type SourceKind, type SourcesReport } from '../shared/api-marketing'
import type { ChannelsReport } from '../shared/api-ops'
import type { Me } from '../shared/api-staff'
import { createApp } from '../server/app'
import { loadConfig } from '../server/config'
import { openDb, sql, type Db } from '../server/db/index'
import { seedOne } from '../server/db/seed/index'
import { sweepMarketing } from '../server/domain/marketing'
import { cameFrom, linkVisits } from '../server/domain/sources'
import { newId } from '../server/lib/ids'
import { buyer, FIXTURE, makeWorld, OWNER, type World } from './helpers'

// The pages are drawn without a browser: what one asks for while it is drawn is kept, and the server answers it (see draw)
const given = vi.hoisted(() => {
  // the router listens to the back button as soon as it is loaded
  Object.assign(globalThis, { window: { addEventListener() {} }, location: { pathname: '/', search: '' } })
  return { query: '', answers: new Map<string, unknown>(), asked: new Set<string>(), latest: false }
})
vi.mock('../web/lib/router', async original => ({ ...(await original<object>()), useQuery: () => new URLSearchParams(given.query) }))
vi.mock('../web/lib/api', async original => ({ ...(await original<object>()), api: { get: (path: string) => { if (!given.answers.has(path)) given.asked.add(path); return given.answers.get(path) } } }))
vi.mock('../web/lib/hooks', async original => ({
  ...(await original<object>()), useLoad: (load: () => unknown) => { const data = load(); return { data, error: null, loading: data === undefined, reload() {}, set() {} } },
}))
vi.mock('../web/admin/marketing/latest', () => ({ useFeverLatest: (when: boolean) => { given.latest = when; return { busy: false, words: '', again() {} } } }))
import { CameFrom } from '../web/admin/marketing/came-from'
import Sources from '../web/admin/marketing/sources'
import { ToastHost } from '../web/ui/kit'

const SOURCES = '/api/admin/marketing/sources', FEVER = 'https://fever.example/m/1234'
const NOW = new Date('2027-03-10T09:00:00Z')

let w: World
beforeAll(() => { Reflect.deleteProperty(globalThis, 'window') })   // all is loaded now, and with a window around, the database in memory would take this for a browser
beforeEach(async () => { w = await makeWorld(); await w.signIn() })

const ask = async <T>(path: string): Promise<T> => {
  const r = await w.api('GET', path)
  if (r.status !== 200) throw new Error(`${path}: ${JSON.stringify(r.data)}`)
  return r.data
}
const report = (query = '') => ask<SourcesReport>(`${SOURCES}?from=2027-03-01&to=2027-03-10${query && `&${query}`}`)
/** the rows of the first currency, as "kind label: orders tickets money after refunds" */
const lines = (r: SourcesReport, group = 0) => r.groups[group].rows.map(x => `${x.kind} ${x.label}: ${x.orders} ${x.tickets} ${x.stays}`)
const link = async (over: Partial<LinkInput> = {}) => {
  const r = await w.api('POST', '/api/admin/marketing/links', { run_id: w.runId, place: 'poster', detail: null, name: 'tram poster', opens: 'both', fever_url: FEVER, promo: null, ...over })
  if (r.status !== 200) throw new Error(JSON.stringify(r.data))
  return { ...(r.data as LinkView), campaign: (await w.db.one<{ campaign: string }>(sql`select campaign from links where id = ${r.data.id}`))!.campaign }
}
/** an adult's ticket for 20.00 and 1.10 for each, 2.00 fee and tax on both, bought online with the pretend card */
const buy = async (o: { promo?: string; qty?: number; addons?: { id: string; qty: number }[] } = {}) => {
  const guest = w.visitor('10.0.0.8')
  const made = await guest.api('POST', '/api/orders', { run: w.slug, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty: o.qty ?? 1 }], addons: o.addons ?? [], promo: o.promo, buyer, locale: 'en' })
  expect(made.status, JSON.stringify(made.data)).toBe(200)
  expect((await guest.api('POST', `/api/orders/${made.data.token}/pay`, { outcome: 'approve' })).status).toBe(200)
  return (await w.db.one<{ id: string; total: number }>(sql`select id, total from orders where token = ${made.data.token}`))!
}
type Came = Partial<Record<'source' | 'medium' | 'campaign' | 'ad' | 'site' | 'heard', string | null> & { came: boolean }>
/** writes down where the buyer of an order came from, as the store does */
const cameBy = async (order: { id: string }, s: Came) => {
  await w.db.run(sql`delete from order_sources where order_id = ${order.id}`)
  await w.db.run(sql`insert into order_sources (order_id, org_id, came, source, medium, campaign, ad, site, heard)
    values (${order.id}, ${w.orgId}, ${s.came ?? true}, ${s.source ?? null}, ${s.medium ?? null}, ${s.campaign ?? null}, ${s.ad ?? null}, ${s.site ?? null}, ${s.heard ?? null})`)
}
/** an event at fever, matched to an exhibition unless told otherwise */
const event = async (run_id: string | null = w.runId, o: { example?: boolean; ignored?: boolean; orgId?: string } = {}) => {
  const id = newId('fvs')
  await w.db.run(sql`insert into fever_shows (id, org_id, ref, name, run_id, is_example, ignored) values (${id}, ${o.orgId ?? w.orgId}, ${id}, 'an event', ${run_id}, ${o.example ?? false}, ${o.ignored ?? false})`)
  return id
}
interface Sale extends Omit<Came, 'came' | 'heard' | 'ad'> { via?: 'feed' | 'file'; promo?: string; own_shop?: boolean; at?: string; currency?: string; taken?: number; tickets?: number; lines?: number; fee?: number | null; back?: { day: string; amount: number }[]; first?: string; no_amount?: boolean; example?: boolean; orgId?: string }
/** a sale of fever's as settleFever leaves it: the numbers of a booking stand on its first order, and a later one only says which that is */
const fever = async (show: string, s: Sale = {}) => {
  const id = newId('fvo'), later = !!s.first
  await w.db.run(sql`insert into fever_orders (id, org_id, show_id, via, ref, sold_at, currency, source, medium, campaign, site, own_shop, promo, taken, tickets, lines, fee, back, first_id, no_amount, is_example)
    values (${id}, ${s.orgId ?? w.orgId}, ${show}, ${s.via ?? 'feed'}, ${id}, ${s.at ?? '2027-03-09T12:00:00Z'}, ${s.currency ?? 'USD'}, ${s.source ?? null}, ${s.medium ?? null}, ${s.campaign ?? null}, ${s.site ?? null}, ${s.own_shop ?? false}, ${s.promo ?? null},
      ${later ? 0 : s.taken ?? 4000}, ${later ? 0 : s.tickets ?? 2}, ${later ? 0 : s.lines ?? s.tickets ?? 2}, ${s.fee === undefined ? 0 : s.fee}, ${sql.json(s.back ?? [])}, ${s.first ?? null}, ${s.no_amount ?? false}, ${s.example ?? false})`)
  return id
}
const file = async (query = '') => {
  const r = await w.api('GET', `${SOURCES}.csv?from=2027-03-01&to=2027-03-10${query && `&${query}`}`)
  expect(r.status).toBe(200)
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(r.data)
  return { name: r.headers.get('content-disposition'), text, rows: text.trim().split('\r\n').slice(1).map(l => l.split(',')) }
}

describe('our own sales', () => {
  /** a shop set up for practice, with every example exhibition and its invented sales, and somebody signed in */
  async function exampleShop() {
    const db = await openDb({})
    const app = createApp(db, { ...loadConfig({}), seedExamples: true, seedSales: false, ownerEmail: OWNER.email, ownerPassword: OWNER.password }, { now: () => NOW })
    const orgId = await app.ready()
    const caller = async (site: typeof app) => {
      const call = async (method: string, path: string, body?: unknown, cookie = '') => {
        const res = await site.fetch(new Request('http://test' + path, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) }), { ip: '10.0.0.1' })
        if (res.status !== 200) throw new Error(`${path}: ${res.status} ${await res.text()}`)
        return res
      }
      const cookie = (await call('POST', '/api/auth/login', OWNER)).headers.getSetCookie()[0].split(';')[0]
      return async <T>(method: string, path: string, body?: unknown): Promise<T> => await (await call(method, path, body, cookie)).json() as T
    }
    return { db, orgId, call: await caller(app), caller }
  }
  const DAYS = 'from=2027-01-20&to=2027-03-11'
  type Sums = Record<string, { orders: number; tickets: number; taken: number; back: number; stays: number }>
  const ofSources = (r: SourcesReport): Sums => Object.fromEntries(r.groups.map(({ currency, total: { visits: _v, ours, fever, ...total }, rows, more }) => {
    // the lines add up to the total, and every order is either known or stands under one of the reasons
    for (const k of ['orders', 'tickets', 'taken', 'back', 'stays'] as const) expect(rows.reduce((sum, x) => sum + x[k], more?.[k] ?? 0), `${currency} ${k}`).toBe(total[k])
    expect(ours + fever, currency).toBe(total.orders)
    return [currency, total]
  }))
  const ofChannels = (r: ChannelsReport): Sums => Object.fromEntries(r.groups.map(({ currency, total: t }) => [currency, { orders: t.orders, tickets: t.tickets, taken: t.taken, back: t.refunds, stays: t.net }]))
  const added = (a: Sums, b: Sums): Sums => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map(c => {
    const x = a[c] ?? { orders: 0, tickets: 0, taken: 0, back: 0, stays: 0 }, y = b[c] ?? { orders: 0, tickets: 0, taken: 0, back: 0, stays: 0 }
    return [c, { orders: x.orders + y.orders, tickets: x.tickets + y.tickets, taken: x.taken + y.taken, back: x.back + y.back, stays: x.stays + y.stays }]
  }))
  const sorted = (s: Sums) => Object.fromEntries(Object.entries(s).sort(([a], [b]) => a.localeCompare(b)))
  /** gives every order a different kind of answer, or none, and makes two links that some of them belong to: one by its word, one by the code used most */
  async function spread(db: Db, orgId: string) {
    await db.run(sql`insert into order_sources (order_id, org_id, came, source, medium, campaign, ad, site, heard)
      select id, org_id, m = 7, case when m < 3 then 'src' || m end, case when m < 2 then 'mail' end, case m when 0 then 'Of-The-Link' when 1 then 'somebody-elses' end, case when m in (1, 3) then 'google' end,
        case when m in (0, 4, 5) then 'site' || m || '.example' end, case when m in (2, 5, 6) then 'friends' end from (select id, org_id, abs(hashtext(id)) % 10 as m from orders where org_id = ${orgId}) x where m < 9`)
    const code = (await db.one<{ code: string }>(sql`select promo_code as code from orders where promo_code is not null group by promo_code order by count(*) desc, promo_code limit 1`))!.code
    for (const [id, campaign, promo] of [['lnk_word', 'of-the-link', null], ['lnk_code', 'nobody-came-by-this', code]]) {
      await db.run(sql`insert into links (id, org_id, name, place, source, medium, campaign, code, promo) values (${id}, ${orgId}, ${id}, 'poster', 'poster', 'print', ${campaign}, ${id}, ${promo})`)
    }
  }

  it('are the same as by channel, to the cent: for every example exhibition, every currency and all of them, real and practised', async () => {
    const { db, orgId, call, caller } = await exampleShop()
    expect((await call<{ orders: number }>('POST', '/api/admin/ops/example-sales')).orders).toBeGreaterThan(1200)
    const runs = (await call<{ id: string }[]>('GET', '/api/admin/ops/runs')).map(r => r.id)
    expect(runs.length).toBe(28)   // the twenty-four, three more cities, and the one that is only coming soon
    const channels = async (get: typeof call, run: string) => sorted(ofChannels(await get<ChannelsReport>('GET', `/api/admin/ops/reports/channels?${DAYS}&run=${run}`)))
    const mine = async (get: typeof call, run: string, more = '') => sorted(ofSources(await get<SourcesReport>('GET', `${SOURCES}?${DAYS}&run=${run}&seller=ours${more}`)))

    // first as the examples come, with the links and fever's sales that were invented for them, then with every kind of answer
    expect((await db.one<{ n: number }>(sql`select count(*)::int as n from order_sources where campaign is not null`))!.n).toBeGreaterThan(20)
    for (const run of ['', ...runs]) expect(await mine(call, run), run).toEqual(await channels(call, run))
    await db.run(sql`delete from order_sources`)
    await spread(db, orgId)

    const all = await mine(call, '')
    expect(Object.keys(all).length).toBeGreaterThan(5)
    for (const run of ['', ...runs]) expect(await mine(call, run), run).toEqual(await channels(call, run))
    // every kind of answer is in there, both links too
    const kinds = new Set((await call<SourcesReport>('GET', `${SOURCES}?${DAYS}&seller=ours`)).groups.flatMap(g => g.rows.map(r => r.kind)))
    expect([...kinds].sort()).toEqual(['ad', 'heard', 'link', 'site', 'straight', 'unknown', 'words'])

    // the line of an order is the line it is counted on
    const counted = new Map<string, number>(), shown = new Map<string, number>(), add = (to: Map<string, number>, kind: string, label: string, n: number) => to.set(`${kind} ${label}`, (to.get(`${kind} ${label}`) ?? 0) + n)
    for (const g of (await call<SourcesReport>('GET', `${SOURCES}?${DAYS}&seller=ours`)).groups) for (const r of g.rows) add(counted, r.kind, r.label, r.orders)
    for (const { id } of await db.query<{ id: string }>(sql`select id from orders where paid_at is not null and kind <> 'voucher'`)) { const s = (await cameFrom(db, orgId, id))!.source; add(shown, s.kind, s.label, 1) }
    expect(Object.fromEntries([...shown].sort())).toEqual(Object.fromEntries([...counted].filter(([, n]) => n).sort()))

    // some of them were real. While this shop is practising, the two together are what the other report shows
    await db.run(sql`update orders set practice = false where abs(hashtext(number)) % 3 = 0`)
    for (const run of ['', ...runs.slice(0, 6)]) expect(sorted(added(await mine(call, run, '&which=real'), await mine(call, run, '&which=practice'))), run).toEqual(await channels(call, run))
    // and open for real, only the real ones are anywhere
    const live = createApp(db, { ...loadConfig({ PRACTICE_MODE: 'false' }), seedExamples: false }, { now: () => NOW })
    await live.ready()
    const open = await caller(live), real = await mine(open, '')
    expect(Object.values(real).reduce((sum, t) => sum + t.orders, 0)).toBeGreaterThan(300)
    expect(real).toEqual(await mine(call, '', '&which=real'))
    for (const run of ['', ...runs]) {
      expect(await mine(open, run), run).toEqual(await channels(open, run))
      expect(await mine(open, run, '&which=practice'), run).toEqual(await channels(open, run))   // there is no way to see the others any more
    }
  }, 120_000)

  it('count free tickets without money, gift vouchers when they are spent, and money paid back on its own day', async () => {
    const send = async (path: string, body: unknown) => { const r = await w.api('POST', path, body); expect(r.status, JSON.stringify(r.data)).toBe(200); return r.data }
    const atDesk = (qty: number, tenders: unknown[]) => send('/api/staff/sales', { run_id: w.runId, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty }], tenders, buyer })
    await atDesk(2, [{ type: 'comp', reason: 'press night' }])
    expect((await report()).groups[0]).toMatchObject({ total: { orders: 1, tickets: 2, taken: 0, back: 0, stays: 0 }, known: 0, unknown: { desk: 1, online: 0 } })
    const free = (await w.db.one<{ id: string }>(sql`select id from orders`))!.id
    await send(`/api/staff/orders/${free}/refund`, { kind: 'full', reason: 'cannot come' })
    // written down as given back, but it never was money
    expect(await w.db.run(sql`update payments set created_at = '2027-03-09T10:00:00Z' where order_id = ${free} and kind = 'refund' and status = 'succeeded' and amount > 0`)).toBe(1)
    expect((await report()).groups[0].total).toMatchObject({ orders: 1, tickets: 2, taken: 0, back: 0 })

    const gift = await w.visitor('10.0.0.8').api('POST', '/api/voucher-orders', { run: w.slug, amount: 5000, buyer, locale: 'en', recipient_name: 'Example Friend', recipient_email: 'friend@example.com' })
    const { voucher } = (await w.visitor('10.0.0.8').api('POST', `/api/orders/${gift.data.token}/pay`, { outcome: 'approve' })).data
    expect((await report()).groups[0].total).toMatchObject({ orders: 1, taken: 0 })
    await atDesk(1, [{ type: 'voucher', code: voucher.code }])
    expect((await report()).groups[0].total).toMatchObject({ orders: 2, tickets: 3, taken: 2200, back: 0 })

    const order = await buy({ addons: [{ id: w.ids.guide, qty: 1 }] })
    await cameBy(order, { heard: 'poster' })
    await w.db.run(sql`update orders set paid_at = '2027-03-05T10:00:00Z' where id = ${order.id}`)
    await send(`/api/staff/orders/${order.id}/refund`, { kind: 'full', reason: 'cannot come' })
    await w.db.run(sql`update payments set created_at = '2027-03-08T10:00:00Z' where order_id = ${order.id} and kind = 'refund'`)
    const days = async (from: string, to: string) => { const r = await ask<SourcesReport>(`${SOURCES}?from=${from}&to=${to}`), t = r.groups[0]?.rows.find(x => x.kind === 'heard'); return t && [t.orders, t.tickets, t.taken, t.back, t.stays] }
    expect(await days('2027-03-05', '2027-03-05')).toEqual([1, 1, order.total, 0, order.total])
    expect(await days('2027-03-08', '2027-03-08')).toEqual([0, 0, 0, order.total, -order.total])
    expect(await days('2027-03-06', '2027-03-07')).toBeUndefined()
    expect(await days('2027-03-01', '2027-03-10')).toEqual([1, 1, order.total, order.total, 0])
    // money that could not be sent back is still here
    await w.db.run(sql`update payments set status = 'failed' where order_id = ${order.id} and kind = 'refund'`)
    expect(await days('2027-03-01', '2027-03-10')).toEqual([1, 1, order.total, 0, order.total])
    const { total: t } = (await ask<ChannelsReport>('/api/admin/ops/reports/channels?from=2027-03-01&to=2027-03-10')).groups[0]
    expect((await report('seller=ours')).groups[0].total).toMatchObject({ orders: t.orders, tickets: t.tickets, taken: t.taken, back: t.refunds, stays: t.net })
  })

  it('and fever\'s are counted for the day it was at the venue, from its first minute to its last', async () => {
    const show = await event(), order = await buy()
    await cameBy(order, { heard: 'poster' })
    await w.db.run(sql`update orders set practice = false`)
    await w.api('POST', `/api/staff/orders/${order.id}/refund`, { kind: 'full', reason: 'cannot come' })
    const on = async (day: string) => { const { groups } = await ask<SourcesReport>(`${SOURCES}?run=${w.runId}&from=${day}&to=${day}&which=real`); return groups[0].rows.map(r => [r.kind, r.orders, r.back > 0]) }
    for (const [timezone, first, last] of [['Asia/Tokyo', '2027-03-08T15:00:00Z', '2027-03-09T14:59:59Z'], ['America/Los_Angeles', '2027-03-09T08:00:00Z', '2027-03-10T07:59:59Z']]) {
      await w.db.run(sql`update venues set timezone = ${timezone}`)
      for (const at of [first, last]) {
        await w.db.run(sql`update orders set paid_at = ${at}`); await w.db.run(sql`update payments set created_at = ${at}`); await w.db.run(sql`delete from fever_orders`)
        await fever(show, { at })
        expect([await on('2027-03-08'), await on('2027-03-09'), await on('2027-03-10')], `${timezone} ${at}`).toEqual([[], [['heard', 1, true], ['unknown', 1, false]], []])
      }
    }
  })
})

describe('an order stands on one line, under the first answer that fits', () => {
  const place = async (id: string) => { const { source } = await ask<OrderCameFrom>(`/api/admin/marketing/orders/${id}/source`); return [source.kind, source.label, source.link_id, source.heard] }

  it('from the word of our own link down to "we don\'t know"', async () => {
    const word = await link(), code = await link({ name: 'flyer', promo: 'TEST10' })
    const order = await buy({ promo: 'TEST10' })
    const all: Came = { campaign: word.campaign.toUpperCase(), source: 'poster', medium: 'print', ad: 'google', site: 'cityguide.example', heard: 'friends', came: true }
    // each step takes away what decided the last one
    const steps: [Came, SourceKind, string, string | null][] = [
      [{}, 'link', 'tram poster', word.id], [{ campaign: 'winter-search', source: 'google' }, 'link', 'flyer', code.id], [{}, 'words', 'winter-search · google', null], [{ campaign: null }, 'words', 'print · google', null],
      [{ source: null, medium: null }, 'ad', 'an ad on google', null], [{ ad: null }, 'site', 'cityguide.example', null], [{ site: null }, 'heard', 'friends or family', null], [{ heard: null }, 'straight', 'came straight to us', null],
      [{ came: false }, 'unknown', 'we don’t know', null],
    ]
    let now = all
    for (const [i, [change, kind, label, id]] of steps.entries()) {
      now = { ...now, ...change }
      if (i === 2) await w.db.run(sql`update orders set promo_code = null where id = ${order.id}`)
      await cameBy(order, now)
      expect(await place(order.id), `step ${i}`).toEqual([kind, label, id, now.heard ?? null])
      expect(lines(await report()), `step ${i}`).toEqual([`${kind} ${label}: 1 1 ${order.total}`])
    }
    await w.db.run(sql`delete from order_sources`)
    expect(await place(order.id)).toEqual(['unknown', 'we don’t know', null, null])
  })

  it('and at fever the same way, with its own shop before a website', async () => {
    const word = await link(), show = await event()
    await link({ name: 'flyer', promo: 'HOTEL5' })
    const all: Sale = { campaign: word.campaign.toUpperCase(), promo: 'hotel5', source: 'google', medium: 'cpc', own_shop: true, site: 'cityguide.example' }
    const steps: [Sale, string][] = [
      [{}, 'link tram poster'], [{ campaign: 'winter-search' }, 'link flyer'], [{ promo: undefined }, 'words winter-search · google'], [{ campaign: undefined }, 'words cpc · google'], [{ source: undefined, medium: undefined }, 'shop fever’s own shop'],
      [{ own_shop: false }, 'site cityguide.example'], [{ site: undefined }, 'unknown we don’t know'],
    ]
    let now = all
    for (const [i, [change, line]] of steps.entries()) {
      now = { ...now, ...change }
      await w.db.run(sql`delete from fever_orders`)
      await fever(show, { ...now, taken: 100 + i })
      expect(lines(await report()), `step ${i}`).toEqual([`${line}: 1 2 ${100 + i}`])
    }
  })

  it('and lists them in the order of the answers, the largest first, a link that sold nothing too', async () => {
    const a = await link(), b = await link({ name: 'flyer' }), c = await link({ name: 'nobody bought', opens: 'own', fever_url: null }), show = await event()
    for (const s of [{ campaign: a.campaign, taken: 1000 }, { campaign: b.campaign, taken: 2000 }, { campaign: 'x', taken: 5 }, { site: 'a.example' }, { own_shop: true }, {}, {}]) await fever(show, s)
    await w.db.run(sql`insert into link_days (link_id, org_id, page, day, practice, visits) values (${c.id}, ${w.orgId}, 'own', '2027-03-09', false, 7), (${c.id}, ${w.orgId}, 'own', '2027-02-09', false, 70), (${c.id}, ${w.orgId}, 'own', '2027-03-09', true, 700)`)
    expect(lines(await report())).toEqual(['link flyer: 1 2 2000', 'link tram poster: 1 2 1000', 'link nobody bought: 0 0 0', 'words x: 1 2 5', 'site a.example: 1 2 4000', 'shop fever’s own shop: 1 2 4000', 'unknown we don’t know: 2 4 8000'])
    expect((await report()).groups[0].rows[2]).toMatchObject({ visits: 7, why: null, ours: 0, fever: 0 })
    expect((await report()).groups[0].total.visits).toBe(7)
    // the same words in capitals are the same words
    await fever(show, { campaign: 'Winter-Search', source: 'Google', taken: 1 }); await fever(show, { campaign: 'winter-search', source: 'google', taken: 1 })
    expect(lines(await report())[4]).toBe('words winter-search · google: 2 4 2')
  })

  it('and what the buyer said about news stands beside it', async () => {
    const order = await buy(), said = async () => (await ask<OrderCameFrom>(`/api/admin/marketing/orders/${order.id}/source`)).news
    expect(await said()).toBeNull()
    await w.db.run(sql`update orders set marketing = true, created_at = '2026-06-01T12:00:00Z' where id = ${order.id}`)   // from before the words were kept
    expect(await said()).toBe('ticked')
    await w.db.run(sql`insert into guest_words (id, org_id, kind, locale, body) values ('gw_1', ${w.orgId}, 'news', 'en', 'yes please')`)
    await w.db.run(sql`insert into news (id, org_id, email, email_key, locale, order_id, place, words_id, token) values ('nws_1', ${w.orgId}, 'guest@example.com', 'k', 'en', ${order.id}, 'online', 'gw_1', 't1')`)
    expect(await said()).toBe('waiting')
    await w.db.run(sql`update news set confirmed_at = now(), confirmed_by = 'email'`)
    expect(await said()).toBe('on')
    await w.db.run(sql`update news set stopped_at = now(), stopped_by = 'guest'`)
    expect(await said()).toBe('stopped')
    // asked again with another address, and that is what counts
    await w.db.run(sql`insert into news (id, org_id, email, email_key, locale, order_id, place, words_id, token, asked_at) values ('nws_2', ${w.orgId}, 'other@example.com', 'k2', 'en', ${order.id}, 'online', 'gw_1', 't2', now() + interval '1 day')`)
    expect(await said()).toBe('waiting')
    expect((await w.api('GET', '/api/admin/marketing/orders/ord_nowhere/source')).status).toBe(404)
  })

  it('and nothing about news stands beside one whose buyer was not asked, or never pressed yes', async () => {
    const guest = w.visitor('10.0.0.8'), news = (await guest.api('GET', '/api/config')).data.news.en.id
    const start = async () => {
      const { token } = (await guest.api('POST', '/api/orders', { run: w.slug, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty: 1 }], addons: [], buyer, locale: 'en', news })).data
      const { id } = (await w.db.one<{ id: string }>(sql`select id from orders where token = ${token}`))!
      return { token, said: async () => (await ask<OrderCameFrom>(`/api/admin/marketing/orders/${id}/source`)).news }
    }
    /** a month later: a request nobody confirmed is deleted */
    const later = async () => { await sweepMarketing(w.db, new Date(Date.now() + 31 * 864e5)); expect(await w.db.query(sql`select id from news`)).toEqual([]) }
    // ticked, and never paid for
    const left = await start()
    expect(await left.said()).toBeNull()
    await later()
    expect(await left.said()).toBeNull()
    // in Germany, paid for, and the button in our email was never pressed
    await w.db.run(sql`update venues set country = 'DE'`)
    const paid = await start()
    expect((await guest.api('POST', `/api/orders/${paid.token}/pay`, { outcome: 'approve' })).data.status).toBe('paid')
    expect(await paid.said()).toBe('waiting')
    await later()
    expect(await paid.said()).toBeNull()
  })
})

describe('fever\'s sales', () => {
  it('stand beside ours on the line of the same link', async () => {
    const poster = await link(), show = await event(), order = await buy({ qty: 2 })
    await cameBy(order, { campaign: poster.campaign })
    await w.db.run(sql`update orders set practice = false where id = ${order.id}`)
    await fever(show, { campaign: poster.campaign, taken: 3000, tickets: 1, back: [{ day: '2027-03-09', amount: 500 }] })
    await fever(show, { campaign: poster.campaign, taken: 1000, tickets: 1 })
    const row = async (seller: string) => { const { groups } = await report(`seller=${seller}`), r = groups[0].rows[0]; return [r.orders, r.ours, r.fever, r.tickets, r.taken, r.back, r.stays] }
    expect(await row('all')).toEqual([3, 1, 2, 4, order.total + 4000, 500, order.total + 3500])
    expect(await row('ours')).toEqual([1, 1, 0, 2, order.total, 0, order.total])
    expect(await row('fever')).toEqual([2, 0, 2, 2, 4000, 500, 3500])
    expect((await w.api('GET', `${SOURCES}?seller=nobody`)).status).toBe(400)
  })

  it('count a changed booking once, on its first day and with its first words, and money back on the day it went', async () => {
    const show = await event()
    const first = await fever(show, { at: '2027-03-02T12:00:00Z', campaign: 'first-words', taken: 4700, back: [{ day: '2027-03-06', amount: 700 }] })
    await fever(show, { at: '2027-03-08T12:00:00Z', campaign: 'later-words', first })
    expect(lines(await report())).toEqual(['words first-words: 1 2 4000'])
    const on = async (day: string) => { const { groups } = await ask<SourcesReport>(`${SOURCES}?from=${day}&to=${day}`); return groups.flatMap(g => g.rows.map(r => [r.label, r.orders, r.taken, r.back])) }
    const days = async () => [await on('2027-03-02'), await on('2027-03-06'), await on('2027-03-08')]
    expect(await days()).toEqual([[['first-words', 1, 4700, 0]], [['first-words', 0, 0, 700]], []])
    // only its first order is ever read, whatever stands on a later one
    await w.db.run(sql`update fever_orders set lines = 1, tickets = 1, taken = 50, fee = 7, back = '[{"day": "2027-03-08", "amount": 5}]'::jsonb where first_id = ${first}`)
    expect(await days()).toEqual([[['first-words', 1, 4700, 0]], [['first-words', 0, 0, 700]], []])
    expect((await report()).groups[0]).toMatchObject({ fever_fee: 0, total: { orders: 1, tickets: 2, taken: 4700, back: 700 } })
    // one that holds nothing any more is no sale. When money stayed at fever, that is there all the same
    await fever(show, { campaign: 'all-cancelled', lines: 0, tickets: 0, taken: 0 }); await fever(show, { campaign: 'a-fee-stayed', lines: 0, tickets: 0, taken: 300 })
    expect(lines(await report())).toEqual(['words first-words: 1 2 4000', 'words a-fee-stayed: 0 0 300'])
  })

  it('are left out while nobody has said which exhibition they belong to, and the page is told how many. An event that is no business of ours is not', async () => {
    const show = await event(), unsorted = await event(null), ignored = await event(null, { ignored: true })
    const early = await fever(unsorted, { at: '2026-01-05T12:00:00Z' })
    await fever(show); await fever(unsorted); await fever(unsorted, { lines: 0, tickets: 0, taken: 0 }); await fever(unsorted, { first: early }); await fever(ignored, { at: '2027-03-09T23:00:00Z' })
    await w.db.run(sql`update fever_orders set lines = 1 where first_id = ${early}`)   // a booking that was changed is still one
    await fever(await event(null, { example: true }), { example: true })
    const r = await report()
    expect(r.groups[0].total).toMatchObject({ orders: 1 })
    expect(r.fever).toEqual({ newest: '2027-03-09T12:00:00.000Z', newest_day: null, got: null, waiting: 2, feed: false })
    // for one exhibition only its own events count
    const other = await seedOne(w.db, w.orgId, { ...FIXTURE, slug: 'second-show', name: 'Second Show', venue: { ...FIXTURE.venue, city: 'Elsewhere' } }, 1, NOW)
    await fever(await event(other), { taken: 100 })
    expect([(await report(`run=${w.runId}`)).groups[0].total.stays, (await report(`run=${other}`)).groups[0].total.stays, (await report()).groups[0].total.stays]).toEqual([4000, 100, 4100])
  })

  it('come with what fever did not tell, and its own fee stands in no sum', async () => {
    const show = await event()
    await fever(show, { taken: 4000, fee: 450 }); await fever(show, { taken: 1000, fee: 50 }); await fever(show, { taken: 2000, fee: null }); await fever(show, { taken: 0, no_amount: true, fee: null })
    const g = (await report()).groups[0]
    // the one without an amount is told of once: no fee can still be in money that is not there
    expect(g).toMatchObject({ fever_fee: 500, fever_fee_unknown: 1, without_amount: 1, total: { orders: 4, tickets: 8, taken: 7000, stays: 7000 } })
    expect((await report('seller=ours')).groups.flatMap(x => [x.fever_fee, x.fever_fee_unknown, x.without_amount])).toEqual([])
    expect((await report(`seller=ours&run=${w.runId}`)).groups[0]).toMatchObject({ fever_fee: 0, fever_fee_unknown: 0, without_amount: 0, total: { orders: 0 } })
    // it says so only of the sales it shows: not of examples, of other days, of an event that is no business of ours, or of a booking that holds nothing any more
    for (const fee of [null, 70]) {
      const no_amount = fee === null
      await fever(await event(w.runId, { example: true }), { example: true, fee, no_amount }); await fever(await event(w.runId, { ignored: true }), { fee, no_amount })
      await fever(show, { at: '2027-01-02T12:00:00Z', fee, no_amount }); await fever(show, { lines: 0, tickets: 0, taken: 0, fee, no_amount })
    }
    expect((await report()).groups[0]).toMatchObject({ fever_fee: 500, fever_fee_unknown: 1, without_amount: 1, total: { orders: 4, taken: 7000 } })
    const other = await seedOne(w.db, w.orgId, { ...FIXTURE, slug: 'second-show', name: 'Second Show', venue: { ...FIXTURE.venue, city: 'Elsewhere' } }, 1, NOW)
    await fever(await event(other), { fee: 30 }); await fever(await event(other), { fee: null, no_amount: true })
    expect([(await report()).groups[0], (await report(`run=${other}`)).groups[0], (await report(`run=${w.runId}`)).groups[0]].map(x => [x.fever_fee, x.fever_fee_unknown, x.without_amount])).toEqual([[530, 1, 2], [30, 0, 1], [500, 1, 1]])
  })

  it('say how new they are: when fever was last heard, or a file was loaded', async () => {
    expect((await report()).fever).toBeNull()   // a company without fever is not told about it
    await fever(await event())
    // another company in the same database heard from fever later, and has an order that waits
    await w.db.run(sql`insert into orgs (id, slug, name) values ('org_other', 'other', 'Other')`)
    await fever(await event(null, { orgId: 'org_other' }), { orgId: 'org_other', at: '2027-03-09T20:00:00Z' })
    await w.db.run(sql`insert into fever_feed (org_id, last_ok_at) values ('org_other', '2027-03-10T07:20:00Z')`)
    await w.db.run(sql`insert into fever_files (id, org_id, filename, created_at, finished_at) values ('fvf_1', ${w.orgId}, 'a.csv', '2027-03-09T14:59:00Z', '2027-03-09T15:00:00Z'),
      ('fvf_2', ${w.orgId}, 'not finished.csv', '2027-03-09T16:00:00Z', null), ('fvf_3', 'org_other', 'theirs.csv', '2027-03-09T17:00:00Z', '2027-03-09T17:01:00Z')`)
    expect((await report()).fever).toEqual({ got: '2027-03-09T15:00:00.000Z', newest: '2027-03-09T12:00:00.000Z', newest_day: null, waiting: 0, feed: false })
    await w.db.run(sql`insert into fever_feed (org_id, last_ok_at) values (${w.orgId}, '2027-03-10T07:10:00Z')`)
    expect((await report()).fever).toMatchObject({ got: '2027-03-10T07:10:00.000Z', newest: '2027-03-09T12:00:00.000Z', feed: false })
    // the examples were not brought by fever
    await fever(await event(w.runId, { example: true }), { example: true, at: '2027-03-01T12:00:00Z' })
    expect(await report('which=practice')).toMatchObject({ both: true, fever: { newest: '2027-03-01T12:00:00.000Z', got: null } })
  })

  it('can be asked for when the server has fever\'s sign-in, also before the first one is there. Examples cannot', async () => {
    const app = createApp(w.db, { ...loadConfig({ FEVER_USERNAME: 'somebody', FEVER_PASSWORD: 'an-invented-password' }), seedExamples: false }, { now: () => NOW })
    await app.ready()
    const ofFever = async (which: string) => (await (await app.fetch(new Request(`http://test${SOURCES}?which=${which}`, { headers: { cookie: w.jar.header('/api/admin') } }), { ip: '10.0.0.1' })).json() as SourcesReport).fever
    expect([await ofFever('real'), await ofFever('practice')]).toEqual([{ newest: null, newest_day: null, got: null, waiting: 0, feed: true }, null])
    await fever(await event(w.runId, { example: true }), { example: true })
    expect(await ofFever('practice')).toEqual({ newest: '2027-03-09T12:00:00.000Z', newest_day: null, got: null, waiting: 0, feed: false })
  })
})

describe('what is never added together', () => {
  it('different currencies: the busiest first, and for one exhibition its own', async () => {
    const euro = await seedOne(w.db, w.orgId, { ...FIXTURE, slug: 'second-show', name: 'Second Show', venue: { ...FIXTURE.venue, city: 'Elsewhere', country: 'DE', currency: 'EUR' } }, 1, NOW)
    const show = await event(), there = await event(euro), poster = await link()
    await fever(show, { taken: 9000, campaign: poster.campaign }); await fever(there, { currency: 'EUR', taken: 100, campaign: poster.campaign }); await fever(there, { currency: 'EUR', taken: 200 })
    await w.db.run(sql`insert into link_days (link_id, org_id, page, day, visits) values (${poster.id}, ${w.orgId}, 'fever', '2027-03-09', 9)`)
    const sums = async (q = '') => (await report(q)).groups.map(g => [g.currency, g.country, g.total.orders, g.total.stays])
    expect(await sums()).toEqual([['EUR', 'DE', 2, 300], ['USD', 'US', 1, 9000]])
    expect(await sums(`run=${w.runId}`)).toEqual([['USD', 'US', 1, 9000]])
    expect(await sums(`run=${euro}`)).toEqual([['EUR', 'DE', 2, 300]])
    // a word counts for its link also when something else was bought in the end. Its visits stand with the exhibition it was made for
    const visits = async (q: string) => (await report(q)).groups.flatMap(g => g.rows.filter(r => r.kind === 'link').map(r => [g.currency, r.orders, r.visits, r.why]))
    expect(await visits(`run=${euro}`)).toEqual([['EUR', 1, null, 'elsewhere']])
    expect(await visits(`run=${w.runId}`)).toEqual([['USD', 1, 9, 'partly']])
    // fever may sell one exhibition in another currency too: that is a group of its own, behind the exhibition's
    await fever(show, { currency: 'CAD', taken: 1 }); await fever(show, { currency: 'CAD', taken: 1 })
    expect(await sums(`run=${w.runId}`)).toEqual([['USD', 'US', 1, 9000], ['CAD', null, 2, 2]])
    await fever(show, { taken: 1 }); await fever(show, { taken: 1 })
    expect(await sums()).toEqual([['USD', 'US', 3, 9002], ['CAD', null, 2, 2], ['EUR', 'DE', 2, 300]])   // busy is how many bought, not how the money is called
    // an exhibition without a sale has its own currency and nothing in it
    expect(await sums(`run=${euro}&which=practice`)).toEqual([['EUR', 'DE', 0, 0]])
    expect((await report('which=practice')).groups).toEqual([])
    const mine = await buy()   // and what we sold ourselves stands under its own exhibition only
    expect([await sums(`run=${euro}&which=practice`), await sums(`run=${w.runId}&which=practice`)]).toEqual([[['EUR', 'DE', 0, 0]], [['USD', 'US', 1, mine.total]]])
  })

  it('real sales, and what was only practised or invented', async () => {
    const seen = async (q = '') => { const r = await report(q); return [r.which, r.both, r.groups[0]?.total.orders ?? 0] }
    expect(await seen()).toEqual(['practice', false, 0])
    const mine = await buy(), left = await buy()
    // an order nobody has paid is no sale, and an event that is no business of ours has none
    await w.db.run(sql`update orders set practice = false, paid_at = null where id = ${left.id}`)
    await fever(await event(w.runId, { ignored: true }))
    expect(await seen()).toEqual(['practice', false, 1])
    await fever(await event(null))   // nobody has said which exhibition it belongs to: a real sale all the same, and the page has to say that it waits
    expect(await seen()).toEqual(['real', true, 0])
    await w.db.run(sql`update orders set practice = true, paid_at = null`)
    expect(await seen()).toEqual(['real', false, 0])
    await w.db.run(sql`update orders set paid_at = ${NOW} where id = ${mine.id}`)
    await fever(await event()); await fever(await event(w.runId, { example: true }), { example: true, taken: 1 }); await fever(await event(w.runId, { example: true }), { example: true, taken: 1 })
    expect([await seen(), await seen('which=practice'), await seen('which=real')]).toEqual([['real', true, 1], ['practice', true, 3], ['real', true, 1]])
    expect((await w.api('GET', `${SOURCES}?which=both`)).status).toBe(400)
    // open for real, there is nothing to choose any more
    const live = createApp(w.db, { ...loadConfig({ PRACTICE_MODE: 'false' }), seedExamples: false }, { now: () => NOW })
    await live.ready()
    const cookie = w.jar.header('/api/admin')
    for (const q of ['', '&which=practice']) {
      const r = await (await live.fetch(new Request(`http://test${SOURCES}?from=2027-03-01&to=2027-03-10${q}`, { headers: { cookie } }), { ip: '10.0.0.1' })).json() as SourcesReport
      expect([r.which, r.both, r.groups[0].total.orders], q).toEqual(['real', false, 1])
    }
  })

  it('a real sale and the name of an example link: neither by its word nor by its code', async () => {
    const example = await link({ name: 'poster (example)', promo: 'TEST10' })
    await w.db.run(sql`update links set is_example = true`)
    const mine = await buy({ promo: 'TEST10' }), show = await event()
    await cameBy(mine, { campaign: example.campaign, source: 'poster' })
    expect(lines(await report())).toEqual([`link poster (example): 1 1 ${mine.total}`])
    await w.db.run(sql`update orders set practice = false`)
    await fever(show, { campaign: example.campaign }); await fever(show, { promo: 'TEST10' })
    expect(lines(await report()).map(l => l.split(':')[0])).toEqual([`words ${example.campaign}`, `words ${example.campaign} · poster`, 'unknown we don’t know'])
    expect((await ask<OrderCameFrom>(`/api/admin/marketing/orders/${mine.id}/source`)).source).toMatchObject({ kind: 'words', label: `${example.campaign} · poster`, link_id: null })
    // fever's examples do belong to it
    await fever(await event(w.runId, { example: true }), { example: true, campaign: example.campaign })
    expect(lines(await report('which=practice'))).toEqual(['link poster (example): 1 2 4000'])
  })

  it('what belongs to another company in the same database', async () => {
    await w.db.run(sql`insert into orgs (id, slug, name) values ('org_other', 'other', 'Other')`)
    const theirs = await seedOne(w.db, 'org_other', { ...FIXTURE, slug: 'theirs', name: 'Their Show', promos: [], venue: { ...FIXTURE.venue, city: 'Elsewhere' } }, 0, NOW)
    // they have one of everything, real and invented
    for (const example of [false, true]) {
      const show = await event(theirs, { orgId: 'org_other', example })
      await fever(show, { orgId: 'org_other', example, fee: 70 }); await fever(show, { orgId: 'org_other', example, fee: null, no_amount: true })
    }
    const order = await buy(), real = await buy()
    await w.db.run(sql`update orders set org_id = 'org_other', run_id = ${theirs}`); await w.db.run(sql`update orders set practice = false where id = ${real.id}`)
    await w.db.run(sql`insert into links (id, org_id, name, place, source, medium, campaign, code, promo, is_example) values ('lnk_theirs', 'org_other', 'their link', 'poster', 'poster', 'print', 'their-word', 'THEIRS', 'TEST10', false),
      ('lnk_example', 'org_other', 'their example', 'poster', 'poster', 'print', 'their-example', 'THEIRX', null, true)`)
    await w.db.run(sql`insert into link_days (link_id, org_id, page, day, practice, visits) values ('lnk_theirs', 'org_other', 'own', '2027-03-09', true, 5), ('lnk_theirs', 'org_other', 'own', '2027-03-09', false, 5)`)
    await w.db.run(sql`insert into fever_files (id, org_id, filename, finished_at) values ('fvf_1', 'org_other', 'a.csv', '2027-03-09T15:00:00Z')`)
    for (const which of ['real', 'practice']) expect(await report(`which=${which}`)).toMatchObject({ groups: [], fever: null, both: false })
    const mine = await buy({ promo: 'TEST10' })
    await cameBy(mine, { campaign: 'their-word' })
    const NOTES = { fever_fee: 0, fever_fee_unknown: 0, without_amount: 0 }
    expect(await report()).toMatchObject({ which: 'practice', both: false, groups: [NOTES] })
    expect(lines(await report())).toEqual([`words their-word: 1 1 ${mine.total}`])   // their link has our word and our code, and is still theirs
    expect((await w.api('GET', `/api/admin/marketing/orders/${order.id}/source`)).status).toBe(404)
    for (const practice of [false, true]) expect(await linkVisits(w.db, { orgId: w.orgId, runId: null, days: null, practice, seller: 'all', since: null })).toEqual([])
    // nor do their practice sales make a choice for us
    await w.db.run(sql`update orders set practice = false where id = ${mine.id}`)
    expect(await report()).toMatchObject({ which: 'real', both: false, fever: null, groups: [NOTES] })
  })
})

describe('what we do not know', () => {
  it('is told with its reasons, which add up', async () => {
    const show = await event(), old = await buy(), online = await buy(), known = await buy(), desk = await buy(), oldDesk = await buy()
    await w.db.run(sql`update orders set practice = false`)
    await w.db.run(sql`update orders set created_at = '2027-02-01T10:00:00Z' where id in (${old.id}, ${oldDesk.id})`)
    await w.db.run(sql`update orders set channel = 'box_office' where id in (${desk.id}, ${oldDesk.id})`)
    await w.db.run(sql`update orders set created_at = '2027-03-04T10:00:00Z' where id = ${desk.id}`)
    await w.db.run(sql`update orders set created_at = '2027-03-04T10:00:00Z' where id in (${online.id}, ${known.id})`)
    await w.db.run(sql`update meta set value = '"2027-03-01T23:30:00+00:00"' where key = 'sources_since'`)
    await cameBy(known, {}); await cameBy(online, { came: false })
    for (const s of [{}, {}, { own_shop: true }]) await fever(show, s)
    const r = await report(), g = r.groups[0], row = g.rows.find(x => x.kind === 'unknown')!
    expect([g.total.orders, g.known, g.unknown, row.orders]).toEqual([8, 2, { desk: 1, online: 1, before: 2, fever: 2 }, 6])
    expect(r.since).toBe('2027-03-01')
    expect((await report('seller=ours')).groups[0].unknown).toEqual({ desk: 1, online: 1, before: 2, fever: 0 })
    // the day is the venue's own
    await w.db.run(sql`update venues set timezone = 'Asia/Tokyo'`)
    expect([(await report(`run=${w.runId}`)).since, (await report()).since]).toEqual(['2027-03-02', '2027-03-01'])
  })

  it('and among practised sales the day we began to ask is no reason: they reach back further than that', async () => {
    const old = await buy()
    await w.db.run(sql`update orders set created_at = '2020-02-01T10:00:00Z' where id = ${old.id}`)
    expect(await report()).toMatchObject({ which: 'practice', since: null, groups: [{ unknown: { desk: 0, online: 1, before: 0, fever: 0 } }] })
  })
})

describe('how often a link was opened', () => {
  const opened = (id: string, page: 'own' | 'fever', n: number, practice = false) => w.db.run(sql`insert into link_days (link_id, org_id, page, day, practice, visits) values (${id}, ${w.orgId}, ${page}, '2027-03-09', ${practice}, ${n})`)
  const seen = (rows: SourcesReport['groups'][number]['rows']) => Object.fromEntries(rows.filter(r => r.kind === 'link').map(r => [r.label, r.visits === null ? r.why : r.why ? `${r.visits} ${r.why}` : r.visits]))
  const visits = async (q = '') => seen((await report(q)).groups.flatMap(g => g.rows))

  it('stands beside its sales for the page that was asked for, and is no number where nobody can count', async () => {
    const pair = await link({ name: 'pair' }), own = await link({ name: 'own', opens: 'own' }), hotel = await link({ name: 'hotel', opens: 'fever', promo: 'TEST10' }), ad = await link({ name: 'ad', place: 'ad', detail: 'google', opens: 'fever' }), show = await event()
    for (const l of [pair, own, hotel, ad]) await fever(show, { campaign: l.campaign })
    await buy({ promo: 'TEST10' }); await w.db.run(sql`update orders set practice = false`)   // the hotel's code was used with us, though its link opens only fever's page
    await opened(pair.id, 'own', 5); await opened(pair.id, 'fever', 3); await opened(own.id, 'own', 2)
    expect((await report()).both).toBe(false)
    await opened(pair.id, 'own', 90, true)
    expect((await report()).both).toBe(true)   // a visit in practice mode is something to look at too
    // while the shop is practising, a link has the long address for fever: whoever takes that one is in no number
    expect(await visits()).toEqual({ pair: '8 partly', own: 2, hotel: 'straight', ad: 'straight' })
    expect(await visits('seller=fever')).toEqual({ pair: '3 partly', own: 'page', hotel: 'straight', ad: 'straight' })
    expect(await visits('seller=ours')).toEqual({ pair: 5, own: 2, hotel: 'page' })
    expect(await visits('which=practice')).toEqual({ pair: '90 partly' })
    expect((await report()).groups[0].total.visits).toBe(10)
    // open for real, a short address leads to fever and is counted, but for an online ad
    const live = createApp(w.db, { ...loadConfig({ PRACTICE_MODE: 'false' }), seedExamples: false }, { now: () => NOW })
    await live.ready()
    await opened(hotel.id, 'fever', 1)
    await w.db.run(sql`update link_days set day = '2027-02-01' where link_id = ${hotel.id}`)   // on another day: on these days nobody opened it, and that is known
    const r = await (await live.fetch(new Request(`http://test${SOURCES}?from=2027-03-01&to=2027-03-10`, { headers: { cookie: w.jar.header('/api/admin') } }), { ip: '10.0.0.1' })).json() as SourcesReport
    expect(seen(r.groups[0].rows)).toEqual({ pair: 8, own: 2, hotel: 0, ad: 'straight' })
  })

  it('and one to the front page that sold nothing stands with the busiest currency, or alone', async () => {
    const front = await link({ run_id: null, name: 'front' })
    await opened(front.id, 'own', 4, true)
    expect((await report()).groups.map(g => [g.currency, g.rows.map(r => [r.label, r.visits, r.orders]), g.total.orders])).toEqual([['USD', [['front', 4, 0]], 0]])
    expect((await report(`run=${w.runId}`)).groups[0].rows).toEqual([])
    const euro = await seedOne(w.db, w.orgId, { ...FIXTURE, slug: 'second-show', name: 'Second Show', venue: { ...FIXTURE.venue, city: 'Elsewhere', country: 'DE', currency: 'EUR' } }, 1, NOW)
    await fever(await event(euro, { example: true }), { example: true, currency: 'EUR' })
    expect((await report()).groups.map(g => [g.currency, g.rows.map(r => r.label)])).toEqual([['EUR', ['front', 'we don’t know']]])
  })
})

describe('a long report', () => {
  it('shows the 200 largest lines and adds up the rest, but never hides who came straight to us, and what we do not know', async () => {
    const show = await event()
    await w.db.run(sql`insert into fever_orders (id, org_id, show_id, via, ref, sold_at, currency, campaign, taken, tickets, lines, fee)
      select 'fvo_' || i, ${w.orgId}, ${show}, 'feed', 'r' || i, '2027-03-09T12:00:00Z', 'USD', 'words-' || i, 1000 + i, 1, 1, 0 from generate_series(1, 248) i`)
    await fever(show, { taken: 1, tickets: 1, fee: 0 }); await fever(show, { taken: 1, tickets: 1, own_shop: true })
    await fever(show, { taken: 5000, tickets: 1, site: 'large.example' }); await fever(show, { taken: 5, tickets: 1, site: 'small.example' })   // the largest are the largest of every kind, not of the one that stands first
    const g = (await report()).groups[0]
    expect([g.rows.length, g.more]).toEqual([200, { rows: 52, orders: 52, tickets: 52, taken: 51 * 1000 + 1326 + 5, back: 0, stays: 51 * 1000 + 1326 + 5 }])
    expect([g.rows[0].label, ...g.rows.slice(-4).map(r => r.label)]).toEqual(['words-248', 'words-52', 'large.example', 'fever’s own shop', 'we don’t know'])
    expect(g.total).toMatchObject({ orders: 252, taken: 248 * 1000 + 248 * 249 / 2 + 5007 })
    expect(g.known).toBe(251)
    const { rows } = await file()
    expect(rows).toHaveLength(252)
    expect(rows.reduce((sum, r) => sum + Math.round(Number(r[9]) * 100), 0)).toBe(g.total.stays)
  })
})

describe('the file', () => {
  it('has the numbers of the page: every column can be added up, and what sold through both sellers has two rows', async () => {
    const poster = await link(), order = await buy({ qty: 2 }), show = await event(), euro = await seedOne(w.db, w.orgId, { ...FIXTURE, slug: 'second-show', name: 'Second Show', venue: { ...FIXTURE.venue, city: 'Elsewhere', country: 'DE', currency: 'EUR' } }, 1, NOW)
    await cameBy(order, { campaign: poster.campaign })
    await w.db.run(sql`update orders set practice = false`)
    await fever(show, { campaign: poster.campaign, taken: 3000, tickets: 1, fee: 300, back: [{ day: '2027-03-09', amount: 3500 }] }); await fever(show); await fever(await event(euro), { campaign: poster.campaign, currency: 'EUR', taken: 700 })
    await fever(show, { campaign: 'last-year', at: '2026-12-01T12:00:00Z', back: [{ day: '2027-03-09', amount: 500 }] })   // sold on another day, paid back on one of these
    await w.db.run(sql`insert into link_days (link_id, org_id, page, day, visits) values (${poster.id}, ${w.orgId}, 'own', '2027-03-09', 11)`)
    const { name, text, rows } = await file(), page = await report()
    expect(name).toBe('attachment; filename="where-sales-came-from-2027-03-01-2027-03-10.csv"')
    expect(text.split('\r\n')[0]).toBe('\uFEFFwhere from,kind,seller,currency,visits,orders,tickets,taken,paid back,after refunds')
    const m = (n: number) => (n / 100).toFixed(2)
    expect(rows).toEqual([
      ['tram poster', 'your links', 'ours', 'USD', '11', '1', '2', m(order.total), '0.00', m(order.total)], ['tram poster', 'your links', 'fever', 'USD', '', '1', '1', '30.00', '35.00', '-5.00'],
      ['last-year', 'other links and ads', 'fever', 'USD', '', '0', '0', '0.00', '5.00', '-5.00'],
      ['we don’t know', 'we don’t know', 'fever', 'USD', '', '1', '2', '40.00', '0.00', '40.00'], ['tram poster', 'your links', 'fever', 'EUR', '', '1', '2', '7.00', '0.00', '7.00'],
    ])
    for (const g of page.groups) {
      const sum = (i: number) => rows.filter(r => r[3] === g.currency).reduce((s, r) => s + Math.round(Number(r[i]) * 100), 0)
      expect([sum(5) / 100, sum(6) / 100, sum(7), sum(8), sum(9)], g.currency).toEqual([g.total.orders, g.total.tickets, g.total.taken, g.total.back, g.total.stays])
    }
    expect(await w.db.query(sql`select action, entity, detail from audit_log where action = 'sources.downloaded'`)).toEqual([{ action: 'sources.downloaded', entity: null, detail: { from: '2027-03-01', to: '2027-03-10', rows: 5 } }])
  })

  it('says in its name when it holds practised sales, and lists a link that was only opened', async () => {
    const poster = await link()
    await w.db.run(sql`insert into link_days (link_id, org_id, page, day, practice, visits) values (${poster.id}, ${w.orgId}, 'own', '2027-03-09', true, 3)`)
    const { name, rows } = await file()
    expect(name).toBe('attachment; filename="where-sales-came-from-practice-2027-03-01-2027-03-10.csv"')
    expect(rows).toEqual([['tram poster', 'your links', '', 'USD', '3', '0', '0', '0.00', '0.00', '0.00']])
  })

  it('starts no formula in a spreadsheet, neither from the name of a link nor from the words of a stranger', async () => {
    const show = await event(), bad = await link({ name: '=HYPERLINK("https://elsewhere.example","tram")' })
    for (const s of [{ campaign: bad.campaign }, { campaign: '=1+1' }, { campaign: '@sum(a1)', source: '+x' }, { campaign: '-2+3' }, { site: '＝1' }]) await fever(show, s)
    const { text } = await file()
    const first = text.trim().split('\r\n').slice(1).map(l => l.replace(/^"/, '')[0])
    expect(first).toEqual(['\'', '\'', '\'', '\'', '\''])
    expect(text).toContain('"\'=HYPERLINK(""https://elsewhere.example"",""tram"")",your links')
  })
})

describe('the companies whose ad trackers are set up', () => {
  it('are named, because they count fewer sales than we do', async () => {
    expect((await report()).trackers).toEqual([])
    await w.db.run(sql`update orgs set settings = settings || '{"trackers": {"google": "G-ABCDEF1234", "google_ads": "AW-123456789", "meta": "1234567890"}}'::jsonb where id = ${w.orgId}`)
    const app = createApp(w.db, { ...loadConfig({ AD_TRACKERS: 'google,meta' }), seedExamples: false }, { now: () => NOW })
    await app.ready()
    const r = await (await app.fetch(new Request(`http://test${SOURCES}`, { headers: { cookie: w.jar.header('/api/admin') } }), { ip: '10.0.0.1' })).json() as SourcesReport
    expect(r.trackers).toEqual(['google', 'meta'])
  })
})

describe('the page, as a manager sees it', () => {
  /** words that only somebody in marketing knows, and "stays", which would sound as if this were the company's to keep */
  const JARGON = /\b(utm\w*|medium|attribution|last click|conversions?|pixels?|tags?|containers?|consent|opt-?in|feeds?|sync\w*|endpoints?|tokens?|api|allotments?|overrides?|mapping|stays)\b/i
  const words = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, '\'').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
  /** draws a page as a browser would: whatever it asks for, the server answers */
  const draw = async (page: ReactElement, query = '', get: (path: string) => Promise<unknown> = ask): Promise<string> => {
    given.query = query; given.answers.clear()
    for (let round = 0; round < 5; round++) {
      given.asked.clear()
      const html = renderToStaticMarkup(h(ToastHost, null, page)).replace(/<div class="toasts".*$/, '')
      if (!given.asked.size) { expect(words(html), query).not.toMatch(JARGON); return html }
      for (const path of given.asked) given.answers.set(path, await get(path))
    }
    throw new Error('the page never stops asking')
  }
  const page = (query = '', get?: (path: string) => Promise<unknown>) => draw(h(Sources, { me: {} as Me, rest: '' }), query, get)
  /** the lines of the table, one text each */
  const table = (html: string) => [...html.matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map(m => words(m[1]).trim())
  const visited = (l: { id: string }, n: number, day = '2027-03-09') => w.db.run(sql`insert into link_days (link_id, org_id, page, day, visits) values (${l.id}, ${w.orgId}, 'own', ${day}, ${n})`)

  it('has one line for each answer, the reasons why some are not known, and no nought where nobody can count', async () => {
    const poster = await link(), hotel = await link({ name: 'Hotel Lobby', opens: 'fever' }), old = await buy(), desk = await buy(), mine = await buy({ qty: 2 }), show = await event()
    await buy()   // online, and nobody knows where from
    await cameBy(mine, { campaign: poster.campaign })
    await w.db.run(sql`update orders set practice = false`)
    await w.db.run(sql`update orders set channel = 'box_office' where id = ${desk.id}`)
    await w.db.run(sql`update orders set created_at = '2027-02-01T10:00:00Z' where id = ${old.id}`)
    await w.db.run(sql`update meta set value = '"2026-03-01T12:00:00+00:00"' where key = 'sources_since'`)
    await fever(show, { campaign: poster.campaign, taken: 3000 }); await fever(show, { campaign: hotel.campaign }); await fever(show); await fever(show); await fever(show, { site: 'cityguide.example', taken: 1000, back: [{ day: '2027-03-09', amount: 1500 }] })
    await visited(poster, 1100)
    const html = await page()
    expect(table(html)).toEqual([
      'where from visits orders tickets after refunds', 'your links', 'tram poster 1 ours · 1 at fever people also go straight to fever: we cannot count those visits 1,100 2 4 $78.40', 'Hotel Lobby people go straight to fever: we cannot count those visits — 1 2 $40',
      'other websites', 'cityguide.example — 1 2 -$5', 'we don’t know 3 ours · 2 at fever — 5 7 $152.60',
      '1 at our desk, our kiosk or in group bookings: nobody asked, or no answer. 2 on our website: the visitor did not say yes to being remembered. 2 at fever: they came without a word.', 'everything 1,100 9 15 $266',
    ])
    expect(words(html)).toContain('we know where 4 of 9 orders came from. 9 orders 15 tickets $281 money from guests $15 paid back $266 after refunds 4 orders with us · 5 at fever')
    await w.db.run(sql`update meta set value = '"2027-03-01T12:00:00+00:00"' where key = 'sources_since'`)
    await w.db.run(sql`update orders set created_at = '2027-03-04T10:00:00Z' where id <> ${old.id}`)
    expect(table(await page())[7]).toContain('1 was made before we began to ask, on 1 Mar 2027.')
    // the name of a link leads to its page, and keeps its capitals
    expect(html).toContain(`<a href="/admin/links/${hotel.id}" class="strong keep">Hotel Lobby</a>`)
    // with nothing but links nobody can count, the sum is no nought either
    expect(table(await page('from=2027-03-08&seller=fever')).at(-1)).toBe('everything — 5 10 $145')
    // but on a day when nobody opened it, a link to our own page has one: there every visit is counted
    expect(table(await page('seller=ours&from=2027-03-10&to=2027-03-10')).filter(l => /^(tram|everything)/.test(l))).toEqual(['tram poster 0 1 2 $48.40', 'everything 0 4 5 $121'])
    await fever(await event(w.runId, { example: true }), { example: true })   // now there are invented sales too, and the page of the link shows the same kind as this one
    expect(await page()).toContain(`<a href="/admin/links/${hotel.id}?which=real" class="strong keep">Hotel Lobby</a>`)
  })

  it('draws a line of every kind there is, each under its heading, so that no order is missing in the table', async () => {
    const poster = await link({ opens: 'own' }), show = await event()
    for (const s of [{ campaign: poster.campaign }, { ad: 'google' }, { heard: 'friends' }, {}]) await cameBy(await buy(), s)
    await w.db.run(sql`update orders set practice = false`)
    for (const s of [{ campaign: 'winter-search', source: 'google' }, { site: 'cityguide.example' }, { own_shop: true }, {}]) await fever(show, s)
    expect((await report()).groups[0].rows.map(r => r.kind)).toEqual([...SOURCE_KINDS])
    const drawn = table(await page()).slice(1)
    expect(drawn.map(l => l.replace(/ (—|0) \d.*$/, ''))).toEqual([
      'your links', 'tram poster', 'other links and ads', 'winter-search · google', 'an ad on google', 'other websites', 'cityguide.example', 'fever’s own shop', 'what guests told us', 'friends or family',
      'came straight to us', 'we don’t know', '1 at fever: they came without a word.', 'everything',
    ])
    expect(drawn.at(-1)).toBe('everything 0 8 12 $256.80')
    expect((await file()).rows.map(r => r[1])).toEqual(['your links', 'other links and ads', 'other links and ads', 'other websites', 'other websites', 'what guests told us', 'came straight to us', 'we don’t know'])   // the file calls them the same
  })

  it('speaks of fever only when its sales are in the numbers, and says what is and what is not in the money', async () => {
    const show = await event()
    await buy(); await w.db.run(sql`update orders set practice = false`)
    const OURS = 'our own booking fee and tax are in it.', SHARE = 'fever also keeps a share of each ticket. it does not tell us how much, so it is still in this money. fever has not told us whether tax is in its prices.'
    const text = async (seller = '') => words(await page(seller && `seller=${seller}`))
    expect(await text()).toContain(OURS)
    expect((await text()).replace('our own sales fever', '')).not.toMatch(/fever/)
    expect(await text()).toContain('then what they told us.')
    await fever(show, { fee: 450 })
    expect(await text()).toContain(`${OURS} fever’s own booking fee is not in it: it was $4.50 on these days. ${SHARE} tickets that were paid back later are still counted on the day they were sold.`)
    expect(await text()).toContain('our own free tickets are counted here, without money. fever’s invitations are not.')
    // an order that brings no money is told of once. It is without an amount too when it was paid in euros and the exhibition is priced in dollars
    await fever(show, { fee: null, no_amount: true, taken: 0 })
    expect(await text()).toContain(`it was $4.50 on these days. ${SHARE} 1 fever order came without an amount, or was paid in another currency than the exhibition’s, so it adds tickets here but no money.`)
    await fever(show, { fee: null })
    expect(await text()).toContain('it was $4.50 on these days. for 1 other order nobody told us how much it was, so it may still be in its money.')
    await fever(show, { fee: null, no_amount: true, taken: 0 }); await fever(show, { fee: null })
    expect(await text('fever')).toContain('2 fever orders came without an amount, or were paid in another currency than the exhibition’s, so they add tickets here but no money.')
    expect(await text('fever')).toContain('for 2 other orders nobody told us how much it was, so it may still be in their money.')
    expect(await text('fever')).not.toMatch(/our own booking fee|gift vouchers|our own free tickets|what they told us/)
    expect(await text('fever')).toContain('fever’s invitations are not counted here.')
    expect(await text('ours')).not.toMatch(/fever (also|has)|fever’s|at fever/)
    await w.db.run(sql`update fever_orders set fee = null`)
    expect(await text()).toContain('fever’s own booking fee may still be in it: for 3 orders nobody told us how much it was.')
    await w.db.run(sql`update fever_orders set fee = 0`)
    expect(await text()).toContain(`fever’s own booking fee is not in it. ${SHARE}`)
  })

  it('says how far fever\'s figures reach and what waits, and asks for newer ones by itself when they are older than an hour', async () => {
    expect(words(await page('seller=fever'))).toMatch(/there are no fever sales here yet\. bring them in on the fever page \. no sales on these days\. $/)
    const unsorted = await event(null)
    await fever(await event()); await fever(unsorted)
    expect(words(await page())).toMatch(/the newest sale at fever was made on \d+ Mar 2027, \d\d:\d\d \(your clock\)\. 1 fever order is in no report yet: say which exhibition it belongs to\. sort them out/)
    await fever(unsorted)
    await w.db.run(sql`insert into fever_files (id, org_id, filename, finished_at) values ('fvf_1', ${w.orgId}, 'a.csv', '2027-03-09T15:00:00Z')`)
    expect(words(await page())).toMatch(/fever’s figures are from \d+ Mar 2027, \d\d:\d\d \(your clock\)\. the newest sale in them was made on \d+ Mar 2027, \d\d:\d\d \(your clock\)\. 2 fever orders are in no report yet: say which exhibition they belong to\./)
    expect(words(await page('seller=ours'))).not.toMatch(/fever’s figures|in no report yet/)
    // a list that has only days: its sales stand at noon at the venue, and nobody told us that it was noon
    await fever(await event(), { via: 'file', at: '2027-03-10T12:00:00Z' })
    expect(words(await page())).toContain('. the newest sale in them was made on 10 Mar 2027. 2 fever orders')
    await fever(await event(), { via: 'file', at: '2027-03-10T12:01:00Z' })
    expect(words(await page())).toMatch(/the newest sale in them was made on \d+ Mar 2027, \d\d:01 \(your clock\)\. 2 fever orders/)
    const asks = async (got: number | null, feed = true, query = '') => { await page(query, async path => { const r = await ask<any>(path); return r.fever ? { ...r, fever: { ...r.fever, feed, newest: null, got: got && new Date(Date.now() - got * 60_000).toISOString() } } : r }); return given.latest }
    expect([await asks(61), await asks(59), await asks(null), await asks(61, false), await asks(61, true, 'seller=ours')]).toEqual([true, false, true, false, false])
    const silent = async (got: string | null) => words(await page('', async path => { const r = await ask<any>(path); return r.fever ? { ...r, fever: { ...r.fever, feed: true, newest: null, waiting: 0, got } } : r }))
    expect(await silent(null)).toContain('fever has not sent us anything yet.')
    expect(await silent('2027-03-09T15:00:00Z')).toMatch(/fever’s figures are from [^.]*\. there is no sale in them yet\./)
  })

  it('shows one currency at a time, offers a choice only where there is one, and gives the file of what it shows', async () => {
    const file = (html: string) => html.match(/href="([^"]*sources\.csv[^"]*)"[^>]*class="btn primary"/)![1].replace(/&amp;/g, '&')
    const nothing = await page()
    expect(words(nothing)).toMatch(/no sales on these days\. $/)
    expect(words(nothing)).not.toMatch(/practice|real sales/)
    expect(nothing.match(/class="btn[^"]*primary/g)).toHaveLength(1)
    await buy()
    expect(words(await page())).toContain('these are practice sales and examples, not real ones.')
    expect(words(await page())).not.toContain('real sales')
    const euro = await seedOne(w.db, w.orgId, { ...FIXTURE, slug: 'second-show', name: 'Second Show', venue: { ...FIXTURE.venue, city: 'Elsewhere', country: 'DE', currency: 'EUR' } }, 1, NOW)
    await fever(await event(euro), { currency: 'EUR', taken: 700 }); await fever(await event(euro), { currency: 'EUR', taken: 800 }); await fever(await event(), { taken: 900 })
    const html = await page()
    expect(words(html)).toMatch(/real sales practice and examples .*EUR €15 USD \$9 each currency is added up on its own\. amounts in different currencies are never added together\. we know where 0 of 2 orders came from\./)
    expect(words(html)).not.toContain('these are practice sales')
    expect(words(await page('cur=USD'))).toContain('we know where 0 of 1 order came from.')
    expect(words(await page(`run=${euro}`))).not.toContain('each currency is added up on its own')
    expect(file(html)).toBe(`${SOURCES}.csv?from=2027-02-25&to=2027-03-10&seller=all&which=real`)
    expect(file(await page(`run=${euro}&seller=fever&which=practice&from=2027-03-01`))).toBe(`${SOURCES}.csv?run=${euro}&from=2027-03-01&to=2027-03-10&seller=fever&which=practice`)
    // open for real, an address that still asks for practice sales gets the real ones, and no choice
    const live = createApp(w.db, { ...loadConfig({ PRACTICE_MODE: 'false' }), seedExamples: false }, { now: () => NOW })
    await live.ready()
    const open = await page('which=practice', async path => await (await live.fetch(new Request(`http://test${path}`, { headers: { cookie: w.jar.header('/api/admin') } }), { ip: '10.0.0.1' })).json())
    expect(words(open)).not.toMatch(/practice/)
    expect(file(open)).toContain('which=real')
  })

  it('names the lines it left out, and the companies that count fewer sales, but not beside practice sales', async () => {
    const show = await event()
    await w.db.run(sql`insert into fever_orders (id, org_id, show_id, via, ref, sold_at, currency, campaign, taken, tickets, lines, fee)
      select 'fvo_' || i, ${w.orgId}, ${show}, 'feed', 'r' || i, '2027-03-09T12:00:00Z', 'USD', 'words-' || i, 1000 + i, 1, 1, 0 from generate_series(1, 203) i`)
    expect(table(await page()).slice(-2)).toEqual(['and 3 smaller lines — 3 3 $30.06', 'everything — 203 203 $2,237.06'])
    const says = async (trackers: string[], query = '') => words(await page(query, async path => { const r = await ask<any>(path); return r.groups ? { ...r, trackers } : r }))
    expect(await says(['google', 'meta', 'tiktok'])).toContain('google, meta and tiktok count fewer sales than this page. they only see guests who said yes.')
    expect(await says(['google', 'meta'])).toContain('google and meta count fewer')
    expect(await says(['google'])).toContain('google counts fewer sales than this page. it only sees guests who said yes.')
    for (const text of [await says([]), await says(['google'], 'seller=fever')]) expect(text).not.toContain('fewer sales than')
    await buy()
    expect(await says(['google'], 'which=practice')).not.toContain('fewer sales than')
  })

  it('and on an order it is two lines, which stay away when there is no answer', async () => {
    const poster = await link({ name: 'Tram Poster' }), order = await buy(), lines = (get?: (path: string) => Promise<unknown>) => draw(h(CameFrom, { orderId: order.id }), '', get)
    expect(words(await lines())).toBe(' came from we don’t know ')
    await cameBy(order, { campaign: poster.campaign, heard: 'friends' })
    expect(await lines()).toBe(`<dt>came from</dt><dd><a href="/admin/links/${poster.id}" class="keep">Tram Poster</a> · they said: friends or family</dd>`)
    await cameBy(order, { heard: 'friends' })
    expect(words(await lines())).toBe(' came from friends or family ')   // said once, not twice
    for (const [news, says] of [['on', 'on the news list'], ['waiting', 'waiting for their yes'], ['stopped', 'stopped the news'], ['ticked', 'said yes to news, before the words were kept']]) {
      expect(words(await lines(async path => ({ ...await ask<object>(path), news })))).toBe(` came from friends or family news ${says} `)
    }
    for (const answer of [null, {}, { source: null, news: 'on' }]) expect(await lines(async () => answer)).toBe('')
  })
})
