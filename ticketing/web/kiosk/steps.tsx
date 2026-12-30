import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import type { AddonView, DayView, OrderView, RunDetail, SlotView, TicketTypeView } from '../../shared/api'
import { useNow } from '../lib/hooks'
import { Icon, Qr, Safely } from '../ui/kit'
import { Heard } from './Heard'
import { Counter, KButton, Lang, Notice, Paged, PracticeStrip } from './parts'
import { addDays, countdown } from './time'
import { MOST_EXTRAS, MOST_PEOPLE, partyOf, type Basket, type Choice, type Nothing, type Offer } from './today'
import type { Word, Words } from './words'

// The screens a guest goes through, in order: welcome, when, who, extras, your tickets, pay, done.
// Each one only shows what it is given and says what was pressed: the visit itself is kept in Guest.tsx.

/** the next day the doors open, and when */
export interface Reopens { date: string; time: string }

/** seconds the last screen stays up with nobody touching it */
export const DONE_CLEARS = 45

// ---- welcome ----

/** "#2a211a" → "42 33 26", lightened a little when asked: for colours with see-through steps in CSS */
function rgb(hex: string, lift = 0): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim())
  const [r, g, b] = m ? [m[1], m[2], m[3]].map(v => parseInt(v, 16)) : [24, 24, 24]
  return [r, g, b].map(v => Math.round(v + (255 - v) * lift)).join(' ')
}
const picture = (src: string | undefined): string => (src ? `url(${JSON.stringify(src)})` : 'none')

/** said in plain words when there is nothing to buy today: why, and when the doors next open */
export function NothingToday({ w, why, reopens, today }: { w: Words; why: Nothing; reopens: Reopens | null; today: string }) {
  const over = why === 'ended' || why === 'paused'
  const next = over || !reopens ? null
    : why === 'soon' ? w.t('none.opens', { date: w.date(reopens.date), time: w.time(reopens.time) })
      : reopens.date === addDays(today, 1) ? w.t('none.tomorrow', { time: w.time(reopens.time) })
        : w.t('none.next', { date: w.date(reopens.date), time: w.time(reopens.time) })
  return (
    <div className="kiosk-nothing" role="status">
      <h2>{w.t(`none.${why}`)}</h2>
      {next ? <p className="kiosk-nothing-next">{next}</p> : null}
      <p className="kiosk-nothing-ask">{over ? w.t('closed.sub') : w.t('none.ask')}</p>
    </div>
  )
}

export function Welcome({ w, run, offer, from, reopens, practice, busy, onBegin, onLocale }: {
  w: Words; run: RunDetail; offer: Offer
  /** the cheapest ticket today */
  from: number | null
  reopens: Reopens | null; practice: boolean; busy: boolean
  onBegin: () => void; onLocale: (l: Words['locale']) => void
}) {
  const style = {
    '--kiosk-tint': rgb(run.tint), '--kiosk-glow': rgb(run.tint, 0.2),
    '--kiosk-art-tall': picture(run.art.tall || run.art.hero), '--kiosk-art-hero': picture(run.art.hero || run.art.tall),
  } as CSSProperties
  const tagline = w.tl(run.tagline)
  return (
    <div className="kiosk-welcome" style={style} onClick={offer.nothing ? undefined : onBegin}>
      <div className="kiosk-art" aria-hidden="true" />
      <div className="kiosk-shade" aria-hidden="true" />
      {practice ? <PracticeStrip w={w} /> : null}
      <div className="kiosk-welcome-top"><span className="wordmark" role="img" aria-label="imagine" /></div>
      <div className="kiosk-welcome-words">
        {offer.nothing ? null : <p className="kiosk-eyebrow">{w.t('welcome.eyebrow')}</p>}
        <h1>{run.name}</h1>
        {tagline ? <p className="kiosk-tagline">{tagline}</p> : null}
        {run.is_example ? <p className="kiosk-sub">{w.t('welcome.example')}</p> : null}
        {offer.nothing ? <div className="kiosk-welcome-nothing"><NothingToday w={w} why={offer.nothing} reopens={reopens} today={run.today} /></div> : (
          <>
            {from !== null ? <p className="kiosk-from">{w.t('welcome.from', { price: w.money(from) })}</p> : null}
            <KButton variant="primary" className="kiosk-begin" busy={busy} after="arrow-right" onClick={e => { e.stopPropagation(); onBegin() }}>{w.t('welcome.begin')}</KButton>
          </>
        )}
        <Lang big locale={w.locale} onChange={onLocale} w={w} />
      </div>
    </div>
  )
}

