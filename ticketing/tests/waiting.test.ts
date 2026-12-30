// Waiting lists: leaving an address on a show that is not on sale yet, getting the one email when it is, and being forgotten after it.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sql } from '../server/db/index'
import { seedOne } from '../server/db/seed/index'
import { createDevice } from '../server/domain/auth'
import { sendWaiting } from '../server/domain/emails'
import { buyer, FIXTURE, makeWorld, type Visitor, type World } from './helpers'

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

let w: World, guest: Visitor
/** the show is no secret any more, and not on sale yet */
const coming = (runId = w.runId) => w.db.run(sql`update runs set status = 'draft', announced = true, starts_on = '2027-05-01', ends_on = '2027-08-31' where id = ${runId}`)
const opens = (runId = w.runId) => w.db.run(sql`update runs set status = 'on_sale' where id = ${runId}`)
beforeEach(async () => { w = await makeWorld(); guest = w.visitor('10.0.0.7'); await w.signIn(); await coming() })

const LISTS = '/api/admin/marketing/waiting'
type Words = Record<'waiting' | 'news', Record<'en' | 'es', { id: string; text: string }>>
const words = async (): Promise<Words> => (await guest.api('GET', '/api/config')).data
const send = (body: object, as: Visitor = guest) => as.api('POST', '/api/waiting', body)
async function join(email: string, o: { news?: boolean; locale?: 'en' | 'es'; run?: string } = {}, as: Visitor = guest) {
  const said = await words(), locale = o.locale ?? 'en'
  return send({ run: o.run ?? w.slug, email, locale, words: said.waiting[locale].id, ...(o.news ? { news: said.news[locale].id } : {}) }, as)
}
const lists = async () => (await w.api('GET', LISTS)).data
const tell = (body: object = { page: 'own' }, runId = w.runId) => w.api('POST', `${LISTS}/${runId}/tell`, body)
const rows = () => w.db.query<{ email: string; locale: string; told: boolean; stopped: boolean; token: string; words_id: string }>(sql`select email, locale, told_at is not null as told, stopped_at is not null as stopped, token, words_id from waiting order by created_at, id`)
const mails = (kind = 'on_sale') => w.db.query<{ to_email: string; subject: string; html: string; body_text: string; status: string; kept: boolean }>(sql`select to_email, subject, html, body_text, status, send_after is null as kept from emails where kind = ${kind} order by to_email, id`)
const stopLink = (m: { body_text: string }): string => /\/n\/([a-z0-9]{32})/.exec(m.body_text)![1]

/** a sending service: writes down whom it is handed an email for */
function service(answer: (nth: number) => Response = () => new Response('{"id":"x"}')): string[] {
  const handed: string[] = []
  w.app.config.email = { ...w.app.config.email, provider: 'resend', resendKey: 'not-a-real-key' }
  globalThis.fetch = (async (url: string, init: { body: string }) => {
    if (!String(url).startsWith('https://api.resend.com/')) throw new Error('unexpected request to ' + url)
    handed.push(JSON.parse(init.body).to[0])
    return answer(handed.length)
  }) as unknown as typeof fetch
  return handed
}
const live = async () => {
  w.app.config.practice = false
  await w.db.run(sql`update orgs set settings = coalesce(settings, '{}'::jsonb) || '{"postal_address": "9 Sample Road, Springfield", "support_email": "help@sample.example", "privacy_url": "https://sample.example/privacy"}'::jsonb`)
}

describe('a show that is only coming', () => {
  it('has no prices, no days and nothing to book, whichever way somebody tries', async () => {
    const run = (await guest.api('GET', `/api/runs/${w.slug}`)).data
    expect(run).toMatchObject({ coming: true, on_sale: false, from_price: null, tickets: [], addons: [], programmes: [], voucher: null })
    const visit = { run: w.slug, access: 'timed', date: '2027-05-03', time: '11:00', tickets: [{ id: w.ids.adult, qty: 1 }], addons: [] }
    const tries: [string, string, object?][] = [
      ['GET', `/api/runs/${w.slug}/calendar?access=timed&month=2027-05`], ['GET', `/api/runs/${w.slug}/day?date=2027-05-03`], ['POST', '/api/quote', visit], ['POST', '/api/orders', { ...visit, buyer, locale: 'en' }],
      ['POST', '/api/voucher-orders', { run: w.slug, amount: 2500, buyer, locale: 'en', recipient_name: 'Friend', recipient_email: 'friend@example.test' }],
    ]
    for (const [method, path, body] of tries) {
      const r = await guest.api(method, path, body)
      expect([r.status, r.data.error.code], path).toEqual([404, 'not_found'])
    }
  })
})

