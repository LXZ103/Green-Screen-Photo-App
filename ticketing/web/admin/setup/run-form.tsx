import { useEffect, useState, type ReactNode } from 'react'
import type { Weekday, Weekly } from '../../../shared/api'
import type { AdminExhibition, AdminRun, AdminVenue, RunImpact, RunInput, RunStatus } from '../../../shared/api-admin'
import { RUN_STATUSES } from '../../../shared/api-admin'
import { api, qs } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Link, navigate } from '../../lib/router'
import { Button, Field, Note, Segmented, Select, TextInput, useToast } from '../../ui/kit'
import { NumberField, Problem, SaveBar, Section, useForm, Waiting, wholeFrom, type Errors, type Form } from '../parts/parts'
import { COMING, day, dayYear, entryTimes, isComing, moneyFrom, MoneyField, moneyText, people, plural, RUN_STATUS, time, WEEK } from '../parts/words'

interface Fields {
  exhibition_id: string; venue_id: string; slug: string; status: RunStatus
  starts_on: string; ends_on: string
  weekly: Weekly; closed_dates: string[]; peak_dates: string[]
  slot_minutes: string; slot_capacity: string; last_entry_minutes: string
  day_capacity: string; open_capacity: string
  fee: string; fee_display: 'included' | 'added'
  guests_move: 'hours' | 'staff'; cutoff: string
  early: string; late: string
}

const DEFAULT_HOURS: [string, string][] = [['10:00', '18:00']]
const blank = (): Fields => ({
  exhibition_id: '', venue_id: '', slug: '', status: 'draft', starts_on: '', ends_on: '',
  weekly: { mon: DEFAULT_HOURS, tue: DEFAULT_HOURS, wed: DEFAULT_HOURS, thu: DEFAULT_HOURS, fri: DEFAULT_HOURS, sat: DEFAULT_HOURS, sun: DEFAULT_HOURS },
  closed_dates: [], peak_dates: [], slot_minutes: '30', slot_capacity: '40', last_entry_minutes: '60', day_capacity: '', open_capacity: '',
  fee: '', fee_display: 'added', guests_move: 'hours', cutoff: '24', early: '15', late: '30',
})
const fromRun = (r: AdminRun): Fields => ({
  exhibition_id: r.exhibition_id, venue_id: r.venue_id, slug: r.slug, status: r.status, starts_on: r.starts_on, ends_on: r.ends_on,
  weekly: r.weekly, closed_dates: r.closed_dates, peak_dates: r.peak_dates,
  slot_minutes: String(r.slot_minutes), slot_capacity: String(r.slot_capacity), last_entry_minutes: String(r.last_entry_minutes),
  day_capacity: r.day_capacity == null ? '' : String(r.day_capacity), open_capacity: r.open_capacity == null ? '' : String(r.open_capacity),
  fee: r.fee_per_ticket ? moneyText(r.fee_per_ticket, r.currency) : '', fee_display: r.fee_display,
  guests_move: r.reschedule_cutoff_hours == null ? 'staff' : 'hours', cutoff: r.reschedule_cutoff_hours == null ? '24' : String(r.reschedule_cutoff_hours),
  early: String(r.early_minutes), late: String(r.late_minutes),
})
const slugify = (s: string): string => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

/** the part of a run that decides which days and entry times exist */
const scheduleOf = (f: Fields, problems: Errors) => {
  if (!f.starts_on) problems.starts_on = 'needed'
  if (!f.ends_on) problems.ends_on = 'needed'
  if (f.starts_on && f.ends_on && f.ends_on < f.starts_on) problems.ends_on = 'the last day cannot be before the first day'
  for (const { key, name } of WEEK) {
    for (const [open, close] of f.weekly[key]) {
      if (!open || !close) problems[`weekly.${key}`] = `give ${name} an opening and a closing time, or remove the row`
      else if (close <= open) problems[`weekly.${key}`] = 'closing has to be after opening'
    }
  }
  return {
    starts_on: f.starts_on, ends_on: f.ends_on, weekly: f.weekly, closed_dates: f.closed_dates,
    slot_minutes: wholeFrom(f.slot_minutes, 'slot_minutes', problems, { min: 5, max: 240 }) ?? 0,
    last_entry_minutes: wholeFrom(f.last_entry_minutes, 'last_entry_minutes', problems, { min: 0, max: 600 }) ?? 0,
  }
}

