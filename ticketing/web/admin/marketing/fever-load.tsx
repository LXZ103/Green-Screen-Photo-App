import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import type { FeverFileCheck, FeverFileInput, FeverPage } from '../../../shared/api-marketing'
import { api, type ApiFailure } from '../../lib/api'
import { useAction, useLoad } from '../../lib/hooks'
import { navigate } from '../../lib/router'
import { Button, Field, Icon, Note, Select } from '../../ui/kit'
import { Chips, count, Empty, Facts, LinkButton, money, OpsPage, plural, Section, Waiting } from '../ops/ui'
import { MainButton } from '../parts/parts'
import { dayWords, FEVER, newestSaid, Reasons, reasonsOf, RunOptions } from './fever'
import {
  columnFor, examplesOf, FIELDS, filePartsOf, firstChoice, holdsIt, MOST_BYTES, NOTHING_SAID, offeredIn, openFile, readOrders, settingsOf, Unreadable, WHOLE_FILE, wholeSaid,
  type Ask, type Field as Known, type Matched, type PriceHolds, type Reading, type Said, type Table,
} from './fever-file'

// A list of orders from fever's partner site, in four steps on one page: choose it, say what is in it, see what it would do, load it.
// The file is read here, in the browser. The columns nobody has matched, and with them everything about guests, never leave this computer.

export function FeverLoad() {
  const page = useLoad(() => api.get<FeverPage>(FEVER), [])
  return (
    <OpsPage title="load a file from fever" crumb={{ to: '/admin/fever', label: 'fever' }}>
      <Waiting of={page}>{p => (p.runs.length ? <Steps page={p} /> : <Empty>there is no exhibition here yet. <LinkButton to="/admin/exhibitions" size="small">set one up first</LinkButton></Empty>)}</Waiting>
    </OpsPage>
  )
}

const leftOut = (rows: number): string => `. until you say, ${rows === 1 ? 'it is' : 'they are'} left out`

interface Opened { name: string; table: Table; at: Date; /** the fields that were found at once: they stand first, and stay where they are */ found: ReadonlySet<Known> }
type Counts = Omit<FeverFileCheck, 'file_id'>
const NONE: Counts = { orders: 0, fresh: 0, changed: 0, same: 0, from_feed: 0, fewer: 0, other: 0, again: 0, again_in: null }
const add = (a: Counts, b: Counts): Counts => ({
  orders: a.orders + b.orders, fresh: a.fresh + b.fresh, changed: a.changed + b.changed, same: a.same + b.same, from_feed: a.from_feed + b.from_feed,
  fewer: a.fewer + b.fewer, other: a.other + b.other, again: a.again + b.again, again_in: a.again_in ?? b.again_in,
})