describe('leaving an address', () => {
  it('keeps it with the words that were on the screen, and changes nothing the second time', async () => {
    const said = await words()
    expect((await join('Ana@Example.test ', { locale: 'es' })).data).toEqual({ ok: true })
    const [first, ...more] = await rows()
    expect([first, more]).toEqual([{ email: 'ana@example.test', locale: 'es', told: false, stopped: false, token: expect.stringMatching(/^[a-z0-9]{32}$/), words_id: said.waiting.es.id }, []])
    w.setNow('2027-03-11T09:00:00Z')
    await join('ana@example.test')
    expect(await rows()).toEqual([first])
    expect(await lists()).toMatchObject([{ run_id: w.runId, exhibition: 'Test', city: 'Testville', country: 'US', on_sale: false, waiting: 1, sent: 0, to_send: 0, fever_url: null, a_day: 60 }])
    // that alone is no yes to news
    expect((await w.api('GET', '/api/admin/marketing/news')).data).toMatchObject({ on: 0, waiting: 0 })
  })

  it('is answered the same for an address that is new, known, gone again or told already', async () => {
    const answers = [await join('ana@example.test'), await join('ana@example.test')]
    await w.api('POST', '/api/admin/marketing/news/stop', { emails: ['ana@example.test'] })
    expect(await rows()).toMatchObject([{ email: '', stopped: true }])
    answers.push(await join('ana@example.test'))
    expect(await rows()).toMatchObject([{ email: 'ana@example.test', stopped: false }])   // who asks again is on the list again
    await opens(); await tell(); await coming()
    answers.push(await join('ana@example.test'))
    expect(await rows()).toMatchObject([{ email: '', told: true }])   // who was told is not told a second time
    expect(answers.map(a => [a.status, a.data])).toEqual(Array(4).fill([200, { ok: true }]))
  })

  it('takes only words we have shown, for that purpose', async () => {
    const said = await words(), body = { run: w.slug, email: 'ana@example.test', locale: 'en' }
    for (const wrong of [{ words: 'gw_000000000000000000000000' }, { words: said.news.en.id }, { words: said.waiting.en.id, news: said.waiting.en.id }]) {
      const r = await send({ ...body, ...wrong })
      expect([r.status, r.data.error.code]).toEqual([400, 'words_old'])
    }
    expect((await send({ ...body, email: 'no address', words: said.waiting.en.id })).data.error.fields).toHaveProperty('email')
    // with practice mode off, not as long as guests cannot be told who we are
    w.app.config.practice = false
    expect((await send({ ...body, words: said.waiting.en.id })).data.error.code).toBe('words_old')
    expect(await rows()).toEqual([])
  })

  it('is only there for a show that is coming, and every other one is answered like one that does not exist', async () => {
    const none = await join('ana@example.test', { run: 'no-such-show' })
    expect(none.status).toBe(404)
    for (const change of [sql`status = 'on_sale'`, sql`status = 'ended'`, sql`status = 'draft', announced = false`, sql`status = 'draft', announced = true, starts_on = '2027-01-01', ends_on = '2027-03-01'`]) {
      await w.db.run(sql`update runs set ${change}`)
      expect(await join('ana@example.test').then(r => [r.status, r.data])).toEqual([404, none.data])
    }
    // and not at a kiosk, which is everybody's screen
    await coming()
    const { token } = await createDevice(w.db, w.orgId, { kind: 'kiosk', name: 'Lobby' }), said = await words()
    const there = await guest.api('POST', '/api/waiting', { run: w.slug, email: 'ana@example.test', locale: 'en', words: said.waiting.en.id }, { authorization: `Bearer ${token}` })
    expect([there.status, there.data, await rows()]).toEqual([404, none.data, []])
  })
})

