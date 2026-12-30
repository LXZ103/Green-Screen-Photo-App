import type { Access, AddonView, Art, Availability, CalendarDay, CalendarView, DayView, L, Locale, ProgrammeView, RunCard, RunDetail, ShowCard, ShowDetail, SlotView, TaxRule, TicketTypeView, VoucherDesign, Weekly } from '../../shared/api'
import { WEEKDAYS } from '../../shared/api'
import type { PlaceKind, RunTrackers } from '../../shared/api-marketing'
import { priceOn } from '../../shared/pricing'
import { sql, type Db, type Sql } from '../db/index'
import { conflict, forbidden, notFound, type Ctx } from '../lib/http'
import { addDays, minutesOf, timeOf, todayIn, utcToZoned, weekdayOf } from '../lib/tz'

/** a run with its exhibition and venue: what almost everything needs to know */
export interface RunRow {
  id: string; org_id: string; exhibition_id: string; venue_id: string; slug: string
  status: 'draft' | 'on_sale' | 'paused' | 'ended'
  starts_on: string; ends_on: string; weekly: Weekly; closed_dates: string[]; peak_dates: string[]
  slot_minutes: number; slot_capacity: number; last_entry_minutes: number
  day_capacity: number | null; open_capacity: number | null
  fee_per_ticket: number; fee_display: 'included' | 'added'
  reschedule_cutoff_hours: number | null; early_minutes: number; late_minutes: number; is_example: boolean
  /** shown as coming soon while it is not on sale · its ad trackers, null = the company's · how many places fever sells of each kind */
  announced: boolean; trackers: RunTrackers; kept_slot: number; kept_day: number; kept_open: number
  ex_slug: string; name: string; short: string; tint: string; art: Art; duration_minutes: number
  content: { tagline: L; description: L; highlights: L[]; ages: L; good_to_know: L[]; faq: { q: L; a: L }[] }
  voucher: VoucherDesign | null
  venue_name: string; city: string; region: string | null; country: string; address: string
  timezone: string; currency: string; locale: Locale; tax: TaxRule
}

const RUN_SELECT = sql`
  select r.id, r.org_id, r.exhibition_id, r.venue_id, r.slug, r.status, r.starts_on, r.ends_on, r.weekly, r.closed_dates, r.peak_dates,
         r.slot_minutes, r.slot_capacity, r.last_entry_minutes, r.day_capacity, r.open_capacity, r.fee_per_ticket, r.fee_display,
         r.reschedule_cutoff_hours, r.early_minutes, r.late_minutes, r.is_example, r.announced, r.trackers, r.kept_slot, r.kept_day, r.kept_open,
         e.slug as ex_slug, e.name, e.short, e.tint, e.art, e.duration_minutes, e.content, e.voucher,
         v.name as venue_name, v.city, v.region, v.country, v.address, v.timezone, v.currency, v.locale, v.tax
  from runs r join exhibitions e on e.id = r.exhibition_id join venues v on v.id = r.venue_id`

export async function runBySlug(db: Db, orgId: string, slug: string): Promise<RunRow> {
  const run = await db.one<RunRow>(sql`${RUN_SELECT} where r.org_id = ${orgId} and r.slug = ${slug}`)
  if (!run) throw notFound('there is no exhibition at that address')
  return run
}
export async function runById(db: Db, orgId: string, id: string): Promise<RunRow> {
  const run = await db.one<RunRow>(sql`${RUN_SELECT} where r.org_id = ${orgId} and r.id = ${id}`)
  if (!run) throw notFound('that run does not exist')
  return run
}
/**
 * the run a guest or a kiosk asks for; drafts do not exist as far as guests are concerned.
 * coming: for the exhibition's own page and its waiting list, which are also there for one that is shown as coming soon
 */
export async function publicRun(c: Ctx, slug: string, o: { coming?: boolean } = {}): Promise<RunRow> {
  const run = await runBySlug(c.db, c.orgId, slug)
  if (o.coming ? !guestsMayKnow(run, c.now) : run.status === 'draft') throw notFound('there is no exhibition at that address')
  // a kiosk is set up for one exhibition and sells nothing else
  if (c.device?.kind === 'kiosk' && c.device.run_id && c.device.run_id !== run.id) throw forbidden('this kiosk sells another exhibition')
  return run
}
export const allRuns = (db: Db, orgId: string) => db.query<RunRow>(sql`${RUN_SELECT} where r.org_id = ${orgId} order by e.sort, e.name, r.starts_on`)

