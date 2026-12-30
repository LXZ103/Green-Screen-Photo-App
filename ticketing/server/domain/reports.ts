import type { L } from '../../shared/api'
import {
  CHANNELS, CHANNEL_LABELS, PROVIDERS, PROVIDER_LABELS,
  type AttendanceDay, type AttendanceLine, type AttendanceReport, type AttendanceTotals, type ChannelRow, type ChannelsReport, type ChannelTotals,
  type CurrencyGroup, type ItemRow, type ItemsReport, type ItemTotals, type OpsCurrency, type OrderChannel, type PartnerReportRow, type PartnersReport,
  type PaymentRow, type PaymentsReport, type PaymentTotals, type PromoRow, type PromosReport, type PromoTotals, type ReportRange,
  type SalesDay, type SalesReport, type SalesTotals, type VoucherCurrencyRow, type VouchersReport,
} from '../../shared/api-ops'
import { plainMoney } from '../../shared/money'
import { sql, type Db, type Sql } from '../db/index'
import { addDays, todayIn } from '../lib/tz'
import { slotTimesOn, type RunRow } from './catalog'
import { countedOrders, countedTickets } from './orders'

// The back office's reports. Every one answers for one run or for every run, and for a range of days.
// A day is the venue's own day: an order paid at 23:30 in Sydney belongs to that Sydney day, wherever the server is.
// Money in different currencies is never added together: every money report comes back as one group per currency.
// Sales are dated by when they were paid for, refunds by when the money went back.

/** what a report is asked for. practice: whether practice mode is on; once it is off, what was only ordered in it is in no report */
export interface Scope { orgId: string; run: RunRow | null; from: string; to: string; now: Date; practice: boolean }

const rangeOf = (s: Scope): ReportRange => ({ run: s.run?.id ?? null, from: s.from, to: s.to })

/** the venue's own day that a moment falls on. Needs the venue joined as v. */
const dayOf = (at: Sql): Sql => sql`to_char(${at} at time zone v.timezone, 'YYYY-MM-DD')`
/**
 * true for moments that fall on one of the days asked for, at their own venue.
 * The first two lines only narrow the search to the days around (no venue is more than 14 hours from UTC); the last one decides.
 */
const inDays = (at: Sql, s: Scope): Sql => sql`${at} >= ${addDays(s.from, -1) + 'T00:00:00Z'}::timestamptz and ${at} < ${addDays(s.to, 2) + 'T00:00:00Z'}::timestamptz
  and ${dayOf(at)} between ${s.from} and ${s.to}`
const runIs = (s: Scope, column: Sql): Sql => (s.run ? sql`and ${column} = ${s.run.id}` : sql``)
/** the orders, or the tickets, a report is about */
const ordersOf = (s: Scope): Sql => sql`${runIs(s, sql`o.run_id`)} ${countedOrders(s.practice)}`
const ticketsOf = (s: Scope): Sql => sql`${runIs(s, sql`t.run_id`)} ${countedTickets(s.practice)}`
/** an order's run, venue and exhibition: follows "orders o" */
const PLACE = sql`join runs r on r.id = o.run_id and r.org_id = o.org_id join venues v on v.id = r.venue_id join exhibitions e on e.id = r.exhibition_id`
/** payments with their order and its place */
const PAYMENTS = sql`payments p join orders o on o.id = p.order_id and o.org_id = p.org_id ${PLACE}`
/** how many tickets an order has: joined as tk */
const TICKETS_OF_ORDER = sql`left join lateral (select coalesce(sum(i.qty), 0)::int as n from order_items i where i.order_id = o.id and i.kind = 'ticket') tk on true`
/** an order given away free of charge. It keeps its prices, so that its papers can say what was given, but nobody paid them. */
const FREE = sql`exists (select 1 from payments f where f.order_id = o.id and f.org_id = o.org_id and f.provider = 'comp' and f.kind = 'charge' and f.status = 'succeeded')`
/** 0 for a free order and 1 for any other: its amounts count this many times, its tickets and people always do. Joined as paying */
const PAYING = sql`cross join lateral (select case when ${FREE} then 0 else 1 end as n) paying`

function daysOf(from: string, to: string): string[] {
  const out: string[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d)
  return out
}

/** the currencies this company's venues use, each with its country when that is the same everywhere it is used */
export async function currenciesOf(db: Db, orgId: string): Promise<OpsCurrency[]> {
  const rows = await db.query<{ currency: string; country: string; n: number }>(sql`
    select currency, min(country) as country, count(distinct country)::int as n from venues where org_id = ${orgId} group by currency order by count(*) desc, currency`)
  return rows.map(r => ({ currency: r.currency, country: r.n === 1 ? r.country : null }))
}

