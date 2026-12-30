// The question about being remembered: when a visitor is asked, what a yes and a no write into the browser and for how long, and what is kept as proof.
// What the words of a link are and where they go is in source.test.ts; the texts themselves are in marketing.test.ts.
import { createElement as h, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Locale, PublicConfig } from '../shared/api'
import type { TrackerMaker } from '../shared/api-marketing'
import { askText, choicesText, keptText } from '../shared/guest-words'
import { translate } from '../shared/i18n/index'
import { sql } from '../server/db/index'
import { FROM_COOKIE, OK_COOKIE } from '../server/domain/source'
import { hold } from './browser'
import { makeWorld, type Visitor, type World } from './helpers'

const given = vi.hoisted(() => {
  // as soon as they are loaded, the router starts to listen to the back button, and the store looks at the address and at how it was reached
  Object.assign(globalThis, { window: { addEventListener() {} }, location: { pathname: '/', search: '', hash: '', host: 'test' }, document: { referrer: '' } })
  return { arrived: false, done: [] as string[] }
})
vi.mock('react', async original => (await import('./browser')).reactThatHolds(await original()))
// what follows from an answer is only written down: the trackers have tests of their own (trackers-page.test.ts), and so has the step to the next page (arrival.test.ts)
vi.mock('../web/store/trackers', () => ({ forgetTrackers: () => void given.done.push('takes away what the trackers left') }))
vi.mock('../web/store/arrival', async original => ({ ...(await original<object>()), arrived: () => given.arrived, loadAgain: () => void given.done.push('loads the page again, with trackers') }))

import { LocaleProvider } from '../web/lib/i18n'
import { Ask } from '../web/store/Ask'
import { ConfigState, NO_CONFIG, StoreConfig } from '../web/store/parts'
import { Choices, MAKER_PAGES, Privacy } from '../web/store/Privacy'

beforeAll(() => { Reflect.deleteProperty(globalThis, 'window') })   // with a window around, the database in memory would take this for a browser
afterEach(() => { vi.unstubAllGlobals() })

const LINK = 'utm_source=poster&utm_medium=print&utm_campaign=test-tram&gclid=Cj0K_mark'
const DAY = 86_400
type Said = { link: boolean; stats: boolean; ads: boolean }
const ALL: Said = { link: true, stats: true, ads: true }, NONE: Said = { link: false, stats: false, ads: false }, LINK_ONLY: Said = { ...NONE, link: true }

let w: World, guest: Visitor
beforeEach(async () => { w = await makeWorld(); guest = w.visitor('10.0.0.31') })

/** trackers are set up for the company, and the site lets their makers in */
const setUp = async (trackers: Record<string, string> = { google: 'G-TEST1', meta: '123456789012345' }) => {
  w.app.config.adTrackers = ['google', 'meta', 'tiktok']
  await w.db.run(sql`update orgs set settings = settings || ${sql.json({ trackers })} where id = ${w.orgId}`)
}
const asked = async (as = guest, headers?: Record<string, string>) => (await as.api('GET', '/api/config', undefined, headers)).data.privacy
const answers = (said: Said, words: string, o: { as?: Visitor; arrival?: string; headers?: Record<string, string> } = {}) =>
  (o.as ?? guest).api('POST', '/api/privacy', { ...said, words, ...(o.arrival === undefined ? {} : { arrival: { query: o.arrival, site: null } }) }, o.headers)
/** answers with the words that are on the page now, or fails the test, and gives the cookies that came back */
const says = async (said: Said, o: Parameters<typeof answers>[2] = {}): Promise<string[]> => {
  const r = await answers(said, (await asked(o.as)).words.en.id, o)
  expect([r.status, r.data]).toEqual([200, { ok: true }])
  return r.headers.getSetCookie()
}
const kept = (name: string, as = guest) => { const v = as.jar.value(name); return v === undefined ? undefined : decodeURIComponent(v) }
const records = () => w.db.query(sql`select * from privacy_answers order by at, ctid`)
/** our visitor follows a link to an exhibition in a country where the owner lets us remember it before there is an answer */
const follows = async () => {
  await w.signIn()
  expect((await w.api('PUT', '/api/admin/marketing/company', { postal_address: '', privacy_url: '', remember_until_no: true })).status).toBe(200)
  expect((await guest.api('POST', '/api/from', { query: LINK, site: null, run: w.slug })).data).toEqual({ ok: true })
  expect(kept(FROM_COOKIE)).toContain('test-tram')
}

