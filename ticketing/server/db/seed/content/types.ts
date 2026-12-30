// The shape of the example content: one file per exhibition in this folder.
// Everything here is example data. Venues, dates, prices and programmes are invented so the platform can be tried end to end.

/** a text in each language the guest store ships with */
export type L = { en: string; es: string }

export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'

export interface SeedTicket {
  /** short key, unique within the exhibition: adult, child, senior, student, family, day, flex … */
  code: string
  name: L
  description?: L
  /** timed = a date and an entry time · day = any time on a chosen day · open = any open day of the run */
  access: 'timed' | 'day' | 'open'
  /** in the smallest unit of the venue's currency: cents, pence, centavos; whole yen or pesos for currencies without decimals */
  price: number
  /** price on Saturdays and Sundays, when it differs */
  weekend?: number
  /** price on peak dates, when it differs */
  peak?: number
  /** how many people one ticket lets in: 1, or 4 for a family ticket */
  admits: number
  /** codes of this exhibition's add-ons that come with every ticket, inside its price */
  includes?: string[]
}

export interface SeedAddon {
  code: string
  kind: 'photo_package' | 'audio_guide' | 'souvenir' | 'parking' | 'experience' | 'other'
  name: L
  description: L
  price: number
  /** photo_package only: what the photo booth hands over when the ticket is scanned there */
  photo?: { prints: number; digital: boolean }
}

export interface SeedPromo {
  /** upper case letters and digits, themed to the exhibition */
  code: string
  label: L
  kind: 'percent' | 'amount'
  /** percent: 1 to 100 · amount: smallest unit of the venue's currency */
  value: number
}

export interface SeedProgramme {
  code: string
  kind: 'school' | 'group'
  name: L
  description: L
  price_per_head: number
  min_size: number
}

export interface SeedExhibition {
  /** the photo booth's pack folder in resources/exhibits */
  slug: string
  /** the exhibition's name, in its normal capitals; the store shows it in lowercase */
  name: string
  /** one or two words for tight places */
  short: string
  tagline: L
  /** two short paragraphs, separated by a blank line */
  description: L
  /** three or four things a guest will see or do */
  highlights: L[]
  duration_minutes: number
  ages: L
  /** three or four practical notes: arrival, bags, photos, accessibility */
  good_to_know: L[]
  faq: { q: L; a: L }[]
  /** file names in resources/exhibits/<slug>/ that scripts/art.mjs crops for the store */
  art: { hero: string; card: string; tall: string; voucher: string }
  /** a dark colour taken from the hero picture, for gradients behind text: #rrggbb */
  tint: string
  venue: {
    name: string
    city: string
    region?: string
    /** two-letter country code */
    country: string
    address: string
    /** IANA time zone, e.g. America/Chicago */
    timezone: string
    /** three-letter currency code */
    currency: string
    /** the language the store opens in for this venue */
    locale: 'en' | 'es'
    /** none = no tax line · included = the price already contains it · added = added at checkout */
    tax: { mode: 'none' | 'included' | 'added'; rate_bps: number; label: L }
  }
  run: {
    /** first day, counted from the day the example data is loaded; negative means it is already open */
    starts_in_days: number
    length_days: number
    /** opening hours per weekday as [open, close] pairs in 24-hour HH:MM; an empty list means closed */
    weekly: Record<Weekday, [string, string][]>
    slot_minutes: 15 | 20 | 30 | 60
    /** people per entry time */
    slot_capacity: number
    /** the last entry time starts this many minutes before closing */
    last_entry_minutes: number
    /** day tickets per day, when day tickets are sold */
    day_capacity?: number
    /** open tickets for the whole run, when open tickets are sold */
    open_capacity?: number
    /** booking fee per ticket for online and kiosk sales, and whether the shown price already contains it */
    fee: { per_ticket: number; display: 'included' | 'added' }
    /** guests can move their own booking until this many hours before it; null = only staff can */
    reschedule_cutoff_hours: number | null
    /** peak dates as day numbers counted from the first day (0 = opening day) */
    peak_days?: number[]
  }
  tickets: SeedTicket[]
  addons: SeedAddon[]
  promos: SeedPromo[]
  programmes: SeedProgramme[]
  /** the gift voucher design for this exhibition; amounts in the venue's currency */
  voucher: { title: L; blurb: L; amounts: number[] }
}
