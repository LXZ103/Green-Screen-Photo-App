import { useEffect, useRef, useState } from 'react'
import type { Access, Availability, CalendarDay, CalendarView, DayView } from '../../shared/api'
import { weekdayShort } from '../../shared/format'
import type { Key } from '../../shared/i18n/index'
import { api, qs } from '../lib/api'
import { useLoad } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { Button, Icon, Note, Spinner } from '../ui/kit'
import { useErrorText } from './parts'

// Choosing a day, and then an entry time. Used when booking and when moving a booking.

/** countries whose calendars start the week on Sunday; everywhere else it is Monday */
const SUNDAY_FIRST = new Set(['US', 'CA', 'MX', 'CO', 'JP', 'BR', 'PH', 'IL', 'PE', 'VE', 'ZA', 'KR', 'TW', 'HK'])
const monthOf = (date: string): string => date.slice(0, 7)
const addMonth = (month: string, by: number): string => {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + by, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}
const STATE: Record<Availability, Key> = { available: 'cal.available', low: 'cal.low', sold_out: 'cal.soldOut', closed: 'cal.closed', past: 'cal.past' }
/** the months in which there may be a day to choose: two years at most */
const monthsOf = (from: string, until: string): string[] => {
  const all: string[] = []
  for (let month = monthOf(from); month <= monthOf(until) && all.length < 24; month = addMonth(month, 1)) all.push(month)
  return all
}
const loadMonth = (slug: string, access: Access, month: string) => api.get<CalendarView>(`/api/runs/${encodeURIComponent(slug)}/calendar${qs({ access, month })}`)

/** the first of these kinds of ticket that has a day to choose, or null when none of them has any more */
export async function stillFree(slug: string, kinds: Access[], from: string, until: string): Promise<Access | null> {
  for (const access of kinds) for (const month of monthsOf(from, until)) if ((await loadMonth(slug, access, month)).first_available) return access
  return null
}

export function MonthCalendar({ slug, access, country, from, until, value, onPick, onNone }: {
  slug: string
  access: Access
  /** the venue's country, for which day the week starts on */
  country: string
  /** the first day worth showing: today at the venue, or the opening day */
  from: string
  /** the exhibition's last day */
  until: string
  value: string | null
  onPick: (day: CalendarDay) => void
  /** every month was looked at, and none has a day to choose. Without it, as where a visit is moved, the chosen day stays in view */
  onNone?: () => void
}) {
  const { t, month: monthText, date: dateText, locale } = useI18n()
  const errorText = useErrorText()
  const [month, setMonth] = useState(() => monthOf(value && value >= from ? value : from))
  /** the months without a day to choose, until there is one: from then on none is skipped */
  const empty = useRef(new Set<string>()), found = useRef(false)
  const cal = useLoad(() => loadMonth(slug, access, month), [slug, access, month])
  const days = cal.data && cal.data.month === month && cal.data.access === access ? cal.data.days : null

  // a month with nothing left to book is skipped, so the guest lands where there is something to choose. Also when a day was chosen before: its places may have gone
  useEffect(() => {
    const c = cal.data
    if (!c || c.month !== month || (value && !onNone)) return
    if (c.first_available) found.current = true
    if (found.current) return
    empty.current.add(month)
    const next = monthsOf(from, until).find(m => !empty.current.has(m))
    if (next) setMonth(next)
    else onNone?.()
  }, [cal.data, month, from, until])   // eslint-disable-line react-hooks/exhaustive-deps

  const startsOn = SUNDAY_FIRST.has(country) ? 0 : 1
  const lead = (new Date(`${month}-01T00:00:00Z`).getUTCDay() - startsOn + 7) % 7
  return (
    <div className="store-cal">
      <div className="store-cal-head">
        <button type="button" className="btn icon small" aria-label={t('cal.prev')} disabled={month <= monthOf(from)} onClick={() => setMonth(addMonth(month, -1))}><Icon name="chevron-left" /></button>
        <span className="strong" aria-live="polite">{monthText(month)}</span>
        <button type="button" className="btn icon small" aria-label={t('cal.next')} disabled={month >= monthOf(until)} onClick={() => setMonth(addMonth(month, 1))}><Icon name="chevron-right" /></button>
      </div>
      <div className="store-cal-grid" role="group" aria-label={monthText(month)}>
        {Array.from({ length: 7 }, (_, i) => <span key={`w${i}`} className="store-cal-wd" aria-hidden="true">{weekdayShort((startsOn + i) % 7, locale)}</span>)}
        {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} />)}
        {days ? days.map(d => {
          const can = d.state === 'available' || d.state === 'low'
          return (
            <button key={d.date} type="button" className={`store-cal-day ${d.state}`} disabled={!can} aria-pressed={value === d.date}
              aria-label={`${dateText(d.date, 'long')}: ${t(STATE[d.state])}`} onClick={() => onPick(d)}>
              <span className="num">{Number(d.date.slice(8))}</span>
              {d.state === 'low' ? <i className="store-dot warn" /> : null}
            </button>
          )
        }) : cal.error ? null : <div className="store-cal-wait"><Spinner label={t('common.loading')} /></div>}
      </div>
      {cal.error ? <Note tone="bad">{errorText(cal.error)} <button type="button" className="link" onClick={cal.reload}>{t('common.tryAgain')}</button></Note> : null}
      <div className="store-cal-key faint tiny">
        <span><i className="store-dot warn" /> {t('cal.low')}</span>
        <span><s className="num">15</s> {t('cal.soldOut')}</span>
      </div>
    </div>
  )
}

