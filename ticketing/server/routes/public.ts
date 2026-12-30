import QRCode from 'qrcode'
import type { L, OrderView, PublicConfig, Quote, TicketPage } from '../../shared/api'
import type { Heard } from '../../shared/api-marketing'
import { codeFromScan } from '../../shared/codes'
import { wholeAddress } from '../../shared/format'
import { sql } from '../db/index'
import { actorOf, audit } from '../domain/audit'
import { calendarView, capacityOf, dayView, listRunCards, listShows, mustSell, publicRun, releaseExpiredHolds, runById, runDetail, showDetail, type RunRow } from '../domain/catalog'
import { findTickets, flushEmails, groupReceived, queueEmail } from '../domain/emails'
import { askHeard } from '../domain/heard'
import { guestMarketing, wordsKnown } from '../domain/marketing'
import { newsOfOrder, newsWithOrder } from '../domain/news'
import { buildQuote, cancelPending, countedOrders, createOrder, createVoucherOrder, moveOrder, noPayments, orderByToken, orderView, resendConfirmation, runSummary, settleOrder, ticketView, usableVoucher, visitStart, writeEmail, type Acting, type Channel, type NewOrder, type OrderRow, type Tender, type TicketRow } from '../domain/orders'
import { blurred, checkLimit, countTry, forgiveTry, mayWriteTo } from '../domain/ratelimit'
import { forgetVisit, sourceForOrder, writeSource, type OrderFrom } from '../domain/source'
import { bad, HttpError, notFound, route, z, zDate, zEmail, zId, zLocale, zName, zTime, type Ctx, type Limit, type Route } from '../lib/http'
import { newId, randomCode } from '../lib/ids'
import { todayIn } from '../lib/tz'
import { zArrival } from './marketing-public'

export const acting = (c: Ctx): Acting => ({ now: c.now, actor: actorOf(c).actor, staffId: c.staff?.id ?? null, deviceId: c.device?.id ?? null, baseUrl: c.baseUrl, practice: c.config.practice, holdMinutes: c.config.holdMinutes, orgId: c.orgId })
/** orders started from one address. A venue's guest wifi is one address for everyone in the queue, so every limit here lets 25 families buy within ten minutes;
 *  what stops places being held for nothing is that an unpaid order lets its places go after a few minutes, and startOnline below. */
const ORDERS = { name: 'order', max: 60, windowSec: 600 }
/** what can be kept without paying: orders of one buyer for one run, and places of one entry time, day or open ticket limit from one internet address:
 *  half of them, and always this many */
const UNPAID_ORDERS = 3, UNPAID_PLACES = 20
/** gift voucher codes that turned out to be wrong */
const WRONG_VOUCHERS = { name: 'voucher', max: 30, windowSec: 600 }
/** how many emails guests can have sent in a day. Each kind has a count of its own, so that one never uses up another, and what staff send is not counted */
const mails = (kind: string, max: number): Limit => ({ name: `mail-${kind}`, max, windowSec: 86_400 })
/** to one address: about orders nobody paid for, about group requests, and because somebody asked for the tickets of that address */
const FREE_MAILS = mails('free', 30), GROUP_MAILS = mails('group', 10), FIND_MAILS = mails('find', 10)
/** about one order, for whoever has its link: tickets sent again, and bookings moved */
const ORDER_MAILS = mails('order', 10)
/** a kiosk sends its key with the same requests guests make */
const channelOf = (c: Ctx): Channel => (c.device?.kind === 'kiosk' ? 'kiosk' : 'online')

