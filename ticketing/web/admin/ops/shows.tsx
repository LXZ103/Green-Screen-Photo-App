import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import {
  byMoney, change, cityWords, currenciesIn, each, full, isListed, rowsOf, showWords, SORTS, sortRows, stays, sumOf, tickets,
  type NextDays, type ShowNumbers, type ShowRow, type ShowsReport, type Sort,
} from '../../../shared/all-shows'
import { SELLERS, type Seller } from '../../../shared/api-marketing'
import { api, qs } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Link, navigate, useQuery } from '../../lib/router'
import { Button, Field, Note, Segmented, Select, TextInput } from '../../ui/kit'
import { useFeverLatest } from '../marketing/latest'
import type { AdminPageProps } from '../types'
import { addDays, atHere, Chips, count, daysBetween, dayYear, Empty, LinkButton, money, OpsPage, plural, Share, TableCard, Waiting } from './ui'

// All shows side by side: /admin/shows?from=&to=&seller=&which=&list=&sort=&up=&chart=&cur=. What is asked for lives in the address, as in the reports.
// A show is an exhibition, a city is one of its runs. How they are added up and put in order stands in shared/all-shows.ts, because the file does the same.

const TITLE = 'all shows'
const RANGES = ['7', '14', '30', '90'] as const
const SELLER_WORDS: Record<Seller, string> = { all: 'everyone', ours: 'our own sales', fever: 'fever' }
const HOUR_MS = 3_600_000
/** names go from a to z, and the best status stands first; numbers begin with the biggest */
const HEADS: { by: Sort; words: string; up?: boolean; right?: boolean }[] = [
  { by: 'show', words: 'show', up: true }, { by: 'status', words: 'status', up: true }, { by: 'tickets', words: 'tickets', right: true }, { by: 'change', words: 'change', right: true },
  { by: 'money', words: 'after refunds', right: true }, { by: 'each', words: 'per ticket', right: true }, { by: 'next', words: 'booked, next 14 days', right: true },
]
type Measure = 'tickets' | 'money' | 'full'
const MEASURES: { value: Measure; label: string }[] = [{ value: 'tickets', label: 'tickets' }, { value: 'money', label: 'money' }, { value: 'full', label: 'how full' }]
const NAMES = ['from', 'to', 'seller', 'which', 'list', 'sort', 'up', 'chart', 'cur'] as const
type Asked = Record<(typeof NAMES)[number], string>
type Go = (change: Partial<Asked>) => void

/** the table needs this much beside the menu. Below it every show is a card */
const NARROW = '(max-width: 1150px)'
const isNarrow = (): boolean => typeof matchMedia === 'function' && matchMedia(NARROW).matches
const watchWidth = (tell: () => void) => { const media = matchMedia(NARROW); media.addEventListener('change', tell); return () => media.removeEventListener('change', tell) }

