// The first page: how the booth is right now (in the words of the staff console's booth check), today's numbers, and what guests see.
import React, { useEffect } from 'react'
import { GoLink, LibImg, StatusRow, useLoad, useSettings } from '../ui'
import { cameraLine, count, paperLine, printerLine, printsLabel, realSessions, screenLine, sessionLabel, shapeByDay, shareStatusView, spaceLine, topScenes, verdictLine, type Light } from '../helpers'
import { useCamera } from '../../kiosk/useCamera'
import { useBoothHealth } from '../../staff/useBoothHealth'
import { money } from '../../staff/staffLogic'
import { ticketText } from '../../../shared/report'
import { exhibitOf, GENERAL_EXHIBIT, scenesForExhibit } from '../../../shared/exhibits'
import type { Session } from '../../../shared/types'

function DayChart({ data }: { data: { day: string; label: string; count: number }[] }) {
  const max = Math.max(1, ...data.map(d => d.count)), total = data.reduce((a, d) => a + d.count, 0)
  return (
    <div className="ad-chart" role="img" aria-label={`groups per day over the last ${data.length} days, ${total} in all. today ${data[data.length - 1]?.count ?? 0}.`}>
      {data.map((d, i) => (
        <div key={d.day} className={i === data.length - 1 ? 'today' : undefined} title={`${d.day}: ${count(d.count, 'group')}`}>
          <b>{d.count || ''}</b><i style={{ height: `${Math.round((d.count / max) * 78)}%` }} /><span>{i === data.length - 1 ? 'today' : i % 2 === (data.length - 1) % 2 ? d.label : '\u00a0'}</span>
        </div>
      ))}
    </div>
  )
}

