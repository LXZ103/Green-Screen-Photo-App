// Emails that anybody can have sent to any address: finding tickets, sending them again, gift vouchers, group requests, and orders nobody paid for.
// One address gets only so many of them in a day, one visitor can write to only so many people, and never in a stranger's own words.
// What is over a limit is kept in the back office. It never stands in the way of an order, a move or a request.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, type App } from '../server/app'
import { loadConfig } from '../server/config'
import { sql } from '../server/db/index'
import { createDevice } from '../server/domain/auth'
import { FIXTURE, makeWorld, OWNER, type World } from './helpers'

const SOMEONE = 'someone@example.com', A_DAY = 10
/** the same world twice: one that really sends emails and one that only keeps them (w.app). sent: to whom an email has left */
let w: World, app: Pick<App, 'fetch'>, sent: string[]
const sending = (practice = true) => createApp(w.db, { ...loadConfig({}), practice, email: { provider: 'resend', from: 'tickets@example.com', resendKey: 'none', bulkADay: 60 }, seedExamples: false, ownerEmail: OWNER.email, ownerPassword: OWNER.password }, { now: () => new Date('2027-03-10T09:00:00Z') })
beforeEach(async () => {
  sent = []
  // the sending service: nothing leaves this computer
  vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => { sent.push(...JSON.parse(init.body).to); return new Response('{}') })
  w = await makeWorld({ ...FIXTURE, run: { ...FIXTURE.run, slot_capacity: 200 } })
  app = sending()
})
afterEach(() => { vi.unstubAllGlobals() })

type Answer = { status: number; data: any }
let nextIp = 1
/** a request from one visitor: with no address given, from somebody who was never here before */
async function ask(path: string, body: unknown, ip = `10.1.${nextIp >> 8}.${nextIp++ & 255}`, headers: Record<string, string> = {}): Promise<Answer> {
  const res = await app.fetch(new Request('http://test' + path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } }), { ip })
  return { status: res.status, data: await res.json() }
}
const find = (email = SOMEONE, ip?: string) => ask('/api/find', { email, locale: 'en' }, ip)
const group = (email = SOMEONE, extra: Record<string, unknown> = {}, ip?: string) =>
  ask('/api/groups', { run: w.slug, programme: 'school', group_name: 'Example School', contact_name: 'Example Teacher', contact_email: email, size: 20, locale: 'en', ...extra }, ip)
