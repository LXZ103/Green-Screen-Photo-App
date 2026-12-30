import { useEffect, type CSSProperties } from 'react'
import type { AdminEmailList, TodayRun, TodayView } from '../../../shared/api-admin'
import type { Me } from '../../../shared/api-staff'
import { api, qs } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { mailWords } from '../../lib/mail'
import { Link, navigate } from '../../lib/router'
import { Icon } from '../../ui/kit'
import { FeverLine, MarketingLines, TodayMarketing } from '../marketing/attention'
import '../marketing/marketing.css'
import { OPS_PAGES } from '../ops/pages'
import { Bar, MainButton, Page, Section, Waiting } from '../parts/parts'
import { day, dayYear, hereZone, hoursText, money, people, plural } from '../parts/words'
import type { AdminPageProps } from '../types'

/** what is happening today, run by run, and what is waiting for someone */
export default function Today({ me }: AdminPageProps) {
  const today = useLoad(() => api.get<TodayView>('/api/admin/today'), [])
  // the numbers move all day: ask again every minute, and whenever the page is looked at again
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') today.reload() }
    const timer = setInterval(again, 60_000)
    document.addEventListener('visibilitychange', again)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', again) }
  }, [today.reload])
  return (
    <TodayMarketing>
      <Page title="today" sub="every run on sale: who is booked, who has come in, and what has been taken">
        <Waiting of={today}>{t => <Loaded view={t} me={me} />}</Waiting>
      </Page>
    </TodayMarketing>
  )
}

function Loaded({ view, me }: { view: TodayView; me: Me }) {
  const { runs } = view
  if (!runs.length) {
    return (
      <>
        <Attention view={view} me={me} />
        <div className="admin-empty stack" style={{ alignItems: 'center', gap: 14 }}>
          <p>{view.runs_total ? 'no run is on sale right now.' : 'nothing is set up yet. a run puts an exhibition on sale at a venue.'}</p>
          {view.runs_total ? <Link className="btn" to="/admin/runs">see the runs</Link> : <MainButton onClick={() => navigate('/admin/runs/new')}>set up a run</MainButton>}
        </div>
      </>
    )
  }
  const booked = runs.reduce((n, r) => n + r.booked, 0)
  const admitted = runs.reduce((n, r) => n + r.admitted, 0), withOpen = runs.reduce((n, r) => n + r.admitted_open, 0)
  // money in different currencies is never added together
  const taken = new Map<string, { amount: number; country: string }>()
  for (const r of runs) taken.set(r.currency, { amount: (taken.get(r.currency)?.amount ?? 0) + r.taken, country: taken.get(r.currency)?.country ?? r.country })
  const all = [...taken.entries()]
  const one = all.length === 1 ? all[0] : null
  // with many currencies, only those where money moved today are worth a place
  const moved = all.filter(([, v]) => v.amount !== 0)
  return (
    <>
      <div className="admin-kpis">
        <div className="admin-kpi"><span className="value">{booked}</span><span className="label">people booked for today</span></div>
        <div className="admin-kpi"><span className="value">{admitted}</span><span className="label">{letIn(withOpen)}</span></div>
        <div className="admin-kpi"><span className="value">{runs.length}</span><span className="label">{runs.length === 1 ? 'run' : 'runs'} on sale</span></div>
        {one ? <div className="admin-kpi"><span className="value bo-nowrap keep">{money(one[1].amount, one[0], one[1].country)}</span><span className="label">taken today</span></div> : null}
      </div>
      {one ? null : (
        <div className="bo-card" style={{ gap: 12 }}>
          <span className="small muted">taken today, in each currency</span>
          {moved.length
            ? <ul className="bo-taken">{moved.map(([currency, v]) => <li key={currency}><b className="num keep">{money(v.amount, currency, v.country)}</b><small>{currency}</small></li>)}</ul>
            : <span className="faint small">nothing has been taken or refunded yet today</span>}
        </div>
      )}
      <Attention view={view} me={me} />
      <Section title="runs on sale" hint="today is each venue's own today. money taken is what was paid today less what was refunded today; gift vouchers spent and free tickets are not money.">
        <div className="bo-runs">{runs.map(r => <RunCard key={r.id} run={r} />)}</div>
      </Section>
    </>
  )
}

/** the emails that were refused, with the reason and the next try of the newest one: when the service itself refuses, it is the same for all of them */
function Refused({ view, me }: { view: TodayView; me: Me }) {
  const n = view.attention.failed_emails
  const path = `/emails${qs({ status: 'failed' })}`
  const [newest] = useLoad(() => api.get<AdminEmailList>(`/api/admin${path}`), [view]).data?.rows ?? []
  return (
    <Link to={`/admin${path}`}>
      <Icon name="mail" />
      <span className="bo-two-line">
        <span><b className="strong">{plural(n, 'email')}</b> {n === 1 ? 'was refused and has not gone out' : 'were refused and have not gone out'}</span>
        {newest ? <small>{n > 1 ? 'the newest: ' : ''}{mailWords(newest, me.mail, hereZone)}{newest.error ? <> · <span className="keep">{newest.error}</span></> : null}</small> : null}
      </span>
      <Icon name="chevron-right" size={18} />
    </Link>
  )
}

