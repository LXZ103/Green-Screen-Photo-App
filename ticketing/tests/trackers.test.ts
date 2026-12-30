// Ad trackers, the server's half: whose may start for which visitor, what is told about a sale and that it is told once, and the back office's page about them.
// What a page of the store does with it is in trackers-page.test.ts; that nothing goes out in a real browser is what scripts/check-trackers.mjs looks at.
import { createElement as h, isValidElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Pricing } from '../shared/api'
import type { RunTrackers, TrackerSet, TrackersPage } from '../shared/api-marketing'
import type { Me } from '../shared/api-staff'
import { sql } from '../server/db/index'
import { createDevice, createStaff } from '../server/domain/auth'
import { refundOrder, settleOrder, type Tender } from '../server/domain/orders'
import { saleFacts, trackerId } from '../server/domain/sale-facts'
import { OK_COOKIE, writeAnswer } from '../server/domain/source'
import { FIXTURE, makeWorld, type Visitor, type World } from './helpers'

interface Part { type: string; props: Record<string, any> }
const given = vi.hoisted(() => {
  Object.assign(globalThis, { window: { addEventListener() {} }, location: { pathname: '/', search: '', hash: '', host: 'test' }, document: { referrer: '' } })   // the kit and the router look at them as they are loaded
  const parts: Part[] = []
  /** writes down every part of the page as it is made */
  const noting = async (original: () => Promise<object>, names: string[]) => {
    const real = await original() as Record<string, (...a: unknown[]) => unknown>
    return { ...real, ...Object.fromEntries(names.map(n => [n, (type: unknown, props: unknown, ...rest: unknown[]) => { if (typeof type === 'string') parts.push({ type, props } as Part); return real[n](type, props, ...rest) }])) }
  }
  return { kept: null as Map<string, unknown> | null, parts, noting, data: undefined as unknown }
})
// The back office's page is drawn here without a browser. What its parts remember is kept from one drawing to the next, each by its place on the page,
// and everything that can be pressed or filled in is written down as it is drawn.
vi.mock('react', async original => {
  const real = await original<typeof import('react')>()
  const place = (first: () => unknown): [string, Map<string, unknown>] => { const at = real.useId(), kept = given.kept!; if (!kept.has(at)) kept.set(at, first()); return [at, kept] }
  return {
    ...real,
    useState: (first: unknown) => { const [at, kept] = place(() => (typeof first === 'function' ? first() : first)); return [kept.get(at), (v: unknown) => { kept.set(at, typeof v === 'function' ? v(kept.get(at)) : v) }] },
    useRef: (first: unknown) => { const [at, kept] = place(() => ({ current: first })); return kept.get(at) },
  }
})
vi.mock('react/jsx-dev-runtime', original => given.noting(original, ['jsxDEV']))
vi.mock('react/jsx-runtime', original => given.noting(original, ['jsx', 'jsxs']))
vi.mock('../web/lib/hooks', async original => ({ ...(await original<object>()), useLoad: () => ({ data: given.data, error: null, loading: false, reload() {}, set: (v: unknown) => { given.data = v } }) }))

import TrackersAdmin from '../web/admin/marketing/trackers'
import { ToastHost } from '../web/ui/kit'

beforeAll(() => { Reflect.deleteProperty(globalThis, 'window') })   // with a window around, the database in memory would take this for a browser
afterEach(() => { vi.unstubAllGlobals() })

const IDS = { google: 'G-TEST12', google_ads: 'AW-123456789/AbC-dEf_1', meta: '123456789012345', tiktok: 'C4TESTAAAAAAAAAAAAAA' }
const EVERY = ['google', 'google_ads', 'meta', 'tiktok'] as const
const buyer = { name: 'Anna Example', email: 'anna@example.com', phone: '555 0199' }
const DAY = '2027-03-11'

let w: World, guest: Visitor
/** a real shop with everything a tracker needs, and a visitor who said yes to all of it. Each test takes one thing away */
beforeEach(async () => {
  w = await makeWorld({ ...FIXTURE, run: { ...FIXTURE.run, slot_capacity: 60 } })
  guest = w.visitor('10.0.0.51')
  w.app.config.practice = false
  w.app.config.adTrackers = ['google', 'meta', 'tiktok']
  await settings({ postal_address: '1 Example Street', support_email: 'help@example.com', privacy_url: 'https://example.com/privacy', trackers: IDS })
  await w.db.run(sql`update runs set is_example = false`)
  says({ link: true, stats: true, ads: true })
})
const settings = (over: Record<string, unknown>) => w.db.run(sql`update orgs set settings = settings || ${sql.json(over)} where id = ${w.orgId}`)
const runSet = (t: RunTrackers) => w.db.run(sql`update runs set trackers = ${t ? sql.json(t) : sql`null`}`)
/** what this browser answered, written the way the server does it */
const says = (said: { link: boolean; stats: boolean; ads: boolean }, makers: Parameters<typeof writeAnswer>[1] = [...EVERY], as = guest) =>
  as.jar.keep(new Headers({ 'set-cookie': `${OK_COOKIE}=${encodeURIComponent(writeAnswer(said, makers, '2027-03-10'))}; Path=/api; Max-Age=1000000` }))
const starts = async (o: { as?: Visitor; run?: string; headers?: Record<string, string> } = {}) => {
  const r = await (o.as ?? guest).api('GET', `/api/trackers${o.run === undefined ? '' : `?run=${o.run}`}`, undefined, o.headers)
  expect(r.status).toBe(200)
  return r.data as TrackerSet
}

