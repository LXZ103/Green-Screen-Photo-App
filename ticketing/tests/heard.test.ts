// "How did you hear about this exhibition?": who is asked, who may answer and for how long, and that an answer never takes the place of a link we know.
import { createElement as h, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Locale, OrderView } from '../shared/api'
import { HEARD, HEARD_LABELS, type Heard } from '../shared/api-marketing'
import { translate } from '../shared/i18n/index'
import { sql } from '../server/db/index'
import { createDevice, createStaff } from '../server/domain/auth'
import { askHeard } from '../server/domain/heard'
import { refundOrder } from '../server/domain/orders'
import { OK_COOKIE, writeAnswer } from '../server/domain/source'
import { buyer, FIXTURE, makeWorld, type Visitor, type World } from './helpers'

const given = vi.hoisted(() => {
  Object.assign(globalThis, { window: { addEventListener() {} }, location: { pathname: '/', search: '', hash: '', host: 'test' }, document: { referrer: '' } })   // the kit and the router look at them as they are loaded
  return { kept: null as unknown[] | null, at: 0 }
})
// a screen is drawn here without a browser, so nothing keeps what it remembers from one drawing to the next. While `kept` is set, that is kept in there
vi.mock('react', async original => {
  const real = await original<typeof import('react')>()
  const slot = (first: () => unknown) => { const kept = given.kept!, i = given.at++; if (!(i in kept)) kept[i] = first(); return [kept, i] as const }
  return {
    ...real,
    useState: (first: unknown) => { if (!given.kept) return real.useState(first); const [kept, i] = slot(() => (typeof first === 'function' ? first() : first)); return [kept[i], (v: unknown) => { kept[i] = v }] },
    useRef: (first: unknown) => { if (!given.kept) return real.useRef(first); const [kept, i] = slot(() => ({ current: first })); return kept[i] },
  }
})

import { fits, OneButton } from '../web/kiosk/Heard'
import { wordsFor } from '../web/kiosk/words'
import { LocaleProvider } from '../web/lib/i18n'
import { Heard as AtTheDesk, useHeard } from '../web/staff/sell/Heard'
import { Heard as InTheStore } from '../web/store/Heard'

beforeAll(() => { Reflect.deleteProperty(globalThis, 'window') })   // with a window around, the database in memory would take this for a browser
afterEach(() => { vi.unstubAllGlobals() })

let w: World, guest: Visitor
beforeEach(async () => { w = await makeWorld({ ...FIXTURE, run: { ...FIXTURE.run, slot_capacity: 40 } }); guest = w.visitor('10.0.0.41') })

const PAID_AT = '2027-03-10T09:00:00Z', LATE = '2027-03-11T09:00:00Z'   // a whole day later to the second
const order = (over: object = {}) => ({ run: w.slug, access: 'open', tickets: [{ id: w.ids.flex, qty: 1 }], addons: [], buyer, locale: 'en', straight: false, ...over })
/** buys in the store and pays, or fails the test; the order as its page gets it */
const buys = async (over: object = {}, as = guest, headers?: Record<string, string>) => {
  const made = await as.api('POST', '/api/orders', order(over), headers)
  expect(made.status, JSON.stringify(made.data)).toBe(200)
  const paid = await as.api('POST', `/api/orders/${made.data.token}/pay`, { outcome: 'approve' }, headers)
  expect(paid.data.status, JSON.stringify(paid.data)).toBe('paid')
  return paid.data
}
const says = (token: string, heard: Heard | null, as: Visitor = guest, headers?: Record<string, string>) => as.api('POST', `/api/orders/${token}/heard`, { heard }, headers)
const page = async (token: string) => { const { ask_heard, heard } = (await guest.api('GET', `/api/orders/${token}`)).data; return [ask_heard, heard] }
const beside = (token: string) => w.db.one(sql`select s.org_id, s.came, s.source, s.heard, s.heard_at from order_sources s join orders o on o.id = s.order_id where o.token = ${token}`)
const desk = async () => {
  await createStaff(w.db, w.orgId, { email: 'desk@example.test', name: 'Example Seller', role: 'box_office', password: 'a-long-test-password' })
  const seller = w.visitor('10.0.0.42')
  await seller.api('POST', '/api/auth/login', { email: 'desk@example.test', password: 'a-long-test-password' })
  return seller
}
const sells = async (seller: Visitor): Promise<string> => {
  const r = await seller.api('POST', '/api/staff/sales', { run_id: w.runId, access: 'timed', date: '2027-03-10', time: '11:00', tickets: [{ id: w.ids.adult, qty: 1 }], tenders: [{ type: 'cash', tendered: 5000 }] })
  expect(r.status, JSON.stringify(r.data)).toBe(200)
  return r.data.order.view.token
}

