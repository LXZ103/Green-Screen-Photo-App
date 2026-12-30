import { useCallback, useEffect, useRef, useState } from 'react'
import type { FeverError, FeverFileRow, FeverPage, FeverShowRow, FeverStep } from '../../../shared/api-marketing'
import { longDate, moment } from '../../../shared/format'
import { api } from '../../lib/api'
import { useAction, useLoad } from '../../lib/hooks'
import { navigate } from '../../lib/router'
import { Badge, Button, Field, Note, Select, TextInput, useToast } from '../../ui/kit'
import { addDays, Chips, count, LinkButton, OpsPage, plural, Section, Waiting } from '../ops/ui'
import { CopyButton, Dialog, MainButton } from '../parts/parts'
import { hereZone } from '../parts/words'
import type { AdminPageProps } from '../types'
import { FeverLoad } from './fever-load'
import { useFeverLatest } from './latest'
import './fever.css'

// What fever sold: out of files, or from fever itself when the server has the name and the password for it.
// /admin/fever        how new it is, what is to sort out, fever's events, the files
// /admin/fever/load   a file from fever's partner site (fever-load.tsx)

export const FEVER = '/api/admin/marketing/fever'
type Latest = ReturnType<typeof useFeverLatest>

export default function Fever({ rest }: AdminPageProps) {
  return rest.split('/')[1] === 'load' ? <FeverLoad /> : <Sales />
}

/** what the page shows, while fever is asked for newer sales. began: somebody has chosen from which day on, and this is what fever's first answer brought */
export function useSales() {
  const page = useLoad(() => api.get<FeverPage>(FEVER), []), { reload } = page
  // whether there is anything to ask fever for, the server knows. It answers at once when there is not
  const latest = useFeverLatest(!!page.data?.feed && !!page.data.feed_state?.first_day), { again } = latest
  // the words of that first answer stand until fever has said something newer
  const [first, setFirst] = useState<string | null>(null), was = useRef(false)
  useEffect(() => {
    if (was.current && !latest.busy) { if (latest.words) setFirst(null); reload() }
    was.current = latest.busy
  }, [latest.busy, latest.words, reload])
  const began = useCallback((step: FeverStep) => { setFirst(step.more ? null : step.words); if (step.more) again(); reload() }, [again, reload])
  return { page, began, latest: { again, busy: latest.busy || page.loading, words: latest.busy ? latest.words : first ?? latest.words } }
}

function Sales() {
  const { page, latest, began } = useSales()
  return (
    <OpsPage title="fever" sub="what fever sold, next to your own sales.">
      <Waiting of={page}>{p => <Loaded page={p} latest={latest} began={began} set={page.set} reload={page.reload} />}</Waiting>
    </OpsPage>
  )
}

export function Loaded({ page: p, latest, began, set, reload }: { page: FeverPage; latest: Latest; began: (step: FeverStep) => void; set: (p: FeverPage) => void; reload: () => void }) {
  return (
    <>
      <Stand page={p} latest={latest} began={began} />
      <ToSort page={p} set={set} />
      <Events page={p} set={set} />
      <Files page={p} reload={reload} />
      {p.feed ? null : (
        <Section title="without a file" hint="fever can also send its sales here by itself. ask fever to send us the sales directly, and give the name and the password they give you to the person who runs this site.">
          <div><CopyButton text={MESSAGE} label="copy a message to fever" /></div>
        </Section>
      )}
    </>
  )
}

// ---- how it says days and names ----