describe('what a page of the store may start', () => {
  it('is every maker that is set up, let in and allowed: on the front page, on an exhibition\'s page and after a sale', async () => {
    expect(await starts()).toEqual(IDS)
    expect(await starts({ run: w.slug })).toEqual(IDS)
  })

  /** each of these alone is enough for nothing at all. The visitor, the shop and the order of the checks are the same for all */
  const reasons: [string, () => unknown, (() => Parameters<typeof starts>[0])?][] = [
    ['the server lets nobody in', () => { w.app.config.adTrackers = [] }],
    ['payments are pretend', () => { w.app.config.practice = true }],
    ['the postal address is missing', () => settings({ postal_address: '' })],
    ['the support email is missing', () => settings({ support_email: '' })],
    ['the privacy page is missing', () => settings({ privacy_url: '' })],
    ['the browser asks not to be tracked', () => {}, () => ({ headers: { 'sec-gpc': '1' } })],
    ['nobody has answered yet', () => guest.jar.empty()],
    ['the answer cannot be read', () => guest.jar.keep(new Headers({ 'set-cookie': `${OK_COOKIE}=1.1.1.1; Path=/api` }))],
    ['the answer is no', () => says({ link: false, stats: false, ads: false })],
    ['the answer is a yes to the link alone', () => says({ link: true, stats: false, ads: false })],
    ['a company has come since the yes', () => says({ link: true, stats: true, ads: true }, ['google', 'google_ads', 'meta'])],
    ['somebody is signed in', () => {}, () => ({ headers: { cookie: `${guest.jar.header('/api/trackers')}; is_session=iss_0123456789` } })],
    ['somebody was signed in, and the cookie is still there', () => {}, () => ({ headers: { cookie: `${guest.jar.header('/api/trackers')}; is_session=` } })],
    ['a key comes along that is none of ours', () => {}, () => ({ headers: { authorization: 'Basic eDp5' } })],
    ['the exhibition is an example', () => w.db.run(sql`update runs set is_example = true`), () => ({ run: w.slug })],
    ['the exhibition is not on sale', () => w.db.run(sql`update runs set status = 'paused'`), () => ({ run: w.slug })],
    ['the exhibition is a draft', () => w.db.run(sql`update runs set status = 'draft'`), () => ({ run: w.slug })],
    ['the exhibition is over', () => w.db.run(sql`update runs set status = 'ended'`), () => ({ run: w.slug })],
    ['there is no such exhibition', () => {}, () => ({ run: 'nothing-nowhere' })],
    ['trackers are switched off for the exhibition', () => runSet({ off: true }), () => ({ run: w.slug })],
    ['nothing is set up', () => settings({ trackers: {} })],
  ]
  for (const [why, change, asking] of reasons) {
    it(`is nothing when ${why}`, async () => {
      expect(await starts({ run: asking?.()?.run && w.slug })).toEqual(IDS)
      await change()
      expect(await starts(asking?.())).toEqual({})
    })
  }

  it('is nothing on a kiosk', async () => {
    const { token } = await createDevice(w.db, w.orgId, { kind: 'kiosk', name: 'foyer', run_id: w.runId })
    expect(await starts({ headers: { authorization: `Bearer ${token}` } })).toEqual({})
  })

  it('goes by what was allowed, one purpose at a time', async () => {
    says({ link: true, stats: true, ads: false })
    expect(await starts()).toEqual({ google: IDS.google })
    says({ link: false, stats: false, ads: true })
    expect(await starts()).toEqual({ google_ads: IDS.google_ads, meta: IDS.meta, tiktok: IDS.tiktok })
  })

  it('holds no company that the site does not let in', async () => {
    w.app.config.adTrackers = ['meta']
    expect(await starts()).toEqual({ meta: IDS.meta })
    w.app.config.adTrackers = ['google', 'tiktok']
    expect(await starts()).toEqual({ google: IDS.google, google_ads: IDS.google_ads, tiktok: IDS.tiktok })
  })

  it('is one exhibition\'s own set in place of the company\'s, as a whole, and only on its pages', async () => {
    await runSet({ meta: '999999999999999' })
    expect(await starts({ run: w.slug })).toEqual({ meta: '999999999999999' })
    expect(await starts()).toEqual(IDS)
    // a company that only one exhibition works with is one that visitors are asked about
    await runSet({ meta: '999999999999999' })
    await settings({ trackers: { google: IDS.google } })
    expect(await starts({ run: w.slug })).toEqual({ meta: '999999999999999' })
    says({ link: true, stats: true, ads: true }, ['google'])
    expect([await starts({ run: w.slug }), await starts()]).toEqual([{}, {}])
  })

  it('is never what another company set up', async () => {
    await w.db.run(sql`insert into orgs (id, slug, name, settings) values ('org_other', 'other-company', 'Other Company', '{"trackers": {"google": "G-THEIRS"}}')`)
    await settings({ trackers: {} })
    expect(await starts()).toEqual({})
    await w.db.run(sql`update runs set org_id = 'org_other', trackers = '{"meta": "999999999999999"}'`)
    expect(await starts({ run: w.slug })).toEqual({})
  })
})

// ---- a sale ----

type Bought = { id: string; token: string; number: string }
const mayPay = { actor: 'test', baseUrl: 'http://test', practice: false, holdMinutes: 15 }
/** starts an order in the store. For real the store refuses while it cannot take cards, so this step alone is done as in practice mode */
const begins = async (path: string, body: object, as = guest): Promise<Bought> => {
  w.app.config.practice = true
  const r = await as.api('POST', path, { run: w.slug, buyer, locale: 'en', ...body })
  w.app.config.practice = false
  expect(r.status, JSON.stringify(r.data)).toBe(200)
  return (await w.db.one<Bought>(sql`select id, token, number from orders where token = ${r.data.token}`))!
}
/** two adults at 11:00, unless told otherwise. Not paid yet */
const orders = (over: object = {}, as = guest) => begins('/api/orders', { access: 'timed', date: DAY, time: '11:00', tickets: [{ id: w.ids.adult, qty: 2 }], addons: [], straight: false, ...over }, as)
const gift = (amount: number) => begins('/api/voucher-orders', { amount, recipient_name: 'Friend', recipient_email: 'friend@example.com' })
/** and pays with real money, by the order rules themselves */
const pays = async (o: Bought, tenders: Tender[] = [{ provider: 'card_terminal' }], practice = false): Promise<Bought> => {
  await settleOrder(w.db, o.id, tenders, { ...mayPay, practice, now: new Date('2027-03-10T09:00:00Z'), orgId: w.orgId })
  return o
}
const buys = async (over: object = {}, as = guest) => pays(await orders(over, as))
const told = async (o: { token: string }, as = guest, headers?: Record<string, string>) => {
  const r = await as.api('POST', `/api/orders/${o.token}/told`, undefined, headers)
  expect(r.status, JSON.stringify(r.data)).toBe(200)
  return r.data
}
const NOBODY = { sale: null, stats: false, ads: false, click: null }
const left = async (o: Bought) => (await w.db.one<{ tell: string | null }>(sql`select tell from order_sources where order_id = ${o.id}`))?.tell

