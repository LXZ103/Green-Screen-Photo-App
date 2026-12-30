import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react'
import { SELLERS, type Seller, type SourceKind, type SourceRow, type SourcesGroup, type SourcesReport } from '../../../shared/api-marketing'
import type { OpsRun } from '../../../shared/api-ops'
import { api, qs } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Link, navigate, useQuery } from '../../lib/router'
import { Field, Note, Select, TextInput } from '../../ui/kit'
import { addDays, atHere, Cash, Chips, count, daysBetween, dayYear, Empty, Kpis, LinkButton, money, OpsPage, plural, TableCard, Waiting } from '../ops/ui'
import type { AdminPageProps } from '../types'
import { useFeverLatest } from './latest'

// Where sales came from: /admin/reports/sources?run=&from=&to=&seller=&which=&cur=. What is asked for lives in the address, as in the other reports.


const TITLE = 'where sales came from'
const RANGES = ['7', '14', '30', '90'] as const
const SELLER_WORDS: Record<Seller, string> = { all: 'everyone', ours: 'our own sales', fever: 'fever' }
const HOUR_MS = 3_600_000

export default function Sources(_: AdminPageProps) {
  const runs = useLoad(() => api.get<OpsRun[]>('/api/admin/ops/runs'), [])
  if (!runs.data) return <OpsPage title={TITLE}><Waiting of={runs}>{() => null}</Waiting></OpsPage>
  return <Asked runs={runs.data} />
}

function Asked({ runs }: { runs: OpsRun[] }) {
  const query = useQuery(), word = (name: string) => query.get(name) ?? ''
  const asked = { run: word('run'), from: word('from'), to: word('to'), seller: word('seller'), which: word('which'), cur: word('cur') }
  const run = runs.find(r => r.id === asked.run) ?? null
  // today is the venue's own day; for every run, the latest day it is anywhere
  const today = run ? run.today : runs.map(r => r.today).sort().at(-1) ?? new Date().toISOString().slice(0, 10)
  const to = asked.to || today, from = asked.from || addDays(to, -13), seller = SELLERS.find(s => s === asked.seller) ?? 'all'
  const search = { run: run?.id, from, to, seller, which: asked.which }
  const report = useLoad(() => api.get<SourcesReport>(`/api/admin/marketing/sources${qs(search)}`), [qs(search)])
  const go = (change: Partial<typeof asked>) => navigate(`/admin/reports/sources${qs({ ...asked, ...change })}`, { replace: true, keepScroll: true })
  const length = String(daysBetween(from, to) + 1), quick = to === today && (RANGES as readonly string[]).includes(length) ? length : ''

  // figures older than an hour are asked for again by themselves, and the report with them once they are there
  const fever = report.data?.fever, old = !!fever?.feed && (!fever.got || Date.now() - Date.parse(fever.got) > HOUR_MS)
  const latest = useFeverLatest(old && seller !== 'ours'), was = useRef(false)
  useEffect(() => { if (was.current && !latest.busy) report.reload(); was.current = latest.busy }, [latest.busy, report.reload])

  return (
    <OpsPage
      title={TITLE}
      sub={<>{run ? <>{run.name} · {run.city}</> : 'every run'} · {dayYear(from)} to {dayYear(to)} · {run ? `days as they are in ${run.city}` : 'each venue’s own days'}</>}
      // the file holds what the page shows, also when the first real sale comes in between
      actions={<LinkButton href={`/api/admin/marketing/sources.csv${qs({ ...search, which: report.data?.which ?? asked.which })}`} download variant="primary" icon="download">download csv</LinkButton>}
    >
      <div className="stack" style={{ gap: 14 }}>
        <div className="admin-ops-filters">
          <div className="wide">
            <Field label="exhibition">
              <Select value={run?.id ?? ''} onChange={e => go({ run: e.target.value, cur: '' })}>
                <option value="">every run</option>
                {[...runs].sort((a, b) => a.name.localeCompare(b.name)).map(r => <option key={r.id} value={r.id}>{r.name} · {r.city}{r.is_example ? ' · example' : ''}{r.state === 'ended' ? ' (ended)' : r.state === 'soon' ? ' (not open yet)' : ''}</option>)}
              </Select>
            </Field>
          </div>
          <Field label="first day"><TextInput type="date" value={from} max={to} onChange={e => e.target.value && go({ from: e.target.value, to })} /></Field>
          <Field label="last day"><TextInput type="date" value={to} min={from} onChange={e => e.target.value && go({ from, to: e.target.value })} /></Field>
        </div>
        <Chips label="how far back" value={quick} onChange={n => go({ from: addDays(today, 1 - Number(n)), to: today })} options={RANGES.map(n => ({ value: n, label: `last ${n} days` }))} />
        <div className="row wrapping" style={{ gap: '6px 12px' }}>
          <span className="muted small">sold by</span>
          <Chips label="sold by" value={seller} onChange={s => go({ seller: s === 'all' ? '' : s })} options={SELLERS.map(s => ({ value: s, label: SELLER_WORDS[s] }))} />
        </div>
        {report.data?.both || (asked.which && report.data?.practice) ? <Chips label="which sales" value={report.data?.which ?? ''} onChange={which => go({ which })} options={[{ value: 'real', label: 'real sales' }, { value: 'practice', label: 'practice and examples' }]} /> : null}
      </div>
      <Waiting of={report}>
        {r => (
          <div className="stack" style={{ gap: 20, opacity: report.loading ? .6 : 1 }}>
            {report.error ? <Note tone="bad">{report.error.message}</Note> : null}
            <Body report={r} cur={asked.cur} pick={cur => go({ cur })} words={latest.words} />
          </div>
        )}
      </Waiting>
    </OpsPage>
  )
}

