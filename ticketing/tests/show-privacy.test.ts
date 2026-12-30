import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RunTrackers } from '../shared/api-marketing'
import type { RunCard } from '../shared/api'
import { sql } from '../server/db/index'
import { OK_COOKIE, writeAnswer } from '../server/domain/source'
import { configWith, newTab } from './browser'
import { FIXTURE, makeWorld, type Visitor, type World } from './helpers'
import { anotherCity } from './shows.test'

// A show before a city is chosen on its page: only what every one of its cities allows. Once a city is chosen its own rule counts.

const LINK = 'utm_source=poster&utm_campaign=test-tram'

describe('the server, asked about a show', () => {
  const IDS = { google: 'G-TEST12', google_ads: 'AW-123456789/AbC-dEf_1', meta: '123456789012345', tiktok: 'C4TESTAAAAAAAAAAAAAA' }, OWN = { google: 'G-OTHER1' }
  let w: World, guest: Visitor
  beforeEach(async () => {
    vi.unstubAllGlobals()
    w = await makeWorld(FIXTURE)
    guest = w.visitor('10.0.0.61')
    Object.assign(w.app.config, { practice: false, adTrackers: ['google', 'meta', 'tiktok'] })
    await w.db.run(sql`update orgs set settings = settings || ${sql.json({ postal_address: '1 Example Street', support_email: 'help@example.com', privacy_url: 'https://example.com/privacy', trackers: IDS, remember_until_no: true })} where id = ${w.orgId}`)
    await anotherCity(w, 'denver', { is_example: false })
    await w.db.run(sql`update runs set is_example = false`)
  })
  const setTo = (slug: string, t: RunTrackers) => w.db.run(sql`update runs set trackers = ${t ? sql.json(t) : sql`null`} where slug = ${slug}`)
  const starts = async (run: string) => {
    guest.jar.keep(new Headers({ 'set-cookie': `${OK_COOKIE}=${encodeURIComponent(writeAnswer({ link: true, stats: true, ads: true }, ['google', 'google_ads', 'meta', 'tiktok'], '2027-03-10'))}; Path=/api; Max-Age=1000000` }))
    return (await guest.api('GET', `/api/trackers?run=${run}`)).data
  }
  const remembers = async (run: string) => (await w.visitor().api('POST', '/api/from', { query: LINK, site: null, run })).headers.getSetCookie().length > 0

  it('starts the trackers that all its cities have in common, and none where one of them is set up in another way', async () => {
    expect([await starts('test-show'), await starts(w.slug), await starts('test-show-denver')]).toEqual([IDS, IDS, IDS])
    await setTo('test-show-denver', OWN)
    expect([await starts('test-show'), await starts(w.slug), await starts('test-show-denver')]).toEqual([{}, IDS, OWN])
    await setTo(w.slug, OWN)
    expect(await starts('test-show')).toEqual(OWN)
    await setTo('test-show-denver', { off: true })
    expect([await starts('test-show'), await starts('test-show-denver')]).toEqual([{}, {}])
  })
  it('starts none while one of its cities is not on sale yet, or is an example. A city that is over no longer counts', async () => {
    await w.db.run(sql`update runs set is_example = true where slug = 'test-show-denver'`)
    expect([await starts('test-show'), await starts(w.slug)]).toEqual([{}, IDS])
    await w.db.run(sql`update runs set is_example = false, status = 'draft', announced = true where slug = 'test-show-denver'`)
    expect([await starts('test-show'), await starts('test-show-denver')]).toEqual([{}, {}])
    await w.db.run(sql`update runs set status = 'ended', announced = false where slug = 'test-show-denver'`)
    expect(await starts('test-show')).toEqual(IDS)
    expect(await starts('no-such-show')).toEqual({})
  })
  it('remembers a link before there is an answer only where each of its cities allows that', async () => {
    expect([await remembers('test-show'), await remembers(w.slug)]).toEqual([true, true])
    await w.db.run(sql`update venues set country = 'DE' where id = 'ven_denver'`)
    expect([await remembers('test-show'), await remembers(w.slug), await remembers('test-show-denver')]).toEqual([false, true, false])
    await w.db.run(sql`update runs set status = 'draft' where slug = 'test-show-denver'`)   // a secret again: it neither counts nor shows that it is there
    expect([await remembers('test-show'), await remembers('test-show-denver'), await remembers('no-such-show')]).toEqual([true, false, false])
  })
})

