import type { Access, L, OrderView } from '../../shared/api'
import type { DoorBoard, DoorCount, DoorFind, DoorFoundOrder, DoorScan, DoorSlot, DoorUndone } from '../../shared/api-door'
import type { ScanResult, ScanTicket } from '../../shared/api-staff'
import { codeFromScan } from '../../shared/codes'
import { sql, type Sql } from '../db/index'
import { actorOf, audit } from '../domain/audit'
import { runById, slotTimesOn, ticketTypesOf, type RunRow } from '../domain/catalog'
import { scanTicket, scanTicketView, undoScan } from '../domain/door'
import { countedTickets } from '../domain/orders'
import { bad, ROLE_LEVEL, route, z, zId, type Ctx, type Route } from '../lib/http'
import { addDays, isDate, minutesOf, utcToZoned, zonedToUtc } from '../lib/tz'

// The door: scanning tickets in, and what staff at the entrance need to see while they do.
// A ticket is only ever marked used by scanTicket (server/domain/door.ts); everything else here reads.

const MOST_ORDERS = 20
const MOST_SCANS = 25

/** the run in ?run_id=…, which must be one of this company's */
async function doorRun(c: Ctx): Promise<RunRow> {
  const id = zId.safeParse(c.query('run_id'))
  if (!id.success) throw bad('invalid', 'say which exhibition this door is for')
  return runById(c.db, c.orgId, id.data)
}

type TicketRow = Parameters<typeof scanTicketView>[0]
/** tickets the way a scan answers with them: with the order number, the partner and who let them in */
const TICKETS = sql`select t.*, o.number as order_number, p.name as partner_name, s.name as used_by_name
  from tickets t left join orders o on o.id = t.order_id left join partners p on p.id = t.partner_id left join staff s on s.id = t.used_by`

/** "guest@example.com" → "g•••@example.com": enough to tell two guests apart at the door, not enough to copy down */
const emailHint = (email: string | null): string | null => {
  const at = email ? email.lastIndexOf('@') : -1
  return at > 0 ? `${email!.slice(0, 1)}•••${email!.slice(at)}` : null
}

const add = (a: DoorCount, b: { booked: number; inside: number }): DoorCount => ({ booked: a.booked + b.booked, inside: a.inside + b.inside })

// names are compared without capitals or accents, so "garcia" finds García
const ACCENTED = 'áàâäãåéèêëíìîïóòôöõúùûüñç'
const PLAIN = 'aaaaaaeeeeiiiiooooouuuunc'
const plain = (text: string): string => text.toLowerCase().replace(/./g, ch => PLAIN[ACCENTED.indexOf(ch)] ?? ch)
const plainSql = (column: Sql): Sql => sql`translate(lower(coalesce(${column}, '')), ${ACCENTED}, ${PLAIN})`

