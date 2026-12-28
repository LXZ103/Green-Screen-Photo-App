import QRCode from 'qrcode'
import type { PublicConfig, Quote, TicketPage } from '../../shared/api'
import { codeFromScan } from '../../shared/codes'
import { sql } from '../db/index'
import { actorOf, audit } from '../domain/audit'
import { calendarView, dayView, listRunCards, runById, runBySlug, runDetail, type RunRow } from '../domain/catalog'
import { findTickets, flushEmails, groupReceived, queueEmail } from '../domain/emails'
import { buildQuote, cancelPending, createOrder, createVoucherOrder, moveOrder, orderByToken, orderView, resendConfirmation, runSummary, settleOrder, ticketView, usableVoucher, visitStart, type Acting, type Channel, type TicketRow } from '../domain/orders'
import { checkLimit } from '../domain/ratelimit'
import { bad, forbidden, HttpError, notFound, route, z, zDate, zEmail, zId, zLocale, zName, zTime, type Ctx, type Route } from '../lib/http'
import { newId, randomCode } from '../lib/ids'

export const acting = (c: Ctx): Acting => ({ now: c.now, actor: actorOf(c).actor, staffId: c.staff?.id ?? null, deviceId: c.device?.id ?? null, baseUrl: c.baseUrl, practice: c.config.practice, holdMinutes: c.config.holdMinutes, orgId: c.orgId })
/** orders started from one address. A venue's guest wifi is one address for everyone in the queue, so this is generous;
 *  what stops places being held for nothing is that an unpaid order lets its places go after a few minutes. */
const ORDERS = { name: 'order', max: 60, windowSec: 600 }
/** a kiosk sends its key with the same requests guests make */
const channelOf = (c: Ctx): Channel => (c.device?.kind === 'kiosk' ? 'kiosk' : 'online')

/** the run a guest asked for; drafts do not exist as far as guests are concerned */
async function publicRun(c: Ctx, slug: string): Promise<RunRow> {
  const run = await runBySlug(c.db, c.orgId, slug)
  if (run.status === 'draft') throw notFound('there is no exhibition at that address')
  // a kiosk is set up for one exhibition and sells nothing else
  if (c.device?.kind === 'kiosk' && c.device.run_id && c.device.run_id !== run.id) throw forbidden('this kiosk sells another exhibition')
  return run
}

const zQty = z.array(z.object({ id: zId, qty: z.number().int().min(0).max(600) })).max(30)
const zQuote = z.object({ run: z.string().min(1).max(120), access: z.enum(['timed', 'day', 'open']), date: zDate.optional(), time: zTime.optional(), tickets: zQty, addons: zQty.default([]), promo: z.string().max(40).optional() })
const zBuyer = z.object({ name: zName, email: zEmail, phone: z.string().trim().max(40).optional() })
/** at a kiosk a guest may walk away with the tickets on the screen and give no name or address at all */
const zWalkUp = z.object({ name: zName.optional(), email: zEmail.optional(), phone: z.string().trim().max(40).optional() }).default({})