describe('an answer', () => {
  it('is kept in the browser where no script can read it: a yes for half a year, a no for a whole one', async () => {
    await setUp()
    const [yes] = await says(ALL)
    expect(yes).toBe(`${OK_COOKIE}=1.1.1.1.google%2Bmeta.20270310; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${182 * DAY}`)
    const [no] = await says(NONE)
    expect(no).toBe(`${OK_COOKIE}=1.0.0.0.google%2Bmeta.20270310; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${365 * DAY}`)
    // half a yes is a yes
    for (const said of [LINK_ONLY, { ...NONE, stats: true }, { ...NONE, ads: true }]) expect((await says(said))[0]).toContain(`Max-Age=${182 * DAY}`)
    // over https both cookies are for https only
    const safe = await w.app.fetch(new Request('https://test/api/privacy', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...LINK_ONLY, words: (await asked()).words.en.id, arrival: { query: LINK, site: null } }) }))
    expect(safe.headers.getSetCookie().map(c => [c.split('=')[0], c.endsWith('; Secure')])).toEqual([[OK_COOKIE, true], [FROM_COOKIE, true]])
  })

  it('settles the question until its time is over, and nobody is asked twice in one', async () => {
    await setUp()
    const no = w.visitor('10.0.0.32')
    expect([(await asked()).ask, (await asked(no)).ask]).toEqual(['yes', 'yes'])
    await says(ALL)
    await says(NONE, { as: no })
    const both = async () => { const [a, b] = [await asked(), await asked(no)]; return [a.answer, a.ask, b.answer, b.ask] }
    expect(await both()).toEqual([ALL, 'no', NONE, 'no'])
    w.setNow('2027-09-07T09:00:00Z')   // 181 days later
    expect(await both()).toEqual([ALL, 'no', NONE, 'no'])
    w.setNow('2027-09-09T09:00:00Z')   // 183
    expect(await both()).toEqual([null, 'yes', NONE, 'no'])
    w.setNow('2028-03-11T09:00:00Z')   // a year and a day
    expect(await both()).toEqual([null, 'yes', null, 'yes'])
  })

  it('is only about what was offered: a yes to something that is not set up is none', async () => {
    await says(ALL)
    expect(kept(OK_COOKIE)).toBe('1.1.0.0..20270310')
    await setUp({ google: 'G-TEST1' })
    await says(ALL)
    expect(kept(OK_COOKIE)).toBe('1.1.1.0.google.20270310')
    await setUp({ tiktok: 'C4AAAAAAAAAAAAAAAAAA' })
    await says(ALL)
    expect(kept(OK_COOKIE)).toBe('1.1.0.1.tiktok.20270310')
    expect((await records()).map(r => [r.link, r.stats, r.ads])).toEqual([[true, false, false], [true, true, false], [true, false, true]])
  })

  it('of a browser that asks not to be tracked is a no, whatever was pressed, and whichever of the two signals it sends', async () => {
    await setUp()
    for (const signal of [{ 'sec-gpc': '1' }, { dnt: '1' }] as Record<string, string>[]) {
      await says(ALL, { arrival: LINK })
      expect(kept(FROM_COOKIE)).toContain('test-tram')
      expect(await asked(guest, signal)).toMatchObject({ answer: null, signal: true, ask: 'no' })
      await says(ALL, { arrival: LINK, headers: signal })
      expect([kept(OK_COOKIE), kept(FROM_COOKIE)]).toEqual(['1.0.0.0.google+meta.20270310', undefined])
      expect((await records()).at(-1)).toMatchObject(NONE)
    }
    expect(await asked(w.visitor('10.0.0.33'), { dnt: '0' })).toMatchObject({ signal: false, ask: 'yes' })   // it does not mind: that is no answer yet
  })
})

