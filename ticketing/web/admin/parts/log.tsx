import type { ActivityRow } from '../../../shared/api-admin'
import { dayYear, money, provider, time } from './words'

// How an entry of the activity log is put into words. The log keeps short facts ("status: on sale → paused"); this shows them in words.

const isChange = (v: unknown): v is { from: unknown; to: unknown } => !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 2 && 'from' in v && 'to' in v
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
/** what the server calls a run, an order or a ticket. It says nothing to a person, and the name or number stands beside it */
const isInnerId = (v: unknown): boolean => typeof v === 'string' && /^[a-z]{3}_[a-z0-9]{20}$/.test(v)
const isTime = (v: unknown): v is string => typeof v === 'string' && /^\d{2}:\d{2}$/.test(v)

/** amounts the log keeps in the smallest unit of a currency */
const MONEY = new Set(['total', 'amount', 'price', 'weekend_price', 'peak_price', 'price_per_head', 'fee_per_ticket', 'unit_price', 'change', 'was'])
/** values that are one of a fixed set of words, kept with underscores */
const WORDS = new Set(['status', 'role', 'kind', 'access', 'scope', 'fee_display', 'tax_display', 'why'])
/** what a fact is called where its short name says little, or something else in one kind of entry */
const NAMES: Record<string, string> = {
  commission_bps: 'commission', slug: 'address', full: 'the whole order', address_corrected: 'to a corrected address', 'run.announced on': 'coming soon', 'order.comped amount': 'would have cost',
}
/** facts that are worth a word only when they are so */
const WHEN_SO = new Set(['full', 'address_corrected'])
const isEmpty = (v: unknown): boolean => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)

function plain(v: unknown): string {
  if (isEmpty(v)) return 'nothing'
  if (v === true) return 'yes'
  if (v === false) return 'no'
  if (isDate(v)) return dayYear(v).toLowerCase()
  if (isTime(v)) return time(v)
  if (Array.isArray(v)) return v.filter(x => !isEmpty(x)).map(plain).join(', ')
  if (typeof v !== 'object') return String(v)
  const { en, es } = v as { en?: unknown; es?: unknown }
  if (typeof en === 'string') return [en, es].filter(Boolean).join(' / ') || 'nothing'   // what guests read, in both languages
  return Object.entries(v as object).map(([key, x]) => (key === 'rate_bps' ? `rate ${Number(x) / 100}%` : `${key.replace(/_/g, ' ')} ${plain(x)}`)).join(', ')
}

/** what an entry keeps for the server alone: a refund that is sent twice is known by what was asked the first time, and gets the same answer */
const NOT_FOR_READING: Record<string, string[]> = {
  'refund.made': ['order_id', 'asked', 'answer'], 'sale.made': ['order_id', 'change', 'asked'], 'voucher.issued': ['tx'], 'voucher.adjusted': ['tx'],
  'capacity.changed': ['day_tickets'], 'capacity.closed': ['day_tickets'], 'capacity.reopened': ['day_tickets'],   // (the sentence says it)
}

/** where the short name would say little, or something else: "news downloaded" does not tell who did what */
const SENTENCES: Record<string, string> = {
  'order.comped': 'gave an order free of charge', 'kiosk.revoked': 'stopped a kiosk',
  'capacity.changed': 'changed how many people fit', 'capacity.closed': 'closed an entry time', 'capacity.reopened': 'opened an entry time again',
  'capacity.day_closed': 'closed a whole day', 'capacity.day_reopened': 'opened a whole day again',
  'link.made': 'made a link', 'link.changed': 'changed a link', 'link.put_away': 'put a link away', 'link.brought_back': 'brought a link back',
  'sources.downloaded': 'downloaded where sales came from',
  'news.downloaded': 'downloaded the news list', 'news.stopped_downloaded': 'downloaded who has stopped', 'news.taken_off': 'took people off the news list',
  'waiting.told': 'told a waiting list that tickets are on sale',
  'fever_file.loaded': 'loaded a file from fever', 'fever_file.taken_back': 'took a file from fever back', 'fever_show.matched': 'said which exhibition a fever event is',
  'fever_sales.asked_for': 'asked fever for its sales', 'fever_ticket.counted': 'said how many people a fever ticket lets in',
  'fever_places.changed': 'changed the places fever sells', 'run.announced': 'changed whether an exhibition is shown as coming soon',
  'trackers.changed': 'changed the ad trackers', 'company.changed': 'changed what guests see about the company',
}
const DAY_TICKETS: Record<string, string> = {
  'capacity.changed': 'changed how many day tickets there are', 'capacity.closed': 'closed the day tickets of one day', 'capacity.reopened': 'opened the day tickets of one day again',
}
/** "order.refunded" → "order refunded" */
export const actionWords = (action: string, detail?: unknown): string =>
  ((detail as { day_tickets?: boolean } | null | undefined)?.day_tickets ? DAY_TICKETS[action] : undefined) ?? SENTENCES[action] ?? action.replace(/[._]/g, ' ')