export default function Shows(_: AdminPageProps) {
  const query = useQuery(), asked = Object.fromEntries(NAMES.map(n => [n, query.get(n) ?? ''])) as Asked
  const search = { from: asked.from, to: asked.to, seller: asked.seller, which: asked.which }
  const report = useLoad(() => api.get<ShowsReport>(`/api/admin/ops/shows${qs(search)}`), [qs(search)]), r = report.data
  const go: Go = change => navigate(`/admin/shows${qs({ ...asked, ...change })}`, { replace: true, keepScroll: true })
  // without days in the address the server says which they are: the last 30, at every venue
  const from = asked.from || r?.range.from || '', to = asked.to || r?.range.to || '', seller = SELLERS.find(s => s === asked.seller) ?? 'all'
  const back = (n: string) => ({ from: addDays(r!.today.first, 1 - Number(n)), to: r!.today.last })
  const quick = r ? RANGES.find(n => back(n).from === from && back(n).to === to) ?? '' : ''

  // figures older than an hour are asked for again by themselves, and the page with them once they are there
  const old = !!r?.fever?.feed && (!r.fever.got || Date.now() - Date.parse(r.fever.got) > HOUR_MS)
  const latest = useFeverLatest(old && seller !== 'ours'), was = useRef(false)
  useEffect(() => { if (was.current && !latest.busy) report.reload(); was.current = latest.busy }, [latest.busy, report.reload])

  // without a connection the last numbers stay, paler, and the days above them are still theirs
  const shown = r?.range ?? { from, to }, lost = !!report.error && (report.error.status === 0 || report.error.status >= 500)
  return (
    <OpsPage
      title={TITLE}
      sub={shown.from && shown.to ? <>{dayYear(shown.from)} to {dayYear(shown.to)} · each venue’s own days</> : 'each venue’s own days'}
      actions={<LinkButton href={`/api/admin/ops/shows.csv${qs({ ...search, which: r?.which ?? asked.which, list: asked.list })}`} download variant="primary" icon="download">download csv</LinkButton>}
    >
      <div className="stack" style={{ gap: 14 }}>
        <div className="admin-ops-filters">
          <Field label="first day"><TextInput type="date" value={from} max={to || undefined} onChange={e => e.target.value && go({ from: e.target.value, to })} /></Field>
          <Field label="last day"><TextInput type="date" value={to} min={from || undefined} onChange={e => e.target.value && go({ from, to: e.target.value })} /></Field>
        </div>
        <Chips label="how far back" value={quick} onChange={n => r && go(back(n))} options={RANGES.map(n => ({ value: n, label: `last ${n} days`, disabled: !r }))} />
        <div className="row wrapping" style={{ gap: '10px 28px' }}>
          <div className="row wrapping" style={{ gap: '6px 12px' }}>
            <span className="muted small">sold by</span>
            <Chips label="sold by" value={seller} onChange={s => go({ seller: s === 'all' ? '' : s })} options={SELLERS.map(s => ({ value: s, label: SELLER_WORDS[s] }))} />
          </div>
          <div className="row wrapping" style={{ gap: '6px 12px' }}>
            <span className="muted small">show</span>
            <Chips label="show" value={asked.list === 'all' ? 'all' : ''} onChange={list => go({ list })} options={[{ value: '', label: 'on sale and coming' }, { value: 'all', label: 'everything' }]} />
          </div>
        </div>
        {r?.both || (asked.which && r?.practice) ? <Chips label="which sales" value={r?.which ?? ''} onChange={which => go({ which })} options={[{ value: 'real', label: 'real sales' }, { value: 'practice', label: 'practice and examples' }]} /> : null}
      </div>
      <Waiting of={report}>
        {data => (
          <>
            {report.error ? <Note tone="bad"><span className="row wrapping between"><span style={{ flex: '1 1 240px' }}>{report.error.message}</span>{lost ? <Button size="small" onClick={report.reload}>try again</Button> : null}</span></Note> : null}
            <div className="stack" style={{ gap: 20, opacity: report.loading || report.error ? .6 : 1 }}>
              <Body report={data} asked={asked} go={go} words={latest.words} />
            </div>
          </>
        )}
      </Waiting>
    </OpsPage>
  )
}

