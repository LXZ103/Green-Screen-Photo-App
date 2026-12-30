import { useState } from 'react'
import type { AdminRun } from '../../../shared/api-admin'
import type { PlaceKind, PlacesChanged, PlacesConflict, RunMarketing } from '../../../shared/api-marketing'
import { api, ApiFailure, qs } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Link } from '../../lib/router'
import { Button, Icon, Note, useToast } from '../../ui/kit'
import { MainButton, NumberField, Says, Section, Switch, useForm, Waiting, wholeFrom } from '../parts/parts'
import { day, people, plural, time } from '../parts/words'
import './marketing.css'

/** a time that keeps another number for fever than the run's */
export interface Own { kind: PlaceKind; date: string; time: string; kept: number }
type Lists = Record<'too_many' | 'too_small', PlacesConflict[]> & { own: Own[] }
type Page = RunMarketing & Lists
type Changed = PlacesChanged & Lists

const KINDS: PlaceKind[] = ['slot', 'day', 'open']
const LABEL: Record<PlaceKind, string> = { slot: 'at each entry time', day: 'day tickets, each day', open: 'open tickets, for the whole run' }
const all = (kind: PlaceKind, hall: number): string => (kind === 'slot' ? `the hall takes ${hall} at each time` : kind === 'day' ? `there are ${hall} day tickets for each day` : `there are ${hall} open tickets`)
/** the number in a field, or null while it is not one */
export const whole = (text: string): number | null => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : null)

/** what a number means, worked out while it is typed: "the hall takes 300 at each time: 240 for us, 60 for fever. set the same number at fever." */
export function shareWords(kind: PlaceKind, hall: number, typed: string): string {
  const n = whole(typed)
  if (n === null || n > hall) return `${all(kind, hall)}.`
  if (!n) return `${all(kind, hall)}, and we sell all of them.`
  return `${all(kind, hall)}: ${hall - n ? `${hall - n} for us, ${n} for fever` : 'all of them for fever, and we sell none'}. set the same number at fever.`
}
/** the side that gives up places goes first: the other way round, a place can be sold twice */
export const orderWords = (from: number, to: number | null): string => (to === null || to === from ? '' : to > from ? 'save here first, then raise the number at fever.' : 'first lower the number at fever, then save here.')

/** the number to set at fever: what still fits, but never fewer than it has sold already */
const aim = (f: PlacesConflict): number => Math.max(f.most, f.sold)
/** people who are too many even when fever sells no more from now on */
const already = (f: PlacesConflict): number => f.over - f.fever + f.sold
const when = (f: Pick<PlacesConflict, 'kind' | 'date' | 'time'>): string => (f.kind === 'open' ? 'open tickets' : `${day(f.date!)}, ${f.kind === 'day' ? 'day tickets' : time(f.time!)}`)
/** "at 3 times and on 1 day" */
function where(list: { kind: PlaceKind }[]): string {
  const n = (kind: PlaceKind) => list.filter(f => f.kind === kind).length
  return [n('slot') ? `at ${plural(n('slot'), 'time')}` : '', n('day') ? `on ${plural(n('day'), 'day')}` : '', n('open') ? 'with the open tickets' : ''].filter(Boolean).join(' and ')
}

/** a run's tab "guests and fever": how many places fever sells, whether guests see it before tickets are on sale, and the way to its ad trackers */
export function RunMarketingPage({ run, onChanged }: { run: AdminRun; onChanged: () => void }) {
  const page = useLoad(() => api.get<Page>(`/api/admin/marketing/runs/${run.id}`), [run.id])
  return <Waiting of={page}>{p => <Loaded key={run.id} run={run} page={p} show={page.set} onAnnounced={onChanged} />}</Waiting>
}

