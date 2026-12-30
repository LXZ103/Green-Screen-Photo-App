import { useEffect, useState, type ReactNode } from 'react'
import type { Access, L, OrderView, Pricing, SlotView } from '../../../shared/api'
import type { BoxOfficeDay, StaffOrder, StaffQuote, StaffQuoteInput } from '../../../shared/api-staff'
import { clock, longDate, moment, shortDate, tl, wholeAddress } from '../../../shared/format'
import { formatMoney } from '../../../shared/money'
import { api, ApiFailure, qs } from '../../lib/api'
import { useLoad, useStaffSession } from '../../lib/hooks'
import { Button, Qr } from '../../ui/kit'
import './boxoffice.css'

// Pieces the three box office areas share: selling, finding an order and the day's totals.

export type Money = (amount: number) => string
export const moneyFor = (currency: string, country: string): Money => amount => formatMoney(amount, currency, 'en', country)
/** staff screens are in English */
export const en = (text: L | null | undefined): string => tl(text, 'en')

export const addDays = (date: string, n: number): string => {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
/** "today", "tomorrow" or "fri 12 mar" */
export const dayWords = (date: string, today: string): string => (date === today ? 'today' : date === addDays(today, 1) ? 'tomorrow' : shortDate(date, 'en'))
/** when a visit is, in a few words */
export function whenWords(access: Access | null, date: string | null, time: string | null, today?: string): string {
  if (!access) return ''
  if (access === 'open' || !date) return 'any open day'
  const day = today ? dayWords(date, today) : shortDate(date, 'en')
  return access === 'timed' && time ? `${day} · ${clock(time, 'en')}` : `${day} · any time that day`
}
/** an exact moment, on the venue's clock */
export const at = (iso: string, timezone: string): string => moment(iso, timezone, 'en')

const WAYS: Record<string, string> = { cash: 'cash', card_terminal: 'card machine', practice: 'practice card', voucher: 'gift voucher', comp: 'free of charge', invoice: 'invoice' }
export const wayWords = (provider: string): string => WAYS[provider] ?? provider.replace(/_/g, ' ')
const CHANNELS: Record<string, string> = { online: 'online store', box_office: 'box office', kiosk: 'kiosk', group: 'group booking' }
export const channelWords = (channel: string): string => CHANNELS[channel] ?? channel.replace(/_/g, ' ')
export const STATUS: Record<string, { words: string; tone: 'ok' | 'warn' | 'bad' | 'off' }> = {
  paid: { words: 'paid', tone: 'ok' }, pending: { words: 'not paid yet', tone: 'warn' }, refunded: { words: 'refunded', tone: 'off' },
  cancelled: { words: 'cancelled', tone: 'off' }, expired: { words: 'ran out of time', tone: 'off' },
}
/** the words and the dot for an order: a paid order that has had some money given back says so */
export const statusOf = (status: string, refunded: number): { words: string; tone: 'ok' | 'warn' | 'bad' | 'off' } =>
  status === 'paid' && refunded > 0 ? { words: 'part refunded', tone: 'warn' } : STATUS[status] ?? { words: status, tone: 'off' }
/** nobody paid for it: there is nothing to give back, only something to cancel */
export const wasFree = (payments: { provider: string; kind: string }[]): boolean => payments.some(p => p.provider === 'comp' && p.kind === 'charge')
/** the same for an order with its payments: one that was free of charge is cancelled, never refunded */
export const stateOf = (v: OrderView): ReturnType<typeof statusOf> =>
  wasFree(v.payments) ? statusOf(v.status === 'refunded' ? 'cancelled' : v.status, 0) : statusOf(v.status, v.refunded)
export const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`
/** one sale holds one kind of ticket. What was chosen of the other kind goes, and staff are told so: the guest is standing there */
export const leftOut = (chosen: { qty: number; name: string }[]): string | null => (chosen.length
  ? `one sale holds one kind of ticket: ${chosen.map(t => `${t.qty} × ${t.name}`).join(', ')} ${chosen.length > 1 || chosen[0].qty > 1 ? 'are' : 'is'} not in it any more. take payment for one kind first, then start a second sale.`
  : null)

/** the day at the box office: places left and everything that can be sold. No date = today, or the next day the doors are open. */
export const useDay = (runId: string, date: string | undefined) => useLoad(() => api.get<BoxOfficeDay>(`/api/staff/runs/${runId}/day${qs({ date })}`), [runId, date])

/**
 * The server's price for what is in the basket, asked again a moment after it changes.
 * quote is the last answer (it may be for the basket as it was a moment ago, or from before the last try failed); fresh says it is for the basket as it is now.
 */
export function useQuote(body: StaffQuoteInput | null): { quote: StaffQuote | null; error: ApiFailure | null; fresh: boolean; again: () => void } {
  const key = body ? JSON.stringify(body) : ''
  /** key: the basket the quote is for; '' when the last try failed, because then it is not known whether it still holds */
  const [state, setState] = useState<{ key: string; quote: StaffQuote | null; error: ApiFailure | null }>({ key: '', quote: null, error: null })
  const [turn, setTurn] = useState(0)
  const again = () => setTurn(t => t + 1)
  useStaffSession('back', again)
  useEffect(() => {
    if (!key) { setState({ key: '', quote: null, error: null }); return }
    let live = true
    setState(s => (s.error ? { ...s, error: null } : s))
    const timer = setTimeout(() => {
      api.post<StaffQuote>('/api/staff/quote', JSON.parse(key)).then(
        quote => { if (live) setState({ key, quote, error: null }) },
        e => { if (live) setState(s => ({ key: '', quote: s.quote, error: e instanceof ApiFailure ? e : new ApiFailure(0, 'error', String(e?.message ?? e)) })) },
      )
    }, 160)
    return () => { live = false; clearTimeout(timer) }
  }, [key, turn])
  return { quote: key ? state.quote : null, error: key ? state.error : null, fresh: !!key && state.key === key, again }
}

/** the bar every area starts with: the way back, the area's name, the exhibition being worked on */
export function Bar({ title, short, onBack, backLabel = 'back to the staff home', children }: { title: ReactNode; short: string; onBack: () => void; backLabel?: string; children?: ReactNode }) {
  return (
    <header className="staff-bar no-print">
      <Button icon="arrow-left" aria-label={backLabel} onClick={onBack} />
      <h1 className="grow staff-bo-title">{title}</h1>
      {children}
      <span className="staff-bo-run" title="the exhibition you are working on">{short}</span>
    </header>
  )
}

/** the next open days as buttons, and a field for any other date */
export function DatePick({ value, onChange, today, dates, min, max }: { value: string | null; onChange: (date: string) => void; today: string; dates: string[]; min: string; max: string }) {
  const quick = dates.slice(0, 4)
  const other = value && !quick.includes(value) ? value : ''
  return (
    <div className="staff-bo-dates" role="group" aria-label="date of the visit">
      {quick.map(d => {
        const [weekday, ...rest] = shortDate(d, 'en').split(' ')
        return (
          <button key={d} type="button" className="staff-bo-chip" aria-pressed={d === value} onClick={() => onChange(d)}>
            <span className="strong">{d === today ? 'today' : d === addDays(today, 1) ? 'tomorrow' : weekday}</span>
            <span className="small">{rest.join(' ')}</span>
          </button>
        )
      })}
      <label className={`staff-bo-otherdate ${other ? 'on' : ''}`}>
        <span className="small">another date</span>
        <input type="date" className="input" value={other} min={min < today ? today : min} max={max} onChange={e => { if (e.target.value) onChange(e.target.value) }} />
      </label>
    </div>
  )
}

/** entry times as large buttons with the places left; the ones that have gone are not shown */
export function SlotGrid({ slots, value, onChange, need = 0, taken, most }: {
  slots: SlotView[]; value: string | null; onChange: (time: string) => void
  /** places wanted: a time with fewer cannot be chosen (the one already chosen stays, and the screen says what is wrong with it) */
  need?: number | ((time: string) => number)
  /** a time that is already this booking's own: it can be chosen only while something would move there */
  taken?: string | null
  /** show this many to begin with, and the rest behind a button */
  most?: number
}) {
  const [all, setAll] = useState(false)
  const coming = slots.filter(s => s.state !== 'past')
  const cut = most && !all && coming.length > most + 2 && (!value || coming.findIndex(s => s.time === value) < most) ? most : coming.length
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="staff-bo-slots" role="group" aria-label="entry time">
        {coming.slice(0, cut).map(s => {
          const full = s.state === 'sold_out' || s.state === 'closed'
          const want = typeof need === 'number' ? need : need(s.time)
          const mine = taken === s.time && !want
          const short = want > 0 && s.left < want
          return (
            <button key={s.time} type="button" className="staff-bo-slot" aria-pressed={s.time === value} disabled={mine || full || (short && s.time !== value)} onClick={() => onChange(s.time)}>
              <span className="staff-bo-slot-time num">{clock(s.time, 'en')}</span>
              <span className={`staff-bo-slot-left ${s.state === 'low' && !mine ? 'low' : ''}`}>{mine ? 'booked now' : s.state === 'closed' ? 'closed' : s.left <= 0 ? 'full' : taken === s.time && !short ? 'its own time' : `${s.left} left`}</span>
            </button>
          )
        })}
      </div>
      {cut < coming.length ? <div><Button size="small" icon="chevron-down" onClick={() => setAll(true)}>later times ({coming.length - cut})</Button></div> : null}
    </div>
  )
}

/** an order added up, line by line: every figure is the server's */
export function Totals({ pricing, money, dim }: { pricing: Pricing; money: Money; dim?: boolean }) {
  const rate = `${Number((pricing.tax_rate_bps / 100).toFixed(2))}%`
  return (
    <div className="staff-bo-lines" style={dim ? { opacity: .5 } : undefined} aria-busy={dim || undefined}>
      {pricing.lines.map(l => (
        <div key={l.kind + l.id} className="staff-bo-line">
          <span><span className="num">{l.qty}</span> × {en(l.name)}{l.includes?.length ? <span className="small muted" style={{ display: 'block' }}>comes with: {l.includes.map(en).join(', ')}</span> : null}</span>
          <span className="num">{money(l.total)}</span>
        </div>
      ))}
      <hr className="staff-bo-rule" />
      <div className="staff-bo-line muted"><span>subtotal</span><span className="num">{money(pricing.subtotal)}</span></div>
      {pricing.discount > 0 ? <div className="staff-bo-line muted"><span>discount{pricing.promo ? <> · <span className="keep">{pricing.promo.code}</span></> : null}</span><span className="num">−{money(pricing.discount)}</span></div> : null}
      {pricing.fees > 0 ? <div className="staff-bo-line muted"><span>booking fee</span><span className="num">{money(pricing.fees)}</span></div> : null}
      {pricing.tax_mode === 'added' ? <div className="staff-bo-line muted"><span>{en(pricing.tax_label) || 'tax'} {rate}</span><span className="num">{money(pricing.tax)}</span></div> : null}
      <div className="staff-bo-line staff-bo-total"><span>total</span><span className="num">{money(pricing.total)}</span></div>
      {pricing.tax_mode === 'included' && pricing.tax > 0 ? <div className="staff-bo-line small faint"><span>includes {en(pricing.tax_label) || 'tax'} {rate}</span><span className="num">{money(pricing.tax)}</span></div> : null}
    </div>
  )
}

/** what a ticket's QR code says: the address its own page lives at */
export const ticketLink = (code: string): string => `${location.origin}/t/${code}`
/** what an order's QR code says; the photo booth reads it to find a photo package bought on its own */
export const orderLink = (token: string): string => `${location.origin}/o/${token}`

/**
 * An order on paper: black on white, one block per ticket with its QR code. It is on the page all the time and only shows when printing.
 */
export function OrderPrint({ order, money }: { order: StaffOrder; money: Money }) {
  const v = order.view
  const live = order.tickets.filter(t => t.status !== 'void')
  const when = v.access ? (v.access === 'open' || !v.visit_date ? 'any open day' : `${longDate(v.visit_date, 'en')}${v.visit_time ? ' · entry ' + clock(v.visit_time, 'en') : ' · any time that day'}`) : ''
  return (
    <section className="staff-bo-print">
      <header className="staff-bo-print-head">
        <div>
          <h1>{v.run.name}</h1>
          <p>{v.run.venue.name} · {wholeAddress(v.run.venue)}</p>
          {when ? <p>{when}</p> : null}
        </div>
        <div className="staff-bo-print-order">
          <p>order <span className="mono">{v.number}</span></p>
          <p className="num">{money(v.pricing.total)} · {stateOf(v).words}</p>
          {v.buyer.name ? <p className="keep">{v.buyer.name}</p> : null}
        </div>
      </header>
      {live.length ? (
        <div className="staff-bo-print-tickets">
          {live.map((t, i) => (
            <div key={t.id} className="staff-bo-print-ticket">
              <Qr value={ticketLink(t.code)} size={150} label={`ticket ${i + 1}`} />
              <div>
                <p className="staff-bo-print-label">{en(t.label)}</p>
                <p>admits {t.admits}{t.status === 'used' ? ' · already used' : ''}</p>
                {when ? <p>{when}</p> : null}
                <p className="mono">{t.code}</p>
                <p>ticket {i + 1} of {live.length}</p>
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {v.kind === 'photos' ? (
        <div className="staff-bo-print-ticket">
          <Qr value={orderLink(v.token)} size={150} label="photo package" />
          <div>
            <p className="staff-bo-print-label">photo package</p>
            <p>show this code at the photo booth</p>
          </div>
        </div>
      ) : null}
      {v.packages.length ? <p>photos paid for: {v.packages.map(p => `${p.qty} × ${en(p.label)}`).join(', ')}{v.kind === 'tickets' ? `. the photo booth scans ${v.tickets.length === 1 ? 'this ticket' : 'any of these tickets'}.` : ''}</p> : null}
      {v.voucher ? (
        <div className="staff-bo-print-voucher">
          <p className="staff-bo-print-label num">gift voucher · {money(v.voucher.initial)}</p>
          <p className="mono staff-bo-print-code">{v.voucher.code}</p>
          {v.voucher.recipient_name ? <p>for <span className="keep">{v.voucher.recipient_name}</span></p> : null}
          {v.voucher.message ? <p className="keep">“{v.voucher.message}”</p> : null}
          <p>give this code when booking online or at the box office.</p>
        </div>
      ) : null}
      {v.practice ? <p className="staff-bo-print-note">practice mode: this is an example, not a real {v.kind === 'voucher' ? 'voucher' : v.kind === 'photos' ? 'sale' : 'ticket'}.</p> : null}
    </section>
  )
}
