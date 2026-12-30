import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Access, DayView, OrderView, Quote, RunDetail } from '../../shared/api'
import { api, ApiFailure, qs } from '../lib/api'
import { useAction, useLoad } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { Link, navigate, useQuery } from '../lib/router'
import { Badge, Button, Failed, Field, Icon, Note, Spinner, Stepper, TextInput } from '../ui/kit'
import { visit } from './arrival'
import { DayWait, dayOver, MonthCalendar, SlotPicker, stillFree } from './Calendar'
import { askAgainIn, loadCart, rememberOrder, saveCart, startAgain, waitingOrder, type Cart } from './cart'
import { CityLine, NotHere, saleStopped, useCity } from './Cities'
import { NewsTick } from './NewsTick'
import { useWhen } from './Order'
import { ACCESS_ICON, ComesWith, Example, Fact, fieldProblem, focusFirstProblem, isEmail, Loading, Message, moveInGroup, Num, Picture, PriceSummary, tint, Title, useConfig, useErrorText, useNewScreen, useNoMail, useProblem, useTitle } from './parts'

// Buying tickets, one decision at a time: when · who · your details. Paying happens on the order's own page.

type Step = 'when' | 'who' | 'you'
const STEPS: Step[] = ['when', 'who', 'you']
/** the most people one online order can be for; the server says the same. A family ticket counts as many as it lets in. */
const MOST = 20
/** "go to payment" takes the place of "continue": for this long after the details open, the second tap of a double tap does nothing */
const SETTLE_MS = 600
export const tooSoon = (openedAt: number, now = performance.now()): boolean => now - openedAt < SETTLE_MS

/** what the guest has chosen so far, kept for this tab so going back or reloading loses nothing */
function useCart(slug: string): [Cart, (patch: Partial<Cart> | ((cart: Cart) => Partial<Cart>)) => void] {
  const [cart, setCart] = useState<Cart>(() => loadCart(slug))
  useEffect(() => saveCart(slug, cart), [slug, cart])
  // changes are worked out from the newest cart, so two quick taps never undo each other
  return [cart, patch => setCart(now => ({ ...now, ...(typeof patch === 'function' ? patch(now) : patch) }))]
}

export default function Book({ slug }: { slug: string }) {
  const { t, suggest } = useI18n()
  const errorText = useErrorText()
  const load = useCity(slug, 'book'), run = load.run
  // asked before anything else is shown: an order that waits to be paid holds places, which would look sold out to the very guest who has them
  const waiting = useLoad(() => waitingOrder(slug), [slug])
  useTitle(run ? t('book.title', { name: load.several ? `${run.short} · ${run.venue.city}` : run.short }) : load.error ? undefined : null)
  useEffect(() => { if (run) suggest(run.locale) }, [run, suggest])
  if (waiting.data) return <Unpaid order={waiting.data} onOpened={() => waiting.set(null)} />
  if (load.error && (!run || load.error.status === 404)) {
    if (load.error.status === 404) return <Message icon="search" title={t('missing.exhibition')}><Link to="/" className="btn">{t('missing.home')}</Link></Message>
    return <Failed error={new Error(errorText(load.error))} retry={load.reload} label={t('common.tryAgain')} />
  }
  if (!run || waiting.loading) return <Loading />
  if (!run.can_buy) return <NotHere run={run} several={load.several} />
  return <Flow run={run} several={load.several} onStopped={load.reload} />
}

/** the guest came back from the pay page: the order they made is still there to be paid, or to be opened up again */
function Unpaid({ order, onOpened }: { order: OrderView; onOpened: () => void }) {
  const { t, n, money } = useI18n()
  const errorText = useErrorText()
  const when = useWhen(order)
  const tickets = order.pricing.lines.reduce((sum, l) => sum + (l.kind === 'ticket' ? l.qty : 0), 0)
  const change = useAction(async () => { navigate(await startAgain(order), { replace: true }); onOpened() })
  return (
    <Message icon="clock" title={t('unpaid.title')}>
      <div className="stack" style={{ gap: 4 }}>
        <p className="strong">{when}</p>
        <p className="muted">{order.run.short} · {order.run.venue.city} · {n('book.tickets', tickets)} · <span className="num">{money(order.pricing.total, order.currency, order.run.venue.country)}</span></p>
      </div>
      <Link to={`/o/${order.token}`} className="btn primary big">{t('unpaid.pay')}</Link>
      <Button busy={change.busy} onClick={() => void change.run()}>{t('unpaid.change')}</Button>
      <p className="faint small">{t('unpaid.changeText')}</p>
      {change.error ? <Note tone="bad">{errorText(change.error)}</Note> : null}
    </Message>
  )
}