/** puts rows into one group per currency. With a run chosen there is always exactly one group, the run's own. */
async function grouped<Row, Total>(db: Db, s: Scope, found: string[], build: (currency: string) => { rows: Row[]; total: Total; weight: number }): Promise<CurrencyGroup<Row, Total>[]> {
  if (s.run) { const g = build(s.run.currency); return [{ currency: s.run.currency, country: s.run.country, rows: g.rows, total: g.total }] }
  const countries = new Map((await currenciesOf(db, s.orgId)).map(c => [c.currency, c.country]))
  return [...new Set(found)].map(currency => ({ currency, ...build(currency) }))
    // the busiest first; never by amount, which cannot be compared between currencies
    .sort((a, b) => b.weight - a.weight || a.currency.localeCompare(b.currency))
    .map(g => ({ currency: g.currency, country: countries.get(g.currency) ?? null, rows: g.rows, total: g.total }))
}

// ---- sales by day ----

const noSales = (): SalesTotals => ({ orders: 0, tickets: 0, gross: 0, discounts: 0, fees: 0, tax: 0, tax_added: 0, refunds: 0, net: 0 })
const SALES_KEYS = ['orders', 'tickets', 'gross', 'discounts', 'fees', 'tax', 'tax_added', 'refunds', 'net'] as const

/** tickets and add-ons, on the day they were paid for. Free ones count as orders and tickets, with no money. Gift voucher sales are not in here: see the gift voucher report. */
export async function salesReport(db: Db, s: Scope): Promise<SalesReport> {
  const [sold, back] = await Promise.all([
    db.query<{ currency: string; date: string; orders: number; tickets: number; gross: number; discounts: number; fees: number; tax: number; taken: number }>(sql`
      select o.currency, ${dayOf(sql`o.paid_at`)} as date, count(*)::int as orders, coalesce(sum(tk.n), 0)::int as tickets,
             sum(o.subtotal * paying.n)::float8 as gross, sum(o.discount * paying.n)::float8 as discounts, sum(o.fees * paying.n)::float8 as fees,
             sum(o.tax * paying.n)::float8 as tax, sum(o.total * paying.n)::float8 as taken
      from orders o ${PLACE} ${TICKETS_OF_ORDER} ${PAYING}
      where o.org_id = ${s.orgId} ${ordersOf(s)} and o.kind <> 'voucher' and o.paid_at is not null and ${inDays(sql`o.paid_at`, s)}
      group by 1, 2`),
    db.query<{ currency: string; date: string; refunds: number }>(sql`
      select o.currency, ${dayOf(sql`p.created_at`)} as date, sum(p.amount)::float8 as refunds
      from ${PAYMENTS}
      where p.org_id = ${s.orgId} ${ordersOf(s)} and o.kind <> 'voucher' and p.kind = 'refund' and p.provider <> 'comp' and p.status = 'succeeded' and ${inDays(sql`p.created_at`, s)}
      group by 1, 2`),
  ])
  const cells = new Map<string, SalesDay>()
  const cell = (currency: string, date: string): SalesDay => {
    const key = `${currency}|${date}`
    let c = cells.get(key)
    if (!c) { c = { date, ...noSales() }; cells.set(key, c) }
    return c
  }
  for (const r of sold) {
    // what was added on top of the prices: nothing when the tax is inside them
    Object.assign(cell(r.currency, r.date), { orders: r.orders, tickets: r.tickets, gross: r.gross, discounts: r.discounts, fees: r.fees, tax: r.tax, tax_added: r.taken - (r.gross - r.discounts + r.fees), net: r.taken })
  }
  for (const r of back) { const c = cell(r.currency, r.date); c.refunds = r.refunds; c.net -= r.refunds }
  const days = daysOf(s.from, s.to)
  const groups = await grouped<SalesDay, SalesTotals>(db, s, [...sold, ...back].map(r => r.currency), currency => {
    const rows = days.map(date => cell(currency, date))
    const total = noSales()
    for (const row of rows) for (const k of SALES_KEYS) total[k] += row[k]
    return { rows, total, weight: total.orders }
  })
  return { range: rangeOf(s), groups }
}

// ---- by ticket type and by add-on ----

