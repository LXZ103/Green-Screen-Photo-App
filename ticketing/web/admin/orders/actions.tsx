import { useEffect, useState } from 'react'
import type { AdminOrder, MoveOptions, RefundDone, RefundPreview, RefundRequest } from '../../../shared/api-admin'
import { api, ApiFailure, qs } from '../../lib/api'
import { elsewhere, placesOf } from '../../lib/booking'
import { useLoad } from '../../lib/hooks'
import { mailWords } from '../../lib/mail'
import { sendOnce } from '../../lib/once'
import { Button, Field, Note, Segmented, Spinner, TextArea, TextInput, useToast } from '../../ui/kit'
import { Dialog, DialogFoot, MainButton, Says, useForm, type Errors } from '../parts/parts'
import { ACCESS, day, dayYear, money, moneyFrom, MoneyField, people, plural, provider, time } from '../parts/words'

// What a manager can do to an order. Each one says exactly what will happen before the red button is pressed.

type Props = { order: AdminOrder; /** a sending service is set up, so what the guest is told by email really reaches them */ mail: boolean; open: boolean; onClose: () => void; onDone: (order: AdminOrder) => void }

/** what became of the email that went with it: the newest comes first */
const mailed = (order: AdminOrder, mail: boolean): string => {
  const [m] = order.emails
  const now = m ? mailWords(m, mail, order.run.timezone) : ''
  return !m ? '' : now === 'sent' ? `sent to ${m.to_email}` : `email to ${m.to_email}: ${now}`
}

/** given away: nobody paid, so no money goes back. Free of charge is never mixed with another way of paying */
export const wasFree = (order: AdminOrder): boolean => order.payments.some(p => p.provider === 'comp' && p.kind === 'charge')

/** a value that only changes once it has stopped changing for a moment */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => { const timer = setTimeout(() => setSettled(value), ms); return () => clearTimeout(timer) }, [value, ms])
  return settled
}

export function ResendDialog({ order, mail, open, onClose, onDone }: Props) {
  const [email, setEmail] = useState(order.buyer.email ?? '')
  const form = useForm()
  const toast = useToast()
  useEffect(() => { if (open) { setEmail(order.buyer.email ?? ''); form.clear() } }, [open])   // eslint-disable-line react-hooks/exhaustive-deps
  const corrected = email.trim().toLowerCase() !== (order.buyer.email ?? '').toLowerCase()
  const send = () => form.run(async (problems, check) => {
    if (!email.trim()) problems.email = 'needed'
    check()
    const next = await api.post<AdminOrder>(`/api/admin/orders/${order.id}/resend`, corrected ? { email: email.trim() } : {})
    onDone(next)
    toast(mailed(next, mail))
    onClose()
  })
  return (
    <Dialog open={open} onClose={onClose} title={order.kind === 'tickets' ? 'send the tickets again' : 'send the confirmation again'}>
      <Field label="send to" error={form.say('email')} hint={corrected ? 'this also corrects the address on the order' : 'change it here if the guest gave the wrong address'}>
        <TextInput type="email" value={email} bad={!!form.err('email')} onChange={e => setEmail(e.target.value)} autoFocus />
      </Field>
      <p className="muted small">the same email as when they bought{order.kind === 'tickets' ? ': every ticket, with its code' : ''}.</p>
      {mail ? null : <Note tone="warn">no sending service is set up: the email is kept under emails, and the guest gets nothing.</Note>}
      <DialogFoot form={form} label={corrected ? 'correct and send' : 'send again'} onSave={send} onCancel={onClose} />
    </Dialog>
  )
}

