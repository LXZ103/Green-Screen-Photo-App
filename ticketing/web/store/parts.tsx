import { createContext, useContext, useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import type { Access, L, Pricing, PublicConfig, RunCard } from '../../shared/api'
import { hasKey, type Key } from '../../shared/i18n/index'
import { ApiFailure } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { Link } from '../lib/router'
import { Icon, type IconName } from '../ui/kit'

// Pieces the store's pages share.

export const StoreConfig = createContext<PublicConfig>({ org: '', practice: true, hold_minutes: 10 })
export const useConfig = (): PublicConfig => useContext(StoreConfig)

/** the browser tab's name for a page */
export function useTitle(title: string | undefined): void {
  useEffect(() => { document.title = title ? `${title} · imagine tickets` : 'imagine tickets' }, [title])
}

/** an exhibition's colour for the things drawn in it */
export const tint = (colour: string): CSSProperties => ({ ['--tint' as string]: colour })

/** a picture that quietly gives way to the exhibition's colour when it cannot be loaded */
export function Picture({ src, tall, alt = '', className, eager }: { src: string; tall?: string; alt?: string; className?: string; eager?: boolean }) {
  const [gone, setGone] = useState(false)
  if (gone || !src) return null
  return (
    <picture>
      {tall ? <source media="(max-width: 640px) and (orientation: portrait)" srcSet={tall} /> : null}
      <img className={className} src={src} alt={alt} loading={eager ? 'eager' : 'lazy'} decoding="async" onError={() => setGone(true)} />
    </picture>
  )
}

/** what went wrong, in the guest's language. The server writes plain English; Spanish comes from our own words for each kind of problem. */
export function useErrorText(): (e: ApiFailure | Error | null | undefined) => string {
  const { t, locale } = useI18n()
  return e => {
    if (!e) return ''
    if (!(e instanceof ApiFailure)) return t('err.server')
    const key = `err.${e.code}`
    if (e.code === 'offline' || e.code === 'timeout' || e.code === 'server' || e.code === 'error') return t(hasKey(key) ? key : 'err.server')
    if (locale === 'en') return e.message
    return hasKey(key) ? t(key) : e.message
  }
}

/** the words for a field the server did not accept */
export const fieldProblem = (fields: Record<string, string> | undefined, name: string, t: (k: Key) => string): string | undefined =>
  fields && Object.keys(fields).some(k => k === name || k.endsWith(`.${name}`)) ? t('form.check') : undefined

/** after a form was refused: put the guest on the first field that needs another look */
export const focusFirstProblem = (): void => { requestAnimationFrame(() => document.querySelector<HTMLElement>('.input.bad')?.focus()) }

export const isEmail = (s: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim())

/** "16 Dec 2026 – 15 May 2027", or what matters most right now: when it opens, or how long it is still on */
export function RunDates({ run }: { run: Pick<RunCard, 'state' | 'starts_on' | 'ends_on'> }) {
  const { t, date } = useI18n()
  return <>{run.state === 'soon' ? t('run.opens', { date: date(run.starts_on, 'medium') }) : t('run.until', { date: date(run.ends_on, 'medium') })}</>
}

/** the currency's letters beside a price, left out when the price already carries them ("AED 65", "COP 42,000") */
export function Cur({ code, beside }: { code: string; beside: string }) {
  return beside.toUpperCase().includes(code.toUpperCase()) ? null : <span className="store-cur">{code}</span>
}

/** "from $22.90" with the currency's letters beside it, so dollars in Toronto are not taken for dollars in Chicago */
export function FromPrice({ run, className }: { run: Pick<RunCard, 'from_price' | 'currency' | 'venue'>; className?: string }) {
  const { t, money } = useI18n()
  if (run.from_price == null) return null
  const price = money(run.from_price, run.currency, run.venue.country)
  return <span className={className}>{t('common.from', { price })} <Cur code={run.currency} beside={price} /></span>
}

export const ACCESS_ICON: Record<Access, IconName> = { timed: 'clock', day: 'calendar', open: 'star' }

/** the sums of an order, exactly as the server worked them out */
export function PriceSummary({ pricing, country, compact }: { pricing: Pricing; country?: string; compact?: boolean }) {
  const { t, tl, money } = useI18n()
  const m = (amount: number) => money(amount, pricing.currency, country)
  const rate = `${Number((pricing.tax_rate_bps / 100).toFixed(3))}%`
  return (
    <div className="store-sums">
      {pricing.lines.map(l => (
        <div key={`${l.kind}-${l.id}`} className="store-sum">
          <span><span className="num">{l.qty} ×</span> {l.kind === 'voucher' ? t('gift.voucher') : tl(l.name)}{l.includes?.length ? <small className="store-sum-with">{t('book.with', { what: l.includes.map(tl).join(', ') })}</small> : null}</span>
          <span className="num">{m(l.total)}</span>
        </div>
      ))}
      {pricing.discount > 0 ? (
        <div className="store-sum">
          <span>{pricing.promo ? tl(pricing.promo.label) : t('sum.discount')}</span>
          <span className="num">−{m(pricing.discount)}</span>
        </div>
      ) : null}
      {pricing.fees > 0 ? <div className="store-sum"><span>{t('sum.fees')}</span><span className="num">{m(pricing.fees)}</span></div> : null}
      {pricing.tax_mode === 'added' && pricing.tax > 0 ? <div className="store-sum"><span>{tl(pricing.tax_label)} ({rate})</span><span className="num">{m(pricing.tax)}</span></div> : null}
      <div className="store-sum total">
        <span>{t('sum.total')} <Cur code={pricing.currency} beside={m(pricing.total)} /></span>
        <span className="num">{m(pricing.total)}</span>
      </div>
      {!compact && pricing.tax_mode === 'included' && pricing.tax > 0 ? <p className="faint small">{t('sum.includes', { amount: m(pricing.tax), label: tl(pricing.tax_label), rate })}</p> : null}
    </div>
  )
}

/** what a ticket comes with, inside its price: a photo at the booth, an audio guide */
export function ComesWith({ includes }: { includes: { kind: string; name: L }[] }) {
  const { t, tl } = useI18n()
  if (!includes.length) return null
  return <span className="store-with small"><Icon name={includes.some(a => a.kind === 'photo_package') ? 'camera' : 'gift'} size={17} />{t('book.with', { what: includes.map(a => tl(a.name)).join(', ') })}</span>
}

/** a line with a small picture in front of it */
export const Fact = ({ icon, children }: { icon: IconName; children: ReactNode }) => <span className="store-fact"><Icon name={icon} size={17} />{children}</span>

export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return <Link to={to} className="store-back no-print"><Icon name="chevron-left" size={18} />{children}</Link>
}

/** a page that says one thing and offers one way on */
export function Message({ icon, title, children }: { icon?: IconName; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="store-message">
      {icon ? <span className="store-message-icon"><Icon name={icon} size={30} /></span> : null}
      <h1>{title}</h1>
      {children}
    </div>
  )
}