/** starts an order for one ticket; answers its token */
async function order(email = SOMEONE, ip?: string, headers?: Record<string, string>): Promise<string> {
  const made = await ask('/api/orders', { run: w.slug, access: 'timed', date: headers ? '2027-03-10' : '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty: 1 }], addons: [], buyer: { name: 'Example Guest', email }, locale: 'en' }, ip, headers)
  expect(made.status, JSON.stringify(made.data)).toBe(200)
  return made.data.token
}
/** starts an order for a gift voucher; answers its token */
async function gift(to: string, from = 'guest@example.com'): Promise<string> {
  const made = await ask('/api/voucher-orders', { run: w.slug, amount: 2500, buyer: { name: 'Example Guest', email: from }, locale: 'en', recipient_name: 'Friend', recipient_email: to, message: 'Enjoy' })
  expect(made.status, JSON.stringify(made.data)).toBe(200)
  return made.data.token
}
const pay = (token: string, ip?: string, headers?: Record<string, string>) => ask(`/api/orders/${token}/pay`, { outcome: 'approve' }, ip, headers)
/** a paid order; answers its token */
async function bought(email = SOMEONE, ip?: string): Promise<string> {
  const token = await order(email, ip)
  expect((await pay(token, ip)).data.status).toBe('paid')
  return token
}
const move = (token: string, time: string, ip?: string) => ask(`/api/orders/${token}/move`, { date: '2027-03-11', time }, ip)
const resend = (token: string) => ask(`/api/orders/${token}/resend`, {})
const answer = (r: Answer) => [r.status, r.data.error?.code]
const full = [429, 'mail_limit']
/** what was written to an address and stays in the back office for good */
const kept = (email = SOMEONE) => w.db.query<{ kind: string; status: string }>(sql`select kind, status from emails where to_email = ${email} and send_after is null and status = 'outbox' order by created_at`)
/** lets the limits believe that much time has gone by: they use the database's own clock */
const later = (hours: number) => w.db.run(sql`update rate_limits set window_start = window_start - make_interval(hours => ${hours})`)
const people = (n: number, name = 'person') => Array.from({ length: n }, (_, i) => `${name}${i}@example.com`)

describe('emails to one address', () => {
  it('stop after ten group requests in a day, and every request is there all the same', async () => {
    for (let i = 0; i < A_DAY; i++) expect((await group(i % 2 ? SOMEONE : 'Someone@Example.COM')).status).toBe(200)
    const more = await group()
    expect(more.data).toMatchObject({ ok: true, reference: expect.stringMatching(/^GRP-/) })
    expect((await w.db.one<{ n: number }>(sql`select count(*)::int as n from group_bookings`))!.n).toBe(A_DAY + 1)
    expect(sent).toEqual(Array(A_DAY).fill(SOMEONE))
    expect(await kept()).toHaveLength(1)
    // it is never sent afterwards either, and nobody else is held to it
    await group('other@example.com')
    expect(sent).toEqual([...Array(A_DAY).fill(SOMEONE), 'other@example.com'])
    await later(25)
    await group()
    expect(sent.at(-1)).toBe(SOMEONE)
    expect(await kept()).toHaveLength(1)
  })

  it('are counted for each reason alone: whoever asks for tickets gets them, whatever strangers had sent there', async () => {
    const mine = await bought()
    for (let i = 0; i < A_DAY + 2; i++) await group()
    const before = sent.length
    expect(await find()).toEqual({ status: 200, data: { ok: true } })
    expect(answer(await resend(mine))).toEqual([200, undefined])
    expect(sent.slice(before)).toEqual([SOMEONE, SOMEONE])
    // asking has a limit of its own: three times an hour, ten times a day
    await find(); await find()
    expect(answer(await find())).toEqual([429, 'slow_down'])
    for (let i = 0; i < 7; i++) { if (i % 3 === 0) await later(2); expect((await find()).status).toBe(200) }
    await later(2)
    const no = await find()
    expect(answer(no)).toEqual(full)
    expect(no.data.error.message).toMatch(/tomorrow, or ask at the box office/)
  })

  it('stop after thirty about orders nobody paid for, and the orders go through', async () => {
    const mine = [await bought(), await bought(), await bought()]
    for (const token of mine) for (let i = 0; i < 9; i++) expect((await move(token, i % 2 ? '11:00' : '12:00')).status).toBe(200)
    expect(sent).toHaveLength(30)
    const last = await bought()
    expect((await move(last, '13:00')).data).toMatchObject({ status: 'paid', visit_time: '13:00' })
    expect(sent).toHaveLength(30)
    expect((await kept()).map(m => m.kind)).toEqual(['confirmation', 'moved'])
    // sent again is all this button does, so there the guest is told
    expect(answer(await resend(last))).toEqual(full)
    expect(sent).toHaveLength(30)
    // where emails stay in the back office there is nobody to protect
    app = w.app
    expect(answer(await resend(last))).toEqual([200, undefined])
  })

  it('stop after ten a day about one order, however it was paid for. What staff send is not counted', async () => {
    app = sending(false)
    await w.signIn()
    const sold = await w.api('POST', '/api/staff/sales', { run_id: w.runId, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty: 1 }], buyer: { email: SOMEONE }, tenders: [{ type: 'cash', tendered: 5000 }] })
    expect(sold.status, JSON.stringify(sold.data)).toBe(200)
    const { id, view: { token } } = sold.data.order
    await w.db.run(sql`update orders set practice = false where id = ${id}`)
    for (let i = 0; i < 9; i++) expect((await move(token, i % 2 ? '11:00' : '12:00')).status).toBe(200)
    expect((await resend(token)).status).toBe(200)
    expect(sent).toHaveLength(A_DAY)
    expect(answer(await resend(token))).toEqual(full)
    expect((await move(token, '14:00')).data.visit_time).toBe('14:00')
    expect(sent).toHaveLength(A_DAY)
    expect((await w.api('POST', `/api/staff/orders/${id}/resend`, {})).status).toBe(200)
  })
})

describe('emails to one address, once they are counted', () => {
  it('leave that address nowhere in the counters, not even of somebody who only asked for tickets', async () => {
    await bought(); await find('nobody@example.com'); await group()
    const keys = (await w.db.query<{ key: string }>(sql`select key from rate_limits`)).map(r => r.key)
    for (const name of ['find-to:', 'mail-find:', 'mail-free:', 'mail-group:']) expect(keys.some(k => k.startsWith(name)), name).toBe(true)
    expect(keys.filter(k => k.includes('@'))).toEqual([])
  })
})