describe('the words that were shown', () => {
  it('are today\'s: a yes to older ones is refused and nothing is kept, so that the visitor reads the new ones first', async () => {
    const before = await asked()
    await setUp()
    const now = await asked()
    expect(now.words.en.id).not.toBe(before.words.en.id)
    // the text of the news box is ours too, and is about something else; so are words of another company
    await w.db.run(sql`insert into orgs (id, slug, name) values ('org_other', 'other-company', 'Other Company')`)
    await w.db.run(sql`insert into guest_words (id, org_id, kind, locale, body) values ('gw_theirs', 'org_other', 'ask', 'en', 'may we?')`)
    const news = (await guest.api('GET', '/api/config')).data.news.en.id
    for (const words of [before.words.en.id, before.words.es.id, before.choices.en.id, news, 'gw_theirs', 'gw_nothing', '']) {
      for (const said of [ALL, LINK_ONLY, { ...NONE, stats: true }]) {
        const r = await answers(said, words, { arrival: LINK })
        expect([r.status, r.data.error.code, r.headers.getSetCookie()], `${words} ${JSON.stringify(said)}`).toEqual([409, 'words_old', []])
      }
    }
    expect([await records(), guest.jar.value(OK_COOKIE), guest.jar.value(FROM_COOKIE)]).toEqual([[], undefined, undefined])
  })

  it('do not matter for a no, as long as they were ours: nobody has to read a new text to be left alone', async () => {
    const before = await asked()
    await setUp()
    expect((await answers(NONE, before.words.es.id)).status).toBe(200)
    expect(kept(OK_COOKIE)).toBe('1.0.0.0.google+meta.20270310')
    await w.db.run(sql`insert into orgs (id, slug, name) values ('org_other', 'other-company', 'Other Company')`)
    await w.db.run(sql`insert into guest_words (id, org_id, kind, locale, body) values ('gw_theirs', 'org_other', 'ask', 'en', 'may we?')`)
    for (const words of ['gw_theirs', 'gw_nothing', (await guest.api('GET', '/api/config')).data.news.en.id]) expect((await answers(NONE, words)).data.error.code, words).toBe('words_old')
    expect((await records()).map(r => r.words_id)).toEqual([before.words.es.id])
  })

  it('are the same promise in both languages, at the foot of a page and on the page with the choices', async () => {
    await setUp()
    const p = await asked(), org = w.app.config.orgName
    expect([p.words.en.text, p.words.es.text, p.choices.en.text, p.choices.es.text]).toEqual([askText('en', org, ['google', 'meta']), askText('es', org, ['google', 'meta']), choicesText('en', org, ['google', 'meta']), choicesText('es', org, ['google', 'meta'])])
    for (const t of [p.words.en, p.words.es, p.choices.en, p.choices.es]) expect((await answers(ALL, t.id)).status, t.text).toBe(200)
    expect((await records()).map(r => r.words_id)).toEqual([p.words.en.id, p.words.es.id, p.choices.en.id, p.choices.es.id])
  })

  it('say that we keep the link ourselves, how long on the device, and that the order keeps it too, whichever companies are set up', () => {
    for (const makers of [[], ['google'], ['meta', 'tiktok'], ['google', 'google_ads', 'meta']] as TrackerMaker[][]) {
      for (const text of [askText('en', 'X', makers), choicesText('en', 'X', makers), keptText('en')]) expect(text).toContain('for 30 days on your device, and with your order')
      for (const text of [askText('es', 'X', makers), choicesText('es', 'X', makers), keptText('es')]) expect(text).toContain('30 días en tu dispositivo, y con tu pedido')
    }
  })
})

describe('a link that the owner lets us remember before anybody has answered', () => {
  it('may be answered with either question: which one is shown can change while somebody reads it. A yes to trackers needs their own words', async () => {
    const may = await asked()
    await follows()
    const kept = await asked()
    expect([may.words.en.text, kept.words.en.text, kept.words.es.text]).toEqual([askText('en', w.app.config.orgName, []), keptText('en'), keptText('es')])
    for (const words of [may.words.en.id, kept.words.es.id, kept.choices.en.id]) expect((await answers(LINK_ONLY, words)).status).toBe(200)
    guest.jar.empty()
    expect((await answers(LINK_ONLY, kept.words.en.id)).status).toBe(200)
    await setUp(); guest.jar.empty(); await follows()
    expect(await asked()).toMatchObject({ kept: true, ask: 'yes', words: { en: { text: askText('en', w.app.config.orgName, ['google', 'meta']) } } })
    for (const words of [may.words.en.id, kept.words.en.id]) expect((await answers(ALL, words)).data.error.code).toBe('words_old')
  })
})

describe('the visit an answer comes with', () => {
  it('is kept after a yes to the link, the ad\'s own mark only after a yes to ads, and taken away by a no', async () => {
    await setUp()
    const words = { s: 'poster', m: 'print', c: 'test-tram', a: 'google', d: '2027-03-10' }
    const visit = () => { const v = kept(FROM_COOKIE); return v && JSON.parse(v) }
    await says({ ...ALL, ads: false }, { arrival: LINK })
    expect(visit()).toEqual(words)
    await says(ALL, { arrival: LINK })
    expect(visit()).toEqual({ ...words, k: 'gclid=Cj0K_mark' })
    // a yes to ads that is taken back takes the mark along, and leaves the words of the link
    await says({ ...ALL, ads: false })
    expect(visit()).toEqual(words)
    // counting and ads without the link: the words go
    await says({ ...ALL, link: false }, { arrival: LINK })
    expect(visit()).toBeUndefined()
    await says(ALL, { arrival: LINK })
    const cookies = await says(NONE, { arrival: LINK })
    expect(cookies[1]).toBe(`${FROM_COOKIE}=; Path=/api; HttpOnly; SameSite=Lax; Max-Age=0`)
    expect(visit()).toBeUndefined()
  })

  it('may be missing: whoever says yes on a page without any is remembered as somebody who said yes', async () => {
    const cookies = await says(LINK_ONLY)
    expect([cookies.length, guest.jar.value(FROM_COOKIE)]).toEqual([1, undefined])
    await says(LINK_ONLY, { arrival: 'page=2' })
    expect(guest.jar.value(FROM_COOKIE)).toBeUndefined()
  })
})

