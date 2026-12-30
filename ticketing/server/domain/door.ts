import type { ScanInput, ScanResult, ScanTicket } from '../../shared/api-staff'
import { codeFromScan, orderNumberFrom } from '../../shared/codes'
import { clock, shortDate } from '../../shared/format'
import { sql, type Db } from '../db/index'
import { conflict, notFound } from '../lib/http'
import { newId } from '../lib/ids'
import { minutesOf, utcToZoned } from '../lib/tz'
import { releaseExpiredHolds, roomFor, runById } from './catalog'
import { feverAtDoor } from './fever'
import type { OrderRow, TicketRow } from './orders'

type Row = TicketRow & { order_number: string | null; partner_name: string | null; used_by_name: string | null }
const TICKET = sql`select t.*, o.number as order_number, o.practice as order_practice, p.name as partner_name, s.name as used_by_name
  from tickets t left join orders o on o.id = t.order_id left join partners p on p.id = t.partner_id left join staff s on s.id = t.used_by`

export const scanTicketView = (t: Row): ScanTicket => ({
  id: t.id, code: t.code, label: t.label, admits: t.admits, access: t.access, visit_date: t.visit_date, visit_time: t.visit_time, status: t.status,
  holder_name: t.holder_name, order_number: t.order_number, source: t.source, partner: t.partner_name,
  used_at: t.used_at ? t.used_at.toISOString() : null, used_by: t.used_by_name,
})

/** one line in the door's log. It is stamped by the database's own clock, so lines written one after the other always keep their order. */
const log = (db: Db, orgId: string, runId: string | null, ticketId: string | null, code: string, result: string, staffId: string | null) =>
  db.run(sql`insert into checkins (id, org_id, run_id, ticket_id, code, result, staff_id) values (${newId('chk')}, ${orgId}, ${runId}, ${ticketId}, ${code.slice(0, 80)}, ${result}, ${staffId})`)

/**
 * One scan at the door. A ticket gets in once: the database marks it used only if it was still unused,
 * so two scanners reading the same ticket at the same moment cannot both let it in.
 * Wrong day, early and late are for a person to decide: the answer is "warn" until staff send it again with confirm.
 * practice: whether practice mode is on. Once it is off, a ticket that was paid for with pretend money lets nobody in.
 */
export async function scanTicket(db: Db, orgId: string, input: ScanInput, o: { now: Date; staffId: string | null; practice?: boolean }): Promise<ScanResult> {
  const code = codeFromScan(input.code)
  const t = code ? await db.one<Row & { order_practice: boolean | null }>(sql`${TICKET} where t.org_id = ${orgId} and t.code = ${code}`) : undefined
  if (!t) {
    // the page of an order shows one more code, for the photo booth, and guests hold that one up too: it is ours, but it lets nobody in
    const order = code ? await db.one<{ number: string; run_id: string }>(sql`select number, run_id from orders
      where org_id = ${orgId} and kind = 'tickets' and (token = ${code.toLowerCase()} or number = ${orderNumberFrom(code) ?? ''}) limit 1`) : undefined
    const fever = code && !order ? await feverAtDoor(db, orgId, code, o.now) : null
    if (fever) {
      // its code opens fever's door, so the log gets only the end of it
      await log(db, orgId, input.run_id, null, `fever …${code.length > 7 ? code.slice(-4) : ''}`, 'fever', o.staffId)
      return { result: 'reject', reason: 'fever', message: fever, ticket: null }
    }
    await log(db, orgId, input.run_id, null, order?.number ?? (code || input.code), order ? 'order_code' : 'not_found', o.staffId)
    if (!order) return { result: 'reject', reason: 'not_found', message: 'this is not one of our tickets', ticket: null }
    if (order.run_id !== input.run_id) {
      const other = await runById(db, orgId, order.run_id)
      return { result: 'reject', reason: 'wrong_exhibition', message: `this order is for ${other.name.toLowerCase()} in ${other.city.toLowerCase()}`, ticket: null }
    }
    return { result: 'reject', reason: 'order_code', message: `this is the code of order ${order.number}, not a ticket. look the order up under “find guest”`, ticket: null }
  }
  const ticket = scanTicketView(t)
  const reject = async (reason: ScanResult['reason'], message: string): Promise<ScanResult> => {
    await log(db, orgId, input.run_id, t.id, code, reason, o.staffId)
    return { result: 'reject', reason, message, ticket }
  }
  const run = await runById(db, orgId, t.run_id)
  if (t.run_id !== input.run_id) return reject('wrong_exhibition', `this ticket is for ${run.name.toLowerCase()} in ${run.city.toLowerCase()}`)
  if (t.status === 'void') return reject('void', 'this ticket was cancelled')
  if (t.order_practice && o.practice === false) return reject('void', 'this ticket was made in practice mode: nobody paid for it')
  const usedMessage = (at: Date | null, by: string | null) => `already used${at ? ` at ${clock(utcToZoned(at, run.timezone).time, 'en')}` : ''}${by ? ` (${by.toLowerCase()})` : ''}`
  if (t.status === 'used') return reject('already_used', usedMessage(t.used_at, t.used_by_name))

  const here = utcToZoned(o.now, run.timezone)
  let warn: { reason: ScanResult['reason']; message: string } | null = null
  if (t.access !== 'open' && t.visit_date && t.visit_date !== here.date) {
    warn = { reason: 'wrong_day', message: `this ticket is for ${shortDate(t.visit_date, 'en').toLowerCase()}${t.visit_time ? ' at ' + clock(t.visit_time, 'en') : ''}` }
  } else if (t.access === 'timed' && t.visit_time) {
    const diff = minutesOf(here.time) - minutesOf(t.visit_time)
    if (diff < -run.early_minutes) warn = { reason: 'early', message: `early: this ticket is for ${clock(t.visit_time, 'en')}` }
    else if (diff > run.slot_minutes + run.late_minutes) warn = { reason: 'late', message: `late: this ticket was for ${clock(t.visit_time, 'en')}` }
  }
  if (warn && !input.confirm) {
    await log(db, orgId, input.run_id, t.id, code, warn.reason, o.staffId)
    return { result: 'warn', ...warn, ticket }
  }
  const ok = await db.one(sql`update tickets set status = 'used', used_at = ${o.now}, used_by = ${o.staffId} where id = ${t.id} and status = 'valid' returning id`)
  if (!ok) {
    const again = (await db.one<Row>(sql`${TICKET} where t.id = ${t.id}`))!
    await log(db, orgId, input.run_id, t.id, code, 'already_used', o.staffId)
    return { result: 'reject', reason: 'already_used', message: usedMessage(again.used_at, again.used_by_name), ticket: scanTicketView(again) }
  }
  await log(db, orgId, input.run_id, t.id, code, warn ? `admitted_${warn.reason}` : 'admitted', o.staffId)
  return { result: 'ok', reason: 'admitted', message: t.admits > 1 ? `admit ${t.admits}` : 'admit one', ticket: { ...ticket, status: 'used', used_at: o.now.toISOString() } }
}

