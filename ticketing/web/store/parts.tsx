import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import type { Access, L, Pricing, PublicConfig, RunCard } from '../../shared/api'
import { hasKey, type Key } from '../../shared/i18n/index'
import { ApiFailure } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { Link } from '../lib/router'
import { Icon, Loading as Circle, type IconName } from '../ui/kit'

// Pieces the store's pages share.

const NO_TEXT = { en: { id: '', text: '' }, es: { id: '', text: '' } }
/** the store's settings before the server has answered: nothing is asked, and nothing offered */
export const NO_CONFIG: PublicConfig = {
  org: '', practice: true, mail: false, hold_minutes: 10,
  company: { name: '', postal_address: '', support_email: '', privacy_url: '' }, news: null, waiting: null,
  privacy: { answer: null, signal: false, ask: 'no', stats: false, ads: [], until_no: [], kept: false, words: NO_TEXT, choices: NO_TEXT },
}
export const StoreConfig = createContext<PublicConfig>(NO_CONFIG)
export const useConfig = (): PublicConfig => useContext(StoreConfig)
/** the shell fills this. here: the server has answered, or could not be reached. reload: asks it again */
export const ConfigState = createContext<{ here: boolean; reload: () => void }>({ here: true, reload: () => {} })
/** loads the settings again, for a page on which the guest has just changed what they say */
export const useReloadConfig = (): (() => void) => useContext(ConfigState).reload
/** what a page says in place of "an email was sent" or "will come" on a site that sends none. null: they do go out, or the settings are not here and nobody knows yet */
export function useNoMail(): string | null {
  const config = useConfig(), { t } = useI18n()
  return config.mail || config === NO_CONFIG ? null : t(config.practice ? 'mail.practice' : 'mail.none')
}

/** the browser tab's name for a page. null: still loading, so the name the page came with stays */
export function useTitle(title: string | null | undefined): void {
  const { t } = useI18n()
  const brand = `imagine ${t('app.tickets')}`
  useEffect(() => { if (title !== null) document.title = title ? `${title} · ${brand}` : brand }, [title, brand])
}

/** the heading a visit began with. It never takes the focus: nobody has pressed anything yet. */
let began: HTMLElement | null = null
/** a page's heading. On a new page, on a new step and after a form is sent, the keyboard and a screen reader carry on from here, unless the guest has already moved on to something else. */
export function Title({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    began ??= ref.current
    if (ref.current !== began && document.activeElement === document.body) ref.current?.focus({ preventScroll: true })
  }, [])
  return <h1 ref={ref} tabIndex={-1}>{children}</h1>
}
/** call it with what names the screen: on another screen, whatever was pressed to get there lets go of the focus, so the new heading can take it. `page`: these are whole pages, so the guest went from one to the other; a step can also change by itself, while a link to it loads. */
export function useNewScreen(screen: string, page?: boolean): void {
  const last = useRef(screen)
  useLayoutEffect(() => {
    if (last.current === screen) return
    last.current = screen
    if (page) began ??= document.body   // the visit is under way, also when the page before had no heading (a ticket) or not yet
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  }, [screen, page])
}

/** shown while a page is on its way */
export const Loading = () => <Circle spoken={useI18n().t('common.loading')} />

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

/** kinds of trouble the page puts into its own words in English too: the ones it finds itself, and the ones where the server's sentence does not say what the guest can do now */
const OWN_WORDS = new Set(['offline', 'timeout', 'server', 'error', 'promo_over', 'too_old', 'no_payments', 'not_on_sale', 'no_vouchers', 'held_limit', 'mail_limit', 'unknown_ticket', 'unknown_addon', 'unknown_programme', 'cannot_move', 'bad_text', 'too_big', 'heard_closed', 'words_old'])
/** what went wrong, in the guest's language. The server writes plain English; Spanish comes from our own words for each kind of problem, or from `otherwise` for a kind we have no words for. */
export function useErrorText(): (e: ApiFailure | Error | null | undefined, otherwise?: Key) => string {
  const { t, locale } = useI18n()
  return (e, otherwise) => {
    if (!e) return ''
    if (!(e instanceof ApiFailure)) return t('err.server')
    const key = `err.${e.code}`
    if (locale === 'en' && !OWN_WORDS.has(e.code)) return e.message
    return t(hasKey(key) ? key : otherwise ?? 'err.server')
  }
}

