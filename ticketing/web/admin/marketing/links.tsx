import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import {
  LINK_DETAILS, LINK_PLACE_LABELS, LINK_PLACES,
  type LinkChange, type LinkInput, type LinkMoney, type LinkOpens, type LinkPlace, type LinkRow, type LinksPage, type LinkView,
} from '../../../shared/api-marketing'
import { api, qs } from '../../lib/api'
import { useAction, useLoad } from '../../lib/hooks'
import { Link, matchPath, navigate, useQuery } from '../../lib/router'
import { Badge, Button, Field, Icon, Note, Select, TextInput, useToast } from '../../ui/kit'
import { atHere, Chips, count, Empty, Kpis, LinkButton, money, OpsPage, plural, Waiting } from '../ops/ui'
import { CopyButton, Dialog, DialogFoot, MainButton, Says, useForm } from '../parts/parts'
import { WhenShared } from '../parts/share'
import type { AdminPageProps } from '../types'
import './marketing.css'

// Named links: one for each place where the company advertises, with how often it was opened and what was bought.
// /admin/links?run=&away=1&which=   all of them
// /admin/links/new?run=             make one
// /admin/links/<id>?which=          one link: its addresses, its codes to print, what came of it


const API = '/api/admin/marketing/links', HOME = { to: '/admin/links', label: 'links and qr codes' }

export default function Links({ rest }: AdminPageProps) {
  const id = matchPath('/:id/*', rest)?.id
  return !id ? <All /> : id === 'new' ? <Make /> : <OneLink key={id} id={id} />
}

// ---- what the list and a link's page both say ----

/** "poster or flyer · Main Station · titanic, chicago": what somebody typed keeps its capitals */
const Where = ({ of: r }: { of: LinkRow }) => <>{LINK_PLACE_LABELS[r.place]}{r.detail ? <> · <span className="keep">{r.detail}</span></> : null} · {r.run}</>
/** amounts in different currencies stand one after the other, each with a sign of its own: more than one country writes its money with a plain $ */
const amounts = (all: LinkMoney[]): string[] => all.map(m => money(m.stays, m.currency, all.length > 1 ? null : m.country))
/** nobody can count the visits that go straight to fever, so there is no nought for them */
const NOT_COUNTED = '—'
const visitsOf = (r: LinkRow): string => (r.uncounted && !r.visits ? NOT_COUNTED : count(r.visits))

const Which = ({ value, go }: { value: 'real' | 'practice'; go: (which: string) => void }) => (
  <div className="stack" style={{ gap: 8 }}>
    <Chips label="which sales" value={value} onChange={go} options={[{ value: 'real', label: 'real sales' }, { value: 'practice', label: 'practice and examples' }]} />
    {value === 'practice' ? <p className="admin-ops-help">these are practice sales and examples, not real ones.</p> : null}
  </div>
)

// ---- all links ----

function All() {
  const query = useQuery()
  const asked = { run: query.get('run') ?? '', away: query.get('away') ?? '', which: query.get('which') ?? '' }
  const links = useLoad(() => api.get<LinksPage>(API + qs(asked)), [qs(asked)])
  const go = (change: Partial<typeof asked>) => navigate(`/admin/links${qs({ ...asked, ...change })}`, { replace: true, keepScroll: true })
  return (
    <OpsPage title="links and qr codes" sub="make a link for each place you advertise. then see how often it was opened, and what was bought."
      actions={<LinkButton to={`/admin/links/new${qs({ run: asked.run })}`} variant="primary" icon="plus">make a link</LinkButton>}>
      <Waiting of={links}>
        {list => (
          <div className="stack" style={{ gap: 20, opacity: links.loading || links.error ? .6 : 1 }}>
            {links.error ? <Note tone="bad">{links.error.message}</Note> : null}
            {list.practice ? <Note>practice mode: this site may get another address when it opens. do not print a code for our own page yet. codes for a fever page can be printed now.</Note> : null}
            <div className="admin-ops-filters">
              <div className="wide">
                <Field label="exhibition">
                  <Select value={asked.run} onChange={e => go({ run: e.target.value })}>
                    <option value="">every exhibition</option>
                    <option value="front">the front page</option>
                    {[...list.runs].sort((a, b) => a.name.localeCompare(b.name)).map(r => <option key={r.id} value={r.id}>{r.name} · {r.city}{r.ended ? ' (ended)' : ''}</option>)}
                  </Select>
                </Field>
              </div>
              {list.put_away || asked.away ? (
                <label className="check wide" style={{ alignItems: 'center', minHeight: 48 }}>
                  <input type="checkbox" checked={!!asked.away} onChange={e => go({ away: e.target.checked ? '1' : '' })} />
                  <span>show the ones put away ({count(list.put_away)})</span>
                </label>
              ) : null}
            </div>
            {list.both || (asked.which && list.practice) ? <Which value={list.which} go={which => go({ which })} /> : null}
            <Rows list={list} one={!!asked.run} which={asked.which} />
            <p className="admin-ops-help">links that were made somewhere else are counted too, under their own words. see <Link className="link" to="/admin/reports/sources">where sales came from</Link>.</p>
          </div>
        )}
      </Waiting>
    </OpsPage>
  )
}

