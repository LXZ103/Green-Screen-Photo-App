import { useState, type ReactNode } from 'react'
import type { PublicConfig } from '../../../shared/api'
import type { CompanyField, RunTrackers, SaleFacts, TrackerMaker, TrackerSet, TrackersPage } from '../../../shared/api-marketing'
import { api } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Badge, Button, Field, Note, TextInput, useToast } from '../../ui/kit'
import { count, Empty, Facts, LinkButton, OpsPage, Section, Waiting } from '../ops/ui'
import { CopyButton, MainButton, Says, useForm, type Form } from '../parts/parts'
import type { AdminPageProps } from '../types'
import './marketing.css'

// Which ids of google, meta and tiktok run in the store, for all exhibitions and for one, and in plain words what they are told.
// Whether an ad account is set up well cannot be seen from here, so there is a list to send to the person who runs the ads.

/** the ids keep their capitals on a page that writes everything small */
const Keep = ({ children }: { children: ReactNode }) => <span className="keep">{children}</span>
const FIELDS: { maker: TrackerMaker; label: string; hint: ReactNode }[] = [
  { maker: 'google', label: 'google analytics', hint: <>starts with <Keep>G-</Keep></> },
  { maker: 'google_ads', label: 'google ads', hint: <>starts with <Keep>AW-</Keep>, then a slash and a label</> },
  { maker: 'meta', label: 'meta', hint: 'a long number' },
  { maker: 'tiktok', label: 'tiktok', hint: 'letters and numbers' },
]
const MISSING: Record<CompanyField, string> = { postal_address: 'the postal address', support_email: 'a support email', privacy_url: 'the address of your privacy page' }

const FOR_THE_ADS_PERSON = `thank you for setting up our ad accounts. our ticket shop starts google, meta and tiktok only after a visitor says yes, and reports each sale once with its order number. please send us: the google analytics id (G-…), the google ads id with the label of the purchase (AW-…/…), the meta pixel id, the tiktok pixel code. we cannot take a google tag manager code (GTM-…).

please also check these in your accounts:
1. google analytics: "enhanced measurement" is off for our website. if you must keep it on: "page changes based on browser history events", "form interactions" and "outbound clicks" are off.
2. google, data about people: in the google tag's settings "allow user-provided data capabilities" is off, and everything under "manage automatic event detection" is off. in google analytics "user-provided data collection" is off. in google ads, goals, settings, "customer data use": "enhanced conversions" and "conversion-based customer lists" are off.
3. google ads: the purchase is set up "manually using code", counts "every", uses the transaction id, and is the only "primary" purchase goal. it is not also imported from google analytics, and no suggested conversion was accepted.
4. google: the G- tag and the AW- tag stay two separate google tags. they are not combined, neither is a destination of the other, and nobody adds tags to them on google's pages. google analytics is not linked to google ads.
5. meta, events manager, our dataset, settings: "automatic advanced matching" is off. "automatic events" is off; for a new pixel the box is ticked already, so untick it. if meta writes that it will switch them on, choose "opt out". nobody makes events with the "event setup tool". under "traffic permissions" only our own address is allowed.
6. tiktok, events manager, our pixel, settings: "automatic advanced matching" is off and "enhanced data postback" is off. "auto event setup" is off, and nobody makes events with the "event builder".
7. for trying things out there is a second set of ids: a google analytics property of its own, a google ads purchase goal that is only "secondary", a second meta dataset and a second tiktok pixel.
8. you know who else can change these accounts.
`