const dayAt = (at: Date | string, zone: string): string => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at))
const daySaid = (day: string, today: string): string => (day === today ? 'today' : day === addDays(today, -1) ? 'yesterday' : dayWords(day, today))
/** "today, 07:10", "yesterday, 18:40", "28 december, 18:40", with the year when it is another one. On the reader's own clock */
export const whenSaid = (iso: string, now: Date, between = ', ', zone = hereZone): string => `${daySaid(dayAt(iso, zone), dayAt(now, zone))}${between}${moment(iso, zone, 'en').slice(-5)}`
/** the same for sales, where staff may think of the venue's clock */
const yourClock = (iso: string, now: Date): string => `${whenSaid(iso, now)} (your clock)`
/** when the newest sale was made. Of a list that has only days we know only the day */
export const newestSaid = (p: Pick<FeverPage, 'newest' | 'newest_day'>, now: Date): string | null => (p.newest_day ? daySaid(p.newest_day, dayAt(now, hereZone)) : p.newest && yourClock(p.newest, now))
/** "28 december", with the year when it is not this one */
export const dayWords = (date: string, today: string): string => longDate(date, 'en').replace(/^\S+ /, '').replace(date.slice(0, 4) === today.slice(0, 4) ? / \d{4}$/ : /$^/, '').toLowerCase()
/** a name as fever writes it */
const Name = ({ children }: { children: string }) => <span className="keep">“{children}”</span>
const Example = ({ of }: { of: { is_example: boolean } }) => (of.is_example ? <Badge line>example</Badge> : null)

/** the exhibitions to choose from: those that are over come last */
export function RunOptions({ runs }: { runs: FeverPage['runs'] }) {
  const some = (ended: boolean) => runs.filter(r => r.ended === ended).map(r => <option key={r.id} value={r.id}>{r.name}, {r.city}</option>), over = some(true)
  return <>{some(false)}{over.length ? <optgroup label="over">{over}</optgroup> : null}</>
}

// ---- how new it is ----

const DAY = 86_400_000
const WRONG: Record<FeverError, string> = {
  login: 'fever did not accept our name and password. ask the person who runs this site to check them.',
  no_access: 'fever does not let us see the orders yet. ask your contact at fever.',
  our_mistake: 'something is wrong on our side. tell the person who runs this site.',
  no_answer: 'fever did not answer. try again in a few minutes.',
  too_many: 'fever asks us to wait a little. it goes on by itself in a minute.',
}

/** everything there is to say about how new the figures are. head: the sentence above all others */
export function standsAt(p: FeverPage, latest: Pick<Latest, 'busy' | 'words'>, now: Date): { head: string; sub: string | null; notes: { tone?: 'warn' | 'bad'; text: string }[] } {
  const s = p.feed_state, notes: { tone?: 'warn' | 'bad'; text: string }[] = [], ok = s?.ok_at ?? null
  // fever's own answer holds every sale up to that moment. A file ends with the last sale in it
  const upTo = ok && (!p.newest || ok > p.newest) ? yourClock(ok, now) : newestSaid(p, now)
  const head = upTo ? `fever's sales up to ${upTo}.` : p.has_any ? 'there is no sale in what fever sent.' : 'no fever sales here yet.'
  const file = p.files.find(f => !f.is_example) ?? p.files[0]
  if (!s?.first_day) {
    const from = p.got ? Math.floor((+now - Date.parse(p.got)) / DAY) : 0
    if (!p.feed && file && !file.is_example && p.got && +now - Date.parse(p.got) > 8 * DAY) notes.push({ tone: 'warn', text: `these figures are ${from} days old. load a newer file.` })
    return { head, notes, sub: file ? `${file.by ? `${file.by} loaded ${file.filename}` : `${file.filename} was loaded`} ${whenSaid(file.at, now, ' at ')}: ${plural(file.fresh, 'new order')}, ${count(file.changed)} changed.` : p.feed ? null : 'download the list of orders from fever\'s partner site, then load it here.' }
  }
  const sub = 'we ask fever once a day, and each time you open this page.'
  // what was wrong the last time is not said while fever is being asked once more
  if (latest.busy) return { head, sub, notes: latest.words ? [{ text: latest.words }] : [] }
  if (s.error) {
    const said = latest.words || WRONG[s.error], since = p.got && (s.error === 'no_answer' || s.error === 'our_mistake') ? ` your figures are from ${whenSaid(p.got, now)}.` : ''
    notes.push({ tone: s.error === 'too_many' ? 'warn' : 'bad', text: said.replace('. ', `.${since} `) })
  } else if (latest.words) notes.push({ text: latest.words })
  if (s.step) notes.push({ text: s.step })
  if (s.without.includes('onsite')) notes.push({ text: 'fever does not show us its desk sales. refunds at fever\'s desk may be missing.' })
  if (!s.error && ok && p.shows.some(w => w.run_id && p.runs.some(r => r.id === w.run_id && !r.ended)) && p.newest && Date.parse(ok) - Date.parse(p.newest) > 2 * DAY)
    notes.push({ tone: 'warn', text: `fever answered, but its newest sale is from ${newestSaid(p, now)!.split(',')[0]}. ask fever if something is wrong.` })
  if (!s.error && ok && !p.newest) notes.push({ tone: 'warn', text: `fever answered, but it has no order since ${dayWords(s.first_day, dayAt(now, hereZone))}. ask your contact at fever whether our login may see all your events.` })
  return { head, sub, notes }
}

