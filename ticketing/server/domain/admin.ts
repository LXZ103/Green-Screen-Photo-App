import type { Access, L, Pricing } from '../../shared/api'
import type {
  ActivityRow, AdminOrder, AdminOrderList, AdminOrderRow, AdminRun, AdminRunRow, CapacityChange, CapacityDay, CapacityPool, OrderChannel, OrderStatus,
  RefundInput, RefundPreview, RunImpact, RunInput, TodayDay, TodayRun, TodayView,
} from '../../shared/api-admin'
import { codeFromScan } from '../../shared/codes'
import { moment } from '../../shared/format'
import { sql, type Db, type Sql } from '../db/index'
import { bad, conflict, HttpError, notFound } from '../lib/http'
import { newId } from '../lib/ids'
import { addDays, daysBetween, minutesOf, todayIn, utcToZoned, zonedToUtc } from '../lib/tz'
import { allRuns, capacityOf, dayTicketsUntil, hallOf, hoursOn, releaseExpiredHolds, runById, runState, slotTimesOn, type RunRow } from './catalog'
import { REFUSED } from './emails'
import { countedOrders, countedTickets, FREE, practiceOver, refundableOf, refundOnce, refundOrder, worthNothing, type Acting, type OrderRow } from './orders'
import { feverSold, followHall, OWN_HALL, setPlaces } from './places'

// The back office's own rules and longer questions. Everything here is asked for one company (orgId) and never reaches into another's rows.
// Orders are only ever changed through the functions in orders.ts; this file reads them, and sets up what is sold.

// ---- small helpers ----

/** refuses with the message beside the field it is about: the same shape a wrong request body gets */
export const wrong = (fields: Record<string, string>): HttpError => bad('invalid', Object.values(fields)[0] ?? 'some of that is missing or wrong', fields)

const iso = (d: Date | string | null | undefined): string | null => (d ? new Date(d).toISOString() : null)
/** text for "like": what the person typed is matched as written, never as a pattern */
export const escLike = (s: string): string => s.replace(/[\\%_]/g, m => '\\' + m)

/** a date that exists: 2027-02-30 does not */
export function realDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const [y, m, d] = s.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d))
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d
}

const ZONES: Map<string, string> | null = (() => { try { return new Map(Intl.supportedValuesOf('timeZone').map(z => [z.toLowerCase(), z] as [string, string])) } catch { return null } })()
/** the time zone as it should be stored, or null when it is not a real IANA zone such as America/Chicago */
export function timeZoneOf(input: string): string | null {
  const tz = input.trim()
  if (!/^(utc|[a-z_]+(\/[a-z0-9_+-]+){1,2})$/i.test(tz)) return null
  try { new Intl.DateTimeFormat('en', { timeZone: tz }) } catch { return null }
  return tz.toLowerCase() === 'utc' ? 'UTC' : ZONES?.get(tz.toLowerCase()) ?? tz
}

const CURRENCIES: Set<string> | null = (() => { try { return new Set(Intl.supportedValuesOf('currency')) } catch { return null } })()
/** a three-letter currency code that money can be written in */
export function isCurrency(code: string): boolean {
  if (!/^[A-Z]{3}$/.test(code)) return false
  try { new Intl.NumberFormat('en', { style: 'currency', currency: code }) } catch { return false }
  return CURRENCIES ? CURRENCIES.has(code) : true
}

export function isCountry(code: string): boolean {
  if (!/^[A-Z]{2}$/.test(code)) return false
  try { const name = new Intl.DisplayNames('en', { type: 'region' }).of(code); return !!name && name !== code && name !== 'Unknown Region' } catch { return false }
}

const stable = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as object).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? 'null'
/** what differs between two versions of a row, for the activity log: short values are kept, long ones are only named */
export function changes(before: Record<string, unknown>, after: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(after)) {
    const a = stable(before[k] ?? null), b = stable(after[k] ?? null)
    if (a !== b) out[k] = a.length + b.length <= 160 ? { from: before[k] ?? null, to: after[k] ?? null } : 'changed'
  }
  return out
}

// ---- today ----

interface SlotRow { run_id: string; kind: 'slot' | 'day' | 'open'; date: string; time: string; capacity_override: number | null; hall: number | null; kept: number | null; sold: number; held: number; closed: boolean }
const SLOT = sql`s.run_id, s.kind, s.date, s.time, s.capacity_override, ${OWN_HALL} as hall, s.kept, s.sold, s.held, s.closed`

/** how full one date is: people booked with us against the places we sell on it, without the ones fever sells. A closed time can take nobody new, so it counts as full at what it holds. */
function dayLoad(run: RunRow, date: string, rows: SlotRow[], sells: Set<Access>): TodayDay {
  const hours = hoursOn(run, date)
  const times = hours.length && sells.has('timed') ? slotTimesOn(run, date) : []
  let booked = 0, capacity = 0
  for (const time of times) {
    const row = rows.find(r => r.kind === 'slot' && r.time === time)
    capacity += row?.closed ? row.sold : Math.max(row?.sold ?? 0, row?.capacity_override ?? capacityOf(run, 'slot'))
  }
  for (const row of rows.filter(r => r.kind === 'slot')) {
    booked += row.sold
    if (!times.includes(row.time)) capacity += row.sold   // booked at a time the opening hours no longer have
  }
  const day = rows.find(r => r.kind === 'day')
  if (hours.length && sells.has('day') && run.day_capacity) capacity += day?.closed ? day.sold : Math.max(day?.sold ?? 0, day?.capacity_override ?? capacityOf(run, 'day'))
  else if (day) capacity += day.sold
  booked += day?.sold ?? 0
  return { date, open: hours.length > 0, booked, capacity }
}

