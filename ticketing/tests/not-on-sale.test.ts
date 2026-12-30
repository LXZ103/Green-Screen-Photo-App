// Tickets can only be bought for a city where the sale is on. The store offers nothing else, and whatever a page still shows, the server refuses it by itself.
import { beforeAll, describe, expect, it } from 'vitest'
import { sql } from '../server/db/index'
import type { RunCard, ShowDetail } from '../shared/api'
import { buyer, makeWorld, type World } from './helpers'
import { anotherCity } from './shows.test'

let w: World, kiosk: Record<string, string>
beforeAll(async () => {
  w = await makeWorld()
  await w.signIn()
  const made = await w.api('POST', '/api/kiosk/devices', { name: 'foyer', run_id: w.runId })
  expect(made.status).toBe(200)
  kiosk = { authorization: `Bearer ${made.data.token}` }
})
const WAS = { status: 'on_sale', announced: false, starts_on: '2027-02-28', ends_on: '2027-06-08' }
/** the run as staff left it, for as long as it takes */
async function during<T>(change: Partial<typeof WAS>, what: () => Promise<T>, online = true): Promise<T> {
  const put = async (x: typeof WAS, on: boolean) => {
    await w.db.run(sql`update runs set status = ${x.status}, announced = ${x.announced}, starts_on = ${x.starts_on}, ends_on = ${x.ends_on} where id = ${w.runId}`)
    await w.db.run(sql`update ticket_types set online = ${on} where run_id = ${w.runId}`)
  }
  await put({ ...WAS, ...change }, online)
  try { return await what() } finally { await put(WAS, true) }
}
const tickets = () => ({ run: w.slug, access: 'timed', date: '2027-03-10', time: '12:00', tickets: [{ id: w.ids.adult, qty: 1 }] })
const voucher = () => ({ run: w.slug, amount: 2500, buyer, locale: 'en', recipient_name: 'A Friend', recipient_email: 'friend@example.com' })
let visitors = 0
/** everything that can be bought or asked for, by a guest and at a kiosk: what the server says to it. Somebody new each time, because one address may only ask for so many groups */
const answers = async (): Promise<Record<string, string>> => {
  const guest = w.visitor(`10.0.1.${++visitors}`), said = (r: { status: number; data: any }) => (r.status === 200 ? 'yes' : r.data.error.code)
  return {
    quote: said(await guest.api('POST', '/api/quote', tickets())), order: said(await guest.api('POST', '/api/orders', { ...tickets(), buyer, locale: 'en' })),
    open: said(await guest.api('POST', '/api/orders', { run: w.slug, access: 'open', tickets: [{ id: w.ids.flex, qty: 1 }], buyer, locale: 'en' })),
    voucher: said(await guest.api('POST', '/api/voucher-orders', voucher())),
    group: said(await guest.api('POST', '/api/groups', { run: w.slug, programme: 'school', group_name: 'Example School', contact_name: 'A Teacher', contact_email: 'teacher@example.com', size: 20, locale: 'en' })),
    kiosk_quote: said(await w.visitor().api('POST', '/api/quote', tickets(), kiosk)), kiosk: said(await w.visitor().api('POST', '/api/orders', { ...tickets(), locale: 'en' }, kiosk)),
  }
}
const all = (code: string) => Object.fromEntries(['quote', 'order', 'open', 'voucher', 'group', 'kiosk_quote', 'kiosk'].map(k => [k, code]))
const written = async () => (await w.db.one<{ n: number }>(sql`select (select count(*) from orders)::int + (select count(*) from group_bookings)::int + (select count(*) from emails)::int as n`))!.n
const card = async (): Promise<RunCard> => (await w.visitor().api('GET', `/api/shows/${w.slug}`)).data.cities[0]