export async function itemsReport(db: Db, s: Scope, kind: 'ticket' | 'addon'): Promise<ItemsReport> {
  const found = await db.query<ItemRow & { currency: string }>(sql`
    select o.currency, o.run_id, e.name as run, v.city, i.code, (array_agg(i.name order by o.paid_at desc))[1] as name,
           sum(i.qty)::int as qty, sum(i.qty * i.admits)::int as people, coalesce(sum(c.n), 0)::int as cancelled, sum(i.total * paying.n)::float8 as amount
    from order_items i join orders o on o.id = i.order_id ${PLACE} ${PAYING}
      left join lateral (select count(*)::int as n from tickets t where t.order_item_id = i.id and t.org_id = o.org_id and t.status = 'void') c on true
    where o.org_id = ${s.orgId} ${ordersOf(s)} and i.kind = ${kind} and o.paid_at is not null and ${inDays(sql`o.paid_at`, s)}
    group by o.currency, o.run_id, e.name, v.city, i.ref_id, i.code
    order by e.name, v.city, amount desc, i.code`)
  const groups = await grouped<ItemRow, ItemTotals>(db, s, found.map(r => r.currency), currency => {
    const rows = found.filter(r => r.currency === currency).map(({ currency: _c, ...row }) => row)
    const total: ItemTotals = { qty: 0, people: 0, cancelled: 0, amount: 0 }
    for (const r of rows) { total.qty += r.qty; total.people += r.people; total.cancelled += r.cancelled; total.amount += r.amount }
    return { rows, total, weight: total.qty }
  })
  return { range: rangeOf(s), kind, groups }
}

// ---- by channel ----

export async function channelsReport(db: Db, s: Scope): Promise<ChannelsReport> {
  const [sold, back] = await Promise.all([
    db.query<{ currency: string; channel: OrderChannel; orders: number; tickets: number; taken: number }>(sql`
      select o.currency, o.channel, count(*)::int as orders, coalesce(sum(tk.n), 0)::int as tickets, sum(o.total * paying.n)::float8 as taken
      from orders o ${PLACE} ${TICKETS_OF_ORDER} ${PAYING}
      where o.org_id = ${s.orgId} ${ordersOf(s)} and o.kind <> 'voucher' and o.paid_at is not null and ${inDays(sql`o.paid_at`, s)}
      group by 1, 2`),
    db.query<{ currency: string; channel: OrderChannel; refunds: number }>(sql`
      select o.currency, o.channel, sum(p.amount)::float8 as refunds
      from ${PAYMENTS}
      where p.org_id = ${s.orgId} ${ordersOf(s)} and o.kind <> 'voucher' and p.kind = 'refund' and p.provider <> 'comp' and p.status = 'succeeded' and ${inDays(sql`p.created_at`, s)}
      group by 1, 2`),
  ])
  const groups = await grouped<ChannelRow, ChannelTotals>(db, s, [...sold, ...back].map(r => r.currency), currency => {
    const rows = CHANNELS.map((channel): ChannelRow => {
      const a = sold.find(r => r.currency === currency && r.channel === channel)
      const refunds = back.find(r => r.currency === currency && r.channel === channel)?.refunds ?? 0
      return { channel, orders: a?.orders ?? 0, tickets: a?.tickets ?? 0, taken: a?.taken ?? 0, refunds, net: (a?.taken ?? 0) - refunds }
    })
    const total: ChannelTotals = { orders: 0, tickets: 0, taken: 0, refunds: 0, net: 0 }
    for (const r of rows) { total.orders += r.orders; total.tickets += r.tickets; total.taken += r.taken; total.refunds += r.refunds; total.net += r.net }
    return { rows, total, weight: total.orders }
  })
  return { range: rangeOf(s), groups }
}

// ---- by way of paying ----

/** these bring no new money: a gift voucher was paid for when it was sold, and a complimentary ticket is free */
const NOT_MONEY = new Set(['voucher', 'comp'])

/** every payment, gift voucher sales included, by how it was paid */
export async function paymentsReport(db: Db, s: Scope): Promise<PaymentsReport> {
  const [taken, back] = await Promise.all([
    db.query<{ currency: string; provider: string; payments: number; taken: number }>(sql`
      select o.currency, p.provider, count(*)::int as payments, sum(p.amount)::float8 as taken
      from ${PAYMENTS}
      where p.org_id = ${s.orgId} ${ordersOf(s)} and p.kind = 'charge' and p.status = 'succeeded' and o.paid_at is not null and ${inDays(sql`o.paid_at`, s)}
      group by 1, 2`),
    db.query<{ currency: string; provider: string; refunds: number }>(sql`
      select o.currency, p.provider, sum(p.amount)::float8 as refunds
      from ${PAYMENTS}
      where p.org_id = ${s.orgId} ${ordersOf(s)} and p.kind = 'refund' and p.status = 'succeeded' and ${inDays(sql`p.created_at`, s)}
      group by 1, 2`),
  ])
  const groups = await grouped<PaymentRow, PaymentTotals & { money_in: number }>(db, s, [...taken, ...back].map(r => r.currency), currency => {
    // the usual ways first and always, then anything else that was used
    const others = [...taken, ...back].filter(r => r.currency === currency).map(r => r.provider).filter(p => !PROVIDERS.includes(p))
    const rows = [...PROVIDERS, ...new Set(others)].map((provider): PaymentRow => {
      const a = taken.find(r => r.currency === currency && r.provider === provider)
      const refunds = back.find(r => r.currency === currency && r.provider === provider)?.refunds ?? 0
      return { provider, payments: a?.payments ?? 0, taken: a?.taken ?? 0, refunds, net: (a?.taken ?? 0) - refunds }
    })
    const total = { payments: 0, taken: 0, refunds: 0, net: 0, money_in: 0 }
    for (const r of rows) {
      total.payments += r.payments; total.taken += r.taken; total.refunds += r.refunds; total.net += r.net
      if (!NOT_MONEY.has(r.provider)) total.money_in += r.net
    }
    return { rows, total, weight: total.payments }
  })
  return { range: rangeOf(s), groups }
}