describe('an answer', () => {
  it('is kept beside the order for everything one can answer, may be changed, and is taken back with a second tap', async () => {
    const { token } = await buys()
    for (const heard of HEARD) {
      const r = await says(token, heard)
      expect([r.status, r.data]).toEqual([200, { heard }])
      expect(await beside(token), heard).toMatchObject({ org_id: w.orgId, heard, heard_at: new Date(PAID_AT) })
    }
    expect(await page(token)).toEqual([false, 'other'])
    expect((await says(token, null)).data).toEqual({ heard: null })
    expect(await beside(token)).toMatchObject({ heard: null, heard_at: null })
    expect(await page(token)).toEqual([true, null])
  })

  it('goes the same way from the store, a kiosk and the desk: whoever holds the order\'s address may give it', async () => {
    const online = (await buys()).token
    const key = { authorization: `Bearer ${(await createDevice(w.db, w.orgId, { kind: 'kiosk', name: 'foyer', run_id: w.runId })).token}` }
    const kiosk = (await buys({ access: 'timed', date: '2027-03-10', time: '11:00', tickets: [{ id: w.ids.adult, qty: 1 }], buyer: {} }, w, key)).token
    const seller = await desk(), sold = await sells(seller)
    expect((await says(online, 'poster')).data).toEqual({ heard: 'poster' })
    expect((await says(kiosk, 'friends', w, key)).data).toEqual({ heard: 'friends' })
    expect((await says(sold, 'press', seller)).data).toEqual({ heard: 'press' })
    const rows = await w.db.query(sql`select o.channel, s.heard, s.came from order_sources s join orders o on o.id = s.order_id where s.org_id = ${w.orgId} order by o.channel`)
    expect(rows).toEqual([{ channel: 'box_office', heard: 'press', came: false }, { channel: 'kiosk', heard: 'friends', came: false }, { channel: 'online', heard: 'poster', came: false }])
    // taking back what nobody said leaves no line behind
    const second = await sells(seller)
    expect((await says(second, null, seller)).data).toEqual({ heard: null })
    expect(await beside(second)).toBeUndefined()
  })

  it('is taken for a day after paying, and not a minute longer', async () => {
    const { token } = await buys()
    w.setNow('2027-03-11T08:59:59Z')
    expect([(await says(token, 'poster')).status, await page(token)]).toEqual([200, [false, 'poster']])
    w.setNow(LATE)
    for (const heard of ['search', null] as const) {
      const r = await says(token, heard)
      expect([r.status, r.data.error.code]).toEqual([409, 'heard_closed'])
    }
    expect((await beside(token))!.heard).toBe('poster')
  })

  it('is for a paid order alone, and one that is there: not for a group, a gift voucher, or money that went back', async () => {
    const pending = (await guest.api('POST', '/api/orders', order())).data.token
    expect((await says(pending, 'poster')).data.error.code).toBe('not_asked')

    const gift = (await guest.api('POST', '/api/voucher-orders', { run: w.slug, amount: 2500, buyer, locale: 'en', recipient_name: 'Friend', recipient_email: 'friend@example.com' })).data.token
    expect((await guest.api('POST', `/api/orders/${gift}/pay`, { outcome: 'approve' })).data.status).toBe('paid')
    expect((await says(gift, 'poster')).data.error.code).toBe('not_asked')
    expect(await page(gift)).toEqual([false, null])

    await w.signIn()
    await guest.api('POST', '/api/groups', { run: w.slug, programme: 'school', group_name: 'Example School', contact_name: 'Example Guest', contact_email: 'guest@example.com', size: 12, preferred_date: '2027-03-11', preferred_time: '11:00', locale: 'en' })
    const [asked] = (await w.api('GET', '/api/admin/ops/groups')).data.rows
    const booked = await w.api('POST', `/api/admin/ops/groups/${asked.id}/confirm`, { date: '2027-03-11', time: '11:00', size: 12, pay: 'invoice' })
    expect(booked.status, JSON.stringify(booked.data)).toBe(200)
    const group = (await w.db.one<{ token: string }>(sql`select token from orders where id = ${booked.data.order.id}`))!.token
    expect((await says(group, 'poster')).data.error.code).toBe('not_asked')
    expect(await page(group)).toEqual([false, null])

    const { token } = await buys()
    const { id } = (await w.db.one<{ id: string }>(sql`select id from orders where token = ${token}`))!
    await refundOrder(w.db, id, { reason: 'test' }, { orgId: w.orgId, actor: 'test', baseUrl: 'http://test', practice: true, holdMinutes: 15, now: new Date(PAID_AT) })
    expect((await says(token, 'poster')).data.error.code).toBe('not_asked')
    expect((await says('none', 'poster')).status).toBe(404)
    expect(await w.db.query(sql`select heard from order_sources where heard is not null`)).toEqual([])
  })

  it('never stands in for a link we know: the words of the link stay beside it as they are', async () => {
    guest.jar.keep(new Headers({ 'set-cookie': `${OK_COOKIE}=${encodeURIComponent(writeAnswer({ link: true, stats: false, ads: false }, [], '2027-03-10'))}; Path=/api; Max-Age=100000` }))
    await guest.api('POST', '/api/from', { query: 'utm_source=newsletter&utm_medium=email', site: null, run: w.slug })
    const { token } = await buys()
    expect(await page(token)).toEqual([false, null])   // we know it, so we do not ask
    expect((await says(token, 'friends')).status).toBe(200)
    expect(await beside(token)).toMatchObject({ came: true, source: 'newsletter', heard: 'friends' })
    expect((await says(token, null)).status).toBe(200)
    expect(await beside(token)).toMatchObject({ came: true, source: 'newsletter', heard: null })
  })
})

