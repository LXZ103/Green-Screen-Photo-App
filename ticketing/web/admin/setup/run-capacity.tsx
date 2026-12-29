import { useEffect, useState } from 'react'
import type { AdminRun, CapacityChange, CapacityDay, CapacityPool, CapacitySlot } from '../../../shared/api-admin'
import { api, ApiFailure, qs } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Link, navigate, useQuery } from '../../lib/router'
import { Badge, Button, Failed, Loading, Note, TextInput, useToast } from '../../ui/kit'
import { Bar, Confirm, Dialog, DialogFoot, NumberField, Section, useForm, wholeFrom } from '../parts/parts'
import { addDays, dayLong, dayYear, hoursText, people, time, WEEK } from '../parts/words'

type Target = { kind: 'slot'; time: string; pool: CapacitySlot } | { kind: 'day'; pool: CapacityPool }
const nameOf = (t: Target): string => (t.kind === 'slot' ? time(t.time) : 'day tickets')
const clampDate = (d: string, min: string, max: string): string => (d < min ? min : d > max ? max : d)

/** one date of a run: every entry time with how many are booked, and the switches to close one or change how many it takes */
export default function RunCapacity({ run }: { run: AdminRun }) {
  const asked = useQuery().get('date') ?? ''
  const date = /^\d{4}-\d\d-\d\d$/.test(asked) ? asked : clampDate(run.today, run.starts_on, run.ends_on)
  const go = (d: string) => { if (d) navigate(`/admin/runs/${run.id}/capacity${qs({ date: d })}`, { replace: true, keepScroll: true }) }
  const cap = useLoad(() => api.get<CapacityDay>(`/api/admin/runs/${run.id}/capacity${qs({ date })}`), [run.id, date])
  const toast = useToast()
  const [busy, setBusy] = useState('')
  const [closing, setClosing] = useState<Target | null>(null)
  const [sizing, setSizing] = useState<Target | null>(null)
  const [closingDay, setClosingDay] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const d = cap.data && cap.data.date === date ? cap.data : undefined   // never the day that was showing a moment ago

  const change = async (key: string, body: CapacityChange, done: string): Promise<boolean> => {
    setBusy(key); setFailed(null)
    try { cap.set(await api.post<CapacityDay>(`/api/admin/runs/${run.id}/capacity`, body)); toast(done); return true }
    catch (e) { const said = e instanceof ApiFailure ? e.message : 'that could not be saved'; setFailed(said); toast(said, true); return false }
    finally { setBusy('') }
  }
  const setClosed = (t: Target, closed: boolean) =>
    change(t.kind === 'slot' ? t.time : 'day', { date, kind: t.kind, ...(t.kind === 'slot' ? { time: t.time } : {}), closed }, `${nameOf(t)} ${closed ? 'closed' : 'open again'}`)
  const setDay = async (closed: boolean) => {
    setBusy('all'); setFailed(null)
    try { cap.set(await api.post<CapacityDay>(`/api/admin/runs/${run.id}/capacity/day`, { date, closed })); toast(closed ? 'the whole day is closed' : 'the whole day is open again'); setClosingDay(false) }
    catch (e) { const said = e instanceof ApiFailure ? e.message : 'that could not be saved'; setFailed(said); toast(said, true) }
    finally { setBusy('') }
  }
  /** closing something nobody has booked needs no second question */
  const askClose = (t: Target) => { if (t.pool.booked + t.pool.held > 0) { setFailed(null); setClosing(t) } else void setClosed(t, true) }

  const outside = date < run.starts_on || date > run.ends_on
  const weekday = WEEK[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7].name
  const sellable = d ? [...d.slots.filter(s => !s.past), ...(d.day ? [d.day] : [])] : []
  const allClosed = sellable.length > 0 && sellable.every(s => s.closed)
  const dayBooked = d ? d.slots.reduce((n, s) => n + s.booked, 0) + (d.day?.booked ?? 0) : 0
  const ordersLink = `/admin/orders${qs({ run: run.id, visit_from: date, visit_to: date })}`

  return (
    <Section title="capacity and closures"
      hint="closing an entry time stops new sales for it and nothing else: people already booked keep valid tickets and are not told. to cancel them, move or refund their orders.">
      <div className="row wrapping between">
        <div className="bo-inline">
          <Button size="small" icon="chevron-left" aria-label="the day before" disabled={date <= run.starts_on} onClick={() => go(addDays(date, -1))} />
          <TextInput className="small" type="date" aria-label="date" value={date} min={run.starts_on} max={run.ends_on} onChange={e => go(e.target.value)} />
          <Button size="small" icon="chevron-right" aria-label="the day after" disabled={date >= run.ends_on} onClick={() => go(addDays(date, 1))} />
          {date !== run.today && run.today >= run.starts_on && run.today <= run.ends_on ? <Button size="small" variant="ghost" onClick={() => go(run.today)}>today</Button> : null}
        </div>
        {d && sellable.length && date >= d.today ? (
          allClosed
            ? <Button size="small" icon="undo" busy={busy === 'all'} onClick={() => setDay(false)}>reopen the whole day</Button>
            : <Button size="small" icon="lock" busy={busy === 'all'} onClick={() => { setFailed(null); setClosingDay(true) }}>close the whole day</Button>
        ) : null}
      </div>

      {!d ? (cap.error ? <Failed error={cap.error} retry={cap.reload} /> : <Loading />) : (
        <>
          <div className="row wrapping between">
            <div>
              <h3 style={{ fontSize: 17 }}>{dayLong(date)}{date === d.today ? <span className="faint"> · today</span> : null}</h3>
              <span className="muted small">
                {outside ? `outside the run, which is from ${dayYear(run.starts_on)} to ${dayYear(run.ends_on)}`
                  : d.closed_date ? 'one of the run\'s closed dates'
                  : d.hours.length ? `open ${hoursText(d.hours)} · ${people(dayBooked)} booked`
                  : `not open on a ${weekday}`}
              </span>
            </div>
            {dayBooked > 0 ? <Link className="btn small ghost" to={ordersLink}>the orders for this day</Link> : null}
          </div>

          {!d.slots.length && !d.day ? (
            <div className="admin-empty">{outside ? 'choose a date inside the run.' : d.closed_date ? 'nothing is sold for this date. closed dates are set in the run\'s details.' : `there are no entry times on this date. opening hours are set in the run's details.`}</div>
          ) : (
            <div className="bo-table-card scroll-x">
              {d.slots.map(s => {
                const target: Target = { kind: 'slot', time: s.time, pool: s }
                return (
                  <PoolRow key={s.time} name={time(s.time)} pool={s} own={d.slot_capacity} past={s.past} busy={busy === s.time}
                    onClose={() => askClose(target)} onReopen={() => setClosed(target, false)} onSize={() => { setFailed(null); setSizing(target) }} />
                )
              })}
              {d.day ? (
                <PoolRow name="day tickets" pool={d.day} own={run.day_capacity ?? d.day.capacity} past={date < d.today} busy={busy === 'day'}
                  onClose={() => askClose({ kind: 'day', pool: d.day! })} onReopen={() => setClosed({ kind: 'day', pool: d.day! }, false)} onSize={() => { setFailed(null); setSizing({ kind: 'day', pool: d.day! }) }} />
              ) : null}
            </div>
          )}

          {d.open ? (
            <div className="bo-card" style={{ gap: 10 }}>
              <div className="row between wrapping"><span className="strong">open tickets, for the whole run</span><span className="muted small num">{d.open.booked} sold{d.open.held ? ` · ${d.open.held} being paid for` : ''} · of {d.open.capacity}</span></div>
              <Bar part={(d.open.booked + d.open.held) / Math.max(1, d.open.capacity)} label={`${d.open.booked} of ${d.open.capacity} open tickets sold`} />
              <span className="bo-help">open tickets are not tied to a date. how many there are is set in the run's details.</span>
            </div>
          ) : null}
        </>
      )}

      <Confirm open={!!closing} onClose={() => setClosing(null)} busy={!!busy} error={failed}
        title={closing ? `close ${nameOf(closing)} on ${dayYear(date)}?` : ''} label={closing ? `close ${nameOf(closing)}` : 'close'}
        onYes={async () => { if (closing && await setClosed(closing, true)) setClosing(null) }}>
        {closing ? (
          <>
            <p><b className="strong">{people(closing.pool.booked)} {closing.pool.booked === 1 ? 'is' : 'are'} already booked</b>{closing.pool.held ? `, and ${closing.pool.held} more ${closing.pool.held === 1 ? 'is' : 'are'} paying right now` : ''}.</p>
            <p>closing stops new sales for it. it cancels nothing: those tickets stay valid, the door still lets them in, and nobody is told.</p>
            <p>if they should not come, move or refund their orders one by one from <Link to={ordersLink}>the orders for this day</Link>.</p>
          </>
        ) : null}
      </Confirm>

      <Confirm open={closingDay} onClose={() => setClosingDay(false)} busy={busy === 'all'} error={failed} title={`close all of ${dayYear(date)}?`} label="close the whole day" onYes={() => setDay(true)}>
        <p>every entry time{d?.day ? ' and the day tickets' : ''} of this date stop being sold.</p>
        <p>{dayBooked > 0 ? <><b className="strong">{people(dayBooked)} {dayBooked === 1 ? 'is' : 'are'} already booked that day.</b> closing cancels nothing: their tickets stay valid and nobody is told. move or refund their orders yourself if they should not come.</> : 'nobody is booked that day yet.'}</p>
        <p>you can reopen the day at any time.</p>
      </Confirm>

      <SizeDialog target={sizing} date={date} onClose={() => setSizing(null)} run={run} own={sizing?.kind === 'day' ? run.day_capacity ?? 0 : d?.slot_capacity ?? run.slot_capacity}
        onSave={async capacity => { if (!sizing) return false; return change(sizing.kind === 'slot' ? sizing.time : 'day', { date, kind: sizing.kind, ...(sizing.kind === 'slot' ? { time: sizing.time } : {}), capacity }, `${nameOf(sizing)} now takes ${capacity ?? (sizing.kind === 'day' ? run.day_capacity : run.slot_capacity)}`) }} />
      {failed && !closing && !closingDay && !sizing ? <Note tone="bad">{failed}</Note> : null}
    </Section>
  )
}

