import { beforeEach, describe, expect, it } from 'vitest'
import type { DoorBoard, DoorFind } from '../shared/api-door'
import { sql } from '../server/db/index'
import { seedOne } from '../server/db/seed/index'
import { createStaff } from '../server/domain/auth'
import { saveFeverOrders } from '../server/domain/fever'
import { refundOrder } from '../server/domain/orders'
import type { Role } from '../server/lib/http'
import { newId } from '../server/lib/ids'
import { buyer, FIXTURE, makeWorld, type World } from './helpers'

// The world starts on Wednesday 10 March 2027 at 09:00, in a venue on UTC that opens 10:00 to 18:00
// with an entry time every 30 minutes for 5 people. Guests may come 15 minutes early and 30 minutes after their entry time ends.

let w: World
beforeEach(async () => { w = await makeWorld() })

const TODAY = '2027-03-10'
const TOMORROW = '2027-03-11'
type Call = World['api']

/** buys and pays through the store, the way a guest does; answers with the paid order and its tickets */
async function buy(w: World, body: Record<string, unknown>) {
  const started = await w.api('POST', '/api/orders', { run: w.slug, addons: [], buyer, locale: 'en', ...body }, { cookie: '' })
  if (started.status !== 200) throw new Error('the order did not start: ' + JSON.stringify(started.data))
  const paid = await w.api('POST', `/api/orders/${started.data.token}/pay`, { outcome: 'approve' }, { cookie: '' })
  if (paid.status !== 200) throw new Error('the order was not paid: ' + JSON.stringify(paid.data))
  return paid.data as { number: string; token: string; tickets: { code: string; admits: number }[] }
}
const timed = (w: World, date: string, time: string, tickets: { id: string; qty: number }[], extra: Record<string, unknown> = {}) => buy(w, { access: 'timed', date, time, tickets, ...extra })
const adult = (w: World, qty = 1) => [{ id: w.ids.adult, qty }]

const scan = (call: Call, w: World, code: string, extra: Record<string, unknown> = {}) => call('POST', '/api/door/scan', { code, run_id: w.runId, ...extra })
const board = async (w: World, query = ''): Promise<DoorBoard> => (await w.api('GET', `/api/door/board?run_id=${w.runId}${query}`)).data
const find = async (w: World, q: string): Promise<DoorFind> => (await w.api('POST', '/api/door/find', { run_id: w.runId, q })).data
const ticketId = async (w: World, code: string) => (await w.db.one<{ id: string }>(sql`select id from tickets where code = ${code}`))!.id
const statusOf = async (w: World, code: string) => (await w.db.one<{ status: string }>(sql`select status from tickets where code = ${code}`))!.status