function Rows({ list, one, which }: { list: LinksPage; one: boolean; which: string }) {
  if (!list.rows.length) return <Empty>{list.put_away ? 'all of these links were put away.' : one ? 'no links for this one yet.' : 'no links yet. make one for your next poster or newsletter.'}</Empty>
  const missing = [
    list.rows.some(r => visitsOf(r) === NOT_COUNTED) ? `“${NOT_COUNTED} visits” means that we cannot count them: people go straight to fever.` : '',
    list.rows.some(r => r.uncounted && r.visits) ? 'where a link opens both pages, visits that go straight to fever are not in its number.' : '',
  ].filter(Boolean)
  return (
    <>
      <div className="bo-attention">
        {list.rows.map(r => (
          <Link key={r.id} to={`/admin/links/${r.id}${qs({ which })}`}>
            <span className="row wrapping" style={{ gap: '6px 20px' }}>
              <span className="bo-two-line" style={{ flex: '1 1 240px' }}>
                <span className="row wrapping" style={{ gap: 8 }}><span className="strong keep" style={{ overflowWrap: 'anywhere' }}>{r.name}</span>{r.is_example ? <Badge line>example</Badge> : null}{r.active ? null : <Badge tone="off" line>put away</Badge>}</span>
                <small><Where of={r} /></small>
              </span>
              <span className="row wrapping num small" style={{ gap: '2px 16px', textTransform: 'lowercase' }}>
                <span style={{ minWidth: 76 }}>{visitsOf(r)} {r.visits === 1 ? 'visit' : 'visits'}</span>
                <span style={{ minWidth: 72 }}>{plural(r.orders, 'order')}</span>
                <span className="strong keep" style={{ minWidth: 92 }}>{amounts(r.money).join(' · ')}</span>
              </span>
            </span>
            <Icon name="chevron-right" size={18} />
          </Link>
        ))}
      </div>
      {missing.length ? <p className="admin-ops-help">{missing.join(' ')} the sales are still counted.</p> : null}
      <p className="admin-ops-help">the amount is what guests paid, less what was paid back.</p>
    </>
  )
}

// ---- make a link ----

function Make() {
  const run = useQuery().get('run') ?? ''
  const page = useLoad(() => api.get<LinksPage>(API), [])
  return (
    <OpsPage title="make a link" crumb={HOME}>
      <Waiting of={page}>{list => <MakeForm runs={list.runs.filter(r => !r.ended)} asked={run} />}</Waiting>
    </OpsPage>
  )
}

