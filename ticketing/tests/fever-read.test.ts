// What we take out of an answer of fever's, and above all what we do not. Nobody has seen a real answer yet, so every field may be missing or hold anything:
// one strange order must never stop the others. The answers in fixtures/fever-feed.json are invented, and so are the people in them.
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { FEE_LIKE, feverMoment, plainName, plainRef, plainShowRef, plainZone, readFeedOrder, readFeedOrders } from '../server/domain/fever-read'

const FEED = JSON.parse(readFileSync(new URL('./fixtures/fever-feed.json', import.meta.url), 'utf8'))
const ZONE = process.env.TZ
afterEach(() => { if (ZONE === undefined) delete process.env.TZ; else process.env.TZ = ZONE })

/** an order with one ticket, everything told */
const order = (over: object = {}): any => ({
  id: 70020001, parent_order_id: null, created_date_utc: '2027-03-01 15:04:05', updated_date_utc: '2027-03-02 10:00:00', currency: 'USD', surcharge: 0, purchase_channel: 'marketplace', channel: 'whitelabel-example',
  plan: { id: 880001, name: 'Northlight' }, coupon: { code: '-' }, utm: null, buyer: { marketing_preference: null }, payment_details: [], onsite: null, order_items: [item()], ...over,
})
const item = (over: object = {}, session: object = {}): any => ({
  id: 81000001, status: 'ACTIVE', cancellation_type: null, unitary_price: 32, discount: 0, surcharge: 4.91, purchase_date_utc: '2027-03-01 15:04:05', validated_date_utc: null, is_invite: false, guestlist: null,
  plan_code: { id: 91000001, cd_barcode: 'NLX 7Q2', redeemed_date_utc: null },
  session: { name: 'Adult Ticket', start_date_utc: '2027-03-13 19:00:00.000 Z', is_addon: false, addon_category: null, is_shop_product: false, venue: { city: 'Exampleville', timezone: 'America/New_York' }, ...session }, ...over,
})
const paid = (amount: unknown, over: object = {}) => ({ payment_type: 'purchase', payment_status: 'success', payment_amount: amount, payment_date_utc: '2027-03-01 15:04:07.512', ...over })
const back = (amount: unknown, at: unknown = '2027-03-05 16:20:03.118') => ({ payment_type: 'refund', payment_status: 'success', payment_amount: amount, payment_date_utc: at })
const desk = (amount: unknown, at: unknown = '2027-03-05 16:20:02.450') => ({ amount, performed_at_utc: at })
/** the order as read, or a test that fails */
const read = (o: any) => { const out = readFeedOrder(o); if (!out) throw new Error(`it was left out: ${readFeedOrders([o]).odd.map(x => x.reason)}`); return out }
/** why the whole order is left out */
const why = (o: any): string => { const r = readFeedOrders([o]); return r.left_out === 1 && !r.orders.length && r.odd.length === 1 ? r.odd[0].reason : `it was read: ${JSON.stringify(r.odd)}` }

