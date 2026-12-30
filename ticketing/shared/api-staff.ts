// Shapes for the staff screens: box office, door, lookup.
import type { Access, L } from './api'

export type Role = 'door' | 'box_office' | 'manager' | 'owner'
export interface Me {
  id: string; name: string; email: string; role: Role; org: string
  /** payments are pretend */
  practice: boolean
  /** a sending service is set up, so emails really leave. Without one they are kept in the back office. */
  mail: boolean
}

/** a run as the staff screens list it */
export interface StaffRun {
  id: string; slug: string; name: string; short: string; tint: string
  venue: string; city: string; country: string; currency: string; timezone: string
  /** today's date at the venue */
  today: string
  state: 'soon' | 'open' | 'ended'
  status: 'draft' | 'on_sale' | 'paused' | 'ended'
  /** not on sale, and guests see it as coming soon */
  coming: boolean
  starts_on: string; ends_on: string
  /** an invented exhibition: its dates and prices are made up, and lists say so */
  is_example?: boolean
}

export interface ScanTicket {
  id: string; code: string; label: L; admits: number; access: Access
  visit_date: string | null; visit_time: string | null
  status: 'valid' | 'used' | 'void'
  holder_name: string | null; order_number: string | null; source: 'own' | 'partner'; partner: string | null
  used_at: string | null; used_by: string | null
}
/** ok = let them in · warn = staff decide (send again with confirm) · reject = do not let them in */
export interface ScanResult {
  result: 'ok' | 'warn' | 'reject'
  reason: 'admitted' | 'already_used' | 'void' | 'not_found' | 'order_code' | 'wrong_exhibition' | 'wrong_day' | 'early' | 'late' | 'fever'
  /** a short sentence for the person at the door */
  message: string
  ticket: ScanTicket | null
}
export interface ScanInput { code: string; run_id: string; confirm?: boolean }

// ---- the box office: selling in person, finding orders, the day's totals (server/routes/staff.ts) ----
import type { AddonView, DayView, FeeRule, Locale, OrderView, Pricing, PromoProblem, TaxRule, TicketTypeView, VoucherDesign } from './api'

/** a ticket type as the box office sells it; online = false means it is only sold in person */
export interface BoxOfficeTicketType extends TicketTypeView { online: boolean }

/** everything the sell screen needs for one date */
export interface BoxOfficeDay {
  run: {
    id: string; slug: string; name: string; short: string; status: StaffRun['status']
    currency: string; country: string; timezone: string; locale: Locale
    starts_on: string; ends_on: string; slot_minutes: number
    /** today's date and the clock time at the venue right now */
    today: string; now_time: string
  }
  /** the next dates with the doors open, today first when it is one: for quick date buttons */
  open_dates: string[]
  /** places left on the date asked for, the way the box office may sell them (an entry time until it ends) */
  day: DayView
  /** every ticket type on sale, also the ones not sold online */
  tickets: BoxOfficeTicketType[]
  addons: AddonView[]
  /** the gift voucher sold for this exhibition; null when there is none */
  voucher: VoucherDesign | null
  /** the booking fee online and kiosk sales carry. charged is false: the box office never adds it. */
  fee: FeeRule & { charged: boolean }
  tax: TaxRule
}

export interface StaffQuoteInput {
  run_id: string
  /** which kind of ticket; needed whenever there are tickets */
  access?: Access
  date?: string
  time?: string
  tickets?: { id: string; qty: number }[]
  addons?: { id: string; qty: number }[]
  promo?: string
  /** gift voucher codes the guest wants to pay with, in the order they are spent */
  vouchers?: string[]
}
export interface VoucherCover {
  code: string
  balance: number
  /** how much of this order it pays */
  covers: number
  /** why it cannot be used, in plain words; null when it can */
  problem: string | null
}
export interface StaffQuote {
  pricing: Pricing
  promo_problem: PromoProblem | null
  vouchers: VoucherCover[]
  /** what is left to pay another way once the gift vouchers are spent */
  due: number
}

/**
 * one way of paying at the box office.
 * cash: tendered is what the guest handed over · card_terminal: staff confirm the card machine said yes
 * voucher: a gift voucher code · comp: free of charge (managers and above), with the reason.
 * amount says how much goes this way; leave it out and it is whatever is left to pay.
 */
export type SaleTender =
  | { type: 'cash'; tendered: number; amount?: number }
  | { type: 'card_terminal'; reference?: string; amount?: number }
  | { type: 'voucher'; code: string }
  | { type: 'comp'; reason: string }

/** at the box office the guest's name and email are both optional */
export interface SaleBuyer { name?: string; email?: string }
export interface StaffSaleInput extends Omit<StaffQuoteInput, 'vouchers'> {
  buyer?: SaleBuyer
  /** the language of the guest's emails; the venue's own when left out */
  locale?: Locale
  tenders: SaleTender[]
  /** the total the screen showed; the sale is refused when the price has changed since */
  expect_total?: number
  /** made up by the screen, one per guest: sending the same sale twice sells once */
  key?: string
}
export interface StaffVoucherSaleInput {
  run_id: string
  amount: number
  buyer?: SaleBuyer
  recipient_name?: string
  /** where the voucher is emailed; the buyer's own address when left out, nowhere when there is neither */
  recipient_email?: string
  message?: string
  locale?: Locale
  tenders: SaleTender[]
  key?: string
}
export interface SaleDone {
  order: StaffOrder
  /** cash to hand back */
  change: number
  /** true when this sale had already gone through and is only being shown again */
  repeat: boolean
}

