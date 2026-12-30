import { useState } from 'react'
import type { AdminRun, AdminRunRow, RunStatus } from '../../../shared/api-admin'
import { RUN_STATUSES } from '../../../shared/api-admin'
import { api } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Link, matchPath, navigate } from '../../lib/router'
import { Badge, Icon, Segmented, TextInput } from '../../ui/kit'
import { RunMarketingPage } from '../marketing/run-marketing'
import { Empty, MainButton, Page, Tabs, Waiting } from '../parts/parts'
import { COMING, dayYear, isComing, plural, RUN_STATUS, Status } from '../parts/words'
import type { AdminPageProps } from '../types'
import RunAddons from './run-addons'
import RunCapacity from './run-capacity'
import RunForm from './run-form'
import RunProgrammes from './run-programmes'
import RunPromos from './run-promos'
import RunTickets from './run-tickets'

/** /admin/runs is the list · /admin/runs/new a new run · /admin/runs/<id> one run, with its tickets, add-ons, programmes, promo codes, capacity and marketing behind tabs */
export default function Runs({ rest }: AdminPageProps) {
  const first = matchPath('/:first/*', rest)?.first
  if (!first) return <RunList />
  if (first === 'new') {
    return (
      <Page crumb={{ to: '/admin/runs', label: 'runs' }} title="new run" sub="an exhibition at a venue, for a stretch of dates. it starts as a draft: nothing is on sale until you say so.">
        <RunForm run={null} />
      </Page>
    )
  }
  return <RunPage key={first} id={first} tab={matchPath('/:first/:tab/*', rest)?.tab ?? ''} />
}

/** an invented exhibition says so itself, in practice mode or not */
const Example = ({ of: r }: { of: { is_example: boolean } }) => (r.is_example ? <Badge line>example</Badge> : null)
const STATE: Record<AdminRunRow['state'], string> = { soon: 'not started yet', open: 'running now', ended: 'dates are over' }

function RunList() {
  const runs = useLoad(() => api.get<AdminRunRow[]>('/api/admin/runs'), [])
  const [status, setStatus] = useState<RunStatus | 'all'>('all')
  const [q, setQ] = useState(() => new URLSearchParams(location.search).get('q') ?? '')   // a link from an exhibition or a venue arrives already filtered
  return (
    <Page title="runs" sub="a run is one exhibition at one venue: its dates, hours, tickets and prices"
      actions={<MainButton icon="plus" onClick={() => navigate('/admin/runs/new')}>add a run</MainButton>}>
      <Waiting of={runs}>{all => {
        const count = (s: RunStatus) => all.filter(r => r.status === s).length
        const words = q.trim().toLowerCase()
        const rows = all.filter(r => (status === 'all' || r.status === status) && (!words || `${r.exhibition} ${r.venue} ${r.city} ${r.slug}`.toLowerCase().includes(words)))
        if (!all.length) return <Empty>no runs yet. add an exhibition and a venue first, then a run brings them together.</Empty>
        return (
          <>
            <div className="row wrapping between">
              <Segmented<RunStatus | 'all'> label="show runs by status" value={status} onChange={setStatus}
                options={[{ value: 'all', label: `all ${all.length}` }, ...RUN_STATUSES.filter(s => count(s) > 0 || s === status).map(s => ({ value: s, label: `${RUN_STATUS[s].label} ${count(s)}` }))]} />
              <TextInput className="small" type="search" aria-label="find a run" placeholder="find by name or city" value={q} onChange={e => setQ(e.target.value)} style={{ width: 240, maxWidth: '100%' }} />
            </div>
            {!rows.length ? <Empty>no runs match that.</Empty> : (
              <div className="bo-table-card scroll-x">
                <table className="table">
                  <thead><tr><th>exhibition</th><th>where</th><th>dates</th><th>status</th><th className="right bo-wide-only">ticket types</th><th className="right">people booked</th></tr></thead>
                  <tbody>
                    {rows.map(r => (
                      <tr key={r.id} className="click" onClick={() => navigate(`/admin/runs/${r.id}`)}>
                        <td>
                          <div className="bo-two-line">
                            <span className="row wrapping" style={{ gap: 8 }}><Link to={`/admin/runs/${r.id}`} className="strong" onClick={e => e.stopPropagation()}>{r.exhibition}</Link><Example of={r} /></span>
                            <small className="mono">{r.slug}</small>
                          </div>
                        </td>
                        <td><div className="bo-two-line"><span>{r.city}</span><small>{r.venue}</small></div></td>
                        <td className="bo-nowrap"><div className="bo-two-line"><span>{dayYear(r.starts_on)} to {dayYear(r.ends_on)}</span><small>{STATE[r.state]}</small></div></td>
                        <td><RunStatusOf run={r} /></td>
                        <td className="right num bo-wide-only">{r.ticket_types}</td>
                        <td className="right num">{r.people}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <span className="muted small">{plural(rows.length, 'run')}{rows.length !== all.length ? ` of ${all.length}` : ''}</span>
          </>
        )
      }}</Waiting>
    </Page>
  )
}

const RunStatusOf = ({ run: r }: { run: AdminRunRow }) => <span className="row wrapping" style={{ gap: 6 }}><Status of={RUN_STATUS[r.status]} />{isComing(r, r.status) ? <Status of={COMING} /> : null}</span>

const TABS = [
  { key: '', label: 'details' }, { key: 'tickets', label: 'ticket types' }, { key: 'addons', label: 'add-ons' }, { key: 'programmes', label: 'schools and groups' },
  { key: 'promos', label: 'promo codes' }, { key: 'capacity', label: 'capacity and closures' }, { key: 'marketing', label: 'guests and fever' },
]

function RunPage({ id, tab }: { id: string; tab: string }) {
  const run = useLoad(() => api.get<AdminRun>(`/api/admin/runs/${encodeURIComponent(id)}`), [id])
  const base = `/admin/runs/${id}`
  return (
    <Waiting of={run}>{r => (
      <Page crumb={{ to: '/admin/runs', label: 'runs' }} title={r.exhibition}
        sub={<span className="row wrapping" style={{ gap: 10 }}><RunStatusOf run={r} /><Example of={r} /><span>{r.venue}, {r.city} · {dayYear(r.starts_on)} to {dayYear(r.ends_on)}</span></span>}
        actions={r.status === 'draft' && !isComing(r, r.status) ? null : <a className="btn small ghost" href={`/e/${r.slug}`} target="_blank" rel="noreferrer"><Icon name="globe" size={18} />its page in the store</a>}>
        <Tabs tabs={TABS.map(t => ({ to: t.key ? `${base}/${t.key}` : base, label: t.label }))} current={TABS.some(t => t.key === tab) ? (tab ? `${base}/${tab}` : base) : ''} />
        {tab === '' ? <RunForm key={r.id} run={r} onSaved={run.set} />
          : tab === 'tickets' ? <RunTickets run={r} onChanged={run.reload} />
          : tab === 'addons' ? <RunAddons run={r} />
          : tab === 'programmes' ? <RunProgrammes run={r} />
          : tab === 'promos' ? <RunPromos run={r} />
          : tab === 'capacity' ? <RunCapacity run={r} />
          : tab === 'marketing' ? <RunMarketingPage run={r} onChanged={run.reload} />
          : <Empty>there is no page at this address. choose a tab above.</Empty>}
      </Page>
    )}</Waiting>
  )
}
