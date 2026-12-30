import { useState } from 'react'
import type { AdminOrder } from '../../../shared/api-admin'
import type { Me } from '../../../shared/api-staff'
import { api } from '../../lib/api'
import { onlyPractice } from '../../lib/booking'
import { useLoad } from '../../lib/hooks'
import { mailState } from '../../lib/mail'
import { Link } from '../../lib/router'
import { Badge, Button, Icon, Note } from '../../ui/kit'
import { CameFrom } from '../marketing/came-from'
import { actionWords, Detail } from '../parts/log'
import { Page, Waiting } from '../parts/parts'
import { at, CHANNEL, cityOf, day, emailKind, money, ONLY_PRACTICE, ORDER_STATUS, people, plural, provider, Status, time } from '../parts/words'
import { accessWords, MoveDialog, NoteBox, RefundDialog, ResendDialog, wasFree } from './actions'

/** everything about one order, and what a manager can do with it */
export default function OrderDetail({ id, me }: { id: string; me: Me }) {
  const order = useLoad(() => api.get<AdminOrder>(`/api/admin/orders/${encodeURIComponent(id)}`), [id])
  return <Waiting of={order}>{o => <Loaded order={o} me={me} set={order.set} reload={order.reload} />}</Waiting>
}

function Loaded({ order: o, me, set, reload }: { order: AdminOrder; me: Me; set: (o: AdminOrder) => void; reload: () => void }) {
  const [open, setOpen] = useState<'resend' | 'move' | 'refund' | null>(null)
  const fmt = (n: number) => money(n, o.currency, o.run.country)
  const when = (iso: string) => at(iso, o.run.timezone)
  const p = o.pricing, free = wasFree(o)
  const close = () => setOpen(null)
  return (
    <Page crumb={{ to: '/admin/orders', label: 'orders' }}
      title={<>order <span className="mono">{o.number}</span></>}
      sub={<span className="row wrapping" style={{ gap: 10 }}><Status of={ORDER_STATUS[o.status]} />{o.practice_over ? <Status of={ONLY_PRACTICE} /> : null}<span>{CHANNEL[o.channel]}{o.sold_by ? ` · sold by ${o.sold_by}` : ''} · bought {when(o.created_at)} ({cityOf(o.run.timezone)} time)</span></span>}
      actions={<>
        <Button size="small" icon="mail" disabled={!o.can.resend} onClick={() => setOpen('resend')}>send again</Button>
        <Button size="small" icon="calendar" disabled={!o.can.move} onClick={() => setOpen('move')}>move</Button>
        <Button size="small" icon="undo" disabled={!o.can.refund || (o.refundable <= 0 && !o.tickets.some(t => t.status === 'valid'))} onClick={() => setOpen('refund')}>refund</Button>
        <a className="btn small ghost" href={`/o/${o.token}`} target="_blank" rel="noreferrer"><Icon name="globe" size={18} />as the guest sees it</a>
      </>}>

      {o.status === 'pending' && o.hold_expires_at ? <Note tone="warn">not paid for yet. the places are kept until {when(o.hold_expires_at)}; after that they go back on sale.</Note> : null}
      {o.practice_over ? <Note tone="warn">{onlyPractice(o.kind)}</Note> : null}
      {o.status === 'expired' || o.status === 'cancelled' ? <Note>this order was never paid for, so there are no tickets and nothing to refund.</Note> : null}

      <div className="bo-split">
        <div>
          <section className="bo-card">
            <h3>what was bought</h3>
            <div className="bo-lines">
              {o.lines.map(l => (
                <div key={l.id}>
                  <span><span className="strong">{l.name.en}</span> <span className="faint num">{l.qty} × {fmt(l.unit_price)}</span>{l.includes.length ? <span className="faint small" style={{ display: 'block' }}>comes with {l.includes.map(x => x.en).join(', ')}</span> : null}</span>
                  <span className="num">{fmt(l.total)}</span>
                </div>
              ))}
              {p.discount ? <div className="sum"><span>discount{o.promo_code ? <> · code <span className="mono">{o.promo_code}</span></> : null}</span><span className="num">−{fmt(p.discount)}</span></div> : null}
              {p.fees ? <div className="sum"><span>booking fees</span><span className="num">{fmt(p.fees)}</span></div> : null}
              {p.tax_mode !== 'none' && p.tax ? <div className="sum"><span>{p.tax_label.en || 'tax'} {(p.tax_rate_bps / 100).toString()}%{p.tax_mode === 'included' ? ' (inside the prices)' : ''}</span><span className="num">{p.tax_mode === 'included' ? `(${fmt(p.tax)})` : fmt(p.tax)}</span></div> : null}
              <div className="total"><span>total</span><span className="num">{fmt(p.total)}</span></div>
              {free ? <div className="sum"><span>given free of charge: nobody paid</span><span className="num">{fmt(0)}</span></div> : <div className="sum"><span>paid</span><span className="num">{fmt(o.paid)}</span></div>}
              {o.refunded && !free ? <div className="sum"><span>given back</span><span className="num">−{fmt(o.refunded)}</span></div> : null}
              {o.status === 'paid' && o.refunded && !free ? <div className="sum"><span>could still be refunded</span><span className="num">{fmt(o.refundable)}</span></div> : null}
            </div>
          </section>

          {o.tickets.length ? (
            <section className="bo-card">
              <h3>tickets</h3>
              <div className="bo-rows">
                {o.tickets.map(t => (
                  <div key={t.id}>
                    <div className="bo-two-line">
                      <span className="strong">{t.label.en}{t.admits > 1 ? ` · admits ${t.admits}` : ''}</span>
                      <small><span className="mono">{t.code}</span>{t.visit_date ? ` · ${day(t.visit_date)}${t.visit_time ? `, ${time(t.visit_time)}` : ''}` : ' · any open day'}</small>
                      {t.status === 'used' && t.used_at ? <small>let in {when(t.used_at)}{t.used_by ? <> by <span className="keep">{t.used_by}</span></> : null}</small> : null}
                    </div>
                    <Badge tone={t.status === 'valid' ? 'ok' : 'off'} line={t.status === 'void'}>{t.status === 'valid' ? 'valid' : t.status === 'used' ? 'used' : 'cancelled'}</Badge>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {o.packages.length ? (
            <section className="bo-card">
              <h3>photo packages</h3>
              <div className="bo-rows">
                {o.packages.map(k => (
                  <div key={k.id}>
                    <div className="bo-two-line"><span className="strong">{k.label.en}</span><small>{plural(k.prints, 'print')} each{k.digital ? ' · digital copy' : ''}</small></div>
                    {k.status === 'void' ? <Badge tone="off" line>cancelled</Badge> : <Badge tone={k.used >= k.qty ? 'off' : 'ok'}>{k.used} of {k.qty} used</Badge>}
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {o.voucher ? (
            <section className="bo-card">
              <h3>gift voucher</h3>
              <dl className="bo-facts">
                <dt>code</dt><dd className="mono">{o.voucher.code}</dd>
                <dt>worth</dt><dd className="num">{fmt(o.voucher.initial)} · {fmt(o.voucher.balance)} left</dd>
                <dt>for</dt><dd className="keep">{o.voucher.recipient_name}{o.voucher.recipient_email ? ` · ${o.voucher.recipient_email}` : ''}</dd>
                <dt>state</dt><dd>{o.voucher.status === 'active' ? 'can be spent' : 'cancelled'}</dd>
              </dl>
            </section>
          ) : null}

          <section className="bo-card">
            <h3>payments</h3>
            {o.payments.length ? (
              <div className="bo-rows">
                {o.payments.map(pay => (
                  <div key={pay.id}>
                    <div className="bo-two-line">
                      <span className="strong">{pay.provider === 'comp' ? pay.kind === 'refund' ? 'no money to give back: it was free of charge' : 'given free of charge'
                        : <>{pay.kind === 'refund' ? 'given back to' : pay.status === 'failed' ? 'not paid by' : 'paid by'} {provider(pay.provider)}{pay.reference ? <> <span className="mono faint">{pay.reference}</span></> : null}{pay.status === 'failed' ? ': it did not go through' : ''}</>}</span>
                      <small>{when(pay.at)} · {pay.by ? <>{pay.provider === 'comp' ? 'by' : pay.kind === 'refund' ? 'refunded by' : 'taken by'} <span className="keep">{pay.by}</span></> : pay.kind === 'refund' ? 'refunded automatically' : pay.status === 'failed' ? 'tried by the guest' : 'paid by the guest'}</small>
                      {pay.reason ? <small>why: <span className="keep">{pay.reason}</span></small> : null}
                    </div>
                    {pay.provider === 'comp' ? pay.kind === 'refund' ? null : <span className="muted small bo-nowrap">would have cost <span className="num">{fmt(pay.amount)}</span></span>
                      : <span className="num strong bo-nowrap">{pay.kind === 'refund' ? '−' : ''}{fmt(pay.amount)}</span>}
                  </div>
                ))}
              </div>
            ) : <p className="muted small">nothing has been paid.</p>}
          </section>
        </div>

        <div>
          <section className="bo-card">
            <h3>guest and visit</h3>
            <dl className="bo-facts">
              <dt>name</dt><dd className="keep">{o.buyer.name || '—'}</dd>
              <dt>email</dt><dd className="keep">{o.buyer.email || '—'}</dd>
              {o.buyer.phone ? <><dt>phone</dt><dd className="keep">{o.buyer.phone}</dd></> : null}
              <dt>language</dt><dd>{o.locale === 'es' ? 'spanish' : 'english'}</dd>
              <dt>exhibition</dt><dd><Link to={`/admin/runs/${o.run.id}`}>{o.run.name}</Link></dd>
              <dt>where</dt><dd>{o.run.venue}, {o.run.city}</dd>
              <dt>when</dt><dd>{o.visit_date ? <>{day(o.visit_date)}{o.visit_time ? ` at ${time(o.visit_time)}` : ''}</> : accessWords(o) || '—'}{o.moved ? ` · moved ${o.moved === 1 ? 'once' : `${o.moved} times`}` : ''}</dd>
              {o.places ? <><dt>people</dt><dd>{people(o.places)}</dd></> : null}
              <CameFrom orderId={o.id} />
            </dl>
          </section>

          <section className="bo-card">
            <h3>notes</h3>
            {o.notes ? <p className="bo-notes">{o.notes}</p> : null}
            <NoteBox order={o} onDone={set} />
          </section>

          <section className="bo-card">
            <h3>emails</h3>
            {o.emails.length ? (
              <div className="bo-rows">
                {o.emails.map(m => {
                  const now = mailState(m, me.mail, o.run.timezone)
                  return (
                    <Link key={m.id} to={`/admin/emails/${m.id}`}>
                      <div className="bo-two-line"><span className="strong">{emailKind(m.kind)}</span><small><span className="keep">{m.to_email}</span> · {when(m.created_at)}{now.next ? ` · ${now.next}` : ''}</small></div>
                      <Status of={now} />
                    </Link>
                  )
                })}
              </div>
            ) : <p className="muted small">no email has been written for this order.</p>}
          </section>

          <section className="bo-card">
            <h3>what happened</h3>
            {o.activity.length ? (
              <ul className="bo-log">
                {o.activity.map(a => (
                  <li key={a.id}>
                    <span><span className="strong">{actionWords(a.action)}</span> <span className="faint">· <span className="keep">{a.actor}</span> · {when(a.at)}</span></span>
                    <Detail action={a.action} detail={a.detail} currency={o.currency} skip={['number']} />
                  </li>
                ))}
              </ul>
            ) : <p className="muted small">nothing yet.</p>}
          </section>
        </div>
      </div>

      <ResendDialog order={o} mail={me.mail} open={open === 'resend'} onClose={close} onDone={set} />
      <MoveDialog order={o} mail={me.mail} open={open === 'move'} onClose={close} onDone={set} />
      {/* closed without an answer, the money may have gone back all the same: look at the order again */}
      <RefundDialog order={o} mail={me.mail} open={open === 'refund'} onClose={() => { close(); reload() }} onDone={set} />
    </Page>
  )
}