/** a question that is answered with buttons. Field is a label, and pressing a label presses the first button in it */
const Question = ({ label, error, hint, children }: { label: string; error?: ReactNode; hint?: ReactNode; children: ReactNode }) => (
  <div className="field">
    <span className="label">{label}</span>
    {children}
    {error ? <span className="error" role="alert">{error}</span> : hint ? <span className="hint">{hint}</span> : null}
  </div>
)
/** the one question that fits a place. more: the last of the choices, for one that is typed */
const ASKS: Partial<Record<LinkPlace, { label: string; more?: string }>> = {
  poster: { label: 'where does it hang? (optional)' }, social: { label: 'on which one?', more: 'another one' }, ad: { label: 'with whom?', more: 'someone else' }, partner: { label: 'whose page?' }, other: { label: 'where?' },
}
const OPENS: { value: LinkOpens; label: string; hint: string }[] = [
  { value: 'own', label: 'our own page', hint: 'guests buy their tickets from us.' }, { value: 'fever', label: 'the fever page', hint: 'guests buy their tickets from fever.' },
  { value: 'both', label: 'one link for each', hint: 'you get two addresses under one name: one for our own page, one for the fever page. their sales are added up here.' },
]
const PROMO_HINT = 'sales with this code are counted here too, even when the link was lost on the way. use one code for one link.'
/** the website of an address as the server reads it, or nothing while it is no address yet */
function siteOf(typed: string): string | null {
  try {
    const url = new URL(typed.trim())
    return url.protocol === 'https:' && url.hostname.includes('.') && !url.username && !url.password ? url.hostname.replace(/^www\./, '') : null
  } catch { return null }
}
const FRONT = 'front', MORE = 'more'

function MakeForm({ runs, asked }: { runs: LinksPage['runs']; asked: string }) {
  const [f, setF] = useState<{ run: string; place: LinkPlace | ''; detail: string; more: boolean; name: string; opens: LinkOpens | ''; fever_url: string | null; promo: string }>({
    run: asked === FRONT || !runs.length ? FRONT : runs.find(r => r.id === asked)?.id ?? (runs.length === 1 ? runs[0].id : ''), place: '', detail: '', more: false, name: '', opens: '', fever_url: null, promo: '',
  })
  const form = useForm(), toast = useToast()
  const set = (change: Partial<typeof f>) => setF(v => ({ ...v, ...change }))
  // the fever page used last for this exhibition is there until another one is typed. Once there is one, a link for each of the two pages is the likely wish
  const used = runs.find(r => r.id === f.run)?.fever_url ?? null, fever = f.fever_url ?? used ?? ''
  const opens = f.opens || (f.run === FRONT ? 'own' : used ? 'both' : ''), site = siteOf(fever)
  const ask = f.place ? ASKS[f.place] : undefined, choices = f.place ? LINK_DETAILS[f.place] : undefined
  const unanswered = form.say('opens')   // choosing an exhibition can answer this question too, and then nothing is missing any more
  const submit = (e: FormEvent) => {
    e.preventDefault()
    void form.run(async (problems, check) => {
      if (!f.run) problems.run_id = 'choose an exhibition, or all of them'
      if (!f.place) problems.place = 'choose where people will see it'
      else if (ask && f.place !== 'poster' && !f.detail.trim()) problems.detail = 'say where people will see it'
      if (!f.name.trim()) problems.name = 'give it a name'
      if (!opens) problems.opens = 'choose where it should open'
      else if (opens !== 'own' && !site) problems.fever_url = 'that is not a web address. it starts with https://'
      check()
      const input: LinkInput = {
        run_id: f.run === FRONT ? null : f.run, place: f.place as LinkPlace, detail: ask ? f.detail.trim() || null : null, name: f.name.trim(),
        opens: opens as LinkOpens, fever_url: opens === 'own' ? null : fever.trim(), promo: f.promo.trim() || null,
      }
      const made = await api.post<LinkView>(API, input)
      toast('the link is made')
      navigate(`/admin/links/${made.id}`, { replace: true })   // the way back leads to the list, not to a form that is done
    })
  }
  return (
    <form className="admin-ops-card admin-ops-form" style={{ gap: 22 }} onSubmit={submit} noValidate>
      <Field label="which exhibition is it for?" error={form.say('run_id')}>
        <Select value={f.run} onChange={e => set({ run: e.target.value })}>
          {f.run ? null : <option value="">choose…</option>}
          {[...runs].sort((a, b) => a.name.localeCompare(b.name)).map(r => <option key={r.id} value={r.id}>{r.name} · {r.city}</option>)}
          <option value={FRONT}>all of them: the front page</option>
        </Select>
      </Field>
      <Question label="where will people see it?" error={form.say('place')}>
        <div className="admin-ops-times" role="group" aria-label="where will people see it?" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))' }}>
          {LINK_PLACES.map(p => <button key={p} type="button" className="admin-ops-time" aria-pressed={f.place === p} onClick={() => { if (p !== f.place) set({ place: p, detail: '', more: false }) }}>{LINK_PLACE_LABELS[p]}</button>)}
        </div>
      </Question>
      {ask && choices ? (
        <Question label={ask.label} error={form.say('detail')}>
          <Chips label={ask.label} value={f.more ? MORE : f.detail} onChange={d => set(d === MORE ? { more: true, detail: '' } : { more: false, detail: d })}
            options={[...choices.map(c => ({ value: c, label: c })), { value: MORE, label: ask.more }]} />
          {f.more ? <TextInput aria-label="its name" placeholder="its name" autoFocus maxLength={120} value={f.detail} bad={!!form.err('detail')} onChange={e => set({ detail: e.target.value })} /> : null}
        </Question>
      ) : ask ? (
        <Field label={ask.label} error={form.say('detail')}><TextInput maxLength={120} value={f.detail} bad={!!form.err('detail')} onChange={e => set({ detail: e.target.value })} /></Field>
      ) : null}
      <Field label="what do you want to call it?" hint="only your team sees this name." error={form.say('name')}>
        <TextInput maxLength={120} value={f.name} bad={!!form.err('name')} onChange={e => set({ name: e.target.value })} />
      </Field>
      <Question label="where should it open?" error={opens ? null : unanswered} hint={OPENS.find(o => o.value === opens)?.hint}>
        <Chips label="where should it open?" value={opens as LinkOpens} onChange={v => set({ opens: v })} options={OPENS} />
      </Question>
      {opens && opens !== 'own' ? (
        <Field label="the address of the fever page" error={form.say('fever_url')}
          hint={<>open the page at fever and copy its address. we add our words to the end.{site ? <><br />it opens <span className="strong keep">{site}</span></> : null}</>}>
          <TextInput type="url" inputMode="url" placeholder="https://" maxLength={1000} value={fever} bad={!!form.err('fever_url')} onChange={e => set({ fever_url: e.target.value })} />
        </Field>
      ) : null}
      <Field label="a promo code that belongs to it (optional)" hint={PROMO_HINT} error={form.say('promo')}>
        <TextInput className="mono" maxLength={40} autoCapitalize="characters" autoComplete="off" value={f.promo} bad={!!form.err('promo')} onChange={e => set({ promo: e.target.value.toUpperCase() })} />
      </Field>
      <div className="mk-foot">
        <Says form={form} />
        <LinkButton to="/admin/links" variant="ghost">cancel</LinkButton>
        <MainButton type="submit" busy={form.busy}>make the link</MainButton>
      </div>
    </form>
  )
}

