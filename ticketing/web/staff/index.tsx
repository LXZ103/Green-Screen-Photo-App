import { lazy, Suspense, useMemo, type ComponentType } from 'react'
import type { Me, StaffRun } from '../../shared/api-staff'
import { mediumDate } from '../../shared/format'
import { api } from '../lib/api'
import { useLoad, useStored } from '../lib/hooks'
import { Link, matchPath, navigate, usePath } from '../lib/router'
import { atLeast, PracticeStrip, StaffOnly } from '../lib/session'
import { Badge, Button, Failed, Icon, Loading, Wordmark } from '../ui/kit'
import type { StaffArea, StaffAreaProps } from './types'
import './staff.css'

// The staff home: sign in, pick the exhibition you are working on, then choose what to do.
// Each area is its own folder and is loaded when it is opened.
const AREAS: StaffArea[] = [
  { path: 'sell', label: 'sell tickets', hint: 'tickets, photo packages and gift vouchers', icon: 'ticket', min: 'box_office', component: lazy(() => import('./sell/index')) },
  { path: 'orders', label: 'find an order', hint: 'look up, resend, move or refund', icon: 'search', min: 'box_office', component: lazy(() => import('./orders/index')) },
  { path: 'door', label: 'scan at the door', hint: 'check tickets in', icon: 'scan', min: 'door', component: lazy(() => import('./door/index')) },
  { path: 'day', label: "today's totals", hint: 'what was taken, by how it was paid', icon: 'chart', min: 'box_office', component: lazy(() => import('./day/index')) },
]

export default function Staff() {
  return <StaffOnly min="door" title="staff sign-in">{(me, signOut) => <Home me={me} signOut={signOut} />}</StaffOnly>
}

/** a show can be in more than one city at the same time: the bar over every screen says which one this is */
function Here({ area: Area, run, ...rest }: StaffAreaProps & { area: ComponentType<StaffAreaProps> }) {
  const here = useMemo(() => ({ ...run, short: `${run.short} · ${run.city}` }), [run])
  return <Area run={here} {...rest} />
}

function Home({ me, signOut }: { me: Me; signOut: () => Promise<void> }) {
  const path = usePath()
  const runs = useLoad(() => api.get<StaffRun[]>('/api/staff/runs'), [])
  const [runId, setRunId] = useStored<string | null>('is_staff_run', null)
  // a list that could not be loaded again takes nobody out of the middle of a sale
  if (!runs.data) return runs.error ? <Failed error={runs.error} retry={runs.reload} /> : <Loading />
  const run = runs.data.find(r => r.id === runId) ?? null
  const areas = AREAS.filter(a => atLeast(me, a.min))
  const open = areas.map(a => ({ a, m: matchPath(`/staff/${a.path}/*`, path) })).find(x => x.m)

  if (open && run) {
    const Area = open.a.component
    const rest = path.slice(`/staff/${open.a.path}`.length)
    return (
      <>
        {me.practice ? <PracticeStrip mail={me.mail} /> : null}
        <Suspense fallback={<Loading />}><Here area={Area} me={me} run={run} rest={rest} onExit={() => navigate('/staff')} /></Suspense>
      </>
    )
  }
  return (
    <div className="staff-home">
      {me.practice ? <PracticeStrip mail={me.mail} /> : null}
      <header className="staff-top">
        <div className="row"><Wordmark size={20} /><span className="muted strong">staff</span></div>
        <div className="row"><span className="muted small keep">{me.name}</span><Button size="small" icon="logout" onClick={signOut}>sign out</Button></div>
      </header>
      <main className="wrap stack" style={{ gap: 28, paddingBottom: 48 }}>
        {run ? (
          <>
            <section className="staff-run" style={{ ['--tint' as string]: run.tint }}>
              <div className="stack" style={{ gap: 4 }}>
                <span className="eyebrow">you are working on</span>
                <h1>{run.name} · {run.city}</h1>
                <span className="muted">{run.venue}{run.is_example ? ' · example' : ''}</span>
              </div>
              <Button onClick={() => setRunId(null)}>change</Button>
            </section>
            <section className="staff-tiles">
              {areas.map(a => (
                <Link key={a.path} to={`/staff/${a.path}`} className="staff-tile">
                  <Icon name={a.icon} size={34} />
                  <span className="staff-tile-label">{a.label}</span>
                  <span className="muted small">{a.hint}</span>
                </Link>
              ))}
              {atLeast(me, 'manager') ? (
                <Link to="/admin" className="staff-tile">
                  <Icon name="settings" size={34} />
                  <span className="staff-tile-label">back office</span>
                  <span className="muted small">set up, reports, staff</span>
                </Link>
              ) : null}
            </section>
          </>
        ) : (
          <>
            <div className="stack" style={{ gap: 6 }}>
              <h1>which exhibition are you working on?</h1>
              <p className="muted">this device remembers your choice.</p>
            </div>
            <section className="staff-runs">
              {runs.data.map(r => (
                <button key={r.id} className="staff-pick" style={{ ['--tint' as string]: r.tint }} onClick={() => setRunId(r.id)}>
                  <span className="strong" style={{ fontSize: 18 }}>{r.name}</span>
                  {/* one show can be in several cities: the city is what tells them apart */}
                  <span className="strong">{r.city}</span>
                  <span className="muted small">{r.venue}</span>
                  <span className="row wrapping" style={{ gap: 6 }}>
                    {r.state === 'soon' ? <Badge tone="warn">opens {mediumDate(r.starts_on, 'en')}</Badge> : <Badge tone="ok">open</Badge>}
                    {r.status !== 'on_sale' ? <Badge tone="off">{r.coming ? 'coming soon' : r.status}</Badge> : null}
                    {r.is_example ? <Badge line>example</Badge> : null}
                  </span>
                </button>
              ))}
              {!runs.data.length ? <p className="muted">there are no exhibitions yet. a manager can add one in the back office.</p> : null}
            </section>
          </>
        )}
      </main>
    </div>
  )
}