export function MoveDialog({ order, mail, open, onClose, onDone }: Props) {
  const [date, setDate] = useState(order.visit_date ?? order.run.today)
  const [chosen, setChosen] = useState<string | null>(null)
  const form = useForm()
  const toast = useToast()
  useEffect(() => { if (open) { setDate(order.visit_date ?? order.run.today); setChosen(null); form.clear() } }, [open])   // eslint-disable-line react-hooks/exhaustive-deps
  const options = useLoad<MoveOptions | null>(() => (open && date ? api.get<MoveOptions>(`/api/admin/orders/${order.id}/move-options${qs({ date })}`) : Promise.resolve(null)), [open, date, order.id])
  const timed = order.access === 'timed'
  const view = options.data && options.data.day.date === date ? options.data : null   // never the day that was showing a moment ago
  const sameDay = date === order.visit_date
  const need = view?.places_needed ?? order.places
  /** places a move to that time takes. Tickets of one booking can be for different times, and those that are there already stay as they are. */
  const needs = (at: string | null) => placesOf(elsewhere(order.tickets, date, at))
  const astray = elsewhere(order.tickets, order.visit_date, order.visit_time)
  /** the whole booking is there already */
  const there = (at: string | null) => sameDay && at === order.visit_time && !needs(at)
  const dayLeft = view?.day?.day?.left ?? 0
  const ready = timed ? !!chosen : !there(null) && !!view?.day.hours.length && dayLeft >= needs(null)
  const move = () => form.run(async () => {
    const next = await api.post<AdminOrder>(`/api/admin/orders/${order.id}/move`, timed ? { date, time: chosen } : { date })
    onDone(next)
    toast(next.buyer.email ? `moved · ${mailed(next, mail)}` : 'moved')
    onClose()
  })
  return (
    <Dialog open={open} onClose={onClose} title="move this booking" wide={timed}>
      <p className="muted small">now: <b className="strong">{order.visit_date ? day(order.visit_date) : ''}{order.visit_time ? ` at ${time(order.visit_time)}` : ''}</b> · {people(need)}. as a manager you can move it at any time, to any time that has room. the price stays as paid: nothing is charged or given back.</p>
      {astray.length ? (
        <Note tone="warn">
          {plural(astray.length, 'ticket')} of this booking {astray.length === 1 ? 'is' : 'are'} for {[...new Set(astray.map(t => (t.visit_date ? `${day(t.visit_date)}${t.visit_time ? `, ${time(t.visit_time)}` : ''}` : 'any open day')))].join(' and ')}. choose the booking's own {timed ? 'time' : 'date'} to bring {astray.length === 1 ? 'it' : 'them'} along, or a new one for everybody.
        </Note>
      ) : null}
      <Field label="move to" hint={`${order.run.venue}, ${order.run.city}`}>
        <TextInput type="date" value={date} min={order.run.today} onChange={e => { setDate(e.target.value); setChosen(null) }} style={{ maxWidth: 240 }} />
      </Field>
      {options.error ? <Note tone="bad">{options.error.message}</Note> : !view ? <div className="row"><Spinner small /><span className="muted small">looking at that day…</span></div> : !view.day.hours.length ? (
        <Note tone="warn">the exhibition is closed on {dayYear(date)}. choose another day.</Note>
      ) : timed ? (
        <div className="stack" style={{ gap: 8 }}>
          <span className="bo-group-label">entry time</span>
          <div className="bo-times">
            {view.day.slots.map(s => {
              const want = needs(s.time)
              const current = there(s.time)
              const off = current || s.state === 'past' || s.state === 'closed' || s.left < want
              return (
                <button key={s.time} type="button" className="bo-time" aria-pressed={chosen === s.time} disabled={off} onClick={() => setChosen(s.time)}>
                  <span>{time(s.time)}</span>
                  <small>{current ? 'where it is now' : s.state === 'past' ? 'over' : s.state === 'closed' ? 'closed' : s.left < want ? (s.left ? `only ${s.left} left` : 'full') : sameDay && s.time === order.visit_time ? 'its own time' : `${s.left} left`}</small>
                </button>
              )
            })}
          </div>
        </div>
      ) : (
        <Note tone={there(null) || dayLeft < needs(null) ? 'warn' : undefined}>
          {there(null) ? 'that is the day it is already booked for.' : dayLeft < needs(null) ? `there ${dayLeft === 1 ? 'is' : 'are'} only ${plural(dayLeft, 'day ticket')} left that day, and this booking needs ${needs(null)}.` : `${plural(dayLeft, 'day ticket')} left on ${dayYear(date)}.`}
        </Note>
      )}
      <DialogFoot form={form} disabled={!ready} onSave={move} onCancel={onClose}
        label={ready ? `move to ${day(date)}${timed && chosen ? `, ${time(chosen)}` : ''}` : 'move booking'} />
    </Dialog>
  )
}

