import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react'
import type { MarketingToday } from '../../../shared/api-marketing'
import { moment } from '../../../shared/format'
import { api } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Link } from '../../lib/router'
import { Icon } from '../../ui/kit'
import { cityOf, day, people, time, todayIn } from '../parts/words'
import { useFeverLatest } from './latest'

/** asking: what fever is being asked right now */
const Shown = createContext<{ now?: MarketingToday; asking: string }>({ asking: '' })

/** around the page "today": asks for what the two others show, by itself, so that the page never waits for it. When it cannot be had, nothing is shown */
export function TodayMarketing({ children }: { children: ReactNode }) {
  const today = useLoad(() => api.get<MarketingToday>('/api/admin/marketing/today'), [])
  const now = Array.isArray(today.data?.lines) ? today.data : undefined
  const fever = useFeverLatest(!!now?.ask_fever)
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') today.reload() }
    const timer = setInterval(again, 60_000)
    document.addEventListener('visibilitychange', again)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', again) }
  }, [today.reload])
  // what fever has just told is in the next answer
  const asked = useRef(false)
  useEffect(() => {
    if (!fever.busy && asked.current) today.reload()
    asked.current = fever.busy
  }, [fever.busy, today.reload])
  return <Shown.Provider value={{ now, asking: fever.busy ? fever.words : '' }}>{children}</Shown.Provider>
}

/** links among "needs someone". They stand there directly, without a box around them: that section hides itself when nothing is in it */
export function MarketingLines() {
  const { now } = useContext(Shown)
  if (!now?.lines.length) return null
  return <>{now.lines.map(l => <Link key={l.to + l.text} to={l.to}><Icon name={l.tone === 'ask' ? 'warning' : 'info'} /><span>{l.text}</span><Icon name="chevron-right" size={18} /></Link>)}</>
}

/** "7:10 am (chicago time)", or the day when that was not today: on the run's own clock, as everything on its card */
export function figuresFrom(iso: string, zone: string, now = new Date()): string {
  const date = todayIn(zone, new Date(iso))
  return date === todayIn(zone, now) ? `${time(moment(iso, zone, 'en').slice(-5))} (${cityOf(zone)} time)` : day(date)
}

/** under a run's numbers: what fever has sold for today, and how much it may sell */
export function FeverLine({ runId, zone }: { runId: string; zone: string }) {
  const { now, asking } = useContext(Shown)
  const run = now?.runs.find(r => r.run_id === runId)
  if (!run) return null
  const may = [run.kept ? `${run.kept} at each time` : '', run.kept_day ? `${run.kept_day} day tickets a day` : ''].filter(Boolean).join(' and ')
  return (
    <p className="muted small">
      {run.got ? <>and <b className="strong">{people(run.people)}</b> from fever<span className="faint"> · {asking || `figures from ${figuresFrom(run.got, zone)}`}</span></> : null}
      {run.got && may ? <br /> : null}
      {may ? <span className="faint">fever sells up to {may}</span> : null}
    </p>
  )
}
