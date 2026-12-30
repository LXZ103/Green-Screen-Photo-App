// Named links: what happens when somebody opens one, what the back office shows about them, and the codes to print.
import { inflateSync } from 'node:zlib'
import jsQR from 'jsqr'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LinkInput, LinkPlace, LinksPage, LinkView } from '../shared/api-marketing'
import type { Me } from '../shared/api-staff'
import { createApp } from '../server/app'
import { loadConfig } from '../server/config'
import { sql } from '../server/db/index'
import { seedOne } from '../server/db/seed/index'
import { createStaff } from '../server/domain/auth'
import { newId } from '../server/lib/ids'
import { buyer, FIXTURE, makeWorld, OWNER, type World } from './helpers'

// The pages are drawn without a browser: what one asks for while it is drawn is kept, and the server answers it (see draw)
const given = vi.hoisted(() => {
  // the router listens to the back button as soon as it is loaded
  Object.assign(globalThis, { window: { addEventListener() {} }, location: { pathname: '/', search: '' } })
  return { query: '', answers: new Map<string, unknown>(), asked: new Set<string>() }
})
vi.mock('../web/lib/router', async original => ({ ...(await original<object>()), useQuery: () => new URLSearchParams(given.query) }))
vi.mock('../web/lib/api', async original => ({ ...(await original<object>()), api: { get: (path: string) => { if (!given.answers.has(path)) given.asked.add(path); return given.answers.get(path) } } }))
vi.mock('../web/lib/hooks', async original => ({
  ...(await original<object>()), useLoad: (load: () => unknown) => { const data = load(); return { data, error: null, loading: data === undefined, reload() {}, set() {} } },
}))
import Links from '../web/admin/marketing/links'
import { ToastHost } from '../web/ui/kit'

const LINKS = '/api/admin/marketing/links'
const FEVER = 'https://fever.example/m/1234'
const PHONE = { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' }

let w: World
beforeAll(() => { Reflect.deleteProperty(globalThis, 'window') })   // all is loaded now, and with a window around, the database in memory would take this for a browser
beforeEach(async () => { w = await makeWorld(); await w.signIn() })
afterEach(() => { vi.restoreAllMocks() })

const input = (over: Partial<LinkInput> = {}): LinkInput => ({ run_id: w.runId, place: 'poster', detail: null, name: 'tram poster', opens: 'own', fever_url: null, promo: null, ...over })
const ask = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
  const r = await w.api(method, path, body)
  if (r.status !== 200) throw new Error(`${method} ${path}: ${JSON.stringify(r.data)}`)
  return r.data
}
const make = (over: Partial<LinkInput> = {}) => ask<LinkView>('POST', LINKS, input(over))
const both = (over: Partial<LinkInput> = {}) => make({ opens: 'both', fever_url: FEVER, ...over })
/** the part of an address behind the site's name */
const path = (address: string | null) => address!.replace('http://test', '')
/** somebody opens an address, with a phone of their own */
const open = (address: string | null, headers: Record<string, string> = {}, ip = '10.0.0.9', method = 'GET') => w.visitor(ip).api(method, path(address), undefined, { ...PHONE, ...headers })
const leadsTo = async (address: string, headers?: Record<string, string>) => { const r = await open(address, headers); return [r.status, r.headers.get('location')] }
const visits = (id: string) => w.db.query<{ page: string; day: string; practice: boolean; visits: number }>(sql`select page, day, practice, visits from link_days where link_id = ${id} order by page desc, day, practice`)
const counted = async (id: string) => (await visits(id)).reduce((sum, d) => sum + d.visits, 0)
/** the same shop, open for real */
const live = async () => {
  const app = createApp(w.db, { ...loadConfig({ PRACTICE_MODE: 'false' }), seedExamples: false }, { now: () => new Date('2027-03-10T09:00:00Z') })
  await app.ready()
  const call = async (method: string, path: string, headers: Record<string, string> = {}, body?: unknown) => {
    const res = await app.fetch(new Request('http://test' + path, { method, headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }), { ip: '10.0.0.7' })
    return { status: res.status, headers: res.headers, data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.arrayBuffer() }
  }
  const cookie = (await call('POST', '/api/auth/login', {}, OWNER)).headers.getSetCookie()[0].split(';')[0]
  return { open: (address: string | null) => call('GET', path(address), PHONE), get: async (path: string) => (await call('GET', path, { cookie })).data }
}

/** an event at fever, matched to an exhibition unless told otherwise, and a sale of it as settleFever leaves it: the numbers stand on the first order of a booking */
const event = async (run_id: string | null = w.runId, o: { orgId?: string; is_example?: boolean; ignored?: boolean } = {}) => {
  const id = newId('fvs')
  await w.db.run(sql`insert into fever_shows (id, org_id, ref, name, run_id, is_example, ignored) values (${id}, ${o.orgId ?? w.orgId}, ${id}, 'an event', ${run_id}, ${o.is_example ?? false}, ${o.ignored ?? false})`)
  return id
}
const feverSale = async (show: string, o: { campaign?: string; promo?: string; taken?: number; tickets?: number; currency?: string; is_example?: boolean } = {}) => {
  const id = newId('fvo')
  await w.db.run(sql`insert into fever_orders (id, org_id, show_id, via, ref, sold_at, currency, campaign, promo, taken, tickets, lines, fee, is_example)
    values (${id}, ${w.orgId}, ${show}, 'feed', ${id}, '2027-03-09T12:00:00Z', ${o.currency ?? 'USD'}, ${o.campaign ?? null}, ${o.promo ?? null}, ${o.taken ?? 4000}, ${o.tickets ?? 2}, ${o.tickets ?? 2}, 0, ${o.is_example ?? false})`)
}
/** somebody buys tickets online and pays with the pretend card */
const buy = async (o: { promo?: string; qty?: number } = {}) => {
  const guest = w.visitor('10.0.0.8')
  const order = await guest.api('POST', '/api/orders', { run: w.slug, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty: o.qty ?? 1 }], addons: [], promo: o.promo, buyer, locale: 'en' })
  expect(order.status, JSON.stringify(order.data)).toBe(200)
  expect((await guest.api('POST', `/api/orders/${order.data.token}/pay`, { outcome: 'approve' })).status).toBe(200)
  return (await w.db.one<{ id: string; total: number }>(sql`select id, total from orders where token = ${order.data.token}`))!
}
const cameBy = (orderId: string, campaign: string) => w.db.run(sql`insert into order_sources (order_id, org_id, campaign, source) values (${orderId}, ${w.orgId}, ${campaign}, 'poster')
  on conflict (order_id) do update set campaign = excluded.campaign, source = excluded.source`)
const campaignOf = async (id: string) => (await w.db.one<{ campaign: string }>(sql`select campaign from links where id = ${id}`))!.campaign

