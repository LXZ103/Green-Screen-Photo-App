import { beforeEach, describe, expect, it } from 'vitest'
import { sql } from '../server/db/index'
import { seedOne } from '../server/db/seed/index'
import { refundOrder } from '../server/domain/orders'
import { buyer, FIXTURE, makeWorld, type World } from './helpers'

// Partner sellers' lists: open tickets count against the run's limit, and a list that was undone can go in again.
// The world starts on Wednesday 10 March 2027 at 09:00: 5 places per entry time, 8 day tickets a day, 50 open tickets for the whole run.

let w: World
let partner = ''
const partnerIn = async (w: World, name = 'Example City Pass', code = 'citypass'): Promise<string> => (await w.api('POST', '/api/admin/ops/partners', { name, code, commission_bps: 0, active: true })).data.id
beforeEach(async () => { w = await makeWorld(); await w.signIn(); partner = await partnerIn(w) })

const send = (path: '' | '/check', csv: string, extra: Record<string, unknown> = {}) => w.api('POST', `/api/admin/ops/partner-imports${path}`, { partner_id: partner, run_id: w.runId, csv, filename: 'list.csv', ...extra })
const undo = (id: string) => w.api('POST', `/api/admin/ops/partner-imports/${id}/undo`)
const list = (rows: string[]) => ['code,name,date,time,type,admits', ...rows].join('\n')
const problems = (data: any) => Object.fromEntries(data.problems.map((p: any) => [p.row, p.problem]))
const openPool = async () => (await w.api('GET', `/api/runs/${w.slug}/day?date=2027-03-11`)).data.open
const start = (body: Record<string, unknown>) => w.api('POST', '/api/orders', { run: w.slug, addons: [], buyer, locale: 'en', ...body })
async function buy(body: Record<string, unknown>): Promise<any> {
  const started = await start(body)
  expect(started.status, JSON.stringify(started.data)).toBe(200)
  return (await w.api('POST', `/api/orders/${started.data.token}/pay`, { outcome: 'approve' })).data
}
const flex = (qty: number) => ({ access: 'open', tickets: [{ id: w.ids.flex, qty }] })

describe('partner tickets without a date', () => {
  it('take their places from the run’s limit for open tickets, and give them back when the list is undone', async () => {
    await buy(flex(3))
    const csv = list(Array.from({ length: 60 }, (_, i) => `PASS-${String(i).padStart(4, '0')},Example Guest ${i},,,Open,1`))
    const checked = await send('/check', csv)
    expect(checked.data).toMatchObject({ total: 60, created: 47, skipped: 13, people: 47, by_access: { timed: 0, day: 0, open: 47 } })
    expect(problems(checked.data)).toEqual(Object.fromEntries(Array.from({ length: 13 }, (_, i) => [49 + i, 'not enough open tickets left'])))
    expect(await openPool()).toMatchObject({ left: 47, capacity: 50 })   // checking takes nothing

    const done = await send('', csv)
    expect(done.data).toMatchObject({ created: 47, skipped: 13 })
    expect(problems(done.data)).toEqual(problems(checked.data))
    // the store sells from the same limit: none are left
    expect(await openPool()).toMatchObject({ left: 0, state: 'sold_out' })
    expect((await start(flex(1))).data.error.code).toBe('sold_out')

    expect((await undo(done.data.id)).data).toMatchObject({ undone: true, voided: 47 })
    expect(await openPool()).toMatchObject({ left: 47 })
    await buy(flex(20))
    expect(await openPool()).toMatchObject({ left: 27 })
  })

  it('count everyone a ticket lets in, fit as many rows as they can, and wait for nobody whose time to pay is over', async () => {
    expect((await start(flex(20))).status).toBe(200)                        // held, and never paid
    const csv = list(['PASS-01,A,,,,20', 'PASS-02,B,,,,20', 'PASS-03,C,,,,12', 'PASS-04,D,,,,10', 'PASS-05,E,2027-03-11,11:00,,2'])
    expect(problems((await send('/check', csv)).data)).toEqual({ 3: 'not enough open tickets left', 4: 'not enough open tickets left' })
    w.setNow('2027-03-10T09:30:00Z')
    expect(problems((await send('/check', csv)).data)).toEqual({ 4: 'not enough open tickets left' })
    const done = await send('', csv)
    expect(done.data).toMatchObject({ created: 4, people: 52, by_access: { timed: 1, day: 0, open: 3 } })
    expect(problems(done.data)).toEqual({ 4: 'not enough open tickets left' })
    expect(await openPool()).toMatchObject({ left: 0 })
  })

  it('are refused row by row when open tickets are closed, or when the exhibition sells none', async () => {
    const row = list(['PASS-01,Example Guest,,,,1'])
    await buy(flex(1))
    await w.db.run(sql`update slots set closed = true where run_id = ${w.runId} and kind = 'open'`)
    expect(problems((await send('/check', row)).data)).toEqual({ 2: 'open tickets are closed' })

    // a limit but no such ticket, then a ticket but no limit
    await w.db.run(sql`update ticket_types set active = false where id = ${w.ids.flex}`)
    expect(problems((await send('/check', row)).data)).toEqual({ 2: 'this exhibition has no open tickets: add a date' })
    await w.db.run(sql`update ticket_types set active = true where id = ${w.ids.flex}`)
    await w.db.run(sql`update runs set open_capacity = null where id = ${w.runId}`)
    expect(problems((await send('/check', row)).data)).toEqual({ 2: 'this exhibition has no open tickets: add a date' })

    // timed entry only. A date column with another heading is not read, so its rows have no date either.
    w = await makeWorld({ ...FIXTURE, run: { ...FIXTURE.run, day_capacity: undefined, open_capacity: undefined }, tickets: FIXTURE.tickets.filter(t => t.access === 'timed') })
    await w.signIn(); partner = await partnerIn(w)
    const csv = 'code,name,visit date,time\nPASS-01,Example Guest,2027-03-11,\nPASS-02,Example Guest,2027-03-11,'
    const no = 'this exhibition has no open tickets: add a date and an entry time'
    expect(problems((await send('/check', csv)).data)).toEqual({ 2: no, 3: no })
    expect((await send('', csv)).data.error.code).toBe('nothing_to_import')
    expect(await w.db.query(sql`select id from tickets`)).toEqual([])
  })
})

