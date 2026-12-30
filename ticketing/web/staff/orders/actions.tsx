import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react'
import type { RefundDone, RefundInput, RefundPlan, StaffOrder } from '../../../shared/api-staff'
import { clock, longDate } from '../../../shared/format'
import { parseMoney, plainMoney } from '../../../shared/money'
import { api, ApiFailure } from '../../lib/api'
import { elsewhere, placesOf } from '../../lib/booking'
import { useAction, useStaffSession } from '../../lib/hooks'
import { mailWords } from '../../lib/mail'
import type { sendOnce } from '../../lib/once'
import { Button, Field, Loading, Note, Segmented, Sheet, TextArea, TextInput, useToast } from '../../ui/kit'
import { DatePick, en, plural, SlotGrid, useDay, wasFree, wayWords, whenWords, type Money } from '../sell/parts'

// What staff can do with an order. Each is a panel over the order with one thing to confirm.

interface Props { order: StaffOrder; onDone: (next: StaffOrder, words: string) => void; onClose: () => void }
/** mail: a sending service is set up, so what the guest is told by email really reaches them */
type Mailing = Props & { mail: boolean }
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** sends the confirmation again, to a corrected address when the first one was wrong */
export function Resend({ order, mail, onDone, onClose }: Mailing) {
  const was = order.view.buyer.email ?? ''
  const [email, setEmail] = useState(was)
  const to = email.trim()
  const ok = EMAIL.test(to)
  const send = useAction(async () => {
    const next = await api.post<StaffOrder>(`/api/staff/orders/${order.id}/resend`, to.toLowerCase() === was.toLowerCase() ? {} : { email: to })
    const now = next.emails[0] ? mailWords(next.emails[0], mail, order.run.timezone) : 'sent'   // the newest comes first
    onDone(next, now === 'sent' ? `sent again to ${to.toLowerCase()}` : `email to ${to.toLowerCase()}: ${now}`)
  })
  const submit = (e: FormEvent) => { e.preventDefault(); if (ok) void send.run() }
  return (
    <Sheet open onClose={onClose} title={order.view.kind === 'tickets' ? 'send the tickets again' : 'send the confirmation again'}>
      <form className="stack" style={{ gap: 16 }} onSubmit={submit}>
        <Field label="send to" hint={was ? 'if the address was wrong, correct it here: the order keeps the new one.' : 'there is no address on this order yet: the order keeps this one.'} error={to && !ok ? 'that does not look like an email address' : undefined}>
          <TextInput type="email" inputMode="email" autoComplete="off" autoCapitalize="none" spellCheck={false} value={email} bad={!!to && !ok} onChange={e => { setEmail(e.target.value); send.clear() }} />
        </Field>
        {mail ? null : <Note tone="warn">emails are kept in the back office and not sent: the guest gets nothing. print the tickets instead.</Note>}
        {send.error ? <Note tone="bad">{send.error.message}</Note> : null}
        <Button type="submit" variant="primary" size="big" block busy={send.busy} disabled={!ok}>send again</Button>
      </form>
    </Sheet>
  )
}

