// How a shared link looks: the words and the picture that stand in a page for the programs that make a card of it, for every kind of address, whatever was typed in the
// back office and whatever the database does. The end asks our own server and the function at Vercel for real.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Preview } from '../shared/share'
import { EXAMPLE_OWNER_PASSWORD } from '../server/config'
import { sql } from '../server/db/index'
import { showDetail } from '../server/domain/catalog'
import { knowPictures, previewAt, previewFor, showIn, tidied } from '../server/domain/preview'
import { cut, SHOP, withPreview } from '../server/lib/head'
import { makeWorld, type World } from './helpers'
import { startServer, stopPrograms } from './server-process'
import { anotherCity } from './shows.test'

/** what the function at Vercel gets instead of Postgres, and the two files that lie beside it there */
const hosted = vi.hoisted(() => ({ db: null as unknown, files: {} as Record<string, string> }))
vi.mock('../server/db/postgres', () => ({ openPostgres: async () => hosted.db }))
vi.mock('node:fs', async original => {
  const fs = await original<typeof import('node:fs')>()
  return { ...fs, readFileSync: (...a: Parameters<typeof fs.readFileSync>) => Object.entries(hosted.files).find(([name]) => String(a[0]).endsWith(name))?.[1] ?? fs.readFileSync(...a) }
})

const root = fileURLToPath(new URL('..', import.meta.url))
const PAGE = readFileSync(join(root, 'web/index.html'), 'utf8')
/** as they say who they are */
const PROGRAMS: Record<string, string> = {
  WhatsApp: 'WhatsApp/2.23.20.0', facebookexternalhit: 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)', Twitterbot: 'Twitterbot/1.0',
  LinkedInBot: 'LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)', Slackbot: 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
  Applebot: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)',
}

const SIGNS: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&amp;': '&' }
const plain = (s: string) => s.replace(/&(?:lt|gt|quot|#39|amp);/g, sign => SIGNS[sign])
/** what such a program reads out of a page */
function read(html: string): Record<string, string> {
  const head = html.slice(0, html.indexOf('</head>'))
  return { tab: plain(/<title>([^<]*)<\/title>/.exec(head)?.[1] ?? ''), ...Object.fromEntries([...head.matchAll(/<meta (?:name|property)="([^"]+)" content="([^"]*)" \/>/g)].map(m => [m[1], plain(m[2])])) }
}
const card = (html: string) => { const r = read(html); return { title: r['og:title'], text: r['og:description'], picture: r['og:image'] } }
const signs = (s: string) => [...s].length

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.useRealTimers(); knowPictures(() => true) })