/** an order as its own page shows it. Once it is paid there are two more things on it: whether the buyer gets news, and "how did you hear about this exhibition?" */
async function guestOrder(c: Ctx, order: OrderRow): Promise<OrderView> {
  let view = await orderView(c.db, order, { now: c.now, practice: c.config.practice })
  // nobody paid for what was given free of charge, so nothing of it is refunded: it is simply cancelled
  if (view.payments.some(p => p.provider === 'comp')) view = { ...view, refunded: 0, payments: view.payments.filter(p => p.kind === 'charge') }
  if (order.status !== 'paid') return view
  const [news, ask_heard, said] = await Promise.all([
    newsOfOrder(c.db, order), askHeard(c.db, order, c.now),
    c.db.one<{ heard: Heard | null }>(sql`select heard from order_sources where order_id = ${order.id} and org_id = ${order.org_id}`),
  ])
  return { ...view, ...(news ? { news } : {}), ask_heard, heard: said?.heard ?? null }
}

/** the run somebody wants to buy for: one that guests and kiosks cannot buy for is refused, whatever the page still shows */
async function sellingRun(c: Ctx, slug: string): Promise<RunRow> {
  const run = await publicRun(c, slug)
  await mustSell(c.db, run, c.now)
  return run
}

/** a kiosk stands at the door and sells for today */
function refuseOtherDays(c: Ctx, run: RunRow, input: { access: string; date?: string }): void {
  if (channelOf(c) === 'kiosk' && input.access !== 'open' && input.date && input.date !== todayIn(run.timezone, c.now)) throw bad('today_only', 'a kiosk sells tickets for today only')
}

/**
 * An order from the website keeps its places before anybody has paid, so there is a limit to what one visitor can keep: a buyer who starts one order too many
 * for a run gives up the oldest, and one internet address keeps only a share of an entry time. A kiosk and the box office are not held to it: they stand at the venue.
 * came: where the buyer came from. news: the words he or she said yes to. Both are written with the order or not at all.
 */
async function startOnline(c: Ctx, run: RunRow, input: NewOrder, came: OrderFrom, news: string | undefined): Promise<OrderRow> {
  const from = await blurred(c.db, c.ip)
  return c.db.tx(async tx => {
    // one at a time for an address: orders started at the same moment would not see each other
    await tx.run(sql`select pg_advisory_xact_lock(hashtext(${`held:${from}`}))`)
    // only what this address itself keeps: whoever types a guest's email somewhere else can take nothing away from that guest
    const unpaid = sql`org_id = ${c.orgId} and held_from = ${from} and status = 'pending' and hold_expires_at >= ${c.now}`
    const tooOld = await tx.query<{ id: string }>(sql`select id from orders where ${unpaid} and run_id = ${run.id} and lower(buyer_email) = ${input.buyer.email ?? ''}
      order by created_at desc, id desc offset ${UNPAID_ORDERS - 1}`)
    // lapsed orders first, as wherever places are taken: two guests who let go in a different order would wait for each other
    if (tooOld.length) await releaseExpiredHolds(tx, run.id, c.now)
    for (const old of tooOld) await cancelPending(tx, old.id)
    const order = await createOrder(tx, run, input, { ...acting(c), channel: 'online' })
    await tx.run(sql`update orders set held_from = ${from} where id = ${order.id}`)
    const slot = await tx.one<{ kind: 'slot' | 'day' | 'open'; capacity_override: number | null; held: number }>(sql`
      select kind, capacity_override, (select sum(places)::int from orders where ${unpaid} and slot_id = slots.id) as held from slots where id = ${order.slot_id}`)
    // refusing undoes everything above: no order, no places, and nothing given up for it
    if (slot && slot.held > Math.max(UNPAID_PLACES, Math.floor((slot.capacity_override ?? capacityOf(run, slot.kind)) / 2))) {
      throw new HttpError(429, 'held_limit', 'many tickets for that time are waiting to be paid for from this internet connection: choose another time, or try again in a few minutes')
    }
    await writeSource(tx, c.orgId, order.id, came)
    if (news && order.buyer_email) await newsWithOrder(tx, { orgId: c.orgId, orderId: order.id, runId: run.id, email: order.buyer_email, locale: order.locale, wordsId: news, practice: c.config.practice })
    return order
  })
}

