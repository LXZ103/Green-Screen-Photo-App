import type { SaleDone } from '../../../shared/api-staff'
import { mailWords } from '../../lib/mail'
import { Button, Icon, Note, Qr, Safely } from '../../ui/kit'
import { Heard } from './Heard'
import { en, OrderPrint, orderLink, ticketLink, wayWords, whenWords, type Money } from './parts'

/** the sale went through: the tickets as QR codes, what to hand back, and one button for the next guest */
export function Done({ done, money, mail, today, onNext }: { done: SaleDone; money: Money; mail: boolean; today: string; onNext: () => void }) {
  const o = done.order, v = o.view
  const charges = o.payments.filter(p => p.kind === 'charge')
  /** what was written to whom, and what has become of it */
  const mails = [{ kind: 'confirmation', what: v.kind === 'photos' ? 'receipt' : 'tickets' }, { kind: 'voucher', what: 'voucher' }, { kind: 'voucher_receipt', what: 'receipt' }].flatMap(({ kind, what }) => {
    const m = o.emails.find(e => e.kind === kind)
    return m ? [{ kind, what, to: m.to, now: mailWords(m, mail, o.run.timezone) }] : []
  })
  /** the guest has nothing in their inbox to show at the door */
  const paper = v.kind !== 'photos' && !mails.some(m => m.kind !== 'voucher_receipt' && m.now === 'sent')
  const live = o.tickets.filter(t => t.status !== 'void')
  return (
    <>
      <main className="staff-bo-main staff-sell-done no-print">
        <section className="card pad staff-sell-done-head">
          <div className="staff-sell-done-mark"><Icon name="check" size={32} /></div>
          <div className="grow stack" style={{ gap: 4 }}>
            <h2>{done.repeat ? 'already sold' : 'sold'} · order <span className="mono">{v.number}</span></h2>
            <p className="muted num">
              {money(v.pricing.total)}
              {charges.length ? <> · {charges.map(p => `${charges.length > 1 ? money(p.amount) + ' ' : ''}${wayWords(p.provider)}`).join(' + ')}</> : null}
            </p>
            {mails.map(m => <p key={m.kind} className="row" style={{ gap: 8 }}><Icon name="mail" size={18} /><span>{m.what} {m.now === 'sent' ? 'emailed to' : 'for'} <span className="keep strong">{m.to}</span>{m.now === 'sent' ? '' : `: ${m.now}`}</span></p>)}
            {paper ? <p className="small muted">{mails.length ? '' : 'no email given: '}print {v.kind === 'voucher' ? 'the voucher' : 'the tickets'}, or let the guest take a picture of {v.kind === 'voucher' ? 'the code' : 'the codes'}.</p> : null}
          </div>
          <div className="staff-sell-done-actions">
            <Button icon="print" onClick={() => window.print()}>print</Button>
            <Button variant="primary" size="big" autoFocus onClick={onNext}>next guest</Button>
          </div>
        </section>

        {done.change > 0 ? (
          <section className="staff-sell-change on big">
            <span>change to give back</span>
            <strong className="num">{money(done.change)}</strong>
          </section>
        ) : null}
        {done.repeat ? <Note tone="warn">this sale had already gone through: it was not taken twice.</Note> : null}
        {/* asked about a visit, so not of somebody who buys a gift. The desk goes on without it */}
        {v.kind === 'voucher' ? null : <Safely instead={null}><Heard token={v.token} /></Safely>}

        {live.length ? (
          <section className="staff-sell-tickets" aria-label="tickets">
            {live.map((t, i) => (
              <article key={t.id} className="card staff-sell-ticket">
                <Qr value={ticketLink(t.code)} size={164} label={`ticket ${i + 1}: ${en(t.label)}`} />
                <div className="stack" style={{ gap: 2 }}>
                  <span className="strong">{en(t.label)}</span>
                  <span className="small muted">{t.admits > 1 ? `admits ${t.admits} · ` : ''}{whenWords(t.access, t.visit_date, t.visit_time, today)}</span>
                  <span className="mono tiny faint">{t.code}</span>
                </div>
              </article>
            ))}
          </section>
        ) : null}

        {v.kind === 'photos' ? (
          <section className="card pad staff-sell-photo">
            <Qr value={orderLink(v.token)} size={220} label="the code the photo booth scans" />
            <div className="stack" style={{ gap: 6 }}>
              <h3>the photo booth scans this code</h3>
              <p className="muted">show it at the booth, on this screen or printed.</p>
              {v.packages.map(p => <p key={p.id}><span className="num strong">{p.qty}</span> × {en(p.label)}</p>)}
            </div>
          </section>
        ) : v.packages.length ? (
          <Note>photos paid for: {v.packages.map(p => `${p.qty} × ${en(p.label)}`).join(', ')}. the photo booth scans {v.tickets.length === 1 ? 'this ticket' : 'any of these tickets'}.</Note>
        ) : null}

        {v.voucher ? (
          <section className="card pad stack staff-sell-gift">
            <span className="eyebrow">gift voucher · {money(v.voucher.initial)}</span>
            <span className="mono staff-sell-gift-code">{v.voucher.code}</span>
            <p className="muted">the guest gives this code when booking online or here at the box office.{v.voucher.recipient_name ? <> it is for <span className="keep">{v.voucher.recipient_name}</span>.</> : null}</p>
          </section>
        ) : null}
      </main>
      <OrderPrint order={o} money={money} />
    </>
  )
}