describe('the words in the page', () => {
  const NASTY = 'Say "hi" & \'bye\' <script>alert(1)</script></title>--> $& $1 $` $\' \\ {{x}}'
  const preview = (over: Partial<Preview> = {}): Preview => ({ title: 'A show · Chicago', text: 'What it is.', locale: 'en', picture: '/exhibits/a/share.jpg', size: { width: 1200, height: 630 }, alt: 'A show', ...over })

  it('stand between the two marks, the same for every program, and nothing around them changes', () => {
    const html = withPreview(PAGE, preview(), 'https://shop.example')
    expect(read(html)).toMatchObject({
      tab: 'A show · Chicago · imagine tickets', description: 'What it is.', 'og:type': 'website', 'og:site_name': 'imagine tickets', 'og:title': 'A show · Chicago', 'og:description': 'What it is.',
      'og:image': 'https://shop.example/exhibits/a/share.jpg', 'og:image:width': '1200', 'og:image:height': '630', 'og:image:alt': 'A show',
      'twitter:card': 'summary_large_image', 'twitter:title': 'A show · Chicago', 'twitter:description': 'What it is.', 'twitter:image': 'https://shop.example/exhibits/a/share.jpg', 'twitter:image:alt': 'A show',
      robots: 'noindex, nofollow',   // still nothing for search engines
    })
    // in spanish the shop has its spanish name, the one its own pages put into the tab
    expect(read(withPreview(PAGE, preview({ locale: 'es' }), 'https://shop.example'))).toMatchObject({ tab: 'A show · Chicago · imagine entradas', 'og:site_name': 'imagine entradas' })
    // the address of the page itself is not in there: Facebook would lead people to it without the words that say where they came from
    expect(html).not.toContain('og:url')
    const [before, after] = [PAGE.slice(0, PAGE.indexOf('<!--share-->')), PAGE.slice(PAGE.indexOf('<!--/share-->'))]
    expect(before.length * after.length).toBeGreaterThan(0)
    expect(html.startsWith(before) && html.endsWith(after)).toBe(true)
    expect(html.match(/<title>/g)).toHaveLength(1)
    // before anybody fills it in it says what the shop says
    expect(read(PAGE)).toMatchObject({ tab: SHOP.title, description: SHOP.text })
    // filled in twice it says the last thing only, and a page without the marks stays as it is
    expect(withPreview(html, SHOP, 'https://shop.example')).toBe(withPreview(PAGE, SHOP, 'https://shop.example'))
    expect(withPreview('<!doctype html><title>the app</title>', preview(), '')).toBe('<!doctype html><title>the app</title>')
  })
  it('stay words, whatever somebody typed', () => {
    const html = withPreview(PAGE, preview({ title: NASTY, text: NASTY, alt: NASTY }), 'https://shop.example')
    for (const said of ['og:title', 'og:description', 'og:image:alt', 'twitter:title', 'twitter:description', 'twitter:image:alt', 'description']) expect(read(html)[said], said).toBe(NASTY)
    expect(read(html).tab).toBe(`${NASTY} · imagine tickets`)
    for (const [sign, times] of [['<script', 1], ['</title>', 1], ['-->', 3]] as const) expect(html.split(sign).length - 1, sign).toBe(PAGE.split(sign).length - 1 && times)
  })
  it('leave the picture out when nobody can say where it is, and its size when nobody knows it', () => {
    for (const base of ['', 'no address']) expect(read(withPreview(PAGE, preview(), base))).toMatchObject({ 'og:title': 'A show · Chicago', 'twitter:card': 'summary' })
    expect(withPreview(PAGE, preview(), '')).not.toMatch(/image/)
    const wide = read(withPreview(PAGE, preview({ picture: '/exhibits/café/hero.jpg', size: null }), 'https://shop.example'))
    expect(wide['og:image']).toBe('https://shop.example/exhibits/caf%C3%A9/hero.jpg')
    expect(wide).not.toHaveProperty('og:image:width')
  })
  it('are cut between two words, and never in the middle of a sign', () => {
    expect(cut('short', 5)).toBe('short')
    expect(cut('the ship that never came home again', 20)).toBe('the ship that never…')
    expect(cut('a ship, a very long one', 9)).toBe('a ship…')
    expect(cut('🚀'.repeat(30), 10)).toBe('🚀'.repeat(9) + '…')
  })
})

describe('which address is about a show', () => {
  it('its page and the three below it, with a slash at the end or one too many, and no other', () => {
    for (const path of ['/e/mars', '/e/mars/', '/e/mars/book', '/e/mars/gift/', '/e/mars/groups', '/e/%6Dars', '//e/mars', '/e//mars', '/e/mars//', '/e/mars//book//']) expect(showIn(path), path).toBe('mars')
    for (const path of ['/', '/e', '/e/', '//e//', '/e/mars/other', '/x//e/mars', '/e/mars/book/x', '/e/mars%', '/e/%E0%A4%A', '/e/caf%C3%A9', "/e/mars'--", '/e/a%2Fb', '/o/mars', '/t/mars', '/n/mars', '/admin/e/mars', '/staff', '/api/shows/mars']) expect(showIn(path), path).toBe(null)
  })
  it('and one with capitals in it, or a slash too many, is led to the address the pages know, with everything behind it as it was', () => {
    expect(tidied('/E/Mars-Houston/Book?utm_source=Poster&l=K7QM2X')).toBe('/e/mars-houston/book?utm_source=Poster&l=K7QM2X')
    expect(tidied('/e/MARS?a=b?c')).toBe('/e/mars?a=b?c')
    expect(tidied('/e/%4Dars/')).toBe('/e/mars/')
    expect(tidied('//E//Mars///gift//?utm_source=a//B')).toBe('/e/mars/gift/?utm_source=a//B')   // (one that began with two would be an address on another site)
    for (const url of ['/e/mars', '/e/mars?l=K7QM2X', '/e/caf%C3%A9-MARS', '/e/%E0%A4%A', '/e/MARS%', '/e/M%0D%0Aars', '/e/M%2F%2Fars', '/o/Ab3_-Token', '/t/K7QM2X', '/Admin', '//Evil.example/e/Mars', '/E/']) expect(tidied(url), url).toBe(null)
  })
  it('and nothing is looked up for the others: an order says no more about itself than the shop\'s name', async () => {
    const look = vi.fn(async () => SHOP)
    for (const path of ['/', '/o/Ab3_-token', '/t/K7QM2XABCDEF', '/n/Ab3_-token', '/admin/orders', '/staff/sell', '/kiosk', '/thanks', '/e/mars%']) expect(await previewFor(path, undefined, look), path).toBe(null)
    expect(look).not.toHaveBeenCalled()
    expect([SHOP.title, SHOP.picture]).toEqual(['imagine tickets', '/exhibits/shop.jpg'])
  })
})