// ---- attendance ----

/**
 * People booked for each day against people let in. A day's no-shows are counted once that day is over at the venue.
 * Open tickets have no day, so they are not "booked" for one: they are counted on the day they were used.
 * With `day`, that one day comes back too: per entry time for one run, per run for every run.
 */
export async function attendanceReport(db: Db, s: Scope, day: string | null): Promise<AttendanceReport> {
  const [runs, booked, open] = await Promise.all([
    db.query<{ id: string; name: string; city: string; timezone: string }>(sql`
      select r.id, e.name, v.city, v.timezone from runs r join venues v on v.id = r.venue_id join exhibitions e on e.id = r.exhibition_id
      where r.org_id = ${s.orgId} ${runIs(s, sql`r.id`)}`),
    db.query<{ run_id: string; date: string; booked: number; admitted: number }>(sql`
      select t.run_id, t.visit_date as date, sum(t.admits)::int as booked, coalesce(sum(t.admits) filter (where t.status = 'used'), 0)::int as admitted
      from tickets t
      where t.org_id = ${s.orgId} ${ticketsOf(s)} and t.visit_date between ${s.from} and ${s.to} and t.status <> 'void'
      group by 1, 2`),
    db.query<{ run_id: string; date: string; n: number }>(sql`
      select t.run_id, ${dayOf(sql`t.used_at`)} as date, sum(t.admits)::int as n
      from tickets t join runs r on r.id = t.run_id and r.org_id = t.org_id join venues v on v.id = r.venue_id
      where t.org_id = ${s.orgId} ${ticketsOf(s)} and t.status = 'used' and t.visit_date is null and t.used_at is not null and ${inDays(sql`t.used_at`, s)}
      group by 1, 2`),
  ])
  const today = new Map(runs.map(r => [r.id, todayIn(r.timezone, s.now)]))
  const over = (runId: string, date: string) => date < (today.get(runId) ?? '')

  // a day that is over somewhere has a count of no-shows, even when it is nought; a day still to come has none yet
  const days = new Map<string, AttendanceDay>(daysOf(s.from, s.to).map(date => [date, { date, booked: 0, admitted: 0, no_show: runs.some(r => over(r.id, date)) ? 0 : null, open_admitted: 0 }]))
  for (const r of booked) {
    const d = days.get(r.date)
    if (!d) continue
    d.booked += r.booked; d.admitted += r.admitted
    if (over(r.run_id, r.date)) d.no_show = (d.no_show ?? 0) + (r.booked - r.admitted)
  }
  for (const r of open) { const d = days.get(r.date); if (d) d.open_admitted += r.n }
  const total: AttendanceTotals & { open_admitted: number } = { booked: 0, admitted: 0, no_show: null, open_admitted: 0 }
  for (const d of days.values()) {
    total.booked += d.booked; total.admitted += d.admitted; total.open_admitted += d.open_admitted
    if (d.no_show != null) total.no_show = (total.no_show ?? 0) + d.no_show
  }

  let one: AttendanceReport['day'] = null
  if (day && day >= s.from && day <= s.to) {
    const lines: AttendanceLine[] = []
    if (s.run) {
      const run = s.run
      const [rows, kinds] = await Promise.all([
        db.query<{ access: 'timed' | 'day'; time: string; booked: number; admitted: number }>(sql`
          select t.access, coalesce(t.visit_time, '') as time, sum(t.admits)::int as booked, coalesce(sum(t.admits) filter (where t.status = 'used'), 0)::int as admitted
          from tickets t where t.org_id = ${s.orgId} ${ticketsOf(s)} and t.visit_date = ${day} and t.status <> 'void' and t.access in ('timed', 'day')
          group by 1, 2`),
        db.query<{ access: string }>(sql`select distinct access from ticket_types where org_id = ${s.orgId} and run_id = ${run.id} and active`),
      ])
      const past = over(run.id, day)
      const line = (kind: AttendanceLine['kind'], label: string, booked: number, admitted: number): AttendanceLine => ({ kind, label, booked, admitted, no_show: past ? booked - admitted : null })
      const timed = new Map(rows.filter(r => r.access === 'timed' && r.time).map(r => [r.time, r]))
      // the day's own entry times, and any other time someone holds a ticket for
      const times = new Set([...(kinds.some(k => k.access === 'timed') ? slotTimesOn(run, day) : []), ...timed.keys()])
      for (const time of [...times].sort()) lines.push(line('time', time, timed.get(time)?.booked ?? 0, timed.get(time)?.admitted ?? 0))
      const untimed = rows.filter(r => r.access === 'day' || !r.time)
      if (untimed.length || kinds.some(k => k.access === 'day')) lines.push(line('day', 'day tickets', untimed.reduce((n, r) => n + r.booked, 0), untimed.reduce((n, r) => n + r.admitted, 0)))
      const openIn = open.filter(r => r.date === day).reduce((n, r) => n + r.n, 0)
      if (openIn || kinds.some(k => k.access === 'open')) lines.push({ kind: 'open', label: 'open tickets', booked: 0, admitted: openIn, no_show: null })
    } else {
      for (const run of [...runs].sort((a, b) => a.name.localeCompare(b.name) || a.city.localeCompare(b.city))) {
        const b = booked.find(r => r.run_id === run.id && r.date === day)
        const openIn = open.find(r => r.run_id === run.id && r.date === day)?.n ?? 0
        if (b) lines.push({ kind: 'run', label: `${run.name} · ${run.city}`, booked: b.booked, admitted: b.admitted, no_show: over(run.id, day) ? b.booked - b.admitted : null })
        if (openIn) lines.push({ kind: 'open', label: `${run.name} · ${run.city}: open tickets`, booked: 0, admitted: openIn, no_show: null })
      }
    }
    one = { date: day, lines }
  }
  return { range: rangeOf(s), days: [...days.values()], total, day: one }
}

