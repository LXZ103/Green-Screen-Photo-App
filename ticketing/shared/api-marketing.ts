// Shapes for marketing: where buyers came from, named links, fever's sales, the news list, the waiting lists and ad trackers.
import type { Locale } from './api'
import type { ReportRange } from './api-ops'

// ---- where a buyer came from ----

export const AD_COMPANIES = ['google', 'meta', 'tiktok', 'microsoft', 'linkedin', 'pinterest', 'snapchat', 'x'] as const
export type AdCompany = (typeof AD_COMPANIES)[number]
/** the mark an ad puts into an address, and whose it is. Upper and lower case matter */
export const AD_MARKS: [string, AdCompany][] = [
  ['gclid', 'google'], ['wbraid', 'google'], ['gbraid', 'google'], ['dclid', 'google'], ['fbclid', 'meta'], ['ttclid', 'tiktok'],
  ['msclkid', 'microsoft'], ['li_fat_id', 'linkedin'], ['epik', 'pinterest'], ['ScCid', 'snapchat'], ['twclid', 'x'],
]
/** for staff screens */
export const AD_LABELS: Record<AdCompany, string> = {
  google: 'an ad on google', meta: 'an ad on facebook or instagram', tiktok: 'an ad on tiktok', microsoft: 'an ad on bing', linkedin: 'an ad on linkedin', pinterest: 'an ad on pinterest',
  snapchat: 'an ad on snapchat', x: 'an ad on x',
}
/** what one visit brought along. All empty: nothing worth keeping */
export interface Arrival {
  source: string | null; medium: string | null; campaign: string | null; content: string | null; term: string | null
  ad: AdCompany | null
  /** the ad's own mark, as it came: "gclid=Cj0K…". Kept only after a yes to ads */
  ad_click: string | null
  /** the other website's name, without www. */
  site: string | null
}
/** what the store sends about an arrival: everything after the question mark, and the other website's name */
export interface ArrivalInput { query: string; site: string | null }
/** what the store says about this visit with an order, a gift order and a group request */
export interface VisitInput {
  /** it began at our own address, without a link, an ad or another website */
  straight?: boolean
  /** how it began, for as long as the server has not got it: nobody has answered yet, or it could not be reached or had too much to do. It decides what it may keep of this */
  arrival?: ArrivalInput
}

export const HEARD = ['poster', 'friends', 'social', 'search', 'newsletter', 'press', 'passing', 'fever', 'other'] as const
export type Heard = (typeof HEARD)[number]
/** for staff screens; guests read i18n heard.* */
export const HEARD_LABELS: Record<Heard, string> = {
  poster: 'poster or flyer', friends: 'friends or family', social: 'social media', search: 'search or a website', newsletter: 'a newsletter',
  press: 'radio, tv or press', passing: 'walked past', fever: 'fever', other: 'something else',
}

/** the groups of the report, in the order it lists them */
export const SOURCE_KINDS = ['link', 'words', 'ad', 'site', 'shop', 'heard', 'straight', 'unknown'] as const
export type SourceKind = (typeof SOURCE_KINDS)[number]

/** the line "came from" on an order in the back office */
export interface OrderSource { kind: SourceKind; label: string; link_id: string | null; heard: Heard | null }

/** news: what its buyer said about news. ticked = said yes before the exact words were kept */
export interface OrderCameFrom { source: OrderSource; news: 'on' | 'waiting' | 'stopped' | 'ticked' | null }

// ---- named links ----

