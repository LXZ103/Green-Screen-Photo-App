import type { BoxOfficeDay, DayTotals, OrderSearchResult, RefundDone, RefundPlan, SaleDone, SaleTender, StaffOrder, StaffQuote, VoucherCheck } from '../../shared/api-staff'
import { sql } from '../db/index'
import { actorOf, audit } from '../domain/audit'
import { addNote, boxOfficeDay, dayTotals, refund, searchOrders, sellNow, staffOrder, voucherCover } from '../domain/boxoffice'
import { runById } from '../domain/catalog'
import { flushEmails } from '../domain/emails'
import { buildQuote, createOrder, createVoucherOrder, moveOrder, orderById, resendConfirmation, usableVoucher, type OrderRow } from '../domain/orders'
import { bad, forbidden, ROLE_LEVEL, route, unauthorized, z, zDate, zEmail, zId, zLocale, zTime, type Ctx, type Route, type StaffUser } from '../lib/http'
import { todayIn } from '../lib/tz'
import { acting } from './public'

// The box office: selling in person, finding orders, the day's totals. Every address here starts /api/staff/.
// Places, money and tickets only ever change through the order rules in domain/orders.ts.

const staffOf = (c: Ctx): StaffUser => { if (!c.staff) throw unauthorized(); return c.staff }
const isManager = (c: Ctx) => ROLE_LEVEL[staffOf(c).role] >= ROLE_LEVEL.manager

/** managers may always give money back; the box office only when the company's settings say so */
async function mayRefund(c: Ctx): Promise<boolean> {
  if (isManager(c)) return true
  const org = await c.db.one<{ settings: { box_office_refunds?: unknown } | null }>(sql`select settings from orgs where id = ${c.orgId}`)
  return org?.settings?.box_office_refunds === true
}
const mustMayRefund = async (c: Ctx) => { if (!(await mayRefund(c))) throw forbidden('refunds need a manager: ask one to sign in and do it') }

/** an order of this company, in full, with what the person signed in may do with it */
const show = async (c: Ctx, order: OrderRow): Promise<StaffOrder> => staffOrder(c.db, order, { now: c.now, practice: c.config.practice, mayRefund: await mayRefund(c) })

/** a date that is really in the calendar: 31 February is not */
const realDate = (s: string): boolean => {
  const [y, m, d] = s.split('-').map(Number)
  const at = new Date(Date.UTC(y, m - 1, d))
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d
}
const zDay = zDate.refine(realDate, 'there is no such date')
const zQty = z.array(z.object({ id: zId, qty: z.number().int().min(0).max(600) })).max(30)
const zMoney = z.number().int().min(0).max(2_000_000_000)
/** an email address, or nothing: a field left empty is not a mistake at the box office */
const zMaybeEmail = z.union([z.literal(''), zEmail])
const zBuyer = z.object({ name: z.string().trim().max(120).optional(), email: zMaybeEmail.optional() }).optional()
const zKey = z.string().regex(/^[A-Za-z0-9_-]{8,80}$/, 'use 8 to 80 letters and numbers')
const zReason = z.string().trim().min(3, 'say why, in a few words').max(300)

const zItems = z.object({
  run_id: zId,
  access: z.enum(['timed', 'day', 'open']).optional(),
  date: zDay.optional(),
  time: zTime.optional(),
  tickets: zQty.default([]),
  addons: zQty.default([]),
  promo: z.string().trim().max(40).optional(),
})
const zTender = z.discriminatedUnion('type', [
  z.object({ type: z.literal('cash'), tendered: zMoney, amount: zMoney.optional() }),
  z.object({ type: z.literal('card_terminal'), reference: z.string().trim().max(80).optional(), amount: zMoney.optional() }),
  z.object({ type: z.literal('voucher'), code: z.string().trim().min(4).max(40) }),
  z.object({ type: z.literal('comp'), reason: zReason }),
])
const zTenders = z.array(zTender).max(8)
const zRefund = (reason: z.ZodType<string>) => z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('full'), reason }),
  z.object({ kind: z.literal('tickets'), ticket_ids: z.array(zId).min(1, 'choose at least one ticket').max(600), reason }),
  z.object({ kind: z.literal('amount'), amount: zMoney.min(1, 'say how much to give back'), reason }),
])

/** what the order rules need to price a sale; with no tickets the kind of ticket does not matter, and a date or time that says nothing is left out */
function itemsOf(run: { slug: string }, input: z.infer<typeof zItems>) {
  const hasTickets = input.tickets.some(t => t.qty > 0)
  if (hasTickets && !input.access) throw bad('access_needed', 'say which kind of ticket: timed, day or open')
  const access = input.access ?? 'timed' as const
  return {
    run: run.slug, access, date: hasTickets && access !== 'open' ? input.date : undefined, time: hasTickets && access === 'timed' ? input.time : undefined,
    tickets: input.tickets, addons: input.addons, promo: input.promo || undefined,
  }
}

