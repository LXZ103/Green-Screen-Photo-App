import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { CreateOrderInput, DayView, Locale, OrderView, Pricing, Quote, QuoteInput, RunDetail } from '../../shared/api'
import type { KioskRun } from '../../shared/api-kiosk'
import { api, ApiFailure } from '../lib/api'
import { useNow } from '../lib/hooks'
import { useQuiet } from './lock'
import { Frame, KButton, Over, Total, type Step } from './parts'
import { DONE_CLEARS, Done, EmailStep, Extras, OneMoment, Pay, Welcome, When, Who, type Reopens } from './steps'
import { likelyOpenDates, venueClock } from './time'
import { leftFor, offerFor, partyOf, type Basket, type Choice, type Closed, type Nothing } from './today'
import { wordsFor, type Word } from './words'

// A kiosk in guest mode. Guest loads what the kiosk sells and keeps it fresh; Visit is one guest, from "touch to begin" to "done".
// When a visit ends, however it ends, Visit is thrown away and a new one made: nothing a guest entered stays in memory.

/**
 * What a kiosk sends for an order: only as much of the buyer as the guest really gave. The kiosk asks for no name,
 * and "skip" gives no address, so the buyer is the address alone or nothing at all. The server allows that for a
 * request carrying a kiosk's key and for nobody else, and emails nothing when there is no address.
 */
type KioskOrderInput = Omit<CreateOrderInput, 'buyer'> & { buyer: { email?: string } }

/** seconds without a touch before the kiosk asks, and how long it then waits for an answer */
const ASK_AFTER = 60
const ASK_FOR = 15

type Fresh = { run: RunDetail; day: DayView }
type Shared = {
  rules: KioskRun
  practice: boolean
  /** how far this screen's clock is behind the server's, in ms */
  skew: number
  /** staff have their panel open over the kiosk: the clocks wait */
  paused: boolean
  /** is the kiosk's key still good? closed = it is not, and the kiosk has already left guest mode. offline = no answer. */
  check: () => Promise<'ok' | 'closed' | 'offline'>
  onClosed: (why: Closed) => void
  /** there is nothing to sell today, and why; null as soon as there is */
  onShut: (why: Nothing | null) => void
  /** the server cannot be reached and there is nothing useful to show */
  onTrouble: () => void
}

