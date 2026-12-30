// How many places somebody can keep without paying. An unpaid order keeps its places for ten minutes, so one visitor who starts order after order
// could keep whole days off sale: the store limits that per buyer and per internet address, and never so that a venue's guest wifi is in the way.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../server/app'
import { sql } from '../server/db/index'
import { seedOne } from '../server/db/seed/index'
import { createDevice } from '../server/domain/auth'
import { forgetAddresses } from '../server/domain/ratelimit'
import { FIXTURE, makeWorld, type World } from './helpers'

const NOW = '2027-03-10T09:00:00Z', DAY = '2027-03-11'
const HOME = '10.0.5.1', ELSEWHERE = '10.0.5.2'
let w: World

type Answer = { status: number; data: any }
/** a request from one internet address, with nobody signed in */
async function from(ip: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> {
  const res = await w.app.fetch(new Request('http://test' + path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers } }), { ip })
  return { status: res.status, data: await res.json() }
}
interface Wanted { time?: string; adults?: number; email?: string; ip?: string; run?: { slug: string; adult: string }; visit?: Record<string, unknown> }
const start = ({ time = '11:00', adults = 1, email = 'guest@example.com', ip = HOME, run, visit }: Wanted = {}): Promise<Answer> =>
  from(ip, 'POST', '/api/orders', { run: run?.slug ?? w.slug, access: 'timed', date: DAY, time, tickets: [{ id: run?.adult ?? w.ids.adult, qty: adults }], addons: [], buyer: { name: 'Example Guest', email }, locale: 'en', ...visit })
/** starts an order that has to work; answers its token */
async function started(wanted?: Wanted): Promise<string> {
  const r = await start(wanted)
  expect(r.status, JSON.stringify(r.data)).toBe(200)
  return r.data.token
}
const status = async (token: string) => (await from(HOME, 'GET', `/api/orders/${token}`)).data.status
const pay = (token: string) => from(HOME, 'POST', `/api/orders/${token}/pay`, { outcome: 'approve' })
const left = async (time: string, slug = w.slug) => (await from(HOME, 'GET', `/api/runs/${slug}/day?date=${DAY}`)).data.slots.find((s: any) => s.time === time).left
/** a second run of the same company */
async function anotherRun(capacity = 5): Promise<{ slug: string; adult: string }> {
  const id = await seedOne(w.db, w.orgId, { ...FIXTURE, slug: 'other-show', name: 'Other Show', promos: [], run: { ...FIXTURE.run, slot_capacity: capacity } }, 1, new Date(NOW))
  const { slug } = (await w.db.one<{ slug: string }>(sql`select slug from runs where id = ${id}`))!
  return { slug, adult: (await from(HOME, 'GET', `/api/runs/${slug}`)).data.tickets.find((t: any) => t.code === 'adult').id }
}