describe('while the database', () => {
  it('is slow, the page waits a second and a half and no longer', async () => {
    vi.useFakeTimers()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    let done: unknown = 'waiting'
    void previewFor('/e/mars', undefined, () => new Promise(() => {})).then(p => { done = p })
    await vi.advanceTimersByTimeAsync(1_400)
    expect(done).toBe('waiting')
    await vi.advanceTimersByTimeAsync(200)
    expect(done).toBe(null)
    expect(log.mock.calls).toEqual([['[page] the database takes too long']])
    // one that answers in time leaves no clock behind that would say so later
    expect(await previewFor('/e/mars', undefined, async () => SHOP)).toBe(SHOP)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(log).toHaveBeenCalledOnce()
  })
  it('was asleep, a program that came for the card waits for it longer than a person would', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const waking = (ms: number) => () => new Promise<typeof SHOP>(done => { setTimeout(done, ms, SHOP) })
    const asks = async (agent: string, ms: number) => { const card = previewFor('/e/mars', agent, waking(ms)); await vi.advanceTimersByTimeAsync(10_000); return card }
    // WhatsApp, and Messages on a phone or a Mac, which calls itself by three names at once
    for (const program of ['WhatsApp/2.23.20.0', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0']) {
      expect(await asks(program, 4_000), program).toBe(SHOP)
      expect(await asks(program, 7_000), program).toBe(null)
    }
    expect(await asks('Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1', 4_000)).toBe(null)
  })
  it('is down, the page goes out all the same, also when it goes down later', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await previewFor('/e/mars', undefined, async () => { throw new Error('connection refused') })).toBe(null)
    expect(await previewFor('/e/mars', undefined, () => { throw new Error('not even a promise') })).toBe(null)
    expect(log.mock.calls.flat().join(' ')).toContain('connection refused')
    vi.useFakeTimers()
    const late = previewFor('/e/mars', undefined, () => new Promise((_, fail) => { setTimeout(fail, 5_000, new Error('too late')) }))
    await vi.advanceTimersByTimeAsync(6_000)   // nobody listens any more; an error nobody hears would end the program
    expect(await late).toBe(null)
  })
})