/** how many places the box office can still sell for today, by the same clock as the box office: the entry time that is running counts, one that is over or closed does not */
function leftToday(run: RunRow, rows: SlotRow[], sells: Set<Access>, now: Date): number {
  const here = utcToZoned(now, run.timezone), until = dayTicketsUntil(run, here.date, true)
  const left = (kind: 'slot' | 'day', row: SlotRow | undefined) => (row?.closed ? 0 : Math.max(0, (row?.capacity_override ?? capacityOf(run, kind)) - (row?.sold ?? 0)))
  const times = sells.has('timed') ? slotTimesOn(run, here.date).filter(t => minutesOf(t) + run.slot_minutes > minutesOf(here.time)) : []
  const day = sells.has('day') && until && here.time <= until ? left('day', rows.find(r => r.kind === 'day')) : 0
  return times.reduce((n, time) => n + left('slot', rows.find(r => r.kind === 'slot' && r.time === time)), day)
}

export async function todayView(db: Db, orgId: string, now: Date, practice: boolean): Promise<TodayView> {
  const all = await allRuns(db, orgId)
  const onSale = all.filter(r => r.status === 'on_sale')
  const runs: TodayRun[] = []
  if (onSale.length) {
    const ids = onSale.map(r => r.id)
    const today = new Map(onSale.map(r => [r.id, todayIn(r.timezone, now)]))
    const dates = [...today.values()].sort()
    const slots = await db.query<SlotRow>(sql`select ${SLOT} from slots s
      where run_id in ${sql.in(ids)} and kind in ('slot', 'day') and date >= ${dates[0]} and date <= ${addDays(dates[dates.length - 1], 7)}`)
    const types = await db.query<{ run_id: string; access: Access }>(sql`select distinct run_id, access from ticket_types where org_id = ${orgId} and run_id in ${sql.in(ids)} and active`)
    // people let in and money taken are counted over each venue's own day, so venues are asked about one time zone at a time
    const admitted = new Map<string, { n: number; open: number }>(), taken = new Map<string, number>()
    for (const tz of new Set(onSale.map(r => r.timezone))) {
      const zoneIds = onSale.filter(r => r.timezone === tz).map(r => r.id)
      const day = todayIn(tz, now)
      const from = zonedToUtc(day, '00:00', tz), to = zonedToUtc(addDays(day, 1), '00:00', tz)
      const inside = await db.query<{ run_id: string; n: number; open: number }>(sql`select t.run_id, coalesce(sum(t.admits), 0)::int as n, coalesce(sum(t.admits) filter (where t.visit_date is null), 0)::int as open from tickets t
        where t.org_id = ${orgId} and t.run_id in ${sql.in(zoneIds)} and t.status = 'used' and t.used_at >= ${from} and t.used_at < ${to} ${countedTickets(practice)} group by t.run_id`)
      for (const row of inside) admitted.set(row.run_id, row)
      const money = await db.query<{ run_id: string; n: number }>(sql`select o.run_id, coalesce(sum(case when p.kind = 'charge' then p.amount else -p.amount end), 0)::float8 as n
        from payments p join orders o on o.id = p.order_id
        where p.org_id = ${orgId} and o.run_id in ${sql.in(zoneIds)} and p.status = 'succeeded' and p.provider not in ('comp', 'voucher') and p.created_at >= ${from} and p.created_at < ${to} ${countedOrders(practice)}
        group by o.run_id`)
      for (const row of money) taken.set(row.run_id, row.n)
    }
    for (const run of onSale) {
      const day = today.get(run.id)!
      const sells = new Set(types.filter(t => t.run_id === run.id).map(t => t.access))
      const mine = slots.filter(s => s.run_id === run.id)
      const load = (date: string) => dayLoad(run, date, mine.filter(s => s.date === date), sells)
      const now0 = load(day), inside = admitted.get(run.id)
      runs.push({
        id: run.id, slug: run.slug, name: run.name, short: run.short, tint: run.tint, venue: run.venue_name, city: run.city, country: run.country, currency: run.currency, timezone: run.timezone,
        today: day, state: runState(run, now), starts_on: run.starts_on, ends_on: run.ends_on, is_example: run.is_example, hours: hoursOn(run, day),
        booked: now0.booked, capacity: now0.capacity, left: leftToday(run, mine.filter(s => s.date === day), sells, now), admitted: inside?.n ?? 0, admitted_open: inside?.open ?? 0, taken: taken.get(run.id) ?? 0,
        days: Array.from({ length: 7 }, (_x, i) => load(addDays(day, i + 1))),
      })
    }
  }
  const [groups, failed] = await Promise.all([
    db.one<{ n: number }>(sql`select count(*)::int as n from group_bookings where org_id = ${orgId} and status = 'requested'`),
    db.one<{ n: number }>(sql`select count(*)::int as n from emails m where m.org_id = ${orgId} and ${REFUSED}`),
  ])
  const ending = all.filter(r => r.status === 'on_sale' || r.status === 'paused')
    .map(r => ({ id: r.id, name: r.name, venue: r.venue_name, city: r.city, ends_on: r.ends_on, days_left: daysBetween(todayIn(r.timezone, now), r.ends_on) }))
    .filter(r => r.days_left >= 0 && r.days_left <= 14).sort((a, b) => a.days_left - b.days_left)
  return { runs, attention: { group_requests: groups?.n ?? 0, failed_emails: failed?.n ?? 0, ending }, runs_total: all.length }
}