/** why a day has no day tickets to choose: it is closed, its last entry has gone, or they are sold out */
export const dayOver = (day: DayView): Key => !day.hours.length || day.day?.state === 'closed' ? 'book.closedDay' : day.day?.state === 'past' ? 'book.noTimesLeft' : 'book.dayGone'

/** the entry times of one day, grouped by the part of the day. need = how many places the guest wants. */
export function SlotPicker({ day, value, onPick, need = 1 }: { day: DayView; value: string | null; onPick: (time: string) => void; need?: number }) {
  const { t, n, time: timeText } = useI18n()
  const live = day.slots.filter(s => s.state !== 'past')
  if (!live.length) return <Note>{day.slots.length ? t('book.noTimesLeft') : t('book.closedDay')}</Note>
  const parts: { key: Key; slots: typeof live }[] = [
    { key: 'book.morning', slots: live.filter(s => s.time < '12:00') },
    { key: 'book.afternoon', slots: live.filter(s => s.time >= '12:00' && s.time < '17:00') },
    { key: 'book.evening', slots: live.filter(s => s.time >= '17:00') },
  ]
  return (
    <div className="stack" style={{ gap: 16 }}>
      {parts.filter(p => p.slots.length).map(p => (
        <div key={p.key} className="stack" style={{ gap: 8 }}>
          <span className="eyebrow">{t(p.key)}</span>
          <div className="store-slots">
            {p.slots.map(s => {
              const full = s.state === 'sold_out' || s.state === 'closed' || s.left < need
              return (
                <button key={s.time} type="button" className={`store-slot ${full ? 'full' : s.state}`} disabled={full} aria-pressed={value === s.time} onClick={() => onPick(s.time)}>
                  <span className="num strong">{timeText(s.time)}</span>
                  {full ? <span className="tiny">{s.state === 'closed' ? t('cal.closed') : s.left > 0 ? n('book.left', s.left) : t('cal.soldOut')}</span>
                    : s.state === 'low' ? <span className="tiny"><i className="store-dot warn" /> {n('book.left', s.left)}</span> : null}
                </button>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}

/** shown where a day was asked for and the answer has not come yet, or did not come */
export function DayWait({ error, retry }: { error: Error | null; retry: () => void }) {
  const { t } = useI18n()
  const errorText = useErrorText()
  if (error) return <Note tone="bad">{errorText(error)} <Button size="small" onClick={retry}>{t('common.tryAgain')}</Button></Note>
  return <div className="store-cal-wait"><Spinner label={t('common.loading')} /></div>
}
