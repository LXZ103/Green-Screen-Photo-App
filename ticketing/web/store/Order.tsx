import { useContext, useEffect, useRef, useState } from 'react'
import type { DayView, OrderView, RunDetail, TicketView } from '../../shared/api'
import { guestMoment, wholeAddress } from '../../shared/format'
import type { Key } from '../../shared/i18n/index'
import { api, qs } from '../lib/api'
import { useAction, useLoad, useNow } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { Link, navigate } from '../lib/router'
import { Badge, Button, Failed, Icon, Note, Qr, Safely, Sheet, TextInput, useToast } from '../ui/kit'
import { DayWait, dayOver, MonthCalendar, SlotPicker } from './Calendar'
import { finish, overForGood, shares, startAgain } from './cart'
import { Heard } from './Heard'
import { OnNews } from './NewsTick'
import { ConfigState, Example, Fact, Loading, Message, Num, Picture, PriceSummary, tint, Title, useConfig, useErrorText, useNoMail, useTitle } from './parts'
import { afterPaying } from './trackers'

// An order's own page. While it is unpaid this is where the guest pays; afterwards it is where their tickets live.

/** how long tickets may wait for the store's settings before they are shown all the same */
const SETTINGS_MS = 2000
/**
 * A sale may have to be told on a page of its own before its tickets are shown (trackers.ts). True: show them now, which is at once while no tracker is set up.
 * Once they are on the screen the page is never left for this any more.
 */
function useTicketsNow(order: OrderView | undefined): boolean {
  const config = useConfig(), { here } = useContext(ConfigState)
  const paid = order?.status === 'paid' && !order.practice_over
  const nobody = here && !config.privacy.stats && !config.privacy.ads.length
  const [now, setNow] = useState(false)
  useEffect(() => {
    if (!order || !paid || now) return
    if (nobody) return setNow(true)
    if (!here) { const id = setTimeout(() => setNow(true), SETTINGS_MS); return () => clearTimeout(id) }
    let live = true
    // the page was left, and the guest stepped back to it
    const back = (e: PageTransitionEvent) => { if (e.persisted) setNow(true) }
    window.addEventListener('pageshow', back)
    void afterPaying(order, config).catch(() => false).then(leaving => { if (live && !leaving) setNow(true) })
    return () => { live = false; window.removeEventListener('pageshow', back) }
  }, [paid, here, nobody])   // eslint-disable-line react-hooks/exhaustive-deps
  return nobody || now
}

export default function Order({ token }: { token: string }) {
  const { t, suggest } = useI18n()
  const errorText = useErrorText(), noMail = useNoMail()
  const load = useLoad(() => api.get<OrderView>(`/api/orders/${encodeURIComponent(token)}`), [token])
  const order = load.data
  useTitle(order ? `${order.run.short} · ${order.number}` : undefined)
  useEffect(() => { if (order) suggest(order.locale) }, [order, suggest])
  useEffect(() => { if (order?.status === 'paid') finish(order) }, [order])
  // after the line above: whoever tells the sale looks first whether a name still lies in this tab's basket
  const show = useTicketsNow(order)
  if (load.error && !order) {
    if (load.error.status === 404) return <Message icon="search" title={t('order.missing')}><p className="muted">{t(noMail ? 'missing.text' : 'order.missingText')}</p><Link to="/find" className="btn">{t('footer.find')}</Link></Message>
    return <Failed error={new Error(errorText(load.error))} retry={load.reload} label={t('common.tryAgain')} />
  }
  if (!order) return <Loading />
  if (order.status === 'pending') return <Pay order={order} onChange={load.set} />
  if (order.status === 'paid' && !order.practice_over) return show ? <Paid order={order} onChange={load.set} /> : <Loading />
  return <Closed order={order} />
}

/** "Friday 15 January 2027 · 2:30 pm", "any day until …", or nothing for a gift voucher */
export function useWhen(order: OrderView): string {
  const { t, date, time } = useI18n()
  if (order.access === 'open') return t('pass.anyDay')
  if (!order.visit_date) return ''
  return `${date(order.visit_date, 'long')}${order.visit_time ? ` · ${time(order.visit_time)}` : order.access === 'day' ? ` · ${t('access.day')}` : ''}`
}

