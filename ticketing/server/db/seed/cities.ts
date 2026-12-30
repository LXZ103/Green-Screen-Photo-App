import type { Access, PriceLine } from '../../../shared/api'
import { WEEKDAYS } from '../../../shared/api'
import { computePricing, priceOn } from '../../../shared/pricing'
import { addonsOf, capacityOf, hoursOn, runById, slotTimesOn, ticketTypesOf, type AddonRow, type RunRow, type TicketTypeRow } from '../../domain/catalog'
import { photoPackages } from '../../domain/orders'
import { forLog } from '../../lib/http'
import { newId, newOrderNumber, newOrderToken, newTicketCode } from '../../lib/ids'
import { addDays, daysBetween, minutesOf, todayIn, weekdayOf } from '../../lib/tz'
import { sql, type Db } from '../index'
import { EXHIBITIONS } from './content/index'
import type { SeedExhibition } from './content/types'
import { seedRun } from './index'
import { dice } from './marketing'

// More cities for two of the example exhibitions, so that a show with several can be tried: one that is on sale before it opens, one that is only coming, and one in another
// currency. Each is a run of its own with an invented venue. The first cities, Chicago and London, are not touched. What the exhibition's own questions and answers promise
// (entry times every 15 minutes, a fee and a tax on top or inside the price) is the same in all its cities.
// They come once into a database, also into one that was in use before.

const MIN = 60_000, HOUR = 60 * MIN
type Weekly = SeedExhibition['run']['weekly']
const day = (open: string, close: string): [string, string][] => [[open, close]]

interface City {
  show: string; venue: SeedExhibition['venue']; weekly: Weekly
  /** the first Friday that is so many days away, and for how many weeks: until the Sunday of the last one */
  opens_in_days: number; weeks: number
  coming?: true
  /** what a ticket and an extra of the first city cost here */
  ticket: (price: number) => number; extra: (price: number) => number
  promo?: string
  /** how many orders were made before it opens */
  orders: number
}
const same = (price: number): number => price
const CITIES: City[] = [
  {
    show: 'titanic', opens_in_days: 40, weeks: 22, orders: 42, promo: 'SEATTLE10', ticket: p => Math.round(p * 1.06 / 100) * 100 - 10, extra: same,
    venue: {
      name: 'Cannery Pier Exhibition Hall', city: 'Seattle', region: 'Washington', country: 'US', address: 'Waterfront, Seattle', timezone: 'America/Los_Angeles', currency: 'USD', locale: 'en',
      tax: { mode: 'added', rate_bps: 500, label: { en: 'amusement tax', es: 'impuesto al entretenimiento' } },
    },
    weekly: { mon: day('10:00', '18:00'), tue: [], wed: day('10:00', '18:00'), thu: day('10:00', '18:00'), fri: day('10:00', '21:00'), sat: day('10:00', '21:00'), sun: day('10:00', '18:00') },
  },
  {
    show: 'titanic', opens_in_days: 88, weeks: 22, orders: 0, coming: true, ticket: same, extra: same,
    venue: {
      name: 'Copperline Exhibition Hall', city: 'Boston', region: 'Massachusetts', country: 'US', address: 'Seaport, Boston', timezone: 'America/New_York', currency: 'USD', locale: 'en',
      tax: { mode: 'added', rate_bps: 625, label: { en: 'amusement tax', es: 'impuesto al entretenimiento' } },
    },
    weekly: { mon: [], tue: day('10:00', '18:00'), wed: day('10:00', '18:00'), thu: day('10:00', '18:00'), fri: day('10:00', '20:00'), sat: day('10:00', '20:00'), sun: day('11:00', '18:00') },
  },
  {
    show: 'banksy', opens_in_days: 28, weeks: 18, orders: 31, promo: 'PARIS10', ticket: p => Math.round(p * 1.15 / 50) * 50, extra: p => Math.round(p * 1.15 / 50) * 50,
    venue: {
      name: 'Halle des Lanternes', city: 'Paris', region: 'Île-de-France', country: 'FR', address: 'Belleville, Paris', timezone: 'Europe/Paris', currency: 'EUR', locale: 'en',
      tax: { mode: 'included', rate_bps: 2000, label: { en: 'VAT', es: 'IVA' } },
    },
    weekly: { mon: day('11:00', '19:00'), tue: [], wed: day('11:00', '19:00'), thu: day('11:00', '21:00'), fri: day('11:00', '21:00'), sat: day('10:00', '21:00'), sun: day('10:00', '19:00') },
  },
]