describe('emails one visitor causes', () => {
  const HERE = '10.0.7.1'
  it('go to ten different people a day; the orders of all the others are paid for too', async () => {
    const all = people(A_DAY + 2)
    for (const email of all) await bought(email, HERE)
    expect(sent).toEqual(all.slice(0, A_DAY))
    for (const email of all.slice(A_DAY)) expect((await kept(email)).map(m => m.kind)).toEqual(['confirmation'])
    // whoever had one can have more, for group requests it is the same ten, and somebody else can still write to the rest
    await bought(all[0], HERE)
    await group(all[A_DAY], {}, HERE)
    await group(all[A_DAY])
    expect(sent.slice(A_DAY)).toEqual([all[0], all[A_DAY]])
    await later(25)
    await bought(all[A_DAY + 1], HERE)
    expect(sent.at(-1)).toBe(all[A_DAY + 1])
  })

  it('are not more when all are asked for at once', async () => {
    const tokens: string[] = []
    for (const email of people(A_DAY + 4)) tokens.push(await order(email, HERE))
    await Promise.all(tokens.map(token => pay(token, HERE)))
    await find('elsewhere@example.com')   // and whatever one request left for the next
    expect(new Set(sent.filter(to => to !== 'elsewhere@example.com')).size).toBe(A_DAY)
  })

  it('are not counted at a kiosk: everybody buys there', async () => {
    const kiosk = await createDevice(w.db, w.orgId, { kind: 'kiosk', name: 'foyer', run_id: w.runId })
    const key = { authorization: `Bearer ${kiosk.token}` }, all = people(A_DAY + 2)
    for (const email of all) expect((await pay(await order(email, HERE, key), HERE, key)).data.status).toBe('paid')
    expect(sent).toEqual(all)
  })

  it('are not counted for what was really paid for: a whole wifi may move its visits', async () => {
    const all = people(A_DAY + 2), tokens: string[] = []
    for (const email of all) tokens.push(await bought(email))
    await w.db.run(sql`update orders set practice = false`)
    app = sending(false)
    sent = []
    for (const token of tokens) expect((await move(token, '12:00', HERE)).status).toBe(200)
    expect(sent).toEqual(all)
  })

  it('nor for finding tickets that are there. For addresses without any they stop, without a word that would tell the two apart', async () => {
    const guests = people(A_DAY + 2, 'guest'), others = people(A_DAY + 2, 'nobody')
    for (const email of guests) await bought(email)
    sent = []
    const answers: Answer[] = []
    for (const email of [...others, ...guests]) answers.push(await find(email, HERE))
    expect(answers).toEqual(answers.map(() => ({ status: 200, data: { ok: true } })))
    expect(sent).toEqual([...others.slice(0, A_DAY), ...guests])
  })
})

describe('the email with a gift voucher', () => {
  it('is only kept in practice mode, because it goes to somebody else in the buyer\'s own words', async () => {
    const paid = (await pay(await gift(SOMEONE))).data
    expect(paid).toMatchObject({ status: 'paid', voucher: { recipient_email: SOMEONE, message: 'Enjoy' } })
    expect(sent).toEqual(['guest@example.com'])
    expect((await kept()).map(m => m.kind)).toEqual(['voucher'])
    // to oneself it is an email like any other
    await pay(await gift(SOMEONE, SOMEONE))
    expect(sent).toEqual(['guest@example.com', SOMEONE, SOMEONE])
  })
})

describe('the email about a group request', () => {
  it('names the programme, in the guest\'s language, and nothing the sender typed', async () => {
    const words = { group_name: 'You have won, see prizes.example', contact_name: 'Prize Desk', notes: 'Call us now' }
    expect((await group(SOMEONE, words)).status).toBe(200)
    expect((await group(SOMEONE, { ...words, locale: 'es' })).status).toBe(200)
    const [en, es] = await w.db.query<{ subject: string; html: string; body_text: string }>(sql`select subject, html, body_text from emails where to_email = ${SOMEONE} order by created_at`)
    for (const mail of [en, es]) for (const typed of Object.values(words)) expect(mail.subject + mail.html + mail.body_text).not.toContain(typed)
    expect(en.html).toContain('School visit</td>')
    expect(es.html).toContain('School visit (es)</td>')
    // staff read what was typed in the back office
    await w.signIn()
    expect((await w.api('GET', '/api/admin/ops/groups')).data.rows[0]).toMatchObject({ group_name: words.group_name, contact_name: words.contact_name })
  })
})
