// The news list: how somebody gets onto it and with which words, how a stop works, and what staff see, find and download. After that the screens
// of the news list, of the waiting lists and of their emails, for guests and for staff, as the whole app draws them.
import { act, createElement as h } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { sql } from '../server/db/index'
import { seedOne } from '../server/db/seed/index'
import { createStaff } from '../server/domain/auth'
import { queueEmails } from '../server/domain/emails'
import { newsPaid } from '../server/domain/news'
import { buyer, FIXTURE, makeWorld, OWNER, type Visitor, type World } from './helpers'

let w: World, guest: Visitor
beforeEach(async () => { w = await makeWorld(); guest = w.visitor('10.0.0.7'); await w.signIn() })

const NEWS = '/api/admin/marketing/news'
const words = async (locale: 'en' | 'es' = 'en'): Promise<{ id: string; text: string }> => (await guest.api('GET', '/api/config')).data.news[locale]
const page = async () => (await w.api('GET', NEWS)).data
const find = (text: string) => w.api('POST', `${NEWS}/find`, { find: text })
const mails = () => w.db.query<{ id: string; to_email: string; subject: string; html: string; body_text: string }>(sql`select id, to_email, subject, html, body_text from emails where kind = 'news_confirm' order by created_at, id`)
const linkIn = (mail: { body_text: string }): string => /\/n\/([a-z0-9]{32})/.exec(mail.body_text)![1]

/** somebody orders an open ticket, with whatever else the request says */
async function order(email: string, over: object = {}, as: Visitor = guest): Promise<string> {
  const r = await as.api('POST', '/api/orders', { run: w.slug, access: 'open', tickets: [{ id: w.ids.flex, qty: 1 }], addons: [], buyer: { ...buyer, email }, locale: 'en', ...over })
  expect(r.status, JSON.stringify(r.data)).toBe(200)
  return r.data.token
}
async function pay(token: string) {
  const r = await guest.api('POST', `/api/orders/${token}/pay`, { outcome: 'approve' })
  expect(r.status, JSON.stringify(r.data)).toBe(200)
  return r.data
}
/** ticks the box, orders and pays. Answers what stops the news again, if the buyer gets any */
const joins = async (email: string): Promise<string> => (await pay(await order(email, { news: (await words()).id }))).news
const look = async (link: string) => (await guest.api('GET', `/api/news/${link}`)).data
const press = (link: string, body: object) => guest.api('POST', `/api/news/${link}`, body)

/** practice mode is off, and the company has filled in what guests must see. Tickets cost nothing, because nobody can pay online yet */
async function live(): Promise<void> {
  w.app.config.practice = false
  await w.db.run(sql`update orgs set settings = coalesce(settings, '{}'::jsonb) || '{"postal_address": "9 Sample Road, Springfield", "support_email": "help@sample.example", "privacy_url": "https://sample.example/privacy"}'::jsonb`)
  await w.db.run(sql`update ticket_types set price = 0, weekend_price = null, peak_price = null`)
  await w.db.run(sql`update runs set fee_per_ticket = 0`)
}

describe('getting onto the news list', () => {
  it('takes a tick and a payment, and keeps exactly the words that were on the screen. Nobody needs to tick anything to buy', async () => {
    const said = await words(), plain = await pay(await order('plain@example.test'))
    expect(plain.status).toBe('paid')
    expect(plain).not.toHaveProperty('news')

    const token = await order('Ana@Example.test', { news: said.id })
    expect(await page()).toMatchObject({ on: 0, waiting: 0, stopped: 0, people: [] })   // ticked, and not paid
    expect((await pay(token)).news).toMatch(/^[a-z0-9]{32}$/)
    const now = await page()
    expect(now).toMatchObject({ on: 1, waiting: 0, stopped: 0, practice: true })
    expect(now.people).toEqual([{ id: expect.any(String), email: 'ana@example.test', state: 'on', since: '2027-03-10T09:00:00.000Z', how: 'while buying tickets for Test, Testville', locale: 'en', words: said.text, is_example: false }])
    // whatever read the tick on the order goes on working
    expect(await w.db.query(sql`select buyer_email, marketing from orders order by buyer_email`)).toEqual([{ buyer_email: 'ana@example.test', marketing: true }, { buyer_email: 'plain@example.test', marketing: false }])
    expect(await mails()).toEqual([])
  })

  it('keeps the language of the words, not that of the order', async () => {
    const said = await words('es')
    await pay(await order('ana@example.test', { news: said.id, locale: 'en' }))
    expect((await page()).people).toMatchObject([{ locale: 'es', words: said.text }])
  })

  it('is never a reason to refuse a sale: words that are not ours do not count, and the order goes through', async () => {
    const waiting = (await guest.api('GET', '/api/config')).data.waiting.en.id
    for (const news of ['gw_000000000000000000000000', waiting, 'x', 7, null]) expect((await pay(await order('ana@example.test', { news }))).status, String(news)).toBe('paid')
    expect(await page()).toMatchObject({ on: 0, waiting: 0, people: [] })
    expect(await w.db.query(sql`select id from news`)).toEqual([])
  })

  it('shows one line for an address, with the yes that came first', async () => {
    await joins('ana@example.test')
    w.setNow('2027-03-12T09:00:00Z')
    await joins('ana@example.test')
    expect(await page()).toMatchObject({ on: 1, people: [{ since: '2027-03-10T09:00:00.000Z' }] })
    expect((await page()).people).toHaveLength(1)
  })

  it('tells nobody about an address: an order in a stranger’s name does not say that the stranger is on the list', async () => {
    await joins('ana@example.test')
    expect(await pay(await order('ana@example.test', {}, w.visitor('10.0.0.8')))).not.toHaveProperty('news')
  })

  it('keeps practice and real people apart', async () => {
    const practised = await joins('practice@example.test')
    await live()
    expect(await page()).toMatchObject({ practice: false, on: 0, people: [], missing: [] })
    await joins('real@example.test')
    const real = linkIn((await mails())[0])   // (tickets cost nothing here, so the yes is a press)
    await press(real, { yes: true, words: (await words()).id })
    expect(await page()).toMatchObject({ on: 1, people: [{ email: 'real@example.test' }] })
    w.app.config.practice = true
    expect(await page()).toMatchObject({ on: 1, people: [{ email: 'practice@example.test' }] })
    // a stop holds for both, and a yes only where it is given: here with one address in both
    await w.db.run(sql`update news set email = 'both@example.test', email_key = (select email_key from news where email = 'real@example.test')`)
    await press(real, { yes: false })
    expect(await page()).toMatchObject({ on: 0, stopped: 1 })
    const { id } = await words()
    await press(practised, { yes: true, words: id })
    expect(await page()).toMatchObject({ on: 1, stopped: 0 })
    w.app.config.practice = false
    expect(await page()).toMatchObject({ on: 0, stopped: 1 })
    await press(real, { yes: true, words: id })
    expect(await page()).toMatchObject({ on: 1, stopped: 0 })
  })

  it('counts a yes where it was paid for, when practice mode ends between ordering and paying', async () => {
    const token = await order('ana@example.test', { news: (await words()).id })
    await live()
    await w.db.run(sql`update orders set total = 0`)
    await pay(token)
    expect(await page()).toMatchObject({ practice: false, on: 0, waiting: 1 })
    w.app.config.practice = true
    expect(await page()).toMatchObject({ on: 0, waiting: 0 })
  })

  it('takes a press on the page behind an email when the order costs nothing: anybody can order free tickets in a stranger’s name', async () => {
    await w.db.run(sql`update ticket_types set price = 0, weekend_price = null, peak_price = null`)
    await w.db.run(sql`update runs set fee_per_ticket = 0`)
    expect(await joins('stranger@example.test')).toBeUndefined()   // the page does not say "you are on the list"
    expect(await page()).toMatchObject({ on: 0, waiting: 1, people: [{ email: 'stranger@example.test', state: 'waiting' }] })
    await joins('stranger@example.test')
    const sent = await mails()
    expect(sent.map(m => m.to_email)).toEqual(['stranger@example.test'])   // asked once, however often somebody orders
    await press(linkIn(sent[0]), { yes: true, words: (await words()).id })
    expect(await page()).toMatchObject({ on: 1, waiting: 0 })
    // and whoever has stopped is not asked again because of one
    await press(linkIn(sent[0]), { yes: false })
    await joins('stranger@example.test')
    expect([await mails(), (await page()).on]).toEqual([[], 0])
  })

  it('writes to ten people a day at most because of one visitor who orders free tickets, and every order goes through', async () => {
    await live()
    for (let i = 0; i < 12; i++) await joins(`person${i}@example.test`)
    expect((await mails()).map(m => m.to_email).sort()).toEqual(Array.from({ length: 10 }, (_, i) => `person${i}@example.test`))
    expect(await w.db.one(sql`select count(*)::int as n from orders where status = 'paid'`)).toEqual({ n: 12 })
  })

  it('needs no such press when a gift voucher paid for the tickets: they did cost something', async () => {
    const { code } = (await w.api('POST', '/api/admin/ops/vouchers', { amount: 10000, currency: 'USD', recipient_name: 'Friend', recipient_email: 'friend@example.test', reason: 'a prize', locale: 'en' })).data
    const token = await order('ana@example.test', { news: (await words()).id })
    const paid = (await guest.api('POST', `/api/orders/${token}/pay`, { outcome: 'approve', vouchers: [code] })).data
    expect(paid, JSON.stringify(paid)).toMatchObject({ status: 'paid', news: expect.stringMatching(/^[a-z0-9]{32}$/) })
    expect(await w.db.query(sql`select provider from payments`)).toEqual([{ provider: 'voucher' }])
    expect([await mails(), (await page()).on]).toEqual([[], 1])
  })
})

