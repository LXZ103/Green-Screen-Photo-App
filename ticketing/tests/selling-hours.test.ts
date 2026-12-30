// Until when, and for which day, tickets are sold: in the store, at a kiosk and at the box office.
import { beforeEach, describe, expect, it } from 'vitest'
import { createDevice } from '../server/domain/auth'
import { buyer, FIXTURE, makeWorld, type World } from './helpers'

// Wednesday 10 March 2027, 09:00 at the venue. The doors are open from 10:00 to 18:00, last entry is an hour before closing.
const TODAY = '2027-03-10', TOMORROW = '2027-03-11'
const guest = { cookie: '' }
let w: World
beforeEach(async () => { w = await makeWorld() })

const day = async (date: string, headers: Record<string, string> = guest) => (await w.api('GET', `/api/runs/${w.slug}/day?date=${date}`, undefined, headers)).data
const times = async (date: string) => (await day(date)).slots.map((s: any) => s.time)

describe('entry times', () => {
  it('never start when the doors close, even when guests may come until the last minute', async () => {
    expect((await times(TOMORROW)).at(-1)).toBe('17:00')
    w = await makeWorld({ ...FIXTURE, run: { ...FIXTURE.run, last_entry_minutes: 0 } })
    expect((await times(TOMORROW)).slice(-2)).toEqual(['17:00', '17:30'])
    const late = await w.api('POST', '/api/orders', { run: w.slug, access: 'timed', date: TOMORROW, time: '18:00', tickets: [{ id: w.ids.adult, qty: 1 }], buyer, locale: 'en' })
    expect([late.status, late.data.error.code]).toEqual([400, 'no_such_time'])
    // the day holds the places of its sixteen entry times, not of a seventeenth
    const month = (await w.api('GET', `/api/runs/${w.slug}/calendar?access=timed&month=2027-03`)).data
    expect(month.days.find((d: any) => d.date === TOMORROW).left).toBe(16 * 5)
  })
})

describe('a kiosk', () => {
  let key: Record<string, string>
  beforeEach(async () => {
    const made = await createDevice(w.db, w.orgId, { kind: 'kiosk', name: 'foyer', run_id: w.runId })
    key = { cookie: '', authorization: `Bearer ${made.token}` }
  })
  const ask = (path: string, body: Record<string, unknown>) => w.api('POST', path, { run: w.slug, addons: [], buyer: {}, locale: 'en', ...body }, key)
  const timed = (date: string) => ({ access: 'timed', date, time: '11:00', tickets: [{ id: w.ids.adult, qty: 1 }] })
  const allDay = (date: string) => ({ access: 'day', date, tickets: [{ id: w.ids.day, qty: 1 }] })

  it('sells for today only, whatever is sent with its key', async () => {
    for (const path of ['/api/quote', '/api/orders']) {
      for (const body of [timed(TOMORROW), allDay(TOMORROW), timed('2027-04-20'), timed('2027-03-09'), allDay('2027-03-09')]) {
        const no = await ask(path, body)
        expect([path, no.status, no.data.error?.code]).toEqual([path, 400, 'today_only'])
      }
      for (const body of [timed(TODAY), allDay(TODAY)]) expect((await ask(path, body)).status).toBe(200)
    }
    // nothing is kept for the other days
    expect((await day(TOMORROW)).slots.every((s: any) => s.left === 5)).toBe(true)
  })
  it('still sells open tickets, which have no day', async () => {
    const open = await ask('/api/orders', { access: 'open', tickets: [{ id: w.ids.flex, qty: 1 }] })
    expect([open.status, open.data.visit_date]).toEqual([200, null])
  })
  it('and a guest at home still books any open day', async () => {
    const order = await w.api('POST', '/api/orders', { run: w.slug, ...timed('2027-04-20'), addons: [], buyer, locale: 'en' }, guest)
    expect(order.status).toBe(200)
  })
  it('knows today by the clock at the venue', async () => {
    // half past eleven at night in London is already tomorrow in Tokyo
    w = await makeWorld({ ...FIXTURE, venue: { ...FIXTURE.venue, timezone: 'Asia/Tokyo' } })
    const made = await createDevice(w.db, w.orgId, { kind: 'kiosk', name: 'foyer', run_id: w.runId })
    key = { cookie: '', authorization: `Bearer ${made.token}` }
    w.setNow('2027-03-10T23:30:00Z')
    expect((await ask('/api/orders', timed(TOMORROW))).status).toBe(200)
  })
})

describe('day tickets for today', () => {
  const state = async (at: string) => {
    w.setNow(`${TODAY}T${at}:00Z`)
    const staff = await w.api('GET', `/api/staff/runs/${w.runId}/day?date=${TODAY}`)
    const month = await w.api('GET', `/api/runs/${w.slug}/calendar?access=day&month=2027-03`, undefined, guest)
    return { guests: (await day(TODAY)).day.state, calendar: month.data.days.find((d: any) => d.date === TODAY).state, box_office: staff.data.day.day.state }
  }
  it('are sold online until last entry, and at the box office until the doors close', async () => {
    await w.signIn()
    expect(await state('17:00')).toEqual({ guests: 'available', calendar: 'available', box_office: 'available' })
    expect(await state('17:01')).toEqual({ guests: 'past', calendar: 'past', box_office: 'available' })
    const sale = await w.api('POST', '/api/staff/sales', { run_id: w.runId, access: 'day', date: TODAY, tickets: [{ id: w.ids.day, qty: 1 }], tenders: [{ type: 'cash', tendered: 5000 }] })
    expect(sale.status, JSON.stringify(sale.data)).toBe(200)
    const online = await w.api('POST', '/api/orders', { run: w.slug, access: 'day', date: TODAY, tickets: [{ id: w.ids.day, qty: 1 }], buyer, locale: 'en' }, guest)
    expect([online.status, online.data.error.code]).toEqual([409, 'past'])
    expect(await state('18:00')).toMatchObject({ box_office: 'available' })
    expect(await state('18:01')).toEqual({ guests: 'past', calendar: 'past', box_office: 'past' })
  })
})
