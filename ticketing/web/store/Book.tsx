import { useEffect, useMemo, useState } from 'react'
import type { Access, DayView, OrderView, Quote, RunDetail } from '../../shared/api'
import { api, ApiFailure, qs } from '../lib/api'
import { useAction, useLoad } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { Link, navigate, useQuery } from '../lib/router'
import { Badge, Button, Failed, Field, Icon, Loading, Note, Stepper, TextInput } from '../ui/kit'
import { DayWait, MonthCalendar, SlotPicker } from './Calendar'
import { ACCESS_ICON, ComesWith, Cur, Fact, fieldProblem, focusFirstProblem, isEmail, Message, Picture, PriceSummary, tint, useConfig, useErrorText, useTitle } from './parts'

// Buying tickets, one decision at a time: when · who · your details. Paying happens on the order's own page.

type Step = 'when' | 'who' | 'you'
const STEPS: Step[] = ['when', 'who', 'you']
/** the most tickets one online order can hold; the server says the same */
const MOST = 20

interface Cart { qty: Record<string, number>; addons: Record<string, number>; promo: string; name: string; email: string; phone: string; marketing: boolean }
const EMPTY: Cart = { qty: {}, addons: {}, promo: '', name: '', email: '', phone: '', marketing: false }

/** what the guest has chosen so far, kept for this tab so going back or reloading loses nothing */
function useCart(slug: string): [Cart, (patch: Partial<Cart> | ((cart: Cart) => Partial<Cart>)) => void, () => void] {
  const key = `is_cart_${slug}`
  const [cart, setCart] = useState<Cart>(() => { try { return { ...EMPTY, ...(JSON.parse(sessionStorage.getItem(key) || '{}') as Partial<Cart>) } } catch { return EMPTY } })
  useEffect(() => { try { sessionStorage.setItem(key, JSON.stringify(cart)) } catch { /* private mode: kept until the page is left */ } }, [key, cart])
  // changes are worked out from the newest cart, so two quick taps never undo each other
  return [cart, patch => setCart(now => ({ ...now, ...(typeof patch === 'function' ? patch(now) : patch) })), () => { setCart(EMPTY); try { sessionStorage.removeItem(key) } catch { /* nothing was kept */ } }]
}

export default function Book({ slug }: { slug: string }) {
  const { t, suggest } = useI18n()
  const errorText = useErrorText()
  const load = useLoad(() => api.get<RunDetail>(`/api/runs/${encodeURIComponent(slug)}`), [slug])
  const run = load.data
  useTitle(run ? t('book.title', { name: run.short }) : undefined)
  useEffect(() => { if (run) suggest(run.locale) }, [run, suggest])
  if (load.error && !run) {
    if (load.error.status === 404) return <Message icon="search" title={t('missing.exhibition')}><Link to="/" className="btn">{t('missing.home')}</Link></Message>
    return <Failed error={new Error(errorText(load.error))} retry={load.reload} label={t('common.tryAgain')} />
  }
  if (!run) return <Loading />
  if (!run.on_sale || run.state === 'ended' || !run.tickets.length) {
    return <Message icon="info" title={run.state === 'ended' ? t('show.ended') : t('show.paused')}><Link to={`/e/${run.slug}`} className="btn">{t('book.backTo', { name: run.short })}</Link></Message>
  }
  return <Flow run={run} />
}

