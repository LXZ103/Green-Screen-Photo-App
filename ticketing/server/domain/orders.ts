import type { Access, Buyer, IncludedView, L, Locale, OrderView, PriceLine, Pricing, PromoProblem, QuoteInput, TicketView } from '../../shared/api'
import { computePricing, priceOn, type PromoRule } from '../../shared/pricing'
import { sql, type Db } from '../db/index'
import { bad, conflict, HttpError, notFound } from '../lib/http'
import { newId, newOrderNumber, newOrderToken, newTicketCode, newVoucherCode, tidyCode, voucherCodeFrom } from '../lib/ids'
import { minutesOf, utcToZoned, zonedToUtc } from '../lib/tz'
import { audit } from './audit'
import { addonsOf, capacityOf, hoursOn, lastEntryOn, releaseExpiredHolds, runById, slotTimesOn, ticketTypesOf, type RunRow } from './catalog'
import { orderConfirmation, orderMoved, orderRefunded, queueEmail, voucherGift, voucherReceipt, type MailOrder } from './emails'

export type Channel = 'online' | 'box_office' | 'kiosk' | 'group'
/** how an order is paid. practice = the pretend card; the rest are taken in person by staff. */
export type Provider = 'practice' | 'cash' | 'card_terminal' | 'comp' | 'invoice' | 'voucher'
export interface Tender { provider: Provider; amount?: number; voucher_code?: string; reference?: string; tendered?: number }

export interface OrderRow {
  id: string; org_id: string; run_id: string; number: string; token: string
  kind: 'tickets' | 'photos' | 'voucher'
  status: 'pending' | 'paid' | 'cancelled' | 'expired' | 'refunded'
  channel: Channel; locale: Locale; currency: string
  buyer_name: string | null; buyer_email: string | null; buyer_phone: string | null; marketing: boolean
  access: Access | null; slot_id: string | null; visit_date: string | null; visit_time: string | null; places: number
  subtotal: number; discount: number; fees: number; tax: number; total: number; pricing: Pricing
  promo_code_id: string | null; promo_code: string | null; paid: number; refunded: number
  hold_expires_at: Date | null; created_at: Date; paid_at: Date | null; closed_at: Date | null
  staff_id: string | null; device_id: string | null; group_booking_id: string | null; moved: number; notes: string | null
}
export interface ItemRow { id: string; order_id: string; kind: 'ticket' | 'addon' | 'voucher'; ref_id: string | null; code: string | null; name: L; qty: number; unit_price: number; total: number; admits: number; meta: any }
export interface TicketRow {
  id: string; org_id: string; run_id: string; order_id: string | null; order_item_id: string | null; ticket_type_id: string | null; code: string; label: L; admits: number
  access: Access; slot_id: string | null; visit_date: string | null; visit_time: string | null; status: 'valid' | 'used' | 'void'
  source: 'own' | 'partner'; partner_id: string | null; holder_name: string | null; used_at: Date | null; used_by: string | null; created_at: Date
}

/** who is acting, and the facts every money step needs */
export interface Acting {
  now: Date; actor: string; staffId?: string | null; deviceId?: string | null; baseUrl: string; practice: boolean; holdMinutes: number
  /** the company whoever is acting belongs to: with it, an order of another company does not exist */
  orgId?: string
}
/** the order being changed, locked until the change is done. It must be one of the acting company's. */
async function lockOrder(tx: Db, orderId: string, o: Pick<Acting, 'orgId'>): Promise<OrderRow> {
  const order = await tx.one<OrderRow>(sql`select * from orders where id = ${orderId} for update`)
  if (!order || (o.orgId && order.org_id !== o.orgId)) throw notFound('that order does not exist')
  return order
}
/**
 * Tickets made together carry the same time, so they are put the way the order lists what was bought
 * (every adult, then every child), the same every time they are shown.
 */