// ---- orders ----

export interface OrderFilters {
  q?: string; run?: string; status?: OrderStatus; channel?: OrderChannel
  visit_from?: string; visit_to?: string; bought_from?: string; bought_to?: string
  page: number
}
export const ORDERS_PER_PAGE = 50

/** an order nobody paid for in time is "expired" from that moment, even before anything has tidied it away */
const statusNow = (now: Date): Sql => sql`(case when o.status = 'pending' and o.hold_expires_at < ${now} then 'expired' else o.status end)`

export async function listOrders(db: Db, orgId: string, f: OrderFilters, now: Date, practice: boolean): Promise<AdminOrderList> {
  const where: Sql[] = [sql`o.org_id = ${orgId}`]
  const q = f.q?.trim()
  if (q) {
    const code = codeFromScan(q)   // a ticket code as typed or scanned, or the last part of a ticket link
    const text = `%${escLike(q.toLowerCase())}%`
    where.push(sql`(replace(o.number, '-', '') like ${escLike(code.replace(/-/g, '')) + '%'}
      or lower(coalesce(o.buyer_email, '')) like ${text} or lower(coalesce(o.buyer_name, '')) like ${text}
      or o.id in (select t.order_id from tickets t where t.org_id = ${orgId} and t.code = ${code}))`)
  }
  if (f.run) where.push(sql`o.run_id = ${f.run}`)
  if (f.status) where.push(sql`${statusNow(now)} = ${f.status}`)
  if (f.channel) where.push(sql`o.channel = ${f.channel}`)
  if (f.visit_from) where.push(sql`o.visit_date >= ${f.visit_from}`)
  if (f.visit_to) where.push(sql`o.visit_date <= ${f.visit_to}`)
  if (f.bought_from || f.bought_to) {
    // "bought on" is a day at the venue, so each time zone gets its own start and end of day
    const zones = await db.query<{ timezone: string }>(sql`select distinct timezone from venues where org_id = ${orgId}`)
    const parts = zones.map(({ timezone }) => {
      const part: Sql[] = [sql`v.timezone = ${timezone}`]
      if (f.bought_from) part.push(sql`o.created_at >= ${zonedToUtc(f.bought_from, '00:00', timezone)}`)
      if (f.bought_to) part.push(sql`o.created_at < ${zonedToUtc(addDays(f.bought_to, 1), '00:00', timezone)}`)
      return sql`(${sql.join(part, sql` and `)})`
    })
    where.push(parts.length ? sql`(${sql.join(parts, sql` or `)})` : sql`false`)
  }
  const from = sql`from orders o join runs r on r.id = o.run_id join exhibitions e on e.id = r.exhibition_id join venues v on v.id = r.venue_id where ${sql.join(where, sql` and `)}`
  const total = (await db.one<{ n: number }>(sql`select count(*)::int as n ${from}`))?.n ?? 0
  const rows = await db.query<Omit<AdminOrderRow, 'created_at'> & { created_at: Date }>(sql`
    select o.id, o.number, o.kind, ${statusNow(now)} as status, o.channel, o.buyer_name, o.buyer_email, o.run_id, e.name as run_name, e.short as run_short, v.city, v.country, v.timezone,
           o.currency, o.total, o.refunded, o.access, o.visit_date, o.visit_time, o.created_at, ${practiceOver(practice)} as practice_over, ${FREE} as free,
           case when o.status in ('paid', 'refunded') then (select coalesce(sum(t.admits), 0)::int from tickets t where t.order_id = o.id and t.status <> 'void') else o.places end as places
    ${from} order by o.created_at desc, o.id desc limit ${ORDERS_PER_PAGE} offset ${f.page * ORDERS_PER_PAGE}`)
  return { rows: rows.map(r => ({ ...r, created_at: iso(r.created_at)! })), page: f.page, per_page: ORDERS_PER_PAGE, total, has_more: (f.page + 1) * ORDERS_PER_PAGE < total }
}

export const activityRow = (a: { id: string; at: Date; actor: string; staff_id: string | null; action: string; entity: string | null; entity_id: string | null; detail: unknown; currency?: string | null; run?: string | null }): ActivityRow =>
  ({ id: a.id, at: iso(a.at)!, actor: a.actor, staff_id: a.staff_id, action: a.action, entity: a.entity, entity_id: a.entity_id, detail: a.detail ?? null, currency: a.currency ?? null, run: a.run ?? null })

type OrderJoined = OrderRow & { run_slug: string; run_name: string; run_short: string; venue_name: string; city: string; country: string; timezone: string; staff_name: string | null; device_name: string | null; device_kind: string | null }