describe('one buyer', () => {
  beforeEach(async () => { w = await makeWorld() })

  it('has three unpaid orders for a run at most: a fourth gives up the oldest, and its places are free again', async () => {
    const orders = [await started({ time: '11:00', adults: 2 }), await started({ time: '12:00', adults: 2 }), await started({ time: '13:00', adults: 2 })]
    expect([await left('11:00'), await left('12:00'), await left('13:00')]).toEqual([3, 3, 3])
    // the address is the same however it is typed
    orders.push(await started({ time: '14:00', adults: 2, email: 'Guest@Example.COM' }))
    expect(await Promise.all(orders.map(status))).toEqual(['cancelled', 'pending', 'pending', 'pending'])
    expect([await left('11:00'), await left('12:00'), await left('13:00'), await left('14:00')]).toEqual([5, 3, 3, 3])
    orders.push(await started({ time: '15:00' }))
    expect(await Promise.all(orders.map(status))).toEqual(['cancelled', 'cancelled', 'pending', 'pending', 'pending'])
  })

  it('loses nothing to somebody who types the same address somewhere else', async () => {
    const mine = [await started({ time: '11:00' }), await started({ time: '12:00' }), await started({ time: '13:00' })]
    const theirs = [await started({ time: '14:00', ip: ELSEWHERE }), await started({ time: '15:00', ip: ELSEWHERE }), await started({ time: '16:00', ip: ELSEWHERE }), await started({ time: '17:00', ip: ELSEWHERE })]
    expect(await Promise.all(mine.map(status))).toEqual(['pending', 'pending', 'pending'])
    // there the three are counted on their own
    expect(await Promise.all(theirs.map(status))).toEqual(['cancelled', 'pending', 'pending', 'pending'])
  })

  it('has three at most when all are asked for at once, too', async () => {
    const orders = await Promise.all(['11:00', '12:00', '13:00', '14:00', '15:00', '16:00'].map(time => started({ time })))
    expect((await Promise.all(orders.map(status))).filter(s => s === 'pending')).toHaveLength(3)
  })

  it('can have the places of the oldest in the new order, and gives up nothing when that one cannot be made', async () => {
    const orders = [await started({ time: '11:00' }), await started({ time: '12:00', adults: 5 }), await started({ time: '13:00' })]
    // no five places at noon, whoever has them
    expect((await start({ time: '12:00', adults: 5 })).data.error.code).toBe('sold_out')
    expect(await Promise.all(orders.map(status))).toEqual(['pending', 'pending', 'pending'])
    expect([await left('11:00'), await left('12:00'), await left('13:00')]).toEqual([4, 0, 4])
    // all five at eleven: one of them is the buyer's own
    orders.push(await started({ time: '11:00', adults: 5 }))
    expect(await Promise.all(orders.map(status))).toEqual(['cancelled', 'pending', 'pending', 'pending'])
    expect(await left('11:00')).toBe(0)
  })

  it('keeps what is paid for, what is for another run, and what somebody else ordered', async () => {
    const paid = await started({ time: '11:00' })
    expect((await pay(paid)).data.status).toBe('paid')
    const other = await anotherRun()
    const kept = [paid, await started({ time: '11:30', email: 'someone.else@example.com' }), await started({ run: other }), await started({ run: other, time: '12:00' }), await started({ run: other, time: '13:00' })]
    const mine = [await started({ time: '12:00' }), await started({ time: '13:00' }), await started({ time: '14:00' }), await started({ time: '15:00' })]
    expect(await Promise.all(kept.map(status))).toEqual(['paid', 'pending', 'pending', 'pending', 'pending'])
    expect(await Promise.all(mine.map(status))).toEqual(['cancelled', 'pending', 'pending', 'pending'])
  })

  it('does not lose an order to a gift voucher, which keeps no places', async () => {
    const orders = [await started({ time: '11:00' }), await started({ time: '12:00' }), await started({ time: '13:00' })]
    const gift = await from(HOME, 'POST', '/api/voucher-orders', { run: w.slug, amount: 2500, buyer: { name: 'Example Guest', email: 'guest@example.com' }, locale: 'en', recipient_name: 'Friend', recipient_email: 'friend@example.com' })
    expect(gift.status).toBe(200)
    expect(await Promise.all(orders.map(status))).toEqual(['pending', 'pending', 'pending'])
  })
})

