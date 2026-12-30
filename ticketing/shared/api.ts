// What the server and the web app say to each other: the guest side of the platform.
// Staff screens add their own shapes in api-staff.ts, the back office in api-admin.ts, marketing in api-marketing.ts.
import type { GuestMarketing, Heard, VisitInput } from './api-marketing'

export type Locale = 'en' | 'es'
export const LOCALES: Locale[] = ['en', 'es']
/** a text in each language */
export type L = { en: string; es: string }
export type Access = 'timed' | 'day' | 'open'
export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'
export const WEEKDAYS: Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']   // index = Date#getUTCDay()
export type Weekly = Record<Weekday, [string, string][]>

export interface TaxRule { mode: 'none' | 'included' | 'added'; rate_bps: number; label: L }
export interface FeeRule { per_ticket: number; display: 'included' | 'added' }
export interface Art { hero: string; card: string; tall: string; voucher: string }

/** every error the API answers with */
export interface ApiError { error: { code: string; message: string; fields?: Record<string, string> } }

/** the store's settings, with what this visitor is asked and told about news and about being remembered */
export interface PublicConfig extends GuestMarketing {
  org: string
  /** true while no real money can move: payments are pretend. Whether emails are really sent is a setting of its own */
  practice: boolean
  /** emails really go out: a sending service is set up */
  mail: boolean
  hold_minutes: number
}

export interface VenueView { name: string; city: string; region: string | null; country: string; address: string; timezone: string }

/** an exhibition at a venue, as a card in a list */
export interface RunCard {
  slug: string
  exhibition: string
  name: string
  short: string
  tagline: L
  tint: string
  art: Art
  venue: VenueView
  starts_on: string
  ends_on: string
  /** soon = not open yet (tickets may already be on sale) · open · ended */
  state: 'soon' | 'open' | 'ended'
  currency: string
  /** the store opens in this language for this venue */
  locale: Locale
  from_price: number | null
  access: Access[]
  /** false while sales are paused */
  on_sale: boolean
  /** gift vouchers are sold for it */
  gift: boolean
  is_example: boolean
  /** shown as coming soon: guests can leave their email, nothing is sold and no price is said */
  coming: boolean
  /** a guest can buy tickets here now, also for a show that opens later: it is on sale, not over, and has tickets. Nothing else decides whether "book" is offered */
  can_buy: boolean
}

/** one exhibition with every city guests may know of: what can be done soonest comes first */
export interface ShowCard { slug: string; name: string; short: string; tagline: L; tint: string; art: Art; is_example: boolean; cities: RunCard[] }

/** an extra that comes with a ticket, inside its price */
export interface IncludedView { id: string; code: string; kind: string; name: L; photo: { prints: number; digital: boolean } | null }
export interface TicketTypeView {
  id: string; code: string; name: L; description: L | null; access: Access
  price: number; weekend_price: number | null; peak_price: number | null; admits: number
  /** what every ticket of this type comes with: one of each */
  includes: IncludedView[]
}
export interface AddonView { id: string; code: string; kind: string; name: L; description: L; price: number; photo: { prints: number; digital: boolean } | null }
export interface ProgrammeView { id: string; code: string; kind: 'school' | 'group'; name: L; description: L; price_per_head: number; min_size: number }
export interface VoucherDesign { title: L; blurb: L; amounts: number[] }

export interface RunDetail extends RunCard {
  id: string
  description: L
  highlights: L[]
  ages: L
  duration_minutes: number
  good_to_know: L[]
  faq: { q: L; a: L }[]
  weekly: Weekly
  tax: TaxRule
  fee: FeeRule
  /** guests can move their own booking until this many hours before it; null = ask staff */
  reschedule_cutoff_hours: number | null
  tickets: TicketTypeView[]
  addons: AddonView[]
  programmes: ProgrammeView[]
  voucher: VoucherDesign | null
  /** today's date at the venue */
  today: string
}

/** a show's own page. chosen: the city its address names, or the only one there is; null = the guest has to choose one first */
export interface ShowDetail extends ShowCard {
  description: L; highlights: L[]; ages: L; duration_minutes: number; good_to_know: L[]; faq: { q: L; a: L }[]
  chosen: RunDetail | null
}

export type Availability = 'available' | 'low' | 'sold_out' | 'closed' | 'past'
export interface CalendarDay { date: string; state: Availability; weekend: boolean; peak: boolean; left: number | null }
export interface CalendarView { month: string; access: Access; days: CalendarDay[]; first_available: string | null; last_date: string }
export interface SlotView { time: string; left: number; capacity: number; state: Availability }
export interface DayView {
  date: string
  hours: [string, string][]
  /** entry times, when the run sells timed tickets */
  slots: SlotView[]
  /** day tickets left, when the run sells them */
  day: { left: number; capacity: number; state: Availability } | null
  /** open tickets left, when the run sells them */
  open: { left: number; capacity: number; state: Availability } | null
  /** what each ticket type costs on this date, by ticket type id */
  prices: Record<string, number>
}