/** everything there is to know about one order */
export async function orderDetail(db: Db, orgId: string, id: string, now: Date, practice: boolean): Promise<AdminOrder> {
  const found = await db.one<{ run_id: string }>(sql`select run_id from orders where org_id = ${orgId} and id = ${id}`)
  if (!found) throw notFound('that order does not exist')
  await releaseExpiredHolds(db, found.run_id, now)
  const o = (await db.one<OrderJoined>(sql`
    select o.*, r.slug as run_slug, e.name as run_name, e.short as run_short, v.name as venue_name, v.city, v.country, v.timezone,
           s.name as staff_name, d.name as device_name, d.kind as device_kind
    from orders o join runs r on r.id = o.run_id join exhibitions e on e.id = r.exhibition_id join venues v on v.id = r.venue_id
      left join staff s on s.id = o.staff_id and s.org_id = o.org_id left join devices d on d.id = o.device_id and d.org_id = o.org_id
    where o.org_id = ${orgId} and o.id = ${id}`))!
  const [lines, payments, tickets, packages, voucher, emails, activity] = await Promise.all([
    db.query<{ id: string; kind: 'ticket' | 'addon' | 'voucher'; ref_id: string | null; code: string | null; name: L; qty: number; unit_price: number; total: number; admits: number; meta: { includes?: { name: L }[] } | null }>(
      sql`select id, kind, ref_id, code, name, qty, unit_price, total, admits, meta from order_items where order_id = ${o.id}`),
    db.query<{ id: string; kind: 'charge' | 'refund'; provider: string; amount: number; status: 'succeeded' | 'failed'; reference: string | null; detail: { reason?: string } | null; by: string | null; created_at: Date }>(sql`
      select p.id, p.kind, p.provider, p.amount, p.status, p.reference, p.detail, s.name as by, p.created_at
      from payments p left join staff s on s.id = p.staff_id and s.org_id = p.org_id where p.org_id = ${orgId} and p.order_id = ${o.id} order by p.created_at, p.id`),
    db.query<{ id: string; code: string; label: L; admits: number; access: Access; visit_date: string | null; visit_time: string | null; status: 'valid' | 'used' | 'void'; used_at: Date | null; used_by: string | null }>(sql`
      select t.id, t.code, t.label, t.admits, t.access, t.visit_date, t.visit_time, t.status, t.used_at, s.name as used_by
      from tickets t left join staff s on s.id = t.used_by and s.org_id = t.org_id where t.org_id = ${orgId} and t.order_id = ${o.id} order by t.created_at, t.id`),
    db.query<{ id: string; label: L; prints: number; digital: boolean; qty: number; used: number; status: 'active' | 'void' }>(
      sql`select id, label, prints, digital, qty, used, status from entitlements where org_id = ${orgId} and order_id = ${o.id} order by created_at, id`),
    db.one<{ code: string; initial: number; balance: number; status: 'active' | 'void'; recipient_name: string | null; recipient_email: string | null }>(
      sql`select code, initial, balance, status, recipient_name, recipient_email from vouchers where org_id = ${orgId} and order_id = ${o.id}`),
    db.query<{ id: string; to_email: string; subject: string; kind: string; status: 'outbox' | 'sent' | 'failed'; error: string | null; created_at: Date; send_after: Date | null }>(
      sql`select id, to_email, subject, kind, status, error, created_at, send_after from emails where org_id = ${orgId} and order_id = ${o.id} order by created_at desc, id`),
    db.query<Parameters<typeof activityRow>[0]>(
      sql`select id, at, actor, staff_id, action, entity, entity_id, detail from audit_log where org_id = ${orgId} and entity = 'order' and entity_id = ${o.id} order by at desc, ctid desc limit 200`),
  ])
  const pricing = o.pricing as Pricing
  // order the lines the way the guest saw them when buying
  const place = (l: { kind: string; ref_id: string | null }) => { const i = pricing.lines.findIndex(p => p.kind === l.kind && p.id === l.ref_id); return i < 0 ? 999 : i }
  const live = tickets.filter(t => t.status === 'valid')
  const paid = o.status === 'paid'
  const people = paid || o.status === 'refunded' ? tickets.reduce((n, t) => n + (t.status === 'void' ? 0 : t.admits), 0) : o.places
  const refundable = paid ? await refundableOf(db, o, practice) : 0
  return {
    id: o.id, number: o.number, token: o.token, kind: o.kind, status: o.status, channel: o.channel, locale: o.locale, currency: o.currency,
    buyer: { name: o.buyer_name, email: o.buyer_email, phone: o.buyer_phone, marketing: o.marketing },
    run: { id: o.run_id, slug: o.run_slug, name: o.run_name, short: o.run_short, venue: o.venue_name, city: o.city, country: o.country, timezone: o.timezone, today: todayIn(o.timezone, now) },
    access: o.access, visit_date: o.visit_date, visit_time: o.visit_time, places: people, pricing,
    paid: o.paid, refunded: o.refunded, refundable, promo_code: o.promo_code,
    created_at: iso(o.created_at)!, paid_at: iso(o.paid_at), closed_at: iso(o.closed_at), hold_expires_at: o.status === 'pending' ? iso(o.hold_expires_at) : null,
    practice_over: worthNothing(o, practice) && ['paid', 'refunded'].includes(o.status), moved: o.moved, notes: o.notes, sold_by: o.staff_name ?? (o.device_name ? `${o.device_kind}: ${o.device_name}` : null), group_booking_id: o.group_booking_id,
    lines: lines.sort((a, b) => place(a) - place(b)).map(l => ({ id: l.id, kind: l.kind, code: l.code, name: l.name, qty: l.qty, unit_price: l.unit_price, total: l.total, admits: l.admits, includes: (l.meta?.includes ?? []).map(a => a.name) })),
    payments: payments.map(p => ({ id: p.id, kind: p.kind, provider: p.provider, amount: p.amount, status: p.status, reference: p.reference, reason: p.detail?.reason ?? null, by: p.by, at: iso(p.created_at)! })),
    tickets: tickets.map(t => ({ ...t, used_at: iso(t.used_at) })),
    packages, voucher: voucher ?? null,
    emails: emails.map(m => ({ ...m, created_at: iso(m.created_at)!, send_after: iso(m.send_after) })),
    activity: activity.map(a => activityRow({ ...a, currency: o.currency })),
    can: { resend: paid, move: paid && o.kind === 'tickets' && (o.access === 'timed' || o.access === 'day') && live.length > 0 && !worthNothing(o, practice), refund: paid && (refundable > 0 || live.length > 0) },
  }
}