/**
 * Whether an email to an address somebody only typed may really go out: so many a day to one address, and to so many people from one visitor.
 * Where nothing is ever sent there is nothing to limit. A kiosk is everybody's, so it is not held to a number of people.
 */
async function mayMail(c: Ctx, to: string, limit: Limit): Promise<boolean> {
  if (c.config.email.provider === 'outbox') return true
  return (channelOf(c) === 'kiosk' || await mayWriteTo(c.db, c.ip, to)) && await countTry(c.db, limit, await blurred(c.db, to)) <= limit.max
}
/**
 * Whether the email about an order goes over the limit. That never stops the order: the email is then only kept, and the order's page shows all that is in it.
 * One that was paid for always sends what it has to. One that was not (the pretend card, or nothing to pay) can be had in anybody's name for the asking.
 */
async function mailsOver(c: Ctx, order: OrderRow): Promise<boolean> {
  const free = order.total === 0 || (order.status === 'paid' ? order.practice : c.config.practice)
  return free && !!order.buyer_email && !await mayMail(c, order.buyer_email, FREE_MAILS)
}
const mailLimit = () => new HttpError(429, 'mail_limit', 'no more emails can be sent to that address today: please try again tomorrow, or ask at the box office')

const zQty = z.array(z.object({ id: zId, qty: z.number().int().min(0).max(600) })).max(30)
const zQuote = z.object({ run: z.string().min(1).max(120), access: z.enum(['timed', 'day', 'open']), date: zDate.optional(), time: zTime.optional(), tickets: zQty, addons: zQty.default([]), promo: z.string().max(40).optional() })
const zBuyer = z.object({ name: zName, email: zEmail, phone: z.string().trim().max(40).optional() })
/** at a kiosk a guest may walk away with the tickets on the screen and give no name or address at all */
const zWalkUp = z.object({ name: zName.optional(), email: zEmail.optional(), phone: z.string().trim().max(40).optional() }).default({})

/** what the store says about this visit. Like the news box it is no reason to refuse an order, so anything odd counts as not said */
const VISIT = { straight: z.boolean().optional().catch(undefined), arrival: zArrival.optional().catch(undefined) }