// ---- promo codes ----

export async function promosReport(db: Db, s: Scope): Promise<PromosReport> {
  const found = await db.query<PromoRow & { currency: string }>(sql`
    select o.currency, o.promo_code as code, (array_agg(pc.label) filter (where pc.label is not null))[1] as label,
           count(*)::int as uses, sum(o.discount * paying.n)::float8 as discount, sum(o.total * paying.n)::float8 as sales
    from orders o ${PLACE} ${PAYING} left join promo_codes pc on pc.id = o.promo_code_id and pc.org_id = o.org_id
    where o.org_id = ${s.orgId} ${ordersOf(s)} and o.promo_code is not null and o.paid_at is not null and ${inDays(sql`o.paid_at`, s)}
    group by o.currency, o.promo_code
    order by uses desc, o.promo_code`)
  const groups = await grouped<PromoRow, PromoTotals>(db, s, found.map(r => r.currency), currency => {
    const rows = found.filter(r => r.currency === currency).map(({ currency: _c, ...row }) => row)
    const total: PromoTotals = { uses: 0, discount: 0, sales: 0 }
    for (const r of rows) { total.uses += r.uses; total.discount += r.discount; total.sales += r.sales }
    return { rows, total, weight: total.uses }
  })
  return { range: rangeOf(s), groups }
}

// ---- gift vouchers ----

/**
 * Per currency: sold, given, spent, put back, given back to buyers and changed by hand on these days, and what is still to be spent right now.
 * A voucher belongs to a currency, not to a run: with a run chosen, this is that run's currency.
 * A movement is dated at the venue of the order it came with; one without an order, at the first venue that uses the currency.
 * One made free of charge at the box office was given, not sold. A refund of a voucher's own order takes it off the voucher: in its history that is
 * a change with an order beside it, which one made by hand never has.
 * So sold + given - spent + put back - given back + changed is what is still to be spent.
 */
