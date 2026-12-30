import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Access, Pricing, PromoProblem } from '../../../shared/api'
import type { BoxOfficeDay, SaleDone, SaleTender, StaffQuoteInput } from '../../../shared/api-staff'
import { clock, longDate } from '../../../shared/format'
import { parseMoney, plainMoney } from '../../../shared/money'
import { api, ApiFailure } from '../../lib/api'
import { useAction } from '../../lib/hooks'
import { sendOnce } from '../../lib/once'
import { atLeast } from '../../lib/session'
import { Badge, Button, Failed, Field, Loading, Note, Segmented, Stepper, TextArea, TextInput } from '../../ui/kit'
import type { StaffAreaProps } from '../types'
import { Done } from './Done'
import { Pay } from './Pay'
import { Bar, DatePick, dayWords, en, leftOut, moneyFor, plural, SlotGrid, Totals, useDay, useQuote, type Money } from './parts'
import './sell.css'

// Selling in person: what, when and who on one screen, then the money, then the tickets.
// Every price on it is the server's own; the screen never adds anything up itself.

type Mode = 'tickets' | 'extras' | 'voucher'
const KINDS: Record<Access, string> = { timed: 'timed entry', day: 'any time that day', open: 'any open day' }
const PROMO: Record<PromoProblem, string> = {
  unknown: 'that code is not one of ours.', not_yet: 'that code does not work yet.', ended: 'that code has ended.', used_up: 'that code has been used up.',
  other_exhibition: 'that code does not work at this exhibition.', no_tickets: 'codes only take money off tickets.',
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * The sums behind the total in one line, for the bar that stays at the bottom of the screen in portrait:
 * there the full list has scrolled away, and the subtotal, discount and tax still have to be in sight. Every figure is the server's.
 */
function Sums({ pricing, money, dim }: { pricing: Pricing; money: Money; dim: boolean }) {
  const tax = `${en(pricing.tax_label) || 'tax'} ${Number((pricing.tax_rate_bps / 100).toFixed(2))}%`
  return (
    <p className="staff-sell-paysums small muted" style={dim ? { opacity: .5 } : undefined}>
      <span>subtotal <span className="num">{money(pricing.subtotal)}</span></span>
      {pricing.discount > 0 ? <span>discount <span className="num">−{money(pricing.discount)}</span></span> : null}
      {pricing.fees > 0 ? <span>booking fee <span className="num">{money(pricing.fees)}</span></span> : null}
      {pricing.tax_mode === 'added' ? <span>{tax} <span className="num">{money(pricing.tax)}</span></span> : null}
      {pricing.tax_mode === 'included' && pricing.tax > 0 ? <span>includes {tax} <span className="num">{money(pricing.tax)}</span></span> : null}
    </p>
  )
}

export default function Sell(props: StaffAreaProps) {
  // every guest gets a fresh screen: nothing of the last sale, or of the last guest's details, can be left behind
  const [guest, setGuest] = useState(0)
  return <Sale key={guest} {...props} onNext={() => setGuest(g => g + 1)} />
}

function Sale({ me, run, onExit, onNext }: StaffAreaProps & { onNext: () => void }) {
  const [date, setDate] = useState<string | undefined>()
  const day = useDay(run.id, date)
  if (!day.data) {
    return (
      <div className="staff-bo">
        <Bar title="sell tickets" short={run.short} onBack={onExit} />
        {day.error ? <Failed error={day.error} retry={day.reload} /> : <Loading />}
      </div>
    )
  }
  return <Counter me={me} run={run} d={day.data} wanted={date} problem={day.error} onDate={setDate} reload={day.reload} onExit={onExit} onNext={onNext} />
}

function Counter({ me, run, d, wanted, problem, onDate, reload, onExit, onNext }: Pick<StaffAreaProps, 'me' | 'run' | 'onExit'> & {
  d: BoxOfficeDay
  /** the date asked for; d is still the day before it until the answer comes */
  wanted: string | undefined
  problem: ApiFailure | null
  onDate: (date: string) => void
  reload: () => void
  onNext: () => void
}) {
  const money = moneyFor(d.run.currency, d.run.country)
  const stale = wanted !== undefined && d.day.date !== wanted
  const [stage, setStage] = useState<'build' | 'pay' | 'done'>('build')
  const [mode, setMode] = useState<Mode>('tickets')
  const [access, setAccess] = useState<Access | null>(null)
  const [time, setTime] = useState<string | null>(null)
  const [qty, setQty] = useState<Record<string, number>>({})
  const [extras, setExtras] = useState<Record<string, number>>({})
  const [promoText, setPromoText] = useState('')
  const [promo, setPromo] = useState('')
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [amount, setAmount] = useState<number | null>(null)
  const [amountText, setAmountText] = useState('')
  const [toName, setToName] = useState('')
  const [toEmail, setToEmail] = useState('')
  const [message, setMessage] = useState('')
  const [vouchers, setVouchers] = useState<string[]>([])
  const [gone, setGone] = useState<string | null>(null)
  const [done, setDone] = useState<SaleDone | null>(null)
  const [once] = useState(sendOnce)

  const kinds = (['timed', 'day', 'open'] as Access[]).filter(a => d.tickets.some(t => t.access === a) && (a === 'timed' || (a === 'day' ? !!d.day.day : !!d.day.open)))
  const kind: Access = access && kinds.includes(access) ? access : kinds[0] ?? 'timed'
  const types = d.tickets.filter(t => t.access === kind)
  const today = d.day.date === d.run.today
  /** why the screen is not showing today, when today is no day to visit */
  const offDay = d.run.today < d.run.starts_on ? `this exhibition opens on ${longDate(d.run.starts_on, 'en')}.`
    : d.run.today > d.run.ends_on ? 'this exhibition has ended.'
    : !d.open_dates.includes(d.run.today) ? 'the doors are closed today: these are the next days they are open.' : null
  const firstFree = () => (today ? d.day.slots.find(s => s.state === 'available' || s.state === 'low')?.time ?? null : null)

  // a walk-up guest nearly always goes in now: start on the entry time that is running
  useEffect(() => { if (kind === 'timed') setTime(firstFree()) }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  // availability moves while the guest decides: look again every half minute
  useEffect(() => {
    if (stage === 'done') return
    const id = setInterval(reload, 30_000)
    return () => clearInterval(id)
  }, [stage, reload])
  // the chosen time can pass while the guest decides
  useEffect(() => {
    if (stale || stage === 'done' || kind !== 'timed' || !time) return
    const s = d.day.slots.find(x => x.time === time)
    if (!s || s.state === 'past') { setTime(null); setStage('build'); setGone('that entry time has passed. choose another: the rest of the sale is still here.') }
  }, [d, stale, stage, kind, time])

  const tickets = mode === 'tickets' ? types.filter(t => (qty[t.id] ?? 0) > 0).map(t => ({ id: t.id, qty: qty[t.id] })) : []
  const addons = mode === 'voucher' ? [] : d.addons.filter(a => (extras[a.id] ?? 0) > 0).map(a => ({ id: a.id, qty: extras[a.id] }))
  const empty = !tickets.length && !addons.length
  /** what is being sold, as the server takes it. To price a timed visit before a time is chosen, any entry time of that day will do. */
  const items = (forSale: boolean): StaffQuoteInput => ({
    run_id: run.id,
    ...(tickets.length ? { access: kind, date: kind === 'open' ? undefined : d.day.date, time: kind === 'timed' ? time ?? (forSale ? undefined : d.day.slots[0]?.time) : undefined } : {}),
    tickets, addons, promo: promo || undefined,
  })
  const q = useQuote(mode === 'voucher' || empty || stale ? null : { ...items(false), vouchers })

  const slot = kind === 'timed' ? d.day.slots.find(s => s.time === time) ?? null : null
  const pool = !tickets.length ? null : kind === 'timed' ? slot : kind === 'day' ? d.day.day : d.day.open
  const places = q.quote?.pricing.places ?? 0
  const amountBad = !!amountText.trim() && !amount
  const emailBad = !!email.trim() && !EMAIL.test(email.trim())
  const toEmailBad = !!toEmail.trim() && !EMAIL.test(toEmail.trim())
  /** why payment cannot be taken yet; '' while the price is being worked out, null when it can */
  const blocker: string | null =
    mode === 'voucher' ? (!amount ? 'choose how much the voucher is for' : emailBad || toEmailBad ? 'check the email address' : null)
    : empty ? (mode === 'tickets' ? 'choose tickets to start' : 'choose what the guest is buying')
    : stale ? ''
    : tickets.length && kind !== 'open' && !d.day.hours.length ? 'the doors are closed that day: choose another date'
    : tickets.length && kind === 'timed' && !time ? 'choose an entry time'
    : pool && (pool.state === 'past' || pool.state === 'closed') ? (kind === 'timed' ? 'that entry time cannot be booked: choose another' : kind === 'day' ? 'day tickets cannot be booked for that day: choose another date' : pool.state === 'past' ? 'this exhibition has ended' : 'open tickets are not on sale right now')
    : q.error ? q.error.message
    : !q.fresh ? ''
    : pool && pool.left < places ? `${pool.left <= 0 ? 'no places' : 'only ' + plural(pool.left, 'place')} left ${kind === 'timed' ? 'at ' + clock(time!, 'en') : kind === 'day' ? 'that day' : ''}: choose ${kind === 'timed' ? 'another time' : kind === 'day' ? 'another date' : 'fewer tickets'}${pool.left > 0 && kind !== 'open' ? ' or fewer tickets' : ''}`
    : emailBad ? 'check the email address'
    : null
  // while a new price is on its way the last one stays on show, dimmed, instead of jumping to nothing
  const lastTotal = useRef<number | null>(null)
  if (empty) lastTotal.current = null
  else if (q.quote) lastTotal.current = q.quote.pricing.total
  const total = mode === 'voucher' ? amount : lastTotal.current

  const buyer = { name: name.trim() || undefined, email: email.trim() || undefined }
  const pay = useAction(async (rest: SaleTender | null) => {
    const tenders: SaleTender[] = [...(mode === 'voucher' ? [] : vouchers.map(code => ({ type: 'voucher' as const, code }))), ...(rest ? [rest] : [])]
    const body = mode === 'voucher'
      ? { run_id: run.id, amount: amount!, buyer, recipient_name: toName.trim() || undefined, recipient_email: toEmail.trim() || undefined, message: message.trim() || undefined, tenders }
      : { ...items(true), buyer, tenders, expect_total: q.quote!.pricing.total }
    try {
      const sold = await once(key => api.post<SaleDone>(mode === 'voucher' ? '/api/staff/voucher-sales' : '/api/staff/sales', { ...body, key }))
      setDone(sold); setStage('done'); window.scrollTo(0, 0)
    } catch (e) {
      if (e instanceof ApiFailure && ['sold_out', 'past', 'closed', 'no_such_time', 'time_needed'].includes(e.code)) {
        // the places went while the guest was paying: back to choosing a time, with everything else as it was
        if (kind === 'timed') setTime(null)
        setGone(`${e.code === 'sold_out' ? 'those places have just gone' : e.message}. ${kind === 'timed' ? 'choose another time' : kind === 'day' ? 'choose another date' : e.code === 'past' ? 'choose something else' : 'choose fewer tickets'}: the rest of the sale is still here.`)
        setStage('build'); reload(); window.scrollTo(0, 0)
        return
      }
      if (e instanceof ApiFailure && e.status !== 0 && e.status !== 401) q.again()   // the price, or what a voucher covers, may have changed
      throw e
    }
  })

  const changeMode = (m: Mode) => { setMode(m); setGone(null); if (m === 'voucher') setVouchers([]) }
  const changeKind = (k: Access) => {
    if (k === kind) return
    setGone(leftOut(types.flatMap(t => (qty[t.id] ? [{ qty: qty[t.id]!, name: en(t.name) }] : []))))
    setAccess(k); setQty({}); setTime(k === 'timed' ? firstFree() : null)
  }
  const changeDate = (date: string) => { if (date === d.day.date && !stale) return; onDate(date); setTime(null); setGone(null) }
  const applyPromo = (e: FormEvent) => { e.preventDefault(); setPromo(promoText.trim()) }

  const when = !tickets.length ? null
    : kind === 'open' ? 'any open day'
    : `${dayWords(d.day.date, d.run.today)} · ${kind === 'timed' ? (time ? clock(time, 'en') : 'no time chosen yet') : 'any time that day'}`
  const recap = mode === 'voucher' ? (
    <div className="staff-bo-lines">
      <div className="staff-bo-line"><span>gift voucher</span><span className="num">{money(amount ?? 0)}</span></div>
      <hr className="staff-bo-rule" />
      <div className="staff-bo-line staff-bo-total"><span>total</span><span className="num">{money(amount ?? 0)}</span></div>
      <p className="small faint">no tax on a voucher: it is paid when the voucher is spent.</p>
    </div>
  ) : q.quote && (stage === 'pay' || !q.error) ? (
    <>
      {when ? <p className="strong">{when}{places ? <span className="muted"> · {plural(places, 'person', 'people')}</span> : null}</p> : null}
      <Totals pricing={q.quote.pricing} money={money} dim={!q.fresh} />
    </>
  ) : <p className="muted">{empty ? 'nothing chosen yet.' : q.error ? 'no price yet.' : 'working out the price…'}</p>

  if (stage === 'done' && done) {
    return (
      <div className="staff-bo staff-sell">
        <Bar title="sell tickets" short={run.short} onBack={onExit} />
        <Done done={done} money={money} mail={me.mail} today={d.run.today} onNext={onNext} />
      </div>
    )
  }
  // the payment page stands on a price the server has given: without one there is nothing to take
  const due = mode === 'voucher' ? amount : q.quote?.due ?? null
  if (stage === 'pay' && due !== null) {
    return (
      <div className="staff-bo staff-sell">
        <Bar title="take payment" short={run.short} onBack={() => { pay.clear(); setStage('build') }} backLabel="back to the sale" />
        <Pay money={money} currency={d.run.currency} due={due} fresh={mode === 'voucher' ? true : q.fresh} unpriced={mode === 'voucher' ? null : q.error} onPrice={q.again}
          recap={recap} covers={mode === 'voucher' ? [] : q.quote?.vouchers ?? []} canVouchers={mode !== 'voucher'} canComp={atLeast(me, 'manager')}
          busy={pay.busy} error={pay.error}
          onAddVoucher={code => setVouchers(v => (v.includes(code) ? v : [...v, code]))} onDropVoucher={code => setVouchers(v => v.filter(c => c !== code))}
          onBack={() => { pay.clear(); setStage('build') }} onFinish={rest => void pay.run(rest)} />
      </div>
    )
  }

  const modes: { value: Mode; label: string }[] = [
    { value: 'tickets', label: 'tickets' },
    ...(d.addons.length ? [{ value: 'extras' as const, label: 'photos and extras only' }] : []),
    ...(d.voucher ? [{ value: 'voucher' as const, label: 'gift voucher' }] : []),
  ]
  return (
    <div className="staff-bo staff-sell">
      <Bar title="sell tickets" short={run.short} onBack={onExit} />
      <main className="staff-bo-main staff-sell-grid no-print">
        <div className="stack staff-sell-main">
          {modes.length > 1 ? <div><Segmented value={mode} onChange={changeMode} options={modes} label="what to sell" /></div> : null}
          {gone ? <Note tone="warn"><span className="strong">{gone}</span></Note> : null}
          {problem ? <Note tone="bad"><div className="row between wrapping"><span>{problem.message}</span><Button size="small" onClick={reload}>try again</Button></div></Note> : null}

          {mode === 'tickets' ? (
            <section className="card pad stack">
              <div className="row between wrapping">
                <h2 className="staff-bo-h">when</h2>
                {kinds.length > 1 ? <Segmented value={kind} onChange={changeKind} label="kind of ticket" options={kinds.map(k => ({ value: k, label: KINDS[k] }))} /> : null}
              </div>
              {kinds.length > 1 ? <p className="small muted">{kinds.map(k => `${KINDS[k]}: ${d.tickets.filter(t => t.access === k).map(t => en(t.name)).join(', ')}`).join(' · ')}</p> : null}
              {!kinds.length ? <p className="muted">no tickets are set up for this exhibition yet. a manager can add them in the back office.</p> : null}
              {kinds.length && kind !== 'open' && offDay ? <p className="small muted">{offDay}</p> : null}
              {kinds.length && kind !== 'open' ? <DatePick value={wanted ?? d.day.date} onChange={changeDate} today={d.run.today} dates={d.open_dates} min={d.run.starts_on} max={d.run.ends_on} /> : null}
              {kinds.length ? (
                <div style={stale ? { opacity: .4, pointerEvents: 'none' } : undefined} aria-busy={stale || undefined}>
                  {kind === 'open' ? (
                    <p className="muted">good for one visit on any day the doors are open, until {longDate(d.run.ends_on, 'en')}. {d.day.open ? <span className="strong">{d.day.open.state === 'past' ? 'this exhibition has ended.' : d.day.open.left <= 0 ? 'none left.' : `${d.day.open.left} left.`}</span> : null}</p>
                  ) : !d.day.hours.length ? (
                    <p className="muted">the doors are closed on {longDate(d.day.date, 'en')}. choose another date.</p>
                  ) : kind === 'day' ? (
                    <p className="muted">a day ticket gets in at any time on {longDate(d.day.date, 'en')}. {d.day.day ? <span className="strong">{d.day.day.state === 'past' ? (today ? 'the doors have closed for today.' : 'that day has passed.') : d.day.day.left <= 0 ? 'none left.' : `${d.day.day.left} left.`}</span> : null}</p>
                  ) : d.day.slots.every(s => s.state === 'past') ? (
                    <p className="muted">{today ? 'the last entry for today has gone.' : 'that day has passed.'} choose another date.</p>
                  ) : (
                    <>
                      {today ? <p className="small muted" style={{ marginBottom: 10 }}>entry times from now · it is {clock(d.run.now_time, 'en')} at the venue</p> : null}
                      <SlotGrid slots={d.day.slots} value={time} onChange={t => { setTime(t); setGone(null) }} need={places} most={12} />
                    </>
                  )}
                </div>
              ) : null}
            </section>
          ) : null}

          {mode === 'tickets' && kinds.length ? (
            <section className="card pad stack">
              <h2 className="staff-bo-h">who</h2>
              <div className="staff-sell-rows">
                {types.map(t => (
                  <div key={t.id} className="staff-sell-row">
                    <div className="grow">
                      <div className="strong">{en(t.name)}</div>
                      {t.description && en(t.description) ? <div className="small muted">{en(t.description)}</div> : null}
                      {t.includes.length ? <div className="small">comes with: {t.includes.map(a => en(a.name)).join(', ')}</div> : null}
                      <div className="row wrapping small muted" style={{ gap: 8 }}>
                        {t.admits > 1 ? <span>admits {t.admits}</span> : null}
                        {!t.online ? <Badge line>box office only</Badge> : null}
                      </div>
                    </div>
                    <span className="num strong staff-sell-price">{money(d.day.prices[t.id] ?? t.price)}</span>
                    <Stepper value={qty[t.id] ?? 0} onChange={n => setQty(v => ({ ...v, [t.id]: n }))} max={80} label={en(t.name)} />
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {mode !== 'voucher' && d.addons.length ? (
            <section className="card pad stack">
              <h2 className="staff-bo-h">{mode === 'extras' ? 'photos and extras' : 'extras'}</h2>
              <div className="staff-sell-rows">
                {d.addons.map(a => (
                  <div key={a.id} className="staff-sell-row">
                    <div className="grow">
                      <div className="strong">{en(a.name)}</div>
                      {en(a.description) ? <div className="small muted">{en(a.description)}</div> : null}
                    </div>
                    <span className="num strong staff-sell-price">{money(a.price)}</span>
                    <Stepper value={extras[a.id] ?? 0} onChange={n => setExtras(v => ({ ...v, [a.id]: n }))} max={40} label={en(a.name)} />
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {mode === 'voucher' && d.voucher ? (
            <section className="card pad stack">
              <h2 className="staff-bo-h">how much is it for?</h2>
              <div className="staff-bo-dates" role="group" aria-label="voucher amount">
                {d.voucher.amounts.map(a => (
                  <button key={a} type="button" className="staff-bo-chip" aria-pressed={amount === a && !amountText} onClick={() => { setAmount(a); setAmountText('') }}>
                    <span className="strong num">{money(a)}</span>
                  </button>
                ))}
                <label className={`staff-bo-otherdate ${amountText && !amountBad ? 'on' : ''}`}>
                  <span className="small">another amount</span>
                  <TextInput inputMode="decimal" autoComplete="off" value={amountText} bad={amountBad} onChange={e => { setAmountText(e.target.value); const n = parseMoney(e.target.value, d.run.currency); setAmount(n && n > 0 ? n : null) }} />
                </label>
              </div>
              {amountBad ? <p className="small staff-bo-problem" role="status">that amount cannot be read: type it like {plainMoney(d.voucher.amounts[0] ?? 2500, d.run.currency)}</p> : null}
            </section>
          ) : null}

          <section className="card pad stack">
            <h2 className="staff-bo-h">{mode === 'voucher' ? 'who is buying it' : 'guest'} <span className="small faint" style={{ fontWeight: 400 }}>· optional</span></h2>
            <div className="staff-sell-two">
              <Field label="email" hint={!me.mail ? `emails are kept, not sent: print the ${mode === 'voucher' ? 'voucher' : mode === 'extras' ? 'receipt' : 'tickets'} for the guest.` : mode === 'voucher' ? 'the receipt goes here, and the voucher too unless it is sent to someone else.' : mode === 'extras' ? 'the receipt is emailed here.' : 'the tickets are emailed here.'} error={emailBad ? 'that does not look like an email address' : undefined}>
                <TextInput type="email" inputMode="email" autoComplete="off" autoCapitalize="none" spellCheck={false} value={email} bad={emailBad} onChange={e => setEmail(e.target.value)} />
              </Field>
              <Field label="name"><TextInput autoComplete="off" value={name} maxLength={120} onChange={e => setName(e.target.value)} /></Field>
            </div>
          </section>

          {mode === 'voucher' ? (
            <section className="card pad stack">
              <h2 className="staff-bo-h">who is it for <span className="small faint" style={{ fontWeight: 400 }}>· optional</span></h2>
              <div className="staff-sell-two">
                <Field label="their email" hint={!me.mail ? 'emails are kept, not sent: print the voucher instead.' : me.practice ? 'in practice mode only the buyer gets emails: print the voucher instead.' : 'the voucher is emailed straight to them.'} error={toEmailBad ? 'that does not look like an email address' : undefined}>
                  <TextInput type="email" inputMode="email" autoComplete="off" autoCapitalize="none" spellCheck={false} value={toEmail} bad={toEmailBad} onChange={e => setToEmail(e.target.value)} />
                </Field>
                <Field label="their name"><TextInput autoComplete="off" value={toName} maxLength={120} onChange={e => setToName(e.target.value)} /></Field>
              </div>
              <Field label="a message to go with it"><TextArea value={message} maxLength={500} onChange={e => setMessage(e.target.value)} style={{ minHeight: 84 }} /></Field>
            </section>
          ) : null}
        </div>

        <aside className="staff-sell-side">
          <section className="card pad stack staff-sell-summary">
            <h2 className="staff-bo-h">this sale</h2>
            {recap}
            {mode !== 'voucher' ? (
              <>
                <form className="row" style={{ gap: 8 }} onSubmit={applyPromo}>
                  <TextInput className="grow" aria-label="promo code" placeholder="promo code" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={40} value={promoText} onChange={e => setPromoText(e.target.value)} />
                  {promo && promoText.trim() === promo
                    ? <Button onClick={() => { setPromo(''); setPromoText('') }}>remove</Button>
                    : <Button type="submit" disabled={!promoText.trim()}>apply</Button>}
                </form>
                {promo && q.fresh && q.quote?.promo_problem ? <p className="small staff-bo-problem" role="alert">{PROMO[q.quote.promo_problem]}</p> : null}
              </>
            ) : null}
          </section>
          <div className="staff-sell-paybar">
            {mode !== 'voucher' && q.quote && !q.error ? <Sums pricing={q.quote.pricing} money={money} dim={!q.fresh} /> : null}
            <div className="staff-sell-payrow">
              <div className="staff-sell-paytotal" aria-live="polite">
                <span className="muted">total</span>
                <strong className="num" style={mode !== 'voucher' && !empty && !q.fresh ? { opacity: .5 } : undefined}>{q.error ? '—' : money(total ?? 0)}</strong>
              </div>
              <div className="staff-sell-paybtn">
                <Button variant="primary" size="big" block disabled={blocker !== null} onClick={() => { pay.clear(); setGone(null); setStage('pay'); window.scrollTo(0, 0) }}>take payment</Button>
                {blocker ? <p className="small muted staff-sell-blocker" role="status">{blocker}</p> : null}
                {q.error && blocker === q.error.message ? <Button size="small" block style={{ marginTop: 8 }} onClick={q.again}>try again</Button> : null}
              </div>
            </div>
          </div>
        </aside>
      </main>
    </div>
  )
}
