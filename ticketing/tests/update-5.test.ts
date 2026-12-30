// The update of the database to version 5, for a platform that was selling before it: what came with marketing is all new, and nothing that was there changes.
import { beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../server/app'
import { openDb, sql } from '../server/db/index'
import { migrate, SCHEMA_VERSION } from '../server/db/schema'
import { buyer, FIXTURE, makeWorld, type World } from './helpers'

const NEW_TABLES = ['link_days', 'links', 'order_sources', 'privacy_answers', 'news', 'waiting', 'guest_words', 'fever_tickets', 'fever_orders', 'fever_files', 'fever_shows', 'fever_feed']
const NEW_COLUMNS: Record<string, string[]> = { runs: ['announced', 'trackers', 'kept_slot', 'kept_day', 'kept_open'], slots: ['hall', 'kept'], group_bookings: ['came_from'] }

let w: World
beforeEach(async () => { w = await makeWorld({ ...FIXTURE, run: { ...FIXTURE.run, slot_capacity: 40, day_capacity: 20 } }); await w.signIn() })

/** the database as version 4 left it */
async function older(): Promise<void> {
  for (const table of NEW_TABLES) await w.db.run(sql`drop table ${sql.raw(table)}`)
  for (const [table, columns] of Object.entries(NEW_COLUMNS)) for (const c of columns) await w.db.run(sql`alter table ${sql.raw(table)} drop column ${sql.raw(c)}`)
  await w.db.run(sql`delete from meta where key = 'sources_since'`)
  await w.db.run(sql`update meta set value = '4'::jsonb where key = 'schema'`)
}
/** every table of a database with its columns, limits and indexes */
async function shape(db = w.db): Promise<string[]> {
  const parts = await db.query<{ x: string }>(sql`
    select concat_ws(' ', table_name, column_name, data_type, is_nullable, column_default) as x from information_schema.columns where table_schema = 'public'
    union all select concat_ws(' ', conrelid::regclass, conname, pg_get_constraintdef(oid)) from pg_constraint where connamespace = 'public'::regnamespace
    union all select indexdef from pg_indexes where schemaname = 'public'`)
  return parts.map(p => p.x).sort()
}
/** everything that stands in these columns, table by table */
async function contents(columns: Record<string, string[]>): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {}
  for (const [table, names] of Object.entries(columns)) {
    out[table] = (await w.db.query<{ x: string }>(sql`select jsonb_build_array(${sql.raw(names.map(n => `"${n}"`).join(', '))})::text as x from ${sql.raw(table)}`)).map(r => r.x).sort()
  }
  return out
}
async function columnsNow(): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {}
  for (const c of await w.db.query<{ t: string; c: string }>(sql`select table_name as t, column_name as c from information_schema.columns where table_schema = 'public' and table_name <> 'meta' order by 1, 2`)) (out[c.t] ??= []).push(c.c)
  return out
}
/** what guests see of a day, a month and the list of exhibitions */
const places = async () => {
  const get = async (path: string) => (await w.api('GET', path)).data
  return Promise.all(['2027-03-10', '2027-03-11', '2027-03-12', '2027-03-13'].map(d => get(`/api/runs/${w.slug}/day?date=${d}`)).concat(['timed', 'day', 'open'].map(a => get(`/api/runs/${w.slug}/calendar?access=${a}&month=2027-03`)), get('/api/runs')))
}

const DAY = '2027-03-11'
const order = async (body: object) => (await w.api('POST', '/api/orders', { run: w.slug, access: 'timed', date: DAY, time: '11:00', tickets: [{ id: w.ids.adult, qty: 2 }], addons: [], buyer, locale: 'en', ...body })).data
const pay = async (token: string) => (await w.api('POST', `/api/orders/${token}/pay`, { outcome: 'approve' })).data
const fine = (r: { status: number; data: unknown }) => { expect(r.status, JSON.stringify(r.data)).toBe(200); return r.data as any }

/** some of everything a venue has after a few weeks: orders of each kind, a partner's list, a group, gift vouchers, a day and a time that are closed */
async function weeksOfWork(): Promise<{ paid: string; waiting: string }> {
  const paid = await order({ addons: [{ id: w.ids.photo, qty: 1 }] })
  await pay(paid.token)
  await w.db.run(sql`update orders set marketing = true where token = ${paid.token}`)   // the box as it was ticked before version 5
  const back = await order({ access: 'day', time: undefined, tickets: [{ id: w.ids.day, qty: 2 }] })
  await pay(back.token)
  await w.db.run(sql`update orders set status = 'refunded' where token = ${back.token}`)
  const waiting = await order({ time: '12:00' })
  fine(await w.api('POST', '/api/staff/sales', { run_id: w.runId, access: 'open', tickets: [{ id: w.ids.flex, qty: 1 }], tenders: [{ type: 'cash', tendered: 5000 }] }))
  fine(await w.api('POST', '/api/voucher-orders', { run: w.slug, amount: 2500, locale: 'en', recipient_name: 'A Friend', recipient_email: 'friend@example.com', buyer }))
  const partner = fine(await w.api('POST', '/api/admin/ops/partners', { name: 'Example City Pass', code: 'citypass', commission_bps: 0, active: true })).id
  const csv = ['code,name,date,time,type,admits', 'CP-1,Example Guest,,,Open,1', 'CP-2,Example Guest,2027-03-11,11:00,Adult,2'].join('\n')
  expect(fine(await w.api('POST', '/api/admin/ops/partner-imports', { partner_id: partner, run_id: w.runId, csv, filename: 'list.csv' })).created).toBe(2)
  for (const status of ['confirmed', 'requested']) {
    fine(await w.api('POST', '/api/groups', { run: w.slug, programme: 'school', group_name: `Example School ${status}`, contact_name: 'Example Guest', contact_email: 'guest@example.com', size: 12, locale: 'en' }))
    const asked = fine(await w.api('GET', '/api/admin/ops/groups')).rows.find((g: any) => g.group_name === `Example School ${status}`)
    if (status === 'confirmed') fine(await w.api('POST', `/api/admin/ops/groups/${asked.id}/confirm`, { date: DAY, time: '13:00', size: 12, pay: 'invoice' }))
  }
  fine(await w.api('POST', `/api/admin/runs/${w.runId}/capacity/day`, { date: '2027-03-12', closed: true }))
  fine(await w.api('POST', `/api/admin/runs/${w.runId}/capacity`, { date: DAY, kind: 'slot', time: '14:00', closed: true }))
  return { paid: paid.token, waiting: waiting.token }
}

