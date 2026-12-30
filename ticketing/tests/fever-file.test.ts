import { act, createElement as h, StrictMode, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FeverFileCheck, FeverFileInput, FeverPage, FeverStep } from '../shared/api-marketing'

const given = vi.hoisted(() => {
  // as soon as it is loaded, the router starts to listen to the back button
  Object.assign(globalThis, { window: { addEventListener() {} }, location: { pathname: '/admin/fever', search: '', hash: '', host: 'test', origin: 'http://test' }, document: { referrer: '' } })
  return { page: null as unknown, latest: { busy: false, words: '' }, /** not what stands here, but the page's own hooks */ real: false }
})
vi.mock('../web/lib/hooks', async original => {
  const own = await original<typeof import('../web/lib/hooks')>()
  return { ...own, useLoad: (load: () => Promise<unknown>, deps: unknown[]) => (given.real ? own.useLoad(load, deps) : { data: given.page, error: null, loading: !given.page, reload() {}, set() {} }) }
})
vi.mock('../web/admin/marketing/latest', async original => {
  const own = await original<typeof import('../web/admin/marketing/latest')>()
  return { useFeverLatest: (when: boolean) => (given.real ? own.useFeverLatest(when) : { ...given.latest, again() {} }) }
})

import Fever, { dayWords, MESSAGE, reasonsOf, standsAt, useSales, whenSaid } from '../web/admin/marketing/fever'
import { askWords, Columns, Done, Outcome, outcomeWords, Warnings } from '../web/admin/marketing/fever-load'
import {
  amountIn, columnFor, dayIn, decimalIn, examplesOf, FIELDS, filePartsOf, firstChoice, guessColumns, heading, NOTHING_SAID, offeredIn, openFile, readOrders, settingsOf, Unreadable, WHOLE_FILE, wholeSaid,
  type Ask, type Field, type FileRun, type Matched, type Reading, type Said, type Table,
} from '../web/admin/marketing/fever-file'
import { ToastHost } from '../web/ui/kit'
import { seedOne } from '../server/db/seed/index'
import { bookingMoney, moneyOrder } from '../server/domain/fever-money'
import { FIXTURE, makeWorld, type World } from './helpers'

beforeAll(() => { Reflect.deleteProperty(globalThis, 'window') })   // the database in here would take us for a browser

// A list of orders from fever's partner site. Nobody outside fever knows what its columns are called, so these files are invented: cut and written in every way we could think of.

const NOW = new Date('2027-03-10T09:00:00Z')
const RUNS: FileRun[] = [
  { id: 'run_chicago', name: 'Titanic: An Invented Voyage', city: 'Chicago', currency: 'USD', timezone: 'America/Chicago', ended: false },
  { id: 'run_madrid', name: 'Titanic: An Invented Voyage', city: 'Madrid', currency: 'EUR', timezone: 'Europe/Madrid', ended: false },
  { id: 'run_osaka', name: 'Paper Boats', city: 'Osaka', currency: 'JPY', timezone: 'Asia/Tokyo', ended: false },
]
/** what the price holds already, as staff answer it */
const HOLDS = { none: { fee: 'no', discount: 'no' }, fee: { fee: 'yes', discount: 'no' }, discount: { fee: 'no', discount: 'yes' }, both: { fee: 'yes', discount: 'yes' } } as const
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const table = (text: string): Table => openFile(bytes(text))
const csv = (header: string, ...rows: string[]): Table => table([header, ...rows].join('\n'))
/** which column a field was taken for, by its heading */
const byName = (t: { header: string[] } | string[], m: Matched): Record<string, string> => Object.fromEntries(Object.entries(m).map(([k, i]) => [k, (Array.isArray(t) ? t : t.header)[i!]]))
/** reads a file the way the page does: guessed columns, every event is the exhibition in Chicago, and what staff say besides */
function read(t: Table, said: Partial<Said> = {}, matched?: Matched, now = NOW): Reading {
  const first = firstChoice(t, null, [], RUNS), m = matched ?? first.matched, events = readOrders(t, m, first.said, RUNS, now).events
  return readOrders(t, m, { ...NOTHING_SAID, runs: Object.fromEntries(events.map(e => [e.ref, 'run_chicago'])), ...said }, RUNS, now)
}
const ask = <K extends Ask['kind']>(r: Reading, kind: K): Extract<Ask, { kind: K }> | undefined => r.asks.find((a): a is Extract<Ask, { kind: K }> => a.kind === kind)
const reasons = (r: Reading): string[] => r.left_out.map(p => `${p.row}: ${p.reason}`)
const unreadable = (b: Uint8Array): string => { try { openFile(b) } catch (e) { if (e instanceof Unreadable) return e.message; throw e } return 'it was read' }

describe('which column is what', () => {
  it('is guessed from the headings, in English', () => {
    const header = ['Order ID', 'Purchase date', 'Event ID', 'Event name', 'Session date', 'Session time', 'Ticket type', 'Quantity', 'Unit price', 'Booking fee', 'Discount', 'Order total', 'Currency', 'Order status', 'Refund amount', 'Refund date',
      'Ticket barcode', 'Coupon code', 'utm_campaign', 'utm_source', 'utm_medium', 'utm_content', 'utm_term', 'Referrer', 'Sales channel', 'Marketing opt-in']
    expect(byName(header, guessColumns(header))).toEqual({
      order: 'Order ID', sold: 'Purchase date', event_ref: 'Event ID', event: 'Event name', visit_date: 'Session date', visit_time: 'Session time', ticket: 'Ticket type', qty: 'Quantity', price: 'Unit price', fee: 'Booking fee', discount: 'Discount', total: 'Order total',
      currency: 'Currency', state: 'Order status', back: 'Refund amount', back_at: 'Refund date', code: 'Ticket barcode', promo: 'Coupon code', campaign: 'utm_campaign', source: 'utm_source', medium: 'utm_medium', content: 'utm_content', term: 'utm_term',
      site: 'Referrer', channel: 'Sales channel', news: 'Marketing opt-in',
    })
  })

  it('and in Spanish, with and without accents', () => {
    const header = ['Nº de pedido', 'Fecha de compra', 'Hora de compra', 'Código del evento', 'Nombre del evento', 'Fecha de la sesión', 'Hora de la sesión', 'Tipo de entrada', 'Cantidad', 'Precio unitario', 'Gastos de gestión', 'Descuento', 'Total del pedido', 'Moneda', 'Estado',
      'Importe reembolsado', 'Fecha de reembolso', 'Código de barras', 'Código de descuento', 'Campaña', 'Fuente', 'Medio', 'Canal de venta']
    expect(byName(header, guessColumns(header))).toEqual({
      order: 'Nº de pedido', sold: 'Fecha de compra', sold_time: 'Hora de compra', event_ref: 'Código del evento', event: 'Nombre del evento', visit_date: 'Fecha de la sesión', visit_time: 'Hora de la sesión', ticket: 'Tipo de entrada', qty: 'Cantidad', price: 'Precio unitario',
      fee: 'Gastos de gestión', discount: 'Descuento', total: 'Total del pedido', currency: 'Moneda', state: 'Estado', back: 'Importe reembolsado', back_at: 'Fecha de reembolso', code: 'Código de barras', promo: 'Código de descuento', campaign: 'Campaña', source: 'Fuente', medium: 'Medio', channel: 'Canal de venta',
    })
    expect(guessColumns(['PEDIDO', 'FECHA', 'EVENTO', 'ENTRADAS', 'IMPORTE'])).toEqual({ order: 0, sold: 1, event: 2, qty: 3, price: 4 })
  })

  it('in other words for the same thing', () => {
    expect(guessColumns(['orderId', 'createdAt', 'planName', 'ticketName', 'ticketPrice', 'surcharge', 'planDate'])).toEqual({ order: 0, sold: 1, event: 2, ticket: 3, price: 4, fee: 5, visit_date: 6 })
    expect(guessColumns(['Booking reference', 'Booked at', 'Experience', 'Visit day', 'Entry time', 'Tickets', 'Amount paid'])).toEqual({ order: 0, sold: 1, event: 2, visit_date: 3, visit_time: 4, qty: 5, total: 6 })
    expect(guessColumns(['Bestellnummer', 'Kaufdatum', 'Veranstaltung', 'Ticketart', 'Anzahl', 'Einzelpreis'])).toEqual({ order: 0, sold: 1, event: 2, ticket: 3, qty: 4, price: 5 })
    expect(guessColumns(['Numéro de commande', "Date d'achat", "Nom de l'événement", 'Quantité', 'Prix unitaire'])).toEqual({ order: 0, sold: 1, event: 2, qty: 3, price: 4 })
    expect([['Handling'], ['Booking fee incl. VAT'], ['Amount incl. fees', 'Fee'], ['Price without fee'], ['Importe con gastos']].map(h => guessColumns(h))).toEqual([{ fee: 0 }, { fee: 0 }, { price: 0, fee: 1 }, { price: 0 }, { price: 0 }])
    // the plain "date" is the day of sale, unless that has a column of its own
    expect(guessColumns(['Date', 'Order'])).toEqual({ sold: 0, order: 1 })
    expect(guessColumns(['Date', 'Order', 'Created'])).toEqual({ sold: 2, order: 1, visit_date: 0 })
  })

  it('never takes a column about a guest, nor one that is just called "name"', () => {
    const header = ['Name', 'Nombre', 'Customer email', 'E-Mail', 'Buyer name', 'Phone number', 'Teléfono', 'Date of birth', 'Fecha de nacimiento', 'First name', 'Apellidos', 'Billing address', 'Código postal', 'Guest', 'Ticket holder', 'Nombre del comprador', 'DNI']
    expect(guessColumns(header)).toEqual({})
    // "name" beside something of a guest's is the guest's too. By itself it can be the event's
    expect(csv(header.join(';'), header.map(() => 'x').join(';')).personal).toEqual(header.map((_, i) => i > 0))
    expect([csv('Order,Name,Ticket', '1,Titanic,adult').personal, csv('Order,Phone,Name,Ticket', '1,-,Alma Example,adult').personal]).toEqual([[false, false, false], [false, true, true, false]])
    // the same words where they do not mean one person
    expect(csv('Customer type;Guest fee;Number of guests;Customer accepts marketing', 'adult;3,50;2;yes').personal).toEqual([false, false, false, false])
    expect(csv('Order;Customer accepts marketing', '7001;yes', '7002;Alma Example').personal).toEqual([false, true])
  })

  it('looks at what is in a column as well', () => {
    // "ticket" can be how many, its name or its code; "session" a name or a day
    const kinds = (ticket: string, session: string) => { const t = csv('Order;Date;Ticket;Session;Price', `7001;2027-03-01;${ticket};${session};32.00`); return byName(t, firstChoice(t, null, [], RUNS).matched) }
    expect(kinds('adult', '2027-03-28 14:00')).toMatchObject({ ticket: 'Ticket', visit_date: 'Session' })
    expect(kinds('2', 'adult, afternoon')).toMatchObject({ qty: 'Ticket', ticket: 'Session' })
    // a heading that promises an amount over a column of words
    expect(firstChoice(csv('Order,Date,Discount', '7001,2027-03-01,SPRING10'), null, [], RUNS).matched).toEqual({ order: 0, sold: 1 })
    // email addresses and phone numbers are found under any name, and no example of them is shown
    const t = csv('Order,Date,Contact point,Extra,Ticket', '7001,2027-03-01,alma@example.com,+34 600 000 001,adult', '7002,2027-03-01,ben@example.com,+34 600 000 002,child')
    expect([t.personal, examplesOf(t, 2), examplesOf(t, 3), examplesOf(t, 4)]).toEqual([[false, false, true, true, false], [], [], ['adult', 'child']])
    // one address among many other words does not make the column one about guests. It is no example all the same
    const one = csv('Order,Remark,Sent to', '7001,alma@example.com,ben@example.com', ...Array.from({ length: 20 }, (_, i) => `${7002 + i},note ${i},cleo${i}@example.com`))
    expect([one.personal, examplesOf(one, 1)]).toEqual([[false, false, true], ['note 0', 'note 1']])
  })

  it('takes a column "city" for the event\'s only when our exhibitions are there, and one that says whose city it is at its word', () => {
    const of = (name: string, ...cities: string[]) => firstChoice(csv(`Order,Date,Event,${name}`, ...cities.map((c, i) => `700${i},2027-03-01,Titanic,${c}`)), null, [], RUNS).matched.city
    expect([of('City', 'Chicago', 'MADRID', 'Chicago'), of('City', 'Chicago', 'Aurora', 'Naperville')]).toEqual([3, undefined])
    expect([of('Event city', 'Chicago', 'Boston'), of('Ciudad del evento', 'Sevilla'), of('Customer city', 'Chicago')]).toEqual([3, 3, undefined])
  })

  it('remembers what staff chose for the next file', () => {
    const t = csv('Order,Date,Event,Type,Amount,Coupon,Fee', '7001,2027-03-01 10:00,Titanic,adult,32.00,SPRING,3.50'), first = firstChoice(t, null, [], RUNS)
    expect(byName(t, first.matched)).toEqual({ order: 'Order', sold: 'Date', event: 'Event', ticket: 'Type', price: 'Amount', promo: 'Coupon', fee: 'Fee' })
    // staff say: the amount is what the whole order cost, and the coupon is of no use
    const { price: _, promo: __, ...rest } = first.matched, matched: Matched = { ...rest, total: 4 }, said: Said = { ...NOTHING_SAID, runs: { 'n:titanic': 'run_chicago' }, zone: 'utc', words: { void: 'cancelled' } }
    const settings = settingsOf(t, matched, readOrders(t, matched, said, RUNS, NOW), said, RUNS)
    expect(settings).toEqual({ columns: { order: 'Order', sold: 'Date', event: 'Event', ticket: 'Type', total: 'Amount', fee: 'Fee', promo: '', zone_said: 'yes' }, words: { void: 'cancelled' }, zone: 'utc', dates: null, price_is: null })
    const next = firstChoice(csv('order,Fee,Coupon,DATE,Amount,Type,Event,Refund date', '7002,3.50,,2027-03-02 11:00,32.00,adult,Titanic,'), settings, [{ ref: 'n:titanic', run_id: 'run_chicago', ignored: false }, { ref: '880009', run_id: null, ignored: true }, { ref: '880010', run_id: null, ignored: false }], RUNS)
    // the columns stand in another order, and a new one has come
    expect(next.matched).toEqual({ order: 0, fee: 1, sold: 3, total: 4, ticket: 5, event: 6, back_at: 7 })
    expect(next.said).toMatchObject({ runs: { 'n:titanic': 'run_chicago', 880009: null }, zone: 'utc', words: { void: 'cancelled' }, price_is: null })
    // nobody has said that a price is of no use: a list of another kind has one, and does not come to nothing
    expect(firstChoice(csv('Order,Date,Event,Type,Price', '7002,2027-03-02,Titanic,adult,32.00'), settings, [], RUNS).matched).toEqual({ order: 0, sold: 1, event: 2, ticket: 3, price: 4 })
    // without a column of that name the guess comes back. The clock is asked about again when nobody was asked the last time
    const other = firstChoice(csv('Order,Purchase date,Total paid', '7003,2027-03-02,32.00'), { ...settings, columns: { order: 'Order', sold: 'Date', total: 'Amount' } }, [], RUNS)
    expect([other.matched, other.said.zone]).toEqual([{ order: 0, sold: 1, total: 2 }, null])
    const { zone_said: ___, ...unasked } = settings.columns
    expect(firstChoice(t, { ...settings, columns: unasked }, [], RUNS).said.zone).toBeNull()
    // a column that holds addresses by now is not taken, whatever it was the last time
    expect(firstChoice(csv('Order,Date,Coupon', '7001,2027-03-01,alma@example.com'), { ...settings, columns: { promo: 'Coupon' } }, [], RUNS).matched).toEqual({ order: 0, sold: 1 })
    // sixty words are kept, the last ones said
    const words = Object.fromEntries(Array.from({ length: 70 }, (_, i) => [`word${i}`, 'valid' as const])), kept = Object.keys(settingsOf(t, matched, readOrders(t, matched, { ...said, words }, RUNS, NOW), { ...said, words }, RUNS).words)
    expect([kept.length, kept[0]]).toEqual([60, 'word10'])
  })

  it('remembers whom a fee and a discount were for, and nothing else than an answer', () => {
    const t = csv('Order,Date,Type,Qty,Price,Discount,Fee', '7001,2027-03-01,adult,1,32.00,4.00,3.50', '7001,2027-03-01,child,1,16.00,4.00,3.50', '7002,2027-03-01,adult,2,32.00,,3.50'), { matched } = firstChoice(t, null, [], RUNS)
    const said: Said = { ...NOTHING_SAID, runs: { file: 'run_chicago' }, price_is: 'each', holds: HOLDS.none, each: { fee: 'each' }, all: { fee: 'row', discount: 'order' } }
    const settings = settingsOf(t, matched, readOrders(t, matched, said, RUNS, NOW), said, RUNS)
    expect(settings).toMatchObject({ price_is: 'each', columns: { fee_in: 'no', discount_in: 'no', fee_is: 'each', fee_all: 'row', discount_all: 'order' } })
    expect(firstChoice(t, settings, [], RUNS).said).toMatchObject({ price_is: 'each', holds: HOLDS.none, each: { fee: 'each' }, all: { fee: 'row', discount: 'order' } })
    expect(firstChoice(t, { ...settings, columns: { ...settings.columns, fee_is: 'order', fee_all: 'each', fee_in: 'maybe' } }, [], RUNS).said).toMatchObject({ holds: { discount: 'no' }, each: {}, all: { discount: 'order' } })
    // an answer to a question that this file does not raise says nothing …
    const plain = csv('Order,Date,Type,Price,Fee', '7003,2027-03-01,adult,32.00,3.50'), one = firstChoice(plain, null, [], RUNS).matched, answers = (last: typeof settings | null) => Object.fromEntries(Object.entries(settingsOf(plain, one, readOrders(plain, one, said, RUNS, NOW), said, RUNS, last).columns).filter(([k]) => /_(in|is|all|said)$/.test(k)))
    expect(answers(null)).toEqual({ fee_in: 'no' })
    // … but what was said about the same column for a file before stays
    expect(answers({ ...settings, columns: { ...settings.columns, sold: 'Date', zone_said: 'yes' } })).toEqual({ zone_said: 'yes', fee_in: 'no', fee_is: 'each', fee_all: 'row' })
    expect(answers({ ...settings, columns: { ...settings.columns, sold: 'Paid on', zone_said: 'yes', fee: 'Handling' } })).toEqual({ fee_in: 'no' })
  })

  it('takes an answer for the column it was given for, and for no other', () => {
    const said: Said = { ...NOTHING_SAID, zone: 'utc', price_is: 'each', holds: HOLDS.both, whole: 'Amount', each: { fee: 'row', discount: 'each' }, all: { fee: 'order', discount: 'row' } }, now = (key: Field, column: number | null) => columnFor({ order: 0, price: 3, fee: 4 }, said, key, column)
    expect(now('fee', 5)).toEqual({ matched: { order: 0, price: 3, fee: 5 }, said: { ...said, holds: { discount: 'yes' }, each: { discount: 'each' }, all: { discount: 'row' } } })
    expect(now('discount', null)).toEqual({ matched: { order: 0, price: 3, fee: 4 }, said: { ...said, holds: { fee: 'yes' }, each: { fee: 'row' }, all: { fee: 'order' } } })
    expect([now('price', null), now('total', 6)]).toEqual([{ matched: { order: 0, fee: 4 }, said: { ...said, holds: {}, price_is: null, whole: null } }, { matched: { order: 0, price: 3, fee: 4, total: 6 }, said: { ...said, holds: {}, price_is: null, whole: null } }])
    expect([now('sold', 1).said, now('sold_time', 2).said, now('qty', 7).said]).toEqual([{ ...said, zone: null }, { ...said, zone: null }, said])
    // the next file calls it something else: then it is asked again
    const settings = { columns: { order: 'Order', sold: 'Date', price: 'Price', fee: 'Fee', zone_said: 'yes', fee_in: 'yes', fee_is: 'each', fee_all: 'row' }, words: {}, zone: 'utc', dates: null, price_is: 'each' } as const, next = (header: string) => { const { said: x } = firstChoice(csv(header, '1,2027-03-01 10:00,32.00,3.50'), settings, [], RUNS); return [x.zone, x.price_is, x.holds, x.each, x.all] }
    expect([next('Order,Date,Price,Fee'), next('Order,Date,Price,Booking fee'), next('Order,Date,Amount,Fee'), next('Order,Purchased,Price,Fee')]).toEqual([
      ['utc', 'each', { fee: 'yes' }, { fee: 'each' }, { fee: 'row' }], ['utc', 'each', {}, {}, {}], ['utc', null, {}, { fee: 'each' }, { fee: 'row' }], [null, 'each', { fee: 'yes' }, { fee: 'each' }, { fee: 'row' }],
    ])
  })

  it('has a name for every field, and none of the words that staff should not have to know', () => {
    expect(new Set(FIELDS.map(f => f.key)).size).toBe(FIELDS.length)
    expect(FIELDS.map(f => f.label).join(' ')).not.toMatch(/utm|attribution|conversion|pixel|\btag\b|container|feed|sync|endpoint|token|\bapi\b|allotment|override|mapping/i)
    expect([heading('  Código  del-EVENTO '), heading('utm_source'), heading('purchaseDate')]).toEqual(['codigo del evento', 'utm source', 'purchase date'])
  })
})