describe('an order of fever\'s', () => {
  it('becomes one of ours, with the visit on the venue\'s clock', () => {
    const ticket = { kind: 'ticket', free: false, qty: 1, visit_date: '2027-03-13', visit_time: '14:00' }
    expect(read(FEED.page_0.data[0])).toEqual({
      ref: '70010001', parent_ref: null, show: { ref: '880001', name: 'Northlight: An Invented Exhibition', city: 'Exampleville', timezone: 'America/New_York' },
      sold_at: '2027-03-01T15:04:05.000Z', currency: 'USD', paid: 10272, paid_back: [], source: 'instagram', medium: 'paid_social', campaign: 'northlight_spring', content: 'video_a', term: null, site: 'instagram.com',
      channel: 'whitelabel-example-northlight', own_shop: false, promo: 'OPENING10', news: true, changed_at: '2027-03-13T19:06:12.000Z',
      tickets: [
        { ...ticket, ref: '81000001', name: 'Adult Ticket', price: 3200, discount: 320, fee: 491, state: 'used', door_code: 'NLX7Q2M4AA' },
        { ...ticket, ref: '81000002', name: 'Adult Ticket', price: 3200, discount: 320, fee: 491, state: 'valid', door_code: 'NLX7Q2M4AB' },
        { ...ticket, ref: '81000003', name: 'Child Ticket', price: 2200, discount: 220, fee: 350, state: 'valid', door_code: 'NLX7Q2M4AC' },
        { ...ticket, ref: '81000004', name: 'Souvenir Photo', kind: 'extra', price: 1200, discount: 0, fee: 0, state: 'valid', door_code: null },
      ],
    })
  })

  it('of the sample are all read but the two that say too little', () => {
    const first = readFeedOrders([...FEED.page_0.data, ...FEED.page_1.data])
    expect([first.orders.length, first.left_out, first.odd]).toEqual([8, 2, [
      { ref: '70010009', reason: 'it does not say which event it is for' }, { ref: '70010010', reason: 'it does not say which event it is for' },
    ]])
    expect(first.orders.map(o => [o.ref, o.parent_ref, o.paid, o.own_shop, o.promo, o.tickets.map(t => `${t.state}${t.free ? ' free' : ''}`).join(', ')])).toEqual([
      ['70010001', null, 10272, false, 'OPENING10', 'used, valid, valid, valid'], ['70010002', null, 7382, true, null, 'cancelled, valid'], ['70010003', null, 6241, false, null, 'moved, moved'],
      ['70010004', '70010003', 0, false, null, 'valid, valid'], ['70010005', null, 6400, false, null, 'used, cancelled'], ['70010006', null, null, false, null, 'valid'],
      ['70010007', null, null, false, null, 'valid free, valid free'], ['70010008', null, 7382, false, null, 'used, valid'],
    ])
    // the open ticket has the date that means "no date"
    expect(first.orders[5].tickets[0]).toMatchObject({ name: 'Open Ticket', visit_date: null, visit_time: null })
  })

  it('leaves everybody\'s name, address, number and answers where they are', () => {
    // every text that stands beside a person in the sample, wherever it is
    const people = new Set<string>(), look = (v: any, inPerson: boolean): void => {
      if (Array.isArray(v)) for (const x of v) look(x, inPerson)
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) look(x, inPerson || /^(buyer|owner|cashier|booking_questions|business|purchase_location_source|billing_zip_code|staff_notes)$/.test(k))
      else if (inPerson && typeof v === 'string' && v.length > 2) people.add(v)
    }
    look(FEED, false)
    expect([people.has('alma@example.com'), people.has('Alma'), people.size > 10]).toEqual([true, true, true])
    const kept = JSON.stringify(readFeedOrders([...FEED.page_0.data, ...FEED.page_1.data, ...FEED.later_page_0.data]))
    // (the show is called an example too, and the zip code of zeros stands in every ticket's number)
    expect([...people].filter(p => kept.includes(p) && !['Example', 'Invented', 'Exampleville', '00000'].includes(p))).toEqual([])
    expect(kept).not.toContain('@')
  })
})