/** another member of staff with their own sign-in, next to the owner the world signs in as */
async function staffMember(w: World, role: Role, name: string): Promise<Call> {
  const email = `${name.toLowerCase()}@example.test`, password = 'a-long-test-password'
  await createStaff(w.db, w.orgId, { email, name, role, password })
  const res = await w.app.fetch(new Request('http://test/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) }), { ip: '10.0.0.9' })
  if (res.status !== 200) throw new Error('sign-in failed for ' + name)
  const cookie = res.headers.getSetCookie()[0].split(';')[0]
  return (method, path, body, headers = {}) => w.api(method, path, body, { ...headers, cookie })
}

/** a second exhibition in the same company: the fixture again under another name */
async function otherShow(w: World) {
  const runId = await seedOne(w.db, w.orgId, { ...FIXTURE, slug: 'other-show', name: 'Other Show', short: 'Other' }, 1, new Date('2027-03-10T09:00:00Z'))
  const slug = 'other-show-testville'
  const detail = (await w.api('GET', `/api/runs/${slug}`)).data
  return { runId, slug, adult: detail.tickets.find((t: any) => t.code === 'adult').id as string }
}

describe('scanning a ticket', () => {
  beforeEach(() => w.signIn())

  it('lets a valid ticket in once, and refuses it the second time with when and by whom', async () => {
    const order = await timed(w, TODAY, '11:00', adult(w))
    const code = order.tickets[0].code
    w.setNow('2027-03-10T11:05:00Z')
    const first = await scan(w.api, w, code)
    expect(first.status).toBe(200)
    expect(first.data).toMatchObject({ result: 'ok', reason: 'admitted', message: 'admit one' })
    expect(first.data.ticket).toMatchObject({ code, status: 'used', admits: 1, access: 'timed', visit_date: TODAY, visit_time: '11:00', order_number: order.number, holder_name: 'Example Guest', used_at: '2027-03-10T11:05:00.000Z' })

    w.setNow('2027-03-10T11:40:00Z')
    const second = await scan(w.api, w, code)
    expect(second.status).toBe(200)
    expect(second.data).toMatchObject({ result: 'reject', reason: 'already_used' })
    expect(second.data.ticket).toMatchObject({ status: 'used', used_at: '2027-03-10T11:05:00.000Z', used_by: 'Owner' })
    expect(second.data.message).toContain('11:05 am')
    expect(second.data.message).toContain('owner')
    // the ticket is still the first scan's: the second changed nothing
    expect((await w.db.one<{ used_at: Date }>(sql`select used_at from tickets where code = ${code}`))!.used_at.toISOString()).toBe('2027-03-10T11:05:00.000Z')
  })

  it('says how many people a family ticket lets in', async () => {
    const order = await timed(w, TODAY, '11:00', [{ id: w.ids.family, qty: 1 }])
    w.setNow('2027-03-10T11:00:00Z')
    const r = await scan(w.api, w, order.tickets[0].code)
    expect(r.data).toMatchObject({ result: 'ok', message: 'admit 4', ticket: { admits: 4, label: { en: 'Family' } } })
  })

  it('lets in exactly one when the same ticket is scanned twice at the same moment', async () => {
    const order = await timed(w, TODAY, '11:00', adult(w, 2))
    w.setNow('2027-03-10T11:00:00Z')
    const [a, b] = await Promise.all([scan(w.api, w, order.tickets[0].code), scan(w.api, w, order.tickets[0].code)])
    expect([a.data.result, b.data.result].sort()).toEqual(['ok', 'reject'])
    expect([a.data.reason, b.data.reason].sort()).toEqual(['admitted', 'already_used'])

    // two doors and a crowd of scanners, all on the other ticket
    const dana = await staffMember(w, 'door', 'Dana')
    const many = await Promise.all(Array.from({ length: 8 }, (_, i) => scan(i % 2 ? dana : w.api, w, order.tickets[1].code)))
    expect(many.filter(r => r.data.result === 'ok')).toHaveLength(1)
    expect(many.filter(r => r.data.reason === 'already_used')).toHaveLength(7)
    const winner = many.find(r => r.data.result === 'ok')!
    for (const r of many.filter(r => r !== winner)) expect(r.data.ticket.used_at).toBe(winner.data.ticket.used_at)
    expect(await w.db.query(sql`select id from checkins where result = 'admitted'`)).toHaveLength(2)
  })

  it('refuses a cancelled ticket', async () => {
    const order = await timed(w, TODAY, '11:00', adult(w))
    const row = await w.db.one<{ id: string }>(sql`select id from orders where number = ${order.number}`)
    await refundOrder(w.db, row!.id, { reason: 'changed their mind' }, { now: new Date('2027-03-10T09:30:00Z'), actor: 'test', baseUrl: 'http://test', practice: true, holdMinutes: 10 })
    w.setNow('2027-03-10T11:00:00Z')
    const r = await scan(w.api, w, order.tickets[0].code)
    expect(r.data).toMatchObject({ result: 'reject', reason: 'void', message: 'this ticket was cancelled', ticket: { status: 'void' } })
    // not even when staff insist
    expect((await scan(w.api, w, order.tickets[0].code, { confirm: true })).data.result).toBe('reject')
  })

  it('refuses a ticket made in practice mode once that is off, and says why', async () => {
    const order = await timed(w, TODAY, '11:00', adult(w, 3))
    const [a, b, c] = order.tickets.map(t => t.code)
    w.setNow('2027-03-10T11:00:00Z')
    expect((await scan(w.api, w, a)).data.result).toBe('ok')   // that is what practice is for
    w.app.config.practice = false
    for (const code of [a, b]) {
      expect((await scan(w.api, w, code, { confirm: true })).data, code).toMatchObject({ result: 'reject', reason: 'void', message: 'this ticket was made in practice mode: nobody paid for it' })
    }
    expect(await statusOf(w, b)).toBe('valid')
    // one that was really paid for gets in, and so does a partner's, which has no order here
    await w.db.run(sql`update orders set practice = false where number = ${order.number}`)
    expect((await scan(w.api, w, b)).data.result).toBe('ok')
    await w.db.run(sql`update orders set practice = true where number = ${order.number}`)
    await w.db.run(sql`update tickets set order_id = null where code = ${c}`)
    expect((await scan(w.api, w, c)).data.result).toBe('ok')
  })

  it('refuses a ticket for another exhibition, and leaves it good for its own', async () => {
    const other = await otherShow(w)
    const here = await timed(w, TODAY, '11:00', adult(w))
    const there = await buy(w, { run: other.slug, access: 'timed', date: TODAY, time: '11:00', tickets: [{ id: other.adult, qty: 1 }] })
    w.setNow('2027-03-10T11:00:00Z')

    const wrong = await scan(w.api, w, here.tickets[0].code, { run_id: other.runId })
    expect(wrong.data).toMatchObject({ result: 'reject', reason: 'wrong_exhibition', ticket: { status: 'valid' } })
    expect(wrong.data.message).toContain('test show')
    expect((await scan(w.api, w, here.tickets[0].code, { run_id: other.runId, confirm: true })).data.reason).toBe('wrong_exhibition')
    const alsoWrong = await scan(w.api, w, there.tickets[0].code)
    expect(alsoWrong.data).toMatchObject({ result: 'reject', reason: 'wrong_exhibition' })
    expect(alsoWrong.data.message).toContain('other show')

    expect((await scan(w.api, w, here.tickets[0].code)).data.result).toBe('ok')
    expect((await scan(w.api, w, there.tickets[0].code, { run_id: other.runId })).data.result).toBe('ok')
  })

  it('refuses a code that is not one of ours', async () => {
    const r = await scan(w.api, w, 'https://example.com/menu')
    expect(r.data).toMatchObject({ result: 'reject', reason: 'not_found', ticket: null })
  })

  it('says so when the code is the order\'s own, the one beside the photo packages', async () => {
    const order = await timed(w, TODAY, '11:00', adult(w, 2), { addons: [{ id: w.ids.photo, qty: 1 }] })
    w.setNow('2027-03-10T11:00:00Z')
    for (const code of [`http://test/o/${order.token}`, order.token, order.number, order.number.replace('-', '').toLowerCase()]) {
      const r = (await scan(w.api, w, code)).data
      expect(r, code).toEqual({ result: 'reject', reason: 'order_code', message: `this is the code of order ${order.number}, not a ticket. look the order up under “find guest”`, ticket: null })
      // and there it is, by the same code
      expect((await find(w, code)).orders.map(o => o.number), code).toEqual([order.number])
    }
    // nobody was let in by it, and the door's log tells it apart from a code that is not ours
    expect(await statusOf(w, order.tickets[0].code)).toBe('valid')
    expect((await w.db.query<{ result: string }>(sql`select distinct result from checkins`)).map(c => c.result)).toEqual(['order_code'])
    // an order for another exhibition is no more use here than its tickets are
    const other = await otherShow(w)
    const theirs = await buy(w, { run: other.slug, access: 'timed', date: TODAY, time: '12:00', tickets: [{ id: other.adult, qty: 1 }] })
    expect((await scan(w.api, w, `http://test/o/${theirs.token}`)).data).toMatchObject({ result: 'reject', reason: 'wrong_exhibition', message: 'this order is for other show in testville' })
    expect((await find(w, `http://test/o/${theirs.token}`)).orders).toEqual([])
    // and another company's order is not ours at all
    await w.db.run(sql`insert into orgs (id, slug, name) values ('org_other', 'other-company', 'Other Company')`)
    await w.db.run(sql`update orders set org_id = 'org_other' where token = ${theirs.token}`)
    expect((await scan(w.api, w, theirs.token)).data).toMatchObject({ reason: 'not_found', message: 'this is not one of our tickets' })
  })

  it('reads a whole link, a lowercase code and a code with spaces', async () => {
    const order = await timed(w, TODAY, '11:00', adult(w, 5))
    const codes = order.tickets.map(t => t.code)
    w.setNow('2027-03-10T11:05:00Z')
    const spaced = (code: string) => code.replace(/(.{4})/g, '$1 ')
    const ways = [
      `https://tickets.example.com/t/${codes[0]}`,
      `http://localhost:5173/t/${codes[1]}/?from=email#top`,
      codes[2].toLowerCase(),
      spaced(codes[3]),
      `  ${spaced(codes[4].toLowerCase())}\n`,
    ]
    for (const [i, text] of ways.entries()) {
      const r = await scan(w.api, w, text)
      expect(r.data, text).toMatchObject({ result: 'ok', ticket: { code: codes[i] } })
    }
    for (const code of codes) expect(await statusOf(w, code)).toBe('used')
  })

  it('asks for a code and a run that exists', async () => {
    expect((await w.api('POST', '/api/door/scan', { code: '   ', run_id: w.runId })).status).toBe(400)
    expect((await w.api('POST', '/api/door/scan', { run_id: w.runId })).status).toBe(400)
    const order = await timed(w, TODAY, '11:00', adult(w))
    const nowhere = await w.api('POST', '/api/door/scan', { code: order.tickets[0].code, run_id: 'run_nowhere' })
    expect(nowhere.status).toBe(404)
    expect(await statusOf(w, order.tickets[0].code)).toBe('valid')
    expect(await w.db.query(sql`select id from checkins`)).toHaveLength(0)
  })
})

describe('when a person must decide', () => {
  beforeEach(() => w.signIn())

  it('warns about a ticket for another day, then lets it in when staff say so', async () => {
    const order = await timed(w, TOMORROW, '11:00', adult(w))
    const code = order.tickets[0].code
    w.setNow('2027-03-10T11:00:00Z')
    const asked = await scan(w.api, w, code)
    expect(asked.data).toMatchObject({ result: 'warn', reason: 'wrong_day', ticket: { status: 'valid', visit_date: TOMORROW } })
    expect(asked.data.message).toContain('11 mar')
    expect(await statusOf(w, code)).toBe('valid')

    const let_in = await scan(w.api, w, code, { confirm: true })
    expect(let_in.data).toMatchObject({ result: 'ok', reason: 'admitted', message: 'admit one', ticket: { status: 'used' } })
    expect((await scan(w.api, w, code, { confirm: true })).data).toMatchObject({ result: 'reject', reason: 'already_used' })

    // the door's log has both scans, and the decision is in the audit log under the name of who made it
    const log = await w.db.query<{ result: string }>(sql`select result from checkins where code = ${code} order by at`)
    expect(log.map(l => l.result)).toEqual(['wrong_day', 'admitted_wrong_day', 'already_used'])
    const audit = await w.db.query<{ actor: string; detail: any }>(sql`select actor, detail from audit_log where action = 'ticket.admitted_anyway'`)
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ actor: 'Owner', detail: { why: 'wrong_day', order: order.number } })
  })

  it('warns about a day ticket on the wrong day, and never about an open ticket', async () => {
    const day = await buy(w, { access: 'day', date: TOMORROW, tickets: [{ id: w.ids.day, qty: 1 }] })
    const today = await buy(w, { access: 'day', date: TODAY, tickets: [{ id: w.ids.day, qty: 1 }] })
    const flex = await buy(w, { access: 'open', tickets: [{ id: w.ids.flex, qty: 1 }] })
    w.setNow('2027-03-10T16:45:00Z')
    expect((await scan(w.api, w, day.tickets[0].code)).data).toMatchObject({ result: 'warn', reason: 'wrong_day' })
    expect((await scan(w.api, w, today.tickets[0].code)).data).toMatchObject({ result: 'ok' })
    expect((await scan(w.api, w, flex.tickets[0].code)).data).toMatchObject({ result: 'ok' })
  })

  it('warns when a guest is more than a quarter of an hour early', async () => {
    const order = await timed(w, TODAY, '14:00', adult(w, 2))
    w.setNow('2027-03-10T13:44:00Z')
    const early = await scan(w.api, w, order.tickets[0].code)
    expect(early.data).toMatchObject({ result: 'warn', reason: 'early', ticket: { status: 'valid' } })
    expect(early.data.message).toContain('2 pm')
    expect((await scan(w.api, w, order.tickets[0].code, { confirm: true })).data).toMatchObject({ result: 'ok', message: 'admit one' })
    expect((await w.db.one<{ result: string }>(sql`select result from checkins where result like 'admitted%'`))!.result).toBe('admitted_early')

    w.setNow('2027-03-10T13:45:00Z')
    expect((await scan(w.api, w, order.tickets[1].code)).data).toMatchObject({ result: 'ok' })
    // nobody overrode anything for the second one
    expect(await w.db.query(sql`select id from audit_log where action = 'ticket.admitted_anyway'`)).toHaveLength(1)
  })

  it('warns when a guest is more than half an hour late', async () => {
    const order = await timed(w, TODAY, '10:00', adult(w, 2))
    w.setNow('2027-03-10T11:00:00Z')
    expect((await scan(w.api, w, order.tickets[0].code)).data).toMatchObject({ result: 'ok' })
    w.setNow('2027-03-10T11:01:00Z')
    const late = await scan(w.api, w, order.tickets[1].code)
    expect(late.data).toMatchObject({ result: 'warn', reason: 'late', ticket: { status: 'valid' } })
    expect(late.data.message).toContain('10 am')
    expect((await scan(w.api, w, order.tickets[1].code, { confirm: true })).data).toMatchObject({ result: 'ok', reason: 'admitted' })
  })

  it('takes no notice of confirm on a ticket that needed no decision', async () => {
    const order = await timed(w, TODAY, '11:00', adult(w))
    w.setNow('2027-03-10T11:00:00Z')
    expect((await scan(w.api, w, order.tickets[0].code, { confirm: true })).data).toMatchObject({ result: 'ok' })
    expect((await w.db.one<{ result: string }>(sql`select result from checkins`))!.result).toBe('admitted')
    expect(await w.db.query(sql`select id from audit_log where action = 'ticket.admitted_anyway'`)).toHaveLength(0)
  })
})

