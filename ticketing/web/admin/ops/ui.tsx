import { useState, type CSSProperties, type ReactNode } from 'react'
import type { AdminEmailList } from '../../../shared/api-admin'
import { clockOnScreen, longDate, mediumDate, moment, shortDate } from '../../../shared/format'
import { formatMoney, parseMoney, plainMoney } from '../../../shared/money'
import { api, type ApiFailure } from '../../lib/api'
import { mailWords } from '../../lib/mail'
import { Link } from '../../lib/router'
import { Failed, Field, Icon, Loading, TextInput, type IconName } from '../../ui/kit'
import { ADMIN_PAGES } from '../pages'
import './ops.css'

// What the reports, gift voucher, group and partner pages are built from, and how they say money and dates.

// ---- words ----

export const money = (amount: number, currency: string, country?: string | null): string => formatMoney(amount, currency, 'en', country ?? undefined)
/** "Fri 15 Jan" */
export const day = (date: string): string => shortDate(date, 'en')
/** "Friday 15 January 2027" */
export const dayLong = (date: string): string => longDate(date, 'en')
/** "15 Jan 2027" */
export const dayYear = (date: string): string => mediumDate(date, 'en')
export const daysFrom = (from: string, to: string): string => (from === to ? dayYear(from) : `${dayYear(from)} to ${dayYear(to)}`)
export const time = (t: string): string => clockOnScreen(t, 'en')
const hereZone: string = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } catch { return 'UTC' } })()
/** an exact moment, on the reader's own clock: "15 Jan 2027, 14:30" */
export const atHere = (iso: string): string => moment(iso, hereZone, 'en')
/** the same where staff may think of a venue's clock */
export const yourClock = (iso: string): string => `${atHere(iso)} (your clock)`
/** one on a venue's clock, for a list, where room is short: "15 Jan, 14:30", with the year only when it is not this one */
export const atShort = (iso: string, timezone: string): string => { const all = moment(iso, timezone, 'en'), year = ` ${new Date().getFullYear()},`; return all.includes(year) ? all.replace(year, ',') : all }
/** what became of the email just written to somebody: an answer about a group or a voucher does not say, the list of emails does */
export async function mailed(to: string): Promise<string> {
  try {
    const { rows } = await api.post<AdminEmailList>('/api/admin/emails/find', { to })   // the newest comes first
    const m = rows.find(r => r.to_email.toLowerCase() === to.toLowerCase())!
    return m.status === 'sent' ? `emailed to ${to}` : `email to ${to}: ${mailWords(m, true, hereZone)}`
  } catch { return 'look under emails whether it was sent' }
}
export const plural = (n: number, one: string, many = one + 's'): string => `${n.toLocaleString('en')} ${n === 1 ? one : many}`
export const people = (n: number): string => plural(n, 'person', 'people')
export const count = (n: number): string => n.toLocaleString('en')
/** 1250 → "12.5" */
export const percentOf = (bps: number): string => String(bps / 100)

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86_400_000)

export const RANGES = ['7', '14', '30', '90'] as const
/**
 * The days a report covers: the ones asked for, otherwise the last 14. One run has its own today. For every run the last day is the latest day it is anywhere,
 * and the first is counted from the earliest: so no exhibition has more alone than all of them together.
 */
export function reportDays(runs: { today: string }[], run: { today: string } | null, asked: { from: string; to: string }) {
  const days = (run ? [run] : runs).map(r => r.today).sort(), first = days[0] ?? new Date().toISOString().slice(0, 10), last = days.at(-1) ?? first
  const lastDays = (n: string): { from: string; to: string } => ({ from: addDays(first, 1 - Number(n)), to: last })
  const to = asked.to || last, from = asked.from || (asked.to ? addDays(to, -13) : lastDays('14').from)
  return { from, to, lastDays, quick: RANGES.find(n => to === last && from === lastDays(n).from) ?? '' }
}

/** where an order is looked at: the back office's own order page when there is one, otherwise the guest's page for it */
export const orderHref = (order: { id: string; token: string }): string => (ADMIN_PAGES.some(p => p.path === 'orders') ? `/admin/orders/${order.id}` : `/o/${order.token}`)

// ---- a page and its parts ----