describe('each field', () => {
  it('that numbers something may be a number or a text', () => {
    expect([read(order({ id: ' 7 ' })).ref, read(order({ parent_order_id: '70010003' })).parent_ref, read(order({ plan: { id: 'A-1', name: 'x' } })).show.ref]).toEqual(['7', '70010003', 'A-1'])
    expect([plainRef('x'.repeat(65)), plainRef('anna@example.com'), plainRef({}), plainRef('')]).toEqual([null, null, null, null])
  })

  it('of the show: a name, a city and a time zone, or what stands for them', () => {
    expect(read(order({ plan: { id: 5 } })).show).toEqual({ ref: '5', name: 'event 5', city: 'Exampleville', timezone: 'America/New_York' })
    expect(read(order({ order_items: [item({}, { venue: null }), item({ id: 2 })] })).show).toMatchObject({ city: 'Exampleville', timezone: 'America/New_York' })
    expect(read(order({ order_items: [item({}, { venue: null })] })).show).toMatchObject({ city: null, timezone: null })
  })

  it('of its day: made, else first paid for', () => {
    expect(read(order({ created_date_utc: null, order_items: [item({ purchase_date_utc: '2027-03-04 10:00:00' }), item({ id: 2, purchase_date_utc: '2027-03-03 09:00:00' })] })).sold_at).toBe('2027-03-03T09:00:00.000Z')
    expect(why(order({ created_date_utc: null, order_items: [item({ purchase_date_utc: null })] }))).toBe('it does not say on which day it was sold')
    expect(why(order({ created_date_utc: '1899-12-31 00:00:00' }))).toBe('it does not say on which day it was sold')
    const at = (now: string) => readFeedOrders([order({ created_date_utc: '2027-03-03 12:00:00' })], new Date(now)).odd.map(x => x.reason)
    expect([at('2027-03-03T11:59:00Z'), at('2027-03-01T00:00:00Z')]).toEqual([[], ['its day of sale has not come yet']])
    // the later change counts. One that is dated years ahead would beat every real one for all that time
    const change = (updated_date_utc: string) => { const r = readFeedOrders([order({ updated_date_utc })], new Date('2027-03-03T12:00:00Z')); return [r.orders[0].changed_at, ...r.odd.map(x => x.reason)] }
    expect([change('2027-03-03 12:01:00'), change('2035-01-01 00:00:00')]).toEqual([['2027-03-03T12:01:00.000Z'], [null, 'its last change is dated in the future: that date is left out']])
  })

  it('of the words that say where a guest came from', () => {
    const o = read(order({ utm: { source: 'Instagram ', medium: 'PAID_social', campaign: 'March Letter', content: null, term: '-', referring_domain: 'https://www.google.com/search?q=x' }, coupon: { code: ' summer10 ' } }))
    expect([o.source, o.medium, o.campaign, o.content, o.term, o.site, o.promo]).toEqual(['instagram', 'paid_social', 'march letter', null, null, 'google.com', 'SUMMER10'])
    // a letter with the reader's address in its link
    const anna = read(order({ utm: { source: 'mail', content: 'anna@example.com', term: 'anna%40example.com', referring_domain: 'anna@example.com' }, coupon: { code: 'anna@example.com' } }))
    expect([anna.source, anna.content, anna.term, anna.site, anna.promo]).toEqual(['mail', null, null, null, null])
  })

  it('of where it was sold, and whether the guest wants news', () => {
    expect([read(order({ channel: 'fever-marketplace' })), read(order({ channel: null })), read(order({ channel: null, purchase_channel: null }))].map(o => [o.channel, o.own_shop])).toEqual([['fever-marketplace', true], ['marketplace', false], [null, false]])
    expect([true, false, null, 'yes', undefined].map(v => read(order({ buyer: { marketing_preference: v } })).news)).toEqual([true, false, null, null, null])
  })

  it('of a ticket\'s state', () => {
    const state = (over: object) => read(order({ order_items: [item(over)] })).tickets[0].state
    expect(['ACTIVE', 'PURCHASED', 'TRANSFERRED', 'CANCELLED', 'CANCELED', 'cancelled', null].map(status => state({ status }))).toEqual(['valid', 'valid', 'valid', 'cancelled', 'cancelled', 'cancelled', 'valid'])
    expect([state({ status: 'CANCELLED', cancellation_type: 'RESCHEDULE' }), state({ cancellation_type: 'RESCHEDULE' }), state({ cancellation_type: 'REFUND' })]).toEqual(['moved', 'moved', 'cancelled'])
    expect([state({ validated_date_utc: '2027-03-13 18:52:31' }), state({ plan_code: { redeemed_date_utc: '2027-03-13 18:52:31.000 Z' } }), state({ status: 'CANCELLED', validated_date_utc: '2027-03-13 18:52:31' })]).toEqual(['used', 'used', 'cancelled'])
    // a word nobody has told us about counts as a good ticket, and is said
    expect(readFeedOrders([order({ order_items: [item({ status: 'ON_HOLD' })] })]).odd).toEqual([{ ref: '70020001', reason: 'fever has a word for a ticket that we do not know, “on_hold”: it counts as a good one' }])
    for (const status of ['for Alma Example', 'Alma', 'alma']) expect(readFeedOrders([order({ order_items: [item({ status })] })]).odd).toEqual([{ ref: '70020001', reason: 'fever has a word for a ticket that we do not know: it counts as a good one' }])
  })

  it('of what a ticket is: one that lets somebody in, an extra, a charge of fever\'s, a gift', () => {
    const ticket = (over: object, session: object = {}) => { const t = read(order({ surcharge: null, order_items: [item(over, session)] })).tickets[0]; return t && [t.kind, t.free, t.price, t.discount, t.fee] }
    expect(ticket({})).toEqual(['ticket', false, 3200, 0, 491])
    expect(ticket({}, { is_addon: true, addon_category: 'regular' })).toEqual(['extra', false, 3200, 0, 491])
    for (const addon_category of FEE_LIKE) expect(ticket({ unitary_price: 4, discount: 0.5, surcharge: null }, { is_addon: true, addon_category })).toEqual(['fee', false, 0, 0, 350])
    expect(ticket({ is_invite: true })).toEqual(['ticket', true, 0, 0, 0])
    expect(ticket({ guestlist: { id: 'x' } })).toEqual(['ticket', true, 0, 0, 0])
    // a book from the shop is no ticket, and an order with nothing else in it is none for us
    expect(read(order({ order_items: [item({ id: 1 }, { is_shop_product: true }), item({ id: 2 })] })).tickets.map(t => t.ref)).toEqual(['2'])
    expect(why(order({ order_items: [item({}, { is_shop_product: true })] }))).toBe('there is no ticket in it')
    expect(ticket({ unitary_price: null, discount: null, surcharge: null })).toEqual(['ticket', false, null, 0, null])   // not told is not nought
  })

  it('of the visit: some dates mean that there is none', () => {
    const visit = (start: unknown) => { const t = read(order({ order_items: [item({}, { start_date_utc: start })] })).tickets[0]; return [t.visit_date, t.visit_time] }
    // the night the clocks change in new york
    expect(['04:59', '05:00', '06:59', '07:00'].map(t => visit(`2027-03-14 ${t}:00`))).toEqual([['2027-03-13', '23:59'], ['2027-03-14', '00:00'], ['2027-03-14', '01:59'], ['2027-03-14', '03:00']])
    for (const none of ['2025-01-01 00:00:00.000 Z', '2099-12-31 23:59:59', '9999-12-31', null, '']) expect(visit(none), String(none)).toEqual([null, null])
    expect(readFeedOrders([order({ order_items: [item({}, { start_date_utc: '2099-12-31 23:59:59' })] })]).odd).toEqual([])
    expect(readFeedOrders([order({ order_items: [item({}, { start_date_utc: 'soon' })] })]).odd).toEqual([{ ref: '70020001', reason: 'one of its visit days cannot be read and is left out' }])
  })

  it('of the number of a ticket: its own, else the one of its code, and never the same twice', () => {
    const refs = (...l: object[]) => read(order({ order_items: l.map(x => item(x)) })).tickets.map(t => t.ref)
    expect(refs({ id: 1 }, { id: 2 })).toEqual(['1', '2'])
    expect(refs({ id: null, plan_code: { id: 9 } }, { id: null, plan_code: { id: 9 } }, { id: null, plan_code: { id: 9 } }, { id: null, plan_code: null })).toEqual(['9', '9-2', '9-3', 'line-4'])
    // the same ticket twice in one answer is one ticket, and the last word counts
    expect(read(order({ order_items: [item(), item({ id: 2 }), item({ status: 'CANCELLED' })] })).tickets.map(t => [t.ref, t.state])).toEqual([['81000001', 'cancelled'], ['2', 'valid']])
    const long = 'x'.repeat(62)
    expect(refs(...['a', 'b', 'c'].map(() => ({ id: null, plan_code: { id: `${long}-2` } })), { id: `${long.slice(0, 58)}-2` })).toHaveLength(4)
  })
})

