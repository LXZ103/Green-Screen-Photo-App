import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Locale } from '../shared/api'
import { translate } from '../shared/i18n/index'
import { loadConfig } from '../server/config'
import { sql } from '../server/db/index'
import { runById } from '../server/domain/catalog'
import { findTickets, flushEmails, groupReceived, keepSending, newsConfirm, orderConfirmation, orderMoved, orderRefunded, queueEmail, sendWaiting, ticketsOnSale, voucherGift, voucherReceipt, type Mail, type MailOrder } from '../server/domain/emails'
import { groupQuote } from '../server/domain/groups'
import { buyer, makeWorld, type World } from './helpers'

// Handing emails over to the sending service. Nothing leaves this computer: globalThis.fetch is a stand-in for the service.

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

let w: World
beforeEach(async () => { w = await makeWorld() })

/** the platform with a sending service set up (EMAIL_PROVIDER=resend), or with none again */
const sending = (on = true) => { w.app.config.email = on ? { provider: 'resend', resendKey: 'not-a-real-key', from: 'tickets <tickets@example.test>', bulkADay: 60 } : { provider: 'outbox', from: 'tickets <tickets@example.test>', bulkADay: 60 } }

type Handed = { to: string; key: string | undefined }
/** the service: writes down what it is handed, and answers as told */
function service(answer: (nth: number, signal: AbortSignal) => Promise<Response> | Response = () => new Response('{"id":"x"}')): Handed[] {
  const handed: Handed[] = []
  globalThis.fetch = (async (url: string, init: { body: string; headers: Record<string, string>; signal: AbortSignal }) => {
    if (!String(url).startsWith('https://api.resend.com/')) throw new Error('unexpected request to ' + url)
    handed.push({ to: JSON.parse(init.body).to[0], key: init.headers['idempotency-key'] })
    return answer(handed.length, init.signal)
  }) as unknown as typeof fetch
  return handed
}
const slow = (ms: number) => () => new Promise<Response>(ok => setTimeout(() => ok(new Response('{"id":"x"}')), ms))
/** never answers: only the caller's own time limit ends the call */
const hangs = (_nth: number, signal: AbortSignal) => new Promise<Response>((_ok, fail) => signal.addEventListener('abort', () => fail(signal.reason)))

const write = (to: string) => queueEmail(w.db, w.orgId, { to, subject: 'your tickets', html: '<p>x</p>', text: 'x', kind: 'confirmation' })
const rows = () => w.db.query<{ to_email: string; status: string; error: string | null }>(sql`select to_email, status, error from emails order by to_email`)
/** a moment some seconds after the test began */
const T0 = new Date('2027-03-10T09:00:00Z').getTime()
const at = (seconds: number) => new Date(T0 + seconds * 1000)
const flush = (seconds: number) => flushEmails(w.db, w.app.config, at(seconds))

async function start(time: string, email: string): Promise<string> {
  const started = await w.api('POST', '/api/orders', { run: w.slug, access: 'timed', date: '2027-03-11', time, tickets: [{ id: w.ids.adult, qty: 1 }], addons: [], buyer: { ...buyer, email }, locale: 'en' })
  expect(started.status, JSON.stringify(started.data)).toBe(200)
  return started.data.token
}
const pay = (token: string) => w.api('POST', `/api/orders/${token}/pay`, { outcome: 'approve' })

describe('requests that overlap', () => {
  it('hand each email over once, however many guests pay at the same moment', async () => {
    sending()
    const handed = service(slow(150))
    const tokens = [await start('11:00', 'ana@example.test'), await start('11:30', 'ben@example.test'), await start('12:00', 'cy@example.test')]
    expect((await Promise.all(tokens.map(pay))).map(r => r.status)).toEqual([200, 200, 200])
    expect(handed.map(h => h.to).sort()).toEqual(['ana@example.test', 'ben@example.test', 'cy@example.test'])
    expect((await rows()).map(r => r.status)).toEqual(['sent', 'sent', 'sent'])
  })
})