function Loaded({ run, page, show, onAnnounced }: { run: AdminRun; page: Page; show: (page: Page) => void; onAnnounced: () => void }) {
  const [typed, setTyped] = useState<Partial<Record<PlaceKind, string>>>({})
  const [saved, setSaved] = useState('')
  const [done, setDone] = useState<PlacesConflict[]>([])
  const form = useForm()
  const kinds = KINDS.filter(k => page.places[k]), now = (k: PlaceKind) => page.places[k]!.fever
  const text = (k: PlaceKind) => typed[k] ?? String(now(k))
  const changed = kinds.some(k => whole(text(k)) !== now(k)), kept = kinds.some(k => now(k) > 0)
  const take = ({ run: next, ...lists }: Changed) => show({ ...next, ...lists })

  const save = () => form.run(async (problems, check) => {
    const fever: Partial<Record<PlaceKind, number>> = {}
    for (const k of kinds) {
      const { hall } = page.places[k]!, n = wholeFrom(text(k), k, problems, { min: 0 })
      if (n !== null && n > hall) problems[k] = `${all(k, hall)}. fever cannot sell more than that.`
      else if (n !== null && n !== now(k)) fever[k] = n
    }
    check()
    const more = kinds.filter(k => (fever[k] ?? 0) > now(k))
    const answer = await api.put<Changed>(`/api/admin/marketing/runs/${run.id}`, { fever })
    setTyped({}); setDone([]); take(answer)
    setSaved(more.length ? `saved. now set ${more.map(k => `${fever[k]}${more.length > 1 ? { slot: ' at each time', day: ' day tickets', open: ' open tickets' }[k] : ''}`).join(', ')} at fever too.` : 'saved.')
  })

  const soon = (page.status === 'draft' || page.status === 'paused') && run.ends_on >= run.today
  return (
    <>
      <Section title="how many places does fever sell?" hint="fever and we each have places of our own, so nobody can sell a place of the other's. fever's figures are never quite up to date, so it cannot be done any other way.">
        {page.fever_sells && !kept ? <Note tone="warn">fever sells this exhibition already, and no places are kept for it. as long as there is no number here, the same place can be sold twice.</Note> : null}
        <div className="admin-form">
          {kinds.map(k => (
            <NumberField key={k} label={LABEL[k]} unit="places" value={text(k)} error={form.say(k)} onChange={v => { setSaved(''); setTyped(t => ({ ...t, [k]: v })) }}
              hint={<>{shareWords(k, page.places[k]!.hall, text(k))} <b className="strong">{orderWords(now(k), whole(text(k)))}</b></>} />
          ))}
        </div>
        <div className="mk-foot">
          <Says form={form} idle={changed ? 'not saved yet' : saved || (kept ? 'to sell fever\'s places yourself, first lower the number at fever, then here.' : '')} />
          <MainButton onClick={save} busy={form.busy} disabled={!changed}>save</MainButton>
        </div>
        {page.own.length ? (
          <div className="stack" style={{ gap: 10 }}>
            <p className="muted small">{where(page.own)} fever has a number of its own, and keeps it when you change the one above. you can change it on the page of that day:</p>
            <div className="row wrapping" style={{ gap: 8 }}>
              {page.own.slice(0, 6).map(o => <Link key={`${o.kind} ${o.date} ${o.time}`} className="btn small ghost" to={`/admin/runs/${run.id}/capacity${qs({ date: o.date })}`}>{when(o)} · {o.kept}</Link>)}
              {page.own.length > 6 ? <span className="muted small">and {page.own.length - 6} more</span> : null}
            </div>
          </div>
        ) : null}
      </Section>

      <TooFull run={run} many={page.too_many} small={page.too_small} done={done} onDone={(list, answer) => { setDone(list); take(answer) }} />

      {soon || page.waiting ? (
        <Section title={soon ? 'before tickets are on sale' : 'waiting for tickets'}>
          {soon ? <Announced run={run} on={page.announced} onChanged={c => { take(c); onAnnounced() }} /> : null}
          {page.waiting ? (
            <div className="row wrapping between">
              <span>{people(page.waiting)} {page.waiting === 1 ? 'is' : 'are'} waiting{soon ? '' : ' to be told that tickets are on sale'}.</span>
              <Link className="btn small ghost" to="/admin/news">waiting lists<Icon name="chevron-right" size={18} /></Link>
            </div>
          ) : null}
        </Section>
      ) : null}

      <div><Link className="btn small ghost" to="/admin/trackers"><Icon name="globe" size={18} />ad trackers for this exhibition</Link></div>
    </>
  )
}