describe('a platform that has been selling with version 4', () => {
  it('has everything that is new after the update, and what was there is as it was', async () => {
    expect(SCHEMA_VERSION).toBe(5)
    const { paid, waiting } = await weeksOfWork()
    await older()
    const had = await columnsNow(), before = await contents(had)
    expect(before.orders.length).toBeGreaterThan(5); expect(before.tickets.length).toBeGreaterThan(15)
    for (const table of NEW_TABLES) expect(had[table], table).toBeUndefined()

    await migrate(w.db)
    expect(await contents(had)).toEqual(before)
    const fresh = await openDb({})
    await migrate(fresh)
    expect(await shape()).toEqual(await shape(fresh))
    await fresh.close()
    // nothing is made up about old orders: that we did not ask where their buyers came from is told by the day we began to
    for (const table of NEW_TABLES) expect(await w.db.query(sql`select * from ${sql.raw(table)}`), table).toEqual([])
    expect(await w.db.query(sql`select distinct announced, trackers, kept_slot, kept_day, kept_open from runs`)).toEqual([{ announced: false, trackers: null, kept_slot: 0, kept_day: 0, kept_open: 0 }])
    expect(await w.db.query(sql`select distinct hall, kept from slots`)).toEqual([{ hall: null, kept: null }])

    // and the shop goes on: an order from before is paid now, and a new one knows where it came from
    expect((await w.api('GET', `/api/orders/${paid}`)).data).toMatchObject({ status: 'paid', heard: null })
    expect(await pay(waiting)).toMatchObject({ status: 'paid' })
    await order({ straight: true })
    expect(await w.db.query(sql`select came from order_sources`)).toEqual([{ came: true }])
  })

  it('has as many places left as before the update, day by day', async () => {
    await weeksOfWork()
    const before = await places()
    await older()
    await migrate(w.db)
    expect(await places()).toEqual(before)
    expect(before[1].slots.find((s: any) => s.time === '11:00')).toMatchObject({ left: 36 })   // forty less two adults online and two of the partner
    expect(before[2].slots.every((s: any) => s.left === 0)).toBe(true)                          // the closed day stays closed
  })

  it('has nobody’s address and no note in the activity list any more, and the rest of each entry is as it was', async () => {
    const before: [string, object, object][] = [
      ['order.resent', { number: 'AAAA-1111', to: 'guest@example.com', corrected: true }, { number: 'AAAA-1111', corrected: true }],
      ['order.note_added', { number: 'AAAA-1111', note: 'ring Example Guest' }, { number: 'AAAA-1111' }],
      ['voucher.issued', { code: 'GIFT-1', amount: 2500, recipient: 'guest@example.com', reason: 'a prize' }, { code: 'GIFT-1', amount: 2500, reason: 'a prize' }],
      ['order.resent', { number: 'BBBB-2222', address_corrected: false }, { number: 'BBBB-2222', address_corrected: false }],
      ['order.moved', { number: 'BBBB-2222', to: '2027-03-12 11:00' }, { number: 'BBBB-2222', to: '2027-03-12 11:00' }],
      ['device.created', {}, {}],
    ]
    for (const [i, [action, detail]] of before.entries()) await w.db.run(sql`insert into audit_log (id, org_id, actor, action, detail) values (${`old_${i}`}, ${w.orgId}, 'Owner', ${action}, ${sql.json(detail)})`)
    await w.db.run(sql`insert into audit_log (id, org_id, actor, action) values ('old_none', ${w.orgId}, 'Owner', 'order.resent')`)
    await older()
    await migrate(w.db)
    expect(await w.db.query(sql`select action, detail from audit_log where id like 'old_%' order by id`)).toEqual([...before.map(([action, , detail]) => ({ action, detail })), { action: 'order.resent', detail: null }])
  })

  it('is not changed by a second start, nor by an update that was cut off and begins again', async () => {
    await weeksOfWork()
    await older()
    const since = async () => (await w.db.one<{ value: string }>(sql`select value from meta where key = 'sources_since'`))?.value
    expect(await since()).toBeUndefined()
    await migrate(w.db)
    const began = await since(), columns = await columnsNow()
    expect(new Date(began!).getTime()).toBeGreaterThan(Date.now() - 60_000)
    const [first, look] = [await contents(columns), await shape()]
    for (const cut of [false, true]) {
      if (cut) await w.db.run(sql`update meta set value = '4'::jsonb where key = 'schema'`)
      await createApp(w.db, w.app.config, { now: () => new Date('2027-03-10T09:00:00Z') }).ready()
      expect(await contents(columns)).toEqual(first)
      expect(await shape()).toEqual(look)
      expect(await since()).toBe(began)
      expect(await w.db.one(sql`select value from meta where key = 'schema'`)).toEqual({ value: 5 })
    }
  })
})
