import { useCallback, useState } from 'react'
import type { AuditEntry, Me, StaffOrder, StaffRun } from '../../../shared/api-staff'
import { clock, longDate, mediumDate } from '../../../shared/format'
import { api } from '../../lib/api'
import { onlyPractice } from '../../lib/booking'
import { useLoad } from '../../lib/hooks'
import { mailWords } from '../../lib/mail'
import { sendOnce } from '../../lib/once'
import { Badge, Button, Failed, Loading, Note, Qr, ToastText, useToast } from '../../ui/kit'
import { at, Bar, channelWords, en, moneyFor, OrderPrint, orderLink, stateOf, Totals, wasFree, wayWords, type Money } from '../sell/parts'
import { AddNote, Move, Refund, Resend } from './actions'

const MAILS: Record<string, string> = { confirmation: 'confirmation', moved: 'booking moved', refund: 'refund', voucher: 'the gift voucher', voucher_receipt: 'voucher receipt' }

/** everything about one order, and what can be done with it: send again, move, refund, add a note */
export function Detail({ me, run, id, onBack }: { me: Me; run: StaffRun; id: string; onBack: () => void }) {
  const order = useLoad(() => api.get<StaffOrder>(`/api/staff/orders/${encodeURIComponent(id)}`), [id])
  const [sheet, setSheet] = useState<'resend' | 'move' | 'refund' | 'note' | null>(null)
  const [once] = useState(sendOnce)   // kept here and not in the sheet: a refund whose answer got lost stays the same refund when the sheet is opened again
  const say = useToast()
  const close = useCallback(() => setSheet(null), [])
  const o = order.data
  if (!o) {
    return (
      <div className="staff-bo staff-orders">
        <Bar title="order" short={run.short} onBack={onBack} backLabel="back to the search" />
        {order.error ? <Failed error={order.error} retry={order.error.status === 404 ? onBack : order.reload} label={order.error.status === 404 ? 'back to the search' : 'try again'} /> : <Loading />}
      </div>
    )
  }
  const v = o.view
  const tz = o.run.timezone
  const money = moneyFor(v.currency, o.run.country)
  const st = stateOf(v), free = wasFree(o.payments)
  const when = v.kind !== 'tickets' || !v.access ? null
    : v.access === 'open' || !v.visit_date ? 'any open day'
    : `${longDate(v.visit_date, 'en')} · ${v.visit_time ? clock(v.visit_time, 'en') : 'any time that day'}`
  const done = (next: StaffOrder, words: string) => { order.set(next); setSheet(null); say(words) }
  const notes = (o.notes ?? '').split('\n').filter(Boolean).map(line => /^\[(.+?) · (.+?)\] (.*)$/.exec(line) ?? [line, '', '', line])

  return (
    <div className="staff-bo staff-orders">
      <Bar title={<>order <span className="mono">{v.number}</span></>} short={run.short} onBack={onBack} backLabel="back to the search" />
      <main className="staff-bo-main stack no-print" style={{ gap: 16 }}>
        <section className="card pad stack" style={{ gap: 16 }}>
          <div className="row between wrapping" style={{ alignItems: 'flex-start' }}>
            <div className="row wrapping" style={{ gap: 10 }}>
              <h2 className="mono staff-orders-number">{v.number}</h2>
              <Badge tone={st.tone}>{st.words}</Badge>
              {v.practice ? <Badge line>{v.practice_over ? 'only practice' : 'practice'}</Badge> : null}
            </div>
            <div className="staff-orders-money">
              <strong className="num">{money(v.pricing.total)}</strong>
              {free ? <span className="small muted">given free of charge</span> : v.refunded > 0 ? <span className="small muted num">{money(v.refunded)} refunded{o.refundable > 0 ? ` · ${money(o.refundable)} left` : ''}</span> : null}
            </div>
          </div>
          <dl className="staff-bo-kv">
            <dt>guest</dt>
            <dd>
              {v.buyer.name ? <span className="keep strong">{v.buyer.name}</span> : <span className="faint">no name</span>}
              {' · '}
              {v.buyer.email ? <span className="keep">{v.buyer.email}</span> : <span className="faint">no email</span>}
            </dd>
            <dt>for</dt>
            <dd>{v.run.name} · {v.run.venue.name} · {v.run.venue.city}</dd>
            {when ? <><dt>visit</dt><dd><span className="strong">{when}</span>{o.moved ? <span className="muted"> · moved {o.moved === 1 ? 'once' : `${o.moved} times`}</span> : null}</dd></> : null}
            <dt>bought</dt>
            <dd>{at(v.created_at, tz)} · {channelWords(v.channel)}{o.sold_by ? <> · <span className="keep">{o.sold_by}</span></> : null}</dd>
          </dl>
          {v.practice_over ? <Note tone="warn">{onlyPractice(v.kind)}</Note> : null}
          <div className="staff-orders-actions">
            {o.can.resend ? <Button icon="mail" onClick={() => setSheet('resend')}>send again</Button> : null}
            {o.can.move ? <Button icon="calendar" onClick={() => setSheet('move')}>move</Button> : null}
            {o.can.refund || o.can.refund_needs_manager ? <Button icon="undo" disabled={!o.can.refund} onClick={() => setSheet('refund')}>refund</Button> : null}
            <Button icon="edit" onClick={() => setSheet('note')}>add a note</Button>
            {v.status === 'paid' && !v.practice_over ? <Button icon="print" onClick={() => window.print()}>print</Button> : null}
          </div>
          {o.can.refund_needs_manager ? <p className="small muted">refunds need a manager: ask one to sign in on this tablet.</p> : null}
        </section>

        <div className="staff-orders-cols">
          <div className="stack" style={{ gap: 16 }}>
            {o.tickets.length ? (
              <section className="card pad stack">
                <h2 className="staff-bo-h">tickets</h2>
                <ul className="staff-orders-rows">
                  {o.tickets.map(t => (
                    <li key={t.id}>
                      <div className="grow">
                        <div className="strong">{en(t.label)}{t.admits > 1 ? <span className="muted"> · admits {t.admits}</span> : null}</div>
                        <div className="mono tiny faint">{t.code}</div>
                      </div>
                      <span className="num muted">{money(t.price)}</span>
                      {t.status === 'valid' ? <Badge tone="ok">not used yet</Badge>
                        : t.status === 'used' ? <Badge>went in{t.used_at ? ` · ${at(t.used_at, tz)}` : ''}</Badge>
                        : <Badge tone="off">cancelled</Badge>}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {v.packages.length ? (
              <section className="card pad stack">
                <h2 className="staff-bo-h">photos</h2>
                <div className="staff-orders-photo">
                  {v.kind === 'photos' && v.status === 'paid' ? <Qr value={orderLink(v.token)} size={132} label="the code the photo booth scans" /> : null}
                  <div className="stack grow" style={{ gap: 6 }}>
                    {v.packages.map(p => <p key={p.id}><span className="num strong">{p.qty}</span> × {en(p.label)} <span className="muted">· {p.used ? `${p.used} of ${p.qty} used` : 'not used yet'}</span></p>)}
                    <p className="small muted">{v.kind === 'photos' ? 'the photo booth scans this code.' : 'the photo booth scans any ticket on this order.'}</p>
                  </div>
                </div>
              </section>
            ) : null}

            {v.voucher ? (
              <section className="card pad stack">
                <h2 className="staff-bo-h">gift voucher</h2>
                <dl className="staff-bo-kv">
                  <dt>code</dt><dd className="mono strong">{v.voucher.code}</dd>
                  <dt>left on it</dt><dd><span className="num strong">{money(v.voucher.balance)}</span> <span className="muted num">of {money(v.voucher.initial)}</span>{v.voucher.status === 'void' ? <span className="muted"> · switched off</span> : null}</dd>
                  {v.voucher.recipient_name || v.voucher.recipient_email ? <><dt>for</dt><dd className="keep">{[v.voucher.recipient_name, v.voucher.recipient_email].filter(Boolean).join(' · ')}</dd></> : null}
                  {v.voucher.message ? <><dt>message</dt><dd className="keep">{v.voucher.message}</dd></> : null}
                  {v.voucher.expires_on ? <><dt>good until</dt><dd>{mediumDate(v.voucher.expires_on, 'en')}</dd></> : null}
                </dl>
              </section>
            ) : null}

            <section className="card pad stack">
              <h2 className="staff-bo-h">what was bought</h2>
              <Totals pricing={v.pricing} money={money} />
            </section>
          </div>

          <div className="stack" style={{ gap: 16 }}>
            <section className="card pad stack">
              <h2 className="staff-bo-h">money</h2>
              {o.payments.length ? (
                <ul className="staff-orders-rows">
                  {o.payments.map(p => (
                    <li key={p.id}>
                      <div className="grow">
                        <div className="strong">{p.provider === 'comp' ? p.kind === 'refund' ? 'no money to give back: it was free of charge' : 'given free of charge' : <>{p.status === 'failed' ? 'did not go through' : p.kind === 'refund' ? 'refund' : 'paid'} · {wayWords(p.provider)}</>}</div>
                        <div className="small muted">{at(p.at, tz)}{p.by ? <> · <span className="keep">{p.by}</span></> : null}</div>
                        {p.tendered !== null && p.change !== null ? <div className="small muted num">handed over {money(p.tendered)} · change {money(p.change)}</div> : null}
                        {p.reference ? <div className="small muted">{p.provider === 'comp' ? <span className="keep">“{p.reference}”</span> : <>{p.provider === 'voucher' ? 'voucher ' : 'reference '}<span className="mono">{p.reference}</span></>}</div> : null}
                        {p.reason ? <div className="small muted keep">“{p.reason}”</div> : null}
                      </div>
                      {p.provider === 'comp' ? p.kind === 'refund' ? null : <span className="small muted">would have cost <span className="num">{money(p.amount)}</span></span> : <span className="num strong">{p.kind === 'refund' ? '−' : ''}{money(p.amount)}</span>}
                    </li>
                  ))}
                </ul>
              ) : <p className="muted">nothing has been paid.</p>}
            </section>

            {notes.length ? (
              <section className="card pad stack">
                <h2 className="staff-bo-h">notes</h2>
                <ul className="staff-orders-rows">
                  {notes.map((n, i) => <li key={i}><div className="grow"><div className="keep">{n[3]}</div>{n[1] ? <div className="small muted">{n[1]} · <span className="keep">{n[2]}</span></div> : null}</div></li>)}
                </ul>
              </section>
            ) : null}

            {o.emails.length ? (
              <section className="card pad stack">
                <h2 className="staff-bo-h">emails</h2>
                <ul className="staff-orders-rows">
                  {o.emails.map(m => (
                    <li key={m.id}>
                      <div className="grow">
                        <div><span className="strong">{MAILS[m.kind] ?? m.kind.replace(/_/g, ' ')}</span> to <span className="keep">{m.to}</span></div>
                        <div className="small muted">{at(m.at, tz)} · {mailWords(m, me.mail, tz)}{m.error ? ` · ${m.error}` : ''}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {o.audit.length ? (
              <section className="card pad stack">
                <h2 className="staff-bo-h">what happened</h2>
                <ul className="staff-orders-rows">
                  {o.audit.map(a => <li key={a.id}><div className="grow"><div><ToastText text={happened(a, money)} /></div><div className="small muted">{at(a.at, tz)} · <span className="keep">{a.actor}</span></div></div></li>)}
                </ul>
              </section>
            ) : null}
          </div>
        </div>
      </main>

      {sheet === 'resend' ? <Resend order={o} mail={me.mail} onDone={done} onClose={close} /> : null}
      {sheet === 'move' ? <Move order={o} mail={me.mail} onDone={done} onClose={close} /> : null}
      {/* closed without an answer, the money may have gone back all the same: look at the order again */}
      {sheet === 'refund' ? <Refund order={o} money={money} mail={me.mail} once={once} onDone={done} onClose={() => { close(); order.reload() }} /> : null}
      {sheet === 'note' ? <AddNote order={o} onDone={done} onClose={close} /> : null}
      <OrderPrint order={o} money={money} />
    </div>
  )
}

const str = (x: unknown): string => (typeof x === 'string' ? x : '')
const visit = (x: unknown): string => {
  if (!Array.isArray(x) || typeof x[0] !== 'string') return 'no date'
  return `${mediumDate(x[0], 'en')}${typeof x[1] === 'string' ? ` ${clock(x[1], 'en')}` : ''}`
}
/** a line of an order's history, in plain words */
function happened(a: AuditEntry, money: Money): string {
  const d = a.detail ?? {}
  switch (a.action) {
    case 'order.paid': return `paid${Array.isArray(d.by) && d.by.length ? ' · ' + d.by.map(p => wayWords(String(p))).join(' + ') : ''}`
    case 'order.comped': return `made free of charge${str(d.reason) ? ` · “${str(d.reason)}”` : ''}`
    case 'order.moved': return `moved from ${visit(d.from)} to ${visit(d.to)}`
    case 'order.refunded': {
      const back = typeof d.amount === 'number' && d.amount > 0 ? `refunded ${money(d.amount)}` : '', gone = typeof d.tickets === 'number' && d.tickets > 0 ? `${d.tickets} ${d.tickets === 1 ? 'ticket' : 'tickets'} cancelled` : ''
      return ([back, gone].filter(Boolean).join(' · ') || 'cancelled') + (str(d.reason) ? ` · “${str(d.reason)}”` : '')
    }
    case 'order.resent': return `sent again${d.address_corrected === true || d.corrected === true ? ' · address corrected' : ''}`   // ("corrected" is how the box office wrote it before)
    case 'order.note_added': return 'note added'
    default: return a.action.replace(/^order\./, '').replace(/[._]/g, ' ')
  }
}