function Head({ order, eyebrow, title, wide, children }: { order: OrderView; eyebrow: string; title: string; wide?: boolean; children?: React.ReactNode }) {
  return (
    <header className="store-order-head" style={tint(order.run.tint)}>
      <div className="store-order-pic no-print"><Picture src={order.run.art.hero} eager /></div>
      <div className={`${wide ? 'store-order-wide narrow-pad' : 'narrow'} store-order-head-in`}>
        <span className="eyebrow">{eyebrow}</span>
        <Title>{title}</Title>
        {children}
        <Example run={order.run} />
      </div>
    </header>
  )
}

// ---- paying ----

/** the place the tickets are for. A gift voucher can be spent in more than one */
const Where = ({ order }: { order: OrderView }) => (order.kind === 'voucher' ? null : <div className="store-facts"><Fact icon="pin">{order.run.venue.name} · {order.run.venue.city}</Fact></div>)

function Pay({ order, onChange }: { order: OrderView; onChange: (o: OrderView) => void }) {
  const { t, tx, money } = useI18n()
  const errorText = useErrorText()
  // the time left is counted by the server's clock: the one on a phone may be minutes off
  const [ahead] = useState(() => Date.now() - Date.parse(order.now))
  const now = useNow(1000) - ahead
  const when = useWhen(order)
  const m = (amount: number) => money(amount, order.currency, order.run.venue.country)
  const [codes, setCodes] = useState<{ code: string; balance: number }[]>([])
  const [draft, setDraft] = useState('')
  const [asking, setAsking] = useState(false)

  const total = order.pricing.total
  const covered = Math.min(total, codes.reduce((sum, c) => sum + c.balance, 0))
  const due = total - covered
  const msLeft = order.hold_expires_at ? new Date(order.hold_expires_at).getTime() - now : 0
  const clock = `${Math.floor(Math.max(0, msLeft) / 60000)}:${String(Math.floor((Math.max(0, msLeft) % 60000) / 1000)).padStart(2, '0')}`
  const holds = order.kind !== 'voucher'

  const check = useAction(async () => {
    const code = draft.trim().toUpperCase()
    if (!code) return
    if (!codes.some(c => c.code === code)) {
      const v = await api.post<{ code: string; currency: string; balance: number }>('/api/vouchers/check', { code, currency: order.currency })
      setCodes(list => (list.some(c => c.code === v.code) ? list : [...list, { code: v.code, balance: v.balance }]))
    }
    setDraft('')
  })
  const pay = useAction(async (outcome: 'approve' | 'decline') => {
    onChange(await api.post<OrderView>(`/api/orders/${order.token}/pay`, { outcome, ...(codes.length ? { vouchers: codes.map(c => c.code) } : {}) }))
    window.scrollTo(0, 0)
  })
  const cancel = useAction(async () => {
    await api.post(`/api/orders/${order.token}/cancel`)
    finish(order)
    navigate(order.kind === 'voucher' ? `/e/${order.run.slug}/gift` : `/e/${order.run.slug}/book`)
  })
  const again = useAction(async () => navigate(await startAgain(order)))
  const lost = !!pay.error && overForGood(pay.error)
  // the pay button is gone, and the focus with it: it goes on to the words that say why
  const why = useRef<HTMLDivElement>(null)
  useEffect(() => { if (lost) why.current?.focus() }, [lost])

  return (
    <div className="store-order">
      <Head order={order} eyebrow={order.run.short} title={t('pay.title')}>
        {when ? <p className="store-order-when">{when}</p> : null}
        <Where order={order} />
      </Head>
      <div className="narrow stack store-order-body">
        {holds && !lost ? (
          msLeft > 0
            ? <Note tone={msLeft < 120000 ? 'warn' : undefined}><span className="row" style={{ gap: 8 }}><Icon name="clock" size={18} /><span>{t('pay.holding')} <b className="num">{clock}</b></span></span></Note>
            : <Note tone="warn">{t('pay.holdOver')}</Note>
        ) : null}

        <section className="card pad stack">
          <div className="row between">
            <span className="strong">{order.run.name}</span>
            <span className="mono small faint keep-line">{order.number}</span>
          </div>
          <PriceSummary pricing={order.pricing} country={order.run.venue.country} />
          {shares(total, codes).map(c => (
            <div key={c.code} className="store-sum code">
              <span>
                <Icon name="gift" size={16} /> <span className="mono">{c.code}</span> <button type="button" className="link small" onClick={() => setCodes(list => list.filter(x => x.code !== c.code))}>{t('common.remove')}</button>
                {c.stays > 0 ? <small className="store-sum-with">{tx('pay.voucherStays', { amount: <Num>{m(c.stays)}</Num> })}</small> : null}
              </span>
              <span className="num">−{m(c.takes)}</span>
            </div>
          ))}
          {codes.length ? <div className="store-sum total"><span>{t('pay.due')}</span><span className="num">{m(due)}</span></div> : null}
        </section>

        {order.kind !== 'voucher' && total > 0 ? (
          asking ? (
            <form className="stack" style={{ gap: 8 }} onSubmit={e => { e.preventDefault(); void check.run() }}>
              <div className="row">
                <TextInput className="grow keep" autoFocus aria-label={t('pay.voucherCode')} placeholder="GIFT-XXXX-XXXX-XXXX" value={draft} onChange={e => { setDraft(e.target.value); check.clear() }} autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={40} />
                <Button type="submit" busy={check.busy} disabled={!draft.trim()}>{t('pay.voucherUse')}</Button>
              </div>
              {check.error ? <p className="small store-bad">{errorText(check.error)}</p> : null}
            </form>
          ) : <div><button type="button" className="link" onClick={() => setAsking(true)}>{t('pay.voucherAsk')}</button></div>
        ) : null}

        {/* without practice mode no card can be charged yet; an order with nothing left to pay does not need one */}
        {order.practice || due === 0 || lost ? (
          <section className="card pad stack store-paybox">
            {order.practice ? <div className="row" style={{ gap: 10 }}><Icon name="card" /><span className="strong">{t('pay.practiceCard')}</span></div> : null}
            {order.practice && due > 0 && !lost ? <p className="muted small">{t('pay.practiceText')}</p> : null}
            {pay.error ? <div ref={why} tabIndex={-1}><Note tone="bad">{errorText(pay.error, lost ? 'pay.over' : undefined)}</Note></div> : null}
            {lost ? (
              <>
                <p className="muted small">{t(order.kind === 'voucher' ? 'closed.cancelledText' : 'pay.overText')}</p>
                <Button variant="primary" size="big" block busy={again.busy} onClick={() => void again.run()}>{t('pay.chooseAgain')}</Button>
                {again.error ? <Note tone="bad">{errorText(again.error)}</Note> : null}
              </>
            ) : (
              <>
                <Button variant="primary" size="big" block busy={pay.busy} onClick={() => void pay.run('approve')}>{due > 0 ? <span>{tx('pay.pay', { amount: <Num>{m(due)}</Num> })}</span> : t('pay.complete')}</Button>
                {due > 0 ? <div className="center-text"><button type="button" className="link small" disabled={pay.busy} onClick={() => void pay.run('decline')}>{t('pay.tryDecline')}</button></div> : null}
              </>
            )}
          </section>
        ) : <Note tone="warn">{t('err.no_payments')}</Note>}

        <div className="center-text">
          <button type="button" className="link small" disabled={cancel.busy} onClick={() => void cancel.run()}>{t('pay.cancel')}</button>
          {cancel.error ? <p className="small store-bad">{errorText(cancel.error)}</p> : null}
        </div>
      </div>
    </div>
  )
}

