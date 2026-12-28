import type { SaleDone } from '../../../shared/api-staff'
import { Button, Icon, Note, Qr } from '../../ui/kit'
import { en, OrderPrint, orderLink, ticketLink, wayWords, whenWords, type Money } from './parts'

/** the sale went through: the tickets as QR codes, what to hand back, and one button for the next guest */
export function Done({ done, money, today, onNext }: { done: SaleDone; money: Money; today: string; onNext: () => void }) {
  const o = done.order, v = o.view
  const charges = o.payments.filter(p => p.kind === 'charge')
  const sentTo = (kind: string) => o.emails.find(m => m.kind === kind)?.to
  const mails = [
    sentTo('confirmation') ? [v.kind === 'photos' ? 'receipt emailed to' : 'tickets emailed to', sentTo('confirmation')!] : null,
    sentTo('voucher') ? ['voucher emailed to', sentTo('voucher')!] : null,
    sentTo('voucher_receipt') ? ['receipt emailed to', sentTo('voucher_receipt')!] : null,
  ].filter((m): m is string[] => !!m)
  const live = o.tickets.filter(t => t.status !== 'void')
  return (
    <>
      <main className="staff-bo-main staff-sell-done no-print">
        <section className="card pad staff-sell-done-head">
          <div className="staff-sell-done-mark"><Icon name="check" size={32} /></div>
          <div className="grow stack" style={{ gap: 4 }}>
            <h2>{done.repeat ? 'already sold' : 'sold'} · order <span className="mono">{v.number}</span></h2>
            <p className="muted">
              <span className="num">{money(v.pricing.total)}</span>
              {charges.length ? <> · {charges.map(p => `${charges.length > 1 ? money(p.amount) + ' ' : ''}${wayWords(p.provider)}`).join(' + ')}</> : null}
            </p>
            {mails.map(([words, to]) => <p key={words + to} className="row" style={{ gap: 8 }}><Icon name="mail" size={18} /><span>{words} <span className="keep strong">{to}</span></span></p>)}
            {!mails.length && v.kind !== 'photos' ? <p className="small muted">no email given: print {v.kind === 'voucher' ? 'the voucher' : 'the tickets'}, or let the guest take a picture of {v.kind === 'voucher' ? 'the code' : 'the codes'}.</p> : null}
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
          <Note>photos paid for: {v.packages.map(p => `${p.qty} × ${en(p.label)}`).join(', ')}. the photo booth scans any of these tickets.</Note>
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
