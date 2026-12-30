// Shapes for the back office: setting up exhibitions, venues, runs, tickets and prices; orders; staff, devices, emails and the activity log.
import type { Access, Art, DayView, L, Locale, Pricing, TaxRule, VoucherDesign, Weekly } from './api'
import type { Role } from './api-staff'

export type RunStatus = 'draft' | 'on_sale' | 'paused' | 'ended'
export const RUN_STATUSES: RunStatus[] = ['draft', 'on_sale', 'paused', 'ended']
export type OrderStatus = 'pending' | 'paid' | 'cancelled' | 'expired' | 'refunded'
export const ORDER_STATUSES: OrderStatus[] = ['paid', 'pending', 'refunded', 'expired', 'cancelled']
export type OrderChannel = 'online' | 'box_office' | 'kiosk' | 'group'
export const ORDER_CHANNELS: OrderChannel[] = ['online', 'box_office', 'kiosk', 'group']
export type AddonKind = 'photo_package' | 'audio_guide' | 'souvenir' | 'parking' | 'experience' | 'other'
export const ADDON_KINDS: AddonKind[] = ['photo_package', 'audio_guide', 'souvenir', 'parking', 'experience', 'other']
export const STAFF_ROLES: Role[] = ['owner', 'manager', 'box_office', 'door']

/** one page of a long list, newest first */
export interface Paged<T> { rows: T[]; page: number; per_page: number; total: number; has_more: boolean }

// ---- overview ----

export interface TodayDay { date: string; open: boolean; booked: number; capacity: number }
export interface TodayRun {
  id: string; slug: string; name: string; short: string; tint: string
  venue: string; city: string; country: string; currency: string; timezone: string
  /** today's date at the venue */
  today: string
  state: 'soon' | 'open' | 'ended'
  starts_on: string; ends_on: string
  /** an invented exhibition: its dates and prices are made up, and lists say so */
  is_example?: boolean
  hours: [string, string][]
  /** people booked for today, and how many today can take */
  booked: number; capacity: number
  /** how many places the box office can still sell for today: entry times that are over do not count any more */
  left: number
  /** people let in at the door so far today */
  admitted: number
  /** of them with an open ticket: nobody could know that they come today, so they were never in "booked" */
  admitted_open: number
  /** money paid in today less money refunded today, in the run's currency; gift voucher spends and free tickets are not money */
  taken: number
  /** the seven days after today */
  days: TodayDay[]
}
export interface TodayView {
  runs: TodayRun[]
  attention: {
    group_requests: number
    /** emails that were refused at least once and have not gone out since: given up, or waiting for the next try */
    failed_emails: number
    ending: { id: string; name: string; venue: string; city: string; ends_on: string; days_left: number }[]
  }
  /** how many runs exist at all, so an empty page can say what to do next */
  runs_total: number
}

// ---- orders ----

export interface AdminOrderRow {
  id: string; number: string
  kind: 'tickets' | 'photos' | 'voucher'
  status: OrderStatus; channel: OrderChannel
  buyer_name: string | null; buyer_email: string | null
  run_id: string; run_name: string; run_short: string; city: string; country: string; timezone: string
  currency: string; total: number; refunded: number; /** people who can still come: cancelled tickets do not count */ places: number
  access: Access | null; visit_date: string | null; visit_time: string | null
  created_at: string
  /** made in practice mode, which is over: nobody paid for it, and it is in no count */
  practice_over: boolean
  /** given free of charge: the total is what it would have cost */
  free: boolean
}
export type AdminOrderList = Paged<AdminOrderRow>

export interface AdminOrderLine {
  id: string; kind: 'ticket' | 'addon' | 'voucher'; code: string | null; name: L; qty: number; unit_price: number; total: number; admits: number
  /** the extras each ticket came with */
  includes: L[]
}
export interface AdminPayment {
  id: string; kind: 'charge' | 'refund'; provider: string; amount: number; status: 'succeeded' | 'failed'
  reference: string | null; reason: string | null
  /** who took it: a staff member's name, or null when the guest paid online or at a kiosk */
  by: string | null
  at: string
}
export interface AdminTicket {
  id: string; code: string; label: L; admits: number; access: Access
  visit_date: string | null; visit_time: string | null
  status: 'valid' | 'used' | 'void'; used_at: string | null; used_by: string | null
}
export interface AdminPackage { id: string; label: L; prints: number; digital: boolean; qty: number; used: number; status: 'active' | 'void' }
export interface AdminOrderEmail { id: string; to_email: string; subject: string; kind: string; status: 'outbox' | 'sent' | 'failed'; error: string | null; created_at: string; send_after: string | null }
/** currency: what the amounts in the detail are in, when the entry is about an order, a run or something a run sells */
export interface ActivityRow { id: string; at: string; actor: string; staff_id: string | null; action: string; entity: string | null; entity_id: string | null; detail: unknown; currency: string | null; /** the run it is about, "Titanic, Chicago": the detail keeps only its address */ run: string | null }