/**
 * The extras a ticket type comes with, in full (needs the ticket type joined as t).
 * An extra that is not sold on its own any more still comes with the ticket: switching it off takes it out of the shop, not out of the ticket.
 */
export const INCLUDES = sql`(select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'code', a.code, 'kind', a.kind, 'name', a.name, 'photo', a.photo) order by a.sort, a.price, a.id), '[]'::jsonb)
  from addons a where a.run_id = t.run_id and t.includes @> to_jsonb(a.id))`

export interface TicketTypeRow extends TicketTypeView { run_id: string; online: boolean; active: boolean; sort: number }
export const ticketTypesOf = (db: Db, runId: string, all = false) =>
  db.query<TicketTypeRow>(sql`select t.id, t.run_id, t.code, t.name, t.description, t.access, t.price, t.weekend_price, t.peak_price, t.admits, t.online, t.active, t.sort, ${INCLUDES} as includes
    from ticket_types t where t.run_id = ${runId} ${all ? sql`` : sql`and t.active`} order by t.sort, t.price desc`)
export interface AddonRow extends AddonView { run_id: string; active: boolean; sort: number }
export const addonsOf = (db: Db, runId: string, all = false) =>
  db.query<AddonRow>(sql`select id, run_id, code, kind, name, description, price, photo, active, sort from addons where run_id = ${runId} ${all ? sql`` : sql`and active`} order by sort, price`)
export const programmesOf = (db: Db, runId: string) =>
  db.query<ProgrammeView & { active: boolean }>(sql`select id, code, kind, name, description, price_per_head, min_size, active from programmes where run_id = ${runId} and active order by kind desc, code`)

export function runState(run: Pick<RunRow, 'starts_on' | 'ends_on' | 'timezone'>, now: Date): RunCard['state'] {
  const today = todayIn(run.timezone, now)
  return today < run.starts_on ? 'soon' : today > run.ends_on ? 'ended' : 'open'
}
/** nobody can go there any more, or staff ended it */
export const isOver = (run: Pick<RunRow, 'status' | 'starts_on' | 'ends_on' | 'timezone'>, now: Date): boolean => run.status === 'ended' || runState(run, now) === 'ended'
/** guests see it, may leave their email, and find nothing to buy */
export const isComing = (run: Pick<RunRow, 'announced' | 'status' | 'starts_on' | 'ends_on' | 'timezone'>, now: Date): boolean =>
  run.announced && (run.status === 'draft' || run.status === 'paused') && runState(run, now) !== 'ended'
/** a draft is a secret until it is shown as coming soon. Whatever a guest asks about one must be answered as if it were not there */
export const guestsMayKnow = (run: Pick<RunRow, 'announced' | 'status' | 'starts_on' | 'ends_on' | 'timezone'>, now: Date): boolean => run.status !== 'draft' || isComing(run, now)

/**
 * Refuses a run where guests cannot buy: the same three things as can_buy on its card, which decides whether the store offers "book" at all. The store asks every
 * time something is sold, because a page can be open since before the sale was stopped. What staff sell at the box office is not held to it.
 */
export async function mustSell(db: Db, run: RunRow, now: Date): Promise<void> {
  if (isOver(run, now)) throw conflict('past', 'this exhibition has ended')
  if (run.status !== 'on_sale' || !await db.one(sql`select 1 as ok from ticket_types where run_id = ${run.id} and active and online limit 1`)) throw conflict('not_on_sale', 'tickets for this exhibition are not on sale right now')
}

const ACCESS_ORDER: Access[] = ['timed', 'day', 'open']