// ---- the tickets ----

/** one ticket: what is shown at the door */
export function Pass({ ticket, run, count }: { ticket: TicketView; run: OrderView['run']; count?: string }) {
  const { t, tl, date, time, locale } = useI18n()
  const when = ticket.access === 'open' ? t('pass.anyDay') : ticket.visit_date ? `${date(ticket.visit_date, 'long')}${ticket.visit_time ? ` · ${time(ticket.visit_time)}` : ''}` : ''
  return (
    <div className={`store-pass ${ticket.status}`} style={tint(run.tint)}>
      <div className="store-pass-top">
        <span className="row between"><span className="eyebrow">{run.short}</span>{count ? <span className="faint tiny num">{count}</span> : null}</span>
        <span className="store-pass-label">{tl(ticket.label)}</span>
        {ticket.admits > 1 ? <span><Badge>{t('book.admits', { n: ticket.admits })}</Badge></span> : null}
      </div>
      <div className="store-pass-qr">
        <Qr value={`${location.origin}/t/${ticket.code}`} size={220} label={t('pass.qr')} />
        {ticket.status !== 'valid' ? <span className="store-pass-stamp">{t(ticket.status === 'used' ? 'pass.used' : 'pass.void')}</span> : null}
      </div>
      <div className="store-pass-info">
        {when ? <span className="strong">{when}</span> : null}
        <span className="muted small">{run.venue.name} · {run.venue.city}</span>
        <span className="mono small faint">{ticket.code}</span>
        {ticket.status === 'used' && ticket.used_at ? <span className="small"><Badge tone="off">{t('pass.usedAt', { when: guestMoment(ticket.used_at, run.venue.timezone, locale) })}</Badge></span> : null}
        {ticket.status === 'void' ? <span className="small"><Badge tone="bad">{t('pass.voidText')}</Badge></span> : null}
      </div>
    </div>
  )
}