describe('undoing a scan', () => {
  it('works for door staff for ten minutes, and after that only for a manager', async () => {
    const dana = await staffMember(w, 'door', 'Dana')
    const morgan = await staffMember(w, 'manager', 'Morgan')
    const order = await timed(w, TODAY, '11:00', adult(w, 2))
    const [a, b] = order.tickets.map(t => t.code)
    const [idA, idB] = [await ticketId(w, a), await ticketId(w, b)]

    w.setNow('2027-03-10T11:00:00Z')
    expect((await scan(dana, w, a)).data).toMatchObject({ result: 'ok', ticket: { id: idA } })
    expect((await scan(dana, w, b)).data).toMatchObject({ result: 'ok', ticket: { id: idB } })

    // ten minutes to the second: still in time
    w.setNow('2027-03-10T11:10:00Z')
    const undone = await dana('POST', '/api/door/undo', { ticket_id: idA })
    expect(undone.status).toBe(200)
    expect(undone.data.ticket).toMatchObject({ id: idA, code: a, status: 'valid', used_at: null, used_by: null })
    expect(await statusOf(w, a)).toBe('valid')
    // the ticket works again
    const again = await scan(dana, w, a)
    expect(again.data).toMatchObject({ result: 'ok', ticket: { used_at: '2027-03-10T11:10:00.000Z' } })

    // one second too late
    w.setNow('2027-03-10T11:10:01Z')
    const late = await dana('POST', '/api/door/undo', { ticket_id: idB })
    expect(late.status).toBe(409)
    expect(late.data.error).toMatchObject({ code: 'too_late' })
    expect(late.data.error.message).toContain('manager')
    expect(await statusOf(w, b)).toBe('used')

    w.setNow('2027-03-10T15:00:00Z')
    const byManager = await morgan('POST', '/api/door/undo', { ticket_id: idB })
    expect(byManager.status).toBe(200)
    expect(byManager.data.ticket).toMatchObject({ id: idB, status: 'valid' })
    expect(await statusOf(w, b)).toBe('valid')

    const log = await w.db.query<{ result: string }>(sql`select result from checkins order by at`)
    expect(log.map(l => l.result)).toEqual(['admitted', 'admitted', 'undone', 'admitted', 'undone'])
    const audit = await w.db.query<{ actor: string; entity_id: string }>(sql`select actor, entity_id from audit_log where action = 'ticket.scan_undone' order by at`)
    expect(audit).toEqual([{ actor: 'Dana', entity_id: idA }, { actor: 'Morgan', entity_id: idB }])
  })

  it('cancels the ticket when its order has been refunded in the meantime, and puts its place back on sale', async () => {
    await w.signIn()
    const order = await timed(w, TODAY, '11:00', [{ id: w.ids.family, qty: 1 }, { id: w.ids.adult, qty: 1 }])
    const [family, one] = [order.tickets.find(t => t.admits === 4)!.code, order.tickets.find(t => t.admits === 1)!.code]
    const sold = async () => (await w.db.one<{ sold: number }>(sql`select sold from slots where kind = 'slot' and date = ${TODAY} and time = '11:00'`))!.sold
    w.setNow('2027-03-10T11:00:00Z')
    expect((await scan(w.api, w, family)).data.result).toBe('ok')
    const id = (await w.db.one<{ id: string }>(sql`select id from orders where number = ${order.number}`))!.id
    await refundOrder(w.db, id, { reason: 'they never went in' }, { now: new Date('2027-03-10T11:02:00Z'), actor: 'test', staffId: null, deviceId: null, baseUrl: 'http://test', practice: true, holdMinutes: 10 })
    // the refund cancelled the ticket nobody had used; the family is still counted as inside
    expect([await statusOf(w, family), await statusOf(w, one), await sold()]).toEqual(['used', 'void', 4])

    w.setNow('2027-03-10T11:05:00Z')
    const undone = await w.api('POST', '/api/door/undo', { ticket_id: await ticketId(w, family) })
    expect(undone.status).toBe(200)
    expect(undone.data.ticket).toMatchObject({ code: family, status: 'void', used_at: null, used_by: null })
    expect(await sold()).toBe(0)
    expect((await scan(w.api, w, family)).data).toMatchObject({ result: 'reject', reason: 'void', message: 'this ticket was cancelled' })
    expect((await board(w)).total).toEqual({ booked: 0, inside: 0 })
    expect((await w.api('POST', '/api/door/undo', { ticket_id: await ticketId(w, family) })).data.error.code).toBe('not_used')
    expect(await sold()).toBe(0)
  })

  describe('after the rest of the booking was moved', () => {
    const idOf = async (number: string) => (await w.db.one<{ id: string }>(sql`select id from orders where number = ${number}`))!.id
    const taken = async () => Object.fromEntries((await w.db.query<{ time: string; sold: number }>(sql`select time, sold from slots where kind = 'slot' and date = ${TODAY} and sold > 0 order by time`)).map(s => [s.time, s.sold]))
    const move = async (number: string, time: string) => w.api('POST', `/api/staff/orders/${await idOf(number)}/move`, { date: TODAY, time })
    /** two tickets for 11:00: one is scanned, then the booking is moved to 15:00, which only takes the other one along */
    async function scannedAndMoved() {
      await w.signIn()
      const order = await timed(w, TODAY, '11:00', adult(w, 2))
      const [a, b] = order.tickets.map(t => t.code)
      w.setNow('2027-03-10T11:00:00Z')
      expect((await scan(w.api, w, a)).data.result).toBe('ok')
      expect((await move(order.number, '15:00')).status).toBe(200)
      expect(await taken()).toEqual({ '11:00': 1, '15:00': 1 })
      return { order, a, b }
    }

    it('brings the ticket to the order\'s time', async () => {
      const { a } = await scannedAndMoved()
      const undone = await w.api('POST', '/api/door/undo', { ticket_id: await ticketId(w, a) })
      expect(undone.data.ticket).toMatchObject({ code: a, status: 'valid', visit_date: TODAY, visit_time: '15:00' })
      expect(await taken()).toEqual({ '15:00': 2 })
      // and there it gets in without a question
      w.setNow('2027-03-10T15:00:00Z')
      expect((await scan(w.api, w, a)).data).toMatchObject({ result: 'ok', ticket: { visit_time: '15:00' } })
    })

    it('leaves the ticket where it was when that time is full, and staff can bring the booking together once there is room', async () => {
      const { order, a, b } = await scannedAndMoved()
      const others = await timed(w, TODAY, '15:00', adult(w, 4))
      const undone = await w.api('POST', '/api/door/undo', { ticket_id: await ticketId(w, a) })
      expect(undone.data.ticket).toMatchObject({ code: a, status: 'valid', visit_time: '11:00' })
      expect(await taken()).toEqual({ '11:00': 1, '15:00': 5 })
      expect((await move(order.number, '15:00')).data.error.code).toBe('sold_out')

      expect((await move(others.number, '16:00')).status).toBe(200)
      expect((await move(order.number, '15:00')).status).toBe(200)
      expect(await taken()).toEqual({ '15:00': 2, '16:00': 4 })
      expect(await w.db.query(sql`select distinct visit_time from tickets where code in ${sql.in([a, b])}`)).toEqual([{ visit_time: '15:00' }])
    })
  })

  it('has nothing to undo on a ticket that was never used, and says so for one that does not exist', async () => {
    await w.signIn()
    const order = await timed(w, TODAY, '11:00', adult(w))
    const unused = await w.api('POST', '/api/door/undo', { ticket_id: await ticketId(w, order.tickets[0].code) })
    expect(unused.status).toBe(409)
    expect(unused.data.error.code).toBe('not_used')
    expect((await w.api('POST', '/api/door/undo', { ticket_id: 'tkt_nothing' })).status).toBe(404)
    expect((await w.api('POST', '/api/door/undo', {})).status).toBe(400)
  })
})