describe('the money of an order', () => {
  it('is what the payments say that went through', () => {
    expect(read(order({ payment_details: [paid(36.91), paid(10, { payment_status: 'failed' }), paid(12, { payment_status: 'pending' }), paid(3.09)] })).paid).toBe(4000)
    expect(read(order({ payment_details: [] })).paid).toBeNull()                                  // not told
    expect(read(order({ parent_order_id: 5, payment_details: [] })).paid).toBe(0)                 // on a changed booking: nothing more was paid
    expect(read(order({ payment_details: [paid(10), paid(null)] })).paid).toBeNull()              // one payment for several orders
  })

  it('knows currencies without cents, and with three signs behind the point', () => {
    expect([read(order({ currency: 'JPY', payment_details: [paid(3200)] })), read(order({ currency: 'KWD', payment_details: [paid(3.2)] })), read(order({ currency: 'eur', payment_details: [paid('19.99')] }))].map(o => [o.currency, o.paid])).toEqual([['JPY', 3200], ['KWD', 3200], ['EUR', 1999]])
  })

  it('has fever\'s fee on the tickets, or once on the first that was sold and is still there', () => {
    const fees = (surcharge: unknown, ...l: any[]) => read(order({ surcharge, order_items: l.map((x, i) => ({ ...x, id: i + 1 })) })).tickets.map(t => t.fee), none = { surcharge: null }
    expect(fees(9.82, item(), item())).toEqual([491, 491])
    expect(fees(9.82, item(none), item(none))).toEqual([982, null])
    expect(fees(9.82, item({ surcharge: 0 }), item({ surcharge: 0 }))).toEqual([982, 0])
    expect(fees(9.82, item({ ...none, is_invite: true }), item({ ...none, cancellation_type: 'RESCHEDULE' }), item(none))).toEqual([0, null, 982])
    expect(fees(null, item(none))).toEqual([null])
  })

  it('counts money back once when the card refund stands in fever\'s list of the desk too', () => {
    const got = (cards: object[], atDesk: unknown) => read(order({ payment_details: [paid(105.73), ...cards], onsite: { cancellations: atDesk } })).paid_back.map(b => b.amount)
    expect(got([back(-32)], [desk(32)])).toEqual([3200])
    for (const [card, cash] of [['2027-03-05 23:59:59', '2027-03-06 00:00:01'], ['2027-03-06 04:59:59', '2027-03-06 05:00:01']]) expect(got([back(-32, card)], [desk(32, cash)])).toEqual([3200])   // the same minute, over midnight in utc and at the venue
    expect(got([back(-32, null)], [desk(32)])).toEqual([3200])
    expect(got([back(-64)], [desk(32), desk(32)])).toEqual([6400])                                             // one sum on the card, ticket by ticket at the desk
    expect(got([back(-32), back(-32)], [desk(64)])).toEqual([3200, 3200])
    // cash stands only in the desk's list
    expect(got([], [desk(32)])).toEqual([3200])
    expect(got([], null)).toEqual([])
  })

  it('and twice when it was twice: on the card online, and in cash at the desk for the other ticket', () => {
    const got = (cards: object[], atDesk: object[]) => read(order({ payment_details: [paid(73.82), ...cards], onsite: { cancellations: atDesk } })).paid_back
    expect(got([back(-32, '2027-03-05 16:20:03')], [desk(32, '2027-03-09 11:00:00')])).toEqual([{ at: '2027-03-05T16:20:03.000Z', amount: 3200 }, { at: '2027-03-09T11:00:00.000Z', amount: 3200 }])
    expect(got([back(-32)], [desk(22)]).map(b => b.amount)).toEqual([3200, 2200])
    expect(got([back(-32)], [desk(32), desk(32, '2027-03-09 11:00:00')]).map(b => b.amount)).toEqual([3200, 3200])
  })
})

