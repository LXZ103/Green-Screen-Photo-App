// A venue whose everyday amounts are long numbers. The Colombian peso is kept with two decimals, so a ticket for 42,000 pesos is 4,200,000
// and a good day is more than a 32-bit whole number holds.
import { beforeEach, describe, expect, it } from 'vitest'
import { FIXTURE, makeWorld, type World } from './helpers'

const VAT = { mode: 'included' as const, rate_bps: 1900, label: { en: 'VAT', es: 'IVA' } }
let w: World
beforeEach(async () => {
  w = await makeWorld({
    ...FIXTURE,
    venue: { ...FIXTURE.venue, country: 'CO', timezone: 'America/Bogota', currency: 'COP', tax: VAT },
    run: { ...FIXTURE.run, day_capacity: 600, fee: { per_ticket: 0, display: 'included' } },
    tickets: FIXTURE.tickets.map(t => (t.code === 'day' ? { ...t, price: 4_200_000 } : t)),
  })
  // payments are stamped by the database's own clock, so "taken today" is asked for on the real date
  w.setNow(new Date().toISOString())
  await w.signIn()
})

/** day tickets for March, sold at the box office today */
async function sell(qty: number): Promise<{ id: string; total: number }> {
  const sale = await w.api('POST', '/api/staff/sales', { run_id: w.runId, access: 'day', date: '2027-03-11', tickets: [{ id: w.ids.day, qty }], tenders: [{ type: 'card_terminal' }] })
  expect(sale.status, JSON.stringify(sale.data)).toBe(200)
  return { id: sale.data.order.id, total: sale.data.order.view.pricing.total }
}

describe('large amounts', () => {
  it('a day that takes more than 21.5 million pesos still opens the overview', async () => {
    for (let i = 0; i < 7; i++) expect((await sell(80)).total).toBe(336_000_000)
    const today = await w.api('GET', '/api/admin/today')
    expect(today.status, JSON.stringify(today.data)).toBe(200)
    expect(today.data.runs[0]).toMatchObject({ currency: 'COP', taken: 2_352_000_000 })
  })

  it('an order above a million pesos can be refunded in the back office, in every way there is', async () => {
    const id = (await sell(30)).id                               // 1,260,000 pesos
    const ask = (path: string, body: Record<string, unknown>) => w.api('POST', `/api/admin/orders/${id}/${path}`, body)
    // an amount by hand
    expect((await ask('refund-preview', { mode: 'amount', amount: 110_000_000 })).data).toMatchObject({ amount: 110_000_000 })
    // more than was paid is still refused, by the check that knows what was paid
    const tooMuch = await ask('refund', { mode: 'amount', amount: 126_000_001, reason: 'too much' })
    expect([tooMuch.status, tooMuch.data.error.code]).toEqual([400, 'amount'])
    // everything, the way the screen sends it: with the amount its preview showed
    const preview = await ask('refund-preview', { mode: 'full' })
    expect(preview.data.amount).toBe(126_000_000)
    const done = await ask('refund', { mode: 'full', reason: 'the school cancelled', expect: preview.data.amount })
    expect(done.status, JSON.stringify(done.data)).toBe(200)
    expect(done.data).toMatchObject({ refund: { amount: 126_000_000 }, order: { status: 'refunded', refunded: 126_000_000 } })
  })

  it('and a price typed with too many noughts is still refused', async () => {
    const ticket = (await w.api('GET', `/api/admin/runs/${w.runId}/ticket-types`)).data[0]
    const no = await w.api('PUT', `/api/admin/runs/${w.runId}/ticket-types/${ticket.id}`, { ...ticket, price: 100_000_001 })
    expect(no.data.error.fields).toHaveProperty('price')
  })
})