describe('a file', () => {
  const HEAD = 'Order;Date;Event;Ticket;Price', ROW = '7001;2027-03-01;Título;niño;32,00'
  const seen = (t: Table) => [t.header, t.rows.map(r => r.cells), t.rows.map(r => r.row)]
  const WANTED = [['Order', 'Date', 'Event', 'Ticket', 'Price'], [['7001', '2027-03-01', 'Título', 'niño', '32,00']], [2]]

  it('is read in every alphabet a table program writes', () => {
    const utf16 = (text: string, big: boolean): Uint8Array => Uint8Array.from([...text].flatMap(c => { const n = c.charCodeAt(0), b = [n & 255, n >> 8]; return big ? b.reverse() : b }))
    const text = `${HEAD}\r\n${ROW}\r\n`, western = Uint8Array.from([...text].map(c => c.charCodeAt(0)))
    for (const b of [bytes(text), bytes(`\ufeff${text}`), utf16(`\ufeff${text}`, false), utf16(`\ufeff${text}`, true), utf16(text, false), utf16(text, true), western]) expect(seen(openFile(b))).toEqual(WANTED)
    // one broken sign does not turn all the others into nonsense
    const one = bytes(`${HEAD}\n${ROW}\n7002;2027-03-01;Título;ni?a;32,00`)
    one[one.lastIndexOf(63)] = 0xf1
    expect(openFile(one).rows.map(r => r.cells[2])).toEqual(['Título', 'Título'])
  })

  it('with commas, semicolons, tabs or bars, with quotes, and with every kind of line end', () => {
    for (const s of [',', ';', '\t', '|']) for (const end of ['\n', '\r\n', '\r']) {
      const row = ['7001', '2027-03-01', '"Título"', '"niño"', '"32,00"']
      expect(seen(table([HEAD.split(';').join(s), row.join(s), ''].join(end)))).toEqual(WANTED)
    }
    // amounts with a comma in them do not make the comma the sign between the cells
    expect(csv('Order;Date;Price;Fee', '7001;2027-03-01;32,00;3,50', '7002;2027-03-01;32,00;3,50', '7003;2027-03-01;32,00;3,50').header).toEqual(['Order', 'Date', 'Price', 'Fee'])
    expect(seen(table(`sep=;\n${HEAD}\n${ROW}`))).toEqual(WANTED)
    expect(table('\ufeff\ufeff"Order";"Date"\n7001;2027-03-01').header).toEqual(['Order', 'Date'])
  })

  it('without the tricks a table program needs, and without signs nobody sees', () => {
    const t = csv('Order,Date,Event,Ticket type', '="7001",2027-03-01,Titanic,\u202eadult\u0000\u200b \u0007 evening', "'7002,2027-03-01,Titanic,'-20% today", '#7003,2027-03-01,Titanic,=adult', `7004.0,2027-03-01,Titanic,${'x'.repeat(199)}\u{1F3AD}`)
    expect(read(t).orders.map(o => [o.ref, o.tickets[0].name])).toEqual([['7001', 'adult evening'], ['7002', '-20% today'], ['7003', '=adult'], ['7004', 'x'.repeat(199)]])
  })

  it('with lines above the heading, and with rows that say nothing', () => {
    const t = table(['Orders;;;;', 'Partner;Invented Exhibitions;;;', 'From;2027-03-01;to;2027-03-09;', '', HEAD, ROW, ';;;;', '7002;2027-03-02;Título;adulto;32,00', 'Total;;;;64,00', '', ''].join('\n'))
    expect([t.header, t.rows.map(r => r.row)]).toEqual([HEAD.split(';'), [6, 8, 9]])
    expect(reasons(read(t))).toEqual(['9: it does not say which event it is'])
  })

  it('gives every column a name of its own, and offers those that hold something, but none about a guest', () => {
    const t = csv('Order,Date,Date,,Price,Date,,Guest name', '7001,2027-03-01,2027-03-28,,32.00,,x,Alma Example')
    expect(t.header).toEqual(['Order', 'Date', 'Date (2)', 'column 4', 'Price', 'Date (3)', 'column 7', 'Guest name'])
    expect(offeredIn(t).map(i => t.header[i])).toEqual(['Order', 'Date', 'Date (2)', 'Price', 'Date (3)', 'column 7'])
  })

  it('loses one row to a quote that is never closed, and no other', () => {
    const t = csv('Order,Date,Ticket,Price', '7001,2027-03-01,"adult, evening",32.00', '7002,2027-03-01,"child,16.00', '7003,2027-03-01,"a name\nin two lines",32.00', '7004,2027-03-01,"say ""ahoy""",32.00')
    expect([t.rows.map(r => r.cells[2]), t.broken]).toEqual([['adult, evening', 'a name\nin two lines', 'say "ahoy"'], [{ row: 3, reason: 'a quotation mark in it is never closed' }]])
    // two of them look like one long cell over all the rows between
    const two = csv('Order,Date,Ticket,Price', '7001,2027-03-01,"child,16.00', '7002,2027-03-01,adult,32.00', '7003,2027-03-01,adult,32.00', '7004,2027-03-01,"child,16.00', '7005,2027-03-01,adult,32.00')
    expect([two.rows.map(r => r.cells[0]), two.broken.map(b => b.row)]).toEqual([['7002', '7003', '7005'], [2, 5]])
    // also when that long cell gives a row with just as many cells as the heading
    const odd = csv('Order,Date,Ticket,Price', '7001,2027-03-01,"child,16.00', '7002,2027-03-01,adult,32.00', '7003,2027-03-01",32.00')
    expect([odd.rows.map(r => r.cells[0]), odd.broken.map(b => b.row)]).toEqual([['7002', '7003'], [2]])
  })

  it('leaves out a row with more columns than the heading, because its amounts stand in the wrong place', () => {
    const t = csv('Order,Date,Event,Price', '7001,2027-03-01,Titanic, the voyage,32.00', '7002,2027-03-01,Titanic,32.00,,', '7003,2027-03-01,Titanic')
    expect([t.rows.map(r => r.cells[0]), t.broken]).toEqual([['7002', '7003'], [{ row: 2, reason: 'it has more columns than the heading' }]])
  })

  it('that is none says so in one sentence', () => {
    const excel = 'this is an excel file. open it, save it as csv, and choose that one.'
    expect(unreadable(Uint8Array.from([0x50, 0x4b, 3, 4, 20, 0]))).toBe(excel)
    expect(unreadable(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1]))).toBe(excel)
    expect(unreadable(bytes('<html><table><tr><td>7001</td></tr></table></html>'))).toBe(excel)
    expect(unreadable(bytes('%PDF-1.7'))).toBe('this is not a list. choose the list of orders, saved as csv.')
    expect(unreadable(bytes(' \n\n'))).toBe('there is nothing in that file.')
    expect(unreadable(bytes('orders\n7001\n7002'))).toBe('that file has only one column. choose the list of orders, saved as csv.')
    expect(unreadable(bytes('7001,2027-03-01,32.00\n7002,2027-03-01,32.00'))).toBe('the names of the columns are missing in that file. its first row has to say what is in each column.')
    expect(unreadable(bytes('Order,Date,Price'))).toBe('there are no orders in that file, only the names of the columns.')
    expect(unreadable(bytes(['Order,Date', ...Array.from({ length: 31_204 }, (_, i) => `${i},2027-03-01`)].join('\n')))).toBe('that file has 31,204 rows. 20,000 is the most: choose fewer days.')
  })
})

describe('a day', () => {
  const day = (v: string, dates: 'dmy' | 'mdy' = 'dmy') => { const d = dayIn(v, dates); return d && [d.date, d.time, ...(d.ahead === null ? [] : [d.ahead])].filter(x => x !== null).join(' ') }

  it('is read in every way a list writes it', () => {
    for (const v of ['2027-03-01', '2027/3/1', '2027.03.01', '20270301', '1/3/2027', '01.03.27', '1-3-2027', '1. 3. 2027', '1 Mar 2027', '01-mar-27', '1 March 2027', '1st of March 2027', 'March 1, 2027', 'Mar 1 2027', 'Monday, 1 March 2027', 'Mon, 01 Mar 2027',
      '1 de marzo de 2027', 'lunes, 1 de marzo de 2027', 'lun. 1 mar. 2027', '1. März 2027', '1 mars 2027', '1 marzo 2027', '1 de março de 2027']) expect([v, day(v)]).toEqual([v, '2027-03-01'])
    expect([day('3/1/2027', 'mdy'), day('3/1/2027'), day('1 ene 2027'), day('24 dic 2026'), day('5 août 2026'), day('1 juin 2026'), day('1 juillet 2026'), day('9 Sept 2026')]).toEqual(['2027-03-01', '2027-01-03', '2027-01-01', '2026-12-24', '2026-08-05', '2026-06-01', '2026-07-01', '2026-09-09'])
  })

  it('with a clock time and a time zone, when it says so', () => {
    expect(['2027-03-01 18:40', '2027-03-01T18:40:05.123', '1/3/2027 6:40 PM', '1/3/2027, 6:40\u202fp. m.', '01.03.2027 18:40 Uhr', '1 Mar 2027 at 18:40', '1 mar 2027 18h40', '1 de marzo de 2027 a las 18:40', '2027-03-01 18:40 CET', '2027-03-01 18:40 - 19:40', '1/3/27 - 18:40'].map(v => day(v)))
      .toEqual(Array.from({ length: 11 }, () => '2027-03-01 18:40'))
    expect(['2027-03-01T18:40:00Z', '2027-03-01 18:40 UTC', '2027-03-01T18:40:00+01:00', '2027-03-01T18:40-0600', '2027-03-01T18:40:00+01:00[Europe/Madrid]', 'Mon Mar 01 2027 18:40:00 GMT+0000 (Coordinated Universal Time)'].map(v => day(v)))
      .toEqual(['2027-03-01 18:40 0', '2027-03-01 18:40 0', '2027-03-01 18:40 60', '2027-03-01 18:40 -360', '2027-03-01 18:40 60', '2027-03-01 18:40 0'])
    expect([day('2027-03-01 12:05 am'), day('2027-03-01 12:05 pm')]).toEqual(['2027-03-01 00:05', '2027-03-01 12:05'])
    // "14:00-15" is an hour and its end, and no place fifteen hours behind
    expect(['2027-03-01 10:00-11', '2027-03-01 10:00:00-05', '2027-03-01T10:00-05'].map(v => day(v))).toEqual(['2027-03-01 10:00', '2027-03-01 10:00 -300', '2027-03-01 10:00 -300'])
  })

  it('is no guess: what is none stays none', () => {
    for (const v of ['', 'soon', '31/02/2027', '2027-02-29', '2027-13-01', '32 Mar 2027', '1 Foo 2027', '7001', '12.50', '1987-04-03', '3/4/87', '2027-03-01 25:00', '2027-03-01 18:75', '2027-03-01 and later', '2027-03-01 10:00 +20', '2027-03-01-05', 'alma 1 mar 2027']) expect([v, dayIn(v, 'dmy')]).toEqual([v, null])
  })
})

describe('an amount', () => {
  it('is read in every way a list writes it', () => {
    const wanted: Record<string, number> = {
      '32': 3200, '32.00': 3200, '32,00': 3200, '32.9': 3290, '1,234.50': 123450, '1.234,50': 123450, '1 234,50': 123450, "1'234.50": 123450, '1.234.567': 123456700, '1,234': 123400, '12.345': 1234500, '32,00 €': 3200, '€32': 3200, 'EUR 32.00': 3200, '32.00 EUR': 3200, '32 euros': 3200,
      '-32.00': -3200, '32,00-': -3200, '(32.00)': -3200, '−32,00 €': -3200, '-€ 1.234,50': -123450, '32.0000': 3200, '1.234,5000': 123450, '.5': 50, '0': 0, 'free': 0, 'Gratis': 0, '32.': 3200, '１２': 1200,
    }
    for (const [v, n] of Object.entries(wanted)) expect([v, amountIn(v, 'EUR')]).toEqual([v, n])
    expect([amountIn('$32', 'USD'), amountIn('US$ 32.50', 'USD'), amountIn('C$32', 'CAD'), amountIn('$1.250', 'COP'), amountIn('$', 'USD')]).toEqual([3200, 3250, 3200, 125000, null])
  })

  it('in a currency without cents, and in one with a thousand small ones', () => {
    expect(['2,800', '2.800', '2800', '¥2,800', '2800.00', '28.5'].map(v => amountIn(v, 'JPY'))).toEqual([2800, 2800, 2800, 2800, 2800, null])
    expect(['3.500', '1,250.500', '12'].map(v => amountIn(v, 'KWD'))).toEqual([3500, 1250500, 12000])
  })

  it('is none when it can mean anything', () => {
    for (const v of ['', 'n/a', '12,5o', '1,234,56', '1.2.3', '12-14', '10%', '32 £', '$32', '32 abc', '1,23,456', '99999999999']) expect([v, amountIn(v, 'EUR')]).toEqual([v, null])
  })

  it('has the decimal sign that the others in the file show', () => {
    expect([decimalIn(['32.00', '29.995', '1,250.00']), decimalIn(['1.250,00', '980']), decimalIn(['1.250', '980']), decimalIn(['32.00', '32,00']), decimalIn(['', 'x', '7'])]).toEqual(['.', ',', null, null, null])
    // three signs behind the point are a thousand when nothing says otherwise, and a bit less than thirty beside 32.00
    expect([amountIn('29.995', 'USD'), amountIn('29.995', 'USD', '.'), amountIn('1,250', 'USD', '.'), amountIn('1.250', 'EUR', ',')]).toEqual([2999500, 3000, 125000, 125000])
    expect(read(csv('Order,Date,Price,Fee', '7001,2027-03-01,32.00,3.125', '7002,2027-03-01,16.00,1.5')).orders.map(o => o.tickets[0].fee)).toEqual([313, 150])
  })
})