describe('a sale', () => {
  it('is told once, with what it was worth and what was bought, and never again', async () => {
    const o = await buys({ promo: 'TEST10', addons: [{ id: w.ids.photo, qty: 1 }] })
    // two adults 40.00 and a photo 12.00, less ten per cent on what the code is for, two booking fees 4.00, and the tax on top, which is not in the value
    const { pricing } = (await guest.api('GET', `/api/orders/${o.token}`)).data as { pricing: Pricing }
    const first = await told(o)
    expect(first).toEqual({
      stats: true, ads: true, click: null,
      sale: {
        order: o.number, value: ((pricing.total - pricing.tax) / 100).toFixed(2), tax: (pricing.tax / 100).toFixed(2), currency: 'USD', promo: 'TEST10', show: w.slug,
        items: [{ id: w.ids.adult, name: 'Adult', kind: 'ticket', price: '20.00', qty: 2 }, { id: w.ids.photo, name: 'One photo', kind: 'addon', price: '12.00', qty: 1 }],
      },
    })
    expect(Number(first.sale.value) + Number(first.sale.tax)).toBeCloseTo(pricing.total / 100, 2)
    expect(await told(o)).toEqual(NOBODY)
    expect(await left(o)).toBeNull()
  })

  it('is told once also when it is asked for many times in the same moment', async () => {
    const o = await buys()
    const answers = await Promise.all(Array.from({ length: 12 }, () => told(o)))
    expect(answers.filter(a => a.sale)).toHaveLength(1)
    expect(answers.filter(a => !a.sale)).toEqual(Array(11).fill(NOBODY))
  })

  it('holds nothing about the person or the visit', async () => {
    const o = await buys()
    const code = (await w.db.query<{ code: string }>(sql`select code from tickets where order_id = ${o.id}`)).map(t => t.code)
    const text = JSON.stringify(await told(o))
    expect(text).toContain(o.number)
    for (const secret of [buyer.name, 'Anna', buyer.email, buyer.phone, o.token, o.id, ...code, DAY, '11:00']) expect(text, secret).not.toContain(secret)
  })

  it('goes only where the buyer said yes and this browser says it too', async () => {
    // the buyer said no, and sends the page to a friend who said yes
    says({ link: false, stats: false, ads: false })
    const friend = w.visitor('10.0.0.52')
    says({ link: true, stats: true, ads: true }, [...EVERY], friend)
    const silent = await buys()
    expect([await told(silent, friend), await left(silent)]).toEqual([NOBODY, null])
    // the buyer allowed counting, the friend's browser only ads: that is no yes to either
    says({ link: true, stats: true, ads: false })
    says({ link: true, stats: false, ads: true }, [...EVERY], friend)
    const counted = await buys()
    expect(await told(counted, friend)).toEqual(NOBODY)
    // and it is still there for the buyer
    expect(await told(counted)).toMatchObject({ sale: { order: counted.number }, stats: true, ads: false })
    // the buyer allowed both, and this browser one of them
    says({ link: true, stats: true, ads: true })
    const both = await buys()
    expect(await told(both, friend)).toMatchObject({ sale: { order: both.number }, stats: false, ads: true })
    expect(await told(both)).toEqual(NOBODY)
    // the other way round: this browser allows more than the buyer did
    says({ link: true, stats: true, ads: false })
    says({ link: true, stats: true, ads: true }, [...EVERY], friend)
    const less = await buys()
    expect(await told(less, friend)).toMatchObject({ sale: { order: less.number }, stats: true, ads: false })
  })

  it('waits when it cannot be told now: nothing is used up by a page that may start nothing', async () => {
    const o = await buys()
    const nobody = w.visitor('10.0.0.53')
    expect(await told(o, nobody)).toEqual(NOBODY)
    expect(await told(o, guest, { 'sec-gpc': '1' })).toEqual(NOBODY)
    expect(await told(o, guest, { cookie: `${guest.jar.header('/api/orders')}; is_session=x` })).toEqual(NOBODY)
    w.app.config.adTrackers = []
    expect(await told(o)).toEqual(NOBODY)
    w.app.config.adTrackers = ['google', 'meta', 'tiktok']
    await runSet({ off: true })
    expect(await told(o)).toEqual(NOBODY)
    await runSet(null)
    expect(await left(o)).toBe('stats,ads')
    expect((await told(o)).sale.order).toBe(o.number)
  })

  it('comes with the ad\'s own mark after a yes to ads, for the company whose ad it was and for no other', async () => {
    const from = (mark: string) => guest.api('POST', '/api/from', { query: `utm_source=x&${mark}`, site: null, run: w.slug })
    await from('gclid=Cj0K_mark')
    expect((await told(await buys())).click).toBe('gclid=Cj0K_mark')
    await from('fbclid=Xy_1')
    expect((await told(await buys())).click).toBe('fbclid=Xy_1')
    // meta is switched off for this show since: google and tiktok have no business with meta's mark
    const meta = await buys()
    await runSet({ google: IDS.google, google_ads: IDS.google_ads, tiktok: IDS.tiktok })
    expect(await told(meta)).toMatchObject({ sale: { order: meta.number }, ads: true, click: null })
    // google analytics is not google's ads
    await from('gclid=Cj0K_mark')
    const google = await buys()
    await runSet({ google: IDS.google, meta: IDS.meta })
    expect(await told(google)).toMatchObject({ sale: { order: google.number }, stats: true, ads: true, click: null })
    // without a yes to ads there is no mark at all, whatever stands beside the order
    await runSet(null)
    says({ link: true, stats: true, ads: false })
    const counted = await buys()
    await w.db.run(sql`update order_sources set ad = 'google', ad_click = 'gclid=Cj0K_mark' where order_id = ${counted.id}`)
    expect(await told(counted)).toMatchObject({ stats: true, ads: false, click: null })
    // nor when this browser says yes to them, and the buyer did not
    const friend = w.visitor('10.0.0.54')
    says({ link: true, stats: true, ads: true }, [...EVERY], friend)
    const other = await buys()
    await w.db.run(sql`update order_sources set ad = 'google', ad_click = 'gclid=Cj0K_mark' where order_id = ${other.id}`)
    expect(await told(other, friend)).toMatchObject({ stats: true, ads: false, click: null })
  })

  it('of an order that is not paid, was paid back, was free, or was pretend is none', async () => {
    const waiting = await orders()
    expect([await told(waiting), await left(waiting)]).toEqual([NOBODY, 'stats,ads'])   // the page may ask again when it is paid
    const back = await buys()
    await refundOrder(w.db, back.id, { reason: 'test' }, { ...mayPay, now: new Date('2027-03-10T09:05:00Z'), orgId: w.orgId })
    expect(await told(back)).toEqual(NOBODY)
    await w.db.run(sql`update ticket_types set price = 0, weekend_price = null where id = ${w.ids.flex}`)
    await w.db.run(sql`update runs set fee_per_ticket = 0`)
    const free = await buys({ access: 'open', date: undefined, time: undefined, tickets: [{ id: w.ids.flex, qty: 1 }] })
    expect(await told(free)).toEqual(NOBODY)
    const pretend = await pays(await orders(), [{ provider: 'practice' }], true)
    expect(await told(pretend)).toEqual(NOBODY)
  })

  it('of an example show, a gift voucher, a kiosk, the desk or a group is none', async () => {
    const wants = async (over: Record<string, unknown>) => {
      const o = await buys()
      expect(await left(o)).toBe('stats,ads')
      for (const [k, v] of Object.entries(over)) await w.db.run(sql`update orders set ${sql.raw(k)} = ${v as string} where id = ${o.id}`)
      return o
    }
    for (const over of [{ channel: 'kiosk' }, { channel: 'box_office' }, { channel: 'group' }, { kind: 'photos' }, { kind: 'voucher' }, { practice: true }, { status: 'refunded' }, { status: 'cancelled' }]) expect(await told(await wants(over)), JSON.stringify(over)).toEqual(NOBODY)
    const o = await buys()
    await w.db.run(sql`update runs set is_example = true`)
    expect([await told(o), await left(o)]).toEqual([NOBODY, 'stats,ads'])
    // a gift voucher really bought in the store
    await w.db.run(sql`update runs set is_example = false`)
    expect(await told(await pays(await gift(2500)))).toEqual(NOBODY)
  })

  it('that a gift voucher helped to pay counts only the new money, in the same share for the tax', async () => {
    const code = async (amount: number) => (await w.db.one<{ code: string }>(sql`select code from vouchers where order_id = ${(await pays(await gift(amount))).id}`))!.code
    // 40.00 + 4.00 fee + 4.40 tax = 48.40, of which 25.00 by voucher: 23.40 is new
    const part = await pays(await orders(), [{ provider: 'voucher', voucher_code: await code(2500) }, { provider: 'card_terminal' }])
    const { sale } = await told(part)
    expect([sale.value, sale.tax]).toEqual(['21.27', '2.13'])
    const whole = await pays(await orders(), [{ provider: 'voucher', voucher_code: await code(5000) }])
    expect(await told(whole)).toEqual(NOBODY)
    // and the back office shows it with the same sum: the one without any new money is passed over
    await w.signIn()
    expect(((await w.api('GET', PAGE)).data as TrackersPage).last_sale).toEqual(sale)
  })

  it('of another company is not there', async () => {
    const o = await buys()
    await w.db.run(sql`insert into orgs (id, slug, name) values ('org_other', 'other-company', 'Other Company')`)
    await w.db.run(sql`update orders set org_id = 'org_other' where id = ${o.id}`)
    expect((await guest.api('POST', `/api/orders/${o.token}/told`)).status).toBe(404)
    expect(await left(o)).toBe('stats,ads')
  })
})