describe('who is asked in the store', () => {
  const asks = async (over: Partial<Parameters<typeof askHeard>[1]> = {}, now = PAID_AT, set?: Record<string, unknown>) => {
    const { token } = await buys({}, w.visitor(`10.0.1.${(await w.db.one<{ n: number }>(sql`select count(*)::int as n from orders`))!.n + 1}`))
    const o = (await w.db.one<{ id: string; org_id: string; channel: string; kind: string; paid_at: Date }>(sql`select id, org_id, channel, kind, paid_at from orders where token = ${token}`))!
    if (set) for (const [k, v] of Object.entries(set)) await w.db.run(sql`update order_sources set ${sql.raw(k)} = ${v as string} where order_id = ${o.id}`)
    return askHeard(w.db, { ...o, ...over }, new Date(now))
  }

  it('everybody of whom we know nothing, or only that nobody sent them', async () => {
    expect(await asks()).toBe(true)
    expect(await asks({}, PAID_AT, { came: true })).toBe(true)
    // the desk and a kiosk ask on screens of their own
    for (const channel of ['kiosk', 'box_office', 'group']) expect(await asks({ channel }), channel).toBe(false)
    expect(await asks({ kind: 'photos' })).toBe(true)
    expect(await asks({ kind: 'voucher' })).toBe(false)
    expect(await asks({ paid_at: null })).toBe(false)
  })

  it('and nobody who has answered, whose link, ad or website we know, or who paid more than a day ago', async () => {
    for (const [k, v] of Object.entries({ heard: 'poster', source: 'x', medium: 'x', campaign: 'x', ad: 'google', site: 'example.org' })) expect(await asks({}, PAID_AT, { [k]: v }), k).toBe(false)
    expect(await asks({}, '2027-03-11T08:59:59Z')).toBe(true)
    expect(await asks({}, LATE)).toBe(false)
  })

  it('and nobody who paid with the code of a link, however it was typed: that says which one. A code of no link says nothing', async () => {
    const link = (promo: string, org = w.orgId, example = false) => { const id = `${org} ${promo}`; return w.db.run(sql`insert into links (id, org_id, name, place, source, medium, campaign, code, promo, is_example) values (${id}, ${org}, ${id}, 'poster', 'poster', 'print', ${id}, ${id}, ${promo}, ${example})`) }
    const none = (await buys()).token, ten = (await buys({ promo: 'test10' })).token, five = (await buys({ promo: 'FIVER' })).token
    expect([await page(none), await page(ten), await page(five)]).toEqual([[true, null], [true, null], [true, null]])
    await w.db.run(sql`insert into orgs (id, slug, name) values ('org_other', 'other-company', 'Other Company')`)
    await link('TEST10'); await link('FIVER', 'org_other')
    expect([await page(none), await page(ten), await page(five)]).toEqual([[true, null], [false, null], [true, null]])
    // the code of an example link is one for practice alone
    await link('FIVER', w.orgId, true)
    expect(await page(five)).toEqual([false, null])
    await w.db.run(sql`update orders set practice = false`)
    expect([await page(ten), await page(five)]).toEqual([[false, null], [true, null]])
  })

  it('one company never answers for another: its order is not there', async () => {
    const { token } = await buys()
    await w.db.run(sql`insert into orgs (id, slug, name) values ('org_other', 'other-company', 'Other Company')`)
    await w.db.run(sql`update orders set org_id = 'org_other' where token = ${token}`)
    expect((await says(token, 'poster')).status).toBe(404)
    expect((await beside(token))!.heard).toBeNull()
  })
})