function Stand({ page: p, latest, began }: { page: FeverPage; latest: Latest; began: (step: FeverStep) => void }) {
  const s = p.feed_state, stands = standsAt(p, latest, new Date()), invented = p.has_any && p.files.every(f => f.is_example) && p.shows.every(w => w.is_example)
  return (
    <div className="admin-ops-card">
      <div className="mk-fever-stand">
        <div className="mk-fever-what">
          <h2>{stands.head}</h2>
          {stands.sub ? <p className="muted">{stands.sub}</p> : null}
        </div>
        {!s ? <MainButton icon="list" onClick={() => navigate('/admin/fever/load')}>{p.files.some(f => !f.is_example) ? 'load a newer file' : 'load a file'}</MainButton>
          : s.first_day ? <MainButton icon="refresh" busy={latest.busy} onClick={latest.again}>get the latest now</MainButton> : null}
      </div>
      {stands.notes.map(n => <Note key={n.text} tone={n.tone}>{n.text}</Note>)}
      {invented ? <Note>these sales are invented, to show what this page looks like. they are in no sum once you have loaded a real file.</Note> : null}
      {s && !s.first_day ? <FirstDay began={began} main /> : null}
      {s?.first_day ? <Earlier first={s.first_day} began={began} busy={latest.busy} /> : null}
    </div>
  )
}

/** from which day on fever is asked. Nobody asks fever for anything before somebody has said so here */
function FirstDay({ began, main, before, onDone }: { began: (step: FeverStep) => void; main?: boolean; before?: string; onDone?: () => void }) {
  const today = dayAt(new Date(), hereZone), [day, setDay] = useState(addDays(before ?? today, before ? -90 : -365))
  const start = useAction(async () => { const step = await api.post<FeverStep>(`${FEVER}/latest`, { first_day: day }); onDone?.(); began(step) })
  const wrong = start.error?.fields?.first_day
  return (
    <div className="mk-fever-ask">
      <Field label="from which day on do you want fever's sales?" error={wrong}><TextInput type="date" value={day} max={before ? addDays(before, -1) : today} bad={!!wrong} onChange={e => setDay(e.target.value)} /></Field>
      <MainButton busy={start.busy} disabled={!day} onClick={() => void start.run()}>start</MainButton>
      {start.busy ? <p className="muted" role="status">asking fever… the first time takes a while.</p> : start.error && !wrong ? <Note tone="bad">{start.error.message}</Note> : null}
      {main ? <p className="admin-ops-help">the past comes in week by week. after that we ask fever once a day, and each time you open this page.</p> : null}
    </div>
  )
}
function Earlier({ first, began, busy }: { first: string; began: (step: FeverStep) => void; busy: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="mk-fever-line">
      <span className="admin-ops-help">we ask for everything since {dayWords(first, dayAt(new Date(), hereZone))}.</span>
      <Button size="small" disabled={busy} onClick={() => setOpen(true)}>from an earlier day</Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="from an earlier day"><FirstDay began={began} before={first} onDone={() => setOpen(false)} /></Dialog>
    </div>
  )
}

// ---- to sort out ----

const waits = (w: FeverShowRow): boolean => !w.run_id && !w.ignored && w.orders > 0

