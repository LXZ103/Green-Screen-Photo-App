import type { CSSProperties, ReactNode } from 'react'
import {
  CHANNEL_LABELS, PROVIDER_LABELS, REPORTS,
  type AttendanceReport, type ChannelsReport, type CurrencyGroup, type ItemsReport, type OpsPartner, type OpsRun, type PartnersReport, type PaymentsReport,
  type PromosReport, type ReportName, type SalesReport, type VouchersReport,
} from '../../../shared/api-ops'
import { api, qs } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Link, navigate, useQuery } from '../../lib/router'
import { Field, Note, Select, TextInput } from '../../ui/kit'
import type { AdminPageProps } from '../types'
import { Amount, Cash, Chips, count, day, dayLong, dayYear, Empty, Kpis, LinkButton, money, Num, OpsPage, plural, RANGES, reportDays, Section, Share, TableCard, Tabs, time, Waiting } from './ui'

// One page of reports: /admin/reports/<name>?run=&from=&to=. What is asked for lives in the address, so a report can be bookmarked or sent to someone.
// Days are the venue's own days. Money in different currencies is never added together: with every run chosen, one currency is shown at a time.

const NAMES: Record<ReportName, string> = {
  sales: 'sales by day', tickets: 'ticket types', addons: 'add-ons', channels: 'channels', payments: 'ways of paying',
  attendance: 'attendance', promos: 'promo codes', vouchers: 'gift vouchers', partners: 'partner sellers',
}
type Asked = { run: string; from: string; to: string; cur: string; day: string; partner: string }
type Go = (change: Partial<Asked>) => void

export default function Reports({ rest }: AdminPageProps) {
  const name = (rest.split('/').filter(Boolean)[0] ?? 'sales') as ReportName
  const query = useQuery()
  const runs = useLoad(() => api.get<OpsRun[]>('/api/admin/ops/runs'), [])
  if (!REPORTS.includes(name)) return <OpsPage title="reports"><Empty>there is no report at this address. <Link className="link" to="/admin/reports">see the reports</Link></Empty></OpsPage>
  if (!runs.data) return <OpsPage title="reports"><Waiting of={runs}>{() => null}</Waiting></OpsPage>

  const asked: Asked = { run: query.get('run') ?? '', from: query.get('from') ?? '', to: query.get('to') ?? '', cur: query.get('cur') ?? '', day: query.get('day') ?? '', partner: query.get('partner') ?? '' }
  const run = runs.data.find(r => r.id === asked.run) ?? null
  const { from, to, lastDays, quick } = reportDays(runs.data, run, asked)
  const search = qs({ run: run?.id, from, to, day: name === 'attendance' ? asked.day : '', partner: name === 'partners' ? asked.partner : '' })
  const go: Go = change => navigate(`/admin/reports/${name}${qs({ ...asked, ...change })}`, { replace: true, keepScroll: true })

  return (
    <OpsPage
      title="reports"
      sub={<>{run ? <>{run.name} · {run.city}</> : 'every run'} · {dayYear(from)} to {dayYear(to)} · {run ? `days as they are in ${run.city}` : 'each venue’s own days'}</>}
      actions={<LinkButton href={`/api/admin/ops/reports/${name}.csv${search}`} download variant="primary" icon="download">download csv</LinkButton>}
    >
      <div className="stack" style={{ gap: 14 }}>
        <div className="admin-ops-filters">
          <div className="wide">
            <Field label="exhibition">
              <Select value={run?.id ?? ''} onChange={e => go({ run: e.target.value, cur: '', day: '' })}>
                <option value="">every run</option>
                {[...runs.data].sort((a, b) => a.name.localeCompare(b.name)).map(r => <option key={r.id} value={r.id}>{r.name} · {r.city}{r.is_example ? ' · example' : ''}{r.state === 'ended' ? ' (ended)' : r.state === 'soon' ? ' (not open yet)' : ''}</option>)}
              </Select>
            </Field>
          </div>
          <Field label="first day"><TextInput type="date" value={from} max={to} onChange={e => e.target.value && go({ from: e.target.value, to, day: '' })} /></Field>
          <Field label="last day"><TextInput type="date" value={to} min={from} onChange={e => e.target.value && go({ from, to: e.target.value, day: '' })} /></Field>
        </div>
        <Chips label="how far back" value={quick} onChange={n => go({ ...lastDays(n), day: '' })} options={RANGES.map(n => ({ value: n, label: `last ${n} days` }))} />
      </div>

      <Tabs label="reports" items={REPORTS.map(n => ({ to: `/admin/reports/${n}${qs({ run: asked.run, from: asked.from, to: asked.to, cur: asked.cur })}`, label: NAMES[n], on: n === name }))} />

      <Body key={name} name={name} search={search} cur={asked.cur} partner={asked.partner} everyRun={!run} go={go} />
    </OpsPage>
  )
}