describe('getting onto the news list in germany', () => {
  beforeEach(async () => { await w.db.run(sql`update venues set country = 'DE'`) })

  it('takes a press on the page behind an email. Opening that page, as mail programs do on their own, changes nothing', async () => {
    const said = await words('es'), token = await order('ana@example.test', { news: said.id, locale: 'es' }), company = w.app.config.orgName
    expect(await pay(token)).not.toHaveProperty('news')
    const sent = await mails()
    expect(sent.map(m => [m.to_email, m.subject])).toEqual([['ana@example.test', `Confirma: noticias de ${company}`]])
    for (const text of [sent[0].html, sent[0].body_text]) { expect(text).toContain(`${company}, 1 Example Street, Exampleville, hello@example.com`); expect(text).toContain(`http://test/n/${linkIn(sent[0])}`) }
    expect(await page()).toMatchObject({ on: 0, waiting: 1, stopped: 0, people: [{ email: 'ana@example.test', state: 'waiting', how: 'while buying tickets for Test, Testville' }] })

    const link = linkIn(sent[0]), view = { kind: 'news', company, show: null, locale: 'es' }
    for (let i = 0; i < 3; i++) expect(await look(link)).toEqual({ ...view, state: 'ask' })
    expect(await page()).toMatchObject({ on: 0, waiting: 1 })
    w.setNow('2027-03-10T09:05:00Z')
    expect((await press(link, { yes: true, words: said.id })).data).toEqual({ ...view, state: 'on' })
    expect((await page()).people).toMatchObject([{ state: 'on', since: '2027-03-10T09:05:00.000Z', how: 'with the button in our email, after buying tickets for Test, Testville', words: said.text, locale: 'es' }])
    expect((await guest.api('GET', `/api/orders/${token}`)).data.news).toBe(link)
  })

  it('keeps the words beside the button on that page, not those of the day of the question', async () => {
    const said = await words()
    await pay(await order('ana@example.test', { news: (await words('es')).id, locale: 'es' }))
    await press(linkIn((await mails())[0]), { yes: true, words: said.id })
    expect((await page()).people).toMatchObject([{ state: 'on', words: said.text, locale: 'en' }])
  })

  it('asks once, however often the same person orders, and not at all when the person is on the list', async () => {
    await joins('ana@example.test'); await joins('ana@example.test')
    expect(await mails()).toHaveLength(1)
    await press(linkIn((await mails())[0]), { yes: true, words: (await words()).id })
    await joins('ana@example.test')
    expect(await mails()).toHaveLength(1)
    expect(await page()).toMatchObject({ on: 1, waiting: 0 })
    // a question that never arrived is no question
    await joins('ben@example.test')
    await w.db.run(sql`update emails set status = 'failed' where to_email = 'ben@example.test'`)
    await joins('ben@example.test')
    expect(await mails()).toHaveLength(3)
  })

  it('asks with one email. Staff can try that one again while it has not gone and is not answered, and never get a copy', async () => {
    await joins('ana@example.test')
    const [mail] = await mails(), again = () => w.api('POST', `/api/admin/emails/${mail.id}/requeue`)
    const now = (status: string) => w.db.run(sql`update emails set status = ${status}, sent_at = ${status === 'sent' ? new Date() : null} where id = ${mail.id}`)
    await now('sent')
    expect((await again()).data.error).toMatchObject({ code: 'only_once', message: 'this email goes out only once: it says that we will not write again.' })
    await now('failed')
    expect((await again()).data).toMatchObject({ id: mail.id, status: 'outbox' })
    await now('failed'); await press(linkIn(mail), { yes: true, words: (await words()).id })
    expect((await again()).data.error).toMatchObject({ code: 'answered', message: 'nobody needs this email any more: the question in it was answered, or the news was stopped.' })
    expect(await mails()).toHaveLength(1)
  })

  it('asks nobody while the email could not say who writes, and sells all the same', async () => {
    await live()
    const said = await words()
    await w.db.run(sql`update orgs set settings = '{}'`)
    await pay(await order('ana@example.test', { news: said.id }))
    expect(await mails()).toEqual([])
  })

  it('writes to ten people a day at most because of one visitor who pays nothing, and every sale goes on', async () => {
    for (let i = 0; i < 12; i++) await joins(`person${i}@example.test`)
    expect(await mails()).toHaveLength(10)
    expect(await w.db.one(sql`select count(*)::int as n from orders where status = 'paid'`)).toEqual({ n: 12 })
    await pay(await order('somebody.else@example.test', { news: (await words()).id }, w.visitor('10.0.0.8')))
    expect(await mails()).toHaveLength(11)
  })

  it('asks somebody who has stopped again only because of an order that was really paid', async () => {
    await joins('ana@example.test')
    await press(linkIn((await mails())[0]), { yes: false })
    await w.db.run(sql`delete from emails`)
    await joins('ana@example.test')   // with the pretend card, which anybody could do in anybody's name
    expect(await mails()).toEqual([])
    expect(await page()).toMatchObject({ on: 0, waiting: 0, stopped: 1 })

    await live()
    // (nobody can pay online yet, so the price comes afterwards)
    const really = async (token: string) => {
      const { id } = (await w.db.one<{ id: string }>(sql`update orders set total = 3500, status = 'paid' where token = ${token} returning id`))!
      await w.db.tx(tx => newsPaid(tx, id, { baseUrl: 'https://tickets.example.test', practice: false, now: new Date('2027-03-10T10:00:00Z') }))
    }
    const news = (await words()).id, token = await order('ana@example.test', { news }), open = await order('ana@example.test', { news })
    await really(token)
    expect((await mails()).map(m => m.to_email)).toEqual(['ana@example.test'])
    // the next stop takes back the question, which has not gone yet, and holds for the order that was open then
    await press(linkIn((await mails())[0]), { yes: false })
    await really(open)
    expect(await mails()).toEqual([])
    // somebody who never said yes has agreed to nothing
    expect(await page()).toMatchObject({ on: 0, waiting: 0, stopped: 1, people: [{ email: 'ana@example.test', state: 'stopped', words: '' }] })
  })
})

describe('stopping the news', () => {
  it('takes one press and no sign-in, and holds at once for every yes of the address', async () => {
    const a = await joins('ana@example.test'), b = await joins('ana@example.test'), company = w.app.config.orgName
    expect(a).not.toBe(b)
    expect(await look(a)).toEqual({ kind: 'news', company, state: 'on', show: null, locale: 'en' })
    expect(await page()).toMatchObject({ on: 1 })   // looking changed nothing
    expect((await press(a, { yes: false })).data).toEqual({ kind: 'news', company, state: 'stopped', show: null, locale: 'en' })
    expect(await look(b)).toMatchObject({ state: 'stopped' })
    expect(await page()).toMatchObject({ on: 0, waiting: 0, stopped: 1, people: [{ email: 'ana@example.test', state: 'stopped' }] })
    expect(await w.db.query(sql`select id from news where stopped_at is null`)).toEqual([])
    // a second press is no second stop
    w.setNow('2027-03-11T09:00:00Z')
    expect((await press(b, { yes: false })).status).toBe(200)
    expect((await page()).people).toMatchObject([{ since: '2027-03-10T09:00:00.000Z' }])
  })

  it('also holds for a box that was ticked in an order nobody has paid for yet', async () => {
    const link = await joins('ana@example.test'), open = await order('ana@example.test', { news: (await words()).id })
    await press(link, { yes: false })
    expect(await pay(open)).not.toHaveProperty('news')
    expect(await page()).toMatchObject({ on: 0, stopped: 1 })
  })

  it('can be taken back on the same page, with the words that stand there then. The old link still stops what came after it', async () => {
    const link = await joins('ana@example.test')
    await press(link, { yes: false })
    w.setNow('2027-03-20T15:30:00Z')
    const said = await words('es')
    for (let i = 0; i < 2; i++) expect((await press(link, { yes: true, words: said.id })).data.state).toBe('on')
    expect(await page()).toMatchObject({ on: 1, stopped: 0, people: [{ state: 'on', since: '2027-03-20T15:30:00.000Z', how: 'after stopping, on the page behind the stop link', words: said.text, locale: 'es' }] })
    expect(await w.db.query(sql`select id from news where stopped_at is null`)).toHaveLength(1)
    expect((await press(link, { yes: false })).data.state).toBe('stopped')
    expect(await page()).toMatchObject({ on: 0, stopped: 1 })
  })

  it('is not taken back by words we never showed, and a link nobody made is no link', async () => {
    const link = await joins('ana@example.test')
    await press(link, { yes: false })
    for (const wrong of ['gw_000000000000000000000000', (await guest.api('GET', '/api/config')).data.waiting.en.id]) {
      const r = await press(link, { yes: true, words: wrong })
      expect([r.status, r.data.error.code]).toEqual([400, 'words_old'])
    }
    expect(await page()).toMatchObject({ on: 0, stopped: 1 })
    for (const r of [await guest.api('GET', `/api/news/${'x'.repeat(32)}`), await press('x'.repeat(32), { yes: false })]) expect([r.status, r.data.error.code]).toEqual([404, 'not_found'])
  })

  it('is done by staff for one person, or for a list from the newsletter program', async () => {
    for (const who of ['ana', 'ana', 'ben', 'cy']) await joins(`${who}@example.test`)
    const stop = (emails: string[]) => w.api('POST', `${NEWS}/stop`, { emails })
    const list = [' ANA@example.test ', 'ben@example.test', 'Ben@example.test', 'nobody@example.test', 'not an address', '']
    expect((await stop(list)).data).toEqual({ stopped: 2, unknown: 2, waiting: [] })
    expect(await page()).toMatchObject({ on: 1, stopped: 2 })
    expect((await stop(list)).data).toEqual({ stopped: 0, unknown: 4, waiting: [] })
    expect((await stop(Array(501).fill('ana@example.test'))).status).toBe(400)
    expect(await w.db.query(sql`select distinct stopped_by from news where stopped_at is not null`)).toEqual([{ stopped_by: 'staff' }])
    // the activity list says how many, once, and never who
    const log = await w.db.query<{ action: string; detail: unknown }>(sql`select action, detail from audit_log order by at`)
    expect(log.filter(a => a.action.startsWith('news.'))).toEqual([{ action: 'news.taken_off', detail: { people: 2 } }])
    expect(JSON.stringify(log)).not.toMatch(/(ana|ben|cy|nobody)@/i)
  })
})

describe('an address that was mistyped, and is put right by staff', () => {
  const WRONG = 'anna@exmaple.test', RIGHT = 'anna@example.test'
  /** somebody buys with the wrong address and ticks the news box. Answers the order and, where the tick is enough, what stops the news again */
  const buys = async () => { const token = await order(WRONG, { news: (await words()).id }), { news } = await pay(token); return { id: (await w.db.one<{ id: string }>(sql`select id from orders where token = ${token}`))!.id, news } }
  const correct = async (id: string, office = 'staff', email = RIGHT) => { const r = await w.api('POST', `/api/${office}/orders/${id}/resend`, { email }); expect(r.status, JSON.stringify(r.data)).toBe(200) }

  it('leaves the news list, and the right one is on it with the yes that was given', async () => {
    for (const office of ['staff', 'admin']) {
      const { id, news } = await buys(), { people: [before] } = await page()
      await correct(id, office)
      expect(await page(), office).toMatchObject({ on: 1, stopped: 0, people: [{ ...before, email: RIGHT }] })
      expect((await find(WRONG)).data.people, office).toEqual([])
      expect((await press(news, { yes: false })).data.state, office).toBe('stopped')   // the way off under the tickets is still the buyer's
      await w.db.run(sql`delete from news`)
    }
    expect(await mails()).toEqual([])
  })

  it('is asked nothing more in germany: the right one gets the question, and the button in the first email is worth nothing', async () => {
    await inGermany()
    const { id } = await buys(), [first] = await mails(), said = (await words()).id
    await w.db.run(sql`update emails set status = 'sent', sent_at = now() where id = ${first.id}`)   // it lies in a stranger's mailbox
    await correct(id)
    const [second, ...more] = (await mails()).filter(m => m.id !== first.id)
    expect([second.to_email, more]).toEqual([RIGHT, []])
    expect([(await guest.api('GET', `/api/news/${linkIn(first)}`)).status, (await press(linkIn(first), { yes: true, words: said })).status]).toEqual([404, 404])
    expect(await page()).toMatchObject({ on: 0, waiting: 1, people: [{ email: RIGHT }] })
    await press(linkIn(second), { yes: true, words: said })
    expect(await page()).toMatchObject({ on: 1, waiting: 0, people: [{ email: RIGHT }] })
    // whoever pressed yes in an email has that address, so another correction changes nothing about the news
    await correct(id, 'admin', 'somebody.else@example.test')
    expect((await page()).people).toMatchObject([{ email: RIGHT, state: 'on' }])
    expect(await mails()).toHaveLength(2)
  })

  it('does not bring the news back to somebody who has stopped it since the order', async () => {
    const { id } = await buys()
    await press(await joins(RIGHT), { yes: false })
    await correct(id)
    expect(await page()).toMatchObject({ on: 0, stopped: 1, people: [{ email: RIGHT, state: 'stopped' }] })
    // a stop from before the order is another matter: the tick came after it
    const later = await buys()
    await w.db.run(sql`update news set asked_at = '2027-03-11T09:00:00Z' where order_id = ${later.id}`)
    await correct(later.id)
    expect(await page()).toMatchObject({ on: 1, stopped: 0, people: [{ email: RIGHT, state: 'on' }] })
  })
})

