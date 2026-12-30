import type { Weekday, Weekly } from '../../../shared/api'
import type { AddonKind, AdminRunRow, OrderChannel, OrderStatus, RunStatus } from '../../../shared/api-admin'
import type { Role } from '../../../shared/api-staff'
import { clockOnScreen, longDate, mediumDate, moment, shortDate } from '../../../shared/format'
import { formatMoney, parseMoney, plainMoney } from '../../../shared/money'
import { Field, TextInput, Badge } from '../../ui/kit'
import type { Errors } from './parts'
import type { ReactNode } from 'react'

// How the back office says things: money, dates, and the names of states. One place, so every page says them the same way.

export const money = (amount: number, currency: string, country?: string): string => formatMoney(amount, currency, 'en', country)
/** "Fri 15 Jan" */
export const day = (date: string): string => shortDate(date, 'en')
/** "Friday 15 January 2027" */
export const dayLong = (date: string): string => longDate(date, 'en')
/** "15 Jan 2027" */
export const dayYear = (date: string): string => mediumDate(date, 'en')
export const time = (t: string): string => clockOnScreen(t, 'en')
/** an exact moment, on the venue's clock */
export const at = (iso: string, timezone: string): string => moment(iso, timezone, 'en')
export const hereZone: string = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } catch { return 'UTC' } })()
/** an exact moment, on the reader's own clock */
export const atHere = (iso: string): string => moment(iso, hereZone, 'en')
export { cityOf } from '../../../shared/format'

/** "3 minutes ago", "2 days ago": for when something was last seen */
export function ago(iso: string | null): string {
  if (!iso) return 'never'
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 90) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} minutes ago`
  if (s < 86400 * 2) return `${Math.round(s / 3600)} hours ago`
  return `${Math.round(s / 86400)} days ago`
}

export const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`
export const people = (n: number): string => plural(n, 'person', 'people')

type Tone = { label: string; tone?: 'ok' | 'warn' | 'bad' | 'off'; line?: boolean }
export const RUN_STATUS: Record<RunStatus, Tone & { means: string }> = {
  draft: { label: 'draft', tone: 'off', line: true, means: 'not in the store yet. the box office can already see it, so set everything up before opening the doors.' },
  on_sale: { label: 'on sale', tone: 'ok', means: 'in the store: anyone can book.' },
  paused: { label: 'paused', tone: 'warn', means: 'nobody can buy online, and its page in the store says so. the box office can still sell. bookings already made stay valid.' },
  ended: { label: 'ended', tone: 'off', means: 'closed for good: nothing more is sold and it leaves the staff screens. its orders and reports stay.' },
}
/** a draft or a paused run that guests see all the same: “show it as coming soon”, under “guests and fever” */
export const COMING: Tone & { means: string } = { label: 'coming soon', tone: 'off', means: 'guests see it as coming soon and can leave their email. nobody can buy online. the box office can already see it, so set everything up before opening the doors.' }
export const isComing = (r: Pick<AdminRunRow, 'announced' | 'state'>, status: RunStatus): boolean => r.announced && (status === 'draft' || status === 'paused') && r.state !== 'ended'
export const ORDER_STATUS: Record<OrderStatus, Tone> = {
  paid: { label: 'paid', tone: 'ok' },
  pending: { label: 'waiting for payment', tone: 'warn' },
  refunded: { label: 'refunded', tone: 'off' },
  expired: { label: 'not paid in time', tone: 'off', line: true },
  cancelled: { label: 'given up', tone: 'off', line: true },
}
/** the same for an order from practice mode once that is over, whatever became of it */
export const ONLY_PRACTICE: Tone = { label: 'only practice', tone: 'off', line: true }
export const CHANNEL: Record<OrderChannel, string> = { online: 'online', box_office: 'box office', kiosk: 'kiosk', group: 'group' }
export const ROLE: Record<Role, { label: string; can: string }> = {
  owner: { label: 'owner', can: 'everything, including staff accounts and settings' },
  manager: { label: 'manager', can: 'the back office: set up, orders, refunds, devices' },
  box_office: { label: 'box office', can: 'sells at the counter, looks up and moves orders, scans at the door, sees the day\'s totals' },
  door: { label: 'door', can: 'scans tickets at the door' },
}
export const ADDON_KIND: Record<AddonKind, string> = { photo_package: 'photo package', audio_guide: 'audio guide', souvenir: 'souvenir', parking: 'parking', experience: 'experience', other: 'something else' }
export const ACCESS = { timed: 'timed entry', day: 'day ticket', open: 'open ticket' } as const
export const ACCESS_MEANS = { timed: 'for one entry time on one date', day: 'for any time on one date', open: 'for any open day of the run' } as const
const PROVIDERS: Record<string, string> = { practice: 'practice card', card: 'card', stripe: 'card', card_terminal: 'card machine', cash: 'cash', voucher: 'gift voucher', comp: 'free of charge' }
export const provider = (p: string): string => PROVIDERS[p] ?? p.replace(/_/g, ' ')
const EMAIL_KINDS: Record<string, string> = { confirmation: 'tickets', moved: 'booking moved', refund: 'refund', find: 'find my tickets', voucher: 'gift voucher', voucher_receipt: 'gift receipt', group: 'group request', news_confirm: 'news: please confirm', on_sale: 'tickets are on sale' }
export const emailKind = (k: string): string => EMAIL_KINDS[k] ?? k.replace(/_/g, ' ')