describe('a sending service that does not answer', () => {
  it('holds a guest who pays for a couple of seconds, however many emails are waiting, and loses none of them', async () => {
    sending()
    service(hangs)
    for (let i = 0; i < 8; i++) await write(`waiting${i}@example.test`)
    const token = await start('11:00', 'ana@example.test')
    const began = Date.now()
    const paid = await pay(token)
    expect(paid.status).toBe(200)
    expect(paid.data.status).toBe('paid')
    expect(Date.now() - began).toBeLessThan(4000)
    const left = await rows()
    expect(left).toHaveLength(9)
    expect(left.every(r => r.status === 'outbox')).toBe(true)
    // those it tried say what happened, for staff who look
    expect(left.filter(r => r.error).every(r => r.error === 'the sending service did not answer in time')).toBe(true)
    expect(left.some(r => r.error)).toBe(true)
  }, 60_000)
})

describe('an email the sending service refuses', () => {
  it('waits a little and is tried again, longer each time, and is marked failed after the last try', async () => {
    sending()
    const handed = service(() => new Response('{"message":"too many requests"}', { status: 429 }))
    await write('ana@example.test')
    // [seconds since the first try, tries so far]: again after half a minute, five minutes, half an hour and two hours, and never sooner
    let now = 0
    for (const [wait, tries] of [[0, 1], [29, 1], [2, 2], [290, 2], [15, 3], [1700, 3], [150, 4], [7100, 4], [200, 5], [86_400, 5]]) {
      now += wait
      await flush(now)
      expect(handed.length, `${now} seconds later`).toBe(tries)
      expect(await rows()).toEqual([{ to_email: 'ana@example.test', status: tries < 5 ? 'outbox' : 'failed', error: 'the sending service answered 429' }])
    }
    // it is the same email every time, and the service can tell
    expect(new Set(handed.map(h => h.key)).size).toBe(1)
    expect(handed[0].key).toMatch(/^eml_/)
    // staff find it in the back office
    await w.signIn()
    const failed = (await w.api('GET', '/api/admin/emails?status=failed')).data
    expect(failed.rows.map((m: any) => [m.to_email, m.error])).toEqual([['ana@example.test', 'the sending service answered 429']])
  })

  it('was not refused at all when the service has only had its number of emails for the day: that is no try, and it goes out after midnight UTC', async () => {
    sending()
    const handed = service(nth => (nth <= 6 ? new Response('{"name":"daily_quota_exceeded"}', { status: 429 }) : new Response('{"id":"x"}')))
    await write('ana@example.test')
    await flush(0)
    // six days in a row, which is more often than a refused email is tried. Each time at 00:05, and not a second sooner
    for (let day = 1; day <= 6; day++) {
      expect(await rows()).toEqual([{ to_email: 'ana@example.test', status: 'outbox', error: "the sending service's limit for today is used up" }])
      const due = day * 86_400 - (T0 / 1000) % 86_400 + 300
      await flush(due - 1)
      expect(handed).toHaveLength(day)
      await flush(due)
    }
    expect(handed).toHaveLength(7)
    expect(await rows()).toEqual([{ to_email: 'ana@example.test', status: 'sent', error: null }])
  })

  it('is sent by a later try, also when that is days later', async () => {
    sending()
    const handed = service(nth => new Response('{}', { status: nth === 1 ? 503 : 200 }))
    await write('ana@example.test')
    await flush(0)
    expect((await rows())[0]).toMatchObject({ status: 'outbox', error: 'the sending service answered 503' })
    await flush(3 * 86_400)
    expect(handed).toHaveLength(2)
    expect(await rows()).toEqual([{ to_email: 'ana@example.test', status: 'sent', error: null }])
  })

  it('is given up at once when the service says it can never go out, and tried again after any other refusal', async () => {
    sending()
    const tries = async (answer: () => Promise<Response> | Response) => {
      await w.db.run(sql`delete from emails`)
      const handed = service(answer)
      await write('ana@example.test')
      await flush(0)
      const after = (await rows())[0]
      await flush(3600)
      return { ...after, tries: handed.length }
    }
    // the address, or the email itself, is not accepted
    for (const status of [400, 422]) expect(await tries(() => new Response('{}', { status }))).toMatchObject({ status: 'failed', error: `the sending service answered ${status}`, tries: 1 })
    // a wrong key, a domain that is not set up yet, too many at once, the service's own trouble: all of it can pass
    for (const status of [401, 403, 429, 500, 503]) expect(await tries(() => new Response('{}', { status }))).toMatchObject({ status: 'outbox', error: `the sending service answered ${status}`, tries: 2 })
    expect(await tries(() => { throw new Error('no connection') })).toMatchObject({ status: 'outbox', error: 'no connection', tries: 2 })
  })

  it('is counted and shown in the back office from the first refusal on, with the reason and the next try, until it has gone out', async () => {
    sending()
    await w.signIn()
    const seen = async () => {
      const list = async (status: string) => (await w.api('GET', `/api/admin/emails?status=${status}`)).data.rows.map((m: any) => m.to_email)
      return { count: (await w.api('GET', '/api/admin/today')).data.attention.failed_emails, failed: await list('failed'), waiting: await list('outbox') }
    }
    service(() => new Response('{}', { status: 401 }))
    const token = await start('11:00', 'ana@example.test')
    expect((await pay(token)).data.status).toBe('paid')
    expect(await seen()).toEqual({ count: 1, failed: ['ana@example.test'], waiting: ['ana@example.test'] })
    const [mail] = (await w.api('GET', '/api/admin/emails?status=failed')).data.rows
    expect(mail).toMatchObject({ status: 'outbox', error: 'the sending service answered 401' })
    expect(new Date(mail.send_after).getTime() - Date.now()).toBeGreaterThan(20_000)
    // and beside the order it belongs to
    expect((await w.api('GET', `/api/admin/orders/${mail.order_id}`)).data.emails[0]).toMatchObject({ status: 'outbox', error: 'the sending service answered 401', send_after: mail.send_after })

    // one that was never refused is nothing to look after, and one that got through is not any more
    service()
    await write('ben@example.test')
    expect((await seen()).count).toBe(1)
    await flushEmails(w.db, w.app.config, new Date(Date.now() + 60_000))
    expect(await seen()).toEqual({ count: 0, failed: [], waiting: [] })
  })

  it('needs nobody any more once a newer one got through in its place', async () => {
    sending()
    await w.signIn()
    const needed = async () => [(await w.api('GET', '/api/admin/today')).data.attention.failed_emails, (await w.api('GET', '/api/admin/emails?status=failed')).data.total]
    service(() => new Response('{}', { status: 422 }))
    const order = (await pay(await start('11:00', 'a.typo@example.test'))).data
    await write('ana@example.test')   // about no order
    await flushEmails(w.db, w.app.config)
    expect(await needed()).toEqual([2, 2])

    service()
    const { id } = (await w.api('GET', `/api/admin/orders?q=${order.number}`)).data.rows[0]
    expect((await w.api('POST', `/api/admin/orders/${id}/resend`, { email: 'the.right.one@example.test' })).status).toBe(200)
    expect(await needed()).toEqual([1, 1])
    const [last] = (await w.api('GET', '/api/admin/emails?status=failed')).data.rows
    expect(last.to_email).toBe('ana@example.test')
    await w.api('POST', `/api/admin/emails/${last.id}/requeue`)
    expect(await needed()).toEqual([0, 0])
    // the list of all emails still knows both
    expect((await rows()).filter(m => m.status === 'failed')).toHaveLength(2)
  })

  it('goes out at once when staff ask for it, and only once', async () => {
    sending()
    await w.signIn()
    service(() => new Response('{}', { status: 503 }))
    await write('ana@example.test')
    await flushEmails(w.db, w.app.config)
    const [mail] = (await w.api('GET', '/api/admin/emails')).data.rows
    const handed = service()
    const again = await w.api('POST', `/api/admin/emails/${mail.id}/requeue`)
    expect(again.data).toMatchObject({ id: mail.id, status: 'sent', error: null })
    await flushEmails(w.db, w.app.config, new Date(Date.now() + 86_400_000))
    expect(handed.map(h => h.to)).toEqual(['ana@example.test'])
    // one that has gone out already is sent as a copy, and stays as a record itself
    const copy = await w.api('POST', `/api/admin/emails/${mail.id}/requeue`)
    expect(copy.data.id).not.toBe(mail.id)
    expect(handed).toHaveLength(2)
  })

  it('does not hold up the emails written after it', async () => {
    sending()
    for (let i = 0; i < 6; i++) await write(`refused${i}@example.test`)
    service(() => new Response('{}', { status: 500 }))
    await flush(0); await flush(0)
    const handed = service()
    await write('ana@example.test')
    // the refused ones are due again by now, and there are more of them than one request takes along
    await flush(60)
    expect(handed[0].to).toBe('ana@example.test')
  })
})