/** nothing is left of the kind of ticket that was chosen. Another kind is named only when it still has a day, or the guest would be sent round in a circle */
function NoneLeft({ run, access, from }: { run: RunDetail; access: Access; from: string }) {
  const { t } = useI18n()
  const others = run.access.filter(a => a !== access)
  const { data: other } = useLoad(() => stillFree(run.slug, others, from, run.ends_on), [run.slug, access])
  if (!others.length || other === null) return <Note tone="warn">{t('cal.none')}</Note>
  const instead = !other ? '' : access === 'open' ? ` ${t('book.tryDate')}` : ` ${t('book.tryKind', { kind: t(`way.${other}.title`) })}`
  return <Note tone="warn">{t(access === 'open' ? 'book.openGone' : 'book.kindGone') + instead}</Note>
}

/** several: there is another city to go to · onStopped: the server no longer sells here, so the page has to look what counts now */
export function Flow({ run, several, onStopped }: { run: RunDetail; several?: boolean; onStopped?: () => void }) {
  const { t, tx, n, tl, money, date: dateText, time: timeText, locale } = useI18n()
  const config = useConfig(), noMail = useNoMail()
  const errorText = useErrorText()
  const query = useQuery()
  const [cart, patch] = useCart(run.slug)
  const m = (amount: number) => money(amount, run.currency, run.venue.country)

  // the address says what has been chosen, so the back button and a reload both do what people expect
  const asked = query.get('access') as Access
  const access: Access = run.access.includes(asked) ? asked : run.access[0]
  const date = access !== 'open' && /^\d{4}-\d{2}-\d{2}$/.test(query.get('date') ?? '') ? query.get('date') : null
  const time = access === 'timed' && /^\d{2}:\d{2}$/.test(query.get('time') ?? '') ? query.get('time') : null
  const wantStep: Step = STEPS.includes(query.get('step') as Step) ? (query.get('step') as Step) : 'when'
  const go = (next: { access?: Access; date?: string | null; time?: string | null; step?: Step }, opts: { replace?: boolean } = {}) => {
    const a = next.access ?? access
    const d = next.date === undefined ? date : next.date
    const tm = next.time === undefined ? time : next.time
    const s = next.step ?? step   // the step on the screen, which is not always the one the address asked for
    navigate(`/e/${run.slug}/book${qs({ access: a === run.access[0] ? undefined : a, date: a === 'open' ? undefined : d, time: a === 'timed' ? tm : undefined, step: s === 'when' ? undefined : s })}`, { replace: opts.replace, keepScroll: opts.replace })
  }

  const from = run.today > run.starts_on ? run.today : run.starts_on
  const viewDate = access === 'open' ? from : date
  const dayLoad = useLoad<DayView | null>(() => (viewDate ? api.get<DayView>(`/api/runs/${encodeURIComponent(run.slug)}/day${qs({ date: viewDate })}`) : Promise.resolve(null)), [run.slug, viewDate])
  const day = dayLoad.data && dayLoad.data.date === viewDate ? dayLoad.data : null

  const pool = access === 'timed' ? (time ? day?.slots.find(s => s.time === time) ?? null : null) : access === 'day' ? day?.day ?? null : day?.open ?? null
  const bookable = !!pool && (pool.state === 'available' || pool.state === 'low')
  const left = bookable ? pool.left : 0
  /** the calendar whose months have no day left to choose */
  const [emptied, setEmptied] = useState<Access | null>(null)
  const none = access === 'open' ? !!day && !bookable && pool?.state !== 'past' : emptied === access

  const types = run.tickets.filter(ty => ty.access === access)
  const chosen = types.map(ty => ({ id: ty.id, qty: cart.qty[ty.id] ?? 0, admits: ty.admits })).filter(x => x.qty > 0)
  const tickets = chosen.reduce((sum, x) => sum + x.qty, 0)
  const places = chosen.reduce((sum, x) => sum + x.qty * x.admits, 0)
  const extras = run.addons.map(a => ({ id: a.id, qty: cart.addons[a.id] ?? 0 })).filter(x => x.qty > 0)

  // every total comes from the server; the store never adds prices up itself
  const wantedKey = JSON.stringify({ run: run.slug, access, ...(date ? { date } : {}), ...(time ? { time } : {}), tickets: chosen.map(({ id, qty }) => ({ id, qty })), addons: extras, ...(cart.promo ? { promo: cart.promo } : {}) })
  const [quoted, setQuoted] = useState<{ key: string; quote: Quote } | null>(null)
  const [missed, setMissed] = useState<{ key: string; error: ApiFailure; tries: number } | null>(null)
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    if (!bookable || !tickets) return
    let live = true
    const id = setTimeout(() => {
      api.post<Quote>('/api/quote', JSON.parse(wantedKey)).then(
        quote => { if (live) { setQuoted({ key: wantedKey, quote }); setMissed(null) } },
        (error: ApiFailure) => {
          if (!live) return
          setMissed(was => ({ key: wantedKey, error, tries: was?.key === wantedKey ? was.tries + 1 : 1 }))
          if (saleStopped(error)) onStopped?.()
        },
      )
    }, 180)
    return () => { live = false; clearTimeout(id) }
  }, [wantedKey, bookable, tickets, turn])
  const askAgain = () => setTurn(n => n + 1)
  // a price that did not arrive is asked for again: after a few seconds, when the connection is back, or when the guest presses the button
  useEffect(() => {
    const wait = missed?.key === wantedKey ? askAgainIn(missed.error, missed.tries) : null
    if (wait === null) return
    const id = setTimeout(askAgain, wait)
    window.addEventListener('online', askAgain)
    return () => { clearTimeout(id); window.removeEventListener('online', askAgain) }
  }, [missed, wantedKey])
  const fresh = !!quoted && quoted.key === wantedKey
  /** why there is no price for what is chosen now. The total of what was chosen before is not shown in its place. */
  const noPrice = !fresh && missed?.key === wantedKey ? missed.error : null
  const pricing = tickets && quoted && !noPrice ? quoted.quote.pricing : null
  const promoOn = fresh && !!quoted.quote.pricing.promo
  const promoProblem = fresh && cart.promo ? quoted.quote.promo_problem : null

  // only when a day has been asked for: a link to a later step with no date in it starts at the calendar
  const waiting = wantStep !== 'when' && !!viewDate && !day && !dayLoad.error
  const step: Step = wantStep === 'when' || !bookable ? 'when' : wantStep === 'you' && !tickets ? 'who' : wantStep
  const tooMany = places > left
  const overMost = places > MOST
  useNewScreen(step)
  const opened = useRef(0)
  useEffect(() => { opened.current = performance.now(); window.scrollTo(0, 0) }, [step])

  const [promoDraft, setPromoDraft] = useState(cart.promo)
  /** 'pressed': opened just now, in place of the button. Then the field takes the focus on, but not when the guest comes back to it from another step */
  const [promoOpen, setPromoOpen] = useState<boolean | 'pressed'>(!!cart.promo)
  useEffect(() => { setPromoOpen(open => !!open) }, [step])
  const [fields, setFields] = useState<Record<string, string | undefined>>({})
  const [gone, setGone] = useState('')
  /** what is typed again is no mistake any more, until the button is pressed once more */
  const typed = (k: 'name' | 'email' | 'phone') => (e: { target: { value: string } }) => { patch({ [k]: e.target.value }); setFields(f => (f[k] ? { ...f, [k]: undefined } : f)); if (submit.error?.fields) submit.clear() }

  const submit = useAction(async () => {
    const problems: Record<string, string | undefined> = {}
    if (!cart.name.trim()) problems.name = t('form.nameNeeded')
    if (!isEmail(cart.email)) problems.email = t('form.emailNeeded')
    setFields(problems)
    if (problems.name || problems.email) { focusFirstProblem(); return }
    try {
      const order = await api.post<OrderView>('/api/orders', {
        ...(JSON.parse(wantedKey) as object), promo: promoOn ? cart.promo : undefined, expect_total: fresh ? quoted.quote.pricing.total : undefined,
        buyer: { name: cart.name.trim(), email: cart.email.trim(), ...(cart.phone.trim() ? { phone: cart.phone.trim() } : {}) }, locale, ...visit(),
        ...(cart.news && config.news ? { news: config.news[locale].id } : {}),   // which words the box said when it was ticked
      })
      rememberOrder(run.slug, order.token)   // the basket stays as it is until the order is paid, for a guest who comes back
      navigate(`/o/${order.token}`)
    } catch (e) {
      if (saleStopped(e)) onStopped?.()
      if (e instanceof ApiFailure && ['sold_out', 'past', 'closed', 'no_such_time', 'held_limit', 'date_needed', 'time_needed'].includes(e.code)) {
        // the places went while the guest was typing, or too many of that time wait to be paid for: say so and let them pick again, keeping everything else
        setGone(e.code === 'past' && access === 'open' ? t('show.ended') : errorText(e)); dayLoad.reload(); go({ step: 'when', time: null }, { replace: true }); window.scrollTo(0, 0)
        return
      }
      // a promo code has just ended, or a price was changed: the guest sees the new total before anything is ordered
      if (e instanceof ApiFailure && e.code === 'price_changed') { setQuoted(q => q && { ...q, key: '' }); askAgain() }
      if (e instanceof ApiFailure && e.fields) setFields({ name: fieldProblem(e.fields, 'name', t), email: fieldProblem(e.fields, 'email', t), phone: fieldProblem(e.fields, 'phone', t) })
      throw e
    }
  })
  useProblem(submit.error)

  const whenLong = access === 'open' ? t('way.open.title') : date ? `${dateText(date, 'long')}${access === 'timed' && time ? ` · ${timeText(time)}` : access === 'day' ? ` · ${t('access.day')}` : ''}` : ''
  const whenShort = access === 'open' ? t('way.open.title') : date ? `${dateText(date, 'short')}${access === 'timed' && time ? ` · ${timeText(time)}` : ''}` : ''
  const lowest = (a: Access): number | null => {
    const prices = run.tickets.filter(ty => ty.access === a && ty.admits === 1).map(ty => ty.price)
    return prices.length ? Math.min(...prices) : null
  }
  /** "flex ticket · vip": what is behind a way in, when there are only a few of the kind. Entry times have the usual ages, which nobody needs spelled out. */
  const kinds = (a: Access): string => {
    const names = run.tickets.filter(ty => ty.access === a).map(ty => tl(ty.name))
    return a !== 'timed' && names.length > 1 && names.length <= 3 ? names.join(' · ') : ''
  }
  /** "weekdays from $32.90 · weekends from $36.90": the cheapest single ticket at each price level */
  const levels = (): ReactNode => {
    const singles = types.filter(ty => ty.admits === 1)
    if (!singles.length) return null
    const base = Math.min(...singles.map(ty => ty.price))
    const weekend = Math.min(...singles.map(ty => ty.weekend_price ?? ty.price))
    const peak = Math.min(...singles.map(ty => ty.peak_price ?? ty.weekend_price ?? ty.price))
    const out = [tx(weekend !== base ? 'book.weekdaysFrom' : 'common.from', { price: <Num>{m(base)}</Num> })]
    if (weekend !== base) out.push(tx('book.weekendsFrom', { price: <Num>{m(weekend)}</Num> }))
    if (peak !== weekend) out.push(tx('book.peakFrom', { price: <Num>{m(peak)}</Num> }))
    return out.map((part, i) => <Fragment key={i}>{i ? ' · ' : ''}{part}</Fragment>)
  }
  const priceNote = noPrice ? <Note tone="bad">{errorText(noPrice)}</Note> : null

  return (
    <div className="store-book" style={tint(run.tint)}>
      <div className="wrap">
        <div className="store-book-head">
          {step === 'when'
            ? <Link to={`/e/${run.slug}`} className="store-back"><Icon name="chevron-left" size={18} />{run.short}</Link>
            : <button type="button" className="store-back" onClick={() => go({ step: step === 'you' ? 'who' : 'when' })}><Icon name="chevron-left" size={18} />{t('common.back')}</button>}
          <ol className="store-steps" aria-label={t('book.steps')}>
            {STEPS.map((s, i) => (
              <li key={s} className={s === step ? 'now' : STEPS.indexOf(step) > i ? 'done' : ''} aria-current={s === step ? 'step' : undefined}>
                <span className="num">{i + 1}</span><span className="store-steps-name">{t(`book.step.${s}`)}</span>
              </li>
            ))}
          </ol>
        </div>
        <CityLine run={run} several={several} />

        <div className="store-book-cols">
          <div className="store-book-main">
            {waiting ? <Loading /> : step === 'when' ? (
              <section key="when" className="stack" style={{ gap: 22 }}>
                <div className="stack" style={{ gap: 6 }}>
                  <Title>{t('book.whenTitle')}</Title>
                  <Example run={run} />
                </div>
                {gone && !none ? <Note tone="warn">{gone}</Note> : null}
                {run.access.length > 1 ? (
                  <div className="store-ways" role="radiogroup" aria-label={t('book.ways')} onKeyDown={moveInGroup}>
                    {run.access.map(a => {
                      const low = lowest(a)
                      return (
                        <button key={a} type="button" role="radio" aria-checked={a === access} tabIndex={a === access ? 0 : -1} className="store-way" onClick={() => { setGone(''); setEmptied(null); go({ access: a, date: null, time: null }, { replace: true }) }}>
                          <Icon name={ACCESS_ICON[a]} size={24} />
                          <span className="stack grow" style={{ gap: 2 }}>
                            <span className="strong">{t(`way.${a}.title`)}</span>
                            <span className="store-way-text small">{t(`way.${a}.text`)}</span>
                            {kinds(a) ? <span className="small">{kinds(a)}</span> : null}
                          </span>
                          {low != null ? <span className="small keep-line store-way-price">{tx('common.from', { price: <Num>{m(low)}</Num> })}</span> : null}
                        </button>
                      )
                    })}
                  </div>
                ) : null}

                {access === 'open' ? (
                  <div className="card pad stack">
                    <Fact icon="star">{t('book.openText', { date: dateText(run.ends_on, 'long') })}</Fact>
                    {!day ? <DayWait error={dayLoad.error} retry={dayLoad.reload} /> : none ? <NoneLeft run={run} access={access} from={from} /> : !bookable ? <Note tone="warn">{t('show.ended')}</Note> : null}
                  </div>
                ) : none ? <NoneLeft run={run} access={access} from={from} /> : (
                  <>
                    <div className="stack" style={{ gap: 10 }}>
                      <MonthCalendar key={access} slug={run.slug} access={access} country={run.venue.country} from={from} until={run.ends_on} value={date}
                        onPick={d => { setGone(''); go({ date: d.date, time: null }, { replace: true }) }} onNone={() => setEmptied(access)} />
                      <p className="faint small">{levels()}</p>
                    </div>
                    {date ? (
                      <div className="stack" style={{ gap: 14 }} id="times">
                        <h2>{access === 'timed' ? t('book.timeTitle', { date: dateText(date, 'long') }) : dateText(date, 'long')}</h2>
                        {!day ? <DayWait error={dayLoad.error} retry={dayLoad.reload} />
                          : access === 'timed' ? <SlotPicker day={day} value={time} onPick={tm => { setGone(''); go({ time: tm }, { replace: true }) }} />
                          : bookable ? (
                            <div className="card pad stack">
                              <Fact icon="calendar">{t('book.dayText')}</Fact>
                              <Fact icon="clock">{t('book.dayHours', { hours: day.hours.map(([a, b]) => `${timeText(a)} – ${timeText(b)}`).join(', ') })}</Fact>
                              {pool && pool.state === 'low' ? <Fact icon="info">{n('book.onlyLeft', pool.left)}</Fact> : null}
                            </div>
                          ) : <Note tone="warn">{t(dayOver(day))}</Note>}
                      </div>
                    ) : null}
                  </>
                )}
              </section>
            ) : step === 'who' && day ? (
              <section key="who" className="stack" style={{ gap: 22 }}>
                <div className="stack" style={{ gap: 6 }}>
                  <Title>{t('book.whoTitle')}</Title>
                  <p className="muted">{whenLong} · <button type="button" className="link" onClick={() => go({ step: 'when' })}>{t('common.change')}</button></p>
                </div>
                {left <= 10 ? <Note tone="warn">{n('book.onlyLeft', left)}</Note> : null}
                <div className="store-rows">
                  {types.map(ty => {
                    const q = cart.qty[ty.id] ?? 0
                    const room = Math.max(0, Math.floor((Math.min(left, MOST) - places) / ty.admits))
                    return (
                      <div key={ty.id} className="store-row">
                        <div className="grow stack" style={{ gap: 2 }}>
                          <span className="row" style={{ gap: 8 }}><span className="strong">{tl(ty.name)}</span>{ty.admits > 1 ? <Badge>{t('book.admits', { n: ty.admits })}</Badge> : null}</span>
                          {ty.description ? <span className="muted small">{tl(ty.description)}</span> : null}
                          <ComesWith includes={ty.includes} />
                          <span className="num">{m(day.prices[ty.id] ?? ty.price)}</span>
                        </div>
                        <Stepper words={[t('common.fewer'), t('common.more')]} label={tl(ty.name)} value={q} max={q + room} onChange={v => patch(c => ({ qty: { ...c.qty, [ty.id]: v } }))} />
                      </div>
                    )
                  })}
                </div>
                {tooMany ? <Note tone="bad">{n('book.tooMany', left)}</Note> : null}
                {types.some(ty => places + ty.admits > MOST) ? <Note tone={overMost ? 'bad' : undefined}>{t('book.most', { n: MOST })} {run.programmes.length ? <Link to={`/e/${run.slug}/groups`} className="link">{t('show.groupAsk')}</Link> : null}</Note> : null}

                {run.addons.length ? (
                  <div className="stack" style={{ gap: 12 }}>
                    <h2>{t('book.extras')}</h2>
                    <div className="store-rows">
                      {[...run.addons].sort((a, b) => Number(b.kind === 'photo_package') - Number(a.kind === 'photo_package')).map(a => (
                        <div key={a.id} className="store-row extra">
                          <div className="store-row-top">
                            <span className="store-price-icon"><Icon name={a.kind === 'photo_package' ? 'camera' : 'plus'} size={20} /></span>
                            <div className="grow stack" style={{ gap: 2 }}>
                              <span className="strong">{tl(a.name)}</span>
                              <span className="num">{m(a.price)}</span>
                            </div>
                            <Stepper words={[t('common.fewer'), t('common.more')]} label={tl(a.name)} value={cart.addons[a.id] ?? 0} max={10} onChange={v => patch(c => ({ addons: { ...c.addons, [a.id]: v } }))} />
                          </div>
                          <p className="muted small">{tl(a.description)}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div className="stack" style={{ gap: 10 }}>
                  {promoOpen ? (
                    <>
                      <form className="row" onSubmit={e => { e.preventDefault(); patch({ promo: promoDraft.trim().toUpperCase() }) }}>
                        <TextInput className="grow keep" autoFocus={promoOpen === 'pressed'} aria-label={t('book.promo')} placeholder={t('book.promo')} value={promoDraft} onChange={e => setPromoDraft(e.target.value)} autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={40} />
                        <Button type="submit" disabled={!promoDraft.trim()}>{t('book.promoApply')}</Button>
                      </form>
                      {promoOn && pricing?.promo ? (
                        <p className="small"><Badge tone="ok"><span className="keep">{pricing.promo.code}</span></Badge> {tl(pricing.promo.label)} · <Num>−{m(pricing.discount)}</Num> · <button type="button" className="link" onClick={() => { patch({ promo: '' }); setPromoDraft('') }}>{t('common.remove')}</button></p>
                      ) : promoProblem ? <p className="small store-bad">{t(`promo.${promoProblem}`)}</p>
                        : cart.promo && !tickets ? <p className="small faint">{t('promo.no_tickets')}</p> : null}
                    </>
                  ) : <div><button type="button" className="link" onClick={() => setPromoOpen('pressed')}>{t('book.promoAsk')}</button></div>}
                </div>
                {priceNote}
              </section>
            ) : day ? (
              <form id="book-form" className="stack" style={{ gap: 18 }} noValidate onSubmit={e => { e.preventDefault(); if (!tooSoon(opened.current)) void submit.run() }}>
                <div className="stack" style={{ gap: 6 }}>
                  <Title>{t(noMail ? 'book.step.you' : 'book.youTitle')}</Title>
                  <p className="muted">{whenLong} · {n('book.tickets', tickets)}</p>
                </div>
                <Field label={t('form.name')} error={fields.name}>
                  <TextInput name="name" autoComplete="name" value={cart.name} bad={!!fields.name} onChange={typed('name')} maxLength={120} required />
                </Field>
                <Field label={t('form.email')} hint={noMail ? undefined : t('book.emailHint')} error={fields.email}>
                  <TextInput type="email" name="email" autoComplete="email" inputMode="email" autoCapitalize="none" value={cart.email} bad={!!fields.email} onChange={typed('email')} maxLength={200} required />
                </Field>
                <Field label={t('form.phoneOptional')} hint={t('book.phoneHint')} error={fields.phone}>
                  <TextInput type="tel" name="phone" autoComplete="tel" value={cart.phone} bad={!!fields.phone} onChange={typed('phone')} maxLength={40} />
                </Field>
                <NewsTick ticked={cart.news} onTick={news => patch({ news })} />

                {pricing ? <div className={`card pad store-book-sums ${fresh ? '' : 'stale'}`}><PriceSummary pricing={pricing} country={run.venue.country} /></div> : null}
                {promoProblem ? <p className="small store-bad">{t(`promo.${promoProblem}`)}</p> : null}
                {priceNote}
                <ul className="store-ticks plain small">
                  <li><Icon name="clock" size={17} />{t('book.holdNote', { minutes: config.hold_minutes })}</li>
                  <li><Icon name="refresh" size={17} />{access === 'open' ? t('book.openMoveNote') : run.reschedule_cutoff_hours == null ? t('show.moveStaff') : n('show.move', run.reschedule_cutoff_hours)}</li>
                  <li><Icon name="mail" size={17} />{noMail ?? t('book.emailNote')}</li>
                </ul>
                {submit.error ? <Note tone="bad">{errorText(submit.error)}</Note> : null}
              </form>
            ) : <DayWait error={dayLoad.error} retry={dayLoad.reload} />}
          </div>

          <aside className="store-book-side">
            <div className="card store-mini">
              <div className="store-mini-pic"><Picture src={run.art.card} /></div>
              <div className="stack store-mini-in">
                <div className="stack" style={{ gap: 2 }}>
                  <span className="strong">{run.name}</span>
                  <span className="muted small">{run.venue.name} · {run.venue.city}</span>
                </div>
                {whenLong && (access === 'open' || date) ? <Fact icon={ACCESS_ICON[access]}>{whenLong}</Fact> : null}
                {pricing ? <div className={fresh ? '' : 'stale'}><PriceSummary pricing={pricing} country={run.venue.country} /></div> : <p className="faint small">{t(noPrice ? 'book.noPrice' : 'book.summaryEmpty')}</p>}
              </div>
            </div>
          </aside>
        </div>
      </div>

      <div className="store-bar no-print">
        <div className="store-bar-in">
          <div className="stack grow" style={{ gap: 0, minWidth: 0 }}>
            <span className="faint tiny store-bar-city">{run.venue.city}</span>
            {step === 'when' ? (
              <span className={bookable ? 'strong store-clip' : 'muted'}>{bookable ? whenShort : none ? t('cal.soldOut') : access === 'timed' && date ? t('book.chooseTime') : access === 'open' ? t('way.open.title') : t('book.chooseDate')}</span>
            ) : pricing || noPrice ? (
              <>
                {pricing ? <span className={`strong num ${fresh ? '' : 'stale'}`}>{m(pricing.total)}</span> : <span className="muted">{t('book.noPrice')}</span>}
                {noPrice ? <span><button type="button" className="link small" onClick={() => { setMissed(null); askAgain() }}>{t('common.tryAgain')}</button></span>
                  : <span className="faint tiny store-clip">{n('book.tickets', tickets)} · {whenShort}</span>}
              </>
            ) : tickets ? <Spinner small label={t('common.loading')} /> : <span className="muted store-clip">{t('book.chooseTickets')}</span>}
          </div>
          {/* the keys keep these three apart: as one button, "continue" would turn into the form's own button while it is being pressed and send the form in the same press */}
          {step === 'you'
            ? <Button key="pay" type="submit" form="book-form" variant="primary" busy={submit.busy || (!fresh && !noPrice)} disabled={!fresh}>{t('book.toPay')}</Button>
            : step === 'who'
              ? <Button key="to-details" variant="primary" disabled={!tickets || tooMany || overMost} onClick={() => go({ step: 'you' })}>{t('common.continue')}</Button>
              : <Button key="to-tickets" variant="primary" disabled={!bookable} onClick={() => go({ step: 'who' })}>{t('common.continue')}</Button>}
        </div>
      </div>
    </div>
  )
}