function ToSort({ page: p, set }: { page: FeverPage; set: (p: FeverPage) => void }) {
  const events = p.shows.filter(waits), people = p.people.filter(x => x.people === null)
  if (!events.length && !people.length && !p.no_places.length && !p.differs) return null
  return (
    <Section title="to sort out">
      <div className="mk-fever-list">
        {events.map(w => (
          <div key={w.id} className="mk-fever-row">
            <div className="mk-fever-what">
              <span>fever calls it <Name>{w.name}</Name>{w.city ? ` in ${w.city}` : ''}. which of yours is it? <Example of={w} /></span>
              <small>{plural(w.orders, 'order')} {w.orders === 1 ? 'is' : 'are'} waiting. they are in no report until you choose.</small>
            </div>
            <Which show={w} runs={p.runs} set={set} />
          </div>
        ))}
        {people.map(x => (
          <div key={`${x.show_id} ${x.ticket}`} className="mk-fever-row">
            <div className="mk-fever-what">
              <span>how many people does one <Name>{x.ticket}</Name> let in?</span>
              <small>fever sold {count(x.sold)} of them for {runOf(p, x.show_id)}. until you say, we count one person each. <Example of={p.shows.find(w => w.id === x.show_id) ?? { is_example: false }} /></small>
            </div>
            <People of={x} set={set} />
          </div>
        ))}
        {p.no_places.map(r => (
          <div key={r.run_id} className="mk-fever-row">
            <div className="mk-fever-what"><span>fever sells {r.run}, and no places are kept for it. say how many, so that nobody sells the same place twice.</span></div>
            <LinkButton to={`/admin/runs/${r.run_id}/marketing`} size="small">set it</LinkButton>
          </div>
        ))}
        {p.differs ? (
          <div className="mk-fever-row">
            <div className="mk-fever-what">
              <span>{plural(p.differs, 'order')} {p.differs === 1 ? 'does' : 'do'} not add up at fever: what was paid is not what the tickets cost.</span>
              <small>we count what the tickets cost. that is normal for gift cards and resellers.</small>
            </div>
          </div>
        ) : null}
      </div>
    </Section>
  )
}
const runOf = (p: FeverPage, show_id: string): string => { const w = p.shows.find(x => x.id === show_id); return w?.run ?? w?.name ?? 'an exhibition' }

/** which exhibition an event is. Nothing is ever chosen by its name alone */
function Which({ show, runs, set, onDone }: { show: FeverShowRow; runs: FeverPage['runs']; set: (p: FeverPage) => void; onDone?: () => void }) {
  const [run, setRun] = useState(show.run_id ?? ''), [asked, setAsked] = useState(false), toast = useToast()
  const save = useAction(async (input: { run_id: string } | { ignored: true }) => { const p = await api.post<FeverPage>(`${FEVER}/shows/${show.id}`, input); toast('saved'); onDone?.(); set(p) })
  const yes = () => { if (run) void save.run({ run_id: run }); else setAsked(true) }
  return (
    <div className="mk-fever-ways">
      <Select className={`small ${asked && !run ? 'bad' : ''}`} aria-label="which of yours is it?" value={run} onChange={e => setRun(e.target.value)}>
        <option value="">choose an exhibition</option>
        <RunOptions runs={runs} />
      </Select>
      {onDone ? <MainButton size="small" busy={save.busy} onClick={yes}>that's it</MainButton> : <Button size="small" busy={save.busy} onClick={yes}>that's it</Button>}
      {show.ignored ? null : <Button size="small" variant="ghost" disabled={save.busy} onClick={() => void save.run({ ignored: true })}>not one of ours</Button>}
      {save.error || (asked && !run) ? <span className="mk-fever-wrong" role="alert">{save.error?.message ?? 'choose an exhibition first'}</span> : null}
    </div>
  )
}