describe('from rows to orders', () => {
  const HEAD = 'Order,Date,Event ID,Event,Visit date,Visit time,Ticket type,Quantity,Price,Fee,Currency,Status'

  it('makes one order of the rows with the same number', () => {
    const r = read(csv(HEAD, '7001,2027-03-01 18:40,880001,Titanic,2027-03-28,14:00,Adult,2,32.00,3.50,USD,Active', '7002,2027-03-01 19:00,880001,Titanic,2027-03-29,,Adult,1,32.00,3.50,USD,Used', '7001,2027-03-01 18:40,880001,Titanic,2027-03-28,14:00,Child,1,16.00,2.00,USD,Active'), { zone: 'venue', price_is: 'each', holds: HOLDS.none, each: { fee: 'each' } })
    expect([r.open, r.left_out, r.orders.map(o => o.ref)]).toEqual([[], [], ['7001', '7002']])
    expect(r.orders[0]).toEqual({
      ref: '7001', parent_ref: null, show: { ref: '880001', name: 'Titanic', city: null, timezone: null }, sold_at: '2027-03-02T00:40:00.000Z', currency: 'USD', paid: null, paid_back: [],
      source: null, medium: null, campaign: null, content: null, term: null, site: null, channel: null, own_shop: false, promo: null, news: null, changed_at: null,
      tickets: [
        { ref: '1', name: 'Adult', kind: 'ticket', free: false, qty: 2, price: 3200, discount: 0, fee: 350, visit_date: '2027-03-28', visit_time: '14:00', state: 'valid', door_code: null },
        { ref: '2', name: 'Child', kind: 'ticket', free: false, qty: 1, price: 1600, discount: 0, fee: 200, visit_date: '2027-03-28', visit_time: '14:00', state: 'valid', door_code: null },
      ],
    })
    expect([r.orders[1].tickets[0].state, r.orders[1].tickets[0].visit_time, r.sums]).toEqual(['used', null, [{ currency: 'USD', orders: 2, tickets: 4, paid: 11200, fee: 1250, back: 0, back_fee: 0 }]])
  })

  it('takes a file with one row for each order just the same, and one that says the day only once', () => {
    const one = read(csv('Order,Date,Event,Tickets,Amount paid', '7001,2027-03-01,Titanic,3,96.00', '7002,2027-03-02,Titanic,1,32.00'))
    expect(one.orders.map(o => [o.ref, o.paid, o.tickets.map(t => [t.name, t.qty, t.price, t.fee])])).toEqual([['7001', 9600, [['ticket', 3, null, null]]], ['7002', 3200, [['ticket', 1, null, null]]]])
    expect(one.sums).toEqual([{ currency: 'USD', orders: 2, tickets: 4, paid: 12800, fee: 0, back: 0, back_fee: 0 }])
    const blank = read(csv('Order,Date,Event,Type,Price', '7001,2027-03-01,Titanic,adult,32.00', '7001,,,child,16.00', '7002,2027-03-02,Titanic,adult,32.00'))
    expect([blank.left_out, blank.orders.map(o => [o.show.ref, o.sold_at.slice(0, 10), o.tickets.length])]).toEqual([[], [['n:titanic', '2027-03-01', 2], ['n:titanic', '2027-03-02', 1]]])
  })

  it('reads a list of tickets in one cell, and counts all of them', () => {
    const HEAD = 'Order;Date;Tickets;Amount', of = (r: Reading) => r.orders.map(o => [o.paid, o.tickets.map(x => [x.qty, x.name, x.price])]), t = csv(HEAD, '7001;2027-03-01;2 x Adult, 1 x Child (4-12);80.00', '7002;2027-03-01;1 x Adult;32.00')
    expect(byName(t, firstChoice(t, null, [], RUNS).matched)).toEqual({ order: 'Order', sold: 'Date', ticket: 'Tickets', price: 'Amount' })
    // what each kind cost is not in the file: the sum is right, and no cent gets lost
    expect(of(read(t, { price_is: 'row' }))).toEqual([[null, [[2, 'Adult', 2667], [1, 'Child (4-12)', 2666]]], [null, [[1, 'Adult', 3200]]]])
    for (const list of ['Adult x2 + Child (4-12) x1', 'Adult × 2|Child (4-12) × 1', '2× Adult; 1× Child (4-12)', '"2 x Adult\n1 x Child (4-12)"', 'Adult x 2 Child (4-12) x 1']) expect(of(read(csv('Order\tDate\tTickets\tAmount', `7001\t2027-03-01\t${list}\t80.00`), { price_is: 'row' }))).toEqual([[null, [[2, 'Adult', 2667], [1, 'Child (4-12)', 2666]]]])
    // fever's fee in such a list is no ticket
    expect(of(read(csv(HEAD, '1;2027-03-01;2 x Adult, 1 x Booking fee;67.50', '2;2027-03-01;1 x Service fee;3.50'), { price_is: 'row' }))).toEqual([[null, [[2, 'Adult', 3375]]]])
    // a bundle among other tickets, "2x1" and an age are names
    const names = ['4 x Adult', 'Child', 'Box 2', '2x1 weekday', 'Child (12)', 'Max 3']
    expect(read(csv('Order\tDate\tTicket type', ...names.map((n, i) => `${i}\t2027-03-01\t${n}`))).orders.map(o => o.tickets.map(x => [x.qty, x.name]))).toEqual(names.map(n => [[1, n]]))
  })

  it('takes "3" in each of three rows for the number of tickets of the order', () => {
    const HEAD = 'Order,Date,Ticket type,Tickets,Price', count = (...rows: string[]) => read(csv(HEAD, ...rows), { price_is: 'each' }).orders.map(o => o.tickets.reduce((n, x) => n + x.qty, 0))
    const three = ['1,2027-03-01,adult,3,32.00', '1,2027-03-01,adult,3,32.00', '1,2027-03-01,child,3,16.00'], two = ['2,2027-03-01,adult,2,32.00', '2,2027-03-01,adult,2,32.00'], one = '3,2027-03-01,adult,1,32.00'
    expect(count(...three, ...two, one)).toEqual([3, 2, 1])
    // two adults and two children in two rows are four, and so are two rows of an order in a list with a row for three
    expect(count('1,2027-03-01,adult,2,32.00', '1,2027-03-01,child,2,16.00', '2,2027-03-01,adult,2,32.00', '2,2027-03-01,child,2,16.00', one)).toEqual([4, 4, 1])
    expect(count(...two, '4,2027-03-01,adult,2,32.00', '4,2027-03-01,adult,2,32.00', '3,2027-03-01,adult,3,32.00')).toEqual([4, 4, 3])
  })

  it('takes a row that is called fever\'s fee for the fee, and for no ticket', () => {
    const r = read(csv('Order,Date,Ticket type,Price', '1,2027-03-01,adult,32.00', '1,2027-03-01,Booking fee,3.50', '2,2027-03-01,adult,32.00', '2,2027-03-01,Gastos de gestión,3.50', '3,2027-03-01,Service fee,3.50', '4,2027-03-01,Entry fee,12.00'))
    expect([r.orders.map(o => o.tickets.map(x => [x.kind, x.price, x.fee])), reasons(r), r.sums]).toEqual([
      [[['ticket', 3200, null], ['fee', 0, 350]], [['ticket', 3200, null], ['fee', 0, 350]], [['ticket', 1200, null]]], ['6: there is no ticket in it'], [{ currency: 'USD', orders: 3, tickets: 3, paid: 7600, fee: 700, back: 0, back_fee: 0 }],
    ])
  })

  it('knows an event by its number, else by its name, else by the exhibition staff chose for the file', () => {
    const refs = (r: Reading) => [r.events.map(e => [e.ref, e.name, e.rows]), r.shows.map(s => [s.ref, s.name, s.run_id])]
    expect(refs(read(csv('Order,Date,Event,Event ID', '1,2027-03-01,Titanic,880001', '2,2027-03-01,,880001', '3,2027-03-01,TITANIC,')))).toEqual([[['880001', 'Titanic', 2], ['n:titanic', 'TITANIC', 1]], [['880001', 'Titanic', 'run_chicago'], ['n:titanic', 'TITANIC', 'run_chicago']]])
    // the same event in two cities is two exhibitions
    expect(read(csv('Order,Date,Event,City', '1,2027-03-01,Titanic,Chicago', '2,2027-03-01,Titanic,Madrid')).events.map(e => e.ref)).toEqual(['n:titanic, chicago', 'n:titanic, madrid'])
    const whole = read(csv('Order,Date,Price', '1,2027-03-01,32.00'))
    expect([whole.events, whole.orders[0].show]).toEqual([[{ ref: WHOLE_FILE, name: '', rows: 1, currency: null }], { ref: 'run:run_chicago', name: 'Titanic: An Invented Voyage, Chicago', city: null, timezone: null }])
  })

  it('leaves out rows of an event nobody has spoken for, and does not send those of one that is not ours', () => {
    const t = csv('Order,Date,Event', '1,2027-03-01,Titanic', '2,2027-03-01,Cooking class', '3,2027-03-01,Jazz night'), r = read(t, { runs: { 'n:titanic': 'run_chicago', 'n:jazz night': null } })
    expect([r.orders.map(o => o.ref), reasons(r), r.not_ours, r.open]).toEqual([['1'], ['3: nobody has said which exhibition “Cooking class” is'], 1, []])
    expect(r.shows).toEqual([{ ref: 'n:titanic', name: 'Titanic', run_id: 'run_chicago' }, { ref: 'n:jazz night', name: 'Jazz night', run_id: null }])
    expect(read(t, { runs: { 'n:jazz night': null } }).open).toEqual(['say which exhibition it is'])
  })

  it('says when the file has other money than the exhibition, and which days it covers', () => {
    const t = csv('Order,Date,Event,Price,Currency', '1,2027-03-04,Titanic,32.00,EUR', '2,2027-03-01,Titanic,32.00,EUR', '3,2027-03-09,Titanic,32.00,USD', '4,2027-03-08,Boats,32.00,USD', ',2027-02-01,Boats,32.00,USD')
    const r = read(t), madrid = read(t, { runs: { 'n:titanic': 'run_madrid', 'n:boats': 'run_chicago' } })
    expect([r.events.map(e => [e.name, e.currency]), r.open, r.days]).toEqual([[['Titanic', 'EUR'], ['Boats', null]], ['one exhibition is priced in another currency than the file'], { from: '2027-03-01', to: '2027-03-09' }])
    expect([madrid.events.map(e => e.currency), madrid.open]).toEqual([[null, null], []])
    // "$" in canada is a canadian dollar. Before anybody has said which exhibition it is, the price itself says what it is in
    const canada = csv('Order,Date,Price,Currency', '1,2027-03-01,32.00,$')
    expect(readOrders(canada, { order: 0, sold: 1, price: 2, currency: 3 }, { ...NOTHING_SAID, runs: { [WHOLE_FILE]: 'run_toronto' } }, [{ ...RUNS[0], id: 'run_toronto', currency: 'CAD' }], NOW).orders[0].currency).toBe('CAD')
    expect(reasons(read(csv('Order,Date,Event,Price', '1,2027-03-01,Titanic,€32.00'), { runs: {} }))).toEqual(['2: nobody has said which exhibition “Titanic” is'])
  })

  it('makes two orders of one number that holds two events, whatever the order of the rows', () => {
    const rows = ['7001,2027-03-01,Titanic,32.00', '7001,2027-03-01,Boats,20.00'], refs = (...of: string[]) => read(csv('Order,Date,Event,Price', ...of)).orders.map(o => `${o.ref} ${o.show.name}`).sort()
    expect([refs(...rows), refs(...rows.reverse())]).toEqual([['7001 Boats', '7001+2 Titanic'], ['7001 Boats', '7001+2 Titanic']])
  })

  it('names every row it cannot read, and reads all the others', () => {
    const all = Object.fromEntries(['order', 'sold', 'event_ref', 'event', 'visit_date', 'visit_time', 'ticket', 'qty', 'price', 'fee', 'currency', 'state'].map((f, i) => [f, i])) as Matched
    const r = read(csv(HEAD, ',2027-03-01,1,Titanic,,,Adult,1,32.00,,,', '7.00E+07,2027-03-01,1,Titanic,,,Adult,1,32.00,,,', '70 01,2027-03-01,1,Titanic,,,Adult,1,32.00,,,', '7004,31/02/2027,1,Titanic,,,Adult,1,32.00,,,', '7005,soon,1,Titanic,,,Adult,1,32.00,,,', '7006,,1,Titanic,,,Adult,1,32.00,,,',
      '7007,2027-12-03,1,Titanic,,,Adult,1,32.00,,,', '7008,2027-03-01,1,Titanic,,,Adult,1,"12,5o",,,', '7009,2027-03-01,1,Titanic,,,Adult,two,32.00,,,', '7010,2027-03-01,1,Titanic,,,Adult,0,32.00,,,', '7011,2027-03-01,1,Titanic,,,Adult,1,32.00,,gold,', '7012,2027-03-01,1,Titanic,,,Adult,1,"32,00 €",,,',
      '7013,2027-03-01,,,,,Adult,1,32.00,,,', '7014,2027-03-01,1,Titanic,,,Adult,1,32.00,,,Payment failed', '7015,2027-03-01,1,Titanic,,,Adult,1,32.00,,,Void', '7016,2027-03-01,1,Titanic,,,Adult,1,32.00,,,'), {}, all)
    expect(r.orders.map(o => o.ref)).toEqual(['7016'])
    expect(reasons(r)).toEqual([
      '2: there is no order number', '3: a table program has shortened the order number to “7.00E+07”', '4: what stands there is not an order number', '5: “31/02/2027” is not a day', '6: what stands there is not a day', '7: there is no day of sale', '8: 3 Dec 2027 has not come yet',
      '9: what stands there is not an amount', '10: what stands there is not a number of tickets', '11: there is no ticket in it', '12: what stands there is not a currency', '13: “32,00 €” is not in USD', '14: it does not say which event it is', '15: nobody has paid for it: its state is “payment failed”', '16: nobody has said what its state means',
    ])
    // the other rows of the same order stay, and a dash is no amount
    const some = read(csv('Order,Date,Ticket type,Quantity,Price,Discount,Fee', '1,2027-03-01,adult,1,32.00,-,—', '1,2027-03-01,child,0,16.00,,', '2,2027-03-01,adult,20000,1.00,,', '3,2027-03-01,adult,1,32.00,5.00,3.50'), { holds: HOLDS.none })
    expect([some.orders.map(o => o.tickets.map(x => [x.name, x.price, x.discount, x.fee])), reasons(some)]).toEqual([[[['adult', 3200, 0, null]], [['adult', 3200, 500, 350]]], ['3: there is no ticket in it', '4: 20,000 tickets in one row are too many']])
    // in the order of the rows, whatever was wrong with them
    expect(reasons(read(csv('Order,Date,Price', ',2027-03-01,1.00', '2,2027-03-01,32.00,9', ',2027-03-01,1.00', '4,2027-03-01,32.00')))).toEqual(['2: there is no order number', '3: it has more columns than the heading', '4: there is no order number'])
    const long = read(csv('Order,Date,Price', ...Array.from({ length: 2001 }, () => '1,2027-03-01,1.00'), '2,2027-03-01,1.00'))
    expect([long.orders.map(o => o.ref), reasons(long)]).toEqual([['2'], ['2: 2,001 rows are too many for one order']])
  })

  it('counts a sale also when its visit day cannot be read, and says so', () => {
    const r = read(csv('Order,Date,Event,Visit date', '1,2027-03-01,Titanic,2027-02-31', '2,2027-03-01,Titanic,open ticket', '3,2027-03-01,Titanic,2027-03-28 14:00', '4,2027-03-01,Titanic,2027-03-28 00:00:00', '5,2027-03-01,Titanic,2027-03-28T18:30:00Z', '6,2027-03-01,Titanic,2027-03-28'))
    expect([r.orders.map(o => [o.tickets[0].visit_date, o.tickets[0].visit_time]), r.no_visit_day, r.left_out]).toEqual([[[null, null], [null, null], ['2027-03-28', '14:00'], ['2027-03-28', null], ['2027-03-28', '13:30'], ['2027-03-28', null]],
      [{ row: 2, reason: '“2027-02-31” is not a day' }, { row: 3, reason: 'what stands there is not a day' }], []])
  })

  it('keeps out of its reasons what can be a guest\'s', () => {
    const t = csv('Order,Date,Event,Price,Status', 'Alma Example,2027-03-01,Titanic,32.00,', '2,Alma Example,Titanic,32.00,', '3,03/04/1987,Titanic,32.00,', '4,2027-03-01,Titanic,+1 555 0100,', '5,2027-03-01,Titanic,Alma,', '6,2027-03-01,Titanic,32.00,alma@example.com', '7,2027-03-01,alma@example.com,32.00,', '8,2027-03-01,Titanic,32.00,ID 4711 Example', '9,2027-03-01,Titanic,Elm 12,', '10,2027-03-01,Titanic,32.00,Alma Example', 'alma@example.com,2027-03-01,Titanic,32.00,', `${'7'.repeat(65)},2027-03-01,Titanic,32.00,`)
    const r = read(t, {}, { order: 0, sold: 1, event: 2, price: 3, state: 4 })
    expect(r.orders).toEqual([])
    expect(reasons(r)).toEqual(['2: what stands there is not an order number', '3: what stands there is not a day', '4: what stands there is not a day', '5: what stands there is not an amount', '6: what stands there is not an amount', '7: what stands there is not a state', '8: the name of its event cannot be read', '9: nobody has said what its state means', '10: what stands there is not an amount', '11: nobody has said what its state means', '12: what stands there is not an order number', '13: what stands there is not an order number'])
    // what is only a slip is shown, so that it can be found
    expect(reasons(read(csv('Order,Date,Price', '1,2027-03-01,"1,23,45"', '2,2027-03-01,32.00', '3,2027-03-01,555-0100')))).toEqual(['2: “1,23,45” is not an amount', '4: what stands there is not an amount'])
  })

  it('leaves somebody\'s address on this computer, in whatever column it stands', () => {
    const t = csv('Order,Date,Ticket type,Price,Coupon,Referrer,utm_campaign,Barcode', '1,2027-03-01,adult for alma@example.com,32.00,ALMA@EXAMPLE.COM,https://example.com/?m=alma%40example.com,alma@example.com spring,A1', ...Array.from({ length: 20 }, (_, i) => `${i + 2},2027-03-01,adult,32.00,SPRING,https://example.com/,boats @ night,A${i + 2}`)), r = read(t)
    expect(r.orders.slice(0, 2).map(o => [o.tickets[0].name, o.promo, o.site, o.campaign])).toEqual([['ticket', null, null, null], ['adult', 'SPRING', 'https://example.com/', 'boats @ night']])
    expect(JSON.stringify(r).toLowerCase()).not.toMatch(/alma|%40/)
  })

  it('says when a column cannot be what it was taken for', () => {
    const many = csv('Order,Date,Event,Type,Status', ...Array.from({ length: 300 }, (_, i) => `${i},2027-03-01,event ${i},name ${i},word${'abcdefghijklmnopqrstuvwxyz'[i % 26]}`)), r = read(many, {}, { order: 0, sold: 1, event: 2, ticket: 3, state: 4 })
    expect(r.wrong).toEqual({ event: 'that column holds 300 different events: choose another one', state: 'that column holds 26 different words: choose another one' })
    expect(read(many, {}, { order: 0, sold: 1, ticket: 3 }).wrong).toEqual({ ticket: 'that column holds 300 different tickets: choose another one' })
    expect(r.open).toContain('one column cannot be what it was taken for')
    // what is open is said in the order in which the page shows it
    expect(read(many, {}, {}).open).toEqual(['say which column holds the order number', 'say which column holds the day it was sold'])
    expect(read(csv('Order,Date,Event,Type,Qty,Price', '1,2027-03-01,Titanic,adult,2,32.00'), { runs: {} }).open).toEqual(['say which exhibition it is', 'one question is still open'])
  })

  it('takes the words of a campaign, the shop and the promo code as they are', () => {
    const r = read(csv('Order,Date,utm_source,utm_medium,utm_campaign,utm_content,utm_term,Referrer,Sales channel,Coupon,Newsletter,Barcode', '1,2027-03-01,google,cpc,Spring 2027,blue,boats,https://example.com/x,Fever Marketplace,SPRING10,Yes,ABC123', '1,2027-03-01,,,,,,,,,,ABC124', '2,2027-03-01,,,,,,,Partner_Site,,no,ABC125'))
    expect(r.orders.map(({ source, medium, campaign, content, term, site, channel, own_shop, promo, news, tickets }) => [source, medium, campaign, content, term, site, channel, own_shop, promo, news, tickets.map(t => t.door_code)])).toEqual([
      ['google', 'cpc', 'Spring 2027', 'blue', 'boats', 'https://example.com/x', 'fever-marketplace', true, 'SPRING10', true, ['ABC123', 'ABC124']], [null, null, null, null, null, null, 'partner-site', false, null, false, ['ABC125']]])
  })
})