describe('the facts about a sale', () => {
  const line = { kind: 'ticket' as const, id: 'typ_1', name: { en: 'Adult', es: 'Adulto' }, unit: 1100, qty: 2, total: 2200 }
  const facts = (over: Partial<Pricing>, o: Partial<Parameters<typeof saleFacts>[0]> = {}) =>
    saleFacts({ number: '7K4Q-9XWD', currency: 'EUR', promo_code: null, by_voucher: 0, show: 'test-show-testville', pricing: { lines: [line], subtotal: 2200, discount: 0, fees: 0, tax: 200, total: 2200, ...over } as Pricing, ...o })

  it('give the value without tax, whether the tax was in the price or came on top', () => {
    expect(facts({})).toMatchObject({ value: '20.00', tax: '2.00' })                         // 22.00 with the tax in it
    expect(facts({ total: 2400 })).toMatchObject({ value: '22.00', tax: '2.00' })            // 22.00 and the tax on top
    expect(facts({ tax: 0 })).toMatchObject({ value: '22.00', tax: '0.00' })
  })

  it('name what was bought, each with its price, and leave out the line of a gift voucher', () => {
    expect(facts({ lines: [line, { ...line, kind: 'voucher', id: 'gift' }] as Pricing['lines'] })!.items).toEqual([{ id: 'typ_1', name: 'Adult', kind: 'ticket', price: '11.00', qty: 2 }])
  })

  it('are none when no new money came in', () => {
    expect([facts({ total: 0, tax: 0 }), facts({}, { by_voucher: 2200 }), facts({}, { by_voucher: 2300 }), facts({ total: 1, tax: 1 })]).toEqual([null, null, null, null])
  })
})

describe('an id', () => {
  it('is found in whatever was pasted: the id alone, or the whole piece of code around it', () => {
    const found: [Parameters<typeof trackerId>[0], string, string][] = [
      ['google', ' G-AB12CD34EF ', 'G-AB12CD34EF'],
      ['google', '<!-- Google tag (gtag.js) -->\n<script async src="https://www.googletagmanager.com/gtag/js?id=G-AB12CD34EF"></script>\n<script>gtag(\'config\', \'G-AB12CD34EF\');</script>', 'G-AB12CD34EF'],
      ['google_ads', 'AW-123456789/AbC-D_efGh', 'AW-123456789/AbC-D_efGh'],
      ['google_ads', 'gtag(\'event\', \'conversion\', {\'send_to\': \'AW-123456789/AbC-D_efGh12\', \'value\': 1.0});', 'AW-123456789/AbC-D_efGh12'],
      ['meta', '123456789012345', '123456789012345'],
      ['meta', 'fbq(\'init\', \'123456789012345\');\nfbq(\'track\', \'PageView\');', '123456789012345'],
      ['tiktok', 'C4TESTAAAAAAAAAAAAAA', 'C4TESTAAAAAAAAAAAAAA'],
      ['tiktok', 'ttq.load(\'C4TESTAAAAAAAAAAAAAA\');\n  ttq.page();', 'C4TESTAAAAAAAAAAAAAA'],
    ]
    for (const [maker, pasted, id] of found) expect(trackerId(maker, pasted), pasted).toBe(id)
    for (const maker of EVERY) expect(trackerId(maker, ' \n '), maker).toBe('')
  })

  it('is never a code that lets others change the site, nor the id of another maker', () => {
    for (const pasted of ['GTM-ABC1234', '<script src="https://www.googletagmanager.com/gtm.js?id=GTM-ABC1234">', 'GT-ABC1234']) expect([trackerId('google', pasted), trackerId('google_ads', pasted)], pasted).toEqual(['container', 'container'])
    const wrong: [Parameters<typeof trackerId>[0], string][] = [
      ['google', 'AW-123456789'], ['google', 'hello'], ['google_ads', 'AW-123456789'], ['google_ads', 'G-AB12CD34EF'], ['meta', 'G-AB12CD34EF'], ['meta', '12345'], ['meta', 'C4TESTAAAAAAAAAAAAAA'], ['tiktok', '123456789012345678'], ['tiktok', 'fbq(\'init\', \'123456789012345\')'],
    ]
    for (const [maker, pasted] of wrong) expect(trackerId(maker, pasted), `${maker} ${pasted}`).toBeNull()
  })
})