describe('a moment', () => {
  const SAME = '2027-03-01T14:30:05.000Z'
  it('is read in every way fever writes one, wherever this computer stands', () => {
    for (const zone of ['UTC', 'Asia/Tokyo', 'America/Los_Angeles']) {
      process.env.TZ = zone
      expect(new Date(2027, 2, 1).getTimezoneOffset(), zone).toBe({ UTC: 0, 'Asia/Tokyo': -540, 'America/Los_Angeles': 480 }[zone])   // the computer has really moved
      for (const text of ['2027-03-01T14:30:05Z', '2027-03-01 14:30:05', '2027-03-01 14:30:05.763', '2027-03-01 14:30:05.789 Z', '2027-03-01T14:30:05', ' 2027-03-01T14:30:05.000Z ']) expect(feverMoment(text)?.toISOString(), `${zone} ${text}`).toBe(SAME)
      expect([feverMoment('2027-03-01')?.toISOString(), feverMoment('2027-03-01 14:30')?.toISOString()]).toEqual(['2027-03-01T00:00:00.000Z', '2027-03-01T14:30:00.000Z'])
      const o = read(FEED.page_0.data[0])
      expect([o.sold_at, o.tickets[0].visit_date, o.tickets[0].visit_time]).toEqual(['2027-03-01T15:04:05.000Z', '2027-03-13', '14:00'])
    }
  })

  it('that is none is none', () => {
    for (const none of ['2027-02-31', '2027-13-01', '2027-00-10', '2027-03-01 24:00:00', '2027-03-01 10:60', '01/03/2027', '2027-03-01T14:30:05+02:00', '1772375405', 1772375405, '', null, undefined, {}, [], 'tomorrow', '2099-01-01']) expect(feverMoment(none), String(none)).toBeNull()
    expect(feverMoment('2028-02-29')?.toISOString()).toBe('2028-02-29T00:00:00.000Z')
  })
})