export async function vouchersReport(db: Db, s: Scope): Promise<VouchersReport> {
  const only = sql`${s.run ? sql`and vc.currency = ${s.run.currency}` : sql``} ${s.practice ? sql`` : sql`and not vc.practice`}`
  const [moved, left, currencies] = await Promise.all([
    db.query<{ currency: string; sold_count: number; sold: number; given_count: number; given: number; spent: number; refunded: number; given_back: number; adjusted: number }>(sql`
      with moves as (
        select vc.currency, case when x.kind = 'adjust' and x.order_id is not null then 'given back' else x.kind end as kind, x.amount, (x.order_id is null or ${FREE}) as free,
               to_char(x.created_at at time zone coalesce(v.timezone, home.timezone, 'UTC'), 'YYYY-MM-DD') as date
        from voucher_tx x join vouchers vc on vc.id = x.voucher_id
          left join orders o on o.id = x.order_id and o.org_id = vc.org_id
          left join runs r on r.id = o.run_id left join venues v on v.id = r.venue_id
          left join lateral (select v2.timezone from venues v2 where v2.org_id = vc.org_id and v2.currency = vc.currency order by v2.created_at, v2.id limit 1) home on true
        where vc.org_id = ${s.orgId} ${only}
          and x.created_at >= ${addDays(s.from, -1) + 'T00:00:00Z'}::timestamptz and x.created_at < ${addDays(s.to, 2) + 'T00:00:00Z'}::timestamptz
        union all
        -- refunds used to empty the voucher without a line in its history. The line that is missing: what is left on it less what its history says, on the day of the refund
        select vc.currency, 'given back', (vc.balance - had.n)::int, false, to_char(back.at at time zone v.timezone, 'YYYY-MM-DD')
        from vouchers vc join orders o on o.id = vc.order_id and o.org_id = vc.org_id ${PLACE}
          cross join lateral (select max(p.created_at) as at from payments p where p.order_id = o.id and p.org_id = o.org_id and p.kind = 'refund' and p.status = 'succeeded') back
          cross join lateral (select coalesce(sum(case when x.kind = 'spend' then -x.amount else x.amount end), 0) as n from voucher_tx x where x.voucher_id = vc.id) had
        where vc.org_id = ${s.orgId} ${only} and vc.balance <> had.n
          and back.at >= ${addDays(s.from, -1) + 'T00:00:00Z'}::timestamptz and back.at < ${addDays(s.to, 2) + 'T00:00:00Z'}::timestamptz
      )
      select currency,
        (count(*) filter (where kind = 'issue' and not free))::int as sold_count,
        coalesce(sum(amount) filter (where kind = 'issue' and not free), 0)::float8 as sold,
        (count(*) filter (where kind = 'issue' and free))::int as given_count,
        coalesce(sum(amount) filter (where kind = 'issue' and free), 0)::float8 as given,
        coalesce(sum(amount) filter (where kind = 'spend'), 0)::float8 as spent,
        coalesce(sum(amount) filter (where kind = 'refund'), 0)::float8 as refunded,
        coalesce(-sum(amount) filter (where kind = 'given back'), 0)::float8 as given_back,
        coalesce(sum(amount) filter (where kind = 'adjust'), 0)::float8 as adjusted
      from moves where date between ${s.from} and ${s.to} group by currency`),
    db.query<{ currency: string; outstanding_count: number; outstanding: number }>(sql`
      select vc.currency, (count(*) filter (where vc.balance > 0))::int as outstanding_count, coalesce(sum(vc.balance), 0)::float8 as outstanding
      from vouchers vc where vc.org_id = ${s.orgId} ${only} and vc.status = 'active' group by vc.currency`),
    currenciesOf(db, s.orgId),
  ])
  const country = new Map(currencies.map(c => [c.currency, c.country]))
  const all = [...new Set([...moved, ...left].map(r => r.currency))].sort()
  const rows = all.map((currency): VoucherCurrencyRow => {
    const m = moved.find(r => r.currency === currency)
    const l = left.find(r => r.currency === currency)
    return {
      currency, country: country.get(currency) ?? null,
      sold_count: m?.sold_count ?? 0, sold: m?.sold ?? 0, given_count: m?.given_count ?? 0, given: m?.given ?? 0,
      spent: m?.spent ?? 0, refunded: m?.refunded ?? 0, given_back: m?.given_back ?? 0, adjusted: m?.adjusted ?? 0,
      outstanding_count: l?.outstanding_count ?? 0, outstanding: l?.outstanding ?? 0,
    }
  })
  return { range: rangeOf(s), rows }
}

// ---- partner sellers ----

/** tickets imported on these days, per partner and run, and how many of them have been used at the door since */
export async function partnersReport(db: Db, s: Scope, partnerId: string | null): Promise<PartnersReport> {
  const rows = await db.query<PartnerReportRow>(sql`
    select p.id as partner_id, p.name as partner, p.code, t.run_id, e.name as run, v.city,
           count(*)::int as imported, (count(*) filter (where t.status = 'used'))::int as used, (count(*) filter (where t.status = 'valid'))::int as not_used
    from tickets t join partners p on p.id = t.partner_id and p.org_id = t.org_id
      join runs r on r.id = t.run_id and r.org_id = t.org_id join venues v on v.id = r.venue_id join exhibitions e on e.id = r.exhibition_id
    where t.org_id = ${s.orgId} ${runIs(s, sql`t.run_id`)} ${partnerId ? sql`and t.partner_id = ${partnerId}` : sql``}
      and t.source = 'partner' and t.status <> 'void' and ${inDays(sql`t.created_at`, s)}
    group by p.id, p.name, p.code, t.run_id, e.name, v.city
    order by p.name, e.name, v.city`)
  const total = { imported: 0, used: 0, not_used: 0 }
  for (const r of rows) { total.imported += r.imported; total.used += r.used; total.not_used += r.not_used }
  return { range: rangeOf(s), partner: partnerId, rows, total }
}