/**
 * The facts kept with an entry, in words: money as money (when the currency is known), dates and times as people say them, yes and no.
 * "skip" leaves out what the page around it already says. "run" is the name of the run that the entry knows by its address.
 */
export function Detail({ action, detail, currency, run, skip = [] }: { action: string; detail: unknown; currency?: string | null; run?: string | null; skip?: string[] }) {
  if (detail === null || detail === undefined) return null
  if (typeof detail !== 'object' || Array.isArray(detail)) return <span className="bo-detail">{plain(detail)}</span>
  // several changes can be kept together under one name, and a run's own entries know it by its address
  const all: Record<string, unknown> = Object.fromEntries(Object.entries(detail).flatMap(([key, v]) =>
    (key === 'changed' && v && typeof v === 'object' && !Array.isArray(v) ? Object.entries(v) : [[run && key === 'slug' && action.startsWith('run.') && typeof v === 'string' ? 'run' : key, v]])))
  const cur = currency ?? (typeof all.currency === 'string' ? all.currency : null)
  const isMoney = (key: string): boolean => MONEY.has(key) || (action === 'voucher.adjusted' && (key === 'from' || key === 'to'))
  const one = (key: string, v: unknown, side: 'from' | 'to' = 'to'): string => {
    const kind = isChange(all.kind) ? all.kind[side] : all.kind   // a promo code can turn from an amount into a percentage, together with its value
    if (typeof v === 'number' && cur && isMoney(key)) return money(v, cur)
    if (typeof v === 'number' && key === 'commission_bps') return `${v / 100}%`
    if (key === 'run' && run) return run
    if (typeof v === 'number' && key === 'value' && kind === 'percent') return `${v}%`
    if (typeof v === 'number' && key === 'value' && kind === 'amount' && cur) return money(v, cur)
    if (key === 'by' && Array.isArray(v)) return v.map(x => provider(String(x))).join(', ')
    if (key === 'pay' && typeof v === 'string') return provider(v)
    if (typeof v === 'string' && WORDS.has(key)) return v.replace(/_/g, ' ')
    return plain(v)
  }
  // the currency is left out only where the amounts beside it already say it ("$12"); on its own it is a fact like any other
  const priced = Object.entries(all).some(([key, v]) => (isMoney(key) || key === 'value') && (typeof v === 'number' || isChange(v)))
  const out = [...skip, ...(NOT_FOR_READING[action] ?? [])]
  const entries = Object.entries(all).filter(([key, v]) => !out.includes(key) && !isEmpty(v) && !isInnerId(v) && !(v === false && WHEN_SO.has(key)) && !(key === 'currency' && cur && priced))
  // the database hands the facts back in its own order: "from" reads better before "to"
  const from = entries.findIndex(([key]) => key === 'from'), to = entries.findIndex(([key]) => key === 'to')
  if (from > to && to >= 0) entries.splice(to, 0, ...entries.splice(from, 1))
  if (!entries.length) return null
  return (
    <span className="bo-detail">
      {entries.map(([key, v], i) => (
        <span key={key}>{i ? ' · ' : ''}<b>{NAMES[`${action} ${key}`] ?? NAMES[key] ?? key.replace(/_/g, ' ')}:</b> {isChange(v) ? `${one(key, v.from, 'from')} → ${one(key, v.to)}` : v === 'changed' ? 'changed' : one(key, v)}</span>
      ))}
    </span>
  )
}

/** what an entry is about, when it can be opened */
export function linkFor(row: Pick<ActivityRow, 'entity' | 'entity_id'>): string | null {
  if (!row.entity_id) return null
  switch (row.entity) {
    case 'order': return `/admin/orders/${row.entity_id}`
    case 'run': return `/admin/runs/${row.entity_id}`
    case 'exhibition': return `/admin/exhibitions/${row.entity_id}`
    case 'venue': return `/admin/venues/${row.entity_id}`
    case 'email': return `/admin/emails/${row.entity_id}`
    case 'link': return `/admin/links/${row.entity_id}`
    case 'fever': return '/admin/fever'
    case 'news': return '/admin/news'
    case 'trackers': return '/admin/trackers'
    default: return null
  }
}
