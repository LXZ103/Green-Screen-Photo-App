// Requests no screen of ours sends on purpose, but a phone, a file or a slow line can: each gets an answer in words, and none of them is "our side".
import { createServer } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { format } from 'node:util'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { sql } from '../server/db/index'
import { errorResponse, HttpError } from '../server/lib/http'
import { sendResponse, toRequest } from '../server/lib/nodehttp'
import { buyer, makeWorld, type World } from './helpers'

let w: World
beforeEach(async () => { w = await makeWorld() })

describe('text with a character that cannot be kept', () => {
  const gift = (message: string, name = 'Example Guest') => w.api('POST', '/api/voucher-orders', { run: w.slug, amount: 2500, buyer: { name, email: 'guest@example.com' }, locale: 'en', recipient_name: 'Friend', recipient_email: 'friend@example.com', message })

  it('is refused, wherever it stands: half an emoji is what is left when a field cuts a long text off', async () => {
    const long = 'Happy birthday '.repeat(8) + '\u{1F382}'
    const cut = long.slice(0, -1)
    for (const text of [cut, '\uDF82 cake', 'a\u0000b']) {
      for (const no of [await gift(text), await gift('Enjoy', text)]) expect([no.status, no.data.error?.code]).toEqual([400, 'bad_text'])
      expect((await w.api('POST', '/api/find', { email: 'guest@example.com', locale: 'en', [text]: 1 })).data.error?.code).toBe('bad_text')
    }
    expect(await w.db.query(sql`select id from orders`)).toHaveLength(0)
    // a whole one is a character like any other
    const ok = await gift(long, 'Zo\u00EB \u{1F469}\u200D\u{1F680}')
    expect(ok.data.buyer.name).toBe('Zo\u00EB \u{1F469}\u200D\u{1F680}')
    expect((await w.db.one<{ meta: { message: string } }>(sql`select meta from order_items`))!.meta.message).toBe(long)
  })
})

describe('a number that is bigger than can be kept', () => {
  it('is refused, and nothing is changed', async () => {
    await w.signIn()
    const code = (await w.api('POST', '/api/staff/voucher-sales', { run_id: w.runId, amount: 5000, tenders: [{ type: 'cash', tendered: 5000 }] })).data.order.view.voucher.code
    const sale = (await w.api('POST', '/api/staff/sales', { run_id: w.runId, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty: 1 }], tenders: [{ type: 'voucher', code }] })).data.order
    await w.db.run(sql`update vouchers set balance = 2147483000 where code = ${code}`)
    const no = await w.api('POST', `/api/staff/orders/${sale.id}/refund`, { kind: 'full', reason: 'could not come' })
    expect([no.status, no.data.error?.code]).toEqual([400, 'too_much'])
    expect((await w.api('GET', `/api/staff/orders/${sale.id}`)).data.view).toMatchObject({ status: 'paid', refunded: 0 })
  })
})

describe('a request that is too big', () => {
  it('is answered after it has been read, so that whoever is still sending gets to see why', async () => {
    const server = createServer((req, res) => { void toRequest(req, 0).then(() => res.end(), e => { if (e instanceof HttpError) return sendResponse(res, errorResponse(e)) }) })
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
    try {
      const body = Buffer.alloc(8_000_000, 'x')
      const said = await new Promise<string>((done, fail) => {
        let text = ''
        const socket = connect((server.address() as AddressInfo).port, '127.0.0.1')
        socket.on('data', d => { text += d }).on('error', fail).on('close', () => done(text)).pause()
        socket.write(`POST /api/quote HTTP/1.1\r\nhost: localhost\r\ncontent-type: application/json\r\ncontent-length: ${body.length}\r\nconnection: close\r\n\r\n`)
        // it looks for an answer once everything is sent, as most do
        socket.write(body, e => { if (!e) socket.resume() })
      })
      expect(said).toMatch(/^HTTP\/1\.1 413 /)
      expect(said).toContain('too_big')
    } finally { server.close() }
  })
})

describe('a request that breaks on our side', () => {
  it('is in the server’s log with its reason, but without the links of a guest and what they typed', async () => {
    const { token } = (await w.api('POST', '/api/orders', { run: w.slug, access: 'open', tickets: [{ id: w.ids.flex, qty: 1 }], addons: [], buyer, locale: 'en' })).data, link = 'k7'.repeat(16)
    const words = (await w.api('GET', '/api/config')).data.waiting.en.id
    await w.db.run(sql`update runs set status = 'draft', announced = true, starts_on = '2027-05-01', ends_on = '2027-08-31'`)
    for (const table of ['payments', 'news', 'waiting']) await w.db.run(sql`alter table ${sql.raw(table)} rename to ${sql.raw(`${table}_gone`)}`)
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const broken = [await w.api('GET', `/api/orders/${token}`), await w.api('GET', `/api/news/${link}`), await w.api('POST', '/api/waiting', { run: w.slug, email: buyer.email, locale: 'en', words })]
      expect(broken.map(r => r.status)).toEqual([500, 500, 500])
      const log = said.mock.calls.map(c => format(...c)).join('\n')   // as the console prints it
      for (const part of ['GET /api/orders/:token', 'GET /api/news/:token', 'POST /api/waiting', 'relation "payments" does not exist', 'relation "news" does not exist', 'relation "waiting" does not exist']) expect(log).toContain(part)
      for (const secret of [token, link, buyer.email, buyer.name]) expect(log).not.toContain(secret)
    } finally { said.mockRestore() }
  })
})