describe('a stranger\'s text', () => {
  it('with a time zone nobody knows: the order is in, without its visit days, and is named', () => {
    for (const timezone of ['Mars/Olympus', 'Eastern Time (US & Canada)', '+02:00', '???', 'x'.repeat(500)]) {
      const r = readFeedOrders([order({ order_items: [item({}, { venue: { city: 'Exampleville', timezone } })] }), order({ id: 2 })])
      expect([r.orders.length, r.left_out, r.odd], timezone).toEqual([2, 0, [{ ref: '70020001', reason: 'its time zone is none we know: the order is in, its visit days are left out' }]])
      expect([r.orders[0].show.timezone, r.orders[0].tickets[0].visit_date, r.orders[0].tickets[0].visit_time, r.orders[0].tickets[0].price]).toEqual([null, null, null, 3200])
    }
    expect([plainZone('Europe/Madrid'), plainZone('UTC'), plainZone('Etc/GMT+5'), plainZone('GMT+5'), plainZone(5)]).toEqual(['Europe/Madrid', 'UTC', 'Etc/GMT+5', null, null])
  })

  it('is cut between signs, never through the middle of an emoji', () => {
    for (let n = 195; n < 203; n++) {
      const name = `${'a'.repeat(n)}${'🚢'.repeat(4)}`, o = read(order({ plan: { id: 1, name }, order_items: [item({}, { name, venue: { city: name } })] }))
      for (const s of [o.show.name, o.show.city!, o.tickets[0].name]) expect(/\p{Cs}/u.test(s), `${n}`).toBe(false)
      expect([...o.show.name].length).toBe(Math.min(200, n + 4))
    }
    // half an emoji that came like that, and signs the database refuses or that turn a line around
    const o = read(order({ plan: { id: 1, name: 'ship \ud83d \u0000and \u202Eback\u202C' }, order_items: [item({}, { name: '\ud83d' })] }))
    expect([o.show.name, o.tickets[0].name]).toEqual(['ship and back', 'ticket'])
  })

  it('that holds an email address is not kept, and a name with an @ in it is', () => {
    expect([plainName('Jazz @ The Hall'), plainName('for anna@example.com'), plainName('for anna%40example.com'), plainName('  '), plainName(12)]).toEqual(['Jazz @ The Hall', null, null, null, '12'])
    expect([plainShowRef('n:jazz @ the hall'), plainShowRef('n:anna@example.com'), plainShowRef(`n:${'x'.repeat(150)}`), plainShowRef('880001'), plainShowRef('n:'), plainShowRef('anna@example.com')]).toEqual(['n:jazz @ the hall', null, `n:${'x'.repeat(150)}`, '880001', null, null])
    const o = read(order({ plan: { id: 1, name: 'private view for anna@example.com' }, order_items: [item({}, { name: 'anna@example.com' })] }))
    expect(JSON.stringify(o)).not.toContain('@')
  })

  it('never stands in a reason', () => {
    const odd = readFeedOrders([order({ currency: 'Alma Example' }), order({ id: 'alma@example.com' }), order({ plan: { id: 'alma@example.com' } }), order({ payment_details: [paid('Alma')] }), order({ order_items: [item({ status: 'Alma Example', cancellation_type: 'alma@example.com' })] })]).odd
    expect(odd.map(x => x.reason)).toEqual([
      'its currency is none we know', 'it has no order number', 'it does not say which event it is for', 'one of its amounts cannot be read', 'fever has a word for a ticket that we do not know: it counts as a good one',
    ])
    expect(JSON.stringify(odd)).not.toMatch(/alma/i)
  })

  it('left out: an order with an amount that is none', () => {
    for (const bad of [paid('12,5o'), paid('abc'), paid(1e12), paid(-5), paid({}), paid([]), paid(true)]) expect(why(order({ payment_details: [bad] })), JSON.stringify(bad)).toMatch(/^one of its (amounts cannot be read|prices is below zero)$/)
    for (const bad of ['x', NaN, Infinity, 3e9, [1]]) expect(why(order({ order_items: [item({ unitary_price: bad })] })), String(bad)).toBe('one of its amounts cannot be read')
    expect(why(order({ order_items: [item({ unitary_price: -1 })] }))).toBe('one of its prices is below zero')
    expect(why(order({ currency: 'dollars' }))).toBe('its currency is none we know')
    expect(why(order({ currency: null }))).toBe('it does not say in which currency it was paid')
  })
})