/** the small question on a screen, and a server that answers when the test says so: let(true) takes the oldest answer, let(false) loses it on the way */
function shown(Screen: () => ReactElement, locale: Locale = 'en') {
  const kept: unknown[] = [], sent: [string, Heard | null][] = [], waiting: ((ok: boolean) => void)[] = []
  let tree: ReactNode = null
  vi.stubGlobal('fetch', (path: string, init: { body: string }) => {
    sent.push([path, JSON.parse(init.body).heard])
    return new Promise((done, lost) => waiting.push(ok => (ok ? done(new Response(init.body, { headers: { 'content-type': 'application/json' } })) : lost(new TypeError('no connection')))))
  })
  const Held = () => { given.kept = kept; given.at = 0; try { return (tree = Screen()) as ReactElement } finally { given.kept = null } }
  const draw = () => renderToStaticMarkup(h(LocaleProvider, { fixed: locale, children: h(Held) }))
  const parts = (node: ReactNode): ReactElement<Record<string, any>>[] =>
    Array.isArray(node) ? node.flatMap(parts) : !isValidElement<Record<string, any>>(node) ? []
      : [node, ...parts(node.props.children ?? (typeof node.type === 'function' ? (node.type as (p: object) => ReactNode)(node.props) : null))]
  const buttons = () => { draw(); return parts(tree).filter(el => 'aria-pressed' in el.props) }
  return {
    sent, draw, buttons,
    tap: (what: Heard) => { buttons()[HEARD.indexOf(what)].props.onClick() },
    press: (words: string) => { draw(); parts(tree).find(el => el.props.onClick && el.props.children === words)!.props.onClick() },
    let: async (ok: boolean) => { waiting.shift()!(ok); await new Promise(r => setTimeout(r, 5)) },
    /** what is marked on the screen */
    marked: () => HEARD.filter((_, i) => buttons()[i].props['aria-pressed']),
    /** the words on the screen that are not hidden */
    says: () => draw().replace(/<(span|button)\b[^>]*visibility:hidden[^>]*>[^<]*<\/\1>/g, '').replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, '\'').replace(/\s+/g, ' '),
  }
}
const desks = () => shown(() => AtTheDesk({ token: 'secret/1' }))
const stores = (heard: Heard | null = null, locale: Locale = 'en') => shown(() => InTheStore({ order: { token: 'secret/1', heard } as OrderView }), locale)