function Body({ report: r, asked, go, words }: { report: ShowsReport; asked: Asked; go: Go; words: string }) {
  const everything = asked.list === 'all', rows = rowsOf(r.shows, everything), order = currenciesIn(rows)
  const left = everything ? [] : r.shows.flatMap(s => s.cities).filter(c => !isListed(c)), leftSold = left.reduce((n, c) => n + tickets(c), 0)
  if (!r.shows.length) return <Empty>there are no shows yet. add an exhibition and a venue first, then a <Link className="link" to="/admin/runs">run</Link> brings them together.</Empty>
  return (
    <>
      {r.which === 'practice' && rows.some(x => tickets(x.numbers) || x.numbers.before) ? <Note>these are practice sales and examples, not real ones.</Note> : null}
      {rows.length ? null : <Empty>nothing is on sale or coming.</Empty>}
      {rows.length ? <Chart rows={rows} order={order} report={r} asked={asked} go={go} /> : null}
      <FeverSays report={r} words={words} />
      {rows.length ? <List rows={rows} order={order} report={r} asked={asked} go={go} /> : null}
      {left.length ? (
        <p className="muted">
          {plural(left.length, 'more city is', 'more cities are')} not on sale, not announced or over{leftSold ? <>, with {plural(leftSold, 'ticket')} sold on these days</> : ''}. <button type="button" className="link admin-shows-all" onClick={() => go({ list: 'all' })}>show everything</button>
        </p>
      ) : null}
      {rows.length ? <Help report={r} rows={rows} /> : null}
    </>
  )
}

/** how far fever's figures reach, and what is not in them */
function FeverSays({ report: { fever: f, sellers }, words }: { report: ShowsReport; words: string }) {
  if (sellers === 'ours') return null
  if (!f) return sellers === 'fever' ? <Note>there are no fever sales here yet. bring them in on the <Link className="link" to="/admin/fever">fever page</Link>.</Note> : null
  return (
    <>
      <p className="muted" aria-live="polite">{f.got ? `fever’s figures are from ${atHere(f.got)}.` : 'fever has not sent us anything yet.'}{words ? ` ${words}` : ''}</p>
      {f.waiting ? (
        <Note tone="warn"><span className="row wrapping between"><span style={{ flex: '1 1 240px' }}>{f.waiting === 1 ? '1 fever order is in no show yet: say which exhibition it belongs to.' : `${count(f.waiting)} fever orders are in no show yet: say which exhibitions they belong to.`}</span><LinkButton to="/admin/fever" size="small">sort them out</LinkButton></span></Note>
      ) : null}
    </>
  )
}

// ---- words for numbers ----

/** no empty decimals, and never rounded up to "full" or down to "nobody" */
const percent = (part: number): string => (part > 0 && part < .01 ? 'under 1%' : part < 1 && part > .99 ? '99%' : `${Math.round(part * 100)}%`)
const signed = (n: number): string => (n > 0 ? `+${count(n)}` : n < 0 ? `−${count(-n)}` : '0')
/** a per cent of a handful says nothing: from one ticket to three is not "200% more". Nor does one in the thousands */
const than = (n: ShowNumbers): string => {
  const more = change(n) ?? 0, part = n.before ? Math.abs(more) / n.before : 0
  return !n.before ? 'none before' : n.before < 20 || (more > 0 && part > 9) ? `was ${count(n.before)}` : `${part < .01 ? '' : more < 0 ? '−' : '+'}${percent(part)}`
}
const people = (d: Pick<NextDays, 'ours' | 'fever'>): number => d.ours + d.fever
/** "google", "google and meta", "google, meta and tiktok" */
const listed = (names: string[]): string => names.join(', ').replace(/, ([^,]+)$/, ' and $1')
// (an amount never gets its venue's country here: "$1,200" could be either of two currencies then)

// ---- the chart ----

/** ours and fever: how long each part is. split says them in words, more is what else there is to know */
interface Bar { row: ShowRow; ours: number; fever: number; size: number; text: string; split: [string, string]; more: string }
/** this many before "show all": enough to compare, and the table is still in reach */
const MOST_BARS = 12

