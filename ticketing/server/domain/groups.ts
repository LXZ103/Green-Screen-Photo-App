import type { Access, L, Locale } from '../../shared/api'
import { GROUP_STATUSES, type GroupConfirmInput, type GroupQuoteInput, type GroupStatus, type OpsGroup, type OpsGroupList, type OpsGroupRow } from '../../shared/api-ops'
import { clock, escapeHtml as h, longDate, moment } from '../../shared/format'
import { formatMoney } from '../../shared/money'
import { computePricing, MOST_MONEY } from '../../shared/pricing'
import { sql, type Db } from '../db/index'
import { bad, conflict, HttpError, notFound } from '../lib/http'
import { todayIn } from '../lib/tz'
import { audit } from './audit'
import { runById, ticketTypesOf, type RunRow, type TicketTypeRow } from './catalog'
import { queueEmail, type Mail } from './emails'
import { createOrder, settleOrder, type Acting } from './orders'

// Group and school bookings. A request arrives from the store; staff quote a price per person, then confirm it,
// which makes a real paid order with one ticket per person at the agreed price. Or they decline it, or cancel it.

type Who = { orgId: string; staffId?: string | null; actor: string }

interface GroupRow {
  id: string; reference: string; kind: 'school' | 'group'; status: GroupStatus; group_name: string; contact_name: string; contact_email: string; contact_phone: string | null
  size: number; locale: Locale; preferred_date: string | null; preferred_time: string | null; notes: string | null; price_per_head: number | null; staff_notes: string | null
  order_id: string | null; programme_id: string | null; run_id: string; created_at: Date; updated_at: Date
  run: string; city: string; currency: string; country: string
}
const GROUPS = sql`
  select g.id, g.reference, g.kind, g.status, g.group_name, g.contact_name, g.contact_email, g.contact_phone, g.size, g.locale, g.preferred_date, g.preferred_time,
         g.notes, g.price_per_head, g.staff_notes, g.order_id, g.programme_id, g.run_id, g.created_at, g.updated_at, e.name as run, v.city, v.currency, v.country
  from group_bookings g join runs r on r.id = g.run_id and r.org_id = g.org_id join venues v on v.id = r.venue_id join exhibitions e on e.id = r.exhibition_id`

const rowView = (g: GroupRow): OpsGroupRow => ({
  id: g.id, reference: g.reference, kind: g.kind, status: g.status, group_name: g.group_name, contact_name: g.contact_name, contact_email: g.contact_email,
  size: g.size, preferred_date: g.preferred_date, preferred_time: g.preferred_time, run_id: g.run_id, run: g.run, city: g.city, currency: g.currency, country: g.country,
  price_per_head: g.price_per_head, created_at: g.created_at.toISOString(), updated_at: g.updated_at.toISOString(),
})

/** requests by status, the newest first */
export async function listGroups(db: Db, orgId: string, status: GroupStatus | null): Promise<OpsGroupList> {
  const [rows, counted] = await Promise.all([
    db.query<GroupRow>(sql`${GROUPS} where g.org_id = ${orgId} ${status ? sql`and g.status = ${status}` : sql``} order by g.created_at desc, g.id limit 300`),
    db.query<{ status: GroupStatus; n: number }>(sql`select status, count(*)::int as n from group_bookings where org_id = ${orgId} group by status`),
  ])
  const counts = Object.fromEntries(GROUP_STATUSES.map(s => [s, counted.find(c => c.status === s)?.n ?? 0])) as Record<GroupStatus, number>
  return { rows: rows.map(rowView), counts }
}

/**
 * How a group is booked on a run: with entry times when the run has them, otherwise for the day, otherwise on open tickets.
 * The ticket is the cheapest single ticket of that kind; a group pays its agreed price per person whatever that ticket costs.
 */
async function groupTicket(db: Db, run: RunRow): Promise<{ access: Access; type: TicketTypeRow } | null> {
  const singles = (await ticketTypesOf(db, run.id)).filter(t => t.admits === 1)
  for (const access of ['timed', 'day', 'open'] as Access[]) {
    if (access === 'day' && !run.day_capacity) continue
    if (access === 'open' && !run.open_capacity) continue
    const of = singles.filter(t => t.access === access).sort((a, b) => a.price - b.price || a.sort - b.sort)
    if (of.length) return { access, type: of[0] }
  }
  return null
}

