// Dates and times at a venue. A venue has an IANA time zone; a visit is stored as the venue's own date ("2027-01-15")
// and clock time ("14:30"), plus the exact moment, so nothing shifts when a guest books from another country.

const formatters = new Map<string, Intl.DateTimeFormat>()
function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short' })
    formatters.set(tz, f)
  }
  return f
}
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function parts(ms: number, tz: string) {
  const p: Record<string, string> = {}
  for (const x of formatter(tz).formatToParts(new Date(ms))) p[x.type] = x.value
  return p
}

/** how far the venue's clock is ahead of UTC at that moment, in milliseconds */
export function tzOffsetMs(utcMs: number, tz: string): number {
  const p = parts(utcMs, tz)
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second)
  return asUtc - Math.floor(utcMs / 1000) * 1000
}

/** the exact moment of a venue date and clock time */
export function zonedToUtc(date: string, time: string, tz: string): Date {
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm] = time.split(':').map(Number)
  const guess = Date.UTC(y, m - 1, d, hh, mm)
  const off = tzOffsetMs(guess, tz)
  let utc = guess - off
  const off2 = tzOffsetMs(utc, tz)
  if (off2 !== off) utc = guess - off2   // the clocks changed between the guess and the answer
  return new Date(utc)
}

/** a moment as the venue's date, clock time and weekday (0 = Sunday) */
export function utcToZoned(at: Date, tz: string): { date: string; time: string; weekday: number } {
  const p = parts(at.getTime(), tz)
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, weekday: WEEKDAYS.indexOf(p.weekday) }
}

export const todayIn = (tz: string, now: Date = new Date()): string => utcToZoned(now, tz).date

/** calendar arithmetic on a plain date */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

/** 0 = Sunday … 6 = Saturday */
export function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

export function daysBetween(a: string, b: string): number {
  const t = (s: string) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) }
  return Math.round((t(b) - t(a)) / 86_400_000)
}

/** a date that is really in the calendar: 2027-02-31 is not */
export const isDate = (s: unknown): s is string => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const at = new Date(s + 'T00:00:00Z')
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === s
}
export const isTime = (s: unknown): s is string => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s)

/** "14:30" → minutes after midnight */
export const minutesOf = (time: string): number => { const [h, m] = time.split(':').map(Number); return h * 60 + m }
export const timeOf = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
