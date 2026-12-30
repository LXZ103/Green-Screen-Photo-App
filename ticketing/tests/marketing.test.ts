// What the company has filled in about itself, what its guests are told and asked because of it, shows that are only coming,
// the places fever sells, addresses of links nobody made, and what is deleted after a while.
import { beforeEach, describe, expect, it } from 'vitest'
import type { Locale } from '../shared/api'
import { TRACKER_MAKERS, type GuestCompany, type TrackerMaker } from '../shared/api-marketing'
import { askText, choicesText, newsText, waitingText } from '../shared/guest-words'
import { sql } from '../server/db/index'
import { createStaff } from '../server/domain/auth'
import { capacityOf, hallOf } from '../server/domain/catalog'
import { sweepMarketing } from '../server/domain/marketing'
import { writeAnswer } from '../server/domain/source'
import { buyer, makeWorld, type Visitor, type World } from './helpers'

let w: World
beforeEach(async () => { w = await makeWorld() })

const COMPANY = '/api/admin/marketing/company'
const order = (over: object = {}) => ({ run: w.slug, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty: 1 }], addons: [], buyer, locale: 'en', ...over })
const config = async (as: Visitor = w, headers?: Record<string, string>) => (await as.api('GET', '/api/config', undefined, headers)).data
const activity = () => w.db.query(sql`select action, detail from audit_log where action = 'company.changed' order by at`)

describe('the company, as guests see it', () => {
  it('is read by managers and changed by owners, and says what is missing', async () => {
    const manager = w.visitor('10.0.0.20')
    await createStaff(w.db, w.orgId, { email: 'manager@example.com', name: 'Example Manager', role: 'manager', password: 'another-long-password' })
    await manager.api('POST', '/api/auth/login', { email: 'manager@example.com', password: 'another-long-password' })
    await w.signIn()
    const empty = { name: w.app.config.orgName, postal_address: '', support_email: '', privacy_url: '', remember_until_no: false, missing: ['postal_address', 'support_email', 'privacy_url'] }
    expect((await w.api('GET', COMPANY)).data).toEqual({ ...empty, can_change: true })
    expect((await manager.api('GET', COMPANY)).data).toEqual({ ...empty, can_change: false })
    const input = { postal_address: '  1 Example Street,\n Springfield \n IL 62701 ', privacy_url: 'https://example.com/privacy#us', remember_until_no: true }
    expect((await manager.api('PUT', COMPANY, input)).status).toBe(403)
    const saved = { postal_address: '1 Example Street, Springfield, IL 62701', privacy_url: 'https://example.com/privacy#us', remember_until_no: true, missing: ['support_email'] }
    expect((await w.api('PUT', COMPANY, input)).data).toEqual({ ...empty, ...saved, can_change: true })
    expect((await manager.api('GET', COMPANY)).data).toMatchObject(saved)
    // what was changed is in the activity list, in words; saving the same again is no change
    expect(await activity()).toEqual([{ action: 'company.changed', detail: { changed: ['postal address', 'privacy page', 'remember where a guest came from until they say no'] } }])
    await w.api('PUT', COMPANY, { ...saved })
    await w.api('PUT', COMPANY, { ...saved, privacy_url: '' })
    expect((await activity()).map(a => a.detail.changed)).toEqual([expect.any(Array), ['privacy page']])
  })

  it('takes only a page that guests can open, and leaves the other settings as they are', async () => {
    await w.signIn()
    const settings = async () => (await w.db.one(sql`select settings from orgs where id = ${w.orgId}`))!.settings
    await w.db.run(sql`update orgs set settings = settings || '{"support_email": "hello@example.com", "box_office_refunds": true, "trackers": {"google": "G-TEST"}}'::jsonb`)
    const input = { postal_address: 'x', privacy_url: '', remember_until_no: false }
    for (const privacy_url of ['example.com/privacy', 'http://example.com/privacy', 'javascript:alert(1)', 'https://localhost', 'https://me:secret@example.com/', 'https://']) {
      const r = await w.api('PUT', COMPANY, { ...input, privacy_url })
      expect([r.status, r.data.error?.fields], privacy_url).toEqual([400, { privacy_url: 'that is not a web address. it starts with https://' }])
    }
    expect((await w.api('PUT', COMPANY, { ...input, postal_address: 'x'.repeat(301) })).data.error.fields).toEqual({ postal_address: 'use 300 characters or fewer' })
    expect((await w.api('PUT', COMPANY, input)).status).toBe(200)
    expect(await settings()).toEqual({ support_email: 'hello@example.com', box_office_refunds: true, trackers: { google: 'G-TEST' }, ...input })
    // and the settings page next to it leaves these alone
    expect((await w.api('PUT', '/api/admin/settings', { name: 'Example Company', box_office_refunds: false, support_email: null })).status).toBe(200)
    expect(await settings()).toMatchObject({ postal_address: 'x', trackers: { google: 'G-TEST' } })
  })
})