describe('an email whose sending was cut off', () => {
  it('is nobody else’s for a few minutes, and then waits to be sent again', async () => {
    sending()
    service(() => new Promise<Response>(() => { /* the computer goes off here: no answer, and nothing after it */ }))
    await write('ana@example.test')
    void flush(0)
    await new Promise(r => setTimeout(r, 50))
    const handed = service()
    await flush(60)
    expect(handed).toEqual([])
    await flush(4 * 60)
    expect(handed.map(h => h.to)).toEqual(['ana@example.test'])
    expect((await rows())[0].status).toBe('sent')
    await flush(600)
    expect(handed).toHaveLength(1)
  })
})

describe('emails that wait', () => {
  it('are sent by the server itself, at the start and then again and again, until it is told to stop', async () => {
    sending()
    const handed = service(nth => new Response('{}', { status: nth === 1 ? 503 : 200 }))
    await write('ana@example.test')
    const end = keepSending(w.db, w.app.config, 20)
    try {
      await vi.waitFor(async () => expect((await rows())[0].error).toBe('the sending service answered 503'), 5_000)
      await w.db.run(sql`update emails set send_after = now() - interval '1 second'`)   // half a minute later
      await vi.waitFor(async () => expect((await rows())[0].status).toBe('sent'), 5_000)
    } finally { await end() }
    await write('ben@example.test')
    await new Promise(r => setTimeout(r, 100))
    expect(handed.map(h => h.to)).toEqual(['ana@example.test', 'ana@example.test'])
  })

  it('go out handful after handful while the service takes them, and use up no tries while it takes none', async () => {
    sending()
    for (let i = 0; i < 12; i++) await write(`guest${i}@example.test`)
    const refused = service(() => new Response('{}', { status: 500 }))
    await sendWaiting(w.db, w.app.config, AbortSignal.timeout(20_000))
    expect(refused).toHaveLength(5)
    const handed = service()
    await sendWaiting(w.db, w.app.config, AbortSignal.timeout(20_000))
    expect(handed).toHaveLength(7)   // the five that were refused have their own time to wait
    // and none at all once time is up
    await write('late@example.test')
    await sendWaiting(w.db, w.app.config, AbortSignal.abort())
    expect(handed).toHaveLength(7)
  })

  it('go along with the next email somebody causes', async () => {
    sending()
    const handed = service(nth => new Response('{}', { status: nth === 1 ? 503 : 200 }))
    await write('ana@example.test')
    await flushEmails(w.db, w.app.config, new Date(Date.now() - 60_000))
    expect((await pay(await start('11:00', 'ben@example.test'))).status).toBe(200)
    expect(handed.map(h => h.to)).toEqual(['ana@example.test', 'ben@example.test', 'ana@example.test'])
  })
})