describe('a list in the activity log', () => {
  it('goes by the name of its file only when it has one: a list that was pasted has none', async () => {
    const kept = async (row: string, extra: Record<string, unknown>) => (await w.db.one<{ detail: object }>(sql`select detail from audit_log where entity_id = ${(await send('', list([row]), extra)).data.id}`))!.detail
    expect(await kept('PASS-01,A,,,Open,1', {})).toMatchObject({ filename: 'list.csv', created: 1 })
    expect(await kept('PASS-02,B,,,Open,1', { filename: undefined })).not.toHaveProperty('filename')
  })
})

describe('a long text in a list', () => {
  it('is cut between two characters: half an emoji would keep the whole list out', async () => {
    const face = String.fromCodePoint(0x1f600)   // two units long
    const csv = list([`PASS-01,${'n'.repeat(119)}${face}${face},,,${'t'.repeat(79)}${face}${face},1`, `${'c'.repeat(79)}${face}${face},,,,,1`])
    expect((await send('/check', csv)).data).toMatchObject({ created: 1, skipped: 1 })
    const done = await send('', csv)
    expect(done.status, JSON.stringify(done.data)).toBe(200)
    expect(done.data.problems).toMatchObject([{ row: 3, code: 'C'.repeat(79) + face }])
    expect(await w.db.one(sql`select holder_name, label->>'en' as label from tickets`)).toEqual({ holder_name: 'n'.repeat(119) + face, label: 't'.repeat(79) + face })
  })
})

