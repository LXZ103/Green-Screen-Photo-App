import type { L, OrderView } from '../../shared/api'
import type { AuditEntry, BoxOfficeDay, DayTotals, OrderHit, OrderSearchInput, RefundInput, RefundPlan, SaleTender, StaffEmail, StaffOrder, StaffPayment, StaffTicket, TenderTotal, VoucherCover } from '../../shared/api-staff'
import { codeFromScan, orderNumberFrom } from '../../shared/codes'
import { moment } from '../../shared/format'
import { sql, type Db, type Sql } from '../db/index'
import { sha256 } from '../lib/crypto'
import { bad, conflict, HttpError } from '../lib/http'
import { voucherCodeFrom } from '../lib/ids'
import { addDays, utcToZoned, zonedToUtc } from '../lib/tz'
import { audit } from './audit'
import { addonsOf, dayView, hoursOn, runById, ticketTypesOf, type RunRow } from './catalog'
import { countedOrders, FREE, orderView, practiceOver, refundableOf, refundOnce, refundOrder, settleOrder, usableVoucher, worthNothing, type Acting, type OrderRow, type Tender } from './orders'

// The box office: selling in person, finding orders, the day's totals.
// Everything that moves places, money or tickets goes through the order rules in orders.ts; this file only reads, and puts those rules together.

// ---- the day, as the sell screen needs it ----

/** places left on a date plus everything that can be sold in person. With no date: today, or the next day the doors are open. */
export async function boxOfficeDay(db: Db, run: RunRow, date: string | undefined, now: Date): Promise<BoxOfficeDay> {
  const here = utcToZoned(now, run.timezone)
  const first = here.date < run.starts_on ? run.starts_on : here.date
  const openDates: string[] = []
  for (let d = first, n = 0; d <= run.ends_on && n < 120 && openDates.length < 7; d = addDays(d, 1), n++) if (hoursOn(run, d).length) openDates.push(d)
  const [day, types, addons] = await Promise.all([dayView(db, run, date ?? openDates[0] ?? first, now, true), ticketTypesOf(db, run.id), addonsOf(db, run.id)])
  return {
    run: {
      id: run.id, slug: run.slug, name: run.name, short: run.short, status: run.status, currency: run.currency, country: run.country, timezone: run.timezone, locale: run.locale,
      starts_on: run.starts_on, ends_on: run.ends_on, slot_minutes: run.slot_minutes, today: here.date, now_time: here.time,
    },
    open_dates: openDates,
    day,
    tickets: types.map(t => ({ id: t.id, code: t.code, name: t.name, description: t.description, access: t.access, price: t.price, weekend_price: t.weekend_price, peak_price: t.peak_price, admits: t.admits, includes: t.includes, online: t.online })),
    addons: addons.map(a => ({ id: a.id, code: a.code, kind: a.kind, name: a.name, description: a.description, price: a.price, photo: a.photo })),
    voucher: run.voucher,
    fee: { per_ticket: run.fee_per_ticket, display: run.fee_display, charged: false },
    tax: run.tax,
  }
}

/** how much of a total each gift voucher would pay, spent in the order given; a code that cannot be used says why instead of stopping the quote */
export async function voucherCover(db: Db, orgId: string, codes: string[], currency: string, total: number, now: Date, practice: boolean): Promise<{ vouchers: VoucherCover[]; due: number }> {
  let due = total
  const vouchers: VoucherCover[] = []
  for (const code of [...new Set(codes.map(voucherCodeFrom))]) {
    try {
      const v = await usableVoucher(db, orgId, code, currency, now, false, practice)
      const covers = Math.min(v.balance, due)
      due -= covers
      vouchers.push({ code: v.code, balance: v.balance, covers, problem: null })
    } catch (e) {
      if (!(e instanceof HttpError)) throw e
      vouchers.push({ code, balance: 0, covers: 0, problem: e.message })
    }
  }
  return { vouchers, due }
}