/** moves a booking to another date or entry time, chosen from what is free. A booking whose tickets are for different times can be brought together at its own. */
export function Move({ order, mail, onDone, onClose }: Mailing) {
  const v = order.view
  const timed = v.access === 'timed'
  // start on the day it is booked for, unless that has gone: then today, or the next day the doors are open
  const [date, setDate] = useState<string | undefined>(v.visit_date && v.visit_date >= order.run.today ? v.visit_date : undefined)
  const [time, setTime] = useState<string | null>(null)
  const day = useDay(order.run.id, date)
  const d = day.data
  const stale = !d || (date !== undefined && d.day.date !== date)
  const places = placesOf(order.tickets.filter(t => t.status === 'valid'))
  const astray = elsewhere(order.tickets, v.visit_date, v.visit_time)
  const same = !!d && d.day.date === v.visit_date
  /** places a move to that time of the day on show takes */
  const needs = (at: string | null) => (d ? placesOf(elsewhere(order.tickets, d.day.date, at)) : places)
  /** the whole booking is there already */
  const there = (at: string | null) => same && at === v.visit_time && !needs(at)
  const pool = d?.day.day ?? null
  const dayFull = !timed && !!pool && (pool.state === 'past' || pool.state === 'closed' || pool.left < needs(null))
  const ready = !!d && !stale && d.day.hours.length > 0 && (timed ? !!time && !there(time) : !there(null) && !dayFull)
  const move = useAction(async () => {
    try {
      const next = await api.post<StaffOrder>(`/api/staff/orders/${order.id}/move`, { date: d!.day.date, time: timed ? time : undefined })
      onDone(next, `moved to ${whenWords(v.access, d!.day.date, timed ? time : null, order.run.today)}`)
    } catch (e) {
      if (e instanceof ApiFailure && e.status === 409) { setTime(null); day.reload() }   // the places went: show what is free now
      throw e
    }
  })
  return (
    <Sheet open onClose={onClose} wide title="move the booking">
      <div className="stack" style={{ gap: 16 }}>
        <p className="muted">
          booked for <span className="strong">{v.visit_date ? longDate(v.visit_date, 'en') : 'no date'}{v.visit_time ? ` · ${clock(v.visit_time, 'en')}` : ''}</span> · {plural(places, 'place')} to move.
          {order.tickets.some(t => t.status === 'used') ? ' tickets that have already been used stay where they are.' : ''}
        </p>
        {astray.length ? (
          <Note tone="warn">
            {plural(astray.length, 'ticket')} of this booking {astray.length === 1 ? 'is' : 'are'} for {[...new Set(astray.map(t => whenWords(t.access, t.visit_date, t.visit_time, order.run.today)))].join(' and ')}. choose the booking's own {timed ? 'time' : 'date'} to bring {astray.length === 1 ? 'it' : 'them'} along, or a new one for everybody.
          </Note>
        ) : null}
        {!d ? (day.error ? <Note tone="bad">{day.error.message}</Note> : <Loading />) : (
          <>
            <DatePick value={date ?? d.day.date} onChange={next => { setDate(next); setTime(null); move.clear() }} today={d.run.today} dates={d.open_dates} min={d.run.starts_on} max={d.run.ends_on} />
            <div style={stale ? { opacity: .4, pointerEvents: 'none' } : undefined} aria-busy={stale || undefined}>
              {!d.day.hours.length ? <p className="muted">the doors are closed on {longDate(d.day.date, 'en')}. choose another date.</p>
                : !timed ? (
                  <p className="muted">
                    {there(null) ? 'this is the day it is booked for now. choose another date.'
                      : !pool || pool.state === 'past' || pool.state === 'closed' ? 'day tickets cannot be booked for that day. choose another date.'
                      : pool.left < needs(null) ? `only ${plural(pool.left, 'place')} left on ${longDate(d.day.date, 'en')}: not enough for this booking.`
                      : `any time on ${longDate(d.day.date, 'en')} · ${pool.left} left.`}
                  </p>
                )
                : d.day.slots.every(s => s.state === 'past') ? <p className="muted">every entry time that day has gone. choose another date.</p>
                : <SlotGrid slots={d.day.slots} value={time} onChange={t => { setTime(t); move.clear() }} need={needs} taken={same ? v.visit_time : null} most={14} />}
            </div>
          </>
        )}
        {!v.buyer.email ? <p className="small muted">the tickets stay the same: the codes the guest already has still work.</p>
          : mail ? <p className="small muted">the guest is emailed the new time, at <span className="keep">{v.buyer.email}</span>. the tickets stay the same.</p>
          : <p className="small muted">tell the guest the new time: emails are kept, not sent. the tickets stay the same.</p>}
        {move.error ? <Note tone="bad">{move.error.message}</Note> : null}
        <Button variant="primary" size="big" block busy={move.busy} disabled={!ready} onClick={() => void move.run()}>
          {ready ? `move to ${whenWords(v.access, d!.day.date, timed ? time : null, order.run.today)}` : timed ? 'choose a new entry time' : 'choose a new date'}
        </Button>
      </div>
    </Sheet>
  )
}