describe('a ticket that fever sold', () => {
  beforeEach(() => w.signIn())

  /** what fever told us today at 09:00: a ticket for each of these, with its code */
  const told = (tickets: { code: string; state?: 'valid' | 'used' | 'cancelled' | 'moved'; date?: string | null; time?: string | null }[], orgId = w.orgId, ref = '7001', at = '2027-03-10T09:00:00Z') => saveFeverOrders(w.db, orgId, [{
    ref, parent_ref: null, show: { ref: '880001', name: 'Northlight: The Voyage', city: null, timezone: null }, sold_at: '2027-03-01T12:00:00.000Z', currency: 'USD', paid: 3200, paid_back: [], source: null, medium: null, campaign: null, content: null, term: null, site: null,
    channel: null, own_shop: false, promo: null, news: null, changed_at: null,
    tickets: tickets.map((t, i) => ({ ref: String(i + 1), name: 'Adult', kind: 'ticket' as const, free: false, qty: 1, price: 3200, discount: 0, fee: 0, visit_date: t.date === undefined ? TODAY : t.date, visit_time: t.time === undefined ? '14:00' : t.time, state: t.state ?? 'valid', door_code: t.code })),
  }], { via: 'feed' }, new Date(at))
  const answer = async (code: string) => (await scan(w.api, w, code)).data

  it('is not let in, and staff read what to say', async () => {
    await told([{ code: 'NLX7Q2M4AA' }, { code: 'NLX7Q2M4AB', time: null }, { code: 'NLX7Q2M4AC', date: null, time: null }, { code: 'NLX7Q2M4AD', state: 'used' }])
    expect(await answer('NLX7Q2M4AA')).toEqual({ result: 'reject', reason: 'fever', message: 'for northlight: the voyage, wed 10 mar at 2 pm. fever\'s own scanner checks it.', ticket: null })
    expect([(await answer('NLX7Q2M4AB')).message, (await answer('NLX7Q2M4AC')).message]).toEqual(['for northlight: the voyage, wed 10 mar. fever\'s own scanner checks it.', 'for northlight: the voyage. fever\'s own scanner checks it.'])
    // whether it was scanned at fever's door is fever's to say: what we know of it is older
    expect((await answer('NLX7Q2M4AD')).message).toBe('for northlight: the voyage, wed 10 mar at 2 pm. fever\'s own scanner checks it.')
    // sending it again with "let in anyway" changes nothing
    expect((await scan(w.api, w, 'NLX7Q2M4AA', { confirm: true })).data).toMatchObject({ result: 'reject', reason: 'fever' })
    expect((await board(w)).total).toEqual({ booked: 0, inside: 0 })
    // the code of another ticket of theirs, which we have never heard of, is still nobody's
    expect(await answer('NLX7Q2M4ZZ')).toMatchObject({ reason: 'not_found', message: 'this is not one of our tickets' })
  })

  it('is known however it is read: in a link, in small letters, with spaces', async () => {
    await told([{ code: 'nlx7 q2m4 aa' }])
    for (const text of ['NLX7Q2M4AA', 'https://example.com/tickets/nlx7q2m4aa?x=1', ' NLX7 Q2M4 AA '] ) expect((await answer(text)).reason, text).toBe('fever')
  })

  it('that was cancelled or changed is said to be, with when fever told us', async () => {
    await told([{ code: 'NLX7Q2M4AA', state: 'cancelled' }, { code: 'NLX7Q2M4AB', state: 'moved' }], w.orgId, '7001', '2027-03-10T07:10:00Z')
    expect((await answer('NLX7Q2M4AA')).message).toBe('for northlight: the voyage, wed 10 mar at 2 pm. fever\'s own scanner checks it. fever told us today at 7:10 am that it was cancelled.')
    expect((await answer('NLX7Q2M4AB')).message).toContain('fever told us today at 7:10 am that it was changed for another one.')
    w.setNow('2027-03-12T09:00:00Z')
    expect((await answer('NLX7Q2M4AA')).message).toContain('fever told us on wed 10 mar at 7:10 am that it was cancelled.')
    // the same code on an order that took its place is a good one
    await told([{ code: 'NLX7Q2M4AB' }], w.orgId, '7002')
    expect((await answer('NLX7Q2M4AB')).message).toBe('for northlight: the voyage, wed 10 mar at 2 pm. fever\'s own scanner checks it.')
  })

  it('stands in the door\'s log with the end of its code only, because the whole of it opens fever\'s door', async () => {
    await told([{ code: 'NLX7Q2M4AA' }, { code: 'SHORT' }])
    await answer('NLX7Q2M4AA'); await answer('SHORT')
    expect((await board(w)).scans.map(s => [s.code, s.result, s.ticket_id])).toEqual([['fever …', 'fever', null], ['fever …M4AA', 'fever', null]])
    expect(JSON.stringify(await w.db.query(sql`select * from checkins`))).not.toContain('NLX7')
  })

  it('never stands in the way of a ticket or an order of ours, and is none of another company\'s business', async () => {
    const order = await timed(w, TODAY, '11:00', adult(w)), { code } = order.tickets[0]
    await told([{ code }, { code: order.token }])
    w.setNow('2027-03-10T11:00:00Z')
    expect((await answer(order.token)).reason).toBe('order_code')
    expect((await answer(code)).result).toBe('ok')
    await w.db.run(sql`insert into orgs (id, slug, name) values ('org_other', 'other-company', 'Other Company')`)
    await told([{ code: 'NLX7Q2M4AA' }], 'org_other')
    expect((await answer('NLX7Q2M4AA')).reason).toBe('not_found')
  })
})

