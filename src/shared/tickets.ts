// imagination station: what the photo booth and the ticketing server say to each other, and the plain words for when that goes wrong.
// Pure (no electron, no dom), so the main process, the screens and the tests all go by the same rules.

// ─── the contract. Base address: settings.tickets.url. Every body is json; every "no" is { error: { code, message } }. ───
/** GET /api/booth/ping */
export interface TicketsPing { ok: true; org: string; device: { id: string; name: string }; time: string }
export type TicketOrderStatus = 'paid' | 'refunded' | 'cancelled'
export interface TicketOrder {
  number: string
  buyerName: string | null
  buyerEmail: string | null
  locale: string
  exhibition: string
  venue: string
  visit: { date: string | null; time: string | null }
  tickets: { total: number; used: number }
  status: TicketOrderStatus
}
/** A prepaid photo package on an order. Its id is what the server calls the entitlement. */
export interface TicketPackage { id: string; label: string; prints: number; digital: boolean; qty: number; used: number; remaining: number }
/** POST /api/booth/lookup { code } */
export interface TicketLookup { order: TicketOrder; packages: TicketPackage[] }
/** POST /api/booth/redeem { entitlementId, reference?, requestId? }: one photo of one package per call. The same requestId again gets the same answer, and counts once */
export interface TicketRedemption { redemptionId: string; package: TicketPackage }
/** POST /api/booth/unredeem { redemptionId, requestId? } */
export interface TicketUnredeemed { package: TicketPackage }

export type TicketsAction = 'open' | 'ping' | 'lookup' | 'redeem' | 'unredeem'

// ─── what staff scan or type ───
/** room for a long signed ticket, not for a pasted page */
export const MAX_TICKET_CODE = 512
// a scanner ends with a return or a tab, some add marks nobody can see, and people put spaces between the groups
const strip = (s: string) => s.replace(/[\s\u0000-\u001f\u007f\u200b-\u200d\u2060\ufeff]+/g, '')

/**
 * The code to ask the server about, from whatever came out of a handheld scanner or a keyboard: a bare code, an order number
 * ('7K4Q-9XWD', dashes or not: the server reads both), or the whole link on a ticket ('https://example.com/t/ABCD'), where the
 * last part of the path is the code. Upper and lower case are left alone. null = nothing usable.
 */