/** a run's details: where and when, hours, entry times, fees and the rules for moving. Also the form for a new run. */
export default function RunForm({ run, onSaved }: { run: AdminRun | null; onSaved?: (run: AdminRun) => void }) {
  const lists = useLoad(async () => ({ exhibitions: await api.get<AdminExhibition[]>('/api/admin/exhibitions'), venues: await api.get<AdminVenue[]>('/api/admin/venues') }), [])
  return <Waiting of={lists}>{l => <Loaded run={run} onSaved={onSaved} exhibitions={l.exhibitions} venues={l.venues} />}</Waiting>
}

function Loaded({ run, onSaved, exhibitions, venues }: { run: AdminRun | null; onSaved?: (run: AdminRun) => void; exhibitions: AdminExhibition[]; venues: AdminVenue[] }) {
  const [f, setF] = useState<Fields>(() => (run ? fromRun(run) : blank()))
  const [slugTouched, setSlugTouched] = useState(!!run)
  const set = (change: Partial<Fields>) => setF(now => ({ ...now, ...change }))
  const form = useForm()
  const toast = useToast()
  const venue = venues.find(v => v.id === f.venue_id)
  const exhibition = exhibitions.find(e => e.id === f.exhibition_id)
  const currency = venue?.currency ?? run?.currency ?? 'USD'
  const locked = !!run && run.orders > 0

  // a new run's address follows its exhibition and city until someone types their own
  useEffect(() => {
    if (!slugTouched && exhibition && venue) setF(now => ({ ...now, slug: `${exhibition.slug}-${slugify(venue.city)}` }))
  }, [slugTouched, exhibition, venue])

  // what the dates and hours as they now stand would leave behind, asked a moment after the last change
  const quiet: Errors = {}
  const schedule = scheduleOf(f, quiet)
  const scheduleKey = Object.keys(quiet).length ? '' : JSON.stringify(schedule)
  const savedKey = run ? JSON.stringify(scheduleOf(fromRun(run), {})) : ''
  const [impact, setImpact] = useState<RunImpact | null>(null)
  useEffect(() => {
    if (!run || !run.upcoming_people || !scheduleKey) { setImpact(null); return }
    let live = true
    const timer = setTimeout(() => { api.post<RunImpact>(`/api/admin/runs/${run.id}/impact`, JSON.parse(scheduleKey)).then(i => { if (live) setImpact(i) }, () => { if (live) setImpact(null) }) }, 500)
    return () => { live = false; clearTimeout(timer) }
  }, [run, scheduleKey])
  const stranded = impact ? impact.closed_day_people + impact.no_time_people : 0
  // the same question is asked of the dates and hours as they are saved: people left behind by an earlier change stay in view until they are looked after
  const asSaved = scheduleKey === savedKey
  const leftBehind = impact ? [
    impact.closed_day_people ? `${people(impact.closed_day_people)} on a day that is closed` : '',
    impact.no_time_people ? `${people(impact.no_time_people)} at an entry time that no longer exists` : '',
  ].filter(Boolean).join(' and ') : ''

  const save = () => form.run(async (problems, check) => {
    if (!f.exhibition_id) problems.exhibition_id = 'choose an exhibition'
    if (!f.venue_id) problems.venue_id = 'choose a venue'
    if (!f.slug.trim()) problems.slug = 'needed'
    const body: RunInput = {
      exhibition_id: f.exhibition_id, venue_id: f.venue_id, slug: f.slug.trim(), status: f.status, ...scheduleOf(f, problems), peak_dates: f.peak_dates,
      slot_capacity: wholeFrom(f.slot_capacity, 'slot_capacity', problems, { min: 1 }) ?? 0,
      day_capacity: wholeFrom(f.day_capacity, 'day_capacity', problems, { min: 1, empty: 'null' }),
      open_capacity: wholeFrom(f.open_capacity, 'open_capacity', problems, { min: 1, empty: 'null' }),
      fee_per_ticket: moneyFrom(f.fee, currency, 'fee_per_ticket', problems, { empty: 'null' }) ?? 0, fee_display: f.fee_display,
      reschedule_cutoff_hours: f.guests_move === 'staff' ? null : wholeFrom(f.cutoff, 'reschedule_cutoff_hours', problems, { min: 0, max: 720 }),
      early_minutes: wholeFrom(f.early, 'early_minutes', problems, { min: 0, max: 600 }) ?? 0,
      late_minutes: wholeFrom(f.late, 'late_minutes', problems, { min: 0, max: 600 }) ?? 0,
    }
    check()
    if (run) {
      const saved = await api.put<AdminRun>(`/api/admin/runs/${run.id}`, body)
      setF(fromRun(saved)); onSaved?.(saved)
      toast('saved')
    } else {
      const made = await api.post<AdminRun>('/api/admin/runs', body)
      toast('saved as a draft: now add what it sells')
      navigate(`/admin/runs/${made.id}/tickets`)
    }
  })

  // an example of what the entry-time numbers mean, from the first day of the week that is open
  const sample = WEEK.find(d => f.weekly[d.key].length)
  const sampleTimes = sample ? entryTimes(f.weekly[sample.key], Number(f.slot_minutes), Number(f.last_entry_minutes) || 0) : []
  const perDay = sampleTimes.length * (Number(f.slot_capacity) || 0)

  if (!exhibitions.length || !venues.length) {
    return (
      <div className="admin-empty stack" style={{ alignItems: 'center' }}>
        <p>a run is an exhibition at a venue, so both have to exist first.</p>
        <div className="row wrapping">
          {!exhibitions.length ? <Link className="btn" to="/admin/exhibitions/new">add an exhibition</Link> : null}
          {!venues.length ? <Link className="btn" to="/admin/venues/new">add a venue</Link> : null}
        </div>
      </div>
    )
  }

  return (
    <>
      <Section title="what and where">
        <div className="admin-form">
          <Field label="exhibition" error={form.say('exhibition_id')} hint={locked ? 'this run has orders, so it stays with its exhibition and venue' : undefined}>
            <Select value={f.exhibition_id} disabled={locked} onChange={e => set({ exhibition_id: e.target.value })}>
              <option value="">choose…</option>
              {exhibitions.map(e => <option key={e.id} value={e.id}>{e.name}{e.active ? '' : ' (switched off)'}</option>)}
            </Select>
          </Field>
          <Field label="venue" error={form.say('venue_id')} hint={venue ? `${venue.city} · ${venue.timezone} · prices in ${venue.currency}` : undefined}>
            <Select value={f.venue_id} disabled={locked} onChange={e => set({ venue_id: e.target.value })}>
              <option value="">choose…</option>
              {venues.map(v => <option key={v.id} value={v.id}>{v.name}, {v.city}</option>)}
            </Select>
          </Field>
          <div className="full">
            <Field label="address in the store" error={form.say('slug')} hint={<>the store page is <span className="keep">/e/{f.slug || '…'}</span>. small letters, numbers and dashes.{run && (run.status !== 'draft' || isComing(run, run.status)) ? ' changing it breaks links people already have.' : ''}</>}>
              <TextInput value={f.slug} bad={!!form.err('slug')} onChange={e => { setSlugTouched(true); set({ slug: e.target.value }) }} />
            </Field>
          </div>
          <div className="full stack bo-field" style={{ gap: 8 }}>
            <span className="bo-group-label">status</span>
            {run ? (
              <>
                <div><Segmented<RunStatus> label="status" value={f.status} onChange={status => set({ status })} options={RUN_STATUSES.map(s => ({ value: s, label: RUN_STATUS[s].label }))} /></div>
                <span className="bo-help">{(isComing(run, f.status) ? COMING : RUN_STATUS[f.status]).means}</span>
                <Problem>{form.say('status')}</Problem>
              </>
            ) : <span className="bo-help">a new run starts as a draft. add its ticket types next, then put it on sale.</span>}
          </div>
        </div>
      </Section>

      {run && run.upcoming_people > 0 ? (
        <Note>
          {people(run.upcoming_people)} {run.upcoming_people === 1 ? 'is' : 'are'} booked from today on{run.last_booked_date ? `, the last on ${dayYear(run.last_booked_date)}` : ''}. changing the dates, hours or entry times below never cancels a booking and emails nobody.
          anyone left on a day that closes, or at a time that no longer exists, keeps a valid ticket: move or refund them yourself from <Link to={`/admin/orders${qs({ run: run.id, visit_from: run.today })}`}>orders</Link>.
        </Note>
      ) : null}

      <Section title="dates" hint="the first and last day the exhibition is open here.">
        <div className="admin-form">
          <Field label="first day" error={form.say('starts_on')}><TextInput type="date" value={f.starts_on} bad={!!form.err('starts_on')} max={f.ends_on || undefined} onChange={e => set({ starts_on: e.target.value })} /></Field>
          <Field label="last day" error={form.say('ends_on')}><TextInput type="date" value={f.ends_on} bad={!!form.err('ends_on')} min={f.starts_on || undefined} onChange={e => set({ ends_on: e.target.value })} /></Field>
          <DateList label="closed dates" hint="days inside the run when the doors stay shut, like a holiday." add="add a closed date" value={f.closed_dates} onChange={closed_dates => set({ closed_dates })} min={f.starts_on} max={f.ends_on} error={form.say('closed_dates')} />
          <DateList label="peak dates" hint="days that use each ticket's peak price, when it has one." add="add a peak date" value={f.peak_dates} onChange={peak_dates => set({ peak_dates })} min={f.starts_on} max={f.ends_on} error={form.say('peak_dates')} />
        </div>
      </Section>

      <Section title="opening hours" hint="for each day of the week: no hours, one set, or several (closed for lunch, say).">
        <div className="bo-card"><HoursEditor weekly={f.weekly} onChange={weekly => set({ weekly })} form={form} /></div>
      </Section>

      <Section title="entry times" hint="timed tickets are sold for an entry time. each one takes so many people.">
        <div className="bo-three">
          <NumberField label="an entry time every" unit="minutes" value={f.slot_minutes} onChange={slot_minutes => set({ slot_minutes })} error={form.say('slot_minutes')} />
          <NumberField label="people for each entry time" unit="people" value={f.slot_capacity} onChange={slot_capacity => set({ slot_capacity })} error={form.say('slot_capacity')} hint="one time can be given its own number under capacity and closures" />
          <NumberField label="last entry before closing" unit="minutes" value={f.last_entry_minutes} onChange={last_entry_minutes => set({ last_entry_minutes })} error={form.say('last_entry_minutes')} />
        </div>
        {sample && sampleTimes.length ? <p className="bo-help">on a {sample.name} that makes {plural(sampleTimes.length, 'entry time')}, from {time(sampleTimes[0])} to {time(sampleTimes[sampleTimes.length - 1])}{perDay ? `: room for ${people(perDay)}` : ''}.</p> : null}
        {run && run.upcoming_people > 0 ? <p className="bo-help">making an entry time smaller never cancels anyone: a time that already holds more keeps its bookings and simply shows as full.</p> : null}
      </Section>

      {impact && stranded > 0 ? (
        <Note tone="warn">
          {asSaved ? 'the dates and hours as they are saved leave' : 'these dates and hours would leave'} {leftBehind}
          {' '}({plural(impact.orders, 'order')}: {impact.dates.map(day).join(', ')}{impact.dates.length >= 6 ? '…' : ''}).
          {' '}{asSaved ? 'nothing was cancelled and nobody was told: their tickets are still valid, and it is for you to move or refund them.' : 'saving cancels nothing and tells nobody: their tickets stay valid, and it is for you to move or refund them.'}
        </Note>
      ) : null}

      <Section title="day tickets and open tickets" hint="leave a box empty when the run does not sell that kind of ticket.">
        <div className="admin-form">
          <NumberField label="day tickets for each day" unit="people" placeholder="none" value={f.day_capacity} onChange={day_capacity => set({ day_capacity })} error={form.say('day_capacity')} hint="come at any time on one date" />
          <NumberField label="open tickets for the whole run" unit="people" placeholder="none" value={f.open_capacity} onChange={open_capacity => set({ open_capacity })} error={form.say('open_capacity')} hint="come on any open day" />
        </div>
      </Section>

      <Section title="booking fee" hint="charged for each ticket sold online. a change applies to new orders only: orders already paid keep what they paid.">
        <div className="admin-form">
          <MoneyField label="fee for each ticket" currency={currency} value={f.fee} onChange={fee => set({ fee })} error={form.say('fee_per_ticket')} hint="leave empty for no fee" />
          <div className="stack" style={{ gap: 6 }}>
            <span className="label small muted" style={{ fontWeight: 500 }}>how the guest sees it</span>
            <div><Segmented label="how the fee is shown" value={f.fee_display} onChange={fee_display => set({ fee_display })} options={[{ value: 'added', label: 'added at checkout' }, { value: 'included', label: 'already inside the prices' }]} /></div>
          </div>
        </div>
      </Section>

      <Section title="moving a booking, and the door">
        <div className="admin-form">
          <div className="stack" style={{ gap: 8 }}>
            <span className="label small muted" style={{ fontWeight: 500 }}>who may move a booking</span>
            <div><Segmented label="who may move a booking" value={f.guests_move} onChange={guests_move => set({ guests_move })} options={[{ value: 'hours', label: 'guests, online' }, { value: 'staff', label: 'only staff' }]} /></div>
            <span className="bo-help">{f.guests_move === 'staff' ? 'guests have to ask the box office. staff can always move a booking.' : 'guests can move their own booking from their order page, to a day at the same price or lower. the difference is not paid back.'}</span>
          </div>
          {f.guests_move === 'hours' ? <NumberField label="until how long before the visit" unit="hours" value={f.cutoff} onChange={cutoff => set({ cutoff })} error={form.say('reschedule_cutoff_hours')} hint="after that, only staff can move it" /> : <span />}
          <NumberField label="the door lets people in early by" unit="minutes" value={f.early} onChange={early => set({ early })} error={form.say('early_minutes')} hint="before their entry time" />
          <NumberField label="and late by" unit="minutes" value={f.late} onChange={late => set({ late })} error={form.say('late_minutes')} hint="after it; later than that, the door is warned and decides" />
        </div>
      </Section>

      <SaveBar form={form} onSave={save} cancelTo={run ? undefined : '/admin/runs'} label={run ? 'save' : 'save as a draft'}
        idle={stranded > 0 ? `${people(stranded)} ${asSaved ? (stranded === 1 ? 'needs' : 'need') : 'would need'} moving or refunding by hand` : undefined} />
    </>
  )
}