export default function Dashboard() {
  const st = useSettings(), s = st.saved
  const camera = useCamera(!!s, { webcam: s?.webcam, preview: s?.preview, turn: s?.turn })
  const health = useBoothHealth(true)
  const stats = useLoad(() => window.booth.stats.summary())
  const day = useLoad(() => window.booth.stats.day())
  const lib = useLoad(async () => { const [scenes, exhibits, layouts] = await Promise.all([window.booth.library.scenes(), window.booth.library.exhibits(), window.booth.library.layouts()]); return { scenes, exhibits, layouts } })
  const sessions = useLoad(() => window.booth.session.list(24))
  const share = useLoad(() => window.booth.share.status())
  useEffect(() => {
    const t = window.setInterval(() => { stats.reload(); day.reload(); sessions.reload(); share.reload(); void st.reload() }, 15000)
    return () => window.clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const cam = cameraLine(camera), pr = printerLine(health.printer), paper = paperLine(s ? s.paper : health.paper)
  const space = spaceLine(health.info?.freeGb, health.uploads?.pending), screen = screenLine(!!health.info?.displayOpen, health.info?.screens)
  const sharing = shareStatusView(share.data, !!s?.share?.enabled)
  const shareLight: Light = sharing.tone === 'idle' ? 'off' : sharing.tone
  const ready = !!s && !!health.info
  const verdict = ready ? verdictLine([cam.light, pr.light, paper.light, space.light, shareLight === 'bad' ? 'bad' : 'ok']) : 'checking the booth…'

  const scenes = lib.data?.scenes ?? [], exhibits = lib.data?.exhibits ?? []
  const activeId = s?.activeExhibitId || GENERAL_EXHIBIT.id
  const active = exhibits.find(e => e.id === activeId)
  const shown = scenesForExhibit(scenes, s?.activeExhibitId)
  const fellBack = activeId !== GENERAL_EXHIBIT.id && shown.length > 0 && shown.every(x => exhibitOf(x) === GENERAL_EXHIBIT.id)
  const layout = lib.data?.layouts.find(l => l.id === s?.defaultLayoutId)
  const names = Object.fromEntries(scenes.map(x => [x.id, x.name]))
  const top = stats.data ? topScenes(stats.data.byScene, names, 5) : [], topMax = Math.max(1, ...top.map(t => t.count))
  const d = day.data, sells = !!s?.packages?.length
  const recent = realSessions(sessions.data ?? []).slice(0, 8)

  return (
    <div className="ad-page">
      <div className="ad-head">
        <div><h2>{verdict}</h2><p>what the booth knows right now. it looks again every few seconds.</p></div>
        <button type="button" className="ad-btn ghost sm" onClick={() => { health.refresh(); camera.retry(); stats.reload(); day.reload(); sessions.reload(); share.reload() }}>look again now</button>
      </div>
      {st.error && <p className="ad-banner bad" role="alert">the settings could not be read. {st.error}</p>}

      <div className="ad-cks">
        <StatusRow icon="camera" title="camera" light={cam.light} text={cam.text}><GoLink to="hardware">set up the camera</GoLink><GoLink to="green">green screen</GoLink></StatusRow>
        <StatusRow icon="printer" title="printer" light={pr.light} text={pr.text}><GoLink to="hardware">set up the printer</GoLink></StatusRow>
        <StatusRow icon="frame" title="paper" light={paper.light} text={paper.text}><GoLink to="hardware">paper counter</GoLink></StatusRow>
        <StatusRow icon="monitor" title="guest screen" light={screen.light} text={screen.text}><GoLink to="hardware">guest screen options</GoLink></StatusRow>
        <StatusRow icon="computer" title="this computer" light={space.light} text={space.text}><GoLink to="settings">how long photos are kept</GoLink></StatusRow>
        <StatusRow icon="mail" title="sharing" light={shareLight} text={s?.share?.enabled ? `${sharing.text}.` : 'off. nothing leaves this computer.'}><GoLink to="sharing">sharing</GoLink></StatusRow>
      </div>

      <div className="ad-stats" aria-label="today">
        <div className="ad-stat">{d ? d.groups : '–'}<small>{d?.groups === 1 ? 'group today' : 'groups today'}</small></div>
        <div className="ad-stat">{d ? d.prints : '–'}<small>{d?.prints === 1 ? 'print today' : 'prints today'}</small></div>
        {!!d?.pdfs && <div className="ad-stat">{d.pdfs}<small>saved as pdf today</small></div>}
        {s?.share?.enabled && <div className="ad-stat">{d ? d.emailed : '–'}<small>emailed today</small></div>}
        {sells && <div className="ad-stat">{d ? money(d.revenue, s?.currency) : '–'}<small>sold today</small></div>}
        <div className="ad-stat">{stats.data?.sessions ?? '–'}<small>{stats.data?.sessions === 1 ? 'group so far' : 'groups so far'}</small></div>
        <div className="ad-stat">{stats.data?.prints ?? '–'}<small>{stats.data?.prints === 1 ? 'print so far' : 'prints so far'}</small></div>
        {!!stats.data?.pdfs && <div className="ad-stat">{stats.data.pdfs}<small>saved as pdf so far</small></div>}
      </div>

      <div className="ad-cols wide">
        <section className="ad-card">
          <header><h3>groups per day</h3><p>the last 14 days. test photos are not counted.</p></header>
          {stats.data ? <DayChart data={shapeByDay(stats.data.byDay, 14)} /> : <p className="ad-muted">{stats.error ?? 'counting…'}</p>}
        </section>

        <section className="ad-card">
          <header><h3>what guests see</h3></header>
          <dl className="ad-kv">
            <dt>the booth runs</dt><dd>{s ? (s.mode === 'kiosk' ? 'self-serve: guests use it on their own' : 'with staff: an attendant takes the photos') : '…'}</dd>
            <dt>exhibit</dt><dd>{active ? active.name.toLowerCase() : activeId}{fellBack ? '. none of its scenes are switched on, so guests see the general scenes instead' : ''}</dd>
            <dt>scenes to choose from</dt><dd>{lib.data ? (shown.length ? shown.length : 'none. switch at least one scene on') : '…'}</dd>
            <dt>print layout</dt><dd>{lib.data ? (layout ? layout.name.toLowerCase() : 'the saved layout is gone. choose one in layouts') : '…'}</dd>
          </dl>
          <div className="ad-row tight"><GoLink to="scenes">scenes</GoLink><GoLink to="layouts">layouts</GoLink><GoLink to="settings">settings</GoLink></div>
        </section>

        <section className="ad-card">
          <header><h3>busiest scenes</h3><p>since the booth was set up.</p></header>
          {top.length === 0 ? <p className="ad-muted">no photos yet.</p> : (
            <ol className="ad-list">
              {top.map(t => (
                <li key={t.id} style={{ display: 'grid', gap: 6 }}>
                  <div className="ad-row sp"><span>{t.name.toLowerCase()}</span><b>{t.count}</b></div>
                  <div className="ad-bar" role="presentation"><i style={{ width: `${(t.count / topMax) * 100}%` }} /></div>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      <section className="ad-card">
        <header><h3>latest photos</h3><p>the newest first. photos are kept on this computer {s?.retentionDays === undefined ? 'for a while' : s.retentionDays > 0 ? `for ${count(s.retentionDays, 'day')}` : 'until someone deletes them'}, then the pictures are deleted and only the counts stay.</p></header>
        <Recent list={recent} names={names} prefix={s?.staff?.ticketPrefix} />
      </section>
    </div>
  )
}

function Recent({ list, names, prefix }: { list: Session[]; names: Record<string, string>; prefix?: string }) {
  if (!list.length) return <p className="ad-muted">nothing yet. the first group shows up here.</p>
  return (
    <div className="ad-tiles" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(132px, 1fr))' }}>
      {list.map(se => {
        const file = se.photo ?? se.composite ?? se.shots[0]?.keyed ?? se.shots[0]?.raw, ticket = ticketText(se, prefix || 'A')
        const what = `${ticket ? ticket + ', ' : ''}${sessionLabel(se)}`
        return (
          <figure key={se.id} style={{ margin: 0, minWidth: 0 }}>
            {file ? <LibImg file={file} alt={`photo ${what}`} /> : <div className="ad-thumb" role="img" aria-label="the pictures of this photo were deleted" style={{ display: 'grid', placeItems: 'center', fontSize: 12, color: 'var(--im-t3)' }}>pictures deleted</div>}
            <figcaption className="ad-small" style={{ marginTop: 6, lineHeight: 1.4 }}>
              {ticket && <b>{ticket} · </b>}{sessionLabel(se)}<br />
              <span className="ad-muted">{se.sceneId ? (names[se.sceneId] ?? 'a scene that was removed').toLowerCase() : 'no scene'} · {printsLabel(se)}</span>
            </figcaption>
          </figure>
        )
      })}
    </div>
  )
}
