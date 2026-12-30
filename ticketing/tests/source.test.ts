// Where a buyer came from: what a browser may keep of it, for whom, for how long, and what ends up beside the order.
// The browsers here have a real cookie jar (helpers.ts). What the store itself does with an address is in arrival.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AD_MARKS, type Arrival } from '../shared/api-marketing'
import { sql } from '../server/db/index'
import { seedOne } from '../server/db/seed/index'
import {
  arrivalFrom, cleanSite, cleanWord, coversMakers, FROM_COOKIE, FROM_DAYS, mayKeepSource, newerArrival, NO_ARRIVAL, OK_COOKIE, OK_YES_DAYS, plainMark, readAnswer, readArrival, writeAnswer, writeArrival, type KeptArrival,
} from '../server/domain/source'
import { cookie } from '../server/lib/http'
import { buyer, FIXTURE, makeWorld, type Visitor, type World } from './helpers'

const NEWSLETTER = 'utm_source=Newsletter&utm_medium=email&utm_campaign=test-december&utm_content=top-button&gclid=Cj0K_mark'
const POSTER = 'utm_source=poster&utm_medium=print&utm_campaign=test-tram'
/** the words of the first one as they are kept */
const WORDS = { source: 'newsletter', medium: 'email', campaign: 'test-december', content: 'top-button', term: null, ad: 'google', site: null }
const NONE = { came: false, source: null, medium: null, campaign: null, content: null, term: null, ad: null, ad_click: null, site: null, arrived_on: null, tell: null }
const TODAY = '2027-03-10'

let w: World, guest: Visitor
beforeEach(async () => { w = await makeWorld({ ...FIXTURE, run: { ...FIXTURE.run, slot_capacity: 60, day_capacity: 60 } }); guest = w.visitor('10.0.0.9') })
afterEach(() => { vi.restoreAllMocks() })

/** what the store tells the server about how a visit began */
const arrives = async (query: string, o: { site?: string; run?: string; as?: Visitor; headers?: Record<string, string> } = {}) => {
  const r = await (o.as ?? guest).api('POST', '/api/from', { query, site: o.site ?? null, run: o.run ?? w.slug }, o.headers)
  expect([r.status, r.data]).toEqual([200, { ok: true }])   // the same whatever is kept
}
/** an answer to the question about privacy, the way the server puts it into the browser */
const answers = (link: boolean, stats = false, ads = false, makers: Parameters<typeof writeAnswer>[1] = [], as = guest) =>
  as.jar.keep(new Headers({ 'set-cookie': cookie(OK_COOKIE, writeAnswer({ link, stats, ads }, makers, TODAY), { maxAgeSec: OK_YES_DAYS * 86_400, secure: false, path: '/api' }) }))
const order = (over: object = {}) => ({ run: w.slug, access: 'timed', date: '2027-04-20', time: '11:00', tickets: [{ id: w.ids.adult, qty: 1 }], addons: [], buyer, locale: 'en', straight: false, ...over })
/** buys, or fails the test, and answers the order's token */
const buys = async (over: object = {}, o: { as?: Visitor; headers?: Record<string, string> } = {}): Promise<string> => {
  const r = await (o.as ?? guest).api('POST', '/api/orders', order(over), o.headers)
  expect(r.status, JSON.stringify(r.data)).toBe(200)
  return r.data.token
}
/** what stands beside an order; undefined when nothing does */
const beside = (token: string) => w.db.one(sql`select s.came, s.source, s.medium, s.campaign, s.content, s.term, s.ad, s.ad_click, s.site, s.arrived_on, s.tell from order_sources s join orders o on o.id = s.order_id where o.token = ${token}`)

