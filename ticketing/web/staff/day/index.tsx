import { useEffect, useRef, useState } from 'react'
import type { DayTotals, TenderTotal } from '../../../shared/api-staff'
import { longDate } from '../../../shared/format'
import { api, qs } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Button, Failed, Loading, Note } from '../../ui/kit'
import type { StaffAreaProps } from '../types'
import { addDays, at, Bar, channelWords, en, moneyFor, wayWords, type Money } from '../sell/parts'
import './day.css'

// The day's totals for one exhibition: what was taken and how it was paid, for cashing up at the end of a shift.
// Every figure comes from the server; the print layout is the same figures in black on white.

/** ways of paying that are always worth a line, used or not; the others only show once they have been used */
const ALWAYS = ['cash', 'card_terminal', 'voucher', 'comp']
/** what was given free of charge is no money: how many orders, and what they would have cost */
const worthWords = (w: TenderTotal, money: Money): string => `${w.in_count} ${w.in_count === 1 ? 'order' : 'orders'}, would have cost ${money(w.worth!)}`

export default function Day({ me, run, onExit }: StaffAreaProps) {
  // no date = today, as the venue's own clock has it (a tablet left on overnight still opens on the right day)
  const [date, setDate] = useState<string | undefined>()
  const totals = useLoad(() => api.get<DayTotals>(`/api/staff/runs/${run.id}/totals${qs({ date })}`), [run.id, date])
  const today = useRef(run.today)
  const t = totals.data
  if (t && date === undefined) today.current = t.date
  // sales keep coming in while this is open
  useEffect(() => { const id = setInterval(totals.reload, 60_000); return () => clearInterval(id) }, [totals.reload])

  const shown = t?.date ?? date ?? today.current
  const isToday = shown === today.current
  const go = (next: string) => setDate(next >= today.current ? undefined : next)
  // figures that could not be asked for again are figures of before: they stay in view, dimmed and not to be printed, until new ones come
  const missed = useRef<DayTotals>()
  if (totals.error) missed.current = t
  const stale = !!t && (missed.current === t || (date !== undefined && t.date !== date))
  return (
    <div className="staff-bo staff-day">
      <Bar title={isToday ? "today's totals" : "a day's totals"} short={run.short} onBack={onExit} />
      <main className="staff-bo-main stack no-print" style={{ gap: 16 }}>
        <div className="staff-day-controls">
          <Button icon="chevron-left" aria-label="the day before" onClick={() => go(addDays(shown, -1))} />
          <label className="staff-day-date">
            <span className="sr">date</span>
            <input type="date" className="input" value={shown} max={today.current} onChange={e => { if (e.target.value) go(e.target.value) }} />
          </label>
          <Button icon="chevron-right" aria-label="the day after" disabled={isToday} onClick={() => go(addDays(shown, 1))} />
          {!isToday ? <Button onClick={() => setDate(undefined)}>today</Button> : null}
          <span className="grow" />
          <Button variant="primary" icon="print" disabled={!t || stale} onClick={() => window.print()}>print</Button>
        </div>
        {totals.error && t ? <Note tone="bad"><div className="row between wrapping"><span>{totals.error.message}</span><Button size="small" onClick={totals.reload}>try again</Button></div></Note> : null}
        {!t ? (totals.error ? <Failed error={totals.error} retry={totals.reload} /> : <Loading />) : (
          <div className="stack" style={{ gap: 16, ...(stale ? { opacity: .4 } : {}) }} aria-busy={stale || undefined}>
            <h2 className="staff-day-h">{longDate(t.date, 'en')}{t.date === today.current ? <span className="muted"> · so far</span> : null}</h2>
            <Figures t={t} money={moneyFor(t.currency, t.country)} practice={me.practice} />
          </div>
        )}
      </main>
      {t && !stale ? <DayPrint t={t} money={moneyFor(t.currency, t.country)} run={run.name} venue={`${run.venue} · ${run.city}`} by={me.name} practice={me.practice} /> : null}
    </div>
  )
}

const usedWays = (t: DayTotals, practice: boolean): TenderTotal[] => t.tenders.filter(w => ALWAYS.includes(w.provider) || (practice && w.provider === 'practice') || w.in_count > 0 || w.refund_count > 0)
const dash = (n: number, money: Money, minus = false): string => (n ? (minus ? '−' : '') + money(n) : '—')
/** "11 tickets, 2 cancelled since · 12 people": tickets count as sold even when cancelled later, people only for the ones still good */
function soldWords(t: DayTotals): string {
  const cancelled = t.ticket_types.reduce((n, x) => n + x.cancelled, 0)
  return `${t.tickets} ${t.tickets === 1 ? 'ticket' : 'tickets'}${cancelled ? `, ${cancelled} cancelled since` : ''} · ${t.people} ${t.people === 1 ? 'person' : 'people'}`
}