describe('what staff see and download', () => {
  it('finds an address by a part of it, which goes in the body and not in the address of the page', async () => {
    for (const who of ['ana', 'anabel', 'ben']) await joins(`${who}@example.test`)
    const found = async (text: string) => (await find(text)).data.people.map((p: any) => p.email).sort()
    expect(await found(' ANA')).toEqual(['ana@example.test', 'anabel@example.test'])
    expect(await found('%%%')).toEqual([])
    expect((await find('ANA')).data).toMatchObject({ on: 3 })
    const short = await find('an')
    expect([short.status, short.data.error.fields]).toEqual([400, { find: 'type 3 letters at least' }])
    expect((await w.api('GET', `${NEWS}?find=ben`)).data.people).toHaveLength(3)
  })

  const file = async (name: string) => {
    const r = await w.api('GET', `${NEWS}/${name}`)
    return { name: /filename="([^"]+)"/.exec(r.headers.get('content-disposition')!)![1], text: new TextDecoder().decode(r.data as ArrayBuffer) }
  }
  it('are two files: who is on the list, with the proof, and who has stopped. Nobody is in both', async () => {
    const said = await words(), link = await joins('=1+1@example.test')
    await press(await joins('gone@example.test'), { yes: false })
    await pay(await order('no.tick@example.test'))
    const on = await file('people.csv'), stopped = await file('stopped.csv')
    expect([on.name, stopped.name]).toEqual(['practice-news-list_2027-03-10.csv', 'practice-who-has-stopped_2027-03-10.csv'])
    expect(on.text.split('\r\n')[0]).toBe('email,language,exhibition,city,country,where,said yes on,exact words,confirmed on,stop link')
    // a spreadsheet must not run an address as a formula
    expect(on.text).toMatch(/\r\n'=1\+1@example\.test,en,Test Show,Testville,US,"while buying tickets for Test, Testville",/)
    expect(on.text).toContain(`"${said.text}",2027-03-10 09:00 UTC,http://test/n/${link}\r\n`)
    expect(on.text).not.toMatch(/gone@|no\.tick@/)
    expect(stopped.text).toBe('email,stopped on,by\r\ngone@example.test,2027-03-10 09:00 UTC,guest\r\n')
    expect(await w.db.query(sql`select action, detail from audit_log where action like 'news.%' order by at`)).toEqual([{ action: 'news.downloaded', detail: { people: 1 } }, { action: 'news.stopped_downloaded', detail: { people: 1 } }])
    await live()
    expect([(await file('people.csv')).name, (await file('people.csv')).text.split('\r\n').length]).toEqual(['news-list_2027-03-10.csv', 2])
  })

  it('never holds the people of another company, and a stop here is no stop there', async () => {
    const link = await joins('ana@example.test')
    await w.db.run(sql`insert into orgs (id, slug, name) values ('org_other', 'other-company', 'Other Company')`)
    await w.db.run(sql`insert into guest_words (id, org_id, kind, locale, body) values ('gw_other', 'org_other', 'news', 'en', 'their words')`)
    await w.db.run(sql`insert into news (id, org_id, email, email_key, locale, place, words_id, token, confirmed_at, confirmed_by)
      select 'nws_' || n, 'org_other', who, coalesce((select email_key from news where email = who), 'k'), 'en', 'waiting', 'gw_other', 'their-link-' || n, now(), 'email' from (values (1, 'ana@example.test'), (2, 'theirs@example.test')) t(n, who)`)
    expect(await page()).toMatchObject({ on: 1, people: [{ email: 'ana@example.test', how: 'while buying tickets for Test, Testville' }] })
    expect((await find('theirs')).data.people).toEqual([])
    expect((await file('people.csv')).text).not.toMatch(/theirs@|their-link/)
    expect((await guest.api('GET', '/api/news/their-link-1')).status).toBe(404)
    expect((await w.api('POST', `${NEWS}/stop`, { emails: ['ana@example.test', 'theirs@example.test'] })).data).toEqual({ stopped: 1, unknown: 1, waiting: [] })
    expect(await w.db.query(sql`select email from news where org_id = 'org_other' and stopped_at is null`)).toHaveLength(2)
    expect((await press(link, { yes: true, words: 'gw_other' })).data.error.code).toBe('words_old')
  })

  it('counts yeses from before the words were kept, and neither shows nor downloads them', async () => {
    await pay(await order('old@example.test')); await joins('ana@example.test')
    await w.db.run(sql`update orders set marketing = true, created_at = now() - interval '2 days'`)
    // (a tick from today that did not lead to the list is no older one)
    await pay(await order('new@example.test'))
    await w.db.run(sql`update orders set marketing = true`)
    expect(await page()).toMatchObject({ old_ticks: 1, on: 1, people: [{ email: 'ana@example.test' }] })
    expect((await file('people.csv')).text).not.toContain('old@')
  })

  it('counts what orders at fever say about news, whole bookings once, and nothing where fever does not say', async () => {
    expect((await page()).fever).toBeNull()
    await w.db.run(sql`insert into fever_shows (id, org_id, ref, name, city) values ('fsh_1', ${w.orgId}, 'S1', 'Test Show', 'Testville')`)
    const sold = (n: number, news: boolean | null, over: { first?: string; lines?: number; example?: boolean } = {}) => w.db.run(sql`insert into fever_orders (id, org_id, show_id, via, ref, sold_at, currency, news, lines, first_id, is_example)
      values (${'fod_' + n}, ${w.orgId}, 'fsh_1', 'feed', ${'R' + n}, now(), 'USD', ${news}, ${over.lines ?? 1}, ${over.first ?? null}, ${over.example ?? true})`)
    await sold(1, true); await sold(2, false); await sold(3, true)
    await sold(4, null); await sold(5, true, { first: 'fod_1' }); await sold(6, true, { lines: 0 }); await sold(7, true, { example: false })
    expect((await page()).fever).toEqual({ yes: 2, of: 3 })
    await live()
    expect((await page()).fever).toEqual({ yes: 1, of: 1 })
  })
})

// ---- the screens ----
// The app itself, as a guest and staff open it, on a page that has just enough to be drawn on, read, typed into and pressed.
// What a screen asks for is answered by the app under test.

/** an element or a piece of text on that page */
class Piece {
  parentNode: Piece | null = null; childNodes: Piece[] = []; namespaceURI = 'http://www.w3.org/1999/xhtml'; style: { display?: string; overflow?: string; setProperty(): void } = { setProperty() {} }; checked = false; selected = false; scrollTop = 0
  private said = new Map<string, string>(); private typed?: string
  constructor(readonly nodeType: number, readonly nodeName: string, public nodeValue: string | null = null) {}
  get tagName() { return this.nodeName } get ownerDocument() { return document } get parentElement() { return this.parentNode }
  get firstChild(): Piece | null { return this.childNodes[0] ?? null } get lastChild(): Piece | null { return this.childNodes.at(-1) ?? null } get options() { return this.all('option') }
  get textContent(): string { return this.nodeValue ?? this.childNodes.map(c => c.textContent).join('') }
  set textContent(text: string) { this.childNodes = []; if (text) this.appendChild(new Piece(3, '#text', text)) }
  get value() { return this.typed ?? this.getAttribute('value') ?? '' } set value(text: string) { this.typed = text }
  insertBefore(c: Piece, next: Piece | null) { c.parentNode?.removeChild(c); const i = next ? this.childNodes.indexOf(next) : -1; this.childNodes.splice(i < 0 ? this.childNodes.length : i, 0, c); c.parentNode = this; return c }
  appendChild(c: Piece) { return this.insertBefore(c, null) }
  removeChild(c: Piece) { if (c.contains(focused())) focused().blur(); this.childNodes = this.childNodes.filter(x => x !== c); c.parentNode = null; return c }
  contains(o: Piece | null): boolean { return !!o && (o === this || this.contains(o.parentNode)) }
  setAttribute(name: string, value: unknown) { this.said.set(name, String(value)) } getAttribute(name: string) { return this.said.get(name) ?? null } removeAttribute(name: string) { this.said.delete(name) }
  toggleAttribute(name: string, on: boolean) { if (on) this.setAttribute(name, ''); else this.removeAttribute(name) } getBoundingClientRect() { return { top: 0, bottom: 0 } } classList = { add() {}, remove() {} }
  addEventListener() {} removeEventListener() {} scrollIntoView() {} select() {} getClientRects() { return [this] }
  focus() { Object.assign(document, { activeElement: this }) } blur() { Object.assign(document, { activeElement: document.body }) }
  /** the few selectors that are needed: "a, b", "outer inner", tag, .class, [name] and [name="value"] */
  matches(path: string): boolean {
    const is = (e: Piece, one: string) => e.nodeType === 1 && one.match(/[.[]?[^.[\]]+\]?/g)!.every(p => p[0] === '.' ? ` ${e.getAttribute('class') ?? ''} `.includes(` ${p.slice(1)} `) : p[0] === '[' ? (([name, value]) => (value ? e.getAttribute(name) === JSON.parse(value) : e.said.has(name)))(p.slice(1, -1).split('=')) : p === e.nodeName)
    return path.split(',').some(p => { const [last, ...outer] = p.trim().split(/[\s>]+/).reverse(); let at: Piece | null = is(this, last) ? this : null; for (const one of outer) { do at = at?.parentNode ?? null; while (at && !is(at, one)) } return !!at })
  }
  closest(path: string): Piece | null { return this.matches(path) ? this : this.parentNode?.closest(path) ?? null }
  all(path: string): Piece[] { return this.childNodes.flatMap(c => [...(c.matches(path) ? [c] : []), ...c.all(path)]) }
  querySelectorAll(path: string) { return this.all(path) } querySelector(path: string): Piece | null { return this.all(path)[0] ?? null }
  // (what a test that fails is printed with)
  getAttributeNames() { return [...this.said.keys()] } get children() { return this.childNodes.filter(c => c.nodeType === 1) }
}
const focused = () => document.activeElement as unknown as Piece
const dom = (e: Piece) => e as unknown as Element