type Mode = RefundRequest['mode']

export function RefundDialog({ order, mail, open, onClose, onDone }: Props) {
  const [once] = useState(sendOnce)
  const live = order.tickets.filter(t => t.status === 'valid')
  const [mode, setMode] = useState<Mode>('full')
  const [picked, setPicked] = useState<string[]>([])
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const form = useForm()
  const toast = useToast()
  useEffect(() => { if (open) { setMode('full'); setPicked([]); setAmount(''); setReason(''); form.clear() } }, [open])   // eslint-disable-line react-hooks/exhaustive-deps

  const fmt = (n: number) => money(n, order.currency, order.run.country)
  const free = wasFree(order)
  /** what is done where no money goes back */
  const cancels = (r: RefundPreview) => (r.tickets_cancelled ? plural(r.tickets_cancelled, 'ticket') : order.kind === 'voucher' ? 'the voucher' : 'the order')
  // what the choices so far ask for, or why they ask for nothing yet
  const typing: Errors = {}
  let typed = mode === 'amount' && amount.trim() ? moneyFrom(amount, order.currency, 'amount', typing, { min: 1 }) : null
  if (typed !== null && typed > order.refundable) { typing.amount = `only ${fmt(order.refundable)} of this order can still go back`; typed = null }
  const ask: object | null = mode === 'full' ? { mode } : mode === 'tickets' ? (picked.length ? { mode, ticket_ids: [...picked].sort() } : null) : typed !== null ? { mode, amount: typed } : null
  const key = useSettled(open && ask ? JSON.stringify(ask) : '', 250)
  const preview = useLoad<RefundPreview | null>(() => (key ? api.post<RefundPreview>(`/api/admin/orders/${order.id}/refund-preview`, JSON.parse(key)) : Promise.resolve(null)), [key, order.refunded, order.id])
  const current = !!ask && key === JSON.stringify(ask) && !preview.loading && !preview.error ? preview.data : null

  const refund = () => form.run(async (problems, check) => {
    if (!reason.trim()) problems.reason = 'say why, for the record'
    check()
    if (!current || !ask) return
    try {
      const done = await once(key => api.post<RefundDone>(`/api/admin/orders/${order.id}/refund`, { ...ask, reason: reason.trim(), expect: current.amount, key }))
      onDone(done.order)
      toast(done.refund.amount > 0 && !free ? `${fmt(done.refund.amount)} given back` : `${cancels(done.refund)} cancelled`)
      onClose()
    } catch (e) {
      // the one before was made, only its answer got lost: away with the dialog, so that the order can be looked at again
      if (e instanceof ApiFailure && e.code === 'refund_made') { onClose(); toast(e.message, true); return }
      if (e instanceof ApiFailure && e.code === 'changed') preview.reload()
      throw e
    }
  })

  return (
    <Dialog open={open} onClose={onClose} title="refund" wide>
      <div className="row wrapping between">
        <Segmented<Mode> label="what to refund" value={mode} onChange={setMode}
          options={[{ value: 'full', label: order.refunded ? 'everything left' : 'everything' }, ...(live.length > 1 ? [{ value: 'tickets' as const, label: 'chosen tickets' }] : []), ...(order.refundable > 0 && !free ? [{ value: 'amount' as const, label: 'an amount' }] : [])]} />
        <span className="muted small num">{free ? 'given free of charge' : `paid ${fmt(order.paid)}${order.refunded ? ` · ${fmt(order.refunded)} already given back` : ''}`}</span>
      </div>

      {mode === 'tickets' ? (
        <div className="bo-pick" role="group" aria-label="tickets to cancel and refund">
          {live.map(t => (
            <label key={t.id}>
              <input type="checkbox" checked={picked.includes(t.id)} onChange={e => setPicked(e.target.checked ? [...picked, t.id] : picked.filter(id => id !== t.id))} />
              <span className="grow"><span className="strong">{t.label.en}{t.admits > 1 ? ` · admits ${t.admits}` : ''}</span><span className="mono faint tiny">{t.code}</span></span>
            </label>
          ))}
          {free ? null : <span className="bo-help">each ticket gives back its share of what was paid, with its share of fees, tax and any discount.</span>}
        </div>
      ) : mode === 'amount' ? (
        <MoneyField label="amount to give back" currency={order.currency} value={amount} onChange={setAmount} error={typing.amount}
          hint={`up to ${fmt(order.refundable)}. tickets stay valid: use this for a goodwill refund.`} />
      ) : null}

      <div className="bo-back" aria-live="polite">
        {!ask ? <span className="muted">{mode === 'tickets' ? 'choose the tickets to cancel, and the amount appears here.' : 'type an amount, and what happens appears here.'}</span>
          : preview.error && key === JSON.stringify(ask) && !preview.loading ? <span style={{ color: 'var(--im-bad)' }}>{preview.error.message}</span>
          : !current ? <div className="row"><Spinner small /><span className="muted small">working out exactly what goes back…</span></div>
          : (
            <>
              <span className="eyebrow">goes back to the guest</span>
              <span className="amount num">{free ? 'nothing' : fmt(current.amount)}</span>
              <ul>
                {free ? <li>nobody paid for this order: it was given free of charge</li> : current.back_to.map((b, i) => <li key={i} className="num">{fmt(b.amount)} to {provider(b.provider)}{b.reference && b.provider === 'voucher' ? <> <span className="mono">{b.reference}</span></> : null}</li>)}
                {order.tickets.length ? <li>{current.tickets_cancelled ? `${plural(current.tickets_cancelled, 'ticket')} cancelled${current.places_freed ? `, and ${plural(current.places_freed, 'place')} go${current.places_freed === 1 ? 'es' : ''} back on sale` : ''}` : 'no ticket is cancelled: every ticket stays valid'}</li> : null}
                {current.packages_cancelled ? <li>{plural(current.packages_cancelled, 'photo package')} cancelled</li> : null}
                <li className="num">{current.closes_order ? 'the order is then closed as refunded' : `the order stays open${current.left_after > 0 && !free ? `, with ${fmt(current.left_after)} that could still be refunded` : ''}`}</li>
                {order.buyer.email ? <li>{mail ? 'the guest gets an email saying so' : 'emails are kept, not sent: tell the guest yourself'}</li> : null}
              </ul>
            </>
          )}
      </div>

      <Field label="why" error={form.say('reason')} hint="kept in the activity log with your name">
        <TextArea rows={2} style={{ minHeight: 64 }} value={reason} onChange={e => setReason(e.target.value)} placeholder="the guest was ill" />
      </Field>
      <div className="bo-dialog-foot">
        <Says form={form} />
        <Button variant="ghost" onClick={onClose}>cancel</Button>
        <MainButton onClick={refund} busy={form.busy} disabled={!current || (current.amount <= 0 && !current.tickets_cancelled)}>{!current ? 'refund' : current.amount > 0 && !free ? <span className="num">refund {fmt(current.amount)}</span> : `cancel ${cancels(current)}`}</MainButton>
      </div>
    </Dialog>
  )
}

/** a line for the order's notes */
export function NoteBox({ order, onDone }: { order: AdminOrder; onDone: (order: AdminOrder) => void }) {
  const [note, setNote] = useState('')
  const form = useForm()
  const add = () => form.run(async (problems, check) => {
    if (!note.trim()) problems.note = 'write something first'
    check()
    onDone(await api.post<AdminOrder>(`/api/admin/orders/${order.id}/notes`, { note: note.trim() }))
    setNote('')
  })
  return (
    <div className="stack" style={{ gap: 10 }}>
      <Field label="add a note" error={form.say('note')} hint="staff see notes; guests never do">
        <TextArea rows={2} style={{ minHeight: 64 }} value={note} onChange={e => setNote(e.target.value)} />
      </Field>
      <div className="row between wrapping"><Says form={form} /><Button size="small" icon="plus" busy={form.busy} onClick={add}>add note</Button></div>
    </div>
  )
}

export const accessWords = (order: AdminOrder): string => (order.kind === 'voucher' ? 'gift voucher' : order.kind === 'photos' ? 'photos only' : order.access ? ACCESS[order.access] : '')