/** every partner ticket imported on these days, one per line: what a partner needs to settle up */
export async function partnerTickets(db: Db, s: Scope, partnerId: string | null): Promise<{ partner: string; partner_code: string; run: string; city: string; code: string; holder_name: string | null; label: L; admits: number; access: string; visit_date: string | null; visit_time: string | null; status: string; imported_on: string; used_on: string | null; used_time: string | null }[]> {
  return db.query(sql`
    select p.name as partner, p.code as partner_code, e.name as run, v.city, t.code, t.holder_name, t.label, t.admits, t.access, t.visit_date, t.visit_time, t.status,
           ${dayOf(sql`t.created_at`)} as imported_on,
           to_char(t.used_at at time zone v.timezone, 'YYYY-MM-DD') as used_on, to_char(t.used_at at time zone v.timezone, 'HH24:MI') as used_time
    from tickets t join partners p on p.id = t.partner_id and p.org_id = t.org_id
      join runs r on r.id = t.run_id and r.org_id = t.org_id join venues v on v.id = r.venue_id join exhibitions e on e.id = r.exhibition_id
    where t.org_id = ${s.orgId} ${runIs(s, sql`t.run_id`)} ${partnerId ? sql`and t.partner_id = ${partnerId}` : sql``}
      and t.source = 'partner' and t.status <> 'void' and ${inDays(sql`t.created_at`, s)}
    order by p.name, e.name, v.city, t.visit_date nulls last, t.visit_time nulls last, t.code
    limit 50000`)
}

// ---- CSV ----

/**
 * A number this code worked out itself (a count, or an amount from plainMoney). It is written as it is, so that a negative amount
 * stays a number in a spreadsheet. Text never gets this treatment, whatever it looks like: see csvCell.
 */
class Num { constructor(readonly text: string) {} }
export const n = (value: number): Num => new Num(String(value))
export const money = (amount: number, currency: string): Num => new Num(plainMoney(amount, currency))
export type Cell = string | null | undefined | Num

/**
 * One cell of a CSV file.
 * Text that a spreadsheet would run as a formula (it starts with = + - @, a tab or a carriage return) gets a single quote in front,
 * so it is shown and not run: names and emails come from guests. Cells with a quote, a comma, a semicolon or a line break are quoted.
 */