export interface AdminOrder {
  id: string; number: string; token: string
  kind: 'tickets' | 'photos' | 'voucher'
  status: OrderStatus; channel: OrderChannel; locale: Locale
  currency: string
  buyer: { name: string | null; email: string | null; phone: string | null; marketing: boolean }
  run: { id: string; slug: string; name: string; short: string; venue: string; city: string; country: string; timezone: string; today: string }
  access: Access | null; visit_date: string | null; visit_time: string | null; /** people who can still come: cancelled tickets do not count */ places: number
  pricing: Pricing
  paid: number; refunded: number
  /** what could still be given back */
  refundable: number
  promo_code: string | null
  created_at: string; paid_at: string | null; closed_at: string | null; hold_expires_at: string | null
  /** made in practice mode, which is over: its tickets let nobody in, and a refund only cancels them */
  practice_over: boolean
  /** how many times the booking has been moved */
  moved: number
  notes: string | null
  /** who made the order: a staff member's or a device's name; null when the guest bought online */
  sold_by: string | null
  group_booking_id: string | null
  lines: AdminOrderLine[]
  payments: AdminPayment[]
  tickets: AdminTicket[]
  packages: AdminPackage[]
  voucher: { code: string; initial: number; balance: number; status: 'active' | 'void'; recipient_name: string | null; recipient_email: string | null } | null
  emails: AdminOrderEmail[]
  activity: ActivityRow[]
  can: { resend: boolean; move: boolean; refund: boolean }
}

export type RefundInput =
  | { mode: 'full'; reason: string }
  | { mode: 'tickets'; ticket_ids: string[]; reason: string }
  | { mode: 'amount'; amount: number; reason: string }

/** exactly what a refund would do, worked out by the same rules that will carry it out */
export interface RefundPreview {
  amount: number
  currency: string
  /** where the money goes: gift vouchers first, then the way the rest was paid */
  back_to: { provider: string; reference: string | null; amount: number }[]
  tickets_cancelled: number
  /** places that go back on sale */
  places_freed: number
  packages_cancelled: number
  /** true when nothing is left on the order afterwards: it is marked refunded */
  closes_order: boolean
  /** what could still be refunded afterwards */
  left_after: number
}

/**
 * a refund as it is sent: with "expect", it only goes through when it gives back exactly the amount the screen showed. "key" is made by the
 * screen (8 to 80 letters, digits, - or _) and kept until an answer comes: the same refund sent twice then pays once, and a changed one is refused.
 */
export type RefundRequest = RefundInput & { expect?: number; key?: string }
export interface RefundDone { refund: RefundPreview; order: AdminOrder }

export interface MoveOptions { day: DayView; places_needed: number; access: Access }

// ---- set up ----

export interface ExhibitionContent { tagline: L; description: L; highlights: L[]; ages: L; good_to_know: L[]; faq: { q: L; a: L }[] }
export interface ExhibitionInput {
  slug: string; name: string; short: string
  content: ExhibitionContent
  art: Art
  tint: string
  duration_minutes: number
  voucher: VoucherDesign | null
  active: boolean
}
export interface AdminExhibition extends ExhibitionInput {
  id: string; sort: number; created_at: string
  runs: number; runs_on_sale: number
  /** the currencies of the venues it runs at: voucher amounts are in these */
  currencies: string[]
}

export interface VenueInput {
  name: string; city: string; region: string | null; country: string; address: string
  timezone: string; currency: string; locale: Locale
  tax: TaxRule
}
export interface AdminVenue extends VenueInput {
  id: string; created_at: string
  runs: number
  /** once orders exist here the currency can no longer change */
  has_orders: boolean
}

export interface RunInput {
  exhibition_id: string; venue_id: string; slug: string; status: RunStatus
  starts_on: string; ends_on: string
  weekly: Weekly; closed_dates: string[]; peak_dates: string[]
  slot_minutes: number; slot_capacity: number; last_entry_minutes: number
  day_capacity: number | null; open_capacity: number | null
  fee_per_ticket: number; fee_display: 'included' | 'added'
  /** hours before the visit until which guests may move their own booking; null = only staff can */
  reschedule_cutoff_hours: number | null
  early_minutes: number; late_minutes: number
}
export interface AdminRunRow {
  id: string; slug: string; status: RunStatus; state: 'soon' | 'open' | 'ended'
  /** while it is a draft or paused, guests see it as coming soon */
  announced: boolean
  starts_on: string; ends_on: string; is_example: boolean
  exhibition_id: string; exhibition: string; short: string; tint: string; exhibition_active: boolean
  venue_id: string; venue: string; city: string; country: string; currency: string; timezone: string
  /** ticket types switched on */
  ticket_types: number
  /** people holding a ticket that has not been cancelled */
  people: number
}
export interface AdminRun extends RunInput, Omit<AdminRunRow, keyof RunInput> {
  /** today's date at the venue */
  today: string
  /** paid orders, and the people booked on today or a later date */
  orders: number
  upcoming_people: number
  last_booked_date: string | null
}
/** what a change to dates, hours or entry times would leave behind. Nothing is ever cancelled by a change. */
export interface RunImpact {
  /** people booked, from today on, on a day the new settings close */
  closed_day_people: number
  /** people booked at an entry time the new settings no longer have */
  no_time_people: number
  orders: number
  /** the first few dates concerned */
  dates: string[]
}