const PROVIDER: Record<string, Key> = { practice: 'by.practice', cash: 'by.cash', card_terminal: 'by.card', voucher: 'by.voucher', comp: 'by.comp', invoice: 'by.invoice' }

function Paid({ order, onChange }: { order: OrderView; onChange: (o: OrderView) => void }) {
  const { t, tx, n, tl, money, locale } = useI18n()
  const errorText = useErrorText(), noMail = useNoMail()
  const say = useToast()
  const when = useWhen(order)
  const m = (amount: number) => money(amount, order.currency, order.run.venue.country)
  const [moving, setMoving] = useState(false)
  const [seen, setSeen] = useState(0)
  const strip = useRef<HTMLDivElement>(null)
  const resend = useAction(async () => {
    const o = await api.post<OrderView>(`/api/orders/${order.token}/resend`)
    onChange(o)
    say(o.mailed ? t('paid.resent', { email: o.buyer.email ?? '' }) : noMail ?? t('paid.noMail'))
  })
  useEffect(() => { if (resend.error) say(errorText(resend.error), true) }, [resend.error])   // eslint-disable-line react-hooks/exhaustive-deps

  const live = order.tickets.filter(tk => tk.status !== 'void')
  const tickets = live.length ? live : order.tickets
  const onScroll = () => {
    const el = strip.current
    if (!el || !el.firstElementChild) return
    const step = (el.firstElementChild as HTMLElement).offsetWidth + 14
    setSeen(Math.max(0, Math.min(tickets.length - 1, Math.round(el.scrollLeft / step))))
  }
  const v = order.voucher

  return (
    <div className="store-order">
      <Head order={order} wide eyebrow={order.kind === 'voucher' ? t('gift.voucher') : order.run.short}
        title={order.kind === 'voucher' ? t('paid.voucherTitle') : order.kind === 'photos' ? t('paid.photosTitle') : t('paid.title')}>
        {when ? <p className="store-order-when">{when}</p> : null}
        <div className="store-facts">
          {order.kind !== 'voucher' ? <Fact icon="pin">{order.run.venue.name} · {wholeAddress(order.run.venue)}</Fact> : null}
          {order.mailed ? <Fact icon="mail"><span>{t('paid.sentTo')} <span className="keep">{order.buyer.email}</span></span></Fact> : <Fact icon="info">{t('paid.here')}</Fact>}
          <Fact icon="list"><span>{t('paid.order')} <span className="mono">{order.number}</span></span></Fact>
        </div>
      </Head>

      <div className="store-order-wide stack store-order-body">
        {order.refunded > 0 ? <Note tone="warn">{tx('paid.partRefund', { amount: <Num>{m(order.refunded)}</Num> })}</Note> : null}

        {tickets.length ? (
          <section className="stack" style={{ gap: 12 }}>
            <div className="row between narrow-pad">
              <h2>{n('paid.tickets', tickets.length)}</h2>
              {tickets.length > 1 ? <span className="faint small num store-only-phone">{seen + 1} / {tickets.length}</span> : null}
            </div>
            <div className="store-passes" ref={strip} onScroll={onScroll}>
              {tickets.map((tk, i) => <Pass key={tk.code} ticket={tk} run={order.run} count={tickets.length > 1 ? `${i + 1} / ${tickets.length}` : undefined} />)}
            </div>
            <p className="faint small narrow-pad no-print">{t('paid.showAtDoor')}</p>
          </section>
        ) : null}

        {order.packages.length ? (
          <section className="card pad store-photos">
            <div className="stack grow" style={{ gap: 8 }}>
              <span className="row" style={{ gap: 10 }}><Icon name="camera" /><h2>{t('paid.photos')}</h2></span>
              <p className="muted small">{t('paid.photosText')}</p>
              {order.packages.map(p => (
                <div key={p.id} className="store-sum">
                  <span>{p.qty} × {tl(p.label)}</span>
                  <span className="faint small">{t('paid.photosUsed', { used: p.used, of: p.qty })}</span>
                </div>
              ))}
            </div>
            <Qr value={`${location.origin}/o/${order.token}`} size={150} label={t('paid.photosQr')} />
          </section>
        ) : null}

        {v ? (
          <section className="store-voucher" style={tint(order.run.tint)}>
            <Picture src={order.run.art.voucher} />
            <div className="store-voucher-in">
              <span className="eyebrow">{t('gift.voucher')} · {order.run.short}</span>
              <span className="store-voucher-amount num">{money(v.initial, v.currency, order.run.venue.country)}</span>
              <span className="mono store-voucher-code">{v.code}</span>
              {v.recipient_name ? <span className="small">{t('gift.for', { name: v.recipient_name })}</span> : null}
              {v.message ? <span className="small muted keep">“{v.message}”</span> : null}
            </div>
          </section>
        ) : null}
        {v ? <p className="muted small narrow-pad">{v.recipient_email ? tx(v.mailed ? 'paid.voucherSent' : 'paid.voucherKept', { email: <span className="keep">{v.recipient_email}</span> }) : ''} {tx('gift.terms', { currency: <span className="keep">{v.currency}</span> })}</p> : null}

        <section className="row wrapping no-print narrow-pad" style={{ gap: 10 }}>
          {order.visit_date ? <a className="btn ghost" href={`/api/orders/${order.token}/calendar.ics`}><Icon name="calendar" size={18} />{t('paid.calendar')}</a> : null}
          <Button variant="ghost" icon="print" onClick={() => window.print()}>{t('paid.print')}</Button>
          {/* like the page that sends them again (Find.tsx): not in a shop that sends no emails, but in practice mode it can be tried */}
          {order.buyer.email && (!noMail || order.practice) ? <Button variant="ghost" icon="mail" busy={resend.busy} onClick={() => void resend.run()}>{t('paid.resend')}</Button> : null}
          {order.can_move ? <Button variant="ghost" icon="refresh" onClick={() => setMoving(true)}>{t('paid.move')}</Button> : null}
        </section>
        {order.kind === 'tickets' && order.access !== 'open' && !order.can_move ? <p className="faint small narrow-pad no-print">{t('paid.moveStaff')}</p> : null}
        {order.can_move && order.move_until ? <p className="faint small narrow-pad no-print">{t('paid.moveUntil', { when: guestMoment(order.move_until, order.run.venue.timezone, locale) })}</p> : null}

        {/* nothing on this page may depend on these two */}
        <Safely instead={null}><OnNews order={order} />{order.ask_heard ? <Heard order={order} /> : null}</Safely>

        <section className="card pad stack">
          <h2>{t('paid.receipt')}</h2>
          <PriceSummary pricing={order.pricing} country={order.run.venue.country} />
          <div className="stack" style={{ gap: 4 }}>
            {order.payments.map((p, i) => (
              <div key={i} className="store-sum faint small">
                <span>{p.kind === 'refund' ? t('paid.refund') : t('paid.paidWith')} {t(PROVIDER[p.provider] ?? 'by.other')} · {guestMoment(p.at, order.run.venue.timezone, locale)}</span>
                <span className="num">{p.kind === 'refund' ? '−' : ''}{m(p.amount)}</span>
              </div>
            ))}
          </div>
          {order.practice ? <p className="faint small">{t('paid.practice')}</p> : null}
        </section>

        <div className="narrow-pad no-print"><Link to={`/e/${order.run.slug}`} className="link">{t('paid.about', { name: order.run.short })}</Link></div>
      </div>
      {moving ? <MoveSheet order={order} onClose={() => setMoving(false)} onMoved={o => { onChange(o); setMoving(false); say(t('move.done')) }} /> : null}
    </div>
  )
}