// ---- one link ----

/** whoever has just tried a code with a phone looks here: the numbers are asked for again every ten seconds for five minutes, and whenever the page is looked at again */
function useAgain(ask: () => void): void {
  useEffect(() => {
    let until = Date.now() + 300_000
    const seen = () => document.visibilityState === 'visible'
    const look = () => { if (seen()) { until = Date.now() + 300_000; ask() } }
    const timer = setInterval(() => { if (seen() && Date.now() < until) ask() }, 10_000)
    document.addEventListener('visibilitychange', look)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', look) }
  }, [ask])
}

function OneLink({ id }: { id: string }) {
  const which = useQuery().get('which') ?? '', address = `${API}/${encodeURIComponent(id)}`
  const link = useLoad(() => api.get<LinkView>(address + qs({ which })), [address, which])
  const toast = useToast()
  const [open, setOpen] = useState<'change' | 'away' | null>(null)
  useAgain(link.reload)
  const save = async (change: LinkChange, says: string) => {
    link.set(await api.patch<LinkView>(address + qs({ which }), change))
    link.reload()   // an answer that was on its way before this one holds the old words: it is dropped
    setOpen(null); toast(says)
  }
  const back = useAction(() => save({ active: true }, 'it is in the list again'))
  const v = link.data
  if (!v) return <OpsPage title="a link" crumb={HOME}><Waiting of={link}>{() => null}</Waiting></OpsPage>
  const failed = back.error ?? link.error
  return (
    <OpsPage title={<span className="keep" style={{ overflowWrap: 'anywhere' }}>{v.name}</span>} crumb={HOME}
      sub={<><Where of={v} /> · made {v.by ? `by ${v.by} ` : ''}on {atHere(v.created_at).split(',')[0]}</>}
      actions={<>
        <Button icon="edit" onClick={() => setOpen('change')}>change the name or the code</Button>
        {v.active ? <Button onClick={() => setOpen('away')}>put away</Button> : <Button icon="undo" busy={back.busy} onClick={() => void back.run()}>bring back</Button>}
      </>}>
      {failed ? <Note tone="bad">{failed.message}</Note> : null}
      {v.active ? null : <Note>this link was put away. links and codes that are already printed keep working, and their sales still count.</Note>}
      {v.is_example ? <Note>this link is an example. what came of it is invented.</Note> : null}
      <Came of={v} asked={which} go={w => navigate(`/admin/links/${v.id}${qs({ which: w })}`, { replace: true, keepScroll: true })} />
      <div className="admin-ops-split">
        {v.own ? (
          <Address title="our own page" address={v.own} cm={v.own_cm} code={`${address}/qr.png?page=own`} trying={v.practice}>
            {v.practice ? <Note tone="warn">do not print this code yet: this site may get another address when it opens.</Note> : null}
            {v.not_yet ? <Note>guests cannot see this exhibition yet. until they can, this link opens the front page.</Note> : null}
          </Address>
        ) : null}
        {v.fever_page && v.fever_long ? (
          <Address title="the fever page" address={v.direct ? v.fever_long : v.fever_page} cm={v.fever_cm} code={`${address}/qr.png?page=fever`}>
            <p className="muted small">it opens <span className="strong keep">{v.fever_site}</span>.</p>
            {v.direct ? (
              <p className="muted small">
                {v.direct === 'ad' ? 'for an online ad, use this long address. some ad companies refuse a link that jumps to another website. we cannot count visits to it: it goes straight to fever. sales are still counted.'
                  : 'use this address for now. it goes straight to fever, so it keeps working whatever this site is called later. we cannot count visits to it, but its sales are still counted.'}
              </p>
            ) : null}
          </Address>
        ) : null}
      </div>
      {v.promo ? <p className="muted">the promo code <span className="mono strong">{v.promo}</span> belongs to it. sales with this code are counted here too.</p> : null}
      {v.own || !v.direct ? <p className="admin-ops-help">a visit is counted each time the link is opened. we do not know who it was. your own visits are not counted while you are signed in.</p> : null}
      {v.own ? <WhenShared run={v.run_id} /> : null}
      {open === 'change' ? <Change link={v} onSave={save} onClose={() => setOpen(null)} /> : null}
      {open === 'away' ? <PutAway name={v.name} onYes={() => save({ active: false }, 'it is put away')} onClose={() => setOpen(null)} /> : null}
    </OpsPage>
  )
}