/** the words for a field the server did not accept */
export const fieldProblem = (fields: Record<string, string> | undefined, name: string, t: (k: Key) => string): string | undefined =>
  fields && Object.keys(fields).some(k => k === name || k.endsWith(`.${name}`)) ? t('form.check') : undefined

/** after a form was refused: put the guest on the first field that needs another look, or bring the words that say why onto the screen. They can be far below the button that was pressed. */
export const showProblem = (): void => {
  const field = document.querySelector<HTMLElement>('.input.bad')
  if (field) field.focus()
  else document.querySelector('form .note.bad')?.scrollIntoView({ block: 'center' })
}
export const focusFirstProblem = (): void => { requestAnimationFrame(showProblem) }
/** the same for what the server refused */
export const useProblem = (error: unknown): void => useEffect(() => { if (error) showProblem() }, [error])

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }
/** the keys of a group of radio buttons: the arrows choose the next one or the one before, and go round at the ends. The Tab key stops only at the one that is chosen */
export function moveInGroup(e: KeyboardEvent<HTMLElement>): void {
  if (!STEP[e.key] || e.altKey || e.ctrlKey || e.metaKey) return
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')], at = all.indexOf(document.activeElement as HTMLElement)
  if (at < 0) return
  e.preventDefault()
  const next = all[(at + STEP[e.key] + all.length) % all.length]
  next.focus()
  next.click()
}

export const isEmail = (s: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim())

/** "16 Dec 2026 – 15 May 2027", or what matters most right now: when it opens, or how long it is still on */
export function RunDates({ run }: { run: Pick<RunCard, 'state' | 'starts_on' | 'ends_on'> }) {
  const { t, date } = useI18n()
  return <>{run.state === 'soon' ? t('run.opens', { date: date(run.starts_on, 'medium') }) : t('run.until', { date: date(run.ends_on, 'medium') })}</>
}

/** an amount inside a sentence: it keeps its capitals ("AED 65") on a page that is written in lowercase */
export const Num = ({ children }: { children: ReactNode }) => <span className="num">{children}</span>

/** prices in more than one currency on the same page: only there do they need their letters */
export const mixed = (runs: { currency: string }[]): boolean => new Set(runs.map(r => r.currency)).size > 1

/** the currency's letters beside a price, left out when the price already carries them ("AED 65") */
export function Cur({ code, beside }: { code: string; beside: string }) {
  return beside.toUpperCase().includes(code.toUpperCase()) ? null : <span className="store-cur">{code}</span>
}

/** "from $22.90". letters: with the currency's letters beside it, so dollars in Toronto are not taken for dollars in Chicago */
export function FromPrice({ run, letters, className }: { run: Pick<RunCard, 'from_price' | 'currency' | 'venue'>; letters?: boolean; className?: string }) {
  const { tx, money } = useI18n()
  if (run.from_price == null) return null
  const price = money(run.from_price, run.currency, run.venue.country)
  return <span className={className}>{tx('common.from', { price: <Num>{price}</Num> })}{letters ? <> <Cur code={run.currency} beside={price} /></> : null}</span>
}

export const ACCESS_ICON: Record<Access, IconName> = { timed: 'clock', day: 'calendar', open: 'star' }

/** the sums of an order, exactly as the server worked them out */
export function PriceSummary({ pricing, country, compact }: { pricing: Pricing; country?: string; compact?: boolean }) {
  const { t, tx, tl, money } = useI18n()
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
        <span>{t('sum.total')}</span>
        <span className="num">{m(pricing.total)}</span>
      </div>
      {!compact && pricing.tax_mode === 'included' && pricing.tax > 0 ? <p className="faint small">{tx('sum.includes', { amount: <Num>{m(pricing.tax)}</Num>, label: tl(pricing.tax_label), rate })}</p> : null}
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

/** an invented exhibition says so itself, also when practice mode is off */
export function Example({ run }: { run: Pick<RunCard, 'is_example'> }) {
  const { t } = useI18n()
  return run.is_example ? <p className="muted small"><Fact icon="info">{t('show.example')}</Fact></p> : null
}

export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return <Link to={to} className="store-back no-print"><Icon name="chevron-left" size={18} />{children}</Link>
}

/** a page that says one thing and offers one way on */
export function Message({ icon, title, children }: { icon?: IconName; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="store-message">
      {icon ? <span className="store-message-icon"><Icon name={icon} size={30} /></span> : null}
      <Title>{title}</Title>
      {children}
    </div>
  )
}