/** one report: asked for again whenever the run or the days change */
function Body({ name, search, cur, partner, everyRun, go }: { name: ReportName; search: string; cur: string; partner: string; everyRun: boolean; go: Go }) {
  const report = useLoad(() => api.get<unknown>(`/api/admin/ops/reports/${name}${search}`), [search])
  const pick = (c: string) => go({ cur: c })
  return (
    <Waiting of={report}>
      {data => (
        <div className="stack" style={{ gap: 20, opacity: report.loading || report.error ? .6 : 1 }}>
          {report.error ? <Note tone="bad">{report.error.message}</Note> : null}
          {name === 'sales' ? <Sales report={data as SalesReport} cur={cur} pick={pick} />
            : name === 'tickets' || name === 'addons' ? <Items report={data as ItemsReport} cur={cur} pick={pick} everyRun={everyRun} />
            : name === 'channels' ? <Channels report={data as ChannelsReport} cur={cur} pick={pick} />
            : name === 'payments' ? <Payments report={data as PaymentsReport} cur={cur} pick={pick} />
            : name === 'attendance' ? <Attendance report={data as AttendanceReport} search={search} everyRun={everyRun} go={go} />
            : name === 'promos' ? <Promos report={data as PromosReport} cur={cur} pick={pick} />
            : name === 'vouchers' ? <Vouchers report={data as VouchersReport} everyRun={everyRun} />
            : <Partners report={data as PartnersReport} search={search} partner={partner} go={go} />}
        </div>
      )}
    </Waiting>
  )
}

// ---- pieces ----

const Code = ({ children }: { children: ReactNode }) => <span className="keep">{children}</span>
/** `wide` columns are left out on a narrow screen */
const Th = ({ children, right, wide }: { children?: ReactNode; right?: boolean; wide?: boolean }) => <th className={[right && 'right', wide && 'admin-ops-wide'].filter(Boolean).join(' ') || undefined}>{children}</th>
const Td = ({ children, wide }: { children: ReactNode; wide?: boolean }) => <td className={`right num${wide ? ' admin-ops-wide' : ''}`}>{children}</td>

/** with every run chosen there can be several currencies: one is shown at a time, each with its own headline number */
function Currencies<R, T>({ groups, cur, pick, headline }: { groups: CurrencyGroup<R, T>[]; cur: string; pick: (c: string) => void; headline: (g: CurrencyGroup<R, T>) => string }) {
  if (groups.length < 2) return null
  const on = (groups.find(g => g.currency === cur) ?? groups[0]).currency
  return (
    <div className="stack" style={{ gap: 8 }}>
      <Chips label="currency" value={on} onChange={pick} options={groups.map(g => ({ value: g.currency, label: <Code>{g.currency}</Code>, note: <span className="num">{headline(g).replace(new RegExp(`^${g.currency}\\s*`, 'i'), '')}</span> }))} />
      <p className="admin-ops-help">each currency is added up on its own. amounts in different currencies are never added together.</p>
    </div>
  )
}
const groupOf = <G extends { currency: string }>(groups: G[], cur: string): G | undefined => groups.find(g => g.currency === cur) ?? groups[0]

// ---- sales by day ----