describe('what only staff can say', () => {
  it('a day that can be read in two ways', () => {
    const t = csv('Order,Date', '1,03/04/2026', '2,05/05/2026'), r = read(t)
    expect([ask(r, 'dates'), r.open]).toEqual([{ kind: 'dates', text: '03/04/2026', dmy: '2026-04-03', mdy: '2026-03-04', said: null }, ['one question is still open']])
    const days = (x: Reading) => x.orders.map(o => o.sold_at.slice(0, 10))
    expect([days(read(t, { dates: 'dmy' })), days(read(t, { dates: 'mdy' })), read(t, { dates: 'mdy' }).open]).toEqual([['2026-04-03', '2026-05-05'], ['2026-03-04', '2026-05-05'], []])
    // one day in the whole file that goes only one way settles it, also against what was said for the last file
    const clear = read(csv('Order,Date,Visit date', '1,03/04/2026,28/04/2026'), { dates: 'mdy' })
    expect([ask(clear, 'dates'), days(clear), clear.dates]).toEqual([undefined, ['2026-04-03'], 'dmy'])
    // both ways in one file: what does not fit is left out
    const mixed = read(csv('Order,Date', '1,03/04/2026', '2,28/04/2026', '3,04/28/2026'), { dates: 'dmy' })
    expect([days(mixed), reasons(mixed)]).toEqual([['2026-04-03', '2026-04-28'], ['4: “04/28/2026” is not a day']])
  })

  it('whose clock the file has', () => {
    const t = csv('Order,Date', '1,2027-03-01 18:40', '2,2027-03-02 03:10'), at = (zone: Said['zone']) => read(t, { zone }).orders.map(o => o.sold_at)
    expect(ask(read(t), 'zone')).toEqual({ kind: 'zone', ref: '1', city: 'Chicago', file: { date: '2027-03-01', time: '18:40' }, utc: { date: '2027-03-01', time: '12:40' }, said: null })
    expect([at('venue'), at('utc')]).toEqual([['2027-03-02T00:40:00.000Z', '2027-03-02T09:10:00.000Z'], ['2027-03-01T18:40:00.000Z', '2027-03-02T03:10:00.000Z']])
    // nothing to ask when every time names its zone, when there is no time at all, and before anybody has said where it is
    const quiet = read(csv('Order,Date', '1,2027-03-01T18:40:00Z', '2,2027-03-01T18:40:00+09:00'))
    expect([ask(quiet, 'zone'), quiet.orders.map(o => o.sold_at)]).toEqual([undefined, ['2027-03-01T18:40:00.000Z', '2027-03-01T09:40:00.000Z']])
    const noon = read(csv('Order,Date', '1,2027-03-01', '2,2027-03-15'), {}, undefined, new Date('2027-04-01T00:00:00Z'))
    expect([ask(noon, 'zone'), noon.orders.map(o => o.sold_at)]).toEqual([undefined, ['2027-03-01T18:00:00.000Z', '2027-03-15T17:00:00.000Z']])   // noon in chicago, before and after the clocks change
    expect(ask(read(t, { runs: {} }), 'zone')).toBeUndefined()
    // where the clocks show the same as utc in winter there is nothing to ask in winter
    const lisbon = (day: string) => ask(readOrders(csv('Order,Date', `1,${day} 18:40`), { order: 0, sold: 1 }, { ...NOTHING_SAID, runs: { [WHOLE_FILE]: 'run_lisbon' } }, [{ ...RUNS[1], id: 'run_lisbon', timezone: 'Europe/Lisbon' }], new Date('2027-07-01T00:00:00Z')), 'zone')
    expect([lisbon('2027-01-10'), lisbon('2027-06-10')?.utc.time]).toEqual([undefined, '19:40'])
    // half past three in the night in which two o'clock becomes three
    expect(read(csv('Order,Date', '1,2027-03-14 01:30', '2,2027-03-14 03:30'), { zone: 'venue' }, undefined, new Date('2027-04-01T00:00:00Z')).orders.map(o => o.sold_at)).toEqual(['2027-03-14T07:30:00.000Z', '2027-03-14T08:30:00.000Z'])
    // midnight in every row is a day; in one of them it is midnight
    expect(read(csv('Order,Date', '1,2027-03-01 00:00:00', '2,2027-03-02 00:00:00')).orders[0].sold_at).toBe('2027-03-01T18:00:00.000Z')
    expect(read(csv('Order,Date', '1,2027-03-01 00:00:00', '2,2027-03-02 10:00:00'), { zone: 'utc' }).orders[0].sold_at).toBe('2027-03-01T00:00:00.000Z')
    expect(read(csv('Order,Purchase date,Purchase time', '1,2027-03-01,18:40', '2,2027-03-01,')).orders.map(o => o.sold_at)).toEqual(['2027-03-02T00:40:00.000Z', '2027-03-01T18:00:00.000Z'])
  })

  it('whether a price is for one ticket or for the row', () => {
    const t = csv('Order,Date,Quantity,Price', '1,2027-03-01,1,32.00', '7001,2027-03-01,3,10.00'), of = (price_is: Said['price_is']) => read(t, { price_is }).orders[1].tickets.map(x => [x.qty, x.price])
    expect([ask(read(t), 'price'), read(t).open]).toEqual([{ kind: 'price', ref: '7001', tickets: 3, name: null, row: 1000, each: 3000, currency: 'USD', said: null }, ['one question is still open']])
    // ten dollars for three: no cent gets lost
    expect([of('each'), of('row')]).toEqual([[[3, 1000]], [[1, 334], [2, 333]]])
    expect([ask(read(csv('Order,Date,Quantity,Price', '1,2027-03-01,1,32.00')), 'price'), read(t, { price_is: 'each' }).price_is, read(csv('Order,Date,Price', '1,2027-03-01,32.00'), { price_is: 'each' }).price_is]).toEqual([undefined, 'each', null])
  })

  it('whether the discount and the fee are in the price already', () => {
    const t = csv('Order,Date,Price,Discount,Fee', '1,2027-03-01,32.00,,', '7002,2027-03-01,32.00,5.00,3.50'), of = (holds: keyof typeof HOLDS) => { const [x] = read(t, { holds: HOLDS[holds] }).orders[1].tickets; return [x.price, x.discount, x.fee] }
    expect(ask(read(t), 'holds')).toEqual({ kind: 'holds', ref: '7002', tickets: 1, of: 'price', parts: ['fee', 'discount'], price: 3200, discount: 500, fee: 350, currency: 'USD', said: null, choices: [{ value: 'none', paid: 3050 }, { value: 'discount', paid: 3550 }, { value: 'fee', paid: 2700 }, { value: 'both', paid: 3200 }] })
    // what is kept is always the price before the discount and without the fee
    expect([of('none'), of('discount'), of('fee'), of('both')]).toEqual([[3200, 500, 350], [3700, 500, 350], [2850, 500, 350], [3350, 500, 350]])
    expect(ask(read(csv('Order,Date,Price,Fee', '1,2027-03-01,32.00,3.50')), 'holds')!.choices).toEqual([{ value: 'none', paid: 3550 }, { value: 'fee', paid: 3200 }])
    expect(ask(read(csv('Order,Date,Price,Fee', '1,2027-03-01,32.00,0')), 'holds')).toBeUndefined()
    // what was said about the fee is an answer in a file without any discount. Once there is one, that is asked
    const fees = csv('Order,Date,Price,Fee', '1,2027-03-01,32.00,3.50'), inside = (x: Table, holds: Said['holds']) => { const r = read(x, { holds }); return [ask(r, 'holds')!.said, r.orders.at(-1)!.tickets[0].price] }
    expect([inside(fees, HOLDS.both), inside(fees, { fee: 'yes' }), inside(fees, { discount: 'yes' }), inside(t, { fee: 'yes' }), inside(t, HOLDS.both)]).toEqual([['fee', 2850], ['fee', 2850], [null, 3200], [null, 3200], ['both', 3350]])
    // the discount is as much as the fee: "both" and "neither" come to the same, and either is an answer
    const even = csv('Order,Date,Price,Discount,Fee', '1,2027-03-01,32.00,3.00,3.00')
    expect([ask(read(even), 'holds')!.choices.map(c => c.paid), inside(even, HOLDS.both), inside(even, HOLDS.none)]).toEqual([[3200, 3500, 2900], ['none', 3200], ['none', 3200]])
    // nobody pays less than nothing
    expect(ask(read(csv('Order,Date,Price,Discount', '1,2027-03-01,3.00,5.00')), 'holds')!.choices).toEqual([{ value: 'discount', paid: 300 }])
    // the order to ask about is one with both, then one in which they are not the same, then one with a single ticket
    const about = (...rows: string[]) => ask(read(csv('Order,Date,Ticket type,Price,Discount,Fee', ...rows)), 'holds')!.ref, two = (n: number, extra: string) => [`${n},2027-03-01,adult,32.00,${extra}`, `${n},2027-03-01,child,16.00,,`]
    expect([about('1,2027-03-01,adult,32.00,,3.50', ...two(2, '5.00,3.50')), about('1,2027-03-01,adult,32.00,3.00,3.00', ...two(2, '5.00,3.50')), about(...two(1, '5.00,3.50'), '2,2027-03-01,adult,32.00,5.00,3.50')]).toEqual(['2', '2', '2'])
  })

  it('and nothing of that when the totals in the file tell', () => {
    const HEAD = 'Order,Date,Quantity,Price,Discount,Fee,Order total', r = read(csv(HEAD, '1,2027-03-01,2,32.00,0,3.50,71.00', '2,2027-03-01,1,32.00,5.00,3.50,30.50', '3,2027-03-01,1,32.00,0,3.50,67.50', '3,2027-03-01,1,32.00,0,0,67.50'))
    expect([r.asks, r.open, r.orders.map(o => o.paid), r.orders.slice(0, 2).map(o => o.tickets)]).toMatchObject([[], [], [7100, 3050, 6750], [[{ qty: 2, price: 3200, discount: 0, fee: 350 }], [{ price: 3200, discount: 500, fee: 350 }]]])
    const net = read(csv(HEAD, '1,2027-03-01,2,54.00,10.00,7.00,61.00', '2,2027-03-01,1,32.00,0,3.50,35.50'))   // for the row, and the discount is off already
    expect([net.asks, net.orders[0].tickets]).toMatchObject([[], [{ qty: 2, price: 3200, discount: 500, fee: 350 }]])
    // a price for each, and the fee and the discount for the row · a fee and a discount that stand in every row for the whole order
    const mixed = read(csv(HEAD, '1,2027-03-01,3,32.00,6.00,9.60,99.60', '2,2027-03-01,1,32.00,0,3.20,35.20')), once = read(csv(HEAD, '1,2027-03-01,1,32.00,5.00,4.80,47.80', '1,2027-03-01,1,16.00,5.00,4.80,47.80', '2,2027-03-01,1,32.00,0,3.20,35.20'))
    expect([mixed.asks, mixed.orders[0].tickets]).toMatchObject([[], [{ qty: 3, price: 3200, discount: 200, fee: 320 }]])
    expect([once.asks, once.orders[0].tickets.map(x => [x.price, x.discount, x.fee]), once.orders[0].paid]).toEqual([[], [[3200, 500, 480], [1600, 0, 0]], 4780])
    // a total that equals the price can mean two things: the fee is in both, or in neither. Then the total is not what was paid
    const same = csv('Order,Date,Price,Fee,Order total', '1,2027-03-01,32.00,3.50,32.00')
    expect([ask(read(same), 'holds')?.said, ...(['fee', 'none'] as const).map(holds => { const [o] = read(same, { holds: HOLDS[holds] }).orders; return [o.paid, o.tickets[0].price] })]).toEqual([null, [3200, 2850], [null, 3200]])
    // totals that go with nothing in most of the orders tell nothing
    expect(ask(read(csv('Order,Date,Price,Fee,Order total', '1,2027-03-01,32.00,3.50,35.50', '2,2027-03-01,32.00,3.50,99.00', '3,2027-03-01,32.00,3.50,98.00')), 'holds')?.said).toBeNull()
    // the one order that tells is found among hundreds that do not
    expect(read(csv('Order,Date,Quantity,Price,Order total', ...Array.from({ length: 400 }, (_, i) => `${i},2027-03-01,1,32.00,32.00`), '400,2027-03-01,2,32.00,64.00')).asks).toEqual([])
  })

  it('and one answer can be the answer to the others', () => {
    // 20.00 for two, 20.00 off, 20.00 paid: twice 20.00 with the discount still to come off, or 20.00 with the discount off already
    const t = csv('Order,Date,Quantity,Price,Discount,Order total', '1,2027-03-01,2,20.00,20.00,20.00'), of = (r: Reading) => [r.asks.length, r.open, r.orders.at(-1)!.tickets.map(x => [x.price, x.discount, x.fee])]
    expect([of(read(t)).slice(0, 2), of(read(t, { price_is: 'each' })), of(read(t, { price_is: 'row' }))]).toEqual([[3, ['3 questions are still open']], [1, [], [[2000, 1000, null]]], [1, [], [[2000, 1000, null]]]])
    // as much off as the fee: what is said of the one holds for the other
    const even = csv('Order,Date,Quantity,Price,Discount,Fee,Order total', '1,2027-03-01,1,32.00,5.00,3.00,30.00', '2,2027-03-01,2,32.00,4.00,4.00,64.00')
    expect([of(read(even)).slice(0, 2), of(read(even, { each: { fee: 'each' } })), of(read(even, { each: { fee: 'row' } }))]).toEqual([[1, ['one question is still open']], [1, [], [[3200, 400, 400]]], [1, [], [[3200, 200, 200]]]])
  })

  it('whether an amount that stands in every row of an order is the whole order\'s', () => {
    const rows = ['7001,2027-03-01,adult,96.00', '7001,2027-03-01,adult,96.00', '7001,2027-03-01,child,96.00', '7002,2027-03-01,adult,32.00'], t = csv('Order,Date,Ticket type,Amount', ...rows)
    expect(ask(read(t), 'whole')).toEqual({ kind: 'whole', of: 'price', ref: '7001', rows: 3, once: 9600, sum: 28800, currency: 'USD', said: null })
    // "the whole order" makes it a total: 96.00, and not three times as much
    const guessed = firstChoice(t, null, [], RUNS).matched, told = (answer: 'order' | 'row') => { const { matched, said } = wholeSaid(t, guessed, NOTHING_SAID, answer); return read(t, { whole: said.whole }, matched) }, whole = told('order'), each = told('row')
    expect([guessed, wholeSaid(t, guessed, NOTHING_SAID, 'order').matched, wholeSaid(t, { order: 0, total: 3 }, NOTHING_SAID, 'row').matched]).toEqual([{ order: 0, sold: 1, ticket: 2, price: 3 }, { order: 0, sold: 1, ticket: 2, total: 3 }, { order: 0, price: 3 }])
    expect([ask(whole, 'whole')!.said, whole.open, whole.orders[0].paid, whole.sums[0].paid]).toEqual(['order', [], 9600, 12800])
    expect([ask(each, 'whole')!.said, each.open, each.orders[0].tickets.map(x => x.price)]).toEqual(['row', [], [9600, 9600, 9600]])
    // said of another column it is no answer
    expect(ask(read(t, { whole: 'Price' }), 'whole')!.said).toBeNull()
    // three tickets of one kind at one price are nothing to wonder about, but for a column whose name says that it can be the order's
    expect(ask(read(csv('Order,Date,Ticket type,Amount', '7001,2027-03-01,adult,64.00', '7001,2027-03-01,adult,64.00')), 'whole')).toMatchObject({ rows: 2, once: 6400, said: null })
    expect(ask(read(csv('Order,Date,Ticket type,Price', '7001,2027-03-01,adult,32.00', '7001,2027-03-01,adult,32.00')), 'whole')).toBeUndefined()
    expect(ask(read(csv(...['Order,Date,Ticket type,Amount', ...rows, '7003,2027-03-01,adult,32.00', '7003,2027-03-01,child,16.00'] as [string, ...string[]])), 'whole')).toBeUndefined()
    // totals that differ inside an order are the rows' own
    expect(read(csv('Order,Date,Amount paid', '1,2027-03-01,32.00', '1,2027-03-01,16.00')).orders[0].paid).toBe(4800)
  })

  it('and asks as well when the rows of another order differ, so that two adults do not come in for one', () => {
    const t = csv('Order,Date,Ticket type,Total paid', '7001,2027-03-01,adult,32.00', '7001,2027-03-01,child,16.00', '7002,2027-03-01,adult,32.00', '7002,2027-03-01,adult,32.00', '7003,2027-03-01,adult,32.00'), { matched } = firstChoice(t, null, [], RUNS)
    expect(ask(read(t, {}, matched), 'whole')).toMatchObject({ ref: '7002', rows: 2, once: 3200, sum: 6400, said: null })
    const each = wholeSaid(t, matched, NOTHING_SAID, 'row'), paid = read(t, { whole: each.said.whole }, each.matched)
    expect([paid.open, paid.sums[0].paid]).toEqual([[], 14400])
  })

  it('whether the fee is for one ticket or for the row, and what was taken off', () => {
    const HEAD = 'Order,Date,Ticket type,Quantity,Price,Discount,Fee', of = (r: Reading) => r.orders.map(o => o.tickets.map(x => [x.qty, x.price, x.discount, x.fee])), said: Partial<Said> = { price_is: 'each', holds: HOLDS.none }
    // the same 3.50 for one and for three: that can be a fee for each, or one fee for all of them
    const t = csv(HEAD, '7001,2027-03-01,adult,1,32.00,,3.50', '7002,2027-03-01,adult,3,32.00,6.00,3.50')
    expect([ask(read(t, said), 'fee'), ask(read(t, said), 'discount'), read(t, said).open]).toEqual([
      { kind: 'fee', ref: '7002', tickets: 3, name: null, row: 350, each: 1050, currency: 'USD', said: null }, { kind: 'discount', ref: '7002', tickets: 3, name: null, row: 600, each: 1800, currency: 'USD', said: null }, ['2 questions are still open'],
    ])
    expect([of(read(t, { ...said, each: { fee: 'each', discount: 'row' } }))[1], of(read(t, { ...said, each: { fee: 'row', discount: 'each' } }))[1]]).toEqual([[[3, 3200, 200, 350]], [[2, 3200, 600, 117], [1, 3200, 600, 116]]])
    // the double for two is for both, and nobody has to say so
    const two = read(csv(HEAD, '7001,2027-03-01,adult,1,32.00,,3.20', '7002,2027-03-01,adult,2,32.00,,6.40', '7003,2027-03-01,child,2,16.00,,3.20'), said)
    expect([two.open, of(two)]).toEqual([[], [[[1, 3200, 0, 320]], [[2, 3200, 0, 320]], [[2, 1600, 0, 160]]]])
    // but when another two pay as much as one, somebody has to
    expect(ask(read(csv(HEAD, '7001,2027-03-01,adult,1,32.00,,3.20', '7002,2027-03-01,adult,2,32.00,,6.40', '7003,2027-03-01,adult,2,32.00,,3.20'), said), 'fee')).toMatchObject({ ref: '7002', said: null })
    // a discount that is off the price already changes no sum
    expect([ask(read(t, { ...said, holds: HOLDS.discount }), 'discount'), of(read(t, { ...said, holds: HOLDS.discount }))[1][0].slice(1, 3)]).toEqual([undefined, [3400, 200]])
    // the question is about an order with nothing else in it, when there is one. When there is none, it says which of its tickets
    const mixed = ['7001,2027-03-01,adult,2,32.00,,', '7001,2027-03-01,child,1,16.00,,']
    expect([ask(read(csv(HEAD, ...mixed, '7002,2027-03-01,adult,3,32.00,,')), 'price'), ask(read(csv(HEAD, ...mixed)), 'price')]).toMatchObject([{ ref: '7002', name: null }, { ref: '7001', tickets: 2, name: 'adult' }])
  })

  it('whether a fee and a discount stand in every row for the whole order', () => {
    const t = csv('Order,Date,Ticket type,Price,Discount,Fee', '7001,2027-03-01,child,16.00,20.00,4.80', '7001,2027-03-01,adult,32.00,20.00,4.80', '7002,2027-03-01,adult,32.00,,3.20'), of = (r: Reading) => r.orders[0].tickets.map(x => [x.price, x.discount, x.fee]), r = read(t, { holds: HOLDS.none })
    expect([r.asks.filter(a => a.kind === 'whole'), r.open]).toEqual([[
      { kind: 'whole', of: 'fee', ref: '7001', rows: 2, once: 480, sum: 960, currency: 'USD', said: null }, { kind: 'whole', of: 'discount', ref: '7001', rows: 2, once: 2000, sum: 4000, currency: 'USD', said: null },
    ], ['2 questions are still open']])
    // more off the whole order than its first ticket costs comes off the next one
    expect([of(read(t, { holds: HOLDS.none, all: { fee: 'order', discount: 'order' } })), of(read(t, { holds: HOLDS.none, all: { fee: 'row', discount: 'row' } }))]).toEqual([[[1600, 1600, 480], [3200, 400, 0]], [[1600, 2000, 480], [3200, 2000, 480]]])
    // the same fee for two of the same ticket is nothing to wonder about, and different ones are the tickets' own
    for (const second of ['adult,32.00,,3.20', 'child,16.00,,1.60']) expect(read(csv('Order,Date,Ticket type,Price,Discount,Fee', '1,2027-03-01,adult,32.00,,3.20', `1,2027-03-01,${second}`), { holds: HOLDS.none }).open).toEqual([])
  })

  it('and whether fever\'s fee is in the one amount an order has', () => {
    const t = csv('Order,Date,Order total,Fee,Status', '7001,2027-03-01,64.00,6.40,', '7002,2027-03-01,32.00,3.20,refunded'), of = (holds: keyof typeof HOLDS) => read(t, { holds: HOLDS[holds] }).orders.map(o => [o.paid, o.paid_back.map(b => b.amount)])
    expect(ask(read(t), 'holds')).toEqual({ kind: 'holds', ref: '7001', tickets: 1, of: 'total', parts: ['fee'], price: 6400, discount: 0, fee: 640, currency: 'USD', said: null, choices: [{ value: 'none', paid: 7040 }, { value: 'fee', paid: 6400 }] })
    expect([of('fee'), of('none')]).toEqual([[[6400, []], [3200, [2880]]], [[7040, []], [3520, [3200]]]])
    expect((['fee', 'none'] as const).map(holds => { const [{ paid, fee, back }] = read(t, { holds: HOLDS[holds] }).sums; return { paid, fee, back } })).toEqual([{ paid: 8640, fee: 960, back: 2880 }, { paid: 9600, fee: 960, back: 3200 }])
    // the same where every ticket has a total of its own
    const rows = csv('Order,Date,Ticket type,Amount paid,Fee,Status', '1,2027-03-01,adult,32.00,3.20,refunded', '1,2027-03-01,child,16.00,1.60,refunded')
    expect((['fee', 'none'] as const).map(holds => read(rows, { holds: HOLDS[holds] }).orders[0].paid_back)).toEqual([[{ at: null, amount: 4320 }], [{ at: null, amount: 4800 }]])
  })

  it('what a word means for a ticket', () => {
    const t = csv('Order,Date,Price,Status', '1,2027-03-01,32.00,Cancelled', '2,2027-03-01,32.00,Void', '3,2027-03-01,32.00,void', '4,2027-03-01,32.00,Reembolsado', '5,2027-03-01,32.00,VALIDATED', '6,2027-03-01,32.00,Pagado', '7,2027-03-01,32.00,')
    const r = read(t, { words: { cancelled: 'cancelled' } }), of = (x: Reading) => x.orders.map(o => [o.ref, o.tickets[0].state, o.paid_back])
    expect(r.asks).toEqual([{ kind: 'word', word: 'cancelled', rows: 1, said: 'cancelled' }, { kind: 'word', word: 'void', rows: 2, said: null }])
    expect([r.open, r.sums[0].tickets]).toEqual([[], 5])   // rows with a word nobody has explained are left out, and named. What was cancelled was sold all the same, as in our reports
    expect([of(r), reasons(r)]).toEqual([[['1', 'cancelled', []], ['4', 'cancelled', [{ at: null, amount: 3200 }]], ['5', 'used', []], ['6', 'valid', []], ['7', 'valid', []]], ['3: nobody has said what its state means', '4: nobody has said what its state means']])
    expect(of(read(t, { words: { cancelled: 'back', void: 'valid' } })).slice(0, 2)).toEqual([['1', 'cancelled', [{ at: null, amount: 3200 }]], ['2', 'valid', []]])
  })
})