describe('what an address says', () => {
  it('is read as small words, one ad\'s mark, and the website before', () => {
    expect(arrivalFrom({ query: `?${NEWSLETTER}&fbclid=second&mc_eid=77&email=anna@example.com`, site: 'https://www.Example.org/a/page?x=1' }, 'test')).toEqual({ ...WORDS, ad_click: 'gclid=Cj0K_mark', site: 'example.org' })
    for (const [name, ad] of AD_MARKS) expect(arrivalFrom({ query: `${name}=Ab_1`, site: null }, 'test'), name).toEqual({ ...NO_ARRIVAL, ad, ad_click: `${name}=Ab_1` })
    // nothing in it that says anything
    for (const query of ['', 'utm_source=(direct)&utm_medium=(none)&utm_campaign=-', 'utm_source=%20', 'page=2', 'utm_content=alone', 'gclid=']) expect(arrivalFrom({ query, site: null }, 'test'), query).toBeNull()
    expect(arrivalFrom({ query: '', site: 'https://tickets.example.com/' }, 'www.tickets.example.com:443')).toBeNull()   // our own pages are no other website
    expect(['https://www.google.com/', 'm.facebook.com', 'my_museum.example.org', 'android-app://com.example', 'localhost', 'x', '', null].map(s => cleanSite(s, 'test'))).toEqual(['google.com', 'm.facebook.com', 'my_museum.example.org', null, null, null, null, null])
  })

  it('never holds anybody\'s email address', () => {
    expect(arrivalFrom({ query: 'utm_source=mail&utm_content=anna@example.com&utm_term=anna%2540example.com&gclid=anna%40example.com', site: null }, 'test')).toEqual({ ...NO_ARRIVAL, source: 'mail', ad: 'google' })
    expect(['Cj0K_mark', 'a@b', 'a%40b', 'with space', 'é', '', 'x'.repeat(500), 'x'.repeat(501)].map(plainMark)).toEqual([true, false, false, false, false, false, true, false])
  })

  it('nor one that was coded again and again on its way, or is written with a wide sign', async () => {
    for (const anna of ['anna%40example.com', 'anna%2540example.com', 'anna%25252540example.com', 'anna＠example.com', 'anna﹫example.com', 'anna%EF%BC%A0example.com', 'anna%25ef%25bc%25a0example.com']) {
      expect([cleanWord(anna), cleanWord(`${'x'.repeat(300)}${anna}`), plainMark(anna)], anna).toEqual([null, null, false])
      // the same in a cookie that somebody wrote by hand
      expect(readArrival(JSON.stringify({ c: 'x', n: anna, a: 'google', k: `gclid=${anna}`, d: TODAY }), TODAY), anna).toEqual({ ...NO_ARRIVAL, campaign: 'x', ad: 'google', day: TODAY })
    }
    expect(['100% off', '20%25 off', '%25', 'ab%4', '50%254'].map(cleanWord)).toEqual(['100% off', '20%25 off', '%25', 'ab%4', '50%254'])   // a sign for percent is no reason
    answers(true, false, true)
    await arrives('utm_source=mail&utm_campaign=spring&utm_content=anna%25252540example.com&utm_term=anna%EF%BC%A0example.com&gclid=anna%25252540example.com')
    expect(await beside(await buys())).toEqual({ ...NONE, came: true, source: 'mail', campaign: 'spring', ad: 'google', arrived_on: TODAY, tell: 'ads' })
  })

  it('is read as far as there is room, never refused: a visit is not lost because of long words, and nobody is kept from answering yes or no', async () => {
    const station = encodeURIComponent('駅'.repeat(250)), long = `utm_source=poster&utm_medium=print&utm_campaign=${station}&utm_content=${station}`
    expect(long.length).toBeGreaterThan(4000)
    answers(true)
    await arrives(long)
    expect(await beside(await buys())).toMatchObject({ came: true, source: 'poster', campaign: '駅'.repeat(100), content: null })
    const { words } = (await guest.api('GET', '/api/config')).data.privacy
    for (const [link, query, site] of [[true, long, null], [false, long, null], [true, 'x'.repeat(100_000), 'y'.repeat(1000)]]) {
      expect((await guest.api('POST', '/api/privacy', { link, stats: false, ads: false, words: words.en.id, arrival: { query, site } })).data, String(link)).toEqual({ ok: true })
    }
    // half an ad's mark is none
    const cut = (last: number) => arrivalFrom({ query: `utm_source=poster&utm_content=${'x'.repeat(3800)}&gclid=${'g'.repeat(last)}`, site: null }, 'test')
    expect([cut(150)?.ad_click?.length, cut(200)]).toEqual([156, { ...NO_ARRIVAL, source: 'poster', content: 'x'.repeat(100) }])
    expect(arrivalFrom({ query: 'x'.repeat(5000), site: 'example.org' }, 'test')).toEqual({ ...NO_ARRIVAL, site: 'example.org' })
  })

  it('is cut by whole signs, and what no database takes is left out: one bad word must not lose a sale', async () => {
    expect(cleanWord('  Straßenbahn\u0000 M\u0007ärz ')).toBe('straßenbahn märz')
    expect(cleanWord('\ud83d')).toBeNull()                       // half an emoji
    expect(cleanWord('ab\udc00c')).toBe('abc')
    const long = cleanWord('🎟️'.repeat(120))!
    expect([...long]).toHaveLength(100)
    expect(Buffer.from(long).toString()).toBe(long)              // no half one at the end
    expect(cleanWord(`${'x'.repeat(99)}🎟`)).toBe(`${'x'.repeat(99)}🎟`)
    answers(true)
    await arrives(`utm_source=${'x'.repeat(99)}${encodeURIComponent('🎟')}&utm_campaign=${encodeURIComponent('🎟'.repeat(150))}&utm_medium=a%00b`)
    expect(await beside(await buys())).toMatchObject({ came: true, source: `${'x'.repeat(99)}🎟`, campaign: '🎟'.repeat(100), medium: 'ab' })
  })
})