function MoveSheet({ order, onClose, onMoved }: { order: OrderView; onClose: () => void; onMoved: (o: OrderView) => void }) {
  const { t, date: dateText } = useI18n()
  const errorText = useErrorText()
  const access = order.access ?? 'timed'
  const need = order.tickets.filter(tk => tk.status === 'valid').reduce((sum, tk) => sum + tk.admits, 0)
  const run = useLoad(() => api.get<RunDetail>(`/api/runs/${encodeURIComponent(order.run.slug)}`), [order.run.slug])
  // the sheet opens on the visit as it is booked now, so the guest sees what they are changing
  const [date, setDate] = useState<string | null>(order.visit_date)
  const [time, setTime] = useState<string | null>(order.visit_time)
  const dayLoad = useLoad<DayView | null>(() => (date ? api.get<DayView>(`/api/runs/${encodeURIComponent(order.run.slug)}/day${qs({ date })}`) : Promise.resolve(null)), [order.run.slug, date])
  const day = dayLoad.data && dayLoad.data.date === date ? dayLoad.data : null
  const move = useAction(async () => {
    try { onMoved(await api.post<OrderView>(`/api/orders/${order.token}/move`, { date, ...(time ? { time } : {}) })) } catch (e) { dayLoad.reload(); throw e }   // what was free a moment ago may be gone
  })
  const same = date === order.visit_date && (access !== 'timed' || time === order.visit_time)
  const chosen = !!date && !same && (access !== 'timed' || !!time)
  const pool = access === 'timed' ? day?.slots.find(s => s.time === time) : day?.day
  const free = !!pool && (pool.state === 'available' || pool.state === 'low') && pool.left >= need
  return (
    <Sheet open onClose={onClose} title={t('move.title')} closeLabel={t('common.close')}>
      <div className="stack" style={{ gap: 16 }}>
        <p className="muted small">{t('move.text')}</p>
        {run.data ? (
          <MonthCalendar slug={order.run.slug} access={access} country={order.run.venue.country} from={run.data.today > run.data.starts_on ? run.data.today : run.data.starts_on} until={run.data.ends_on}
            value={date} onPick={d => { move.clear(); setDate(d.date); setTime(null) }} />
        ) : <DayWait error={run.error} retry={run.reload} />}
        {date && access === 'timed' ? (
          <div className="stack" style={{ gap: 10 }}>
            <span className="strong">{dateText(date, 'long')}</span>
            {day ? <SlotPicker day={day} value={time} onPick={tm => { move.clear(); setTime(tm) }} need={need} /> : <DayWait error={dayLoad.error} retry={dayLoad.reload} />}
          </div>
        ) : null}
        <div className={`store-move-foot stack ${chosen ? 'chosen' : ''}`}>
          {date && access === 'day' && day && !same && !free ? <Note tone="warn">{t(dayOver(day))}</Note> : null}
          {move.error ? <Note tone="bad">{errorText(move.error)}</Note> : null}
          <Button variant="primary" block disabled={!date || same || !free} busy={move.busy} onClick={() => void move.run()}>{t('move.confirm')}</Button>
        </div>
      </div>
    </Sheet>
  )
}

