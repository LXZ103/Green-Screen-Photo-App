// The update of the database to version 4, for a platform that was selling before it.
// (Which old orders count as practice is in after-practice.test.ts, what old tickets come with in included.test.ts.)
import { beforeEach, describe, expect, it } from 'vitest'
import { sql } from '../server/db/index'
import { migrate } from '../server/db/schema'
import { buyer, makeWorld, type World } from './helpers'

let w: World, partner = ''
beforeEach(async () => {
  w = await makeWorld()
  await w.signIn()
  partner = (await w.api('POST', '/api/admin/ops/partners', { name: 'Example City Pass', code: 'citypass', commission_bps: 0, active: true })).data.id
})

/** a partner's list of tickets without a date, for one person each; answers the import's id */
async function list(name: string, tickets: number, admits = 1): Promise<string> {
  const csv = ['code,name,date,time,type,admits', ...Array.from({ length: tickets }, (_, i) => `${name}-${String(i).padStart(4, '0')},Example Guest,,,Open,${admits}`)].join('\n')
  const done = await w.api('POST', '/api/admin/ops/partner-imports', { partner_id: partner, run_id: w.runId, csv, filename: `${name}.csv` })
  expect(done.data.created, JSON.stringify(done.data)).toBe(tickets)
  return done.data.id
}
const undo = (id: string) => w.api('POST', `/api/admin/ops/partner-imports/${id}/undo`)
/** the database as version 3 left it: a partner's open ticket has no place, and nobody counted it */
async function older(): Promise<void> {
  await w.db.run(sql`update slots s set sold = sold - (select coalesce(sum(admits), 0) from tickets t where t.slot_id = s.id and t.source = 'partner' and t.status <> 'void') where kind = 'open'`)
  await w.db.run(sql`update tickets set slot_id = null where source = 'partner'`)
  await w.db.run(sql`update meta set value = '3'::jsonb where key = 'schema'`)
}
const open = async () => (await w.api('GET', `/api/runs/${w.slug}/day?date=2027-03-11`)).data.open
const start = (qty: number) => w.api('POST', '/api/orders', { run: w.slug, access: 'open', tickets: [{ id: w.ids.flex, qty }], addons: [], buyer, locale: 'en' })

// the limit is fifty open tickets for the whole run
describe('open tickets on the lists of partner sellers', () => {
  it('count against the limit from the update on, once', async () => {
    const order = await start(3)
    await w.api('POST', `/api/orders/${order.data.token}/pay`, { outcome: 'approve' })
    const [kept, undone] = [await list('KEPT', 10, 2), await list('UNDONE', 5)]
    await w.db.run(sql`update tickets set status = 'used' where code = 'KEPT-0000'`)
    await undo(undone)
    await older()
    expect(await open()).toMatchObject({ left: 47 })

    await migrate(w.db)
    expect(await open()).toMatchObject({ left: 27 })
    // the update again, as after a power cut in the middle of it
    await w.db.run(sql`update meta set value = '3'::jsonb where key = 'schema'`)
    await migrate(w.db)
    expect(await open()).toMatchObject({ left: 27 })

    // undoing the list gives its places back, once
    await w.db.run(sql`update tickets set status = 'valid' where code = 'KEPT-0000'`)
    expect((await undo(kept)).data).toMatchObject({ undone: true, voided: 10 })
    expect(await open()).toMatchObject({ left: 47 })
  })

  it('are all counted, also where that is more than the limit: they are sold, and no more are', async () => {
    await list('FIRST', 40)
    await older()
    await w.db.run(sql`delete from slots where kind = 'open'`)   // before version 4 a run that had sold no open tickets of its own had no count of them at all
    await w.db.run(sql`update runs set open_capacity = 30`)
    await migrate(w.db)
    expect(await open()).toMatchObject({ left: 0, state: 'sold_out' })
    expect((await start(1)).data.error?.code).toBe('sold_out')
    expect(await w.db.query(sql`select sold, held from slots where kind = 'open'`)).toEqual([{ sold: 40, held: 0 }])
  })
})