export function csvCell(value: Cell): string {
  if (value == null) return ''
  if (value instanceof Num) return value.text
  let text = String(value)
  if (/^[\t\r]/.test(text) || /^\s*[=+\-@＝＋－＠]/.test(text)) text = `'${text}`
  return /[",;\r\n]/.test(text) || /^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** a whole CSV file: a header row, then one row per line. It starts with a byte-order mark so spreadsheets read accents correctly. */
export function toCsv(header: string[], rows: Cell[][]): string {
  return '\uFEFF' + [header, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

export const CSV_REPORTS = ['sales', 'tickets', 'addons', 'channels', 'payments', 'attendance', 'attendance-day', 'promos', 'vouchers', 'partners', 'partner-tickets'] as const
export type CsvReport = (typeof CSV_REPORTS)[number]

/** the text of one report as a CSV file, and the name to save it under */
export async function reportCsv(db: Db, s: Scope, name: CsvReport, opts: { day: string | null; partnerId: string | null }): Promise<{ filename: string; text: string }> {
  const { header, rows } = await table(db, s, name, opts)
  const of = (s.run?.slug ?? 'every-run').replace(/[^a-z0-9-]/gi, '-')
  const days = name === 'attendance-day' && opts.day ? opts.day : `${s.from}_${s.to}`
  return { filename: `${name}_${of}_${days}.csv`, text: toCsv(header, rows) }
}

async function table(db: Db, s: Scope, name: CsvReport, opts: { day: string | null; partnerId: string | null }): Promise<{ header: string[]; rows: Cell[][] }> {
  switch (name) {
    case 'sales': {
      const r = await salesReport(db, s)
      return {
        header: ['date', 'currency', 'orders', 'tickets', 'gross', 'discounts', 'fees', 'tax', 'refunds', 'net'],
        rows: r.groups.flatMap(g => g.rows.map(d => [d.date, g.currency, n(d.orders), n(d.tickets), money(d.gross, g.currency), money(d.discounts, g.currency), money(d.fees, g.currency), money(d.tax, g.currency), money(d.refunds, g.currency), money(d.net, g.currency)])),
      }
    }
    case 'tickets': {
      const r = await itemsReport(db, s, 'ticket')
      return {
        header: ['exhibition', 'city', 'ticket', 'code', 'sold', 'people', 'cancelled', 'amount', 'currency'],
        rows: r.groups.flatMap(g => g.rows.map(i => [i.run, i.city, i.name?.en, i.code, n(i.qty), n(i.people), n(i.cancelled), money(i.amount, g.currency), g.currency])),
      }
    }
    case 'addons': {
      const r = await itemsReport(db, s, 'addon')
      return {
        header: ['exhibition', 'city', 'add-on', 'code', 'sold', 'amount', 'currency'],
        rows: r.groups.flatMap(g => g.rows.map(i => [i.run, i.city, i.name?.en, i.code, n(i.qty), money(i.amount, g.currency), g.currency])),
      }
    }
    case 'channels': {
      const r = await channelsReport(db, s)
      return {
        header: ['channel', 'currency', 'orders', 'tickets', 'taken', 'refunds', 'net'],
        rows: r.groups.flatMap(g => g.rows.map(c => [CHANNEL_LABELS[c.channel], g.currency, n(c.orders), n(c.tickets), money(c.taken, g.currency), money(c.refunds, g.currency), money(c.net, g.currency)])),
      }
    }
    case 'payments': {
      const r = await paymentsReport(db, s)
      return {
        header: ['paid by', 'currency', 'payments', 'taken', 'refunds', 'net'],
        rows: r.groups.flatMap(g => g.rows.map(p => [PROVIDER_LABELS[p.provider] ?? p.provider, g.currency, n(p.payments), money(p.taken, g.currency), money(p.refunds, g.currency), money(p.net, g.currency)])),
      }
    }
    case 'attendance': {
      const r = await attendanceReport(db, s, null)
      return {
        header: ['date', 'booked', 'let in', 'no-shows', 'let in on open tickets'],
        rows: r.days.map(d => [d.date, n(d.booked), n(d.admitted), d.no_show == null ? '' : n(d.no_show), n(d.open_admitted)]),
      }
    }
    case 'attendance-day': {
      const r = await attendanceReport(db, s, opts.day)
      return {
        header: ['date', s.run ? 'entry' : 'exhibition', 'booked', 'let in', 'no-shows'],
        rows: (r.day?.lines ?? []).map(l => [r.day!.date, l.label, l.kind === 'open' ? '' : n(l.booked), n(l.admitted), l.no_show == null ? '' : n(l.no_show)]),
      }
    }
    case 'promos': {
      const r = await promosReport(db, s)
      return {
        header: ['code', 'what it gives', 'uses', 'discount given', 'sales', 'currency'],
        rows: r.groups.flatMap(g => g.rows.map(p => [p.code, p.label?.en, n(p.uses), money(p.discount, g.currency), money(p.sales, g.currency), g.currency])),
      }
    }
    case 'vouchers': {
      const r = await vouchersReport(db, s)
      return {
        header: ['currency', 'vouchers sold', 'sold', 'vouchers given', 'given', 'spent', 'put back by refunds', 'given back to buyers', 'changed by hand', 'vouchers with money left', 'outstanding'],
        rows: r.rows.map(v => [v.currency, n(v.sold_count), money(v.sold, v.currency), n(v.given_count), money(v.given, v.currency), money(v.spent, v.currency), money(v.refunded, v.currency), money(v.given_back, v.currency), money(v.adjusted, v.currency), n(v.outstanding_count), money(v.outstanding, v.currency)]),
      }
    }
    case 'partners': {
      const r = await partnersReport(db, s, opts.partnerId)
      return {
        header: ['partner', 'partner code', 'exhibition', 'city', 'imported', 'used', 'not used'],
        rows: r.rows.map(p => [p.partner, p.code, p.run, p.city, n(p.imported), n(p.used), n(p.not_used)]),
      }
    }
    case 'partner-tickets': {
      const rows = await partnerTickets(db, s, opts.partnerId)
      return {
        header: ['partner', 'partner code', 'exhibition', 'city', 'ticket code', 'name', 'type', 'admits', 'kind', 'date', 'time', 'status', 'imported on', 'used on', 'used at'],
        rows: rows.map(t => [t.partner, t.partner_code, t.run, t.city, t.code, t.holder_name, t.label?.en, n(t.admits), t.access, t.visit_date, t.visit_time, t.status === 'used' ? 'used' : 'not used', t.imported_on, t.used_on, t.used_time]),
      }
    }
  }
}