/** the exhibition as it is in that city: the same tickets and extras, at the prices of the place */
function inCity(ex: SeedExhibition, c: City, now: Date): SeedExhibition {
  const today = todayIn(c.venue.timezone, now)
  let opens = addDays(today, c.opens_in_days)
  while (WEEKDAYS[weekdayOf(opens)] !== 'fri') opens = addDays(opens, 1)
  return {
    ...ex, venue: c.venue, run: { ...ex.run, starts_in_days: daysBetween(today, opens), length_days: c.weeks * 7 + 2, weekly: c.weekly },
    tickets: ex.tickets.map(t => ({ ...t, price: c.ticket(t.price), ...(t.weekend ? { weekend: c.ticket(t.weekend) } : {}), ...(t.peak ? { peak: c.ticket(t.peak) } : {}) })),
    addons: ex.addons.map(a => ({ ...a, price: c.extra(a.price) })), programmes: ex.programmes.map(p => ({ ...p, price_per_head: c.extra(p.price_per_head) })),
    promos: c.promo ? [{ code: c.promo, label: { en: 'Opening offer', es: 'Oferta de apertura' }, kind: 'percent', value: 10 }] : [],
  }
}

/** the other cities of the example exhibitions, once. sales: with some orders made before they open. A shop starts without them when they fail: nothing is half written, and the next start tries again */
export const seedExampleCities = (db: Db, orgId: string, now: Date, sales = true): Promise<void> => seedOnce(db, orgId, now, sales).catch(e => console.error('[examples]', forLog(e)))

async function seedOnce(db: Db, orgId: string, now: Date, sales: boolean): Promise<void> {
  const done = (on: Db) => on.one(sql`select 1 as yes from meta where key = 'example_cities'`)
  if (await done(db)) return
  await db.tx(async tx => {
    // two copies of the app may start at the same moment
    await tx.run(sql`select pg_advisory_xact_lock(hashtext(${`example_cities:${orgId}`}))`)
    if (await done(tx)) return
    for (const c of CITIES) {
      const ex = inCity(EXHIBITIONS.find(e => e.slug === c.show)!, c, now), slug = `${c.show}-${c.venue.city.toLowerCase()}`
      // only beside an example: an exhibition of the same name that somebody added is theirs
      const show = await tx.one<{ id: string }>(sql`select e.id from exhibitions e where e.org_id = ${orgId} and e.slug = ${c.show} and exists (select 1 from runs r where r.exhibition_id = e.id and r.is_example)`)
      if (!show || await tx.one(sql`select 1 as yes from runs where org_id = ${orgId} and slug = ${slug}`)) continue
      const id = await seedRun(tx, orgId, show.id, ex, now)
      if (c.coming) await tx.run(sql`update runs set status = 'draft', announced = true where id = ${id}`)
      else if (sales) await soldAhead(tx, await runById(tx, orgId, id), c.orders, now)
    }
    await tx.run(sql`insert into meta (key, value) values ('example_cities', ${sql.json(now.toISOString())})`)
  })
}