export function Guest(shared: Shared) {
  const { rules, onClosed, onShut, onTrouble } = shared
  const [data, setData] = useState<Fresh | null>(null)
  const [reopens, setReopens] = useState<Reopens | null>(null)
  const [guest, setGuest] = useState(1)
  const turn = useRef(0)
  const have = useRef(false)

  const refresh = useCallback(async (): Promise<Fresh | null> => {
    const mine = ++turn.current
    const at = `/api/runs/${encodeURIComponent(rules.slug)}`
    try {
      const run = await api.get<RunDetail>(at)
      const day = await api.get<DayView>(`${at}/day?date=${run.today}`)
      if (mine === turn.current) { have.current = true; setData({ run, day }) }
      return { run, day }
    } catch (e) {
      if (e instanceof ApiFailure && [401, 403, 404].includes(e.status)) onClosed(e.status === 404 ? 'run' : 'key')   // the exhibition was taken down, or this kiosk was switched off
      else if (!have.current) onTrouble()                             // nothing to show yet
      return null                                                     // otherwise a blip: keep what is on the screen
    }
  }, [rules.slug, onClosed, onTrouble])

  useEffect(() => {
    void refresh()
    const id = setInterval(() => void refresh(), 60_000)
    return () => clearInterval(id)
  }, [refresh])

  // when nothing can be bought today, find out when the doors next open: the weekly hours say which days to ask the server about
  const run = data?.run
  const shut = run && data ? offerFor(run, data.day, rules, venueClock(run.venue.timezone, Date.now() + shared.skew).minutes, 1).nothing : null
  useEffect(() => onShut(shut), [shut, onShut])
  const today = run?.today
  useEffect(() => {
    if (!run || !shut || shut === 'ended' || shut === 'paused') { setReopens(null); return }
    let dropped = false
    void (async () => {
      for (const date of likelyOpenDates(run, run.today, 10)) {
        try {
          const day = await api.get<DayView>(`/api/runs/${encodeURIComponent(run.slug)}/day?date=${date}`)
          if (dropped) return
          if (day.hours.length) { setReopens({ date, time: day.hours[0][0] }); return }
        } catch { return }
      }
      if (!dropped) setReopens(null)
    })()
    return () => { dropped = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shut, today, run?.slug])

  const next = useCallback(() => { setGuest(g => g + 1); void refresh() }, [refresh])

  if (!data) return <OneMoment practice={shared.practice} w={wordsFor('en', 'USD', 'US')} />
  return <Visit key={guest} {...shared} run={data.run} day={data.day} reopens={reopens} refresh={refresh} onOver={next} />
}

type StepName = 'welcome' | Step | 'done'
/** what is kept of a quote: the total, and whether a fee or a tax was added on top of the prices shown */
type Priced = { total: number; onTop: Word | null }
function pricedFrom(p: Pricing): Priced {
  const fee = p.fees > 0, tax = p.tax_mode === 'added' && p.tax > 0
  return { total: p.total, onTop: fee && tax ? 'total.feeTax' : fee ? 'total.fee' : tax ? 'total.tax' : null }
}
const lines = (qty: Record<string, number>, ids: string[]): { id: string; qty: number }[] => ids.filter(id => (qty[id] ?? 0) > 0).map(id => ({ id, qty: qty[id] }))

function Visit({ run, day, rules, practice, skew, paused, reopens, check, refresh, onClosed, onTrouble, onOver }: Shared & {
  run: RunDetail; day: DayView; reopens: Reopens | null
  refresh: () => Promise<Fresh | null>
  /** this guest is finished: wipe everything and wait for the next one */
  onOver: () => void
}) {
  const [locale, setLocale] = useState<Locale>(run.locale)
  const [step, setStep] = useState<StepName>('welcome')
  const [choice, setChoice] = useState<Choice | null>(null)
  const [basket, setBasket] = useState<Basket>({ tickets: {}, extras: {} })
  const [email, setEmail] = useState('')
  const [emailed, setEmailed] = useState<string | null>(null)
  const [order, setOrder] = useState<OrderView | null>(null)
  /** why the guest was sent back to choose a time */
  const [notice, setNotice] = useState<Word | null>(null)
  /** after choosing a time again, go straight back to paying */
  const [resume, setResume] = useState(false)
  const [problem, setProblem] = useState<Word | null>(null)
  const [badEmail, setBadEmail] = useState(false)
  const [declined, setDeclined] = useState(false)
  const [busy, setBusy] = useState<'begin' | 'email' | 'skip' | 'time' | 'approve' | 'decline' | null>(null)
  const [asked, setAsked] = useState<number | null>(null)
  const working = useRef(false)
  const pending = useRef<string | null>(null)

  const w = useMemo(() => wordsFor(locale, run.currency, run.venue.country), [locale, run.currency, run.venue.country])
  useEffect(() => { document.documentElement.lang = locale }, [locale])

  // ---- the clock, as the venue reads it ----
  const tick = useNow(asked ? 250 : 5000)
  const here = venueClock(run.venue.timezone, tick + skew)
  useEffect(() => { if (here.date !== day.date) void refresh() }, [here.date, day.date, refresh])   // midnight: today is another day now

  const access = choice?.access ?? 'timed'
  const party = partyOf(run.tickets, access, basket.tickets)
  const offer = useMemo(() => offerFor(run, day, rules, here.minutes, choice ? party.places : 1), [run, day, rules, here.minutes, choice, party.places])
  const left = choice ? leftFor(choice, offer) : 0
  const steps = useMemo<Step[]>(() => ['when', 'who', ...(run.addons.length ? ['extras' as const] : []), 'email', 'pay'], [run.addons.length])
  const singles = run.tickets.filter(t => t.admits === 1).map(t => day.prices[t.id] ?? t.price)
  const from = singles.length ? Math.min(...singles) : run.from_price

  // while someone is choosing, places go quickly: look again often
  useEffect(() => {
    if (step !== 'when' && step !== 'who') return
    const id = setInterval(() => void refresh(), 20_000)
    return () => clearInterval(id)
  }, [step, refresh])

  // ---- an unpaid order never outlives the visit ----
  const dropOrder = useCallback(() => {
    const token = pending.current
    pending.current = null
    if (token) void api.post(`/api/orders/${token}/cancel`).catch(() => {})
  }, [])
  useEffect(() => () => dropOrder(), [dropOrder])
  useEffect(() => {
    // the page itself going away (a restart, a power cut is beyond anyone): give the places back on the way out
    const bye = () => { if (pending.current) navigator.sendBeacon?.(`/api/orders/${pending.current}/cancel`, new Blob(['{}'], { type: 'application/json' })) }
    window.addEventListener('pagehide', bye)
    return () => window.removeEventListener('pagehide', bye)
  }, [])

  // ---- the price, always from the server ----
  const ticketLines = choice ? lines(basket.tickets, run.tickets.filter(t => t.access === choice.access).map(t => t.id)) : []
  const extraLines = lines(basket.extras, run.addons.map(a => a.id))
  const asking: QuoteInput | null = choice && party.count > 0
    ? { run: run.slug, access: choice.access, ...(choice.access === 'open' ? {} : { date: run.today }), ...(choice.access === 'timed' ? { time: choice.time } : {}), tickets: ticketLines, addons: extraLines }
    : null
  const askingKey = asking ? JSON.stringify(asking) : ''
  const quotes = useRef(new Map<string, Priced>())
  const [quoted, setQuoted] = useState<({ key: string } & Priced) | null>(null)
  /** the basket whose price could not be fetched */
  const [unpriced, setUnpriced] = useState('')
  const wantsPrice = step === 'who' || step === 'extras' || step === 'email'
  useEffect(() => {
    if (!askingKey || !wantsPrice) return
    const known = quotes.current.get(askingKey)
    if (known !== undefined) { setQuoted({ key: askingKey, ...known }); return }
    let dropped = false
    const timer = setTimeout(() => {
      api.post<Quote>('/api/quote', JSON.parse(askingKey)).then(
        q => {
          const price = pricedFrom(q.pricing)
          quotes.current.set(askingKey, price)
          if (dropped) return
          setQuoted({ key: askingKey, ...price }); setUnpriced('')
          setProblem(p => (p === 'err.offline' || p === 'err.slow' ? null : p))
        },
        e => {
          if (dropped) return
          // the sale was stopped while somebody stands here: nobody chooses extras and types an address for nothing
          if (e instanceof ApiFailure && e.code === 'not_on_sale') return backToWhen('pay.changed')
          setUnpriced(askingKey)
          setProblem(e instanceof ApiFailure && e.status === 429 ? 'err.slow' : e instanceof ApiFailure && e.status === 0 ? 'err.offline' : null)
        },
      )
    }, 220)
    return () => { dropped = true; clearTimeout(timer) }
  }, [askingKey, wantsPrice])
  const priced = !!quoted && quoted.key === askingKey
  const quoting = !!asking && !priced && unpriced !== askingKey
  const total = !asking ? null : priced || quoting ? quoted?.total ?? null : null
  /** said beside the total when it holds more than the prices on the screen add up to */
  const onTop = total !== null && quoted?.onTop ? w.t(quoted.onTop) : null

  // ---- nobody there? ----
  const watching = step !== 'welcome' && step !== 'done' && !paused && asked === null
  const { quiet } = useQuiet(watching)
  useEffect(() => { if (watching && quiet >= ASK_AFTER) setAsked(Date.now()) }, [watching, quiet])
  const askLeft = asked === null ? null : Math.max(0, ASK_FOR - Math.floor(Math.max(0, tick - asked) / 1000))
  useEffect(() => { if (askLeft === 0) onOver() }, [askLeft, onOver])
  // the last screen clears itself; touching it starts the count again
  const lastScreen = useQuiet(step === 'done' && !paused)
  const clearsIn = Math.max(0, DONE_CLEARS - lastScreen.quiet)
  useEffect(() => { if (step === 'done' && clearsIn === 0) onOver() }, [step, clearsIn, onOver])

  // ---- moving between the steps ----
  const go = (to: StepName) => { setProblem(null); setStep(to) }
  /** the places are gone or the time ran out: back to choosing a time, with everything else kept */
  const backToWhen = (why: Word) => {
    dropOrder()
    setOrder(null); setDeclined(false); setProblem(null)
    setNotice(why); setResume(true); setStep('when')
    void refresh()
  }
  const failed = (e: unknown, paying: boolean, address: string | null = null) => {
    const f = e instanceof ApiFailure ? e : null
    if (!f || f.status === 0) return setProblem('err.offline')
    if (f.status === 429) return setProblem('err.slow')
    if (f.status === 501 || f.code === 'no_payments') return onClosed('card')   // no way to take a card here: the kiosk cannot sell
    if (f.status === 401 || f.status === 403) return onClosed('key')   // the key was switched off, or this kiosk no longer sells this exhibition
    if (f.code === 'sold_out') return backToWhen('pay.gone')
    if (f.code === 'past') return backToWhen('pay.past')
    if (f.code === 'hold_expired' || (paying && f.status === 409 && f.code !== 'not_on_sale')) return backToWhen('pay.expired')
    // only an address the guest typed can be the address that is wrong
    if (!paying && address && f.fields && Object.keys(f.fields).some(k => k.includes('email'))) { setBadEmail(true); return setStep('email') }
    if (f.status === 409 || f.status === 400) return backToWhen('pay.changed')
    setProblem('err.generic')
  }

  const begin = async () => {
    if (working.current || offer.nothing) return
    working.current = true; setBusy('begin')
    try {
      const key = await check()
      if (key === 'closed') return           // switched off: this screen is already on its way out
      if (key === 'offline') return onTrouble()
      await refresh()
      go('when')
    } finally { working.current = false; setBusy(null) }
  }

  /** holds the places and makes the order: from a button, never by itself */
  const placeOrder = async (c: Choice, tickets: Basket['tickets'], address: string | null, from: 'email' | 'skip' | 'time') => {
    if (working.current) return
    working.current = true; setBusy(from); setProblem(null); setBadEmail(false)
    setEmailed(address)   // also what "choose a time again" sends, if this try does not get the places
    try {
      const key = await check()
      if (key === 'closed') return
      if (key === 'offline') return setProblem('err.offline')
      const input: KioskOrderInput = {
        run: run.slug, access: c.access, ...(c.access === 'open' ? {} : { date: run.today }), ...(c.access === 'timed' ? { time: c.time } : {}),
        tickets: lines(tickets, run.tickets.filter(t => t.access === c.access).map(t => t.id)), addons: extraLines,
        buyer: address ? { email: address } : {}, locale,
      }
      const made = await api.post<OrderView>('/api/orders', input)
      if (made.channel !== 'kiosk') {
        // the key was switched off between the check and the order: this is not a kiosk sale, so it is not a sale at all
        void api.post(`/api/orders/${made.token}/cancel`).catch(() => {})
        return onClosed('key')
      }
      pending.current = made.status === 'pending' ? made.token : null
      setOrder(made); setDeclined(false); setNotice(null); setResume(false)
      setStep('pay')
    } catch (e) {
      // an order without a name is a kiosk's alone: if the key was switched off between the check and the order, the server
      // answers as it would to anyone and asks for one. Look at the key again before telling the guest anything about an address.
      if (e instanceof ApiFailure && e.status === 400 && (await check()) === 'closed') return
      failed(e, false, address)
    } finally { working.current = false; setBusy(null) }
  }

  const choose = (c: Choice) => {
    if (working.current) return
    // tickets belong to one way of visiting: an adult ticket for an entry time is not a day ticket
    const tickets = choice && choice.access !== c.access ? {} : basket.tickets
    if (tickets !== basket.tickets) setBasket(b => ({ ...b, tickets }))
    setChoice(c); setNotice(null); setProblem(null)
    const p = partyOf(run.tickets, c.access, tickets)
    if (resume && p.count > 0 && p.places <= leftFor(c, offer)) return void placeOrder(c, tickets, emailed, 'time')
    setResume(false)
    setStep('who')
  }

  const pay = async (outcome: 'approve' | 'decline') => {
    if (working.current || !order) return
    working.current = true; setBusy(outcome); setProblem(null)
    try {
      const paid = await api.post<OrderView>(`/api/orders/${order.token}/pay`, { outcome })
      pending.current = null
      setOrder(paid); setDeclined(false)
      setStep('done')
    } catch (e) {
      if (e instanceof ApiFailure && e.code === 'declined') setDeclined(true)
      else { setDeclined(false); failed(e, true) }   // one thing said at a time
    } finally { working.current = false; setBusy(null) }
  }

  const setQty = (kind: keyof Basket) => (id: string, qty: number) => setBasket(b => ({ ...b, [kind]: { ...b[kind], [id]: qty } }))
  const typed = email.trim().toLowerCase()
  const afterWho: Step = run.addons.length ? 'extras' : 'email'

  if (step === 'welcome') {
    return <Welcome w={w} run={run} offer={offer} from={from} reopens={reopens} practice={practice} busy={busy === 'begin'} onBegin={begin} onLocale={setLocale} />
  }

  const frame = { w, name: run.short || run.name, practice, steps, onLocale: setLocale, onAgain: onOver }
  let screen: ReactNode
  if (step === 'when' || !choice) {
    screen = (
      <Frame {...frame} step="when">
        <When w={w} run={run} offer={offer} choice={choice} need={party.places} notice={notice} problem={problem} reopens={reopens} onChoose={choose} />
      </Frame>
    )
  } else if (step === 'who') {
    screen = (
      <Frame {...frame} step="who" onBack={() => go('when')} foot={
        <>
          <Total w={w} amount={total} busy={quoting} note={party.places ? <>{w.n('who.people', party.places)}{onTop ? <> · {onTop}</> : null}</> : undefined} />
          <KButton variant="primary" big after="arrow-right" disabled={!party.count || party.places > left} onClick={() => go(afterWho)}>{w.t('continue')}</KButton>
        </>
      }>
        <Who w={w} run={run} day={day} choice={choice} basket={basket} left={left} problem={problem} onQty={setQty('tickets')} />
      </Frame>
    )
  } else if (step === 'extras') {
    screen = (
      <Frame {...frame} step="extras" onBack={() => go('who')} foot={
        <>
          <Total w={w} amount={total} busy={quoting} note={onTop ?? undefined} />
          <KButton variant="primary" big after="arrow-right" onClick={() => go('email')}>{extraLines.length ? w.t('continue') : w.t('extras.skip')}</KButton>
        </>
      }>
        <Extras w={w} run={run} basket={basket} problem={problem} onQty={setQty('extras')} />
      </Frame>
    )
  } else if (step === 'email') {
    screen = (
      <Frame {...frame} step="email" top onBack={() => go(run.addons.length ? 'extras' : 'who')} foot={<Total w={w} amount={total} busy={quoting} note={onTop ?? undefined} />}>
        <EmailStep w={w} email={email} busy={busy === 'email' || busy === 'skip' ? busy : null} problem={problem} badEmail={badEmail}
          onEmail={v => { setEmail(v); setBadEmail(false) }}
          onGo={() => void placeOrder(choice, basket.tickets, typed, 'email')}
          onSkip={() => void placeOrder(choice, basket.tickets, null, 'skip')} />
      </Frame>
    )
  } else if (step === 'pay' && order) {
    screen = (
      <Frame {...frame} step="pay" wide onBack={busy ? undefined : () => { dropOrder(); setOrder(null); setDeclined(false); go('email') }}>
        <Pay w={w} order={order} choice={choice} skew={skew} practice={practice} declined={declined} busy={busy === 'approve' || busy === 'decline' ? busy : null} problem={problem}
          onPay={pay} onRanOut={() => backToWhen('pay.expired')} />
      </Frame>
    )
  } else if (order) {
    screen = (
      <Frame {...frame} wide foot={
        <>
          <p className="kiosk-foot-note" role="timer">{w.n('done.clears', clearsIn)}</p>
          <KButton variant="primary" big icon="check" onClick={onOver}>{w.t('done.button')}</KButton>
        </>
      }>
        <Done w={w} run={run} order={order} emailed={order.mailed ? emailed : null} />
      </Frame>
    )
  } else {
    screen = <OneMoment practice={practice} w={w} />
  }

  return (
    <>
      {screen}
      {askLeft !== null ? (
        <Over onClick={() => setAsked(null)}>
          <h2>{w.t('idle.title')}</h2>
          <p className="kiosk-over-count" role="timer">{askLeft}</p>
          <p className="kiosk-sub">{w.n('idle.sub', askLeft)}</p>
          <div className="kiosk-over-buttons">
            <KButton variant="primary" big onClick={() => setAsked(null)}>{w.t('idle.yes')}</KButton>
            <KButton onClick={e => { e.stopPropagation(); onOver() }}>{w.t('again')}</KButton>
          </div>
        </Over>
      ) : null}
    </>
  )
}