export async function getGroup(db: Db, orgId: string, id: string, now: Date): Promise<OpsGroup> {
  const g = await db.one<GroupRow>(sql`${GROUPS} where g.org_id = ${orgId} and g.id = ${id}`)
  if (!g) throw notFound('that group booking does not exist')
  const run = await runById(db, orgId, g.run_id)
  const [programme, pick, order] = await Promise.all([
    g.programme_id
      ? db.one<{ id: string; code: string; name: L; description: L; price_per_head: number; min_size: number }>(
          sql`select id, code, name, description, price_per_head, min_size from programmes where id = ${g.programme_id} and org_id = ${orgId}`)
      : undefined,
    groupTicket(db, run),
    g.order_id
      ? db.one<NonNullable<OpsGroup['order']>>(sql`
          select o.id, o.number, o.token, o.status, o.total, o.paid, o.refunded, o.visit_date, o.visit_time,
                 (select count(*)::int from tickets t where t.order_id = o.id and t.org_id = o.org_id and t.status <> 'void') as tickets,
                 (select p.provider from payments p where p.order_id = o.id and p.org_id = o.org_id and p.kind = 'charge' order by p.created_at limit 1) as provider
          from orders o where o.id = ${g.order_id} and o.org_id = ${orgId}`)
      : undefined,
  ])
  return {
    ...rowView(g), contact_phone: g.contact_phone, locale: g.locale, notes: g.notes, staff_notes: g.staff_notes,
    programme: programme ?? null, venue: run.venue_name, timezone: run.timezone, today: todayIn(run.timezone, now), starts_on: run.starts_on, ends_on: run.ends_on, tax: run.tax,
    booking: pick ? { access: pick.access, ticket: pick.type.name } : null,
    order: order ?? null,
  }
}

// ---- the quote email ----

const W = {
  practice: { en: 'Practice mode: this is an example. No real ticket was sold and no money moved.', es: 'Modo de práctica: esto es un ejemplo. No se vendió ninguna entrada real ni se movió dinero.' },
  subject: { en: 'Your group quote for', es: 'Tu presupuesto de grupo para' },
  heading: { en: 'Here is your quote', es: 'Aquí tienes tu presupuesto' },
  reference: { en: 'Your reference', es: 'Tu referencia' },
  exhibition: { en: 'Exhibition', es: 'Exposición' },
  people: { en: 'people', es: 'personas' },
  asked: { en: 'Date you asked for', es: 'Fecha solicitada' },
  each: { en: 'Price per person', es: 'Precio por persona' },
  total: { en: 'Total for', es: 'Total para' },
  includes: { en: 'includes', es: 'incluye' },
  next: { en: 'To go ahead, reply to this email with the date and time you would like. Nothing is booked until we confirm it.', es: 'Para seguir adelante, responde a este correo con la fecha y la hora que prefieras. Nada queda reservado hasta que lo confirmemos.' },
} satisfies Record<string, L>

const mailRow = (label: string, value: string) => `<tr><td style="padding:4px 16px 4px 0;color:#666;vertical-align:top">${h(label)}</td><td style="padding:4px 0;font-weight:600">${value}</td></tr>`

/** the same sum an order makes: no booking fee for a group, and the venue's tax */
const groupPricing = (run: RunRow, size: number, each: number) => computePricing({
  currency: run.currency, promo: null, tax: run.tax, fee: { per_ticket: run.fee_per_ticket, display: run.fee_display }, chargeFee: false,
  lines: [{ kind: 'ticket', id: 'group', code: 'group', name: { en: 'Group', es: 'Grupo' }, qty: size, unit: each, total: each * size, admits: 1 }],
})