function Chart({ rows, order, report: r, asked, go }: { rows: ShowRow[]; order: string[]; report: ShowsReport; asked: Asked; go: Go }) {
  // the readout of one bar: the one that the pointer or the keyboard came to last
  const [all, setAll] = useState(false), [open, setOpen] = useState('')
  const measure = MEASURES.find(m => m.value === asked.chart)?.value ?? 'tickets'
  const cash = order.filter(c => rows.some(x => x.numbers.money.some(m => m.currency === c && (m.taken || m.back)))), cur = cash.includes(asked.cur) ? asked.cur : cash[0]
  const bars: Bar[] = rows.flatMap((row): Bar[] => {
    const n = row.numbers
    if (measure === 'tickets') return !tickets(n) ? [] : [{ row, ours: n.ours, fever: n.fever, size: tickets(n), text: count(tickets(n)), split: [count(n.ours), count(n.fever)], more: n.before === null ? '' : `${n.before ? count(n.before) : 'none'} on as many days before` }]
    if (measure === 'full') { const part = full(n.next), d = n.next; return part === null || !d ? [] : [{ row, ours: d.ours / d.places!, fever: d.fever / d.places!, size: part, text: percent(part), split: [count(d.ours), count(d.fever)], more: `${count(people(d))} of ${count(d.places!)} places` }] }
    const m = n.money.find(x => x.currency === cur)
    return m && (m.taken || m.back) ? [{ row, ours: m.ours, fever: m.fever, size: stays(m), text: money(stays(m), m.currency), split: [money(m.ours, m.currency), money(m.fever, m.currency)], more: m.back ? `${money(m.back, m.currency)} was paid back` : '' }] : []
  }).sort((a, b) => b.size - a.size || a.row.name.localeCompare(b.row.name))
  const most = measure === 'full' ? 1 : Math.max(1, ...bars.map(b => b.size)), shown = all ? bars : bars.slice(0, MOST_BARS)
  const what = measure === 'tickets' ? 'tickets sold' : measure === 'money' ? 'money after refunds' : 'booked for the next 14 days'
  // a colour says who sold, whatever is shown. With our own sales alone there is nothing to tell apart
  const sellers = ([['ours', 'our own sales'], ['fever', 'fever']] as const).filter(([k]) => bars.some(b => b[k])), legend = sellers.some(([k]) => k === 'fever')
  // who has no bar. In a currency of its own a show has one there, so for money nobody is named
  const without = measure === 'money' ? [] : rows.filter(x => !bars.some(b => b.row === x)).map(x => x.name), who = without.length > 5 ? plural(without.length, 'show') : listed(without)
  return (
    <section className="admin-ops-chart admin-shows-chart" aria-label={what}>
      <div className="admin-ops-chart-head">
        <h2>{what}</h2>
        <Segmented label="what the bars show" value={measure} onChange={m => go({ chart: m === 'tickets' ? '' : m })} options={MEASURES} />
      </div>
      {measure === 'money' && cash.length > 1 ? <Chips label="currency" value={cur} onChange={c => go({ cur: c })} options={cash.map(c => ({ value: c, label: <span className="keep">{c}</span> }))} /> : null}
      {legend ? <div className="admin-shows-legend">{sellers.map(([k, name]) => <span key={k}><i className={k} />{name}</span>)}</div> : null}
      {bars.length ? (
        <ul className="admin-shows-bars" style={{ '--len': Math.max(...bars.map(b => b.text.length)) } as CSSProperties}>
          {shown.map(b => {
            // the bar is as long as its number. When one seller paid back more than it took, the other one's part is all there is to see
            const parts = [Math.max(0, b.ours), Math.max(0, b.fever)], sum = parts[0] + parts[1], length = sum ? Math.max(0, b.size) / most / sum : 0
            const both = !!b.ours && !!b.fever, id = b.row.id
            return (
              <li key={id}>
                <div
                  className="admin-shows-bar" role="img" tabIndex={0} aria-label={[`${b.row.name}: ${b.text}`, both ? `${b.split[0]} our own sales, ${b.split[1]} fever` : '', b.more].filter(Boolean).join('. ')}
                  onFocus={() => setOpen(id)} onBlur={() => setOpen('')} onMouseEnter={() => setOpen(id)} onMouseLeave={() => setOpen('')} onKeyDown={e => { if (e.key === 'Escape') setOpen('') }}
                >
                  <span className="name">{b.row.name}</span>
                  <span className={`line${measure === 'full' ? ' track' : ''}`}>
                    {parts.map((v, i) => (v && length ? <i key={i} className={i ? 'fever' : 'ours'} style={{ '--part': v * length } as CSSProperties} /> : null))}
                    {open === id ? (
                      <span className="tip">
                        <b className="num">{b.text}</b><span>{b.row.name}</span>
                        {both ? <><span><i className="ours" /><b className="num">{b.split[0]}</b> our own sales</span><span><i className="fever" /><b className="num">{b.split[1]}</b> fever</span></> : null}
                        {b.more ? <span>{b.more}</span> : null}
                      </span>
                    ) : null}
                  </span>
                  <span className="value num">{b.text}</span>
                </div>
              </li>
            )
          })}
        </ul>
      ) : <p className="muted">{measure === 'full' ? 'there are no places to fill on these days.' : 'no sales on these days.'}</p>}
      {bars.length > MOST_BARS ? <div><Button size="small" onClick={() => setAll(a => !a)}>{all ? `only the first ${MOST_BARS}` : `show all ${bars.length}`}</Button></div> : null}
      {bars.length && without.length ? <p className="admin-ops-help">{measure === 'tickets' ? `${who} sold nothing on these days.` : `no places to fill on these days: ${who}.`}</p> : null}
    </section>
  )
}

