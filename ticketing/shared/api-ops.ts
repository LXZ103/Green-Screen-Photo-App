// Shapes for the back office's reports, gift vouchers, group and school bookings, and partner sellers.
import type { Access, L, Locale, TaxRule } from './api'

/** a run as these pages list it in their pickers */
export interface OpsRun {
  id: string; slug: string; name: string; short: string
  venue: string; city: string; country: string; currency: string; timezone: string
  /** today's date at the venue */
  today: string
  starts_on: string; ends_on: string
  state: 'soon' | 'open' | 'ended'
  status: 'draft' | 'on_sale' | 'paused' | 'ended'
  is_example: boolean
}
/** a currency the company's venues use; country is set when every venue using it is in one country, so amounts can be written the local way */
export interface OpsCurrency { currency: string; country: string | null }

// ---- reports ----
// What is given free of charge counts among the orders, the tickets and the people everywhere, and never as money.

export const REPORTS = ['sales', 'tickets', 'addons', 'channels', 'payments', 'attendance', 'promos', 'vouchers', 'partners'] as const
export type ReportName = (typeof REPORTS)[number]

/** what a report was asked for: one run or every run, and the first and last day. Days are the venue's own days. */
export interface ReportRange { run: string | null; from: string; to: string }
/** one currency's share of a report. Amounts in different currencies are never added together. */
export interface CurrencyGroup<Row, Total> { currency: string; country: string | null; rows: Row[]; total: Total }

export interface SalesTotals {
  orders: number; tickets: number
  /** what was sold at list price, before discounts */
  gross: number
  discounts: number
  /** booking fees added on top */
  fees: number
  /** all tax, whether it was inside the prices or added at checkout */
  tax: number
  /** the part of the tax that was added on top of the prices */
  tax_added: number
  /** money given back on these days */
  refunds: number
  /** what guests paid less what went back: gross − discounts + fees + tax added on top − refunds */
  net: number
}
export interface SalesDay extends SalesTotals { date: string }
export interface SalesReport { range: ReportRange; groups: CurrencyGroup<SalesDay, SalesTotals>[] }

export interface ItemTotals { qty: number; /** people the tickets let in; 0 for add-ons */ people: number; /** tickets cancelled since (refunds); 0 for add-ons */ cancelled: number; /** at list price, before discounts */ amount: number }
export interface ItemRow extends ItemTotals { run_id: string; run: string; city: string; code: string; name: L }
export interface ItemsReport { range: ReportRange; kind: 'ticket' | 'addon'; groups: CurrencyGroup<ItemRow, ItemTotals>[] }

export type OrderChannel = 'online' | 'box_office' | 'kiosk' | 'group'
export const CHANNELS: OrderChannel[] = ['online', 'box_office', 'kiosk', 'group']
export const CHANNEL_LABELS: Record<OrderChannel, string> = { online: 'online', box_office: 'box office', kiosk: 'kiosk', group: 'group' }
export interface ChannelTotals { orders: number; tickets: number; taken: number; refunds: number; net: number }
export interface ChannelRow extends ChannelTotals { channel: OrderChannel }
export interface ChannelsReport { range: ReportRange; groups: CurrencyGroup<ChannelRow, ChannelTotals>[] }

/** the ways of paying, in the order reports list them */
export const PROVIDERS: string[] = ['practice', 'cash', 'card_terminal', 'voucher', 'comp', 'invoice']
export const PROVIDER_LABELS: Record<string, string> = { practice: 'practice card', cash: 'cash', card_terminal: 'card machine', voucher: 'gift voucher', comp: 'free of charge', invoice: 'invoice' }
export interface PaymentTotals { payments: number; taken: number; refunds: number; net: number }
/** worth: only for what was free of charge. payments is how many orders that were, this is what they would have cost, and nothing of them is in the totals */
export interface PaymentRow extends PaymentTotals { provider: string; worth?: number }
/** money_in: the net of everything except gift vouchers, which bring in no new money */
export interface PaymentsReport { range: ReportRange; groups: CurrencyGroup<PaymentRow, PaymentTotals & { money_in: number }>[] }

export interface AttendanceTotals {
  /** people holding a ticket for that day */
  booked: number
  /** of those, people let in at the door */
  admitted: number
  /** people booked who never came; null until the day is over at the venue */
  no_show: number | null
}
export interface AttendanceDay extends AttendanceTotals { date: string; /** people let in that day on open tickets, which have no date */ open_admitted: number }
export interface AttendanceLine extends AttendanceTotals {
  /** time = one entry time · day = day tickets · open = open tickets used that day · run = one run's whole day */
  kind: 'time' | 'day' | 'open' | 'run'
  /** the entry time, or the run's name */
  label: string
}
export interface AttendanceReport {
  range: ReportRange
  days: AttendanceDay[]
  total: AttendanceTotals & { open_admitted: number }
  /** the one day looked at closely: per entry time for one run, per run for every run */
  day: { date: string; lines: AttendanceLine[] } | null
}

export interface PromoTotals { uses: number; discount: number; sales: number }
export interface PromoRow extends PromoTotals { code: string; label: L | null }
export interface PromosReport { range: ReportRange; groups: CurrencyGroup<PromoRow, PromoTotals>[] }

export interface VoucherCurrencyRow {
  currency: string; country: string | null
  /** vouchers bought on these days, and what was paid for them */
  sold_count: number; sold: number
  /** vouchers given without a sale on these days: from the back office, or free of charge at the box office */
  given_count: number; given: number
  /** spent on orders on these days */
  spent: number
  /** put back on vouchers on these days, by refunds of orders they had paid for */
  refunded: number
  /** taken off vouchers on these days, because their own price was given back to the buyer */
  given_back: number
  /** balances changed by hand on these days, up or down */
  adjusted: number
  /** still to be spent right now, on vouchers that are switched on */
  outstanding_count: number; outstanding: number
}
export interface VouchersReport { range: ReportRange; rows: VoucherCurrencyRow[] }