describe('who may be remembered', () => {
  const yes = { link: true, stats: false, ads: false }
  it('is decided by the browser, then by the answer, then by the owner and the country', () => {
    const may = (o: Partial<Parameters<typeof mayKeepSource>[0]>) => mayKeepSource({ answer: null, signal: false, country: 'US', untilNo: false, ...o })
    expect([may({}), may({ untilNo: true }), may({ untilNo: true, country: 'AU' }), may({ untilNo: true, country: 'MX' }), may({ untilNo: true, country: 'ES' }), may({ untilNo: true, country: null })]).toEqual(['nothing', 'words', 'words', 'words', 'nothing', 'nothing'])
    expect([may({ answer: yes }), may({ answer: { ...yes, ads: true } }), may({ answer: { ...yes, link: false }, untilNo: true }), may({ answer: { link: false, stats: true, ads: true } })]).toEqual(['words', 'all', 'nothing', 'nothing'])
    for (const answer of [null, yes, { link: true, stats: true, ads: true }]) expect(may({ answer, signal: true, untilNo: true })).toBe('nothing')
  })

  it('is kept as an answer that names its companies, and anything else in its place is no answer', () => {
    const kept = writeAnswer({ link: true, stats: true, ads: false }, ['meta', 'google'], '2027-03-10')
    expect(kept).toBe('1.1.1.0.google+meta.20270310')
    expect(readAnswer(kept)).toEqual({ link: true, stats: true, ads: false, makers: ['google', 'meta'], day: '20270310' })
    for (const odd of [undefined, '', '1', '2.1.1.1..20270310', '1.1.1.1', '1.2.0.0..20270310', '1.1.1.1.<b>.20270310', kept + 'x']) expect(readAnswer(odd), odd).toBeNull()
    expect(coversMakers({ makers: ['google', 'meta'], stats: true, ads: true }, ['meta'])).toBe(true)
    expect(coversMakers({ makers: ['google'], stats: true, ads: true }, ['google', 'meta'])).toBe(false)
  })
})