function People({ of: x, set, onDone }: { of: FeverPage['people'][number]; set: (p: FeverPage) => void; onDone?: () => void }) {
  const [more, setMore] = useState((x.people ?? 0) > 6), [text, setText] = useState(x.people ? String(x.people) : ''), [wrong, setWrong] = useState(false), toast = useToast()
  const save = useAction(async (people: number) => { const p = await api.post<FeverPage>(`${FEVER}/shows/${x.show_id}`, { people: { ticket: x.ticket, people } }); toast('saved'); onDone?.(); set(p) })
  const typed = () => { const n = /^\d{1,3}$/.test(text.trim()) ? Number(text) : 0; if (n >= 1 && n <= 100) void save.run(n); else setWrong(true) }
  return (
    <div className="mk-fever-ways">
      <Chips label="how many people" value={more ? 'more' : String(x.people ?? '')} onChange={v => { if (v === 'more') { setMore(true); setText('') } else void save.run(Number(v)) }}
        options={['1', '2', '3', '4', '5', '6', 'more'].map(v => ({ value: v, label: v, disabled: save.busy }))} />
      {more ? <><TextInput className="small mk-fever-number" inputMode="numeric" aria-label="how many people" value={text} bad={wrong} onChange={e => { setText(e.target.value); setWrong(false) }} /><Button size="small" busy={save.busy} onClick={typed}>save</Button></> : null}
      {save.error || wrong ? <span className="mk-fever-wrong" role="alert">{save.error?.message ?? 'a number from 1 to 100'}</span> : null}
    </div>
  )
}

// ---- fever's events ----