describe('making a link in the back office', () => {
  it('puts the words of its place into the address, for every place', async () => {
    const places: [LinkPlace, string | null, string][] = [
      ['poster', 'Main Station', 'utm_source=poster&utm_medium=print&utm_campaign=test-show-testville-link-0&utm_content=main-station'], ['newsletter', null, 'utm_source=newsletter&utm_medium=email&utm_campaign=test-show-testville-link-1'],
      ['social', 'instagram', 'utm_source=instagram&utm_medium=social&utm_campaign=test-show-testville-link-2'], ['ad', 'google', 'utm_source=google&utm_medium=cpc&utm_campaign=test-show-testville-link-3'],
      ['partner', 'Städtisches Museum', 'utm_source=stadtisches-museum&utm_medium=referral&utm_campaign=test-show-testville-link-4'], ['other', 'taxi roof', 'utm_source=taxi-roof&utm_medium=other&utm_campaign=test-show-testville-link-5'],
    ]
    for (const [i, [place, detail, says]] of places.entries()) {
      const link = await make({ place, detail, name: `link ${i}` })
      expect(link, place).toMatchObject({ place, detail, name: `link ${i}`, run: 'Test Show, Testville', own_long: `http://test/e/${w.slug}?${says}`, fever_page: null, fever_long: null, direct: null, active: true, visits: 0, orders: 0, money: [] })
      expect(link.own).toMatch(/^http:\/\/test\/go\/[A-HJKMNP-Z2-9]{6}$/)
      expect(await leadsTo(path(link.own))).toEqual([302, link.own_long])
    }
    const front = await make({ run_id: null, opens: 'both', fever_url: 'https://www.fever.example/m/1234?lang=es', name: '¡Verano '.repeat(12).trim() })
    expect(front).toMatchObject({ run: 'the front page', run_id: null, fever_site: 'fever.example' })
    expect(front.own_long).toMatch(/^http:\/\/test\/\?utm_source=poster&utm_medium=print&utm_campaign=all-verano-verano[a-z-]{1,64}$/)
    expect(front.fever_long).toBe(`https://www.fever.example/m/1234?lang=es&${front.own_long!.split('?')[1]}`)
    expect((await w.db.query(sql`select 1 as x from audit_log where action = 'link.made'`))).toHaveLength(7)
  })

  it('says beside the field what is missing or cannot be', async () => {
    const said = async (body: unknown) => { const r = await w.api('POST', LINKS, body); return [r.status, r.data.error?.fields] }
    expect(await said({ ...input(), place: undefined, name: undefined, opens: undefined })).toEqual([400, { place: 'choose where people will see it', name: 'give it a name', opens: 'choose where it should open' }])
    expect(await said(input({ name: '   ' }))).toEqual([400, { name: 'give it a name' }])
    expect(await said(input({ place: 'social' }))).toEqual([400, { detail: 'say where people will see it' }])
    expect(await said(input({ name: 'x'.repeat(121), detail: 'x'.repeat(121), promo: 'Y'.repeat(41) }))).toEqual([400, { name: 'use 120 characters or fewer', detail: 'use 120 characters or fewer', promo: 'use 40 characters or fewer' }])
    for (const fever_url of ['http://fever.example/m/1', 'fever.example/m/1', 'https://somebody@fever.example/m/1', '']) expect(await said(input({ opens: 'fever', fever_url })), fever_url).toEqual([400, { fever_url: 'that is not a web address. it starts with https://' }])
    await make({ promo: 'tram10' })
    expect(await said(input({ name: 'Tram Poster' }))).toEqual([400, { name: 'there is a link with that name already. choose another one' }])
    expect(await said(input({ name: 'another', promo: 'TRAM10' }))).toEqual([400, { promo: 'that code already belongs to “tram poster”' }])
    expect((await w.api('POST', LINKS, input({ name: 'another', run_id: 'run_nowhere' }))).status).toBe(404)
    expect(await w.db.query(sql`select name from links`)).toEqual([{ name: 'tram poster' }])   // nothing that was refused is there
  })

  it('is for managers: the box office gets no further than the door', async () => {
    const link = await make()
    await createStaff(w.db, w.orgId, { email: 'counter@example.test', name: 'Counter', role: 'box_office', password: 'another-long-password' })
    const counter = w.visitor()
    expect((await counter.api('POST', '/api/auth/login', { email: 'counter@example.test', password: 'another-long-password' })).status).toBe(200)
    const order = await buy()
    const asks: [string, string, unknown?][] = [
      ['GET', LINKS], ['POST', LINKS, input({ name: 'mine' })], ['GET', `${LINKS}/${link.id}`], ['PATCH', `${LINKS}/${link.id}`, { name: 'mine' }], ['GET', `${LINKS}/${link.id}/qr.png`],
      ['GET', '/api/admin/marketing/sources'], ['GET', '/api/admin/marketing/sources.csv'], ['GET', `/api/admin/marketing/orders/${order.id}/source`],
    ]
    for (const [method, address, body] of asks) {
      expect((await w.visitor().api(method, address, body)).status, `nobody: ${method} ${address}`).toBe(401)
      expect((await counter.api(method, address, body)).status, `box office: ${method} ${address}`).toBe(403)
      if (method === 'GET') expect((await w.api(method, address)).status, `owner: ${method} ${address}`).toBe(200)
    }
    expect((await w.db.one(sql`select name from links`))!.name).toBe('tram poster')
  })
})