/** what came of a link: visits, orders, tickets, money */
function Came({ of: v, asked, go }: { of: LinkView; asked: string; go: (which: string) => void }) {
  // in practice mode a visit to our own page is practice too. Next to real sales nobody would find it
  const elsewhere = v.practice && v.which === 'real' && !!v.own
  const nothing = !v.visits && !v.orders && !v.money.some(m => m.stays)
  const sold = [v.ours ? `${plural(v.ours, 'order')} with us` : '', v.fever ? `${v.ours ? count(v.fever) : plural(v.fever, 'order')} at fever` : ''].filter(Boolean).join(' · ')
  return (
    <div className="stack">
      {!v.is_example && (v.both || (asked && v.practice) || elsewhere) ? <Which value={v.which} go={go} /> : null}
      {nothing ? (
        <Empty>
          {elsewhere ? 'no real sales yet. while this site is in practice mode, visits to our own page stand under “practice and examples”.'
            : v.uncounted && !v.own ? 'nothing yet. we cannot count visits to this link, but its sales show here.' : 'nothing yet. a visit shows here a few seconds after someone opens the link.'}
        </Empty>
      ) : (
        <Kpis items={[
          { label: !v.uncounted ? 'visits' : v.visits ? 'visits we could count' : 'visits: we cannot count them', value: visitsOf(v) }, { label: 'orders', value: count(v.orders) }, { label: 'tickets', value: count(v.tickets) },
          ...amounts(v.money).map((value, i) => ({ label: v.money.length > 1 ? `after refunds, in ${v.money[i].currency.toLowerCase()}` : 'after refunds', value })),
        ]} />
      )}
      {sold ? <p className="muted">{sold}</p> : null}
      {v.uncounted && !v.direct ? <p className="admin-ops-help">people went straight to fever, by the long address of this link: a code that is already printed may hold it. we cannot count those visits, but their sales are counted.</p> : null}
      {elsewhere && !nothing ? <p className="admin-ops-help">while this site is in practice mode, visits to our own page stand under “practice and examples”.</p> : null}
    </div>
  )
}

