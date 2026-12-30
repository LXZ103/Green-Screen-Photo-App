// Pure helpers for the staff operator console (no DOM, no window.booth) — unit tested in tests/staff.
import { DEFAULT_SETTINGS } from '../../shared/types'
import type { StaffSettings, Session, BackgroundScene, PaperCount, PhotoPackage, PrinterHealth, Sale, TicketLink } from '../../shared/types'
import { ticketText } from '../../shared/report'
import type { TicketLookup, TicketOrder, TicketPackage, TicketRedemption } from '../../shared/tickets'
import type { KeyQuality } from '@core/index'

export const DEFAULT_STAFF: StaffSettings = DEFAULT_SETTINGS.staff as StaffSettings

/** settings.staff with every field filled and sane (older settings files have none of it). */
export function normalizeStaff(s?: Partial<StaffSettings> | null): StaffSettings {
  const d = DEFAULT_STAFF
  const num = (v: unknown, lo: number, hi: number, fb: number) => {
    const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : fb
    return Math.min(hi, Math.max(lo, n))
  }
  return {
    autoPrint: typeof s?.autoPrint === 'boolean' ? s.autoPrint : d.autoPrint,
    copies: num(s?.copies, 1, 10, d.copies),
    defaultSceneId: typeof s?.defaultSceneId === 'string' && s.defaultSceneId ? s.defaultSceneId : undefined,
    ticketPrefix: typeof s?.ticketPrefix === 'string' ? s.ticketPrefix.replace(/[^a-zA-Z0-9]/g, '').slice(0, 3).toUpperCase() : d.ticketPrefix,
    captureKey: typeof s?.captureKey === 'string' && s.captureKey.length > 0 ? s.captureKey : d.captureKey,
    countdownSec: num(s?.countdownSec, 0, 10, d.countdownSec)
  }
}

// ─── tickets ───
export const formatTicket = (prefix: string, n: number): string => `${prefix}${String(Math.max(0, Math.floor(n))).padStart(3, '0')}`

