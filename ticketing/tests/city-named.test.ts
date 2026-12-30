// One show in several cities: wherever an order, a kiosk or a waiting list is named, the city stands beside the show.
import { beforeAll, describe, expect, it } from 'vitest'
import { sql } from '../server/db/index'
import { orderMoved, orderRefunded, type MailOrder } from '../server/domain/emails'
import { buyer, makeWorld, type World } from './helpers'
import { anotherCity } from './shows.test'

let w: World, lakeside: string
beforeAll(async () => {
  w = await makeWorld()
  await w.signIn()
  lakeside = await anotherCity(w, 'lakeside', {}, { name: 'Lake Hall', city: 'Lakeside' })
})
const plain = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
const guest = () => w.visitor('10.0.2.1')
/** the newest email of a kind */
const mail = async (kind: string) => (await w.db.one<{ html: string; text: string }>(sql`select html, body_text as text from emails where kind = ${kind} order by created_at desc, id desc limit 1`))!
async function buy(path: string, body: object): Promise<string> {
  const made = await guest().api('POST', path, body)
  expect(made.status, JSON.stringify(made.data)).toBe(200)
  expect((await guest().api('POST', `/api/orders/${made.data.token}/pay`, { outcome: 'approve' })).status).toBe(200)
  return made.data.number
}

describe('the city beside the show', () => {
  it('stands in the email that lists somebody\'s bookings, and in the staff\'s list over every exhibition. A gift voucher is for no city', async () => {
    const adult = (await w.db.one<{ id: string }>(sql`select id from ticket_types where run_id = 'run_lakeside' and code = 'adult'`))!.id
    const tickets = (run: string, id: string) => ({ run, access: 'timed', date: '2027-03-10', time: '12:00', tickets: [{ id, qty: 1 }], buyer, locale: 'en' })
    const here = await buy('/api/orders', tickets(w.slug, w.ids.adult)), there = await buy('/api/orders', tickets(lakeside, adult))
    const gift = await buy('/api/voucher-orders', { run: w.slug, amount: 2500, buyer, locale: 'en', recipient_name: 'A Friend', recipient_email: 'friend@example.com' })
    await guest().api('POST', '/api/find', { email: buyer.email, locale: 'en' })
    const found = await mail('find'), list = plain(found.html)
    expect(list).toContain(`Lakeside · Order ${there}`)
    expect(list).toContain(`Testville · Order ${here}`)
    expect(list).toMatch(new RegExp(`Test Show\\s+Order ${gift}`))
    expect(found.text).toContain(`Test Show, Lakeside ${there}: `)
    expect(found.text).toContain(`Test Show ${gift}: `)
    const { orders } = (await w.api('POST', '/api/staff/orders/search', { q: buyer.email })).data
    expect(Object.fromEntries(orders.map((o: { number: string; run_short: string }) => [o.number, o.run_short]))).toMatchObject({ [here]: 'Test · Testville', [there]: 'Test · Lakeside' })
  })

  it('stands in what is written when a visit is moved or money goes back', () => {
    const pricing = { currency: 'USD', lines: [], subtotal: 0, discount: 0, promo: null, fees: 0, tax: 0, tax_mode: 'none', tax_rate_bps: 0, tax_label: { en: 'tax', es: 'impuesto' }, total: 0, places: 0 } as MailOrder['pricing']
    const order: MailOrder = { number: 'ABCD-2345', token: 'x'.repeat(32), locale: 'en', currency: 'USD', country: 'US', kind: 'tickets', buyer_name: buyer.name, buyer_email: buyer.email, exhibition: 'Test Show', venue: 'Lake Hall', city: 'Lakeside', address: 'Pier 5', access: 'timed', visit_date: '2027-03-11', visit_time: '11:00', pricing, tickets: [], has_photos: false, can_move: true }
    const moved = orderMoved(order, 'https://t.example', false), back = (kind: string) => plain(orderRefunded({ ...order, kind }, 2000, true, 'https://t.example', false).html)
    expect(plain(moved.html)).toContain('Lake Hall, Lakeside')
    expect(moved.text).toContain('Lake Hall, Lakeside')
    expect(back('tickets')).toContain('Lake Hall, Lakeside')
    expect(back('voucher')).not.toContain('Lakeside')
  })

  it('stands in the answer to a group request', async () => {
    const asked = await guest().api('POST', '/api/groups', { run: w.slug, programme: 'school', group_name: 'Example School', contact_name: 'A Teacher', contact_email: 'teacher@example.com', size: 20, locale: 'es' })
    expect(asked.status).toBe(200)
    const { html, text } = await mail('group')
    expect(plain(html)).toMatch(/Exposición\s+Test Show\s+Test Hall, Testville/)
    expect(text).toContain('Test Show, Test Hall, Testville')
  })

  it('stands beside a kiosk in the back office', async () => {
    await w.api('POST', '/api/kiosk/devices', { name: 'by the lake', run_id: 'run_lakeside' })
    expect((await w.api('GET', '/api/admin/devices')).data).toMatchObject([{ name: 'by the lake', run_name: 'Test Show, Lakeside' }])
  })
})
