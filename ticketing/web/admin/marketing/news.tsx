import { useState, type ReactNode } from 'react'
import type { AdminEmailList } from '../../../shared/api-admin'
import type { CompanyField, NewsPageView, NewsPerson, WaitingRow } from '../../../shared/api-marketing'
import type { Me } from '../../../shared/api-staff'
import { api } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { useQuery } from '../../lib/router'
import { Badge, Button, Field, Note, Segmented, TextArea, TextInput, useToast } from '../../ui/kit'
import { count, Empty, LinkButton, OpsPage, people, plural, Section, Tabs, Waiting } from '../ops/ui'
import { Confirm, Dialog, MainButton, Says, SearchBox, useForm } from '../parts/parts'
import type { AdminPageProps } from '../types'
import './marketing.css'

// Who may be written to, and what they said yes to.
// /admin/news   the news list        /admin/news/waiting   who wants to hear when tickets for a show go on sale

/** with fewer letters half the list would match, so nothing is looked for yet · how many people the server shows, and how many addresses it takes at once (server/routes/admin-news.ts) */
const LETTERS = 3, SHOWN = 50, AT_ONCE = 500
/** of those the first few, so that what stands under the list is not far away */
const FIRST = 10
/** the server tells nobody when it would take more days than this (server/domain/waiting.ts) */
const MOST_DAYS = 14

/** the question at the top of a dialog. The kit squeezes the close button beside a title of more than one line, so this one stops where the button begins */
const Ask = ({ children }: { children: ReactNode }) => <span style={{ display: 'block', maxWidth: 'min(440px, calc(100vw - 100px))', overflowWrap: 'anywhere' }}>{children}</span>