function Sales({ report, cur, pick }: { report: SalesReport; cur: string; pick: (c: string) => void }) {
  const g = groupOf(report.groups, cur)
  if (!g) return <Empty>nothing was sold on these days.</Empty>
  const m = (v: number) => money(v, g.currency, g.country)
  const c = (v: number) => <Cash value={v} currency={g.currency} country={g.country} />
  const t = g.total
  const top = Math.max(0, ...g.rows.map(r => r.net))
  const every = Math.ceil(g.rows.length / 16)
  const gap = g.rows.length > 60 ? 1 : g.rows.length > 24 ? 3 : 6
  return (
    <>
      <Currencies groups={report.groups} cur={cur} pick={pick} headline={x => money(x.total.net, x.currency, x.country)} />
      <Kpis items={[
        { label: 'net sales', value: m(t.net), lead: true }, { label: 'orders', value: count(t.orders), lead: true }, { label: 'tickets', value: count(t.tickets), lead: true }, { label: 'refunds', value: m(t.refunds), lead: true },
        { label: 'gross, at list price', value: m(t.gross) }, { label: 'discounts', value: m(t.discounts) }, { label: 'booking fees', value: m(t.fees) }, { label: 'tax', value: m(t.tax) },
      ]} />
      <div className="admin-ops-chart" style={{ '--gap': `${gap}px` } as CSSProperties}>
        <div className="admin-ops-chart-head"><h2>net sales each day</h2><span>{top ? <>the tallest bar is <span className="num">{m(top)}</span></> : 'nothing sold on these days'}</span></div>
        <div className="admin-ops-plot" role="img" aria-label={`net sales each day from ${day(g.rows[0].date)} to ${day(g.rows[g.rows.length - 1].date)}; the most in one day was ${m(top)}`}>
          {g.rows.map(r => <div key={r.date} title={`${day(r.date)}: ${m(r.net)} · ${plural(r.orders, 'order')}`}><i className={r.net > 0 ? 'some' : undefined} style={{ '--part': top ? Math.max(0, r.net) / top : 0 } as CSSProperties} /></div>)}
        </div>
        <div className="admin-ops-axis" aria-hidden="true">
          {g.rows.map((r, i) => { const [weekday, ...date] = day(r.date).split(' '); return <span key={r.date}>{i % every === 0 ? <><b>{weekday}</b>{date.join(' ')}</> : null}</span> })}
        </div>
      </div>
      <TableCard>
        <table className="table">
          <thead><tr><Th>day</Th><Th right>orders</Th><Th right>tickets</Th><Th right>gross</Th><Th right>discounts</Th><Th right>fees</Th><Th right>tax</Th><Th right>refunds</Th><Th right>net</Th></tr></thead>
          <tbody>
            {g.rows.map(r => (
              <tr key={r.date} className={r.orders || r.refunds ? undefined : 'quiet'}>
                <td>{day(r.date)}</td>
                <Td><Num value={r.orders} /></Td><Td><Num value={r.tickets} /></Td>
                <Td><Amount value={r.gross} currency={g.currency} country={g.country} /></Td><Td><Amount value={r.discounts} currency={g.currency} country={g.country} /></Td>
                <Td><Amount value={r.fees} currency={g.currency} country={g.country} /></Td><Td><Amount value={r.tax} currency={g.currency} country={g.country} /></Td>
                <Td><Amount value={r.refunds} currency={g.currency} country={g.country} /></Td><Td><span className="strong"><Amount value={r.net} currency={g.currency} country={g.country} /></span></Td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td>{plural(g.rows.length, 'day')}</td><Td>{count(t.orders)}</Td><Td>{count(t.tickets)}</Td><Td>{c(t.gross)}</Td><Td>{c(t.discounts)}</Td><Td>{c(t.fees)}</Td><Td>{c(t.tax)}</Td><Td>{c(t.refunds)}</Td><Td>{c(t.net)}</Td></tr></tfoot>
        </table>
      </TableCard>
      <p className="admin-ops-help">net is what guests paid, less what was given back on these days. orders given free of charge are counted with their tickets, and bring no money. tax is everything charged as tax: where prices already include it, it is part of gross and is not added again. gift vouchers that were bought are in the gift voucher report, and count as sales here when they are spent.</p>
    </>
  )
}

// ---- by ticket type, by add-on ----

function Items({ report, cur, pick, everyRun }: { report: ItemsReport; cur: string; pick: (c: string) => void; everyRun: boolean }) {
  const g = groupOf(report.groups, cur)
  const tickets = report.kind === 'ticket'
  if (!g || !g.rows.length) return <><Currencies groups={report.groups} cur={cur} pick={pick} headline={x => money(x.total.amount, x.currency, x.country)} /><Empty>{tickets ? 'no tickets were sold on these days.' : 'no add-ons were sold on these days.'}</Empty></>
  const c = (v: number) => <Cash value={v} currency={g.currency} country={g.country} />
  const most = Math.max(1, ...g.rows.map(r => r.qty))
  return (
    <>
      <Currencies groups={report.groups} cur={cur} pick={pick} headline={x => money(x.total.amount, x.currency, x.country)} />
      <TableCard>
        <table className="table">
          <thead><tr><Th>{tickets ? 'ticket type' : 'add-on'}</Th>{everyRun ? <Th>exhibition</Th> : null}<Th right>sold</Th><Th wide />{tickets ? <><Th right>people</Th><Th right wide>cancelled since</Th></> : null}<Th right>at list price</Th></tr></thead>
          <tbody>
            {g.rows.map(r => (
              <tr key={`${r.run_id}:${r.code}`}>
                <td><div className="admin-ops-two"><span className="strong">{r.name.en}</span>{r.code.toLowerCase() === r.name.en.toLowerCase() ? null : <small className="admin-ops-code">{r.code}</small>}</div></td>
                {everyRun ? <td className="wrap"><div className="admin-ops-two"><span>{r.run}</span><small>{r.city}</small></div></td> : null}
                <Td>{count(r.qty)}</Td>
                <td className="admin-ops-wide" style={{ width: '22%' }}><Share part={r.qty / most} label={`${r.qty} sold`} /></td>
                {tickets ? <><Td>{count(r.people)}</Td><Td wide><Num value={r.cancelled} /></Td></> : null}
                <Td>{c(r.amount)}</Td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td>{tickets ? 'every ticket type' : 'every add-on'}</td>{everyRun ? <td /> : null}<Td>{count(g.total.qty)}</Td><td className="admin-ops-wide" />{tickets ? <><Td>{count(g.total.people)}</Td><Td wide>{count(g.total.cancelled)}</Td></> : null}<Td>{c(g.total.amount)}</Td></tr></tfoot>
        </table>
      </TableCard>
      <p className="admin-ops-help">
        {tickets
          ? <>amounts are at the price on the ticket, before promo codes, fees and tax. tickets given free of charge are counted, and bring no money. people is how many the tickets let in: a family ticket counts as each person it admits.<span className="admin-ops-wide"> cancelled since is how many of these tickets were later refunded.</span></>
          : 'amounts are at list price, before fees and tax. add-ons given free of charge are counted, and bring no money. promo codes never take money off add-ons.'}
      </p>
    </>
  )
}

// ---- by channel ----

function Channels({ report, cur, pick }: { report: ChannelsReport; cur: string; pick: (c: string) => void }) {
  const g = groupOf(report.groups, cur)
  if (!g) return <Empty>nothing was sold on these days.</Empty>
  const c = (v: number) => <Cash value={v} currency={g.currency} country={g.country} />
  return (
    <>
      <Currencies groups={report.groups} cur={cur} pick={pick} headline={x => money(x.total.net, x.currency, x.country)} />
      <TableCard>
        <table className="table">
          <thead><tr><Th>channel</Th><Th right>orders</Th><Th right>tickets</Th><Th right>taken</Th><Th right>refunds</Th><Th right>net</Th></tr></thead>
          <tbody>
            {g.rows.map(r => (
              <tr key={r.channel} className={r.orders || r.refunds ? undefined : 'quiet'}>
                <td className="strong">{CHANNEL_LABELS[r.channel]}</td><Td><Num value={r.orders} /></Td><Td><Num value={r.tickets} /></Td>
                <Td><Amount value={r.taken} currency={g.currency} country={g.country} /></Td><Td><Amount value={r.refunds} currency={g.currency} country={g.country} /></Td><Td><Amount value={r.net} currency={g.currency} country={g.country} /></Td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td>every channel</td><Td>{count(g.total.orders)}</Td><Td>{count(g.total.tickets)}</Td><Td>{c(g.total.taken)}</Td><Td>{c(g.total.refunds)}</Td><Td>{c(g.total.net)}</Td></tr></tfoot>
        </table>
      </TableCard>
      <p className="admin-ops-help">taken is what guests paid for orders made on these days; refunds are what went back on these days, whenever the order was made. orders given free of charge are counted, and bring no money. gift vouchers that were bought are left out here, as in sales by day. fever's sales are not in here. see <Link className="link" to="/admin/reports/sources">where sales came from</Link>.</p>
    </>
  )
}

// ---- by way of paying ----

function Payments({ report, cur, pick }: { report: PaymentsReport; cur: string; pick: (c: string) => void }) {
  const g = groupOf(report.groups, cur)
  if (!g) return <Empty>nothing was paid on these days.</Empty>
  const m = (v: number) => money(v, g.currency, g.country)
  const c = (v: number) => <Cash value={v} currency={g.currency} country={g.country} />
  return (
    <>
      <Currencies groups={report.groups} cur={cur} pick={pick} headline={x => money(x.total.money_in, x.currency, x.country)} />
      <Kpis items={[{ label: 'new money in', value: m(g.total.money_in), lead: true }, { label: 'taken, every way of paying', value: m(g.total.taken) }, { label: 'refunds', value: m(g.total.refunds) }]} />
      <Note>money paid with a gift voucher is not new money: it came in when the voucher was bought, so it is left out of new money in. what was given free of charge is no money at all, and is in none of these sums.</Note>
      <TableCard>
        <table className="table">
          <thead><tr><Th>way of paying</Th><Th right>payments</Th><Th right>taken</Th><Th right>refunds</Th><Th right>net</Th></tr></thead>
          <tbody>
            {g.rows.map(r => (r.worth ? (
              <tr key={r.provider}><td className="strong">{PROVIDER_LABELS[r.provider]}</td><td className="right muted" colSpan={4}>{plural(r.payments, 'order')}, would have cost <span className="num">{m(r.worth)}</span></td></tr>
            ) : (
              <tr key={r.provider} className={r.payments || r.refunds ? undefined : 'quiet'}>
                <td className="strong">{PROVIDER_LABELS[r.provider] ?? r.provider.replace(/_/g, ' ')}</td><Td><Num value={r.payments} /></Td>
                <Td><Amount value={r.taken} currency={g.currency} country={g.country} /></Td><Td><Amount value={r.refunds} currency={g.currency} country={g.country} /></Td><Td><Amount value={r.net} currency={g.currency} country={g.country} /></Td>
              </tr>
            )))}
          </tbody>
          <tfoot><tr><td>every way of paying</td><Td>{count(g.total.payments)}</Td><Td>{c(g.total.taken)}</Td><Td>{c(g.total.refunds)}</Td><Td>{c(g.total.net)}</Td></tr></tfoot>
        </table>
      </TableCard>
      <p className="admin-ops-help">every payment on these days, for tickets and for gift vouchers alike. a refund is listed under the way the guest first paid.</p>
    </>
  )
}

// ---- attendance ----

const NoShow = ({ value }: { value: number | null }) => (value === null ? <span className="admin-ops-zero" title="the day is not over yet">not yet</span> : <Num value={value} />)

function Attendance({ report, search, everyRun, go }: { report: AttendanceReport; search: string; everyRun: boolean; go: Go }) {
  const t = report.total
  const chosen = report.day
  const dayFile = `/api/admin/ops/reports/attendance-day.csv${search}${chosen && !/[?&]day=/.test(search) ? `&day=${chosen.date}` : ''}`
  return (
    <>
      <Kpis items={[
        { label: 'people booked', value: count(t.booked), lead: true }, { label: 'let in', value: count(t.admitted), lead: true },
        { label: 'no-shows, on days that are over', value: t.no_show === null ? '–' : count(t.no_show), lead: true }, { label: 'let in on open tickets', value: count(t.open_admitted), lead: true },
      ]} />
      <TableCard>
        <table className="table">
          <thead><tr><Th>day</Th><Th right>booked</Th><Th right>let in</Th><Th right>no-shows</Th><Th right>on open tickets</Th><Th>came</Th></tr></thead>
          <tbody>
            {report.days.map(d => (
              <tr key={d.date} className={`click ${d.booked || d.admitted || d.open_admitted ? '' : 'quiet'}`} aria-selected={chosen?.date === d.date} onClick={() => go({ day: d.date })}>
                <td><button type="button" className="link" style={{ textDecoration: 'none', color: 'inherit' }} aria-label={`${day(d.date)}: show each entry time`}>{day(d.date)}</button></td>
                <Td><Num value={d.booked} /></Td><Td><Num value={d.admitted} /></Td><Td><NoShow value={d.no_show} /></Td><Td><Num value={d.open_admitted} /></Td>
                <td style={{ width: '24%' }}>{d.booked ? <Share part={d.admitted / d.booked} label={`${d.admitted} of ${d.booked} came`} /> : null}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td>{plural(report.days.length, 'day')}</td><Td>{count(t.booked)}</Td><Td>{count(t.admitted)}</Td><Td>{t.no_show === null ? '–' : count(t.no_show)}</Td><Td>{count(t.open_admitted)}</Td><td /></tr></tfoot>
        </table>
      </TableCard>
      <p className="admin-ops-help">booked is everyone holding a ticket for that day, ours and partners’. let in is the people on tickets scanned at the door. no-shows are counted once the day is over at the venue. open tickets have no date, so they are counted on the day they were used. choose a day to see it {everyRun ? 'for each exhibition' : 'for each entry time'}.</p>
      {chosen ? (
        <Section title={dayLong(chosen.date)} hint={everyRun ? 'the same, for each exhibition' : 'the same, for each entry time'} actions={<LinkButton variant="ghost" icon="download" href={dayFile} download>this day as csv</LinkButton>}>
          {chosen.lines.length ? (
            <TableCard>
              <table className="table">
                <thead><tr><Th>{everyRun ? 'exhibition' : 'entry'}</Th><Th right>booked</Th><Th right>let in</Th><Th right>no-shows</Th><Th>came</Th></tr></thead>
                <tbody>
                  {chosen.lines.map(l => (
                    <tr key={`${l.kind}:${l.label}`} className={l.booked || l.admitted ? undefined : 'quiet'}>
                      <td className="strong">{l.kind === 'time' ? time(l.label) : l.label}</td>
                      <Td><Num value={l.booked} /></Td><Td><Num value={l.admitted} /></Td><Td>{l.kind === 'open' ? <span className="admin-ops-zero" title="an open ticket has no day to miss">–</span> : <NoShow value={l.no_show} />}</Td>
                      <td style={{ width: '30%' }}>{l.booked ? <Share part={l.admitted / l.booked} label={`${l.admitted} of ${l.booked} came`} /> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableCard>
          ) : <Empty>nobody was booked or let in that day.</Empty>}
        </Section>
      ) : null}
    </>
  )
}

// ---- promo codes ----

function Promos({ report, cur, pick }: { report: PromosReport; cur: string; pick: (c: string) => void }) {
  const g = groupOf(report.groups, cur)
  if (!g || !g.rows.length) return <><Currencies groups={report.groups} cur={cur} pick={pick} headline={x => money(x.total.discount, x.currency, x.country)} /><Empty>no promo code was used on these days.</Empty></>
  const c = (v: number) => <Cash value={v} currency={g.currency} country={g.country} />
  return (
    <>
      <Currencies groups={report.groups} cur={cur} pick={pick} headline={x => money(x.total.discount, x.currency, x.country)} />
      <TableCard>
        <table className="table">
          <thead><tr><Th>code</Th><Th>what it is</Th><Th right>uses</Th><Th right>discount given</Th><Th right>sales it came with</Th></tr></thead>
          <tbody>
            {g.rows.map(r => <tr key={r.code}><td className="mono strong">{r.code}</td><td>{r.label?.en ?? <span className="admin-ops-zero">a code that no longer exists</span>}</td><Td>{count(r.uses)}</Td><Td>{c(r.discount)}</Td><Td>{c(r.sales)}</Td></tr>)}
          </tbody>
          <tfoot><tr><td>every code</td><td /><Td>{count(g.total.uses)}</Td><Td>{c(g.total.discount)}</Td><Td>{c(g.total.sales)}</Td></tr></tfoot>
        </table>
      </TableCard>
      <p className="admin-ops-help">uses are orders made with the code on these days. sales it came with is what guests paid for them, after the discount: an order given free of charge is a use that brings no money.</p>
    </>
  )
}

// ---- gift vouchers ----

function Vouchers({ report, everyRun }: { report: VouchersReport; everyRun: boolean }) {
  if (!report.rows.length) return <Empty>no gift vouchers yet. <Link className="link" to="/admin/vouchers">gift vouchers</Link></Empty>
  return (
    <>
      {everyRun ? null : <Note>a gift voucher belongs to a currency, not to an exhibition: these are all vouchers in <Code>{report.rows[0].currency}</Code>, wherever they were bought or spent.</Note>}
      <TableCard>
        <table className="table">
          <thead><tr><Th>currency</Th><Th right>sold</Th><Th right>given without a sale</Th><Th right>spent</Th><Th right>put back by refunds</Th><Th right>given back to buyers</Th><Th right>changed by hand</Th><Th right>still to be spent</Th></tr></thead>
          <tbody>
            {report.rows.map(r => {
              const a = (v: number) => <Amount value={v} currency={r.currency} country={r.country} />
              return (
                <tr key={r.currency}>
                  <td className="strong"><Code>{r.currency}</Code></td>
                  <Td><div className="admin-ops-two"><span>{a(r.sold)}</span>{r.sold_count ? <small>{plural(r.sold_count, 'voucher')}</small> : null}</div></Td>
                  <Td><div className="admin-ops-two"><span>{a(r.given)}</span>{r.given_count ? <small>{plural(r.given_count, 'voucher')}</small> : null}</div></Td>
                  <Td>{a(r.spent)}</Td><Td>{a(r.refunded)}</Td><Td>{a(r.given_back)}</Td><Td>{a(r.adjusted)}</Td>
                  <Td><div className="admin-ops-two"><span className="strong">{a(r.outstanding)}</span>{r.outstanding_count ? <small>on {plural(r.outstanding_count, 'voucher')}</small> : null}</div></Td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </TableCard>
      <p className="admin-ops-help">sold, given, spent and the rest are for the days chosen. vouchers made free of charge at the box office count as given without a sale. given back to buyers is what came off vouchers whose own price was refunded. still to be spent is as things stand now: what is left on vouchers that are switched on, whatever the days. each currency is on its own line, never added to another. <Link className="link" to="/admin/vouchers">see every voucher</Link></p>
    </>
  )
}

// ---- partner sellers ----

function Partners({ report, search, partner, go }: { report: PartnersReport; search: string; partner: string; go: Go }) {
  const partners = useLoad(() => api.get<OpsPartner[]>('/api/admin/ops/partners'), [])
  const t = report.total
  return (
    <>
      <div className="admin-ops-filters">
        <Field label="partner">
          <Select value={partner} onChange={e => go({ partner: e.target.value })}>
            <option value="">every partner</option>
            {(partners.data ?? []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </Field>
      </div>
      {report.rows.length ? (
        <TableCard>
          <table className="table">
            <thead><tr><Th>partner</Th><Th>exhibition</Th><Th right>imported</Th><Th right>used</Th><Th right>not used</Th><Th>used so far</Th></tr></thead>
            <tbody>
              {report.rows.map(r => (
                <tr key={`${r.partner_id}:${r.run_id}`}>
                  <td><div className="admin-ops-two"><span className="strong keep">{r.partner}</span><small className="admin-ops-code">{r.code}</small></div></td>
                  <td><div className="admin-ops-two"><span>{r.run}</span><small>{r.city}</small></div></td>
                  <Td>{count(r.imported)}</Td><Td><Num value={r.used} /></Td><Td><Num value={r.not_used} /></Td>
                  <td style={{ width: '24%' }}><Share part={r.imported ? r.used / r.imported : 0} label={`${r.used} of ${r.imported} used`} /></td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td>every partner</td><td /><Td>{count(t.imported)}</Td><Td>{count(t.used)}</Td><Td>{count(t.not_used)}</Td><td /></tr></tfoot>
          </table>
        </TableCard>
      ) : <Empty>no partner tickets were imported on these days. <Link className="link" to="/admin/partners">partner sellers</Link></Empty>}
      <div className="row between wrapping">
        <p className="admin-ops-help">tickets are counted on the day their list was imported, and used means scanned at the door at any time since. lists that were undone are left out.</p>
        <LinkButton variant="ghost" icon="download" href={`/api/admin/ops/reports/partner-tickets.csv${search}`} download>every ticket as csv</LinkButton>
      </div>
    </>
  )
}