describe('the small question', () => {
  it('marks a tap at once, and takes it back with a second one', async () => {
    const screen = desks()
    expect(screen.marked()).toEqual([])
    screen.tap('poster')
    expect([screen.marked(), screen.sent]).toEqual([['poster'], [['/api/orders/secret%2F1/heard', 'poster']]])
    await screen.let(true)
    screen.tap('poster')
    expect(screen.marked()).toEqual([])
    await screen.let(true)
    expect(screen.sent.map(s => s[1])).toEqual(['poster', null])
  })

  it('asks the server one thing at a time, so that the last tap wins however fast somebody taps', async () => {
    const screen = desks()
    for (const what of ['poster', 'friends', 'press'] as const) screen.tap(what)
    expect([screen.marked(), screen.sent.map(s => s[1])]).toEqual([['press'], ['poster']])
    await screen.let(true)
    expect(screen.sent.map(s => s[1])).toEqual(['poster', 'press'])
    await screen.let(true)
    expect([screen.marked(), screen.sent.length]).toEqual([['press'], 2])
    // there and back before the server has answered: nothing is left to say
    screen.tap('fever'); screen.tap('press')
    await screen.let(true)
    expect(screen.sent.map(s => s[1]).slice(2)).toEqual(['fever', 'press'])
  })

  it('says at the desk what is saved and what is not, and never marks what the server does not have', async () => {
    const screen = desks()
    screen.tap('poster')
    expect(screen.says()).not.toMatch(/saved/)
    await screen.let(false)
    expect([screen.marked(), screen.says().includes('not saved. tap it again.')]).toEqual([[], true])
    screen.tap('poster')
    expect(screen.says()).not.toMatch(/saved/)
    await screen.let(true)
    expect([screen.marked(), /(?<!not )saved\./.test(screen.says())]).toEqual([['poster'], true])
    // the next one is lost: the mark goes back to what the server has
    screen.tap('friends')
    await screen.let(false)
    expect([screen.marked(), screen.says().includes('not saved. tap it again.')]).toEqual([['poster'], true])
  })

  it('does not trouble anybody with a lost answer when another one was tapped meanwhile: that one gets its own try', async () => {
    const screen = desks()
    screen.tap('poster'); screen.tap('friends')
    await screen.let(false)
    expect([screen.marked(), screen.sent.map(s => s[1]), screen.says().includes('not saved')]).toEqual([['friends'], ['poster', 'friends'], false])
    await screen.let(true)
    expect(screen.marked()).toEqual(['friends'])
  })

  it('has the same nine answers everywhere, none of them red, and starts from what the guest said before', () => {
    const desk = desks()
    expect(desk.buttons().map(b => b.props.children)).toEqual(HEARD.map(h => HEARD_LABELS[h]))
    expect(desk.says()).toContain('how did they hear about us? ask if you like.')
    for (const locale of ['en', 'es'] as const) {
      const store = stores(null, locale)
      expect(store.buttons().map(b => b.props.children)).toEqual(HEARD.map(h => translate(locale, `heard.${h}`)))
      expect([store.says().includes(translate(locale, 'heard.ask')), store.says().includes(translate(locale, 'heard.thanks'))]).toEqual([true, false])
    }
    for (const screen of [desk, stores()]) expect(screen.draw()).not.toContain('primary')
    expect(stores('search').marked()).toEqual(['search'])
  })

  it('thanks a guest once the answer is kept, in the place of the question, and says nothing when it was lost', async () => {
    const store = stores()
    store.tap('friends')
    const [ask, thanks] = [translate('en', 'heard.ask'), translate('en', 'heard.thanks')]
    expect([store.says().includes(ask), store.says().includes(thanks)]).toEqual([true, false])
    await store.let(false)
    expect([store.marked(), store.says().includes(ask), /not saved|wrong|try again/i.test(store.says())]).toEqual([[], true, false])
    store.tap('friends')
    await store.let(true)
    expect([store.marked(), store.says().includes(ask), store.says().includes(thanks)]).toEqual([['friends'], false, true])
    expect(store.draw().split('grid-area:1 / 1').length).toBe(3)   // both keep their room, so no button moves under a finger
  })

  it('leaves the keyboard at the desk where it is: enter still means the next guest', () => {
    for (const button of desks().buttons()) {
      let kept = false
      button.props.onMouseDown({ preventDefault: () => { kept = true } })
      expect(kept).toBe(true)
    }
  })

  it('is one button on a tablet: it opens the nine answers, one tap answers and closes them, and it thanks once that is kept', async () => {
    const words = wordsFor('en', 'USD', 'US'), ask = words.t('heard.ask'), thanks = words.t('heard.thanks')
    const tablet = shown(() => OneButton({ w: words, ...useHeard('secret/1'), over: null }))
    expect([tablet.buttons(), tablet.says().trim()]).toEqual([[], ask])
    tablet.press(ask)
    expect(tablet.buttons().map(b => b.props.children)).toEqual(HEARD.map(h => words.t(`heard.${h}`)))
    tablet.press(words.t('back'))
    expect([tablet.buttons(), tablet.sent]).toEqual([[], []])
    // lost on the way: it asks again and says nothing about it
    tablet.press(ask); tablet.tap('passing')
    expect([tablet.buttons(), tablet.sent]).toEqual([[], [['/api/orders/secret%2F1/heard', 'passing']]])
    await tablet.let(false)
    expect(tablet.says().trim()).toBe(ask)
    tablet.press(ask)
    expect(tablet.marked()).toEqual([])
    tablet.tap('friends')
    await tablet.let(true)
    expect([tablet.buttons(), tablet.says().trim(), tablet.draw().includes('primary')]).toEqual([[], thanks, false])
  })

  it('stands on a kiosk only where the codes leave room for it, and never on a low screen', () => {
    expect(fits(1920, 1500, 1200, 300, 80)).toBe('all')
    expect(fits(1920, 1500, 1201, 300, 80)).toBe('button')
    expect(fits(1920, 1500, 1420, 300, 80)).toBe('button')
    expect(fits(1920, 1500, 1421, 300, 80)).toBe('nothing')
    expect(fits(700, 1500, 100, 300, 80)).toBe('all')
    expect(fits(699, 1500, 100, 300, 80)).toBe('nothing')
    // beside the line about the photos the button needs no height of its own, so it stands there however much the codes take: it came and went with them
    expect([fits(1920, 1500, 1200, 300, null), fits(1920, 1500, 1201, 300, null), fits(820, 500, 900, 300, null), fits(699, 1500, 100, 300, null)]).toEqual(['all', 'button', 'button', 'nothing'])
  })
})