export interface TicketTypeInput {
  code: string; name: L; description: L | null; access: Access
  price: number; weekend_price: number | null; peak_price: number | null
  admits: number; online: boolean; active: boolean
  /** the add-ons (by id) that come with every ticket of this type, inside its price: one of each */
  includes: string[]
}
export interface AdminTicketType extends TicketTypeInput { id: string; run_id: string; sort: number; sold: number }

export interface AddonInput {
  code: string; kind: AddonKind; name: L; description: L; price: number
  photo: { prints: number; digital: boolean } | null
  active: boolean
}
export interface AdminAddon extends AddonInput { id: string; run_id: string; sort: number; sold: number }

export interface ProgrammeInput { code: string; kind: 'school' | 'group'; name: L; description: L; price_per_head: number; min_size: number; active: boolean }
export interface AdminProgramme extends ProgrammeInput { id: string; run_id: string; requests: number }

export interface PromoInput {
  code: string; label: L; kind: 'percent' | 'amount'
  /** percent: 1 to 100 · amount: smallest unit of the run's currency */
  value: number
  max_uses: number | null
  /** first and last day it works, by the venue's calendar; null = no limit */
  starts_on: string | null; ends_on: string | null
  /** run = only this run · all = every run */
  scope: 'run' | 'all'
  active: boolean
}
export interface AdminPromo extends PromoInput {
  id: string; run_id: string | null; used: number; created_at: string
  /** an amount off: the currency it is in. null for a percentage */
  currency: string | null
}

export interface CapacitySlot {
  time: string
  booked: number
  /** places kept for a few minutes while someone is paying */
  held: number
  capacity: number
  /** this time's own capacity when it differs from the run's; null = the run's number */
  override: number | null
  closed: boolean
  past: boolean
  hall?: CapacityPool['hall']; fever?: CapacityPool['fever']
}
export interface CapacityPool {
  booked: number; held: number; capacity: number; override: number | null; closed: boolean
  /** how many people come in altogether; capacity is what we sell of them */
  hall?: number
  /** the places fever sells of them, and has sold. own: this time has numbers of its own. null: fever sells none here */
  fever?: { kept: number; sold: number; own: boolean } | null
}
export interface CapacityDay {
  date: string
  today: string
  starts_on: string; ends_on: string
  hours: [string, string][]
  /** the date is on the run's list of closed dates */
  closed_date: boolean
  /** the run's own people-per-entry-time */
  slot_capacity: number
  slots: CapacitySlot[]
  /** day tickets for this date, when the run sells them */
  day: CapacityPool | null
  /** open tickets for the whole run, when the run sells them */
  open: CapacityPool | null
}
export interface CapacityChange { date: string; kind: 'slot' | 'day'; time?: string; closed?: boolean; capacity?: number | null }

export interface OrgSettings {
  name: string
  /** box-office accounts may give refunds; off = managers only */
  box_office_refunds: boolean
  support_email: string | null
}

// ---- people and devices ----

export interface AdminStaff {
  id: string; name: string; email: string; role: Role; active: boolean
  created_at: string; last_login_at: string | null
  /** devices this person is signed in on right now */
  sessions: number
  you: boolean
}
export interface NewStaffInput { name: string; email: string; role: Role; password: string }

export interface AdminDevice {
  id: string; kind: 'booth' | 'kiosk'; name: string
  /** the last four characters of its key; the key itself is never stored */
  key_hint: string
  run_id: string | null; run_name: string | null
  active: boolean; last_seen_at: string | null; created_at: string
}
/** the answer to making a key: the only time the key itself is ever sent */
export interface NewDeviceKey { device: AdminDevice; key: string }

export interface AdminEmailRow {
  id: string; to_email: string; subject: string; kind: string
  /** error says why it was refused the last time, also while it is still in the outbox. The filter "failed" finds both. */
  status: 'outbox' | 'sent' | 'failed'; error: string | null
  order_id: string | null; order_number: string | null
  created_at: string; sent_at: string | null
  /** in the outbox: when it is tried (again). null = kept here and never sent */
  send_after: string | null
}
export interface AdminEmail extends AdminEmailRow { html: string; body_text: string }
export interface AdminEmailList extends Paged<AdminEmailRow> { kinds: string[] }

export interface ActivityList extends Paged<ActivityRow> { actors: string[]; actions: string[] }