function PoolRow({ name, pool, own, past, busy, onClose, onReopen, onSize }: { name: string; pool: CapacityPool; own: number; past: boolean; busy: boolean; onClose: () => void; onReopen: () => void; onSize: () => void }) {
  const taken = pool.booked + pool.held
  const full = taken >= pool.capacity
  return (
    <div className={`bo-cap-row ${pool.closed ? 'shut' : ''} ${past ? 'gone' : ''}`}>
      <span className="time">{name}</span>
      <div className="bo-cap-count">
        <Bar part={taken / Math.max(1, pool.capacity)} label={`${pool.booked} of ${pool.capacity} booked`} />
        <span className="muted small num">{pool.booked} booked{pool.held ? ` · ${pool.held} being paid for` : ''} · of {pool.capacity}{pool.override != null ? <span className="faint"> (the run's own is {own})</span> : null}</span>
      </div>
      <span className="state">
        {pool.closed ? <Badge tone="off" line>closed</Badge> : past ? <span className="faint small">over</span> : full ? <Badge tone="warn">full</Badge> : <Badge tone="ok">on sale</Badge>}
      </span>
      <span className="acts">
        {past ? null : (
          <>
            <Button size="small" variant="ghost" onClick={onSize}>capacity</Button>
            {pool.closed ? <Button size="small" busy={busy} onClick={onReopen}>reopen</Button> : <Button size="small" busy={busy} onClick={onClose}>close</Button>}
          </>
        )}
      </span>
    </div>
  )
}

function SizeDialog({ target, date, own, run, onClose, onSave }: { target: Target | null; date: string; own: number; run: AdminRun; onClose: () => void; onSave: (capacity: number | null) => Promise<boolean> }) {
  const [text, setText] = useState('')
  const form = useForm()
  useEffect(() => { if (target) { setText(String(target.pool.capacity)); form.clear() } }, [target])   // eslint-disable-line react-hooks/exhaustive-deps
  if (!target) return <Dialog open={false} onClose={onClose} title="">{null}</Dialog>
  const typed = /^\d+$/.test(text.trim()) ? Number(text.trim()) : null
  const save = (capacity: number | null) => form.run(async (problems, check) => {
    if (capacity !== null) { const n = wholeFrom(text, 'capacity', problems, { min: 0, max: 1_000_000 }); check(); capacity = n }
    if (await onSave(capacity)) onClose()
  })
  return (
    <Dialog open onClose={onClose} title={`how many people ${nameOf(target)} takes`}>
      <p className="muted small">{dayYear(date)} · {target.pool.booked} booked{target.pool.held ? `, ${target.pool.held} being paid for` : ''}. the run's own number is {own}.</p>
      <NumberField label="people" unit="people" value={text} onChange={setText} error={form.say('capacity')} />
      {typed !== null && typed < target.pool.booked
        ? <Note tone="warn">that is fewer than the {target.pool.booked} already booked. nobody is cancelled: it simply shows as full until enough people move or are refunded.</Note>
        : <p className="bo-help">this changes only {target.kind === 'slot' ? 'this one entry time on this date' : 'the day tickets of this date'}. {run.status === 'on_sale' ? 'it applies to sales from now on.' : ''}</p>}
      {target.pool.override != null ? <div><Button size="small" variant="ghost" icon="undo" disabled={form.busy} onClick={() => save(null)}>back to the run's own number ({own})</Button></div> : null}
      <DialogFoot form={form} label="save" onSave={() => save(typed ?? 0)} onCancel={onClose} />
    </Dialog>
  )
}