export function OpsPage({ title, sub, crumb, actions, children }: { title: ReactNode; sub?: ReactNode; crumb?: { to: string; label: string }; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="admin-page">
      <header className="admin-head">
        <div style={{ minWidth: 0 }}>
          {crumb ? <Link to={crumb.to} className="admin-crumb"><Icon name="chevron-left" size={14} />{crumb.label}</Link> : null}
          <h1>{title}</h1>
          {sub ? <div className="sub">{sub}</div> : null}
        </div>
        {actions ? <div className="admin-toolbar">{actions}</div> : null}
      </header>
      {children}
    </div>
  )
}

export function Section({ title, hint, actions, children }: { title: ReactNode; hint?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="admin-section">
      <div className="row between wrapping" style={{ alignItems: 'flex-end' }}>
        <div><h2>{title}</h2>{hint ? <p className="admin-ops-help" style={{ marginTop: 4 }}>{hint}</p> : null}</div>
        {actions ? <div className="admin-toolbar">{actions}</div> : null}
      </div>
      {children}
    </section>
  )
}

export const Empty = ({ children }: { children: ReactNode }) => <div className="admin-empty">{children}</div>

/** what a page shows while its first answer is on the way, and when it could not be had */
export function Waiting<T>({ of, children }: { of: { data: T | undefined; error: ApiFailure | null; reload: () => void }; children: (data: T) => ReactNode }) {
  if (of.data === undefined) return of.error ? <Failed error={of.error} retry={of.reload} /> : <Loading />
  return <>{children(of.data)}</>
}

/** the views of a page as links; the one you are on is white */
export function Tabs({ label, items }: { label: string; items: { to: string; label: ReactNode; on: boolean }[] }) {
  return (
    <nav className="admin-ops-tabs" aria-label={label}>
      {items.map(t => <Link key={t.to} to={t.to} aria-current={t.on ? 'page' : undefined}>{t.label}</Link>)}
    </nav>
  )
}

/** one of several, each a pill with room for a number beside its name; the chosen one is white */
export function Chips<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; note?: ReactNode; disabled?: boolean }[] }) {
  return (
    <div className="admin-ops-chips" role="group" aria-label={label}>
      {options.map(o => (
        <button key={o.value} type="button" className="admin-ops-chip" aria-pressed={o.value === value} disabled={o.disabled} onClick={() => onChange(o.value)}>
          {o.label}{o.note != null ? <small>{o.note}</small> : null}
        </button>
      ))}
    </div>
  )
}

export const TableCard = ({ children, dim }: { children: ReactNode; dim?: boolean }) => <div className="admin-ops-table" style={dim ? { opacity: .6 } : undefined}>{children}</div>

export function Kpis({ items }: { items: { label: string; value: string; lead?: boolean }[] }) {
  // the big numbers are set at one size, and so are the lesser ones: the size at which the longest of them fits its card
  const longest = (lead: boolean) => Math.max(1, ...items.filter(k => !!k.lead === lead).map(k => k.value.length))
  return (
    <div className="admin-ops-kpis" style={{ '--cols': items.length > 5 ? 4 : items.length } as CSSProperties}>
      {items.map(k => <div key={k.label} className={`admin-kpi ${k.lead ? 'lead' : ''}`} style={{ '--len': longest(!!k.lead) } as CSSProperties}><span className="value num">{k.value}</span><span className="label">{k.label}</span></div>)}
    </div>
  )
}

export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="admin-ops-facts">
      {rows.map(([word, what]) => <div key={word} style={{ display: 'contents' }}><dt>{word}</dt><dd>{what}</dd></div>)}
    </dl>
  )
}

/** a thin white bar: how much of the whole */
export const Share = ({ part, label }: { part: number; label?: string }) => (
  <div className="admin-bar" style={{ '--part': Math.max(0, Math.min(1, part || 0)) } as CSSProperties} role="img" aria-label={label ?? `${Math.round((part || 0) * 100)} per cent`}><i /></div>
)

/** money in a table. A currency that is written as letters ("COP 8,400,000") is marked, so a table can drop them when room is short */
export function Cash({ value, currency, country }: { value: number; currency: string; country?: string | null }) {
  const text = money(value, currency, country)
  const parts = /^(-?)([^\d-]{2,}?)(\s*)(\d.*)$/.exec(text)
  return parts ? <>{parts[1]}<span className="admin-ops-cur">{parts[2]}{parts[3]}</span>{parts[4]}</> : <>{text}</>
}
/** an amount in a table: nought is a quiet dash, so the numbers that matter stand out */
export const Amount = ({ value, currency, country }: { value: number; currency: string; country?: string | null }) =>
  value ? <Cash value={value} currency={currency} country={country} /> : <span className="admin-ops-zero">–</span>