/** one of the two addresses, and its code. trying: the code is not for printing yet */
function Address({ title, address, cm, code, trying, children }: { title: string; address: string; cm: number | null; code: string; trying?: boolean; children: ReactNode }) {
  // a phone cannot open an address that only this computer has
  const only = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(address)
  return (
    <section className="admin-ops-card">
      <h2>{title}</h2>
      {children}
      <div className="bo-key">{address}</div>
      <div className="row wrapping">
        <CopyButton text={address} />
        {only ? <a className="btn" href={address} target="_blank" rel="noreferrer"><Icon name="globe" />open it here</a> : cm ? <LinkButton href={code} download icon="download">{trying ? 'qr code to try' : 'qr code to print'}</LinkButton> : null}
      </div>
      {cm ? (
        <div className="row" style={{ alignItems: 'flex-start', gap: 16 }}>
          <img src={code} alt={`qr code for ${title}`} width={120} height={120} style={{ borderRadius: 'var(--im-r1)', flex: 'none' }} />
          <p className="admin-ops-help">{only ? 'this copy runs on this computer only, so a phone cannot open the code. open the address here instead, best in a private window.' : trying ? 'try it with your own phone.' : `print it at least ${cm} cm wide. try it with your own phone before you print many.`}</p>
        </div>
      ) : <p className="admin-ops-help">this address is too long for a qr code.</p>}
    </section>
  )
}

function Change({ link, onSave, onClose }: { link: LinkView; onSave: (change: LinkChange, says: string) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(link.name), [promo, setPromo] = useState(link.promo ?? '')
  const form = useForm()
  const save = () => void form.run(async (problems, check) => {
    if (!name.trim()) problems.name = 'give it a name'
    check()
    await onSave({ name: name.trim(), promo: promo.trim() || null }, 'saved')
  })
  return (
    <Dialog open onClose={onClose} title="change the name or the code">
      <Field label="its name" hint="only your team sees this name." error={form.say('name')}><TextInput maxLength={120} value={name} bad={!!form.err('name')} onChange={e => setName(e.target.value)} /></Field>
      <Field label="a promo code that belongs to it (optional)" hint={PROMO_HINT} error={form.say('promo')}>
        <TextInput className="mono" maxLength={40} autoCapitalize="characters" autoComplete="off" value={promo} bad={!!form.err('promo')} onChange={e => setPromo(e.target.value.toUpperCase())} />
      </Field>
      <p className="admin-ops-help">the address stays the same.</p>
      <DialogFoot form={form} label="save" onSave={save} onCancel={onClose} />
    </Dialog>
  )
}

function PutAway({ name, onYes, onClose }: { name: string; onYes: () => Promise<void>; onClose: () => void }) {
  const yes = useAction(onYes)
  return (
    <Dialog open onClose={onClose} title={<>put “<span className="keep">{name}</span>” away?</>}>
      <p className="muted">it leaves the list. links and codes that are already printed keep working, and their sales still count.</p>
      <div className="bo-dialog-foot">
        <span className="bo-says" role={yes.error ? 'alert' : undefined}>{yes.error?.message}</span>
        <Button variant="ghost" onClick={onClose}>keep it</Button>
        <MainButton busy={yes.busy} onClick={() => void yes.run()}>put it away</MainButton>
      </div>
    </Dialog>
  )
}