let root: Root | null = null, body: Piece, react: typeof import('react-dom/test-utils')['Simulate']
/** what the page asked for, and how much of it has no answer yet: every page counts its own, or one that is left waiting holds up all after it · without a connection when `offline` */
let asked: { path: string; method: string; body?: any }[] = [], open = { n: 0 }, offline = false
/** what listens to the whole page */
let hears: Record<string, Set<(e: unknown) => void>> = {}
const happens = async (what: string, e: unknown = {}) => { await act(async () => { hears[what]?.forEach(f => f(e)) }); await settle() }
/** the page's own clocks: they stop when it is closed */
let timers: NodeJS.Timeout[] = []
const { setTimeout: timer } = globalThis
/** nothing leaves this computer: this answers for the service that sends emails, and nobody else is ever asked */
const service = async (to: string): Promise<Response> => { if (to !== 'https://api.resend.com/emails') throw new Error('unexpected request to ' + to); return new Response('{"id":"x"}') }
beforeEach(() => { vi.stubGlobal('fetch', service) })
let settling: Promise<void> = Promise.resolve()
/** until everything the page asks for is answered and drawn, or the page is closed */
const settle = (ms = 1): Promise<void> => (settling = (async () => { const page = open; for (let quiet = 0; quiet < 3 && page === open; quiet = page.n ? 0 : quiet + 1) await act(() => new Promise<void>(r => setTimeout(r, quiet ? 1 : ms))) })())
/** somebody opens an address in a browser that has never been here. state: what that browser kept beside the page, when it is one step back that leads here. keeps: what it kept from another day */
async function visit(path: string, who: Visitor = guest, state: unknown = null, keeps: Record<string, string> = {}): Promise<void> {
  await close()
  const el = (name: string) => new Piece(1, name), html = el('html'), kept = new Map(Object.entries(keeps)), location = new URL(path, 'http://test'), page = open
  body = html.appendChild(el('body')); asked = []; hears = {}; offline = false
  const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v) }, removeItem: (k: string) => { kept.delete(k) } }
  const document = {
    nodeType: 9, documentElement: html, body, activeElement: body, title: '', referrer: '', visibilityState: 'visible',
    addEventListener(what: string, f: (e: unknown) => void) { (hears[what] ??= new Set()).add(f) }, removeEventListener(what: string, f: (e: unknown) => void) { hears[what]?.delete(f) }, querySelector: (p: string) => body.querySelector(p), getElementById: (id: string) => body.querySelector(`[id="${id}"]`),
    createElement: el, createElementNS: (_: string, name: string) => el(name), createTextNode: (text: string) => new Piece(3, '#text', text),
  }
  const browser = {
    document, location, localStorage: storage, sessionStorage: storage, navigator: { languages: ['en'], userAgent: '' }, history: { state, pushState(s: unknown, _: string, to: string) { this.state = s; location.href = new URL(to, location).href }, replaceState(s: unknown, _: string, to: string) { this.state = s; location.href = new URL(to, location).href } },
    Element: Piece, HTMLElement: Piece, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {}, scrollTo() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), clearTimeout, setInterval, clearInterval, setTimeout: (f: () => void, ms?: number) => { const t = timer(f, ms); timers.push(t); return t }, requestAnimationFrame: (f: () => void) => setTimeout(f, 0),
    fetch: async (to: string, o: { method: string; body: string }) => {
      if (!to.startsWith('/')) return service(to)
      const body = o.body && JSON.parse(o.body)
      asked.push({ path: to, method: o.method, body }); page.n++
      try {
        if (offline) throw new Error('no connection')
        const r = await who.api(o.method, to, body)
        return new Response(JSON.stringify(r.data), { status: r.status, headers: { 'content-type': 'application/json' } })
      } finally { page.n-- }
    },
  }
  for (const [name, value] of Object.entries({ ...browser, window: browser, IS_REACT_ACT_ENVIRONMENT: true })) vi.stubGlobal(name, value)
  const { createRoot } = await import('react-dom/client'), { App } = await import('../web/App')
  if (path.startsWith('/staff')) await Promise.all([import('../web/staff/index'), import('../web/staff/sell/index'), import('../web/staff/orders/index'), import('../web/staff/day/index'), import('../web/staff/door/index')])
  react = (await import('react-dom/test-utils')).Simulate
  // (loaded before they are asked for, so that nobody has to wait for them)
  await Promise.all(path.startsWith('/admin') ? [import('../web/admin/index'), import('../web/admin/marketing/news'), import('../web/admin/people/emails'), import('../web/admin/orders/index'), import('../web/admin/ops/vouchers')] : [import('../web/store/index')])
  root = createRoot(dom(body.appendChild(el('div'))))
  await act(async () => { root!.render(h(App)) })
  await settle()
}
async function close(): Promise<void> {
  open = { n: 0 }; await settling   // (a test that failed half-way may have left a press behind)
  if (root) await act(async () => { root!.unmount() })
  root = null; timers.forEach(clearTimeout); timers = []
}
afterEach(async () => { await close(); vi.unstubAllGlobals() })

/** the part of the page that can be used: a question lies over everything else */
const top = (): Piece => body.all('.sheet').at(-1) ?? body
/** what a button or a link is called */
const called = (e: Piece): string => (e.getAttribute('aria-label') ?? e.textContent).toLowerCase()
async function click(name: string | RegExp, inside: Piece = top()): Promise<void> {
  const all = inside.all('button, a'), [e, ...more] = all.filter(e => (typeof name === 'string' ? called(e) === name : name.test(called(e))))
  if (!e || more.length || e.getAttribute('disabled') !== null) throw new Error(`there is not one "${name}" to press here, but: ${all.map(called).join(' | ')}`)
  e.focus()
  await act(async () => { if (e.getAttribute('type') === 'submit') react.submit(dom(e.closest('form') ?? body.querySelector(`[id="${e.getAttribute('form')}"]`)!)); else react.click(dom(e), { button: 0 }) })
  await settle()
}
/** the field that belongs to this label */
const field = (label: string): Piece => top().all('label').find(l => l.textContent.toLowerCase().startsWith(label.toLowerCase()))!.querySelector('input, textarea, select')!
async function type(label: string, text: string, ms?: number): Promise<void> {
  const e = field(label)
  e.focus(); e.value = text
  await act(async () => { react.change(dom(e)) })
  await settle(ms)
}
async function tick(label: string): Promise<void> {
  const e = field(label)
  e.checked = !e.checked
  await act(async () => { react.change(dom(e)) })
}
const INLINE = ['span', 'b', 'a', 'small', '#text'], KEPT = '.keep, .num, .mono, .admin-ops-words, .bo-mail-text'
/** the words of a part of the page as somebody reads them, line by line: in small letters, except where they keep the ones they were written with */
const see = (e: Piece | string): string => {
  const read = (p: Piece): string => {
    const all = p.nodeValue === null ? p.childNodes.map(read).join('') : p.closest(KEPT) ? p.nodeValue : p.nodeValue.toLowerCase()
    return INLINE.includes(p.nodeName) && p.style.display !== 'block' && !p.matches('.btn') ? all : `\n${all}\n`
  }
  return read(typeof e === 'string' ? body.querySelector(e)! : e).replace(/ *\n[ \n]*/g, '\n').trim()
}
/** the red buttons in view */
const red = () => body.all('.btn.primary').map(called)
const posts = () => asked.filter(a => a.method === 'POST').map(a => [a.path, a.body])

/** the site can send emails */
const mailing = () => { w.app.config.email = { ...w.app.config.email, provider: 'resend', resendKey: 'not-a-real-key' } }
const inGermany = () => w.db.run(sql`update venues set country = 'DE'`)
/** the show is no secret any more, and not on sale yet */
const coming = (run = w.runId) => w.db.run(sql`update runs set status = 'draft', announced = true, starts_on = '2027-05-01', ends_on = '2027-08-31' where id = ${run}`)
const opens = (run = w.runId) => w.db.run(sql`update runs set status = 'on_sale' where id = ${run}`)

describe('the news box in the store', () => {
  /** chooses a ticket and fills in who buys it, up to the button that leads to the payment */
  async function fillIn(email: string): Promise<void> {
    await visit(`/e/${w.slug}/book`)
    await click(/^any day/); await click('continue')
    await click('more: flex ticket'); await click('continue')
    await type('your name', 'Example Guest'); await type('email', email, 650)   // (the form takes no press in its first moments)
  }

  it('is empty, says exactly the words that are kept, and nobody needs it to buy', async () => {
    const [label, small, link, href] = (await words()).text.split('\n')
    await fillIn('ana@example.test')
    const box = body.querySelector('.store-news')!, a = box.querySelector('a')!
    expect(see(box)).toBe(`${label}\n${small} ${link}`)
    expect([field(label).checked, a.getAttribute('href'), a.getAttribute('target'), red()]).toEqual([false, href, '_blank', ['go to payment']])
    await click('go to payment')
    expect(posts().at(-1)).toEqual(['/api/orders', expect.not.objectContaining({ news: expect.anything() })])
    await click(/^pay \$/)
    expect(see('main')).toContain('your ticket')
    // (the word on its own: "a newsletter" is one of the answers to how they heard about us)
    expect([body.querySelector('.store-on-news'), /\bnews\b/.test(see('main'))]).toEqual([null, false])
    expect(await page()).toMatchObject({ on: 0, people: [] })
  })

  it('puts the buyer on the list when it is ticked. The way off stands under the tickets, and the page behind it waits for a press', async () => {
    const said = await words(), [label, small, link] = said.text.split('\n')
    await fillIn('ana@example.test'); await tick(label)
    await click('go to payment')
    expect(posts().at(-1)).toMatchObject(['/api/orders', { news: said.id }])
    await click(/^pay \$/)
    expect(see('.store-on-news')).toBe('you are on the news list of Imagine.\nstop')

    asked = []
    await click('stop')
    expect([see('main'), red(), posts(), (await page()).on]).toEqual(['you are on the news list of Imagine.\nstop', ['stop'], [], 1])
    await click('stop')
    const stopped = 'done. no more news from Imagine. emails about your tickets still arrive.'
    expect([see('main'), red(), (await page()).stopped]).toEqual([`${stopped}\nput me back`, [], 1])
    expect(see(focused())).toBe(stopped)   // somebody who cannot see the page hears what has happened
    // the way back shows the words again, and takes a press of its own
    asked = []
    await click('put me back')
    expect([see('main'), red(), posts(), (await page()).on]).toEqual([`one more step.\n${label}\n${small} ${link}\nyes, send me news`, ['yes, send me news'], [], 0])
    await click('yes, send me news')
    expect([see('main'), red(), posts().map(([, sent]) => sent), (await page()).on]).toEqual(['done. you are on the list of Imagine.\nstop', [], [{ yes: true, words: said.id }], 1])
  })

  it('is not there while guests could not be told who we are, and the rest of the form is', async () => {
    w.app.config.practice = false
    await fillIn('ana@example.test')
    expect([body.querySelector('.store-news'), red()]).toEqual([null, ['go to payment']])
    await live()
    await fillIn('ana@example.test')
    expect(see('.store-news')).toContain('Imagine, 9 Sample Road, Springfield, help@sample.example.')
  })
})