export const LINK_PLACES = ['poster', 'newsletter', 'social', 'ad', 'partner', 'other'] as const
export type LinkPlace = (typeof LINK_PLACES)[number]
export const LINK_PLACE_LABELS: Record<LinkPlace, string> = {
  poster: 'poster or flyer', newsletter: 'newsletter', social: 'social post', ad: 'paid ad', partner: 'a partner’s page', other: 'somewhere else',
}
/** the choices offered under "social post" and "paid ad"; anything else is typed */
export const LINK_DETAILS: Partial<Record<LinkPlace, string[]>> = {
  social: ['instagram', 'facebook', 'tiktok', 'youtube', 'x'], ad: ['google', 'facebook', 'instagram', 'tiktok'],
}
export type LinkOpens = 'own' | 'fever' | 'both'
export interface LinkInput {
  /** null = the front page */
  run_id: string | null
  place: LinkPlace
  /** where the poster hangs, which network, whose page. Needed for every place but poster and newsletter */
  detail: string | null
  name: string
  opens: LinkOpens
  fever_url: string | null
  promo: string | null
}
/** what may change later: the words in the address never do */
export interface LinkChange { name?: string; promo?: string | null; active?: boolean }
export interface LinkMoney { currency: string; country: string | null; stays: number }
export interface LinkRow {
  id: string; name: string; place: LinkPlace; detail: string | null
  run_id: string | null
  /** "titanic, chicago", or "the front page" */
  run: string
  active: boolean; is_example: boolean; created_at: string
  visits: number; orders: number; tickets: number
  /** people go straight to its fever page, so visits to that page are not in visits */
  uncounted: boolean
  money: LinkMoney[]
}
export interface LinkView extends LinkRow {
  /** who made it */
  by: string | null
  promo: string | null
  ours: number; fever: number
  /** the short addresses, and the long ones with the words in them. null: the link does not open that page */
  own: string | null; own_long: string | null
  fever_page: string | null; fever_long: string | null
  /** the name of the site the fever address belongs to */
  fever_site: string | null
  /** why the long address to fever is the one to use: an ad company allows no link that jumps on, or this shop is still in practice mode and may get another address */
  direct: 'ad' | 'practice' | null
  /** how wide its code has to be printed at least; null when there is none */
  own_cm: number | null; fever_cm: number | null
  /** guests cannot see its exhibition yet */
  not_yet: boolean
  /** as in the list */
  which: 'real' | 'practice'; both: boolean; practice: boolean
}
export interface LinksPage {
  rows: LinkRow[]
  /** how many of the links asked for were put away, whether they are in rows or not */
  put_away: number
  /** the runs a link can be for; fever_url = the address used last for that run */
  runs: { id: string; name: string; city: string; slug: string; fever_url: string | null; ended: boolean }[]
  which: 'real' | 'practice'
  both: boolean
  practice: boolean
}

// ---- the report "where sales came from" ----

export const SELLERS = ['all', 'ours', 'fever'] as const
export type Seller = (typeof SELLERS)[number]
export interface SourceNumbers { orders: number; tickets: number; /** what guests paid */ taken: number; /** paid back on these days */ back: number; /** taken less back */ stays: number }
/**
 * what is missing in the visits to a link. partly: some went straight to fever, and are not in the number. With the others there is no number.
 * straight: all of them did · elsewhere: it was made for another exhibition than the one asked for · page: it opens no page of the seller asked for
 */
export type NoVisits = 'partly' | 'straight' | 'elsewhere' | 'page'
export interface SourceRow extends SourceNumbers {
  kind: SourceKind
  /** what makes two rows the same one: the link's id, "campaign|source", the ad company, the website, the answer; empty for the others */
  key: string
  label: string
  /** how often the link was opened on these days; null where nothing is counted */
  visits: number | null
  why: NoVisits | null
  /** of the orders: how many were ours, how many fever's */
  ours: number; fever: number
}
/** why orders stand under "we don't know" */
export interface UnknownReasons { /** desk, kiosk, group: nobody asked, or no answer */ desk: number; /** online: no yes to being remembered */ online: number; /** made before the question existed */ before: number; /** fever sent no word */ fever: number }
export interface SourcesGroup {
  currency: string; country: string | null
  /** the 200 largest, sorted by kind and then by money; the rest stands in more */
  rows: SourceRow[]
  more: (SourceNumbers & { rows: number }) | null
  total: SourceNumbers & Pick<SourceRow, 'ours' | 'fever'> & { visits: number }
  /** orders with a known source */
  known: number
  unknown: UnknownReasons
  /** fever's own booking fee on these orders. It is in no number above */
  fever_fee: number
  /** fever orders that do not say what the fee was */
  fever_fee_unknown: number
  /** fever orders without any amount */
  without_amount: number
}
export interface SourcesReport {
  range: ReportRange
  sellers: Seller
  /** real sales, or sales made in practice mode and examples. The two are never added together */
  which: 'real' | 'practice'
  /** both kinds exist, so the page offers the two */
  both: boolean
  /** the day we began to keep where buyers came from */
  since: string | null
  groups: SourcesGroup[]
  /** null: the company has no fever sales */
  fever: { /** when the newest fever sale we hold was made */ newest: string | null; /** its day at the venue, when the list it came in has days and no times */ newest_day: string | null; /** when we last heard from fever or loaded a file */ got: string | null; /** orders waiting for an exhibition */ waiting: number; /** this server can ask fever for newer figures */ feed: boolean } | null
  /** the companies whose ad trackers are set up */
  trackers: string[]
  /** the shop is in practice mode */
  practice: boolean
}