/** checks the ways of paying make sense together, and that free of charge comes from a manager */
function checkTenders(c: Ctx, tenders: SaleTender[], forVoucher = false): void {
  if (tenders.some(t => t.type === 'comp')) {
    if (!isManager(c)) throw forbidden('only a manager can make a sale free of charge')
    if (tenders.length > 1) throw bad('comp_alone', 'free of charge cannot be mixed with another way of paying')
  }
  if (tenders.filter(t => t.type === 'cash').length > 1) throw bad('one_cash', 'enter all the cash as one amount')
  if (forVoucher && tenders.some(t => t.type === 'voucher')) throw bad('voucher_for_voucher', 'a gift voucher cannot be paid for with another gift voucher')
  const rest = tenders.filter((t): t is Extract<SaleTender, { type: 'cash' | 'card_terminal' }> => t.type === 'cash' || t.type === 'card_terminal')
  if (rest.length > 1 && rest.some(t => !t.amount)) throw bad('tender_amounts', 'say how much goes on each way of paying')
}

export const staffRoutes: Route[] = [
  // ---- selling ----

  route('GET', '/api/staff/runs/:id/day', 'box_office', async (c): Promise<BoxOfficeDay> => {
    const date = zDay.optional().safeParse(c.query('date') || undefined)
    if (!date.success) throw bad('invalid', 'use a date like 2027-01-15')
    return boxOfficeDay(c.db, await runById(c.db, c.orgId, c.params.id), date.data, c.now)
  }),

  route('POST', '/api/staff/quote', 'box_office', async (c): Promise<StaffQuote> => {
    const input = await c.body(zItems.extend({ vouchers: z.array(z.string().trim().min(4).max(40)).max(5).default([]) }))
    const run = await runById(c.db, c.orgId, input.run_id)
    const q = await buildQuote(c.db, run, itemsOf(run, input), { channel: 'box_office', now: c.now })
    return { pricing: q.pricing, promo_problem: q.promo_problem, ...(await voucherCover(c.db, c.orgId, input.vouchers, run.currency, q.pricing.total, c.now, c.config.practice)) }
  }),

  route('POST', '/api/staff/sales', 'box_office', async (c): Promise<SaleDone> => {
    const input = await c.body(zItems.extend({ buyer: zBuyer, locale: zLocale.optional(), tenders: zTenders, expect_total: zMoney.optional(), key: zKey.optional() }))
    checkTenders(c, input.tenders)
    const run = await runById(c.db, c.orgId, input.run_id)
    const who = acting(c)
    const items = itemsOf(run, input)
    const sold = await sellNow(c.db,
      tx => createOrder(tx, run, { ...items, buyer: { name: input.buyer?.name || undefined, email: input.buyer?.email || undefined }, locale: input.locale ?? run.locale }, { ...who, channel: 'box_office' }),
      input.tenders, { ...who, orgId: c.orgId, asked: input, expectTotal: input.expect_total, key: input.key })
    await flushEmails(c.db, c.config)
    return { order: await show(c, sold.order), change: sold.change, repeat: sold.repeat }
  }),

  route('POST', '/api/staff/voucher-sales', 'box_office', async (c): Promise<SaleDone> => {
    const input = await c.body(z.object({
      run_id: zId, amount: zMoney.min(1, 'say how much the voucher is for'), buyer: zBuyer,
      recipient_name: z.string().trim().max(120).optional(), recipient_email: zMaybeEmail.optional(), message: z.string().trim().max(500).optional(),
      locale: zLocale.optional(), tenders: zTenders, key: zKey.optional(),
    }))
    checkTenders(c, input.tenders, true)
    const run = await runById(c.db, c.orgId, input.run_id)
    const who = acting(c)
    // the order rules want a buyer and a recipient; at the box office either may be left out, and an empty one is stored as none
    const email = input.buyer?.email || ''
    const sold = await sellNow(c.db,
      tx => createVoucherOrder(tx, run, {
        amount: input.amount, buyer: { name: input.buyer?.name || '', email }, locale: input.locale ?? run.locale,
        recipient_name: input.recipient_name || '', recipient_email: input.recipient_email || email, message: input.message || undefined,
      }, { ...who, channel: 'box_office' }),
      input.tenders, { ...who, orgId: c.orgId, asked: input, expectTotal: input.amount, key: input.key })
    await flushEmails(c.db, c.config)
    return { order: await show(c, sold.order), change: sold.change, repeat: sold.repeat }
  }),

  route('POST', '/api/staff/vouchers/check', 'box_office', async (c): Promise<VoucherCheck> => {
    const input = await c.body(z.object({ code: z.string().trim().min(4).max(40), currency: z.string().length(3).optional() }))
    const v = await usableVoucher(c.db, c.orgId, input.code, input.currency ?? null, c.now, false, c.config.practice)
    return { code: v.code, balance: v.balance, currency: v.currency, expires_on: v.expires_on }
  }, { name: 'voucher_check', max: 120, windowSec: 600 }),

  // ---- finding orders ----

  // a POST so that names and email addresses being searched for never sit in an address
  route('POST', '/api/staff/orders/search', 'box_office', async (c): Promise<OrderSearchResult> => {
    const input = await c.body(z.object({
      q: z.string().max(300).optional(), run_id: zId.optional(), date: zDay.optional(),
      status: z.enum(['pending', 'paid', 'cancelled', 'expired', 'refunded']).optional(),
    }))
    const rows = await searchOrders(c.db, c.orgId, input, c.config.practice, 51)
    return { orders: rows.slice(0, 50), more: rows.length > 50 }
  }),

  route('GET', '/api/staff/orders/:id', 'box_office', async (c): Promise<StaffOrder> => show(c, await orderById(c.db, c.orgId, c.params.id))),

  route('POST', '/api/staff/orders/:id/move', 'box_office', async (c): Promise<StaffOrder> => {
    const input = await c.body(z.object({ date: zDay, time: zTime.optional() }))
    const order = await orderById(c.db, c.orgId, c.params.id)
    const moved = await moveOrder(c.db, order.id, input, { ...acting(c), byStaff: true })
    await flushEmails(c.db, c.config)
    return show(c, moved)
  }),

  route('POST', '/api/staff/orders/:id/refund-preview', 'box_office', async (c): Promise<RefundPlan> => {
    const input = await c.body(zRefund(z.string().trim().max(300).default('')))
    await mustMayRefund(c)
    return refund(c.db, await orderById(c.db, c.orgId, c.params.id), input, acting(c), false)
  }),

  route('POST', '/api/staff/orders/:id/refund', 'box_office', async (c): Promise<RefundDone> => {
    const { key, ...input } = await c.body(zRefund(zReason).and(z.object({ key: zKey.optional() })))
    await mustMayRefund(c)
    const order = await orderById(c.db, c.orgId, c.params.id)
    const plan = await refund(c.db, order, input, { ...acting(c), key }, true)
    await flushEmails(c.db, c.config)
    return { plan, order: await show(c, await orderById(c.db, c.orgId, order.id)) }
  }),

  route('POST', '/api/staff/orders/:id/resend', 'box_office', async (c): Promise<StaffOrder> => {
    const input = await c.body(z.object({ email: zMaybeEmail.optional() }))
    const order = await orderById(c.db, c.orgId, c.params.id)
    const to = input.email || undefined
    await c.db.tx(async tx => {
      await resendConfirmation(tx, order, acting(c), to)
      await audit(tx, actorOf(c), 'order.resent', 'order', order.id, { number: order.number, address_corrected: !!to && to !== order.buyer_email })
    })
    await flushEmails(c.db, c.config)
    return show(c, await orderById(c.db, c.orgId, order.id))
  }),

  route('POST', '/api/staff/orders/:id/notes', 'box_office', async (c): Promise<StaffOrder> => {
    const input = await c.body(z.object({ text: z.string().trim().min(1, 'write the note first').max(1000) }))
    const order = await orderById(c.db, c.orgId, c.params.id)
    await c.db.tx(async tx => {
      await addNote(tx, order, input.text, staffOf(c).name, c.now)
      // (what it says stands on the order. Often that is somebody's name or phone number, and those stay out of the activity list)
      await audit(tx, actorOf(c), 'order.note_added', 'order', order.id, { number: order.number })
    })
    return show(c, await orderById(c.db, c.orgId, order.id))
  }),

  // ---- the day's totals ----

  route('GET', '/api/staff/runs/:id/totals', 'box_office', async (c): Promise<DayTotals> => {
    const date = zDay.optional().safeParse(c.query('date') || undefined)
    if (!date.success) throw bad('invalid', 'use a date like 2027-01-15')
    const run = await runById(c.db, c.orgId, c.params.id)
    return dayTotals(c.db, run, date.data ?? todayIn(run.timezone, c.now), c.config.practice)
  }),
]