describe('a field that is missing or strange', () => {
  /** every place in an order, as a path */
  const places = (v: any, path: (string | number)[] = []): (string | number)[][] =>
    v && typeof v === 'object' ? [...(path.length ? [path] : []), ...Object.keys(v).flatMap(k => places(v[k], [...path, Array.isArray(v) ? Number(k) : k]))] : [path]
  const changed = (o: any, path: (string | number)[], to: (at: any, key: string | number) => void): any => {
    const copy = structuredClone(o)
    let at = copy
    for (const k of path.slice(0, -1)) at = at[k]
    to(at, path[path.length - 1])
    return copy
  }
  const sample = FEED.page_0.data[1], other = FEED.page_0.data[7]   // one with a payment, a refund on the card and at the desk

  it('one by one: the order is in, or is left out by name, and the next one is always in', () => {
    const left = new Set<string>()
    for (const path of places(sample)) {
      const r = readFeedOrders([changed(sample, path, (at, k) => { delete at[k] }), other])
      expect([r.orders.at(-1)?.ref, r.orders.length + r.left_out], path.join('.')).toEqual(['70010008', 2])
      if (r.left_out) left.add(path.join('.'))
    }
    // without these an order says nothing. The day has a second place to come from
    expect([...left].sort()).toEqual(['currency', 'id', 'order_items', 'plan', 'plan.id'])
  })

  it('or with anything at all in its place', () => {
    const strange: unknown[] = [null, '', 'x', 'Mars/Olympus', '2027-02-31', '\u0000\u0007', '\ud83d', '🚢'.repeat(300), -1, 0.1 + 0.2, 1e12, 5e-9, true, [], [null], [[]], ['x'], {}, { id: null }, { toString: null }, 'a'.repeat(5000), '<script>', '=1+1', "'; drop table orders; --"]
    for (const path of places(sample)) for (const value of strange) {
      const r = readFeedOrders([changed(sample, path, (at, k) => { at[k] = value }), other]), text = JSON.stringify(r)
      expect([r.orders.at(-1)?.ref, r.orders.length + r.left_out], `${path.join('.')} = ${JSON.stringify(value)}`).toEqual(['70010008', 2])
      // nothing the database refuses: no half emoji, no control sign, no number that is too large
      expect(/\\u0000|\\u0007|\\ud83d/i.test(text), path.join('.')).toBe(false)
      for (const o of r.orders) for (const n of [o.paid, ...o.paid_back.map(b => b.amount), ...o.tickets.flatMap(t => [t.price, t.discount, t.fee])]) expect(n === null || (Number.isSafeInteger(n) && n >= 0 && n <= 2_147_483_647), `${path.join('.')} ${n}`).toBe(true)
      for (const o of r.orders) expect(new Set(o.tickets.map(t => t.ref)).size).toBe(o.tickets.length)
    }
  })

  it('or a whole answer that is something else', () => {
    for (const rows of [null, undefined, {}, 'x', 5, []]) expect(readFeedOrders(rows)).toEqual({ orders: [], left_out: 0, odd: [] })
    expect(readFeedOrders([null, 5, 'x', [], {}, true]).left_out).toBe(6)
    expect(why(order({ order_items: Array.from({ length: 2001 }, (_, i) => item({ id: i + 1 })) }))).toBe('it has more tickets than one order can have')
    for (const none of [null, [], 'none', {}, [null]]) expect(why(order({ order_items: none })), JSON.stringify(none)).toBe('there is no ticket in it')
  })
})