// ---- selling ----

/** the box office's ways of paying, in the words the order rules use */
const tendersFor = (list: SaleTender[]): Tender[] => list.map(t => t.type === 'voucher' ? { provider: 'voucher', voucher_code: t.code }
  : t.type === 'cash' ? { provider: 'cash', amount: t.amount, tendered: t.tendered }
  : t.type === 'card_terminal' ? { provider: 'card_terminal', amount: t.amount, reference: t.reference }
  : { provider: 'comp', reference: t.reason })

export interface Sold { order: OrderRow; change: number; repeat: boolean }

/**
 * A sale at the box office, start to finish in one go. The order is started (start), paid and its tickets made together or not at all:
 * a sale that cannot be finished (no places left, a voucher that is spent, too little cash) leaves nothing behind and holds no places.
 * With a key, the same sale sent twice (a second press, a retry after the answer got lost) sells once and shows the first sale again.
 * A key is good for one sale only: with another basket it is refused, or staff would take the first guest's tickets for the second one's. Paid another way
 * it is refused too, or they would give the change of the first. asked is all that was sent; only its hash is kept, because the guest's name and address are in it.
 */
export async function sellNow(db: Db, start: (tx: Db) => Promise<OrderRow>, tenders: SaleTender[], o: Acting & { orgId: string; asked: unknown; expectTotal?: number; key?: string }): Promise<Sold> {
  const who = { orgId: o.orgId, staffId: o.staffId, actor: o.actor }
  const asked = sha256(JSON.stringify(o.asked))
  return db.tx(async tx => {
    if (o.key) {
      await tx.run(sql`select pg_advisory_xact_lock(hashtext(${`sale:${o.orgId}:${o.key}`}))`)
      // a day back is plenty for a second press or a retry, and keeps this to the audit log's index on time
      const was = await tx.one<{ detail: { order_id?: string; change?: number; asked?: string } | null }>(sql`
        select detail from audit_log where org_id = ${o.orgId} and at > now() - interval '1 day' and action = 'sale.made' and entity = 'sale' and entity_id = ${o.key} limit 1`)
      const first = was?.detail?.order_id ? await tx.one<OrderRow>(sql`select * from orders where org_id = ${o.orgId} and id = ${was.detail.order_id}`) : undefined
      if (first && was?.detail?.asked !== asked) throw conflict('sale_made', `a sale was made already and this one is different: look at order ${first.number} first, then start this one again`)
      if (first) return { order: first, change: was?.detail?.change ?? 0, repeat: true }
    }
    const order = await start(tx)
    if (o.expectTotal !== undefined && order.total !== o.expectTotal) throw conflict('price_changed', 'the price has changed since it was shown: check the new total, then take payment')
    const paid = await settleOrder(tx, order.id, tendersFor(tenders), o)

    // what was really taken, by way of paying: checked against what staff were shown, and the change worked out from it
    const taken = await tx.query<{ provider: string; amount: number }>(sql`
      select provider, (sum(amount))::int as amount from payments where org_id = ${o.orgId} and order_id = ${paid.id} and kind = 'charge' and status = 'succeeded' group by provider`)
    const by = (provider: string) => taken.find(t => t.provider === provider)?.amount ?? 0
    const rest = tenders.filter((t): t is Exclude<SaleTender, { type: 'voucher' }> => t.type !== 'voucher')
    // one way of paying besides vouchers is charged whatever is left: that must be the amount staff were shown
    const only = rest.length === 1 ? rest[0] : undefined
    if (only && only.type !== 'comp' && only.amount !== undefined && only.amount !== by(only.type)) {
      throw conflict('due_changed', 'the amount left to pay has changed: check it again, then take payment')
    }
    const cash = rest.find(t => t.type === 'cash')
    const cashIn = cash && cash.type === 'cash' ? cash.tendered : 0
    if (cash && cashIn < by('cash')) throw bad('cash_short', 'that is less cash than is due: take the rest, or choose another way to pay')
    const change = cash ? cashIn - by('cash') : 0
    const comp = rest.find(t => t.type === 'comp')
    if (comp && comp.type === 'comp' && by('comp') > 0) await audit(tx, who, 'order.comped', 'order', paid.id, { number: paid.number, amount: by('comp'), reason: comp.reason })
    if (o.key) await audit(tx, who, 'sale.made', 'sale', o.key, { order_id: paid.id, number: paid.number, change, asked })
    return { order: paid, change, repeat: false }
  })
}

