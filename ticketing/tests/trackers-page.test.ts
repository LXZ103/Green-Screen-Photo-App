import { createElement as h, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Locale, OrderView, RunDetail } from '../shared/api'
import type { SaleTold } from '../shared/api-marketing'
import { translate } from '../shared/i18n/index'
import { configWith, newTab, type Tab } from './browser'

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); vi.useRealTimers() })
const IDS = { google: 'G-TEST1', google_ads: 'AW-123/label', meta: '111222333444', tiktok: 'CTIKTOK1' }
const YES = { link: true, stats: true, ads: true }
const RUN = { slug: 'titanic-chicago', name: 'Titanic: The Exhibition' } as RunDetail
const SALE: SaleTold = {
  stats: true, ads: true, click: 'gclid=Abc_1',
  sale: { order: '7K4Q-9XWD', value: '32.90', tax: '2.10', currency: 'USD', promo: 'NEWS10', show: 'titanic-chicago', items: Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, name: `ticket ${i}`, kind: 'ticket' as const, price: '2.74', qty: 1 })) },
}
const page = async () => ({ ...(await import('../web/store/trackers')), ...(await import('../web/store/arrival')) })
const soon = () => new Promise(done => setTimeout(done, 5))
const google = () => (window.dataLayer ?? []).map(a => Array.from(a as ArrayLike<unknown>))
const events = (name: string) => google().filter(a => a[0] === 'event' && a[1] === name).map(a => a[2])
const meta = () => (window.fbq?.queue ?? []).map(a => Array.from(a as ArrayLike<unknown>))
const tiktok = () => Array.from((window.ttq ?? []) as unknown[]) as unknown[][]
const withIds = (tab: Tab) => { tab.answers['GET /api/trackers'] = IDS }
const outside = (tab: Tab) => [tab.scripts, tab.cookies, Object.keys(window).filter(k => ['dataLayer', 'fbq', '_fbq', 'ttq', 'TiktokAnalyticsObject'].includes(k))]
const NOTHING = [[], [], []]
interface Put { src?: string; httpEquiv?: string; content?: string; onload?: () => void; onerror?: () => void }
/** opens an address in a page whose scripts can come or stay away, and which can be left and come back alive */
async function watched(tab: Tab, url: string, how?: 'reload' | 'back_forward') {
  tab.open(url, { how: how as 'reload' })
  const put: Put[] = [], heard: [string, (e: object) => void][] = []
  Object.assign(document.head, { appendChild: (el: Put) => { put.push(el); if (!el.httpEquiv) tab.scripts.push(el.src!) } })
  Object.assign(window, { addEventListener: (name: string, f: (e: object) => void) => { heard.push([name, f]) } })
  return {
    ...(await page()), put,
    /** the browser says so; true when no script that listens after us hears of it */
    says: (type: string, about: object = {}): boolean => {
      let quiet = false
      for (const [name, f] of heard) if (name === type && !quiet) f({ type, stopImmediatePropagation: () => { quiet = true }, ...about })
      return quiet
    },
    shut: () => put.filter(el => el.httpEquiv === 'content-security-policy').length,
  }
}