describe('what a guest is told about their emails', () => {
  const told = async (token: string) => { const o = (await w.api('GET', `/api/orders/${token}`)).data; return o.voucher ? [o.mailed, o.voucher.mailed] : o.mailed }
  const gift = async (recipient_email: string) => {
    const made = await w.api('POST', '/api/voucher-orders', { run: w.slug, amount: 2500, buyer, locale: 'en', recipient_name: 'Friend', recipient_email, message: '' })
    expect((await pay(made.data.token)).data.status).toBe('paid')
    return made.data.token
  }

  it('is that nothing was sent when nothing can be, and sending again does not claim it either', async () => {
    expect((await w.api('GET', '/api/config')).data).toMatchObject({ mail: false })
    const token = await start('11:00', buyer.email)
    expect(await told(token)).toBe(false)
    expect((await pay(token)).data.mailed).toBe(false)
    expect(await told(await gift('friend@example.test'))).toEqual([false, false])
    expect((await w.api('POST', `/api/orders/${token}/resend`)).data).toMatchObject({ token, mailed: false })
    // once there is a service, only what is written from then on is sent
    sending()
    service()
    expect((await w.api('GET', '/api/config')).data).toMatchObject({ mail: true })
    expect(await told(token)).toBe(false)
    expect((await w.api('POST', `/api/orders/${token}/resend`)).data.mailed).toBe(true)
  })

  it('is that it was sent when it was, or will be', async () => {
    sending()
    service(() => new Response('{}', { status: 503 }))
    const token = await start('11:00', buyer.email)
    expect((await pay(token)).data.mailed).toBe(true)   // the service is out of breath: the server tries again by itself
    await w.db.run(sql`update emails set status = 'failed', send_after = null`)
    expect(await told(token)).toBe(false)
    service()
    expect((await w.api('POST', `/api/orders/${token}/resend`)).data.mailed).toBe(true)
    // practice mode keeps a gift voucher for somebody else, but sends the buyer's own
    expect([await told(await gift('friend@example.test')), await told(await gift(buyer.email.toUpperCase()))]).toEqual([[true, false], [true, true]])
  })

  it('is that nothing was sent to the eleventh person one visitor orders for in a day', async () => {
    sending()
    service()
    await w.db.run(sql`update runs set slot_capacity = 200`)
    const answers: boolean[] = []
    for (let i = 0; i < 11; i++) answers.push((await pay(await start('11:00', `person${i}@example.test`))).data.mailed)
    expect(answers).toEqual([...Array(10).fill(true), false])
  })
})