export const publicRoutes: Route[] = [
  route('GET', '/api/config', 'public', async (c): Promise<PublicConfig> => {
    const org = await c.db.one<{ name: string }>(sql`select name from orgs where id = ${c.orgId}`)
    return { org: org?.name ?? '', practice: c.config.practice, hold_minutes: c.config.holdMinutes }
  }),

  route('GET', '/api/runs', 'public', c => listRunCards(c.db, c.orgId, c.now)),
  route('GET', '/api/runs/:slug', 'public', async c => runDetail(c.db, await publicRun(c, c.params.slug), c.now)),
  route('GET', '/api/runs/:slug/calendar', 'public', async c => {
    const q = z.object({ access: z.enum(['timed', 'day', 'open']), month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }).safeParse({ access: c.query('access'), month: c.query('month') })
    if (!q.success) throw bad('invalid', 'say which month and which kind of ticket')
    return calendarView(c.db, await publicRun(c, c.params.slug), q.data.access, q.data.month, c.now)
  }),
  route('GET', '/api/runs/:slug/day', 'public', async c => {
    const date = zDate.safeParse(c.query('date'))
    if (!date.success) throw bad('invalid', 'say which date')
    // a kiosk stands at the door, so it is also shown the entry time that is running
    return dayView(c.db, await publicRun(c, c.params.slug), date.data, c.now, false, channelOf(c) === 'kiosk')
  }),

  route('POST', '/api/quote', 'public', async (c): Promise<Quote> => {
    const input = await c.body(zQuote)
    const q = await buildQuote(c.db, await publicRun(c, input.run), input, { channel: channelOf(c), now: c.now })
    return { pricing: q.pricing, promo_problem: q.promo_problem }
  }, { name: 'quote', max: 240, windowSec: 600 }),

  route('POST', '/api/orders', 'public', async c => {
    const input = await c.body(zQuote.extend({ buyer: channelOf(c) === 'kiosk' ? zWalkUp : zBuyer, locale: zLocale, marketing: z.boolean().optional() }))
    const run = await publicRun(c, input.run)
    const order = await createOrder(c.db, run, input, { ...acting(c), channel: channelOf(c) })
    return orderView(c.db, order, { now: c.now, practice: c.config.practice })
  }, ORDERS),

  route('POST', '/api/voucher-orders', 'public', async c => {
    const input = await c.body(z.object({ run: z.string().min(1).max(120), amount: z.number().int().positive(), buyer: zBuyer, locale: zLocale, recipient_name: zName, recipient_email: zEmail, message: z.string().trim().max(500).optional() }))
    const order = await createVoucherOrder(c.db, await publicRun(c, input.run), input, { ...acting(c), channel: channelOf(c) })
    return orderView(c.db, order, { now: c.now, practice: c.config.practice })
  }, ORDERS),

  route('GET', '/api/orders/:token', 'public', async c => orderView(c.db, await orderByToken(c.db, c.orgId, c.params.token), { now: c.now, practice: c.config.practice })),

  route('POST', '/api/orders/:token/pay', 'public', async c => {
    const input = await c.body(z.object({ outcome: z.enum(['approve', 'decline']), vouchers: z.array(z.string().max(40)).max(5).optional() }))
    const order = await orderByToken(c.db, c.orgId, c.params.token)
    // the only card there is for now is the pretend one; a real payment company plugs in here
    if (!c.config.practice) throw new HttpError(501, 'no_payments', 'card payments are not set up yet')
    if (input.outcome === 'decline') {
      if (order.status === 'pending') {
        await c.db.run(sql`insert into payments (id, org_id, order_id, kind, provider, amount, currency, status) values (${newId('pay')}, ${order.org_id}, ${order.id}, 'charge', 'practice', ${order.total}, ${order.currency}, 'failed')`)
      }
      throw new HttpError(402, 'declined', 'the practice card was declined: nothing was charged')
    }
    const paid = await settleOrder(c.db, order.id, [...(input.vouchers ?? []).map(code => ({ provider: 'voucher' as const, voucher_code: code })), { provider: 'practice' as const }], acting(c))
    await flushEmails(c.db, c.config)
    return orderView(c.db, paid, { now: c.now, practice: c.config.practice })
  }, { name: 'pay', max: 40, windowSec: 600 }),

  route('POST', '/api/orders/:token/cancel', 'public', async c => {
    const order = await orderByToken(c.db, c.orgId, c.params.token)
    await cancelPending(c.db, order.id)
    return orderView(c.db, await orderByToken(c.db, c.orgId, c.params.token), { now: c.now, practice: c.config.practice })
  }),

  route('POST', '/api/orders/:token/move', 'public', async c => {
    const to = await c.body(z.object({ date: zDate, time: zTime.optional() }))
    const order = await orderByToken(c.db, c.orgId, c.params.token)
    const moved = await moveOrder(c.db, order.id, to, { ...acting(c), byStaff: false })
    await flushEmails(c.db, c.config)
    return orderView(c.db, moved, { now: c.now, practice: c.config.practice })
  }, { name: 'move', max: 20, windowSec: 600 }),

  route('POST', '/api/orders/:token/resend', 'public', async c => {
    const order = await orderByToken(c.db, c.orgId, c.params.token)
    await checkLimit(c.db, { name: 'resend', max: 3, windowSec: 3600 }, order.id)
    await resendConfirmation(c.db, order, acting(c))
    await flushEmails(c.db, c.config)
    return { ok: true }
  }),

  route('GET', '/api/orders/:token/calendar.ics', 'public', async c => {
    const order = await orderByToken(c.db, c.orgId, c.params.token)
    const run = await runById(c.db, order.org_id, order.run_id)
    const start = visitStart(order, run)
    if (order.status !== 'paid' || !start) throw notFound('this order has no date')
    const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, '')
    const esc = (s: string) => s.replace(/[\\;,]/g, m => '\\' + m).replace(/\n/g, '\\n')
    const end = new Date(start.getTime() + (order.visit_time ? run.duration_minutes : 8 * 60) * 60_000)
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//imagination station//tickets//EN', 'BEGIN:VEVENT', `UID:${order.number}@imagination-station`, `DTSTAMP:${stamp(c.now)}`,
      `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`, `SUMMARY:${esc(run.name)}`, `LOCATION:${esc(`${run.venue_name}, ${run.address}`)}`, `DESCRIPTION:${esc(`${order.number} · ${c.baseUrl}/o/${order.token}`)}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')
    return new Response(ics, { headers: { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': `attachment; filename="${run.slug}.ics"`, 'cache-control': 'no-store' } })
  }),

  // asking never says whether an address has bookings: the answer is always the same, the email tells the rest
  route('POST', '/api/find', 'public', async c => {
    const { email, locale } = await c.body(z.object({ email: zEmail, locale: zLocale }))
    await checkLimit(c.db, { name: 'find-to', max: 3, windowSec: 3600 }, email)
    const orders = await c.db.query<{ number: string; token: string; exhibition: string; visit_date: string | null }>(sql`
      select o.number, o.token, e.name as exhibition, o.visit_date from orders o join runs r on r.id = o.run_id join exhibitions e on e.id = r.exhibition_id
      where o.org_id = ${c.orgId} and lower(o.buyer_email) = ${email} and o.status = 'paid' and o.created_at > now() - interval '400 days'
      order by o.created_at desc limit 20`)
    await queueEmail(c.db, c.orgId, findTickets(email, locale, orders, c.baseUrl, c.config.practice))
    await flushEmails(c.db, c.config)
    return { ok: true }
  }, { name: 'find', max: 6, windowSec: 3600 }),

  route('GET', '/api/tickets/:code', 'public', async (c): Promise<TicketPage> => {
    const t = await c.db.one<TicketRow & { order_number: string | null }>(sql`select t.*, o.number as order_number from tickets t left join orders o on o.id = t.order_id where t.org_id = ${c.orgId} and t.code = ${codeFromScan(c.params.code)}`)
    if (!t) throw notFound('we could not find that ticket')
    return { ticket: ticketView(t), order_number: t.order_number, run: runSummary(await runById(c.db, c.orgId, t.run_id)), practice: c.config.practice }
  }, { name: 'ticket', max: 120, windowSec: 60 }),

  route('GET', '/api/tickets/:code/qr.png', 'public', async c => {
    const code = codeFromScan(c.params.code)
    if (!/^[A-Z0-9-]{6,64}$/.test(code)) throw notFound()
    const png = await QRCode.toBuffer(`${c.baseUrl}/t/${code}`, { type: 'png', width: 264, margin: 1, errorCorrectionLevel: 'M' })
    return new Response(new Uint8Array(png), { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' } })
  }, { name: 'qr', max: 300, windowSec: 60 }),

  route('POST', '/api/vouchers/check', 'public', async c => {
    const { code, currency } = await c.body(z.object({ code: z.string().min(4).max(40), currency: z.string().length(3).optional() }))
    const v = await usableVoucher(c.db, c.orgId, code, currency ?? null, c.now)
    return { code: v.code, currency: v.currency, balance: v.balance }
  }, { name: 'voucher', max: 12, windowSec: 600 }),

  route('POST', '/api/groups', 'public', async c => {
    const g = await c.body(z.object({
      run: z.string().min(1).max(120), programme: z.string().min(1).max(64), group_name: zName, contact_name: zName, contact_email: zEmail, contact_phone: z.string().trim().max(40).optional(),
      size: z.number().int().min(1).max(2000), preferred_date: zDate.optional(), preferred_time: zTime.optional(), notes: z.string().trim().max(2000).optional(), locale: zLocale,
    }))
    const run = await publicRun(c, g.run)
    const programme = await c.db.one<{ id: string; kind: 'school' | 'group'; min_size: number; price_per_head: number }>(sql`select id, kind, min_size, price_per_head from programmes where run_id = ${run.id} and active and (id = ${g.programme} or code = ${g.programme})`)
    if (!programme) throw bad('unknown_programme', 'that programme is not offered')
    if (g.size < programme.min_size) throw bad('too_small', `this programme is for groups of ${programme.min_size} or more`, { size: `at least ${programme.min_size}` })
    const reference = `GRP-${randomCode(6)}`
    const id = newId('grp')
    await c.db.run(sql`insert into group_bookings (id, org_id, run_id, reference, programme_id, kind, group_name, contact_name, contact_email, contact_phone, size, locale, preferred_date, preferred_time, notes, price_per_head)
      values (${id}, ${c.orgId}, ${run.id}, ${reference}, ${programme.id}, ${programme.kind}, ${g.group_name}, ${g.contact_name}, ${g.contact_email}, ${g.contact_phone ?? null}, ${g.size}, ${g.locale}, ${g.preferred_date ?? null}, ${g.preferred_time ?? null}, ${g.notes ?? null}, ${programme.price_per_head})`)
    await queueEmail(c.db, c.orgId, groupReceived({ reference, contact_email: g.contact_email, locale: g.locale, exhibition: run.name, size: g.size, group_name: g.group_name }, c.config.practice))
    await audit(c.db, actorOf(c), 'group.requested', 'group_booking', id, { reference, size: g.size })
    await flushEmails(c.db, c.config)
    return { ok: true, reference }
  }, { name: 'group', max: 6, windowSec: 3600 }),
]