describe('somebody opens a link', () => {
  it('and is counted once and sent on, by a code in small letters too, and with nothing kept in between', async () => {
    const link = await both()
    const first = await open(link.own)
    expect([first.status, first.headers.get('location'), first.headers.get('cache-control')]).toEqual([302, link.own_long, 'no-store'])
    expect(await visits(link.id)).toEqual([{ page: 'own', day: '2027-03-10', practice: true, visits: 1 }])
    expect((await open(path(link.own).toLowerCase())).headers.get('location')).toBe(link.own_long)
    expect((await open(link.fever_page)).headers.get('location')).toBe(link.fever_long)
    // fever sells for real while this shop is only practising
    expect(await visits(link.id)).toEqual([{ page: 'own', day: '2027-03-10', practice: true, visits: 2 }, { page: 'fever', day: '2027-03-10', practice: false, visits: 1 }])
    // one that was put away is printed somewhere: it works and counts as before
    await ask('PATCH', `${LINKS}/${link.id}`, { active: false })
    expect((await open(link.own)).headers.get('location')).toBe(link.own_long)
    expect(await counted(link.id)).toBe(4)
  })

  it('and gets there however it is written: a poster is typed off in capitals, and some programs put a slash at the end', async () => {
    const link = await both(), code = path(link.own).slice('/go/'.length)
    for (const at of [`/GO/${code}`, `/Go/${code.toLowerCase()}`, `/GO/${code}/`, `/go/${code}/`]) expect(await leadsTo(at), at).toEqual([302, link.own_long])
    for (const at of [`/GO/${code}/FEVER`, `/go/${code}/Fever/`, `/go/${code}/fever/`]) expect(await leadsTo(at), at).toEqual([302, link.fever_long])
    expect(await counted(link.id)).toBe(7)
  })

  it('and gets to the page there is when the link has only one of the two', async () => {
    const own = await make(), fever = await make({ name: 'hotel', opens: 'fever', fever_url: FEVER })
    expect(await leadsTo(`${path(own.own)}/fever`)).toEqual([302, own.own_long])
    expect(fever.own).toBeNull()
    expect(await leadsTo(path(fever.fever_page).replace(/\/fever$/, ''))).toEqual([302, fever.fever_long])
    expect([(await visits(own.id)).map(v => v.page), (await visits(fever.id)).map(v => v.page)]).toEqual([['own'], ['fever']])
  })

  it('and only a person counts: not a program that looks, not a page fetched ahead, not somebody who is signed in', async () => {
    const link = await both()
    const looks: [string, Record<string, string>, string?][] = [
      ['a question about the page only', {}, 'HEAD'], ['fetched ahead', { 'sec-purpose': 'prefetch' }], ['drawn ahead', { 'sec-purpose': 'prefetch;prerender' }], ['fetched ahead, the old word', { purpose: 'prefetch' }],
      ...['Mozilla/5.0 (compatible; Googlebot/2.1)', 'facebookexternalhit/1.1', 'WhatsApp/2.23', 'TelegramBot (like TwitterBot)', 'Slackbot-LinkExpanding 1.0', 'curl/8.7.1', 'python-requests/2.32', 'Mozilla/5.0 HeadlessChrome/130.0', 'SkypeUriPreview',
        // imessage asks from the phone of whoever sends the link, under the names of three others
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0',
        'LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)', 'Twitterbot/1.0', 'Mozilla/5.0 (Macintosh) Version/17.4 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)',
        'Slack-ImgProxy (+https://api.slack.com/robots)', 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)', 'meta-externalagent/1.1', 'Mozilla/5.0 (compatible; Bluesky Cardyb/1.1; +mailto:support@bsky.app)', 'Mastodon/4.3.0 (http.rb/5.2.0; +https://social.example/)']
        .map((agent): [string, Record<string, string>] => [agent, { 'user-agent': agent }]),
    ]
    for (const [who, headers, method] of looks) {
      const r = await open(link.own, headers, '10.0.0.9', method)
      expect([r.status, r.headers.get('location')], who).toEqual([302, link.own_long])   // all of them are sent on
    }
    expect((await w.api('GET', path(link.own), undefined, PHONE)).headers.get('location')).toBe(link.own_long)   // the owner, signed in
    expect(await visits(link.id)).toEqual([])
    await open(link.own, { cookie: 'is_session=somebody-who-left' })   // a sign-in that opens nothing does not make anybody staff
    expect(await counted(link.id)).toBe(1)
    // and somebody who taps it inside such an app is a person
    for (const app of ['Instagram 360.0.0.30.109 (iPhone16,2; iOS 18_0)', '[FBAN/FBIOS;FBAV/490.0.0.41.105]', '[LinkedInApp]/9.30.1', 'Telegram-Android/11.4.2 (Samsung SM-S921B)', 'musical_ly_37.0.0']) await open(link.own, { 'user-agent': `${PHONE['user-agent']} ${app}` })
    expect(await counted(link.id)).toBe(6)
  })

  it('and sixty visits of one internet address in ten minutes count, the next ones do not', async () => {
    const link = await both()
    for (let i = 0; i < 63; i++) expect((await open(i % 2 ? link.own : link.fever_page)).status).toBe(302)
    expect(await counted(link.id)).toBe(60)
    await open(link.own, {}, '10.0.0.10')
    expect(await counted(link.id)).toBe(61)
  })

  it('and it counts for the day it is at the venue, or of world time for the front page', async () => {
    w = await makeWorld({ ...FIXTURE, venue: { ...FIXTURE.venue, timezone: 'America/Los_Angeles' } })
    await w.signIn()
    const link = await both(), front = await make({ run_id: null, name: 'flyer' })
    w.setNow('2027-03-10T03:00:00Z')
    for (const address of [link.own, link.fever_page, front.own]) await open(address)
    expect((await visits(link.id)).map(v => v.day)).toEqual(['2027-03-09', '2027-03-09'])
    expect((await visits(front.id)).map(v => v.day)).toEqual(['2027-03-10'])
  })

  it('and can be sent nowhere else, whatever the address says', async () => {
    const link = await both(), code = path(link.own)
    for (const more of ['next=https://elsewhere.example', 'url=//elsewhere.example', 'utm_source=https://elsewhere.example&utm_campaign=mine', 'to=%2F%2Felsewhere.example', 'fever_url=https://elsewhere.example']) {
      expect(await leadsTo(`${code}?${more}`), more).toEqual([302, link.own_long])
      expect(await leadsTo(`${code}/fever?${more}`), more).toEqual([302, link.fever_long])
    }
    for (const nowhere of ['/go/ZZZZZZ', '/go/ZZZZZZ/fever', '/go/ZZZZZZ?next=https://elsewhere.example', '/go/ZZZZZZ/fever?url=//elsewhere.example', '/go/%2F%2Felsewhere.example', '/go/' + 'A'.repeat(300)]) expect(await leadsTo(nowhere), nowhere).toEqual([302, '/'])
    // a link of another company in the same database is not one of ours
    await w.db.run(sql`insert into orgs (id, slug, name) values ('org_other', 'other', 'Other')`)
    await w.db.run(sql`update links set org_id = 'org_other' where id = ${link.id}`)
    expect(await leadsTo(code)).toEqual([302, '/'])
  })

  it('and nothing of the reader goes on, to fever least of all; the mark of an ad does', async () => {
    const link = await both()
    for (const [address, long] of [[link.own, link.own_long], [link.fever_page, link.fever_long]]) {
      expect(await leadsTo(`${path(address)}?email=anna%40example.com&mc_eid=77&mc_cid=abc`)).toEqual([302, long])
      expect(await leadsTo(`${path(address)}?gclid=Cj0K-x_1&email=anna%40example.com`)).toEqual([302, `${long}&gclid=Cj0K-x_1`])
      expect(await leadsTo(`${path(address)}?fbclid=anna%40example.com`)).toEqual([302, long])
    }
  })

  it('and gets there also when the visit cannot be counted. The log then says why, and nothing about the guest', async () => {
    const link = await both(), said = vi.spyOn(console, 'error').mockImplementation(() => {})
    await w.db.run(sql`alter table link_days rename to link_days_gone`)
    expect(await leadsTo(`${path(link.own)}?email=anna%40example.com`)).toEqual([302, link.own_long])
    expect(said).toHaveBeenCalledTimes(1)
    expect(said.mock.calls.flat().join(' ')).toMatch(/^a visit was not counted: /)
    expect(said.mock.calls.flat().join(' ')).not.toMatch(/anna|10\.0\.0|Mozilla/)
  })

  it('and finds the front page while the exhibition is still a secret, with the words of the link', async () => {
    const link = await both()
    expect(link.not_yet).toBe(false)
    await w.db.run(sql`update runs set status = 'draft' where id = ${w.runId}`)
    expect(await leadsTo(path(link.own))).toEqual([302, link.own_long!.replace(`/e/${w.slug}`, '/')])
    expect((await leadsTo(path(link.fever_page)))[1]).toBe(link.fever_long)
    expect((await ask<LinkView>('GET', `${LINKS}/${link.id}`)).not_yet).toBe(true)   // and the back office says so
    await w.db.run(sql`update runs set announced = true, starts_on = '2027-04-01' where id = ${w.runId}`)
    expect(await leadsTo(path(link.own))).toEqual([302, link.own_long])
    // the exhibition gets another address: the printed code finds it
    await w.db.run(sql`update runs set slug = 'renamed' where id = ${w.runId}`)
    expect(await leadsTo(path(link.own))).toEqual([302, link.own_long!.replace(`/e/${w.slug}`, '/e/renamed')])
  })
})

describe('what a link brought', () => {
  it('is what the report counts for it: our orders and fever\'s, by its words or its code', async () => {
    const link = await both({ promo: 'TEST10' }), other = await make({ name: 'flyer' })
    const words = await buy({ qty: 2 })
    await cameBy(words.id, await campaignOf(link.id))
    const code = await buy({ promo: 'TEST10' })
    await buy()   // nobody knows where from
    await w.visitor('10.0.0.6').api('POST', '/api/orders', { run: w.slug, access: 'timed', date: '2027-03-12', time: '11:00', tickets: [{ id: w.ids.adult, qty: 1 }], addons: [], promo: 'TEST10', buyer, locale: 'en' })   // never paid
    for (const address of [link.own, link.own, other.own]) await open(address)
    const page = await ask<LinkView>('GET', `${LINKS}/${link.id}`)
    expect(page).toMatchObject({ which: 'practice', both: false, visits: 2, orders: 2, ours: 2, fever: 0, tickets: 3, money: [{ currency: 'USD', country: 'US', stays: words.total + code.total }], by: 'Owner' })
    await w.api('POST', `/api/staff/orders/${code.id}/refund`, { kind: 'full', reason: 'cannot come' })
    expect((await ask<LinkView>('GET', `${LINKS}/${link.id}`)).money).toEqual([{ currency: 'USD', country: 'US', stays: words.total }])   // the order stays, its money does not

    // fever's sales are real ones. They are never in one sum with what was only practised
    const show = await event()
    await feverSale(show, { campaign: await campaignOf(link.id), taken: 5000, tickets: 2 })
    await feverSale(show, { promo: 'test10', taken: 1500, tickets: 1 })
    for (const s of [{ taken: 100, currency: 'CAD' }, { taken: 400, currency: 'EUR' }, { taken: 500, currency: 'EUR' }]) await feverSale(show, { campaign: await campaignOf(link.id), tickets: 1, ...s })
    await feverSale(show, { taken: 9900 })
    const real = await ask<LinkView>('GET', `${LINKS}/${link.id}`)
    expect(real).toMatchObject({ which: 'real', both: true, visits: 0, orders: 5, ours: 0, fever: 5, tickets: 6, money: [{ currency: 'USD', stays: 6500 }, { currency: 'EUR', stays: 900 }, { currency: 'CAD', stays: 100 }] })
    expect(await ask<LinkView>('GET', `${LINKS}/${link.id}?which=practice`)).toMatchObject({ which: 'practice', visits: 2, orders: 2, ours: 2, fever: 0 })
    await open(link.fever_page)   // somebody on the way to fever wants to buy for real, also while this shop is practising
    expect([(await ask<LinkView>('GET', `${LINKS}/${link.id}?which=real`)).visits, (await ask<LinkView>('GET', `${LINKS}/${link.id}?which=practice`)).visits]).toEqual([1, 2])
    const list = await ask<LinksPage>('GET', LINKS)
    expect(list.rows.map(r => [r.name, r.orders, r.visits, r.money.map(m => m.stays)])).toEqual([['flyer', 0, 0, []], ['tram poster', 5, 1, [6500, 900, 100]]])
    // the answer to a change holds the sales the page shows
    for (const which of ['real', 'practice']) expect((await w.api('PATCH', `${LINKS}/${link.id}?which=${which}`, { promo: 'TEST10' })).data, which).toMatchObject({ which, orders: which === 'real' ? 5 : 2 })
  })

  it('does not say 0 where nobody can count: on the way straight to fever', async () => {
    const uncounted = async (id: string) => { const row = (await ask<LinksPage>('GET', `${LINKS}?which=real`)).rows.find(r => r.id === id)!, page = await ask<LinkView>('GET', `${LINKS}/${id}?which=real`); expect(page.uncounted).toBe(row.uncounted); return [row.uncounted, page.direct] }
    const own = await make({ name: 'own' }), hotel = await make({ name: 'hotel', opens: 'fever', fever_url: FEVER }), ad = await make({ name: 'ad', place: 'ad', detail: 'google', opens: 'fever', fever_url: FEVER }), pair = await both({ name: 'pair' })
    // while this shop is practising its own address may still change, so everybody goes straight to fever
    expect([await uncounted(own.id), await uncounted(hotel.id), await uncounted(ad.id), await uncounted(pair.id)]).toEqual([[false, null], [true, 'practice'], [true, 'ad'], [true, 'practice']])

    // open for real, the short address is the one to use, and it counts. An online ad still goes straight there
    const shop = await live(), page = async (id: string): Promise<LinkView> => await shop.get(`${LINKS}/${id}`)
    expect([await page(own.id), await page(hotel.id), await page(ad.id)].map(p => [p.uncounted, p.direct, p.visits])).toEqual([[false, null, 0], [false, null, 0], [true, 'ad', 0]])
    // but a code that was printed before holds the long address: fever sold under it, and nobody was seen on the way
    await feverSale(await event(), { campaign: await campaignOf(hotel.id) })
    expect(await page(hotel.id)).toMatchObject({ uncounted: true, visits: 0, orders: 1, direct: null })
    await shop.open(hotel.fever_page)
    expect(await page(hotel.id)).toMatchObject({ uncounted: false, visits: 1, orders: 1 })
    expect(await visits(hotel.id)).toEqual([{ page: 'fever', day: '2027-03-10', practice: false, visits: 1 }])
    // of a link with two pages, the visits to ours are a part of them
    await shop.open(pair.own); await feverSale(await event(), { campaign: await campaignOf(pair.id) })
    expect(await page(pair.id)).toMatchObject({ uncounted: true, visits: 1, orders: 1 })
  })
})

describe('the list of links', () => {
  it('has the newest first, for one exhibition or the front page, and the ones put away only when asked for', async () => {
    const second = await seedOne(w.db, w.orgId, { ...FIXTURE, slug: 'second-show', name: 'Second Show', venue: { ...FIXTURE.venue, city: 'Elsewhere' }, run: { ...FIXTURE.run, starts_in_days: -200, length_days: 100 } }, 1, new Date('2027-03-10T09:00:00Z'))
    const a = await make({ name: 'a' })
    await make({ name: 'b', run_id: second }); await make({ name: 'c', run_id: null })
    await ask('PATCH', `${LINKS}/${a.id}`, { active: false })
    const names = async (q = '') => (await ask<LinksPage>('GET', LINKS + q)).rows.map(r => r.name + (r.active ? '' : ' (away)'))
    expect(await names()).toEqual(['c', 'b'])
    expect(await names('?away=1')).toEqual(['c', 'b', 'a (away)'])
    expect(await names(`?away=1&run=${w.runId}`)).toEqual(['a (away)'])
    expect(await names('?run=front')).toEqual(['c'])
    // with every link of an exhibition put away the page must not say that there never was one
    const away = async (q: string) => (await ask<LinksPage>('GET', LINKS + q)).put_away
    expect([await away(''), await away('?away=1'), await away(`?run=${w.runId}`), await away('?run=front')]).toEqual([1, 1, 1, 0])
    expect((await ask<LinksPage>('GET', LINKS)).rows.map(r => r.run)).toEqual(['the front page', 'Second Show, Elsewhere'])
    expect((await w.api('GET', `${LINKS}?which=both`)).status).toBe(400)
    const runs = (await ask<LinksPage>('GET', LINKS)).runs
    expect(runs.map(r => [r.name, r.ended])).toEqual([['Test Show', false], ['Second Show', true]])
    await w.db.run(sql`update runs set status = 'ended' where id = ${w.runId}`)
    expect((await ask<LinksPage>('GET', LINKS)).runs.map(r => r.ended)).toEqual([true, true])   // also one that staff ended before its last day
  })

  it('remembers the fever page used last for an exhibition, but never one of an example', async () => {
    const used = async () => (await ask<LinksPage>('GET', LINKS)).runs[0].fever_url
    await make({ name: 'own' })
    expect(await used()).toBeNull()
    await both({ name: 'first' })
    await both({ name: 'second', fever_url: 'https://fever.example/m/2' })
    await w.db.run(sql`update links set is_example = true where name = 'second'`)
    expect(await used()).toBe(FEVER)
    await both({ name: 'third', fever_url: 'https://fever.example/m/3' })
    expect(await used()).toBe('https://fever.example/m/3')
  })

  it('keeps examples and real links apart', async () => {
    const example = await both({ name: 'poster (example)', promo: 'TEST10' })
    await w.db.run(sql`update links set is_example = true where id = ${example.id}`)
    const own = await both({ name: 'mine' })
    await open(example.fever_page)   // counted as a real visit, but the link is invented
    const names = async (q = '') => { const l = await ask<LinksPage>('GET', LINKS + q); return [l.which, l.both, ...l.rows.map(r => `${r.name} ${r.visits}`)] }
    expect(await names()).toEqual(['practice', false, 'mine 0', 'poster (example) 1'])
    expect(await names('?which=real')).toEqual(['real', false, 'mine 0'])
    await open(own.fever_page)   // this one is real, and enough to have a choice. What the page begins with changes only with the first real sale
    expect([await names(), await names('?which=real')]).toEqual([['practice', true, 'mine 0', 'poster (example) 1'], ['real', true, 'mine 1']])
    await feverSale(await event())
    expect(await names()).toEqual(['real', true, 'mine 1'])
    // the page of an example shows what was invented for it, whatever is asked for
    await buy({ promo: 'TEST10' })
    for (const q of ['', '?which=real']) expect(await ask<LinkView>('GET', `${LINKS}/${example.id}${q}`), q).toMatchObject({ is_example: true, which: 'practice', both: false, visits: 1, orders: 1 })
    // the name of one is in nobody's way, and no name is in its way
    const rename = async (id: string, name: string) => (await w.api('PATCH', `${LINKS}/${id}`, { name })).status
    expect([await rename(own.id, example.name), await rename(own.id, 'mine'), await rename(example.id, 'mine')]).toEqual([200, 200, 200])
  })
})

describe('changing a link', () => {
  it('touches its name, its code and where it is listed, never its address', async () => {
    const link = await both(), before = await w.db.one(sql`select * from links where id = ${link.id}`)
    const change = (body: unknown) => w.api('PATCH', `${LINKS}/${link.id}`, body)
    expect((await change({ name: ' Tram poster, line 2 ' })).data).toMatchObject({ name: 'Tram poster, line 2', promo: null, own: link.own, own_long: link.own_long, fever_long: link.fever_long })
    expect((await change({ promo: ' tram2 ' })).data).toMatchObject({ name: 'Tram poster, line 2', promo: 'TRAM2', own: link.own, own_long: link.own_long, fever_long: link.fever_long })
    expect((await change({ active: false })).data.active).toBe(false)
    expect((await change({ active: true })).data.active).toBe(true)
    expect((await change({ promo: null })).data.promo).toBeNull()
    await change({ name: 'Tram poster, line 2', active: true })   // nothing new: nothing to write down
    expect(await w.db.query(sql`select action, entity, entity_id, detail from audit_log where action like 'link.%' and action <> 'link.made' order by at`)).toEqual([
      'link.changed', 'link.changed', 'link.put_away', 'link.brought_back', 'link.changed',
    ].map(action => ({ action, entity: 'link', entity_id: link.id, detail: { name: 'Tram poster, line 2' } })))
    expect(await w.db.one(sql`select * from links where id = ${link.id}`)).toEqual({ ...before, name: 'Tram poster, line 2' })
  })

  it('refuses what a new link would be refused, and leaves everything as it was', async () => {
    const link = await make({ promo: 'one' }), other = await make({ name: 'flyer', promo: 'two' })
    const said = async (body: unknown) => { const r = await w.api('PATCH', `${LINKS}/${other.id}`, body); return [r.status, r.data.error?.fields] }
    expect(await said({ name: 'TRAM poster', active: false })).toEqual([400, { name: 'there is a link with that name already. choose another one' }])
    expect(await said({ promo: 'ONE', active: false })).toEqual([400, { promo: 'that code already belongs to “tram poster”' }])
    expect(await said({ name: '' })).toEqual([400, { name: 'give it a name' }])
    expect(await said({ name: 'Flyer', promo: 'TWO' })).toEqual([200, undefined])   // its own name and code are no obstacle
    expect(await w.db.query(sql`select name, promo, active from links order by created_at, ctid`)).toEqual(expect.arrayContaining([{ name: 'tram poster', promo: 'ONE', active: true }, { name: 'Flyer', promo: 'TWO', active: true }]))
    // the same name for another exhibition is another link, a new one and one that is renamed
    expect((await make({ name: 'tram poster', run_id: null })).name).toBe('tram poster')
    const front = await make({ name: 'front', run_id: null })
    expect((await w.api('PATCH', `${LINKS}/${front.id}`, { name: 'flyer' })).status).toBe(200)
    expect((await w.api('PATCH', `${LINKS}/${front.id}`, { name: 'Tram Poster' })).status).toBe(400)
    // a real link takes a code over from an example
    await w.db.run(sql`update links set is_example = true where id = ${link.id}`)
    expect(await said({ promo: 'one' })).toEqual([200, undefined])
    expect((await w.db.one(sql`select promo from links where id = ${link.id}`))!.promo).toBeNull()
  })

  it('is not possible for a link that is not there, or belongs to another company', async () => {
    const link = await both()
    await w.db.run(sql`insert into orgs (id, slug, name) values ('org_other', 'other', 'Other')`)
    await w.db.run(sql`update links set org_id = 'org_other' where id = ${link.id}`)
    for (const [method, address, body] of [['GET', link.id], ['PATCH', link.id, { name: 'mine' }], ['GET', `${link.id}/qr.png`], ['GET', 'lnk_nowhere']] as const) {
      const r = await w.api(method, `${LINKS}/${address}`, body)
      expect([r.status, r.data.error?.message], `${method} ${address}`).toEqual([404, 'that link does not exist'])
    }
    const list = await ask<LinksPage>('GET', `${LINKS}?away=1`)
    expect([list.rows, list.put_away, list.runs[0].fever_url]).toEqual([[], 0, null])
    const mine = await make({ name: 'flyer' })
    expect((await w.api('PATCH', `${LINKS}/${mine.id}`, { name: link.name })).status).toBe(200)   // nor is its name taken
  })
})

describe('the code to print', () => {
  /** the pixels of a png with eight bits a colour */
  function pixels(png: Uint8Array): { data: Uint8ClampedArray; width: number; height: number } {
    const b = Buffer.from(png), parts: Buffer[] = []
    for (let at = 8; at < b.length; at += b.readUInt32BE(at) + 12) if (b.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(b.subarray(at + 8, at + 8 + b.readUInt32BE(at)))
    const width = b.readUInt32BE(16), height = b.readUInt32BE(20), per = ({ 0: 1, 2: 3, 4: 2, 6: 4 } as Record<number, number>)[b[25]], row = width * per
    expect([b[24], b[28]]).toEqual([8, 0])
    const raw = inflateSync(Buffer.concat(parts)), flat = Buffer.alloc(row * height)
    for (let y = 0; y < height; y++) {
      const how = raw[y * (row + 1)]
      for (let x = 0; x < row; x++) {
        const left = x >= per ? flat[y * row + x - per] : 0, up = y ? flat[(y - 1) * row + x] : 0, corner = y && x >= per ? flat[(y - 1) * row + x - per] : 0, guess = left + up - corner
        const [a, u, c] = [left, up, corner].map(v => Math.abs(guess - v)), near = a <= u && a <= c ? left : u <= c ? up : corner
        flat[y * row + x] = raw[y * (row + 1) + 1 + x] + [0, left, up, (left + up) >> 1, near][how]
      }
    }
    const data = new Uint8ClampedArray(width * height * 4)
    for (let i = 0; i < width * height; i++) data.set(per >= 3 ? [flat[i * per], flat[i * per + 1], flat[i * per + 2], 255] : [flat[i * per], flat[i * per], flat[i * per], 255], i * 4)
    return { data, width, height }
  }
  const picture = async (id: string, page = 'own') => {
    const r = await w.api('GET', `${LINKS}/${id}/qr.png?page=${page}`)
    expect([r.status, r.headers.get('content-type'), r.headers.get('cache-control')]).toEqual([200, 'image/png', 'no-store'])
    const p = pixels(new Uint8Array(r.data))
    expect([p.width, p.height]).toEqual([1200, 1200])
    return { ...p, name: r.headers.get('content-disposition') }
  }
  /** what a phone reads in it */
  const read = (p: ReturnType<typeof pixels>) => (typeof jsQR === 'function' ? jsQR : (jsQR as unknown as { default: typeof jsQR }).default)(p.data, p.width, p.height)?.data
  const code = async (id: string, page = 'own') => { const p = await picture(id, page); return [read(p), p.name] }

  it('opens the address that stands beside it, for our page and for fever\'s', async () => {
    const link = await both({ name: 'Straßenbahn, März "2027"' })
    expect(await code(link.id)).toEqual([link.own, 'attachment; filename="stra-enbahn-marz-2027.png"'])
    // in practice mode ours may get another address, and the code for fever is printed today: it holds the long one, which keeps working
    expect(await code(link.id, 'fever')).toEqual([link.fever_long, 'attachment; filename="stra-enbahn-marz-2027-fever.png"'])
    expect(link).toMatchObject({ direct: 'practice', own_cm: 2, fever_cm: 3 })

    const shop = await live(), page: LinkView = await shop.get(`${LINKS}/${link.id}`)
    const printed = async (which: string) => read(pixels(new Uint8Array(await shop.get(`${LINKS}/${link.id}/qr.png?page=${which}`))))
    expect([page.direct, await printed('own'), await printed('fever')]).toEqual([null, page.own, page.fever_page])
    expect([page.own_cm, page.fever_cm]).toEqual([2, 2])
    // a visit through either is a real one now
    await shop.open(page.own); await shop.open(page.fever_page)
    expect((await visits(link.id)).map(v => [v.page, v.practice])).toEqual([['own', false], ['fever', false]])
  })

  it('has the white border a phone needs, and is of the kind that is still read when a quarter of it is dirty', async () => {
    const link = await make(), p = await picture(link.id), size = p.width / (4 + 25 + 4)   // this address makes 25 squares, and the border is as wide as four on each side
    const dark = (column: number, row: number) => p.data[(Math.floor((row + 4.5) * size) * p.width + Math.floor((column + 4.5) * size)) * 4] < 128
    expect([-4, -3, -2, -1, 0, 1, 24, 25, 26, 27, 28].map(at => dark(at, 0))).toEqual([false, false, false, false, true, true, true, false, false, false, false])
    // the first two squares of the ninth row say which kind it is: white and black is Q, a quarter
    expect([dark(0, 8), dark(1, 8)]).toEqual([false, true])
  })

  it('holds the long address of a paid ad, has a plain name whatever the link is called, and is there only for a page that is', async () => {
    const ad = await make({ name: '駅', place: 'ad', detail: 'google', opens: 'fever', fever_url: FEVER })
    expect(await code(ad.id, 'fever')).toEqual([ad.fever_long, 'attachment; filename="qr-code-fever.png"'])
    expect([ad.own_cm, (await w.api('GET', `${LINKS}/${ad.id}/qr.png`)).data.error.message]).toEqual([null, 'that link does not open that page'])
    expect((await w.api('GET', `${LINKS}/${ad.id}/qr.png?page=elsewhere`)).status).toBe(400)
  })

  it('says how wide it must be: a long address has smaller squares. One that fits no code is refused in words', async () => {
    const long = await make({ name: 'long', opens: 'fever', fever_url: `${FEVER}?note=`.padEnd(1000, 'x') })   // the longest address there can be
    expect(long.fever_cm).toBe(7)
    expect((await code(long.id, 'fever'))[0]).toBe(long.fever_long)
    const endless = await make({ name: 'endless', opens: 'fever', fever_url: `${FEVER}?note=${'駅'.repeat(300)}` })   // but every one of these is nine letters in an address
    expect(endless.fever_cm).toBeNull()
    expect((await w.api('GET', `${LINKS}/${endless.id}/qr.png?page=fever`)).data.error.message).toBe('that address is too long for a qr code')
  })
})

describe('the pages, as a manager sees them', () => {
  /** words that only somebody in marketing knows. They stand in the long address of a link, and nowhere else */
  const JARGON = /\b(utm\w*|medium|attribution|last click|conversions?|pixels?|tags?|containers?|consent|opt-?in|feeds?|sync\w*|endpoints?|tokens?|api|allotments?|overrides?|mapping)\b/i
  const words = (html: string) => html.replace(/<div class="bo-key">.*?<\/div>/g, '').replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, '\'').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
  const red = (html: string) => [...html.matchAll(/class="btn[^"]*\bprimary\b[^>]*>(.*?)<\/(?:a|button)>/g)].map(m => words(m[1]).trim())
  /** draws a page as a browser would: whatever it asks for, the server answers */
  const draw = async (rest: string, query = '', get: (path: string) => Promise<unknown> = path => ask('GET', path)): Promise<string> => {
    given.query = query; given.answers.clear()
    for (let round = 0; round < 5; round++) {
      given.asked.clear()
      const html = renderToStaticMarkup(h(ToastHost, null, h(Links, { me: {} as Me, rest })))
      if (!given.asked.size) {
        expect(words(html), `${rest}?${query}`).not.toMatch(JARGON)
        expect(red(html).length, `${rest}?${query}`).toBeLessThanOrEqual(1)
        return html
      }
      for (const path of given.asked) given.answers.set(path, await get(path))
    }
    throw new Error('the page never stops asking')
  }
  const read = async (...a: Parameters<typeof draw>) => words(await draw(...a))
  /** the rows of the list, one text each */
  const rows = async (query = '', get?: (path: string) => Promise<unknown>) => [...(await draw('/', query, get)).matchAll(/<a [^>]*href="\/admin\/links\/lnk_[^>]*>(.*?)<\/a>/g)].map(m => words(m[1]).trim())
  const COUNT = 'a visit is counted each time the link is opened'

  it('"—" and the reason stand where nobody can count, never a nought', async () => {
    const own = await make({ name: 'flyer' })
    expect(await rows()).toEqual(['flyer poster or flyer · Test Show, Testville 0 visits 0 orders'])
    expect(await read('/')).not.toContain('means that we cannot count them')
    const hotel = await make({ name: 'Hotel Lobby', opens: 'fever', fever_url: FEVER }), ad = await make({ name: 'search', place: 'ad', detail: 'google', opens: 'fever', fever_url: FEVER }), pair = await both({ name: 'pair' }), show = await event()
    for (const s of [{ taken: 500, currency: 'CAD' }, { taken: 5000 }, { taken: 400, currency: 'CAD' }]) await feverSale(show, { campaign: await campaignOf(hotel.id), ...s })
    // the money of the exhibition comes first
    expect(await rows()).toEqual(['pair poster or flyer · Test Show, Testville — visits 0 orders', 'search paid ad · google · Test Show, Testville — visits 0 orders', 'Hotel Lobby poster or flyer · Test Show, Testville — visits 3 orders $50 · CA$9', 'flyer poster or flyer · Test Show, Testville 0 visits 0 orders'])
    expect(await read('/')).toContain('“— visits” means that we cannot count them: people go straight to fever. the sales are still counted.')
    const page = await read(`/${hotel.id}`)
    expect(page).toContain('— visits: we cannot count them 3 orders 6 tickets $50 after refunds, in usd CA$9 after refunds, in cad 3 orders at fever')
    expect(page).toContain('use this address for now. it goes straight to fever, so it keeps working whatever this site is called later. we cannot count visits to it, but its sales are still counted.')
    expect(await read(`/${ad.id}`)).toContain('for an online ad, use this long address. some ad companies refuse a link that jumps to another website. we cannot count visits to it: it goes straight to fever. sales are still counted.')
    for (const text of [page, await read(`/${ad.id}`)]) expect(text).not.toContain(COUNT)
    await open(pair.own)
    expect(await read(`/${pair.id}`, 'which=practice')).toMatch(/ 1 visits we could count 0 orders 0 tickets .*a visit is counted each time/)
    expect(await read('/', 'which=practice')).toContain('people go straight to fever. where a link opens both pages, visits that go straight to fever are not in its number. the sales are still counted.')
    expect(await read('/')).not.toContain('where a link opens both pages')
    expect(await read(`/${own.id}`)).toContain(COUNT)

    // open for real, everybody comes past us, but for those who scan a code that was printed before
    const shop = await live()
    expect((await rows('', shop.get)).map(r => r.match(/\S+ visits/)![0])).toEqual(['0 visits', '— visits', '— visits', '0 visits'])
    expect(await read(`/${hotel.id}`, '', shop.get)).toMatch(/— visits: we cannot count them .*people went straight to fever, by the long address of this link: a code that is already printed may hold it\. we cannot count those visits, but their sales are counted\./)
    expect(await read(`/${ad.id}`, '', shop.get)).not.toContain('people went straight to fever')   // its own page says it already
  })

  it('an amount is written as at home, but where there are several, two dollars that are not the same money do not look the same', async () => {
    const there = await seedOne(w.db, w.orgId, { ...FIXTURE, slug: 'second-show', name: 'Second Show', venue: { ...FIXTURE.venue, city: 'Elsewhere', country: 'CA', currency: 'CAD' } }, 1, new Date('2027-03-10T09:00:00Z'))
    const link = await both({ run_id: there }), show = await event(there), campaign = await campaignOf(link.id)
    await feverSale(show, { campaign, taken: 900, currency: 'CAD' })
    expect(await rows()).toEqual(['tram poster poster or flyer · Second Show, Elsewhere — visits 1 order $9'])
    expect(await read(`/${link.id}`)).toContain(' 2 tickets $9 after refunds 1 order at fever')
    await feverSale(show, { campaign, taken: 5000 })
    expect(await rows()).toEqual(['tram poster poster or flyer · Second Show, Elsewhere — visits 2 orders CA$9 · $50'])
    expect(await read(`/${link.id}`)).toContain(' 4 tickets CA$9 after refunds, in cad $50 after refunds, in usd 2 orders at fever')
  })

  it('the list tells an empty one from one where all were put away, and offers a choice only where there is one', async () => {
    const empty = await draw('/')
    expect(red(empty)).toEqual(['make a link'])
    expect(words(empty)).toContain('no links yet. make one for your next poster or newsletter.')
    expect(words(empty)).toContain('do not print a code for our own page yet. codes for a fever page can be printed now.')
    const link = await make({ name: 'Tram Poster', detail: 'Main Station' })
    expect(await draw('/')).toContain('<span class="strong keep" style="overflow-wrap:anywhere">Tram Poster</span>')   // what somebody typed keeps its capitals
    expect(await read('/', 'run=front')).toContain('no links for this one yet.')
    expect(await read('/')).not.toMatch(/put away|real sales/)
    await ask('PATCH', `${LINKS}/${link.id}`, { active: false })
    expect(await read('/')).toMatch(/show the ones put away \(1\) all of these links were put away\./)
    expect(await rows('away=1')).toEqual(['Tram Poster put away poster or flyer · Main Station · Test Show, Testville 0 visits 0 orders'])
    await buy(); await feverSale(await event())
    expect(await read('/')).toContain('real sales practice and examples')
    expect(await read('/')).not.toContain('these are practice sales')
    expect(await read('/', 'which=practice')).toContain('real sales practice and examples these are practice sales and examples, not real ones.')
    // open for real there is nothing to choose, also when an old address still asks for it
    const shop = await live(), text = await read('/', 'which=practice', shop.get)
    expect(text).not.toMatch(/practice/)
    expect(await read(`/${link.id}`, 'which=practice', shop.get)).not.toMatch(/practice/)
  })

  it('the form begins with what is likely: the exhibition asked for, and the fever page used last for it', async () => {
    const chosen = (html: string) => [html.match(/<option value="([^"]*)" selected/)?.[1], html.match(/aria-pressed="true"[^>]*>([^<]*)/)?.[1], html.match(/type="url"[^>]*value="([^"]*)"/)?.[1]]
    const first = await draw('/new')
    expect(red(first)).toEqual(['make the link'])
    expect(chosen(first)).toEqual([w.runId, undefined, undefined])   // there is only one. Where it should open, nobody knows yet
    for (const place of ['poster or flyer', 'newsletter', 'social post', 'paid ad', 'a partner’s page', 'somewhere else']) expect(words(first)).toContain(place)
    const second = await seedOne(w.db, w.orgId, { ...FIXTURE, slug: 'second-show', name: 'Second Show', venue: { ...FIXTURE.venue, city: 'Elsewhere' } }, 1, new Date('2027-03-10T09:00:00Z'))
    await both({ run_id: second, name: 'their first', fever_url: 'https://www.fever.example/m/2' })
    expect(chosen(await draw('/new'))).toEqual(['', undefined, undefined])   // of two, the manager chooses
    expect(chosen(await draw('/new', `run=${second}`))).toEqual([second, 'one link for each', 'https://www.fever.example/m/2'])
    expect(await read('/new', `run=${second}`)).toContain('it opens fever.example')
    const front = await draw('/new', 'run=front')
    expect(chosen(front)).toEqual(['front', 'our own page', undefined])
    expect(words(front)).toContain('all of them: the front page')
    // an exhibition that is over gets no new link
    await w.db.run(sql`update runs set status = 'ended' where id = ${second}`)
    expect(await read('/new')).not.toContain('Second Show')
    await w.db.run(sql`update runs set status = 'ended'`)
    expect(chosen(await draw('/new'))).toEqual(['front', 'our own page', undefined])
  })

  it('a link\'s page shows how it looks when somebody shares it, when it opens a page of ours', async () => {
    const shared = (html: string) => { const m = /<figure class="bo-shared"><img src="([^"]*)"[^>]*\/><figcaption class="keep"><strong>(.*?)<\/strong><span class="muted">(.*?)<\/span><span class="faint">(.*?)<\/span>/.exec(html); return m && m.slice(1) }
    const mine = await make(), page = await draw(`/${mine.id}`), NOT_YET = 'this is how it will look. until guests can see this exhibition, a shared link looks like the front page.'
    expect(shared(page)).toEqual(['/exhibits/test-show/share.jpg', 'Test Show · Testville', 'A show for tests. Until 9 Jun 2027 · Test Hall, Testville · Example', 'test'])
    expect(words(page)).toContain('how it looks when somebody shares it')
    expect(words(page)).not.toContain(NOT_YET)
    const front = await make({ run_id: null, name: 'flyer' }), theirs = await make({ name: 'hotel', opens: 'fever', fever_url: FEVER })
    expect(shared(await draw(`/${front.id}`))).toEqual(['/exhibits/shop.jpg', 'imagine tickets', expect.stringMatching(/^Tickets for /), 'test'])
    expect(shared(await draw(`/${theirs.id}`))).toBeNull()   // how that one looks is up to fever
    await w.db.run(sql`update runs set status = 'draft'`)
    expect(shared(await draw(`/${mine.id}`))![1]).toBe('Test Show · Testville')
    expect(await read(`/${mine.id}`)).toContain(NOT_YET)
  })

  it('a link\'s page says which code can be printed now, and how wide', async () => {
    const link = await both({ promo: 'tram10' }), address = `${LINKS}/${link.id}/qr.png?page=`
    const cards = (html: string) => [...html.matchAll(/<section class="admin-ops-card"><h2>(.*?)<\/h2>(.*?)<\/section>/g)].map(m => ({ title: m[1], text: words(m[2]), shown: m[2].match(/<div class="bo-key">(.*?)<\/div>/)![1].replace(/&amp;/g, '&'), codes: [...m[2].matchAll(/(?:href|src)="([^"]*qr\.png[^"]*)"/g)].map(x => x[1]) }))
    const page = await draw(`/${link.id}`), [own, fever] = cards(page)
    expect([own.title, own.shown, own.codes]).toEqual(['our own page', link.own, [`${address}own`, `${address}own`]])
    expect(own.text).toContain('do not print this code yet: this site may get another address when it opens.')
    expect(own.text).toMatch(/qr code to try.*try it with your own phone\. $/)
    expect(own.text).not.toMatch(/to print|cm wide/)
    expect([fever.title, fever.shown, fever.codes]).toEqual(['the fever page', link.fever_long, [`${address}fever`, `${address}fever`]])
    expect(fever.text).toMatch(/it opens fever\.example .*qr code to print.*print it at least 3 cm wide\. try it with your own phone before you print many\./)
    expect(red(page)).toEqual([])
    expect(words(page)).toContain('the promo code TRAM10 belongs to it. sales with this code are counted here too.')
    expect(words(page)).toContain('nothing yet. a visit shows here a few seconds after someone opens the link.')
    expect(await read(`/${link.id}`, 'which=real')).toContain('no real sales yet. while this site is in practice mode, visits to our own page stand under “practice and examples”.')

    // on a computer of one's own the address leads nowhere for a phone: there is nothing to download, but a way to look at the page
    const here = 'http://localhost:9141/e/show?l=tram', [mine, theirs] = cards(await draw(`/${link.id}`, '', async path => ({ ...await ask('GET', path) as object, ...(path === `${LINKS}/${link.id}` ? { own: here } : {}) })))
    expect(mine.text).toMatch(/copy open it here this copy runs on this computer only, so a phone cannot open the code\. open the address here instead, best in a private window\. $/)
    expect([mine.shown, mine.codes]).toEqual([here, [`${address}own`]])   // the picture alone
    expect([theirs.text, theirs.codes]).toEqual([fever.text, fever.codes])

    const shop = await live(), open = cards(await draw(`/${link.id}`, '', shop.get))
    expect(open.map(c => c.shown)).toEqual([link.own, link.fever_page])
    for (const c of open) { expect(c.text).toContain('print it at least 2 cm wide.'); expect(c.text).not.toMatch(/do not print|use this address/) }

    await w.db.run(sql`update runs set status = 'draft'`)
    expect(cards(await draw(`/${link.id}`))[0].text).toContain('guests cannot see this exhibition yet. until they can, this link opens the front page.')
    await w.db.run(sql`update links set is_example = true, active = false`)
    const old = await read(`/${link.id}`)
    expect(old).toContain('this link was put away. links and codes that are already printed keep working, and their sales still count. this link is an example. what came of it is invented.')
    expect(old).toMatch(/change the name or the code bring back/)
    for (const q of ['', 'which=practice', 'which=real']) expect(await read(`/${link.id}`, q), q).not.toContain('real sales practice and examples')   // there is nothing real about it

    const endless = await make({ name: 'endless', opens: 'fever', fever_url: `${FEVER}?note=${'駅'.repeat(900)}` }), [card] = cards(await draw(`/${endless.id}`))
    expect([card.text.includes('this address is too long for a qr code.'), card.codes]).toEqual([true, []])
  })
})