describe('a company that is added later', () => {
  it('brings the question back, and until it is answered only the yes to the link holds', async () => {
    await setUp({ google: 'G-TEST1' })
    await says(ALL, { arrival: LINK })
    expect(await asked()).toMatchObject({ answer: { link: true, stats: true, ads: false }, ask: 'no' })
    await setUp()
    expect(await asked()).toMatchObject({ answer: LINK_ONLY, ask: 'yes', ads: ['meta'] })
    expect(kept(FROM_COOKIE)).toContain('test-tram')
    await says(ALL)
    expect(await asked()).toMatchObject({ answer: ALL, ask: 'no' })
    // one that goes needs no new answer
    await setUp({ meta: '123456789012345' })
    expect(await asked()).toMatchObject({ ask: 'no', stats: false })
    // and what another company sets up is nothing to our visitors
    await w.db.run(sql`insert into orgs (id, slug, name, settings) values ('org_other', 'other-company', 'Other Company', '{"trackers": {"tiktok": "C4AAAAAAAAAAAAAAAAAA"}}')`)
    expect(await asked()).toMatchObject({ ask: 'no', ads: ['meta'] })
  })
})

describe('the proof', () => {
  it('is one line for each answer, with the words, the choice and the time, and nothing about who it was', async () => {
    await setUp()
    const shown = await asked()
    await answers(ALL, shown.words.en.id, { arrival: LINK, headers: { 'user-agent': 'Example Browser', 'accept-language': 'es-MX' } })
    w.setNow('2027-03-10T10:00:00Z')
    await answers({ ...NONE, stats: true }, shown.choices.es.id)
    const rows = await records()
    expect(rows).toEqual([
      { id: expect.stringMatching(/^prv_[a-z0-9]+$/), org_id: w.orgId, words_id: shown.words.en.id, ...ALL, practice: true, at: new Date('2027-03-10T09:00:00Z') },
      { id: expect.stringMatching(/^prv_[a-z0-9]+$/), org_id: w.orgId, words_id: shown.choices.es.id, ...NONE, stats: true, practice: true, at: new Date('2027-03-10T10:00:00Z') },
    ])
    expect(JSON.stringify(rows)).not.toMatch(/10\.0\.0\.31|Example Browser|es-MX|test-tram|Cj0K/)
    // the words can be looked up for as long as the line is there
    expect((await w.db.one(sql`select body from guest_words where id = ${rows[0].words_id}`))!.body).toBe(shown.words.en.text)
  })

  it('says whether it was only practice', async () => {
    await setUp()
    await says(ALL)
    w.app.config.practice = false
    await says(ALL)
    expect((await records()).map(r => r.practice)).toEqual([true, false])
  })
})

describe('in practice mode', () => {
  it('visitors are asked as they would be for real, and nothing starts after a yes', async () => {
    await setUp()
    expect((await asked()).ask).toBe('yes')
    await says(ALL)
    expect(await asked()).toMatchObject({ answer: ALL, ask: 'no' })
    expect((await guest.api('GET', '/api/trackers')).data).toEqual({})
  })
})