describe('ticking the news box as well', () => {
  const news = async () => (await w.api('GET', '/api/admin/marketing/news')).data

  it('is no yes until the button in an email is pressed', async () => {
    await join('ana@example.test', { news: true, locale: 'es' })
    const [mail, ...more] = await mails('news_confirm')
    expect([mail.to_email, more]).toEqual(['ana@example.test', []])
    expect(await news()).toMatchObject({ on: 0, waiting: 1, people: [{ state: 'waiting', how: 'while joining the waiting list for Test, Testville' }] })
    const link = stopLink(mail), said = await words()
    expect((await guest.api('GET', `/api/news/${link}`)).data).toMatchObject({ kind: 'news', state: 'ask', locale: 'es' })
    w.setNow('2027-03-10T10:00:00Z')
    expect((await guest.api('POST', `/api/news/${link}`, { yes: true, words: said.news.es.id })).data.state).toBe('on')
    expect(await news()).toMatchObject({ on: 1, waiting: 0, people: [{ how: 'with the button in our email, after joining the waiting list for Test, Testville', words: said.news.es.text }] })
    // on the list already: no second question
    await join('ana@example.test', { news: true })
    expect(await mails('news_confirm')).toHaveLength(1)
    // a stop takes the address off the waiting list too, and nobody can have that person written to again by typing the address
    await guest.api('POST', `/api/news/${link}`, { yes: false })
    expect(await rows()).toMatchObject([{ email: '', stopped: true }])
    await w.db.run(sql`delete from emails`)
    await join('ana@example.test', { news: true })
    expect(await mails('news_confirm')).toEqual([])
    expect(await rows()).toMatchObject([{ email: 'ana@example.test', stopped: false }])
    expect(await news()).toMatchObject({ on: 0, waiting: 0, stopped: 1 })
  })

  it('writes to ten people a day at most for one visitor, and everybody is on the waiting list all the same', async () => {
    for (let i = 0; i < 12; i++) expect((await join(`person${i}@example.test`, { news: true })).data).toEqual({ ok: true })
    expect([(await mails('news_confirm')).length, (await rows()).length]).toEqual([10, 12])
  }, 60_000)

  it('takes as long for an address that is written to as for one that is not', async () => {
    const handed = service(), said = await words()
    const timed = async (email: string) => { const began = Date.now(); await send({ run: w.slug, email, locale: 'en', words: said.waiting.en.id, news: said.news.en.id }); return Date.now() - began }
    const fresh = await timed('ana@example.test'), known = await timed('ana@example.test')
    expect(handed).toEqual(['ana@example.test'])
    // longer than a request waits for the sending service at most
    for (const ms of [fresh, known]) expect(ms).toBeGreaterThan(2_400)
  }, 60_000)
})

describe('the lists that staff see', () => {
  it('are of every show that is coming or was waited for, until it is over', async () => {
    expect(await lists()).toMatchObject([{ run_id: w.runId, waiting: 0, sent: 0, to_send: 0 }])   // coming, and nobody waits yet
    await opens()
    expect(await lists()).toEqual([])
    await coming(); await join('ana@example.test'); await opens()
    expect(await lists()).toMatchObject([{ waiting: 1 }])
    await tell()
    expect(await lists()).toMatchObject([{ waiting: 0 }])
    await w.db.run(sql`update runs set starts_on = '2027-01-01', ends_on = '2027-03-01'`)
    expect(await lists()).toEqual([])
    const over = await tell()
    expect([over.status, over.data.error.message]).toEqual([409, 'test is over: there is nothing left to tell.'])
  })

  it('keep practice and real people apart, and so does telling them', async () => {
    await join('practice@example.test')
    await live()
    expect(await lists()).toMatchObject([{ waiting: 0 }])
    await join('real@example.test'); await opens()
    const handed = service()
    expect((await tell()).data).toEqual({ told: 1, examples: 0 })
    expect(handed).toEqual(['real@example.test'])
    w.app.config.practice = true
    expect(await lists()).toMatchObject([{ waiting: 1, sent: 0 }])
  })
})

