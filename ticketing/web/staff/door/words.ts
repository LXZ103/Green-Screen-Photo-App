import type { ScanResult, ScanTicket } from '../../../shared/api-staff'
import { clock, shortDate } from '../../../shared/format'

// The words on the door screen. They are read from two metres away in under a second, so they are very short.

/** ok: let in · ask: a person must decide · no: do not let in · lost: the server could not be asked */
export type Tone = 'ok' | 'ask' | 'no' | 'lost' | 'done'
/** how a code reached us: the camera, a handheld scanner, typed by hand, or picked from the list of a guest's tickets */
export type Source = 'camera' | 'scanner' | 'typed' | 'list'
/** how what stands in a field got there: nobody types a link by hand, or a whole code while the one before is still being checked */
export const typedBy = (text: string, busy: boolean): Source => (busy || text.includes('/t/') ? 'scanner' : 'typed')

export const TONE: Record<ScanResult['result'], Tone> = { ok: 'ok', warn: 'ask', reject: 'no' }

/** the two or three large words for each answer */
export const HEADLINE: Record<ScanResult['reason'], string> = {
  admitted: 'admit one', already_used: 'already used', void: 'cancelled', not_found: 'not our ticket', order_code: 'the order, not a ticket', fever: 'a fever ticket',
  wrong_exhibition: 'another exhibition', wrong_day: 'wrong day', early: 'early', late: 'late',
}
export const admit = (people: number): string => (people === 1 ? 'admit one' : `admit ${people}`)

/** an exact moment as the venue's own date and clock time */
export function atVenue(iso: string, timezone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso))
  const get = (type: string) => parts.find(p => p.type === type)?.value ?? ''
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` }
}

/** when a ticket is for: "today · 11 am", "thu 11 mar · 11 am", "today · any time", "any day" */
export function whenFor(t: Pick<ScanTicket, 'access' | 'visit_date' | 'visit_time'>, today: string): string {
  if (t.access === 'open' || !t.visit_date) return 'any day'
  const day = t.visit_date === today ? 'today' : shortDate(t.visit_date, 'en')
  return `${day} · ${t.access === 'day' || !t.visit_time ? 'any time' : clock(t.visit_time, 'en')}`
}

export function ago(ms: number): string {
  const minutes = Math.round(ms / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min ago`
}

/** when a used ticket went in: "at 11:05 am · 35 min ago" */
export function usedLine(t: ScanTicket, timezone: string, today: string, now: number): string | null {
  if (!t.used_at) return null
  const at = atVenue(t.used_at, timezone)
  return at.date === today ? `at ${clock(at.time, 'en')} · ${ago(now - Date.parse(t.used_at))}` : `on ${shortDate(at.date, 'en')} at ${clock(at.time, 'en')}`
}

/** the server puts "early: " or "late: " in front of its sentence; the headline already says that */
export const sentenceOf = (r: ScanResult): string => r.message.replace(/^(early|late):\s*/i, '')

const ASKED: Record<string, string> = { wrong_day: 'wrong day', early: 'early', late: 'late' }
export const isAdmission = (result: string): boolean => result === 'admitted' || result.startsWith('admitted_')

/** one line of the door's log in a few words, and the colour of its dot */
export function logWords(result: string): { tone: Tone | 'off'; text: string } {
  if (result === 'admitted') return { tone: 'ok', text: 'let in' }
  if (result.startsWith('admitted_')) return { tone: 'ok', text: `let in · ${ASKED[result.slice('admitted_'.length)] ?? 'anyway'}` }
  if (ASKED[result]) return { tone: 'ask', text: `asked · ${ASKED[result]}` }
  if (result === 'undone') return { tone: 'off', text: 'scan undone' }
  if (result in HEADLINE) return { tone: 'no', text: HEADLINE[result as ScanResult['reason']] }
  return { tone: 'off', text: result.replace(/_/g, ' ') }
}

/** what an undone scan leaves: a ticket whose order was refunded in the meantime is cancelled, like the others of that order */
export const undoneLine = (t: Pick<ScanTicket, 'status'>): string => (t.status === 'void' ? 'this order was refunded, so the ticket is cancelled' : 'this ticket can be used again')

/** a ticket code has letters and numbers, 16 in all; a ticket link has /t/ in it. A name or an order number has neither. */
export function looksLikeTicket(text: string): boolean {
  const s = text.trim()
  if (/\/t\/[A-Za-z0-9]/.test(s)) return true
  const packed = s.replace(/\s+/g, '')
  return /^[A-Za-z0-9]{16}$/.test(packed) && /\d/.test(packed) && /[A-Za-z]/.test(packed)
}