describe('a gift voucher', () => {
  const issue = (to: string) => w.api('POST', '/api/admin/ops/vouchers', { amount: 2500, currency: 'USD', recipient_name: 'Friend', recipient_email: to, message: 'Anything at all', reason: 'a prize', locale: 'en' })
  const kept = () => w.db.query<{ to_email: string; status: string; kept: boolean }>(sql`select to_email, status, send_after is null as kept from emails where kind = 'voucher' order by to_email, id`)

  it('has nothing behind it in practice mode, so from the back office it is really sent to nobody but the person who ordered it', async () => {
    const made = await w.api('POST', '/api/voucher-orders', { run: w.slug, amount: 2500, buyer, locale: 'en', recipient_name: 'Friend', recipient_email: 'a.stranger@example.org', message: 'Anything at all' })
    expect((await pay(made.data.token)).data.status).toBe('paid')
    sending()
    const handed = service()
    await w.signIn()
    expect((await issue('another.stranger@example.org')).status).toBe(200)
    expect(await kept()).toEqual([{ to_email: 'a.stranger@example.org', status: 'outbox', kept: true }, { to_email: 'another.stranger@example.org', status: 'outbox', kept: true }])
    // "queue it again" is no way round that, for one that was ordered or one that staff gave
    const again = async (to: string) => (await w.api('POST', `/api/admin/emails/${(await w.api('GET', `/api/admin/emails?to=${to}`)).data.rows[0].id}/requeue`)).data
    for (const to of ['a.stranger', 'another.stranger']) expect(await again(to), to).toMatchObject({ status: 'outbox', send_after: null })
    expect(handed).toEqual([])
    expect(await again(buyer.email)).toMatchObject({ status: 'sent' })
    expect(handed.map(h => h.to)).toEqual([buyer.email])
  })

  it('is not said to be sent in the receipt of its buyer: it may only be kept', async () => {
    for (const [locale, ready] of [['en', /^Your gift voucher is ready/], ['es', /^Tu tarjeta de regalo está lista/]] as const) {
      const made = await w.api('POST', '/api/voucher-orders', { run: w.slug, amount: 2500, buyer, locale, recipient_name: 'Friend', recipient_email: 'friend@example.org', message: '' })
      expect((await pay(made.data.token)).data.status).toBe('paid')
      const [m] = await w.db.query<{ subject: string; html: string; body_text: string }>(sql`select subject, html, body_text from emails where kind = 'voucher_receipt' and subject like ${'%' + made.data.number}`)
      expect(m.subject).toMatch(ready)
      expect(m.subject + m.html + m.body_text).not.toMatch(/on its way|been sent|en camino|ha enviado/)
    }
  })

  it('leaves its buyer the same receipt when staff send that again to a corrected address, and no word of a visit. The voucher is then found by the right address', async () => {
    const made = await w.api('POST', '/api/voucher-orders', { run: w.slug, amount: 2500, buyer, locale: 'en', recipient_name: 'Friend', recipient_email: 'friend@example.test', message: '' })
    await pay(made.data.token)
    await w.signIn()
    const [{ id }] = await w.db.query<{ id: string }>(sql`select id from orders`)
    expect((await w.api('POST', `/api/admin/orders/${id}/resend`, { email: 'right@example.test' })).status).toBe(200)
    const [first, again] = await w.db.query<{ to_email: string; kind: string; subject: string; html: string; body_text: string }>(sql`select to_email, kind, subject, html, body_text from emails where kind <> 'voucher' order by created_at, id`)
    expect(again).toEqual({ ...first, to_email: 'right@example.test' })
    expect(again.html).toContain('>Your gift voucher for friend@example.test</h1>')
    const found = async (q: string) => (await w.api('POST', '/api/admin/ops/vouchers/find', { q })).data.total
    expect([await found('right@example.test'), await found(buyer.email)]).toEqual([1, 0])
  })

  it('is for the corrected address too when the buyer bought it for themselves, and for nobody in particular when the box office did not ask', async () => {
    await w.signIn()
    const receipt = async (who: object) => {
      const { order } = (await w.api('POST', '/api/staff/voucher-sales', { run_id: w.runId, amount: 2500, ...who, tenders: [{ type: 'card_terminal' }] })).data
      await w.db.run(sql`delete from emails`)
      const sent = await w.api('POST', `/api/staff/orders/${order.id}/resend`, { email: 'Right@Example.test' })
      expect(sent.status, JSON.stringify(sent.data)).toBe(200)
      return (await w.db.query<{ html: string }>(sql`select html from emails`)).map(m => /<h1[^>]*>([^<]*)</.exec(m.html)![1])
    }
    expect(await receipt({ buyer })).toEqual(['Your gift voucher for right@example.test'])
    expect(await receipt({})).toEqual(['Your gift voucher is ready'])
  })

  it('reaches the person it is for once practice mode is off', async () => {
    sending()
    w.app.config.practice = false
    const handed = service()
    await w.signIn()
    expect((await issue('friend@example.org')).status).toBe(200)
    expect(handed.map(h => h.to)).toEqual(['friend@example.org'])
  })
})