class DryRun extends Error { constructor(readonly result: RefundPreview) { super('dry run') } }

/** carries a refund out inside a transaction and reports exactly what it did */
async function refundInside(tx: Db, orgId: string, orderId: string, input: RefundInput, o: Acting): Promise<RefundPreview> {
  const before = await tx.one<OrderRow>(sql`select * from orders where org_id = ${orgId} and id = ${orderId} for update`)
  if (!before) throw notFound('that order does not exist')
  const snapshot = async () => ({
    tickets: await tx.query<{ id: string; admits: number; status: string }>(sql`select id, admits, status from tickets where order_id = ${orderId}`),
    packages: (await tx.one<{ n: number }>(sql`select coalesce(sum(qty - used), 0)::int as n from entitlements where order_id = ${orderId} and status = 'active'`))?.n ?? 0,
    payments: (await tx.query<{ id: string }>(sql`select id from payments where order_id = ${orderId}`)).map(p => p.id),
  })
  const was = await snapshot()
  if (input.mode === 'tickets') {
    const mine = new Set(was.tickets.map(t => t.id))
    if (!input.ticket_ids.length) throw wrong({ ticket_ids: 'choose at least one ticket' })
    if (input.ticket_ids.some(id => !mine.has(id))) throw wrong({ ticket_ids: 'one of those tickets is not on this order' })
  }
  const after = await refundOrder(tx, orderId, input.mode === 'full' ? { reason: input.reason } : input.mode === 'tickets' ? { ticket_ids: input.ticket_ids, reason: input.reason } : { ticket_ids: [], amount: input.amount, reason: input.reason }, o)
  const is = await snapshot()
  const fresh = is.payments.filter(id => !was.payments.includes(id))
  const backTo = fresh.length ? await tx.query<{ provider: string; reference: string | null; amount: number }>(sql`select provider, reference, amount from payments where id in ${sql.in(fresh)} and kind = 'refund' order by created_at, id`) : []
  const gone = is.tickets.filter(t => t.status === 'void' && was.tickets.find(w => w.id === t.id)?.status !== 'void')
  return {
    amount: after.refunded - before.refunded, currency: after.currency, back_to: backTo,
    tickets_cancelled: gone.length, places_freed: after.slot_id ? gone.reduce((n, t) => n + t.admits, 0) : 0,
    packages_cancelled: was.packages - is.packages, closes_order: after.status === 'refunded', left_after: after.status === 'paid' ? await refundableOf(tx, after, o.practice) : 0,
  }
}

/** what a refund would do, without doing it: the refund is carried out for real and then undone, so the answer cannot differ from what will happen */
export async function previewRefund(db: Db, orgId: string, orderId: string, input: RefundInput, o: Acting): Promise<RefundPreview> {
  try {
    await db.tx(async tx => { throw new DryRun(await refundInside(tx, orgId, orderId, input, o)) })
  } catch (e) {
    if (e instanceof DryRun) return e.result
    throw e
  }
  throw new Error('a dry run always ends by undoing itself')
}

/**
 * Gives the money back. When the screen showed an amount first, the refund only goes through if that is still the amount.
 * With a key, the same refund sent twice gives the money back once and answers the first result again.
 */
export async function refund(db: Db, orgId: string, orderId: string, input: RefundInput, o: Acting & { key?: string }, expect?: number): Promise<RefundPreview> {
  return db.tx(async tx => {
    const order = await tx.one<Pick<OrderRow, 'id' | 'org_id' | 'number'>>(sql`select id, org_id, number from orders where org_id = ${orgId} and id = ${orderId}`)
    if (!order) throw notFound('that order does not exist')
    return refundOnce(tx, order, o.key, input, o, async () => {
      const done = await refundInside(tx, orgId, orderId, input, o)
      if (expect !== undefined && done.amount !== expect) throw conflict('changed', 'this order changed while you were looking at it: check the amount again')
      return done
    })
  })
}

/** adds a line to an order's notes, with who wrote it and when */
export async function addOrderNote(db: Db, orgId: string, orderId: string, note: string, who: string, now: Date): Promise<void> {
  const o = await db.one<{ timezone: string }>(sql`select v.timezone from orders o join runs r on r.id = o.run_id join venues v on v.id = r.venue_id where o.org_id = ${orgId} and o.id = ${orderId}`)
  if (!o) throw notFound('that order does not exist')
  const line = `${moment(now, o.timezone, 'en').toLowerCase()} · ${who}: ${note}`   // the stamp in the back office's own lowercase; the name and the note stay as written
  await db.run(sql`update orders set notes = case when notes is null or notes = '' then ${line} else notes || E'\n' || ${line} end where org_id = ${orgId} and id = ${orderId}`)
}

// ---- runs ----

const runColumns = (practice: boolean): Sql => sql`
  r.id, r.slug, r.status, r.announced, r.starts_on, r.ends_on, r.is_example,
  r.exhibition_id, e.name as exhibition, e.short, e.tint, e.active as exhibition_active,
  r.venue_id, v.name as venue, v.city, v.country, v.currency, v.timezone,
  (select count(*)::int from ticket_types t where t.run_id = r.id and t.active) as ticket_types,
  (select coalesce(sum(t.admits), 0)::int from tickets t where t.run_id = r.id and t.status <> 'void' ${countedTickets(practice)}) as people`
const RUN_FROM = sql`from runs r join exhibitions e on e.id = r.exhibition_id join venues v on v.id = r.venue_id`