describe('who may use the door', () => {
  it('turns away anyone who is not signed in', async () => {
    const order = await timed(w, TODAY, '11:00', adult(w))
    const code = order.tickets[0].code
    const tries = [
      await w.api('POST', '/api/door/scan', { code, run_id: w.runId }),
      await w.api('POST', '/api/door/undo', { ticket_id: await ticketId(w, code) }),
      await w.api('GET', `/api/door/board?run_id=${w.runId}`),
      await w.api('POST', '/api/door/find', { run_id: w.runId, q: 'example' }),
    ]
    for (const r of tries) {
      expect(r.status).toBe(401)
      expect(r.data.error.code).toBe('unauthorized')
    }
    expect(await statusOf(w, code)).toBe('valid')
    expect(await w.db.query(sql`select id from checkins`)).toHaveLength(0)
  })

  it('is open to every kind of staff account, door staff included', async () => {
    const order = await timed(w, TODAY, '11:00', adult(w, 3))
    w.setNow('2027-03-10T11:00:00Z')
    for (const [i, role] of (['door', 'box_office', 'manager'] as Role[]).entries()) {
      const call = await staffMember(w, role, `Staff${i}`)
      expect((await scan(call, w, order.tickets[i].code)).data.result).toBe('ok')
      expect((await call('GET', `/api/door/board?run_id=${w.runId}`)).status).toBe(200)
      expect((await call('POST', '/api/door/find', { run_id: w.runId, q: 'example' })).status).toBe(200)
    }
  })
})