/** local-day key, e.g. 2026-11-08 */
export const localDay = (t: number | Date = Date.now()): string => {
  const d = typeof t === 'number' ? new Date(t) : t
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
export const isToday = (t: number, now: number = Date.now()) => localDay(t) === localDay(now)

/** 'a12', 'A012', '12', '#12' -> 12; anything else -> null */
export function parseTicketQuery(q: string, prefix = 'A'): number | null {
  const m = q.trim().toUpperCase().replace(/^#/, '').match(/^([A-Z0-9]{0,3}?)(\d{1,6})$/)
  if (!m) return null
  if (m[1] && m[1] !== prefix.toUpperCase()) return null
  return parseInt(m[2], 10)
}

/** next ticket number for the day: one more than the highest seen (stored counter or any existing item) */
export const nextTicketNumber = (stored: number, existing: (number | undefined)[]): number =>
  Math.max(stored, ...existing.map(n => n ?? 0)) + 1

/** what is written on the guest's slip: 'A012', 'A012-2' for a second scene, 'practice' for a trial run */
export const itemTicket = (i: { ticket?: number; variant?: number; practice?: boolean }, prefix = 'A'): string =>
  i.practice ? 'practice' : ticketText(i, prefix) || '—'
/** number for one more scene of the same party: the original is 1 */
export const nextVariant = (items: { sessionId?: string; variantOf?: string; variant?: number }[], root: string): number =>
  Math.max(1, ...items.filter(i => i.variantOf === root || i.sessionId === root).map(i => i.variant ?? 1)) + 1

export interface Matchable { ticket?: number; label?: string }
/** filter the queue by ticket number prefix match ('1' finds 1, 10..19, 100..) or by label text */
export function filterItems<T extends Matchable>(items: T[], q: string, prefix = 'A'): T[] {
  const s = q.trim().toLowerCase()
  if (!s) return items
  const t = parseTicketQuery(s, prefix)
  return items.filter(i =>
    (t !== null && i.ticket !== undefined && (i.ticket === t || String(i.ticket).startsWith(String(t)))) ||
    (i.label ?? '').toLowerCase().includes(s))
}

// ─── item status ───
export type Busy = 'processing' | null
/** a print job that has not come out yet */
export interface PrintState { jobId?: string; copies: number; phase: 'queued' | 'printing' | 'retrying' }
export interface StatusInput {
  busy: Busy; status?: string; print?: PrintState; failed?: { stage: 'process' | 'print' } | null
  /** copies so far, and how many of those were only saved as a pdf */
  printed: number; pdfs?: number; sharing?: boolean
  /** a trial run: its "print" uses no paper and is saved nowhere */
  practice?: boolean
}
export type StatusKey = 'processing' | 'ready' | 'waiting' | 'printing' | 'retrying' | 'printed' | 'pdf' | 'failed-process' | 'failed-print' | 'uploading'
export type Tone = 'busy' | 'ok' | 'bad' | 'idle' | 'warn'
export function itemStatus(i: StatusInput): { key: StatusKey; label: string; tone: Tone } {
  if (i.failed) return i.failed.stage === 'print'
    ? { key: 'failed-print', label: 'didn’t print', tone: 'bad' }
    : { key: 'failed-process', label: 'needs a retry', tone: 'bad' }
  if (i.busy === 'processing') return { key: 'processing', label: i.status ?? 'processing', tone: 'busy' }
  if (i.print) {
    const n = i.print.copies > 1 ? ` ×${i.print.copies}` : ''
    if (i.print.phase === 'queued') return { key: 'waiting', label: `waiting to print${n}`, tone: 'busy' }
    if (i.print.phase === 'retrying') return { key: 'retrying', label: 'printer trying again', tone: 'busy' }
    return { key: 'printing', label: `printing${n}`, tone: 'busy' }
  }
  const pdfs = i.pdfs ?? 0, paper = Math.max(0, i.printed - pdfs)
  if (i.practice && i.printed > 0) return { key: 'ready', label: 'print practised', tone: 'idle' }
  if (paper > 0) return { key: 'printed', label: paper > 1 ? `printed ×${paper}` : 'printed', tone: 'ok' }
  if (pdfs > 0) return { key: 'pdf', label: pdfs > 1 ? `saved as pdf ×${pdfs}` : 'saved as pdf', tone: 'warn' }
  if (i.sharing) return { key: 'uploading', label: 'sharing', tone: 'busy' }
  return { key: 'ready', label: 'ready', tone: 'idle' }
}

/** finished, and nothing has been printed or sent to the printer yet */
export const notPrinted = (i: StatusInput & { compositePath?: string; practice?: boolean }): boolean =>
  !!i.compositePath && !i.practice && !i.busy && !i.print && !i.failed && i.printed === 0
export type QueueView = 'all' | 'todo' | 'problems'
export function viewItems<T extends StatusInput & { compositePath?: string; practice?: boolean }>(items: T[], view: QueueView): T[] {
  return view === 'todo' ? items.filter(notPrinted) : view === 'problems' ? items.filter(i => !!i.failed) : items
}

// ─── what needs a hand ───
export interface BoothState {
  camera: { state: 'starting' | 'ready' | 'problem'; message?: string; hint?: string }
  printer?: PrinterHealth
  paper?: PaperCount
  freeGb?: number
}
export type AlertAction = 'retry-camera' | 'check' | 'new-roll' | 'prints-folder'
export interface Alert { id: string; tone: 'bad' | 'warn'; text: string; action: AlertAction; label: string }
/** Everything that is wrong or about to go wrong, most urgent first. */
export function boothAlerts({ camera, printer, paper, freeGb }: BoothState): Alert[] {
  const out: Alert[] = []
  if (camera.state === 'problem') out.push({ id: 'camera', tone: 'bad', text: camera.message ?? 'the camera isn’t answering.', action: 'retry-camera', label: 'try again' })
  if (printer && (printer.state === 'missing' || printer.state === 'offline' || printer.state === 'attention')) {
    out.push({ id: `printer-${printer.state}`, tone: 'bad', text: printer.message ?? 'the printer needs a hand.', action: 'check', label: 'check the printer' })
  }
  if (paper && paper.left <= 0) out.push({ id: 'paper-out', tone: 'bad', text: 'by the booth’s count the paper roll is used up. put in a new one before the next group.', action: 'new-roll', label: 'new roll is in' })
  if (freeGb !== undefined && freeGb < 2) out.push({ id: 'disk', tone: 'bad', text: `only ${freeGb < 1 ? 'a little' : `${Math.floor(freeGb)} gb of`} space is left on this computer. new photos may not be saved.`, action: 'check', label: 'details' })
  if (paper && paper.left > 0 && paper.left <= paper.warnAt) out.push({ id: 'paper-low', tone: 'warn', text: `about ${paper.left} ${paper.left === 1 ? 'print' : 'prints'} left on this roll. have the next one ready.`, action: 'new-roll', label: 'new roll is in' })
  if (camera.state === 'ready' && camera.hint) out.push({ id: 'camera-hint', tone: 'warn', text: camera.hint, action: 'check', label: 'details' })
  if (printer?.state === 'pdf') out.push({ id: 'pdf', tone: 'warn', text: printer.message ?? 'no printer is chosen, so prints are saved as pdf files.', action: 'check', label: 'choose a printer' })
  return out
}

// ─── counter ───
/** $20, $17.50, €12: in the way this computer writes money */
export function money(amount: number, currency?: string, locale?: string): string {
  const digits = Number.isInteger(amount) ? 0 : 2
  try { return new Intl.NumberFormat(locale, { style: 'currency', currency: currency || 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(amount) }
  catch { return `${currency ? currency + ' ' : ''}${amount.toFixed(digits)}` }
}
export const saleOf = (p: PhotoPackage, at = Date.now()): Sale => ({ packageId: p.id, name: p.name, price: p.price, at })
/** a safe file name for a saved picture: 'A012 smith family' */
export const pictureName = (ticket: string, label: string, kind: string): string =>
  [ticket === '—' ? 'photo' : ticket, label, kind].filter(Boolean).join(' ').replace(/[^\p{L}\p{N} _-]+/gu, '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'photo'

// ─── green-screen health ───
export interface Health { level: 'good' | 'warn' | 'bad'; text: string }
/** plain-english advice for the attendant from the keyer's quality numbers */
export function healthFromQuality(q: Pick<KeyQuality, 'coverage' | 'edgeNoise'> & { greenFrac?: number }): Health {
  if (q.coverage < 0.1) return { level: 'bad', text: "can't see the green screen — point the camera at it and check the lights are on" }
  if (q.coverage > 0.9) return { level: 'bad', text: 'almost everything is turning green-screen — is someone wearing green?' }
  if ((q.greenFrac ?? 0) > 0.01) return { level: 'warn', text: 'green is showing on the group — move everyone 2 steps forward, away from the screen' }
  if (q.edgeNoise > 0.3) return { level: 'warn', text: 'move the group 2 steps forward — shadows on the screen are making edges fuzzy' }
  return { level: 'good', text: 'green screen looks good' }
}

// ─── hotkeys ───
export type KeyAction =
  | { type: 'capture' } | { type: 'scene'; index: number } | { type: 'sceneStep'; dir: -1 | 1 }
  | { type: 'print' } | { type: 'retake' } | { type: 'queueStep'; dir: -1 | 1 }
  | { type: 'focusSearch' } | { type: 'escape' } | { type: 'help' } | { type: 'check' } | { type: 'today' } | { type: 'ticket' }

/** is this key meant for the field that has the focus? a list (the exhibits) keeps the focus after somebody picked from it, so the capture key is never the list's */
export const typesInto = (field: { tagName: string; isContentEditable?: boolean } | null, key: string, captureKey: string | undefined): boolean =>
  !!field && (field.tagName === 'INPUT' || field.tagName === 'TEXTAREA' || (field.tagName === 'SELECT' && key !== captureKey) || !!field.isContentEditable)
/** pure key -> action mapping. `typing` = focus is inside a text field (only Esc works then). */
export function actionForKey(key: string, captureKey: string, typing: boolean): KeyAction | null {
  if (key === 'Escape') return { type: 'escape' }
  if (typing) return null
  if (key === captureKey) return { type: 'capture' }
  if (/^[1-9]$/.test(key)) return { type: 'scene', index: Number(key) - 1 }
  switch (key) {
    case 'ArrowLeft': return { type: 'sceneStep', dir: -1 }
    case 'ArrowRight': return { type: 'sceneStep', dir: 1 }
    case 'p': case 'P': return { type: 'print' }
    case 'r': case 'R': return { type: 'retake' }
    case '[': return { type: 'queueStep', dir: -1 }
    case ']': return { type: 'queueStep', dir: 1 }
    case 'f': case 'F': return { type: 'focusSearch' }
    case 'b': case 'B': return { type: 'check' }
    case 't': case 'T': return { type: 'today' }
    case 'k': case 'K': return { type: 'ticket' } // imagination station: the guest's ticket. does nothing on a booth without tickets
    case '?': return { type: 'help' }
  }
  return null
}

// ─── imagination station: the guest's ticket ───
/** why a prepaid package cannot be used for a photo right now */
export type PrepaidBlock = 'refunded' | 'cancelled' | 'none-left' | 'no-photo' | 'practice' | 'has-one'
/**
 * Can this prepaid package from a ticket order be used for this photo right now? null = yes. The order comes first (a refunded
 * order has nothing to use, whatever is selected), then the photo. `photo` is the photo that is selected, undefined when none is.
 * Tickets itself has the last word either way.
 */
export function prepaidBlock(photo: { practice?: boolean; prepaid?: unknown } | undefined | null, order: Pick<TicketOrder, 'status'>, pkg: Pick<TicketPackage, 'remaining'>): PrepaidBlock | null {
  if (order.status === 'refunded') return 'refunded'
  if (order.status === 'cancelled') return 'cancelled'
  if (!(pkg.remaining > 0)) return 'none-left'
  if (!photo) return 'no-photo'
  if (photo.practice) return 'practice'
  return photo.prepaid ? 'has-one' : null
}
/** the same, in a few plain words */
export const PREPAID_BLOCK: Record<PrepaidBlock, string> = {
  refunded: 'this order was refunded', cancelled: 'this order was cancelled', 'none-left': 'none left',
  'no-photo': 'select a photo first', practice: 'not for a practice photo', 'has-one': 'this photo already has a prepaid package'
}
/** What goes on the photo's record once tickets has said yes: the order's number and the ids, nothing about the buyer. */
export function prepaidLink(order: Pick<TicketOrder, 'number'>, pkg: Pick<TicketPackage, 'id' | 'label'>, r: TicketRedemption, at = Date.now()): TicketLink {
  return { order: order.number, entitlementId: pkg.id, redemptionId: r.redemptionId, label: r.package.label || pkg.label, prints: r.package.prints, digital: r.package.digital, at }
}
/** the order as it stands after one of its packages changed (one was used, or given back) */
export const withPackage = (l: TicketLookup, p: TicketPackage): TicketLookup => ({ ...l, packages: l.packages.map(x => x.id === p.id ? p : x) })

/** human name for a key, for buttons and help ("space", "enter", "page down") */
export function keyLabel(key: string): string {
  if (key === ' ') return 'space'
  const map: Record<string, string> = { Enter: 'enter', PageDown: 'page down', PageUp: 'page up', ArrowRight: '→', ArrowLeft: '←', ArrowUp: '↑', ArrowDown: '↓', Tab: 'tab', Backspace: 'backspace' }
  return map[key] ?? (key.length === 1 ? key.toLowerCase() : key.toLowerCase())
}

// ─── scenes ───
export const sceneCategories = (scenes: BackgroundScene[]): string[] => [...new Set(scenes.map(s => s.category).filter(Boolean))]
export const visibleScenes = (scenes: BackgroundScene[], category: string): BackgroundScene[] =>
  category === 'all' ? scenes : scenes.filter(s => s.category === category)
/** step through a list with wrap-around; unknown current -> first */
export function stepIndex(len: number, cur: number, dir: -1 | 1): number {
  if (len <= 0) return -1
  if (cur < 0) return 0
  return (cur + dir + len) % len
}

// ─── burst ───
export const BURST_FRAMES = 3
export const BURST_GAP_MS = 400

/** today's sessions that belong in the queue: no practice, nothing retaken, nothing that never got a picture; newest first */
export function todaysSessions(list: Session[], now = Date.now()): Session[] {
  return list.filter(s => !s.test && !s.removed && isToday(s.createdAt, now) && (s.shots.length > 0 || !!s.composite)).sort((a, b) => b.createdAt - a.createdAt)
}
/** highest ticket already given out today, retaken photos included, so a number is never used twice */
export const lastTicket = (list: Session[], now = Date.now()): number =>
  Math.max(0, ...list.filter(s => !s.test && isToday(s.createdAt, now)).map(s => s.ticket ?? 0))

export const clockLabel = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).toLowerCase()