describe('when trackers start', () => {
  it('starts all four after a yes, consent first, and says who it is for', async () => {
    const tab = newTab()
    withIds(tab)
    tab.open('/e/titanic-chicago?gclid=Abc_1')
    const p = await page()
    p.startTrackers(configWith({ answer: YES }))
    p.showSeen(RUN)
    await soon()
    expect(tab.sent.map(s => s.path)).toEqual(['/api/trackers?run=titanic-chicago'])
    expect(tab.scripts).toEqual(['https://www.googletagmanager.com/gtag/js?id=G-TEST1', 'https://connect.facebook.net/en_US/fbevents.js', 'https://analytics.tiktok.com/i18n/pixel/events.js?sdkid=CTIKTOK1&lib=ttq'])
    expect(google().map(a => a.slice(0, 2).map(x => (x instanceof Date ? 'now' : x)))).toEqual([
      ['consent', 'default'], ['consent', 'update'], ['set', expect.objectContaining({ page_location: 'https://shop.example/e/titanic-chicago?gclid=Abc_1', send_page_view: false })], ['js', 'now'],
      ['config', 'G-TEST1'], ['config', 'AW-123'], ['event', 'page_view'], ['set', { page_title: 'tickets' }], ['event', 'view_item'],
    ])
    expect(Object.prototype.toString.call(window.dataLayer![0])).toBe('[object Arguments]')
    expect(meta().map(a => a.slice(0, 3))).toEqual([['set', 'autoConfig', false], ['init', '111222333444'], ['track', 'PageView'], ['track', 'ViewContent', { content_type: 'product', content_ids: ['titanic-chicago'] }]])
    expect(window.fbq!.disablePushState).toBe(true)
    expect(tiktok().map(a => a[0])).toEqual(['page', 'track'])
    expect(window.ttq!._o).toEqual({ CTIKTOK1: { historyObserver: false } })
    expect(['setAndDefer', 'instance', 'load'].map(n => typeof (window.ttq as unknown as Record<string, unknown>)[n])).toEqual(['function', 'function', 'function'])
  })
  it('tells of the exhibition when it was there before the settings', async () => {
    const tab = newTab()
    withIds(tab)
    tab.open('/e/titanic-chicago')
    const p = await page()
    p.showSeen(RUN)
    await soon()
    expect(outside(tab)).toEqual(NOTHING)
    p.startTrackers(configWith({ answer: YES }))
    await soon()
    expect([events('page_view').length, events('view_item'), meta().filter(a => a[1] === 'ViewContent').length, tiktok().filter(a => a[1] === 'ViewContent').length]).toEqual([1, [{ send_to: 'G-TEST1', items: [{ item_id: 'titanic-chicago', item_name: 'Titanic: The Exhibition' }] }], 1, 1])
  })
  it('says that "book" was pressed, and lets nobody wait while there is nobody to tell', async () => {
    const tab = newTab()
    withIds(tab)
    tab.open('/e/titanic-chicago')
    const p = await page(), before = Date.now()
    await p.bookPressed(RUN)
    expect(Date.now() - before).toBeLessThan(200)
    p.startTrackers(configWith({ answer: YES }))
    await soon()
    expect(events('begin_checkout')).toEqual([])
    const pressed = Date.now()
    await p.bookPressed(RUN)
    expect(Date.now() - pressed).toBeGreaterThan(250)
    expect([events('begin_checkout').length, meta().filter(a => a[1] === 'InitiateCheckout').length, tiktok().filter(a => a[1] === 'InitiateCheckout').length]).toEqual([1, 1, 1])
  })
  it('goes on without them when the server does not say which ones', async () => {
    const tab = newTab()
    tab.status['GET /api/trackers'] = 503
    tab.open('/e/titanic-chicago')
    const p = await page()
    p.showSeen(RUN)
    p.startTrackers(configWith({ answer: YES }))
    await p.bookPressed(RUN)
    expect([outside(tab), tab.sent.length]).toEqual([NOTHING, 1])
    // only a sale is worth asking again for
    vi.useFakeTimers()
    tab.open('/')
    ;(await page()).startTrackers(configWith({ answer: YES }))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(tab.sent.length).toBe(2)
  })
  it('goes on without them when a script cannot even be put on the page', async () => {
    const tab = newTab()
    withIds(tab)
    tab.open('/e/titanic-chicago')
    Object.assign(document, { createElement: () => { throw new Error('no') } })
    const p = await page(), before = Date.now()
    p.startTrackers(configWith({ answer: YES }))
    await p.lastWord()
    await p.bookPressed(RUN)
    expect([tab.scripts, Date.now() - before < 250]).toEqual([[], true])
  })
  it('starts only what was allowed', async () => {
    const tab = newTab()
    withIds(tab)
    tab.open('/')
    let p = await page()
    p.startTrackers(configWith({ answer: { link: true, stats: true, ads: false } }))
    await soon()
    expect([tab.scripts, google()[1]]).toEqual([['https://www.googletagmanager.com/gtag/js?id=G-TEST1'], ['consent', 'update', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'granted' }]])
    tab.open('/')
    p = await page()
    p.startTrackers(configWith({ answer: { link: true, stats: false, ads: true } }))
    await soon()
    expect(tab.scripts).toHaveLength(3)
    expect([tab.scripts[0], google()[1][2]]).toEqual(['https://www.googletagmanager.com/gtag/js?id=AW-123', { ad_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted', analytics_storage: 'denied' }])
  })
  it.each([
    ['no answer', '/', { answer: null }, {}],
    ['a no', '/', { answer: { link: true, stats: false, ads: false } }, {}],
    ['the browser signal', '/', { answer: YES, signal: true }, {}],
    ['practice mode', '/', { answer: YES }, { practice: true }],
    ['the booking page', '/e/titanic-chicago/book', { answer: YES }, {}],
    ['an order', '/o/secret', { answer: YES }, {}],
    ['a ticket', '/t/CODE', { answer: YES }, {}],
    ['a kiosk', '/', { answer: YES }, { local: ['is_kiosk', '{"token":"k"}'] }],
    ['a staff browser', '/', { answer: YES }, { local: ['is_staff_run', '"r"'] }],
    ['a name in the basket', '/', { answer: YES }, { session: ['is_cart_x', '{"name":"Anna","email":""}'] }],
    ['a gift being written', '/', { answer: YES }, { session: ['is_gift_x', '{"recipient_email":"a@example.com"}'] }],
    ['an order waiting to be paid', '/', { answer: YES }, { session: ['is_unpaid_x', 'tok'] }],
    ['a broken basket', '/', { answer: YES }, { session: ['is_cart_x', '{'] }],
    ['words anywhere in a basket', '/', { answer: YES }, { session: ['is_cart_x', '{"qty":{"a":2},"guests":[{"note":"for Anna"}]}'] }],
    ['a key of ours that nobody has thought of yet', '/', { answer: YES }, { local: ['is_later', '1'] }],
    ['one that is no basket, with nothing written in it', '/', { answer: YES }, { session: ['is_later', '{"n":1}'] }],
    ['a company without trackers', '/', { answer: YES, stats: false, ads: [] }, {}],
    ['the page after paying, opened on its own', '/thanks', { answer: YES }, {}],
  ] as [string, string, object, { practice?: boolean; local?: [string, string]; session?: [string, string] }][])('leaves nothing behind: %s', async (_, url, privacy, o) => {
    const tab = newTab()
    withIds(tab)
    if (o.local) tab.local.set(...o.local)
    if (o.session) tab.session.set(...o.session)
    tab.open(url)
    const p = await page()
    p.startTrackers(configWith(privacy, o.practice))
    p.showSeen(RUN)
    await p.bookPressed(RUN)
    await soon()
    expect([outside(tab), tab.sent]).toEqual([NOTHING, []])
  })
  it('an empty basket does not stop them, and no ids means nothing starts', async () => {
    const tab = newTab()
    tab.session.set('is_cart_x', '{"qty":{"a":2},"name":"","email":"","phone":"","promo":"NEWS10","news":false}')
    tab.session.set('is_gift_x', '{"amount":2500,"recipient_name":"","message":""}')
    tab.local.set('is_locale', '"es"')
    tab.answers['GET /api/trackers'] = {}
    tab.open('/')
    const p = await page()
    p.startTrackers(configWith({ answer: YES }))
    await soon()
    expect([outside(tab), tab.sent.length]).toEqual([NOTHING, 1])
  })
  it('cleans the address by loading the page once more before anybody can read it', async () => {
    const tab = newTab()
    withIds(tab)
    tab.open('/e/titanic-chicago?email=anna%40example.com&utm_source=mail')
    let p = await page()
    p.startTrackers(configWith({ answer: YES }))
    await soon()
    expect([outside(tab), tab.asked.map(a => a.url)]).toEqual([NOTHING, ['https://shop.example/e/titanic-chicago?utm_source=mail#in']])
    tab.go()
    p = await page()
    p.startTrackers(configWith({ answer: YES }))
    await soon()
    expect([tab.scripts.length, tab.asked]).toEqual([3, []])
  })
  it('does the same with whatever stands behind the #, but not with our own two', async () => {
    const tab = newTab()
    withIds(tab)
    tab.open('/e/titanic-chicago?gclid=Abc_1#anna@example.com')
    let p = await page()
    p.startTrackers(configWith({ answer: YES }))
    await soon()
    expect([outside(tab), tab.asked.length, tab.address()]).toEqual([NOTHING, 1, '/e/titanic-chicago?gclid=Abc_1'])
    tab.go()
    p = await page()
    p.startTrackers(configWith({ answer: YES }))
    await soon()
    expect([tab.scripts.length, tab.asked]).toEqual([3, []])
    for (const own of ['/#exhibitions', '/e/titanic-chicago#content']) {
      tab.open(own)
      p = await page()
      p.startTrackers(configWith({ answer: YES }))
      await soon()
      expect([tab.scripts.length, tab.asked, tab.address()]).toEqual([3, [], own])
    }
  })
  it('gives the number of an ad click to nobody after a yes to counting alone', async () => {
    const tab = newTab(), where = () => (google().find(a => a[0] === 'set')![1] as { page_location: string }).page_location
    withIds(tab)
    const from = async (answer: object) => { tab.open('/e/titanic-chicago?utm_source=mail&gclid=Abc_1&fbclid=Def_2'); const p = await page(); p.startTrackers(configWith({ answer: answer as typeof YES })); await soon() }
    await from({ ...YES, ads: false })
    expect([where(), tab.address(), tab.scripts.length]).toEqual(['https://shop.example/e/titanic-chicago?utm_source=mail', '/e/titanic-chicago?utm_source=mail', 1])
    await from(YES)
    expect([where(), tab.address(), tab.scripts.length]).toEqual(['https://shop.example/e/titanic-chicago?utm_source=mail&gclid=Abc_1&fbclid=Def_2', '/e/titanic-chicago?utm_source=mail&gclid=Abc_1&fbclid=Def_2', 3])
    // google only counts here, and meta still finds the number of its own ad
    tab.answers['GET /api/trackers'] = { google: 'G-TEST1', meta: '111222333444' }
    await from(YES)
    expect([where(), tab.address(), tab.scripts.length]).toEqual(['https://shop.example/e/titanic-chicago?utm_source=mail', '/e/titanic-chicago?utm_source=mail&gclid=Abc_1&fbclid=Def_2', 2])
  })
  it('takes away what lies here from before when the browser says no by itself, or the visitor did', async () => {
    const tab = newTab()
    const none = { link: true, stats: false, ads: false }
    // the last one said yes before a company was added, and is asked again
    for (const [privacy, gone] of [[{ answer: YES, signal: true }, true], [{ answer: none, ask: 'no' }, true], [{ answer: null }, false], [{ answer: none }, false]] as [object, boolean][]) {
      tab.open('/')
      tab.cookies.splice(0, 9, '_ga=1')
      tab.local.set('theirs', 'x')
      const p = await page()
      p.startTrackers(configWith(privacy))
      await soon()
      expect([tab.cookies.includes('_ga=; Max-Age=0; Path=/'), tab.local.has('theirs')]).toEqual([gone, !gone])
    }
  })
})

describe('a page that comes back alive with the back button', () => {
  const started = async (tab: Tab, answer: typeof YES | null = YES) => {
    withIds(tab)
    const p = await watched(tab, '/e/titanic-chicago')
    p.startTrackers(configWith({ answer }))
    await soon()
    return p
  }
  it.each([
    ['a name was typed on the next page', (tab: Tab) => { tab.session.set('is_cart_titanic-chicago', '{"qty":{"a":1},"name":"Anna","email":"anna@example.com"}') }, YES],
    ['the visitor said no on the next page', () => undefined, { link: false, stats: false, ads: false }],
  ])('is shut and loaded again before its scripts can look: %s', async (_, happened, answer) => {
    const tab = newTab(), p = await started(tab)
    expect([tab.scripts.length, p.shut()]).toEqual([3, 0])
    p.says('pagehide', { persisted: true })
    Object.assign(document, { visibilityState: 'hidden' })
    expect([p.says('visibilitychange'), p.shut()]).toEqual([false, 0])
    happened(tab)
    // chrome says this one first, and shows the page only afterwards
    expect([p.says('resume'), p.shut(), tab.asked.length]).toEqual([true, 1, 0])
    Object.assign(document, { visibilityState: 'visible' })
    expect([p.says('visibilitychange'), p.shut(), tab.asked.length]).toEqual([true, 2, 0])
    expect([p.says('pageshow', { persisted: true }), p.shut(), tab.asked.map(a => a.how)]).toEqual([true, 3, ['reload']])
    const shut = p.put.at(-1)!.content!
    for (const part of ['script-src', 'img-src', 'connect-src', 'frame-src']) expect(shut).toContain(part)
    expect(shut).not.toMatch(/https?:|\*/)
    tab.go()
    const again = await watched(tab, tab.address(), 'reload')
    again.startTrackers(configWith({ answer }))
    again.showSeen(RUN)
    await soon()
    expect([tab.scripts, tab.asked]).toEqual([[], []])
  })
  it('stays as it is when it never had trackers, and when it was not kept alive', async () => {
    const tab = newTab()
    let p = await started(tab, null)
    p.says('pagehide', { persisted: true })
    expect([p.says('visibilitychange'), p.says('pageshow', { persisted: true }), p.shut(), tab.asked]).toEqual([false, false, 0, []])
    p = await started(tab)
    // another tab was in front for a while
    expect([p.says('visibilitychange'), p.says('pageshow', { persisted: false }), p.shut(), tab.asked]).toEqual([false, false, 0, []])
    tab.answers['GET /api/trackers'] = {}
    p = await watched(tab, '/e/no-trackers-here')
    p.startTrackers(configWith({ answer: YES }))
    await soon()
    p.says('pagehide', { persisted: true })
    expect([p.says('pageshow', { persisted: true }), p.shut(), tab.asked]).toEqual([false, 0, []])
    tab.status['GET /api/trackers'] = 503
    p = await started(tab)
    p.says('pagehide', { persisted: true })
    expect([p.says('pageshow', { persisted: true }), p.shut(), tab.asked]).toEqual([false, 0, []])
  })
  it('is shut even when the answer of the server comes only then', async () => {
    const tab = newTab()
    withIds(tab)
    const p = await watched(tab, '/')
    p.startTrackers(configWith({ answer: YES }))
    p.says('pagehide', { persisted: true })
    expect([p.says('pageshow', { persisted: true }), p.shut(), tab.asked.length]).toEqual([true, 1, 1])
  })
  it('hears of a no, a kiosk or a till in another tab', async () => {
    const tab = newTab()
    for (const [key, newValue, loads] of [['is_no', '1', 1], ['is_no', null, 0], ['is_staff_run', '"r"', 1], ['is_kiosk', '{}', 1], ['is_locale', '"es"', 0], ['theirs', 'x', 0]] as const) {
      const p = await started(tab)
      p.says('storage', { key, newValue })
      expect([key, p.shut(), tab.asked.length]).toEqual([key, loads, loads])
    }
    const p = await started(tab, null)
    p.says('storage', { key: 'is_no', newValue: '1' })
    expect(tab.asked).toEqual([])
  })
})

describe('a sale', () => {
  const order = { token: 'secret-token', number: '7K4Q-9XWD', kind: 'tickets', channel: 'online', practice: false, run: { short: 'Titanic', slug: 'titanic-chicago' } } as OrderView
  it('is told once, on a page of its own, without the address of the order', async () => {
    const tab = newTab()
    withIds(tab)
    tab.answers['POST /api/orders/secret-token/told'] = SALE
    tab.open('/o/secret-token')
    let p = await page()
    expect(await p.afterPaying(order, configWith({ answer: YES }))).toBe(true)
    expect(outside(tab)).toEqual(NOTHING)
    expect(tab.go()).toBe('/thanks?gclid=Abc_1')
    p = await page()
    expect([tab.session.size, p.thanksFor()]).toEqual([0, 'Titanic'])
    p.startTrackers(configWith({ answer: YES }))
    await soon()
    expect(events('purchase')).toEqual([expect.objectContaining({ send_to: 'G-TEST1', transaction_id: '7K4Q-9XWD', value: 32.9, tax: 2.1, currency: 'USD', coupon: 'NEWS10' })])
    expect((events('purchase')[0] as { items: unknown[] }).items).toHaveLength(12)
    expect(events('conversion')).toEqual([{ send_to: 'AW-123/label', transaction_id: '7K4Q-9XWD', value: 32.9, currency: 'USD' }])
    const bought = meta().find(a => a[1] === 'Purchase')!
    expect([bought[3], (bought[2] as { contents: unknown[]; num_items: number }).contents.length, (bought[2] as { num_items: number }).num_items]).toEqual([{ eventID: '7K4Q-9XWD' }, 10, 12])
    expect(tiktok().find(a => a[1] === 'Purchase')![3]).toEqual({ event_id: '7K4Q-9XWD' })
    expect(JSON.stringify([google(), meta(), tiktok(), tab.scripts, [...tab.session], history.state])).not.toContain('secret-token')
    tab.open('/thanks?gclid=Abc_1', { how: 'reload' })
    p = await page()
    p.startTrackers(configWith({ answer: YES }))
    await soon()
    expect(outside(tab)).toEqual(NOTHING)
  })
  it('goes only to those the buyer allowed, even when this browser allows more', async () => {
    const tab = newTab()
    withIds(tab)
    tab.answers['POST /api/orders/secret-token/told'] = { ...SALE, ads: false, click: null }
    tab.open('/o/secret-token')
    let p = await page()
    await p.afterPaying(order, configWith({ answer: YES }))
    expect(tab.go()).toBe('/thanks')
    p = await page()
    p.startTrackers(configWith({ answer: YES }))
    await soon()
    expect([tab.scripts, events('purchase').length, events('conversion')]).toEqual([['https://www.googletagmanager.com/gtag/js?id=G-TEST1'], 1, []])
    tab.answers['POST /api/orders/secret-token/told'] = { ...SALE, stats: false }
    tab.open('/o/secret-token')
    p = await page()
    await p.afterPaying(order, configWith({ answer: YES }))
    tab.go()
    p = await page()
    p.startTrackers(configWith({ answer: YES }))
    await soon()
    expect([tab.scripts.length, tab.scripts[0], events('purchase'), events('conversion').length]).toEqual([3, 'https://www.googletagmanager.com/gtag/js?id=AW-123', [], 1])
  })
  it('stays with us when there is nothing to tell', async () => {
    const tab = newTab()
    tab.answers['POST /api/orders/secret-token/told'] = { sale: null, stats: false, ads: false, click: null }
    tab.open('/o/secret-token')
    const p = await page()
    expect(await p.afterPaying(order, configWith({ answer: YES }))).toBe(false)
    tab.sent.length = 0
    for (const [o, privacy, practice] of [[order, { answer: null }, false], [order, { answer: YES }, true], [order, { answer: YES, signal: true }, false], [{ ...order, practice: true }, { answer: YES }, false], [{ ...order, kind: 'voucher' }, { answer: YES }, false],
      [{ ...order, channel: 'kiosk' }, { answer: YES }, false], [order, { answer: { link: true, stats: false, ads: false } }, false], [order, { answer: YES, stats: false, ads: [] }, false]] as [OrderView, object, boolean][]) {
      expect(await p.afterPaying(o, configWith(privacy, practice))).toBe(false)
    }
    expect([tab.sent, tab.asked]).toEqual([[], []])
  })
  it('is none when something else lies in its place', async () => {
    const tab = newTab()
    withIds(tab)
    for (const odd of ['{', '7', '{"tries":1}', '{"sale":{}}']) {
      tab.session.set('is_sale', odd)
      tab.open('/thanks')
      const p = await page()
      p.startTrackers(configWith({ answer: YES }))
      await soon()
      expect([p.thanksFor(), outside(tab), tab.session.size]).toEqual([null, NOTHING, 0])
      tab.session.set('is_sale', odd)
      tab.answers['POST /api/orders/secret-token/told'] = SALE
      tab.open('/o/secret-token')
      expect(await (await page()).afterPaying(order, configWith({ answer: YES }))).toBe(true)
    }
  })
  it('takes away what the makers left', async () => {
    const tab = newTab('tickets.shop.example')
    tab.open('/')
    const p = await page()
    tab.cookies.push('_ga=1', '_ga_ABC=2', '_fbp=3', 'ttcsid_X=4', 'is_other=5')
    tab.local.set('multiFbc', 'x')
    tab.local.set('is_locale', '"es"')
    tab.session.set('is_cart_x', '{"qty":{"a":1}}')
    const said: string[][] = [], keep = localStorage.setItem
    localStorage.setItem = (k, v) => { said.push([k, v]); keep(k, v) }
    p.forgetTrackers()
    const gone = tab.cookies.filter(c => c.includes('Max-Age=0'))
    expect(said).toEqual([['is_no', '1']])   // so that the other tabs hear of it
    expect(gone).toContain('_ga=; Max-Age=0; Path=/; Domain=.shop.example')
    expect([gone.length, gone.some(c => c.startsWith('is_other')), [...tab.local.keys()], [...tab.session.keys()]]).toEqual([12, false, ['is_locale'], ['is_cart_x']])
  })
  it('knows every cookie of theirs by its name, and none of ours', async () => {
    const tab = newTab('localhost')
    tab.open('/')
    const p = await page(), theirs = ['_ga', '_ga_X1', '_gcl_au', '_gac_1', '_fbp', '_fbc', '_fbleid', '_ttp', '_tt_enable_cookie', 'ttcsid', 'ttcsid_', 'ttcsid_C1', 'ttclid']
    tab.cookies.push(...[...theirs, '_gat', 'session', 'is_ok', 'my_ga'].map(n => `${n}=1`))
    p.forgetTrackers()
    expect(tab.cookies.filter(c => c.includes('Max-Age=0')).map(c => c.split('=')[0])).toEqual(theirs)
  })

  // ---- when it cannot be told now ----

  const told = async (tab: Tab) => {
    withIds(tab)
    tab.answers['POST /api/orders/secret-token/told'] = SALE
    const p = await watched(tab, '/o/secret-token')
    expect(await p.afterPaying(order, configWith({ answer: YES }))).toBe(true)
    // the server gives it away once
    tab.answers['POST /api/orders/secret-token/told'] = { sale: null, stats: false, ads: false, click: null }
  }
  const thanks = async (tab: Tab, answer = YES) => {
    const p = await watched(tab, new URL(tab.asked.at(-1)!.url).pathname)
    p.startTrackers(configWith({ answer }))
    await soon()
    return p
  }
  /** the order's page once more, and whether it leads to the trackers */
  const again = async (tab: Tab, how: 'reload' | 'back_forward' = 'reload') => (await watched(tab, '/o/secret-token', how)).afterPaying(order, configWith({ answer: YES }))

  it('waits with the server while a name lies in this tab, or something of a kiosk', async () => {
    const tab = newTab()
    tab.answers['POST /api/orders/secret-token/told'] = SALE
    tab.session.set('is_cart_other', '{"name":"Anna"}')
    expect([await again(tab), tab.sent, tab.asked]).toEqual([false, [], []])
    tab.session.clear()
    expect([await again(tab), tab.sent.length, tab.asked.length]).toEqual([true, 1, 1])
  })
  it('is kept when the guest was faster than the scripts, and told the next time this order is opened', async () => {
    const tab = newTab()
    await told(tab)
    let p = await thanks(tab)
    expect([tab.scripts.length, tab.session.size]).toEqual([3, 0])
    p.says('pagehide', { persisted: false })
    // whoever steps back wants the tickets
    expect([await again(tab, 'back_forward'), tab.asked]).toEqual([false, []])
    expect([await again(tab), tab.asked.map(a => new URL(a.url).pathname)]).toEqual([true, ['/thanks']])
    p = await thanks(tab)
    expect([events('purchase').length, JSON.stringify([...tab.session]).includes('secret-token')]).toEqual([1, false])
    p.put[1].onload!()
    await soon()
    p.says('pagehide', { persisted: false })
    expect([tab.session.size, await again(tab), tab.asked]).toEqual([0, false, []])
  })
  it('does not take the kept sale of another order for this one', async () => {
    const tab = newTab()
    await told(tab)
    ;(await thanks(tab)).says('pagehide', { persisted: false })
    tab.answers['POST /api/orders/other-token/told'] = { ...SALE, sale: { ...SALE.sale!, order: 'AAAA-BBBB' } }
    const p = await watched(tab, '/o/other-token')
    tab.sent.length = 0
    expect(await p.afterPaying({ ...order, token: 'other-token', number: 'AAAA-BBBB' }, configWith({ answer: YES }))).toBe(true)
    expect(tab.sent.map(s => s.path)).toEqual(['/api/orders/other-token/told'])
    await thanks(tab)
    expect((events('purchase')[0] as { transaction_id: string }).transaction_id).toBe('AAAA-BBBB')
  })
  it('is not told a second time once a single script has it, and is given up when a blocker keeps all of them out', async () => {
    for (const come of [['onerror', 'onload'], ['onerror', 'onerror', 'onerror']] as const) {
      const tab = newTab()
      await told(tab)
      const p = await thanks(tab)
      p.put[0][come[0]]!()
      await soon()
      // one that stays away says nothing about the others
      p.says('pagehide', { persisted: false })
      expect(tab.session.has('is_sale')).toBe(true)
      tab.session.clear()
      come.slice(1).forEach((what, i) => p.put[i + 1][what]!())
      await soon()
      p.says('pagehide', { persisted: false })
      expect(tab.session.size).toBe(0)
    }
  })
  it('is tried three times and then never again', async () => {
    const tab = newTab()
    await told(tab)
    for (const more of [true, true, false]) {
      const p = await thanks(tab)
      p.says('pagehide', { persisted: false })
      expect(await again(tab)).toBe(more)
    }
    expect(tab.session.size).toBe(0)
  })
  it('is dropped when the visitor says no before it was told', async () => {
    const tab = newTab()
    await told(tab)
    const p = await thanks(tab, { ...YES, stats: false, ads: false })
    p.says('pagehide', { persisted: false })
    expect([tab.scripts, tab.session.size]).toEqual([[], 0])
    await told(tab)
    p.forgetTrackers()
    expect([tab.session.size, tab.local.size]).toEqual([0, 0])
  })
  it('is over for an exhibition without trackers', async () => {
    const tab = newTab()
    await told(tab)
    tab.answers['GET /api/trackers'] = {}
    const p = await thanks(tab)
    p.says('pagehide', { persisted: false })
    expect([tab.sent.at(-1)!.path, tab.scripts, tab.session.size]).toEqual(['/api/trackers?run=titanic-chicago', [], 0])
  })
  it('asks for the trackers again when the server cannot answer, and keeps the sale when it never does', async () => {
    const tab = newTab()
    await told(tab)
    vi.useFakeTimers()
    tab.status['GET /api/trackers'] = 503
    const p = await watched(tab, '/thanks'), asked = () => tab.sent.filter(s => s.path.startsWith('/api/trackers')).length
    p.startTrackers(configWith({ answer: YES }))
    await vi.advanceTimersByTimeAsync(500)
    expect(asked()).toBe(1)
    tab.status['GET /api/trackers'] = 200
    await vi.advanceTimersByTimeAsync(600)
    expect([asked(), events('purchase').length]).toEqual([2, 1])
    vi.useRealTimers()
    await told(tab)
    vi.useFakeTimers()
    tab.status['GET /api/trackers'] = 503
    tab.sent.length = 0
    const q = await watched(tab, '/thanks')
    q.startTrackers(configWith({ answer: YES }))
    await vi.advanceTimersByTimeAsync(60_000)
    q.says('pagehide', { persisted: false })
    expect([asked(), tab.scripts, tab.session.has('is_sale')]).toEqual([4, [], true])
  })
  it('is kept when the server answers later than a guest waits for the tickets', async () => {
    const tab = newTab()
    withIds(tab)
    tab.answers['POST /api/orders/secret-token/told'] = SALE
    const p = await watched(tab, '/o/secret-token'), quick = fetch
    vi.useFakeTimers()
    vi.stubGlobal('fetch', async (...a: Parameters<typeof fetch>) => { const answer = await quick(...a); await new Promise(done => setTimeout(done, 5000)); return answer })
    const leaving = p.afterPaying(order, configWith({ answer: YES }))
    await vi.advanceTimersByTimeAsync(2001)
    expect([await leaving, tab.asked, tab.session.size]).toEqual([false, [], 0])
    await vi.advanceTimersByTimeAsync(3000)
    vi.useRealTimers()
    expect([tab.asked, JSON.stringify([...tab.session]).includes('secret-token')]).toEqual([[], false])
    tab.sent.length = 0
    expect([await again(tab), tab.sent]).toEqual([true, []])
  })
  it('gives scripts that are still on their way a moment before the tickets, and no guest waits longer than a second and a half', async () => {
    const tab = newTab(), over = async (p: { lastWord: () => Promise<unknown> }, ms: number) => { let done = false; void p.lastWord().then(() => { done = true }); await vi.advanceTimersByTimeAsync(ms); return done }
    await told(tab)
    vi.useFakeTimers()
    const start = async (o: { answer: typeof YES }) => { const p = await watched(tab, '/thanks'); p.startTrackers(configWith(o)); await vi.advanceTimersByTimeAsync(5); return p }
    let p = await start({ answer: YES })
    expect([await over(p, 1400), await over(p, 1600)]).toEqual([false, true])
    vi.useRealTimers()
    await told(tab)
    vi.useFakeTimers()
    p = await start({ answer: YES })
    p.put.forEach(el => el.onload!())
    expect([await over(p, 200), await over(p, 150)]).toEqual([false, true])
    // nothing runs here: nobody waits
    p = await start({ answer: { ...YES, stats: false, ads: false } })
    expect(await over(p, 1)).toBe(true)
    vi.useRealTimers()
    await told(tab)
    tab.answers['GET /api/trackers'] = {}
    vi.useFakeTimers()
    p = await start({ answer: YES })
    expect(await over(p, 1)).toBe(true)
  })

  // ---- what the guest sees meanwhile ----

  /** /thanks as it is drawn, with the button to the tickets when there is one */
  const drawn = async (locale: Locale = 'en') => {
    const [{ Thanks }, { LocaleProvider }] = [await import('../web/store/Thanks'), await import('../web/lib/i18n')]
    let made: ReactElement<{ children: unknown }> | null = null
    const html = renderToStaticMarkup(h(LocaleProvider, { fixed: locale, children: h(() => (made = Thanks())) }))
    const button = ([made!.props.children].flat() as ReactElement<{ onClick?: () => void }>[]).find(el => el.props.onClick)
    return { html, press: () => button!.props.onClick!() }
  }

  it('leads to the tickets with one press, which is a step back in this tab, once the scripts have had their moment', async () => {
    const tab = newTab(), back = vi.fn()
    await told(tab)
    await thanks(tab)
    for (const locale of ['en', 'es'] as const) {
      const { html } = await drawn(locale)
      expect(html).toContain(translate(locale, 'thanks.ready', { show: 'Titanic' }))
      expect([html.match(/<button[^>]*>/g), html.includes('<a ')]).toEqual([['<button type="button" class="btn primary big">'], false])
    }
    Object.assign(history, { length: 3, back })
    const { press } = await drawn()
    vi.useFakeTimers()
    press()
    await vi.advanceTimersByTimeAsync(1400)
    expect(back).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(200)
    expect([back.mock.calls.length, tab.asked]).toEqual([1, []])
    // opened in a tab without a page before it: the guest finds the tickets by email
    Object.assign(history, { length: 1 })
    press()
    await vi.advanceTimersByTimeAsync(1600)
    expect([back.mock.calls.length, tab.asked.map(a => new URL(a.url).pathname)]).toEqual([1, ['/find']])
  })
  it('knows of no sale when somebody opens /thanks on its own, and says where the tickets are', async () => {
    const tab = newTab()
    withIds(tab)
    tab.open('/thanks')
    const p = await page()
    p.startTrackers(configWith({ answer: YES }))
    await soon()
    expect([tab.sent, outside(tab)]).toEqual([[], NOTHING])
    for (const locale of ['en', 'es'] as const) {
      const { html } = await drawn(locale)
      expect(html).toContain(translate(locale, 'thanks.alone'))
      expect([html.match(/<a [^>]*>/g), html.includes('<button')]).toEqual([['<a href="/find" class="btn">'], false])
    }
  })
})