// ---- the report ----

/** a phone has room for three columns: visits and tickets stand in the small line under the name there */
const NARROW = '(max-width: 640px)'
const isNarrow = (): boolean => typeof matchMedia === 'function' && matchMedia(NARROW).matches
const watchWidth = (tell: () => void) => { const media = matchMedia(NARROW); media.addEventListener('change', tell); return () => media.removeEventListener('change', tell) }

const HEADINGS: { words: string; kinds: SourceKind[] }[] = [
  { words: 'your links', kinds: ['link'] }, { words: 'other links and ads', kinds: ['words', 'ad'] }, { words: 'other websites', kinds: ['site', 'shop'] }, { words: 'what guests told us', kinds: ['heard'] },
]
const WHY: Record<NonNullable<SourceRow['why']>, string> = {
  partly: 'people also go straight to fever: we cannot count those visits', straight: 'people go straight to fever: we cannot count those visits', elsewhere: 'made for another exhibition: its visits are not in here', page: 'does not open a page of this seller',
}
const NOT_COUNTED = '—'

function Body({ report: r, cur, pick, words }: { report: SourcesReport; cur: string; pick: (cur: string) => void; words: string }) {
  const g = r.groups.find(x => x.currency === cur) ?? r.groups[0], fever = r.fever && r.sellers !== 'ours' ? <FeverSays fever={r.fever} words={words} /> : null
  return (
    <>
      {r.which === 'practice' && g?.rows.length ? <Note>these are practice sales and examples, not real ones.</Note> : null}
      {r.sellers === 'fever' && !r.fever ? <Note>there are no fever sales here yet. bring them in on the <Link className="link" to="/admin/fever">fever page</Link>.</Note> : null}
      {r.groups.length > 1 ? (
        <div className="stack" style={{ gap: 8 }}>
          <Chips label="currency" value={g.currency} onChange={pick} options={r.groups.map(x => ({ value: x.currency, label: <span className="keep">{x.currency}</span>, note: <span className="num">{money(x.total.stays, x.currency, x.country).replace(new RegExp(`^${x.currency}\\s*`, 'i'), '')}</span> }))} />
          <p className="admin-ops-help">each currency is added up on its own. amounts in different currencies are never added together.</p>
        </div>
      ) : null}
      {g?.rows.length ? <Sums g={g} report={r}>{fever}</Sums> : <>{fever}<Empty>no sales on these days.</Empty></>}
    </>
  )
}