describe('telling a waiting list', () => {
  it('needs tickets on sale here, or the address of the page at fever. Otherwise nothing happens', async () => {
    await join('ana@example.test')
    const no = await tell()
    expect([no.status, no.data.error.message]).toEqual([409, 'tickets for test are not on sale here yet.'])
    for (const fever_url of [undefined, '', 'feverup.example/m/1']) {
      const r = await tell({ page: 'fever', fever_url })
      expect([r.status, r.data.error.fields]).toEqual([400, { fever_url: 'that is not a web address. it starts with https://' }])
    }
    expect([await rows(), await mails(), await w.db.query(sql`select id from links`)]).toMatchObject([[{ email: 'ana@example.test', told: false }], [], []])
    expect((await tell({ page: 'own' }, 'run_none')).status).toBe(404)
  })

  it('writes one email to each, in the language of each, with a link of its own, and lets go of the addresses in the same step', async () => {
    await join('ana@example.test'); await join('ben@example.test', { locale: 'es' })
    await opens()
    expect((await tell()).data).toEqual({ told: 2, examples: 0 })
    const [ana, ben] = await mails(), company = w.app.config.orgName
    expect([ana, ben].map(m => [m.to_email, m.subject])).toEqual([['ana@example.test', 'Tickets are on sale: Test Show'], ['ben@example.test', 'Ya puedes comprar entradas: Test Show']])
    expect(ana.body_text).toContain('You asked us to tell you. It opens on Saturday 1 May 2027 at Test Hall, Testville.')
    expect(ben.body_text).toContain('Nos pediste que te avisáramos. Abre el sábado, 1 de mayo de 2027 en Test Hall, Testville.')
    expect(ana.body_text).toContain(`This is the only email you get about it. We delete your address after sending it. Do not want it? http://test/n/${stopLink(ana)}\n${company}, 1 Example Street, Exampleville, hello@example.com`)
    expect(ana.html).toMatch(new RegExp(`Do not want it\\? <a href="http://test/n/${stopLink(ana)}"[^>]*>Forget my address</a> · ${company}, 1 Example Street, Exampleville, hello@example\\.com</p>`))
    expect(stopLink(ana)).not.toBe(stopLink(ben))
    // the sales it brings can be counted: a link of its own, with words that say so
    const [link, ...more] = await w.db.query(sql`select name, place, source, medium, campaign, own_page, fever_url, code, run_id from links`)
    expect([link, more]).toEqual([{ name: 'waiting list', place: 'newsletter', source: 'waiting-list', medium: 'email', campaign: 'test-show-testville-waiting-list', own_page: true, fever_url: null, code: expect.any(String), run_id: w.runId }, []])
    for (const m of [ana, ben]) { expect(m.body_text).toContain(`: http://test/go/${link.code}\n`); expect(m.html).toContain(`href="http://test/go/${link.code}"`) }

    expect(await rows()).toMatchObject([{ email: '', told: true }, { email: '', told: true }])
    // in practice mode with no sending service they are written and kept
    expect([ana, ben].map(m => [m.status, m.kept])).toEqual([['outbox', true], ['outbox', true]])
    const log = await w.db.query<{ action: string }>(sql`select action, entity, entity_id, detail from audit_log order by at`)
    expect(log.filter(a => a.action === 'waiting.told')).toEqual([{ action: 'waiting.told', entity: 'run', entity_id: w.runId, detail: { run: 'Test, Testville', people: 2, page: 'our own' } }])
    expect(JSON.stringify(log)).not.toMatch(/(ana|ben)@/)

    // whoever asks afterwards is told with the same link, and nobody is told twice
    expect((await tell()).data).toEqual({ told: 0, examples: 0 })
    await coming(); await join('cy@example.test'); await join('ana@example.test'); await opens()
    expect((await tell()).data).toEqual({ told: 1, examples: 0 })
    expect((await mails()).map(m => m.to_email)).toEqual(['ana@example.test', 'ben@example.test', 'cy@example.test'])
    expect(await w.db.query(sql`select id from links`)).toHaveLength(1)
  })

  it('leads to the page at fever when tickets are on sale there, and remembers it', async () => {
    await join('ana@example.test')
    const fever_url = 'https://feverup.example/m/123456'
    expect((await tell({ page: 'fever', fever_url })).data).toEqual({ told: 1, examples: 0 })
    const [link] = await w.db.query(sql`select code, own_page, fever_url from links`)
    expect(link).toEqual({ code: expect.any(String), own_page: false, fever_url })
    expect((await mails())[0].body_text).toContain(`: http://test/go/${link.code}/fever\n`)
    expect(await lists()).toMatchObject([{ waiting: 0, fever_url }])
    await join('ben@example.test'); await tell({ page: 'fever', fever_url })
    expect(await w.db.query(sql`select id from links`)).toHaveLength(1)
    // our own page is another link
    await join('cy@example.test'); await opens(); await tell()
    expect((await w.db.query(sql`select name, own_page from links order by created_at, name`))).toEqual([{ name: 'waiting list', own_page: false }, { name: 'waiting list 2', own_page: true }])
  })

  it('takes a name as text, whatever stands in it', async () => {
    await w.db.run(sql`update exhibitions set name = ${'Ice & <b>Fire</b>\n the show'}`)
    await w.db.run(sql`update orgs set name = ${'Sample <i>Company</i>'}`)
    await join('ana@example.test', { news: true }); await opens(); await tell()
    const [sale] = await mails(), [question] = await mails('news_confirm')
    expect([sale.subject, question.subject]).toEqual(['Tickets are on sale: Ice & <b>Fire</b> the show', 'Please confirm: news from Sample <i>Company</i>'])
    expect(sale.html).toContain('Ice &amp; &lt;b&gt;Fire&lt;/b&gt;')
    for (const m of [sale, question]) { expect(m.html).toContain('Sample &lt;i&gt;Company&lt;/i&gt;, 1 Example Street'); expect(m.html).not.toMatch(/<[bi]>/) }
  })

  it('says that the doors are open when they are', async () => {
    await join('ana@example.test'); await opens()
    await w.db.run(sql`update runs set starts_on = '2027-03-01'`)
    await tell()
    expect((await mails())[0].body_text).toContain('You asked us to tell you. It is open now at Test Hall, Testville.')
  })

  it('sends one email to each person when two of us press at the same moment', async () => {
    for (const who of ['ana', 'ben', 'cy']) await join(`${who}@example.test`)
    await opens()
    const both = await Promise.all([tell(), tell()])
    expect(both.map(r => r.data.told).sort()).toEqual([0, 3])
    expect((await mails()).map(m => m.to_email)).toEqual(['ana@example.test', 'ben@example.test', 'cy@example.test'])
  })

  it('leaves no address in either table once the emails are sent, and says how many have gone', async () => {
    for (const who of ['ana', 'ben', 'cy']) await join(`${who}@example.test`)
    await opens()
    const handed = service()
    w.app.config.email.bulkADay = 2
    expect((await tell()).data).toEqual({ told: 3, examples: 0 })
    expect(handed).toHaveLength(2)
    expect(await lists()).toMatchObject([{ waiting: 0, sent: 2, to_send: 1, on_sale: true, a_day: 2 }])
    w.app.config.email.bulkADay = 60   // the next day
    await sendWaiting(w.db, w.app.config, AbortSignal.timeout(20_000))
    expect(handed.sort()).toEqual(['ana@example.test', 'ben@example.test', 'cy@example.test'])
    expect(await lists()).toMatchObject([{ waiting: 0, sent: 3, to_send: 0 }])
    expect((await mails()).map(m => [m.to_email, m.html, m.body_text])).toEqual(Array(3).fill(['', '', '']))
    expect((await rows()).map(r => r.email)).toEqual(['', '', ''])
  }, 60_000)

  it('is refused when it would take more than two weeks, and nobody is counted as told', async () => {
    const said = await words()
    const wait = (from: number, to: number, invented = false) => w.db.run(sql`insert into waiting (id, org_id, run_id, email, email_key, locale, words_id, token, is_example)
      select 'wai_' || n, ${w.orgId}, ${w.runId}, 'p' || n || '@example.test', 'k' || n, 'en', ${said.waiting.en.id}, 't' || n, ${invented} from generate_series(${from}::int, ${to}::int) n`)
    await wait(1, 29)
    await opens()
    service()
    w.app.config.email.bulkADay = 2
    const r = await tell()
    expect([r.status, r.data.error.message]).toEqual([409, 'that takes 15 days. ask the person who runs this site for a bigger plan of the email service first.'])
    expect(await lists()).toMatchObject([{ waiting: 29, sent: 0, to_send: 0 }])
    await w.db.run(sql`delete from waiting where id = 'wai_1'`)
    expect((await tell()).data).toEqual({ told: 28, examples: 0 })
    // the 26 that are still on their way go first, and invented people take no time
    await wait(101, 103)
    expect((await tell()).data.error.message).toMatch(/^that takes 15 days\./)
    await w.db.run(sql`delete from waiting where id in ('wai_101', 'wai_102')`); await wait(201, 240, true)
    expect((await tell()).data).toEqual({ told: 1, examples: 40 })
  }, 60_000)

  it('is refused while the site cannot send emails, or nobody could tell who wrote them', async () => {
    await join('ana@example.test'); await opens()
    w.app.config.practice = false
    expect((await tell()).data.error.code).toBe('company_missing')
    await live()
    const r = await tell()
    expect([r.status, r.data.error.message]).toEqual([409, 'this site cannot send emails yet. ask the person who runs it first.'])
    service(); w.app.config.email.bulkADay = 0
    expect((await tell()).status).toBe(409)
  })

  it('writes to nobody who was invented, and says so', async () => {
    const said = await words()
    await w.db.run(sql`insert into waiting (id, org_id, run_id, email, email_key, locale, words_id, token, is_example) select 'wai_' || n, ${w.orgId}, ${w.runId}, 'guest' || n || '@example.com', 'k' || n, 'en', ${said.waiting.en.id}, 't' || n, true from generate_series(1, 30) n`)
    await opens()
    const handed = service()
    expect(await lists()).toMatchObject([{ waiting: 30 }])
    expect((await tell()).data).toEqual({ told: 0, examples: 30 })
    expect([handed, await mails(), await w.db.query(sql`select id from links`)]).toEqual([[], [], []])
    expect(await lists()).toMatchObject([{ waiting: 0, sent: 0, to_send: 0 }])
  })
})