function card(run: RunRow, now: Date, fromPrice: number | null, access: Access[]): RunCard {
  const coming = isComing(run, now)
  return {
    slug: run.slug, exhibition: run.ex_slug, name: run.name, short: run.short, tagline: run.content.tagline, tint: run.tint, art: run.art,
    venue: { name: run.venue_name, city: run.city, region: run.region, country: run.country, address: run.address, timezone: run.timezone },
    starts_on: run.starts_on, ends_on: run.ends_on, state: isOver(run, now) ? 'ended' : runState(run, now), currency: run.currency, locale: run.locale,
    from_price: fromPrice, access: ACCESS_ORDER.filter(a => access.includes(a)), on_sale: run.status === 'on_sale', gift: !!run.voucher && !coming, is_example: run.is_example, coming,
    can_buy: run.status === 'on_sale' && access.length > 0 && !isOver(run, now),
  }
}

/** the cards of these runs. One that is only coming shows no price and nothing to buy */
async function cardsOf(db: Db, runs: RunRow[], now: Date): Promise<RunCard[]> {
  if (!runs.length) return []
  const types = await db.query<{ run_id: string; access: Access; price: number; admits: number }>(
    sql`select run_id, access, price, admits from ticket_types where active and online and run_id in ${sql.in(runs.map(r => r.id))}`)
  return runs.map(run => {
    if (isComing(run, now)) return card(run, now, null, [])
    const mine = types.filter(t => t.run_id === run.id), single = mine.filter(t => t.admits === 1).map(t => t.price)
    return card(run, now, single.length ? Math.min(...single) : null, mine.map(t => t.access))
  })
}

/** the exhibitions on sale, for the store's front page, and behind them the ones that are coming */
export async function listRunCards(db: Db, orgId: string, now: Date): Promise<RunCard[]> {
  const all = await allRuns(db, orgId)
  return cardsOf(db, [...all.filter(r => r.status === 'on_sale' && runState(r, now) !== 'ended'), ...all.filter(r => isComing(r, now))], now)
}

// ---- shows: one exhibition with all its cities ----

/** what a guest can do with a city, the soonest first: go now, buy for later, nothing right now, leave an email, and last what is over */
const rank = (r: RunCard): number => (r.state === 'ended' ? 4 : r.coming ? 3 : !r.can_buy ? 2 : r.state === 'open' ? 0 : 1)
const showOf = (run: RunRow, cities: RunCard[]): ShowCard => ({
  slug: run.ex_slug, name: run.name, short: run.short, tagline: run.content.tagline, tint: run.tint, art: run.art, is_example: cities.every(c => c.is_example),
  cities: [...cities].sort((a, b) => rank(a) - rank(b) || a.starts_on.localeCompare(b.starts_on) || a.venue.city.localeCompare(b.venue.city)),
})

/** the front page: every show with a city where tickets can be bought, and behind them the ones that are only coming */
export async function listShows(db: Db, orgId: string, now: Date): Promise<ShowCard[]> {
  const runs = (await allRuns(db, orgId)).filter(r => guestsMayKnow(r, now) && !isOver(r, now)), cards = await cardsOf(db, runs, now)
  const shows = [...new Set(runs.map(r => r.ex_slug))].map(slug => showOf(runs.find(r => r.ex_slug === slug)!, cards.filter(c => c.exhibition === slug)))
  const sells = (s: ShowCard) => s.cities.some(c => c.can_buy)
  return [...shows.filter(sells), ...shows.filter(s => !sells(s) && s.cities.some(c => c.coming))]
}

/**
 * What an address like /e/titanic or /e/titanic-chicago stands for: a show, or a show in one city. A city's own address wins when both have the same.
 * rows: every city guests may know of, without the ones that are over, unless the address names one or nothing else is left. chosen: the city it names, or the only one there is.
 * null: there is no such show, as far as guests are concerned.
 */