const and = (all: string[]): string => (all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}` : all[0] ?? '')
/** "12 December 2026" and "14:02", on the reader's own clock */
const dayOf = (iso: string): string => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso))
const timeOf = (iso: string): string => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso))

const FIELDS: Record<CompanyField, string> = { postal_address: 'your postal address', support_email: 'a support email', privacy_url: 'the address of your privacy page' }
const EXAMPLE_OF: Record<CompanyField, string> = { postal_address: 'postal address', support_email: 'support email', privacy_url: 'privacy page' }
/** what is still missing before guests are asked for anything */
function Missing({ view, what }: { view: NewsPageView | undefined; what: string }) {
  if (!view?.missing?.length) return null
  const said = view.practice ? `practice mode: until you put in your own, guests see an example ${and(view.missing.map(m => EXAMPLE_OF[m]))}.` : `${what} it needs ${and(view.missing.map(m => FIELDS[m]))}.`
  return (
    <Note tone={view.practice ? undefined : 'warn'}>
      <span className="row between wrapping"><span style={{ flex: '1 1 300px' }}>{said}</span><LinkButton to="/admin/settings" size="small">open settings</LinkButton></span>
    </Note>
  )
}

export default function News({ me, rest }: AdminPageProps) {
  const query = useQuery(), waits = /^\/waiting(\/|$)/.test(rest) || query.get('tab') === 'waiting'
  const [find, setFind] = useState('')
  const asked = find.trim().length >= LETTERS ? find.trim() : ''
  // (part of somebody's address is sent along, and never stands in the address of the page)
  const news = useLoad(() => (asked ? api.post<NewsPageView>('/api/admin/marketing/news/find', { find: asked }) : api.get<NewsPageView>('/api/admin/marketing/news')), [asked])
  return (
    <OpsPage title="news and waiting lists" sub="who asked to hear from you, and what they said yes to.">
      <Tabs label="news and waiting lists" items={[{ to: '/admin/news', label: 'news', on: !waits }, { to: '/admin/news/waiting', label: 'waiting lists', on: waits }]} />
      {waits ? <WaitingLists me={me} news={news.data} />
        : <Waiting of={news}>{v => <NewsList me={me} view={v} find={find} setFind={setFind} asked={asked} dim={news.loading} reload={news.reload} />}</Waiting>}
    </OpsPage>
  )
}

// ---- the news list ----

/** so that both buttons of a person stand in one line on a phone */
const SLIM = { padding: '0 11px' }
const SINCE: Record<NewsPerson['state'], string> = { on: 'on the list since', waiting: 'waiting for their yes since', stopped: 'stopped on' }

function NewsList({ me, view: v, find, setFind, asked, dim, reload }: { me: Me; view: NewsPageView; find: string; setFind: (find: string) => void; asked: string; dim: boolean; reload: () => void }) {
  const [file, setFile] = useState(false), [reading, setReading] = useState<NewsPerson | null>(null), [leaving, setLeaving] = useState<NewsPerson | null>(null)
  const [more, setMore] = useState(false)
  const nobody = !v.on && !v.waiting && !v.stopped, all = v.people ?? [], rows = more ? all : all.slice(0, FIRST)
  return (
    <>
      <Missing view={v} what="guests do not see the news box yet." />
      {nobody ? <Empty>nobody has said yes yet.{v.missing?.length && !v.practice ? '' : ' the box is shown to guests when they buy on your website.'}</Empty> : (
        <div className="admin-ops-card">
          <div className="row between wrapping" style={{ gap: 14 }}>
            <p className="strong num" style={{ textTransform: 'inherit' }}>{count(v.on)} on the list · {count(v.waiting)} waiting for their yes · {count(v.stopped)} stopped</p>
            <div className="admin-toolbar">
              {v.stopped ? <LinkButton href="/api/admin/marketing/news/stopped.csv" download>who has stopped</LinkButton> : null}
              {v.on ? <MainButton icon="download" onClick={() => setFile(true)}>download the list</MainButton> : null}
            </div>
          </div>
        </div>
      )}
      {v.old_ticks ? <Note>{v.old_ticks === 1 ? '1 older order also said yes, before the exact words were kept. that is no proof, so it is not on this list.' : `${count(v.old_ticks)} older orders also said yes, before the exact words were kept. that is no proof, so they are not on this list.`}</Note> : null}
      {v.fever ? <Note>at fever, {count(v.fever.yes)} of {plural(v.fever.of, 'order')} said yes to news. that yes was given on fever's form. ask fever what you may do with it.</Note> : null}

      {nobody ? null : (
        <Section title="find an address">
          <SearchBox value={find} onChange={setFind} label="find an address" placeholder="part of an address" />
          {find.trim() && !asked ? <p className="admin-ops-help">type {LETTERS} letters at least.</p> : null}
          {!all.length ? <Empty>nobody here has that in their address.</Empty> : (
            <div className="bo-card" style={dim ? { opacity: .6 } : undefined}>
              <div className="bo-rows">{rows.map(p => <Person key={p.id} p={p} read={() => setReading(p)} leave={() => setLeaving(p)} />)}</div>
            </div>
          )}
          {rows.length < all.length ? <div><Button size="small" onClick={() => setMore(true)}>show {count(all.length - rows.length)} more</Button></div>
            : all.length === SHOWN ? <p className="admin-ops-help">{asked ? `the newest ${SHOWN} that match. type more of the address to see fewer.` : `the newest ${SHOWN}. everybody else is found by their address.`}</p> : null}
        </Section>
      )}
      <StoppedElsewhere reload={reload} />

      <Dialog open={file} onClose={() => setFile(false)} title={<Ask>download {plural(v.on, 'address', 'addresses')}?</Ask>}>
        <div className="stack muted" style={{ fontSize: 15 }}>
          <p>use them only for news from <span className="keep">{me.org}</span>. put each person's own stop link in the email.</p>
          <p>before every newsletter, download “who has stopped” and take those people out. do not load the list into an ad network.</p>
          <p>this download is written in the activity list.</p>
        </div>
        <div className="bo-dialog-foot">
          <Button variant="ghost" onClick={() => setFile(false)}>cancel</Button>
          <a className="btn primary" href="/api/admin/marketing/news/people.csv" download onClick={() => setTimeout(() => setFile(false))}>download</a>
        </div>
      </Dialog>
      <Dialog open={!!reading} onClose={() => setReading(null)} title={<Ask><span className="keep">{reading?.email}</span></Ask>}>{reading ? <Agreed p={reading} /> : null}</Dialog>
      {leaving ? <TakeOff p={leaving} onClose={() => setLeaving(null)} reload={reload} /> : null}
    </>
  )
}

function Person({ p, read, leave }: { p: NewsPerson; read: () => void; leave: () => void }) {
  // (how somebody got onto the list says nothing about how they left it)
  const how = p.state !== 'stopped' ? p.how : `${p.words ? 'they had said yes' : 'we had asked them'} ${p.how}`
  return (
    <div style={{ flexWrap: 'wrap' }}>
      <span style={{ flex: '1 1 280px', minWidth: 0, overflowWrap: 'anywhere' }}>
        <span className="keep strong">{p.email}</span>{p.is_example ? <> <Badge line>invented</Badge></> : null}
        <span className="muted" style={{ display: 'block' }}>{SINCE[p.state]} {dayOf(p.since)} · {how}</span>
      </span>
      <span className="row wrapping" style={{ gap: 6 }}>
        {p.words ? <Button size="small" style={SLIM} onClick={read}>{p.state === 'waiting' ? 'what we asked them' : 'what they agreed to'}</Button> : null}
        {p.state === 'stopped' ? null : <Button size="small" variant="ghost" style={SLIM} onClick={leave}>take off the list</Button>}
      </span>
    </div>
  )
}

/** the proof: when, where, in which language, and the exact words */
function Agreed({ p }: { p: NewsPerson }) {
  const [label, small, link, href] = p.words.split('\n'), when = `on ${dayOf(p.since)} at ${timeOf(p.since)}`, language = p.locale === 'es' ? 'in spanish' : 'in english'
  return (
    <>
      <p className="muted">
        {p.state === 'on' ? `${when}, ${p.how}, ${language}:` : p.state === 'waiting' ? `asked ${when}, ${p.how}, ${language}. they have not pressed the button in our email yet.` : `stopped ${when}. what they had agreed to, ${p.how}, ${language}:`}
      </p>
      <div className="well admin-ops-words">“{label}{small ? `\n${small}` : ''}”</div>
      {href ? <p className="admin-ops-help" style={{ overflowWrap: 'anywhere' }}>with a link, “<span className="keep">{link}</span>”, to <span className="keep">{href}</span></p> : null}
    </>
  )
}

type Off = { stopped: number; unknown: number; waiting: string[] }
const takeOff = (emails: string[]) => api.post<Off>('/api/admin/marketing/news/stop', { emails })

function TakeOff({ p, onClose, reload }: { p: NewsPerson; onClose: () => void; reload: () => void }) {
  const form = useForm(), toast = useToast()
  const off = () => form.run(async () => {
    const done = await takeOff([p.email])
    toast(`done. no more news to that address.${done.waiting.length ? ` it also left the waiting list for ${and(done.waiting)}.` : ''}`)
    onClose(); reload()
  })
  return (
    <Confirm open title={<Ask>take <span className="keep">{p.email}</span> off the list?</Ask>} label="take them off" onYes={off} onClose={onClose} busy={form.busy} error={form.message}>
      <p>they get no more news from us. emails about their tickets still arrive. only they can put themselves back.</p>
    </Confirm>
  )
}

/** what was pasted, one address in each line or as another program writes them: "Ana <ana@example.com>;" */
const addressesIn = (text: string): string[] => [...new Set(text.toLowerCase().split(/[\s,;<>"()]+/).map(w => w.replace(/^[.:]+|[.:]+$/g, '')).filter(w => /.@./.test(w)))]

/** people who stopped the news in the program the newsletters are sent with: it knows them, and this list does not */
function StoppedElsewhere({ reload }: { reload: () => void }) {
  const [text, setText] = useState(''), [done, setDone] = useState<Off | null>(null)
  const form = useForm(), all = addressesIn(text)
  const says = done ? `${count(done.stopped)} taken off. ${done.unknown === 1 ? '1 was' : `${count(done.unknown)} were`} not on the list.${done.waiting.length ? ` the waiting list for ${and(done.waiting)} was left too.` : ''}` : null
  const off = () => form.run(async () => {
    let left = all, sum: Off = { stopped: 0, unknown: 0, waiting: [] }
    while (left.length) {
      const r = await takeOff(left.slice(0, AT_ONCE))
      // what is done leaves the field at once: when a later part fails, only the rest is sent again
      left = left.slice(AT_ONCE); setText(left.join('\n'))
      sum = { stopped: sum.stopped + r.stopped, unknown: sum.unknown + r.unknown, waiting: [...new Set([...sum.waiting, ...r.waiting])] }
      setDone(sum)
    }
    reload()
  })
  return (
    <Section title="people who stopped in your newsletter program">
      <div className="admin-ops-card">
        <Field label="their addresses, one in each line" hint={all.length ? `${plural(all.length, 'address', 'addresses')}. they get no more news from us, and only they can put themselves back.` : undefined} error={form.say('emails')}>
          <TextArea rows={5} value={text} spellCheck={false} autoCapitalize="none" autoComplete="off" onChange={e => { setText(e.target.value); setDone(null) }} />
        </Field>
        <div className="mk-foot">
          <div role="status" style={{ flex: '1 1 200px' }}><Says form={form} idle={says} /></div>
          <Button onClick={() => void off()} busy={form.busy} disabled={!all.length}>take them off</Button>
        </div>
      </div>
    </Section>
  )
}

// ---- the waiting lists ----

type Told = { told: number; examples: number }

function WaitingLists({ me, news }: { me: Me; news: NewsPageView | undefined }) {
  const lists = useLoad(() => api.get<WaitingRow[]>('/api/admin/marketing/waiting'), [])
  const refused = useLoad(() => api.get<AdminEmailList>('/api/admin/emails?kind=on_sale&status=failed'), []), lost = refused.data?.total ?? 0
  const [asking, setAsking] = useState<{ run: WaitingRow; page: 'own' | 'fever' } | null>(null)
  /** what the last press did, for each show */
  const [told, setTold] = useState<Record<string, Told>>({})
  return (
    <>
      <Missing view={news} what="guests cannot leave their address yet, and nobody can be told." />
      {lost ? (
        <Note tone="warn">
          <span className="row between wrapping"><span style={{ flex: '1 1 300px' }}>{plural(lost, 'email')} to a waiting list {lost === 1 ? 'was refused and has' : 'were refused and have'} not gone out.</span><LinkButton to="/admin/emails?kind=on_sale&status=failed" size="small">look at {lost === 1 ? 'it' : 'them'}</LinkButton></span>
        </Note>
      ) : null}
      <Waiting of={lists}>{rows => {
        if (!rows.length) return <Empty>no waiting lists. to start one, open an exhibition that is not on sale yet and switch on “show it as coming soon”.</Empty>
        const going = rows.reduce((n, r) => n + r.to_send, 0)
        const daysFor = (r: WaitingRow) => Math.ceil((r.waiting + going) / r.a_day)
        /** why nobody can be told now, whatever is chosen */
        const stops = (r: WaitingRow): string | null => {
          if (news?.missing?.length && !news.practice) return `that email needs ${and(news.missing.map(m => FIELDS[m]))}.`
          if (!me.mail) return me.practice ? null : 'this site cannot send emails yet. ask the person who runs it first.'
          if (!r.a_day) return 'this site is set to send no emails to waiting lists. ask the person who runs it first.'
          return daysFor(r) > MOST_DAYS ? `that takes ${count(daysFor(r))} days. ask the person who runs this site for a bigger plan of the email service first.` : null
        }
        const main = rows.find(r => r.on_sale && r.waiting && !stops(r))   // one red button, however many cards there are
        const now = asking && (rows.find(r => r.run_id === asking.run.run_id) ?? asking.run)
        return (
          <>
            {rows.map(r => <Show key={r.run_id} r={r} main={r === main} stops={r.waiting ? stops(r) : null} told={told[r.run_id]} mail={me.mail} ask={page => setAsking({ run: r, page })} />)}
            {asking && now ? <Tell r={now} start={asking.page} days={daysFor(now)} mail={me.mail} onClose={() => setAsking(null)}
              onDone={done => { setTold(t => ({ ...t, [now.run_id]: done })); setAsking(null); lists.reload(); refused.reload() }} /> : null}
          </>
        )
      }}</Waiting>
    </>
  )
}

function Show({ r, main, stops, told, mail, ask }: { r: WaitingRow; main: boolean; stops: string | null; told?: Told; mail: boolean; ask: (page: 'own' | 'fever') => void }) {
  const one = r.waiting === 1, Press = main ? MainButton : Button
  const kept = mail ? 0 : told?.told ?? 0   // without a sending service they are written all the same, in practice mode
  return (
    <section className="admin-ops-card">
      <h2>{r.exhibition} · {r.city}</h2>
      <div className="stack" style={{ gap: 6 }} aria-live="polite">
        <p>{!r.waiting ? <>{r.on_sale ? 'tickets are on sale. ' : ''}{!r.to_send ? 'nobody is waiting to be told.' : r.to_send === 1 ? 'the email is on its way.' : 'the emails are on their way.'}</>
          : r.on_sale ? <>tickets are on sale. <b>{people(r.waiting)}</b> {one ? 'is' : 'are'} waiting to be told.</>
          : <><b>{people(r.waiting)}</b> {one ? 'wants' : 'want'} to know when tickets go on sale.</>}</p>
        {r.waiting && !r.on_sale ? <p className="muted small">we write to them when you say so, once tickets are on sale.</p> : null}
        {r.sent + r.to_send ? <p className="muted small">{count(r.sent)} of {count(r.sent + r.to_send)} sent.{!r.to_send || !r.a_day ? '' : r.to_send === 1 ? ` ${r.sent ? 'the last one' : 'it'} goes out by itself.` : ` ${r.sent ? 'the others' : 'they'} go out by themselves, about ${count(r.a_day)} a day.`}</p> : null}
        {kept ? <p className="muted small">{plural(kept, 'email')} written. {kept === 1 ? 'it stays in the list of emails, and nobody receives it.' : 'they stay in the list of emails, and nobody receives them.'}</p> : null}
        {told?.examples ? <p className="muted small">{plural(told.examples, 'invented person', 'invented people')}: nothing was sent to them.</p> : null}
        {stops ? <p className="small">{stops}</p> : null}
      </div>
      {r.waiting || kept ? (
        <div className="admin-toolbar">
          {!r.waiting ? null : r.on_sale ? <Press disabled={!!stops} onClick={() => ask('own')}>tell them now</Press> : <Button disabled={!!stops} onClick={() => ask('fever')}>tickets are on sale at fever</Button>}
          {kept ? <LinkButton to="/admin/emails?kind=on_sale">look at the emails</LinkButton> : null}
        </div>
      ) : null}
    </section>
  )
}

/** the question before a waiting list is told. It cannot be taken back, so it says how many, which page, and how long it takes */
function Tell({ r, start, days, mail, onClose, onDone }: { r: WaitingRow; start: 'own' | 'fever'; days: number; mail: boolean; onClose: () => void; onDone: (done: Told) => void }) {
  const [page, setPage] = useState(start), [url, setUrl] = useState(r.fever_url ?? '')
  const form = useForm()
  const send = () => form.run(async (problems, check) => {
    if (page === 'fever' && !url.trim()) problems.fever_url = 'needed'
    check()
    onDone(await api.post<Told>(`/api/admin/marketing/waiting/${encodeURIComponent(r.run_id)}/tell`, page === 'own' ? { page } : { page, fever_url: url.trim() }))
  })
  const line = (what: ReactNode) => <p className="muted" style={{ fontSize: 15 }}>{what}</p>
  return (
    // (while they are being sent there is no way back, so nothing looks as if there were)
    <Dialog open onClose={() => { if (!form.busy) onClose() }} title={<Ask>tell {people(r.waiting)} that tickets are on sale?</Ask>}>
      <p className="muted" style={{ fontSize: 15 }}>{r.exhibition} · {r.city}</p>
      {r.on_sale ? (
        <div className="stack" style={{ gap: 8 }}>
          <span className="small muted">the button in the email opens</span>
          <div><Segmented label="the button in the email opens" value={page} onChange={setPage} options={[{ value: 'own', label: 'our own page' }, { value: 'fever', label: 'the fever page' }]} /></div>
        </div>
      ) : null}
      {page === 'fever' ? (
        <Field label="the address of the fever page" hint={r.on_sale ? undefined : 'the button in the email opens it.'} error={form.say('fever_url')}>
          <TextInput type="url" inputMode="url" value={url} bad={!!form.err('fever_url')} placeholder="https://" maxLength={2000} autoCapitalize="none" spellCheck={false} onChange={e => setUrl(e.target.value)} />
        </Field>
      ) : null}
      {line('each person gets one email, then we forget the address. this cannot be taken back.')}
      {line(mail ? <>about {count(r.a_day)} go out a day, so it takes {plural(days, 'day')}.</> : 'practice mode: the emails are written and stay in the list of emails. nobody receives them.')}
      <div className="bo-dialog-foot">
        <Says form={form} idle={form.busy && mail ? 'the first ones are going out. this can take 20 seconds.' : null} />
        <Button variant="ghost" onClick={onClose} disabled={form.busy}>not yet</Button>
        <MainButton onClick={() => void send()} busy={form.busy}>send the emails</MainButton>
      </div>
    </Dialog>
  )
}