/** where a part of a refund goes, and what staff have to do about it. A reference or a code is shown as it was typed: staff may have to find it on the machine. */
function backTo(to: RefundPlan['to'][number], money: Money): ReactNode {
  const exact = to.reference ? <span className="mono">{to.reference}</span> : null
  switch (to.provider) {
    case 'cash': return `${money(to.amount)} in cash: hand it back to the guest`
    case 'card_terminal': return <>{money(to.amount)} to the card: give it back on the card machine{exact ? <> (reference {exact})</> : null}. this only writes it down</>
    case 'voucher': return <>{money(to.amount)} back onto gift voucher {exact}: nothing to hand over</>
    case 'practice': return `${money(to.amount)} to the practice card: pretend money, nothing to hand over`
    case 'comp': return `${money(to.amount)} was free of charge: nothing to hand back`
    case 'invoice': return `${money(to.amount)} off the invoice`
    default: return `${money(to.amount)} to ${wayWords(to.provider)}`
  }
}

/** "2 × adult, child": the tickets a refund cancels, counted by kind */
function counted(tickets: RefundPlan['tickets']): string {
  const by = new Map<string, number>()
  for (const t of tickets) by.set(en(t.label), (by.get(en(t.label)) ?? 0) + 1)
  return [...by].map(([name, n]) => (n > 1 ? `${n} × ${name}` : name)).join(', ')
}

/** what is cancelled where no money goes back */
const cancelled = (plan: RefundPlan, order: string): string => (plan.tickets.length ? plural(plan.tickets.length, 'ticket') : order)

type RefundKind = RefundInput['kind']
type Unreasoned = { kind: 'full' } | { kind: 'tickets'; ticket_ids: string[] } | { kind: 'amount'; amount: number }

/** asks the server what a refund would do, a moment after the choice changes: the answer is worked out by the same rules that will do it */
function usePlan(orderId: string, what: Unreasoned | null): { plan: RefundPlan | null; error: ApiFailure | null; fresh: boolean } {
  const key = what ? JSON.stringify(what) : ''
  const [state, setState] = useState<{ key: string; plan: RefundPlan | null; error: ApiFailure | null }>({ key: '', plan: null, error: null })
  const [turn, setTurn] = useState(0)
  useStaffSession('back', () => setTurn(t => t + 1))
  useEffect(() => {
    if (!key) return
    let live = true
    const timer = setTimeout(() => {
      api.post<RefundPlan>(`/api/staff/orders/${orderId}/refund-preview`, JSON.parse(key)).then(
        plan => { if (live) setState({ key, plan, error: null }) },
        e => { if (live) setState({ key, plan: null, error: e instanceof ApiFailure ? e : new ApiFailure(0, 'error', String(e?.message ?? e)) }) },
      )
    }, 200)
    return () => { live = false; clearTimeout(timer) }
  }, [orderId, key, turn])
  const mine = !!key && state.key === key
  return { plan: mine ? state.plan : null, error: mine ? state.error : null, fresh: mine && !!state.plan }
}