export async function showAt(db: Db, orgId: string, slug: string, now: Date): Promise<{ rows: RunRow[]; chosen: RunRow | null } | null> {
  const known = (await allRuns(db, orgId)).filter(r => guestsMayKnow(r, now)), named = known.find(r => r.slug === slug) ?? null
  const mine = known.filter(r => r.ex_slug === (named?.ex_slug ?? slug)), live = mine.filter(r => r === named || !isOver(r, now))
  const rows = live.length ? live : mine.slice(-1)
  return rows.length ? { rows, chosen: named ?? (rows.length === 1 ? rows[0] : null) } : null
}
export async function showDetail(db: Db, orgId: string, slug: string, now: Date): Promise<ShowDetail> {
  const at = await showAt(db, orgId, slug, now)
  if (!at) throw notFound('there is no exhibition at that address')
  const [cities, chosen] = await Promise.all([cardsOf(db, at.rows, now), at.chosen && runDetail(db, at.chosen, now)])
  const run = at.chosen ?? at.rows[0], { description, highlights, ages, good_to_know, faq } = run.content
  return { ...showOf(run, cities), description, highlights, ages, duration_minutes: run.duration_minutes, good_to_know, faq, chosen }
}

export async function runDetail(db: Db, run: RunRow, now: Date): Promise<RunDetail> {
  // what is only coming has no prices yet that anybody could hold us to: nothing of what it will sell goes out
  const coming = isComing(run, now)
  const [types, addons, programmes] = coming ? [[], [], []] : await Promise.all([ticketTypesOf(db, run.id), addonsOf(db, run.id), programmesOf(db, run.id)])
  const online = types.filter(t => t.online)
  const single = online.filter(t => t.admits === 1).map(t => t.price)
  const view = (t: TicketTypeRow): TicketTypeView => ({ id: t.id, code: t.code, name: t.name, description: t.description, access: t.access, price: t.price, weekend_price: t.weekend_price, peak_price: t.peak_price, admits: t.admits, includes: t.includes })
  return {
    ...card(run, now, single.length ? Math.min(...single) : null, online.map(t => t.access)),
    id: run.id,
    description: run.content.description, highlights: run.content.highlights, ages: run.content.ages, duration_minutes: run.duration_minutes,
    good_to_know: run.content.good_to_know, faq: run.content.faq, weekly: run.weekly, tax: run.tax,
    fee: { per_ticket: coming ? 0 : run.fee_per_ticket, display: run.fee_display }, reschedule_cutoff_hours: run.reschedule_cutoff_hours,
    tickets: online.map(view),
    addons: addons.map(a => ({ id: a.id, code: a.code, kind: a.kind, name: a.name, description: a.description, price: a.price, photo: a.photo })),
    programmes: programmes.map(p => ({ id: p.id, code: p.code, kind: p.kind, name: p.name, description: p.description, price_per_head: p.price_per_head, min_size: p.min_size })),
    voucher: coming ? null : run.voucher, today: todayIn(run.timezone, now),
  }
}

// ---- when the doors are open ----

/** opening hours on a date; empty when the run is closed that day */
export function hoursOn(run: Pick<RunRow, 'starts_on' | 'ends_on' | 'weekly' | 'closed_dates'>, date: string): [string, string][] {
  if (date < run.starts_on || date > run.ends_on || run.closed_dates.includes(date)) return []
  return run.weekly[WEEKDAYS[weekdayOf(date)]] ?? []
}

/** every entry time on a date: from opening until the last entry before closing. None starts when the doors close, even when guests may come until the last minute */
export function slotTimesOn(run: Pick<RunRow, 'starts_on' | 'ends_on' | 'weekly' | 'closed_dates' | 'slot_minutes' | 'last_entry_minutes'>, date: string): string[] {
  const out: string[] = []
  for (const [open, close] of hoursOn(run, date)) {
    const last = minutesOf(close) - run.last_entry_minutes
    for (let m = minutesOf(open); m <= last && m < minutesOf(close); m += run.slot_minutes) out.push(timeOf(m))
  }
  return out
}

/** the last moment someone can still walk in on a date, as a clock time; null when closed */
export function lastEntryOn(run: Pick<RunRow, 'starts_on' | 'ends_on' | 'weekly' | 'closed_dates' | 'last_entry_minutes'>, date: string): string | null {
  const hours = hoursOn(run, date)
  if (!hours.length) return null
  return timeOf(Math.max(...hours.map(([, close]) => minutesOf(close))) - run.last_entry_minutes)
}

/** until when a day ticket for a date is sold on that date, as a clock time: to guests and at a kiosk until the last entry, at the box office until the doors close. null when closed */
export const dayTicketsUntil = (run: Parameters<typeof lastEntryOn>[0], date: string, staff: boolean): string | null =>
  lastEntryOn(staff ? { ...run, last_entry_minutes: 0 } : run, date)

