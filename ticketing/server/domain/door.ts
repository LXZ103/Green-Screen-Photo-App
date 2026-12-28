import type { ScanInput, ScanResult, ScanTicket } from '../../shared/api-staff'
import { codeFromScan } from '../../shared/codes'
import { clock, shortDate } from '../../shared/format'
import { sql, type Db } from '../db/index'
import { conflict, notFound } from '../lib/http'
import { newId } from '../lib/ids'
import { minutesOf, utcToZoned } from '../lib/tz'
import { runById } from './catalog'
import type { TicketRow } from './orders'

type Row = TicketRow & { order_number: string | null; partner_name: string | null; used_by_name: string | null }
const TICKET = sql`select t.*, o.number as order_number, p.name as partner_name, s.name as used_by_name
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
 */
export async function scanTicket(db: Db, orgId: string, input: ScanInput, o: { now: Date; staffId: string | null }): Promise<ScanResult> {
  const code = codeFromScan(input.code)
  const t = code ? await db.one<Row>(sql`${TICKET} where t.org_id = ${orgId} and t.code = ${code}`) : undefined
  if (!t) {
    await log(db, orgId, input.run_id, null, code || input.code, 'not_found', o.staffId)
    return { result: 'reject', reason: 'not_found', message: 'this is not one of our tickets', ticket: null }
  }
  const ticket = scanTicketView(t)
  const reject = async (reason: ScanResult['reason'], message: string): Promise<ScanResult> => {
    await log(db, orgId, input.run_id, t.id, code, reason, o.staffId)
    return { result: 'reject', reason, message, ticket }
  }
  const run = await runById(db, orgId, t.run_id)
  if (t.run_id !== input.run_id) return reject('wrong_exhibition', `this ticket is for ${run.name.toLowerCase()} in ${run.city.toLowerCase()}`)
  if (t.status === 'void') return reject('void', 'this ticket was cancelled')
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

/** a scan made by mistake: the ticket can be used again. Door staff can undo for ten minutes; managers any time. */
export async function undoScan(db: Db, orgId: string, ticketId: string, o: { now: Date; staffId: string | null; manager: boolean }): Promise<ScanTicket> {
  const t = await db.one<Row>(sql`${TICKET} where t.org_id = ${orgId} and t.id = ${ticketId}`)
  if (!t) throw notFound('that ticket does not exist')
  if (t.status !== 'used') throw conflict('not_used', 'that ticket has not been used')
  if (!o.manager && t.used_at && o.now.getTime() - t.used_at.getTime() > 10 * 60_000) throw conflict('too_late', 'only a manager can undo a scan after ten minutes')
  await db.run(sql`update tickets set status = 'valid', used_at = null, used_by = null where id = ${t.id} and status = 'used'`)
  await log(db, orgId, t.run_id, t.id, t.code, 'undone', o.staffId)
  return scanTicketView({ ...t, status: 'valid', used_at: null, used_by: null, used_by_name: null })
}