describe('what the store is told', () => {
  it('in practice mode fills what is missing with examples, which are never saved', async () => {
    const c = await config()
    expect(c).toMatchObject({
      org: w.app.config.orgName, practice: true, mail: false, hold_minutes: w.app.config.holdMinutes,
      company: { name: w.app.config.orgName, postal_address: '1 Example Street, Exampleville', support_email: 'hello@example.com', privacy_url: 'https://example.com/privacy' },
      privacy: { answer: null, signal: false, ask: 'arrived', stats: false, ads: [], until_no: [] },
    })
    expect(c.news.en.text).toBe(newsText('en', c.company))
    expect(c.waiting.es.text).toBe(waitingText('es', c.company))
    expect(c.privacy.words.es.text).toBe(askText('es', c.org, []))
    expect(c.privacy.choices.en.text).toBe(choicesText('en', c.org, []))
    expect((await w.db.one(sql`select settings from orgs where id = ${w.orgId}`))!.settings).not.toHaveProperty('postal_address')
    // whether emails really go out is a setting of its own, and the practice note in the store reads it here
    w.app.config.email.provider = 'resend'
    expect((await config()).mail).toBe(true)
  })

  it('for real offers news and a waiting list only once everything a guest must be told is there', async () => {
    w.app.config.practice = false
    await w.signIn()
    expect(await config()).toMatchObject({ practice: false, news: null, waiting: null, company: { postal_address: '', privacy_url: '' }, privacy: { ask: 'arrived' } })
    await w.api('PUT', COMPANY, { postal_address: '9 Sample Road, Springfield', privacy_url: 'https://sample.example/privacy', remember_until_no: true })
    expect((await config()).news).toBeNull()
    await w.api('PUT', '/api/admin/settings', { name: 'Example Company', box_office_refunds: false, support_email: 'help@sample.example' })
    const c = await config()
    expect(c.news.en.text).toBe('email me news and offers from Example Company.\noptional, for adults. you can stop at any time. Example Company, 9 Sample Road, Springfield, help@sample.example.\nhow we use your email\nhttps://sample.example/privacy')
    expect(c.waiting.en.text).toContain('Example Company, 9 Sample Road, Springfield, help@sample.example.')
    expect(c.privacy.until_no).toEqual(['US', 'AU', 'MX'])
  })

  it('keeps every text word for word before anybody sees it, and once', async () => {
    const texts = (c: any): { id: string; text: string }[] => [c.privacy.words, c.privacy.choices, c.news, c.waiting].flatMap(t => [t.en, t.es])
    const kept = async () => Object.fromEntries((await w.db.query(sql`select id, body from guest_words where org_id = ${w.orgId}`)).map(r => [r.id, r.body]))
    const first = texts(await config())
    await config(w.visitor('10.0.0.21'))
    expect(await kept()).toEqual(Object.fromEntries(first.map(t => [t.id, t.text])))
    expect(Object.keys(await kept())).toHaveLength(8)
    // other words are another text, and the old ones stay: somebody said yes to them. (What the switches mean names no company, so it is the same as before.)
    await w.signIn()
    await w.api('PUT', '/api/admin/settings', { name: 'Example Company', box_office_refunds: false, support_email: null })
    const second = texts(await config()), all = await kept()
    expect(second.filter(t => first.some(f => f.id === t.id)).map(t => t.text)).toEqual([choicesText('en', 'Example Company', []), choicesText('es', 'Example Company', [])])
    for (const t of [...first, ...second]) expect(all[t.id]).toBe(t.text)
  })

  it('and what this visitor has answered: a yes holds for the companies it named, a no for all of them', async () => {
    const privacy = async (cookie?: string, headers: Record<string, string> = {}) => (await config(w.visitor('10.0.0.22'), { ...(cookie ? { cookie: `is_ok=${cookie}` } : {}), ...headers })).privacy
    const said = (link: boolean, stats: boolean, ads: boolean, makers: TrackerMaker[]) => writeAnswer({ link, stats, ads }, makers, '2027-03-01')
    const none = { link: false, stats: false, ads: false }
    expect(await privacy(said(true, false, false, []))).toMatchObject({ answer: { ...none, link: true }, ask: 'no' })
    expect(await privacy(said(true, true, true, []), { 'sec-gpc': '1' })).toMatchObject({ answer: null, signal: true, ask: 'no' })
    expect(await privacy('rubbish')).toMatchObject({ answer: null, ask: 'arrived' })
    // two companies are set up, and let in
    w.app.config.adTrackers = ['google', 'meta']
    await w.db.run(sql`update orgs set settings = settings || '{"trackers": {"google": "G-TEST", "meta": "123", "tiktok": "not let in"}}'::jsonb`)
    expect(await privacy()).toMatchObject({ answer: null, ask: 'yes', stats: true, ads: ['meta'] })
    expect(await privacy(said(true, true, true, ['google', 'meta']))).toMatchObject({ answer: { link: true, stats: true, ads: true }, ask: 'no' })
    expect(await privacy(said(true, true, true, ['google']))).toMatchObject({ answer: { ...none, link: true }, ask: 'yes' })
    expect(await privacy(said(false, false, false, []))).toMatchObject({ answer: none, ask: 'no' })
    expect((await config()).privacy.words.en.text).toBe(askText('en', w.app.config.orgName, ['google', 'meta']))
  })
})