describe('the page behind the link in an email', () => {
  it('speaks the language of that email, and only a press is the yes', async () => {
    await inGermany()
    const said = await words('es'), [label, small, more] = said.text.split('\n')
    await pay(await order('ana@example.test', { news: said.id, locale: 'es' }))
    const link = linkIn((await mails())[0])
    await visit(`/n/${link}`)   // in a browser that asks for english
    expect([see('main'), red(), posts(), (await page()).on]).toEqual([`un paso más.\n${label}\n${small} ${more}\nsí, quiero recibir noticias`, ['sí, quiero recibir noticias'], [], 0])
    expect(document.documentElement.lang).toBe('es')
    await click('sí, quiero recibir noticias')
    expect([see('main'), red(), (await page()).on]).toEqual(['listo. estás en la lista de Imagine.\ndejar de recibirlas', [], 1])
    // whoever opens the same email again later sees that it worked, and may want to stop
    await visit(`/n/${link}`)
    expect([see('main'), red(), posts()]).toEqual(['estás en la lista de noticias de Imagine.\ndejar de recibirlas', ['dejar de recibirlas'], []])
  })

  it('leaves the language to a guest who has chosen one in this browser: the email decides only for somebody who has not', async () => {
    const said = await words('es'), spanish = (await pay(await order('ana@example.test', { news: said.id, locale: 'es' }))).news, english = await joins('ben@example.test')
    for (const [link, chosen, shown] of [[spanish, 'en', 'en'], [english, 'es', 'es'], [spanish, null, 'es'], [english, null, 'en']] as const) {
      await visit(`/n/${link}`, guest, null, chosen ? { is_locale: chosen } : {})
      expect([document.documentElement.lang, red()], `${link === spanish ? 'es' : 'en'} ${chosen}`).toEqual([shown, [shown === 'es' ? 'dejar de recibirlas' : 'stop']])
      expect(localStorage.getItem('is_locale')).toBe(chosen)   // what an email speaks is not kept as if the guest had chosen it: the next one, in the other language, would no longer decide
    }
  })

  it('says what went wrong, and the next press counts', async () => {
    await visit(`/n/${await joins('ana@example.test')}`)
    offline = true
    await click('stop')
    expect([see('main'), (await page()).on]).toEqual(['you are on the news list of Imagine.\nstop\nwe cannot reach the internet. check your connection and try again.', 1])
    offline = false
    await click('stop')
    expect([see('main'), (await page()).on]).toEqual([expect.stringMatching(/^done\. no more news/), 0])
  })

  it('asks for nothing when nobody made the link, or when its words may not be shown any more', async () => {
    const old = 'this link does not work any more.\nsee all exhibitions'
    await visit(`/n/${'x'.repeat(32)}`)
    expect([see('main'), red()]).toEqual([old, []])
    await live(); await inGermany(); await joins('ana@example.test')
    const link = linkIn((await mails())[0])
    await visit(`/n/${link}`)
    expect(red()).toEqual(['yes, send me news'])
    await w.db.run(sql`update orgs set settings = '{}'`)   // the company's address is gone while the page is open
    await click('yes, send me news')
    expect([see('main'), (await page()).on]).toEqual([old, 0])
    await visit(`/n/${link}`)
    expect(see('main')).toBe(old)
  })

  it('asks about a waiting list with the name of the show and its city, and promises to delete nothing: the address of somebody who stops the news as well is kept with the stop', async () => {
    await coming()
    const { waiting } = (await guest.api('GET', '/api/config')).data
    await guest.api('POST', '/api/waiting', { run: w.slug, email: 'ana@example.test', locale: 'es', words: waiting.es.id })
    const waits = () => w.db.one<{ token: string; email: string }>(sql`select token, email from waiting`)
    await visit(`/n/${(await waits())!.token}`)
    expect([see('main'), red(), posts(), (await waits())!.email]).toEqual(['¿ya no quieres que te avisemos sobre test show (testville)?\nsí, dejar de recibir avisos', ['sí, dejar de recibir avisos'], [], 'ana@example.test'])
    await click('sí, dejar de recibir avisos')
    expect([see('main'), red(), (await waits())!.email]).toEqual(['listo. no te escribiremos más sobre esto ni te enviaremos noticias de Imagine.', [], ''])
  })

  it('still offers to stop the news behind the email of a waiting list, and says only what is true of somebody who was on both', async () => {
    await joins('ana@example.test'); await coming()
    const { waiting } = (await guest.api('GET', '/api/config')).data
    await guest.api('POST', '/api/waiting', { run: w.slug, email: 'ana@example.test', locale: 'en', words: waiting.en.id })
    const { token } = (await w.db.one<{ token: string }>(sql`select token from waiting`))!
    await opens(); mailing()
    expect((await w.api('POST', `/api/admin/marketing/waiting/${w.runId}/tell`, { page: 'own' })).data).toMatchObject({ told: 1 })
    await visit(`/n/${token}`)
    expect([see('main'), red(), posts(), (await page()).on]).toEqual(['you are on the news list of Imagine.\nstop', ['stop'], [], 1])
    await click('stop')
    // (the address stays among those who have stopped, so nothing here may say that it was deleted)
    expect([see('main'), red(), (await page()).stopped]).toEqual(['done. no more emails about this, and no news from Imagine.', [], 1])
  })
})

describe('a show that is coming, in the store', () => {
  it('takes an address in place of a price, and says what for. The news box stands there on its own, empty', async () => {
    const { waiting, news } = (await guest.api('GET', '/api/config')).data, [promise, small] = waiting.en.text.split('\n'), [label, more, link] = news.en.text.split('\n')
    const form = (problem = '') => `${promise}\nyour email\n${problem}tell me\n${small}\n${label}\n${more} ${link}`
    await coming()
    await visit(`/e/${w.slug}`)
    expect([see('.store-soon'), field(label).checked, red()]).toEqual([form(), false, ['tell me']])
    expect(see('main')).toContain('coming soon')
    expect(see('main')).not.toMatch(/\$\d|get tickets/)
    await click('tell me')
    expect([see('.store-soon'), focused() === field('your email'), posts()]).toEqual([form('please enter an email address like name@example.com\n'), true, []])
    await type('your email', ' ana@example.test ')
    expect(see('.store-soon')).toBe(form())
    await click('tell me')
    expect(posts()).toEqual([['/api/waiting', { run: w.slug, email: 'ana@example.test', locale: 'en', words: waiting.en.id }]])
    expect([see('.store-soon-done'), body.querySelector('.store-soon'), red()]).toEqual(['done. ana@example.test is on the list.\nthis practice version sends no emails. what a guest would get is kept in the back office.', null, []])
    expect(focused()).toBe(body.querySelector('.store-soon-done'))
  })

  it('sends the news box along when it is ticked, and says that an email comes', async () => {
    const { waiting, news } = (await guest.api('GET', '/api/config')).data
    mailing(); await coming()
    await visit(`/e/${w.slug}?lang=es`)
    await type('tu correo', 'ana@example.test'); await tick(news.es.text.split('\n')[0])
    await click('avísame')
    expect(posts()).toEqual([['/api/waiting', { run: w.slug, email: 'ana@example.test', locale: 'es', words: waiting.es.id, news: news.es.id }]])
    expect(see('.store-soon-done')).toBe('listo. escribiremos una sola vez a ana@example.test cuando salgan a la venta las entradas.\nrevisa tu correo: te enviamos un botón para decir sí a las noticias.')
  })

  it('says so when the page is older than the show, and asks for nothing when it may not', async () => {
    await coming()
    await visit(`/e/${w.slug}`)
    await type('your email', 'ana@example.test')
    await opens()
    await click('tell me')
    expect(see('.store-soon')).toContain('tell me\nthis page is no longer up to date. load it again and try once more.\n')
    await coming(); w.app.config.practice = false
    await click('tell me')
    expect([see('main'), body.querySelector('.store-soon'), red()]).toEqual([expect.stringContaining('\ntickets are not on sale yet. please look again later.\n'), null, []])
  })

  it('offers no news on a site that could not send the email with the button', async () => {
    await coming(); await live()
    await visit(`/e/${w.slug}`)
    expect([body.querySelector('.store-news'), red()]).toEqual([null, ['tell me']])
    mailing()
    await visit(`/e/${w.slug}`)
    expect([see('.store-news'), red()]).toEqual([expect.stringContaining('email me news and offers from Imagine.'), ['tell me']])
  })
})

/** the page of the back office, below the strip that says "practice mode" */
const office = () => see('.admin-page')
/** the row of one person, or the card of one show */
const part = (words: string): Piece => body.all('.bo-rows > div, .admin-ops-card').find(e => see(e).startsWith(words))!
/** 10 March 2027, 09:00 UTC, on the clock of whoever runs the tests */
const T0 = new Date('2027-03-10T09:00:00Z')
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(T0).toLowerCase(), TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(T0)

describe('the page of the news list', () => {
  /** one person in each state */
  async function three(): Promise<void> {
    await joins('Ana@example.test'); await press(await joins('ben@example.test'), { yes: false })
    await inGermany(); await joins('cy@example.test')
    await w.db.run(sql`update news set asked_at = ${T0}`)
  }

  it('shows who is on it, who was asked and who has stopped, each with the words that were on the screen', async () => {
    await three()
    const [label, small, link, href] = (await words()).text.split('\n'), exact = `“${label}\n${small}”\nwith a link, “${link}”, to ${href}`, bought = 'while buying tickets for test, testville'
    await visit('/admin/news', w)
    expect(office()).toContain('1 on the list · 1 waiting for their yes · 1 stopped\nwho has stopped\ndownload the list\n')
    expect(red()).toEqual(['download the list'])
    expect(see('.bo-rows').split('\n')).toHaveLength(11)
    expect(see(part('ana'))).toBe(`ana@example.test\non the list since ${DAY} · ${bought}\nwhat they agreed to\ntake off the list`)
    expect(see(part('ben'))).toBe(`ben@example.test\nstopped on ${DAY} · they had said yes ${bought}\nwhat they agreed to`)
    expect(see(part('cy'))).toBe(`cy@example.test\nwaiting for their yes since ${DAY} · ${bought}\nwhat we asked them\ntake off the list`)

    await click('what they agreed to', part('ana'))
    expect(see('.sheet')).toBe(`ana@example.test\non ${DAY} at ${TIME}, ${bought}, in english:\n${exact}`)
    await click('close'); await click('what they agreed to', part('ben'))
    expect(see('.sheet')).toBe(`ben@example.test\nstopped on ${DAY} at ${TIME}. what they had agreed to, ${bought}, in english:\n${exact}`)
    await click('close'); await click('what we asked them')
    expect(see('.sheet')).toBe(`cy@example.test\nasked on ${DAY} at ${TIME}, ${bought}, in english. they have not pressed the button in our email yet.\n${exact}`)
  })

  it('takes somebody off after a question, and an address never stands in the address of anything', async () => {
    await three(); await coming()
    const { waiting } = (await guest.api('GET', '/api/config')).data
    await guest.api('POST', '/api/waiting', { run: w.slug, email: 'ana@example.test', locale: 'en', words: waiting.en.id })
    await visit('/admin/news', w)
    await click('take off the list', part('ana'))
    expect(see('.sheet')).toBe('take ana@example.test off the list?\nthey get no more news from us. emails about their tickets still arrive. only they can put themselves back.\ncancel\ntake them off')
    expect([red(), posts()]).toEqual([['take them off'], []])
    await click('take them off')
    expect([body.querySelector('.sheet'), see('.toasts')]).toEqual([null, 'done. no more news to that address. it also left the waiting list for test, testville.'])
    expect(office()).toContain('0 on the list · 1 waiting for their yes · 2 stopped\n')
    expect(red()).toEqual([])   // nobody is left to download

    await type('find an address', 'an', 350)
    expect(office()).toContain('type 3 letters at least.\n')
    expect(see('.bo-rows')).toMatch(/ben@.*cy@|cy@.*ben@/s)   // nothing was looked for yet
    const before = asked.length
    await type('find an address', ' BEN@ex', 350)
    expect(asked.slice(before)).toEqual([{ path: '/api/admin/marketing/news/find', method: 'POST', body: { find: 'BEN@ex' } }])
    expect(see('.bo-rows')).toMatch(/^ben@example\.test\n/)
    await type('find an address', 'nobody', 350)
    expect(office()).toContain('nobody here has that in their address.')
    expect(JSON.stringify([asked.map(a => a.path), location.href])).not.toMatch(/@|%40|ben|ana\b/i)
  })

  it('shows ten people first, then all the server sends, and says how to find the rest', async () => {
    const said = await words()
    await w.db.run(sql`insert into news (id, org_id, email, email_key, locale, place, words_id, token, confirmed_at, confirmed_by) select 'nws_' || n, ${w.orgId}, 'p' || n || '@example.test', 'k' || n, 'en', 'online', ${said.id}, 't' || n, now(), 'order' from generate_series(1, 60) n`)
    await visit('/admin/news', w)
    const people = () => body.all('.bo-rows > div').filter(e => see(e).includes('@')).length
    expect([people(), office().includes('everybody else')]).toEqual([10, false])
    await click('show 40 more')
    expect([people(), office().includes('the newest 50. everybody else is found by their address.')]).toEqual([50, true])
  })

  it('asks before the download, and says what the list may be used for', async () => {
    await joins('ana@example.test')
    await visit('/admin/news', w)
    await click('download the list')
    expect(see('.sheet')).toBe("download 1 address?\nuse them only for news from Imagine. put each person's own stop link in the email.\nbefore every newsletter, download “who has stopped” and take those people out. do not load the list into an ad network.\nthis download is written in the activity list.\ncancel\ndownload")
    expect([red(), top().querySelector('.primary')!.getAttribute('href')]).toEqual([['download'], '/api/admin/marketing/news/people.csv'])
  })

  it('takes a list off as another program writes it, five hundred at a time, and what is done is not sent again', async () => {
    await joins('ana@example.test'); await joins('ben@example.test')
    let stops = 0
    await visit('/admin/news', { ...w, api: (method, path, sent, headers) => { if (path.endsWith('/stop') && ++stops === 2) throw new Error('no connection'); return w.api(method, path, sent, headers) } })
    const box = () => part('their addresses')
    expect(box().querySelector('button')!.getAttribute('disabled')).not.toBeNull()
    await type('their addresses', 'Ana <ANA@example.test>; "x" nobody@example.test,\n\nana@example.test')
    expect(see(box())).toContain('2 addresses. they get no more news from us, and only they can put themselves back.\n')
    await click('take them off', box())
    expect(posts()).toEqual([['/api/admin/marketing/news/stop', { emails: ['ana@example.test', 'nobody@example.test'] }]])
    expect(see(box())).toContain('1 taken off. 1 was not on the list.\n')
    expect(office()).toContain('1 on the list · 0 waiting for their yes · 1 stopped\n')

    stops = 0
    await type('their addresses', [...Array.from({ length: 500 }, (_, i) => `p${i}@example.test`), 'ben@example.test'].join('\n'))
    await click('take them off', box())
    expect([posts().slice(1).map(([, sent]) => sent.emails.length), field('their addresses').value]).toEqual([[500, 1], 'ben@example.test'])
    expect(see(box())).toContain('no connection: check the internet and try again')
    await click('take them off', box())
    expect([posts().at(-1), field('their addresses').value, (await page()).on]).toEqual([['/api/admin/marketing/news/stop', { emails: ['ben@example.test'] }], '', 0])
  })

  it('says what is missing before guests are asked, and that nobody is there yet', async () => {
    await visit('/admin/news', w)
    expect(office()).toContain('practice mode: until you put in your own, guests see an example postal address, support email and privacy page.\nopen settings\nnobody has said yes yet. the box is shown to guests when they buy on your website.\npeople who stopped')
    expect(red()).toEqual([])
    await w.db.run(sql`update orgs set settings = '{"postal_address": "9 Sample Road", "privacy_url": "https://sample.example/privacy"}'::jsonb`)
    await visit('/admin/news', w)
    expect(office()).toContain('practice mode: until you put in your own, guests see an example support email.\nopen settings\n')
    await w.db.run(sql`update orgs set settings = '{}'`)
    w.app.config.practice = false
    await visit('/admin/news', w)
    expect(office()).toContain('guests do not see the news box yet. it needs your postal address, a support email and the address of your privacy page.\nopen settings\nnobody has said yes yet.\npeople who stopped')
    await live()
    await visit('/admin/news', w)
    expect(office()).not.toMatch(/it needs|practice mode/)
  })

  it('says what older orders and fever’s form are worth', async () => {
    await pay(await order('old@example.test')); await pay(await order('older@example.test'))
    await w.db.run(sql`update orders set marketing = true, created_at = now() - interval '2 days'`)
    await w.db.run(sql`insert into fever_shows (id, org_id, ref, name, city) values ('fsh_1', ${w.orgId}, 'S1', 'Test Show', 'Testville')`)
    await w.db.run(sql`insert into fever_orders (id, org_id, show_id, via, ref, sold_at, currency, news, lines, is_example) select 'fod_' || n, ${w.orgId}, 'fsh_1', 'feed', 'R' || n, now(), 'USD', n < 3, 1, true from generate_series(1, 5) n`)
    await visit('/admin/news', w)
    expect(office()).toContain("2 older orders also said yes, before the exact words were kept. that is no proof, so they are not on this list.\nat fever, 2 of 5 orders said yes to news. that yes was given on fever's form. ask fever what you may do with it.\n")
  })
})