type RunListRow = Omit<AdminRunRow, 'state'>
const withState = <T extends RunListRow>(r: T, now: Date): T & { state: AdminRunRow['state'] } => ({ ...r, state: runState(r, now) })

export async function listRuns(db: Db, orgId: string, now: Date, practice: boolean): Promise<AdminRunRow[]> {
  const rows = await db.query<RunListRow>(sql`select ${runColumns(practice)} ${RUN_FROM} where r.org_id = ${orgId} order by e.name, r.starts_on, r.id`)
  return rows.map(r => withState(r, now))
}

export async function getRun(db: Db, orgId: string, id: string, now: Date, practice: boolean): Promise<AdminRun> {
  const r = await db.one<RunListRow & RunInput>(sql`
    select ${runColumns(practice)}, r.weekly, r.closed_dates, r.peak_dates, r.slot_minutes, r.slot_capacity, r.last_entry_minutes, r.day_capacity, r.open_capacity,
           r.fee_per_ticket, r.fee_display, r.reschedule_cutoff_hours, r.early_minutes, r.late_minutes
    ${RUN_FROM} where r.org_id = ${orgId} and r.id = ${id}`)
  if (!r) throw notFound('that run does not exist')
  const today = todayIn(r.timezone, now)
  const [orders, ahead] = await Promise.all([
    db.one<{ n: number }>(sql`select count(*)::int as n from orders where org_id = ${orgId} and run_id = ${id} and status = 'paid'`),
    db.one<{ people: number; last: string | null }>(sql`select coalesce(sum(t.admits), 0)::int as people, max(t.visit_date) as last from tickets t
      where t.org_id = ${orgId} and t.run_id = ${id} and t.status = 'valid' and t.visit_date >= ${today} ${countedTickets(practice)}`),
  ])
  return { ...withState(r, now), today, orders: orders?.n ?? 0, upcoming_people: ahead?.people ?? 0, last_booked_date: ahead?.last ?? null }
}

type Schedule = Pick<RunInput, 'starts_on' | 'ends_on' | 'weekly' | 'closed_dates' | 'slot_minutes' | 'last_entry_minutes'>

/**
 * What new dates, hours or entry times would leave behind: people already booked on a day that would be closed,
 * or at an entry time that would no longer exist. A change never cancels anything; this is only so the form can say so with numbers.
 */
export async function runImpact(db: Db, orgId: string, runId: string, timezone: string, next: Schedule, now: Date, practice: boolean): Promise<RunImpact> {
  const booked = await db.query<{ visit_date: string; visit_time: string | null; people: number; orders: number }>(sql`
    select t.visit_date, t.visit_time, coalesce(sum(t.admits), 0)::int as people, count(distinct t.order_id)::int as orders
    from tickets t where t.org_id = ${orgId} and t.run_id = ${runId} and t.status = 'valid' and t.visit_date is not null and t.visit_date >= ${todayIn(timezone, now)} ${countedTickets(practice)}
    group by t.visit_date, t.visit_time order by t.visit_date, t.visit_time`)
  const out: RunImpact = { closed_day_people: 0, no_time_people: 0, orders: 0, dates: [] }
  const dates = new Set<string>()
  for (const b of booked) {
    const open = hoursOn(next, b.visit_date).length > 0
    if (open && (!b.visit_time || slotTimesOn(next, b.visit_date).includes(b.visit_time))) continue
    if (open) out.no_time_people += b.people
    else out.closed_day_people += b.people
    out.orders += b.orders
    dates.add(b.visit_date)
  }
  out.dates = [...dates].slice(0, 6)
  return out
}