describe('leaving a waiting list', () => {
  it('also holds for an email that is written and has not gone yet, and whoever asks again is told after all', async () => {
    await join('ana@example.test'); await join('ben@example.test'); await opens()
    const handed = service()
    w.app.config.email.bulkADay = 1
    await tell()
    const [left] = (await mails()).filter(m => m.to_email), other = handed[0]
    expect((await w.api('POST', '/api/admin/marketing/news/stop', { emails: [left.to_email] })).data).toEqual({ stopped: 0, unknown: 1, waiting: ['Test, Testville'] })
    expect(await lists()).toMatchObject([{ sent: 1, to_send: 0 }])
    w.app.config.email.bulkADay = 60
    await sendWaiting(w.db, w.app.config, AbortSignal.timeout(20_000))
    expect(handed).toEqual([other])
    await coming(); await join(left.to_email); await opens()
    expect((await tell()).data).toEqual({ told: 1, examples: 0 })
    expect(handed).toEqual([other, left.to_email])
  }, 60_000)

  it('is still offered while the email has not gone, and the page does not say "done" before that', async () => {
    await join('ana@example.test'); await join('ben@example.test'); await opens()
    service()
    w.app.config.email.bulkADay = 1
    await tell()
    const left = (await mails()).find(m => m.to_email)!, link = stopLink(left), company = w.app.config.orgName
    expect((await guest.api('GET', `/api/news/${link}`)).data).toEqual({ kind: 'waiting', company, state: 'on', show: 'Test Show (Testville)', locale: 'en' })
    expect((await guest.api('POST', `/api/news/${link}`, { yes: false })).data).toEqual({ kind: 'waiting', company, state: 'stopped', show: null, locale: 'en' })
    expect((await mails()).filter(m => m.to_email)).toEqual([])   // and now it never goes
  })

  it('works from the link in one email for every other list the address is still on', async () => {
    const second = await seedOne(w.db, w.orgId, { ...FIXTURE, slug: 'second-show', name: 'Second Show', short: 'Second', venue: { ...FIXTURE.venue, name: 'Second Hall', city: 'Othertown' } }, 1, new Date('2027-03-10T09:00:00Z'))
    await coming(second)
    await join('ana@example.test'); await join('ana@example.test', { run: 'second-show-othertown' })
    await opens(); await tell()
    const link = stopLink((await mails())[0]), company = w.app.config.orgName
    // looking changes nothing here either
    for (let i = 0; i < 2; i++) expect((await guest.api('GET', `/api/news/${link}`)).data).toEqual({ kind: 'waiting', company, state: 'on', show: 'Second Show (Othertown)', locale: 'en' })
    // and a link of a waiting list puts nobody on the news list
    await guest.api('POST', `/api/news/${link}`, { yes: true, words: (await words()).news.en.id })
    expect((await w.api('GET', '/api/admin/marketing/news')).data).toMatchObject({ on: 0, waiting: 0 })
    expect((await guest.api('POST', `/api/news/${link}`, { yes: false })).data).toEqual({ kind: 'waiting', company, state: 'stopped', show: null, locale: 'en' })
    await opens(second)
    expect((await tell({ page: 'own' }, second)).data).toEqual({ told: 0, examples: 0 })
  })
})