/** the run's last day with its doors open */
function lastOpenDay(run: RunRow): string {
  for (let d = run.ends_on, n = 0; d >= run.starts_on && n < 366; d = addDays(d, -1), n++) if (hoursOn(run, d).length) return d
  return run.ends_on
}

/** whether open tickets are over, by the venue's own clock: on the last day with its doors open they stop when day tickets do, because after that nobody could use one */
export function openTicketsOver(run: RunRow, here: { date: string; time: string }, staff: boolean): boolean {
  const last = lastOpenDay(run), until = dayTicketsUntil(run, last, staff)
  return here.date > last || (here.date === last && until !== null && here.time > until)
}

export const stateOf = (left: number, capacity: number): Availability => (left <= 0 ? 'sold_out' : left <= Math.max(2, Math.floor(capacity * 0.15)) ? 'low' : 'available')

interface SlotRow { kind: 'slot' | 'day' | 'open'; date: string; time: string; capacity_override: number | null; sold: number; held: number; closed: boolean }

/** gives back the places of orders that were started and never paid for. Runs before anything reads how many are left. */
export async function releaseExpiredHolds(db: Db, runId: string, now: Date): Promise<void> {
  await db.run(sql`
    with gone as (
      update orders set status = 'expired', closed_at = ${now}, held_from = null
      where run_id = ${runId} and status = 'pending' and hold_expires_at < ${now}
      returning slot_id, places
    ), per as (
      select slot_id, sum(places)::int as places from gone where slot_id is not null group by slot_id
    )
    update slots s set held = greatest(0, s.held - per.places) from per where s.id = per.slot_id`)
}

/** how many people the hall takes */
export const hallOf = (run: Pick<RunRow, 'slot_capacity' | 'day_capacity' | 'open_capacity'>, kind: PlaceKind): number =>
  kind === 'slot' ? run.slot_capacity : kind === 'day' ? (run.day_capacity ?? 0) : (run.open_capacity ?? 0)
/** how many of them we may sell: all but the ones fever sells. Every place that sells asks here, or reads slots.capacity_override, which means the same for one time */
export const capacityOf = (run: Parameters<typeof hallOf>[0] & Partial<Pick<RunRow, 'kept_slot' | 'kept_day' | 'kept_open'>>, kind: PlaceKind): number =>
  Math.max(0, hallOf(run, kind) - (run[`kept_${kind}`] ?? 0))

/** the same inside a statement that takes places of a row of "slots": read in that moment, so a number that was changed a moment ago counts already */
export const roomFor = (kind: PlaceKind): Sql => sql`coalesce(capacity_override, (select greatest(0, ${kind === 'slot' ? sql`r.slot_capacity - r.kept_slot` : kind === 'day' ? sql`coalesce(r.day_capacity, 0) - r.kept_day` : sql`coalesce(r.open_capacity, 0) - r.kept_open`}) from runs r where r.id = slots.run_id))`

const leftOf = (run: RunRow, kind: SlotRow['kind'], row: SlotRow | undefined) => {
  const capacity = row?.capacity_override ?? capacityOf(run, kind)
  return { capacity, left: row?.closed ? 0 : Math.max(0, capacity - (row?.sold ?? 0) - (row?.held ?? 0)), closed: !!row?.closed }
}

/**
 * One day: the entry times and how many places each has left.
 * forStaff: ticket types that are only sold in person are counted too, and day tickets for today, and open tickets on the last day, are sold until the doors close.
 * running: the entry time that has started and not yet ended is still on sale (true at the venue: the box office and a kiosk).
 */