export const publicRoutes: Route[] = [
  // the same for everybody but for its last part, which knows what this browser has answered
  route('GET', '/api/config', 'public', async (c): Promise<PublicConfig> => {
    const marketing = await guestMarketing(c)
    forgetVisit(c)
    return { org: marketing.company.name, practice: c.config.practice, mail: c.config.email.provider !== 'outbox', hold_minutes: c.config.holdMinutes, ...marketing }
  }),

  // a show with all its cities, and one page for it: the slug is the show's own or that of one of its cities
  route('GET', '/api/shows', 'public', c => listShows(c.db, c.orgId, c.now)),
  route('GET', '/api/shows/:slug', 'public', c => showDetail(c.db, c.orgId, c.params.slug, c.now)),
  route('GET', '/api/runs', 'public', c => listRunCards(c.db, c.orgId, c.now)),
  route('GET', '/api/runs/:slug', 'public', async c => runDetail(c.db, await publicRun(c, c.params.slug, { coming: true }), c.now)),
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
    const run = await sellingRun(c, input.run)
    refuseOtherDays(c, run, input)
    const q = await buildQuote(c.db, run, input, { channel: channelOf(c), now: c.now })
    return { pricing: q.pricing, promo_problem: q.promo_problem }
  }, { name: 'quote', max: 900, windowSec: 600 }),

  route('POST', '/api/orders', 'public', async c => {
    const input = await c.body(zQuote.extend({ buyer: channelOf(c) === 'kiosk' ? zWalkUp : zBuyer, locale: zLocale, news: z.string().max(64).optional().catch(undefined), ...VISIT, expect_total: z.number().int().min(0).max(2_000_000_000).optional() }))
    const run = await sellingRun(c, input.run)
    refuseOtherDays(c, run, input)
    if (channelOf(c) !== 'online') return guestOrder(c, await createOrder(c.db, run, input, { ...acting(c), channel: channelOf(c) }))
    // a yes counts for words of ours that we still hold; anything else is no yes
    const news = input.news && await wordsKnown(c.db, c.orgId, 'news', input.news) ? input.news : undefined
    return guestOrder(c, await startOnline(c, run, { ...input, marketing: !!news }, await sourceForOrder(c, run.country, input), news))
  }, ORDERS),

  route('POST', '/api/voucher-orders', 'public', async c => {
    const input = await c.body(z.object({ run: z.string().min(1).max(120), amount: z.number().int().positive(), buyer: zBuyer, locale: zLocale, recipient_name: zName, recipient_email: zEmail, message: z.string().trim().max(500).optional(), ...VISIT }))
    const run = await sellingRun(c, input.run)
    const came = channelOf(c) === 'online' ? await sourceForOrder(c, run.country, input) : null
    return guestOrder(c, await c.db.tx(async tx => {
      const order = await createVoucherOrder(tx, run, input, { ...acting(c), channel: channelOf(c) })
      if (came) await writeSource(tx, c.orgId, order.id, came)
      return order
    }))
  }, ORDERS),

  route('GET', '/api/orders/:token', 'public', async c => guestOrder(c, await orderByToken(c.db, c.orgId, c.params.token))),

  route('POST', '/api/orders/:token/pay', 'public', async c => {
    const input = await c.body(z.object({ outcome: z.enum(['approve', 'decline']), vouchers: z.array(z.string().max(40)).max(5).optional() }))
    const order = await orderByToken(c.db, c.orgId, c.params.token)
    // the only card there is for now is the pretend one; a real payment company plugs in here. The email that takes a gift voucher to somebody else,
    // which practice mode only keeps, is then to be asked of mayMail like every other one to an address that was only typed
    if (!c.config.practice && order.total > 0) throw noPayments()
    if (c.config.practice && input.outcome === 'decline') {
      if (order.status === 'pending') {
        await c.db.run(sql`insert into payments (id, org_id, order_id, kind, provider, amount, currency, status) values (${newId('pay')}, ${order.org_id}, ${order.id}, 'charge', 'practice', ${order.total}, ${order.currency}, 'failed')`)
      }
      throw new HttpError(402, 'declined', 'the practice card was declined: nothing was charged')
    }
    const unpaid = order.status === 'pending' || order.status === 'expired'
    // whoever is paying keeps the places for these minutes, also when the sale is stopped in them. After that it is a new sale, and there has to be one
    if (order.status === 'expired' || (order.status === 'pending' && order.hold_expires_at! < c.now)) await mustSell(c.db, await runById(c.db, order.org_id, order.run_id), c.now)
    if (order.kind === 'voucher' && unpaid && input.vouchers?.length) throw bad('voucher_for_voucher', 'a gift voucher cannot be paid for with another gift voucher')
    const tenders: Tender[] = (input.vouchers ?? []).map(code => ({ provider: 'voucher', voucher_code: code }))
    if (c.config.practice) tenders.push({ provider: 'practice' })
    const paid = await settleOrder(c.db, order.id, tenders, { ...acting(c), keepMail: unpaid && await mailsOver(c, order) })
    await flushEmails(c.db, c.config)
    return guestOrder(c, paid)
  }, { name: 'pay', max: 120, windowSec: 600 }),

  route('POST', '/api/orders/:token/cancel', 'public', async c => {
    const order = await orderByToken(c.db, c.orgId, c.params.token)
    await cancelPending(c.db, order.id)
    return guestOrder(c, await orderByToken(c.db, c.orgId, c.params.token))
  }),

  route('POST', '/api/orders/:token/move', 'public', async c => {
    const to = await c.body(z.object({ date: zDate, time: zTime.optional() }))
    const order = await orderByToken(c.db, c.orgId, c.params.token)
    const keepMail = await countTry(c.db, ORDER_MAILS, order.id) > ORDER_MAILS.max || await mailsOver(c, order)
    const moved = await moveOrder(c.db, order.id, to, { ...acting(c), byStaff: false, keepMail })
    await flushEmails(c.db, c.config)
    return guestOrder(c, moved)
  }, { name: 'move', max: 60, windowSec: 600 }),

  route('POST', '/api/orders/:token/resend', 'public', async c => {
    const order = await orderByToken(c.db, c.orgId, c.params.token)
    await checkLimit(c.db, { name: 'resend', max: 3, windowSec: 3600 }, order.id)
    // here the email is all there is to it, so a guest who gets none is told
    if (await countTry(c.db, ORDER_MAILS, order.id) > ORDER_MAILS.max || await mailsOver(c, order)) throw mailLimit()
    await resendConfirmation(c.db, order, acting(c))
    await flushEmails(c.db, c.config)
    return guestOrder(c, order)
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
      `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`, `SUMMARY:${esc(run.name)}`, `LOCATION:${esc(`${run.venue_name}, ${wholeAddress(run)}`)}`, `DESCRIPTION:${esc(`${order.number} · ${c.baseUrl}/o/${order.token}`)}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')
    return new Response(ics, { headers: { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': `attachment; filename="${run.slug}.ics"`, 'cache-control': 'no-store' } })
  }),

  // asking never says whether an address has bookings: the answer is always the same, the email tells the rest
  route('POST', '/api/find', 'public', async c => {
    const { email, locale } = await c.body(z.object({ email: zEmail, locale: zLocale }))
    const who = await blurred(c.db, email)
    await checkLimit(c.db, { name: 'find-to', max: 3, windowSec: 3600 }, who)
    if (await countTry(c.db, FIND_MAILS, who) > FIND_MAILS.max) throw mailLimit()
    const orders = await c.db.query<{ number: string; token: string; exhibition: string; city: string | null; visit_date: string | null }>(sql`
      select o.number, o.token, e.name as exhibition, case when o.kind <> 'voucher' then v.city end as city, o.visit_date
      from orders o join runs r on r.id = o.run_id join exhibitions e on e.id = r.exhibition_id join venues v on v.id = r.venue_id
      where o.org_id = ${c.orgId} and lower(o.buyer_email) = ${email} and o.status = 'paid' and o.created_at > now() - interval '400 days' ${countedOrders(c.config.practice)}
      order by o.created_at desc limit 20`)
    // against the visitor only tries that found nothing count. Over that limit no email is made, but nothing is refused either: that would tell the addresses with bookings from the others
    if (orders.length || await mayWriteTo(c.db, c.ip, email)) await queueEmail(c.db, c.orgId, findTickets(email, locale, orders, c.baseUrl, c.config.practice))
    await flushEmails(c.db, c.config)
    return { ok: true }
  }, { name: 'find', max: 60, windowSec: 600 }),

  route('GET', '/api/tickets/:code', 'public', async (c): Promise<TicketPage> => {
    const t = await c.db.one<TicketRow & { order_number: string | null; order_practice: boolean | null }>(sql`select t.*, o.number as order_number, o.practice as order_practice from tickets t left join orders o on o.id = t.order_id where t.org_id = ${c.orgId} and t.code = ${codeFromScan(c.params.code)}`)
    if (!t) throw notFound('we could not find that ticket')
    return { ticket: ticketView(t), order_number: t.order_number, run: runSummary(await runById(c.db, c.orgId, t.run_id)), practice: c.config.practice || !!t.order_practice, practice_over: !c.config.practice && !!t.order_practice }
  }, { name: 'ticket', max: 120, windowSec: 60 }),

  route('GET', '/api/tickets/:code/qr.png', 'public', async c => {
    const code = codeFromScan(c.params.code)
    if (!/^[A-Z0-9-]{6,64}$/.test(code)) throw notFound()
    const png = await QRCode.toBuffer(`${c.baseUrl}/t/${code}`, { type: 'png', width: 264, margin: 1, errorCorrectionLevel: 'M' })
    return new Response(new Uint8Array(png), { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' } })
  }, { name: 'qr', max: 300, windowSec: 60 }),

  route('POST', '/api/vouchers/check', 'public', async c => {
    const { code, currency } = await c.body(z.object({ code: z.string().min(4).max(40), currency: z.string().length(3).optional() }))
    // only codes that turn out to be wrong count: a family with a handful of vouchers is not stopped, somebody who guesses is
    const who = c.device ? `device:${c.device.id}` : c.ip
    await checkLimit(c.db, WRONG_VOUCHERS, who)
    const v = await usableVoucher(c.db, c.orgId, code, currency ?? null, c.now, false, c.config.practice)
    await forgiveTry(c.db, WRONG_VOUCHERS, who)
    return { code: v.code, currency: v.currency, balance: v.balance }
  }),

  route('POST', '/api/groups', 'public', async c => {
    const g = await c.body(z.object({
      run: z.string().min(1).max(120), programme: z.string().min(1).max(64), group_name: zName, contact_name: zName, contact_email: zEmail, contact_phone: z.string().trim().max(40).optional(),
      size: z.number().int().min(1).max(2000), preferred_date: zDate.optional(), preferred_time: zTime.optional(), notes: z.string().trim().max(2000).optional(), locale: zLocale, ...VISIT,
    }))
    const run = await sellingRun(c, g.run)
    const programme = await c.db.one<{ id: string; kind: 'school' | 'group'; name: L; min_size: number; price_per_head: number }>(sql`select id, kind, name, min_size, price_per_head from programmes where run_id = ${run.id} and active and (id = ${g.programme} or code = ${g.programme})`)
    if (!programme) throw bad('unknown_programme', 'that programme is not offered')
    if (g.size < programme.min_size) throw bad('too_small', `this programme is for groups of ${programme.min_size} or more`, { size: `at least ${programme.min_size}` })
    const reference = `GRP-${randomCode(6)}`
    const id = newId('grp')
    // kept until staff make an order of it. By then nobody is on our pages who could be told about the sale, so that part is left out
    const came: OrderFrom | null = channelOf(c) === 'online' ? { ...await sourceForOrder(c, run.country, g), tell: null } : null
    await c.db.run(sql`insert into group_bookings (id, org_id, run_id, reference, programme_id, kind, group_name, contact_name, contact_email, contact_phone, size, locale, preferred_date, preferred_time, notes, price_per_head, came_from)
      values (${id}, ${c.orgId}, ${run.id}, ${reference}, ${programme.id}, ${programme.kind}, ${g.group_name}, ${g.contact_name}, ${g.contact_email}, ${g.contact_phone ?? null}, ${g.size}, ${g.locale}, ${g.preferred_date ?? null}, ${g.preferred_time ?? null}, ${g.notes ?? null}, ${programme.price_per_head}, ${came && sql.json(came)})`)
    // nobody has shown yet that this address is theirs, so what they typed as the group's name stays out of the email: it names the programme instead
    const kept = !await mayMail(c, g.contact_email, GROUP_MAILS)
    await c.db.tx(tx => writeEmail(tx, c.orgId, groupReceived({ reference, contact_email: g.contact_email, locale: g.locale, exhibition: run.name, place: `${run.venue_name}, ${run.city}`, size: g.size, group_name: programme.name[g.locale] }, c.config.practice), kept))
    await audit(c.db, actorOf(c), 'group.requested', 'group_booking', id, { reference, size: g.size })
    await flushEmails(c.db, c.config)
    return { ok: true, reference }
  }, { name: 'group', max: 6, windowSec: 3600 }),
]