describe('one internet address', () => {
  // more places than anybody may keep, so that only the limit can say no: a hundred for each time, so fifty from one address
  const run = { ...FIXTURE.run, slot_capacity: 100, day_capacity: 60, open_capacity: 100 }
  beforeEach(async () => { w = await makeWorld({ ...FIXTURE, run }) })
  /** three buyers who keep all that an address can keep of one entry time */
  const fill = async () => [await started({ adults: 20, email: 'one@example.com' }), await started({ adults: 20, email: 'two@example.com' }), await started({ adults: 10, email: 'three@example.com' })]
  const refused = (r: Answer) => [r.status, r.data.error?.code]

  it('keeps half of an entry time unpaid at most, and of every other time as much again', async () => {
    const other = await anotherRun(100)
    await fill()
    const no = await start({ email: 'four@example.com' })
    expect(refused(no)).toEqual([429, 'held_limit'])
    expect(no.data.error.message).toMatch(/choose another time, or try again in a few minutes/)
    // the refused one left nothing behind
    expect(await left('11:00')).toBe(50)
    expect((await w.db.one<{ n: number }>(sql`select count(*)::int as n from orders`))!.n).toBe(3)
    // another time, another exhibition, and the rest of the world
    await started({ email: 'four@example.com', time: '11:30', adults: 20 })
    await started({ email: 'four@example.com', run: other, adults: 20 })
    await started({ email: 'four@example.com', ip: ELSEWHERE, adults: 20 })
  })

  it('has the same share of day tickets and of open tickets, by the number of places there are now', async () => {
    const day = { access: 'day', time: undefined, tickets: [{ id: w.ids.day, qty: 15 }] }, open = { access: 'open', date: undefined, time: undefined, tickets: [{ id: w.ids.flex, qty: 20 }] }
    for (const email of ['one@example.com', 'two@example.com']) { await started({ visit: day, email }); await started({ visit: open, email }) }
    expect(refused(await start({ visit: { ...day, tickets: [{ id: w.ids.day, qty: 1 }] }, email: 'three@example.com' }))).toEqual([429, 'held_limit'])
    expect(refused(await start({ visit: { ...open, tickets: [{ id: w.ids.flex, qty: 11 }] }, email: 'three@example.com' }))).toEqual([429, 'held_limit'])
    await started({ visit: { ...open, tickets: [{ id: w.ids.flex, qty: 10 }] }, email: 'three@example.com' })
    // staff gave this one time sixty places
    await started({ adults: 20, email: 'one@example.com' })
    await w.db.run(sql`update slots set capacity_override = 60 where kind = 'slot' and time = '11:00'`)
    expect(refused(await start({ adults: 11, email: 'two@example.com' }))).toEqual([429, 'held_limit'])
    await started({ adults: 10, email: 'two@example.com' })
  })

  it('always keeps twenty, or a small room could not be booked at all', async () => {
    const small = await anotherRun(24)
    await started({ run: small, adults: 12, email: 'one@example.com' })
    await started({ run: small, adults: 8, email: 'two@example.com' })
    expect(refused(await start({ run: small, email: 'three@example.com' }))).toEqual([429, 'held_limit'])
    await started({ run: small, adults: 4, email: 'three@example.com', ip: ELSEWHERE })
  })

  it('is the whole connection where addresses are long: one has billions of those to choose from', async () => {
    const small = await anotherRun(24)
    await started({ run: small, adults: 20, email: 'one@example.com', ip: '2001:db8:1:2::1' })
    expect(refused(await start({ run: small, email: 'two@example.com', ip: '2001:DB8:1:2:ffff::9' }))).toEqual([429, 'held_limit'])
    await started({ run: small, email: 'two@example.com', ip: '2001:db8:1:3::1' })
  })

  it('lets twenty-five families on one wifi buy within ten minutes, for the same time and with a card that is declined first', async () => {
    const family = async (i: number) => {
      const visit = { run: w.slug, access: 'timed', date: DAY, time: '11:00', tickets: [{ id: w.ids.adult, qty: 2 }, { id: w.ids.child, qty: 2 }], addons: [] }
      // a price for every press of plus or minus
      for (let n = 0; n < 12; n++) expect((await from(HOME, 'POST', '/api/quote', visit)).status).toBe(200)
      const token = await started({ email: `family${i}@example.com`, visit })
      expect((await from(HOME, 'POST', `/api/orders/${token}/pay`, { outcome: 'decline' })).status).toBe(402)
      expect((await pay(token)).data.status).toBe('paid')
    }
    for (let i = 0; i < 25; i++) await family(i)
    expect(await left('11:00')).toBe(0)
  }, 60_000)

  it('may go on as soon as places are paid for, cancelled or no longer kept', async () => {
    const [first, second] = await fill()
    const more = (email: string) => start({ adults: 20, email })
    expect(refused(await more('four@example.com'))).toEqual([429, 'held_limit'])
    expect((await pay(first)).data.status).toBe('paid')
    expect((await more('four@example.com')).status).toBe(200)
    expect(refused(await more('five@example.com'))).toEqual([429, 'held_limit'])
    await from(HOME, 'POST', `/api/orders/${second}/cancel`)
    expect((await more('five@example.com')).status).toBe(200)
    expect(refused(await more('six@example.com'))).toEqual([429, 'held_limit'])
    w.setNow('2027-03-10T09:11:00Z')
    expect((await more('six@example.com')).status).toBe(200)
  })

  it('is refused without losing an order: what a fourth order would have given up is still there', async () => {
    const orders = [await started({ adults: 5 }), await started({ adults: 20 }), await started({ adults: 20 })]
    await started({ adults: 5, email: 'two@example.com' })
    expect(refused(await start({ adults: 6 }))).toEqual([429, 'held_limit'])
    expect(await Promise.all(orders.map(status))).toEqual(['pending', 'pending', 'pending'])
    // five are given back for five new ones: still fifty
    await started({ adults: 5 })
    expect(await Promise.all(orders.map(status))).toEqual(['cancelled', 'pending', 'pending'])
  })

  it('holds when everybody asks at once', async () => {
    const all = await Promise.all(Array.from({ length: 8 }, (_, i) => start({ adults: 15, email: `guest${i}@example.com` })))
    expect(all.filter(r => r.status === 200)).toHaveLength(3)
    expect(all.filter(r => r.status === 429)).toHaveLength(5)
    expect(await left('11:00')).toBe(55)
  })

  it('is not counted at a kiosk or at the box office', async () => {
    const kiosk = await createDevice(w.db, w.orgId, { kind: 'kiosk', name: 'foyer', run_id: w.runId })
    const key = { authorization: `Bearer ${kiosk.token}` }
    const today = { run: w.slug, access: 'timed', date: NOW.slice(0, 10), time: '11:00', addons: [], buyer: { name: 'Example Guest', email: 'one@example.com' }, locale: 'en' }
    // what this address keeps of the same time from the website is all it may
    for (const [i, qty] of [20, 20, 10].entries()) await started({ visit: { ...today, tickets: [{ id: w.ids.adult, qty }], buyer: { name: 'Example Guest', email: `guest${i}@example.com` } } })
    const orders: Answer[] = []
    for (let i = 0; i < 4; i++) orders.push(await from(HOME, 'POST', '/api/orders', { ...today, tickets: [{ id: w.ids.adult, qty: 5 }] }, key))
    expect(await Promise.all(orders.map(o => status(o.data.token)))).toEqual(Array(4).fill('pending'))
    await w.signIn()
    const sale = await w.api('POST', '/api/staff/sales', { run_id: w.runId, access: 'timed', date: NOW.slice(0, 10), time: '11:00', tickets: [{ id: w.ids.adult, qty: 30 }], buyer: { email: 'one@example.com' }, tenders: [{ type: 'card_terminal' }] })
    expect(sale.status, JSON.stringify(sale.data)).toBe(200)
  })

  it('is written down as a hash that only this installation can make, and only while the order waits to be paid', async () => {
    const kept = async (token: string) => (await w.db.one<{ held_from: string | null }>(sql`select held_from from orders where token = ${token}`))!.held_from
    const [paid, cancelled, lapsed] = [await started({ time: '12:00' }), await started({ time: '13:00' }), await started()]
    const hash = await kept(paid)
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    // there are only four billion short addresses: a plain hash of one can be looked up by trying them all
    expect(hash).not.toBe(createHash('sha256').update(HOME).digest('hex'))
    expect(await kept(lapsed)).toBe(hash)
    expect(await kept(await started({ time: '14:00', ip: ELSEWHERE }))).not.toBe(hash)

    await pay(paid)
    await from(HOME, 'POST', `/api/orders/${cancelled}/cancel`)
    expect([await kept(paid), await kept(cancelled), await kept(lapsed)]).toEqual([null, null, hash])
    w.setNow('2027-03-10T09:11:00Z')
    expect(await left('11:00')).toBe(100)
    expect(await status(lapsed)).toBe('expired')
    expect(await kept(lapsed)).toBeNull()
    // another installation, another key
    w = await makeWorld()
    expect(await kept(await started())).not.toBe(hash)
  })

  it('is forgotten when the time to pay is over, also for an exhibition nobody looks at any more', async () => {
    const kept = async () => (await w.db.query<{ kept: boolean }>(sql`select held_from is not null as kept from orders order by created_at`)).map(o => o.kept)
    await started()
    w.setNow('2027-03-10T09:06:00Z')
    await started({ time: '12:00' })
    // the server does this at every start, and every hour while it runs
    const again = (now: string) => createApp(w.db, w.app.config, { now: () => new Date(now) }).ready()
    await again('2027-03-10T09:09:00Z')
    expect(await kept()).toEqual([true, true])
    await again('2027-03-10T09:11:00Z')
    expect(await kept()).toEqual([false, true])
    await forgetAddresses(w.db, new Date('2027-04-10T09:00:00Z'))
    expect(await kept()).toEqual([false, false])
  })
})