/** a short quote for a group, in the contact's language. The same plain look as every other email (server/domain/emails.ts). */
export function groupQuote(g: { reference: string; contact_email: string; locale: Locale; group_name: string; size: number; preferred_date: string | null; preferred_time: string | null; price_per_head: number; message: string | null }, run: RunRow, practice: boolean): Mail {
  const L = g.locale
  const t = (key: keyof typeof W) => W[key][L]
  const money = (amount: number) => formatMoney(amount, run.currency, L, run.country)
  const pricing = groupPricing(run, g.size, g.price_per_head)
  const tax = pricing.tax > 0 ? `${t('includes')} ${money(pricing.tax)} ${pricing.tax_label[L] || pricing.tax_label.en}` : ''
  const when = g.preferred_date ? `${longDate(g.preferred_date, L)}${g.preferred_time ? ` · ${clock(g.preferred_time, L)}` : ''}` : ''
  const body = `<table style="font-size:15px;border-collapse:collapse">
${mailRow(t('reference'), h(g.reference))}
${mailRow(g.group_name, `${g.size} ${h(t('people'))}`)}
${mailRow(t('exhibition'), `${h(run.name)}<br><span style="font-weight:400;color:#666">${h(run.venue_name)}, ${h(run.city)}</span>`)}
${when ? mailRow(t('asked'), h(when)) : ''}
${mailRow(t('each'), h(money(g.price_per_head)))}
${mailRow(`${t('total')} ${g.size} ${t('people')}`, `${h(money(pricing.total))}${tax ? `<br><span style="font-weight:400;color:#666;font-size:13px">${h(tax)}</span>` : ''}`)}
</table>
${g.message ? `<p style="background:#f6f6f6;border-radius:14px;padding:14px 16px;margin:20px 0 0;white-space:pre-line">${h(g.message)}</p>` : ''}
<p style="color:#666;font-size:14px;margin:20px 0 0">${h(t('next'))}</p>`
  const html = `<!doctype html><html lang="${L}"><body style="margin:0;background:#f2f2f2;font-family:Poppins,'Helvetica Neue',Arial,sans-serif;color:#181818">
<div style="max-width:560px;margin:0 auto;padding:24px 16px">
${practice ? `<p style="background:#fff3cd;border-radius:12px;padding:10px 14px;font-size:13px;margin:0 0 12px">${h(t('practice'))}</p>` : ''}
<div style="background:#181818;color:#fff;border-radius:20px 20px 0 0;padding:20px 28px;font-weight:700;font-size:18px;letter-spacing:.02em">imagination station<span style="color:#e0153b">.</span> <span style="font-weight:400;opacity:.7">tickets</span></div>
<div style="background:#fff;border-radius:0 0 20px 20px;padding:28px">
<h1 style="font-size:22px;line-height:1.25;margin:0 0 16px">${h(t('heading'))}</h1>
${body}
</div></div></body></html>`
  const text = [
    t('heading'), `${t('reference')}: ${g.reference}`, `${g.group_name}: ${g.size} ${t('people')}`, `${t('exhibition')}: ${run.name}, ${run.venue_name}, ${run.city}`,
    when ? `${t('asked')}: ${when}` : '', `${t('each')}: ${money(g.price_per_head)}`, `${t('total')} ${g.size} ${t('people')}: ${money(pricing.total)}${tax ? ` (${tax})` : ''}`,
    g.message ?? '', t('next'),
  ].filter(Boolean).join('\n')
  return { to: g.contact_email, kind: 'group_quote', subject: `${t('subject')} ${run.name} · ${g.reference}`, html, text }
}

// ---- what staff do with a request ----

/** a line for the notes: when (the venue's own time), who, what. Written the way the order page writes its notes. */
const stamp = (now: Date, timezone: string, who: Who, what: string) => `${moment(now, timezone, 'en')} · ${who.actor}: ${what}`
const addNote = (before: string | null, line: string) => (before ? `${before}\n${line}` : line)

async function locked(db: Db, orgId: string, id: string): Promise<GroupRow> {
  // held still until the change is saved, so two people cannot answer the same request at once
  const lock = await db.one(sql`select id from group_bookings where id = ${id} and org_id = ${orgId} for update`)
  const g = lock ? await db.one<GroupRow>(sql`${GROUPS} where g.org_id = ${orgId} and g.id = ${id}`) : undefined
  if (!g) throw notFound('that group booking does not exist')
  return g
}
const settled = (g: GroupRow) => `this booking is already ${g.status}`

/** sets the price per person and tells the contact. A quote can be sent again with a new price until the booking is confirmed. */
export async function quoteGroup(db: Db, who: Who, id: string, input: GroupQuoteInput, o: { now: Date; practice: boolean }): Promise<void> {
  await db.tx(async tx => {
    const g = await locked(tx, who.orgId, id)
    if (g.status !== 'requested' && g.status !== 'quoted') throw conflict('settled', `${settled(g)}: it cannot be quoted again`)
    const run = await runById(tx, who.orgId, g.run_id)
    const { subtotal, total } = groupPricing(run, g.size, input.price_per_head)
    if (Math.max(subtotal, total) > MOST_MONEY) throw bad('too_much', `${g.size} people at that price is more money than one booking can hold: lower the price, or book them as two groups`)
    const notes = input.staff_notes?.trim() ? addNote(g.staff_notes, stamp(o.now, run.timezone, who, input.staff_notes.trim())) : g.staff_notes
    await tx.run(sql`update group_bookings set status = 'quoted', price_per_head = ${input.price_per_head}, staff_notes = ${notes}, updated_at = ${o.now} where id = ${g.id} and org_id = ${who.orgId}`)
    await queueEmail(tx, who.orgId, groupQuote({ ...g, price_per_head: input.price_per_head, message: input.message?.trim() || null }, run, o.practice))
    await audit(tx, who, 'group.quoted', 'group_booking', g.id, { reference: g.reference, price_per_head: input.price_per_head, was: g.price_per_head, currency: run.currency, size: g.size })
  })
}

