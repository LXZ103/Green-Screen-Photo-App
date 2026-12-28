import { WEEKDAYS, type DayView, type RunDetail } from '../../shared/api'
import type { KioskRun } from '../../shared/api-kiosk'

// Clock sums for the kiosk. Dates and times are the venue's own ("2027-01-15", "14:30"), whatever time zone the screen is set to.

/** "14:30" → minutes after midnight */
export const minutesOf = (time: string): number => { const [h, m] = time.split(':').map(Number); return h * 60 + m }
export const timeOf = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

const formatters = new Map<string, Intl.DateTimeFormat>()
/** the venue's date and clock at an exact moment */
export function venueClock(timezone: string, at: number): { date: string; minutes: number } {
  let f = formatters.get(timezone)
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    formatters.set(timezone, f)
  }
  const p: Record<string, string> = {}
  for (const part of f.formatToParts(new Date(at))) p[part.type] = part.value
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: (Number(p.hour) % 24) * 60 + Number(p.minute) }
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
/** 0 = Sunday … 6 = Saturday */
export function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

/** the last moment someone can still walk in on a day, as minutes after midnight; null when the doors stay shut */
export function lastEntryOf(day: DayView, rules: KioskRun): number | null {
  if (!day.hours.length) return null
  return Math.max(...day.hours.map(([, close]) => minutesOf(close))) - rules.last_entry_minutes
}

/** the days after `after` on which the run's weekly hours say the doors open, soonest first. Special closed dates are not known here: ask the server about each. */
export function likelyOpenDates(run: Pick<RunDetail, 'weekly' | 'starts_on' | 'ends_on'>, after: string, howMany = 14): string[] {
  const out: string[] = []
  let date = after < run.starts_on ? run.starts_on : addDays(after, 1)
  for (let i = 0; i < 370 && out.length < howMany && date <= run.ends_on; i++, date = addDays(date, 1)) {
    if ((run.weekly[WEEKDAYS[weekdayOf(date)]] ?? []).length) out.push(date)
  }
  return out
}

/** 754 seconds → "12:34" */
export const countdown = (seconds: number): string => `${Math.floor(Math.max(0, seconds) / 60)}:${String(Math.max(0, seconds) % 60).padStart(2, '0')}`
