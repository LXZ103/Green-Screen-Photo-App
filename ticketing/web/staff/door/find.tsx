import { useEffect, useId, useState, type FormEvent } from 'react'
import type { DoorFind, DoorFoundOrder } from '../../../shared/api-door'
import type { ScanTicket } from '../../../shared/api-staff'
import { clock, shortDate, tl } from '../../../shared/format'
import { api, type ApiFailure } from '../../lib/api'
import { useAction } from '../../lib/hooks'
import { Button, Note, TextInput } from '../../ui/kit'
import type { UndoTarget } from './parts'
import { atVenue, looksLikeTicket, whenFor } from './words'

// For a guest with no code to show: find their order by its number, their name or their email,
// then let in one ticket or all of them. Every ticket still goes through the same check as a scan.

const NOT_PAID: Partial<Record<NonNullable<DoorFoundOrder['status']>, string>> = {
  pending: 'not paid yet: there are no tickets. send them to the box office.',
  expired: 'never paid: there are no tickets. send them to the box office.',
  cancelled: 'this order was cancelled.',
  refunded: 'this order was refunded.',
}

export function FindPanel({ runId, timezone, today, changed, active, busy, mayUndo, onCheck, onLetIn, onLetAll, onUndo, onFailure }: {
  runId: string; timezone: string; today: string
  /** tickets that were scanned or undone on this device since the list was loaded, by id */
  changed: Record<string, ScanTicket>
  active: boolean; busy: boolean
  mayUndo: (ticket: ScanTicket) => boolean
  /** what was typed is a ticket code or link, not a name */
  onCheck: (text: string) => void
  onLetIn: (ticket: ScanTicket) => void
  onLetAll: (tickets: ScanTicket[], about: { number: string | null; name: string | null }) => void
  onUndo: (target: UndoTarget) => void
  onFailure: (error: ApiFailure) => void
}) {
  const id = useId()
  const [q, setQ] = useState('')
  const [found, setFound] = useState<{ asked: string; result: DoorFind } | null>(null)
  const search = useAction(async (text: string) => { setFound({ asked: text, result: await api.post<DoorFind>('/api/door/find', { run_id: runId, q: text }) }) })
  const failure = search.error
  useEffect(() => { if (failure) onFailure(failure) }, [failure])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (active) document.getElementById(id)?.focus() }, [active, id])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const text = q.trim()
    if (!text) return
    // a handheld scanner aimed at a ticket while this field has the focus types the ticket's link here
    if (looksLikeTicket(text)) { setQ(''); onCheck(text); return }
    document.getElementById(id)?.blur()   // puts the on-screen keyboard away so the answer can be seen
    void search.run(text)
  }

  return (
    <>
      <form className="staff-door-search" onSubmit={submit} role="search">
        <TextInput id={id} type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="name or number" aria-label="order number, name or email"
          autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} enterKeyHint="search" maxLength={120} />
        <Button type="submit" icon="search" busy={search.busy} disabled={!q.trim()}>find</Button>
      </form>
      {failure ? <Note tone="bad">{failure.message}</Note> : null}
      {!found && !failure ? <p className="staff-door-empty">for a guest with no code to show. an email address works too, typed whole. the order number is in their email: 8 letters and numbers, with or without the dash.</p> : null}
      {found && !found.result.orders.length ? <p className="staff-door-empty">nothing found for “<span className="keep">{found.asked}</span>” at this exhibition. check the spelling, or try the order number from their email. an email address has to be typed whole, or everything before the @.</p> : null}
      {found?.result.orders.map(o => {
        const tickets = o.tickets.map(t => changed[t.id] ?? t)
        const valid = tickets.filter(t => t.status === 'valid')
        const people = valid.reduce((n, t) => n + t.admits, 0)
        const whyNot = o.status && o.status !== 'paid' ? NOT_PAID[o.status] : null
        return (
          <article key={o.id ?? tickets[0]?.id} className="staff-door-order" data-order={o.number ?? 'partner'}>
            <header className="staff-door-order-head">
              <span className="strong">{o.buyer_name ? <span className="keep">{o.buyer_name}</span> : 'no name'}{o.email_hint ? <span className="muted keep staff-door-order-mail"> {o.email_hint}</span> : null}</span>
              <span className="muted small">
                {o.number ? <span className="mono keep">{o.number}</span> : tickets[0]?.partner ? <span className="keep">{tickets[0].partner}</span> : 'partner ticket'} · {whenFor({ access: o.access ?? 'open', visit_date: o.visit_date, visit_time: o.visit_time }, today)}
              </span>
              {whyNot ? <Note tone="bad">{whyNot}</Note> : null}
            </header>
            {tickets.length ? (
              <ul className="staff-door-tickets">
                {tickets.map(t => (
                  <li key={t.id} data-ticket={t.status}>
                    <span className="grow"><span className="strong">{tl(t.label, 'en')}</span>{t.admits > 1 ? <span className="muted"> · admit {t.admits}</span> : null}</span>
                    {t.status === 'valid' ? <Button disabled={busy} onClick={() => onLetIn(t)}>let in</Button>
                      : t.status === 'used' ? (
                        <>
                          <span className="row staff-door-ticket-state"><span className="staff-door-dot ok" />in{t.used_at ? ` · ${usedAt(t.used_at, timezone, today)}` : ''}</span>
                          {mayUndo(t) ? <Button size="small" icon="undo" aria-label="undo this scan" onClick={() => onUndo({ ticket_id: t.id, what: `${tl(t.label, 'en')}${t.admits > 1 ? ` · admit ${t.admits}` : ''}`, order_number: t.order_number })} /> : null}
                        </>
                      ) : <span className="row staff-door-ticket-state"><span className="staff-door-dot no" />cancelled</span>}
                  </li>
                ))}
              </ul>
            ) : null}
            {valid.length > 1 ? <Button variant="white" size="big" block disabled={busy} onClick={() => onLetAll(valid, { number: o.number, name: o.buyer_name })}>let everyone in · {people} people</Button> : null}
          </article>
        )
      })}
      {found?.result.more ? <p className="staff-door-empty">there are more than these 20. add more of the name, or use the order number.</p> : null}
    </>
  )
}

/** "11:05 am" today, "tue 9 mar" on another day */
function usedAt(iso: string, timezone: string, today: string): string {
  const at = atVenue(iso, timezone)
  return at.date === today ? clock(at.time, 'en') : shortDate(at.date, 'en')
}