describe('the texts guests say yes or no to', () => {
  const sets = Array.from({ length: 2 ** TRACKER_MAKERS.length }, (_, n) => TRACKER_MAKERS.filter((_, i) => n & (1 << i)))
  const lines = (locale: Locale, makers: TrackerMaker[]) => choicesText(locale, 'Example Company', makers).split('\n')
  it('never say that nobody else sees the link once a company of ads can read it in the address', () => {
    const nobody = { en: 'we give it to nobody.', es: 'no se lo damos a nadie.' }, seen = { en: 'the companies you allow below can see it too.', es: 'las empresas que permitas más abajo también pueden verlo.' }
    for (const locale of ['en', 'es'] as const) for (const makers of sets) {
      const about = lines(locale, makers)[1], ask = askText(locale, 'Example Company', makers), who = `${locale} ${makers.join('+')}`
      expect([about.endsWith(nobody[locale]), about.endsWith(seen[locale])], who).toEqual([!makers.length, !!makers.length])
      expect(/nobody|a nadie/.test(ask), who).toBe(!makers.length)
    }
  })

  it('are the lines the screens expect: a name and what it means for each switch', () => {
    const c: GuestCompany = { name: 'Example Company', postal_address: '1 Example Street, Exampleville', support_email: 'hello@example.com', privacy_url: 'https://example.com/privacy' }
    for (const locale of ['en', 'es'] as const) {
      for (const makers of sets) {
        const got = lines(locale, makers)
        expect(got, `${locale} ${makers.join('+')}`).toHaveLength(2 + (makers.includes('google') ? 2 : 0) + (makers.some(m => m !== 'google') ? 2 : 0))
        for (const text of [...got, askText(locale, c.name, makers)]) expect(text, `${locale} ${makers.join('+')}`).toMatch(/^[^\n]*\S$/)
      }
      const news = newsText(locale, c).split('\n'), waiting = waitingText(locale, c).split('\n')
      expect([news.length, waiting.length, news[3]]).toEqual([4, 2, c.privacy_url])
      for (const part of [c.name, c.postal_address, c.support_email]) for (const small of [news[1], waiting[1]]) expect(small).toContain(part)
    }
  })
})