export function normalizeTicketCode(input: unknown): string | null {
  if (typeof input !== 'string') return null
  let s = strip(input)
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s) || s.includes('/')) {
    const path = s.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, '').replace(/[?#].*$/, '')
    s = path.split('/').filter(Boolean).pop() ?? ''
    try { s = decodeURIComponent(s) } catch { /* not encoded: use it as it is */ }
    s = strip(s)
  }
  s = s.replace(/^#+/, '')
  return s && s.length <= MAX_TICKET_CODE ? s : null
}

// ─── a handheld scanner on a screen where single letters are shortcuts ───
/**
 * Two keys within this time (ms) are a scanner. It is long on purpose: a slow scanner's p must not print a photo either.
 * The price: a shortcut acts this much later, and a person who presses two of them faster than this gets neither.
 */
export const SCANNER_GAP_MS = 120
/** once it is surely a scanner, a stutter this long still belongs to the same scan */
const SAME_SCAN_MS = 300
/** nothing shorter is a code */
const SHORTEST_SCAN = 6

/**
 * Tells a scanner from a person at the keyboard. A scanner types the whole link of a ticket as keys, and a p or an r in it must not print or
 * retake a photo. So a letter waits SCANNER_GAP_MS: when no other key follows, a person pressed it, and `person` gets it. When one does, all
 * of it is collected, and the enter (or tab) at the end hands it to `scan`. A run that never ends, or is too short for a code, does nothing.
 */
export function scannerKeys(o: { person(key: string): void; scan(text: string): void }): { press(key: string, at: number): boolean } {
  let run = '', last = 0, wait: ReturnType<typeof setTimeout> | undefined
  const settle = () => { clearTimeout(wait); const was = run; run = ''; if (was.length === 1) o.person(was) }
  return {
    /** one key and the time it was pressed. true = it is taken care of here, and the screen leaves it alone */
    press(key, at) {
      if (run && at - last > (run.length > 1 ? SAME_SCAN_MS : SCANNER_GAP_MS)) settle()
      const scanning = run.length > 1
      if (key === 'Enter' || key === 'Tab') {
        const text = run
        settle()
        if (text.length >= SHORTEST_SCAN) o.scan(text)
        return scanning
      }
      if (key === ' ' && !scanning) { settle(); return false } // no code starts with a space, and space takes the photo
      if (key.length !== 1) return false                        // shift, arrows, esc: never part of a code
      clearTimeout(wait)
      run += key; last = at
      if (run.length === 1) wait = setTimeout(settle, SCANNER_GAP_MS)
      return true
    }
  }
}

// ─── the server's address ───
export type TicketsAddress =
  | { ok: true; /** what is saved and what every request starts with: no slash at the end */ base: string; origin: string; /** the page staff work on */ staffUrl: string }
  | { ok: false; reason: 'empty' | 'bad' }

/** the pages of the tickets site itself: an address copied from the browser while one of them is open has it on the end */
const OWN_PAGE = /\/((staff|admin|kiosk|gift|find)(\/.*)?|[eot]\/.+)$/i

/**
 * Only https, or plain http on this computer (http://localhost, http://127.0.0.1) for trying things out. Everything else is refused:
 * the address gets this booth's key with every request, and its pages open in a window of this app.
 * The host is compared whole, never by how it starts, so 'http://localhost.example.com' and 'http://localhost@example.com' do not pass.
 */
export function ticketsAddress(input: unknown): TicketsAddress {
  let raw = typeof input === 'string' ? input.trim() : ''
  if (!raw) return { ok: false, reason: 'empty' }
  // typed without the https:// in front
  if (!raw.includes('://')) raw = (/^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(raw) ? 'http://' : 'https://') + raw
  let u: URL
  try { u = new URL(raw) } catch { return { ok: false, reason: 'bad' } }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1'
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) return { ok: false, reason: 'bad' }
  if (!u.hostname || u.username || u.password) return { ok: false, reason: 'bad' }
  const base = u.origin + u.pathname.replace(OWN_PAGE, '').replace(/\/+$/, '')
  return { ok: true, base, origin: u.origin, staffUrl: `${base}/staff` }
}

export type TicketsSetup = 'ready' | 'no-address' | 'bad-address' | 'no-key'
/** Can the booth talk to tickets? The ticket button on the staff screen shows only when this says 'ready'. */
export function ticketsSetup(t?: { url?: string; deviceToken?: string } | null): TicketsSetup {
  const a = ticketsAddress(t?.url)
  if (!a.ok) return a.reason === 'empty' ? 'no-address' : 'bad-address'
  return (t?.deviceToken ?? '').trim() ? 'ready' : 'no-key'
}
/** The end of a saved key, to tell two keys apart without showing either. '' when the key is too short to show any of it. */
export const keyEnding = (token: string | undefined | null): string => { const t = (token ?? '').trim(); return t.length >= 12 ? t.slice(-4) : '' }

// ─── when it goes wrong ───
export type TicketsFailure =
  | 'no-address'    // nothing in admin yet
  | 'bad-address'   // not https, not this computer
  | 'no-key'        // an address, but no key for this booth
  | 'bad-code'      // nothing usable was scanned or typed
  | 'offline'       // no answer at all: no internet, a wrong address, too slow
  | 'unauthorized'  // the server does not know this key
  | 'not-found'
  | 'none-left'
  | 'moved'         // the address passes the booth on to another one (the key is not sent after it)
  | 'not-tickets'   // something answered, but not the ticketing server
  | 'unreadable'    // the ticketing server answered with something this version does not understand
  | 'refused'       // the server said no for a reason of its own (its words follow)
  | 'server'        // the server is in trouble

const WHERE = 'admin, settings, under imagination station'
/** the server's own words, made safe for one line on the screen */
const tidy = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, 160).replace(/[.!\s]+$/, '')