export const doorRoutes: Route[] = [
  route('POST', '/api/door/scan', 'door', async (c): Promise<ScanResult> => {
    const input = await c.body(z.object({ code: z.string().trim().min(1, 'scan or type a code').max(600), run_id: zId, confirm: z.boolean().optional() }))
    await runById(c.db, c.orgId, input.run_id)
    const out = await scanTicket(c.db, c.orgId, input, { now: c.now, staffId: c.staff!.id, practice: c.config.practice })
    // every scan is in the door's own log (checkins). Letting someone in against a warning is a decision a person made, so it is also in the audit log.
    if (input.confirm && out.result === 'ok' && out.ticket) {
      const last = await c.db.one<{ result: string }>(sql`select result from checkins where org_id = ${c.orgId} and ticket_id = ${out.ticket.id} order by at desc, ctid desc limit 1`)
      if (last?.result.startsWith('admitted_')) await audit(c.db, actorOf(c), 'ticket.admitted_anyway', 'ticket', out.ticket.id, { why: last.result.slice('admitted_'.length), order: out.ticket.order_number, run_id: input.run_id })
    }
    return out
  }),

  route('POST', '/api/door/undo', 'door', async (c): Promise<DoorUndone> => {
    const { ticket_id } = await c.body(z.object({ ticket_id: zId }))
    const manager = ROLE_LEVEL[c.staff!.role] >= ROLE_LEVEL.manager
    const ticket = await undoScan(c.db, c.orgId, ticket_id, { now: c.now, staffId: c.staff!.id, manager })
    await audit(c.db, actorOf(c), 'ticket.scan_undone', 'ticket', ticket.id, { order: ticket.order_number })
    return { ticket }
  }),

  route('GET', '/api/door/board', 'door', async (c): Promise<DoorBoard> => {
    const run = await doorRun(c)
    const here = utcToZoned(c.now, run.timezone)
    const date = c.query('date') ?? here.date
    if (!isDate(date) || addDays(date, 0) !== date) throw bad('invalid', 'use a date like 2027-01-15')
    const dayStart = zonedToUtc(date, '00:00', run.timezone)
    const dayEnd = zonedToUtc(addDays(date, 1), '00:00', run.timezone)

    const [types, booked, used, scans] = await Promise.all([
      ticketTypesOf(c.db, run.id),
      // everyone with a ticket for this date that is not cancelled, by entry time; day tickets have no time
      c.db.query<{ access: 'timed' | 'day'; time: string; booked: number; inside: number }>(sql`
        select t.access, coalesce(t.visit_time, '') as time, sum(t.admits)::int as booked,
               coalesce(sum(t.admits) filter (where t.status = 'used'), 0)::int as inside
        from tickets t
        where t.org_id = ${c.orgId} and t.run_id = ${run.id} and t.visit_date = ${date} and t.status in ('valid', 'used') and t.access in ('timed', 'day') ${countedTickets(c.config.practice)}
        group by t.access, coalesce(t.visit_time, '')`),
      // everyone let in during this day at the venue, whatever their ticket was for
      c.db.one<{ everyone: number; open_in: number; other_in: number }>(sql`
        select coalesce(sum(t.admits), 0)::int as everyone,
               coalesce(sum(t.admits) filter (where t.access = 'open' or t.visit_date is null), 0)::int as open_in,
               coalesce(sum(t.admits) filter (where t.access <> 'open' and t.visit_date is not null and t.visit_date <> ${date}), 0)::int as other_in
        from tickets t
        where t.org_id = ${c.orgId} and t.run_id = ${run.id} and t.status = 'used' and t.used_at >= ${dayStart}::timestamptz and t.used_at < ${dayEnd}::timestamptz ${countedTickets(c.config.practice)}`),
      c.db.query<{ id: string; at: Date; result: string; code: string; ticket_id: string | null; label: L | null; admits: number | null; ticket_status: ScanTicket['status'] | null; order_number: string | null; staff: string | null }>(sql`
        select k.id, k.at, k.result, k.code, k.ticket_id, t.label, t.admits, t.status as ticket_status, o.number as order_number, s.name as staff
        from checkins k
          left join tickets t on t.id = k.ticket_id and t.org_id = k.org_id
          left join orders o on o.id = t.order_id and o.org_id = k.org_id
          left join staff s on s.id = k.staff_id and s.org_id = k.org_id
        where k.org_id = ${c.orgId} and k.run_id = ${run.id}
        order by k.at desc, k.ctid desc limit ${MOST_SCANS}`),   // lines are only ever added, so of two in one moment the later one is the one written later
    ])

    const timed = new Map(booked.filter(r => r.access === 'timed' && r.time).map(r => [r.time, r]))
    // the day's own entry times, and any other time someone still holds a ticket for
    const times = new Set([...(types.some(t => t.access === 'timed') ? slotTimesOn(run, date) : []), ...timed.keys()])
    const slots: DoorSlot[] = [...times].sort().map(time => ({ time, booked: timed.get(time)?.booked ?? 0, inside: timed.get(time)?.inside ?? 0 }))
    const untimed = booked.filter(r => r.access === 'day' || !r.time).reduce(add, { booked: 0, inside: 0 })
    const openIn = used?.open_in ?? 0

    let current: DoorBoard['current'] = null
    if (date === here.date && slots.length) {
      const now = minutesOf(here.time)
      const begun = slots.filter(s => minutesOf(s.time) <= now)
      const last = begun.at(-1)
      const next = slots[begun.length]
      current = !last ? { time: next.time, state: 'next' }
        : now < minutesOf(last.time) + run.slot_minutes ? { time: last.time, state: 'now' }
        : next ? { time: next.time, state: 'next' } : { time: last.time, state: 'last' }
    }

    return {
      run_id: run.id, date, today: here.date, at: c.now.toISOString(), clock: here.time, slot_minutes: run.slot_minutes,
      slots,
      day: types.some(t => t.access === 'day') || untimed.booked ? untimed : null,
      open: types.some(t => t.access === 'open') || openIn ? { inside: openIn } : null,
      other: { inside: used?.other_in ?? 0 },
      // somebody with a ticket for any day, or for another one, is expected from the moment they come in: without them, more people could be in than were booked
      total: { booked: slots.reduce((n, s) => n + s.booked, 0) + untimed.booked + openIn + (used?.other_in ?? 0), inside: used?.everyone ?? 0 },
      current,
      scans: scans.map((k): DoorScan => {
        const when = utcToZoned(k.at, run.timezone)
        return {
          id: k.id, at: k.at.toISOString(), date: when.date, time: when.time, result: k.result, code: k.ticket_id ? null : k.code.slice(0, 24),
          ticket_id: k.ticket_id, label: k.label, admits: k.admits, order_number: k.order_number, ticket_status: k.ticket_status, staff: k.staff,
        }
      }),
    }
  }),

  // for a guest with no code to show: their order by its number (with or without the dash), its own code or link, their name or their email
  // a POST, so that the name or email being looked for never sits in an address (addresses are kept in server logs)
  route('POST', '/api/door/find', 'door', async (c): Promise<DoorFind> => {
    const input = await c.body(z.object({ run_id: z.string().max(64).optional(), q: z.string().max(300).optional() }))
    const id = zId.safeParse(input.run_id)
    if (!id.success) throw bad('invalid', 'say which exhibition this door is for')
    const run = await runById(c.db, c.orgId, id.data)
    const q = (input.q ?? '').trim().slice(0, 120)
    if (q.length < 2) throw bad('too_short', 'type at least two letters or numbers')
    const today = utcToZoned(c.now, run.timezone).date
    const words = plain(q).split(/\s+/).filter(Boolean).slice(0, 5)
    const packed = q.toUpperCase().replace(/[\s-]/g, '')
    const email = q.toLowerCase().replace(/\s+/g, '')
    /** every word is somewhere in the name, so "smith ann" finds Ann Smith */
    const named = (column: Sql): Sql => sql`(${sql.join(words.map(w => sql`strpos(${plainSql(column)}, ${w}) > 0`), sql` and `)})`
    const match: Sql[] = [named(sql`o.buyer_name`)]
    if (/^[A-Z0-9]{4,8}$/.test(packed)) match.push(sql`strpos(replace(o.number, '-', ''), ${packed}) = 1`)
    // an email is matched whole, or by the whole part before the @ as the guest reads it out. Never by how it begins: asking for one more
    // letter at a time would spell out the address that the answer keeps to itself
    if (email.length >= 3) match.push(sql`${email} in (lower(o.buyer_email), split_part(lower(o.buyer_email), '@', 1))`)
    // the order's own code (the one for the photo booth), or a ticket's: typed here, either finds the order
    const code = codeFromScan(q)
    match.push(sql`o.token = ${code.toLowerCase()}`)
    const coded = /^[A-Z0-9]{16}$/.test(code)
    if (coded) match.push(sql`exists (select 1 from tickets t where t.org_id = ${c.orgId} and t.order_id = o.id and t.code = ${code})`)

    const orders = await c.db.query<{ id: string; number: string; status: OrderView['status']; buyer_name: string | null; buyer_email: string | null; access: Access | null; visit_date: string | null; visit_time: string | null }>(sql`
      select o.id, o.number, o.status, o.buyer_name, o.buyer_email, o.access, o.visit_date, o.visit_time
      from orders o
      where o.org_id = ${c.orgId} and o.run_id = ${run.id} and o.kind = 'tickets' and (${sql.join(match, sql` or `)})
      order by (o.status = 'paid') desc, coalesce(o.visit_date = ${today}, false) desc, o.created_at desc, o.id
      limit ${MOST_ORDERS + 1}`)
    const shown = orders.slice(0, MOST_ORDERS)
    const tickets = shown.length ? await c.db.query<TicketRow>(sql`${TICKETS}
      where t.org_id = ${c.orgId} and t.run_id = ${run.id} and t.order_id in ${sql.in(shown.map(o => o.id))}
      order by t.created_at, t.id`) : []
    const found: DoorFoundOrder[] = shown.map(o => ({
      id: o.id, number: o.number, status: o.status, buyer_name: o.buyer_name, email_hint: emailHint(o.buyer_email),
      access: o.access, visit_date: o.visit_date, visit_time: o.visit_time,
      tickets: tickets.filter(t => t.order_id === o.id).map(scanTicketView),
    }))

    // a partner's tickets (a city pass) have a name on them and no order
    const room = MOST_ORDERS - found.length
    const loose = await c.db.query<TicketRow>(sql`${TICKETS}
      where t.org_id = ${c.orgId} and t.run_id = ${run.id} and t.order_id is null and (${named(sql`t.holder_name`)}${coded ? sql` or t.code = ${code}` : sql``})
      order by (t.status = 'valid') desc, coalesce(t.visit_date = ${today}, false) desc, t.created_at desc, t.id
      limit ${room + 1}`)
    for (const t of loose.slice(0, room)) {
      found.push({ id: null, number: null, status: null, buyer_name: t.holder_name, email_hint: null, access: t.access, visit_date: t.visit_date, visit_time: t.visit_time, tickets: [scanTicketView(t)] })
    }
    return { orders: found, more: orders.length > MOST_ORDERS || loose.length > room }
  }, { name: 'door-find', max: 60, windowSec: 60 }),
]