describe('the email with the tickets', () => {
  const offers = async () => (await w.db.query<{ html: string }>(sql`select html from emails where kind = 'confirmation' order by created_at, id`)).map(m => m.html.includes('Need a different time?'))

  it('offers another time only while the guest can still choose one', async () => {
    const early = await start('11:00', buyer.email)
    await pay(early)
    expect(await offers()).toEqual([true])
    w.setNow('2027-03-10T12:00:00Z')   // 23 hours before the visit, and the order's page offers it no more either
    expect((await w.api('GET', `/api/orders/${early}`)).data.can_move).toBe(false)
    await pay(await start('11:00', buyer.email))
    await w.api('POST', `/api/orders/${early}/resend`)
    expect(await offers()).toEqual([true, false, false])
  })

  it('offers none either once somebody has gone in, as the order\'s page does', async () => {
    const token = await start('11:00', buyer.email)
    await pay(token)
    await w.db.run(sql`update tickets set status = 'used', used_at = now()`)
    expect((await w.api('GET', `/api/orders/${token}`)).data.can_move).toBe(false)
    await w.api('POST', `/api/orders/${token}/resend`)
    expect(await offers()).toEqual([true, false])
  })
})

describe('every email to a guest', () => {
  const PRACTICE = { en: 'Practice mode: this is an example. No real ticket was sold and no money moved.', es: 'Modo de práctica: esto es un ejemplo. No se vendió ninguna entrada real ni se movió dinero.' }
  /** one of each kind */
  async function all(locale: Locale, practice: boolean): Promise<Mail[]> {
    const site = 'https://tickets.example.test', to = { email: buyer.email, locale, token: 'x'.repeat(32) }, name = { en: 'Adult', es: 'Adulto' }
    const company = { name: 'Example Company', postal_address: '9 Sample Road, Springfield', support_email: 'help@sample.example', privacy_url: 'https://sample.example/privacy' }
    const pricing = { currency: 'USD', lines: [{ kind: 'ticket' as const, id: 'a', code: 'adult', name, qty: 1, unit: 2000, total: 2000, admits: 1 }], subtotal: 2000, discount: 0, promo: null, fees: 200, tax: 220, tax_mode: 'added' as const, tax_rate_bps: 1000, tax_label: { en: 'amusement tax', es: 'impuesto de espectáculos' }, total: 2420, places: 1 }
    const order: MailOrder = { number: 'ABCD-2345', token: to.token, locale, currency: 'USD', country: 'US', kind: 'tickets', buyer_name: buyer.name, buyer_email: buyer.email, exhibition: 'Test Show', venue: 'Test Hall', city: 'Testville', address: 'Old Town, Testville', access: 'timed', visit_date: '2027-03-11', visit_time: '11:00', pricing, tickets: [{ code: 'T-1', label: name, admits: 1 }], has_photos: true, can_move: true }
    const group = { reference: 'GRP-1', contact_email: buyer.email, locale, group_name: 'Example School', size: 12 }
    return [
      orderConfirmation(order, site, practice), orderMoved(order, site, practice), orderRefunded(order, 2420, true, site, practice), orderRefunded({ ...order, kind: 'voucher' }, 0, true, site, practice, false), voucherReceipt(order, 'Friend', site, practice), groupReceived({ ...group, exhibition: 'Test Show' }, practice),
      findTickets(buyer.email, locale, [{ number: order.number, token: to.token, exhibition: 'Test Show', visit_date: '2027-03-11' }], site, practice), findTickets(buyer.email, locale, [], site, practice),
      voucherGift({ code: 'GIFT-1', amount: 2500, currency: 'USD', country: 'US', locale, from: buyer.name, to_name: 'Friend', to_email: 'friend@example.test', message: null, title: 'Gift of a test' }, site, practice),
      newsConfirm(to, company, site, practice), ticketsOnSale(to, { show: 'Test Show', opens: null, venue: 'Test Hall', city: 'Testville', company, href: site }, site, practice),
      groupQuote({ ...group, preferred_date: null, preferred_time: null, price_per_head: 900, message: null }, await runById(w.db, w.orgId, w.runId), practice),
    ]
  }

  it('begins by saying so in practice mode, also in the plain version that some mail programs and watches show', async () => {
    for (const locale of ['en', 'es'] as const) for (const practice of [true, false]) for (const mail of await all(locale, practice)) {
      const plain = mail.html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
      expect([mail.text.startsWith(`${PRACTICE[locale]}\n\n`), plain.startsWith(PRACTICE[locale])], `${mail.kind} ${locale}`).toEqual([practice, practice])
      expect(mail.text.split(PRACTICE[locale]), mail.kind).toHaveLength(practice ? 2 : 1)
    }
  })

  it('comes under the name the shop has on its pages, and nothing in the table of what was paid begins small', async () => {
    const mails = [...await all('en', false), ...await all('es', false)]
    for (const { kind, html, text } of mails) {
      const shop = translate(html.includes('lang="es"') ? 'es' : 'en', 'app.name')
      expect(html.replace(/<[^>]*>/g, '').trim(), kind).toMatch(new RegExp(`^imagine\\. ${shop}\\n`))
      expect(html, kind).not.toMatch(/imagination station/i)
      expect(html + text, kind).not.toMatch(/\bbolet[oa]s?\b|cargos? por servicio|celular|móvil/i)   // the shop says entradas, gastos de gestión and teléfono
    }
    expect(loadConfig({}).email.from).toMatch(/^imagine tickets </)
    // the tab while a page is loading, and what a chat shows of a link to it
    expect(readFileSync(new URL('../web/index.html', import.meta.url), 'utf8')).toContain('<title>imagine tickets</title>')
    expect(mails[0].html).toContain('<td>Amusement tax</td>')
    expect(mails.find(m => m.kind === 'confirmation' && m.html.includes('lang="es"'))!.html).toContain('<td>Impuesto de espectáculos</td>')
  })
})