function Steps({ page: p }: { page: FeverPage }) {
  const [file, setFile] = useState<Opened | null>(null), [matched, setMatched] = useState<Matched>({}), [said, setSaid] = useState<Said>(NOTHING_SAID)
  const [checked, setChecked] = useState<{ parts: FeverFileInput[]; sum: Counts } | null>(null), [done, setDone] = useState<{ sum: Counts; page: FeverPage | null; left_out: number } | null>(null)
  const [trouble, setTrouble] = useState(''), [at, setAt] = useState(0)
  const reading = useMemo(() => (file ? readOrders(file.table, matched, said, p.runs, file.at) : null), [file, matched, said, p.runs])
  const step = done ? 4 : checked ? 3 : file ? 2 : 1
  // each step begins at its top
  const seen = useRef(step)
  useEffect(() => { if (seen.current !== step) window.scrollTo(0, 0); seen.current = step }, [step])

  const open = useAction(async (f: File) => {
    setTrouble('')
    if (f.size > MOST_BYTES) return setTrouble('that file is too large: choose fewer days.')
    await new Promise(next => setTimeout(next, 30))   // a long file takes a moment. First the button shows that something is going on
    try {
      const table = openFile(new Uint8Array(await f.arrayBuffer())), first = firstChoice(table, p.file_settings, p.shows, p.runs)
      setMatched(first.matched); setSaid(first.said); setChecked(null); setDone(null)
      setFile({ name: f.name, table, at: new Date(), found: new Set(Object.keys(first.matched) as Known[]) })
    } catch (e) { setTrouble(e instanceof Unreadable ? e.message : 'that file could not be opened. choose it once more.') }
  })
  const check = useAction(async () => {
    const { name, table } = file!, parts = filePartsOf(reading!, name, table.rows.length + table.broken.length, settingsOf(table, matched, reading!, said, p.runs, p.file_settings)), shows = parts[0].shows.map(({ ref, run_id }) => ({ ref, run_id }))
    let sum = NONE
    setAt(0)
    for (const { orders } of parts) if (orders.length) { sum = add(sum, await api.post<FeverFileCheck>(`${FEVER}/file/check`, { orders, shows })); setAt(n => n + orders.length) }
    setChecked({ parts, sum })
  })
  const load = useAction(async () => {
    let sum = NONE, file_id: string | undefined
    setAt(0)
    for (const part of checked!.parts) {
      const a = await api.post<{ file_id: string } & FeverFileCheck>(`${FEVER}/file`, file_id ? { ...part, file_id } : part)
      file_id = a.file_id; sum = add(sum, a); setAt(n => n + part.orders.length)
    }
    // the figures are in. How far they go now, the server says; when it cannot be reached just now, that is no reason to say that something went wrong
    const now = await api.get<FeverPage>(FEVER).catch(() => null), row = now?.files.find(f => f.id === file_id)
    setDone({ sum: row ? { ...sum, fresh: row.fresh, changed: row.changed } : sum, page: now, left_out: row?.left_out ?? reading!.left_out.length })
  })

  const picker = (label: string, main?: boolean) => <Picker label={label} main={main} busy={open.busy} onPick={f => void open.run(f)} />
  const wrong = trouble ? <Note tone="bad">{trouble}</Note> : null
  if (done) return <Done done={done} again={() => { setFile(null); setChecked(null); setDone(null) }} />
  if (!file || !reading) return (
    <Section title="1. choose the file">
      <div className="admin-ops-card admin-ops-form">
        <p>at fever's partner site, open the list of orders, choose the days, and download it as csv. then choose that file here.</p>
        {wrong}
        <div>{picker('choose a file', true)}</div>
        <p className="admin-ops-help">names, emails and phone numbers in it stay on this computer.</p>
      </div>
    </Section>
  )
  if (checked) return (
    <Section title="3. what this file would do" hint={<span className="keep">{file.name}</span>}>
      <Outcome reading={reading} sum={checked.sum} column={file.table.header[matched.order!]} />
      {wrong}
      <Foot busy={load.busy} going={`loading ${count(at)} of ${plural(reading.orders.length, 'order')}…`} trouble={load.error && brokenOff(load.error)}>
        <Button variant="ghost" disabled={load.busy} onClick={() => { load.clear(); setChecked(null) }}>back</Button>
        {load.busy ? null : picker('choose another file')}
        {checked.sum.orders ? <MainButton busy={load.busy} onClick={() => void load.run()}>load {plural(checked.sum.orders, 'order')}</MainButton> : null}
      </Foot>
    </Section>
  )
  return (
    <Columns file={file} reading={reading} matched={matched} said={said} runs={p.runs} setMatched={setMatched} setSaid={setSaid}
      onWhole={answer => { const next = wholeSaid(file.table, matched, said, answer); setMatched(next.matched); setSaid(next.said); setFile({ ...file, found: new Set([...file.found, 'price', 'total']) }) }}
      foot={(first, onOpen) => (
        <>
          {wrong}
          <Foot busy={check.busy} going={`looking at ${count(at)} of ${plural(reading.orders.length, 'order')}…`} trouble={first ?? (check.error && brokenOff(check.error))}>
            {check.busy ? null : picker('choose another file')}
            <MainButton busy={check.busy} onClick={() => { if (reading.open.length) onOpen(); else void check.run() }}>go on</MainButton>
          </Foot>
        </>
      )} />
  )
}

/** a file is loaded in parts. What is in already is found to be the same when it comes once more */
const brokenOff = (e: ApiFailure): string => (e.status === 0 || e.status >= 500 ? `${e.message}. press the button once more: no order counts twice.` : e.message)