export const Status = ({ of }: { of: Tone }) => <Badge tone={of.tone} line={of.line}>{of.label}</Badge>
export const OnOff = ({ on }: { on: boolean }) => <Badge tone={on ? 'ok' : 'off'} line={!on}>{on ? 'on' : 'off'}</Badge>

export const WEEK: { key: Weekday; name: string }[] = [
  { key: 'mon', name: 'monday' }, { key: 'tue', name: 'tuesday' }, { key: 'wed', name: 'wednesday' }, { key: 'thu', name: 'thursday' },
  { key: 'fri', name: 'friday' }, { key: 'sat', name: 'saturday' }, { key: 'sun', name: 'sunday' },
]
export const emptyWeek = (): Weekly => ({ mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] })
const minutes = (t: string): number => { const [h, m] = t.split(':').map(Number); return h * 60 + m }
const clockOf = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
/** the entry times one day's hours give: from opening, every so many minutes, until the last entry, and never one that starts when the doors close. The server works them out the same way (slotTimesOn). */
export function entryTimes(hours: [string, string][], slotMinutes: number, lastEntryMinutes: number): string[] {
  const out: string[] = []
  if (!(slotMinutes >= 5)) return out
  for (const [open, close] of hours) {
    if (!/^\d\d:\d\d$/.test(open) || !/^\d\d:\d\d$/.test(close)) continue
    for (let m = minutes(open); m <= minutes(close) - lastEntryMinutes && m < minutes(close); m += slotMinutes) out.push(clockOf(m))
  }
  return out
}
/** "10 am to 6 pm", or with a break "10 am to 1 pm, 3 pm to 8 pm" */
export const hoursText = (hours: [string, string][]): string => (hours.length ? hours.map(([a, b]) => `${time(a)} to ${time(b)}`).join(', ') : 'closed')

/** today's date somewhere, as 2027-01-15 */
export function todayIn(timezone: string, now = new Date()): string {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now) } catch { return now.toISOString().slice(0, 10) }
}
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

// ---- money in forms: typed as "12.50", kept as 1250 ----

export const moneyText = (amount: number | null | undefined, currency: string): string => (amount == null ? '' : plainMoney(amount, currency))
/** the amount a field holds, in the currency's smallest unit; says so beside the field when it is not an amount */
export function moneyFrom(text: string, currency: string, name: string, problems: Errors, o: { empty?: 'null'; min?: number } = {}): number | null {
  if (!text.trim()) { if (o.empty !== 'null') problems[name] = 'needed'; return null }
  const n = parseMoney(text, currency)
  const example = plainMoney(1250, currency)
  if (n === null) { problems[name] = `use an amount like ${example}`; return null }
  if (o.min !== undefined && n < o.min) { problems[name] = 'more than zero'; return null }
  return n
}
export function MoneyField({ label, hint, error, value, onChange, currency, placeholder, disabled }: { label: ReactNode; hint?: ReactNode; error?: ReactNode; value: string; onChange: (v: string) => void; currency: string; placeholder?: string; disabled?: boolean }) {
  return (
    <Field label={label} hint={hint} error={error}>
      <span className="bo-with-unit">
        <TextInput inputMode="decimal" value={value} bad={!!error} placeholder={placeholder ?? plainMoney(0, currency)} disabled={disabled} onChange={e => onChange(e.target.value)} />
        <span>{currency}</span>
      </span>
    </Field>
  )
}