function Events({ page: p, set }: { page: FeverPage; set: (p: FeverPage) => void }) {
  // a list that names no event is known only by the answer staff gave for it. Once its sales are somewhere else there is nothing to show
  const [open, setOpen] = useState<string | null>(null), known = p.shows.filter(w => (w.run_id || w.ignored) && (w.orders || !w.ref.startsWith('run:'))), close = () => setOpen(null)
  if (!known.length) return null
  return (
    <Section title="fever's events">
      <div className="mk-fever-list">
        {known.map(w => (
          <div key={w.id} className="mk-fever-event">
            <div className="mk-fever-row">
              <div className="mk-fever-what">
                <span><span className="keep strong">{w.name}</span> → {w.run ?? 'not one of ours'} <Example of={w} /></span>
                <small>{w.ignored && !w.orders ? 'its orders are in no report' : `${plural(w.orders, 'order')} · ${plural(w.tickets, 'ticket')}${w.ignored ? ' · in no report' : ''}`}</small>
              </div>
              <Button size="small" aria-label={`change ${w.name}`} onClick={() => setOpen(w.id)}>change</Button>
              <Dialog open={open === w.id} onClose={close} title="which of yours is it?"><p className="muted">fever calls it <Name>{w.name}</Name>.</p><Which show={w} runs={p.runs} set={set} onDone={close} /></Dialog>
            </div>
            {p.people.filter(x => x.show_id === w.id && x.people !== null).map(x => {
              const key = `${w.id} ${x.ticket}`
              return (
                <div key={key} className="mk-fever-row">
                  <div className="mk-fever-what"><small>one <Name>{x.ticket}</Name> lets in {plural(x.people!, 'person', 'people')}</small></div>
                  <Button size="small" aria-label={`change how many people one ${x.ticket} lets in`} onClick={() => setOpen(key)}>change</Button>
                  <Dialog open={open === key} onClose={close} title={<span className="mk-fever-title">how many people does one <Name>{x.ticket}</Name> let in?</span>}><People of={x} set={set} onDone={close} /></Dialog>
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </Section>
  )
}

// ---- the files ----

/** what was left out, the same reason once: "rows 18, 77, 90 and 12 more: there is no order number" */
export function reasonsOf(problems: { row: number; reason: string }[], most = 200): string[] {
  const rows = new Map<string, number[]>()
  for (const { row, reason } of problems) { const l = rows.get(reason); if (l) l.push(row); else rows.set(reason, [row]) }
  const said = [...rows].map(([reason, all]) => { const at = all.filter(Boolean); return !at.length ? reason : at.length === 1 ? `row ${at[0]}: ${reason}` : `rows ${at.slice(0, 5).join(', ')}${at.length > 5 ? ` and ${count(at.length - 5)} more` : ''}: ${reason}` })
  return said.length > most ? [...said.slice(0, most), `and ${count(said.length - most)} more reasons`] : said
}
export const Reasons = ({ of, most }: { of: { row: number; reason: string }[]; most?: number }) => <ul className="mk-fever-reasons">{reasonsOf(of, most).map((r, i) => <li key={i} className="keep">{r}</li>)}</ul>

function Files({ page: p, reload }: { page: FeverPage; reload: () => void }) {
  const [seen, setSeen] = useState<FeverFileRow | null>(null), [back, setBack] = useState<FeverFileRow | null>(null), toast = useToast(), now = new Date()
  const take = useAction(async (f: FeverFileRow) => { const { removed } = await api.post<{ removed: number }>(`${FEVER}/files/${f.id}/take-back`, {}); toast(`${plural(removed, 'order')} taken back`); setBack(null); reload() })
  if (!p.files.length && !p.feed) return null
  const more = p.feed ? <LinkButton to="/admin/fever/load" size="small">load a file</LinkButton> : null
  const hint = [p.feed ? 'only for sales that fever does not send by itself.' : '', p.files.filter(f => !f.is_example).length > 1 ? 'the newest one can be taken back, then the one before it.' : ''].filter(Boolean).join(' ')
  return (
    <Section title="files" hint={hint || undefined} actions={more}>
      {p.files.length ? (
        <div className="mk-fever-list">
          {p.files.map(f => (
            <div key={f.id} className="mk-fever-row">
              <div className="mk-fever-what">
                <span><span className="keep strong">{f.filename}</span> <Example of={f} /></span>
                <small>{[f.by, whenSaid(f.at, now, ' '), `${count(f.fresh)} new, ${count(f.changed)} changed, ${count(f.left_out)} left out`].filter(Boolean).join(' · ')}</small>
              </div>
              <div className="mk-fever-ways">
                {f.problems.length ? <Button size="small" onClick={() => setSeen(f)}>{f.left_out ? `see the ${count(f.left_out)}` : 'what is wrong?'}</Button> : null}
                {f.can_take_back ? <Button size="small" variant="ghost" icon="undo" onClick={() => { take.clear(); setBack(f) }}>take it back</Button> : null}
              </div>
            </div>
          ))}
        </div>
      ) : null}
      <Dialog open={!!seen} onClose={() => setSeen(null)} title="left out" wide>
        {seen ? <><Reasons of={seen.problems} />{seen.left_out > seen.problems.length ? <p className="admin-ops-help">and {count(seen.left_out - seen.problems.length)} more, which are not kept.</p> : null}</> : null}
      </Dialog>
      <Dialog open={!!back} onClose={() => setBack(null)} title={<span className="mk-fever-title">take back <span className="keep">{back?.filename}</span>?</span>}>
        {back ? <p className="muted">the {plural(back.fresh, 'order')} it brought go{back.fresh === 1 ? 'es' : ''} away. {back.changed ? `the ${count(back.changed)} it changed stay${back.changed === 1 ? 's' : ''} as ${back.changed === 1 ? 'it is' : 'they are'} now.` : ''}</p> : null}
        <div className="bo-dialog-foot">
          <span className="bo-says" role={take.error ? 'alert' : undefined}>{take.error?.message}</span>
          <Button variant="ghost" onClick={() => setBack(null)}>keep it</Button>
          <MainButton busy={take.busy} onClick={() => { if (back) void take.run(back) }}>take it back</MainButton>
        </div>
      </Dialog>
    </Section>
  )
}

// ---- the message to fever ----

/** copied by a button and sent by whoever has the contact there. The app sends nothing to fever */
export const MESSAGE = `hello,

we would like to see our fever sales in our own sales reports. could you help us with this?

1. a reporting api login for our partner account, for all our events, past and future. we do not need names, emails or phone numbers of guests.
2. how old order data can be, how far back it goes, and whether the first and the last date of a search are included.
3. is tax inside the ticket price and inside the booking fee?
4. when a booking is changed, which order holds the payment, and how do we recognise a coupon that was made from the old money? does a ticket with the state "transferred" still let somebody in?
5. until the login is there: please switch on the list of orders in the partner site, with ticket name, how many, visit day and time, price, booking fee, refunds, promo code and campaign words. can it also be sent to us by email on a schedule?
6. we also sell tickets at our own desk. can you give each entry time a fixed number of places for fever's channels?
7. can our own google, meta and tiktok trackers run on your pages for our events?
8. when somebody opens our event with campaign words in the address, do you keep those words as they are, also on the show websites you run for us?

thank you!`