/** a screen of the store in the browser of `guest`, with the settings the server gives this visitor. Pressing waits until everything that follows from it is over */
async function sees(Screen: () => ReactElement | null, o: { locale?: Locale; path?: string; state?: object; config?: Partial<PublicConfig>; here?: boolean } = {}) {
  const page = { config: await settings(), offline: false, going: 0, sent: [] as Said[], heard: [] as [string, (e: object) => void][], state: (o.state ?? null) as unknown }
  given.done = []
  vi.stubGlobal('window', { addEventListener: (name: string, f: (e: object) => void) => { page.heard.push([name, f]) }, removeEventListener() {} })
  vi.stubGlobal('location', { pathname: o.path ?? '/', search: '', reload: () => { given.done.push('loads the page again') } })
  vi.stubGlobal('history', { get state() { return page.state }, replaceState: (s: unknown) => { page.state = s }, back: () => void given.done.push('goes back') })
  vi.stubGlobal('fetch', async (path: string, init: { method: string; body?: string }) => {
    if (page.offline) throw new TypeError('no connection')
    page.going++
    const body = init.body ? JSON.parse(init.body) : undefined
    if (body) page.sent.push({ link: body.link, stats: body.stats, ads: body.ads })
    const r = await guest.api(init.method, path, body)
    page.going--
    return new Response(JSON.stringify(r.data), { status: r.status, headers: { 'content-type': 'application/json' } })
  })
  async function settings(): Promise<PublicConfig> { return { ...(await guest.api('GET', '/api/config')).data, ...o.config } }
  const { draw, parts, stands } = hold(Screen, Held => renderToStaticMarkup(h(LocaleProvider, { fixed: o.locale ?? 'en', children:
    h(ConfigState.Provider, { value: { here: o.here ?? true, reload: () => void given.done.push('asks for the settings again') }, children: h(StoreConfig.Provider, { value: page.config, children: h(Held) }) }) })))
  const over = async () => { for (let still = 0; still < 3; still = page.going ? 0 : still + 1) await new Promise(r => setTimeout(r, 1)) }
  return {
    page, draw, parts, stands,
    words: () => draw().replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, '\'').replace(/\s+/g, ' '),
    /** puts what the focus goes to in place of an element, found by its class or its tag, and writes down what is done with it */
    watch: (what: string) => { parts().find(el => el.type === what || el.props.className === what)!.ref!.current = { focus: () => void given.done.push('gets the focus'), scrollIntoView: () => void given.done.push('comes into view') } },
    press: async (what: string) => { parts().find(el => el.props.children === what)!.props.onClick(); await over() },
    submit: async () => { parts().find(el => el.type === 'form')!.props.onSubmit({ preventDefault() {} }); await over() },
    turn: (i: number, on: boolean) => { parts().filter(el => el.type === 'input')[i].props.onChange({ target: { checked: on } }) },
    newSettings: async () => { page.config = await settings() },
  }
}
const GONE = '', button = (html: string, words: string) => new RegExp(`<button[^>]*>${words}</button>`).exec(html)?.[0].replace(words, '') ?? 'no such button'