/** always drawn, because what marketing adds arrives later: with nothing in its list the whole section is hidden (marketing.css) */
function Attention({ view, me }: { view: TodayView; me: Me }) {
  const a = view.attention
  // groups are looked after on someone else's page: link to it only when it exists
  const groups = OPS_PAGES.find(p => /group/.test(p.path))
  const groupWords = <span><b className="strong">{plural(a.group_requests, 'group request')}</b> waiting for an answer</span>
  return (
    <Section title="needs someone">
      <div className="bo-attention">
        {a.group_requests ? (groups
          ? <Link to={`/admin/${groups.path}`}><Icon name="users" />{groupWords}<Icon name="chevron-right" size={18} /></Link>
          : <a aria-disabled="true" style={{ cursor: 'default' }}><Icon name="users" />{groupWords}</a>) : null}
        {a.failed_emails ? <Refused view={view} me={me} /> : null}
        {a.ending.map(e => (
          <Link key={e.id} to={`/admin/runs/${e.id}`}>
            <Icon name="calendar" />
            <span><b className="strong">{e.name}</b> in {e.city} {e.days_left <= 0 ? 'ends today' : e.days_left === 1 ? 'ends tomorrow' : `ends in ${e.days_left} days`} <span className="faint">· {dayYear(e.ends_on)}</span></span>
            <Icon name="chevron-right" size={18} />
          </Link>
        ))}
        <MarketingLines />
      </div>
    </Section>
  )
}

/** open tickets are never booked for a day. Without a word about them, more people let in than booked looks like a mistake */
const letIn = (open: number) => `let in so far${open ? `, ${open} with ${open === 1 ? 'an open ticket' : 'open tickets'}` : ''}`

function RunCard({ run: r }: { run: TodayRun }) {
  const fmt = (n: number) => money(n, r.currency, r.country)
  const open = r.state === 'open' && r.hours.length > 0 && r.capacity > 0
  // the week's bars are drawn against its busiest day, so the shape of the week shows even when the hall is far from full
  const most = Math.max(0, ...r.days.map(d => (d.open ? d.booked : 0)))
  return (
    <article className="bo-run">
      <div className="bo-two-line">
        <h3><Link to={`/admin/runs/${r.id}`} style={{ textDecoration: 'none' }}>{r.short}</Link></h3>
        <small>{r.venue}, {r.city}{r.is_example ? ' · example' : ''}</small>
        <small>{day(r.today)} · {r.state === 'soon' ? `opens ${day(r.starts_on)}` : r.state === 'ended' ? `ended ${day(r.ends_on)}` : r.hours.length ? `open ${hoursText(r.hours)}` : 'closed today'}</small>
      </div>
      <div className="stack" style={{ gap: 8 }}>
        <div className="row between" style={{ alignItems: 'baseline' }}>
          <span className="big">{r.booked}<span className="faint" style={{ fontSize: 15, fontWeight: 500 }}>{r.capacity ? ` of ${r.capacity}` : ''}</span></span>
          <span className="muted small">booked today</span>
        </div>
        <Bar part={r.capacity ? r.booked / r.capacity : 0} label={`${r.booked} of ${r.capacity} places booked today`} />
      </div>
      <div className="bo-run-nums">
        <div><span className="n">{r.admitted}</span><span className="l">{letIn(r.admitted_open)}</span></div>
        <div><span className="n">{open ? r.left : '—'}</span><span className="l">places left today</span></div>
        <div><span className="n keep" title={fmt(r.taken)}>{fmt(r.taken)}</span><span className="l">taken today</span></div>
      </div>
      <FeverLine runId={r.id} zone={r.timezone} />
      <div className="stack" style={{ gap: 8 }}>
        <span className="tiny faint">people booked, the next seven days</span>
        <ol className="bo-week">
          {r.days.map(d => (
            <li key={d.date} className={d.open ? '' : 'shut'} title={d.open ? `${dayYear(d.date)}: ${people(d.booked)} booked of ${d.capacity}` : `${dayYear(d.date)}: closed`}>
              <span className="num">{d.open ? d.booked : '—'}</span>
              <span className="bar"><i style={{ '--part': d.open && most ? d.booked / most : 0 } as CSSProperties} /></span>
              <span>{day(d.date).split(' ')[0]}</span>
            </li>
          ))}
        </ol>
      </div>
      <div className="row wrapping" style={{ gap: 8 }}>
        <Link className="btn small" to={`/admin/orders${qs({ run: r.id, visit_from: r.today, visit_to: r.today })}`}>today's orders</Link>
        <Link className="btn small ghost" to={`/admin/runs/${r.id}/capacity${qs({ date: r.today })}`}>capacity</Link>
      </div>
    </article>
  )
}