describe('an order', () => {
  const buys = async (over: object = {}, as: Visitor = w) => {
    const r = await as.api('POST', '/api/orders', order({ access: 'open', date: undefined, time: undefined, tickets: [{ id: w.ids.flex, qty: 1 }], ...over }))
    expect(r.status, JSON.stringify(r.data)).toBe(200)
    return r.data
  }
  const ticked = async (token: string) => (await w.db.one(sql`select marketing from orders where token = ${token}`))!.marketing

  it('counts the news box as ticked only when it says which of our texts was next to it, and is never refused because of it', async () => {
    const c = await config()
    expect(await ticked((await buys({ news: c.news.en.id })).token)).toBe(true)
    for (const news of [undefined, '', 'gw_nothing', c.waiting.en.id, c.privacy.words.en.id, 5, true, null, 'x'.repeat(65)]) expect(await ticked((await buys({ news }, w.visitor('10.0.0.23'))).token), String(news)).toBe(false)
    expect(await ticked((await buys({ marketing: true }, w.visitor('10.0.0.24'))).token)).toBe(false)   // what an older page of the store still sends
    // a page that has been open since before the company got another name
    await w.signIn()
    await w.api('PUT', '/api/admin/settings', { name: 'Another Name', box_office_refunds: false, support_email: null })
    expect(await ticked((await buys({ news: c.news.en.id }, w.visitor('10.0.0.25'))).token)).toBe(true)
  })

  it('asks how the buyer heard of the show once it is paid, and shows what was answered', async () => {
    const { token, ...pending } = await buys()
    expect(['ask_heard', 'heard', 'news'].filter(k => k in pending)).toEqual([])
    const paid = (await w.api('POST', `/api/orders/${token}/pay`, { outcome: 'approve' })).data
    expect([paid.status, typeof paid.ask_heard, paid.heard]).toEqual(['paid', 'boolean', null])
    await w.db.run(sql`update order_sources set heard = 'poster', heard_at = ${new Date('2027-03-10T09:00:00Z')}`)
    expect((await w.api('GET', `/api/orders/${token}`)).data.heard).toBe('poster')
  })
})

describe('what a browser sends', () => {
  it('is checked before anybody works with it', async () => {
    const wrong: [string, object][] = [
      ['/api/from', {}], ['/api/from', { query: 5, site: null }], ['/api/from', { query: '', site: 5 }], ['/api/privacy', { link: true, stats: true, words: 'x' }], ['/api/privacy', { link: 'yes', stats: true, ads: true, words: 'x' }],
      ['/api/orders/none/heard', { heard: 'somewhere' }], ['/api/waiting', { run: w.slug, email: 'nobody', locale: 'en', words: 'x' }], ['/api/waiting', { run: w.slug, email: 'a@example.com', locale: 'de', words: 'x' }],
      ['/api/news/none', { yes: true }], ['/api/news/none', { yes: 'no' }],
    ]
    for (const [path, body] of wrong) expect((await w.api('POST', path, body)).status, `${path} ${JSON.stringify(body).slice(0, 60)}`).toBe(400)
  })

  it('to the address of a link always leads to our own pages, never to a line of raw text or to another site', async () => {
    for (const path of ['/go/', '/go//', '/GO/', '/GO/NOBODY', '/GO//evil.example', '/go/NOBODY', '/go/NOBODY/', '/go/NOBODY/fever', '/go/NOBODY/fever/', '/go/NOBODY/elsewhere', '/go/a/b/c', '/go/%E0%A4%A', '/go/%00', '/go//evil.example', '/go/https://evil.example', '/go/NOBODY?next=https://evil.example', `/go/${'x'.repeat(3000)}`]) {
      for (const method of ['GET', 'HEAD']) {
        const r = await w.api(method, path)
        expect([r.status, r.headers.get('location'), r.headers.get('cache-control')], `${method} ${path.slice(0, 60)}`).toEqual([302, '/', 'no-store'])
      }
    }
    expect((await w.api('POST', '/go/NOBODY', {})).status).toBe(405)
  })
})