function Picker({ label, main, busy, onPick }: { label: string; main?: boolean; busy: boolean; onPick: (f: File) => void }) {
  const pick = (e: ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onPick(f) }   // the same file can be chosen once more after it was changed
  return (
    <span className={`btn ${main ? 'primary' : 'ghost'} admin-ops-file mk-fever-pick`} aria-busy={busy || undefined}>
      {busy ? <span className="spinner small" /> : <Icon name="list" />}{busy ? 'reading it…' : label}
      <input type="file" accept=".csv,.tsv,.txt,text/csv,text/plain,text/tab-separated-values" aria-label={label} disabled={busy} onChange={pick} />
    </span>
  )
}
/** what is going on or in the way, and the buttons. It stays in view while the step moves under it */
const Foot = ({ busy, going, trouble, children }: { busy: boolean; going: string; trouble: string | null | undefined; children: ReactNode }) => (
  <div className="bo-savebar">
    {busy ? <span className="bo-says" role="status">{going}</span> : trouble ? <span className="bo-says bad" role="alert">{trouble}</span> : null}
    {children}
  </div>
)

// ---- 2. what is in which column? ----

export function Columns({ file, reading: r, matched, said, runs, setMatched, setSaid, onWhole, foot }: {
  file: Opened; reading: Reading; matched: Matched; said: Said; runs: FeverPage['runs']; setMatched: (m: Matched) => void; setSaid: (s: Said) => void; onWhole: (answer: 'order' | 'row') => void
  foot: (first: string | null, onOpen: () => void) => ReactNode
}) {
  const { table } = file, [pressed, setPressed] = useState(false)
  const offered = useMemo(() => offeredIn(table).map(i => ({ i, name: table.header[i], examples: examplesOf(table, i) })), [table])
  const guests = table.header.filter((_, i) => table.personal[i]), whole = r.events.length === 1 && r.events[0].ref === WHOLE_FILE, none = !r.events.some(e => said.runs[e.ref])
  const choose = (ref: string, run: string) => { const { [ref]: _, ...rest } = said.runs; setSaid({ ...said, runs: run ? { ...rest, [ref]: run === 'no' ? null : run } : rest }) }
  const answer = (a: Ask, v: string) => {
    if (a.kind === 'dates') setSaid({ ...said, dates: v as Said['dates'] })
    else if (a.kind === 'zone') setSaid({ ...said, zone: v as Said['zone'] })
    else if (a.kind === 'price') setSaid({ ...said, price_is: v as Said['price_is'] })
    else if (a.kind === 'holds') setSaid({ ...said, holds: { ...said.holds, ...Object.fromEntries(a.parts.map(f => [f, holdsIt(v as PriceHolds, f) ? 'yes' : 'no'])) } })
    else if (a.kind === 'word') setSaid({ ...said, words: { ...said.words, [a.word]: v as Said['words'][string] } })
    else if (a.kind !== 'whole') setSaid({ ...said, each: { ...said.each, [a.kind]: v } })
    else if (a.of === 'price') onWhole(v as 'order' | 'row')
    else setSaid({ ...said, all: { ...said.all, [a.of]: v } })
  }
  const field = ({ key, label, need }: { key: Known; label: string; need?: true }) => {
    const at = matched[key], examples = offered.find(o => o.i === at)?.examples ?? [], missing = need && at === undefined, bad = r.wrong[key]
    return (
      <div key={key} className={missing || bad ? 'mk-fever-open' : undefined}>
        <Field label={label} error={bad ?? (missing && pressed ? 'choose a column' : undefined)} hint={at === undefined ? undefined : examples.length ? <span className="keep">{examples.map(e => `“${e}”`).join(', ')}</span> : 'nothing in it'}>
          <Select className={bad || (missing && pressed) ? 'bad' : ''} value={at ?? ''} onChange={e => { const next = columnFor(matched, said, key, e.target.value === '' ? null : Number(e.target.value)); setMatched(next.matched); setSaid(next.said) }}>
            <option value="">{need ? 'choose a column' : 'not in this file'}</option>
            {offered.map(o => <option key={o.i} value={o.i}>{o.name}</option>)}
          </Select>
        </Field>
      </div>
    )
  }
  const all: { key: Known; label: string; need?: true }[] = [...FIELDS], first = all.filter(f => !f.need && file.found.has(f.key)), rest = all.filter(f => !f.need && !file.found.has(f.key))
  const onOpen = () => { setPressed(true); document.querySelector('.mk-fever-open')?.scrollIntoView({ block: 'center', behavior: 'smooth' }) }
  return (
    <>
      <Section title="2. what is in which column?" hint={<><span className="keep">{file.name}</span>: {plural(table.rows.length + table.broken.length, 'row')}. we have guessed what is what. look at it, and change what is wrong. we will remember this for the next file.</>}>
        {r.events.length ? (
          <div className="mk-fever-list">
            {r.events.map(e => {
              const now = said.runs[e.ref], run = runs.find(x => x.id === now), open = none && now === undefined
              return (
                <div key={e.ref} className={`mk-fever-row ${open || e.currency ? 'mk-fever-open' : ''}`}>
                  <div className="mk-fever-what">
                    {whole ? <span className="strong">which exhibition is this file for?</span> : <span>which exhibition is <span className="keep strong">“{e.name}”</span>?</span>}
                    <small>{plural(e.rows, 'row')}{now === undefined && !whole ? leftOut(e.rows) : ''}</small>
                    {e.currency && run ? <small className="mk-fever-wrong" role="alert"><span className="keep">{e.currency}</span> in the file, and this exhibition is priced in <span className="keep">{run.currency}</span>. choose another one.</small> : null}
                  </div>
                  <Select className={`small ${(open && pressed) || e.currency ? 'bad' : ''}`} aria-label={whole ? 'which exhibition is this file for?' : `which exhibition is ${e.name}?`} value={now === undefined ? '' : now ?? 'no'} onChange={x => choose(e.ref, x.target.value)}>
                    <option value="">choose an exhibition</option>
                    <RunOptions runs={runs} />
                    {whole ? null : <option value="no">not one of ours</option>}
                  </Select>
                </div>
              )
            })}
          </div>
        ) : null}
        <div className="admin-ops-card mk-fever-card">
          <h3>we need these</h3>
          <div className="mk-fever-fields">{all.filter(f => f.need).map(field)}</div>
          {first.length ? <><h3>we can use these</h3><div className="mk-fever-fields">{first.map(field)}</div></> : null}
          <details className="mk-fever-more">
            <summary>{plural(rest.length, 'more thing')} we could use, but have not found in this file<Icon name="chevron-down" size={18} /></summary>
            <div className="mk-fever-fields">{rest.map(field)}</div>
          </details>
          {guests.length ? <p className="admin-ops-help">about guests, so not to be chosen here, and not leaving this computer: <span className="keep">{guests.slice(0, 12).join(', ')}</span>{guests.length > 12 ? ` and ${guests.length - 12} more` : ''}.</p> : null}
        </div>
      </Section>
      {r.asks.length ? (
        <Section title="what only you can say">
          <div className="mk-fever-list">{r.asks.map(a => <Question key={`${a.kind} ${a.kind === 'word' ? a.word : a.kind === 'whole' ? a.of : ''}`} ask={a} missing={pressed} onAnswer={v => answer(a, v)} />)}</div>
        </Section>
      ) : null}
      {foot(pressed ? r.open[0] ?? null : null, onOpen)}
    </>
  )
}