export const Num = ({ value }: { value: number }) => (value ? <>{count(value)}</> : <span className="admin-ops-zero">–</span>)

/** a link that looks like a button: for downloads and for going to another view */
export function LinkButton({ to, href, download, variant = 'quiet', size, icon, children }: { to?: string; href?: string; download?: boolean; variant?: 'quiet' | 'primary' | 'ghost'; size?: 'small'; icon?: IconName; children: ReactNode }) {
  const cls = ['btn', variant !== 'quiet' && variant, size].filter(Boolean).join(' ')
  const inside = <>{icon ? <Icon name={icon} /> : null}{children}</>
  return to ? <Link to={to} className={cls}>{inside}</Link> : <a href={href} className={cls} download={download ? '' : undefined}>{inside}</a>
}

// ---- money in forms: typed as "12.50", kept as 1250 ----

export const moneyText = (amount: number | null | undefined, currency: string): string => (amount == null ? '' : plainMoney(amount, currency))
/** the amount a field holds, in the currency's smallest unit, or what is wrong with it */
export function moneyFrom(text: string, currency: string): { amount: number; problem?: undefined } | { amount?: undefined; problem: string } {
  if (!text.trim()) return { problem: 'needed' }
  const amount = parseMoney(text, currency)
  if (amount === null) return { problem: `use an amount like ${plainMoney(1250, currency)}` }
  return { amount }
}
export function MoneyField({ label, hint, error, value, onChange, currency, autoFocus }: { label: ReactNode; hint?: ReactNode; error?: string; value: string; onChange: (v: string) => void; currency: string; autoFocus?: boolean }) {
  return (
    <Field label={label} hint={hint} error={error}>
      <span className="admin-ops-unit">
        <TextInput inputMode="decimal" value={value} bad={!!error} placeholder={plainMoney(0, currency)} autoFocus={autoFocus} onChange={e => onChange(e.target.value)} />
        <span>{currency}</span>
      </span>
    </Field>
  )
}

/**
 * What is wrong with a form: what was found before sending, and what the server said about its fields.
 * A field's mark goes as soon as that field is changed, so nothing that has been put right stays marked as wrong.
 * `shown` names the fields the form can mark; anything the server says about another field goes into the sentence instead.
 */
export function useProblems(failure: ApiFailure | null, shown: string[] = [], near = false) {
  const [found, setFound] = useState<Record<string, string>>({})
  const [put, setPut] = useState<{ since: ApiFailure | null; names: string[] }>({ since: null, names: [] })
  const right = put.since === failure ? put.names : []   // fields changed since the server last answered
  const told = Object.entries(failure?.fields ?? {}).filter(([name]) => !right.includes(name))
  const unseen = told.filter(([name]) => !shown.includes(name))
  return {
    /** what to say under this field, if anything */
    of: (name: string): string | undefined => found[name] ?? told.find(([n]) => n === name)?.[1],
    /** the sentence for the whole form */
    says: Object.keys(found).length ? (near ? null : 'some of that is missing or wrong: see the marked fields')
      : !failure ? null
      : !Object.keys(failure.fields ?? {}).length ? failure.message
      : unseen.length ? `${failure.message}: ${unseen.map(([name, text]) => `${name.replace(/[._]/g, ' ').trim() || 'this'}: ${text}`).join('; ')}`
      : told.length ? `${failure.message}: see the marked fields` : null,
    /** before sending: keeps what was found wrong, and answers whether there was nothing */
    check: (problems: Record<string, string>): boolean => { setFound(problems); return !Object.keys(problems).length },
    /** these fields were changed: their marks go */
    touch: (...names: string[]) => {
      setFound(f => (names.some(n => n in f) ? Object.fromEntries(Object.entries(f).filter(([n]) => !names.includes(n))) : f))
      if (failure && names.some(n => failure.fields?.[n] && !right.includes(n))) setPut({ since: failure, names: [...right, ...names] })
    },
  }
}