describe('money that went back', () => {
  const back = (r: Reading) => r.orders.map(o => [o.paid_back, o.tickets.map(t => t.state)])

  it('is what the file says, on the day it says, and the price when it only says that it went back', () => {
    const r = read(csv('Order,Date,Price,Discount,Fee,Status,Refund amount,Refund date', '1,2027-03-01,32.00,,3.50,refunded,35.50,2027-03-05', '2,2027-03-01,32.00,5.00,3.50,refunded,,', '3,2027-03-01,32.00,,3.50,active,10.00,2027-03-06', '4,2027-03-01,32.00,,3.50,,32.00,', '5,2027-03-01,32.00,,3.50,,,', '6,2027-03-01,32.00,,3.50,,-10.00,'), { holds: HOLDS.none })
    expect(back(r)).toEqual([[[{ at: '2027-03-05T18:00:00.000Z', amount: 3550 }], ['cancelled']], [[{ at: null, amount: 2700 }], ['cancelled']], [[{ at: '2027-03-06T18:00:00.000Z', amount: 1000 }], ['valid']], [[{ at: null, amount: 3200 }], ['cancelled']], [[], ['valid']], [[{ at: null, amount: 1000 }], ['valid']]])
  })

  it('can hold fever\'s fee or not, and the sums of the file say how much of it is in there: the rest is what the report shows', () => {
    const sums = (header: string, rows: string[], said: Partial<Said> = { holds: HOLDS.none, price_is: 'each', each: { fee: 'each', discount: 'each' } }): string => {
      const r = read(csv(header, ...rows as [string, ...string[]]), said), [s] = r.sums, report = r.orders.flatMap(o => bookingMoney([moneyOrder({ id: o.ref, ref: o.ref, parent_ref: null, day: 0, paid: o.paid, back: o.paid_back.map(b => ({ day: 1, amount: b.amount })) }, o.tickets)]).back)
      expect([r.open, s.back - s.back_fee]).toEqual([[], report.reduce((n, b) => n + b.amount, 0)])
      return `${s.back} ${s.back_fee}`
    }
    const HEAD = 'Order,Date,Type,Quantity,Price,Fee,Status,Refund amount', all = '1,2027-03-01,adult,1,32.00,3.20,refunded,35.20', kept = '2,2027-03-01,adult,1,32.00,3.20,refunded,32.00', word = '3,2027-03-01,adult,1,32.00,3.20,refunded,', favour = '4,2027-03-01,adult,1,32.00,3.20,active,5.00'
    expect([[all], [kept], [word], [favour], [all, kept, word, favour]].map(rows => sums(HEAD, rows))).toEqual(['3520 320', '3200 0', '3200 0', '500 0', '10420 320'])
    // two of three tickets, a part of the fee, a file with one amount for the whole order, and a fee in a row of its own
    expect(sums(HEAD, ['1,2027-03-01,adult,2,32.00,3.20,refunded,70.40', '1,2027-03-01,child,1,16.00,1.60,active,'])).toBe('7040 640')
    expect(sums(HEAD, ['1,2027-03-01,adult,1,32.00,3.20,refunded,33.00'])).toBe('3300 100')
    expect(sums('Order,Date,Type,Order total,Fee,Status,Refund amount', ['1,2027-03-01,adult,64.00,3.20,refunded,32.00', '1,2027-03-01,adult,64.00,3.20,active,'], { whole: 'Order total', holds: HOLDS.fee })).toBe('3200 320')
    expect(sums('Order,Date,Type,Price,Status,Refund amount', ['1,2027-03-01,adult,32.00,refunded,32.00', '1,2027-03-01,Booking fee,3.50,refunded,3.50'])).toBe('3550 350')
  })

  it('counts once when it stands in every row of an order', () => {
    const r = read(csv('Order,Date,Type,Price,Refund amount', '1,2027-03-01,adult,32.00,48.00', '1,2027-03-01,child,16.00,48.00', '2,2027-03-01,adult,32.00,30.00', '2,2027-03-01,child,16.00,30.00', '3,2027-03-01,adult,32.00,32.00', '3,2027-03-01,child,16.00,16.00', '4,2027-03-01,adult,32.00,10.00', '4,2027-03-01,child,16.00,10.00'))
    // ten back for each of two tickets are twenty: both together are less than was paid
    expect(back(r)).toEqual([[[{ at: null, amount: 4800 }], ['cancelled', 'cancelled']], [[{ at: null, amount: 3000 }], ['valid', 'valid']], [[{ at: null, amount: 4800 }], ['cancelled', 'cancelled']], [[{ at: null, amount: 2000 }], ['valid', 'valid']]])
  })

  it('is known too where a file has only one amount for the whole order', () => {
    const r = read(csv('Order,Date,Type,Order total,Status,Refund amount', '1,2027-03-01,adult,64.00,refunded,', '1,2027-03-01,adult,64.00,active,', '2,2027-03-01,adult,64.00,active,20.00', '2,2027-03-01,adult,64.00,active,20.00', '3,2027-03-01,adult,32.00,,32.00'), { whole: 'Order total' })
    expect(back(r)).toEqual([[[{ at: null, amount: 3200 }], ['cancelled', 'valid']], [[{ at: null, amount: 2000 }], ['valid', 'valid']], [[{ at: null, amount: 3200 }], ['cancelled']]])
    // both tickets went back, and 32.00 for each is all that was paid. A favour of 5.00 stands beside both
    const all = read(csv('Order,Date,Type,Order total,Status,Refund amount', ...['32.00', '5.00', '64.00'].flatMap((n, i) => Array(2).fill(`${i + 1},2027-03-01,adult,64.00,refunded,${n}`)) as [string, ...string[]]), { whole: 'Order total' })
    expect(all.orders.map(o => o.paid_back.reduce((n, b) => n + b.amount, 0))).toEqual([6400, 500, 6400])
  })

  it('can be a row of its own below nought', () => {
    const r = read(csv('Order,Date,Type,Quantity,Price', '1,2027-03-01,adult,1,32.00', '1,2027-03-01,child,1,16.00', '1,2027-03-05,child,1,-16.00', '2,2027-03-01,adult,1,32.00', '2,2027-03-01,adult,-1,32.00', '3,2027-03-01,adult,1,(32.00)'))
    expect(back(r)).toEqual([[[{ at: '2027-03-05T18:00:00.000Z', amount: 1600 }], ['valid', 'cancelled']], [[{ at: null, amount: 3200 }], ['cancelled']]])
    expect(reasons(r)).toEqual(['7: only money that went back, without its sale. if another file brought that, it still counts in full: load one list that holds both'])
  })
})

describe('a row below nought', () => {
  const HEAD = 'Order,Date,Type,Quantity,Price,Session date,Session time', left = (r: Reading) => r.orders.map(o => [o.tickets.filter(t => t.state === 'valid').reduce((n, t) => n + t.qty, 0), o.paid_back.reduce((n, b) => n + b.amount, 0)])

  it('takes as many of a row\'s visitors away as were paid back, and no more', () => {
    const r = read(csv(HEAD, '1,2027-03-01,adult,3,20.00,2027-03-12,11:00', '1,2027-03-03,adult,-1,20.00,2027-03-12,11:00', '2,2027-03-01,adult,3,20.00,2027-03-12,11:00', '2,2027-03-03,adult,-2,20.00,2027-03-12,11:00', '2,2027-03-04,adult,-1,20.00,2027-03-12,11:00'), { price_is: 'each' })
    expect(left(r)).toEqual([[2, 2000], [0, 6000]])
    expect(r.orders[0].tickets.map(t => [t.ref, t.qty, t.state])).toEqual([['1', 1, 'cancelled'], ['2', 2, 'valid']])
  })

  it('takes all of them away, also when the price of the row cannot be shared evenly', () => {
    const r = read(csv(HEAD, '1,2027-03-01,adult,3,50.00,2027-03-12,11:00', '1,2027-03-03,adult,-3,-50.00,2027-03-12,11:00', '2,2027-03-01,adult,2,40.00,2027-03-12,11:00', '2,2027-03-03,adult,-2,-40.00,2027-03-12,11:00'), { price_is: 'row' })
    expect(left(r)).toEqual([[0, 5000], [0, 4000]])
  })

  it('takes away the visitor of the day it names, or of the code, not the first one of that name', () => {
    const r = read(csv(HEAD + ',Ticket code', '1,2027-03-01,adult,1,20.00,2027-03-12,11:00,AAA-1', '1,2027-03-01,adult,1,20.00,2027-03-13,12:00,AAA-2', '1,2027-03-03,adult,-1,20.00,2027-03-13,12:00,', '2,2027-03-01,adult,1,20.00,,,BBB-1', '2,2027-03-01,adult,1,20.00,,,BBB-2', '2,2027-03-03,adult,-1,20.00,,,BBB-2'))
    expect(r.orders.map(o => o.tickets.map(t => t.state))).toEqual([['valid', 'cancelled'], ['valid', 'cancelled']])
  })
})

describe('to the server', () => {
  let w: World
  const PATH = '/api/admin/marketing/fever'
  const SECRET = ['alma@example.com', 'Alma Example', '+34 600 000 001', '1987-04-03', 'Calle Falsa 1']
  const HEAD = 'Nº de pedido;Fecha de compra;Evento;Nombre;Correo electrónico;Teléfono;Fecha de nacimiento;Dirección;Tipo de entrada;Cantidad;Precio;Gastos;Moneda;Estado;Código de barras;Notas'
  const rowOf = (i: number, price = '1.032,50'): string => `${7000 + i};${String(1 + (i % 9)).padStart(2, '0')}/03/2027 18:40;Exposición de prueba;${SECRET[1]};${SECRET[0]};${SECRET[2]};${SECRET[3]};${SECRET[4]};General;1;${price};3,50;USD;Pagado;CODE${i};${i === 3 ? '"una línea\ny otra"' : 'llamar a Alma'}`
  /** what the page does with a file: choose, answer, check, load */
  async function load(text: string, answers: Partial<Said> = {}): Promise<{ parts: FeverFileInput[]; check: Partial<FeverFileCheck>; reading: Reading; loaded: (FeverFileCheck & { file_id: string })[]; matched: Record<string, string> }> {
    const page = (await w.api('GET', PATH)).data as FeverPage, runs = page.runs, t = table(text), first = firstChoice(t, page.file_settings, page.shows, runs)
    const { events } = readOrders(t, first.matched, first.said, runs, NOW), said: Said = { ...first.said, zone: 'venue', dates: 'dmy', holds: HOLDS.none, runs: { ...Object.fromEntries(events.map(e => [e.ref, w.runId])), ...first.said.runs }, ...answers }
    const reading = readOrders(t, first.matched, said, runs, NOW), parts = filePartsOf(reading, 'pedidos.csv', t.rows.length + t.broken.length, settingsOf(t, first.matched, reading, said, runs))
    expect(reading.open).toEqual([])
    const check = { orders: 0, fresh: 0, changed: 0, same: 0, from_feed: 0 }, loaded: (FeverFileCheck & { file_id: string })[] = []
    for (const p of parts) {
      const a = await w.api('POST', `${PATH}/file/check`, { orders: p.orders, shows: parts[0].shows.map(s => ({ ref: s.ref, run_id: s.run_id })) })
      expect([a.status, a.data.error]).toEqual([200, undefined])
      for (const k of ['orders', 'fresh', 'changed', 'same', 'from_feed'] as const) check[k] += a.data[k]
    }
    for (const p of parts) {
      const a = await w.api('POST', `${PATH}/file`, { ...p, ...(loaded[0] && { file_id: loaded[0].file_id }) })
      expect([a.status, a.data.error]).toEqual([200, undefined])
      loaded.push(a.data)
    }
    return { parts, check, reading, loaded, matched: byName(t, first.matched) }
  }

  it('goes nothing but what was matched, in parts it takes, and the second time nothing changes', async () => {
    w = await makeWorld()
    await w.signIn()
    const text = ['\ufeff' + HEAD, ...Array.from({ length: 620 }, (_, i) => rowOf(i)), ';01/03/2027 10:00;Exposición de prueba;;;;;;General;1;32,00;;USD;;;'].join('\r\n')
    const one = await load(text)
    expect(one.matched).toEqual({ order: 'Nº de pedido', sold: 'Fecha de compra', event: 'Evento', ticket: 'Tipo de entrada', qty: 'Cantidad', price: 'Precio', fee: 'Gastos', currency: 'Moneda', state: 'Estado', code: 'Código de barras' })
    expect([one.parts.map(p => [p.orders.length, p.left_out.length, p.shows.length, p.last]), one.check, reasons(one.reading)]).toEqual([[[500, 1, 1, false], [120, 0, 0, true]], { orders: 620, fresh: 620, changed: 0, same: 0, from_feed: 0 }, ['622: there is no order number']])
    const sent = JSON.stringify(one.parts)
    for (const s of [...SECRET, 'llamar', 'una línea', 'Nombre', 'Correo']) expect([s, sent.includes(s)]).toEqual([s, false])
    expect(one.parts[0].orders[0]).toMatchObject({ ref: '7000', show: { ref: 'n:exposición de prueba', name: 'Exposición de prueba' }, sold_at: '2027-03-01T18:40:00.000Z', tickets: [{ name: 'General', price: 103250, fee: 350, state: 'valid', door_code: 'CODE0' }] })
    const page = (await w.api('GET', PATH)).data as FeverPage
    expect([page.files[0], page.shows[0], page.newest]).toMatchObject([{ filename: 'pedidos.csv', fresh: 620, changed: 0, left_out: 1, problems: [{ row: 622, reason: 'there is no order number' }] }, { name: 'Exposición de prueba', run_id: w.runId, orders: 620, tickets: 620 }, '2027-03-09T18:40:00.000Z'])
    // the same file again, one price changed: the columns and the event are known by now
    const two = await load(text.replace(rowOf(5), rowOf(5, '1.040,00')))
    expect([two.check, two.loaded.map(x => [x.fresh, x.changed, x.same])]).toEqual([{ orders: 620, fresh: 0, changed: 1, same: 619, from_feed: 0 }, [[0, 1, 499], [0, 0, 120]]])
    expect((await w.api('GET', PATH)).data.file_settings).toMatchObject({ columns: { order: 'Nº de pedido', fee_in: 'no' }, dates: 'dmy' })
  })

  it('goes a file for one exhibition, without a column for it', async () => {
    w = await makeWorld()
    await w.signIn()
    const { parts } = await load('Order,Date,Amount paid\n1,2027-03-01,32.00\n2,2027-03-02,64.00')
    expect(parts[0].shows).toEqual([{ ref: `run:${w.runId}`, name: 'Test Show, Testville', run_id: w.runId }])
    expect((await w.api('GET', PATH)).data.shows).toMatchObject([{ name: 'Test Show, Testville', run_id: w.runId, orders: 2 }])
  })

  it('goes a file of which most is left out, with every reason', () => {
    const t = csv('Order,Date,Event', '1,2027-03-01,Titanic', ...Array.from({ length: 1200 }, () => ',2027-03-01,Titanic')), r = read(t), parts = filePartsOf(r, 'x'.repeat(400), 1201, settingsOf(t, { order: 0, sold: 1, event: 2 }, r, NOTHING_SAID, RUNS))
    expect(parts.map(p => [p.orders.length, p.left_out.length, p.last, p.rows, p.filename.length])).toEqual([[1, 500, false, 1201, 300], [0, 500, false, 1201, 300], [0, 200, true, 1201, 300]])
    expect(filePartsOf({ ...r, left_out: [{ row: 2, reason: 'x'.repeat(400) }] }, 'a.csv', 1, settingsOf(t, {}, r, NOTHING_SAID, RUNS))[0].left_out[0].reason).toHaveLength(300)
  })

  it('goes no part that is too long for one request', () => {
    const long = 'ä'.repeat(190), t = csv('Order,Date,Event,Ticket type,Barcode,Coupon', ...Array.from({ length: 9000 }, (_, i) => `${Math.floor(i / 15)},2027-03-01,Titanic,${long}${i % 40},${i}${long},${long}`)), r = read(t)
    const parts = filePartsOf(r, 'a.csv', 9000, settingsOf(t, { order: 0, sold: 1 }, r, NOTHING_SAID, RUNS))
    expect([parts.reduce((n, p) => n + p.orders.length, 0), parts.length > 2, Math.max(...parts.map(p => JSON.stringify(p).length)) < 2_000_000]).toEqual([600, true, true])
  })

  it('is ready in a moment with ten thousand rows', () => {
    const text = [HEAD, ...Array.from({ length: 10_000 }, (_, i) => rowOf(i))].join('\r\n'), began = performance.now()
    const t = table(text), first = firstChoice(t, null, [], RUNS), said: Said = { ...NOTHING_SAID, runs: { 'n:exposición de prueba': 'run_chicago' }, zone: 'venue', dates: 'dmy', holds: HOLDS.none }
    const opened = performance.now(), r = readOrders(t, first.matched, said, RUNS, NOW), read = performance.now()
    expect([r.orders.length, r.left_out.length, new Set(r.orders.map(o => o.ref)).size]).toEqual([10_000, 0, 10_000])
    expect([opened - began < 5000, read - opened < 5000]).toEqual([true, true])
  })
})

// ---- the two pages, drawn without a browser. What only a press can show is not here ----