/** gives money back: everything, chosen tickets, or an amount. What goes back and where to is shown before anything is done. */
export function Refund({ order, money, mail, once, onDone, onClose }: Mailing & { money: Money; once: ReturnType<typeof sendOnce> }) {
  const v = order.view, free = wasFree(order.payments)
  const valid = order.tickets.filter(t => t.status === 'valid')
  const [kind, setKind] = useState<RefundKind>('full')
  const [ids, setIds] = useState<string[]>([])
  const [amountText, setAmountText] = useState('')
  const [reason, setReason] = useState('')
  const amount = amountText.trim() ? parseMoney(amountText, v.currency) : null
  const tooMuch = amount !== null && amount > order.refundable
  const what: Unreasoned | null = kind === 'full' ? { kind }
    : kind === 'tickets' ? (ids.length ? { kind, ticket_ids: ids } : null)
    : amount !== null && amount > 0 && !tooMuch ? { kind, amount } : null
  const { plan, error, fresh } = usePlan(order.id, what)
  const reasoned = reason.trim().length >= 3
  const say = useToast()
  const refund = useAction(async () => {
    try {
      const done = await once(key => api.post<RefundDone>(`/api/staff/orders/${order.id}/refund`, { ...what!, reason: reason.trim(), key } satisfies RefundInput))
      onDone(done.order, done.plan.amount > 0 && !free ? `refunded ${money(done.plan.amount)}` : `${cancelled(done.plan, 'order')} cancelled`)
    } catch (e) {
      if (!(e instanceof ApiFailure && e.code === 'refund_made')) throw e
      // the one before was made, only its answer got lost: away with the sheet, so that the order can be looked at again
      onClose(); say(e.message, true)
    }
  })
  const all = [
    order.refundable > 0 && !free ? 'everything that is left on this order goes back' : '',
    valid.length ? `${valid.length === 1 ? 'the ticket that has not been used is' : `the ${valid.length} tickets that have not been used are`} cancelled` : '',
  ].filter(Boolean).join(', and ')
  const kinds: { value: RefundKind; label: string }[] = [
    { value: 'full', label: 'everything' },
    ...(valid.length > 1 || (valid.length === 1 && order.tickets.length > 1) ? [{ value: 'tickets' as const, label: 'chosen tickets' }] : []),
    ...(order.refundable > 0 && !free ? [{ value: 'amount' as const, label: 'an amount' }] : []),
  ]
  const toggle = (id: string) => setIds(list => (list.includes(id) ? list.filter(x => x !== id) : [...list, id]))
  return (
    <Sheet open onClose={onClose} wide title={<>refund order <span className="mono">{v.number}</span></>}>
      <div className="stack" style={{ gap: 16 }}>
        {kinds.length > 1 ? <div><Segmented value={kind} onChange={k => { setKind(k); refund.clear() }} options={kinds} label="what to refund" /></div> : null}

        {kind === 'full' && all ? <p className="muted">{all}.</p> : null}

        {kind === 'tickets' ? (
          <ul className="staff-orders-picks">
            {order.tickets.filter(t => t.status !== 'void').map(t => (
              <li key={t.id}>
                <label className={`staff-orders-pick ${t.status === 'used' ? 'off' : ''}`}>
                  <input type="checkbox" checked={ids.includes(t.id)} disabled={t.status !== 'valid'} onChange={() => { toggle(t.id); refund.clear() }} />
                  <span className="grow">
                    <span className="strong">{en(t.label)}</span>
                    <span className="mono tiny faint"> {t.code}</span>
                  </span>
                  <span className="small muted num">{t.status === 'used' ? 'already used' : money(t.price)}</span>
                </label>
              </li>
            ))}
          </ul>
        ) : null}

        {kind === 'amount' ? (
          <Field label="how much goes back" hint={`up to ${money(order.refundable)}. no ticket is cancelled.`} error={tooMuch ? `that is more than the ${money(order.refundable)} that is left` : amountText.trim() && amount === null ? 'type an amount like ' + plainMoney(order.refundable, v.currency) : undefined}>
            <TextInput inputMode="decimal" autoComplete="off" autoFocus placeholder={plainMoney(order.refundable, v.currency)} value={amountText} bad={tooMuch || (!!amountText.trim() && amount === null)} onChange={e => { setAmountText(e.target.value); refund.clear() }} />
          </Field>
        ) : null}

        <div className="staff-orders-plan" aria-live="polite" aria-busy={!!what && !fresh && !error || undefined}>
          {!what ? <p className="muted">{kind === 'tickets' ? 'choose the tickets to refund.' : 'type the amount to refund.'}</p>
            : error ? <p className="staff-bo-problem">{error.message}</p>
            : !plan ? <p className="muted">working out what goes back…</p>
            : (
              <>
                <div className="staff-orders-back"><span>goes back</span><strong className="num">{free ? 'nothing' : money(plan.amount)}</strong></div>
                <ul className="staff-orders-to">
                  {free ? <li>nobody paid for this order: it was given free of charge.</li> : plan.to.map((t, i) => <li key={i} className="num">{backTo(t, money)}.</li>)}
                  {!free && !plan.to.length ? <li>no money goes back.</li> : null}
                  <li>{plan.tickets.length ? `${plural(plan.tickets.length, 'ticket')} will stop working: ${counted(plan.tickets)}.` : 'no ticket is cancelled.'}</li>
                  {plan.photos ? <li>{plural(plan.photos, 'photo')} not taken yet {plan.photos === 1 ? 'is' : 'are'} cancelled too.</li> : null}
                  {plan.places ? <li>{plural(plan.places, 'place')} {plan.places === 1 ? 'goes' : 'go'} back on sale.</li> : null}
                  <li className="num">{plan.closes ? 'the order is closed after this.' : `the order stays open${plan.refundable_after > 0 && !free ? `, with ${money(plan.refundable_after)} that could still be refunded` : ''}.`}</li>
                  {v.buyer.email ? <li>{mail ? 'the guest is emailed about it.' : 'emails are kept, not sent: tell the guest yourself.'}</li> : null}
                </ul>
              </>
            )}
        </div>

        <Field label="why" hint="kept with the order, with your name.">
          <TextInput autoComplete="off" maxLength={300} value={reason} onChange={e => { setReason(e.target.value); refund.clear() }} />
        </Field>
        {refund.error ? <Note tone="bad">{refund.error.message}</Note> : null}
        <Button variant="primary" size="big" block busy={refund.busy} disabled={!fresh || !reasoned} onClick={() => void refund.run()}>
          {plan ? (plan.amount > 0 && !free ? <span className="num">refund {money(plan.amount)}</span> : `cancel ${cancelled(plan, 'the order')}`) : 'refund'}
        </Button>
        {fresh && !reasoned ? <p className="small muted" style={{ textAlign: 'center' }}>say why, in a few words.</p> : null}
      </div>
    </Sheet>
  )
}

/** adds a line to the order's notes; the server writes down who and when */
export function AddNote({ order, onDone, onClose }: Props) {
  const [text, setText] = useState('')
  const id = useId()
  // the panel takes the focus when it opens; a note is for typing, so hand it on to the field
  useEffect(() => { document.getElementById(id)?.focus() }, [id])
  const add = useAction(async () => onDone(await api.post<StaffOrder>(`/api/staff/orders/${order.id}/notes`, { text: text.trim() }), 'note added'))
  const submit = (e: FormEvent) => { e.preventDefault(); if (text.trim()) void add.run() }
  return (
    <Sheet open onClose={onClose} title="add a note">
      <form className="stack" style={{ gap: 16 }} onSubmit={submit}>
        <Field label="note" hint="other staff see it on this order, with your name and the time. notes cannot be changed afterwards.">
          <TextArea id={id} maxLength={1000} value={text} onChange={e => { setText(e.target.value); add.clear() }} />
        </Field>
        {add.error ? <Note tone="bad">{add.error.message}</Note> : null}
        <Button type="submit" variant="primary" size="big" block busy={add.busy} disabled={!text.trim()}>add note</Button>
      </form>
    </Sheet>
  )
}