function Flow({ run }: { run: RunDetail }) {
  const { t, n, tl, money, date: dateText, time: timeText, locale } = useI18n()
  const config = useConfig()
  const errorText = useErrorText()
  const query = useQuery()
  const [cart, patch, clear] = useCart(run.slug)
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
    const s = next.step ?? wantStep
    navigate(`/e/${run.slug}/book${qs({ access: a === run.access[0] ? undefined : a, date: a === 'open' ? undefined : d, time: a === 'timed' ? tm : undefined, step: s === 'when' ? undefined : s })}`, { replace: opts.replace, keepScroll: opts.replace })
  }

  const from = run.today > run.starts_on ? run.today : run.starts_on
  const viewDate = access === 'open' ? from : date
  const dayLoad = useLoad<DayView | null>(() => (viewDate ? api.get<DayView>(`/api/runs/${encodeURIComponent(run.slug)}/day${qs({ date: viewDate })}`) : Promise.resolve(null)), [run.slug, viewDate])
  const day = dayLoad.data && dayLoad.data.date === viewDate ? dayLoad.data : null

  const pool = access === 'timed' ? (time ? day?.slots.find(s => s.time === time) ?? null : null) : access === 'day' ? day?.day ?? null : day?.open ?? null
  const bookable = !!pool && (pool.state === 'available' || pool.state === 'low')
  const left = bookable ? pool.left : 0

  const types = run.tickets.filter(ty => ty.access === access)
  const chosen = types.map(ty => ({ id: ty.id, qty: cart.qty[ty.id] ?? 0, admits: ty.admits })).filter(x => x.qty > 0)
  const tickets = chosen.reduce((sum, x) => sum + x.qty, 0)
  const places = chosen.reduce((sum, x) => sum + x.qty * x.admits, 0)
  const extras = run.addons.map(a => ({ id: a.id, qty: cart.addons[a.id] ?? 0 })).filter(x => x.qty > 0)

  // every total comes from the server; the store never adds prices up itself
  const wantedKey = JSON.stringify({ run: run.slug, access, ...(date ? { date } : {}), ...(time ? { time } : {}), tickets: chosen.map(({ id, qty }) => ({ id, qty })), addons: extras, ...(cart.promo ? { promo: cart.promo } : {}) })
  const [quoted, setQuoted] = useState<{ key: string; quote: Quote } | null>(null)
  const [quoteError, setQuoteError] = useState<ApiFailure | null>(null)
  useEffect(() => {
    if (!bookable || !tickets) { setQuoteError(null); return }
    let live = true
    const id = setTimeout(() => {
      api.post<Quote>('/api/quote', JSON.parse(wantedKey)).then(
        quote => { if (live) { setQuoted({ key: wantedKey, quote }); setQuoteError(null) } },
        e => { if (live) setQuoteError(e instanceof ApiFailure ? e : null) },
      )
    }, 180)
    return () => { live = false; clearTimeout(id) }
  }, [wantedKey, bookable, tickets])
  const pricing = tickets && quoted ? quoted.quote.pricing : null
  const fresh = !!quoted && quoted.key === wantedKey
  const promoOn = fresh && !!quoted.quote.pricing.promo
  const promoProblem = fresh && cart.promo ? quoted.quote.promo_problem : null

  const waiting = wantStep !== 'when' && !day && !dayLoad.error
  const step: Step = wantStep === 'when' || !bookable ? 'when' : wantStep === 'you' && !tickets ? 'who' : wantStep
  const tooMany = places > left
  useEffect(() => { window.scrollTo(0, 0) }, [step])

  const [promoDraft, setPromoDraft] = useState(cart.promo)
  const [promoOpen, setPromoOpen] = useState(!!cart.promo)
  const [fields, setFields] = useState<Record<string, string | undefined>>({})
  const [gone, setGone] = useState('')

  const submit = useAction(async () => {
    const problems: Record<string, string | undefined> = {}
    if (!cart.name.trim()) problems.name = t('form.nameNeeded')
    if (!isEmail(cart.email)) problems.email = t('form.emailNeeded')
    setFields(problems)
    if (problems.name || problems.email) { focusFirstProblem(); return }
    try {
      const order = await api.post<OrderView>('/api/orders', {
        ...(JSON.parse(wantedKey) as object), promo: promoOn ? cart.promo : undefined,
        buyer: { name: cart.name.trim(), email: cart.email.trim(), ...(cart.phone.trim() ? { phone: cart.phone.trim() } : {}) }, locale, marketing: cart.marketing,
      })
      clear()
      navigate(`/o/${order.token}`)
    } catch (e) {
      if (e instanceof ApiFailure && ['sold_out', 'past', 'closed', 'no_such_time'].includes(e.code)) {
        // the places went while the guest was typing: say so and let them pick again, keeping everything else
        setGone(errorText(e)); dayLoad.reload(); go({ step: 'when', time: null }, { replace: true }); window.scrollTo(0, 0)
        return
      }
      if (e instanceof ApiFailure && e.fields) setFields({ name: fieldProblem(e.fields, 'name', t), email: fieldProblem(e.fields, 'email', t), phone: fieldProblem(e.fields, 'phone', t) })
      throw e
    }
  })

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
  const levels = (): string => {
    const singles = types.filter(ty => ty.admits === 1)
    if (!singles.length) return ''
    const base = Math.min(...singles.map(ty => ty.price))
    const weekend = Math.min(...singles.map(ty => ty.weekend_price ?? ty.price))
    const peak = Math.min(...singles.map(ty => ty.peak_price ?? ty.weekend_price ?? ty.price))
    const out = [weekend !== base ? t('book.weekdaysFrom', { price: m(base) }) : t('common.from', { price: m(base) })]
    if (weekend !== base) out.push(t('book.weekendsFrom', { price: m(weekend) }))
    if (peak !== weekend) out.push(t('book.peakFrom', { price: m(peak) }))
    return out.join(' · ')
  }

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

        <div className="store-book-cols">
          <div className="store-book-main">
            {waiting ? <Loading /> : step === 'when' ? (
              <section className="stack" style={{ gap: 22 }}>
                <h1>{t('book.whenTitle')}</h1>
                {gone ? <Note tone="warn">{gone}</Note> : null}
                {run.access.length > 1 ? (
                  <div className="store-ways" role="radiogroup" aria-label={t('book.ways')}>
                    {run.access.map(a => {
                      const low = lowest(a)
                      return (
                        <button key={a} type="button" role="radio" aria-checked={a === access} className="store-way" onClick={() => { setGone(''); go({ access: a, date: null, time: null }, { replace: true }) }}>
                          <Icon name={ACCESS_ICON[a]} size={24} />
                          <span className="stack grow" style={{ gap: 2 }}>
                            <span className="strong">{t(`way.${a}.title`)}</span>
                            <span className="store-way-text small">{t(`way.${a}.text`)}</span>
                            {kinds(a) ? <span className="small">{kinds(a)}</span> : null}
                          </span>
                          {low != null ? <span className="small keep-line store-way-price">{t('common.from', { price: m(low) })}</span> : null}
                        </button>
                      )
                    })}
                  </div>
                ) : null}

                {access === 'open' ? (
                  <div className="card pad stack">
                    <Fact icon="star">{t('book.openText', { date: dateText(run.ends_on, 'long') })}</Fact>
                    {!day ? <DayWait error={dayLoad.error} retry={dayLoad.reload} /> : !bookable ? <Note tone="warn">{t('book.openGone')}</Note> : null}
                  </div>
                ) : (
                  <>
                    <div className="stack" style={{ gap: 10 }}>
                      <MonthCalendar key={access} slug={run.slug} access={access} country={run.venue.country} from={from} until={run.ends_on} value={date}
                        onPick={d => { setGone(''); go({ date: d.date, time: null }, { replace: true }) }} />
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
                          ) : <Note tone="warn">{t('book.dayGone')}</Note>}
                      </div>
                    ) : null}
                  </>
                )}
              </section>
            ) : step === 'who' && day ? (
              <section className="stack" style={{ gap: 22 }}>
                <div className="stack" style={{ gap: 6 }}>
                  <h1>{t('book.whoTitle')}</h1>
                  <p className="muted">{whenLong} · <button type="button" className="link" onClick={() => go({ step: 'when' })}>{t('common.change')}</button></p>
                </div>
                {left <= 10 ? <Note tone="warn">{n('book.onlyLeft', left)}</Note> : null}
                <div className="store-rows">
                  {types.map(ty => {
                    const q = cart.qty[ty.id] ?? 0
                    const room = Math.max(0, Math.min(Math.floor((left - places) / ty.admits), MOST - tickets))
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
                {tickets >= MOST ? <Note>{t('book.most', { n: MOST })} {run.programmes.length ? <Link to={`/e/${run.slug}/groups`} className="link">{t('show.groupAsk')}</Link> : null}</Note> : null}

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
                        <TextInput className="grow keep" aria-label={t('book.promo')} placeholder={t('book.promo')} value={promoDraft} onChange={e => setPromoDraft(e.target.value)} autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={40} />
                        <Button type="submit" disabled={!promoDraft.trim()}>{t('book.promoApply')}</Button>
                      </form>
                      {promoOn && pricing?.promo ? (
                        <p className="small"><Badge tone="ok"><span className="keep">{pricing.promo.code}</span></Badge> {tl(pricing.promo.label)} · −{m(pricing.discount)} · <button type="button" className="link" onClick={() => { patch({ promo: '' }); setPromoDraft('') }}>{t('common.remove')}</button></p>
                      ) : promoProblem ? <p className="small store-bad">{t(`promo.${promoProblem}`)}</p>
                        : cart.promo && !tickets ? <p className="small faint">{t('promo.no_tickets')}</p> : null}
                    </>
                  ) : <div><button type="button" className="link" onClick={() => setPromoOpen(true)}>{t('book.promoAsk')}</button></div>}
                </div>
                {quoteError ? <Note tone="bad">{errorText(quoteError)}</Note> : null}
              </section>
            ) : day ? (
              <form id="book-form" className="stack" style={{ gap: 18 }} noValidate onSubmit={e => { e.preventDefault(); void submit.run() }}>
                <div className="stack" style={{ gap: 6 }}>
                  <h1>{t('book.youTitle')}</h1>
                  <p className="muted">{whenLong} · {n('book.tickets', tickets)}</p>
                </div>
                <Field label={t('form.name')} error={fields.name}>
                  <TextInput name="name" autoComplete="name" value={cart.name} bad={!!fields.name} onChange={e => patch({ name: e.target.value })} maxLength={120} required />
                </Field>
                <Field label={t('form.email')} hint={t('book.emailHint')} error={fields.email}>
                  <TextInput type="email" name="email" autoComplete="email" inputMode="email" autoCapitalize="none" value={cart.email} bad={!!fields.email} onChange={e => patch({ email: e.target.value })} maxLength={200} required />
                </Field>
                <Field label={t('form.phoneOptional')} hint={t('book.phoneHint')} error={fields.phone}>
                  <TextInput type="tel" name="phone" autoComplete="tel" value={cart.phone} bad={!!fields.phone} onChange={e => patch({ phone: e.target.value })} maxLength={40} />
                </Field>
                <label className="check"><input type="checkbox" checked={cart.marketing} onChange={e => patch({ marketing: e.target.checked })} />{t('book.marketing')}</label>

                {pricing ? <div className={`card pad store-book-sums ${fresh ? '' : 'stale'}`}><PriceSummary pricing={pricing} country={run.venue.country} /></div> : null}
                <ul className="store-ticks plain small">
                  <li><Icon name="clock" size={17} />{t('book.holdNote', { minutes: config.hold_minutes })}</li>
                  <li><Icon name="refresh" size={17} />{access === 'open' ? t('book.openMoveNote') : run.reschedule_cutoff_hours == null ? t('show.moveStaff') : n('show.move', run.reschedule_cutoff_hours)}</li>
                  <li><Icon name="mail" size={17} />{t('book.emailNote')}</li>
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
                {pricing ? <div className={fresh ? '' : 'stale'}><PriceSummary pricing={pricing} country={run.venue.country} /></div> : <p className="faint small">{t('book.summaryEmpty')}</p>}
              </div>
            </div>
          </aside>
        </div>
      </div>

      <div className="store-bar no-print">
        <div className="store-bar-in">
          <div className="stack grow" style={{ gap: 0, minWidth: 0 }}>
            {step === 'when' ? (
              <span className={bookable ? 'strong store-clip' : 'muted store-clip'}>{bookable ? whenShort : access === 'timed' && date ? t('book.chooseTime') : access === 'open' ? t('way.open.title') : t('book.chooseDate')}</span>
            ) : pricing ? (
              <>
                <span className={`strong num ${fresh ? '' : 'stale'}`}>{m(pricing.total)} <Cur code={pricing.currency} beside={m(pricing.total)} /></span>
                <span className="faint tiny store-clip">{n('book.tickets', tickets)} · {whenShort}</span>
              </>
            ) : <span className="muted store-clip">{t('book.chooseTickets')}</span>}
          </div>
          {step === 'you'
            ? <Button type="submit" form="book-form" variant="primary" busy={submit.busy} disabled={!fresh}>{t('book.toPay')}</Button>
            : step === 'who'
              ? <Button variant="primary" disabled={!tickets || tooMany} onClick={() => go({ step: 'you' })}>{t('common.continue')}</Button>
              : <Button variant="primary" disabled={!bookable} onClick={() => go({ step: 'who' })}>{t('common.continue')}</Button>}
        </div>
      </div>
    </div>
  )
}