function Question({ ask: a, missing, onAnswer }: { ask: Ask; missing: boolean; onAnswer: (value: string) => void }) {
  const { text, hint, options } = askWords(a), open = a.said === null && a.kind !== 'word'
  return (
    <div className={`mk-fever-row ${open ? 'mk-fever-open' : ''}`}>
      <div className="mk-fever-what">
        <span>{text}</span>
        <small>{hint}</small>
        {open && missing ? <small className="mk-fever-wrong" role="alert">choose one</small> : null}
      </div>
      <Chips label={text} value={a.said ?? ''} onChange={onAnswer} options={options} />
    </div>
  )
}
const nth = (n: number): string => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
/** a question about the file in words, with its possible answers */
export function askWords(a: Ask): { text: string; hint: string; options: { value: string; label: string }[] } {
  const day = (date: string): string => dayWords(date, date), LOOK = 'look it up at fever, if you are not sure.'
  switch (a.kind) {
    case 'dates': {
      const said = (date: string): string => { const [d, ...month] = day(date).split(' '); return `the ${nth(Number(d))} of ${month.join(' ')}` }
      return { text: `is ${a.text} ${said(a.dmy)} or ${said(a.mdy)}?`, hint: 'every day in this file is read the same way.', options: [{ value: 'dmy', label: day(a.dmy) }, { value: 'mdy', label: day(a.mdy) }] }
    }
    case 'zone': {
      const at = (x: { date: string; time: string }): string => (a.file.date === a.utc.date ? x.time : `${x.time} on ${day(x.date)}`)
      return { text: `the file says that order ${a.ref} was sold at ${a.file.time} on ${day(a.file.date)}. what did the clock in ${a.city} say then?`, hint: 'when neither is right, choose the closer one. it decides on which day a sale late at night counts.', options: [{ value: 'venue', label: at(a.file) }, { value: 'utc', label: at(a.utc) }] }
    }
    case 'price': case 'fee': case 'discount': {
      const all = a.tickets === 2 ? 'both' : `all ${a.tickets}`
      const [beside, asked] = a.kind === 'price' ? ['the price', 'what did the guest pay for'] : a.kind === 'fee' ? ['fever\'s fee', 'what was fever\'s fee for'] : ['the discount', 'how much was taken off for']
      return {
        text: `order ${a.ref} has ${a.tickets} tickets${a.name ? ` “${a.name}”` : ''} and ${beside} ${money(a.row, a.currency)}. ${asked} ${all}?`, hint: LOOK,
        options: [{ value: 'row', label: money(a.row, a.currency) }, { value: 'each', label: money(a.each, a.currency) }],
      }
    }
    case 'whole': return {
      text: `order ${a.ref} has ${a.rows} rows, and each says ${a.of === 'price' ? '' : a.of === 'fee' ? 'that fever\'s fee is ' : 'that the discount is '}${money(a.once, a.currency)}. ${a.of === 'price' ? 'what did the guest pay for all of it' : a.of === 'fee' ? 'what was fever\'s fee for all of it' : 'how much was taken off in all'}?`, hint: LOOK,
      options: [{ value: 'order', label: money(a.once, a.currency) }, { value: 'row', label: money(a.sum, a.currency) }],
    }
    case 'holds': return {
      text: `order ${a.ref}: the ${a.of} is ${money(a.price, a.currency)}${a.discount ? `, the discount ${money(a.discount, a.currency)}` : ''}${a.fee ? `, fever's fee ${money(a.fee, a.currency)}` : ''}. what did the guest pay${a.tickets > 1 ? ` for the ${a.tickets} tickets` : ''}?`, hint: LOOK,
      options: a.choices.map(c => ({ value: c.value, label: money(c.paid, a.currency) })),
    }
    case 'word': return {
      text: `what does “${a.word}” mean for a ticket?`, hint: `${plural(a.rows, 'row')}${a.said ? '' : leftOut(a.rows)}`,
      options: [{ value: 'back', label: 'it was paid back' }, { value: 'cancelled', label: 'cancelled, not paid back' }, { value: 'valid', label: 'a normal ticket' }],
    }
  }
}