function Figures({ t, money, practice }: { t: DayTotals; money: Money; practice: boolean }) {
  const cash = t.tenders.find(w => w.provider === 'cash')
  const ways = usedWays(t, practice)
  return (
    <>
      <section className="staff-day-tiles">
        <div className="card staff-day-tile">
          <span className="eyebrow">money taken</span>
          <strong className="num">{money(t.money.net)}</strong>
          <span className="small muted num">{money(t.money.in)} in{t.money.refunds ? ` · ${money(t.money.refunds)} given back` : ''}</span>
        </div>
        <div className="card staff-day-tile">
          <span className="eyebrow">cash to count</span>
          <strong className="num">{money(cash?.net ?? 0)}</strong>
          <span className="small muted num">{money(cash?.in ?? 0)} in{cash?.refunds ? ` · ${money(cash.refunds)} handed back` : ''}</span>
        </div>
        <div className="card staff-day-tile">
          <span className="eyebrow">orders</span>
          <strong className="num">{t.orders}</strong>
          <span className="small muted">{soldWords(t)}</span>
        </div>
      </section>

      <section className="card pad stack">
        <h3 className="staff-bo-h">by way of paying</h3>
        <div className="scroll-x">
          <table className="table staff-day-table">
            <thead><tr><th>way</th><th className="right">payments</th><th className="right">in</th><th className="right">given back</th><th className="right">left</th></tr></thead>
            <tbody>
              {ways.map(w => w.worth ? (
                <tr key={w.provider}><td className="strong">{wayWords(w.provider)}</td><td className="right muted" colSpan={4}>{worthWords(w, money)}</td></tr>
              ) : (
                <tr key={w.provider}>
                  <td className="strong">{wayWords(w.provider)}</td>
                  <td className="right num muted">{w.in_count || '—'}</td>
                  <td className="right num">{dash(w.in, money)}</td>
                  <td className="right num">{dash(w.refunds, money, true)}{w.refund_count > 1 ? <span className="muted"> ({w.refund_count})</span> : null}</td>
                  <td className="right num strong">{money(w.net)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr><td className="strong">money taken</td><td /><td className="right num">{dash(t.money.in, money)}</td><td className="right num">{dash(t.money.refunds, money, true)}</td><td className="right num strong">{money(t.money.net)}</td></tr>
              <tr><td className="muted">with gift vouchers</td><td /><td className="right num muted">{dash(t.in, money)}</td><td className="right num muted">{dash(t.refunds, money, true)}</td><td className="right num muted">{money(t.net)}</td></tr>
            </tfoot>
          </table>
        </div>
        <p className="small faint">money taken is cash, the card machine{practice ? ', the practice card' : ''} and invoices. a gift voucher being spent was paid for when it was bought, and free of charge is no money.</p>
      </section>

      <div className="staff-day-cols">
        <section className="card pad stack">
          <h3 className="staff-bo-h">tickets sold</h3>
          {t.ticket_types.length ? (
            <table className="table staff-day-table">
              <thead><tr><th>ticket</th><th className="right">sold</th><th className="right">cancelled since</th></tr></thead>
              <tbody>{t.ticket_types.map((x, i) => <tr key={i}><td className="strong">{en(x.name)}</td><td className="right num">{x.sold}</td><td className="right num muted">{x.cancelled || '—'}</td></tr>)}</tbody>
              <tfoot><tr><td className="strong">all tickets</td><td className="right num strong">{t.tickets}</td><td className="right num muted">{t.ticket_types.reduce((n, x) => n + x.cancelled, 0) || '—'}</td></tr></tfoot>
            </table>
          ) : <p className="muted">no tickets sold.</p>}
        </section>

        <section className="card pad stack">
          <h3 className="staff-bo-h">where it was sold</h3>
          {t.channels.length ? (
            <table className="table staff-day-table">
              <thead><tr><th>place</th><th className="right">orders</th><th className="right">tickets</th><th className="right">value</th></tr></thead>
              <tbody>{t.channels.map(c => <tr key={c.channel}><td className="strong">{channelWords(c.channel)}</td><td className="right num">{c.orders}</td><td className="right num">{c.tickets}</td><td className="right num">{money(c.value)}</td></tr>)}</tbody>
            </table>
          ) : <p className="muted">nothing sold.</p>}
        </section>

        {t.addons.length ? (
          <section className="card pad stack">
            <h3 className="staff-bo-h">photos and extras</h3>
            <table className="table staff-day-table">
              <thead><tr><th>extra</th><th className="right">sold</th><th className="right">value</th></tr></thead>
              <tbody>{t.addons.map((a, i) => <tr key={i}><td className="strong">{en(a.name)}</td><td className="right num">{a.qty}</td><td className="right num">{money(a.value)}</td></tr>)}</tbody>
            </table>
          </section>
        ) : null}

        {t.vouchers_sold.count ? (
          <section className="card pad stack">
            <h3 className="staff-bo-h">gift vouchers sold</h3>
            <p><span className="num strong">{t.vouchers_sold.count}</span> {t.vouchers_sold.count === 1 ? 'voucher' : 'vouchers'} · <span className="num strong">{money(t.vouchers_sold.value)}</span></p>
          </section>
        ) : null}
      </div>
      <p className="small faint">the venue's own day, {at(t.from, t.timezone)} to {at(t.to, t.timezone)} ({t.timezone}). money counts on the day it changed hands; orders and tickets on the day they were paid for.</p>
    </>
  )
}

/** the end-of-shift sheet: the same figures on paper, with room to sign */
function DayPrint({ t, money, run, venue, by, practice }: { t: DayTotals; money: Money; run: string; venue: string; by: string; practice: boolean }) {
  const ways = usedWays(t, practice)
  const cash = t.tenders.find(w => w.provider === 'cash')
  return (
    <section className="staff-bo-print">
      <header className="staff-bo-print-head">
        <div>
          <h1>{run}</h1>
          <p>{venue}</p>
          <p>totals for {longDate(t.date, 'en')}</p>
        </div>
        <div className="staff-bo-print-order">
          <p>printed {at(new Date().toISOString(), t.timezone)}</p>
          <p>by <span className="keep">{by}</span></p>
        </div>
      </header>

      <h2>by way of paying</h2>
      <table>
        <thead><tr><th>way</th><th className="right">payments</th><th className="right">in</th><th className="right">given back</th><th className="right">left</th></tr></thead>
        <tbody>
          {ways.map(w => w.worth ? <tr key={w.provider}><td>{wayWords(w.provider)}</td><td className="right" colSpan={4}>{worthWords(w, money)}</td></tr> : <tr key={w.provider}><td>{wayWords(w.provider)}</td><td className="right">{w.in_count}</td><td className="right num">{money(w.in)}</td><td className="right num">{money(w.refunds)}</td><td className="right num">{money(w.net)}</td></tr>)}
        </tbody>
        <tfoot>
          <tr><td>money taken</td><td /><td className="right num">{money(t.money.in)}</td><td className="right num">{money(t.money.refunds)}</td><td className="right num">{money(t.money.net)}</td></tr>
        </tfoot>
      </table>
      <p>cash to count: <strong className="num">{money(cash?.net ?? 0)}</strong> · counted: ______________ · difference: ______________</p>

      <h2>sold</h2>
      <p>{t.orders} {t.orders === 1 ? 'order' : 'orders'} · {soldWords(t)}</p>
      {t.ticket_types.length ? (
        <table>
          <thead><tr><th>ticket</th><th className="right">sold</th><th className="right">cancelled since</th></tr></thead>
          <tbody>{t.ticket_types.map((x, i) => <tr key={i}><td>{en(x.name)}</td><td className="right">{x.sold}</td><td className="right">{x.cancelled}</td></tr>)}</tbody>
        </table>
      ) : null}
      {t.channels.length ? (
        <table>
          <thead><tr><th>place</th><th className="right">orders</th><th className="right">tickets</th><th className="right">value</th></tr></thead>
          <tbody>{t.channels.map(c => <tr key={c.channel}><td>{channelWords(c.channel)}</td><td className="right">{c.orders}</td><td className="right">{c.tickets}</td><td className="right num">{money(c.value)}</td></tr>)}</tbody>
        </table>
      ) : null}
      {t.addons.length ? (
        <table>
          <thead><tr><th>extra</th><th className="right">sold</th><th className="right">value</th></tr></thead>
          <tbody>{t.addons.map((a, i) => <tr key={i}><td>{en(a.name)}</td><td className="right">{a.qty}</td><td className="right num">{money(a.value)}</td></tr>)}</tbody>
        </table>
      ) : null}
      {t.vouchers_sold.count ? <p className="num">gift vouchers sold: {t.vouchers_sold.count} · {money(t.vouchers_sold.value)}</p> : null}

      <p className="staff-bo-print-note">the venue's own day, {at(t.from, t.timezone)} to {at(t.to, t.timezone)} ({t.timezone}). money counts on the day it changed hands; orders and tickets on the day they were paid for.{practice ? ' practice mode: none of this is real money.' : ''}</p>
      <div className="staff-bo-print-sign"><span>counted by</span><span>checked by</span></div>
    </section>
  )
}