/** how far fever's figures reach, and what is not in them */
function FeverSays({ fever: f, words }: { fever: NonNullable<SourcesReport['fever']>; words: string }) {
  const newest = f.newest_day ? dayYear(f.newest_day) : f.newest && atHere(f.newest)
  const says = f.got ? `fever’s figures are from ${atHere(f.got)}. ${newest ? `the newest sale in them was made on ${newest}.` : 'there is no sale in them yet.'}`
    : newest ? `the newest sale at fever was made on ${newest}.` : 'fever has not sent us anything yet.'
  return (
    <>
      <p className="muted" aria-live="polite">{says}{words ? ` ${words}` : ''}</p>
      {f.waiting ? (
        <Note tone="warn"><span className="row wrapping between"><span style={{ flex: '1 1 240px' }}>{f.waiting === 1 ? '1 fever order is in no report yet: say which exhibition it belongs to.' : `${count(f.waiting)} fever orders are in no report yet: say which exhibition they belong to.`}</span><LinkButton to="/admin/fever" size="small">sort them out</LinkButton></span></Note>
      ) : null}
    </>
  )
}

const Num = ({ children }: { children: ReactNode }) => <td className="right num">{children}</td>

/** children: what fever's part of these numbers is worth. It stands after the numbers, because they are what somebody came for */
function Sums({ g, report: r, children }: { g: SourcesGroup; report: SourcesReport; children?: ReactNode }) {
  const narrow = useSyncExternalStore(watchWidth, isNarrow, () => false), wide = narrow ? 3 : 5, t = g.total
  const m = (v: number) => money(v, g.currency, g.country)
  const visits = (n: number | null) => (n === null ? NOT_COUNTED : count(n))
  const numbers = (x: Pick<SourceRow, 'orders' | 'tickets' | 'stays'>, seen: number | null) => (
    <>{narrow ? null : <Num>{visits(seen)}</Num>}<Num>{count(x.orders)}</Num>{narrow ? null : <Num>{count(x.tickets)}</Num>}<Num><Cash value={x.stays} currency={g.currency} country={g.country} /></Num></>
  )
  const row = (x: SourceRow, strong: boolean) => {
    const small = [
      narrow ? [x.visits === null ? '' : plural(x.visits, 'visit'), plural(x.tickets, 'ticket')].filter(Boolean).join(' · ') : '',
      x.ours && x.fever ? `${count(x.ours)} ours · ${count(x.fever)} at fever` : '', x.why ? WHY[x.why] : '',
    ].filter(Boolean)
    const to = x.kind === 'link' ? `/admin/links/${x.key}${qs({ which: r.both ? r.which : '' })}` : null
    return (
      <tr key={`${x.kind}|${x.key}`} className={to ? 'click' : undefined} onClick={to ? () => navigate(to) : undefined}>
        <td className="wrap" style={narrow ? { minWidth: 0 } : undefined}>
          <div className="admin-ops-two">
            {to ? <Link to={to} className="strong keep" onClick={e => e.stopPropagation()}>{x.label}</Link> : <span className={strong ? 'strong' : undefined}>{x.label}</span>}
            {small.map(s => <small key={s}>{s}</small>)}
          </div>
        </td>
        {numbers(x, x.visits)}
      </tr>
    )
  }
  const reasons = why(g, r.since)
  return (
    <>
      {t.orders ? <p className="strong">we know where {count(g.known)} of {plural(t.orders, 'order')} came from.</p> : <p className="strong">no sales on these days.</p>}
      <Kpis items={[{ label: 'orders', value: count(t.orders) }, { label: 'tickets', value: count(t.tickets) }, { label: 'money from guests', value: m(t.taken) }, { label: 'paid back', value: m(t.back) }, { label: 'after refunds', value: m(t.stays) }]} />
      {t.ours && t.fever ? <p className="muted">{plural(t.ours, 'order')} with us · {count(t.fever)} at fever</p> : null}
      {children}
      <TableCard>
        <table className="table">
          <thead><tr><th>where from</th>{narrow ? null : <th className="right">visits</th>}<th className="right">orders</th>{narrow ? null : <th className="right">tickets</th>}<th className="right">after refunds</th></tr></thead>
          <tbody>
            {HEADINGS.map(h => {
              const rows = g.rows.filter(x => h.kinds.includes(x.kind))
              return rows.length ? [<tr key={h.words}><td colSpan={wide} style={{ paddingTop: 24, paddingBottom: 8 }}><span className="eyebrow">{h.words}</span></td></tr>, ...rows.map(x => row(x, false))] : null
            })}
            {g.rows.filter(x => x.kind === 'straight').map(x => row(x, true))}
            {g.rows.filter(x => x.kind === 'unknown').map(x => row(x, true))}
            {reasons.length ? <tr><td colSpan={wide} className="wrap" style={{ borderTop: 0, paddingTop: 0 }}><div className="stack admin-ops-help" style={{ gap: 4 }}>{reasons.map(s => <span key={s}>{s}</span>)}</div></td></tr> : null}
            {g.more ? <tr><td className="wrap" style={narrow ? { minWidth: 0 } : undefined}>and {plural(g.more.rows, 'smaller line')}</td>{numbers(g.more, null)}</tr> : null}
          </tbody>
          <tfoot><tr><td>everything</td>{numbers(t, g.rows.some(x => x.visits !== null) ? t.visits : null)}</tr></tfoot>
        </table>
      </TableCard>
      <Help g={g} report={r} narrow={narrow} />
    </>
  )
}