// ---- an order that is over ----

function Closed({ order }: { order: OrderView }) {
  const { t, tx, money } = useI18n()
  const m = (amount: number) => money(amount, order.currency, order.run.venue.country)
  const again = useAction(async () => navigate(await startAgain(order)))
  const paidFor = order.status === 'paid' || order.status === 'refunded'
  const back = order.status === 'refunded' && order.refunded > 0   // a free order gives nothing back: it is simply cancelled
  return (
    <div className="store-order">
      <Head order={order} eyebrow={`${order.run.short} · ${order.number}`}
        title={order.practice_over ? t('closed.practice') : back ? t('closed.refunded') : order.status === 'expired' ? t('closed.expired') : t('closed.cancelled')}><Where order={order} /></Head>
      <div className="narrow stack store-order-body">
        <p className="muted">
          {order.practice_over ? t('closed.practiceText') : back ? tx('closed.refundedText', { amount: <Num>{m(order.refunded)}</Num> }) : order.status === 'expired' && order.kind !== 'voucher' ? t('closed.expiredText') : t('closed.cancelledText')}
        </p>
        {!paidFor ? <div><Button variant="primary" busy={again.busy} onClick={() => void again.run()}>{t('pay.chooseAgain')}</Button></div> : null}
        {paidFor ? <section className="card pad"><PriceSummary pricing={order.pricing} country={order.run.venue.country} /></section> : null}
        <div><Link to={`/e/${order.run.slug}`} className="link">{t('paid.about', { name: order.run.short })}</Link></div>
      </div>
    </div>
  )
}