describe('the question at the foot of a page', () => {
  it('has a yes and a no that are the same but for the word, nothing ticked, and the words the server keeps, in both languages', async () => {
    await setUp()
    for (const locale of ['en', 'es'] as const) {
      const screen = await sees(Ask, { locale }), html = screen.draw()
      expect(button(html, translate(locale, 'ask.yes'))).toBe(button(html, translate(locale, 'ask.no')))
      expect(button(html, translate(locale, 'ask.no'))).toBe('<button type="button" class="btn"></button>')
      expect([html.match(/<button/g)?.length, html.match(/<a [^>]*href="([^"]*)"/)?.[1], /<input|checked|primary|dialog|autofocus/i.test(html)]).toEqual([2, '/privacy', false])
      expect(screen.words()).toContain(askText(locale, w.app.config.orgName, ['google', 'meta']))
      expect(screen.words().includes(translate(locale, 'ask.practice'))).toBe(true)
      expect((await sees(Ask, { locale, config: { practice: false } })).words().includes(translate(locale, 'ask.practice'))).toBe(false)
    }
  })

  it('says that practice mode loads nothing only where there is something to load, and so does /privacy: about the link alone that would answer a question nobody asked', async () => {
    given.arrived = true
    /** each of the two screens in each language: [is it there?, does it say so?] */
    const all = async () => { const found: boolean[][] = []; for (const Screen of [Ask, Choices]) for (const locale of ['en', 'es'] as const) { const s = await sees(Screen, { locale }); found.push([s.draw() !== GONE, s.words().includes(translate(locale, 'ask.practice'))]) } return found }
    expect(await all()).toEqual(Array(4).fill([true, false]))
    await setUp()
    expect(await all()).toEqual(Array(4).fill([true, true]))
    given.arrived = false
  })

  it('is there while there is something to ask, and for a visit without trackers only when something came along', async () => {
    expect((await asked()).ask).toBe('arrived')
    given.arrived = false
    expect((await sees(Ask)).draw()).toBe(GONE)
    given.arrived = true
    expect((await sees(Ask)).draw()).not.toBe(GONE)
    given.arrived = false
    await setUp()
    const screen = await sees(Ask)
    expect(screen.draw()).not.toBe(GONE)
    await says(NONE)
    await screen.newSettings()
    expect(screen.draw()).toBe(GONE)
    // before the server has said anything, nobody is asked anything
    expect((await sees(Ask, { config: NO_CONFIG })).draw()).toBe(GONE)
  })

  it('takes a no for everything: it is kept, what a tracker left is taken away, and the page goes on', async () => {
    await setUp()
    const screen = await sees(Ask, { config: { practice: false } })
    await screen.press('No')
    expect(kept(OK_COOKIE)).toBe('1.0.0.0.google+meta.20270310')
    expect(given.done).toEqual(['takes away what the trackers left', 'asks for the settings again'])
    expect(screen.draw()).toBe(GONE)   // also while the new settings are still on their way, or never come
  })

  it('leaves a word that it was saved in its place, and the focus goes there. On the next page that is gone', async () => {
    await setUp()
    const screen = await sees(Ask, { path: '/find' })
    await screen.press('No')
    await screen.newSettings()
    expect(screen.words().trim()).toBe(translate('en', 'privacy.saved'))
    screen.watch('p')
    screen.stands()
    expect(given.done.at(-1)).toBe('gets the focus')
    vi.stubGlobal('location', { pathname: '/e/titanic' })
    expect(screen.draw()).toBe(GONE)
  })

  it('says in its place that nothing was kept, with the focus there, in a browser that keeps nothing. The same question is not put again', async () => {
    await setUp()
    for (const locale of ['en', 'es'] as const) {
      const screen = await sees(Ask, { locale, path: '/find' }), pressed = screen.press(translate(locale, 'ask.yes'))
      screen.page.config = { ...screen.page.config }   // settings that were asked for before the answer, and arrive while it is on its way, know nothing of it
      screen.draw()
      await pressed
      expect(screen.draw()).toBe(GONE)
      guest.jar.empty()
      await screen.newSettings()
      expect(screen.words().trim()).toBe(translate(locale, 'privacy.notKept'))
      screen.watch('p')
      screen.stands()
      expect(given.done.at(-1)).toBe('gets the focus')
      vi.stubGlobal('location', { pathname: '/e/titanic' })
      expect([screen.page.config.privacy.ask, screen.draw()]).toEqual(['yes', GONE])
    }
  })

  it('does not ask whether we may when the link is remembered already: it says so, on every page until there is an answer, with a yes and a no that fit', async () => {
    await follows()
    given.arrived = false   // a later visit, which brought nothing along
    for (const locale of ['en', 'es'] as const) {
      const screen = await sees(Ask, { locale }), html = screen.draw()
      expect([screen.words().includes(keptText(locale)), /may we|podemos/.test(html), html.match(/<button/g)?.length, html.match(/<a [^>]*href="([^"]*)"/)?.[1]]).toEqual([true, false, 2, '/privacy'])
      for (const key of ['ask.forget', 'ask.fine'] as const) expect(button(html, translate(locale, key))).toBe('<button type="button" class="btn"></button>')
    }
    await (await sees(Ask)).press('That is fine')
    expect([kept(OK_COOKIE), kept(FROM_COOKIE)]).toEqual(['1.1.0.0..20270310', expect.stringContaining('test-tram')])
    guest.jar.empty(); await follows()
    const screen = await sees(Ask)
    await screen.press('No, forget it')
    expect([kept(OK_COOKIE), kept(FROM_COOKIE)]).toEqual(['1.0.0.0..20270310', undefined])
    await screen.newSettings()
    expect(screen.words().trim()).toBe(translate('en', 'privacy.saved'))
  })

  it('takes a yes for what was offered, and starts what may run here with a new page load', async () => {
    await setUp()
    for (const [path, practice, next] of [['/', false, 'loads the page again, with trackers'], ['/e/titanic', false, 'loads the page again, with trackers'], ['/find', false, 'asks for the settings again'], ['/', true, 'asks for the settings again']] as const) {
      guest.jar.empty()
      const screen = await sees(Ask, { path, config: { practice } })
      await screen.press('Yes')
      expect([kept(OK_COOKIE), given.done, screen.draw()], `${path} ${practice}`).toEqual(['1.1.1.1.google+meta.20270310', [next], GONE])
    }
  })

  it('takes a yes to the link alone where no company is set up, and only of the companies that are', async () => {
    given.arrived = true
    const link = await sees(Ask, { config: { practice: false } })
    await link.press('Yes')
    expect([link.page.sent, given.done]).toEqual([[LINK_ONLY], ['asks for the settings again']])
    for (const [trackers, yes] of [[{ google: 'G-TEST1' }, { ...ALL, ads: false }], [{ meta: '123456789012345' }, { ...ALL, stats: false }]] as [Record<string, string>, Said][]) {
      await setUp(trackers)
      const screen = await sees(Ask)
      await screen.press('Yes')
      // the server would not take more than was offered. It is not asked to
      expect([screen.page.sent, (await records()).at(-1)]).toEqual([[yes], expect.objectContaining(yes)])
    }
  })

  it('stays, and says so, when an answer could not be saved. When the words are new, the new ones come and the visitor answers those', async () => {
    await setUp({ google: 'G-TEST1' })
    const screen = await sees(Ask, { config: { practice: false } })
    screen.page.offline = true
    for (const answer of ['No', 'Yes']) {
      await screen.press(answer)
      expect([screen.words().includes(translate('en', 'err.offline')), given.done, kept(OK_COOKIE)], answer).toEqual([true, [], undefined])
    }
    screen.page.offline = false
    await setUp()
    await screen.press('Yes')
    expect([given.done, kept(OK_COOKIE), screen.words().includes(translate('en', 'err.words_old'))]).toEqual([['asks for the settings again'], undefined, true])
    await screen.newSettings()
    expect([screen.words().includes(translate('en', 'err.words_old')), screen.words().includes(askText('en', w.app.config.orgName, ['google', 'meta']))]).toEqual([false, true])
  })

  it('looks again when the page comes back alive with the back button: the answer may have been given on the next one', async () => {
    const screen = await sees(Ask)
    screen.stands()
    const back = (persisted: boolean) => { for (const [name, f] of screen.page.heard) if (name === 'pageshow') f({ persisted }) }
    back(false)
    expect(given.done).toEqual([])
    back(true)
    expect(given.done).toEqual(['asks for the settings again'])
  })
})

describe('the page with the choices', () => {
  const ticked = (html: string) => (html.match(/<input[^>]*>/g) ?? []).map(i => [/role="switch"/.test(i), /checked/.test(i), /disabled/.test(i)])
  const OFF = [true, false, false], ON = [true, true, false]

  it('offers each choice that is set up in the words the server keeps, all of them off until somebody says otherwise', async () => {
    for (const locale of ['en', 'es'] as const) {
      await setUp({})
      const link = await sees(Choices, { locale })
      expect([ticked(link.draw()), link.words()]).toEqual([[OFF], expect.stringContaining(choicesText(locale, w.app.config.orgName, []).replace(/\n/g, ' '))])
      await setUp()
      const all = await sees(Choices, { locale })
      expect([ticked(all.draw()), all.words()]).toEqual([[OFF, OFF, OFF], expect.stringContaining(choicesText(locale, w.app.config.orgName, ['google', 'meta']).split('\n').join(' '))])
      expect(all.words()).toContain(translate(locale, 'privacy.first'))
      expect(all.draw().match(/btn primary/g)?.length).toBe(1)
    }
  })

  it('shows that the link is remembered where the owner lets us before there is an answer, and there it can be switched off', async () => {
    await follows()
    const screen = await sees(Choices, { path: '/privacy' })
    expect(ticked(screen.draw())).toEqual([ON])
    screen.turn(0, false)
    expect(ticked(screen.draw())).toEqual([OFF])
    await screen.submit()
    expect([kept(OK_COOKIE), kept(FROM_COOKIE), ticked((await sees(Choices)).draw())]).toEqual(['1.0.0.0..20270310', undefined, [OFF]])
  })

  it('leads to what each company does with the data, in the visitor\'s language, and to our own page', async () => {
    const links = (html: string) => [...html.matchAll(/<a href="([^"]*)" target="_blank" rel="noreferrer">/g)].map(m => m[1].replace(/&amp;/g, '&'))
    await setUp({ google: 'G-TEST1', google_ads: 'AW-123/label', meta: '123456789012345', tiktok: 'C4AAAAAAAAAAAAAAAAAA' })
    await w.db.run(sql`update orgs set settings = settings || '{"privacy_url": "https://example.com/privacy"}' where id = ${w.orgId}`)
    for (const locale of ['en', 'es'] as const) expect(links((await sees(Choices, { locale })).draw())).toEqual([MAKER_PAGES.google[locale], MAKER_PAGES.meta[locale], MAKER_PAGES.tiktok[locale], 'https://example.com/privacy'])
    await setUp({ google: 'G-TEST1' })
    expect(links((await sees(Choices)).draw())).toEqual([MAKER_PAGES.google.en, 'https://example.com/privacy'])
    for (const page of Object.values(MAKER_PAGES)) for (const locale of ['en', 'es'] as const) expect(page[locale]).toMatch(/^https:/)
  })

  it('shows what this visitor said before, and saves one choice at a time', async () => {
    await setUp()
    await says({ link: true, stats: false, ads: true })
    const screen = await sees(Choices, { path: '/privacy' })
    expect(ticked(screen.draw())).toEqual([ON, OFF, ON])
    screen.turn(1, true)
    expect(ticked(screen.draw())).toEqual([ON, ON, ON])
    expect(screen.words()).not.toContain(translate('en', 'privacy.saved'))
    await screen.submit()
    expect([kept(OK_COOKIE), given.done, screen.words().includes(translate('en', 'privacy.saved'))]).toEqual(['1.1.1.1.google+meta.20270310', ['asks for the settings again'], true])
    screen.turn(1, false)   // what is on the page now is not what was saved
    expect(screen.words()).not.toContain(translate('en', 'privacy.saved'))
  })

  it('loads the page again after a no to a tracker that had a yes, and says there that it was saved', async () => {
    await setUp()
    for (const [i, now] of [[1, '1.1.0.1.google+meta.20270310'], [2, '1.1.1.0.google+meta.20270310']] as const) {
      await says(ALL)
      const screen = await sees(Choices, { path: '/privacy' })
      screen.turn(i, false)
      await screen.submit()
      expect([kept(OK_COOKIE), given.done, screen.page.state]).toEqual([now, ['takes away what the trackers left', 'loads the page again'], { saved: true, inside: false }])
    }
    const after = await sees(Choices, { path: '/privacy', state: { saved: true } })
    expect(after.words()).toContain(translate('en', 'privacy.saved'))
    after.watch('muted small grow')
    after.stands()
    expect(given.done).toEqual(['gets the focus', 'comes into view'])
    expect(after.page.state).toEqual({ inside: false })   // said once: not again when the visitor loads the page once more
    expect((await sees(Choices, { path: '/privacy' })).words()).not.toContain(translate('en', 'privacy.saved'))
  })

  it('says so honestly when the browser keeps nothing: nothing is saved then, and every switch is off', async () => {
    await setUp()
    for (const locale of ['en', 'es'] as const) {
      const says = (screen: { words: () => string }) => (['privacy.saved', 'privacy.notKept'] as const).filter(key => screen.words().includes(translate(locale, key)))
      const screen = await sees(Choices, { locale, path: '/privacy' })
      screen.turn(1, true)
      await screen.submit()
      guest.jar.empty()
      await screen.newSettings()
      expect([says(screen), ticked(screen.draw())]).toEqual([['privacy.notKept'], [OFF, OFF, OFF]])
      screen.turn(0, true)
      expect([says(screen), ticked(screen.draw())]).toEqual([[], [ON, OFF, OFF]])
      // after a no the page was loaded again
      expect(says(await sees(Choices, { locale, path: '/privacy', state: { saved: true, inside: true } }))).toEqual(['privacy.notKept'])
    }
  })

  it('has a way back for somebody who came from another page of the store, in the middle of buying perhaps, and keeps it when it is saved', async () => {
    const back = (screen: { parts: () => { props: Record<string, any> }[] }) => screen.parts().find(el => el.props.className === 'store-back')
    const screen = await sees(Choices, { path: '/privacy', state: { inside: true } })
    expect(screen.words()).toContain(translate('en', 'common.back'))
    back(screen)!.props.onClick()
    expect(given.done).toEqual(['goes back'])
    await screen.submit()
    expect(screen.page.state).toEqual({ saved: true, inside: true })
    const after = await sees(Choices, { path: '/privacy', state: screen.page.state as object })
    after.watch('muted small grow')
    after.stands()
    expect([!!back(after), after.page.state]).toEqual([true, { inside: true }])
    expect(back(await sees(Choices, { path: '/privacy' }))).toBeUndefined()   // opened on its own, there is nothing to go back to
  })

  it('takes a no from somebody who never answered: what may lie here from before goes too', async () => {
    await setUp()
    const screen = await sees(Choices, { path: '/privacy' })
    screen.turn(0, true)
    await screen.submit()
    expect([kept(OK_COOKIE), given.done]).toEqual(['1.1.0.0.google+meta.20270310', ['takes away what the trackers left', 'loads the page again']])
  })

  it('says that all of it is off, and offers nothing to press, in a browser that asks not to be tracked', async () => {
    await setUp()
    await says(ALL)
    const { privacy } = (await guest.api('GET', '/api/config')).data
    for (const locale of ['en', 'es'] as const) {
      const screen = await sees(Choices, { locale, config: { privacy: { ...privacy, signal: true, ask: 'no' } } }), html = screen.draw()
      expect([ticked(html), html.includes('<button'), screen.words().includes(translate(locale, 'privacy.signal'))]).toEqual([[[true, false, true], [true, false, true], [true, false, true]], false, true])
    }
  })

  it('keeps the choices on the page when they could not be saved', async () => {
    await setUp()
    const screen = await sees(Choices, { path: '/privacy' })
    screen.turn(0, true)
    screen.page.offline = true
    await screen.submit()
    expect([ticked(screen.draw()), screen.words().includes(translate('en', 'err.offline')), given.done, kept(OK_COOKIE)]).toEqual([[ON, OFF, OFF], true, [], undefined])
    screen.page.offline = false
    await setUp({ google: 'G-TEST1' })
    await screen.submit()
    expect([screen.words().includes(translate('en', 'err.words_old')), given.done, kept(OK_COOKIE)]).toEqual([true, ['asks for the settings again'], undefined])
  })

  it('waits for the settings, and offers another try when they do not come: a form without its words would be a blank yes', async () => {
    expect((await sees(Privacy, { here: false })).draw()).toContain('spinner')
    const lost = await sees(Privacy, { config: { privacy: NO_CONFIG.privacy } })
    expect([lost.words().includes(translate('en', 'err.server')), lost.words().includes(translate('en', 'common.tryAgain')), lost.draw().includes('<form')]).toEqual([true, true, false])
  })
})