/** why orders stand under "we don't know": only the reasons there are */
function why({ unknown: u }: SourcesGroup, since: string | null): string[] {
  return [
    u.desk ? `${count(u.desk)} at our desk, our kiosk or in group bookings: nobody asked, or no answer.` : '',
    u.online ? `${count(u.online)} on our website: the visitor did not say yes to being remembered.` : '',
    u.before && since ? `${count(u.before)} ${u.before === 1 ? 'was' : 'were'} made before we began to ask, on ${dayYear(since)}.` : '',
    u.fever ? `${count(u.fever)} at fever: they came without a word.` : '',
  ].filter(Boolean)
}
/** "google", "google and meta", "google, meta and tiktok" */
const listed = (names: string[]): string => names.join(', ').replace(/, ([^,]+)$/, ' and $1')

/** what the numbers mean. What is said about fever stands here only when sales of fever's are among them, or were asked for */
function Help({ g, report: r, narrow }: { g: SourcesGroup; report: SourcesReport; narrow: boolean }) {
  const m = (v: number) => money(v, g.currency, g.country), ours = r.sellers !== 'fever', theirs = r.sellers !== 'ours' && g.total.fever > 0
  const told = g.fever_fee > 0, untold = g.fever_fee_unknown
  const fee = !theirs ? '' : untold && !told ? ` fever’s own booking fee may still be in it: for ${plural(untold, 'order')} nobody told us how much it was.`
    : ` fever’s own booking fee is not in it${told ? `: it was ${m(g.fever_fee)} on these days` : ''}.${untold ? ` for ${plural(untold, 'other order')} nobody told us how much it was, so it may still be in ${untold === 1 ? 'its' : 'their'} money.` : ''}`
  return (
    <div className="stack admin-ops-help" style={{ gap: 10 }}>
      <p>each order is counted once, under the best answer we have: your own link or its promo code first, then any other link or ad, then the website they came from{ours ? ', then what they told us' : ''}. “other links and ads” are links that were not made here: they stand under the words in their own address.</p>
      <p>a visit is counted each time one of your links is opened.{narrow ? '' : ` “${NOT_COUNTED}” means that visits are not counted.`}</p>
      <p>
        money is what guests paid for tickets and extras, less what was paid back, on the day it was paid back.{ours ? ' our own booking fee and tax are in it.' : ''}{fee}
        {theirs ? ' fever also keeps a share of each ticket. it does not tell us how much, so it is still in this money. fever has not told us whether tax is in its prices.' : ''}
        {theirs && g.without_amount ? ` ${g.without_amount === 1 ? '1 fever order came without an amount, or was paid in another currency than the exhibition’s, so it adds' : `${count(g.without_amount)} fever orders came without an amount, or were paid in another currency than the exhibition’s, so they add`} tickets here but no money.` : ''}
      </p>
      <p>
        tickets that were paid back later are still counted on the day they were sold.{ours ? ' gift vouchers are left out when they are bought, and count when they are spent. our own free tickets are counted here, without money.' : ''}{theirs ? ours ? ' fever’s invitations are not.' : ' fever’s invitations are not counted here.' : ''}
      </p>
      {r.which === 'real' && ours && r.trackers.length ? <p>{listed(r.trackers)} {r.trackers.length > 1 ? 'count' : 'counts'} fewer sales than this page. {r.trackers.length > 1 ? 'they only see' : 'it only sees'} guests who said yes.</p> : null}
    </div>
  )
}