/**
 * A scan made by mistake: the ticket can be used again. Door staff can undo for ten minutes; managers any time.
 * A full refund cancels every ticket of an order but the used ones, and a move takes every ticket along but those. When such a scan turns out
 * to be a mistake, the ticket follows its order: it is cancelled too and its place goes back on sale, or it goes to the order's time. When
 * that time is full it keeps the one it had, and staff can still move the whole booking.
 */
export async function undoScan(db: Db, orgId: string, ticketId: string, o: { now: Date; staffId: string | null; manager: boolean }): Promise<ScanTicket> {
  return db.tx(async tx => {
    const t = await tx.one<Row>(sql`${TICKET} where t.org_id = ${orgId} and t.id = ${ticketId}`)
    if (!t) throw notFound('that ticket does not exist')
    if (t.status !== 'used') throw conflict('not_used', 'that ticket has not been used')
    if (!o.manager && t.used_at && o.now.getTime() - t.used_at.getTime() > 10 * 60_000) throw conflict('too_late', 'only a manager can undo a scan after ten minutes')
    // the order is held still, so a refund in the same moment either sees this ticket unused or is seen here
    const order = t.order_id ? await tx.one<Pick<OrderRow, 'status' | 'slot_id' | 'visit_date' | 'visit_time'>>(sql`
      select status, slot_id, visit_date, visit_time from orders where id = ${t.order_id} and org_id = ${orgId} for update`) : undefined
    const status = order?.status === 'refunded' ? 'void' as const : 'valid' as const
    const changed = await tx.run(sql`update tickets set status = ${status}, used_at = null, used_by = null where id = ${t.id} and status = 'used'`)
    let moved: Pick<TicketRow, 'visit_date' | 'visit_time'> | null = null
    if (changed && status === 'valid' && order?.slot_id && order.slot_id !== t.slot_id) {
      const run = await runById(tx, orgId, t.run_id)
      await releaseExpiredHolds(tx, run.id, o.now)
      const room = await tx.one(sql`update slots set sold = sold + ${t.admits} where id = ${order.slot_id} and run_id = ${run.id} and not closed
        and sold + held + ${t.admits} <= ${roomFor(t.access === 'timed' ? 'slot' : t.access)} returning id`)
      if (room) {
        moved = { visit_date: order.visit_date, visit_time: order.visit_time }
        await tx.run(sql`update tickets set slot_id = ${order.slot_id}, visit_date = ${moved.visit_date}, visit_time = ${moved.visit_time} where id = ${t.id}`)
      }
    }
    if (changed && (status === 'void' || moved) && t.slot_id) await tx.run(sql`update slots set sold = greatest(0, sold - ${t.admits}) where id = ${t.slot_id} and run_id = ${t.run_id}`)
    await log(tx, orgId, t.run_id, t.id, t.code, 'undone', o.staffId)
    return scanTicketView({ ...t, ...moved, status, used_at: null, used_by: null, used_by_name: null })
  })
}