describe('a show that is only coming', () => {
  const state = (status: string, announced: boolean, more = sql``) => w.db.run(sql`update runs set status = ${status}, announced = ${announced}${more} where id = ${w.runId}`)
  const list = async () => (await w.api('GET', '/api/runs')).data
  const detail = () => w.api('GET', `/api/runs/${w.slug}`)

  it('is on the front page and has a page of its own, without anything that has a price', async () => {
    for (const status of ['draft', 'paused']) {
      await state(status, true)
      expect(await list(), status).toMatchObject([{ slug: w.slug, name: 'Test Show', coming: true, on_sale: false, from_price: null, access: [], gift: false }])
      const d = await detail()
      expect(d.data, status).toMatchObject({ coming: true, on_sale: false, from_price: null, gift: false, tickets: [], addons: [], programmes: [], voucher: null, fee: { per_ticket: 0 }, description: { en: 'One.\n\nTwo.' } })
      expect(JSON.stringify(d.data)).not.toMatch(/2000|3500|1200|2500/)
    }
  })

  it('is not there when it is a draft nobody has announced, and not coming any more once it is over or on sale', async () => {
    await state('draft', false)
    expect([await list(), (await detail()).status]).toEqual([[], 404])
    await state('paused', false)
    expect([await list(), (await detail()).data.coming]).toEqual([[], false])
    await state('on_sale', true)
    expect([(await list())[0].coming, (await detail()).data.coming, (await detail()).data.tickets.length > 0]).toEqual([false, false, true])
    await state('draft', true, sql`, ends_on = '2027-03-09'`)
    expect([await list(), (await detail()).status]).toEqual([[], 404])
    // staff see it as it is, whatever guests see
    await w.signIn()
    expect((await w.api('GET', `/api/admin/runs/${w.runId}`)).status).toBe(200)
  })

  it('comes after the ones on sale, and sells nothing by any other address', async () => {
    await state('draft', true)
    for (const [method, path, body] of [
      ['GET', `/api/runs/${w.slug}/calendar?access=timed&month=2027-03`], ['GET', `/api/runs/${w.slug}/day?date=2027-03-11`], ['POST', '/api/quote', order()], ['POST', '/api/orders', order()],
      ['POST', '/api/voucher-orders', { run: w.slug, amount: 2500, locale: 'en', recipient_name: 'A Friend', recipient_email: 'friend@example.com', buyer }],
      ['POST', '/api/groups', { run: w.slug, programme: 'school', group_name: 'Example School', contact_name: 'Example Guest', contact_email: 'guest@example.com', size: 12, locale: 'en' }],
    ] as [string, string, object?][]) expect((await w.api(method, path, body)).status, `${method} ${path}`).toBe(404)
    expect(await w.db.query(sql`select id from orders`)).toEqual([])
  })
})