// ---- what guests are asked and told ----

/** a text a guest answers to. id names these exact words; it goes back with the answer */
export interface GuestText { id: string; text: string }
export const TRACKER_MAKERS = ['google', 'google_ads', 'meta', 'tiktok'] as const
export type TrackerMaker = (typeof TRACKER_MAKERS)[number]
export interface PrivacyAnswer { link: boolean; stats: boolean; ads: boolean }
export interface PrivacyView {
  /** what this browser answered, while that still holds */
  answer: PrivacyAnswer | null
  /** the browser itself asks not to be tracked (global privacy control, or the older "do not track") */
  signal: boolean
  /** whether to put the question. 'arrived': only to somebody who came with something to remember. 'kept': the link is remembered already, and the question is whether that is all right */
  ask: 'no' | 'arrived' | 'kept' | 'yes'
  /** visit counters are set up */
  stats: boolean
  /** the companies whose ad trackers are set up, as guests read them */
  ads: string[]
  /** countries of shows where the words may be kept until somebody says no; empty unless the owner switched it on */
  until_no: string[]
  /** a link is being remembered for this browser although nobody has answered yet */
  kept: boolean
  /** the question at the foot of the page */
  words: { en: GuestText; es: GuestText }
  /** the page "your privacy choices": one line for each switch and one for what it means, in this order */
  choices: { en: GuestText; es: GuestText }
}
/** GET /api/config */
export interface GuestCompany { name: string; postal_address: string; support_email: string; privacy_url: string }
export interface GuestMarketing {
  company: GuestCompany
  privacy: PrivacyView
  /** the news box; null while the company's address, email or privacy page is missing */
  news: { en: GuestText; es: GuestText } | null
  /** the small print of the waiting list; null as above */
  waiting: { en: GuestText; es: GuestText } | null
}
export interface PrivacyInput extends PrivacyAnswer { words: string; arrival?: ArrivalInput }

/** GET /api/news/:token: the page behind the links in emails */
export interface NewsTokenView {
  kind: 'news' | 'waiting'
  company: string
  /** ask = not confirmed yet · on · stopped */
  state: 'ask' | 'on' | 'stopped'
  /** waiting only: the exhibition */
  show: string | null
  locale: Locale
}

// ---- ad trackers ----

/** ids only, never code */
export interface TrackerSet { google?: string; google_ads?: string; meta?: string; tiktok?: string }
/** null = the same as the company · off = none · otherwise its own */
export type RunTrackers = null | { off: true } | TrackerSet
/** GET /api/trackers: what this page may start; {} = nothing */
export type TrackersToRun = TrackerSet
export interface TrackersPage {
  practice: boolean
  /** what still has to be filled in before a tracker starts */
  missing: CompanyField[]
  /** the makers this server lets in (AD_TRACKERS) */
  allowed: ('google' | 'meta' | 'tiktok')[]
  company: TrackerSet
  runs: { id: string; name: string; city: string; is_example: boolean; trackers: RunTrackers }[]
  /** the last 30 days, in numbers of answers */
  answers: { all: number; link: number; stats: number; ads: number }
  /** what would be told about the last sale; null when nothing was sold online yet */
  last_sale: SaleFacts | null
}
export interface SaleItem { id: string; name: string; kind: 'ticket' | 'addon'; /** as "32.90" */ price: string; qty: number }
/** all a tracker is ever told about a sale. No name, no address, no phone number, no ticket code, no order address */
export interface SaleFacts {
  order: string
  /** without tax and without what a gift voucher paid, as "32.90" */
  value: string
  tax: string
  currency: string
  promo: string | null
  /** the show's address name: "titanic-chicago" */
  show: string
  items: SaleItem[]
}
/** POST /api/orders/:token/told. Answers a sale once and never again; stats and ads say what the buyer allowed. click: the ad's mark, "gclid=Cj0K…", only with ads */
export interface SaleTold { sale: SaleFacts | null; stats: boolean; ads: boolean; click: string | null }