describe('switching real email on', () => {
  it('sends what is written from then on, and never what was kept before', async () => {
    const handed = service()
    // people try the site with whatever address comes to mind while nothing is sent
    expect((await pay(await start('11:00', 'someone.else@example.org'))).status).toBe(200)
    await w.api('POST', '/api/find', { email: 'a.stranger@example.org', locale: 'en' })
    expect(handed).toEqual([])

    sending()
    expect((await pay(await start('11:30', 'first.real.guest@example.com'))).status).toBe(200)
    expect(handed.map(h => h.to)).toEqual(['first.real.guest@example.com'])
    for (const later of [600, 86_400, 30 * 86_400]) await flushEmails(w.db, w.app.config, new Date(Date.now() + later * 1000))
    expect(handed).toHaveLength(1)
    expect(await rows()).toEqual([
      { to_email: 'a.stranger@example.org', status: 'outbox', error: null },
      { to_email: 'first.real.guest@example.com', status: 'sent', error: null },
      { to_email: 'someone.else@example.org', status: 'outbox', error: null },
    ])
  })

  it('and off again keeps what is still waiting', async () => {
    sending()
    service(() => new Response('{}', { status: 500 }))
    await write('ana@example.test')
    await flush(0)
    sending(false)
    await flush(1)
    sending()
    const handed = service()
    await flush(86_400)
    expect(handed).toEqual([])
  })
})