// ---- the back office's page ----

const PAGE = '/api/admin/marketing/trackers'
const EMPTY = { google: '', google_ads: '', meta: '', tiktok: '' }
const activity = () => w.db.query<{ actor: string; entity: string; entity_id: string; detail: unknown }>(sql`select actor, entity, entity_id, detail from audit_log where action = 'trackers.changed' order by at`)
const manager = async () => {
  await createStaff(w.db, w.orgId, { email: 'manager@example.test', name: 'Example Manager', role: 'manager', password: 'a-long-test-password' })
  const as = w.visitor('10.0.0.54')
  await as.api('POST', '/api/auth/login', { email: 'manager@example.test', password: 'a-long-test-password' })
  return as
}

describe('the page "ad trackers"', () => {
  beforeEach(async () => { await w.signIn() })

  it('says what is set up, what is missing, whom the site lets in, and how visitors answered in the last 30 days', async () => {
    const [run] = (await w.api('GET', PAGE)).data.runs
    expect(run).toEqual({ id: w.runId, name: 'Test Show', city: 'Testville', is_example: false, trackers: null })
    await settings({ support_email: '', trackers: { google: IDS.google } })
    w.app.config.adTrackers = ['google']
    // two answers in time, one from before, one while it was only practice
    const { words } = (await guest.api('GET', '/api/config')).data.privacy
    for (const [link, stats] of [[true, true], [true, false]]) await guest.api('POST', '/api/privacy', { link, stats, ads: false, words: words.en.id })
    await w.db.run(sql`insert into privacy_answers (id, org_id, words_id, link, stats, ads, practice, at) values ('prv_old', ${w.orgId}, ${words.en.id}, true, true, true, false, '2027-02-08T08:00:00Z'), ('prv_practice', ${w.orgId}, ${words.en.id}, true, true, true, true, '2027-03-10T08:00:00Z')`)
    await w.db.run(sql`insert into orgs (id, slug, name) values ('org_other', 'other-company', 'Other Company')`)
    await w.db.run(sql`insert into privacy_answers (id, org_id, words_id, link, stats, ads, practice, at) values ('prv_theirs', 'org_other', ${words.en.id}, true, true, true, false, '2027-03-10T08:00:00Z')`)
    expect((await w.api('GET', PAGE)).data).toMatchObject({ practice: false, missing: ['support_email'], allowed: ['google'], company: { google: IDS.google }, answers: { all: 2, link: 2, stats: 1, ads: 0 }, last_sale: null })
  })

  it('shows exhibitions that are still to come or on, and one that is over only while it has a choice of its own', async () => {
    const names = async () => (await w.api('GET', PAGE)).data.runs.length
    expect(await names()).toBe(1)
    await w.db.run(sql`update runs set status = 'ended'`)
    expect(await names()).toBe(0)
    await runSet({ off: true })
    expect(await names()).toBe(1)
    await runSet(null)
    await w.db.run(sql`update runs set status = 'on_sale'`)
    w.setNow('2027-07-10T09:00:00Z')
    await w.signIn()
    expect(await names()).toBe(0)
  })

  it('takes the ids out of what an owner pastes, empty ones away, and writes down in words who changed what', async () => {
    const r = await w.api('PUT', PAGE, { google: `gtag('config', '${IDS.google}');`, google_ads: '', meta: ` ${IDS.meta} `, tiktok: '' })
    expect([r.status, r.data.company]).toEqual([200, { google: IDS.google, meta: IDS.meta }])
    says({ link: true, stats: true, ads: true }, ['google', 'meta'])
    expect(await starts()).toEqual({ google: IDS.google, meta: IDS.meta })
    // the rest of the settings is as it was
    expect((await w.db.one(sql`select settings from orgs where id = ${w.orgId}`))!.settings).toMatchObject({ postal_address: '1 Example Street', support_email: 'help@example.com' })
    // the same once more is no change
    await w.api('PUT', PAGE, { ...EMPTY, google: IDS.google, meta: IDS.meta })
    expect((await w.api('PUT', PAGE, EMPTY)).data.company).toEqual({})
    expect(await activity()).toEqual([
      { actor: expect.any(String), entity: 'trackers', entity_id: w.orgId, detail: { for: 'every exhibition', makers: ['google analytics', 'meta'] } },
      { actor: expect.any(String), entity: 'trackers', entity_id: w.orgId, detail: { for: 'every exhibition', makers: 'none' } },
    ])
  })

  it('refuses what is no id, says why at each field, and changes nothing', async () => {
    const r = await w.api('PUT', PAGE, { google: 'GTM-ABC1234', google_ads: 'AW-123456789', meta: 'hello', tiktok: IDS.tiktok })
    expect(r.status).toBe(400)
    expect(r.data.error.fields).toEqual({
      google: 'that starts with GTM-. such a code lets anyone who can edit it change this site, the pay page too. ask for the one that starts with G- or AW-.',
      google_ads: 'the label after the slash is missing. it looks like AW-123456789/AbCdEf.', meta: 'we cannot find an id in that.',
    })
    expect((await w.api('PUT', PAGE, { ...EMPTY, google: 'GT-ABC1234' })).data.error.fields).toEqual({ google: 'that starts with GT-. ask for the one that starts with G- or AW-.' })
    expect((await w.api('PUT', PAGE, { ...EMPTY, google: 'x'.repeat(20_001) })).data.error.fields.google).toContain('too long')
    expect([(await w.api('GET', PAGE)).data.company, await activity()]).toEqual([IDS, []])
  })

  it('lets one exhibition go its own way, and back', async () => {
    const put = (body: object, run = w.runId) => w.api('PUT', `${PAGE}/${run}`, body)
    const own = async () => (await w.api('GET', PAGE)).data.runs[0].trackers
    expect((await put({ use: 'none' })).data.runs[0].trackers).toEqual({ off: true })
    expect(await starts({ run: w.slug })).toEqual({})
    expect((await put({ use: 'own', ...EMPTY, meta: 'fbq(\'init\', \'999999999999999\')' })).data.runs[0].trackers).toEqual({ meta: '999999999999999' })
    expect(await starts({ run: w.slug })).toEqual({ meta: '999999999999999' })
    // its own with nothing in it would be the same as none, and is asked about; so is what is no id
    expect((await put({ use: 'own', ...EMPTY })).data.error.message).toBe('fill in one of the four, or choose none')
    expect((await put({ use: 'own', ...EMPTY, meta: 'hello' })).data.error.fields).toEqual({ meta: 'we cannot find an id in that.' })
    expect((await put({ use: 'something' })).status).toBe(400)
    expect(await own()).toEqual({ meta: '999999999999999' })
    expect((await put({ use: 'company' })).data.runs[0].trackers).toBeNull()
    await put({ use: 'company' })
    expect(await starts({ run: w.slug })).toEqual(IDS)
    expect((await activity()).map(a => [a.entity_id, a.detail])).toEqual([
      [w.runId, { for: 'Test Show, Testville', makers: 'none' }], [w.runId, { for: 'Test Show, Testville', makers: ['meta'] }], [w.runId, { for: 'Test Show, Testville', makers: 'the same as the company' }],
    ])
    await w.db.run(sql`insert into orgs (id, slug, name) values ('org_other', 'other-company', 'Other Company')`)
    await w.db.run(sql`update runs set org_id = 'org_other'`)
    expect([(await put({ use: 'none' })).status, (await put({ use: 'none' }, 'run_none')).status, (await w.api('GET', PAGE)).data.runs]).toEqual([404, 404, []])
  })

  it('is changed by an owner alone', async () => {
    const as = await manager()
    expect((await as.api('GET', PAGE)).status).toBe(200)
    expect([(await as.api('PUT', PAGE, EMPTY)).status, (await as.api('PUT', `${PAGE}/${w.runId}`, { use: 'none' })).status]).toEqual([403, 403])
    expect([(await guest.api('GET', PAGE)).status, (await guest.api('PUT', PAGE, EMPTY)).status]).toEqual([401, 401])
    expect((await w.api('GET', PAGE)).data).toMatchObject({ company: IDS, runs: [{ trackers: null }] })
  })

  it('shows what the last sale would tell, before anybody is told anything', async () => {
    const last = async () => ((await w.api('GET', PAGE)).data as TrackersPage).last_sale
    expect(await last()).toBeNull()
    const o = await buys()
    const sale = await last()
    expect(sale).toMatchObject({ order: o.number, currency: 'USD', items: [{ name: 'Adult', qty: 2 }] })
    expect((await told(o)).sale).toEqual(sale)
    expect(await last()).toEqual(sale)   // looking uses nothing up, and neither does telling
    // the one that was paid last, whichever was made first
    const later = await buys()
    for (const [at, first] of [['2027-03-10T09:30:00Z', later], ['2027-03-09T09:00:00Z', o]] as const) {
      await w.db.run(sql`update orders set paid_at = ${at} where number = ${later.number}`)
      expect((await last())!.order, at).toBe(first.number)
    }
    // what nobody is ever told about is not shown either: money that went back, photos, a gift voucher, a sale at the desk or a kiosk. Another company's sale is none of ours
    await w.db.run(sql`insert into orgs (id, slug, name) values ('org_other', 'other-company', 'Other Company')`)
    for (const [column, other, own] of [['status', 'refunded', 'paid'], ['kind', 'photos', 'tickets'], ['kind', 'voucher', 'tickets'], ['channel', 'box_office', 'online'], ['channel', 'kiosk', 'online'], ['org_id', 'org_other', w.orgId]] as const) {
      const set = (to: string) => w.db.run(sql`update orders set ${sql.raw(column)} = ${to} where number = ${o.number}`)
      await set(other)
      expect((await last())!.order, other).toBe(later.number)
      await set(own)
    }
    // a sale without new money in it is passed over for the one before
    await w.db.run(sql`update ticket_types set price = 0, weekend_price = null where id = ${w.ids.flex}`)
    await w.db.run(sql`update runs set fee_per_ticket = 0`)
    await buys({ access: 'open', date: undefined, time: undefined, tickets: [{ id: w.ids.flex, qty: 1 }] })
    expect((await last())!.order).toBe(o.number)
    // for real an example and a pretend sale do not count; in practice mode there is nothing else to look at
    await w.db.run(sql`update runs set is_example = true`)
    expect(await last()).toBeNull()
    w.app.config.practice = true
    expect((await last())!.order).toBe(o.number)
    await w.db.run(sql`update orders set practice = true`)
    expect((await last())!.order).toBe(o.number)
    w.app.config.practice = false
    await w.db.run(sql`update runs set is_example = false`)
    expect(await last()).toBeNull()
  })
})

