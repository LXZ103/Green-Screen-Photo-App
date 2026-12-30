// Emails that many people get at once, to a waiting list, beside the ones a guest needs: what goes first, how many leave in a day, and what
// happens when the sending service has had enough. Nothing leaves this computer: globalThis.fetch is a stand-in for the service.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sql } from '../server/db/index'
import { flushEmails, queueEmails, sendWaiting } from '../server/domain/emails'
import { buyer, makeWorld, type World } from './helpers'

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

let w: World
beforeEach(async () => {
  w = await makeWorld()
  w.app.config.email = { provider: 'resend', resendKey: 'not-a-real-key', from: 'tickets <tickets@example.test>', bulkADay: 60 }
})

/** the service: writes down whom it is handed an email for, and answers as told */
function service(answer: (nth: number, to: string) => Response = () => new Response('{"id":"x"}')): string[] {
  const handed: string[] = []
  globalThis.fetch = (async (url: string, init: { body: string }) => {
    if (!String(url).startsWith('https://api.resend.com/')) throw new Error('unexpected request to ' + url)
    const to = JSON.parse(init.body).to[0] as string
    handed.push(to)
    return answer(handed.length, to)
  }) as unknown as typeof fetch
  return handed
}
const says = (status: number, name: string) => () => new Response(JSON.stringify({ statusCode: status, name, message: 'in words' }), { status })

const write = (kind: 'on_sale' | 'confirmation', ...to: string[]) => queueEmails(w.db, w.orgId, to.map(t => ({ to: t, subject: `about ${kind}`, html: '<p>Hello</p>', text: 'Hello', kind })))
const list = (n: number, name = 'waits') => Array.from({ length: n }, (_, i) => `${name}${i}@example.test`)
/** the server's own round at that moment: handful after handful, as long as it is worth it */
async function round(at: string): Promise<void> { while (await flushEmails(w.db, w.app.config, new Date(at), { bulk: true })) { /* the next handful */ } }
const rows = () => w.db.query<{ to_email: string; kind: string; status: string; error: string | null; attempts: number; send_after: Date | null }>(sql`select to_email, kind, status, error, attempts, send_after from emails order by kind, id`)
const count = async (status: string, kind = 'on_sale') => (await rows()).filter(r => r.status === status && r.kind === kind).length