describe('a city that is not on sale', () => {
  it('sells while it is, before it opens too', async () => {
    expect(await answers()).toEqual(all('yes'))
    // before opening day: a kiosk sells for today, and nobody can come today
    const soon = await during({ starts_on: '2027-03-20' }, async () => ({ card: await card(), quote: await w.visitor().api('POST', '/api/quote', { ...tickets(), date: '2027-03-22' }) }))
    expect(soon.card).toMatchObject({ state: 'soon', can_buy: true }); expect(soon.quote.status).toBe(200)
  })

  for (const [name, change, code, online] of [
    ['whose sale staff stopped', { status: 'paused' }, 'not_on_sale', true],
    ['whose sale staff stopped, shown as coming soon', { status: 'paused', announced: true }, 'not_on_sale', true],
    ['that is only coming', { status: 'draft', announced: true, starts_on: '2027-05-01' }, 'not_found', true],
    ['that is still a secret', { status: 'draft' }, 'not_found', true],
    ['that staff ended', { status: 'ended' }, 'past', true],
    ['whose last day has passed', { ends_on: '2027-03-09' }, 'past', true],
    ['without a ticket for guests', {}, 'not_on_sale', false],
  ] as const) {
    it(`${name}: no quote, no order, no kiosk sale, no gift voucher and no group request`, async () => {
      const before = await written()
      await during(change, async () => {
        expect(await answers()).toEqual(all(code))
        if (code !== 'not_found') expect(await card()).toMatchObject({ can_buy: false, state: code === 'past' ? 'ended' : change && 'starts_on' in change ? 'soon' : 'open' })
      }, online)
      expect(await written()).toBe(before)
    })
  }

  it('says no for that city alone: the others go on selling', async () => {
    const other = await anotherCity(w, 'paused', { status: 'paused' })
    const types = await w.db.query<{ id: string; code: string }>(sql`select id, code from ticket_types where run_id = 'run_paused'`)
    const no = await w.visitor().api('POST', '/api/quote', { ...tickets(), run: other, tickets: [{ id: types.find(t => t.code === 'adult')!.id, qty: 1 }] })
    expect([no.status, no.data.error.code]).toEqual([409, 'not_on_sale'])
    expect((await w.visitor().api('POST', '/api/quote', tickets())).status).toBe(200)
    // a page that was opened before finds out what counts now
    const show: ShowDetail = (await w.visitor().api('GET', `/api/shows/${other}`)).data
    expect(show.chosen).toMatchObject({ slug: other, can_buy: false, on_sale: false }); expect(show.cities.map(c => c.can_buy)).toEqual([true, false])
  })

  it('goes by the clock of each city: over where it is past midnight, while the other one still sells', async () => {
    const last = { ends_on: '2027-03-10' }, tokyo = await anotherCity(w, 'tokyo', last, { timezone: 'Asia/Tokyo' }), honolulu = await anotherCity(w, 'honolulu', last, { timezone: 'Pacific/Honolulu' })
    const sells = async () => Object.fromEntries((await w.visitor().api('GET', `/api/shows/${honolulu}`)).data.cities.map((c: RunCard) => [c.venue.city, c.can_buy]))
    const flex = async (run: string, city: string) => { const id = (await w.db.one<{ id: string }>(sql`select id from ticket_types where run_id = ${`run_${city}`} and code = 'flex'`))!.id; const r = await w.visitor().api('POST', '/api/quote', { run, access: 'open', tickets: [{ id, qty: 1 }] }); return r.status === 200 ? 'yes' : r.data.error.code }
    try {
      w.setNow('2027-03-10T14:59:00Z')   // a minute before midnight in Tokyo, early morning in Honolulu
      expect(await sells()).toMatchObject({ tokyo: true, honolulu: true })
      w.setNow('2027-03-10T15:00:00Z')
      expect(await sells()).toMatchObject({ honolulu: true }); expect(await sells()).not.toHaveProperty('tokyo')
      expect([await flex(tokyo, 'tokyo'), await flex(honolulu, 'honolulu')]).toEqual(['past', 'yes'])
    } finally { w.setNow('2027-03-10T09:00:00Z') }
  })
})

describe('a sale that is stopped while a guest is paying', () => {
  const pay = (token: string) => w.visitor('10.0.0.78').api('POST', `/api/orders/${token}/pay`, { outcome: 'approve' })
  const start = async (path: string, body: unknown): Promise<string> => { const r = await w.visitor('10.0.0.78').api('POST', path, body); expect(r.status, JSON.stringify(r.data)).toBe(200); return r.data.token }

  it('keeps its word for the minutes the places are kept, and after them sells nothing more', async () => {
    const first = await start('/api/orders', { ...tickets(), buyer, locale: 'en' }), late = await start('/api/orders', { ...tickets(), time: '15:00', buyer, locale: 'en' }), gift = await start('/api/voucher-orders', voucher())
    await during({ status: 'paused' }, async () => {
      expect((await pay(first)).data).toMatchObject({ status: 'paid' })
      w.setNow('2027-03-10T11:00:00Z')
      for (const token of [late, gift]) { const no = await pay(token); expect([no.status, no.data.error?.code]).toEqual([409, 'not_on_sale']) }
    })
    // the sale is on again, and the day is not over: then they can still be had
    for (const token of [late, gift]) expect((await pay(token)).data).toMatchObject({ status: 'paid' })
    w.setNow('2027-03-10T09:00:00Z')
  })
})
