// Today's numbers for the end of the shift: groups, prints, what sold, which scenes people picked, when it was busy.
import { useEffect, useState } from 'react'
import type { DayReport } from '../../shared/types'
import { dayKey } from '../../shared/report'
import { cleanError } from '../../shared/friendly'
import { Icon } from '../theme/Icon'
import { Modal } from './Panels'
import { clockLabel, money } from './staffLogic'

const shift = (day: string, by: number) => { const [y, m, d] = day.split('-').map(Number); return dayKey(new Date(y, m - 1, d + by, 12).getTime()) }
const nice = (day: string) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).toLowerCase() }
const hour = (h: number) => new Date(2026, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric' }).toLowerCase()

export function DayPanel({ currency, onClose, onNote }: { currency?: string; onClose(): void; onNote(s: string): void }) {
  const today = dayKey(Date.now())
  const [day, setDay] = useState(today)
  const [r, setR] = useState<DayReport | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let dead = false
    setErr('')
    window.booth.stats.day(day).then(x => { if (!dead) setR(x) }).catch(e => { if (!dead) setErr(cleanError(e)) })
    return () => { dead = true }
  }, [day])
  const save = async () => {
    try { const f = await window.booth.stats.saveDay(day); if (f) { setErr(''); onNote(`saved: ${f.split(/[\\/]/).pop()}`) } } catch (e) { setErr(cleanError(e)) }
  }
  const open = r ? r.byHour.map((n, h) => ({ h, n })).filter(x => x.n > 0) : []
  const hours = open.length ? r!.byHour.map((n, h) => ({ h, n })).slice(open[0].h, open[open.length - 1].h + 1) : []
  const peak = Math.max(1, ...hours.map(x => x.n))
  const most = Math.max(1, ...(r?.byScene ?? []).map(s => s.groups))
  return (
    <Modal wide title={<span className="st-day-title"><button className="st-round" aria-label="previous day" onClick={() => setDay(shift(day, -1))}><Icon name="back" size={18} /></button>{day === today ? 'today' : nice(day)}<button className="st-round" aria-label="next day" disabled={day >= today} onClick={() => setDay(shift(day, 1))}><Icon name="next" size={18} /></button></span>}
      onClose={onClose}
      foot={<><span className="st-dim">{r?.firstAt && r.lastAt ? `first group ${clockLabel(r.firstAt)}, last ${clockLabel(r.lastAt)}` : ''}</span><button className="st-btn ghost" onClick={() => void save()} disabled={!r?.groups}><Icon name="save" size={18} /> save as a spreadsheet</button></>}>
      {err && <p className="st-err" role="alert">{err}</p>}
      {!r ? <div className="st-boot"><i className="st-spin big" /></div> : <>
        <div className="st-tiles">
          <div><b>{r.groups}</b><span>{r.groups === 1 ? 'group' : 'groups'}</span></div>
          <div><b>{r.prints}</b><span>{r.prints === 1 ? 'print' : 'prints'}</span></div>
          {r.pdfs > 0 && <div><b>{r.pdfs}</b><span>saved as pdf</span></div>}
          <div><b>{r.emailed}</b><span>sent by email</span></div>
          {r.revenue > 0 && <div><b>{money(r.revenue, currency)}</b><span>sales</span></div>}
        </div>
        {r.groups === 0 ? <p className="st-empty">nothing yet. practice shots and retakes are never counted.</p> : (
          <div className="st-day-cols">
            <section><h3 className="im-eyebrow">groups by the hour</h3>
              <div className="st-bars" role="img" aria-label={hours.map(x => `${hour(x.h)}: ${x.n}`).join(', ')}>
                {hours.map(x => <div key={x.h}><em>{x.n || ''}</em><i style={{ height: `${Math.max(x.n ? 4 : 1, x.n / peak * 100)}%` }} /><small>{hour(x.h)}</small></div>)}
              </div>
            </section>
            <section><h3 className="im-eyebrow">favourite scenes</h3>
              <ul className="st-rank">{r.byScene.slice(0, 8).map(s => <li key={s.id}><span>{s.name}</span><i><u style={{ width: `${s.groups / most * 100}%` }} /></i><b>{s.groups}</b></li>)}</ul>
            </section>
            {r.sales.length > 0 && <section><h3 className="im-eyebrow">packages</h3>
              <ul className="st-rank plain">{r.sales.map(s => <li key={s.name}><span>{s.name}</span><b>{s.count}</b><b>{money(s.amount, currency)}</b></li>)}</ul>
            </section>}
          </div>
        )}
      </>}
    </Modal>
  )
}