/**
 * Confirms a booking: a real order for the group, paid the way staff say, with one ticket per person at the agreed price.
 * When there is no room, nothing at all changes.
 */
export async function confirmGroup(db: Db, who: Who, id: string, input: GroupConfirmInput, acting: Acting): Promise<void> {
  await db.tx(async tx => {
    const g = await locked(tx, who.orgId, id)
    if (g.status !== 'requested' && g.status !== 'quoted') throw conflict('settled', `${settled(g)}: it cannot be confirmed again`)
    if (g.price_per_head == null) throw conflict('no_price', 'set a price per person first: send a quote')
    const run = await runById(tx, who.orgId, g.run_id)
    const pick = await groupTicket(tx, run)
    if (!pick) throw conflict('no_ticket', 'this exhibition has no single ticket on sale to book a group on: add one first')
    const { access, type } = pick
    if (access !== 'open' && !input.date) throw bad('invalid', 'choose the date', { date: 'needed' })
    if (access === 'timed' && !input.time) throw bad('invalid', 'choose the entry time', { time: 'needed' })
    const date = access === 'open' ? undefined : input.date
    const time = access === 'timed' ? input.time : undefined
    const when = access === 'timed' ? `at ${clock(time!, 'en')} on ${longDate(date!, 'en').toLowerCase()}` : access === 'day' ? `on ${longDate(date!, 'en').toLowerCase()}` : 'on open tickets'

    let order
    try {
      order = await createOrder(tx, run, {
        run: run.slug, access, date, time, tickets: [{ id: type.id, qty: input.size }], addons: [],
        buyer: { name: g.contact_name, email: g.contact_email, phone: g.contact_phone ?? undefined }, locale: g.locale,
        notes: stamp(acting.now, run.timezone, who, `group booking ${g.reference}: ${g.group_name}`),
      }, { ...acting, channel: 'group', perHead: g.price_per_head, groupBookingId: g.id })
    } catch (e) {
      if (e instanceof HttpError && e.code === 'sold_out') throw conflict('no_room', `there are not enough places for ${input.size} people ${when}. nothing was booked: choose another time or a smaller number`)
      throw e
    }
    const paid = await settleOrder(tx, order.id, [{ provider: input.pay, reference: input.reference?.trim() || g.reference }], acting)
    await tx.run(sql`update group_bookings set status = 'confirmed', order_id = ${paid.id}, size = ${input.size}, updated_at = ${acting.now} where id = ${g.id} and org_id = ${who.orgId}`)
    await audit(tx, who, 'group.confirmed', 'group_booking', g.id, {
      reference: g.reference, order: paid.number, size: input.size, asked_for: g.size, price_per_head: g.price_per_head, total: paid.total, currency: run.currency, pay: input.pay, date: date ?? null, time: time ?? null,
    })
  })
}

/**
 * Declines a request, or cancels a booking, with a note saying why.
 * Cancelling a confirmed booking leaves its order as it is: the tickets stay valid and no money goes back until the order itself is refunded.
 */
export async function closeGroup(db: Db, who: Who, id: string, to: 'declined' | 'cancelled', note: string, now: Date): Promise<void> {
  await db.tx(async tx => {
    const g = await locked(tx, who.orgId, id)
    const open = g.status === 'requested' || g.status === 'quoted'
    if (to === 'declined' && !open) throw conflict('settled', `${settled(g)}: it cannot be declined`)
    if (to === 'cancelled' && !open && g.status !== 'confirmed') throw conflict('settled', `${settled(g)}: it cannot be cancelled`)
    const run = await runById(tx, who.orgId, g.run_id)
    await tx.run(sql`update group_bookings set status = ${to}, staff_notes = ${addNote(g.staff_notes, stamp(now, run.timezone, who, `${to}: ${note}`))}, updated_at = ${now} where id = ${g.id} and org_id = ${who.orgId}`)
    await audit(tx, who, to === 'declined' ? 'group.declined' : 'group.cancelled', 'group_booking', g.id, { reference: g.reference, was: g.status, note, order_id: g.order_id })
  })
}