describe('a visitor who came through a link', () => {
  it('and said yes: the words are beside the order, and the ad\'s own mark only after a yes to ads too', async () => {
    answers(true)
    await arrives(NEWSLETTER)
    expect(await beside(await buys())).toEqual({ ...NONE, ...WORDS, came: true, arrived_on: TODAY })
    answers(true, false, true)
    await arrives(NEWSLETTER)
    expect(await beside(await buys())).toEqual({ ...NONE, ...WORDS, ad_click: 'gclid=Cj0K_mark', came: true, arrived_on: TODAY, tell: 'ads' })
    // after taking back the yes to ads the mark is not used any more, though the browser still has it
    answers(true)
    expect(await beside(await buys())).toMatchObject({ came: true, campaign: 'test-december', ad: 'google', ad_click: null })
  })

  it('and gave no answer: nothing is kept, and the order says that we do not know', async () => {
    await arrives(NEWSLETTER)
    expect(guest.jar.header('/api/orders')).toBe('')
    expect(await beside(await buys())).toEqual(NONE)
  })

  it('and said no: nothing is kept, and what was kept before goes', async () => {
    answers(true)
    await arrives(NEWSLETTER)
    const first = await buys()
    expect(guest.jar.value(FROM_COOKIE)).toBeTruthy()
    answers(false)
    await arrives(POSTER)
    expect(guest.jar.value(FROM_COOKIE)).toBeUndefined()
    expect(await beside(await buys({ straight: true }))).toEqual(NONE)
    expect(await beside(first)).toMatchObject({ campaign: 'test-december' })   // an order from before keeps what it says
  })

  it('and whose browser asks not to be tracked: nothing, whatever was answered', async () => {
    const signal = { 'sec-gpc': '1' }
    answers(true, true, true)
    await arrives(NEWSLETTER)
    expect(await beside(await buys({ straight: true }, { headers: signal }))).toEqual(NONE)
    await arrives(NEWSLETTER, { headers: signal })
    expect(guest.jar.value(FROM_COOKIE)).toBeUndefined()
  })

  it('and said no while the visit was still on its way: the cookie that comes afterwards goes with the next page', async () => {
    const opensPage = async (headers?: Record<string, string>) => { expect((await guest.api('GET', '/api/config', undefined, headers)).status).toBe(200); return guest.jar.value(FROM_COOKIE) }
    answers(true)
    await arrives(NEWSLETTER)
    const kept = await opensPage()
    expect(kept).toBeTruthy()
    expect(await opensPage({ 'sec-gpc': '1' })).toBeUndefined()
    await arrives(NEWSLETTER)
    answers(false)
    expect(guest.jar.value(FROM_COOKIE)).toBe(kept)
    expect(await opensPage()).toBeUndefined()
  })

  it('without an answer is remembered only when the owner switched that on, for a show in a country that allows it, and without the ad\'s mark', async () => {
    const far = { ...FIXTURE, slug: 'far-show', venue: { ...FIXTURE.venue, city: 'Farville', country: 'ES', currency: 'EUR' } }
    await seedOne(w.db, w.orgId, far, 1, new Date('2027-03-10T09:00:00Z'))
    const there = (await w.api('GET', '/api/runs/far-show-farville')).data.tickets.find((t: any) => t.code === 'adult').id
    await w.signIn()
    const settings = { postal_address: '', privacy_url: '', remember_until_no: true }
    expect((await w.api('PUT', '/api/admin/marketing/company', settings)).status).toBe(200)
    const arrival = { query: NEWSLETTER, site: null }
    expect(await beside(await buys({ arrival }))).toEqual({ ...NONE, ...WORDS, came: true, arrived_on: TODAY })   // it comes with the order
    await arrives(NEWSLETTER)
    expect(await beside(await buys())).toEqual({ ...NONE, ...WORDS, came: true, arrived_on: TODAY })
    // the same browser buys a ticket for the show in Spain: there it takes a yes
    expect(await beside(await buys({ run: 'far-show-farville', tickets: [{ id: there, qty: 1 }], arrival }))).toEqual(NONE)
    const other = w.visitor('10.0.0.10')
    await arrives(NEWSLETTER, { as: other, run: 'far-show-farville' })
    expect(other.jar.header('/api/orders')).toBe('')
    await arrives(NEWSLETTER, { as: other, run: 'no-such-show' })
    expect(other.jar.header('/api/orders')).toBe('')
    // and it ends with the switch
    expect((await w.api('PUT', '/api/admin/marketing/company', { ...settings, remember_until_no: false })).status).toBe(200)
    expect(await beside(await buys())).toEqual(NONE)
  })

  it('cannot find out the names of shows that are still a secret: they are answered like ones that are not there', async () => {
    await seedOne(w.db, w.orgId, { ...FIXTURE, slug: 'mars', venue: { ...FIXTURE.venue, city: 'Houston' } }, 1, new Date('2027-03-10T09:00:00Z'))
    await w.signIn()
    expect((await w.api('PUT', '/api/admin/marketing/company', { postal_address: '', privacy_url: '', remember_until_no: true })).status).toBe(200)
    const kept = async (slug: string, change: ReturnType<typeof sql>) => {
      await w.db.run(sql`update runs set ${change} where slug = 'mars-houston'`)
      const as = w.visitor()
      const r = await as.api('POST', '/api/from', { query: NEWSLETTER, site: null, run: slug })
      return [r.status, r.data, r.headers.getSetCookie().length]
    }
    const [nothing, something] = [[200, { ok: true }, 0], [200, { ok: true }, 1]]
    expect(await kept('mars-dallas', sql`status = 'draft'`)).toEqual(nothing)
    expect(await kept('mars-houston', sql`status = 'draft'`)).toEqual(nothing)
    // shown as coming soon, and on sale, it is no secret any more
    expect(await kept('mars-houston', sql`announced = true`)).toEqual(something)
    expect(await kept('mars-houston', sql`ends_on = '2027-03-09'`)).toEqual(nothing)
    expect(await kept('mars-houston', sql`status = 'on_sale'`)).toEqual(something)
  })
})