describe('places that fever sells', () => {
  it('are not ours to sell: for an entry time, a day and open tickets', async () => {
    const run = { slot_capacity: 5, day_capacity: 8, open_capacity: null }
    expect((['slot', 'day', 'open'] as const).map(k => [hallOf(run, k), capacityOf(run, k)])).toEqual([[5, 5], [8, 8], [0, 0]])
    expect((['slot', 'day', 'open'] as const).map(k => capacityOf({ ...run, kept_slot: 2, kept_day: 8, kept_open: 3 }, k))).toEqual([3, 0, 0])

    await w.db.run(sql`update runs set kept_slot = 2, kept_day = 3, kept_open = 45 where id = ${w.runId}`)
    const day = async () => { const d = (await w.api('GET', `/api/runs/${w.slug}/day?date=2027-03-11`)).data; return [d.slots.find((s: any) => s.time === '11:00'), d.day, d.open].map(p => [p.left, p.capacity]) }
    expect(await day()).toEqual([[3, 3], [5, 5], [5, 5]])
    expect((await w.api('POST', '/api/orders', order({ tickets: [{ id: w.ids.adult, qty: 4 }] }))).data.error.code).toBe('sold_out')
    expect((await w.api('POST', '/api/orders', order({ access: 'day', time: undefined, tickets: [{ id: w.ids.day, qty: 6 }] }))).data.error.code).toBe('sold_out')
    expect((await w.api('POST', '/api/orders', order({ tickets: [{ id: w.ids.adult, qty: 3 }] }))).status).toBe(200)
    expect((await day())[0]).toEqual([0, 3])
    // a number of its own for one time says how many we sell there, and nothing is taken off it again
    await w.db.run(sql`update slots set capacity_override = 5 where run_id = ${w.runId} and kind = 'slot'`)
    expect((await day())[0]).toEqual([2, 5])
  })
})