describe('the page of the waiting lists', () => {
  let crowd = 0
  /** so many people wait for a show. Answers the row of the first */
  async function wait(n: number, o: { run?: string; examples?: boolean } = {}): Promise<string> {
    const { id } = (await w.db.one<{ id: string }>(sql`select id from guest_words where kind = 'waiting' and locale = 'en' limit 1`))!, run = o.run ?? w.runId, mark = `${run}-${++crowd}-`
    await w.db.run(sql`insert into waiting (id, org_id, run_id, email, email_key, locale, words_id, token, practice, is_example)
      select ${mark} || n, ${w.orgId}, ${run}, 'p' || n || '@example.test', ${mark} || n, 'en', ${id}, ${mark} || n, ${w.app.config.practice}, ${!!o.examples} from generate_series(1, ${n}::int) n`)
    return `${mark}1`
  }
  const second = () => seedOne(w.db, w.orgId, { ...FIXTURE, slug: 'second-show', name: 'Second Show', short: 'Second', venue: { ...FIXTURE.venue, name: 'Second Hall', city: 'Othertown' } }, 1, T0)
  const lists = () => visit('/admin/news/waiting', w)
  const button = (words: string, name: string) => part(words).all('button').find(b => called(b) === name)!
  beforeEach(async () => { await guest.api('GET', '/api/config') })   // (a text is kept before it is shown for the first time)

  it('is one card for each show, with one red button for all of them', async () => {
    for (const at of ['/admin/news/waiting', '/admin/news?tab=waiting']) {
      await visit(at, w)
      expect(office()).toContain('no waiting lists. to start one, open an exhibition that is not on sale yet and switch on “show it as coming soon”.')
    }
    const other = await second()
    await coming(); await coming(other); await wait(2)
    await lists()
    expect(see(part('test'))).toBe('test · testville\n2 people want to know when tickets go on sale.\nwe write to them when you say so, once tickets are on sale.\ntickets are on sale at fever')
    expect(see(part('second'))).toBe('second · othertown\nnobody is waiting to be told.')
    expect(red()).toEqual([])
    await opens(); await opens(other); await wait(1, { run: other })
    await lists()
    expect(see(part('test'))).toBe('test · testville\ntickets are on sale. 2 people are waiting to be told.\ntell them now')
    expect(see(part('second'))).toBe('second · othertown\ntickets are on sale. 1 person is waiting to be told.\ntell them now')
    expect(red()).toEqual(['tell them now'])
  })

  it('asks before it tells anybody, and counts what has gone', async () => {
    mailing(); w.app.config.email.bulkADay = 2
    await opens(); await wait(5); await wait(1, { examples: true })
    await lists()
    await click('tell them now')
    expect(see('.sheet')).toBe('tell 6 people that tickets are on sale?\ntest · testville\nthe button in the email opens\nour own page\nthe fever page\neach person gets one email, then we forget the address. this cannot be taken back.\nabout 2 go out a day, so it takes 3 days.\nnot yet\nsend the emails')
    expect([red(), posts()]).toEqual([['send the emails'], []])
    await click('not yet')
    expect([body.querySelector('.sheet'), posts()]).toEqual([null, []])
    // while they are being sent there is no way back, and nothing looks as if there were
    let answer = () => {}
    await visit('/admin/news/waiting', { ...w, api: async (method, path, sent) => { if (path.endsWith('/tell')) await new Promise<void>(r => { answer = r }); return w.api(method, path, sent) } })
    await click('tell them now')
    const sending = click('send the emails')
    await vi.waitFor(() => expect(see('.sheet')).toContain('the first ones are going out. this can take 20 seconds.'))
    expect(top().all('.bo-dialog-foot button').map(b => b.getAttribute('disabled') !== null)).toEqual([true, true])
    react.click(dom(top().querySelector('header button')!))
    await new Promise(r => setTimeout(r, 50))
    expect(body.querySelector('.sheet')).not.toBeNull()
    answer(); await sending
    expect(posts()).toEqual([[`/api/admin/marketing/waiting/${w.runId}/tell`, { page: 'own' }]])
    expect([body.querySelector('.sheet'), see(part('test'))]).toEqual([null, 'test · testville\ntickets are on sale. the emails are on their way.\n2 of 5 sent. the others go out by themselves, about 2 a day.\n1 invented person: nothing was sent to them.'])
    // one that is refused is said here, with the way to it
    await w.db.run(sql`update emails set status = 'failed', send_after = null, error = 'the sending service answered 422' where id = (select id from emails where status = 'outbox' limit 1)`)
    await w.db.run(sql`update emails set status = 'sent', to_email = '' where id = (select id from emails where status = 'outbox' limit 1)`)
    await lists()
    expect(office()).toContain('1 email to a waiting list was refused and has not gone out.\nlook at it\n')
    expect(see(part('test'))).toBe('test · testville\ntickets are on sale. the email is on its way.\n3 of 4 sent. the last one goes out by itself.')
  })

  it('needs the address of the page when tickets are on sale at fever', async () => {
    await coming(); await wait(1)
    await lists()
    await click('tickets are on sale at fever')
    expect(see('.sheet')).toBe('tell 1 person that tickets are on sale?\ntest · testville\nthe address of the fever page\nthe button in the email opens it.\neach person gets one email, then we forget the address. this cannot be taken back.\npractice mode: the emails are written and stay in the list of emails. nobody receives them.\nnot yet\nsend the emails')
    await click('send the emails')
    expect([see('.sheet').includes('the address of the fever page\nneeded\n'), posts()]).toEqual([true, []])
    await type('the address of the fever page', 'fever'); await click('send the emails')
    expect(see('.sheet')).toContain('that is not a web address. it starts with https://\n')
    await type('the address of the fever page', 'https://feverup.example/m/1'); await click('send the emails')
    expect(posts().at(-1)).toEqual([`/api/admin/marketing/waiting/${w.runId}/tell`, { page: 'fever', fever_url: 'https://feverup.example/m/1' }])
    expect(see(part('test'))).toBe('test · testville\nnobody is waiting to be told.\n1 email written. it stays in the list of emails, and nobody receives it.\nlook at the emails')
  })

  it('switches its buttons off while nobody can be told, and says why', async () => {
    const other = await second(), why = async () => { await lists(); return [part('test'), part('second')].map(card => [see(card).split('\n').at(-2), card.querySelector('button')!.getAttribute('disabled') !== null]) }
    await opens(); await wait(28); await coming(other); await wait(1, { run: other })
    mailing(); w.app.config.email.bulkADay = 2
    expect(await why()).toEqual([['tickets are on sale. 28 people are waiting to be told.', false], ['we write to them when you say so, once tickets are on sale.', false]])
    const plan = 'ask the person who runs this site for a bigger plan of the email service first.', told = await wait(1)
    // an email that is on its way already goes before these
    await w.db.run(sql`update waiting set told_at = now(), email = '' where id = ${told}`)
    await queueEmails(w.db, w.orgId, [{ to: 'p1@example.test', subject: 'on sale', html: '', text: '', kind: 'on_sale', order_id: told }])
    expect((await why())[0]).toEqual([`that takes 15 days. ${plan}`, true])
    expect(see(part('test'))).toContain('\n0 of 1 sent. it goes out by itself.\n')
    w.app.config.email.bulkADay = 0   // then nothing goes out by itself
    await lists()
    expect(see(part('test'))).toContain('\n0 of 1 sent.\n')
    w.app.config.email.bulkADay = 2
    await w.db.run(sql`delete from emails`); await w.db.run(sql`delete from waiting where run_id = ${w.runId}`); await wait(29)
    expect(await why()).toEqual([[`that takes 15 days. ${plan}`, true], ['we write to them when you say so, once tickets are on sale.', false]])
    expect(red()).toEqual([])
    w.app.config.email.bulkADay = 0
    expect(await why()).toEqual(Array(2).fill(['this site is set to send no emails to waiting lists. ask the person who runs it first.', true]))
    // the real site
    w.app.config.practice = false
    await wait(1); await wait(1, { run: other })
    w.app.config.email = { ...w.app.config.email, provider: 'outbox', bulkADay: 60 }
    expect(await why()).toEqual(Array(2).fill(['that email needs your postal address, a support email and the address of your privacy page.', true]))
    expect(office()).toContain('guests cannot leave their address yet, and nobody can be told. it needs your postal address')
    await live()
    expect(await why()).toEqual(Array(2).fill(['this site cannot send emails yet. ask the person who runs it first.', true]))
    mailing()
    expect((await why()).map(([, off]) => off)).toEqual([false, false])
    expect(red()).toEqual(['tell them now'])
  })
})

