import { useEffect, useRef, useState } from 'react'
import type { AdminRun, CapacityChange, CapacityDay, CapacityPool, CapacitySlot } from '../../../shared/api-admin'
import type { PlaceKind, PlacesInput } from '../../../shared/api-marketing'
import { api, ApiFailure, qs } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Link, navigate, useQuery } from '../../lib/router'
import { Badge, Button, Failed, Loading, Note, TextInput, useToast } from '../../ui/kit'
import { orderWords, whole } from '../marketing/run-marketing'
import { Bar, Confirm, Dialog, DialogFoot, NumberField, Section, useForm, wholeFrom } from '../parts/parts'
import { addDays, dayLong, dayYear, hoursText, people, time, WEEK } from '../parts/words'

type Target = { kind: 'slot'; time: string; pool: CapacitySlot } | { kind: 'day'; pool: CapacityPool }
/** one date with both sellers. kept: how many places fever sells wherever a time has no number of its own */
type Day = CapacityDay & { kept: Record<PlaceKind, number> }
const nameOf = (t: Target): string => (t.kind === 'slot' ? time(t.time) : 'day tickets')
const clampDate = (d: string, min: string, max: string): string => (d < min ? min : d > max ? max : d)

/** "fever sells 60, and has sold 52" */
export function feverWords(f: CapacityPool['fever']): string {
  if (!f?.kept) return f?.sold ? `fever has sold ${f.sold}` : f?.own ? 'fever sells none' : ''
  return `fever sells ${f.kept}${f.sold ? `, and has sold ${f.sold}` : ''}`
}
/** how a sentence names a time, a day or the whole run */
const SAYS: Record<PlaceKind, { is: (t: string) => string; at: (t: string) => string; its: string }> = {
  slot: { is: t => time(t), at: t => `at ${time(t)}`, its: 'places' }, day: { is: () => 'this day', at: () => 'on this day', its: 'day tickets' }, open: { is: () => 'the run', at: () => 'with open tickets', its: 'open tickets' },
}
/** something wrong between the two sellers. keep and agreed: the number for fever that a button beside it writes down, before or after it was set at fever */
export interface Trouble { text: string; keep?: number; agreed?: number }
export function troubleAt(kind: PlaceKind, pool: CapacityPool, at = ''): Trouble[] {
  const f = pool.fever, out: Trouble[] = []
  if (!f) return out
  const hall = pool.hall ?? pool.capacity + f.kept, ours = pool.booked + pool.held, many = ours + f.sold - hall, says = SAYS[kind]
  if (f.sold > f.kept) {
    const keep = Math.min(f.sold, hall)
    out.push({ text: `fever has sold ${f.sold}, and ${f.kept ? `only ${f.kept} ${f.kept === 1 ? 'place is' : 'places are'}` : 'no places are'} kept for it.`, ...(keep > f.kept ? { keep } : {}) })
  } else {
    const most = Math.max(0, hall - ours, f.sold)
    if (most < f.kept) out.push({ text: `${says.is(at)} is ${people(ours + f.kept - hall)} too full if fever sells all its ${says.its}. set ${most} at fever for it.`, agreed: most })
  }
  if (many > 0) out.push({ text: `there ${many === 1 ? 'is' : 'are'} ${people(many)} too many ${says.at(at)}. move some of our orders, or ask fever to move theirs.` })
  return out
}