describe('the page of a show', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })
  const page = async () => ({ ...(await import('../web/store/trackers')), ...(await import('../web/store/arrival')), ...(await import('../web/lib/router')) })
  const soon = () => new Promise(done => setTimeout(done, 5))
  const YES = { link: true, stats: true, ads: true }
  const city = (slug: string) => ({ slug, name: 'Destination Mars' }) as RunCard

  it('stays loaded when a city is chosen on it, with trackers too. The way to the booking loads a new one', async () => {
    const tab = newTab()
    tab.open('/e/mars')
    const p = await page()
    p.configArrived(configWith({ answer: YES }))
    p.navigate('/e/mars-houston', { replace: true, keepScroll: true })
    p.navigate('/e/mars-denver', { replace: true, keepScroll: true })
    expect([tab.asked, tab.address()]).toEqual([[], '/e/mars-denver'])
    p.navigate('/e/mars-denver/book')
    expect(tab.asked).toHaveLength(1)
  })
  it('hands a link over without an answer only once every city it may be about allows it', async () => {
    const tab = newTab()
    tab.open(`/e/mars?${LINK}`)
    const p = await page()
    p.configArrived(configWith({ until_no: ['US'] }))
    p.showOpened('mars', 'US', 'DE')
    await soon()
    expect(tab.sent).toEqual([])
    p.showOpened('mars-houston', 'US')
    await soon()
    expect(tab.sent.map(s => [s.path, (s.body as { run: string }).run])).toEqual([['/api/from', 'mars-houston']])
  })
  it('starts what the chosen city allows where the show as a whole allowed nothing, and still nothing without a yes', async () => {
    const tab = newTab(), views = () => (window.dataLayer ?? []).map(a => Array.from(a as ArrayLike<any>)).filter(a => a[0] === 'event').map(a => a[1])
    Object.assign(tab.answers, { 'GET /api/trackers?run=mars': {}, 'GET /api/trackers?run=mars-denver': {}, 'GET /api/trackers?run=mars-houston': { google: 'G-1' } })
    tab.open('/e/mars')
    let p = await page()
    p.startTrackers(configWith({ answer: YES }))
    await soon()
    expect(tab.scripts).toEqual([])
    for (const slug of ['mars-denver', 'mars-houston']) { p.navigate(`/e/${slug}`, { replace: true, keepScroll: true }); p.showSeen(city(slug)); await soon() }
    expect([tab.scripts.length, views()]).toEqual([1, ['page_view', 'view_item']])
    await p.bookPressed(city('mars-houston'))
    expect([tab.scripts.length, views()]).toEqual([1, ['page_view', 'view_item', 'begin_checkout']])
    for (const privacy of [{ answer: null }, { answer: { link: true, stats: false, ads: false } }, { answer: YES, signal: true }]) {
      vi.resetModules()
      Object.assign(tab, { scripts: [], sent: [] })
      tab.open('/e/mars')
      p = await page()
      p.startTrackers(configWith(privacy))
      p.showSeen(city('mars-houston'))
      await p.bookPressed(city('mars-houston'))
      await soon()
      expect([tab.scripts, tab.sent.filter(s => s.path.startsWith('/api/trackers'))]).toEqual([[], []])
    }
  })
  it('starts them once, also for a guest who steps through the cities before the first answer is there', async () => {
    const tab = newTab(), seen = () => (window.dataLayer ?? []).map(a => Array.from(a as ArrayLike<any>)).filter(a => a[0] === 'event').map(a => [a[1], a[2].items?.[0].item_id])
    Object.assign(tab.answers, { 'GET /api/trackers?run=mars': {}, 'GET /api/trackers?run=mars-denver': { google: 'G-1' }, 'GET /api/trackers?run=mars-houston': { google: 'G-1' } })
    tab.open('/e/mars')
    const p = await page()
    // (the page is there before the settings are, and both cities wait for the same first answer)
    for (const slug of ['mars-denver', 'mars-houston']) { p.navigate(`/e/${slug}`, { replace: true, keepScroll: true }); p.showSeen(city(slug)) }
    p.startTrackers(configWith({ answer: YES }))
    await soon()
    expect(tab.scripts.length).toBe(1)
    expect(seen()).toEqual([['page_view', undefined], ['view_item', 'mars-denver'], ['view_item', 'mars-houston']])
  })
  it('tells of a city that is chosen later only whom that city has too, and asks once', async () => {
    const tab = newTab()
    Object.assign(tab.answers, { 'GET /api/trackers?run=mars': { google: 'G-1', meta: '111' }, 'GET /api/trackers?run=mars-houston': { google: 'G-1', meta: '222' }, 'GET /api/trackers?run=mars-denver': {} })
    tab.open('/e/mars')
    const p = await page()
    p.startTrackers(configWith({ answer: YES }))
    await soon()
    const views = () => [(window.dataLayer ?? []).map(a => Array.from(a as ArrayLike<any>)).filter(a => a[0] === 'event' && a[1] !== 'page_view').map(a => [a[1], a[2].items[0].item_id]), (window.fbq?.queue ?? []).map(a => Array.from(a as ArrayLike<any>)).filter(a => a[1] === 'ViewContent').length]
    expect(views()).toEqual([[], 0])   // the show without a city is told to nobody
    p.showSeen(city('mars-houston'))
    await soon()
    expect(views()).toEqual([[['view_item', 'mars-houston']], 0])
    p.showSeen(city('mars-denver'))
    await p.bookPressed(city('mars-denver'))
    expect(views()).toEqual([[['view_item', 'mars-houston']], 0])
    await p.bookPressed(city('mars-houston'))
    expect(views()).toEqual([[['view_item', 'mars-houston'], ['begin_checkout', 'mars-houston']], 0])
    expect(tab.sent.map(s => s.path)).toEqual(['/api/trackers?run=mars', '/api/trackers?run=mars-houston', '/api/trackers?run=mars-denver'])
  })
})