describe('emails of these two kinds in the list of emails', () => {
  /** one in each state that staff can meet: gone, waiting for its turn, refused · "please confirm", refused · and tickets, for comparison */
  async function write(): Promise<Record<'gone' | 'turn' | 'refused' | 'confirm' | 'tickets', string>> {
    await inGermany(); await joins('p3@example.test')
    const [gone, turn, refused] = await queueEmails(w.db, w.orgId, [0, 1, 2].map(i => ({ to: `p${i}@example.test`, subject: `email ${i}`, html: '<p>the words</p>', text: 'the words', kind: 'on_sale' })))
    const { confirm, tickets } = (await w.db.one<{ confirm: string; tickets: string }>(sql`select max(id) filter (where kind = 'news_confirm') as confirm, max(id) filter (where kind = 'confirmation') as tickets from emails`))!
    await w.db.run(sql`update emails set send_after = '1970-01-01'`)
    await w.db.run(sql`update emails set status = 'sent', sent_at = now(), to_email = '', html = '', body_text = '' where id = ${gone}`)
    await w.db.run(sql`update emails set status = 'failed', error = 'the sending service answered 422' where id in (${refused}, ${confirm})`)
    mailing()
    return { gone, turn, refused, confirm, tickets }
  }
  /** the button that sends an email again, if there is one */
  const again = () => body.all('.admin-toolbar button').map(called).filter(name => /again|now/.test(name))
  const one = async (id: string) => { await visit(`/admin/emails/${id}`, w); return again() }

  it('say what has become of them, without an address that was forgotten', async () => {
    const mail = await write()
    await visit('/admin/emails', w)
    const row = (subject: string) => see(body.all('.table tr').find(r => see(r).includes(subject))!).split('\n')
    expect(row('email 0').slice(0, 3)).toEqual(['deleted after sending', 'email 0tickets are on sale', 'sent'])
    expect(row('email 1').slice(0, 3)).toEqual(['p1@example.test', 'email 1tickets are on sale', 'waitingwaits for its turn'])
    expect(row('Your tickets for')[2]).toMatch(/^waitingtries again/)

    expect(await one(mail.gone)).toEqual([])
    expect(office()).toContain('senttickets are on sale · the address was deleted after sending\n')
    expect(office()).not.toContain('plain text')   // there is no text to choose the look of
    expect(office()).toContain("this email promised to forget the address. its text went too: the links in it were that person's own.")
    expect(body.querySelector('iframe')).toBeNull()
    expect(await one(mail.turn)).toEqual([])   // nobody can hurry it
    expect(office()).toContain('this email is waiting for its turn: only so many go to waiting lists in a day, and after all other emails. it goes out by itself.')
  })

  it('go once: one that was refused is tried again itself, and never copied', async () => {
    const mail = await write()
    expect(await one(mail.refused)).toEqual(['try it again'])
    expect(office()).toContain('this email could not be sent: the sending service answered 422. it can be tried once more.')
    await click('try it again')
    expect(see('.sheet')).toBe('try this email again?\nit goes to p2@example.test when it is its turn, after all other emails. nobody gets it twice.\ncancel\ntry it again')
    await click('try it again', top().querySelector('.bo-dialog-foot')!)
    expect(await w.db.query(sql`select status from emails where kind = 'on_sale' order by to_email`)).toEqual([{ status: 'sent' }, { status: 'outbox' }, { status: 'outbox' }])
    expect([location.pathname, again(), see('.toasts')]).toEqual([`/admin/emails/${mail.refused}`, [], 'email to p2@example.test: waits for its turn'])

    expect(await one(mail.confirm)).toEqual(['try it now'])
    await click('try it now')
    expect(see('.sheet')).toBe('try this email now?\nit goes to p3@example.test now. nobody gets it twice.\ncancel\ntry it now')
    await click('try it now', top().querySelector('.bo-dialog-foot')!)
    expect([see('.toasts'), again()]).toEqual(['sent to p3@example.test', []])
    // tickets go out as often as somebody asks for them
    expect(await one(mail.tickets)).toEqual(['queue it again'])
    // and on a site that sends nothing there is nothing to try
    w.app.config.email = { ...w.app.config.email, provider: 'outbox' }
    await w.db.run(sql`update emails set status = 'failed', error = 'the sending service answered 422' where id = ${mail.confirm}`)
    expect(await one(mail.tickets)).toEqual(['queue it again'])
    for (const id of [mail.turn, mail.refused, mail.confirm]) expect(await one(id)).toEqual([])
    expect(office()).toContain('this email could not be sent: the sending service answered 422.\nwritten')
  })
})

describe('the menu of the back office', () => {
  afterEach(() => { vi.restoreAllMocks() })
  it('moves by itself until the entry of the open page is in view, and only then', async () => {
    // 400 high, with entries of 50 each: the last ones start out of sight
    vi.spyOn(Piece.prototype, 'getBoundingClientRect').mockImplementation(function (this: Piece) {
      const menu = body.querySelector('.admin-nav')!, at = menu.all('.admin-link').indexOf(this) * 50 - menu.scrollTop
      return this === menu ? { top: 0, bottom: 400 } : { top: at, bottom: at + 50 }
    })
    const menu = () => body.querySelector('.admin-nav')!, now = () => { const open = menu().querySelector('[aria-current]')!; return [called(open), open.getBoundingClientRect(), menu().getAttribute('data-above') !== null] }
    await visit('/admin/orders', w)
    expect(now()).toEqual(['orders', { top: 150, bottom: 200 }, false])
    await click('emails', menu())
    expect(now()).toEqual(['emails', { top: 175, bottom: 225 }, true])
  })
})