export interface QuoteInput {
  run: string
  access: Access
  date?: string
  time?: string
  tickets: { id: string; qty: number }[]
  addons: { id: string; qty: number }[]
  promo?: string
}

export interface PriceLine {
  kind: 'ticket' | 'addon' | 'voucher'; id: string; code: string; name: L; qty: number; unit: number; total: number; admits: number
  /** tickets only: the names of the extras each one comes with. Left out when there are none. */
  includes?: L[]
}
export interface Pricing {
  currency: string
  lines: PriceLine[]
  subtotal: number
  discount: number
  promo: { code: string; label: L } | null
  /** booking fees added on top; 0 when the fee is inside the ticket price */
  fees: number
  tax: number
  tax_mode: TaxRule['mode']
  tax_rate_bps: number
  tax_label: L
  total: number
  /** how many people this lets in */
  places: number
}
export type PromoProblem = 'unknown' | 'not_yet' | 'ended' | 'used_up' | 'other_exhibition' | 'no_tickets'
export interface Quote { pricing: Pricing; promo_problem: PromoProblem | null }

export interface Buyer { name: string; email: string; phone?: string }
/** a kiosk (a request carrying a kiosk's key) may leave the buyer out, or give only part of it */
export interface CreateOrderInput extends QuoteInput, VisitInput {
  buyer: Buyer; locale: Locale
  /** the guest ticked the news box: the id of the words next to it. Not there = not ticked */
  news?: string
  /** the total the guest was shown; the order is refused when the price has changed since */
  expect_total?: number
}
export interface CreateVoucherOrderInput extends VisitInput {
  run: string
  amount: number
  buyer: Buyer
  locale: Locale
  recipient_name: string
  recipient_email: string
  message?: string
}

export interface TicketView {
  code: string; label: L; admits: number; access: Access
  visit_date: string | null; visit_time: string | null
  status: 'valid' | 'used' | 'void'; used_at: string | null
}
export interface PackageView { id: string; label: L; prints: number; digital: boolean; qty: number; used: number }
export interface VoucherView {
  code: string; currency: string; initial: number; balance: number; status: 'active' | 'void'
  recipient_name: string | null; recipient_email: string | null; message: string | null; design: string | null; expires_on: string | null
  /** it went to the recipient by email, or is about to */
  mailed: boolean
}
export interface PaymentView { kind: 'charge' | 'refund'; provider: string; amount: number; at: string }

export interface OrderView {
  number: string
  token: string
  kind: 'tickets' | 'photos' | 'voucher'
  status: 'pending' | 'paid' | 'cancelled' | 'expired' | 'refunded'
  channel: 'online' | 'box_office' | 'kiosk' | 'group'
  locale: Locale
  currency: string
  buyer: { name: string | null; email: string | null }
  run: { slug: string; name: string; short: string; tint: string; art: Art; venue: VenueView; duration_minutes: number; is_example: boolean }
  access: Access | null
  visit_date: string | null
  visit_time: string | null
  pricing: Pricing
  paid: number
  refunded: number
  hold_expires_at: string | null
  /** the time on the server: the clock of the guest's phone may be minutes off */
  now: string
  created_at: string
  paid_at: string | null
  tickets: TicketView[]
  packages: PackageView[]
  voucher: VoucherView | null
  payments: PaymentView[]
  /** the tickets (or the receipt of a gift voucher) went to the buyer by email, or are about to. Without it they are on the order's page only */
  mailed: boolean
  /** the guest may move this booking themselves right now */
  can_move: boolean
  /** … until this moment */
  move_until: string | null
  practice: boolean
  /** made in practice mode, which is over: nobody paid for it, so nothing on it is good for anything */
  practice_over: boolean
  /** the buyer is on the news list: the token that stops it */
  news?: string
  /** put the question "how did you hear about this exhibition?", and what the buyer has answered */
  ask_heard?: boolean
  heard?: Heard | null
}

export interface PayInput {
  /** practice mode only: what the pretend card should do */
  outcome: 'approve' | 'decline'
  /** gift voucher codes to spend first */
  vouchers?: string[]
}

/** what a ticket's QR code opens */
export interface TicketPage {
  ticket: TicketView
  order_number: string | null
  run: OrderView['run']
  practice: boolean
  /** made in practice mode, which is over: it lets nobody in */
  practice_over: boolean
}

export interface GroupRequestInput extends VisitInput {
  run: string
  programme: string
  group_name: string
  contact_name: string
  contact_email: string
  contact_phone?: string
  size: number
  preferred_date?: string
  preferred_time?: string
  notes?: string
  locale: Locale
}
