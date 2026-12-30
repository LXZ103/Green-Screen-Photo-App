import { WEEKDAYS, type Weekly } from '../../../shared/api'
import { sql, type Db } from '../index'
import { newId } from '../../lib/ids'
import { addDays, todayIn, weekdayOf } from '../../lib/tz'
import { EXHIBITIONS } from './content/index'
import type { SeedExhibition } from './content/types'

// Loads the example exhibitions into an empty database: every Imagine exhibition at an invented venue,
// with invented dates and prices, all marked as examples. Nothing is loaded when any exhibition already exists.

const slugify = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

/** the nearest day with opening hours, from this one on (1) or back from it (-1): no show says that it opens or ends on a day it is closed */
export function openDay(weekly: Weekly, day: string, step: 1 | -1): string {
  for (let i = 0; i < 7; i++) { const near = addDays(day, i * step); if (weekly[WEEKDAYS[weekdayOf(near)]]?.length) return near }
  return day
}

export async function seedExamples(db: Db, orgId: string, now: Date): Promise<number> {
  const any = await db.one(sql`select 1 as x from exhibitions where org_id = ${orgId} limit 1`)
  if (any) return 0
  await db.tx(async tx => {
    for (const [i, ex] of EXHIBITIONS.entries()) await seedOne(tx, orgId, ex, i, now)
    await tx.run(sql`insert into partners (id, org_id, name, code) values (${newId('ptn')}, ${orgId}, 'Example City Pass', 'CITYPASS') on conflict do nothing`)
  })
  return EXHIBITIONS.length
}

export async function seedOne(db: Db, orgId: string, ex: SeedExhibition, sort: number, now: Date): Promise<string> {
  const exId = newId('exh')
  const art = { hero: `/exhibits/${ex.slug}/hero.jpg`, card: `/exhibits/${ex.slug}/card.jpg`, tall: `/exhibits/${ex.slug}/tall.jpg`, voucher: `/exhibits/${ex.slug}/voucher.jpg` }
  const content = { tagline: ex.tagline, description: ex.description, highlights: ex.highlights, ages: ex.ages, good_to_know: ex.good_to_know, faq: ex.faq }
  await db.run(sql`insert into exhibitions (id, org_id, slug, name, short, content, art, tint, duration_minutes, voucher, sort)
    values (${exId}, ${orgId}, ${ex.slug}, ${ex.name}, ${ex.short}, ${sql.json(content)}, ${sql.json(art)}, ${ex.tint}, ${ex.duration_minutes}, ${sql.json(ex.voucher)}, ${sort})`)
  return seedRun(db, orgId, exId, ex, now)
}

/** one city of an exhibition that is there: its venue, its dates and prices, and all that is sold there */
export async function seedRun(db: Db, orgId: string, exId: string, ex: SeedExhibition, now: Date): Promise<string> {
  const venueId = newId('ven'), runId = newId('run'), v = ex.venue
  await db.run(sql`insert into venues (id, org_id, name, city, region, country, address, timezone, currency, locale, tax)
    values (${venueId}, ${orgId}, ${v.name}, ${v.city}, ${v.region ?? null}, ${v.country}, ${v.address}, ${v.timezone}, ${v.currency}, ${v.locale}, ${sql.json(v.tax)})`)
  const r = ex.run
  const startsOn = openDay(r.weekly, addDays(todayIn(v.timezone, now), r.starts_in_days), 1)
  const endsOn = openDay(r.weekly, addDays(startsOn, r.length_days), -1)
  const peaks = (r.peak_days ?? []).map(d => addDays(startsOn, d))
  await db.run(sql`insert into runs (id, org_id, exhibition_id, venue_id, slug, status, starts_on, ends_on, weekly, peak_dates, slot_minutes, slot_capacity, last_entry_minutes,
      day_capacity, open_capacity, fee_per_ticket, fee_display, reschedule_cutoff_hours, is_example)
    values (${runId}, ${orgId}, ${exId}, ${venueId}, ${`${ex.slug}-${slugify(v.city)}`}, 'on_sale', ${startsOn}, ${endsOn}, ${sql.json(r.weekly as Weekly)}, ${sql.json(peaks)}, ${r.slot_minutes}, ${r.slot_capacity}, ${r.last_entry_minutes},
      ${r.day_capacity ?? null}, ${r.open_capacity ?? null}, ${r.fee.per_ticket}, ${r.fee.display}, ${r.reschedule_cutoff_hours}, true)`)
  const addonIds = new Map(ex.addons.map(a => [a.code, newId('add')]))
  const included = (t: SeedExhibition['tickets'][number]): string[] => (t.includes ?? []).map(code => {
    const id = addonIds.get(code)
    if (!id) throw new Error(`${ex.slug}: the ${t.code} ticket includes "${code}", which is not one of its add-ons`)
    return id
  })
  if (ex.addons.length) await db.run(sql`insert into addons (id, org_id, run_id, code, kind, name, description, price, photo, sort) values ${sql.rows(
    ex.addons.map((a, i) => [addonIds.get(a.code), orgId, runId, a.code, a.kind, sql.json(a.name), sql.json(a.description), a.price, sql.json(a.photo ?? null), i]))}`)
  if (ex.tickets.length) await db.run(sql`insert into ticket_types (id, org_id, run_id, code, name, description, access, price, weekend_price, peak_price, admits, includes, sort) values ${sql.rows(
    ex.tickets.map((t, i) => [newId('typ'), orgId, runId, t.code, sql.json(t.name), sql.json(t.description ?? null), t.access, t.price, t.weekend ?? null, t.peak ?? null, t.admits, sql.json(included(t)), i]))}`)
  if (ex.programmes.length) await db.run(sql`insert into programmes (id, org_id, run_id, code, kind, name, description, price_per_head, min_size) values ${sql.rows(
    ex.programmes.map(p => [newId('prg'), orgId, runId, p.code, p.kind, sql.json(p.name), sql.json(p.description), p.price_per_head, p.min_size]))}`)
  for (const p of ex.promos) {
    await db.run(sql`insert into promo_codes (id, org_id, run_id, code, label, kind, value, currency) values (${newId('prm')}, ${orgId}, ${runId}, ${p.code.toUpperCase()}, ${sql.json(p.label)}, ${p.kind}, ${p.value}, ${p.kind === 'amount' ? v.currency : null}) on conflict (org_id, code) do nothing`)
  }
  return runId
}