/** one date of a run: every entry time with how many are booked, by us and at fever, and the switches to close one or change how many it takes */
export default function RunCapacity({ run }: { run: AdminRun }) {
  const asked = useQuery().get('date') ?? ''
  const date = /^\d{4}-\d\d-\d\d$/.test(asked) ? asked : clampDate(run.today, run.starts_on, run.ends_on)
  const go = (d: string) => { if (d) navigate(`/admin/runs/${run.id}/capacity${qs({ date: d })}`, { replace: true, keepScroll: true }) }
  const both = `/api/admin/marketing/runs/${run.id}/places`
  const cap = useLoad(() => api.get<Day>(both + qs({ date })), [run.id, date])
  const toast = useToast()
  const [busy, setBusy] = useState('')
  const [closing, setClosing] = useState<Target | null>(null)
  const [sizing, setSizing] = useState<Target | null>(null)
  const [closingDay, setClosingDay] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const d = cap.data && cap.data.date === date ? cap.data : undefined   // never the day that was showing a moment ago
  const shown = useRef(date)
  shown.current = date
  const take = (next: Day) => { if (next.date === shown.current) cap.set(next) }

  /** what our own switches answer knows nothing of fever, so the day is asked for once more */
  const post = async (what: string, body: CapacityChange | { date: string; closed: boolean }) => {
    await api.post(`/api/admin/runs/${run.id}/${what}`, body)
    await api.get<Day>(both + qs({ date })).then(take, cap.reload)
  }
  const change = async (key: string, work: () => Promise<unknown>, done: string): Promise<boolean> => {
    setBusy(key); setFailed(null)
    try { await work(); toast(done); return true }
    catch (e) { const said = e instanceof ApiFailure ? e.message : 'that could not be saved'; setFailed(said); toast(said, true); return false }
    finally { setBusy('') }
  }
  const setClosed = (t: Target, closed: boolean) =>
    change(t.kind === 'slot' ? t.time : 'day', () => post('capacity', { date, kind: t.kind, ...(t.kind === 'slot' ? { time: t.time } : {}), closed }), `${nameOf(t)} ${closed ? 'closed' : 'open again'}`)
  const setDay = async (closed: boolean) => { if (await change('all', () => post('capacity/day', { date, closed }), closed ? 'the whole day is closed' : 'the whole day is open again')) setClosingDay(false) }
  /** writes down another number for fever at one time, before it is set at fever (keep) or after (agreed) */
  const setFever = (kind: PlaceKind, at: string, pool: CapacityPool, t: Trouble) => {
    const here = { date: kind === 'open' ? null : date, time: kind === 'slot' ? at : null }
    return change(`fever ${kind} ${at}`, async () => {
      if (t.keep !== undefined) return take(await api.put<Day>(both, { kind, date, time: here.time, fever: t.keep } satisfies PlacesInput))
      await api.post(`${both}/agreed`, { kind, seen: [{ ...here, most: t.agreed }] })
      await api.get<Day>(both + qs({ date })).then(take, cap.reload)
    }, t.keep !== undefined ? `${t.keep} places are kept for fever now` : `written down: fever sells ${t.agreed}`)
  }
  const sellsToo = (p: CapacityPool): boolean => !!p.fever && p.fever.kept + p.fever.sold > 0
  /** closing something nobody has booked needs no second question, unless fever goes on selling it */
  const askClose = (t: Target) => { if (t.pool.booked + t.pool.held > 0 || sellsToo(t.pool)) { setFailed(null); setClosing(t) } else void setClosed(t, true) }

  const outside = date < run.starts_on || date > run.ends_on
  const weekday = WEEK[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7].name
  /** a time that only fever has sold, on a day we are not open: there is nothing to close or to change */
  const onlyTheirs = (s: CapacitySlot): boolean => !d?.hours.length && s.booked + s.held === 0
  // on a day we are closed there are no day tickets either, unless somebody has one already
  const day = d?.day && run.day_capacity != null && (d.hours.length || d.day.booked + d.day.held) ? d.day : null
  // people fever sold a day without a time to, or a ticket without a day, although the run sells no such tickets
  const noTime = d?.day && run.day_capacity == null ? d.day.fever?.sold ?? 0 : 0
  const open = d?.open && run.open_capacity != null ? d.open : null, noDay = d?.open && !open ? d.open.fever?.sold ?? 0 : 0
  const sellable = d ? [...d.slots.filter(s => !s.past && !onlyTheirs(s)), ...(day ? [day] : [])] : []
  const allClosed = sellable.length > 0 && sellable.every(s => s.closed)
  const dayBooked = d ? d.slots.reduce((n, s) => n + s.booked, 0) + (d.day?.booked ?? 0) : 0
  const dayFever = d ? d.slots.reduce((n, s) => n + (s.fever?.sold ?? 0), 0) + (d.day?.fever?.sold ?? 0) : 0, dayKept = d ? d.slots.reduce((n, s) => n + (s.fever?.kept ?? 0), 0) : 0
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
                  : `not open on a ${weekday}`}{dayFever && d.hours.length ? ` · ${dayFever} more at fever` : ''}
              </span>
            </div>
            {dayBooked > 0 ? <Link className="btn small ghost" to={ordersLink}>the orders for this day</Link> : null}
          </div>

          {dayFever && !d.hours.length && date >= d.today ? <Note tone="warn">fever has sold {dayFever} for this day, and the exhibition is closed then. ask fever to move them, or open the day in the run's details.</Note> : null}
          {noTime && d.hours.length ? (
            <Note tone={dayFever > dayKept && date >= d.today ? 'warn' : undefined}>
              fever has sold {noTime} for this day without telling us an entry time.{dayFever > dayKept ? ` that makes ${dayFever} from fever in all, and ${dayKept ? `only ${dayKept}` : 'no'} places are kept for it on this day. keep more at the times they will come.` : ''}
            </Note>
          ) : null}

          {!d.slots.length && !day ? (
            <div className="admin-empty">{outside ? 'choose a date inside the run.' : d.closed_date ? 'nothing is sold for this date. closed dates are set in the run\'s details.' : `there are no entry times on this date. opening hours are set in the run's details.`}</div>
          ) : (
            <div className="bo-table-card scroll-x">
              {d.slots.map(s => {
                const target: Target = { kind: 'slot', time: s.time, pool: s }
                return (
                  <PoolRow key={s.time} name={time(s.time)} pool={s} own={d.slot_capacity} kept={d.kept.slot} past={s.past} theirs={onlyTheirs(s)} busy={busy === s.time} setting={busy === `fever slot ${s.time}`}
                    trouble={s.past || !d.hours.length ? [] : troubleAt('slot', s, s.time)} onFever={t => setFever('slot', s.time, s, t)}
                    onClose={() => askClose(target)} onReopen={() => setClosed(target, false)} onSize={() => { setFailed(null); setSizing(target) }} />
                )
              })}
              {day ? (
                <PoolRow name="day tickets" pool={day} own={run.day_capacity ?? day.capacity} kept={d.kept.day} past={date < d.today} busy={busy === 'day'} setting={busy === 'fever day '}
                  trouble={date < d.today || !d.hours.length ? [] : troubleAt('day', day)} onFever={t => setFever('day', '', day, t)}
                  onClose={() => askClose({ kind: 'day', pool: day })} onReopen={() => setClosed({ kind: 'day', pool: day }, false)} onSize={() => { setFailed(null); setSizing({ kind: 'day', pool: day }) }} />
              ) : null}
            </div>
          )}

          {open ? (
            <div className="bo-card" style={{ gap: 10 }}>
              <div className="row between wrapping"><span className="strong">open tickets, for the whole run</span><span className="muted small num">{open.booked} sold{open.held ? ` · ${open.held} being paid for` : ''} · of {open.capacity}{feverWords(open.fever) ? ` · ${feverWords(open.fever)}` : ''}</span></div>
              <Bar part={(open.booked + open.held) / Math.max(1, open.capacity)} label={`${open.booked} of ${open.capacity} open tickets sold`} />
              {run.today > run.ends_on ? null : <Troubles list={troubleAt('open', open)} busy={busy === 'fever open '} onFever={t => setFever('open', '', open, t)} />}
              <span className="bo-help">open tickets are not tied to a date. how many there are is set in the run's details{sellsToo(open) ? ', and how many of them fever sells under "guests and fever"' : ''}.</span>
            </div>
          ) : null}
          {noDay ? <Note>fever has sold {noDay} without telling us a day.</Note> : null}
        </>
      )}

      <Confirm open={!!closing} onClose={() => setClosing(null)} busy={!!busy} error={failed}
        title={closing ? `close ${nameOf(closing)} on ${dayYear(date)}?` : ''} label={closing ? `close ${nameOf(closing)}` : 'close'}
        onYes={async () => { if (closing && await setClosed(closing, true)) setClosing(null) }}>
        {closing ? (
          <>
            {closing.pool.booked + closing.pool.held > 0 ? (
              <>
                <p><b className="strong">{people(closing.pool.booked)} {closing.pool.booked === 1 ? 'is' : 'are'} already booked</b>{closing.pool.held ? `, and ${closing.pool.held} more ${closing.pool.held === 1 ? 'is' : 'are'} paying right now` : ''}.</p>
                <p>closing stops new sales for it. it cancels nothing: those tickets stay valid, the door still lets them in, and nobody is told.</p>
                <p>if they should not come, move or refund their orders one by one from <Link to={ordersLink}>the orders for this day</Link>.</p>
              </>
            ) : <p>nobody has booked it with us yet. closing stops our sales for it.</p>}
            {sellsToo(closing.pool) ? <FeverGoesOn sold={closing.pool.fever!.sold} /> : null}
          </>
        ) : null}
      </Confirm>

      <Confirm open={closingDay} onClose={() => setClosingDay(false)} busy={busy === 'all'} error={failed} title={`close all of ${dayYear(date)}?`} label="close the whole day" onYes={() => setDay(true)}>
        <p>every entry time{day ? ' and the day tickets' : ''} of this date stop{day ? '' : 's'} being sold.</p>
        <p>{dayBooked > 0 ? <><b className="strong">{people(dayBooked)} {dayBooked === 1 ? 'is' : 'are'} already booked that day.</b> closing cancels nothing: their tickets stay valid and nobody is told. move or refund their orders yourself if they should not come.</> : 'nobody is booked that day yet.'}</p>
        {sellable.some(sellsToo) ? <FeverGoesOn sold={dayFever} /> : null}
        <p>you can reopen the day at any time.</p>
      </Confirm>

      <SizeDialog target={sizing} date={date} onClose={() => setSizing(null)} run={run} own={sizing?.kind === 'day' ? run.day_capacity ?? 0 : d?.slot_capacity ?? run.slot_capacity} kept={d && sizing ? d.kept[sizing.kind] : 0}
        onSave={async (hall, fever) => {
          if (!sizing || !d) return
          const { kind } = sizing, own = kind === 'day' ? run.day_capacity ?? 0 : d.slot_capacity, at = kind === 'slot' ? { time: sizing.time } : {}
          if (fever === undefined) {
            await post('capacity', { date, kind, ...at, capacity: hall })
            return toast(`${nameOf(sizing)} now takes ${hall ?? own}`)
          }
          // the run's own numbers are not written down for this time: it goes along when they change
          take(await api.put<Day>(both, { kind, date, time: at.time ?? null, hall: hall === own ? null : hall, fever: fever === d.kept[kind] ? null : fever } satisfies PlacesInput))
          const theirs = fever ?? d.kept[kind]
          toast(`${nameOf(sizing)}: ${Math.max(0, (hall ?? own) - theirs)} for us, ${theirs} for fever`)
        }} />
      {failed && !closing && !closingDay && !sizing ? <Note tone="bad">{failed}</Note> : null}
    </Section>
  )
}