/** works at once, without the save button, because guests see it at once too */
function Announced({ run, on, onChanged }: { run: AdminRun; on: boolean; onChanged: (c: Changed) => void }) {
  const [busy, setBusy] = useState(false)
  const toast = useToast()
  const flip = async (announced: boolean) => {
    setBusy(true)
    try { onChanged(await api.put<Changed>(`/api/admin/marketing/runs/${run.id}`, { announced })); toast(announced ? 'guests can see it in the store now' : 'it is not shown as coming soon any more') }
    catch (e) { toast(e instanceof ApiFailure ? e.message : 'that could not be saved', true) }
    finally { setBusy(false) }
  }
  return <Switch on={on} disabled={busy} onChange={flip} label="show it as coming soon" hint="guests see the exhibition and can leave their email. nothing is sold." />
}

/** the times for which staff have to set a smaller number at fever. The button only writes down that they have done it: we cannot do it for them */
function TooFull({ run, many, small, done, onDone }: { run: AdminRun; many: PlacesConflict[]; small: PlacesConflict[]; done: PlacesConflict[]; onDone: (list: PlacesConflict[], answer: Changed) => void }) {
  const form = useForm()
  const list = [...many, ...small].sort((a, b) => ((a.date ?? '') + (a.time ?? '') < (b.date ?? '') + (b.time ?? '') ? -1 : 1))
  const toSet = list.filter(f => aim(f) < f.fever), toMove = list.filter(f => already(f) > 0)
  if (!list.length && !done.length) return null
  const agree = () => form.run(async () => {
    let answer: Changed | undefined
    for (const kind of KINDS) {
      // the numbers they have before them, because these are the ones that are set at fever now
      const seen = toSet.filter(f => f.kind === kind).map(f => ({ date: f.date, time: f.time, most: aim(f) }))
      if (seen.length) answer = await api.post<Changed>(`/api/admin/marketing/runs/${run.id}/places/agreed`, { kind, seen })
    }
    if (answer) onDone(toSet, answer)
  })
  return (
    <Section title={list.length ? 'too full if fever sells all its places' : 'fever\'s places'}>
      {done.length ? <Note tone="ok">done. fever sells {done.slice(0, 6).map(f => `${aim(f)} at ${when(f)}`).join(' · ')}{done.length > 6 ? ` · and at ${plural(done.length - 6, 'more time')}` : ''}.</Note> : null}
      {toSet.length ? (
        <>
          <div className="stack" style={{ gap: 6 }}>
            {many.length ? <p>{where(many)} the hall gets too full when fever sells all its places. our tickets stay good, and we sell no more there.</p> : null}
            {small.length ? <p>{where(small)} the hall takes fewer people than fever sells.</p> : null}
            <p className="strong">set these numbers at fever:</p>
          </div>
          <div className="bo-card" style={{ gap: 14 }}>
            <div className="bo-lines">
              {toSet.map(f => (
                <div key={`${f.kind} ${f.date} ${f.time}`} style={{ alignItems: 'center' }}>
                  <span className="bo-two-line"><span>{when(f)}</span><small>{f.over - f.fever + f.hall ? `${f.over - f.fever + f.hall} of ${f.hall} places are ours already` : `the hall takes ${f.hall} then`}</small></span>
                  <span style={{ textAlign: 'right' }}>fever <b className="strong num">{aim(f)}</b> <span className="muted">instead of {f.fever}</span></span>
                </div>
              ))}
            </div>
            <div className="mk-foot">
              <Says form={form} idle="this only writes it down here. it changes nothing at fever." />
              <Button icon="check" busy={form.busy} onClick={agree}>i have set these at fever</Button>
            </div>
          </div>
        </>
      ) : null}
      {toMove.length ? (
        <Note tone="warn">
          <div className="stack" style={{ gap: 10 }}>
            <p>{where(toMove)} there are too many people already, whatever fever sells from now on. move some of our orders, or ask fever to move theirs.</p>
            {toMove.map(f => (
              <div key={`${f.kind} ${f.date} ${f.time}`} className="row wrapping between">
                <span><b className="strong">{when(f)}</b> · {people(already(f))} too many</span>
                <Link className="btn small" to={`/admin/orders${qs({ run: run.id, ...(f.date ? { visit_from: f.date, visit_to: f.date } : {}) })}`}>our orders</Link>
              </div>
            ))}
          </div>
        </Note>
      ) : null}
    </Section>
  )
}