const text = (node: ReactNode): string => (Array.isArray(node) ? node.map(text).join('') : isValidElement<{ children?: ReactNode }>(node) ? text(node.props.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '')
/** the page in the browser of somebody who is signed in, with our own server behind it. A button is pressed by the words on it, a field is known by its number from the top */
async function opens(as: Pick<World, 'api'> = w, role: Me['role'] = 'owner') {
  given.kept = new Map()
  given.data = (await as.api('GET', PAGE)).data
  const page = { going: 0, offline: false, sent: [] as [string, any][], copied: '' }
  vi.stubGlobal('navigator', { clipboard: { writeText: async (t: string) => { page.copied = t } } })
  vi.stubGlobal('fetch', async (path: string, init: { method: string; body?: string }) => {
    if (page.offline) throw new TypeError('no connection')
    page.going++
    const body = init.body ? JSON.parse(init.body) : undefined, r = await as.api(init.method, path, body)
    if (init.method !== 'GET') page.sent.push([path.slice(PAGE.length), body])
    page.going--
    return new Response(JSON.stringify(r.data), { status: r.status, headers: { 'content-type': 'application/json' } })
  })
  const draw = () => { given.parts.length = 0; return renderToStaticMarkup(h(ToastHost, null, h(TrackersAdmin, { me: { role } as Me, params: {} } as unknown as Parameters<typeof TrackersAdmin>[0]))) }
  const all = (type: string) => { draw(); return given.parts.filter(p => p.type === type) }
  const over = async () => { for (let still = 0; still < 3; still = page.going ? 0 : still + 1) await new Promise(r => setTimeout(r, 1)) }
  const buttons = (words: string) => all('button').filter(b => text(b.props.children) === words)
  return {
    page, draw, buttons,
    fields: () => all('input').map(i => i.props.value),
    locked: () => all('input').map(i => !!i.props.disabled),
    /** the choice of the first exhibition */
    choice: () => all('button').filter(b => 'aria-pressed' in b.props).slice(0, 3).filter(b => b.props['aria-pressed']).map(b => text(b.props.children)),
    type: (i: number, value: string) => all('input')[i].props.onChange({ target: { value } }),
    paste: (i: number, value: string): boolean => { let ours = false; all('input')[i].props.onPaste({ clipboardData: { getData: () => value }, preventDefault: () => { ours = true } }); return ours },
    press: async (words: string, which = 0) => {
      const b = buttons(words)[which]
      if (!b || b.props.disabled) throw new Error(`nobody can press "${words}"`)
      b.props.onClick()
      await over()
    },
    words: () => draw().replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, '\'').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').replace(/ ([.,])/g, '$1'),
  }
}
const AGAIN = 'saved. visitors who already said yes are asked again, because the list of companies changed.'