export interface PartnerReportRow { partner_id: string; partner: string; code: string; run_id: string; run: string; city: string; imported: number; used: number; not_used: number }
export interface PartnersReport { range: ReportRange; partner: string | null; rows: PartnerReportRow[]; total: { imported: number; used: number; not_used: number } }

// ---- gift vouchers ----

export interface OpsVoucherRow {
  id: string; code: string; currency: string; country: string | null
  initial: number; balance: number; status: 'active' | 'void'
  purchaser_name: string | null; purchaser_email: string | null
  recipient_name: string | null; recipient_email: string | null
  /** sold = bought in the store or at the box office · issued = given by staff without a sale */
  source: 'sold' | 'issued'
  order_number: string | null
  created_at: string
  /** made in practice mode, which is over: it cannot be spent */
  practice_over: boolean
}
export interface OpsVoucherList { rows: OpsVoucherRow[]; total: number }
export interface OpsVoucherTx {
  id: string; kind: 'issue' | 'spend' | 'refund' | 'adjust'
  /** how the balance moved: plus for money put on the voucher, minus for money taken off */
  change: number
  /** the order that spent it or gave it back, when there is one. An 'adjust' with an order is a refund of the voucher's own price; one made by hand has none */
  order_id: string | null; order_number: string | null; order_token: string | null
  by: string | null; reason: string | null; at: string
}
export interface OpsVoucher extends OpsVoucherRow {
  message: string | null; expires_on: string | null
  order: { id: string; number: string; token: string; status: string; channel: string; buyer_name: string | null; buyer_email: string | null; total: number; paid_at: string | null; exhibition: string } | null
  history: OpsVoucherTx[]
  /** when it is off: who switched it off, when, and why */
  switched_off: { at: string; by: string | null; reason: string | null } | null
}
export interface IssueVoucherInput { amount: number; currency: string; recipient_name: string; recipient_email: string; reason: string; message?: string; locale: Locale }
/** amount: plus to add, minus to take off, in the currency's smallest unit */
export interface AdjustVoucherInput { amount: number; reason: string }

// ---- groups and schools ----

export type GroupStatus = 'requested' | 'quoted' | 'confirmed' | 'declined' | 'cancelled'
export const GROUP_STATUSES: GroupStatus[] = ['requested', 'quoted', 'confirmed', 'declined', 'cancelled']
export type GroupTender = 'invoice' | 'cash' | 'card_terminal' | 'comp'
export const GROUP_TENDERS: GroupTender[] = ['invoice', 'cash', 'card_terminal', 'comp']

export interface OpsGroupRow {
  id: string; reference: string; kind: 'school' | 'group'; status: GroupStatus
  group_name: string; contact_name: string; contact_email: string
  size: number; preferred_date: string | null; preferred_time: string | null
  run_id: string; run: string; city: string; currency: string; country: string; timezone: string
  /** the agreed price per person: the programme's price until a quote changes it */
  price_per_head: number | null
  created_at: string; updated_at: string
}
export interface OpsGroupList { rows: OpsGroupRow[]; counts: Record<GroupStatus, number> }
export interface OpsGroup extends OpsGroupRow {
  contact_phone: string | null; locale: Locale
  notes: string | null; staff_notes: string | null
  programme: { id: string; code: string; name: L; description: L; price_per_head: number; min_size: number } | null
  venue: string
  /** today's date at the venue */
  today: string
  starts_on: string; ends_on: string
  tax: TaxRule
  /** how a group is booked on this run, and the ticket it is booked on; null when the run has no single ticket to use */
  booking: { access: Access; ticket: L } | null
  order: { id: string; number: string; token: string; status: string; total: number; paid: number; refunded: number; visit_date: string | null; visit_time: string | null; tickets: number; provider: string | null } | null
}
export interface GroupQuoteInput { price_per_head: number; staff_notes?: string; message?: string }
export interface GroupConfirmInput { date?: string; time?: string; size: number; pay: GroupTender; reference?: string }
export interface GroupCloseInput { note: string }

// ---- partner sellers ----

export interface OpsPartner {
  id: string; name: string; code: string
  /** commission in basis points: 1250 = 12.5 % */
  commission_bps: number
  active: boolean; created_at: string
  /** tickets imported that still count, and how many of them were used at the door */
  imported: number; used: number
}
export interface PartnerInput { name: string; code: string; commission_bps: number; active: boolean }

export interface ImportProblem { /** the row in the file, as a spreadsheet numbers it: the header is row 1 */ row: number; code: string | null; problem: string }
export interface ImportInput { partner_id: string; run_id: string; csv: string; filename?: string }
/** what a list would do, or did */
export interface ImportOutcome {
  /** rows in the file, not counting the header and blank lines */
  total: number
  /** tickets made, or that would be made */
  created: number
  skipped: number
  /** people those tickets let in */
  people: number
  by_access: Record<Access, number>
  /** the rows that were skipped and why; long lists are cut short, see skipped for the real count */
  problems: ImportProblem[]
}
export interface ImportDone extends ImportOutcome { id: string }
export interface OpsImportRow {
  id: string; partner_id: string; partner: string; run_id: string; run: string; city: string
  filename: string | null; total: number; created: number; skipped: number
  /** of the tickets it made: used at the door, and cancelled by undoing */
  used: number; voided: number
  by: string | null; created_at: string
  undone: boolean
  /** true while none of its tickets has been used */
  can_undo: boolean
}
export interface OpsImport extends OpsImportRow { problems: ImportProblem[] }