describe('what is said about a show', () => {
  let w: World
  beforeEach(async () => { w = await makeWorld() })
  afterEach(async () => { await w.db.close() })
  const NOW = new Date('2027-03-10T09:00:00Z')
  const look = async (slug = 'test-show', now = NOW) => { const p = await previewAt(w.db, w.orgId, slug, now); return p && [p.title, p.text] }
  const called = (over: Record<string, unknown>) => w.db.run(sql`update exhibitions set name = coalesce(${(over.name as string) ?? null}, name), content = content || ${sql.json(over.tagline ? { tagline: over.tagline } : {})}`)
  const real = () => w.db.run(sql`update runs set is_example = false`)

  it('its name, the city, what it is about, when and where', async () => {
    await real()
    for (const slug of ['test-show', w.slug]) expect(await look(slug), slug).toEqual(['Test Show · Testville', 'A show for tests. Until 9 Jun 2027 · Test Hall, Testville'])
    // one that is not real says so
    await w.db.run(sql`update runs set is_example = true`)
    expect((await look())![1]).toBe('A show for tests. Until 9 Jun 2027 · Test Hall, Testville · Example')
    // also when the show is real in another city, and the real one does not
    const there = await anotherCity(w, 'Later', { starts_on: '2027-04-01', ends_on: '2027-08-01', is_example: false })
    expect((await look(w.slug))![1]).toBe('A show for tests. Until 9 Jun 2027 · Test Hall, Testville · Example')
    expect((await look(there))![1]).toBe('A show for tests. Opens 1 Apr 2027 · Test Hall, Later')
    expect((await look())![1]).toBe('A show for tests. Testville until 9 Jun 2027 · Later opens 1 Apr 2027')
  })
  it('in the language of the city, or in English when the cities speak several', async () => {
    await real()
    await anotherCity(w, 'Sevilla', { starts_on: '2027-06-01', ends_on: '2027-08-01' }, { locale: 'es' })
    expect(await look('test-show-Sevilla')).toEqual(['Test Show · Sevilla', 'A show for tests (es). Abre el 1 jun 2027 · Test Hall, Sevilla'])
    expect(await look()).toEqual(['Test Show', 'A show for tests. Testville until 9 Jun 2027 · Sevilla opens 1 Jun 2027'])
    const speaks = async (slug: string) => (await previewAt(w.db, w.orgId, slug, NOW))!.locale
    expect([await speaks('test-show-Sevilla'), await speaks(w.slug), await speaks('test-show')]).toEqual(['es', 'en', 'en'])
    await w.db.run(sql`update venues set locale = 'es'`)
    expect(await speaks('test-show')).toBe('es')
    expect(await look()).toEqual(['Test Show', 'A show for tests (es). Testville hasta el 9 jun 2027 · Sevilla abre el 1 jun 2027'])
  })
  it('of a show with several cities: every one guests may know of, where tickets are sold first, and only the names when they are many', async () => {
    await real()
    await anotherCity(w, 'Coming', { status: 'draft', announced: true, starts_on: '2027-03-20', ends_on: '2027-08-01' })
    await anotherCity(w, 'Later', { starts_on: '2027-04-01', ends_on: '2027-08-01' })
    await anotherCity(w, 'Secret', { status: 'draft', announced: false, starts_on: '2027-05-01', ends_on: '2027-08-01' })
    await anotherCity(w, 'Over', { starts_on: '2026-01-01', ends_on: '2026-08-01' })
    await anotherCity(w, 'Paused', { status: 'paused', starts_on: '2026-12-01', ends_on: '2027-08-01' })
    expect((await look())![1]).toBe('A show for tests. Testville until 9 Jun 2027 · Later opens 1 Apr 2027 · Paused until 1 Aug 2027 · Coming opens 20 Mar 2027')
    expect((await showDetail(w.db, w.orgId, 'test-show', NOW)).cities.map(c => c.venue.city)).toEqual(['Testville', 'Later', 'Paused', 'Coming'])   // as on the page itself
    for (const city of ['Ninth', 'Tenth', 'Eleventh', 'Twelfth']) await anotherCity(w, city, { starts_on: '2027-04-01', ends_on: '2027-08-01' })
    expect((await look())![1]).toBe('A show for tests. Testville · Eleventh · Later · Ninth · Tenth · Twelfth · Paused · Coming')
    // a secret is not there at all, under either address, and nothing says that there is one
    expect(await look('test-show-Secret')).toBe(null)
    await w.db.run(sql`update runs set status = 'draft', announced = false`)
    expect(await look()).toBe(null)
    expect(await look('no-such-show')).toBe(null)
  })
  it('that only comes, that has begun without selling, and that is over', async () => {
    await real()
    await w.db.run(sql`update runs set status = 'draft', announced = true`)
    expect((await look())![1]).toBe('A show for tests. Coming soon · Test Hall, Testville')   // its first day has come, and nobody sells tickets yet: "until" would say that it is open
    await w.db.run(sql`update runs set status = 'on_sale', announced = false, starts_on = '2026-01-01', ends_on = '2026-08-01'`)
    for (const slug of ['test-show', w.slug]) expect(await look(slug), slug).toEqual(['Test Show · Testville', 'This exhibition has ended. Test Hall, Testville'])
    await anotherCity(w, 'Later', { starts_on: '2027-04-01', ends_on: '2027-08-01' })
    expect(await look(w.slug)).toEqual(['Test Show · Testville', 'This exhibition has ended. Later opens 1 Apr 2027'])
    expect(await look()).toEqual(['Test Show · Later', 'A show for tests. Opens 1 Apr 2027 · Test Hall, Later'])
  })
  it('by the clock on the wall there, not by the server\'s', async () => {
    await real()
    const there = await anotherCity(w, 'Sydney', { starts_on: '2027-03-11', ends_on: '2027-03-12' }, { timezone: 'Australia/Sydney' })
    // midnight in sydney is one in the afternoon in this world
    for (const [time, says] of [['2027-03-10T12:59:59Z', 'Opens 11 Mar 2027'], ['2027-03-10T13:00:00Z', 'Until 12 Mar 2027'], ['2027-03-12T12:59:59Z', 'Until 12 Mar 2027']]) expect(await look(there, new Date(time)), time).toEqual(['Test Show · Sydney', `A show for tests. ${says} · Test Hall, Sydney`])
    const over = new Date('2027-03-12T13:00:00Z')
    expect(await look(there, over)).toEqual(['Test Show · Sydney', 'This exhibition has ended. Testville until 9 Jun 2027'])
    expect(await look('test-show', over)).toEqual(['Test Show · Testville', 'A show for tests. Until 9 Jun 2027 · Test Hall, Testville'])
  })
  it('stays short and in one line, whatever was typed', async () => {
    await real()
    await called({ name: `  Say "hi"\r\n\t& <script>alert(1)</script>\u2028\u0000`.replace('\u0000', '\u0007'), tagline: { en: 'One line,\nand another.', es: '' } })
    expect(await look()).toEqual(['Say "hi" & <script>alert(1)</script> · Testville', 'One line, and another. Until 9 Jun 2027 · Test Hall, Testville'])
    // the longest the back office takes: the city and the facts stay, the rest gives way
    await called({ name: 'The very long and winding story of everything '.repeat(3).slice(0, 120), tagline: { en: 'every word of it is worth reading and more '.repeat(5).slice(0, 200), es: '' } })
    await w.db.run(sql`update venues set name = ${'The Great Hall of the Old Harbour '.repeat(4).slice(0, 120)}`)
    const [title, text] = (await look())!
    expect(title).toBe('The very long and winding story of everything The… · Testville')
    expect(text).toMatch(/^every word .*\w… Until 9 Jun 2027 · The Great Hall of .*…$/)
    expect([signs(title) <= 65, signs(text) <= 200]).toEqual([true, true])
    await called({ name: 'x'.repeat(120), tagline: { en: 'What now?', es: '' } })
    await w.db.run(sql`update venues set city = ${'Llanfairpwllgwyngyll'.repeat(4)}`)
    const [longest, asks] = (await look())!
    expect([signs(longest), asks.startsWith('What now? Until')]).toEqual([65, true])
  })

  it('with the picture made for it, or else its wide one, or else the shop\'s', async () => {
    const picture = async (...there: string[]) => { knowPictures(path => there.includes(path)); const p = (await previewAt(w.db, w.orgId, 'test-show', NOW))!; return [p.picture, p.size?.width ?? null, p.alt] }
    const [made, wide] = ['/exhibits/test-show/share.jpg', '/exhibits/test-show/hero.jpg']
    expect(await picture(made, wide)).toEqual([made, 1200, 'Test Show'])
    expect(await picture(wide)).toEqual([wide, null, 'Test Show'])
    expect(await picture()).toEqual(['/exhibits/shop.jpg', 1200, 'Test Show'])
    await w.db.run(sql`update exhibitions set art = '{"hero":"","card":"","tall":"","voucher":""}'::jsonb`)
    expect(await picture('share.jpg', '/share.jpg', '')).toEqual(['/exhibits/shop.jpg', 1200, 'Test Show'])
  })

  it('and staff see the same card, also of a show that is still a secret', async () => {
    await real()
    const staff = async (of: string) => { const r = await w.api('GET', `/api/admin/marketing/preview${of}`); return r.status === 200 ? r.data : r.status }
    expect(await staff('')).toBe(401)
    await w.signIn()
    const { id } = (await w.api('GET', '/api/admin/exhibitions')).data[0], card = { title: 'Test Show · Testville', text: 'A show for tests. Until 9 Jun 2027 · Test Hall, Testville', picture: '/exhibits/test-show/share.jpg', site: 'test' }
    for (const of of [`?run=${w.runId}`, `?exhibition=${id}`]) expect(await staff(of), of).toMatchObject({ ...card, seen: true })
    expect(await staff('')).toMatchObject({ title: 'imagine tickets', picture: '/exhibits/shop.jpg', seen: true })
    // two more cities: a secret one is only on its own card, not on the one guests get
    await anotherCity(w, 'Later', { starts_on: '2027-04-01', ends_on: '2027-08-01' })
    await anotherCity(w, 'Secret', { status: 'draft', announced: false, starts_on: '2027-05-01', ends_on: '2027-08-01' })
    expect(await staff(`?exhibition=${id}`)).toMatchObject({ title: 'Test Show', text: 'A show for tests. Testville until 9 Jun 2027 · Later opens 1 Apr 2027', seen: true })
    expect(await staff('?run=run_Secret')).toMatchObject({ title: 'Test Show · Secret', text: 'A show for tests. Opens 1 May 2027 · Test Hall, Secret', seen: false })
    await w.db.run(sql`update runs set status = 'draft', announced = false`)
    expect(await staff(`?exhibition=${id}`)).toMatchObject({ title: 'Test Show', text: 'A show for tests. Testville until 9 Jun 2027 · Later opens 1 Apr 2027 · Secret opens 1 May 2027', seen: false })
    // one that was only just added has no city yet
    const added = await w.api('POST', '/api/admin/exhibitions', { slug: 'new-show', name: 'New Show', short: 'New', content: { tagline: { en: 'A new show', es: '' }, description: { en: 'All', es: '' }, highlights: [], ages: { en: 'All ages', es: '' }, good_to_know: [], faq: [] }, art: { hero: '', card: '', tall: '', voucher: '' }, tint: '#203040', duration_minutes: 60, voucher: null, active: true })
    expect(await staff(`?exhibition=${added.data.id}`)).toMatchObject({ title: 'New Show', text: 'A new show.', picture: '/exhibits/shop.jpg', seen: false })
    expect([await staff('?exhibition=none'), await staff('?run=none')]).toEqual([404, 404])
  })
})