/** Plain words for staff: what is wrong, then what to do. Lowercase, no codes, one or two short sentences. */
export function ticketsMessage(kind: TicketsFailure, o: { doing?: TicketsAction; detail?: string } = {}): string {
  const detail = tidy(o.detail)
  switch (kind) {
    case 'no-address': return `no tickets address yet. add it in ${WHERE}.`
    case 'bad-address': return 'that tickets address can’t be used. it has to start with https://, or be http://localhost on this computer.'
    case 'no-key': return `this booth has no key for tickets yet. add it in ${WHERE}.`
    case 'bad-code': return 'there is no code in that. scan the ticket again, or type the code or the order number.'
    case 'offline': return 'can’t reach tickets. check this computer’s internet connection and the tickets address, then try again.'
    case 'unauthorized': return 'tickets did not accept this booth’s key. check the key in admin, settings, or ask for a new one.'
    case 'not-found':
      if (o.doing === 'redeem') return 'tickets no longer has that package. look the ticket up again.'
      if (o.doing === 'unredeem') return 'tickets can’t find that to take back. look the ticket up again to see what is left.'
      if (o.doing === 'lookup') return 'no ticket, order or photo pass with that code. check the code and try again.'
      return 'tickets has nothing for this booth at that address. check the tickets address in admin, settings.'
    case 'none-left': return 'that package has none left. every photo in it has been used already.'
    case 'moved': return detail
      ? `that address passes the booth on to ${detail}. if that is the right place, use it as the tickets address.`
      : 'that address passes the booth on to another one. check the tickets address in admin, settings.'
    case 'not-tickets': return 'that address answered, but not the way tickets does. check the tickets address in admin, settings.'
    case 'unreadable': return 'tickets answered in a way this booth can’t read. try again. if it keeps happening, this booth needs an update.'
    case 'refused': return detail ? `tickets said no: ${detail}.` : 'tickets said no to that. look the ticket up again, then try once more.'
    case 'server': return 'tickets is having trouble right now. wait a moment and try again.'
  }
}

/**
 * Only the words reach the screen. Do they say that tickets gave no answer? Then it may have counted the press all the same, and pressing
 * again is how to find out: the press goes out under the same id, so it still counts once.
 */
export const noAnswer = (words: string): boolean => (['offline', 'server', 'unreadable'] as const).some(k => ticketsMessage(k) === words)

/** Which of the above an answer that is not a 2xx means. `body` is the parsed json, or undefined when it was not json. */
export function ticketsFailureOf(status: number, body: unknown): { kind: TicketsFailure; detail?: string } {
  const err = rec(rec(body)?.error)
  const code = typeof err?.code === 'string' ? err.code : ''
  const message = typeof err?.message === 'string' ? err.message : undefined
  if (status === 401 || status === 403 || code === 'unauthorized') return { kind: 'unauthorized' }
  if (code === 'not_found') return { kind: 'not-found' }
  if (code === 'none_left') return { kind: 'none-left' }
  if (status >= 500 || status === 408 || status === 429) return { kind: 'server' }
  if (status >= 300 && status < 400) return { kind: 'moved' }
  // a "no" in the server's own format, for a reason this version has no words for
  if (code) return { kind: 'refused', detail: message }
  // anything else (a plain 404 page, a login page) is some other website
  return { kind: 'not-tickets' }
}

// ─── reading the answers: a wrong answer becomes "can't read that", never a broken screen ───
function rec(v: unknown): Record<string, unknown> | null { return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null }
const text = (v: unknown, max = 200): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const textOrNull = (v: unknown, max = 200): string | null => text(v, max) || null
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0)
const STATUSES: readonly TicketOrderStatus[] = ['paid', 'refunded', 'cancelled']

