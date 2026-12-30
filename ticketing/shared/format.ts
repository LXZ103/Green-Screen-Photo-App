import type { L, Locale } from './api'

/** the text in the reader's language, falling back to English */
export const tl = (text: L | null | undefined, locale: Locale): string => (text ? text[locale] || text.en : '')

const utc = (date: string): Date => { const [y, m, d] = date.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)) }
const fmt = (locale: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : locale, { ...opts, timeZone: 'UTC' })

/** "Friday 15 January 2027" · "viernes, 15 de enero de 2027" */
export const longDate = (date: string, locale: Locale): string => fmt(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(utc(date)).replace(',', locale === 'en' ? '' : ',')
/** "Fri 15 Jan" */
export const shortDate = (date: string, locale: Locale): string => fmt(locale, { weekday: 'short', day: 'numeric', month: 'short' }).format(utc(date)).replace(',', '')
/** "15 Jan 2027" */
export const mediumDate = (date: string, locale: Locale): string => fmt(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(utc(date))
export const monthName = (month: string, locale: Locale): string => fmt(locale, { month: 'long', year: 'numeric' }).format(utc(`${month}-01`))
export const weekdayShort = (weekday: number, locale: Locale): string => fmt(locale, { weekday: 'short' }).format(new Date(Date.UTC(2023, 0, 1 + weekday)))
export const weekdayLong = (weekday: number, locale: Locale): string => fmt(locale, { weekday: 'long' }).format(new Date(Date.UTC(2023, 0, 1 + weekday)))

/** "14:30" → "2:30 pm" in English, "14:30" in Spanish */
export function clock(time: string, locale: Locale): string {
  if (locale !== 'en') return time
  const [h, m] = time.split(':').map(Number)
  return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'am' : 'pm'}`
}

/** the same for a screen: "10 am" is never torn apart at the end of a line. (Emails, files and what is looked for keep the plain space) */
export const clockOnScreen = (time: string, locale: Locale): string => clock(time, locale).replace(' ', '\u00a0')

/** an exact moment at a venue, for records and staff screens: "15 Jan 2027, 14:30" */
export function moment(iso: string | Date, timezone: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : locale, { timeZone: timezone, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso))
}

export const cityOf = (timezone: string): string => (timezone.split('/').pop() ?? timezone).replace(/_/g, ' ')
/** the same where another clock is near, so it says whose it is: "15 jan 2027, 14:30 (chicago time)". In the back office's own lowercase */
export const momentThere = (iso: string | Date, timezone: string): string => `${moment(iso, timezone, 'en')} (${cityOf(timezone)} time)`.toLowerCase()

/** the same moment for guests, with the time written the way clock() writes it: "15 Jan 2027, 2:30 pm" · "15 ene 2027, 14:30" */
export function guestMoment(iso: string | Date, timezone: string, locale: Locale): string {
  const at = new Date(iso)
  const day = new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : locale, { timeZone: timezone, day: 'numeric', month: 'short', year: 'numeric' }).format(at)
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at)
  return `${day}, ${clock(time, locale)}`
}

export const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!)

/** a street alone does not say in which city of a show it is */
export const wholeAddress = (v: { address: string; city: string }): string => (v.address.toLowerCase().includes(v.city.toLowerCase()) ? v.address : [v.address, v.city].filter(Boolean).join(', '))