describe('a page of staff', () => {
  const opened = (path: string) => visit(path, w, null, { is_staff_run: JSON.stringify(w.runId) })
  /** somebody signs out in another tab of the same browser, or starts a kiosk there */
  const ends = () => w.api('POST', '/api/auth/logout')
  const signIn = async (password: string) => { await type('password', password); await click('sign in') }
  const PANEL = 'you are signed out\nsign in again to go on where you were. if somebody else signs in, this page starts from the beginning.\nemail\npassword\nsign in'
  const OUT = 'you were signed out, so that was not done. try it again'
  /** a hand scanner types into whatever has the cursor, and presses enter: that does nothing while the button of the form is switched off */
  const scan = async (text: string) => {
    const e = focused(), form = e.closest('form')!
    e.value = text; await act(async () => { react.change(dom(e)) })
    if (form.querySelector('button[type="submit"]')!.getAttribute('disabled') === null) await act(async () => { react.submit(dom(form)) })
    await settle()
  }
  /** a basket is priced a moment after the last press */
  const priced = () => settle(350)
  const total = () => see('.staff-sell-paytotal').replace('\n', ' ')

  it('whose session has ended has the sign-in form over it by itself. The same person goes on in the middle of the sale, and that is made once', async () => {
    await opened('/staff/sell')
    await click('more: adult'); await click('more: adult'); await priced()
    await click('take payment'); await click('$50')
    await ends()
    await click('cash taken · finish sale')
    expect([see(top()), field('email').value, focused() === field('password'), top().all('button').map(called)]).toEqual([PANEL, OWNER.email, true, ['sign in']])   // nothing puts it away
    // a scanner at the desk types a ticket into that field: it is not sent as a password, because after a few wrong ones nobody can sign in for a while
    asked = []
    await signIn('http://test/t/ABCDEFGH23456789')
    expect([see('.sheet .note'), field('password').value, asked]).toEqual(['that was a scanned code, not a password. sign in first, then scan it again.', '', []])
    await signIn('not-the-password')
    expect(see('.sheet .note')).toBe('that email and password do not match')
    await signIn(OWNER.password)
    expect(body.querySelector('.sheet')).toBeNull()
    expect(see('.staff-sell')).toMatch(new RegExp(`2 × adult\\$40\n(?:.*\n)*to pay\n\\$44\n(?:.*\n)*change to give back\n\\$6\n${OUT}\ncash taken · finish sale$`))
    await click('cash taken · finish sale')
    expect(see('.staff-sell')).toMatch(/sold · order .*\n\$44 · cash/)
    expect(await w.db.query(sql`select total, status from orders`)).toEqual([{ total: 4400, status: 'paid' }])
  })

  it('is told so by what a person asks for, and never by a wrong password or a kiosk whose key was switched off', async () => {
    const { api, setDeviceToken, staffSession } = await import('../web/lib/api'), ended = vi.fn()
    await visit('/')
    staffSession.addEventListener('gone', ended)
    onTestFinished(() => { staffSession.removeEventListener('gone', ended); setDeviceToken(null) })
    await expect(api.post('/api/auth/login', { email: OWNER.email, password: 'not-the-password' })).rejects.toThrow('that email and password do not match')
    setDeviceToken('switched-off')
    await expect(api.get('/api/staff/runs')).rejects.toMatchObject({ status: 401, message: 'sign in first' })
    expect(ended).not.toHaveBeenCalled()
    setDeviceToken(null)
    await expect(api.get('/api/staff/runs')).rejects.toMatchObject({ status: 401, message: OUT })
    expect(ended).toHaveBeenCalledTimes(1)
    // what was asked before somebody signed in and is answered after it says nothing about now: the form would come back by itself
    const ask = fetch
    let answer = () => {}
    vi.stubGlobal('fetch', async (to: string, o: RequestInit) => { const r = await ask(to, o); if (to === '/api/staff/runs') await new Promise<void>(go => { answer = go }); return r })
    const old = api.get('/api/staff/runs').catch(e => e)
    await api.post('/api/auth/login', { email: OWNER.email, password: OWNER.password })
    answer()
    expect(await old).toMatchObject({ status: 401, message: OUT })
    expect(ended).toHaveBeenCalledTimes(1)
  })

  it('asks who is signed in when it comes back into view, and when a file is pressed: the browser fetches that by itself, and would only not get it', async () => {
    await joins('ana@example.test')
    await opened('/admin/news')
    await ends()
    await happens('visibilitychange')
    expect(see(top())).toBe(PANEL)
    await signIn(OWNER.password)
    expect(body.querySelector('.sheet')).toBeNull()
    await click('download the list')
    const [no, file] = ['cancel', 'download'].map(name => top().all('button, a').find(b => called(b) === name)!)
    await ends()
    asked = []
    await happens('click', { target: no })
    expect([asked, body.all('.sheet').length]).toEqual([[], 1])
    await happens('click', { target: file })
    expect(see(top())).toBe(PANEL)
    await signIn(OWNER.password)
    expect(see(top())).toMatch(/^download 1 address\?/)
  })

  it('starts from the beginning when somebody else signs in, also with a password that looks like the code of a ticket', async () => {
    await createStaff(w.db, w.orgId, { email: 'desk@example.test', name: 'Example Seller', role: 'box_office', password: 'abcdEFGH23456789' })
    await opened('/staff/sell')
    await click('more: adult'); await priced()
    await ends()
    await click('more: child'); await priced()
    await type('email', 'desk@example.test'); await signIn('abcdEFGH23456789')
    expect([body.querySelector('.sheet'), see('.staff-sell-summary'), total()]).toEqual([null, 'this sale\nnothing chosen yet.\napply', 'total $0'])
    // a question that was open under the form goes with it, and the page can be scrolled again
    const { number } = await pay(await order('ana@example.test', { tickets: [{ id: w.ids.flex, qty: 2 }] }))
    await w.api('POST', '/api/auth/login', { email: OWNER.email, password: OWNER.password })
    await opened('/staff/orders')
    await scan(number)
    await ends()
    await click('refund'); await priced()
    expect([body.all('.sheet').length, see(top()), body.style.overflow]).toEqual([2, PANEL, 'hidden'])
    await type('email', 'desk@example.test'); await signIn('abcdEFGH23456789')
    expect([body.querySelector('.sheet'), body.style.overflow]).toEqual([null, ''])
  })

  it('never shows figures of before as if they were those of now, and asks again by itself once the person is back', async () => {
    await opened('/staff/sell')
    await click('more: adult'); await priced()
    expect(total()).toBe('total $22')
    await ends()
    await click('more: child'); await priced()
    expect([see('.staff-sell-summary'), total(), see('.staff-sell-blocker')]).toEqual(['this sale\nno price yet.\napply', 'total —', OUT])
    await signIn(OWNER.password); await priced()
    expect([total(), see('.staff-sell-summary')]).toEqual(['total $33', expect.stringMatching(/1 × adult.*\n1 × child/)])
    // the totals of a day, which cannot be printed either
    await opened('/staff/day')
    const day = () => [see('h2'), body.querySelector('.stack[aria-busy]') !== null, body.all('button').find(b => called(b) === 'print')!.getAttribute('disabled') !== null, body.querySelector('.staff-bo-print') === null]
    expect(day()).toEqual(['wednesday 10 march 2027 · so far', false, false, false])
    await ends()
    await click('the day before')
    expect([day(), see('.staff-day .note')]).toEqual([['wednesday 10 march 2027 · so far', true, true, true], `${OUT}\ntry again`])   // not on paper either, also with the keys that print
    await signIn(OWNER.password)
    expect([day(), body.querySelector('.staff-day .note')]).toEqual([['tuesday 9 march 2027', false, false, false], null])
  })

  it('takes a payment only at a price the server has given: "nothing to pay" is never said from figures that are missing', async () => {
    const { code } = (await w.api('POST', '/api/admin/ops/vouchers', { amount: 5000, currency: 'USD', recipient_name: 'Friend', recipient_email: 'friend@example.test', reason: 'a prize', locale: 'en' })).data
    await opened('/staff/sell')
    await click('more: adult'); await priced()
    await click('take payment'); await click('gift voucher'); await type('gift voucher code', code)
    await click('use this voucher')
    offline = true
    await priced()
    const pays = () => see('.staff-sell-ways')
    expect(pays()).toContain('no connection: check the internet and try again\ntry again')
    expect(pays()).not.toMatch(/nothing (left )?to pay|costs nothing/)
    await expect(click(/finish sale/)).rejects.toThrow('there is not one')
    offline = false
    await click('try again'); await priced()
    expect(pays()).toBe('how are they paying?\nnothing left to pay: the gift voucher covers it.\nfinish sale')
  })

  it('at the door has the cursor ready for the next ticket of a hand scanner when an answer has gone, and a ticket nobody could check is checked after signing in', async () => {
    const { tickets: [one, two, three, four, five] } = await pay(await order('ana@example.test', { tickets: [{ id: w.ids.flex, qty: 5 }] }))
    w.setNow('2027-03-10T11:00:00Z')
    await opened('/staff/door')
    expect(focused().nodeName).toBe('body')   // a phone that reads with its camera has no keyboard in the way
    const headline = () => body.querySelector('.staff-door-headline')?.textContent, ready = () => focused() === field('ticket code')
    const used = async () => (await w.db.query(sql`select code from tickets where status = 'used'`)).map(t => t.code).sort()
    // the ticket of a guest right behind another, whose own is still being checked: it is not left lying in the box, or thrown away, without a word
    for (const [tab, now, next] of [['find guest', four, `http://test/t/${five.code}`], ['type code', three, five.code]] as const) {
      const ask = fetch
      let answer = () => {}
      vi.stubGlobal('fetch', async (to: string, o: RequestInit) => { const r = await ask(to, o); if (to === '/api/door/scan') await new Promise<void>(go => { answer = go }); return r })
      await click(tab)
      await scan(`http://test/t/${now.code}`); await scan(next)
      expect([see('.staff-door-checking'), focused().value]).toEqual([expect.stringContaining('wait: one ticket at a time'), ''])
      vi.stubGlobal('fetch', ask); await act(async () => { answer() }); await settle()
      expect(headline()).toBe('admit one')
      await settle(2600)   // it goes by itself
    }
    expect([headline(), ready(), await used()]).toEqual([undefined, true, [three.code, four.code].sort()])
    await scan('ABCD EFGH')
    expect([headline(), ready()]).toEqual(['not our ticket', false])   // the keyboard of a phone would cover the button
    await click('next ticket')
    expect([headline(), ready()]).toEqual([undefined, true])
    await scan(`http://test/t/${one.code}`)
    expect([headline(), ready()]).toEqual(['admit one', true])   // the next one can be scanned while this still stands there
    await ends()
    await scan(`http://test/t/${two.code}`)
    expect([see(top()), focused() === field('password')]).toEqual([PANEL, true])
    asked = []
    await scan(`http://test/t/${two.code}`)
    expect([see('.sheet .note'), asked]).toEqual(['that was a scanned code, not a password. sign in first, then scan it again.', []])
    await signIn(OWNER.password)
    expect([see('.staff-door-answer'), ready()]).toEqual(['not checked\nyou were signed out. this ticket is not checked.\ntry again\nclose', false])
    await click('try again')
    expect([headline(), await used()]).toEqual(['admit one', [one.code, two.code, three.code, four.code].sort()])
  })

  it('at the box office does what was asked for in vain once the person is back: the search for an order, and what a refund of it would give back', async () => {
    await pay(await order('ana@example.test', { tickets: [{ id: w.ids.flex, qty: 2 }] }))
    await opened('/staff/orders')
    await ends()
    await scan('ana@example.test')
    expect(see(top())).toBe(PANEL)
    await signIn(OWNER.password)
    expect([body.querySelector('.sheet'), see('.staff-orders')]).toEqual([null, expect.stringMatching(/1 order found for “ana@example\.test”/)])
    await click(/ana@example\.test/)
    await ends()
    await click('refund'); await priced()
    expect(see(top())).toBe(PANEL)
    await signIn(OWNER.password); await priced()
    expect(see(top())).toContain('goes back\n$81.40\n')
    // signed out once more with the reason typed: it is still there, and the money goes back once
    await type('why', 'cannot come')
    await ends()
    await click('refund $81.40')
    await signIn(OWNER.password); await priced()
    expect([field('why').value, see(top())]).toEqual(['cannot come', expect.stringContaining(OUT)])
    await click('refund $81.40')
    expect([body.querySelector('.sheet'), await w.db.query(sql`select amount from payments where kind = 'refund'`)]).toEqual([null, [{ amount: 8140 }]])
  })

  it('of the back office keeps what was typed, and the list is there after signing in', async () => {
    for (const email of ['ana@example.test', 'ben@example.test']) await pay(await order(email))
    await visit('/admin/orders', w)
    await ends()
    await type('search orders', 'ana@ex', 350)
    expect(see(top())).toBe(PANEL)
    await signIn(OWNER.password)
    expect([body.querySelector('.sheet'), field('search orders').value, body.all('tbody tr').length, see('tbody')]).toEqual([null, 'ana@ex', 1, expect.stringContaining('ana@example.test')])
  })
})

describe('looking for a guest in the lists of the back office', () => {
  const LISTS = [['/admin/orders', '/api/admin/orders', 'search orders', 'q'], ['/admin/emails', '/api/admin/emails', 'find by address', 'to'], ['/admin/vouchers', '/api/admin/ops/vouchers', 'search vouchers', 'q']] as const
  const rows = () => body.all('tbody tr').length
  beforeEach(async () => {
    for (const email of ['ana@example.test', 'ben@example.test']) {
      await pay(await order(email))
      await w.api('POST', '/api/admin/ops/vouchers', { amount: 2500, currency: 'USD', recipient_name: 'Friend', recipient_email: email, reason: 'a prize', locale: 'en' })
    }
  })

  it('writes the name or address that was typed into no address, neither of the page nor of a request', async () => {
    for (const [at, list, box, name] of LISTS) {
      await visit(at, w)
      const all = rows()
      await type(box, 'ana@ex', 350)
      expect(asked.at(-1), at).toEqual({ path: `${list}/find`, method: 'POST', body: { [name]: 'ana@ex' } })
      expect(rows(), at).toBe(all / 2)
      expect(JSON.stringify([asked.map(a => a.path), location.href]), at).not.toMatch(/ana|@|%40/)
      await type(box, '', 350)
      expect([asked.at(-1), rows()], at).toEqual([{ path: list, method: 'GET', body: undefined }, all])
    }
  })

  it('shows the same search again one step back from an order, with the other filters. Those may stand in the address. The menu leads to the whole list', async () => {
    for (const [at, , box] of LISTS) {
      await visit(at, w)
      const all = rows()
      await type(box, 'ana@ex', 350)
      if (at !== '/admin/vouchers') await type('status', at === '/admin/orders' ? 'paid' : 'outbox')
      const [address, beside, found] = [location.pathname + location.search, history.state, see('tbody')]
      expect(found.match(/example\.test/g)?.length, at).toBe(rows())
      await visit(address, w, beside)
      expect([field(box).value, see('tbody')], at).toEqual(['ana@ex', found])
      expect(address, at).toBe({ '/admin/orders': '/admin/orders?status=paid&find=1', '/admin/emails': '/admin/emails?status=outbox&find=1', '/admin/vouchers': '/admin/vouchers?find=1' }[at])
      await click(at === '/admin/vouchers' ? 'gift vouchers' : at.slice(7), body.querySelector('nav')!)
      expect([field(box).value, rows(), location.pathname + location.search], at).toEqual(['', all, at])
    }
  })

  it('is begun by a link with the number of an order, and by nothing once the search was emptied', async () => {
    const { number } = (await w.db.one<{ number: string }>(sql`select number from orders where buyer_email = 'ben@example.test'`))!
    await visit(`/admin/orders?q=${number}`, w)
    expect([field('search orders').value, rows()]).toEqual([number, 1])
    await click('clear')
    expect([field('search orders').value, rows(), location.search]).toEqual(['', 2, ''])
  })
})