/** makes a run or changes one. Answers the run's id and what it was before, for the activity log. */
export async function saveRun(db: Db, orgId: string, id: string | null, i: RunInput): Promise<{ id: string; before: (RunInput & { id: string }) | null }> {
  return db.tx(async tx => {
    const before = id ? await tx.one<RunInput & { id: string }>(sql`
      select id, exhibition_id, venue_id, slug, status, starts_on, ends_on, weekly, closed_dates, peak_dates, slot_minutes, slot_capacity, last_entry_minutes, day_capacity, open_capacity,
             fee_per_ticket, fee_display, reschedule_cutoff_hours, early_minutes, late_minutes
      from runs where org_id = ${orgId} and id = ${id} for no key update`) : null   // a sale that has its place already never waits for this, as in lockRun
    if (id && !before) throw notFound('that run does not exist')
    // asked apart from what the run was before: the places fever sells are no part of this form, and must not look like something it changed
    const fever = before ? (await tx.one<Pick<RunRow, 'kept_slot' | 'kept_day' | 'kept_open'>>(sql`select kept_slot, kept_day, kept_open from runs where id = ${before.id}`))! : null
    if (fever) {
      const no = (n: number, one: string, more: string) => `fever sells ${n} ${n === 1 ? one : more}. the hall cannot take fewer than that: lower the number at fever first, and then under "guests and fever"`
      if (i.slot_capacity < fever.kept_slot) throw wrong({ slot_capacity: no(fever.kept_slot, 'place at each entry time', 'places at each entry time') })
      if ((i.day_capacity ?? 0) < fever.kept_day) throw wrong({ day_capacity: no(fever.kept_day, 'day ticket for each day', 'day tickets for each day') })
      if ((i.open_capacity ?? 0) < fever.kept_open) throw wrong({ open_capacity: no(fever.kept_open, 'open ticket', 'open tickets') })
    }
    const [exhibition, venue, taken, show] = await Promise.all([
      tx.one<{ active: boolean }>(sql`select active from exhibitions where org_id = ${orgId} and id = ${i.exhibition_id}`),
      tx.one<{ id: string }>(sql`select id from venues where org_id = ${orgId} and id = ${i.venue_id}`),
      tx.one<{ id: string }>(sql`select id from runs where org_id = ${orgId} and slug = ${i.slug} and id <> ${id ?? ''}`),
      // a show and its cities all stand under /e/, and there a city wins (showAt): nobody could reach the page of a show that shares its address with one
      before?.slug === i.slug ? null : tx.one(sql`select 1 as x from exhibitions where org_id = ${orgId} and slug = ${i.slug}`),
    ])
    if (!exhibition) throw wrong({ exhibition_id: 'choose an exhibition' })
    if (!venue) throw wrong({ venue_id: 'choose a venue' })
    if (taken) throw wrong({ slug: 'another run already uses that address: choose a different one' })
    if (show) throw wrong({ slug: 'that is the address of an exhibition\'s own page, where guests choose the city: add the city, like titanic-chicago' })
    if (before && (before.exhibition_id !== i.exhibition_id || before.venue_id !== i.venue_id)) {
      const sold = await tx.one(sql`select 1 as x from orders where org_id = ${orgId} and run_id = ${before.id} limit 1`)
      if (sold) throw wrong({ [before.venue_id !== i.venue_id ? 'venue_id' : 'exhibition_id']: 'this run already has orders, so its exhibition and venue can no longer change. make a new run instead' })
    }
    if (i.status === 'on_sale' && before?.status !== 'on_sale') {
      if (!exhibition.active) throw wrong({ status: 'this exhibition is switched off: switch it on before putting a run on sale' })
      const sellable = before ? await tx.one(sql`select 1 as x from ticket_types where org_id = ${orgId} and run_id = ${before.id} and active and online limit 1`) : null
      if (!sellable) throw wrong({ status: 'there is nothing to buy yet: save the run as a draft, add a ticket type that is sold online, then put it on sale' })
    }
    if (before) {
      await tx.run(sql`update runs set exhibition_id = ${i.exhibition_id}, venue_id = ${i.venue_id}, slug = ${i.slug}, status = ${i.status}, starts_on = ${i.starts_on}, ends_on = ${i.ends_on},
          weekly = ${sql.json(i.weekly)}, closed_dates = ${sql.json(i.closed_dates)}, peak_dates = ${sql.json(i.peak_dates)}, slot_minutes = ${i.slot_minutes}, slot_capacity = ${i.slot_capacity},
          last_entry_minutes = ${i.last_entry_minutes}, day_capacity = ${i.day_capacity}, open_capacity = ${i.open_capacity}, fee_per_ticket = ${i.fee_per_ticket}, fee_display = ${i.fee_display},
          reschedule_cutoff_hours = ${i.reschedule_cutoff_hours}, early_minutes = ${i.early_minutes}, late_minutes = ${i.late_minutes},
          announced = announced and ${before.status !== 'on_sale'}
        where org_id = ${orgId} and id = ${before.id}`)   // announced: a sale that is stopped is not coming soon, whatever was said before it began
      await followHall(tx, before, 'slot', i.slot_capacity)
      await followHall(tx, before, 'day', i.day_capacity ?? 0)
      return { id: before.id, before }
    }
    const fresh = newId('run')
    await tx.run(sql`insert into runs (id, org_id, exhibition_id, venue_id, slug, status, starts_on, ends_on, weekly, closed_dates, peak_dates, slot_minutes, slot_capacity, last_entry_minutes,
        day_capacity, open_capacity, fee_per_ticket, fee_display, reschedule_cutoff_hours, early_minutes, late_minutes, is_example)
      values (${fresh}, ${orgId}, ${i.exhibition_id}, ${i.venue_id}, ${i.slug}, ${i.status}, ${i.starts_on}, ${i.ends_on}, ${sql.json(i.weekly)}, ${sql.json(i.closed_dates)}, ${sql.json(i.peak_dates)},
        ${i.slot_minutes}, ${i.slot_capacity}, ${i.last_entry_minutes}, ${i.day_capacity}, ${i.open_capacity}, ${i.fee_per_ticket}, ${i.fee_display}, ${i.reschedule_cutoff_hours}, ${i.early_minutes}, ${i.late_minutes}, false)`)
    return { id: fresh, before: null }
  })
}

// ---- capacity and closures ----
// The only write this file makes to the places table is "closed". How many people come in at a time, and how many of them fever sells, goes through places.ts.
// How many places are sold or held is never written here: that belongs to takePlaces in orders.ts.

/** fever: how many people it has sold tickets to for this time; undefined when it does not sell here at all */
const pool = (run: RunRow, kind: SlotRow['kind'], row: SlotRow | undefined, fever: number | undefined): CapacityPool => {
  const all = run[`kept_${kind}`], kept = row?.kept ?? all
  return {
    booked: row?.sold ?? 0, held: row?.held ?? 0, capacity: row?.capacity_override ?? capacityOf(run, kind), override: row?.capacity_override ?? null, closed: !!row?.closed,
    hall: row?.hall ?? hallOf(run, kind),
    fever: kept || all || fever !== undefined ? { kept, sold: fever ?? 0, own: row?.kept != null } : null,
  }
}