describe('the board', () => {
  beforeEach(() => w.signIn())

  it('counts the people booked and the people in, and a family ticket as four', async () => {
    const family = await timed(w, TODAY, '11:00', [{ id: w.ids.family, qty: 1 }, { id: w.ids.adult, qty: 1 }])   // 5 people at 11:00
    const pair = await timed(w, TODAY, '11:30', adult(w, 2))
    const days = await buy(w, { access: 'day', date: TODAY, tickets: [{ id: w.ids.day, qty: 3 }] })
    const flex = await buy(w, { access: 'open', tickets: [{ id: w.ids.flex, qty: 2 }] })
    const tomorrow = await timed(w, TOMORROW, '11:00', adult(w))
    const gone = await timed(w, TODAY, '12:00', [{ id: w.ids.child, qty: 2 }])
    const goneRow = await w.db.one<{ id: string }>(sql`select id from orders where number = ${gone.number}`)
    await refundOrder(w.db, goneRow!.id, { reason: 'ill' }, { now: new Date('2027-03-10T09:30:00Z'), actor: 'test', baseUrl: 'http://test', practice: true, holdMinutes: 10 })

    // before anyone arrives
    let b = await board(w)
    expect(b).toMatchObject({ run_id: w.runId, date: TODAY, today: TODAY, clock: '09:00', slot_minutes: 30, current: { time: '10:00', state: 'next' } })
    expect(b.slots.map(s => s.time)).toEqual(['10:00', '10:30', '11:00', '11:30', '12:00', '12:30', '13:00', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00', '16:30', '17:00'])
    expect(b.total).toEqual({ booked: 10, inside: 0 })
    expect(b.scans).toEqual([])

    w.setNow('2027-03-10T11:20:00Z')
    const familyTicket = family.tickets.find(t => t.admits === 4)!
    expect((await scan(w.api, w, familyTicket.code)).data.message).toBe('admit 4')
    expect((await scan(w.api, w, pair.tickets[0].code)).data.result).toBe('ok')
    expect((await scan(w.api, w, days.tickets[0].code)).data.result).toBe('ok')
    expect((await scan(w.api, w, flex.tickets[0].code)).data.result).toBe('ok')
    expect((await scan(w.api, w, tomorrow.tickets[0].code)).data.result).toBe('warn')
    expect((await scan(w.api, w, gone.tickets[0].code)).data.result).toBe('reject')

    b = await board(w)
    const slot = (time: string) => b.slots.find(s => s.time === time)
    expect(slot('11:00')).toEqual({ time: '11:00', booked: 5, inside: 4 })
    expect(slot('11:30')).toEqual({ time: '11:30', booked: 2, inside: 1 })
    expect(slot('12:00')).toEqual({ time: '12:00', booked: 0, inside: 0 })   // refunded: nobody is coming
    expect(slot('10:00')).toEqual({ time: '10:00', booked: 0, inside: 0 })
    expect(b.day).toEqual({ booked: 3, inside: 1 })
    expect(b.open).toEqual({ inside: 1 })
    expect(b.other).toEqual({ inside: 0 })
    expect(b.total).toEqual({ booked: 11, inside: 7 })   // the guest with an open ticket was booked for no day, and counts from the moment they come in
    expect(b.clock).toBe('11:20')
    expect(b.current).toEqual({ time: '11:00', state: 'now' })

    // the door's log, newest first
    expect(b.scans.map(s => s.result)).toEqual(['void', 'wrong_day', 'admitted', 'admitted', 'admitted', 'admitted'])
    expect(b.scans[1]).toMatchObject({ label: { en: 'Adult' }, admits: 1, order_number: tomorrow.number, ticket_status: 'valid', staff: 'Owner', code: null })
    expect(b.scans[5]).toMatchObject({ label: { en: 'Family' }, admits: 4, order_number: family.number, ticket_status: 'used' })
    expect(b.scans[0].ticket_status).toBe('void')
    for (const s of b.scans) { expect(s.at).toMatch(/^\d{4}-\d{2}-\d{2}T/); expect(s.time).toMatch(/^\d{2}:\d{2}$/) }

    // let in on a ticket for tomorrow: in the building today, and so among today's guests
    expect((await scan(w.api, w, tomorrow.tickets[0].code, { confirm: true })).data.result).toBe('ok')
    b = await board(w)
    expect(b.other).toEqual({ inside: 1 })
    expect(b.total).toEqual({ booked: 12, inside: 8 })
    const next = await board(w, `&date=${TOMORROW}`)
    expect(next).toMatchObject({ date: TOMORROW, today: TODAY, current: null, total: { booked: 1, inside: 0 }, day: { booked: 0, inside: 0 } })
    expect(next.slots.find(s => s.time === '11:00')).toEqual({ time: '11:00', booked: 1, inside: 1 })

    // a scan undone takes its people out again
    expect((await w.api('POST', '/api/door/undo', { ticket_id: await ticketId(w, familyTicket.code) })).status).toBe(200)
    b = await board(w)
    expect(b.slots.find(s => s.time === '11:00')).toEqual({ time: '11:00', booked: 5, inside: 0 })
    expect(b.total).toEqual({ booked: 12, inside: 4 })
    expect(b.scans[0]).toMatchObject({ result: 'undone', ticket_status: 'valid', admits: 4 })
  })

  it('never has more people in than booked, however they were let in, and forgets them when their scan is undone', async () => {
    const flex = await buy(w, { access: 'open', tickets: [{ id: w.ids.flex, qty: 2 }] })
    const tomorrow = await timed(w, TOMORROW, '11:00', [{ id: w.ids.family, qty: 1 }])
    w.setNow('2027-03-10T11:20:00Z')
    const total = async () => (await board(w)).total
    const undo = async (code: string) => expect((await w.api('POST', '/api/door/undo', { ticket_id: await ticketId(w, code) })).status).toBe(200)
    expect(await total()).toEqual({ booked: 0, inside: 0 })
    for (const t of [...flex.tickets, ...tomorrow.tickets]) expect((await scan(w.api, w, t.code, { confirm: true })).data.result).toBe('ok')
    expect(await total()).toEqual({ booked: 6, inside: 6 })
    await undo(tomorrow.tickets[0].code)
    expect(await total()).toEqual({ booked: 2, inside: 2 })
    await undo(flex.tickets[0].code)
    expect(await total()).toEqual({ booked: 1, inside: 1 })
  })

  it('knows which entry time is going on', async () => {
    const at = async (iso: string) => { w.setNow(iso); return (await board(w)).current }
    expect(await at('2027-03-10T09:59:00Z')).toEqual({ time: '10:00', state: 'next' })
    expect(await at('2027-03-10T10:00:00Z')).toEqual({ time: '10:00', state: 'now' })
    expect(await at('2027-03-10T10:29:00Z')).toEqual({ time: '10:00', state: 'now' })
    expect(await at('2027-03-10T10:30:00Z')).toEqual({ time: '10:30', state: 'now' })
    expect(await at('2027-03-10T17:29:00Z')).toEqual({ time: '17:00', state: 'now' })
    expect(await at('2027-03-10T17:30:00Z')).toEqual({ time: '17:00', state: 'last' })
    // Sunday: closed, no entry times
    w.setNow('2027-03-14T12:00:00Z')
    expect(await board(w)).toMatchObject({ date: '2027-03-14', slots: [], current: null, total: { booked: 0, inside: 0 } })
  })

  it('shows what was read when it was not a ticket, and only this exhibition', async () => {
    const other = await otherShow(w)
    const there = await buy(w, { run: other.slug, access: 'timed', date: TODAY, time: '11:00', tickets: [{ id: other.adult, qty: 1 }] })
    w.setNow('2027-03-10T11:00:00Z')
    await scan(w.api, w, 'https://example.com/menu')
    await scan(w.api, w, there.tickets[0].code)
    expect((await scan(w.api, w, there.tickets[0].code, { run_id: other.runId })).data.result).toBe('ok')

    const b = await board(w)
    expect(b.scans.map(s => s.result)).toEqual(['wrong_exhibition', 'not_found'])
    expect(b.scans[1]).toMatchObject({ code: 'MENU', ticket_id: null, label: null, order_number: null })
    expect(b.total).toEqual({ booked: 0, inside: 0 })
    const theirs: DoorBoard = (await w.api('GET', `/api/door/board?run_id=${other.runId}`)).data
    expect(theirs.total).toEqual({ booked: 1, inside: 1 })
    expect(theirs.scans.map(s => s.result)).toEqual(['admitted'])
  })

  it('keeps the order of scans that fall into one moment: the built-in database counts in milliseconds only', async () => {
    const { code } = (await timed(w, TOMORROW, '11:00', adult(w))).tickets[0]
    await w.db.run(sql`alter table checkins alter column at set default '2027-03-10T09:00:00Z'`)
    for (const other of ['AAA', 'BBB', 'CCC', 'DDD']) await scan(w.api, w, other)
    await scan(w.api, w, code)
    await scan(w.api, w, code, { confirm: true })
    expect((await board(w)).scans.map(s => s.code ?? s.result)).toEqual(['admitted_wrong_day', 'wrong_day', 'DDD', 'CCC', 'BBB', 'AAA'])
    // and the decision to let that guest in is written down, for which the last scan is looked up
    expect(await w.db.query(sql`select id from audit_log where action = 'ticket.admitted_anyway'`)).toHaveLength(1)
  })

  it('asks for a run that exists and a real date', async () => {
    expect((await w.api('GET', '/api/door/board')).status).toBe(400)
    expect((await w.api('GET', '/api/door/board?run_id=run_nowhere')).status).toBe(404)
    expect((await w.api('GET', `/api/door/board?run_id=${w.runId}&date=tomorrow`)).status).toBe(400)
    expect((await w.api('GET', `/api/door/board?run_id=${w.runId}&date=2027-02-31`)).status).toBe(400)
    expect((await w.api('GET', `/api/door/board?run_id=${w.runId}&date=2027-03-11`)).status).toBe(200)
  })
})

describe('finding a guest with no code to show', () => {
  beforeEach(() => w.signIn())
  const ana = { name: 'Ana García', email: 'ana.garcia@example.com' }
  const ben = { name: 'Ben Okafor', email: 'ben@example.com' }

  it('finds an order by its number, with or without the dash', async () => {
    const order = await timed(w, TODAY, '11:00', adult(w, 2), { buyer: ana })
    await timed(w, TODAY, '11:30', adult(w), { buyer: ben })
    for (const q of [order.number, order.number.replace('-', ''), order.number.toLowerCase(), ` ${order.number.replace('-', ' ')} `, order.number.slice(0, 4)]) {
      const found = await find(w, q)
      expect(found.orders.map(o => o.number), q).toContain(order.number)
      expect(found.more).toBe(false)
    }
    const found = await find(w, order.number)
    expect(found.orders).toHaveLength(1)
    expect(found.orders[0]).toMatchObject({ number: order.number, status: 'paid', buyer_name: 'Ana García', access: 'timed', visit_date: TODAY, visit_time: '11:00' })
    expect(found.orders[0].tickets).toHaveLength(2)
    expect(found.orders[0].tickets.map(t => t.code).sort()).toEqual(order.tickets.map(t => t.code).sort())
    expect(found.orders[0].tickets[0]).toMatchObject({ status: 'valid', admits: 1, order_number: order.number, label: { en: 'Adult' }, used_at: null, used_by: null })
  })

  it('finds an order by the name or the email on it, and keeps the email to itself', async () => {
    const order = await timed(w, TODAY, '11:00', adult(w), { buyer: ana })
    await timed(w, TODAY, '11:30', adult(w), { buyer: ben })
    for (const q of ['García', 'garcia', 'GARCIA', 'ana gar', 'garcía ana', 'ana.garcia@example.com', 'Ana.Garcia', ' ANA.GARCIA@example.com ']) {
      const found = await find(w, q)
      expect(found.orders.map(o => o.number), q).toEqual([order.number])
    }
    expect((await find(w, 'example.com')).orders).toEqual([])
    expect((await find(w, 'nobody of that name')).orders).toEqual([])
    const res = await w.api('POST', '/api/door/find', { run_id: w.runId, q: 'garcia' })
    expect(res.data.orders[0].email_hint).toBe('a•••@example.com')
    expect(JSON.stringify(res.data)).not.toContain('ana.garcia@example.com')
  })

  it('never spells an email out, one letter after the other', async () => {
    const order = await timed(w, TODAY, '11:00', adult(w), { buyer: { name: 'Mara Lind', email: 'secret.address@example.com' } })
    const dana = await staffMember(w, 'door', 'Dana')
    const hits = async (q: string) => (await dana('POST', '/api/door/find', { run_id: w.runId, q })).data.orders.length
    const email = 'secret.address@example.com'
    for (let n = 3; n < email.length; n++) expect(await hits(email.slice(0, n)), email.slice(0, n)).toBe(email.slice(0, n) === 'secret.address' ? 1 : 0)
    expect(await hits(email)).toBe(1)
    expect(await hits(order.number)).toBe(1)
    // and nobody searches faster than a person types
    let status = 200
    for (let i = 0; i < 60 && status === 200; i++) status = (await dana('POST', '/api/door/find', { run_id: w.runId, q: `guess ${i}` })).status
    expect(status).toBe(429)
    // which is counted for each member of staff on their own
    expect((await w.api('POST', '/api/door/find', { run_id: w.runId, q: 'mara' })).status).toBe(200)
  })

  it('lets staff let in one, or everyone, with the codes it found', async () => {
    const order = await timed(w, TODAY, '11:00', [{ id: w.ids.family, qty: 1 }, { id: w.ids.adult, qty: 1 }], { buyer: ana })
    w.setNow('2027-03-10T11:00:00Z')
    let found = (await find(w, 'garcia')).orders[0]
    const one = await scan(w.api, w, found.tickets[0].code)
    expect(one.data.result).toBe('ok')
    found = (await find(w, 'garcia')).orders[0]
    expect(found.tickets.map(t => t.status).sort()).toEqual(['used', 'valid'])
    expect(found.tickets.find(t => t.status === 'used')).toMatchObject({ used_at: '2027-03-10T11:00:00.000Z', used_by: 'Owner' })

    for (const t of found.tickets.filter(t => t.status === 'valid')) expect((await scan(w.api, w, t.code)).data.result).toBe('ok')
    found = (await find(w, order.number)).orders[0]
    expect(found.tickets.map(t => t.status)).toEqual(['used', 'used'])
    expect((await board(w)).total).toEqual({ booked: 5, inside: 5 })
  })

  it('looks only at this exhibition, and shows today\'s paid orders first', async () => {
    const other = await otherShow(w)
    await buy(w, { run: other.slug, access: 'timed', date: TODAY, time: '11:00', tickets: [{ id: other.adult, qty: 1 }], buyer: ana })
    const later = await timed(w, TOMORROW, '11:00', adult(w), { buyer: ana })
    const today = await timed(w, TODAY, '11:00', adult(w), { buyer: ana })
    const unpaid = (await w.api('POST', '/api/orders', { run: w.slug, access: 'timed', date: TODAY, time: '12:00', tickets: adult(w), addons: [], buyer: ana, locale: 'en' }, { cookie: '' })).data
    const found = await find(w, 'ana garcia')
    expect(found.orders.map(o => o.number)).toEqual([today.number, later.number, unpaid.number])
    expect(found.orders[2]).toMatchObject({ status: 'pending', tickets: [] })
    const theirs: DoorFind = (await w.api('POST', '/api/door/find', { run_id: other.runId, q: 'garcia' })).data
    expect(theirs.orders).toHaveLength(1)
    expect(theirs.orders[0].number).not.toBe(today.number)
  })

  it('finds a partner\'s ticket by the name on it, though it has no order', async () => {
    const code = 'CITYPASS00012345'
    await w.db.run(sql`insert into tickets (id, org_id, run_id, code, label, admits, access, visit_date, source, holder_name)
      values (${newId('tkt')}, ${w.orgId}, ${w.runId}, ${code}, ${sql.json({ en: 'City pass', es: 'City pass' })}, 2, 'day', ${TODAY}, 'partner', 'Pat Passholder')`)
    const found = await find(w, 'passholder')
    expect(found.orders).toHaveLength(1)
    expect(found.orders[0]).toMatchObject({ id: null, number: null, status: null, buyer_name: 'Pat Passholder', access: 'day', visit_date: TODAY })
    expect(found.orders[0].tickets[0]).toMatchObject({ code, source: 'partner', admits: 2, order_number: null })
    w.setNow('2027-03-10T12:00:00Z')
    expect((await scan(w.api, w, found.orders[0].tickets[0].code)).data).toMatchObject({ result: 'ok', message: 'admit 2' })
  })

  it('finds the order a ticket belongs to from the ticket\'s own code or link', async () => {
    const order = await timed(w, TODAY, '11:00', adult(w, 2), { buyer: ana })
    await timed(w, TODAY, '11:30', adult(w), { buyer: ben })
    const code = order.tickets[0].code
    for (const q of [code, code.toLowerCase(), code.replace(/(.{4})/g, '$1 ').trim(), `https://tickets.example/t/${code}`]) {
      const found = await find(w, q)
      expect(found.orders.map(o => o.number), q).toEqual([order.number])
      expect(found.orders[0].tickets).toHaveLength(2)
    }
    const pass = 'CITYPASS00012345'
    await w.db.run(sql`insert into tickets (id, org_id, run_id, code, label, admits, access, visit_date, source, holder_name)
      values (${newId('tkt')}, ${w.orgId}, ${w.runId}, ${pass}, ${sql.json({ en: 'City pass', es: 'City pass' })}, 1, 'day', ${TODAY}, 'partner', null)`)
    expect((await find(w, pass.toLowerCase())).orders.map(o => o.tickets.map(t => t.code))).toEqual([[pass]])
    expect((await find(w, 'ZZZZ2222YYYY3333')).orders).toEqual([])
    // a ticket of another exhibition is not found at this door
    const other = await otherShow(w)
    const theirs = await buy(w, { run: other.slug, access: 'timed', date: TODAY, time: '11:00', tickets: [{ id: other.adult, qty: 1 }], buyer: ana })
    expect((await find(w, theirs.tickets[0].code)).orders).toEqual([])
  })

  it('shows at most twenty orders and says when there are more', async () => {
    const crowd = { name: 'Crowd Person', email: 'crowd@example.com' }
    for (let i = 0; i < 22; i++) await buy(w, { access: 'open', tickets: [{ id: w.ids.flex, qty: 1 }], buyer: crowd })
    const found = await find(w, 'crowd')
    expect(found.orders).toHaveLength(20)
    expect(found.more).toBe(true)
    expect(found.orders.every(o => o.tickets.length === 1)).toBe(true)
  })

  it('asks for something to look for, and for a run that exists', async () => {
    const short = await w.api('POST', '/api/door/find', { run_id: w.runId, q: 'a' })
    expect(short.status).toBe(400)
    expect(short.data.error.code).toBe('too_short')
    expect((await w.api('POST', '/api/door/find', { run_id: w.runId })).status).toBe(400)
    expect((await w.api('POST', '/api/door/find', { q: 'garcia' })).status).toBe(400)
    expect((await w.api('POST', '/api/door/find', { run_id: 'run_nowhere', q: 'garcia' })).status).toBe(404)
    // the old way, with the name in the address, is gone
    expect((await w.api('GET', `/api/door/find?run_id=${w.runId}&q=garcia`)).status).toBe(405)
    // a name with a quote or a percent sign in it is only ever a value
    expect((await find(w, `o'brien % _ \\`)).orders).toEqual([])
  })
})