// ---- the table, or cards where there is no room for one ----

/** one line for each currency, in the same order in every column */
const PerCurrency = ({ n, of }: { n: ShowNumbers; of: (m: ShowNumbers['money'][number]) => ReactNode }) => (n.money.length ? <div className="admin-ops-two">{n.money.map(m => <span key={m.currency}>{of(m)}</span>)}</div> : <span className="admin-ops-zero">–</span>)
const Money = ({ n }: { n: ShowNumbers }) => <PerCurrency n={n} of={m => (m.taken || m.back ? money(stays(m), m.currency) : <span className="admin-ops-zero">–</span>)} />
const Each = ({ n }: { n: ShowNumbers }) => <PerCurrency n={n} of={m => { const v = each(m); return v === null || !(m.taken || m.back) ? <span className="admin-ops-zero">–</span> : money(v, m.currency) }} />
const Sold = ({ n, sellers }: { n: ShowNumbers; sellers: Seller }) => (tickets(n) ? <>{count(tickets(n))}{n.fever && sellers === 'all' ? <small>{n.ours ? `${count(n.fever)} at fever` : 'all at fever'}</small> : null}</> : <span className="admin-ops-zero">–</span>)
/** nothing before and nothing now is no change either */
const compared = (n: ShowNumbers): boolean => change(n) !== null && (!!n.before || tickets(n) > 0)
const Change = ({ n }: { n: ShowNumbers }) => (!compared(n) ? <span className="admin-ops-zero">–</span> : <>{signed(change(n)!)}<small>{change(n) ? than(n) : 'the same'}</small></>)
/** who has booked, of how many places. Open tickets belong to no day, so they stand by themselves */
function Next({ d }: { d: NextDays | null }) {
  if (!d) return <span className="admin-ops-zero">–</span>
  const part = full(d), booked = people(d)
  return (
    <>
      {d.places ? <><span>{percent(part!)}</span><Share part={part!} label={`${percent(part!)} booked`} /><small>{count(booked)} of {count(d.places)}</small></> : booked || !d.open ? <span>{count(booked)} booked</span> : null}
      {!d.open ? null : d.places || booked ? (people(d.open) ? <small>{plural(people(d.open), 'open ticket')}</small> : null)
        : <><span>{count(people(d.open))}{d.open.places ? ` of ${count(d.open.places)}` : ''}</span><small>open tickets</small></>}
    </>
  )
}
const Name = ({ row, city }: { row: ShowRow; city?: boolean }) => {
  const one = row.cities.length === 1 ? row.cities[0] : null, small = [one && (city ? one.venue : one.city), row.cities.every(c => c.is_example) && !city ? 'example' : ''].filter(Boolean).join(' · ')
  return (
    <div className="admin-ops-two admin-shows-name">
      <Link to={one ? `/admin/runs/${one.run_id}` : `/admin/exhibitions/${row.id}`} className={city ? undefined : 'strong'}>{row.name}</Link>
      {small ? <small>{small}</small> : null}
    </div>
  )
}