// ---- finding orders ----

const like = (word: string) => `%${word.replace(/[\\%_]/g, m => '\\' + m)}%`

/**
 * One search box: an order number (with or without the dash, or just how it starts), an email, a name,
 * a ticket code, a gift voucher code, or a scanned ticket or order link. Newest first, the order the search names exactly on top.
 */
export async function searchOrders(db: Db, orgId: string, f: OrderSearchInput, practice: boolean, limit = 50): Promise<OrderHit[]> {
  const where: Sql[] = [sql`o.org_id = ${orgId}`]
  if (f.run_id) where.push(sql`o.run_id = ${f.run_id}`)
  if (f.date) where.push(sql`o.visit_date = ${f.date}`)
  if (f.status) where.push(sql`o.status = ${f.status}`)
  const q = (f.q ?? '').trim().slice(0, 300)
  let exact = sql`false`
  if (q) {
    const code = codeFromScan(q)
    const names: Sql[] = []
    const number = orderNumberFrom(code)
    if (number) names.push(sql`o.number = ${number}`)
    if (/^[A-Z0-9]{32}$/.test(code)) names.push(sql`o.token = ${code.toLowerCase()}`)
    if (/^[A-Z0-9-]{6,64}$/.test(code)) {
      names.push(sql`o.id in (select t.order_id from tickets t where t.org_id = ${orgId} and t.code = ${code})`)
      names.push(sql`o.id in (select v.order_id from vouchers v where v.org_id = ${orgId} and v.code = ${code})`)
    }
    if (names.length) exact = sql`(${sql.join(names, sql` or `)})`
    const loose: Sql[] = [exact]
    const bare = code.replace(/-/g, '')
    if (/^[A-Z0-9]{3,8}$/.test(bare)) loose.push(sql`replace(o.number, '-', '') like ${bare + '%'}`)
    const words = q.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6)
    loose.push(sql`(${sql.join(words.map(w => sql`(lower(coalesce(o.buyer_name, '')) like ${like(w)} or lower(coalesce(o.buyer_email, '')) like ${like(w)})`), sql` and `)})`)
    where.push(sql`(${sql.join(loose, sql` or `)})`)
  }
  const rows = await db.query<Omit<OrderHit, 'created_at'> & { created_at: Date }>(sql`
    select o.id, o.number, o.kind, case when o.status = 'refunded' and ${FREE} then 'cancelled' else o.status end as status, o.channel, o.buyer_name, o.buyer_email, o.run_id, e.short || ' · ' || v.city as run_short, o.currency, v.country,
           o.access, o.visit_date, o.visit_time, o.total, case when ${FREE} then 0 else o.refunded end as refunded, o.created_at,
           (select count(*)::int from tickets t where t.order_id = o.id and t.status <> 'void') as tickets,
           (select count(*)::int from tickets t where t.order_id = o.id and t.status = 'used') as used,
           ${practiceOver(practice)} as practice_over, ${exact} as exact
    from orders o join runs r on r.id = o.run_id join exhibitions e on e.id = r.exhibition_id join venues v on v.id = r.venue_id
    where ${sql.join(where, sql` and `)}
    order by (case when ${exact} then 0 else 1 end), o.created_at desc, o.id
    limit ${limit}`)
  return rows.map(r => ({ ...r, buyer_name: r.buyer_name || null, buyer_email: r.buyer_email || null, created_at: r.created_at.toISOString() }))
}