// ---- 3. what this file would do ----

/** what the file would change, in sentences. The first one counts the orders */
export function outcomeWords(r: Reading, sum: Counts): string[] {
  const { fresh, changed, same, from_feed, orders } = sum, left = r.left_out.length, is = (n: number): string => (n === 1 ? 'is' : 'are'), lost = r.orders.length - orders
  return [
    orders ? `${plural(orders, 'order')}: ${count(fresh)} new, ${count(changed)} changed, ${count(same)} the same.` : r.not_ours && !left ? 'nothing in this file is for one of your exhibitions.' : 'there is no order in this file that could be loaded.',
    left ? `${plural(left, 'row')} ${is(left)} left out.` : '',
    r.once ? `${plural(r.once, 'row')} ${is(r.once)} in this file a second time, with the same ticket code. each ticket counts once.` : '',
    from_feed ? `${plural(from_feed, 'order')} came from fever directly already. the file leaves ${from_feed === 1 ? 'it' : 'them'} alone.` : '',
    r.not_ours ? `${plural(r.not_ours, 'row')} ${is(r.not_ours)} for events that are not yours.` : '',
    r.no_visit_day.length ? `${plural(r.no_visit_day.length, 'sale')} count${r.no_visit_day.length === 1 ? 's' : ''} without a visit day, because it cannot be read.` : '',
    lost > 0 ? `${plural(lost, 'more order')} cannot be kept as ${lost === 1 ? 'it is' : 'they are'}. the fever page says why once the file is loaded.` : '',
  ].filter(Boolean)
}
/** what somebody has to look at before the file is loaded, because nobody can put it right afterwards without taking a file back. column: the one that was chosen for the order number */
export function Warnings({ reading: r, sum, column }: { reading: Reading; sum: Counts; column: string }) {
  const { again, again_in, other, fewer } = sum, one = (n: number): boolean => n === 1
  return (
    <>
      {/* when some of the numbers are known, those sales are other ones of the same day */}
      {again && sum.changed + sum.same <= again / 10 ? (
        <Note tone="warn">
          {one(again) ? '1 sale of these days looks like one that is in already under another number' : `${count(again)} sales of these days look like ones that are in already under other numbers`}
          {again_in ? <>, from <span className="keep">{again_in}</span></> : null}. if {one(again) ? 'it is' : 'they are'} the same, take {again_in ? 'that file' : 'the file they came from'} back first, or {one(again) ? 'it counts' : 'they count'} twice.
        </Note>
      ) : null}
      {other ? (
        <Note tone="warn">
          {one(other) ? '1 of these numbers stood for another sale until now' : `${count(other)} of these numbers stood for other sales until now`}, which would be lost. is <span className="keep">“{column}”</span> really the order number?
        </Note>
      ) : null}
      {fewer ? <Note tone="warn">{count(fewer)} of these orders had tickets that are not in this file: they would go. load a list that holds every ticket of an order.</Note> : null}
      {r.twice ? <Note tone="warn">{one(r.twice) ? '1 row stands in this file twice. if it is not a ticket of its own, take it out first.' : `${count(r.twice)} rows stand in this file twice. if they are not tickets of their own, take them out first.`}</Note> : null}
    </>
  )
}
export function Outcome({ reading: r, sum, column }: { reading: Reading; sum: Counts; column: string }) {
  const [head, ...more] = outcomeWords(r, sum), [all, setAll] = useState(false), why = [...r.left_out, ...r.no_visit_day.map(x => ({ ...x, reason: `${x.reason}, so it counts without a visit day` }))].sort((a, b) => a.row - b.row), many = useMemo(() => reasonsOf(why, Infinity).length, [r])
  return (
    <>
      <div className="admin-ops-card mk-fever-card">
        <h3>{head}</h3>
        {more.map(m => <p key={m} className="muted">{m}</p>)}
      </div>
      <Warnings reading={r} sum={sum} column={column} />
      {r.sums.map(s => (
        <div key={s.currency} className="admin-ops-card mk-fever-card">
          <h3>in this file{r.sums.length > 1 ? <span className="keep"> · {s.currency}</span> : null}</h3>
          <Facts rows={[...(r.days ? [['sold', r.days.from === r.days.to ? dayWords(r.days.from, '') : `${dayWords(r.days.from, '')} to ${dayWords(r.days.to, '')}`] as [string, string]] : []), ['orders', count(s.orders)], ['tickets', count(s.tickets)], ['paid for them', money(s.paid, s.currency)], ['fever\'s fee', money(s.fee, s.currency)], ['paid back', `${money(s.back, s.currency)}${s.back_fee ? `, with fever's fee of ${money(s.back_fee, s.currency)}` : ''}`]]} />
          <p className="admin-ops-help">compare this with fever's own report for the same days. when it is far off, go back and look at the columns once more.</p>
        </div>
      ))}
      {why.length ? (
        <div className="admin-ops-card mk-fever-card">
          <h3>row by row</h3>
          <Reasons of={why} most={all ? 200 : 8} />
          {many > 8 && !all ? <div><Button size="small" onClick={() => setAll(true)}>see all {count(many)}</Button></div> : null}
        </div>
      ) : null}
    </>
  )
}

// ---- 4. done ----

export function Done({ done: { sum, page, left_out }, again }: { done: { sum: Counts; page: FeverPage | null; left_out: number }; again: () => void }) {
  const sort = !!page && (page.no_places.length > 0 || page.people.some(x => x.people === null) || page.shows.some(w => !w.run_id && !w.ignored && w.orders > 0))
  return (
    <Section title="4. done">
      <div className="admin-ops-card mk-fever-card">
        <h3>done. fever's sales are in{page?.newest ? ` up to ${newestSaid(page, new Date())}` : ''}.</h3>
        <p className="muted">{plural(sum.fresh, 'new order')}, {count(sum.changed)} changed, {count(left_out)} left out.</p>
        {sort ? <Note tone="warn">something is still to sort out on the fever page.</Note> : null}
        <div className="mk-fever-ways">
          <MainButton icon="chart" onClick={() => navigate('/admin/reports/sources')}>see where sales came from</MainButton>
          <LinkButton to="/admin/fever">to the fever page</LinkButton>
          <Button variant="ghost" onClick={again}>load one more</Button>
        </div>
      </div>
    </Section>
  )
}