// ---- the company, as guests see it ----

export const COMPANY_FIELDS = ['postal_address', 'support_email', 'privacy_url'] as const
export type CompanyField = (typeof COMPANY_FIELDS)[number]
export interface CompanySettings {
  postal_address: string; privacy_url: string
  /** keep the words of a link until somebody says no, for shows in the united states, australia and mexico */
  remember_until_no: boolean
}
/** the support email is changed where it always was, in the settings form */
export interface CompanyPage extends CompanySettings { name: string; support_email: string; missing: CompanyField[]; /** this person may change it */ can_change: boolean }

// ---- the news list and the waiting lists ----

export interface NewsPerson {
  id: string; email: string
  state: 'on' | 'waiting' | 'stopped'
  since: string
  /** "while buying tickets for titanic, chicago" */
  how: string
  locale: Locale
  /** what they said yes to, word for word */
  words: string
  is_example: boolean
}
export interface NewsPageView {
  /** still missing before guests see the box */
  missing: CompanyField[]
  practice: boolean
  on: number; waiting: number; stopped: number
  /** orders that said yes before the exact words were kept */
  old_ticks: number
  /** null: no fever sales. of = orders that say yes or no */
  fever: { yes: number; of: number } | null
  /** the newest 50, or what was looked for */
  people: NewsPerson[]
}
export interface WaitingRow {
  run_id: string; exhibition: string; city: string; country: string
  /** what a guest finds today: tickets on sale, or not yet */
  on_sale: boolean
  /** people not told yet */
  waiting: number
  /** of the emails written: gone out, still to go */
  sent: number; to_send: number
  /** the fever page last used for this run */
  fever_url: string | null
  /** emails a day this app sends to a waiting list */
  a_day: number
}

// ---- fever ----