// ---- one order in full ----

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null)

/** tickets made together carry the same time: put them the way the order lists what was bought, the same every time */
function listed<T extends { ticket_type_id: string | null; code: string }>(order: OrderRow, tickets: T[]): T[] {
  const lines = order.pricing?.lines ?? []
  const line = (typeId: string | null) => { const i = lines.findIndex(l => l.kind === 'ticket' && l.id === typeId); return i < 0 ? lines.length : i }
  return tickets.sort((a, b) => line(a.ticket_type_id) - line(b.ticket_type_id) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
}

/** the guest's view of an order plus what staff need: who took the money, every ticket, the emails, the notes and what happened to it */
export async function staffOrder(db: Db, order: OrderRow, o: { now: Date; practice: boolean; mayRefund: boolean }): Promise<StaffOrder> {
  const run = await runById(db, order.org_id, order.run_id)
  const [view, payments, tickets, items, emails, trail, seller] = await Promise.all([
    orderView(db, order, o),
    db.query<{ id: string; kind: 'charge' | 'refund'; provider: string; amount: number; status: 'succeeded' | 'failed'; reference: string | null; detail: { tendered?: number; reason?: string } | null; created_at: Date; staff_name: string | null }>(sql`
      select p.id, p.kind, p.provider, p.amount, p.status, p.reference, p.detail, p.created_at, s.name as staff_name
      from payments p left join staff s on s.id = p.staff_id where p.org_id = ${order.org_id} and p.order_id = ${order.id}
      order by p.created_at, p.kind, (p.provider <> 'voucher'), p.id`),
    db.query<Omit<StaffTicket, 'used_at' | 'used_by' | 'price'> & { used_at: Date | null; used_by_name: string | null; order_item_id: string | null; ticket_type_id: string | null }>(sql`
      select t.id, t.code, t.label, t.admits, t.access, t.visit_date, t.visit_time, t.status, t.used_at, t.order_item_id, t.ticket_type_id, s.name as used_by_name
      from tickets t left join staff s on s.id = t.used_by where t.org_id = ${order.org_id} and t.order_id = ${order.id} order by t.created_at, t.id`),
    db.query<{ id: string; unit_price: number }>(sql`select id, unit_price from order_items where order_id = ${order.id}`),
    db.query<{ id: string; to_email: string; subject: string; kind: string; status: StaffEmail['status']; error: string | null; created_at: Date; send_after: Date | null }>(sql`
      select id, to_email, subject, kind, status, error, created_at, send_after from emails where org_id = ${order.org_id} and order_id = ${order.id} order by created_at desc, id`),
    db.query<{ id: string; at: Date; actor: string; action: string; detail: AuditEntry['detail'] }>(sql`
      select id, at, actor, action, detail from audit_log where org_id = ${order.org_id} and entity = 'order' and entity_id = ${order.id} order by at, id`),
    order.staff_id ? db.one<{ name: string }>(sql`select name from staff where org_id = ${order.org_id} and id = ${order.staff_id}`)
      : order.device_id ? db.one<{ name: string }>(sql`select kind || ': ' || name as name from devices where org_id = ${order.org_id} and id = ${order.device_id}`) : undefined,
  ])
  listed(order, tickets)
  const live = tickets.some(t => t.status === 'valid')
  const refundable = await refundableOf(db, order, o.practice)
  const couldRefund = order.status === 'paid' && (refundable > 0 || live)
  return {
    id: order.id,
    view: { ...view, buyer: { name: view.buyer.name || null, email: view.buyer.email || null } },
    run: { id: run.id, short: run.short, country: run.country, timezone: run.timezone, today: utcToZoned(o.now, run.timezone).date, starts_on: run.starts_on, ends_on: run.ends_on },
    sold_by: seller?.name ?? null,
    moved: order.moved,
    notes: order.notes,
    refundable,
    payments: payments.map((p): StaffPayment => ({ id: p.id, kind: p.kind, provider: p.provider, amount: p.amount, status: p.status, at: p.created_at.toISOString(), reference: p.reference, tendered: p.detail?.tendered ?? null, change: p.kind === 'charge' && typeof p.detail?.tendered === 'number' ? Math.max(0, p.detail.tendered - p.amount) : null, reason: p.detail?.reason ?? null, by: p.staff_name })),
    tickets: tickets.map((t): StaffTicket => ({
      id: t.id, code: t.code, label: t.label, admits: t.admits, access: t.access, visit_date: t.visit_date, visit_time: t.visit_time, status: t.status,
      used_at: iso(t.used_at), used_by: t.used_by_name, price: items.find(i => i.id === t.order_item_id)?.unit_price ?? 0,
    })),
    emails: emails.map(m => ({ id: m.id, to: m.to_email, subject: m.subject, kind: m.kind, status: m.status, at: m.created_at.toISOString(), error: m.error, send_after: m.send_after?.toISOString() ?? null })),
    audit: trail.map(a => ({ id: a.id, at: a.at.toISOString(), actor: a.actor, action: a.action, detail: a.detail })),
    can: {
      resend: order.status === 'paid',
      move: order.status === 'paid' && order.kind === 'tickets' && (order.access === 'timed' || order.access === 'day') && live && !worthNothing(order, o.practice),
      refund: couldRefund && o.mayRefund,
      refund_needs_manager: couldRefund && !o.mayRefund,
    },
  }
}

/** adds a line to an order's notes: when, who, what. Lines are only ever added, never changed. */
export async function addNote(db: Db, order: OrderRow, text: string, by: string, now: Date): Promise<void> {
  const run = await runById(db, order.org_id, order.run_id)
  const line = `[${moment(now, run.timezone, 'en')} · ${by}] ${text.replace(/\s+/g, ' ').trim()}`
  await db.run(sql`update orders set notes = case when coalesce(notes, '') = '' then ${line}::text else notes || ${'\n' + line}::text end where org_id = ${order.org_id} and id = ${order.id}`)
}

// ---- refunds ----

class Undo extends Error {
  constructor(readonly plan: RefundPlan, readonly made: string[]) { super('undone on purpose') }
}

/**
 * Gives money back with the order rules and says exactly what that did: how much went back, where to, which tickets stopped working.
 * With commit false nothing is kept: the same refund is carried out and then undone, so what staff are shown before they confirm
 * is worked out by the very rules that will do it, not by a copy of them. For that, db must be the database itself, not a transaction.
 * With a key, the same refund sent twice gives the money back once and answers the first plan again.
 */
export async function refund(db: Db, order: OrderRow, input: RefundInput, o: Acting & { key?: string }, commit: boolean): Promise<RefundPlan> {
  const carryOut = async (tx: Db): Promise<{ plan: RefundPlan; made: string[] }> => {
    const before = await tx.query<{ id: string; status: string }>(sql`select id, status from tickets where org_id = ${order.org_id} and order_id = ${order.id}`)
    if (input.kind === 'tickets' && input.ticket_ids.some(id => !before.some(t => t.id === id))) throw bad('unknown_ticket', 'one of those tickets is not on this order')
    const photos = async () => (await tx.one<{ n: number }>(sql`select coalesce(sum(qty - used), 0)::int as n from entitlements where org_id = ${order.org_id} and order_id = ${order.id} and status = 'active'`))!.n
    const photosBefore = await photos()
    const had = new Set((await tx.query<{ id: string }>(sql`select id from payments where org_id = ${order.org_id} and order_id = ${order.id} and kind = 'refund'`)).map(p => p.id))
    const how = input.kind === 'full' ? { reason: input.reason } : input.kind === 'tickets' ? { ticket_ids: input.ticket_ids, reason: input.reason } : { ticket_ids: [], amount: input.amount, reason: input.reason }
    const after = await refundOrder(tx, order.id, how, o)
    const back = (await tx.query<{ id: string; provider: string; reference: string | null; amount: number }>(sql`
      select id, provider, reference, amount from payments where org_id = ${order.org_id} and order_id = ${order.id} and kind = 'refund' and status = 'succeeded'`)).filter(p => !had.has(p.id))
    const now = await tx.query<{ id: string; code: string; label: L; admits: number; status: string; ticket_type_id: string | null }>(sql`
      select id, code, label, admits, status, ticket_type_id from tickets where org_id = ${order.org_id} and order_id = ${order.id}`)
    const cancelled = listed(order, now).filter(t => t.status === 'void' && before.find(b => b.id === t.id)?.status === 'valid')
    return {
      made: back.map(p => p.id),
      plan: {
        amount: back.reduce((n, p) => n + p.amount, 0),
        to: back.sort((a, b) => Number(b.provider === 'voucher') - Number(a.provider === 'voucher') || b.amount - a.amount).map(p => ({ provider: p.provider, reference: p.reference, amount: p.amount })),
        tickets: cancelled.map(t => ({ id: t.id, code: t.code, label: t.label, admits: t.admits })),
        places: order.slot_id ? cancelled.reduce((n, t) => n + t.admits, 0) : 0,
        photos: photosBefore - await photos(),
        closes: after.status === 'refunded',
        refundable_after: await refundableOf(tx, after, o.practice),
      },
    }
  }
  if (commit) return db.tx(tx => refundOnce(tx, order, o.key, input, o, async () => (await carryOut(tx)).plan))
  try {
    await db.tx(async tx => { const tried = await carryOut(tx); throw new Undo(tried.plan, tried.made) })
  } catch (e) {
    if (!(e instanceof Undo)) throw e
    // had this been called inside a transaction nothing would have been undone: make sure, and stop everything if so
    const kept = await db.one(sql`select 1 as x where exists (select 1 from payments where org_id = ${order.org_id} and id in ${sql.in(e.made)})
      or exists (select 1 from tickets where org_id = ${order.org_id} and id in ${sql.in(e.plan.tickets.map(t => t.id))} and status = 'void')`)
    if (kept) throw new Error('a refund that was only being tried out was kept')
    return e.plan
  }
  throw new Error('a refund that was only being tried out was kept')
}

// ---- the day's totals ----

const WAYS = ['cash', 'card_terminal', 'practice', 'voucher', 'comp', 'invoice']
/** ways of paying that put money in hand on the day: a gift voucher being spent was paid for earlier */
const MONEY = new Set(['cash', 'card_terminal', 'practice', 'invoice'])

/**
 * One day at one exhibition, the venue's own day from midnight to midnight in its time zone.
 * Money counts on the day it changed hands (when the payment or refund was written down);
 * orders, tickets and extras count on the day the order was paid for. What was given free of charge counts among them, without any money.
 * practice: whether practice mode is on. Once it is off, its pretend money is not in the till, not even on the day of the change.
 */
export async function dayTotals(db: Db, run: RunRow, date: string, practice: boolean): Promise<DayTotals> {
  const from = zonedToUtc(date, '00:00', run.timezone)
  const to = zonedToUtc(addDays(date, 1), '00:00', run.timezone)
  const sold = sql`o.org_id = ${run.org_id} and o.run_id = ${run.id} and o.paid_at >= ${from} and o.paid_at < ${to} ${countedOrders(practice)}`
  // sums are cast to float8, not int: a busy day in a currency with large numbers does not fit in an int
  const [money, orders, types, addons] = await Promise.all([
    db.query<{ provider: string; kind: 'charge' | 'refund'; amount: number; n: number }>(sql`
      select p.provider, p.kind, (sum(p.amount))::float8 as amount, count(*)::int as n
      from payments p join orders o on o.id = p.order_id
      where p.org_id = ${run.org_id} and o.run_id = ${run.id} and p.status = 'succeeded' and p.created_at >= ${from} and p.created_at < ${to} ${countedOrders(practice)}
      group by p.provider, p.kind`),
    db.query<{ channel: OrderView['channel']; kind: OrderView['kind']; free: boolean; orders: number; value: number }>(sql`
      select o.channel, o.kind, ${FREE} as free, count(*)::int as orders, (sum(case when ${FREE} then 0 else o.total end))::float8 as value from orders o where ${sold} group by 1, 2, 3`),
    db.query<{ channel: OrderView['channel']; label: L; sold: number; cancelled: number; people: number }>(sql`
      select o.channel, t.label, count(*)::int as sold, (count(*) filter (where t.status = 'void'))::int as cancelled,
             (coalesce(sum(t.admits) filter (where t.status <> 'void'), 0))::int as people
      from tickets t join orders o on o.id = t.order_id where t.org_id = ${run.org_id} and ${sold} group by o.channel, t.ticket_type_id, t.label`),
    db.query<{ name: L; qty: number; value: number }>(sql`
      select i.name, (sum(i.qty))::int as qty, (sum(case when ${FREE} then 0 else i.total end))::float8 as value
      from order_items i join orders o on o.id = i.order_id where i.kind = 'addon' and ${sold} group by i.ref_id, i.name order by 2 desc`),
  ])
  const tenders: TenderTotal[] = [...WAYS, ...new Set(money.map(m => m.provider).filter(p => !WAYS.includes(p)))].map(provider => {
    const charge = money.find(m => m.provider === provider && m.kind === 'charge')
    const refunds = money.find(m => m.provider === provider && m.kind === 'refund')
    if (provider === 'comp') return { provider, in: 0, in_count: charge?.n ?? 0, refunds: 0, refund_count: 0, net: 0, worth: charge?.amount ?? 0 }
    return { provider, in: charge?.amount ?? 0, in_count: charge?.n ?? 0, refunds: refunds?.amount ?? 0, refund_count: refunds?.n ?? 0, net: (charge?.amount ?? 0) - (refunds?.amount ?? 0) }
  })
  const add = (list: TenderTotal[]) => ({ in: list.reduce((n, t) => n + t.in, 0), refunds: list.reduce((n, t) => n + t.refunds, 0), net: list.reduce((n, t) => n + t.net, 0) })
  const byType = new Map<string, { name: L; sold: number; cancelled: number }>()
  for (const t of types) {
    const key = JSON.stringify(t.label)
    const row = byType.get(key) ?? { name: t.label, sold: 0, cancelled: 0 }
    row.sold += t.sold; row.cancelled += t.cancelled
    byType.set(key, row)
  }
  const channels = [...new Set(orders.map(r => r.channel))].map(channel => ({
    channel,
    orders: orders.filter(r => r.channel === channel).reduce((n, r) => n + r.orders, 0),
    tickets: types.filter(t => t.channel === channel).reduce((n, t) => n + t.sold, 0),
    value: orders.filter(r => r.channel === channel).reduce((n, r) => n + r.value, 0),
  })).sort((a, b) => b.value - a.value)
  const vouchers = orders.filter(r => r.kind === 'voucher' && !r.free)
  return {
    run_id: run.id, date, timezone: run.timezone, currency: run.currency, country: run.country, from: from.toISOString(), to: to.toISOString(),
    tenders, ...add(tenders), money: add(tenders.filter(t => MONEY.has(t.provider))),
    orders: orders.reduce((n, r) => n + r.orders, 0),
    tickets: types.reduce((n, t) => n + t.sold, 0),
    people: types.reduce((n, t) => n + t.people, 0),
    ticket_types: [...byType.values()].sort((a, b) => b.sold - a.sold),
    channels,
    addons,
    vouchers_sold: { count: vouchers.reduce((n, r) => n + r.orders, 0), value: vouchers.reduce((n, r) => n + r.value, 0) },
  }
}