type Four = Record<TrackerMaker, string>
const four = (t: RunTrackers): Four => { const set: TrackerSet = t && !('off' in t) ? t : {}; return { google: set.google ?? '', google_ads: set.google_ads ?? '', meta: set.meta ?? '', tiktok: set.tiktok ?? '' } }
const same = (a: Four, b: Four): boolean => FIELDS.every(({ maker }) => a[maker].trim() === b[maker])
const list = (words: string[], last: string): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} ${last} ${words.at(-1)}`)

export default function Trackers({ me }: AdminPageProps) {
  const page = useLoad(() => api.get<TrackersPage>('/api/admin/marketing/trackers'), [])
  return (
    <OpsPage title="ad trackers" sub="google, meta and tiktok can tell you which ad sold a ticket. they only start after a visitor says yes.">
      <Waiting of={page}>{p => <Loaded page={p} owner={me.role === 'owner'} onSaved={page.set} />}</Waiting>
    </OpsPage>
  )
}

function Loaded({ page: p, owner, onSaved }: { page: TrackersPage; owner: boolean; onSaved: (p: TrackersPage) => void }) {
  const toast = useToast()
  const send = async (path: string, body: object): Promise<TrackersPage> => {
    const before = await askedAbout()
    const saved = await api.put<TrackersPage>(`/api/admin/marketing/trackers${path}`, body)
    const now = await askedAbout()
    onSaved(saved)
    toast(before && now?.some(name => !before.includes(name)) ? 'saved. visitors who already said yes are asked again, because the list of companies changed.' : 'saved.')
    return saved
  }
  const filled = [p.company, ...p.runs.map(r => r.trackers)].flatMap(t => FIELDS.filter(({ maker }) => four(t)[maker]).map(({ maker }) => (maker === 'google_ads' ? 'google' as const : maker)))
  const shutOut = (['google', 'meta', 'tiktok'] as const).filter(c => !p.allowed.includes(c) && (!p.allowed.length || filled.includes(c)))
  return (
    <>
      {p.practice ? <Note>practice mode: nothing is sent to anybody. fill it in, and see below what would be sent.</Note> : null}
      {p.missing.length ? (
        <Note tone="warn">
          <div className="row wrapping between"><span>nothing starts yet. still missing: {p.missing.map(m => MISSING[m]).join(' · ')}.</span><LinkButton to="/admin/settings" size="small">open settings</LinkButton></div>
        </Note>
      ) : null}
      {shutOut.length ? <Note tone="warn">this site does not let {list(shutOut, 'or')} in yet. ask the person who runs the site to let {list(shutOut, 'and')} in.</Note> : null}
      {owner ? null : <Note>only an owner can change this.</Note>}

      <Company page={p} owner={owner} send={send} />

      <Section title="one exhibition can have its own" hint="choose none for shows made for children.">
        <Runs page={p} owner={owner} send={send} />
      </Section>

      <Section title="what they are told">
        <div className="admin-ops-card">
          <p>which of your exhibition pages a visitor opens, the press on “book”, and each sale once: its order number, its value without tax, and what was bought.</p>
          <Facts rows={[
            ['never', 'names, emails, phone numbers, ticket codes, or the address of an order.'],
            ['never on', 'the pages where guests type or pay, an order, a ticket, the kiosk, the box office, the door, and this back office.'],
          ]} />
          <p className="muted small">trackers never start in a browser where somebody is signed in here.</p>
          <p className="muted small">sales at fever are not in here. fever says organisers can have their own trackers on fever's pages: ask your contact at fever.</p>
        </div>
        <LastSale sale={p.last_sale} />
      </Section>

      <Answers page={p} />

      <Section title="for the person who runs your ads" hint="what they need to send you, and what to switch off in the ad accounts. we cannot see these switches from here." actions={<CopyButton text={FOR_THE_ADS_PERSON} label="copy this list" />}>
        <div className="admin-ops-card">{FOR_THE_ADS_PERSON.split('\n').filter(Boolean).map(line => <p key={line} className="admin-ops-words" style={{ maxWidth: '80ch' }}>{line}</p>)}</div>
      </Section>
    </>
  )
}

/** the companies visitors are asked about, as the store itself says it; null when it does not answer, which is no reason not to save */
async function askedAbout(): Promise<string[] | null> {
  try { const { stats, ads } = (await api.get<PublicConfig>('/api/config')).privacy; return [...(stats ? ['visit counter'] : []), ...ads] } catch { return null }
}
type Send = (path: string, body: object) => Promise<TrackersPage>

function Fields({ value, onChange, form, locked }: { value: Four; onChange: (v: Four) => void; form: Form; locked: boolean }) {
  return (
    <div className="admin-form">
      {FIELDS.map(({ maker, label, hint }) => (
        <Field key={maker} label={label} hint={hint} error={form.err(maker) ? <Keep>{form.say(maker)}</Keep> : undefined}>
          <TextInput value={value[maker]} bad={!!form.err(maker)} disabled={locked} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={e => onChange({ ...value, [maker]: e.target.value })}
            onPaste={e => {
              // a field of one line drops the line breaks, and the end of one line would grow together with the start of the next
              const text = e.clipboardData.getData('text')
              if (/[\r\n]/.test(text)) { e.preventDefault(); onChange({ ...value, [maker]: text.replace(/\s+/g, ' ').trim() }) }
            }} />
        </Field>
      ))}
    </div>
  )
}

function Company({ page, owner, send }: { page: TrackersPage; owner: boolean; send: Send }) {
  const [ids, setIds] = useState(four(page.company))
  const form = useForm(), changed = !same(ids, four(page.company))
  return (
    <Section title="for every exhibition" hint="you can paste the whole piece of code you were given. we take the id out of it.">
      <Fields value={ids} onChange={setIds} form={form} locked={!owner} />
      {owner ? (
        <div className="mk-foot">
          <Says form={form} idle={changed ? 'not saved yet' : undefined} />
          <MainButton busy={form.busy} disabled={!changed} onClick={() => void form.run(async () => setIds(four((await send('', ids)).company)))}>save</MainButton>
        </div>
      ) : null}
    </Section>
  )
}

/** no tracker ever starts on an example, so they stay folded: there are more of them than of anything else */
function Runs({ page, owner, send }: { page: TrackersPage; owner: boolean; send: Send }) {
  const [open, setOpen] = useState(false)
  const real = page.runs.filter(r => !r.is_example), examples = page.runs.filter(r => r.is_example)
  if (!page.runs.length) return <Empty>no exhibition is on or coming up.</Empty>
  return (
    <div className="admin-ops-card" style={{ padding: '0 clamp(14px, 3vw, 20px)', gap: 0 }}>
      {[...real, ...(open ? examples : [])].map((r, i) => <div key={r.id} style={i ? LINE : undefined}><OfRun run={r} company={page.company} owner={owner} send={send} /></div>)}
      {examples.length ? (
        <div className="row between" style={{ padding: '14px 0', ...(real.length || open ? LINE : {}) }}>
          <span className="muted small">{count(examples.length)} {examples.length === 1 ? 'example. no tracker ever starts on it, whatever is chosen here.' : 'examples. no tracker ever starts on them, whatever is chosen here.'}</span>
          <Button size="small" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'hide' : 'show'}</Button>
        </div>
      ) : null}
    </div>
  )
}
const LINE = { borderTop: '1px solid var(--im-line)' }

type Use = 'company' | 'own' | 'none'
const USES: { value: Use; label: string }[] = [{ value: 'company', label: 'same as the company' }, { value: 'own', label: 'its own' }, { value: 'none', label: 'none' }]
const useOf = (t: RunTrackers): Use => (!t ? 'company' : 'off' in t ? 'none' : 'own')

/** the first and the last choice are saved as they are pressed. "its own" opens the four fields, which start with the company's: they take the place of all of those */
function OfRun({ run, company, owner, send }: { run: TrackersPage['runs'][number]; company: TrackerSet; owner: boolean; send: Send }) {
  const saved = useOf(run.trackers), kept = four(run.trackers)
  const [use, setUse] = useState(saved), [ids, setIds] = useState(kept)
  const form = useForm(), path = `/${run.id}`
  const choose = (next: Use) => {
    form.clear()
    setUse(next)
    if (next === 'own') setIds(saved === 'own' ? kept : four(company))
    else if (next !== saved) void form.run(async () => { try { await send(path, { use: next }) } catch (e) { setUse(saved); throw e } })
  }
  return (
    <div className="stack" style={{ padding: '14px 0' }}>
      <div className="row wrapping between" style={{ gap: '10px 18px' }}>
        <span className="row wrapping" style={{ gap: '2px 10px' }}><span className="strong">{run.name}</span><span className="muted small">{run.city}</span>{run.is_example ? <Badge line>example</Badge> : null}</span>
        {owner ? (
          <div className="admin-ops-chips" role="group" aria-label={`trackers of ${run.name}, ${run.city}`}>
            {/* narrower on a phone, where the three stand in one row */}
            {USES.map(u => <button key={u.value} type="button" className="admin-ops-chip" style={{ padding: '0 clamp(10px, 2.4vw, 16px)' }} aria-pressed={u.value === use} disabled={form.busy} onClick={() => choose(u.value)}>{u.label}</button>)}
          </div>
        ) : <span className="muted small">{USES.find(u => u.value === saved)!.label}</span>}
      </div>
      {use === 'own' ? <Fields value={ids} onChange={setIds} form={form} locked={!owner} /> : null}
      {use === 'own' && owner ? (
        <div className="mk-foot">
          <Says form={form} idle={saved !== 'own' || !same(ids, kept) ? 'not saved yet' : undefined} />
          {/* not red: the red save of this page is the company's */}
          <Button busy={form.busy} disabled={saved === 'own' && same(ids, kept)} onClick={() => void form.run(async () => {
            const now = (await send(path, { use: 'own', ...ids })).runs.find(r => r.id === run.id)
            if (now) setIds(four(now.trackers))
          })}>save</Button>
        </div>
      ) : form.message ? <Says form={form} /> : null}
    </div>
  )
}

function LastSale({ sale }: { sale: SaleFacts | null }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="admin-ops-card">
      <div className="row between"><h3 style={{ fontSize: 16 }}>what would be sent for the last sale</h3><Button size="small" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'hide' : 'show'}</Button></div>
      {!open ? null : !sale ? <p className="muted small">nothing was sold online yet.</p> : (
        <Facts rows={[
          ['order number', <span className="mono">{sale.order}</span>],
          ['value', <span className="num">{sale.value}</span>],
          ['tax', <span className="num">{sale.tax}</span>],
          ['currency', <Keep>{sale.currency}</Keep>],
          ...(sale.promo ? [['promo code', <span className="mono">{sale.promo}</span>] as [string, ReactNode]] : []),
          ['what was bought', <div className="stack" style={{ gap: 4 }}>{sale.items.map((i, at) => <span key={at}><span className="num">{count(i.qty)} ×</span> {i.name}, <span className="num">{i.price}</span></span>)}</div>],
        ]} />
      )}
    </div>
  )
}

function Answers({ page: p }: { page: TrackersPage }) {
  const { all, link, stats, ads } = p.answers, share = (n: number) => `${Math.round((100 * n) / all)}\u00a0%`
  return (
    <Section title="how visitors answer">
      <div className="admin-ops-card">
        <p>{all ? <>in the last 30 days <span className="num">{count(all)}</span> {all === 1 ? 'answer was' : 'answers were'} given. {share(link)} let us remember the link, {share(stats)} allow visit counters, {share(ads)} allow ads.</> : 'nobody answered in the last 30 days.'}</p>
        <p className="muted small">google and meta will show fewer sales than this app: they only see guests who said yes.</p>
      </div>
    </Section>
  )
}