describe('a list that was undone', () => {
  const rows = (day: string) => list(['PASS-01', 'PASS-02', 'PASS-03'].map((code, i) => `${code},Example Guest ${i},${day},11:00,,1`))
  const tickets = () => w.db.query<any>(sql`select t.code, t.status, t.visit_date, t.run_id, t.partner_id, t.import_id, s.date as slot from tickets t left join slots s on s.id = t.slot_id where t.source = 'partner' order by t.code`)
  const sold = async (date: string) => (await w.db.one<{ sold: number }>(sql`select sold from slots where run_id = ${w.runId} and kind = 'slot' and date = ${date} and time = '11:00'`))?.sold

  it('goes in again with the day put right, and gets the partner’s guests through the door', async () => {
    const wrong = (await send('', rows('2027-03-11'))).data
    expect((await undo(wrong.id)).status).toBe(200)

    const checked = await send('/check', rows('2027-03-12'))
    expect(checked.data).toMatchObject({ total: 3, created: 3, skipped: 0, problems: [] })
    const right = await send('', rows('2027-03-12'))
    expect(right.status, JSON.stringify(right.data)).toBe(200)
    expect(right.data).toMatchObject({ created: 3, skipped: 0 })
    expect(await tickets()).toEqual(['PASS-01', 'PASS-02', 'PASS-03'].map(code => ({ code, status: 'valid', visit_date: '2027-03-12', run_id: w.runId, partner_id: partner, import_id: right.data.id, slot: '2027-03-12' })))
    expect([await sold('2027-03-11'), await sold('2027-03-12')]).toEqual([0, 3])

    // both lists read right in the back office: the first is undone, with all of its tickets cancelled
    const shown = (await w.api('GET', '/api/admin/ops/partner-imports')).data
    expect(Object.fromEntries(shown.map((i: any) => [i.id, [i.created, i.voided, i.undone, i.can_undo]]))).toEqual({ [wrong.id]: [3, 3, true, false], [right.data.id]: [3, 0, false, true] })
    expect((await undo(wrong.id)).data.error.code).toBe('undone')

    // while the tickets are good, the same list is refused as before
    expect(problems((await send('/check', rows('2027-03-13'))).data)).toEqual({ 2: 'a ticket with this code already exists', 3: 'a ticket with this code already exists', 4: 'a ticket with this code already exists' })
    expect((await send('', rows('2027-03-13'))).data.error.code).toBe('nothing_to_import')

    w.setNow('2027-03-12T11:00:00Z')
    expect((await w.api('POST', '/api/door/scan', { code: 'PASS-01', run_id: w.runId })).data).toMatchObject({ result: 'ok', ticket: { partner: 'Example City Pass' } })
    expect((await undo(right.data.id)).data.error.code).toBe('used')
  })

  it('may have been for the wrong exhibition or the wrong partner, and can be undone and put in as often as it takes', async () => {
    const other = await seedOne(w.db, w.orgId, { ...FIXTURE, slug: 'other-show', name: 'Other Show', promos: [] }, 1, new Date('2027-03-10T09:00:00Z'))
    const elsewhere = await partnerIn(w, 'Another Pass', 'another')
    await undo((await send('', rows('2027-03-11'), { run_id: other })).data.id)
    await undo((await send('', rows('2027-03-11'), { partner_id: elsewhere })).data.id)
    await undo((await send('', rows('2027-03-11'))).data.id)
    const last = await send('', rows('2027-03-11'))
    expect(last.data).toMatchObject({ created: 3, skipped: 0 })
    expect((await tickets()).map((t: any) => [t.status, t.run_id, t.partner_id, t.import_id])).toEqual(Array(3).fill(['valid', w.runId, partner, last.data.id]))
    expect(await sold('2027-03-11')).toBe(3)
  })

  it('never takes over a cancelled ticket of our own, nor another company’s', async () => {
    const own = await buy({ access: 'timed', date: '2027-03-11', time: '12:00', tickets: [{ id: w.ids.adult, qty: 1 }] })
    await refundOrder(w.db, (await w.db.one<{ id: string }>(sql`select id from orders where token = ${own.token}`))!.id, { reason: 'the guest was ill' }, { now: new Date('2027-03-10T09:00:00Z'), actor: 'test', staffId: null, deviceId: null, baseUrl: 'http://test', practice: true, holdMinutes: 10 })
    await w.db.run(sql`insert into orgs (id, slug, name) values ('org_other', 'other-company', 'Other Company')`)
    const theirs = await seedOne(w.db, 'org_other', { ...FIXTURE, slug: 'their-show', promos: [] }, 1, new Date('2027-03-10T09:00:00Z'))
    await w.db.run(sql`insert into tickets (id, org_id, run_id, code, label, access, status, source) values ('tkt_theirs', 'org_other', ${theirs}, 'THEIRS-01', ${sql.json({ en: 'x', es: 'x' })}, 'open', 'void', 'partner')`)
    const csv = list([`${own.tickets[0].code},Example Guest,2027-03-11,11:00,,1`, 'THEIRS-01,Example Guest,2027-03-11,11:00,,1'])
    expect(problems((await send('/check', csv)).data)).toEqual({ 2: 'a ticket with this code already exists', 3: 'a ticket with this code already exists' })
    expect((await send('', csv)).data.error.code).toBe('nothing_to_import')
  })
})