describe('emails to a waiting list', () => {
  it('wait until every other email has gone, also when they were written first', async () => {
    const handed = service()
    await write('on_sale', ...list(4))
    await write('confirmation', ...list(7, 'guest'))
    await round('2027-03-10T09:00:00Z')
    expect(handed).toHaveLength(11)
    expect(handed.slice(0, 7).sort()).toEqual(list(7, 'guest'))
    expect(handed.slice(7).sort()).toEqual(list(4))
  })

  it('are never sent by what a guest or staff do, only by the server’s own rounds', async () => {
    const handed = service()
    await write('on_sale', ...list(3))
    const started = await w.api('POST', '/api/orders', { run: w.slug, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty: 1 }], addons: [], buyer, locale: 'en' })
    expect((await w.api('POST', `/api/orders/${started.data.token}/pay`, { outcome: 'approve' })).data).toMatchObject({ status: 'paid', mailed: true })
    await w.api('POST', '/api/find', { email: buyer.email, locale: 'en' })
    await w.signIn()
    const [mail] = (await w.api('GET', '/api/admin/emails?kind=confirmation')).data.rows
    expect((await w.api('POST', `/api/admin/emails/${mail.id}/requeue`)).data.status).toBe('sent')
    expect(handed).toEqual([buyer.email, buyer.email, buyer.email])
    expect(await count('outbox')).toBe(3)
    await sendWaiting(w.db, w.app.config, AbortSignal.timeout(20_000))
    expect(handed.slice(3).sort()).toEqual(list(3))
  })

  it('leave only so many in a day, whoever sends them, and the rest go on the days after', async () => {
    w.app.config.email.bulkADay = 7
    const handed = service()
    await write('on_sale', ...list(18))
    // two rounds at the same moment: a second copy of the app, or the daily call beside a server
    await Promise.all([round('2027-03-10T09:00:00Z'), round('2027-03-10T09:00:00Z')])
    expect([handed.length, await count('sent'), await count('outbox')]).toEqual([7, 7, 11])
    await round('2027-03-10T23:59:59Z')
    expect(handed).toHaveLength(7)
    await round('2027-03-11T00:00:00Z')   // the sending service's day begins at midnight UTC
    expect(handed).toHaveLength(14)
    await round('2027-03-12T09:00:00Z')
    expect(handed).toHaveLength(18)
    expect(new Set(handed).size).toBe(18)
    // tickets are not counted, and not held back by it
    await write('confirmation', ...list(9, 'guest'))
    await round('2027-03-12T09:00:01Z')
    expect(await count('sent', 'confirmation')).toBe(9)
  })

  it('are not sent at all when their number for a day is 0', async () => {
    w.app.config.email.bulkADay = 0
    const handed = service()
    await write('on_sale', ...list(2))
    await round('2027-03-10T09:00:00Z')
    expect([handed, await count('outbox')]).toEqual([[], 2])
  })

  it('are counted for the day while somebody is handing them over', async () => {
    w.app.config.email.bulkADay = 5
    await write('on_sale', ...list(10))
    // the computer goes off while the first five are under way: nobody knows whether they arrived
    globalThis.fetch = (() => new Promise<Response>(() => { /* no answer, and nothing after it */ })) as unknown as typeof fetch
    void flushEmails(w.db, w.app.config, new Date('2027-03-10T09:00:00Z'), { bulk: true })
    await new Promise(r => setTimeout(r, 100))
    const handed = service()
    await round('2027-03-10T09:01:00Z')
    expect(handed).toEqual([])
    // after three minutes they are simply waiting again
    await round('2027-03-10T09:04:00Z')
    expect(handed).toHaveLength(5)
  })

  it('lose their address and their words the moment they are sent, and no other email does', async () => {
    service((_nth, to) => new Response('{}', { status: to === 'waits1@example.test' ? 503 : 200 }))
    await write('on_sale', ...list(2))
    await write('confirmation', 'guest0@example.test')
    await round('2027-03-10T09:00:00Z')
    const all = await w.db.query(sql`select kind, status, to_email, subject, html, body_text from emails order by kind, status`)
    expect(all).toEqual([
      { kind: 'confirmation', status: 'sent', to_email: 'guest0@example.test', subject: 'about confirmation', html: '<p>Hello</p>', body_text: 'Hello' },
      // one that has not gone still needs them
      { kind: 'on_sale', status: 'outbox', to_email: 'waits1@example.test', subject: 'about on_sale', html: '<p>Hello</p>', body_text: 'Hello' },
      { kind: 'on_sale', status: 'sent', to_email: '', subject: 'about on_sale', html: '', body_text: '' },
    ])
  })

  it('go on after an address the service refuses for good', async () => {
    const handed = service((_nth, to) => new Response('{}', { status: to.startsWith('wrong') ? 422 : 200 }))
    await write('on_sale', ...list(5, 'wrong'))
    await w.db.run(sql`update emails set created_at = created_at - interval '1 minute'`)
    await write('on_sale', ...list(6))
    await round('2027-03-10T09:00:00Z')
    expect(handed).toHaveLength(11)
    expect([await count('failed'), await count('sent')]).toEqual([5, 6])
  })
})