export function asBought<T extends { ticket_type_id: string | null; code: string }>(order: Pick<OrderRow, 'pricing'>, tickets: T[]): T[] {
  const lines = order.pricing?.lines ?? []
  const line = (typeId: string | null) => { const i = lines.findIndex(l => l.kind === 'ticket' && l.id === typeId); return i < 0 ? lines.length : i }
  return [...tickets].sort((a, b) => line(a.ticket_type_id) - line(b.ticket_type_id) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
}

const MOST: Record<Channel, number> = { online: 20, kiosk: 20, box_office: 80, group: 600 }
const isStaffSale = (c: Channel) => c === 'box_office' || c === 'group'
/** sold at the venue itself, where the buyer can walk straight in: the entry time that is running is still on sale there */
const isAtVenue = (c: Channel) => isStaffSale(c) || c === 'kiosk'

function merge(list: { id: string; qty: number }[]): { id: string; qty: number }[] {
  const m = new Map<string, number>()
  for (const x of list) if (x.qty > 0) m.set(x.id, (m.get(x.id) ?? 0) + x.qty)
  return [...m].map(([id, qty]) => ({ id, qty }))
}

interface PromoRow { id: string; run_id: string | null; code: string; label: L; kind: 'percent' | 'amount'; value: number; max_uses: number | null; used: number; starts_at: Date | null; ends_at: Date | null; active: boolean }

async function findPromo(db: Db, run: RunRow, code: string | undefined, hasTickets: boolean, now: Date): Promise<{ promo: PromoRow | null; problem: PromoProblem | null }> {
  if (!code || !tidyCode(code)) return { promo: null, problem: null }
  const p = await db.one<PromoRow>(sql`select id, run_id, code, label, kind, value, max_uses, used, starts_at, ends_at, active from promo_codes where org_id = ${run.org_id} and code = ${tidyCode(code)}`)
  const problem: PromoProblem | null = !p || !p.active ? 'unknown'
    : p.run_id && p.run_id !== run.id ? 'other_exhibition'
    : p.starts_at && p.starts_at > now ? 'not_yet'
    : p.ends_at && p.ends_at < now ? 'ended'
    : p.max_uses != null && p.used >= p.max_uses ? 'used_up'
    : !hasTickets ? 'no_tickets' : null
  return { promo: problem ? null : p!, problem }
}

export interface Quoted { pricing: Pricing; promo: PromoRow | null; promo_problem: PromoProblem | null; meta: Map<string, unknown> }

/**
 * Works out what an order costs and checks it is something that can be sold: real tickets of one kind, a real date and time.
 * It does not check that places are left: only taking the places can answer that.
 */
export async function buildQuote(db: Db, run: RunRow, input: QuoteInput, o: { channel: Channel; now: Date; perHead?: number }): Promise<Quoted> {
  const staff = isStaffSale(o.channel)
  const [types, addons] = await Promise.all([ticketTypesOf(db, run.id), addonsOf(db, run.id)])
  const lines: PriceLine[] = []
  const meta = new Map<string, unknown>()
  let count = 0
  for (const want of merge(input.tickets)) {
    const type = types.find(t => t.id === want.id)
    if (!type || (!staff && !type.online)) throw bad('unknown_ticket', 'one of those tickets is not on sale')
    if (type.access !== input.access) throw bad('mixed', 'those tickets cannot be booked together')
    const unit = o.perHead ?? priceOn(type, input.access === 'open' ? null : input.date, run.peak_dates)
    lines.push({ kind: 'ticket', id: type.id, code: type.code, name: type.name, qty: want.qty, unit, total: unit * want.qty, admits: type.admits, ...(type.includes.length ? { includes: type.includes.map(a => a.name) } : {}) })
    // what comes with the ticket is kept with the order: a later change in the back office leaves what was sold alone
    if (type.includes.length) meta.set(type.id, { includes: type.includes })
    count += want.qty
  }
  if (count > MOST[o.channel]) throw bad('too_many', `you can book up to ${MOST[o.channel]} tickets at once; for more, ask about group bookings`)
  for (const want of merge(input.addons)) {
    const addon = addons.find(a => a.id === want.id)
    if (!addon) throw bad('unknown_addon', 'one of those extras is not on sale')
    if (want.qty > 40) throw bad('too_many', 'that is more extras than one order can hold')
    lines.push({ kind: 'addon', id: addon.id, code: addon.code, name: addon.name, qty: want.qty, unit: addon.price, total: addon.price * want.qty, admits: 0 })
    meta.set(addon.id, { addon_kind: addon.kind, photo: addon.photo })
  }
  if (!lines.length || (!count && !staff)) throw bad('empty', 'choose at least one ticket')
  if (count) {
    if (input.access !== 'open') {
      if (!input.date) throw bad('date_needed', 'choose a date')
      if (!hoursOn(run, input.date).length) throw bad('closed', 'the exhibition is closed that day')
    }
    if (input.access === 'timed') {
      if (!input.time) throw bad('time_needed', 'choose an entry time')
      if (!slotTimesOn(run, input.date!).includes(input.time)) throw bad('no_such_time', 'there is no entry at that time')
    }
  }
  const { promo, problem } = await findPromo(db, run, input.promo, count > 0, o.now)
  const rule: PromoRule | null = promo ? { code: promo.code, label: promo.label, kind: promo.kind, value: promo.value } : null
  const pricing = computePricing({
    currency: run.currency, lines, promo: rule, tax: run.tax,
    fee: { per_ticket: run.fee_per_ticket, display: run.fee_display }, chargeFee: o.channel === 'online' || o.channel === 'kiosk',
  })
  return { pricing, promo, promo_problem: problem, meta }
}

/**
 * Takes places, or says there are none. The one statement that decides who gets the last place:
 * the database changes the count only if the new total still fits, so two people can never both get it.
 */
async function takePlaces(db: Db, run: RunRow, access: Access, date: string | undefined | null, time: string | undefined | null, places: number, column: 'held' | 'sold', o: { now: Date; staff: boolean; running?: boolean }): Promise<string> {
  const kind = access === 'timed' ? 'slot' : access
  const d = kind === 'open' ? '' : date!
  const t = kind === 'slot' ? time! : ''
  const here = utcToZoned(o.now, run.timezone)
  if (kind === 'open') {
    if (here.date > run.ends_on) throw conflict('past', 'this exhibition has ended')
  } else {
    if (d < here.date) throw conflict('past', 'that date has passed')
    // online an entry time is sold until it starts; at the venue (box office, kiosk) until it ends
    if (kind === 'slot' && d === here.date && minutesOf(t) + ((o.running ?? o.staff) ? run.slot_minutes : 0) <= minutesOf(here.time)) throw conflict('past', 'that entry time has passed')
    if (kind === 'day' && d === here.date) {
      const last = lastEntryOn(run, d)
      if (!last || (!o.staff && here.time > last)) throw conflict('past', 'last entry for today has passed')
    }
  }
  const capacity = capacityOf(run, kind)
  await db.run(sql`insert into slots (id, run_id, kind, date, time) values (${newId('slt')}, ${run.id}, ${kind}, ${d}, ${t}) on conflict (run_id, kind, date, time) do nothing`)
  const col = sql.raw(column)
  const row = await db.one<{ id: string }>(sql`
    update slots set ${col} = ${col} + ${places}
    where run_id = ${run.id} and kind = ${kind} and date = ${d} and time = ${t} and not closed
      and sold + held + ${places} <= coalesce(capacity_override, ${capacity})
    returning id`)
  if (!row) throw conflict('sold_out', places === 1 ? 'that place has just gone: choose another time' : 'there are not enough places left then: choose another time')
  return row.id
}

export interface NewOrder extends QuoteInput { buyer: Partial<Buyer>; locale: Locale; marketing?: boolean; notes?: string }

/** starts an order and keeps its places for a few minutes while the guest pays */
export async function createOrder(db: Db, run: RunRow, input: NewOrder, o: Acting & { channel: Channel; perHead?: number; groupBookingId?: string }): Promise<OrderRow> {
  const staff = isStaffSale(o.channel)
  if (!staff && run.status !== 'on_sale') throw conflict('not_on_sale', 'tickets for this exhibition are not on sale right now')
  return db.tx(async tx => {
    await releaseExpiredHolds(tx, run.id, o.now)
    const q = await buildQuote(tx, run, input, o)
    const p = q.pricing
    const slotId = p.places > 0 ? await takePlaces(tx, run, input.access, input.date, input.time, p.places, 'held', { now: o.now, staff, running: isAtVenue(o.channel) }) : null
    const id = newId('ord')
    const hasTickets = p.lines.some(l => l.kind === 'ticket')
    await tx.run(sql`insert into orders (id, org_id, run_id, number, token, kind, status, channel, locale, currency, buyer_name, buyer_email, buyer_phone, marketing,
        access, slot_id, visit_date, visit_time, places, subtotal, discount, fees, tax, total, pricing, promo_code_id, promo_code, hold_expires_at, staff_id, device_id, group_booking_id, notes)
      values (${id}, ${run.org_id}, ${run.id}, ${newOrderNumber()}, ${newOrderToken()}, ${hasTickets ? 'tickets' : 'photos'}, 'pending', ${o.channel}, ${input.locale}, ${run.currency},
        ${input.buyer.name?.trim() || null}, ${input.buyer.email?.trim().toLowerCase() || null}, ${input.buyer.phone?.trim() || null}, ${!!input.marketing},
        ${hasTickets ? input.access : null}, ${slotId}, ${hasTickets && input.access !== 'open' ? input.date! : null}, ${hasTickets && input.access === 'timed' ? input.time! : null},
        ${p.places}, ${p.subtotal}, ${p.discount}, ${p.fees}, ${p.tax}, ${p.total}, ${sql.json(p)}, ${q.promo?.id ?? null}, ${q.promo?.code ?? null},
        ${new Date(o.now.getTime() + o.holdMinutes * 60_000)}, ${o.staffId ?? null}, ${o.deviceId ?? null}, ${o.groupBookingId ?? null}, ${input.notes ?? null})`)
    await tx.run(sql`insert into order_items (id, order_id, kind, ref_id, code, name, qty, unit_price, total, admits, meta) values ${sql.rows(
      p.lines.map(l => [newId('itm'), id, l.kind, l.id, l.code, sql.json(l.name), l.qty, l.unit, l.total, l.admits, sql.json(q.meta.get(l.id) ?? null)]))}`)
    return (await tx.one<OrderRow>(sql`select * from orders where id = ${id}`))!
  })
}

/** starts an order for a gift voucher: nothing to hold, the voucher is made when it is paid for */
export async function createVoucherOrder(db: Db, run: RunRow, input: { amount: number; buyer: Buyer; locale: Locale; recipient_name: string; recipient_email: string; message?: string }, o: Acting & { channel: Channel }): Promise<OrderRow> {
  const design = run.voucher
  const staff = isStaffSale(o.channel)
  if (!design) throw bad('no_vouchers', 'gift vouchers are not sold for this exhibition')
  if (!staff && !design.amounts.includes(input.amount)) throw bad('amount', 'choose one of the amounts shown')
  if (input.amount <= 0 || input.amount > Math.max(...design.amounts) * 10) throw bad('amount', 'that amount is not possible')
  const name: L = design.title
  const line: PriceLine = { kind: 'voucher', id: run.exhibition_id, code: 'voucher', name, qty: 1, unit: input.amount, total: input.amount, admits: 0 }
  const pricing = computePricing({ currency: run.currency, lines: [line], promo: null, fee: { per_ticket: 0, display: 'included' }, chargeFee: false, tax: { ...run.tax, mode: 'none' } })
  const id = newId('ord')
  await db.tx(async tx => {
    await tx.run(sql`insert into orders (id, org_id, run_id, number, token, kind, status, channel, locale, currency, buyer_name, buyer_email, buyer_phone, subtotal, total, pricing, hold_expires_at, staff_id, device_id)
      values (${id}, ${run.org_id}, ${run.id}, ${newOrderNumber()}, ${newOrderToken()}, 'voucher', 'pending', ${o.channel}, ${input.locale}, ${run.currency}, ${input.buyer.name.trim()}, ${input.buyer.email.trim().toLowerCase()},
        ${input.buyer.phone?.trim() || null}, ${pricing.subtotal}, ${pricing.total}, ${sql.json(pricing)}, ${new Date(o.now.getTime() + 60 * 60_000)}, ${o.staffId ?? null}, ${o.deviceId ?? null})`)
    await tx.run(sql`insert into order_items (id, order_id, kind, ref_id, code, name, qty, unit_price, total, admits, meta)
      values (${newId('itm')}, ${id}, 'voucher', ${run.exhibition_id}, 'voucher', ${sql.json(name)}, 1, ${input.amount}, ${input.amount}, 0,
        ${sql.json({ recipient_name: input.recipient_name.trim(), recipient_email: input.recipient_email.trim().toLowerCase(), message: input.message?.trim() || null, design: run.ex_slug })})`)
  })
  return (await db.one<OrderRow>(sql`select * from orders where id = ${id}`))!
}

/** the photo packages in what was bought: the ones added to the order, and one for every ticket that comes with one */
export function photoPackages(items: Pick<ItemRow, 'id' | 'kind' | 'ref_id' | 'name' | 'qty' | 'meta'>[]): { item_id: string; addon_id: string | null; label: L; prints: number; digital: boolean; qty: number }[] {
  const pack = (item: { id: string; qty: number }, addon_id: string | null, label: L, photo: IncludedView['photo'] | undefined) =>
    ({ item_id: item.id, addon_id, label, prints: photo?.prints ?? 1, digital: photo?.digital ?? true, qty: item.qty })
  return items.flatMap(it => it.kind === 'addon' && it.meta?.addon_kind === 'photo_package' ? [pack(it, it.ref_id, it.name, it.meta.photo)]
    : it.kind === 'ticket' ? ((it.meta?.includes ?? []) as IncludedView[]).filter(a => a.kind === 'photo_package').map(a => pack(it, a.id, a.name, a.photo))
    : [])
}

interface VoucherRow { id: string; code: string; currency: string; balance: number; status: 'active' | 'void'; expires_on: string | null }

/** what a gift voucher can pay right now; throws with a reason when it cannot be used */
export async function usableVoucher(db: Db, orgId: string, code: string, currency: string | null, now: Date, lock = false): Promise<VoucherRow> {
  const v = await db.one<VoucherRow>(sql`select id, code, currency, balance, status, expires_on from vouchers where org_id = ${orgId} and code = ${voucherCodeFrom(code)} ${lock ? sql`for update` : sql``}`)
  if (!v || v.status !== 'active') throw bad('voucher_unknown', 'that voucher code is not one of ours')
  if (v.expires_on && v.expires_on < now.toISOString().slice(0, 10)) throw bad('voucher_expired', 'that voucher has run out')
  if (currency && v.currency !== currency) throw bad('voucher_currency', `that voucher is in ${v.currency} and can only be spent on exhibitions priced in ${v.currency}`)
  if (v.balance <= 0) throw bad('voucher_empty', 'that voucher has been spent')
  return v
}

/**
 * Takes payment for an order and hands out what was bought: tickets, photo packages, a gift voucher.
 * All of it happens together or not at all. Calling it twice for the same order pays once.
 */
export async function settleOrder(db: Db, orderId: string, tenders: Tender[], o: Acting): Promise<OrderRow> {
  const done = await db.tx(async tx => {
    const order = await lockOrder(tx, orderId, o)
    if (order.status === 'paid') return null
    if (order.status !== 'pending' && order.status !== 'expired') throw conflict('order_closed', 'this order is closed')
    const run = await runById(tx, order.org_id, order.run_id)

    if (order.slot_id && order.places > 0) {
      if (order.status === 'pending') {
        await tx.run(sql`update slots set held = greatest(0, held - ${order.places}), sold = sold + ${order.places} where id = ${order.slot_id}`)
      } else {
        // the time to pay ran out and the places went back on sale: carry on only if they are still free
        const kind = order.access === 'timed' ? 'slot' : order.access!
        const ok = await tx.one(sql`update slots set sold = sold + ${order.places} where id = ${order.slot_id} and not closed
          and sold + held + ${order.places} <= coalesce(capacity_override, ${capacityOf(run, kind)}) returning id`)
        if (!ok) throw conflict('hold_expired', 'you ran out of time and those places have gone: please choose again')
      }
    }

    let due = order.total
    for (const t of tenders.filter(t => t.provider === 'voucher')) {
      if (due <= 0) break
      const v = await usableVoucher(tx, order.org_id, t.voucher_code || '', order.currency, o.now, true)
      const take = Math.min(v.balance, due)
      await tx.run(sql`update vouchers set balance = balance - ${take} where id = ${v.id}`)
      await tx.run(sql`insert into voucher_tx (id, voucher_id, order_id, kind, amount, staff_id) values (${newId('vtx')}, ${v.id}, ${order.id}, 'spend', ${take}, ${o.staffId ?? null})`)
      await tx.run(sql`insert into payments (id, org_id, order_id, kind, provider, amount, currency, reference, staff_id) values (${newId('pay')}, ${order.org_id}, ${order.id}, 'charge', 'voucher', ${take}, ${order.currency}, ${v.code}, ${o.staffId ?? null})`)
      due -= take
    }
    const rest = tenders.filter(t => t.provider !== 'voucher')
    if (due > 0) {
      if (!rest.length) throw new HttpError(402, 'payment_needed', 'this still needs paying for')
      if (rest.some(t => t.provider === 'practice') && !o.practice) throw bad('no_practice', 'practice payments are switched off')
      const amounts = rest.length === 1 ? [due] : rest.map(t => t.amount ?? 0)
      if (amounts.some(a => a <= 0) || amounts.reduce((a, b) => a + b, 0) !== due) throw bad('tender_total', 'the payments do not add up to the total')
      for (const [i, t] of rest.entries()) {
        await tx.run(sql`insert into payments (id, org_id, order_id, kind, provider, amount, currency, reference, detail, staff_id)
          values (${newId('pay')}, ${order.org_id}, ${order.id}, 'charge', ${t.provider}, ${amounts[i]}, ${order.currency}, ${t.reference ?? null}, ${sql.json(t.tendered ? { tendered: t.tendered } : null)}, ${o.staffId ?? null})`)
      }
    }

    const items = await tx.query<ItemRow>(sql`select * from order_items where order_id = ${order.id}`)
    const tickets: unknown[][] = []
    for (const it of items.filter(i => i.kind === 'ticket')) {
      for (let n = 0; n < it.qty; n++) tickets.push([newId('tkt'), order.org_id, order.run_id, order.id, it.id, it.ref_id, newTicketCode(), sql.json(it.name), it.admits, order.access, order.slot_id, order.visit_date, order.visit_time, order.buyer_name])
    }
    if (tickets.length) await tx.run(sql`insert into tickets (id, org_id, run_id, order_id, order_item_id, ticket_type_id, code, label, admits, access, slot_id, visit_date, visit_time, holder_name) values ${sql.rows(tickets)}`)
    for (const p of photoPackages(items)) {
      await tx.run(sql`insert into entitlements (id, org_id, run_id, order_id, order_item_id, addon_id, label, prints, digital, qty)
        values (${newId('ent')}, ${order.org_id}, ${order.run_id}, ${order.id}, ${p.item_id}, ${p.addon_id}, ${sql.json(p.label)}, ${p.prints}, ${p.digital}, ${p.qty})`)
    }
    const gifts: Parameters<typeof voucherGift>[0][] = []
    for (const it of items.filter(i => i.kind === 'voucher')) {
      const vid = newId('vch'), code = newVoucherCode()
      await tx.run(sql`insert into vouchers (id, org_id, code, currency, initial, balance, design, order_id, purchaser_name, purchaser_email, recipient_name, recipient_email, message)
        values (${vid}, ${order.org_id}, ${code}, ${order.currency}, ${it.unit_price}, ${it.unit_price}, ${it.meta?.design ?? null}, ${order.id}, ${order.buyer_name}, ${order.buyer_email}, ${it.meta?.recipient_name ?? null}, ${it.meta?.recipient_email ?? null}, ${it.meta?.message ?? null})`)
      await tx.run(sql`insert into voucher_tx (id, voucher_id, order_id, kind, amount, staff_id) values (${newId('vtx')}, ${vid}, ${order.id}, 'issue', ${it.unit_price}, ${o.staffId ?? null})`)
      if (it.meta?.recipient_email) gifts.push({ code, amount: it.unit_price, currency: order.currency, country: run.country, locale: order.locale, from: order.buyer_name || 'Someone', to_name: it.meta.recipient_name || '', to_email: it.meta.recipient_email, message: it.meta.message ?? null, title: (run.voucher?.title ?? it.name)[order.locale] })
    }
    if (order.promo_code_id) await tx.run(sql`update promo_codes set used = used + 1 where id = ${order.promo_code_id}`)
    await tx.run(sql`update orders set status = 'paid', paid_at = ${o.now}, paid = ${order.total}, hold_expires_at = null where id = ${order.id}`)
    await audit(tx, { orgId: order.org_id, staffId: o.staffId, actor: o.actor }, 'order.paid', 'order', order.id, { number: order.number, total: order.total, by: tenders.map(t => t.provider) })

    const paid = (await tx.one<OrderRow>(sql`select * from orders where id = ${order.id}`))!
    if (paid.buyer_email) {
      const mail = await mailOrder(tx, paid, run)
      const recipient = gifts[0]?.to_email
      await queueEmail(tx, paid.org_id, { ...(paid.kind === 'voucher' ? voucherReceipt(mail, recipient ?? '', o.baseUrl, o.practice) : orderConfirmation(mail, o.baseUrl, o.practice)), order_id: paid.id })
    }
    for (const g of gifts) await queueEmail(tx, paid.org_id, { ...voucherGift(g, o.baseUrl, o.practice), order_id: paid.id })
    return paid
  })
  return done ?? (await db.one<OrderRow>(sql`select * from orders where id = ${orderId}`))!
}

/** a guest gave up before paying: the places go straight back on sale */
export async function cancelPending(db: Db, orderId: string): Promise<void> {
  await db.tx(async tx => {
    const gone = await tx.one<{ slot_id: string | null; places: number }>(sql`update orders set status = 'cancelled', closed_at = now() where id = ${orderId} and status = 'pending' returning slot_id, places`)
    if (gone?.slot_id) await tx.run(sql`update slots set held = greatest(0, held - ${gone.places}) where id = ${gone.slot_id}`)
  })
}

/** when the visit starts, as an exact moment; null for open tickets */
export function visitStart(order: Pick<OrderRow, 'visit_date' | 'visit_time'>, run: RunRow): Date | null {
  if (!order.visit_date) return null
  return zonedToUtc(order.visit_date, order.visit_time ?? hoursOn(run, order.visit_date)[0]?.[0] ?? '00:00', run.timezone)
}

/** until when a guest may move this booking themselves; null = they cannot */
export function moveUntil(order: OrderRow, run: RunRow): Date | null {
  if (order.status !== 'paid' || order.kind !== 'tickets' || !order.visit_date || run.reschedule_cutoff_hours == null) return null
  return new Date(visitStart(order, run)!.getTime() - run.reschedule_cutoff_hours * 3_600_000)
}

/**
 * Moves a booking to another date or time. A guest may do it until the cut-off, before anyone has gone in,
 * and only to a time that costs the same or less. Staff may move anything that still has unused tickets.
 */
export async function moveOrder(db: Db, orderId: string, to: { date: string; time?: string }, o: Acting & { byStaff: boolean }): Promise<OrderRow> {
  return db.tx(async tx => {
    const order = await lockOrder(tx, orderId, o)
    const run = await runById(tx, order.org_id, order.run_id)
    if (order.status !== 'paid' || order.kind !== 'tickets' || !order.access || order.access === 'open') throw conflict('cannot_move', 'this booking has no date to move')
    const tickets = await tx.query<TicketRow>(sql`select * from tickets where order_id = ${order.id}`)
    const live = tickets.filter(t => t.status === 'valid')
    if (!live.length) throw conflict('cannot_move', 'every ticket on this booking has been used or cancelled')
    if (!o.byStaff) {
      const until = moveUntil(order, run)
      if (!until || o.now > until) throw conflict('too_late', 'it is too late to move this booking online: please ask the box office')
      if (tickets.some(t => t.status === 'used')) throw conflict('cannot_move', 'someone has already gone in on this booking')
    }
    if (order.access === 'timed' && !to.time) throw bad('time_needed', 'choose an entry time')
    if (!hoursOn(run, to.date).length) throw bad('closed', 'the exhibition is closed that day')
    if (order.access === 'timed' && !slotTimesOn(run, to.date).includes(to.time!)) throw bad('no_such_time', 'there is no entry at that time')
    if (to.date === order.visit_date && (to.time ?? null) === order.visit_time) return order
    if (!o.byStaff) {
      const types = await ticketTypesOf(tx, run.id, true)
      const items = await tx.query<ItemRow>(sql`select * from order_items where order_id = ${order.id} and kind = 'ticket'`)
      const dearer = items.some(it => { const type = types.find(t => t.id === it.ref_id); return !!type && priceOn(type, to.date, run.peak_dates) > it.unit_price })
      if (dearer) throw conflict('costs_more', 'tickets cost more on that day: choose a day at the same price, or ask the box office')
    }
    await releaseExpiredHolds(tx, run.id, o.now)
    const places = live.reduce((n, t) => n + t.admits, 0)
    const slotId = await takePlaces(tx, run, order.access, to.date, to.time, places, 'sold', { now: o.now, staff: o.byStaff })
    if (order.slot_id) await tx.run(sql`update slots set sold = greatest(0, sold - ${places}) where id = ${order.slot_id}`)
    const time = order.access === 'timed' ? to.time! : null
    await tx.run(sql`update orders set slot_id = ${slotId}, visit_date = ${to.date}, visit_time = ${time}, moved = moved + 1 where id = ${order.id}`)
    await tx.run(sql`update tickets set slot_id = ${slotId}, visit_date = ${to.date}, visit_time = ${time} where order_id = ${order.id} and status = 'valid'`)
    await audit(tx, { orgId: order.org_id, staffId: o.staffId, actor: o.actor }, 'order.moved', 'order', order.id, { number: order.number, from: [order.visit_date, order.visit_time], to: [to.date, time] })
    const moved = (await tx.one<OrderRow>(sql`select * from orders where id = ${order.id}`))!
    if (moved.buyer_email) await queueEmail(tx, moved.org_id, { ...orderMoved(await mailOrder(tx, moved, run), o.baseUrl, o.practice), order_id: moved.id })
    return moved
  })
}

/**
 * Gives money back. With no tickets named it is a full refund: every unused ticket is cancelled and its place goes back on sale.
 * With tickets named, only those are cancelled, together with the photo package each one came with (unless that photo has been taken).
 * The amount can be set by hand (a goodwill refund cancels nothing: pass an empty list).
 * Money goes back to gift vouchers first, then to the way the rest was paid.
 */
export async function refundOrder(db: Db, orderId: string, input: { ticket_ids?: string[]; amount?: number; reason: string }, o: Acting): Promise<OrderRow> {
  return db.tx(async tx => {
    const order = await lockOrder(tx, orderId, o)
    if (order.status !== 'paid') throw conflict('not_paid', order.status === 'refunded' ? 'this order has already been refunded' : 'this order was never paid for')
    const run = await runById(tx, order.org_id, order.run_id)
    const full = input.ticket_ids === undefined
    const tickets = await tx.query<TicketRow>(sql`select * from tickets where order_id = ${order.id}`)
    const cancel = full ? tickets.filter(t => t.status === 'valid') : tickets.filter(t => input.ticket_ids!.includes(t.id))
    if (!full && cancel.some(t => t.status !== 'valid')) throw conflict('ticket_used', 'one of those tickets has been used or cancelled already')
    const left = order.paid - order.refunded
    let amount = input.amount
    if (amount === undefined) {
      if (full) amount = left
      else {
        const items = await tx.query<ItemRow>(sql`select * from order_items where order_id = ${order.id}`)
        const worth = cancel.reduce((n, t) => n + (items.find(i => i.id === t.order_item_id)?.unit_price ?? 0), 0)
        amount = order.subtotal > 0 ? Math.min(left, Math.round((order.total * worth) / order.subtotal)) : 0
      }
    }
    if (!Number.isInteger(amount) || amount < 0 || amount > left) throw bad('amount', 'that is more than was paid')

    if (cancel.length) {
      await tx.run(sql`update tickets set status = 'void' where id in ${sql.in(cancel.map(t => t.id))}`)
      const places = cancel.reduce((n, t) => n + t.admits, 0)
      if (order.slot_id) await tx.run(sql`update slots set sold = greatest(0, sold - ${places}) where id = ${order.slot_id}`)
      const perItem = new Map<string, number>()
      for (const t of cancel) if (t.order_item_id) perItem.set(t.order_item_id, (perItem.get(t.order_item_id) ?? 0) + 1)
      if (!full) for (const [item, n] of perItem) {
        await tx.run(sql`update entitlements set qty = case when used = 0 and qty <= ${n} then qty else greatest(used, qty - ${n}) end,
          status = case when used = 0 and qty <= ${n} then 'void' else status end where order_id = ${order.id} and order_item_id = ${item} and status = 'active'`)
      }
    }
    let closing = full
    if (full) {
      await tx.run(sql`update entitlements set status = 'void' where order_id = ${order.id}`)
      if (order.kind === 'voucher') {
        const v = await tx.one<{ id: string; balance: number; initial: number }>(sql`select id, balance, initial from vouchers where order_id = ${order.id} for update`)
        if (v && v.balance < v.initial && amount > v.balance) throw conflict('voucher_spent', 'part of this voucher has been spent: refund at most what is left on it')
        if (v) await tx.run(sql`update vouchers set status = 'void', balance = 0 where id = ${v.id}`)
      }
    } else if (!tickets.some(t => t.status === 'valid' && !cancel.includes(t)) && amount === left && tickets.length) closing = true

    // money back: vouchers first, then the other ways it was paid, newest first
    let back = amount
    const charges = await tx.query<{ provider: string; reference: string | null; amount: number }>(sql`
      select provider, reference, (sum(case when kind = 'charge' then amount else -amount end))::int as amount
      from payments where order_id = ${order.id} and status = 'succeeded' group by provider, reference
      order by (provider = 'voucher') desc, max(created_at) desc`)
    for (const c of charges) {
      if (back <= 0) break
      const part = Math.min(back, c.amount)
      if (part <= 0) continue
      if (c.provider === 'voucher' && c.reference) {
        const v = await tx.one<{ id: string }>(sql`update vouchers set balance = balance + ${part} where org_id = ${order.org_id} and code = ${c.reference} returning id`)
        if (v) await tx.run(sql`insert into voucher_tx (id, voucher_id, order_id, kind, amount, staff_id) values (${newId('vtx')}, ${v.id}, ${order.id}, 'refund', ${part}, ${o.staffId ?? null})`)
      }
      await tx.run(sql`insert into payments (id, org_id, order_id, kind, provider, amount, currency, reference, detail, staff_id)
        values (${newId('pay')}, ${order.org_id}, ${order.id}, 'refund', ${c.provider}, ${part}, ${order.currency}, ${c.reference}, ${sql.json({ reason: input.reason })}, ${o.staffId ?? null})`)
      back -= part
    }
    await tx.run(sql`update orders set refunded = refunded + ${amount - back}, status = ${closing ? 'refunded' : 'paid'}, closed_at = ${closing ? o.now : null} where id = ${order.id}`)
    await audit(tx, { orgId: order.org_id, staffId: o.staffId, actor: o.actor }, 'order.refunded', 'order', order.id, { number: order.number, amount: amount - back, tickets: cancel.length, reason: input.reason, full })
    const after = (await tx.one<OrderRow>(sql`select * from orders where id = ${order.id}`))!
    if (after.buyer_email && (amount > 0 || cancel.length)) await queueEmail(tx, after.org_id, { ...orderRefunded(await mailOrder(tx, after, run), amount - back, closing, o.baseUrl, o.practice), order_id: after.id })
    return after
  })
}

// ---- reading ----

export const ticketView = (t: TicketRow): TicketView => ({ code: t.code, label: t.label, admits: t.admits, access: t.access, visit_date: t.visit_date, visit_time: t.visit_time, status: t.status, used_at: t.used_at ? t.used_at.toISOString() : null })

export const runSummary = (run: RunRow): OrderView['run'] => ({
  slug: run.slug, name: run.name, short: run.short, tint: run.tint, art: run.art, duration_minutes: run.duration_minutes,
  venue: { name: run.venue_name, city: run.city, region: run.region, country: run.country, address: run.address, timezone: run.timezone },
})

async function mailOrder(db: Db, order: OrderRow, run: RunRow): Promise<MailOrder> {
  const tickets = order.status === 'paid' ? asBought(order, await db.query<TicketRow>(sql`select * from tickets where order_id = ${order.id} and status <> 'void' order by created_at, id`)) : []
  const photos = await db.one(sql`select 1 as x from entitlements where order_id = ${order.id} and status = 'active' limit 1`)
  return {
    number: order.number, token: order.token, locale: order.locale, currency: order.currency, country: run.country, kind: order.kind,
    buyer_name: order.buyer_name, buyer_email: order.buyer_email, exhibition: run.name, venue: run.venue_name, city: run.city, address: run.address,
    access: order.access, visit_date: order.visit_date, visit_time: order.visit_time, pricing: order.pricing,
    tickets: tickets.map(t => ({ code: t.code, label: t.label, admits: t.admits })), has_photos: !!photos, can_move: moveUntil(order, run) !== null,
  }
}

/** everything a guest sees about their order */
export async function orderView(db: Db, order: OrderRow, o: { now: Date; practice: boolean }): Promise<OrderView> {
  const run = await runById(db, order.org_id, order.run_id)
  const paidFor = order.status === 'paid' || order.status === 'refunded'
  const [tickets, packages, voucher, payments] = await Promise.all([
    paidFor ? db.query<TicketRow>(sql`select * from tickets where order_id = ${order.id} order by created_at, id`) : [],
    paidFor ? db.query<{ id: string; label: L; prints: number; digital: boolean; qty: number; used: number }>(sql`select id, label, prints, digital, qty, used from entitlements where order_id = ${order.id} and status = 'active' order by created_at`) : [],
    paidFor && order.kind === 'voucher' ? db.one<any>(sql`select code, currency, initial, balance, status, recipient_name, recipient_email, message, design, expires_on from vouchers where order_id = ${order.id}`) : undefined,
    db.query<{ kind: 'charge' | 'refund'; provider: string; amount: number; created_at: Date }>(sql`select kind, provider, amount, created_at from payments where order_id = ${order.id} and status = 'succeeded' order by created_at`),
  ])
  const until = moveUntil(order, run)
  const canMove = !!until && o.now <= until && tickets.some(t => t.status === 'valid') && !tickets.some(t => t.status === 'used')
  return {
    number: order.number, token: order.token, kind: order.kind, status: order.status, channel: order.channel, locale: order.locale, currency: order.currency,
    buyer: { name: order.buyer_name, email: order.buyer_email }, run: runSummary(run),
    access: order.access, visit_date: order.visit_date, visit_time: order.visit_time, pricing: order.pricing, paid: order.paid, refunded: order.refunded,
    hold_expires_at: order.status === 'pending' && order.hold_expires_at ? order.hold_expires_at.toISOString() : null,
    created_at: order.created_at.toISOString(), paid_at: order.paid_at ? order.paid_at.toISOString() : null,
    tickets: asBought(order, tickets).map(ticketView), packages, voucher: voucher ?? null,
    payments: payments.map(p => ({ kind: p.kind, provider: p.provider, amount: p.amount, at: p.created_at.toISOString() })),
    can_move: canMove, move_until: until ? until.toISOString() : null, practice: o.practice,
  }
}

export async function orderByToken(db: Db, orgId: string, token: string): Promise<OrderRow> {
  const order = await db.one<OrderRow>(sql`select * from orders where org_id = ${orgId} and token = ${token.toLowerCase()}`)
  if (!order) throw notFound('we could not find that order')
  return order
}
export async function orderById(db: Db, orgId: string, id: string): Promise<OrderRow> {
  const order = await db.one<OrderRow>(sql`select * from orders where org_id = ${orgId} and id = ${id}`)
  if (!order) throw notFound('that order does not exist')
  return order
}

/** sends the confirmation again, to the address on the order or a corrected one */
export async function resendConfirmation(db: Db, order: OrderRow, o: Acting, email?: string): Promise<void> {
  if (order.status !== 'paid') throw conflict('not_paid', 'only paid orders have tickets to send')
  if (email) { await db.run(sql`update orders set buyer_email = ${email.toLowerCase()} where id = ${order.id}`); order = { ...order, buyer_email: email.toLowerCase() } }
  if (!order.buyer_email) throw bad('no_email', 'there is no email address on this order')
  const run = await runById(db, order.org_id, order.run_id)
  await queueEmail(db, order.org_id, { ...orderConfirmation(await mailOrder(db, order, run), o.baseUrl, o.practice), order_id: order.id })
}