function List({ rows, order, report: r, asked, go }: { rows: ShowRow[]; order: string[]; report: ShowsReport; asked: Asked; go: Go }) {
  const narrow = useSyncExternalStore(watchWidth, isNarrow, isNarrow)
  const head = HEADS.find(h => h.by === SORTS.find(s => s === asked.sort)) ?? HEADS[2], turned = asked.up === '1', up = !!head.up !== turned
  const sorted = sortRows(rows, head.by, up, order), sum = sumOf(rows.map(x => x.numbers)), today = r.today.last
  const all = { ...sum, money: order.flatMap(c => sum.money.filter(m => m.currency === c)) }
  // a day and its month stay on one line
  const words = (x: ShowRow) => (x.parts.length ? showWords(x.cities, today) : cityWords(x.cities[0], today)).replace(/(\d) (?=\p{L}+$)/u, '$1\u00a0')
  const sort = (by: Sort, turn: boolean) => go({ sort: by === 'tickets' ? '' : by, up: turn ? '1' : '' })
  // sorted by an amount, the rows of one currency stand together under its name
  const groups = byMoney(head.by) && order.length > 1 ? order.map(currency => ({ currency, rows: sorted.filter(x => x.currency === currency) })).filter(g => g.rows.length) : [{ currency: '', rows: sorted }]
  const cells = (n: ShowNumbers) => (
    <>
      <td className="right num"><div className="admin-ops-two"><Sold n={n} sellers={r.sellers} /></div></td>
      <td className="right num"><div className="admin-ops-two"><Change n={n} /></div></td>
      <td className="right num"><Money n={n} /></td>
      <td className="right num"><Each n={n} /></td>
      <td className="right num"><div className="admin-ops-two"><Next d={n.next} /></div></td>
    </>
  )
  // in a card every number has its name beside it, so what there is nothing to say about is left out
  const facts = (n: ShowNumbers) => (
    <dl className="admin-ops-facts">
      <dt>tickets</dt><dd className="num"><Sold n={n} sellers={r.sellers} /></dd>
      {compared(n) ? <><dt>change</dt><dd className="num"><Change n={n} /></dd></> : null}
      {n.money.some(m => m.taken || m.back) ? <><dt>after refunds</dt><dd className="num"><Money n={n} /></dd><dt>per ticket</dt><dd className="num"><Each n={n} /></dd></> : null}
      {n.next ? <><dt>booked, next 14 days</dt><dd className="num"><div className="admin-ops-two"><Next d={n.next} /></div></dd></> : null}
    </dl>
  )
  if (narrow) return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="admin-shows-order">
        <Field label="sort by"><Select value={head.by} onChange={e => sort(e.target.value as Sort, false)}>{HEADS.map(h => <option key={h.by} value={h.by}>{h.words}</option>)}</Select></Field>
        <Button aria-pressed={turned} onClick={() => sort(head.by, !turned)}>{head.by === 'show' ? (up ? 'a to z' : 'z to a') : head.by === 'status' ? (up ? 'on now first' : 'on now last') : up ? 'lowest first' : 'highest first'}</Button>
      </div>
      {groups.map(g => (
        <div key={g.currency} className="admin-shows-cards">
          {g.currency ? <h2 className="eyebrow keep">{g.currency}</h2> : null}
          {g.rows.map(x => (
            <article key={x.id} className={`admin-ops-card${x.parts.length ? ' admin-shows-several' : ''}`}>
              <div><Name row={x} /><p className="muted small">{words(x)}</p></div>
              {facts(x.numbers)}
              {x.parts.length ? <div className="admin-shows-cities">{x.parts.map(p => <div key={p.id}><div><Name row={p} city /><p className="muted small">{words(p)}</p></div>{facts(p.numbers)}</div>)}</div> : null}
            </article>
          ))}
        </div>
      ))}
      {rows.length > 1 ? <div className="admin-shows-cards"><article className="admin-ops-card admin-shows-several"><h2>all together</h2>{facts(all)}</article></div> : null}
    </div>
  )
  return (
    <TableCard>
      <table className="table admin-shows-table">
        <thead>
          <tr>
            {HEADS.map(h => {
              const on = h === head
              return <th key={h.by} className={h.right ? 'right' : undefined} aria-sort={on ? (up ? 'ascending' : 'descending') : undefined}><button type="button" onClick={() => sort(h.by, on ? !turned : false)}>{h.words}<i aria-hidden="true">{on ? (up ? '↑' : '↓') : ''}</i></button></th>
            })}
          </tr>
        </thead>
        {groups.map(g => [
          g.currency ? <tbody key={g.currency}><tr className="cur"><td colSpan={HEADS.length}><span className="eyebrow keep">{g.currency}</span></td></tr></tbody> : null,
          ...g.rows.map(x => (
            <tbody key={x.id}>
              <tr><td className="wrap"><Name row={x} /></td><td className="wrap state">{words(x)}</td>{cells(x.numbers)}</tr>
              {x.parts.map(p => <tr key={p.id} className="city"><td className="wrap"><Name row={p} city /></td><td className="wrap state">{words(p)}</td>{cells(p.numbers)}</tr>)}
            </tbody>
          )),
        ])}
        {rows.length > 1 ? <tfoot><tr><td colSpan={2}>all together</td>{cells(all)}</tr></tfoot> : null}
      </table>
    </TableCard>
  )
}