function HoursEditor({ weekly, onChange, form }: { weekly: Weekly; onChange: (w: Weekly) => void; form: Form }) {
  const setDay = (key: Weekday, hours: [string, string][]) => onChange({ ...weekly, [key]: hours })
  const monday = weekly.mon
  return (
    <div className="bo-hours">
      {WEEK.map(({ key, name }) => {
        const hours = weekly[key]
        const problem = form.say(`weekly.${key}`)
        return (
          <div key={key} className="bo-hours-day bo-field">
            <span className="day">{name}</span>
            <div className="stack" style={{ gap: 8 }}>
              <div className="bo-hours-row">
                {hours.map(([open, close], i) => (
                  <div key={i} className="bo-hours-pair">
                    <TextInput type="time" aria-label={`${name} opens`} value={open} onChange={e => setDay(key, hours.map((h, j) => (j === i ? [e.target.value, h[1]] : h)))} />
                    <span className="faint">to</span>
                    <TextInput type="time" aria-label={`${name} closes`} value={close} onChange={e => setDay(key, hours.map((h, j) => (j === i ? [h[0], e.target.value] : h)))} />
                    <Button size="small" icon="x" aria-label={`remove these ${name} hours`} onClick={() => setDay(key, hours.filter((_h, j) => j !== i))} />
                  </div>
                ))}
                {!hours.length ? <span className="faint" style={{ minWidth: 60 }}>closed</span> : null}
                <Button size="small" variant="ghost" icon="plus" onClick={() => setDay(key, [...hours, hours.length ? [hours[hours.length - 1][1], ''] : ['10:00', '18:00']])}>{hours.length ? 'more hours' : 'open this day'}</Button>
                {key === 'mon' && monday.length ? <Button size="small" variant="ghost" icon="copy" onClick={() => onChange({ mon: monday, tue: monday, wed: monday, thu: monday, fri: monday, sat: monday, sun: monday })}>same every day</Button> : null}
              </div>
              <Problem>{problem}</Problem>
            </div>
          </div>
        )
      })}
    </div>
  )
}

function DateList({ label, hint, add, value, onChange, min, max, error }: { label: string; hint: string; add: string; value: string[]; onChange: (v: string[]) => void; min?: string; max?: string; error?: ReactNode }) {
  const [next, setNext] = useState('')
  const put = () => { if (next && !value.includes(next)) onChange([...value, next].sort()); setNext('') }
  return (
    <div className="stack bo-field" style={{ gap: 8 }}>
      <div><div className="bo-group-label">{label}</div><div className="bo-help">{hint}</div></div>
      {value.length ? (
        <div className="bo-chips">
          {value.map(d => <span key={d} className="bo-chip">{dayYear(d)}<button type="button" aria-label={`remove ${dayYear(d)}`} onClick={() => onChange(value.filter(x => x !== d))}>×</button></span>)}
        </div>
      ) : null}
      <div className="bo-inline">
        <TextInput className="small" type="date" aria-label={add} value={next} min={min || undefined} max={max || undefined} onChange={e => setNext(e.target.value)} />
        <Button size="small" icon="plus" disabled={!next} onClick={put}>{add}</Button>
      </div>
      <Problem>{error}</Problem>
    </div>
  )
}