export async function dayView(db: Db, run: RunRow, date: string, now: Date, forStaff = false, running = forStaff): Promise<DayView> {
  await releaseExpiredHolds(db, run.id, now)
  const types = await ticketTypesOf(db, run.id)
  const rows = await db.query<SlotRow>(sql`select kind, date, time, capacity_override, sold, held, closed from slots
    where run_id = ${run.id} and ((kind in ('slot','day') and date = ${date}) or kind = 'open')`)
  const here = utcToZoned(now, run.timezone)
  const hours = hoursOn(run, date)
  const isPast = date < here.date
  const has = (a: Access) => types.some(t => t.access === a && (forStaff || t.online))

  const slots: SlotView[] = has('timed') ? slotTimesOn(run, date).map(time => {
    const { capacity, left, closed } = leftOf(run, 'slot', rows.find(r => r.kind === 'slot' && r.time === time))
    const gone = isPast || (date === here.date && minutesOf(time) + (running ? run.slot_minutes : 0) <= minutesOf(here.time))
    return { time, left, capacity, state: gone ? 'past' : closed ? 'closed' : stateOf(left, capacity) }
  }) : []

  let day: DayView['day'] = null
  if (has('day') && run.day_capacity) {
    const { capacity, left, closed } = leftOf(run, 'day', rows.find(r => r.kind === 'day'))
    const last = dayTicketsUntil(run, date, forStaff)
    const gone = isPast || !last || (date === here.date && here.time > last)
    day = { left, capacity, state: !hours.length ? 'closed' : gone ? 'past' : closed ? 'closed' : stateOf(left, capacity) }
  }
  let open: DayView['open'] = null
  if (has('open') && run.open_capacity) {
    const { capacity, left, closed } = leftOf(run, 'open', rows.find(r => r.kind === 'open'))
    open = { left, capacity, state: openTicketsOver(run, here, forStaff) ? 'past' : closed ? 'closed' : stateOf(left, capacity) }
  }
  const prices: Record<string, number> = {}
  for (const t of types) prices[t.id] = priceOn(t, t.access === 'open' ? null : date, run.peak_dates)
  return { date, hours, slots, day, open, prices }
}

/** a month at a glance for one way of visiting: which days are open, nearly full or full */
export async function calendarView(db: Db, run: RunRow, access: Access, month: string, now: Date): Promise<CalendarView> {
  await releaseExpiredHolds(db, run.id, now)
  const [y, m] = month.split('-').map(Number)
  const first = `${month}-01`
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const last = `${month}-${String(daysInMonth).padStart(2, '0')}`
  const kind = access === 'timed' ? 'slot' : access
  const rows = await db.query<SlotRow>(sql`select kind, date, time, capacity_override, sold, held, closed from slots
    where run_id = ${run.id} and kind = ${kind} and (kind = 'open' or (date >= ${first} and date <= ${last}))`)
  const byKey = new Map(rows.map(r => [`${r.date}|${r.time}`, r]))
  const here = utcToZoned(now, run.timezone)
  const openPool = access === 'open' ? leftOf(run, 'open', rows[0]) : null

  const days: CalendarDay[] = []
  for (let d = 1; d <= daysInMonth; d++) {
    const date = addDays(first, d - 1)
    const wd = weekdayOf(date)
    const base = { date, weekend: wd === 0 || wd === 6, peak: run.peak_dates.includes(date) }
    if (!hoursOn(run, date).length) { days.push({ ...base, state: 'closed', left: null }); continue }
    if (date < here.date) { days.push({ ...base, state: 'past', left: null }); continue }
    let left = 0, capacity = 0, times = 0
    if (access === 'timed') {
      for (const time of slotTimesOn(run, date)) {
        if (date === here.date && minutesOf(time) <= minutesOf(here.time)) continue
        const s = leftOf(run, 'slot', byKey.get(`${date}|${time}`))
        left += s.left; capacity += s.capacity; times++
      }
      if (!times) { days.push({ ...base, state: 'past', left: null }); continue }
    } else {
      // nobody gets in today any more once the last entry has gone, whichever ticket it is
      const lastEntry = lastEntryOn(run, date)
      if (date === here.date && lastEntry && here.time > lastEntry) { days.push({ ...base, state: 'past', left: null }); continue }
      const s = openPool ?? leftOf(run, 'day', byKey.get(`${date}|`)); left = s.left; capacity = s.capacity
    }
    days.push({ ...base, state: stateOf(left, capacity), left })
  }
  const firstAvailable = days.find(d => d.state === 'available' || d.state === 'low')?.date ?? null
  return { month, access, days, first_available: firstAvailable, last_date: run.ends_on }
}