describe('a sending service whose number for the day is used up', () => {
  const FULL = "the sending service's limit for today is used up"

  it('costs no email a try, and everything goes out after midnight UTC', async () => {
    const refused = service(says(429, 'daily_quota_exceeded'))
    await write('confirmation', ...list(8, 'guest'))
    await write('on_sale', ...list(3))
    await round('2027-03-10T21:15:00Z')
    expect(refused).toHaveLength(5)   // one handful was enough to know
    const waiting = await rows()
    expect(waiting.every(r => r.status === 'outbox' && r.attempts === 0 && r.send_after!.toISOString() === '2027-03-11T00:05:00.000Z')).toBe(true)
    // staff see why a guest's tickets are late. An email to a waiting list was not refused, it only waits for its turn
    expect(waiting.map(r => r.error)).toEqual([...Array(8).fill(FULL), ...Array(3).fill(null)])
    // nothing more is tried that day, by nobody
    const handed = service()
    await round('2027-03-10T21:16:00Z'); await round('2027-03-11T00:04:59Z')
    expect(handed).toEqual([])
    await round('2027-03-11T00:05:00Z')
    expect(handed).toHaveLength(11)
    expect((await rows()).every(r => r.status === 'sent' && r.error === null)).toBe(true)
  })

  it('never marks a guest’s tickets as failed, however many days it lasts', async () => {
    service(says(429, 'daily_quota_exceeded'))
    await write('confirmation', 'guest0@example.test')
    for (let day = 10; day < 20; day++) for (const time of ['00:05', '09:00', '18:30']) await round(`2027-03-${day}T${time}:00Z`)
    expect(await rows()).toMatchObject([{ status: 'outbox', attempts: 0, error: FULL }])
    // a refusal of another kind counts as before
    service(says(500, 'internal_server_error'))
    await round('2027-03-20T00:05:00Z')
    expect(await rows()).toMatchObject([{ status: 'outbox', attempts: 1, error: 'the sending service answered 500' }])
  })

  it('takes the first of an email that was tried before for what it is', async () => {
    service(says(503, 'service_unavailable'))
    await write('confirmation', 'guest0@example.test')
    await round('2027-03-10T09:00:00Z')
    service(says(429, 'daily_quota_exceeded'))
    await round('2027-03-10T09:10:00Z')
    expect(await rows()).toMatchObject([{ status: 'outbox', attempts: 1, error: FULL }])
  })

  it('waits for the first of the next month when the month is used up', async () => {
    const refused = service(says(429, 'monthly_quota_exceeded'))
    await write('confirmation', 'guest0@example.test')
    await round('2027-12-10T09:00:00Z')
    expect(await rows()).toMatchObject([{ status: 'outbox', attempts: 0, error: "the sending service's limit for this month is used up" }])
    await round('2027-12-31T23:59:00Z')
    expect(refused).toHaveLength(1)
    const handed = service()
    await round('2028-01-01T00:05:00Z')
    expect(handed).toEqual(['guest0@example.test'])
  })

  it('is not what any other 429 says: that is a try, and the next one comes soon', async () => {
    for (const answer of [says(429, 'rate_limit_exceeded'), () => new Response('too many requests', { status: 429 }), says(403, 'daily_quota_exceeded')]) {
      await w.db.run(sql`delete from emails`)
      const handed = service(answer)
      await write('confirmation', ...list(6, 'guest'))
      await round('2027-03-10T09:00:00Z')
      expect(handed).toHaveLength(5)
      const after = await rows()
      expect(after.filter(r => r.attempts === 1 && /^the sending service answered 4\d\d$/.test(r.error!) && r.send_after!.toISOString() === '2027-03-10T09:00:30.000Z')).toHaveLength(5)
      expect(after.filter(r => r.attempts === 0 && r.error === null)).toHaveLength(1)
    }
  })
})

describe('sending again from the back office', () => {
  const again = async (id: string) => w.api('POST', `/api/admin/emails/${id}/requeue`)
  beforeEach(() => w.signIn())

  it('is refused for an email whose address was deleted, and changes nothing', async () => {
    service()
    const [id] = await write('on_sale', 'waits0@example.test')
    await round('2027-03-10T09:00:00Z')
    expect((await w.api('GET', `/api/admin/emails/${id}`)).data).toMatchObject({ to_email: '', html: '', body_text: '', status: 'sent', kind: 'on_sale' })
    const r = await again(id)
    expect([r.status, r.data.error.message]).toEqual([409, 'this email is gone: we deleted the address after sending it.'])
    expect(await rows()).toHaveLength(1)
    expect(await w.db.query(sql`select action from audit_log where action = 'email.queued_again'`)).toEqual([])
  })

  it('tries the same one again when it has not gone, never a copy of it', async () => {
    service(() => new Response('{}', { status: 422 }))
    const [id] = await write('on_sale', 'waits0@example.test')
    await round('2027-03-10T09:00:00Z')
    expect(await rows()).toMatchObject([{ status: 'failed' }])
    const handed = service(), r = await again(id)
    expect([r.status, r.data]).toMatchObject([200, { id, status: 'outbox', error: null }])   // what was said about it the last time is over
    expect(handed).toEqual([])   // it takes its turn like the others
    await sendWaiting(w.db, w.app.config, AbortSignal.timeout(20_000))
    expect([handed, (await rows()).map(m => [m.status, m.to_email])]).toEqual([['waits0@example.test'], [['sent', '']]])
  })
})