const draw = (page: ReactElement): string => renderToStaticMarkup(h(ToastHost, null, page))
/** the words on a page, without the tags · the same without what a file or fever has called something */
const wordsOf = (html: string): string => html.replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, '\'').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
const ours = (html: string): string => wordsOf(html.replace(/<(\w+) class="[^"]*\bkeep\b[^"]*">.*?<\/\1>/g, ' ').replace(/<option.*?<\/option>/g, ' '))
const FORBIDDEN = /\butm\b|source ?\/ ?medium|attribution|last click|conversion|pixel|\btags?\b|container|consent mode|opt-in|\bfeed\b|\bsync|endpoint|token|\bapi\b|allotment|override|column mapping|onsite|reporting api/i
/** what holds for every state of a page: no word that staff should not have to know, one red button at most, and a name for everything to press */
function check(html: string, red = 1): string {
  expect(ours(html)).not.toMatch(FORBIDDEN)
  expect(html.match(/<(button|span|a) [^>]*class="btn primary/g)?.length ?? 0).toBe(red)
  for (const [, attributes, inside] of html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)) expect(wordsOf(inside) || /aria-label="[^"]+"/.test(attributes)).toBeTruthy()
  for (const [select] of html.replace(/<label.*?<\/label>/g, '').matchAll(/<select[^>]*>/g)) expect(select).toMatch(/aria-label="[^"]+"/)
  return wordsOf(html)
}
const NONE = { orders: 0, fresh: 0, changed: 0, same: 0, from_feed: 0, fewer: 0, other: 0, again: 0, again_in: null }
const EMPTY: FeverPage = { has_any: false, feed: false, newest: null, newest_day: null, got: null, feed_state: null, file_settings: null, shows: [], people: [], no_places: [], files: [], differs: 0, runs: RUNS }
const FILE: FeverPage['files'][number] = { id: 'ffl_1', filename: 'Orders March.csv', by: 'Alma', at: '2027-03-09T18:40:00Z', fresh: 12, changed: 1, left_out: 0, problems: [], can_take_back: true, is_example: false }
const SHOW: FeverPage['shows'][number] = { id: 'fvs_1', ref: '880001', name: 'TITANIC The Exhibition', city: 'Chicago', currency: 'USD', run_id: 'run_chicago', run: 'Titanic: An Invented Voyage, Chicago', ignored: false, orders: 12, tickets: 30, is_example: false }
const STATE: NonNullable<FeverPage['feed_state']> = { loaded_to: '2027-03-10T07:00:00Z', first_day: '2027-01-01', step: null, busy: false, error: null, without: [], ok_at: '2027-03-10T07:10:00Z' }

describe('a newly chosen first day', () => {
  // Real React draws the page's hook, everything twice as it does while developing, on a page that has just enough of a browser for a component that shows nothing (as in fever-latest.test.ts)
  const BEFORE = { ...EMPTY, feed: true, feed_state: { ...STATE, first_day: null } }, SINCE = { ...EMPTY, feed: true, feed_state: STATE }, STEP: FeverStep = { more: false, words: '', fresh: 0, changed: 0, error: null }
  let asked: { what: string; answer: (json: object | null) => void }[], root: Root, now: ReturnType<typeof useSales>
  const OnlyTheHook = () => { now = useSales(); return null }
  const waiting = () => asked.map(a => a.what), says = () => [now.latest.busy, now.latest.words]
  /** answers a question that is still open: the page, or fever's next step. null: the connection is gone */
  const answer = (what: string, json: object | null) => act(async () => { const i = asked.findIndex(a => a.what === what); if (i < 0) throw new Error(`nobody asks for ${what}: ${waiting()}`); asked.splice(i, 1)[0].answer(json) })
  const began = (o: Partial<FeverStep>) => act(async () => { now.began({ ...STEP, ...o }) })
  /** the page is there, and what it asks by itself has brought nothing new */
  async function open(p: FeverPage): Promise<void> {
    await act(async () => { root.render(h(StrictMode, null, h(OnlyTheHook))) })
    asked.splice(0, asked.length - 1)   // while developing, React loads everything twice
    await answer('page', p)
    if (p === SINCE) { await answer('step', STEP); await answer('page', p) }
    expect([waiting(), says()]).toEqual([[], [false, '']])
  }
  beforeEach(() => {
    given.real = true; asked = []
    const document = { nodeType: 9, activeElement: null, addEventListener() {} }
    const fetch = (path: string, o: { body?: string }) => new Promise((done, fail) => {
      const what = path.endsWith('/latest') ? o.body === '{}' ? 'step' : o.body!.includes('pressed') ? 'pressed' : o.body! : 'page'
      asked.push({ what, answer: json => (json ? done({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => json }) : fail(new Error('gone'))) })
    })
    for (const [k, v] of Object.entries({ fetch, document, window: { document, HTMLIFrameElement: class {} }, IS_REACT_ACT_ENVIRONMENT: true })) vi.stubGlobal(k, v)
    root = createRoot({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', ownerDocument: document, addEventListener() {} } as unknown as Element)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  })
  afterEach(async () => { await act(async () => { root.unmount() }); vi.useRealTimers(); vi.unstubAllGlobals(); given.real = false })

  it('goes on by itself until the past is in, also when there was a first day before', async () => {
    for (const p of [BEFORE, SINCE]) {
      await open(p)
      await began({ more: true, words: 'loading the past: done up to 7 january 2027.' })
      expect(waiting().sort()).toEqual(['page', 'pressed'])
      await answer('page', SINCE)
      expect([waiting(), says()]).toEqual([['pressed'], [true, 'asking fever…']])
      await answer('pressed', { ...STEP, words: 'done: 224 new orders, 0 changed.' })
      expect(waiting()).toEqual(['page'])
      await answer('page', SINCE)
      expect([waiting(), says()]).toEqual([[], [false, 'done: 224 new orders, 0 changed.']])
      await act(async () => { root.render(null) })
    }
  })

  it('and does not say that it goes on when it has stopped', async () => {
    await open(SINCE)
    await began({ more: true, words: 'loading the past: done up to 7 january 2027.' })
    await answer('page', SINCE); await answer('pressed', null); await answer('page', SINCE)
    expect([waiting(), says()]).toEqual([[], [false, '']])   // how far it got, the page knows
  })

  it('says what the first seconds brought, when that was all of it', async () => {
    await open(BEFORE)
    await began({ words: 'done: 8 new orders, 0 changed.' })
    await answer('page', SINCE)
    // now that there is a first day the page asks by itself, as whenever it is opened, and there is nothing newer to say
    expect([waiting(), says()]).toEqual([['step'], [true, 'asking fever…']])
    await answer('step', STEP); await answer('page', SINCE)
    expect([waiting(), says()]).toEqual([[], [false, 'done: 8 new orders, 0 changed.']])
  })

  it('says that and not what an earlier press has said, until the next one', async () => {
    await open(SINCE)
    const press = async (words: string) => { await act(async () => { now.latest.again() }); expect(says()).toEqual([true, 'asking fever…']); await answer('pressed', { ...STEP, words }); await answer('page', SINCE) }
    await press('done: nothing new.')
    expect(says()).toEqual([false, 'done: nothing new.'])
    await began({ words: 'fever does not let us see the orders yet. ask your contact at fever.', error: 'no_access' })
    expect([waiting(), now.latest.words]).toEqual([['page'], 'fever does not let us see the orders yet. ask your contact at fever.'])
    await answer('page', SINCE)
    expect([waiting(), says()]).toEqual([[], [false, 'fever does not let us see the orders yet. ask your contact at fever.']])
    await press('done: nothing new.')
    expect(says()).toEqual([false, 'done: nothing new.'])
  })
})

describe('how the fever page says when', () => {
  it('in days a person would use, on the reader\'s own clock', () => {
    const now = new Date('2027-01-02T15:00:00Z'), at = (iso: string, zone = 'UTC') => whenSaid(iso, now, ', ', zone)
    expect([at('2027-01-02T07:10:00Z'), at('2027-01-01T18:40:00Z'), at('2026-12-31T18:40:00Z'), at('2027-01-02T03:00:00Z', 'America/Chicago'), whenSaid('2027-01-02T07:10:00Z', now, ' at ', 'UTC')])
      .toEqual(['today, 07:10', 'yesterday, 18:40', '31 december 2026, 18:40', 'yesterday, 21:00', 'today at 07:10'])
    expect([dayWords('2027-03-09', '2027-03-10'), dayWords('2026-03-09', '2027-03-10'), dayWords('2026-03-09', '')]).toEqual(['9 march', '9 march 2026', '9 march 2026'])
  })

  it('and how new the figures are, whatever has happened', () => {
    // noon, so that the reader's own zone does not change the day
    const now = new Date('2027-03-10T12:00:00Z'), quiet = { busy: false, words: '' }, says = (p: Partial<FeverPage>, latest = quiet) => { const s = standsAt({ ...EMPTY, ...p }, latest, now); return [s.head, s.sub, ...s.notes.map(n => `${n.tone ?? ''}: ${n.text}`)] }
    const clock = (iso: string) => whenSaid(iso, now), head = (iso: string) => `fever's sales up to ${clock(iso)} (your clock).`, file = { has_any: true, newest: '2027-03-09T18:40:00Z', got: '2027-03-09T18:45:00Z', files: [FILE] }
    expect(says({})).toEqual(['no fever sales here yet.', 'download the list of orders from fever\'s partner site, then load it here.'])
    expect(says(file)).toEqual([head(file.newest), `Alma loaded Orders March.csv ${whenSaid(FILE.at, now, ' at ')}: 12 new orders, 1 changed.`])
    // a list that has only days said nothing about a time, and noon is none that anybody told us. Once fever has answered itself, its moment counts
    const days = { ...file, newest: '2027-03-08T17:00:00Z', newest_day: '2027-03-08' }
    expect([says(days)[0], says({ ...days, newest_day: '2027-03-09' })[0], says({ ...days, feed: true, feed_state: STATE })[0]]).toEqual(['fever\'s sales up to 8 march.', 'fever\'s sales up to yesterday.', head(STATE.ok_at!)])
    // nine days later the figures are old. Invented ones never are, and eight days are not nine
    expect(says({ ...file, got: '2027-03-01T10:00:00Z' })[2]).toBe('warn: these figures are 9 days old. load a newer file.')
    expect([says({ ...file, got: '2027-03-03T10:00:00Z' })[2], says({ ...file, got: '2027-03-01T10:00:00Z', files: [{ ...FILE, by: null, is_example: true }] })]).toEqual([undefined, [says(file)[0], `Orders March.csv was loaded ${whenSaid(FILE.at, now, ' at ')}: 12 new orders, 1 changed.`]])
    // fever itself can be asked, and nobody has said from which day on
    expect(says({ feed: true, feed_state: { ...STATE, first_day: null, ok_at: null } })).toEqual(['no fever sales here yet.', null])
    // fever's own answer holds everything up to that moment, also when the last sale was days before. Newer figures out of a file go further
    const feed = { ...file, feed: true, feed_state: STATE, shows: [SHOW], newest: '2027-03-09T20:00:00Z' }, ASKS = 'we ask fever once a day, and each time you open this page.'
    expect(says(feed)).toEqual([head(STATE.ok_at!), ASKS])
    expect(says({ ...feed, newest: '2027-03-10T09:00:00Z' })[0]).toBe(head('2027-03-10T09:00:00Z'))
    expect(says({ ...feed, newest: '2027-03-07T10:00:00Z' })[2]).toBe('warn: fever answered, but its newest sale is from 7 march. ask fever if something is wrong.')
    // an exhibition that is over sells nothing any more, and that is nothing to wonder about
    expect(says({ ...feed, newest: '2027-03-07T10:00:00Z', runs: RUNS.map(r => ({ ...r, ended: true })) })[2]).toBeUndefined()
    expect(says({ ...feed, newest: null, has_any: false })[2]).toBe('warn: fever answered, but it has no order since 1 january. ask your contact at fever whether our login may see all your events.')
    // while it is being asked, only that. What was wrong the last time is not said again
    expect(says({ ...feed, feed_state: { ...STATE, error: 'no_answer' } }, { busy: true, words: 'page 3 of 8…' })).toEqual([head(STATE.ok_at!), ASKS, ': page 3 of 8…'])
    const wrong = (error: NonNullable<FeverPage['feed_state']>['error']) => says({ ...feed, feed_state: { ...STATE, error } }).slice(2)
    expect([wrong('login'), wrong('no_access'), wrong('our_mistake'), wrong('no_answer'), wrong('too_many')]).toEqual([
      ['bad: fever did not accept our name and password. ask the person who runs this site to check them.'], ['bad: fever does not let us see the orders yet. ask your contact at fever.'],
      [`bad: something is wrong on our side. your figures are from ${clock(file.got)}. tell the person who runs this site.`], [`bad: fever did not answer. your figures are from ${clock(file.got)}. try again in a few minutes.`],
      ['warn: fever asks us to wait a little. it goes on by itself in a minute.'],
    ])
    expect(says({ ...feed, feed_state: { ...STATE, step: 'the past comes in: week 3 of 12.', without: ['onsite', 'zipcode'] } }, { busy: false, words: '4 new orders.' }).slice(2)).toEqual([': 4 new orders.', ': the past comes in: week 3 of 12.', ': fever does not show us its desk sales. refunds at fever\'s desk may be missing.'])
    expect(says({ ...feed, feed_state: { ...STATE, without: ['zipcode'] } }).slice(2)).toEqual([])
  })

  it('and what was left out, each reason once', () => {
    expect(reasonsOf([{ row: 18, reason: 'no number' }, { row: 0, reason: 'cut short' }, { row: 20, reason: 'no day' }, ...[30, 31, 32, 33, 34, 35].map(row => ({ row, reason: 'no number' }))])).toEqual(['rows 18, 30, 31, 32, 33 and 2 more: no number', 'cut short', 'row 20: no day'])
    expect(reasonsOf([1, 2, 3, 4].map(row => ({ row, reason: `reason ${row}` })), 2)).toEqual(['row 1: reason 1', 'row 2: reason 2', 'and 2 more reasons'])
  })
})

describe('the fever page', () => {
  const me = {} as never, page = (p: Partial<FeverPage>, latest = { busy: false, words: '' }) => { given.page = { ...EMPTY, ...p }; given.latest = latest; return draw(h(Fever, { me, rest: '' })) }

  it('says what to do when there is nothing yet, with one red button', () => {
    const html = page({}), said = check(html)
    expect(said).toMatch(/^fever what fever sold, next to your own sales\. no fever sales here yet\. download the list of orders from fever's partner site, then load it here\. load a file without a file .*copy a message to fever$/)
    expect(html).not.toMatch(/to sort out|fever&#x27;s events|>files</)
    // fever itself can be asked: then the first thing is to say from which day on
    const start = page({ feed: true, feed_state: { ...STATE, first_day: null, ok_at: null } })
    expect(check(start)).toMatch(/no fever sales here yet\. .*from which day on do you want fever's sales\?.* start .*files only for sales that fever does not send by itself\. load a file$/)
    expect(start).toMatch(/<input type="date"|<input[^>]* type="date"/)
    expect(start).not.toContain('copy a message')
  })

  it('shows what is to sort out, the events and the files', () => {
    const html = page({
      has_any: true, newest: '2027-03-09T18:40:00Z', got: '2027-03-09T18:45:00Z', differs: 2, no_places: [{ run_id: 'run_chicago', run: 'Titanic: An Invented Voyage, Chicago' }],
      shows: [{ ...SHOW, id: 'fvs_2', name: 'Paper <b>Boats</b>', city: null, run_id: null, run: null, orders: 1 }, SHOW, { ...SHOW, id: 'fvs_3', name: 'Somebody else\'s', run_id: null, run: null, ignored: true, orders: 0 }, { ...SHOW, id: 'fvs_4', name: 'Nothing sold', run_id: null, run: null, orders: 0 }],
      people: [{ show_id: 'fvs_1', show: SHOW.name, ticket: 'Family of 4', sold: 3, people: null }, { show_id: 'fvs_1', show: SHOW.name, ticket: '2x1 weekday', sold: 5, people: 2 }],
      files: [{ ...FILE, left_out: 3, problems: [{ row: 5, reason: 'there is no order number' }] }, { ...FILE, id: 'ffl_2', filename: 'older.csv', can_take_back: false, is_example: true }],
    }), said = check(html)
    expect(said).toContain('load a newer file')
    expect(said).toMatch(/to sort out fever calls it “Paper &lt;b&gt;Boats&lt;\/b&gt;” \. which of yours is it\? 1 order is waiting\. they are in no report until you choose\./)
    expect(html).not.toContain('<b>Boats')   // a stranger's text is text
    expect(said).toMatch(/how many people does one “Family of 4” let in\? fever sold 3 of them for Titanic: An Invented Voyage, Chicago\. until you say, we count one person each\. 1 2 3 4 5 6 more/)
    expect(html).toContain('href="/admin/runs/run_chicago/marketing"')
    expect(said).toContain('2 orders do not add up at fever: what was paid is not what the tickets cost.')
    expect(said).toMatch(/fever's events TITANIC The Exhibition → Titanic: An Invented Voyage, Chicago 12 orders · 30 tickets change one “2x1 weekday” lets in 2 people change Somebody else's → not one of ours its orders are in no report change files/)
    expect(said).not.toContain('Nothing sold')
    expect(said).toMatch(/files Orders March\.csv Alma · .* · 12 new, 1 changed, 3 left out see the 3 take it back older\.csv example Alma · .* · 12 new, 1 changed, 0 left out without a file/)
    // with two of them only the newest has the button, and the next list may ask for the other one to be taken back
    expect(check(page({ has_any: true, shows: [SHOW], files: [FILE, { ...FILE, id: 'ffl_2', filename: 'older.csv', can_take_back: false }] }))).toMatch(/files the newest one can be taken back, then the one before it\. Orders March\.csv/)
    // the same with fever itself: the button gets the latest, and a file is only for the rest
    const own = check(page({ feed: true, has_any: true, feed_state: STATE, shows: [SHOW], files: [FILE], newest: '2027-03-09T18:40:00Z' }))
    expect(own).toMatch(/get the latest now we ask for everything since 1 january( 2027)?\. from an earlier day/)
    expect(own).toMatch(/files only for sales that fever does not send by itself\. load a file Orders March\.csv/)
    expect(own).not.toMatch(/to sort out|copy a message|load a newer file/)
  })

  it('marks an invented event as an example also where it asks how many people a ticket lets in', () => {
    const family = (x: Partial<FeverPage['people'][number]>) => ({ show_id: 'fvs_1', show: SHOW.name, ticket: 'Family of 4', sold: 3, people: null, ...x })
    const said = check(page({ has_any: true, shows: [{ ...SHOW, id: 'fvs_2', name: 'Paper Boats', run: 'Paper Boats, Boston', is_example: true }, SHOW], people: [family({ show_id: 'fvs_2', show: 'Paper Boats', ticket: 'Grupo' }), family({})] }))
    expect(said).toMatch(/how many people does one “Grupo” let in\? fever sold 3 of them for Paper Boats, Boston\. until you say, we count one person each\. example 1 2 /)
    expect(said).toMatch(/how many people does one “Family of 4” let in\? fever sold 3 of them for Titanic: An Invented Voyage, Chicago\. until you say, we count one person each\. 1 2 /)
  })

  it('says when all of it is invented', () => {
    const example = { has_any: true, newest: '2027-03-09T18:40:00Z', files: [{ ...FILE, is_example: true }], shows: [{ ...SHOW, is_example: true }] }, INVENTED = 'these sales are invented, to show what this page looks like.'
    expect([check(page(example)).includes(INVENTED), check(page({ ...example, files: [FILE] })).includes(INVENTED), check(page({})).includes(INVENTED)]).toEqual([true, false, false])
    expect(wordsOf(page(example))).toContain('load a file')   // and not "a newer file"
  })

  it('has a message to fever that asks for everything we do not know, and for nothing about guests', () => {
    expect(MESSAGE.split('\n').filter(l => /^\d\./.test(l)).map(l => +l[0])).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    for (const asked of [/reporting api login/, /we do not need names, emails or phone numbers of guests/, /is tax inside the ticket price/, /does a ticket with the state "transferred" still let somebody in\?/, /list of orders in the partner site/, /a fixed number of places for fever's channels/, /google, meta and tiktok/, /keep those words as they are/]) expect(MESSAGE).toMatch(asked)
  })
})

describe('the page that loads a file', () => {
  const me = {} as never, HEAD = 'Order ID,Order date,Event,Ticket type,Quantity,Unit price,Booking fee,Status,Customer email', ROWS = ['7001,2027-03-01 18:40,Titanic,adult,2,32.00,6.40,Paid,alma@example.com', '7002,2027-03-02 10:00,Titanic,adult,1,32.00,3.20,Void,ben@example.com', '7003,2027-03-02 10:00,Paper Boats,child,1,16.00,1.60,Paid,cleo@example.com']
  const step2 = (t: Table, said: Said, matched = firstChoice(t, null, [], RUNS).matched) => { const reading = readOrders(t, matched, said, RUNS, NOW), at: { open?: () => void } = {}; return { at, html: draw(h(Columns, { file: { name: 'Orders.csv', table: t, at: NOW, found: new Set(Object.keys(matched) as Field[]) }, reading, matched, said, runs: RUNS, setMatched() {}, setSaid() {}, onWhole() {}, foot: () => null })) } }

  it('begins with choosing a file, once there is an exhibition to choose it for', () => {
    const page = (p: Partial<FeverPage>) => { given.page = { ...EMPTY, ...p }; return draw(h(Fever, { me, rest: '/load' })) }
    expect(check(page({}))).toMatch(/load a file from fever 1\. choose the file at fever's partner site, open the list of orders, choose the days, and download it as csv\. then choose that file here\. choose a file names, emails and phone numbers in it stay on this computer\.$/)
    expect(page({})).toMatch(/<input type="file" accept="[^"]*\.csv/)
    expect(check(page({ runs: [] }), 0)).toMatch(/there is no exhibition here yet\. set one up first/)
  })

  it('shows what it has guessed, with examples, and asks what only staff can say', () => {
    const t = csv(HEAD, ...ROWS), { html } = step2(t, { ...NOTHING_SAID, runs: { 'n:titanic': 'run_chicago' } }), said = check(html, 0)
    expect(said).toMatch(/2\. what is in which column\? Orders\.csv : 3 rows\. we have guessed what is what\. look at it, and change what is wrong\. we will remember this for the next file\. which exhibition is “Titanic” ?\?/)
    expect(said).toMatch(/which exhibition is “Paper Boats” ?\? 1 row\. until you say, they are left out/)
    // examples of every column, and nothing of the one about guests but its name
    expect(said).toContain('“7001”, “7002”')
    expect([said.includes('about guests, so not to be chosen here, and not leaving this computer: Customer email'), html.includes('alma@'), /<option[^>]*>Customer email/.test(html)]).toEqual([true, false, false])
    expect(html.match(/<option value="0" selected="">Order ID<\/option>/g)).toHaveLength(1)
    expect(said).toMatch(/what only you can say the file says that order 7001 was sold at 18:40 on 1 march\. what did the clock in Chicago say then\?/)
    expect(said).toMatch(/what does “void” mean for a ticket\? 1 row\. until you say, they are left out it was paid back cancelled, not paid back a normal ticket/)
    // an exhibition with other money cannot be the one
    const money = step2(csv('Order,Date,Event,Price,Currency', '1,2027-03-01,Titanic,32.00,USD'), { ...NOTHING_SAID, runs: { 'n:titanic': 'run_madrid' } }).html
    expect(check(money, 0)).toContain('USD in the file, and this exhibition is priced in EUR . choose another one.')
    // a file without any event is one exhibition, and what is not found can still be chosen
    const bare = check(step2(csv('Ref,When', '1,2027-03-01'), NOTHING_SAID).html, 0)
    expect(bare).toMatch(/which exhibition is this file for\?.*we need these order number .* day it was sold/)
    expect(bare).toMatch(/2[0-9] more things we could use, but have not found in this file/)
  })

  it('has words for every question', () => {
    const base = { ref: '7001', currency: 'USD', said: null }, says = (a: Ask) => { const { text, options } = askWords(a); expect(`${text} ${options.map(o => o.label).join(' ')}`).not.toMatch(FORBIDDEN); return [text, ...options.map(o => `${o.value}: ${o.label}`)] }
    expect([
      says({ kind: 'dates', text: '03/04/2026', dmy: '2026-04-03', mdy: '2026-03-04', said: null }), says({ kind: 'dates', text: '01/12/2026', dmy: '2026-12-01', mdy: '2026-01-12', said: null }), says({ kind: 'dates', text: '02/11/2026', dmy: '2026-11-02', mdy: '2026-02-11', said: null }),
      says({ kind: 'zone', ref: '7001', city: 'Chicago', file: { date: '2027-03-02', time: '00:40' }, utc: { date: '2027-03-01', time: '18:40' }, said: null }), says({ kind: 'zone', ref: '7001', city: 'Chicago', file: { date: '2027-03-01', time: '18:40' }, utc: { date: '2027-03-01', time: '12:40' }, said: null }),
      says({ ...base, kind: 'price', tickets: 2, name: null, row: 3200, each: 6400 }), says({ ...base, kind: 'fee', tickets: 3, name: 'adult', row: 350, each: 1050 }), says({ ...base, kind: 'discount', tickets: 2, name: null, row: 500, each: 1000 }),
      says({ ...base, kind: 'whole', of: 'price', rows: 3, once: 9600, sum: 28800 }), says({ ...base, kind: 'whole', of: 'fee', rows: 3, once: 960, sum: 2880 }), says({ ...base, kind: 'whole', of: 'discount', rows: 3, once: 1000, sum: 3000 }),
      says({ ...base, kind: 'holds', tickets: 1, of: 'price', parts: ['fee', 'discount'], price: 3200, discount: 500, fee: 350, choices: [{ value: 'none', paid: 3050 }, { value: 'both', paid: 3200 }] }), says({ ...base, kind: 'holds', tickets: 2, of: 'total', parts: ['fee'], price: 6400, discount: 0, fee: 640, choices: [{ value: 'none', paid: 7040 }] }),
      says({ kind: 'word', word: 'void', rows: 2, said: null }),
    ]).toEqual([
      ['is 03/04/2026 the 3rd of april or the 4th of march?', 'dmy: 3 april', 'mdy: 4 march'], ['is 01/12/2026 the 1st of december or the 12th of january?', 'dmy: 1 december', 'mdy: 12 january'], ['is 02/11/2026 the 2nd of november or the 11th of february?', 'dmy: 2 november', 'mdy: 11 february'],
      ['the file says that order 7001 was sold at 00:40 on 2 march. what did the clock in Chicago say then?', 'venue: 00:40 on 2 march', 'utc: 18:40 on 1 march'], ['the file says that order 7001 was sold at 18:40 on 1 march. what did the clock in Chicago say then?', 'venue: 18:40', 'utc: 12:40'],
      ['order 7001 has 2 tickets and the price $32. what did the guest pay for both?', 'row: $32', 'each: $64'], ['order 7001 has 3 tickets “adult” and fever\'s fee $3.50. what was fever\'s fee for all 3?', 'row: $3.50', 'each: $10.50'], ['order 7001 has 2 tickets and the discount $5. how much was taken off for both?', 'row: $5', 'each: $10'],
      ['order 7001 has 3 rows, and each says $96. what did the guest pay for all of it?', 'order: $96', 'row: $288'], ['order 7001 has 3 rows, and each says that fever\'s fee is $9.60. what was fever\'s fee for all of it?', 'order: $9.60', 'row: $28.80'], ['order 7001 has 3 rows, and each says that the discount is $10. how much was taken off in all?', 'order: $10', 'row: $30'],
      ['order 7001: the price is $32, the discount $5, fever\'s fee $3.50. what did the guest pay?', 'none: $30.50', 'both: $32'], ['order 7001: the total is $64, fever\'s fee $6.40. what did the guest pay for the 2 tickets?', 'none: $70.40'],
      ['what does “void” mean for a ticket?', 'back: it was paid back', 'cancelled: cancelled, not paid back', 'valid: a normal ticket'],
    ])
  })

  it('says what the file would do before it does it, and compares with fever\'s own report', () => {
    const t = csv(HEAD, ...ROWS, '7004,2027-03-04 10:00,Titanic,adult,1,32.00,3.20,Paid,x'), r = readOrders(t, firstChoice(t, null, [], RUNS).matched, { ...NOTHING_SAID, runs: { 'n:titanic': 'run_chicago', 'n:paper boats': null }, zone: 'venue', price_is: 'each', holds: HOLDS.none }, RUNS, NOW)
    const sum = { ...NONE, orders: 2, fresh: 1, changed: 1 }
    expect(outcomeWords(r, sum)).toEqual(['2 orders: 1 new, 1 changed, 0 the same.', '1 row is left out.', '1 row is for events that are not yours.'])
    expect(outcomeWords({ ...r, no_visit_day: [{ row: 2, reason: 'x' }] }, { ...sum, orders: 1, from_feed: 1 })).toEqual(['1 order: 1 new, 1 changed, 0 the same.', '1 row is left out.', '1 order came from fever directly already. the file leaves it alone.', '1 row is for events that are not yours.', '1 sale counts without a visit day, because it cannot be read.', '1 more order cannot be kept as it is. the fever page says why once the file is loaded.'])
    expect([outcomeWords({ ...r, orders: [], left_out: [] }, NONE)[0], outcomeWords({ ...r, orders: [] }, NONE)[0]]).toEqual(['nothing in this file is for one of your exhibitions.', 'there is no order in this file that could be loaded.'])
    const said = check(draw(h(Outcome, { reading: r, sum, column: 'Order ID' })), 0)
    expect(said).toMatch(/in this file sold 1 march 2027 to 4 march 2027 orders 2 tickets 3 paid for them \$96 fever's fee \$9\.60 paid back \$0 compare this with fever's own report for the same days\./)
    // the report counts no fee of fever's, so here it says how much of the money was that, when there was any
    const back = (back: number, back_fee: number) => check(draw(h(Outcome, { reading: { ...r, sums: r.sums.map(s => ({ ...s, back, back_fee })) }, sum, column: 'Order ID' })), 0)
    expect([back(3520, 320), back(3200, 0)]).toEqual([expect.stringContaining('paid back $35.20, with fever\'s fee of $3.20 compare'), expect.stringContaining('paid back $32 compare')])
    expect(said).toMatch(/row by row row 3: nobody has said what its state means$/)
    // a long list is cut, and can be opened
    const many = check(draw(h(Outcome, { reading: { ...r, left_out: Array.from({ length: 12 }, (_, i) => ({ row: i + 2, reason: `reason ${i}` })) }, sum, column: 'Order ID' })), 0)
    expect(many).toMatch(/row 9: reason 7 and 4 more reasons see all 12$/)
  })

  it('ends with how far the figures go now, and says when something is still to sort out', () => {
    const done = (page: Partial<FeverPage> | null) => check(draw(h(Done, { done: { sum: { ...NONE, orders: 12, fresh: 1, changed: 2, same: 9 }, page: page && { ...EMPTY, newest: '2027-03-09T12:00:00Z', ...page }, left_out: 3 }, again() {} })))
    expect(done({ shows: [SHOW] })).toMatch(/^4\. done done\. fever's sales are in up to 9 march( 2027)?, \d\d:\d\d \(your clock\)\. 1 new order, 2 changed, 3 left out\. see where sales came from to the fever page load one more$/)
    // when the page cannot be read just now, the sales are in all the same
    expect(done(null)).toMatch(/^4\. done done\. fever's sales are in\. 1 new order/)
    const SORT = 'something is still to sort out on the fever page.'
    expect([done({ shows: [{ ...SHOW, run_id: null }] }), done({ people: [{ show_id: 'x', show: 'x', ticket: 'Family of 4', sold: 1, people: null }] }), done({ no_places: [{ run_id: 'x', run: 'x' }] }), done({ people: [{ show_id: 'x', show: 'x', ticket: 'Family of 4', sold: 1, people: 4 }], shows: [{ ...SHOW, run_id: null, ignored: true }] })].map(x => x.includes(SORT))).toEqual([true, true, true, false])
  })
})

describe('one list after another', () => {
  let w: World, other: string
  const PATH = '/api/admin/marketing/fever', SHOWS = ['Test Show', 'Other Show']
  beforeEach(async () => {
    w = await makeWorld()
    other = await seedOne(w.db, w.orgId, { ...FIXTURE, slug: 'other-show', name: 'Other Show', short: 'Other', venue: { ...FIXTURE.venue, name: 'Other Hall', city: 'Othertown', timezone: 'America/Los_Angeles' } }, 1, NOW)
    await w.signIn()
  })
  interface Person { /** the column that holds the order number */ order?: string; /** which exhibition an event is, null = not one of ours. Else the one it is called like */ events?: Record<string, string | null>; said?: Partial<Said>; /** only looks at step 3 */ look?: true }
  /** what a person does on the page with a list. Answers with what step 3 says: how many orders, what becomes of the rows, and every warning */
  async function load(name: string, rows: string[], o: Person = {}): Promise<string[]> {
    const p: FeverPage = (await w.api('GET', PATH)).data, t = table(rows.join('\n')), first = firstChoice(t, p.file_settings, p.shows, p.runs)
    const { matched, said } = o.order ? columnFor(first.matched, first.said, 'order', t.header.indexOf(o.order)) : first, look = (s: Said) => readOrders(t, matched, s, p.runs, NOW)
    const which = (e: Reading['events'][number]): string | null => (o.events && e.name in o.events ? o.events[e.name] : said.runs[e.ref] !== undefined ? said.runs[e.ref] : e.name === SHOWS[1] ? other : w.runId)
    const answers: Said = { ...said, dates: 'dmy', price_is: 'each', ...o.said, runs: Object.fromEntries(look(said).events.map(e => [e.ref, which(e)])) }, reading = look(answers)
    expect(reading.open).toEqual([])
    const parts = filePartsOf(reading, name, t.rows.length + t.broken.length, settingsOf(t, matched, reading, answers, p.runs, p.file_settings)), shows = parts[0].shows.map(({ ref, run_id }) => ({ ref, run_id }))
    let sum: Record<string, any> = NONE, file_id: string | undefined
    for (const { orders } of parts) if (orders.length) { const a = await w.api('POST', `${PATH}/file/check`, { orders, shows }); expect(a.status).toBe(200); sum = Object.fromEntries(Object.entries(a.data).map(([k, v]) => [k, typeof v === 'number' ? sum[k] + v : sum[k] ?? v])) }
    if (!o.look) for (const part of parts) { const a = await w.api('POST', `${PATH}/file`, file_id ? { ...part, file_id } : part); expect(a.status).toBe(200); file_id = a.data.file_id }
    const warnings = draw(h(Warnings, { reading, sum: sum as typeof NONE, column: t.header[matched.order!] })).match(/<div class="note warn">.*?<\/div>/g) ?? []
    return [...outcomeWords(reading, sum as typeof NONE), ...warnings.map(n => wordsOf(n).replace(/ ([.,?])/g, '$1'))]
  }
  /** orders, tickets, what was paid for them and what went back, in the report and for one exhibition in it */
  async function report(run = '', from = '2026-10-01', to = '2027-03-10'): Promise<number[]> {
    const [g] = (await w.api('GET', `/api/admin/marketing/sources?from=${from}&to=${to}&which=real&run=${run}`)).data.groups
    return g ? [g.total.orders, g.total.tickets, g.total.taken, g.total.back] : []
  }
  const takeBack = async () => { const [newest] = (await w.api('GET', PATH)).data.files; expect((await w.api('POST', `${PATH}/files/${newest.id}/take-back`, {})).status).toBe(200) }

  // ---- the second one holds only some tickets of an order ----
  const CODES = 'Order ID,Order date,Event,Ticket type,Unit price,Ticket code,Status,Refund amount,Refund date'
  const DECEMBER = [CODES, '900,2026-12-01,Test Show,Adult,30.00,AAA-1,Paid,,', '900,2026-12-01,Test Show,Adult,30.00,AAA-2,Paid,,', '900,2026-12-01,Test Show,Adult,30.00,AAA-3,Paid,,', '901,2026-12-02,Test Show,Adult,30.00,BBB-1,Paid,,', '901,2026-12-02,Test Show,Adult,30.00,BBB-2,Paid,,', '902,2026-12-03,Test Show,Adult,30.00,CCC-1,Paid,,']
  const REFUNDS = [CODES, '900,2026-12-01,Test Show,Adult,30.00,AAA-2,Refunded,30.00,2026-12-09', '902,2026-12-03,Test Show,Adult,30.00,CCC-1,Refunded,30.00,2026-12-09']
  const noCodes = (rows: string[]): string[] => rows.map(r => r.split(',').filter((_, i) => i !== 5).join(','))
  const noTickets = (rows: string[]): string[] => rows.map(r => r.split(',').slice(0, -1).join(','))

  it('a list of what was paid back leaves the other tickets of an order where they are, when tickets have a code', async () => {
    expect(await load('all-december.csv', DECEMBER)).toEqual(['3 orders: 3 new, 0 changed, 0 the same.'])
    expect(await load('refunds-december.csv', REFUNDS)).toEqual(['2 orders: 0 new, 2 changed, 0 the same.'])
    expect(await report()).toEqual([3, 6, 18000, 6000])
    expect(await load('refunds-december.csv', REFUNDS)).toEqual(['2 orders: 0 new, 0 changed, 2 the same.'])
    // one more ticket of order 900 went back a week later: what went back for the first one keeps its day
    expect(await load('refunds-later.csv', [CODES, '900,2026-12-01,Test Show,Adult,30.00,AAA-3,Refunded,30.00,2026-12-16'])).toEqual(['1 order: 0 new, 1 changed, 0 the same.'])
    expect([await report(), await report('', '2026-12-09', '2026-12-09'), await report('', '2026-12-16', '2026-12-16')]).toEqual([[3, 6, 18000, 9000], [0, 0, 0, 6000], [0, 0, 0, 3000]])
    // and all of it once more, as it is by now
    const now = DECEMBER.map(r => (/AAA-2|CCC-1/.test(r) ? r.replace('Paid,,', 'Refunded,30.00,2026-12-09') : r.includes('AAA-3') ? r.replace('Paid,,', 'Refunded,30.00,2026-12-16') : r))
    expect(await load('all-again.csv', now)).toEqual(['3 orders: 0 new, 0 changed, 3 the same.'])
  })

  it('the next page of a long list brings the rest of an order, and takes nothing away', async () => {
    const page = (code: string, day: string) => [CODES + ',Session date', `950,2026-12-01,Test Show,Adult,30.00,${code},Paid,,,${day}`]
    await load('page-1.csv', page('DDD-1', '2027-03-12'))
    expect(await load('page-2.csv', page('DDD-2', '2027-03-13'))).toEqual(['1 order: 0 new, 1 changed, 0 the same.'])
    expect(await report()).toEqual([1, 2, 6000, 0])
    // nor does a list of the people of another day, which does not even say so: two of its orders have a ticket for both days
    const people = (...of: [number, string][]) => [CODES, ...of.map(([order, code]) => `${order},2026-12-02,Test Show,Adult,30.00,${code},Paid,,`)]
    await load('friday.csv', people([960, 'EEE-1'], [961, 'EEE-2'], [962, 'EEE-3']))
    expect(await load('page-3.csv', people([962, 'EEE-4']))).toEqual(['1 order: 0 new, 1 changed, 0 the same.'])
    expect(await load('saturday.csv', people([960, 'EEE-5'], [961, 'EEE-6'], [963, 'EEE-7'], [964, 'EEE-8']))).toEqual(['4 orders: 2 new, 2 changed, 0 the same.'])
    expect(await report()).toEqual([6, 10, 30000, 0])
  })

  it('a new code for one ticket, or the codes of another column for all of them, are no more tickets than before', async () => {
    const HEAD = 'Order ID,Order date,Event,Ticket type,Unit price,Barcode,Ticket code', row = (order: number, n: number) => `${order},2026-12-0${order - 900},Test Show,Adult,30.00,B-${n},T-${n}`
    const list = [HEAD, row(901, 1), row(901, 2), row(902, 3), row(902, 4), row(903, 5)]
    await load('december.csv', list)
    expect(await load('new-code.csv', list.map(r => r.replace('B-2,', 'B-9,')))).toEqual(['3 orders: 0 new, 1 changed, 2 the same.'])
    expect(await report()).toEqual([3, 5, 15000, 0])
    expect(await load('without-barcode.csv', list.map(r => r.split(',').filter((_, i) => i !== 5).join(',')))).toEqual(['3 orders: 0 new, 3 changed, 0 the same.'])
    expect(await report()).toEqual([3, 5, 15000, 0])
  })

  it('a fee for the whole order counts once, also when a list of refunds has it beside other tickets', async () => {
    const HEAD = 'Order ID,Order date,Event,Ticket type,Order total,Booking fee,Ticket code,Status,Refund amount', row = (type: string, code: string, end = 'Paid,') => `900,2026-12-01,Test Show,${type},63.00,3.00,${code},${end}`
    const net = async () => { const [g] = (await w.api('GET', '/api/admin/marketing/sources?from=2026-10-01&to=2027-03-10&which=real&run=')).data.groups; return [g.total.tickets, g.total.taken, g.total.back] }
    await load('december.csv', [HEAD, row('Adult', 'AAA-1'), row('Child', 'AAA-2'), row('Child', 'AAA-3')], { said: { whole: 'Order total', holds: { fee: 'yes' }, all: { fee: 'order' } } })
    expect(await net()).toEqual([3, 6000, 0])
    // what was said about the fee holds for a list of children too, where nobody would have asked
    expect(await load('refunds.csv', [HEAD, row('Child', 'AAA-2', 'Refunded,15.00'), row('Child', 'AAA-3', 'Refunded,20.00')])).toEqual(['1 order: 0 new, 1 changed, 0 the same.'])
    expect(await net()).toEqual([3, 6000, 3500])
  })

  it('and step 3 says so when the tickets of an order would make room for others', async () => {
    // nobody knows what the first one cost: the total can be the whole order's
    const HEAD = 'Order ID,Order date,Event,Ticket type,Total paid,Ticket code'
    await load('page-1.csv', [HEAD, '950,2026-12-01,Test Show,Adult,30.00,DDD-1'])
    expect(await load('page-2.csv', [HEAD, '950,2026-12-01,Test Show,Child,15.00,DDD-2', '950,2026-12-01,Test Show,Senior,20.00,DDD-3'])).toEqual(['1 order: 0 new, 1 changed, 0 the same.', '1 of these orders had tickets that are not in this file: they would go. load a list that holds every ticket of an order.'])
  })

  it('and where tickets have no code, step 3 says that the others would go', async () => {
    await load('all-december.csv', noCodes(DECEMBER))
    expect(await load('refunds-december.csv', noCodes(REFUNDS))).toEqual(['2 orders: 0 new, 2 changed, 0 the same.', '1 of these orders had tickets that are not in this file: they would go. load a list that holds every ticket of an order.'])
    expect(await report()).toEqual([3, 4, 12000, 6000])
    // the whole list again brings them back, and nothing is said about it
    expect(await load('all-december.csv', noCodes(DECEMBER))).toEqual(['3 orders: 0 new, 2 changed, 1 the same.'])
    expect((await report()).slice(0, 3)).toEqual([3, 6, 18000])
  })

  // ---- the wrong column as the order number ----
  const BOOKINGS = ['Booking,Ticket number,Purchase date,Event name,Ticket type,Unit price', ...[0, 1, 2, 3, 4, 5].flatMap(b => [0, 1].map(i => `B${500 + b},T${9000 + 2 * b + i},2027-03-0${1 + b} 11:0${b},Test Show,Adult,20.00`))]

  it('the same list with another order number says that its sales are in already, and which file to take back', async () => {
    expect(await load('march.csv', BOOKINGS, { order: 'Ticket number' })).toEqual(['12 orders: 12 new, 0 changed, 0 the same.'])
    const TWICE = '6 sales of these days look like ones that are in already under other numbers, from march.csv. if they are the same, take that file back first, or they count twice.'
    expect(await load('march.csv', BOOKINGS, { order: 'Booking', look: true })).toEqual(['6 orders: 6 new, 0 changed, 0 the same.', TWICE])
    // also when the new list goes on for some more days
    expect(await load('march.csv', [...BOOKINGS, ...Array.from({ length: 40 }, (_, i) => `B${600 + i},T${9100 + i},2027-03-09 12:${10 + i},Test Show,Adult,20.00`)], { order: 'Booking', look: true })).toEqual(['46 orders: 46 new, 0 changed, 0 the same.', TWICE])
    await takeBack()
    expect(await load('march.csv', BOOKINGS, { order: 'Booking' })).toEqual(['6 orders: 6 new, 0 changed, 0 the same.'])
    expect(await report()).toEqual([6, 12, 24000, 0])
  })

  it('and says nothing of the kind about other sales of the same days', async () => {
    // a list that knows no time of day, cut by the day of the visit, and one that begins with the last day of the one before
    const HEAD = 'Order,Date,Event,Ticket type,Price,Session date', row = (n: number, sold: number, visit: number) => `${n},2027-03-0${sold},Test Show,Adult,20.00,2027-03-${visit}`
    await load('visits-12.csv', [HEAD, row(1, 1, 12), row(2, 1, 12), row(3, 2, 12)])
    expect(await load('visits-13.csv', [HEAD, row(4, 1, 13), row(5, 1, 13), row(6, 2, 13)])).toEqual(['3 orders: 3 new, 0 changed, 0 the same.'])
    expect(await load('from-the-2nd.csv', [HEAD, row(3, 2, 12), row(7, 2, 12), row(8, 3, 12), row(9, 4, 12)])).toEqual(['4 orders: 3 new, 0 changed, 1 the same.'])
    // one that was made in the morning, and the whole day after it: the one sale of that morning is not the other eleven
    await load('morning.csv', [HEAD, row(20, 5, 12)])
    expect(await load('whole-day.csv', [HEAD, ...Array.from({ length: 12 }, (_, i) => row(20 + i, 5, 12))])).toEqual(['12 orders: 11 new, 0 changed, 1 the same.'])
  })

  it('nor about the next page of a long list, which begins on the day or in the minute in which the last one ended', async () => {
    const HEAD = 'Order,Date,Event,Ticket type,Price', pages = async (name: string, rows: string[], cut: number) => { await load(`${name}-1.csv`, [HEAD, ...rows.slice(0, cut)]); return load(`${name}-2.csv`, [HEAD, ...rows.slice(cut)]) }
    expect(await pages('days', Array.from({ length: 24 }, (_, i) => `${100 + i},2027-03-0${1 + Math.floor(i / 8)},Test Show,Adult,20.00`), 10)).toEqual(['14 orders: 14 new, 0 changed, 0 the same.'])
    expect(await pages('minutes', Array.from({ length: 24 }, (_, i) => `${200 + i},2027-03-04 10:${10 + Math.floor(i / 2)},Test Show,Adult,20.00`), 11)).toEqual(['13 orders: 13 new, 0 changed, 0 the same.'])
    // and one list for each way of selling, for the same days: on two of the four they have sold as many
    const by = (from: number, sold: number[]) => [HEAD, ...sold.flatMap((n, d) => Array.from({ length: n }, (_, i) => `${from + 10 * d + i},2027-03-0${5 + d},Test Show,Adult,20.00`))]
    await load('app.csv', by(300, [5, 5, 5, 5]))
    expect(await load('web.csv', by(400, [5, 8, 5, 8]))).toEqual(['26 orders: 26 new, 0 changed, 0 the same.'])
    expect(await report()).toEqual([94, 94, 188000, 0])
  })

  it('a line number that begins with 1 in every list would lose the last one, and step 3 asks about it', async () => {
    const HEAD = 'Line,Order date,Event,Ticket type,Unit price', month = (m: string, n: number) => [HEAD, ...Array.from({ length: n }, (_, i) => `${i + 1},${m}-0${i + 1},Test Show,Adult,25.00`)]
    await load('november.csv', month('2026-11', 5), { order: 'Line' })
    expect(await load('december.csv', month('2026-12', 6), { look: true })).toEqual(['6 orders: 1 new, 5 changed, 0 the same.', '5 of these numbers stood for other sales until now, which would be lost. is “Line” really the order number?'])
    expect(await report()).toEqual([5, 5, 12500, 0])
  })

  it('but not when the days were read wrongly the first time, and the same list comes with the right ones', async () => {
    const HEAD = 'Order,Order date,Visit,Event,Ticket type,Unit price,Ticket code', rows = [HEAD, ...Array.from({ length: 9 }, (_, i) => `${i + 1},0${1 + i % 3}/1${i % 3}/2026,2027-03-${12 + i},Test Show,Adult,25.00,AAA-${i}`)], ALL = ['9 orders: 0 new, 9 changed, 0 the same.']
    // the 1st of october as the 10th of january
    await load('list.csv', noTickets(rows), { said: { dates: 'mdy' } })
    expect(await load('list.csv', noTickets(rows), { said: { dates: 'dmy' } })).toEqual(ALL)
    expect(await report()).toEqual([9, 9, 22500, 0])
    // the day of the visit as the day of the sale: the code on each ticket says that it is the same one
    await takeBack()
    await load('list.csv', rows.map((r, i) => (i ? r.replace(/0\d\/1\d\/2026/, '2027-02-0' + (1 + i % 3)) : r)))
    expect(await load('list.csv', rows)).toEqual(ALL)
  })

  // ---- two lists in one file ----
  const WEEK = ['Order,Order date,Event,Ticket type,Unit price,Ticket code,Status', '1,2027-03-01,Test Show,Adult,200.00,AAA-1,Paid', '1,2027-03-01,Test Show,Adult,200.00,AAA-2,Paid', '2,2027-03-02,Test Show,Child,100.00,AAA-3,Paid', '3,2027-03-02,Test Show,Child,100.00,AAA-4,Paid'], NEW = '4,2027-03-05,Test Show,Child,100.00,AAA-5,Paid'

  it('two lists put together, with some days in both, count each ticket once by its code', async () => {
    await load('week.csv', WEEK)
    expect(await load('two-weeks-together.csv', [...WEEK, ...WEEK.slice(1, 4), NEW])).toEqual(['4 orders: 1 new, 0 changed, 3 the same.', '3 rows are in this file a second time, with the same ticket code. each ticket counts once.'])
    expect(await report()).toEqual([4, 5, 70000, 0])
    // also when it is the first file of all and every ticket stands in it twice, and when somebody has sorted it and we know the column from the last file
    const all = (rows: string[], known?: Matched) => { const t = table([WEEK[0], ...rows].join('\n')), r = read(t, {}, { ...firstChoice(t, null, [], RUNS).matched, ...known }); return [r.once, r.twice, r.orders.flatMap(o => o.tickets).length] }
    expect([all([...WEEK.slice(1), ...WEEK.slice(1)]), all(WEEK.slice(1).flatMap(row => [row, row]), { code: 5 })]).toEqual([[4, 0, 4], [4, 0, 4]])
    // the later state of a ticket counts, whichever of the two lists stands first
    const [head, one, ...rest] = WEEK, back = one.replace('Paid', 'Refunded')
    for (const rows of [[head, one, ...rest, back], [head, back, ...rest, one]]) expect(read(table(rows.join('\n'))).orders.map(o => o.tickets.map(t => t.state))).toEqual([['cancelled', 'valid'], ['valid'], ['valid']])
  })

  it('without a code all of them count, and step 3 says how many rows stand there twice', async () => {
    const plain = (rows: string[]): string[] => rows.map(r => r.split(',').filter((_, i) => i !== 5).join(','))
    // two equal tickets of one order stand next to each other in every list
    expect(await load('week.csv', plain(WEEK))).toEqual(['3 orders: 3 new, 0 changed, 0 the same.'])
    expect(await load('two-weeks-together.csv', plain([...WEEK, ...WEEK.slice(1, 4), NEW]))).toEqual(['4 orders: 1 new, 2 changed, 1 the same.', '3 rows stand in this file twice. if they are not tickets of their own, take them out first.'])
    // a code that is the whole order's says nothing about a ticket, nor does one for all who come at the same time. Also when somebody has said that this is the code on the ticket
    const order = [WEEK[0], '1,2027-03-01,Test Show,Adult,200.00,AAA-1,Paid', '1,2027-03-01,Test Show,Adult,200.00,AAA-1,Paid', '1,2027-03-01,Test Show,Child,100.00,AAA-1,Paid', '1,2027-03-01,Test Show,Child,100.00,AAA-2,Paid']
    const at = (time: string, code: string): string[] => Array(2).fill(`1,2027-03-01,Test Show,Adult,200.00,${code},2027-03-20 ${time}`), times = ['Order,Order date,Event,Ticket type,Unit price,Ticket code,Session', ...at('10:00', 'AAA-1'), ...at('11:00', 'AAA-2')]
    for (const list of [order, times]) {
      const t = table(list.join('\n')), { matched } = firstChoice(t, null, [], RUNS)
      expect([matched, { ...matched, code: 5 }].map(m => { const r = read(t, {}, m); return [m.code, r.once, r.twice, r.orders[0].tickets.length] })).toEqual([[undefined, 0, 0, 4], [5, 0, 0, 4]])
    }
  })

  // ---- one order number for two events ----
  const HEAD = 'Order,Date,Event,Ticket type,Price', TEST = '500,2027-03-01,Test Show,Adult,20.00', OTHER = '500,2027-03-01,Other Show,Adult,15.00'

  it('an order number that holds another event too keeps its number, whether that event is ours or not', async () => {
    const theirs = '500,2027-03-01,Another Show,Adult,10.00', events = { 'Another Show': null }
    await load('all.csv', [HEAD, TEST, theirs, '501,2027-03-01,Test Show,Adult,20.00'], { events })
    expect(await load('ours.csv', [HEAD, TEST, '501,2027-03-01,Test Show,Adult,20.00'])).toEqual(['2 orders: 0 new, 0 changed, 2 the same.'])
    expect(await report()).toEqual([2, 2, 4000, 0])
    expect(read(table([HEAD, TEST, theirs].join('\n')), { runs: { 'n:test show': 'run_chicago', 'n:another show': null } }).orders.map(o => o.ref)).toEqual(['500'])
  })

  it('and never takes the place of the other event\'s sale, in whatever order the lists come', async () => {
    const lists: Record<string, string[]> = { both: [HEAD, TEST, OTHER], test: [HEAD, TEST], other: [HEAD, OTHER], turned: [HEAD, OTHER, TEST] }
    for (const order of [['both', 'other', 'test'], ['other', 'both', 'test'], ['test', 'other', 'both', 'turned']]) {
      for (const name of order) await load(`${name}.csv`, lists[name])
      expect([await report(w.runId), await report(other)], order.join()).toEqual([[1, 1, 2000, 0], [1, 1, 1500, 0]])
      expect(await load('once more.csv', lists.both, { look: true })).toEqual(['2 orders: 0 new, 0 changed, 2 the same.'])
      for (const _ of order) await takeBack()
      expect(await report()).toEqual([])
    }
  })

  it('a list that was loaded for the wrong exhibition moves to the right one when it is loaded again', async () => {
    const plain = ['Order,Date,Ticket type,Price', '1,2027-03-01,Adult,20.00', '2,2027-03-02,Adult,20.00']
    await load('march.csv', plain, { events: { '': other } })
    expect(await load('march.csv', plain, { events: { '': w.runId } })).toEqual(['2 orders: 0 new, 2 changed, 0 the same.'])
    expect([await report(w.runId), await report(other)]).toEqual([[2, 2, 4000, 0], [0, 0, 0, 0]])
  })

  it('and when staff put it right on the page, its sales stay there, whatever list comes next', async () => {
    const list = (...rows: [number, number][]) => ['Order,Date,Ticket type,Price', ...rows.map(([n, day]) => `${n},2027-03-0${day},Adult,20.00`)], march = list([1, 1], [2, 2])
    const events = async () => (await w.api('GET', PATH)).data, both = async () => [await report(w.runId), await report(other)], NOBODY = [0, 0, 0, 0]
    await load('march.csv', march, { events: { '': other } })
    await w.api('POST', `${PATH}/shows/${(await events()).shows[0].id}`, { run_id: w.runId })
    expect(await both()).toEqual([[2, 2, 4000, 0], NOBODY])
    await load('other-show.csv', list([8, 1], [9, 3]), { events: { '': other } })
    expect(await both()).toEqual([[2, 2, 4000, 0], [2, 2, 4000, 0]])
    // one more day of it, with the right answer from the start. The event that has no sale any more is not on the page
    expect(await load('march.csv', [...march, '3,2027-03-04,Adult,20.00'], { events: { '': w.runId } })).toEqual(['3 orders: 1 new, 2 changed, 0 the same.'])
    expect(await both()).toEqual([[3, 3, 6000, 0], [2, 2, 4000, 0]])
    given.page = await events()
    const said = wordsOf(draw(h(Fever, { me: {} as never, rest: '' })))
    expect([said.includes('Test Show, Testville → Test, Testville 3 orders'), said.includes(' 0 orders')]).toEqual([true, false])
  })

  it('but one basket with a ticket for each of two exhibitions stays in both, when each has a list of its own that names no event', async () => {
    const list = (...rows: [number, number][]) => ['Order,Date,Ticket type,Price', ...rows.map(([n, day]) => `${n},2027-03-0${day},Adult,20.00`)], test = list([500, 1], [501, 1], [502, 2], [503, 3]), others = list([500, 1], [601, 1], [602, 2], [603, 3])
    await load('test-show.csv', test, { events: { '': w.runId } })
    expect(await load('other-show.csv', others, { events: { '': other } })).toEqual(['4 orders: 4 new, 0 changed, 0 the same.'])
    expect(await load('other-show.csv', others, { events: { '': other } })).toEqual(['4 orders: 0 new, 0 changed, 4 the same.'])
    expect([await report(w.runId), await report(other)]).toEqual([[4, 4, 8000, 0], [4, 4, 8000, 0]])
  })

  it('order numbers that really end in +1 and +2 are three sales, whichever of them a list holds', async () => {
    const [a, b, c] = ['A1,2027-03-01,Test Show,Adult,20.00', 'A1+2,2027-03-02,Test Show,Adult,25.00', 'A1+3,2027-03-03,Test Show,Adult,30.00']
    await load('all.csv', [HEAD, a, b, c])
    expect([await load('turned.csv', [HEAD, c, b, a]), await load('last.csv', [HEAD, c])]).toEqual([['3 orders: 0 new, 0 changed, 3 the same.'], ['1 order: 0 new, 0 changed, 1 the same.']])
    expect(await report()).toEqual([3, 3, 7500, 0])
  })

  // ---- a refund without its sale ----
  it('money that went back for a sale in another file is left out, and the reason says what to do', async () => {
    const LIST = 'Order,Date,Event,Ticket type,Quantity,Price', SALE = '200,2027-02-10,Test Show,Adult,1,20.00', BACK = '200,2027-03-02,Test Show,Adult,-1,-20.00'
    await load('february.csv', [LIST, SALE])
    expect(await load('march.csv', [LIST, BACK, '202,2027-03-02,Test Show,Adult,1,20.00'])).toEqual(['1 order: 1 new, 0 changed, 0 the same.', '1 row is left out.'])
    expect((await w.api('GET', PATH)).data.files[0].problems).toEqual([{ row: 2, reason: 'only money that went back, without its sale. if another file brought that, it still counts in full: load one list that holds both' }])
    expect(await report()).toEqual([2, 2, 4000, 0])
    await load('both.csv', [LIST, SALE, BACK])
    expect(await report()).toEqual([2, 2, 4000, 2000])
  })

  it('a list that has only days is never told with a time of day, wherever the exhibition is', async () => {
    const pages = async () => {
      const p: FeverPage = (await w.api('GET', PATH)).data, { fever } = (await w.api('GET', `/api/admin/marketing/sources?from=2027-03-01&to=2027-03-10&which=real&run=${other}`)).data
      expect([fever.newest, fever.newest_day]).toEqual([p.newest, p.newest_day])
      return [p.newest_day, standsAt(p, { busy: false, words: '' }, NOW).head, wordsOf(draw(h(Done, { done: { sum: NONE, page: p, left_out: 0 }, again() {} }))).match(/done\. fever.*? new orders/)![0]]
    }
    // noon in Los Angeles is a time of its own on the clock of whoever reads this
    await load('days.csv', ['Order,Date,Event,Ticket type,Price', '1,2026-12-14,Other Show,Adult,20.00', '2,2026-12-15,Other Show,Adult,20.00'])
    expect(await pages()).toEqual(['2026-12-15', 'fever\'s sales up to 15 december 2026.', expect.stringMatching(/^done\. fever's sales are in up to 15 december( 2026)?\. 0 new orders$/)])
    await load('times.csv', ['Order,Date,Event,Ticket type,Price', '3,2026-12-16 09:20,Other Show,Adult,20.00'], { said: { zone: 'venue' } })
    expect(await pages()).toEqual([null, expect.stringMatching(/up to 1[67] december 2026, \d\d:20 \(your clock\)\.$/), expect.stringMatching(/up to 1[67] december( 2026)?, \d\d:20 \(your clock\)\. 0 new orders$/)])
  })

  it('says everything there is to look at above the button, and nothing in words that staff do not know', () => {
    const r = read(table(WEEK.join('\n'))), says = (sum: object, twice = 0) => wordsOf(check(draw(h(Warnings, { reading: { ...r, twice }, sum: { ...NONE, ...sum }, column: 'Line' })), 0)).replace(/ ([.,?])/g, '$1')
    expect(says({})).toBe('')
    expect(says({ again: 1, again_in: 'March.csv', other: 1, fewer: 1 }, 1)).toBe('1 sale of these days looks like one that is in already under another number, from March.csv. if it is the same, take that file back first, or it counts twice. 1 of these numbers stood for another sale until now, which would be lost. is “Line” really the order number? '
      + '1 of these orders had tickets that are not in this file: they would go. load a list that holds every ticket of an order. 1 row stands in this file twice. if it is not a ticket of its own, take it out first.')
    expect(says({ again: 1200, other: 2000, fewer: 2 })).toMatch(/^1,200 sales of these days look like ones that are in already under other numbers\. if they are the same, take the file they came from back first, or they count twice\. 2,000 of these numbers stood for other sales .* 2 of these orders had tickets that are not in this file/)
    // when some of the numbers are known, those sales are other ones of the same day
    expect(says({ again: 5, again_in: 'march.csv', same: 1 })).toBe('')
  })
})