export type FeverTicketState = 'valid' | 'used' | 'cancelled' | 'moved'
/** ticket: lets people in · extra: a photo, a souvenir · fee: something fever charges for itself */
export type FeverTicketKind = 'ticket' | 'extra' | 'fee'
/** one line of a fever order. price, discount and fee are for one, in whole minor units; null = not told */
export interface FeverTicketIn {
  ref: string; name: string; kind: FeverTicketKind; free: boolean; qty: number
  price: number | null; discount: number; fee: number | null
  visit_date: string | null; visit_time: string | null
  state: FeverTicketState
  /** the code itself; it is kept only as a hash */
  door_code: string | null
}
/** one fever order, however it came to us. No name, no email address, no phone number */
export interface FeverOrderIn {
  ref: string
  /** the order this one took the place of */
  parent_ref: string | null
  show: { ref: string; name: string; city: string | null; timezone: string | null }
  sold_at: string
  currency: string
  /** what the payment lines add up to; null = not told */
  paid: number | null
  /** at null: the file does not say when. The day we first heard of it counts then */
  paid_back: { at: string | null; amount: number }[]
  source: string | null; medium: string | null; campaign: string | null; content: string | null; term: string | null
  site: string | null; channel: string | null; own_shop: boolean
  promo: string | null
  news: boolean | null
  changed_at: string | null
  tickets: FeverTicketIn[]
}
export interface FeverCounts { orders: number; fresh: number; changed: number; same: number }
export interface FeverFileCheck extends FeverCounts {
  /** orders fever's own feed has already brought; the file leaves them alone */
  from_feed: number
  /** of the changed ones: orders with tickets that are kept and not in the file, when nothing says which they are or what they cost. They go */
  fewer: number
  /** of the changed ones: numbers that have stood for another sale until now. That one goes */
  other: number
  /** of the new ones, before they are loaded: sales that are in already under another number · the file they came from, the newest when there are more */
  again: number; again_in: string | null
}
export interface FeverFileInput {
  filename: string
  /** what staff matched, kept for the next file */
  columns: Record<string, string>
  words: Record<string, 'back' | 'cancelled' | 'valid'>
  /** the file's clock: the venue's own, or utc */
  zone: 'venue' | 'utc'
  dates: 'dmy' | 'mdy' | null; price_is: 'each' | 'row' | null
  /** the events in this file and the exhibition each one is; run_id null = not one of ours */
  shows: { ref: string; name: string; run_id: string | null }[]
  left_out: { row: number; reason: string }[]
  /** rows in the file */
  rows: number
  /** the first part has no file_id; the answer names it, and the next parts carry it */
  file_id?: string
  last: boolean
  orders: FeverOrderIn[]
}
export interface FeverFileRow { id: string; filename: string; by: string | null; at: string; fresh: number; changed: number; left_out: number; problems: { row: number; reason: string }[]; can_take_back: boolean; is_example: boolean }
export interface FeverShowRow {
  /** ref: the number fever gives the event, or the name a file calls it by */
  id: string; ref: string; name: string; city: string | null; currency: string | null
  run_id: string | null; run: string | null
  ignored: boolean; orders: number; tickets: number; is_example: boolean
}
export interface FeverPage {
  has_any: boolean
  /** the feed's name and password are set on the server */
  feed: boolean
  newest: string | null
  /** the day of the newest sale at its venue, when the list it came in has days and no times */
  newest_day: string | null
  got: string | null
  /** ok_at: when fever last sent all it had */
  feed_state: { loaded_to: string | null; first_day: string | null; step: string | null; busy: boolean; error: FeverError | null; without: string[]; ok_at: string | null } | null
  /** what the last file taught us */
  file_settings: Pick<FeverFileInput, 'columns' | 'words' | 'zone' | 'dates' | 'price_is'> | null
  shows: FeverShowRow[]
  /** ticket names that look like more than one person, and how many they let in; null = nobody has said */
  people: { show_id: string; show: string; ticket: string; sold: number; people: number | null }[]
  /** runs fever sells for, without places kept */
  no_places: { run_id: string; run: string }[]
  files: FeverFileRow[]
  /** orders whose payments and ticket prices do not agree */
  differs: number
  runs: { id: string; name: string; city: string; currency: string; timezone: string; ended: boolean }[]
}
export type FeverError = 'login' | 'no_answer' | 'too_many' | 'our_mistake' | 'no_access'
/** POST …/fever/latest: one step. Ask again while more is true */
export interface FeverStep { more: boolean; words: string; fresh: number; changed: number; error: FeverError | null }

// ---- places two sellers share ----

export type PlaceKind = 'slot' | 'day' | 'open'
export interface RunMarketing {
  run_id: string; status: 'draft' | 'on_sale' | 'paused' | 'ended'
  /** show it as coming soon */
  announced: boolean
  /** how many people the hall takes, and how many of them fever sells. null: the run does not sell that kind */
  places: Record<PlaceKind, { hall: number; fever: number } | null>
  /** fever sells for this run */
  fever_sells: boolean
  waiting: number
}
export interface RunMarketingInput { announced?: boolean; fever?: Partial<Record<PlaceKind, number>> }
export interface PlacesConflict {
  kind: PlaceKind; date: string | null; time: string | null
  /** how many people too many */
  over: number
  /** the most fever may sell there */
  most: number
  /** how many people come in then, how many of them fever may sell, and how many it has sold */
  hall: number; fever: number; sold: number
}
/** what a change of fever's places leads to */
export interface PlacesChanged { run: RunMarketing; /** times where we have already sold more than is left for us */ too_many: PlacesConflict[]; /** times with a hall of their own that is smaller than fever's part */ too_small: PlacesConflict[] }
export interface PlacesInput { kind: PlaceKind; date: string | null; time: string | null; /** left out: it stays as it is */ hall?: number | null; fever: number | null }

/** one line under "needs someone" on today's page */
export interface MarketingLine { text: string; to: string; tone: 'ask' | 'info' }
/** fever's share of a day, for the run's card on today's page */
export interface FeverToday { run_id: string; people: number; got: string | null; kept: number | null; /** how many day tickets fever sells, for a run without entry times */ kept_day: number | null }
/** ask_fever: its figures are older than an hour, and it can be asked */
export interface MarketingToday { lines: MarketingLine[]; runs: FeverToday[]; ask_fever: boolean }