describe('a later visit', () => {
  beforeEach(async () => { answers(true); await arrives(NEWSLETTER) })
  const came = async () => { const s = await beside(await buys()); return s && [s.campaign ?? s.site ?? s.ad, s.arrived_on] }

  it('through another link or an ad takes the place of the first, one from an ordinary website does not', async () => {
    w.setNow('2027-03-12T09:00:00Z')
    await arrives('', { site: 'https://www.google.com/' })
    expect(await came()).toEqual(['test-december', TODAY])
    await arrives(POSTER)
    expect(await came()).toEqual(['test-tram', '2027-03-12'])
    await arrives('fbclid=x')
    expect(await came()).toEqual(['meta', '2027-03-12'])
  })

  it('typed by hand leaves the first one as it is, for thirty days from that first visit', async () => {
    w.setNow('2027-03-14T09:00:00Z')
    await arrives('')
    expect(await came()).toEqual(['test-december', TODAY])
    w.setNow('2027-04-09T08:00:00Z')
    expect(await came()).toEqual(['test-december', TODAY])
    w.setNow('2027-04-09T10:00:00Z')
    expect(guest.jar.value(FROM_COOKIE)).toBeUndefined()
    // a browser that keeps it longer than it was told to is not believed
    const old = `${OK_COOKIE}=${writeAnswer({ link: true, stats: false, ads: false }, [], TODAY)}; ${FROM_COOKIE}=${encodeURIComponent(writeArrival({ ...NO_ARRIVAL, campaign: 'old', day: '2027-03-09' }))}`
    expect(await beside(await buys({}, { headers: { cookie: old } }))).toEqual(NONE)
  })

  it('from another website counts when nothing better is kept', async () => {
    const other = w.visitor('10.0.0.11')
    answers(true, false, false, [], other)
    await arrives('', { as: other, site: 'https://www.example.org/' })
    expect(await beside(await buys({}, { as: other }))).toMatchObject({ came: true, site: 'example.org', campaign: null })
    await arrives('', { as: other, site: 'https://news.example.net/' })
    expect(await beside(await buys({}, { as: other }))).toMatchObject({ site: 'news.example.net' })
    await arrives(POSTER, { as: other })
    expect(await beside(await buys({}, { as: other }))).toMatchObject({ campaign: 'test-tram', site: null })
  })
})

describe('somebody who came straight to us', () => {
  it('is known after a yes with nothing to keep, or when the store says how the visit began; never after a no', async () => {
    expect(await beside(await buys({ straight: true }))).toEqual({ ...NONE, came: true })
    expect(await beside(await buys({ straight: false }))).toEqual(NONE)
    answers(true)
    expect(await beside(await buys({ straight: false }))).toEqual({ ...NONE, came: true })
    answers(false)
    expect(await beside(await buys({ straight: true }))).toEqual(NONE)
    // said by nobody, or in a way nobody understands, it is not known, and the ticket is sold all the same
    const other = w.visitor('10.0.0.12')
    for (const straight of [undefined, 'yes', null, 1]) expect(await beside(await buys({ straight }, { as: other })), String(straight)).toEqual(NONE)
  })
})

describe('a visit the server has not heard of', () => {
  const arrival = { query: NEWSLETTER, site: null }, all = { ...NONE, ...WORDS, came: true, arrived_on: TODAY }

  it('comes with the order, and as much of it is kept as this buyer agreed to', async () => {
    expect(await beside(await buys({ arrival }))).toEqual(NONE)   // no answer
    answers(true)
    expect(await beside(await buys({ arrival }))).toEqual(all)
    expect(await beside(await buys({ arrival }, { headers: { 'sec-gpc': '1' } }))).toEqual(NONE)
    answers(true, false, true)
    expect(await beside(await buys({ arrival }))).toEqual({ ...all, ad_click: 'gclid=Cj0K_mark', tell: 'ads' })
    answers(false)
    expect(await beside(await buys({ arrival, straight: true }))).toEqual(NONE)
  })

  it('counts like any other: before an older link, unless it came from an ordinary website', async () => {
    answers(true)
    await arrives(POSTER)
    w.setNow('2027-03-12T09:00:00Z')
    expect(await beside(await buys({ arrival: { query: '', site: 'www.google.com' } }))).toMatchObject({ campaign: 'test-tram', site: null, arrived_on: TODAY })
    expect(await beside(await buys({ arrival }))).toEqual({ ...all, arrived_on: '2027-03-12' })
  })

  it('comes with a gift order and a group request as well', async () => {
    answers(true)
    const gift = await guest.api('POST', '/api/voucher-orders', { run: w.slug, amount: 2500, locale: 'en', recipient_name: 'A Friend', recipient_email: 'friend@example.com', buyer, arrival })
    expect(await beside(gift.data.token)).toEqual(all)
    const group = await guest.api('POST', '/api/groups', { run: w.slug, programme: 'school', group_name: 'Example School', contact_name: 'Example Guest', contact_email: 'guest@example.com', size: 12, locale: 'en', arrival })
    expect([gift.status, group.status]).toEqual([200, 200])
    expect((await w.db.one<{ came_from: object }>(sql`select came_from from group_bookings`))!.came_from).toMatchObject({ came: true, campaign: 'test-december', arrived_on: TODAY })
  })

  it('and stops no sale when it makes no sense', async () => {
    answers(true)
    const ODD = [undefined, null, 'x', 5, [], {}, { query: NEWSLETTER }, { query: 5, site: null }, { query: NEWSLETTER, site: 5 }, { query: 'utm_term=anna%2540example.com', site: null }, { query: '', site: 'test' }]
    for (const arrival of ODD) expect(await beside(await buys({ arrival })), JSON.stringify(arrival)).toEqual({ ...NONE, came: true })
    expect(await beside(await buys({ arrival: { query: `${POSTER}&utm_term=${'x'.repeat(100_000)}`, site: 'x'.repeat(5000) } }))).toMatchObject({ came: true, campaign: 'test-tram', site: null })
  })
})