const FeverGoesOn = ({ sold }: { sold: number }) => <p><b className="strong">fever keeps selling until you close it there too.</b>{sold ? ` it has sold ${sold} already.` : ''}</p>

/** what is wrong between the two sellers, each with the button that puts our side right */
function Troubles({ list, busy, onFever }: { list: Trouble[]; busy: boolean; onFever: (t: Trouble) => void }) {
  return <>{list.map(t => (
    <Note key={t.text} tone="warn">
      <div className="row wrapping between" style={{ gap: '8px 16px' }}>
        <span style={{ flex: '1 1 240px', minWidth: 0 }}>{t.text}</span>
        {t.keep !== undefined ? <Button size="small" busy={busy} onClick={() => onFever(t)}>keep {t.keep} for fever</Button> : null}
        {t.agreed !== undefined ? <Button size="small" busy={busy} onClick={() => onFever(t)}>i have set {t.agreed} at fever</Button> : null}
      </div>
    </Note>
  ))}</>
}

function PoolRow({ name, pool, own, kept, past, theirs, busy, setting, trouble, onFever, onClose, onReopen, onSize }: {
  name: string; pool: CapacityPool; own: number; kept: number; past: boolean; theirs?: boolean; busy: boolean; setting: boolean; trouble: Trouble[]; onFever: (t: Trouble) => void; onClose: () => void; onReopen: () => void; onSize: () => void
}) {
  const taken = pool.booked + pool.held, full = taken >= pool.capacity, fever = feverWords(theirs && pool.fever ? { ...pool.fever, kept: 0 } : pool.fever)
  /** what keeps us from selling here, if anything does */
  const shut = pool.closed || theirs ? <Badge tone="off" line>closed</Badge> : past ? null : !pool.capacity && !taken && pool.fever?.kept ? <Badge tone="off">only fever</Badge> : full ? <Badge tone="warn">full</Badge> : null
  return (
    <div className={`bo-cap-row ${pool.closed || theirs ? 'shut' : ''} ${past ? 'gone' : ''}`}>
      <span className="time">{name}</span>
      <div className="bo-cap-count">
        {theirs ? null : <Bar part={taken / Math.max(1, pool.capacity)} label={`${pool.booked} of ${pool.capacity} booked`} />}
        <span className="muted small num">
          {theirs ? fever : <>{pool.booked} booked{pool.held ? ` · ${pool.held} being paid for` : ''} · of {pool.capacity}{fever ? ` · ${fever}` : ''}</>}
          {pool.override != null ? <span className="faint"> (the run's own is {own}{pool.fever ? `, with ${kept} for fever` : ''})</span> : null}
        </span>
      </div>
      <span className={`state ${shut ? '' : 'quiet'}`}>{shut ?? (past ? <span className="faint small">over</span> : <Badge tone="ok">on sale</Badge>)}</span>
      <span className="acts">
        {past || theirs ? null : (
          <>
            <Button size="small" variant="ghost" onClick={onSize}>capacity</Button>
            {pool.closed ? <Button size="small" busy={busy} onClick={onReopen}>reopen</Button> : <Button size="small" busy={busy} onClick={onClose}>close</Button>}
          </>
        )}
      </span>
      {trouble.length ? <div className="stack troubles"><Troubles list={trouble} busy={setting} onFever={onFever} /></div> : null}
    </div>
  )
}

/** how many people come in at one time and, where fever sells too, how many of them are fever's. onSave: null = as the run. Without fever its number is left out */
function SizeDialog({ target, date, own, kept, run, onClose, onSave }: { target: Target | null; date: string; own: number; kept: number; run: AdminRun; onClose: () => void; onSave: (hall: number | null, fever?: number | null) => Promise<void> }) {
  const [hall, setHall] = useState('')
  const [fever, setFever] = useState('')
  const form = useForm()
  useEffect(() => { if (target) { setHall(String(target.pool.hall ?? target.pool.capacity)); setFever(String(target.pool.fever?.kept ?? 0)); form.clear() } }, [target])   // eslint-disable-line react-hooks/exhaustive-deps
  if (!target) return <Dialog open={false} onClose={onClose} title="">{null}</Dialog>
  const { pool } = target, f = pool.fever, taken = pool.booked + pool.held
  const typed = whole(hall), theirs = f ? whole(fever) : 0, ours = typed === null || theirs === null || theirs > typed ? null : typed - theirs
  const save = (back = false) => form.run(async (problems, check) => {
    if (back) await onSave(null, f ? null : undefined)
    else {
      const n = wholeFrom(hall, f ? 'hall' : 'capacity', problems, { min: 0, max: 1_000_000 }), of = f ? wholeFrom(fever, 'fever', problems, { min: 0 }) : undefined
      if (n !== null && of != null && of > n) problems.fever = `that is more than the ${n} who can come in`
      check()
      await onSave(n, of)
    }
    onClose()
  })
  return (
    <Dialog open onClose={onClose} title={`how many people ${nameOf(target)} takes`}>
      <p className="muted small">{dayYear(date)} · {pool.booked} booked{pool.held ? `, ${pool.held} being paid for` : ''}{f?.sold ? `, and ${f.sold} at fever` : ''}. the run's own number is {own}{f ? `, with ${kept} for fever` : ''}.</p>
      {f ? (
        <>
          <NumberField label={target.kind === 'slot' ? `how many people can come in at ${time(target.time)}?` : 'how many day tickets are there for this day?'} unit="people" value={hall} onChange={setHall} error={form.say('hall')} />
          <NumberField label="how many of them does fever sell?" unit="people" value={fever} onChange={setFever} error={form.say('fever')} hint={orderWords(f.kept, theirs) || undefined} />
          {ours === null ? null : <p className="strong">{ours ? `so we sell ${ours}.` : 'so we sell none.'}</p>}
        </>
      ) : <NumberField label="people" unit="people" value={hall} onChange={setHall} error={form.say('capacity')} />}
      {ours !== null && ours < (f ? taken : pool.booked)
        ? <Note tone="warn">that is fewer than the {f ? taken : pool.booked} already booked{f ? ' with us' : ''}. nobody is cancelled: it simply shows as full until enough people move or are refunded.{f && theirs && typed !== null ? ` if fever sells all of its ${theirs}, ${people(taken + theirs - typed)} too many will come.` : ''}</Note>
        : <p className="bo-help">this changes only {target.kind === 'slot' ? 'this one entry time on this date' : 'the day tickets of this date'}. {run.status === 'on_sale' ? 'it applies to sales from now on.' : ''}</p>}
      {pool.override != null ? <div><Button size="small" variant="ghost" icon="undo" disabled={form.busy} onClick={() => save(true)}>back to the run's own {f ? 'numbers' : `number (${own})`}</Button></div> : null}
      <DialogFoot form={form} label="save" onSave={() => save()} onCancel={onClose} />
    </Dialog>
  )
}