/** one date with both sellers. practice: whether fever's invented sales count too, which they never do unless practice mode is on */
export async function capacityDay(db: Db, run: RunRow, date: string, now: Date, practice = false): Promise<CapacityDay> {
  await releaseExpiredHolds(db, run.id, now)
  const [rows, sold, sells] = await Promise.all([
    db.query<SlotRow>(sql`select ${SLOT} from slots s where run_id = ${run.id} and ((kind in ('slot', 'day') and date = ${date}) or kind = 'open')`),
    feverSold(db, [run], { from: date, to: date }, practice),
    db.one(sql`select 1 as yes from fever_shows where org_id = ${run.org_id} and run_id = ${run.id} and not ignored ${practice ? sql`` : sql`and not is_example`} limit 1`),
  ])
  const here = utcToZoned(now, run.timezone)
  const slotRows = rows.filter(r => r.kind === 'slot')
  // entry times the opening hours give, plus any time that still holds bookings from before the hours changed, ours or fever's
  const times = [...new Set([...slotTimesOn(run, date), ...slotRows.filter(r => r.sold > 0 || r.held > 0).map(r => r.time), ...sold.filter(s => s.kind === 'slot').map(s => s.time)])].sort()
  const people = (kind: SlotRow['kind'], time = '') => sold.find(s => s.kind === kind && s.time === time)?.people ?? (sells ? 0 : undefined)
  // a run that sells no day tickets, or no open ones, still shows them when fever has sold some
  const other = (kind: 'day' | 'open', own: number | null) => (own != null || people(kind) ? pool(run, kind, rows.find(r => r.kind === kind), people(kind)) : null)
  return {
    date, today: here.date, starts_on: run.starts_on, ends_on: run.ends_on, hours: hoursOn(run, date), closed_date: run.closed_dates.includes(date), slot_capacity: run.slot_capacity,
    slots: times.map(time => ({ time, ...pool(run, 'slot', slotRows.find(r => r.time === time), people('slot', time)), past: date < here.date || (date === here.date && minutesOf(time) + run.slot_minutes <= minutesOf(here.time)) })),
    day: other('day', run.day_capacity), open: other('open', run.open_capacity),
  }
}

/**
 * Closes or reopens one entry time (or the day tickets of one date), or changes how many people come in. Bookings are never touched, nor how many places fever sells of them.
 * hall: how many people came in before
 */
export async function setCapacity(db: Db, run: RunRow, change: CapacityChange): Promise<{ booked: number; hall: number }> {
  const { date, kind } = change
  const time = kind === 'slot' ? change.time ?? '' : ''
  const row = await checkTime(db, run, { kind, date, time })
  if (change.closed === undefined && change.capacity === undefined) throw bad('nothing', 'say what to change')
  if (change.capacity !== undefined) await setPlaces(db, run, { kind, date, time }, change.capacity, row?.kept ?? null)
  if (change.closed !== undefined) await db.run(sql`insert into slots (id, run_id, kind, date, time, closed) values (${newId('slt')}, ${run.id}, ${kind}, ${date}, ${time}, ${change.closed})
    on conflict (run_id, kind, date, time) do update set closed = excluded.closed`)
  return { booked: row?.sold ?? 0, hall: row?.hall ?? hallOf(run, kind) }
}
/** refuses a time that the run does not have; answers what is kept about it */
export async function checkTime(db: Db, run: RunRow, at: { kind: SlotRow['kind']; date: string; time: string }): Promise<{ sold: number; hall: number | null; kept: number | null } | undefined> {
  if (at.kind !== 'open' && (at.date < run.starts_on || at.date > run.ends_on)) throw wrong({ date: 'that date is outside this run' })
  const row = await db.one<{ sold: number; hall: number | null; kept: number | null }>(sql`
    select s.sold, ${OWN_HALL} as hall, s.kept from slots s where s.run_id = ${run.id} and s.kind = ${at.kind} and s.date = ${at.date} and s.time = ${at.time}`)
  if (at.kind === 'slot' && !row && !slotTimesOn(run, at.date).includes(at.time)) throw wrong({ time: 'there is no entry at that time on that date' })
  if (at.kind === 'day' && run.day_capacity == null) throw wrong({ kind: 'this run does not sell day tickets' })
  if (at.kind === 'open' && run.open_capacity == null) throw wrong({ kind: 'this run does not sell open tickets' })
  return row
}

/** closes or reopens every entry time of one date, and its day tickets. Answers how many people are booked that day. */
export async function setDayClosed(db: Db, run: RunRow, date: string, closed: boolean): Promise<{ booked: number; times: number }> {
  if (date < run.starts_on || date > run.ends_on) throw wrong({ date: 'that date is outside this run' })
  const rows = await db.query<{ kind: 'slot' | 'day'; time: string; sold: number }>(sql`select kind, time, sold from slots where run_id = ${run.id} and kind in ('slot', 'day') and date = ${date}`)
  const times = [...new Set([...slotTimesOn(run, date), ...rows.filter(r => r.kind === 'slot').map(r => r.time)])]
  const all: [string, string][] = times.map(t => ['slot', t])
  if (run.day_capacity != null && (hoursOn(run, date).length || rows.some(r => r.kind === 'day'))) all.push(['day', ''])
  if (!all.length) throw conflict('closed', 'the exhibition is not open that day, so there is nothing to close')
  await db.run(sql`insert into slots (id, run_id, kind, date, time, closed) values ${sql.rows(all.map(([kind, time]) => [newId('slt'), run.id, kind, date, time, closed]))}
    on conflict (run_id, kind, date, time) do update set closed = excluded.closed`)
  return { booked: rows.reduce((n, r) => n + r.sold, 0), times: times.length }
}

/** the run a capacity change is about, checked to be this company's */
export const runForCapacity = (db: Db, orgId: string, id: string): Promise<RunRow> => runById(db, orgId, id)