/** what the numbers mean. What is said about fever stands here only when sales of fever's are among them, or were asked for */
function Help({ report: r, rows }: { report: ShowsReport; rows: ShowRow[] }) {
  const { from, to } = r.range, days = daysBetween(from, to) + 1, theirs = r.sellers !== 'ours' && rows.some(x => x.numbers.fever), several = currenciesIn(rows).length > 1
  const before = to <= r.today.first ? `the ${plural(days, 'day')} right before, ${dayYear(addDays(from, -days))} to ${dayYear(addDays(from, -1))}` : 'as many days right before. a day that has not begun yet is not compared'
  return (
    <div className="stack admin-ops-help" style={{ gap: 10 }}>
      <p>a ticket counts on the day it was sold, also when it was free or was paid back later.{theirs ? ' fever’s invitations are not counted.' : ''} change: against {before}.</p>
      <p>
        after refunds: what guests paid, less what was paid back, on the day it was paid back. a gift voucher counts when it is spent. per ticket: that money, shared out over the tickets sold.
        {theirs ? ' fever keeps a share of each ticket. it does not tell us how much, so it is still in this money.' : ''}
        {r.without_amount && theirs ? ` ${r.without_amount === 1 ? '1 fever order came' : `${count(r.without_amount)} fever orders came`} without an amount, or in another currency than the exhibition’s: tickets here, but no money.` : ''}
        {several ? ' amounts in different currencies are never added together or compared.' : ''}
      </p>
      <p>booked, next 14 days: people with a ticket for today or one of the 13 days after it{r.sellers === 'fever' ? '' : ', from partner sellers too'}, and the places there are then{r.sellers === 'ours' ? ', without the ones fever sells' : r.sellers === 'fever' ? ' for fever to sell' : ''}. closed days and times have none. an open ticket is good for any day, so it is not among them.</p>
    </div>
  )
}