describe('an order', () => {
  beforeEach(async () => { answers(true); await arrives(NEWSLETTER) })

  it('made anew because something was changed says it again, and one that is moved to another day still says it', async () => {
    const first = await buys(), again = await buys({ time: '12:00' })
    expect(await beside(again)).toEqual(await beside(first))
    expect((await guest.api('POST', `/api/orders/${again}/pay`, { outcome: 'approve' })).data.status).toBe('paid')
    expect((await guest.api('POST', `/api/orders/${again}/move`, { date: '2027-04-22', time: '11:00' })).status).toBe(200)
    expect(await beside(again)).toMatchObject({ campaign: 'test-december', arrived_on: TODAY })
  })

  it('of a gift voucher says it too', async () => {
    const r = await guest.api('POST', '/api/voucher-orders', { run: w.slug, amount: 2500, locale: 'en', recipient_name: 'A Friend', recipient_email: 'friend@example.com', buyer })
    expect(await beside(r.data.token)).toMatchObject({ came: true, campaign: 'test-december' })
    const straight = await w.visitor('10.0.0.13').api('POST', '/api/voucher-orders', { run: w.slug, amount: 2500, locale: 'en', recipient_name: 'A Friend', recipient_email: 'friend@example.com', buyer, straight: true })
    expect(await beside(straight.data.token)).toEqual({ ...NONE, came: true })
  })

  it('of a group says how whoever asked for it came, weeks before staff made it', async () => {
    answers(true, true, true)
    await arrives(NEWSLETTER)
    const asks = (as: Visitor, name: string) => as.api('POST', '/api/groups', { run: w.slug, programme: 'school', group_name: name, contact_name: 'Example Guest', contact_email: 'guest@example.com', size: 12, locale: 'en' })
    expect((await asks(guest, 'Example School')).status).toBe(200)
    expect((await asks(w.visitor('10.0.0.14'), 'Another School')).status).toBe(200)
    w.setNow('2027-04-20T09:00:00Z')
    await w.signIn()
    const list = await w.api('GET', '/api/admin/ops/groups')
    expect(JSON.stringify(list.data)).not.toMatch(/test-december|came_from|gclid/)   // it is for the order, and on no screen of the group's
    for (const [name, says] of [['Example School', { ...WORDS, came: true, arrived_on: TODAY, ad_click: 'gclid=Cj0K_mark', tell: null }], ['Another School', NONE]] as const) {
      const g = list.data.rows.find((g: any) => g.group_name === name)
      const done = await w.api('POST', `/api/admin/ops/groups/${g.id}/confirm`, { date: '2027-04-22', time: name === 'Example School' ? '11:00' : '12:00', size: 12, pay: 'invoice' })
      expect(done.status, JSON.stringify(done.data)).toBe(200)
      expect(await w.db.one(sql`select s.came, s.source, s.medium, s.campaign, s.content, s.term, s.ad, s.ad_click, s.site, s.arrived_on, s.tell from order_sources s join group_bookings g on g.order_id = s.order_id where g.id = ${g.id}`)).toEqual(says)
    }
  })

  it('made at a kiosk or at the box office has nothing beside it, whatever that browser holds', async () => {
    await w.signIn()
    const key = (await w.api('POST', '/api/kiosk/devices', { name: 'foyer', run_id: w.runId })).data.token
    const at = await guest.api('POST', '/api/orders', order({ date: TODAY, straight: true }), { authorization: `Bearer ${key}` })
    expect(at.status, JSON.stringify(at.data)).toBe(200)
    expect(await beside(at.data.token)).toBeUndefined()
    await arrives(POSTER, { headers: { authorization: `Bearer ${key}` } })
    expect(readArrival(decodeURIComponent(guest.jar.value(FROM_COOKIE)!), TODAY)).toMatchObject({ campaign: 'test-december' })
    await w.api('POST', '/api/staff/sales', { run_id: w.runId, access: 'open', tickets: [{ id: w.ids.flex, qty: 1 }], tenders: [{ type: 'cash', tendered: 5000 }] })
    expect(await w.db.query(sql`select 1 as x from order_sources`)).toEqual([])
  })

  it('is sold whatever stands in the two cookies', async () => {
    const as = w.visitor('10.0.0.15')
    const yes = `${OK_COOKIE}=${writeAnswer({ link: true, stats: false, ads: false }, [], TODAY)}`
    const kept = (o: object) => `${yes}; ${FROM_COOKIE}=${encodeURIComponent(JSON.stringify({ d: TODAY, c: 'x', ...o }))}`
    const NOBODY = [`${OK_COOKIE}=x; ${FROM_COOKIE}=y`, `${yes}; ${FROM_COOKIE}=%E0%A4%A`, `${yes}; ${FROM_COOKIE}=${encodeURIComponent('{"d":')}`, `${yes}; ${FROM_COOKIE}=${encodeURIComponent('[]')}`, `${yes}; ${FROM_COOKIE}=null`, kept({ d: '2027-02-30' }), kept({ d: '2999-01-01' }), kept({ c: 5 })]
    for (const c of NOBODY) expect(await beside(await buys({}, { as, headers: { cookie: c } })), c).toEqual(NONE)
    // written by hand: cleaned like an address, and never an ad's mark that is none
    expect(await beside(await buys({}, { as, headers: { cookie: kept({ c: 'A\u0000B', s: '\ud83d', n: 'anna@example.com', a: 'google', k: 'evil=1', w: '<script>' }) } }))).toEqual({ ...NONE, came: true, campaign: 'ab', ad: 'google', arrived_on: TODAY })
    expect(await beside(await buys({}, { as, headers: { cookie: kept({ a: 'nobody', k: 'gclid=1', t: 'x'.repeat(5000) }) } }))).toEqual({ ...NONE, came: true, campaign: 'x', arrived_on: TODAY })
  })
})