// ---- when: today only ----

const canBuy = (s: SlotView) => (s.state === 'available' || s.state === 'low') && s.left > 0

export function When({ w, run, offer, choice, need, notice, problem, reopens, onChoose }: {
  w: Words; run: RunDetail; offer: Offer; choice: Choice | null
  /** people in the party so far */
  need: number
  /** why the guest is back here, when they are */
  notice: Word | null; problem: Word | null; reopens: Reopens | null
  onChoose: (c: Choice) => void
}) {
  const head = (
    <div className="kiosk-head">
      <h1 className="kiosk-h1">{w.t('when.title')}</h1>
      <p className="kiosk-sub">{w.t('when.today', { date: w.date(run.today) })}</p>
    </div>
  )
  const said = (
    <>
      {notice ? <Notice tone="warn">{w.t(notice)}</Notice> : null}
      {problem ? <Notice tone="bad">{w.t(problem)}</Notice> : null}
    </>
  )
  // why they are back here ends with "choose another time", and where nothing is sold at all there is none
  if (offer.nothing) return <>{head}{offer.nothing === 'paused' || offer.nothing === 'ended' ? null : said}<NothingToday w={w} why={offer.nothing} reopens={reopens} today={run.today} /></>

  const next = offer.next
  const others = offer.times.filter(s => s !== next)
  const chosenTime = choice?.access === 'timed' ? choice.time : null
  const wait = offer.nextIn < 60 ? w.n('when.in', Math.max(1, offer.nextIn)) : w.t('when.inHours', { h: Math.floor(offer.nextIn / 60), m: offer.nextIn % 60 })
  // the tickets' own names when there are only a few of the kind ("flex ticket · vip"), so nobody has to guess what is behind the button; otherwise the plain words
  const nameOf = (access: 'day' | 'open', plain: Word): string => {
    const names = run.tickets.filter(t => t.access === access).map(t => w.tl(t.name))
    return names.length && names.length <= 3 ? names.join(' · ') : w.t(plain)
  }
  // one red button on the screen: the next entry time, or the first other way in when there is no entry time to offer
  const firstWay = next ? null : offer.day ? 'day' : offer.open ? 'open' : null

  return (
    <>
      {head}
      {said}
      {next ? (
        <button type="button" className="kiosk-next" data-time={next.time} onClick={() => onChoose({ access: 'timed', time: next.time })}>
          <span className="kiosk-next-words">
            <span className="kiosk-next-big">{offer.nextIsNow ? w.t('when.now') : w.t('when.next', { time: w.time(next.time) })}</span>
            <span className="kiosk-next-sub">{offer.nextIsNow ? w.t('when.nowSub', { time: w.time(next.time) }) : wait} · {w.n('left', next.left)}</span>
          </span>
          <Icon name="arrow-right" size={44} />
        </button>
      ) : null}
      {others.length ? (
        <>
          <p className="kiosk-label">{w.t('when.other')}{need > 1 && offer.times.some(s => canBuy(s) && s.left < need) ? <> · {w.n('when.need', need)}</> : null}</p>
          <Paged items={others} itemKey={s => s.time} minCol={7.2} maxCols={8} maxRows={5} startAt={Math.max(0, others.findIndex(s => s.time === chosenTime))} w={w} labels={{ previous: w.t('when.earlier'), next: w.t('when.later') }}>
            {s => (
              <button type="button" className="kiosk-time" data-time={s.time} aria-pressed={s.time === chosenTime} disabled={!canBuy(s)} onClick={() => onChoose({ access: 'timed', time: s.time })}>
                <b>{w.time(s.time)}</b>
                <span>{s.state === 'closed' ? w.t('shut') : !canBuy(s) ? w.t('soldout') : w.n('few', s.left)}</span>
              </button>
            )}
          </Paged>
        </>
      ) : null}
      {offer.day || offer.open ? (
        <div className="kiosk-ways">
          {offer.day ? (
            <button type="button" className={`kiosk-way ${firstWay === 'day' ? 'kiosk-way-first' : ''}`} aria-pressed={choice?.access === 'day'} onClick={() => onChoose({ access: 'day' })}>
              <Icon name="calendar" size={32} />
              <span className="kiosk-way-words">
                <span className="kiosk-way-title">{nameOf('day', 'when.day')}</span>
                <span className="kiosk-way-sub">{w.t('when.daySub', { time: w.time(offer.day.lastEntry) })}</span>
              </span>
              {offer.day.from !== null ? <span className="kiosk-way-price">{w.t('when.from', { price: w.money(offer.day.from) })}</span> : null}
            </button>
          ) : null}
          {offer.open ? (
            <button type="button" className={`kiosk-way ${firstWay === 'open' ? 'kiosk-way-first' : ''}`} aria-pressed={choice?.access === 'open'} onClick={() => onChoose({ access: 'open' })}>
              <Icon name="ticket" size={32} />
              <span className="kiosk-way-words">
                <span className="kiosk-way-title">{nameOf('open', 'when.open')}</span>
                <span className="kiosk-way-sub">{w.t('when.openSub')}</span>
              </span>
              {offer.open.from !== null ? <span className="kiosk-way-price">{w.t('when.from', { price: w.money(offer.open.from) })}</span> : null}
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  )
}

/** "today at 2:30 pm" · "today, at any time" · "today or any day we are open" */
export const visitWords = (w: Words, choice: Choice): string =>
  choice.access === 'timed' ? w.t('who.timed', { time: w.time(choice.time) }) : choice.access === 'day' ? w.t('who.day') : w.t('who.open')

// ---- who ----

/** above this many places left, the number is not worth saying */
const SAY_LEFT_UP_TO = 200

export function Who({ w, run, day, choice, basket, left, problem, onQty }: {
  w: Words; run: RunDetail; day: DayView; choice: Choice; basket: Basket
  /** places left for what was picked */
  left: number
  problem: Word | null
  onQty: (id: string, qty: number) => void
}) {
  const types = run.tickets.filter(t => t.access === choice.access)
  const { count, places } = partyOf(run.tickets, choice.access, basket.tickets)
  const most = (t: TicketTypeView): number => {
    const qty = basket.tickets[t.id] ?? 0
    return qty + Math.max(0, Math.floor((Math.min(left, MOST_PEOPLE) - places) / t.admits))
  }
  return (
    <>
      <div className="kiosk-head">
        <h1 className="kiosk-h1">{w.t('who.title')}</h1>
        {/* how many places are left matters when it is few: "4000 places left" tells a guest nothing */}
        <p className="kiosk-sub kiosk-visit"><Icon name={choice.access === 'timed' ? 'clock' : 'calendar'} size={24} />{visitWords(w, choice)}{left <= SAY_LEFT_UP_TO ? <> · {w.n('left', left)}</> : null}</p>
      </div>
      <Paged items={types} itemKey={t => t.id} minCol={25} maxCols={2} w={w}>
        {t => {
          const qty = basket.tickets[t.id] ?? 0
          const name = w.tl(t.name)
          const about = w.tl(t.description)
          return (
            <div className={`kiosk-row ${qty ? 'has' : ''}`}>
              <span className="kiosk-row-words">
                <span className="kiosk-row-name">{name}</span>
                {about ? <span className="kiosk-row-about">{about}</span> : null}
                {t.includes.length ? <span className="kiosk-row-with"><Icon name={t.includes.some(isPhoto) ? 'camera' : 'gift'} size={20} />{w.t('who.with', { what: t.includes.map(a => w.tl(a.name)).join(', ') })}</span> : null}
                {t.admits > 1 ? <span className="kiosk-chip"><Icon name="users" size={18} />{w.t('who.admits', { n: t.admits })}</span> : null}
              </span>
              <span className="kiosk-row-price">{w.money(day.prices[t.id] ?? t.price)}</span>
              <Counter value={qty} max={most(t)} onChange={n => onQty(t.id, n)} name={name} w={w} />
            </div>
          )
        }}
      </Paged>
      {problem ? <Notice tone="bad">{w.t(problem)}</Notice> : null}
      {places > left ? <Notice tone="warn">{w.n('who.over', left)}</Notice>
        : count > 0 && places >= left ? <Notice>{w.t(choice.access === 'timed' ? 'who.full' : 'who.fullDay')}</Notice>
          : types.some(t => places + t.admits > MOST_PEOPLE) ? <Notice>{w.t('who.most', { n: MOST_PEOPLE })}</Notice> : null}
    </>
  )
}

// ---- extras: photo packages first ----

const isPhoto = (a: Pick<AddonView, 'photo' | 'kind'>) => a.photo !== null || a.kind.startsWith('photo')

export function Extras({ w, run, basket, problem, onQty }: { w: Words; run: RunDetail; basket: Basket; problem: Word | null; onQty: (id: string, qty: number) => void }) {
  const list = [...run.addons.filter(isPhoto), ...run.addons.filter(a => !isPhoto(a))]
  return (
    <>
      <div className="kiosk-head">
        <h1 className="kiosk-h1">{w.t('extras.title')}</h1>
        <p className="kiosk-sub">{w.t('extras.sub')}</p>
      </div>
      <Paged items={list} itemKey={a => a.id} minCol={25} maxCols={2} w={w}>
        {a => {
          const qty = basket.extras[a.id] ?? 0
          const name = w.tl(a.name)
          return (
            <div className={`kiosk-row ${qty ? 'has' : ''}`}>
              <span className="kiosk-row-icon"><Icon name={isPhoto(a) ? 'camera' : 'gift'} size={26} /></span>
              <span className="kiosk-row-words">
                <span className="kiosk-row-name">{name}</span>
                <span className="kiosk-row-about">{w.tl(a.description)}</span>
              </span>
              <span className="kiosk-row-price">{w.money(a.price)}</span>
              <Counter value={qty} max={MOST_EXTRAS} onChange={n => onQty(a.id, n)} name={name} w={w} />
            </div>
          )
        }}
      </Paged>
      {problem ? <Notice tone="bad">{w.t(problem)}</Notice> : null}
    </>
  )
}

// ---- your tickets: an email address, or skip ----

export const looksLikeEmail = (s: string): boolean => s.length >= 3 && s.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)

export function EmailStep({ w, email, busy, problem, badEmail, onEmail, onGo, onSkip }: {
  w: Words; email: string
  /** which of the two buttons is working */
  busy: 'email' | 'skip' | null
  problem: Word | null
  /** the server did not accept the address */
  badEmail: boolean
  onEmail: (v: string) => void; onGo: () => void; onSkip: () => void
}) {
  const [tried, setTried] = useState(false)
  const bad = badEmail || (tried && !looksLikeEmail(email.trim()))
  const submit = (e: FormEvent) => {
    e.preventDefault()
    setTried(true)
    if (looksLikeEmail(email.trim())) onGo()
  }
  return (
    <>
      <div className="kiosk-head"><h1 className="kiosk-h1">{w.t('email.title')}</h1></div>
      {problem ? <Notice tone="bad">{w.t(problem)}</Notice> : null}
      <div className="kiosk-choices">
        <form className="kiosk-skip" onSubmit={submit} noValidate autoComplete="off">
          <label className="kiosk-field">
            <span>{w.t('email.label')}</span>
            <input className="kiosk-input" type="email" inputMode="email" name="kiosk-guest-address" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} enterKeyHint="go"
              data-1p-ignore="true" data-lpignore="true" aria-invalid={bad || undefined} placeholder="name@example.com" maxLength={200} value={email} onChange={e => { onEmail(e.target.value); setTried(false) }} />
          </label>
          <p className={`kiosk-hint ${bad ? 'bad' : ''}`} role={bad ? 'alert' : undefined}>{bad ? w.t('email.bad') : w.t('email.hint')}</p>
          <KButton type="submit" variant="primary" big className="kiosk-wide" busy={busy === 'email'} disabled={busy !== null} after="arrow-right">{w.t('email.go')}</KButton>
        </form>
        <div className="kiosk-or" aria-hidden="true">{w.t('email.or')}</div>
        <div className="kiosk-skip">
          <KButton big className="kiosk-wide" busy={busy === 'skip'} disabled={busy !== null} onClick={onSkip}>{w.t('email.skip')}</KButton>
          <p className="kiosk-hint">{w.t('email.skipHint')}</p>
        </div>
      </div>
    </>
  )
}

// ---- pay ----

export function Pay({ w, order, choice, skew, practice, declined, busy, problem, onPay, onRanOut }: {
  w: Words; order: OrderView; choice: Choice
  /** how far this screen's clock is behind the server's, in ms */
  skew: number
  practice: boolean; declined: boolean
  busy: 'approve' | 'decline' | null
  problem: Word | null
  onPay: (outcome: 'approve' | 'decline') => void
  /** the hold on the places ran out */
  onRanOut: () => void
}) {
  const now = useNow(250) + skew
  const seconds = order.hold_expires_at ? Math.max(0, Math.ceil((Date.parse(order.hold_expires_at) - now) / 1000)) : null
  const told = useRef(false)
  useEffect(() => { if (seconds === 0 && !busy && !told.current) { told.current = true; onRanOut() } })

  const p = order.pricing
  const [holdBefore, holdAfter] = w.t('pay.hold', { time: '\u0000' }).split('\u0000')
  return (
    <div className="kiosk-pay">
      <div className="kiosk-head">
        <h1 className="kiosk-h1">{w.t('pay.title')}</h1>
        <p className="kiosk-sub kiosk-visit"><Icon name={choice.access === 'timed' ? 'clock' : 'calendar'} size={24} />{visitWords(w, choice)}</p>
      </div>
      <div className="kiosk-stack">
        {problem ? <Notice tone="bad">{w.t(problem)}</Notice> : null}
        <div className="kiosk-sum">
          {p.lines.map(l => (
            <div className="kiosk-line" key={`${l.kind}-${l.id}`}><span>{l.qty} × {w.tl(l.name)}</span><span>{w.money(l.total)}</span></div>
          ))}
          {p.discount > 0 ? <div className="kiosk-line minor"><span>{p.promo ? w.tl(p.promo.label) : ''}</span><span>−{w.money(p.discount)}</span></div> : null}
          {p.fees > 0 ? <div className="kiosk-line minor"><span>{w.t('pay.fee')}</span><span>{w.money(p.fees)}</span></div> : null}
          {p.tax_mode === 'added' && p.tax > 0 ? <div className="kiosk-line minor"><span>{w.tl(p.tax_label)}</span><span>{w.money(p.tax)}</span></div> : null}
          <div className="kiosk-line sum"><span>{w.t('total')}</span><span>{w.money(p.total)}</span></div>
          {p.tax_mode === 'included' && p.tax > 0 ? <p className="kiosk-sum-note">{w.t('pay.includes', { amount: w.money(p.tax), label: w.tl(p.tax_label).toLocaleLowerCase(w.locale) })}</p> : null}
        </div>
        {seconds !== null ? <p className={`kiosk-hold ${seconds <= 60 ? 'soon' : ''}`} role="timer"><Icon name="clock" size={24} /><span>{holdBefore}<b>{countdown(seconds)}</b>{holdAfter}</span></p> : null}
      </div>
      <div className="kiosk-card-step">
        <div className="kiosk-reader" aria-hidden="true"><i className="kiosk-reader-box" /><i className="kiosk-reader-waves" /><i className="kiosk-reader-card" /></div>
        <p className="kiosk-card-say">{w.t('pay.card')}</p>
        {declined ? <Notice tone="warn">{w.t('pay.declined')}</Notice> : null}
        {practice ? (
          <div className="kiosk-practice-box">
            <p>{w.t('pay.practiceNote')}</p>
            <KButton variant="primary" big busy={busy === 'approve'} disabled={busy !== null} onClick={() => onPay('approve')}>{w.t('pay.approve')}</KButton>
            <KButton className="kiosk-small" busy={busy === 'decline'} disabled={busy !== null} onClick={() => onPay('decline')}>{w.t('pay.decline')}</KButton>
          </div>
        ) : null}
      </div>
    </div>
  )
}

// ---- done: the codes, large ----

export function Done({ w, run, order, emailed }: {
  w: Words; run: RunDetail; order: OrderView
  /** the address the tickets went to; null when the guest skipped, or when no email goes out */
  emailed: string | null
}) {
  const tickets = order.tickets
  const n = tickets.length
  // what else is paid for, bought on its own or part of a ticket: photos are taken at the booth, anything else is handed over
  const extras = order.pricing.lines.flatMap(l => l.kind === 'addon' ? run.addons.filter(a => a.id === l.id) : l.kind === 'ticket' ? run.tickets.find(t => t.id === l.id)?.includes ?? [] : [])
  const photos = order.packages.length > 0, others = extras.some(a => !isPhoto(a))
  const when = (t: OrderView['tickets'][number]): string =>
    t.access === 'timed' && t.visit_time ? w.t('who.timed', { time: w.time(t.visit_time) }) : t.access === 'day' ? w.t('who.day') : w.t('who.open')
  return (
    <>
      <div className="kiosk-done-top">
        <div className="kiosk-head">
          <h1 className="kiosk-h1">{w.t('done.title')}</h1>
          <p className="kiosk-sub">{w.n('done.show', n)} · {w.t('done.order', { number: '' })}<span className="mono">{order.number}</span></p>
        </div>
        <div className={`kiosk-tell ${emailed ? '' : 'loud'}`}>
          <Icon name={emailed ? 'mail' : 'camera'} size={34} />
          <span className="kiosk-tell-words">
            <b>{emailed ? w.n('done.emailed', n, { email: emailed }) : w.n('done.photo', n)}</b>
            {emailed ? null : <span>{w.n('done.photoWhy', n)}</span>}
          </span>
        </div>
      </div>
      <Paged items={tickets.map((t, i) => ({ t, i }))} itemKey={x => x.t.code} square minCol={11.5} maxCol={17} maxCols={6} w={w} labels={{ previous: w.t('previous'), next: w.t('more') }}>
        {({ t, i }) => (
          <div className="kiosk-qr">
            <Qr value={`${location.origin}/t/${t.code}`} size={400} label={`${w.t('done.qr')} ${i + 1}`} />
            <span className="kiosk-qr-name">{w.tl(t.label)}</span>
            <span className="kiosk-qr-about">{w.t('done.ticket', { n: i + 1, of: n })} · {when(t)}{t.admits > 1 ? ` · ${w.t('who.admits', { n: t.admits })}` : ''}</span>
            <code className="mono kiosk-qr-code">{t.code}</code>
          </div>
        )}
      </Paged>
      {photos || others ? <div className="kiosk-done-more"><Notice>{w.t(others ? 'done.extras' : 'done.photos')}</Notice></div> : null}
      {/* the codes above must not depend on this question */}
      <Safely instead={null}><Heard w={w} order={order} /></Safely>
    </>
  )
}

/** a calm screen with the practice strip, for the moment before the kiosk knows what it sells */
export function OneMoment({ practice, w }: { practice: boolean; w: Words }) {
  return (
    <div className="kiosk-frame">
      {practice ? <PracticeStrip w={w} /> : null}
      <div className="kiosk-shut"><div className="kiosk-shut-in"><span className="wordmark" role="img" aria-label="imagine" /><span className="spinner" role="status" aria-label={w.t('welcome.loading')} /></div></div>
    </div>
  )
}