export interface OrderSearchInput {
  /** an order number (with or without the dash), an email, a name, a ticket code or a scanned ticket or order link */
  q?: string
  run_id?: string
  /** the date of the visit */
  date?: string
  status?: OrderView['status']
}
/** newest first; more = there were more than fit, so narrow the search */
export interface OrderSearchResult { orders: OrderHit[]; more: boolean }
/** an order as one line in a list of search results */
export interface OrderHit {
  id: string; number: string
  kind: OrderView['kind']; status: OrderView['status']; channel: OrderView['channel']
  buyer_name: string | null; buyer_email: string | null
  run_id: string; run_short: string; currency: string; country: string
  access: Access | null; visit_date: string | null; visit_time: string | null
  total: number; refunded: number
  /** tickets that have not been cancelled, and how many of them have gone in */
  tickets: number; used: number
  created_at: string
  /** made in practice mode, which is over: nobody paid for it, and its tickets let nobody in */
  practice_over: boolean
  /** the search was this order's own number, link, ticket code or gift voucher code */
  exact: boolean
}

export interface StaffPayment {
  id: string; kind: 'charge' | 'refund'; provider: string; amount: number; status: 'succeeded' | 'failed'; at: string
  /** a card machine reference, a gift voucher code, or why it was free of charge */
  reference: string | null
  /** cash: what the guest handed over, and the change they were given */
  tendered: number | null
  change: number | null
  /** refunds: why */
  reason: string | null
  /** the staff member who took or gave back the money; null when the guest paid online or at a kiosk */
  by: string | null
}
export interface StaffTicket {
  id: string; code: string; label: L; admits: number; access: Access
  visit_date: string | null; visit_time: string | null
  status: 'valid' | 'used' | 'void'; used_at: string | null; used_by: string | null
  /** what one of these cost on this order, before any discount, fee or tax */
  price: number
}
export interface StaffEmail { id: string; to: string; subject: string; kind: string; status: 'outbox' | 'sent' | 'failed'; at: string; error: string | null; send_after: string | null }
export interface AuditEntry { id: string; at: string; actor: string; action: string; detail: Record<string, unknown> | null }

/** one order in full, for staff */
export interface StaffOrder {
  id: string
  /** everything the guest sees */
  view: OrderView
  run: { id: string; short: string; country: string; timezone: string; today: string; starts_on: string; ends_on: string }
  /** who sold it: a staff member or a kiosk; null for the online store */
  sold_by: string | null
  /** how many times the booking has been moved */
  moved: number
  /** one line per note: "[when · who] what" */
  notes: string | null
  /** what could still be given back */
  refundable: number
  payments: StaffPayment[]
  tickets: StaffTicket[]
  emails: StaffEmail[]
  audit: AuditEntry[]
  /** what the signed-in account may do with this order right now */
  can: { resend: boolean; move: boolean; refund: boolean; /** it could be refunded, but only by a manager */ refund_needs_manager: boolean }
}

/** full: everything left, every unused ticket cancelled · tickets: only the ones named · amount: money back and nothing cancelled */
export type RefundInput = (
  | { kind: 'full'; reason: string }
  | { kind: 'tickets'; ticket_ids: string[]; reason: string }
  | { kind: 'amount'; amount: number; reason: string }
)
  /** key: the screen's own id for this one refund (8 to 80 letters, digits, - or _). The same key again gets the same answer and pays nothing twice. */
  & { key?: string }
/** what a refund does: how much goes back, where to, and what stops working */
export interface RefundPlan {
  amount: number
  /** where the money goes, gift vouchers first */
  to: { provider: string; reference: string | null; amount: number }[]
  /** the tickets that are cancelled */
  tickets: { id: string; code: string; label: L; admits: number }[]
  /** places that go back on sale */
  places: number
  /** photos paid for and not taken yet that are cancelled too */
  photos: number
  /** the whole order ends up closed */
  closes: boolean
  /** what could still be given back afterwards */
  refundable_after: number
}

/** worth: only for what was free of charge. in_count is how many orders that were, this is what they would have cost, and no money of them is in any sum */
export interface TenderTotal { provider: string; in: number; in_count: number; refunds: number; refund_count: number; net: number; worth?: number }
/** one day at one exhibition, the venue's own day */
export interface DayTotals {
  run_id: string; date: string; timezone: string; currency: string; country: string
  /** the exact moments the venue's day starts and ends */
  from: string; to: string
  /** by way of paying: cash, card_terminal, practice, voucher, comp and invoice always, then any other */
  tenders: TenderTotal[]
  /** every way of paying together, gift vouchers spent among them */
  in: number; refunds: number; net: number
  /** only what is money in hand that day: cash, card machine, practice card and invoice (not gift vouchers spent) */
  money: { in: number; refunds: number; net: number }
  /** orders paid for that day, the tickets made for them (cancelled ones too) and the people the ones still good let in */
  orders: number; tickets: number; people: number
  ticket_types: { name: L; sold: number; cancelled: number }[]
  channels: { channel: OrderView['channel']; orders: number; tickets: number; value: number }[]
  addons: { name: L; qty: number; value: number }[]
  vouchers_sold: { count: number; value: number }
}

/** what a gift voucher can still pay */
export interface VoucherCheck { code: string; balance: number; currency: string; expires_on: string | null }
export interface RefundDone { plan: RefundPlan; order: StaffOrder }