describe('whom a sale may be told to', () => {
  const tell = async (over: Parameters<typeof buys>[1] = {}) => (await beside(await buys({}, over)))?.tell
  it('are the kinds that were agreed to, for the companies that were named then', async () => {
    w.app.config.adTrackers = ['google', 'meta', 'tiktok']
    await w.db.run(sql`update orgs set settings = coalesce(settings, '{}'::jsonb) || '{"trackers": {"google": "G-TEST", "meta": "123"}}'::jsonb`)
    answers(true, true, true, ['google', 'meta'])
    expect(await tell()).toBe('stats,ads')
    expect(await tell({ headers: { 'sec-gpc': '1' } })).toBeNull()
    answers(false, true, false, ['google', 'meta'])
    expect(await tell()).toBe('stats')
    answers(true, false, false, ['google', 'meta'])
    expect(await tell()).toBeNull()
    // a company that came later was named to nobody. The yes to the link still holds
    answers(true, true, true, ['google'])
    await arrives(NEWSLETTER)
    expect(await beside(await buys())).toMatchObject({ came: true, campaign: 'test-december', tell: null })
    // an exhibition with a tracker of its own counts as well, once it is on sale and real
    answers(true, true, true, ['google', 'meta'])
    await w.db.run(sql`update runs set trackers = '{"tiktok": "ABC"}'::jsonb`)
    expect(await tell()).toBe('stats,ads')   // every exhibition here is an example
    await w.db.run(sql`update runs set is_example = false`)
    expect(await tell()).toBeNull()
  })
})