describe('what is deleted after a while', () => {
  const NOW = '2027-03-10T09:00:00Z', ago = (days: number, hours = 0) => new Date(new Date(NOW).getTime() - days * 864e5 - hours * 36e5)
  it('goes when its time is over and not before, however often it is done', async () => {
    const c = await config(), kept = async (table: string, column: string) => (await w.db.query(sql`select id, ${sql.raw(column)} as v from ${sql.raw(table)} order by id`)).map(r => [r.id, r.v])

    // the ad's own mark and whom a sale may be told to: on orders …
    const orders: [string, Date, string, unknown, unknown][] = [['o1', ago(91), '2026-12-09', null, null], ['o2', ago(89), '2026-12-11', 'gclid=o2', null], ['o3', ago(60), '2026-12-09', null, null], ['o4', ago(1, 23), '2027-03-08', 'gclid=o4', 'stats,ads'], ['o5', ago(2, 1), '2027-03-08', 'gclid=o5', null]]
    for (const [id, at, arrived] of orders) {
      await w.db.run(sql`insert into orders (id, org_id, run_id, number, token, kind, status, channel, locale, currency, subtotal, total, pricing, created_at) values (${id}, ${w.orgId}, ${w.runId}, ${id}, ${`token-${id}`}, 'tickets', 'paid', 'online', 'en', 'USD', 0, 0, '{}'::jsonb, ${at})`)
      await w.db.run(sql`insert into order_sources (order_id, org_id, came, campaign, ad, ad_click, arrived_on, tell) values (${id}, ${w.orgId}, true, 'x', 'google', ${`gclid=${id}`}, ${arrived}, 'stats,ads')`)
    }
    // … and on what a group asked for
    for (const [id, days] of [['g1', 91], ['g2', 89]] as const) await w.db.run(sql`insert into group_bookings (id, org_id, run_id, reference, kind, group_name, contact_name, contact_email, size, came_from, created_at)
      values (${id}, ${w.orgId}, ${w.runId}, ${id}, 'group', 'x', 'x', 'x@example.com', 12, ${sql.json({ came: true, campaign: 'x', ad_click: `gclid=${id}` })}, ${ago(days)})`)
    await w.db.run(sql`insert into group_bookings (id, org_id, run_id, reference, kind, group_name, contact_name, contact_email, size, created_at) values ('g3', ${w.orgId}, ${w.runId}, 'g3', 'group', 'x', 'x', 'x@example.com', 12, ${ago(400)})`)

    const news: [string, Date, Date | null, Date | null][] = [['n1', ago(31), null, null], ['n2', ago(29), null, null], ['n3', ago(2000), ago(1999), null], ['n4', ago(2000), ago(1999), ago(1100)], ['n5', ago(2000), ago(1999), ago(1000)], ['n6', ago(2000), null, ago(1000)]]
    for (const [id, asked, yes, stopped] of news) await w.db.run(sql`insert into news (id, org_id, email, email_key, locale, place, words_id, token, asked_at, confirmed_at, stopped_at) values (${id}, ${w.orgId}, 'x@example.com', 'x', 'en', 'online', ${c.news.en.id}, ${id}, ${asked}, ${yes}, ${stopped})`)
    for (const [id, days] of [['p1', 740], ['p2', 720]] as const) await w.db.run(sql`insert into privacy_answers (id, org_id, words_id, link, stats, ads, at) values (${id}, ${w.orgId}, ${c.privacy.words.en.id}, true, false, false, ${ago(days)})`)
    for (const [id, days] of [['w1', 367], ['w2', 360]] as const) await w.db.run(sql`insert into waiting (id, org_id, run_id, email, email_key, locale, words_id, token, created_at) values (${id}, ${w.orgId}, ${w.runId}, 'x@example.com', ${id}, 'en', ${c.waiting.en.id}, ${id}, ${ago(days)})`)
    const emails: [string, string, string, number][] = [['e1', 'on_sale', 'outbox', 61], ['e2', 'on_sale', 'failed', 61], ['e3', 'on_sale', 'sent', 61], ['e4', 'on_sale', 'outbox', 59], ['e5', 'order', 'outbox', 61]]
    // the email that asked for a yes holds the address too, so it goes with the request it belongs to
    const questions: [string, string, number][] = [['q1', 'n1', 31], ['q2', 'n2', 29], ['q3', 'n3', 2000], ['q4', 'n4', 2000]]
    await w.db.run(sql`delete from emails`)
    for (const [id, request, days] of questions) await w.db.run(sql`insert into emails (id, org_id, order_id, to_email, subject, html, body_text, kind, status, created_at) values (${id}, ${w.orgId}, ${request}, 'x@example.com', 'x', 'x', 'x', 'news_confirm', 'sent', ${ago(days)})`)
    for (const [id, kind, status, days] of emails) await w.db.run(sql`insert into emails (id, org_id, to_email, subject, html, body_text, kind, status, created_at) values (${id}, ${w.orgId}, 'x@example.com', 'x', 'x', 'x', ${kind}, ${status}, ${ago(days)})`)

    for (const round of [1, 2]) {
      await sweepMarketing(w.db, new Date(NOW))
      expect(await w.db.query(sql`select order_id, ad_click, tell, campaign, ad from order_sources order by order_id`), `round ${round}`).toEqual(orders.map(([order_id, , , ad_click, tell]) => ({ order_id, ad_click, tell, campaign: 'x', ad: 'google' })))
      expect(await kept('group_bookings', 'came_from')).toEqual([['g1', { came: true, campaign: 'x', ad_click: null }], ['g2', { came: true, campaign: 'x', ad_click: 'gclid=g2' }], ['g3', null]])
      expect((await kept('news', 'token')).map(r => r[0])).toEqual(['n2', 'n3', 'n5', 'n6'])
      expect((await kept('privacy_answers', 'link')).map(r => r[0])).toEqual(['p2'])
      expect(await kept('waiting', 'email')).toEqual([['w1', ''], ['w2', 'x@example.com']])
      expect((await kept('emails', 'kind')).map(r => r[0])).toEqual(['e3', 'e4', 'e5', 'q2', 'q3'])
    }
  })
})
