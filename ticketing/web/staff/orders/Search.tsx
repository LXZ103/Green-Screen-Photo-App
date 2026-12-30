import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { OrderHit, OrderSearchInput, OrderSearchResult } from '../../../shared/api-staff'
import { formatMoney } from '../../../shared/money'
import { api, ApiFailure } from '../../lib/api'
import { useStaffSession } from '../../lib/hooks'
import { Link, navigate } from '../../lib/router'
import { Badge, Button, Icon, Loading, Note, Segmented, Select, Spinner } from '../../ui/kit'
import type { StaffAreaProps } from '../types'
import { Bar, plural, statusOf, whenWords } from '../sell/parts'

type Scope = 'run' | 'all'
interface Asked { q: string; scope: Scope; date: string; status: string }
/**
 * The last search, kept while the page stays open so that coming back from an order shows the list again.
 * It is never put in the address: names and email addresses do not belong there.
 */
let memory: { who: string; run: string; asked: Asked; result: OrderSearchResult } | null = null

const STATUSES: [string, string][] = [['', 'any status'], ['paid', 'paid'], ['refunded', 'refunded'], ['pending', 'not paid yet'], ['cancelled', 'cancelled'], ['expired', 'ran out of time']]

/** one box to find an order with: its number, an email, a name, or a ticket scanned with a handheld scanner */
export function Search({ me, run, onExit }: Pick<StaffAreaProps, 'me' | 'run' | 'onExit'>) {
  const kept = memory && memory.who === me.id && memory.run === run.id ? memory : null
  const [q, setQ] = useState(kept?.asked.q ?? '')
  const [scope, setScope] = useState<Scope>(kept?.asked.scope ?? 'run')
  const [date, setDate] = useState(kept?.asked.date ?? '')
  const [status, setStatus] = useState(kept?.asked.status ?? '')
  const [found, setFound] = useState<{ asked: Asked; result: OrderSearchResult } | null>(kept)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiFailure | null>(null)
  const box = useRef<HTMLInputElement>(null)
  const turn = useRef(0)
  /** the last thing asked, to ask it again after signing in again. open: it has not been answered yet, and may be one order to go straight to */
  const last = useRef<{ asked: Asked; open: boolean } | null>(null)

  /** asks the server. A newer search always wins over an older one still on its way, so a second scan is never lost. */
  const look = async (asked: Asked, open: boolean) => {
    const mine = ++turn.current
    last.current = { asked, open }
    setBusy(true); setError(null)
    try {
      const body: OrderSearchInput = { q: asked.q || undefined, run_id: asked.scope === 'run' ? run.id : undefined, date: asked.date || undefined, status: (asked.status || undefined) as OrderSearchInput['status'] }
      const result = await api.post<OrderSearchResult>('/api/staff/orders/search', body)
      if (mine !== turn.current) return
      last.current = { asked, open: false }
      memory = { who: me.id, run: run.id, asked, result }
      setFound({ asked, result })
      // a scanned ticket or a whole order number is one order: open it straight away
      const exact = result.orders.filter(o => o.exact)
      if (open && exact.length === 1) { navigate(`/staff/orders/${exact[0].id}`); return }
      box.current?.select()
    } catch (e) {
      if (mine === turn.current) setError(e instanceof ApiFailure ? e : new ApiFailure(0, 'error', String((e as Error)?.message ?? e)))
    } finally {
      if (mine === turn.current) setBusy(false)
    }
  }
  useStaffSession('back', () => { if (last.current) void look(last.current.asked, last.current.open) })
  const now = (): Asked => ({ q: q.trim(), scope, date, status })
  const submit = (e: FormEvent) => { e.preventDefault(); void look(now(), true) }

  // on opening: the list as it is now (the latest orders, or the last search again), and the box ready for typing or a scanner
  useEffect(() => {
    void look(now(), false)
    box.current?.focus(); box.current?.select()
    // a scanner types wherever the focus is: send what it types to the box, also after a filter was touched
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1 || e.key === ' ' || document.querySelector('[aria-modal]')) return
      const el = document.activeElement
      if (el && /^(input|textarea|select)$/i.test(el.tagName)) return
      box.current?.focus(); box.current?.select()
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  const list = found?.result.orders ?? []
  const asked = found?.asked
  return (
    <div className="staff-bo staff-orders">
      <Bar title="find an order" short={run.short} onBack={onExit} />
      <main className="staff-bo-main stack" style={{ gap: 16 }}>
        <form className="staff-orders-search" role="search" onSubmit={submit}>
          <label className="staff-orders-box">
            <Icon name="search" size={22} />
            <span className="sr">order number, email, name or ticket code</span>
            <input ref={box} type="search" enterKeyHint="search" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={300}
              placeholder="order number, email, name, or scan a ticket" value={q} onChange={e => setQ(e.target.value)} />
          </label>
          {/* never switched off while a search is on its way: a scanner's Enter must always get through */}
          <Button type="submit" variant="primary" size="big">search</Button>
        </form>

        <div className="staff-orders-filters">
          <Segmented value={scope} onChange={s => { setScope(s); void look({ ...now(), scope: s }, false) }} label="which orders"
            options={[{ value: 'run', label: run.short }, { value: 'all', label: 'every exhibition' }]} />
          <label className="staff-orders-filter">
            <span className="small muted">visit date</span>
            <input type="date" className="input small" value={date} onChange={e => { setDate(e.target.value); void look({ ...now(), date: e.target.value }, false) }} />
          </label>
          {date ? <Button size="small" icon="x" aria-label="any visit date" onClick={() => { setDate(''); void look({ ...now(), date: '' }, false) }} /> : null}
          <label className="staff-orders-filter">
            <span className="sr">status</span>
            <Select className="small" value={status} onChange={e => { setStatus(e.target.value); void look({ ...now(), status: e.target.value }, false) }}>
              {STATUSES.map(([value, words]) => <option key={value} value={value}>{words}</option>)}
            </Select>
          </label>
        </div>

        {error ? <Note tone="bad">{error.message}</Note> : null}
        {!found ? (error ? null : <Loading />) : (
          <section className="stack" style={{ gap: 10 }} aria-busy={busy || undefined}>
            <div className="row between">
              <h2 className="staff-bo-h">
                {asked!.q ? <>{list.length ? plural(list.length, 'order') : 'nothing'} found for <span className="keep">“{asked!.q}”</span></> : asked!.date || asked!.status ? plural(list.length, 'order') : 'latest orders'}
              </h2>
              {busy ? <Spinner small /> : null}
            </div>
            {list.length ? (
              <ul className="staff-orders-list">
                {list.map(o => <Hit key={o.id} o={o} today={o.run_id === run.id ? run.today : undefined} other={o.run_id !== run.id} />)}
              </ul>
            ) : (
              <div className="card pad stack staff-orders-none">
                <p className="muted">
                  {asked!.q ? 'check the spelling, or try the order number from the guest’s email, their email address, or scan the ticket.' : asked!.date || asked!.status ? 'no orders match.' : 'no orders yet.'}
                  {asked!.scope === 'run' && (asked!.q || asked!.date || asked!.status) ? ` only ${run.short} was searched.` : ''}
                </p>
                {asked!.scope === 'run' && asked!.q ? <div><Button onClick={() => { setScope('all'); void look({ ...asked!, scope: 'all' }, true) }}>search every exhibition</Button></div> : null}
              </div>
            )}
            {found.result.more ? <p className="small muted">these are the newest 50. to see others, search for a name, an email or an order number.</p> : null}
          </section>
        )}
      </main>
    </div>
  )
}

export function Hit({ o, today, other }: { o: OrderHit; today: string | undefined; other: boolean }) {
  const st = statusOf(o.status, o.refunded)
  const what = o.kind === 'voucher' ? 'gift voucher' : o.kind === 'photos' ? 'photos and extras'
    : o.tickets ? `${plural(o.tickets, 'ticket')}${o.used ? ` · ${o.used} used` : ''}` : o.status === 'pending' ? 'no tickets yet' : 'no tickets'
  const more = [o.kind === 'tickets' ? whenWords(o.access, o.visit_date, o.visit_time, today) : '', other ? o.run_short : ''].filter(Boolean).join(' · ')
  return (
    <li>
      <Link to={`/staff/orders/${o.id}`} className="staff-orders-hit">
        <span className="mono strong staff-orders-hit-number">{o.number}</span>
        <span className="staff-orders-hit-col">
          <span className="strong keep">{o.buyer_name ?? <span className="faint">no name</span>}</span>
          {o.buyer_email ? <span className="small muted keep">{o.buyer_email}</span> : null}
        </span>
        <span className="staff-orders-hit-col">
          <span>{what}</span>
          {more ? <span className="small muted">{more}</span> : null}
        </span>
        <span className="staff-orders-hit-sum">
          <span className="num strong">{formatMoney(o.total, o.currency, 'en', o.country)}</span>
          {o.practice_over ? <Badge line>only practice</Badge> : <Badge tone={st.tone}>{st.words}</Badge>}
        </span>
        <Icon name="chevron-right" />
      </Link>
    </li>
  )
}