describe('the page "ad trackers" as people see it', () => {
  beforeEach(async () => { await w.signIn() })

  it('takes a whole piece of code, says that it is not saved yet, and shows the id once it is', async () => {
    await settings({ trackers: { google: 'G-OLD123' } })
    const at = await opens()
    expect([at.fields(), at.buttons('save').map(b => [b.props.className, b.props.disabled]), at.words().includes('not saved yet')]).toEqual([['G-OLD123', '', '', ''], [['btn primary', true]], false])
    // the end of one line does not grow together with the start of the next
    expect(at.paste(0, `<script>\n  gtag('js', new Date())\r\n  gtag('config', '${IDS.google}')\n</script>`)).toBe(true)
    expect(at.paste(1, IDS.google_ads)).toBe(false)   // one line goes the browser's own way
    expect([at.fields()[0], at.words().includes('not saved yet')]).toEqual([`<script> gtag('js', new Date()) gtag('config', '${IDS.google}') </script>`, true])
    await at.press('save')
    expect([at.fields(), at.buttons('save')[0].props.disabled, at.words().includes('saved.'), at.words().includes('not saved yet')]).toEqual([[IDS.google, '', '', ''], true, true, false])
    expect((await w.api('GET', PAGE)).data.company).toEqual({ google: IDS.google })
  })

  it('says it when saving brings the question back to everybody who had said yes, and only then', async () => {
    await settings({ trackers: { google: IDS.google } })
    const saves = async (i: number, value: string) => { const at = await opens(); at.type(i, value); await at.press('save'); return at.words() }
    expect(await saves(2, IDS.meta)).toContain(AGAIN)
    for (const [i, value] of [[2, '888888888888888'], [1, IDS.google_ads], [2, '']] as const) {
      const said = await saves(i, value)
      if (i === 1) expect(said).toContain(AGAIN)   // google was the visit counter alone so far
      else expect([said.includes('saved.'), said.includes(AGAIN)]).toEqual([true, false])
    }
    expect([await saves(0, ''), await saves(0, IDS.google)].map(said => said.includes(AGAIN))).toEqual([false, true])   // and a visit counter counts as one more, too
  })

  it('says at the field why something is no id, and saves nothing', async () => {
    const at = await opens()
    at.type(0, 'GTM-ABC1234'); at.type(1, 'AW-123456789')
    await at.press('save')
    for (const why of ['such a code lets anyone who can edit it change this site, the pay page too', 'the label after the slash is missing', 'that was not saved: see the marked fields']) expect(at.words()).toContain(why)
    expect([at.fields().slice(0, 2), (await w.api('GET', PAGE)).data.company]).toEqual([['GTM-ABC1234', 'AW-123456789'], IDS])
  })

  it('saves "none" and "same as the company" as they are pressed, and takes the mark back when that fails', async () => {
    const at = await opens(), kept = async () => (await w.api('GET', PAGE)).data.runs[0].trackers
    expect(at.choice()).toEqual(['same as the company'])
    await at.press('same as the company')
    expect(at.page.sent).toEqual([])
    await at.press('none')
    expect([at.choice(), await kept(), at.words().includes('saved.')]).toEqual([['none'], { off: true }, true])
    at.page.offline = true
    await at.press('same as the company')
    expect([at.choice(), await kept(), at.words().includes('no connection')]).toEqual([['none'], { off: true }, true])
    // what went wrong with one choice is not said about the next
    await at.press('its own')
    expect([at.choice(), at.words().includes('no connection')]).toEqual([['its own'], false])
    at.page.offline = false
    await at.press('same as the company')
    expect([at.choice(), await kept(), at.words().includes('no connection')]).toEqual([['same as the company'], null, false])
  })

  it('opens "its own" with the company\'s ids, saves it only when asked, and never with nothing in it', async () => {
    const at = await opens(), kept = async () => (await w.api('GET', PAGE)).data.runs[0].trackers
    await at.press('its own')
    expect([at.choice(), at.fields().slice(4), at.page.sent, at.words().includes('not saved yet')]).toEqual([['its own'], Object.values(IDS), [], true])
    // one red button on the page, and that is the company's
    expect(at.buttons('save').map(b => b.props.className)).toEqual(['btn primary', 'btn'])
    for (let i = 4; i < 8; i++) at.type(i, '')
    await at.press('save', 1)
    expect([at.words().includes('fill in one of the four, or choose none'), await kept()]).toEqual([true, null])
    at.type(6, "fbq('init', '999999999999999');")
    await at.press('save', 1)
    expect([await kept(), at.fields().slice(4), at.buttons('save')[1].props.disabled, at.words().includes('not saved yet')]).toEqual([{ meta: '999999999999999' }, ['', '', '999999999999999', ''], true, false])
    // looked at once more, it shows what is kept
    const later = await opens()
    expect([later.choice(), later.fields().slice(4)]).toEqual([['its own'], ['', '', '999999999999999', '']])
    await later.press('none'); await later.press('its own')
    expect(later.fields().slice(4)).toEqual(Object.values(IDS))
  })

  it('is read by a manager, who can change nothing', async () => {
    const as = await manager(), at = await opens(as, 'manager')
    expect([at.fields(), at.locked(), at.choice(), at.buttons('save')]).toEqual([Object.values(IDS), [true, true, true, true], [], []])
    expect(at.words()).toMatch(/only an owner can change this\..*Test Show Testville same as the company/)
    expect((await opens()).words()).not.toContain('only an owner')
    expect((await opens()).locked()).toEqual([false, false, false, false])
  })

  it('says what stands in the way: practice mode, what is missing, and whom the site does not let in', async () => {
    const PRACTICE = 'practice mode: nothing is sent to anybody. fill it in, and see below what would be sent.'
    expect((await opens()).words()).not.toMatch(/practice mode|nothing starts yet|does not let/)
    w.app.config.practice = true
    expect((await opens()).words()).toContain(PRACTICE)
    await settings({ postal_address: '', support_email: '', privacy_url: '' })
    expect((await opens()).words()).toContain('nothing starts yet. still missing: the postal address · a support email · the address of your privacy page.')
    w.app.config.adTrackers = ['google', 'meta']
    expect((await opens()).words()).toContain('this site does not let tiktok in yet. ask the person who runs the site to let tiktok in.')
    // a company nobody asked for is no trouble, unless not a single one may come in
    await settings({ trackers: { google: IDS.google } })
    expect((await opens()).words()).not.toContain('does not let')
    await runSet({ tiktok: IDS.tiktok })
    expect((await opens()).words()).toContain('does not let tiktok in yet')
    await runSet(null)
    w.app.config.adTrackers = []
    expect((await opens()).words()).toContain('this site does not let google, meta or tiktok in yet. ask the person who runs the site to let google, meta and tiktok in.')
    expect((await opens()).draw()).not.toMatch(/AD_TRACKERS/i)
  })

  it('keeps the examples folded away, because they never have trackers', async () => {
    const at = await opens()
    expect(at.words()).toContain('Test Show Testville')
    expect(at.words()).not.toContain('example')
    await w.db.run(sql`update runs set is_example = true`)
    const folded = await opens()
    expect(folded.words()).toContain('1 example. no tracker ever starts on it, whatever is chosen here.')
    expect(folded.words()).not.toContain('Test Show')
    await folded.press('show')
    expect(folded.words()).toMatch(/Test Show Testville example/)
    await w.db.run(sql`update runs set status = 'ended'`)
    expect((await opens()).words()).toContain('no exhibition is on or coming up.')
  })

  it('shows what is sent for the last sale like a receipt, and says so when there was none', async () => {
    const none = await opens()
    await none.press('show')
    expect(none.words()).toContain('nothing was sold online yet.')
    const o = await buys({ promo: 'TEST10' }), at = await opens(), { order, value, tax } = (await w.api('GET', PAGE)).data.last_sale
    expect(at.words()).not.toContain(o.number)
    await at.press('show')
    expect(order).toBe(o.number)
    expect(at.words()).toContain(`order number ${o.number} value ${value} tax ${tax} currency USD promo code TEST10 what was bought 2 × Adult`)
  })

  it('says how visitors answer', async () => {
    expect((await opens()).words()).toContain('nobody answered in the last 30 days.')
    const { words } = (await guest.api('GET', '/api/config')).data.privacy, answer = (link: boolean, stats: boolean, ads: boolean) => guest.api('POST', '/api/privacy', { link, stats, ads, words: words.en.id })
    await answer(true, false, true)
    expect((await opens()).words()).toContain('in the last 30 days 1 answer was given. 100 % let us remember the link, 0 % allow visit counters, 100 % allow ads.')
    await answer(false, false, false); await answer(true, true, false)   // the same visitor, who has thought better of it twice
    expect((await opens()).words()).toContain('in the last 30 days 3 answers were given. 67 % let us remember the link, 33 % allow visit counters, 33 % allow ads.')
  })

  it('says "copied" only when it was', async () => {
    const at = await opens(), tried: string[] = []
    vi.stubGlobal('navigator', { clipboard: { writeText: async () => { throw new Error('not allowed') } } })
    for (const works of [false, true]) {
      vi.stubGlobal('document', { createElement: () => ({ value: '', style: {}, select: () => undefined, remove: () => undefined }), body: { appendChild: (area: { value: string }) => { tried.push(area.value) } }, execCommand: () => works })
      const which = at.buttons('copy this list').length ? 'copy this list' : 'could not copy'
      await at.press(which)
      expect([works, at.buttons('copied').length, at.buttons('could not copy').length]).toEqual([works, works ? 1 : 0, works ? 0 : 1])
    }
    expect(tried.map(t => t.slice(0, 9))).toEqual(['thank you', 'thank you'])
  })

  it('answers a second press on a copy button for as long as the first', async () => {
    const at = await opens(), waits: (() => void)[] = []
    const later = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((f: () => void, ms?: number) => (ms === 2500 ? waits.push(f) : (setImmediate(f), 0))) as never)
    const off = vi.spyOn(globalThis, 'clearTimeout').mockImplementation(((n?: number) => { if (n) waits[n - 1] = () => undefined }) as never)
    try {
      await at.press('copy this list'); await at.press('copied')
      waits[0]()   // the time of the first press is over
      expect([waits.length, at.buttons('copied').length]).toEqual([2, 1])
      waits[1]()
      expect(at.buttons('copy this list').length).toBe(1)
    } finally { later.mockRestore(); off.mockRestore() }
  })

  it('hands the person who runs the ads every switch that has to be off, shows the same list on the page, and keeps those words out of the rest of it', async () => {
    const at = await opens()
    await at.press('copy this list')
    const list = at.page.copied.replace(/\s+/g, ' ').trim()
    expect(at.words()).toContain(`copied ${list}`)
    expect(at.page.copied.match(/^\d\. /gm)).toEqual(['1. ', '2. ', '3. ', '4. ', '5. ', '6. ', '7. ', '8. '])
    for (const name of ['enhanced measurement', 'user-provided data', 'manage automatic event detection', 'customer data use', 'enhanced conversions', 'manually using code', 'automatic advanced matching', 'automatic events', 'event setup tool', 'traffic permissions', 'enhanced data postback', 'auto event setup', 'event builder', 'GTM-']) expect(at.page.copied, name).toContain(name)
    await at.press('its own')
    for (const words of [at.words(), (await opens(await manager(), 'manager')).words()]) expect(words.replace(list, '')).not.toMatch(/utm|source\/medium|attribution|last click|conversion|pixel|\btags?\b|container|consent mode|opt-in|\bfeed\b|\bsync|endpoint|token|\bapi\b|allotment|override|column mapping/i)
  })
})