/** orders made in the last two weeks for the first two weeks after the opening, most of them for its weekends */
async function soldAhead(tx: Db, run: RunRow, count: number, now: Date): Promise<void> {
  const d = dice(`example-cities:${run.slug}`), [types, addons] = await Promise.all([ticketTypesOf(tx, run.id), addonsOf(tx, run.id)])
  const days = Array.from({ length: 14 }, (_, i) => addDays(run.starts_on, i)).filter(x => hoursOn(run, x).length)
  const slots = new Map<string, { id: string; kind: 'slot' | 'day' | 'open'; date: string; time: string; sold: number }>()
  const orders: unknown[][] = [], items: unknown[][] = [], payments: unknown[][] = [], tickets: unknown[][] = [], packages: unknown[][] = []
  const other: Access = types.some(t => t.access === 'day') ? 'day' : 'open'

  for (let n = 1; n <= count; n++) {
    const access: Access = d.r() < 0.82 ? 'timed' : other, mine = types.filter(t => t.access === access), date = d.weighted(days.map(x => [x, [0, 5, 6].includes(weekdayOf(x)) ? 4 : 1] as const))
    const time = access === 'timed' ? d.weighted(slotTimesOn(run, date).map(t => [t, 1 + 3 * Math.exp(-(((minutesOf(t) - 13 * 60) / 150) ** 2))] as const)) : ''
    const of = (code: string) => mine.find(t => t.code === code)
    const [adult, child, family] = [of('adult') ?? mine[0], of('child'), of('family')]
    const chosen: [TicketTypeRow, number][] = family && d.r() < 0.2 ? [[family, 1]] : [[adult, d.weighted([[1, 25], [2, 60], [3, 15]] as const)], ...(child && d.r() < 0.35 ? [[child, d.int(1, 2)] as [TicketTypeRow, number]] : [])]
    const places = chosen.reduce((sum, [t, qty]) => sum + qty * t.admits, 0)

    const kind = access === 'timed' ? 'slot' as const : access, key = kind === 'open' ? 'open' : `${date} ${time}`
    const slot = slots.get(key) ?? { id: newId('slt'), kind, date: kind === 'open' ? '' : date, time, sold: 0 }
    if (slot.sold + places > capacityOf(run, kind)) continue
    slots.set(key, slot); slot.sold += places

    const lines: { id: string; line: PriceLine; meta: unknown }[] = chosen.map(([t, qty]) => {
      const unit = priceOn(t, access === 'open' ? null : date, run.peak_dates)
      return {
        id: newId('itm'), meta: t.includes.length ? { includes: t.includes } : null,
        line: { kind: 'ticket', id: t.id, code: t.code, name: t.name, qty, unit, total: unit * qty, admits: t.admits, ...(t.includes.length ? { includes: t.includes.map(a => a.name) } : {}) },
      }
    })
    const photos: AddonRow | undefined = d.r() < 0.25 ? addons.find(a => a.kind === 'photo_package') : undefined
    if (photos) lines.push({ id: newId('itm'), meta: { addon_kind: photos.kind, photo: photos.photo }, line: { kind: 'addon', id: photos.id, code: photos.code, name: photos.name, qty: 1, unit: photos.price, total: photos.price, admits: 0 } })
    const p = computePricing({ currency: run.currency, lines: lines.map(l => l.line), promo: null, tax: run.tax, fee: { per_ticket: run.fee_per_ticket, display: run.fee_display }, chargeFee: true })

    const id = newId('ord'), paid = new Date(now.getTime() - d.int(3, 14 * 24) * HOUR - d.int(0, 59) * MIN), who = `Example Guest ${run.city} ${n}`, visit = access === 'open' ? null : date
    orders.push([id, run.org_id, run.id, newOrderNumber(), newOrderToken(), 'tickets', 'paid', 'online', d.r() < 0.12 ? 'es' : 'en', run.currency, who, `${run.city.toLowerCase()}${n}@example.com`,
      access, slot.id, visit, time || null, p.places, p.subtotal, p.discount, p.fees, p.tax, p.total, sql.json(p), p.total, new Date(paid.getTime() - d.int(1, 7) * MIN), paid])
    for (const [i, { id: item, line: l, meta }] of lines.entries()) {
      items.push([item, id, l.kind, l.id, l.code, sql.json(l.name), l.qty, l.unit, l.total, l.admits, sql.json(meta)])
      if (l.kind === 'ticket') for (let k = 0; k < l.qty; k++) tickets.push([newId('tkt'), run.org_id, run.id, id, item, chosen[i][0].id, newTicketCode(), sql.json(l.name), l.admits, access, slot.id, visit, time || null, 'valid', who, paid])
    }
    for (const pack of photoPackages(lines.map(({ id: item, line: l, meta }) => ({ id: item, kind: l.kind, ref_id: l.id, name: l.name, qty: l.qty, meta })))) {
      packages.push([newId('ent'), run.org_id, run.id, id, pack.item_id, pack.addon_id, sql.json(pack.label), pack.prints, pack.digital, pack.qty, paid])
    }
    payments.push([newId('pay'), run.org_id, id, 'charge', 'practice', p.total, run.currency, paid])
  }
  if (!orders.length) return
  await tx.run(sql`insert into slots (id, run_id, kind, date, time, sold) values ${sql.rows([...slots.values()].map(s => [s.id, run.id, s.kind, s.date, s.time, s.sold]))}`)
  await tx.run(sql`insert into orders (id, org_id, run_id, number, token, kind, status, channel, locale, currency, buyer_name, buyer_email,
    access, slot_id, visit_date, visit_time, places, subtotal, discount, fees, tax, total, pricing, paid, created_at, paid_at) values ${sql.rows(orders)}`)
  await tx.run(sql`insert into order_items (id, order_id, kind, ref_id, code, name, qty, unit_price, total, admits, meta) values ${sql.rows(items)}`)
  await tx.run(sql`insert into payments (id, org_id, order_id, kind, provider, amount, currency, created_at) values ${sql.rows(payments)}`)
  await tx.run(sql`insert into tickets (id, org_id, run_id, order_id, order_item_id, ticket_type_id, code, label, admits, access, slot_id, visit_date, visit_time, status, holder_name, created_at) values ${sql.rows(tickets)}`)
  if (packages.length) await tx.run(sql`insert into entitlements (id, org_id, run_id, order_id, order_item_id, addon_id, label, prints, digital, qty, created_at) values ${sql.rows(packages)}`)
}