describe('the two cookies', () => {
  it('go to our own addresses under /api and to no page, no script reads them, and on https they stay on https', async () => {
    const line = (r: { headers: Headers }) => r.headers.getSetCookie()
    answers(true)
    const r = await guest.api('POST', '/api/from', { query: POSTER, site: null })
    expect(line(r)).toEqual([expect.stringMatching(/^is_from=[^;]+; Path=\/api; HttpOnly; SameSite=Lax; Max-Age=2592000$/)])
    expect([guest.jar.header('/api/orders'), guest.jar.header('/'), guest.jar.header('/e/test-show-testville'), guest.jar.header('/apiary')].map(h => h.includes('is_from'))).toEqual([true, false, false, false])
    const res = await w.app.fetch(new Request('https://test/api/from', { method: 'POST', headers: { 'content-type': 'application/json', cookie: guest.jar.header('/api/from') }, body: JSON.stringify({ query: NEWSLETTER, site: null }) }), { ip: '10.0.0.9' })
    expect(line(res)[0]).toMatch(/; Secure$/)
    // nothing new to keep: nothing is written
    expect(line(await guest.api('POST', '/api/from', { query: '', site: null }))).toEqual([])
  })

  it('hold a long visit too: what matters least goes first', () => {
    const long: KeptArrival = { ...NO_ARRIVAL, source: 'ü'.repeat(80), medium: 'ü'.repeat(80), campaign: 'ü'.repeat(80), content: 'ü'.repeat(100), term: 'ü'.repeat(100), ad: 'google', ad_click: `gclid=${'x'.repeat(500)}`, site: 'example.org', day: TODAY }
    const kept = (a: KeptArrival, most = 3000) => { const text = writeArrival(a); expect(encodeURIComponent(text).length).toBeLessThanOrEqual(most); return readArrival(text, TODAY) }
    expect(kept(long)).toEqual({ ...long, term: null })
    const wide = '🎟'.repeat(100)
    expect(kept({ ...long, content: wide, term: wide })).toMatchObject({ ad_click: long.ad_click, content: null, term: null })
    // the three that matter most always stay, and the longest there can be is still one that a browser takes (4096)
    const widest = { ...long, source: wide, medium: wide, campaign: wide, content: wide, term: wide, site: `${'x'.repeat(96)}.org` }
    expect(kept(widest, 3900)).toEqual({ ...widest, content: null, term: null, ad_click: null })
    expect(readArrival(writeArrival({ ...long, term: null }), '2027-04-09')).toMatchObject({ day: TODAY })
    expect(readArrival(writeArrival({ ...long, term: null }), '2027-04-10')).toBeNull()
    expect(FROM_DAYS).toBe(30)
  })

  it('and what is in them are in no answer, no email, no list of what happened and no log', async () => {
    const said: unknown[] = []
    for (const how of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, how).mockImplementation((...a) => { said.push(...a) })
    answers(true, true, true)
    const got: unknown[] = []
    const ask = async (method: string, path: string, body?: unknown) => { const r = await guest.api(method, path, body); expect(r.status, path).toBe(200); got.push(r.data instanceof ArrayBuffer ? Buffer.from(r.data).toString() : r.data); return r.data }
    await ask('POST', '/api/from', { query: NEWSLETTER, site: 'https://www.example.org/' })
    await ask('GET', '/api/config')
    const { token } = await ask('POST', '/api/orders', order({ arrival: { query: NEWSLETTER, site: 'www.example.org' } }))
    await ask('GET', `/api/orders/${token}`)
    const paid = await ask('POST', `/api/orders/${token}/pay`, { outcome: 'approve' })
    await ask('POST', `/api/orders/${token}/move`, { date: '2027-04-22', time: '11:00' })
    await ask('POST', `/api/orders/${token}/resend`)
    await ask('GET', `/api/orders/${token}/calendar.ics`)
    await ask('GET', `/api/tickets/${paid.tickets[0].code}`)
    await ask('POST', '/api/find', { email: buyer.email, locale: 'en' })
    expect(await beside(token)).toMatchObject({ campaign: 'test-december', ad_click: 'gclid=Cj0K_mark' })
    const mails = await w.db.query(sql`select subject, html, body_text from emails`), log = await w.db.query(sql`select action, detail from audit_log`)
    expect(mails.length).toBeGreaterThan(2)
    const all = JSON.stringify([got, mails, log, said.map(String)])
    for (const word of ['test-december', 'top-button', 'Cj0K_mark', 'gclid', 'example.org', OK_COOKIE, FROM_COOKIE, 'came_from', 'arrived_on']) expect(all.includes(word), word).toBe(false)
  })
})

describe('what is kept after a new visit', () => {
  const of = (o: Partial<Arrival>): Arrival => ({ ...NO_ARRIVAL, ...o })
  it('depends on what is there already and on what may be kept', () => {
    const link: KeptArrival = { ...of({ campaign: 'a', ad_click: 'gclid=1', ad: 'google' }), day: '2027-03-01' }, site: KeptArrival = { ...of({ site: 'example.org' }), day: '2027-03-01' }
    expect(newerArrival(link, of({ campaign: 'b' }), 'all', TODAY)).toEqual({ ...of({ campaign: 'b' }), day: TODAY })
    expect(newerArrival(link, of({ site: 'example.net' }), 'all', TODAY)).toEqual(link)
    expect(newerArrival(site, of({ site: 'example.net' }), 'all', TODAY)).toEqual({ ...of({ site: 'example.net' }), day: TODAY })
    expect(newerArrival(link, null, 'words', TODAY)).toEqual({ ...link, ad_click: null })
    expect(newerArrival(null, null, 'all', TODAY)).toBeNull()
    expect(newerArrival(link, of({ campaign: 'b' }), 'nothing', TODAY)).toBeNull()
  })
})