describe('robots.txt', () => {
  /** whether a program may ask for an address: its own group counts, or else the one for everybody, and in a group the longest line that fits */
  function may(agent: string, path: string): boolean {
    const groups: { names: string[]; rules: [string, string][] }[] = []
    for (const line of readFileSync(join(root, 'public/robots.txt'), 'utf8').split('\n').map(l => l.replace(/#.*/, '').trim()).filter(Boolean)) {
      const [key, value] = line.split(/:\s*/, 2), last = groups.at(-1)
      if (/^user-agent$/i.test(key)) { if (last && !last.rules.length) last.names.push(value.toLowerCase()); else groups.push({ names: [value.toLowerCase()], rules: [] }) } else last!.rules.push([key.toLowerCase(), value])
    }
    const mine = groups.find(g => g.names.includes(agent.toLowerCase())) ?? groups.find(g => g.names.includes('*'))!
    const fits = mine.rules.filter(([, start]) => start && path.startsWith(start)).sort((a, b) => b[1].length - a[1].length)
    return fits[0]?.[0] !== 'disallow'
  }
  it('lets the programs that make cards see the shop and its pictures, and nobody\'s order', () => {
    for (const agent of Object.keys(PROGRAMS)) {
      for (const path of ['/', '/e/mars', '/e/mars-houston/book', '/gift', '/go/K7QM2X', '/exhibits/mars/share.jpg', '/exhibits/shop.jpg', '/assets/app.js']) expect(may(agent, path), `${agent} ${path}`).toBe(true)
      for (const path of ['/o/Ab3_-token', '/t/K7QM2XABCDEF', '/n/Ab3_-token', '/api/orders/x', '/admin', '/admin/orders', '/staff/sell', '/kiosk']) expect(may(agent, path), `${agent} ${path}`).toBe(false)
    }
  })
  it('and no search engine anything at all', () => {
    for (const agent of ['Googlebot', 'Googlebot-Image', 'bingbot', 'DuckDuckBot', 'GPTBot', 'somebody']) for (const path of ['/', '/e/mars', '/exhibits/mars/share.jpg', '/o/x']) expect(may(agent, path), `${agent} ${path}`).toBe(false)
  })
})

describe('the pictures for shared links', () => {
  const folder = join(root, 'public/exhibits'), shows = existsSync(folder) ? readdirSync(folder, { withFileTypes: true }).filter(f => f.isDirectory()).map(f => f.name) : []
  // they are made by "npm run art" and not kept in git, so a fresh copy has none
  it.runIf(existsSync(join(folder, 'shop.jpg')))('are there for every show, in the size the page says and small enough for whatsapp', async () => {
    const { default: sharp } = await import('sharp')
    expect(shows.length).toBeGreaterThan(20)
    for (const file of ['shop.jpg', ...shows.map(s => `${s}/share.jpg`)]) {
      expect(statSync(join(folder, file)).size, file).toBeLessThan(300_000)
      expect(await sharp(join(folder, file)).metadata(), file).toMatchObject({ width: SHOP.size!.width, height: SHOP.size!.height, format: 'jpeg' })
    }
  })
})

describe('what is really sent', () => {
  let dir = '', port = 0
  const ask = (path: string, headers: Record<string, string> = {}, method = 'GET'): Promise<{ status: number; headers: Record<string, any>; names: string[]; text: string }> => new Promise((done, fail) => {
    request({ host: '127.0.0.1', port, path, method, agent: false, headers: { host: `localhost:${port}`, ...headers } }, res => {
      let text = ''
      res.setEncoding('utf8').on('data', c => { text += c }).on('end', () => done({ status: res.statusCode!, headers: res.headers, names: res.rawHeaders.filter((_, i) => i % 2 === 0).map(n => n.toLowerCase()), text })).on('error', fail)
    }).on('error', fail).end()
  })
  beforeAll(async () => {
    mkdirSync(join(root, '.data'), { recursive: true })
    dir = mkdtempSync(join(root, '.data', 'test-preview-'))
    for (const part of ['server', 'shared', 'scripts']) symlinkSync(join(root, part), join(dir, part))
    for (const show of ['titanic', 'banksy']) mkdirSync(join(dir, 'dist/exhibits', show), { recursive: true })
    writeFileSync(join(dir, 'dist/index.html'), PAGE)
    for (const picture of ['shop.jpg', 'titanic/hero.jpg', 'titanic/share.jpg', 'banksy/hero.jpg']) writeFileSync(join(dir, 'dist/exhibits', picture), 'a picture')
    execFileSync(process.execPath, ['scripts/build-server.mjs'], { cwd: dir })
    const server = await startServer(['dist-server/node.mjs'], { DATA_DIR: 'db', OWNER_EMAIL: 'owner@example.test', OWNER_PASSWORD: EXAMPLE_OWNER_PASSWORD, SEED_EXAMPLES: 'true', SEED_SALES: 'false' }, dir)
    expect(await server.started, server.said()).toBe(true)
    port = server.port
  }, 90_000)
  afterAll(async () => {
    await stopPrograms()
    rmSync(dir, { recursive: true, force: true })
  })

  it('by our own server to each of the programs is the show, and the picture it names is there', async () => {
    for (const [name, agent] of Object.entries(PROGRAMS)) {
      const r = await ask('/e/titanic-chicago?utm_source=poster&l=K7QM2X', { 'user-agent': agent }), c = card(r.text)
      expect([r.status, r.headers['content-type'], r.headers['cache-control']], name).toEqual([200, 'text/html; charset=utf-8', 'no-cache'])
      expect(c, name).toMatchObject({ title: 'Titanic: The Exhibition · Chicago', picture: `http://localhost:${port}/exhibits/titanic/share.jpg` })
      expect(await ask(new URL(c.picture).pathname, { 'user-agent': agent }), name).toMatchObject({ status: 200, headers: { 'content-type': 'image/jpeg' }, text: 'a picture' })
      // one header of each kind
      expect(r.names.filter((n, i) => r.names.indexOf(n) !== i), name).toEqual([])
    }
    expect(card((await ask('/e/banksy/gift')).text).picture).toBe(`http://localhost:${port}/exhibits/banksy/hero.jpg`)   // nobody made one for it
  })
  it('and the shop alone at every other address, also at the ones that hold somebody\'s name', async () => {
    const shop = card(withPreview(PAGE, SHOP, `http://localhost:${port}`))
    for (const path of ['/', '/o/Ab3_-token', '/t/K7QM2XABCDEF', '/n/Ab3_-token', '/admin/orders', '/staff', '/kiosk', '/e/none', '/e/titanic%', '/e/%E0%A4%A', '/index.html']) {
      const r = await ask(path)
      expect([r.status, card(r.text)], path).toEqual([200, shop])
      expect(r.text, path).not.toMatch(/Ab3_|K7QM2X/)
    }
  })
  it('and a page is no reason to refuse anybody: capitals are led on, an address nobody can read costs only the picture', async () => {
    expect(await ask('/E/Titanic-Chicago/Book?a=B')).toMatchObject({ status: 302, headers: { location: '/e/titanic-chicago/book?a=B', 'cache-control': 'no-store' }, text: '' })
    for (const host of ['no such host', 'shop.example"><script>']) expect(card((await ask('/e/titanic-chicago', { host })).text), host).toEqual({ title: 'Titanic: The Exhibition · Chicago', text: expect.stringContaining('Chicago'), picture: undefined })
    expect(await ask('//e/titanic-chicago//?a=//b')).toMatchObject({ status: 302, headers: { location: '/e/titanic-chicago/?a=//b' } })
    expect(await ask('/e/titanic', {}, 'HEAD')).toMatchObject({ status: 200, text: '' })
    expect((await ask('/exhibits/titanic/gone.jpg')).status).toBe(404)
  })

  it('by the function at Vercel is the show too, kept for a few minutes, and the plain page whenever it does not know better', async () => {
    const w = await makeWorld(), plainPage = withPreview(PAGE, SHOP, 'https://tickets.example.com'), log = vi.spyOn(console, 'error').mockImplementation(() => {})
    Object.assign(hosted, { db: w.db, files: { 'server/index.html': plainPage, 'server/pictures.json': '["/exhibits/test-show/share.jpg"]' } })
    for (const [k, v] of Object.entries({ VERCEL: '1', PUBLIC_URL: 'https://tickets.example.com', DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none', OWNER_EMAIL: 'owner@example.test', OWNER_PASSWORD: 'a-long-test-password', EMAIL_PROVIDER: '' })) vi.stubEnv(k, v)
    const { default: handler } = await import('../server/vercel')
    const get = async (url: string) => {
      const headers: Record<string, string> = {}, res = { headersSent: false, statusCode: 200, body: '', setHeader(name: string, value: string) { headers[name] = value }, end(text: string) { this.body = text } }
      await handler({ method: 'GET', url, headers: { host: 'tickets.example.com' }, socket: {} } as never, res as never)
      return { status: res.statusCode, headers, body: res.body }
    }
    await w.db.run(sql`update runs set ends_on = '2099-01-01', is_example = false`)   // here the clock on the wall counts
    const page = await get('/e/test-show?l=K7QM2X')
    expect(card(page.body)).toEqual({ title: 'Test Show · Testville', text: expect.stringMatching(/^A show for tests\. .* · Test Hall, Testville$/), picture: 'https://tickets.example.com/exhibits/test-show/share.jpg' })
    // the security headers are the hosted rules' to give: said here as well, there would be two of each
    expect([page.status, page.headers]).toEqual([200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=0, s-maxage=300, stale-while-revalidate=600' }])
    expect(await get('/E/Test-Show/Gift?a=B')).toMatchObject({ status: 302, headers: { location: '/e/test-show/gift?a=B', 'cache-control': 'no-store' }, body: '' })
    // nothing without the show's own card is kept for the next one who asks
    const alone = { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' }, body: plainPage }
    expect(await get('/e/no-such-show')).toEqual(alone)
    await w.db.run(sql`update runs set status = 'draft', announced = false`)
    expect(await get('/e/test-show')).toEqual(alone)
    expect(log).not.toHaveBeenCalled()
    await w.db.close()
    expect(await get('/e/test-show')).toEqual(alone)
    expect(log.mock.calls[0][0]).toBe('[page]')
  })

  it('and the hosted site sends a show\'s pages through the function, which knows the built page and the pictures', () => {
    const made = spawnSync(process.execPath, ['scripts/build-vercel.mjs'], { cwd: dir, encoding: 'utf8', env: { ...process.env, PUBLIC_URL: 'https://tickets.example.com/', VERCEL_CLOSED_HOSTS: '', AD_TRACKERS: '' } })
    expect(made.status, made.stderr).toBe(0)
    const out = join(dir, '.vercel/output'), { routes } = JSON.parse(readFileSync(join(out, 'config.json'), 'utf8')) as { routes: { src?: string; dest?: string }[] }
    const leads = (path: string) => routes.find(r => r.src && r.dest && new RegExp(`^${r.src}$`, 'i').test(path))?.dest
    for (const path of ['/e/titanic', '/E/Titanic/', '/e/titanic-chicago/book', '/e/titanic/gift/', '/e/caf%C3%A9', '//e/titanic//']) expect(leads(path), path).toBe('/api')
    for (const path of ['/', '/e/', '/e/titanic/other', '/o/x', '/admin']) expect(leads(path), path).toBe('/index.html')
    // the plain page has the shop's own card in it, with the whole address of its picture
    const [page, beside] = ['static', 'functions/api.func'].map(f => readFileSync(join(out, f, 'index.html'), 'utf8'))
    expect(page).toBe(withPreview(PAGE, SHOP, 'https://tickets.example.com'))
    expect(beside).toBe(page)
    expect(JSON.parse(readFileSync(join(out, 'functions/api.func/pictures.json'), 'utf8'))).toEqual(['/exhibits/banksy/hero.jpg', '/exhibits/shop.jpg', '/exhibits/titanic/hero.jpg', '/exhibits/titanic/share.jpg'])
  })
})