export function parsePackage(v: unknown): TicketPackage | null {
  const o = rec(v), id = text(o?.id)
  if (!o || !id) return null
  const qty = count(o.qty), used = count(o.used)
  return {
    id, label: text(o.label, 80) || 'photo package', prints: count(o.prints), digital: o.digital === true, qty, used,
    remaining: typeof o.remaining === 'number' && Number.isFinite(o.remaining) ? Math.max(0, Math.floor(o.remaining)) : Math.max(0, qty - used)
  }
}
export function parseLookup(v: unknown): TicketLookup | null {
  const o = rec(v), order = rec(o?.order), number = text(order?.number, 64)
  if (!o || !order || !number || !Array.isArray(o.packages)) return null
  // an order in a state this version has no words for is not treated as paid
  const status = STATUSES.find(s => s === order.status)
  if (!status) return null
  const visit = rec(order.visit), tickets = rec(order.tickets)
  return {
    order: {
      number, buyerName: textOrNull(order.buyerName, 120), buyerEmail: textOrNull(order.buyerEmail, 254), locale: text(order.locale, 20),
      exhibition: text(order.exhibition, 120), venue: text(order.venue, 120),
      visit: { date: textOrNull(visit?.date, 40), time: textOrNull(visit?.time, 40) },
      tickets: { total: count(tickets?.total), used: count(tickets?.used) }, status
    },
    packages: o.packages.map(parsePackage).filter((p): p is TicketPackage => !!p)
  }
}
export function parsePing(v: unknown): TicketsPing | null {
  const o = rec(v), device = rec(o?.device)
  if (!o || o.ok !== true || typeof o.org !== 'string' || !device || typeof device.name !== 'string') return null
  return { ok: true, org: text(o.org, 120), device: { id: text(device.id, 120), name: text(device.name, 120) }, time: text(o.time, 40) }
}
export function parseRedemption(v: unknown): TicketRedemption | null {
  const o = rec(v), redemptionId = text(o?.redemptionId), pkg = parsePackage(o?.package)
  return redemptionId && pkg ? { redemptionId, package: pkg } : null
}
export function parseUnredeemed(v: unknown): TicketUnredeemed | null {
  const pkg = parsePackage(rec(v)?.package)
  return pkg ? { package: pkg } : null
}

// ─── words for the ticket panel ───
/** 'connected to imagine exhibitions as booth 1.' */
export const pingSentence = (p: TicketsPing): string => `connected to ${p.org || 'tickets'} as ${p.device.name || 'this booth'}.`
/** '2 of 3 left', '1 left', 'none left' */
export function packageLeft(p: Pick<TicketPackage, 'qty' | 'remaining'>): string {
  if (p.remaining <= 0) return 'none left'
  return p.qty > p.remaining ? `${p.remaining} of ${p.qty} left` : `${p.remaining} left`
}
/** what one use of a package gives the guest: '2 prints + digital copy' ('' when the server says neither) */
export function packageContents(p: Pick<TicketPackage, 'prints' | 'digital'>): string {
  const parts: string[] = []
  if (p.prints > 0) parts.push(`${p.prints} ${p.prints === 1 ? 'print' : 'prints'}`)
  if (p.digital) parts.push('digital copy')
  return parts.join(' + ')
}
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'], MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
/** 'sun 27 dec 2026, 14:30' from '2026-12-27' and '14:30'. Anything else is shown the way the server wrote it. '' = no visit booked. */
export function visitLabel(v: { date: string | null; time: string | null }): string {
  const parts: string[] = []
  if (v.date) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.date)
    const d = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : undefined
    parts.push(m && d && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? `${DAYS[d.getUTCDay()]} ${+m[3]} ${MONTHS[+m[2] - 1]} ${m[1]}` : v.date)
  }
  if (v.time) parts.push(/^\d{1,2}:\d{2}(:\d{2})?$/.test(v.time) ? v.time.split(':').slice(0, 2).join(':') : v.time)
  return parts.join(', ')
}
/** The visit of an order. Tickets without a date are flex or vip: they are good on any day. Photos sold on their own have no tickets and no date. */
export const visitLine = (o: Pick<TicketOrder, 'visit' | 'tickets'>): string => visitLabel(o.visit) || (o.tickets.total > 0 ? 'any day' : 'no date booked')
/** '3 tickets, 1 used' */
export function ticketsLine(t: { total: number; used: number }): string {
  const n = `${t.total} ${t.total === 1 ? 'ticket' : 'tickets'}`
  return t.used > 0 ? `${n}, ${t.used >= t.total ? 'all' : t.used} used` : n
}
