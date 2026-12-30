import { useEffect } from 'react'
import type { RunDetail, TicketTypeView, Weekday } from '../../shared/api'
import { weekdayLong } from '../../shared/format'
import { api } from '../lib/api'
import { useLoad } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { Link } from '../lib/router'
import { Badge, Failed, Icon } from '../ui/kit'
import { showOpened } from './arrival'
import { ComingSoon } from './ComingSoon'
import { ACCESS_ICON, BackLink, ComesWith, Example, Fact, FromPrice, Loading, Message, Num, Picture, tint, Title, useErrorText, useTitle } from './parts'
import { bookPressed, showSeen } from './trackers'

const ORDER: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
const DAY_INDEX: Record<Weekday, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 }

/** opening hours with days that keep the same hours written together: "tuesday – thursday · 10:00 – 18:00" */
export function hoursByDay(weekly: RunDetail['weekly']): { from: Weekday; to: Weekday; hours: [string, string][] }[] {
  const out: { from: Weekday; to: Weekday; hours: [string, string][] }[] = []
  for (const day of ORDER) {
    const hours = weekly[day] ?? []
    const last = out[out.length - 1]
    if (last && JSON.stringify(last.hours) === JSON.stringify(hours)) last.to = day
    else out.push({ from: day, to: day, hours })
  }
  return out
}

/** the lowest and highest a ticket can cost, depending on the day */
const priceRange = (ty: TicketTypeView): [number, number] => {
  const all = [ty.price, ty.weekend_price, ty.peak_price].filter((p): p is number => p != null)
  return [Math.min(...all), Math.max(...all)]
}

export default function Exhibition({ slug }: { slug: string }) {
  const { t, tx, n, tl, money, date, time, locale, suggest } = useI18n()
  const errorText = useErrorText()
  const load = useLoad(() => api.get<RunDetail>(`/api/runs/${encodeURIComponent(slug)}`), [slug])
  const run = load.data
  useTitle(run?.name)
  useEffect(() => { if (run) suggest(run.locale) }, [run, suggest])
  // the first time this exhibition is on the screen, not when the same one is loaded again
  useEffect(() => { if (run) { showOpened(run.slug, run.venue.country); showSeen(run) } }, [run?.slug])   // eslint-disable-line react-hooks/exhaustive-deps

  if (load.error && !run) {
    if (load.error.status === 404) return <Message icon="search" title={t('missing.exhibition')}><Link to="/" className="btn">{t('missing.home')}</Link></Message>
    return <Failed error={new Error(errorText(load.error))} retry={load.reload} label={t('common.tryAgain')} />
  }
  if (!run) return <Loading />

  const m = (amount: number) => money(amount, run.currency, run.venue.country)
  const canBook = run.on_sale && run.state !== 'ended' && run.tickets.length > 0
  const rate = `${Number((run.tax.rate_bps / 100).toFixed(3))}%`
  const todayKey = ORDER[(new Date(`${run.today}T00:00:00Z`).getUTCDay() + 6) % 7]
  const photo = run.addons.filter(a => a.kind === 'photo_package')
  const others = run.addons.filter(a => a.kind !== 'photo_package')
  /** the trackers hear that somebody wants to book, before this page is left */
  const pressed = () => bookPressed(run)

  // beside the page, or on a narrow screen a part of it: after what there is to see, but first where all one can do is leave an address
  const side = (
    <aside className="store-show-side">
      <div className="card pad stack" style={{ gap: 18 }}>
        <div className="stack" style={{ gap: 4 }}>
          <FromPrice run={run} className="store-side-price" />
          <span className="muted small">{run.state === 'soon' ? t('run.opens', { date: date(run.starts_on, 'long') }) : t('run.until', { date: date(run.ends_on, 'long') })}</span>
        </div>
        {run.coming ? <ComingSoon run={run} /> : canBook ? (
          <Link to={`/e/${run.slug}/book`} first={pressed} className="btn primary big block store-side-book">{t('show.book')}</Link>
        ) : (
          <p className="note">{run.state === 'ended' ? t('show.ended') : t('show.paused')}</p>
        )}
        <hr className="store-rule" />
        <div className="stack" style={{ gap: 8 }}>
          <span className="eyebrow">{t('show.hours')}</span>
          <dl className="store-hours">
            {hoursByDay(run.weekly).map(g => {
              const isToday = ORDER.indexOf(todayKey) >= ORDER.indexOf(g.from) && ORDER.indexOf(todayKey) <= ORDER.indexOf(g.to)
              return (
                <div key={g.from} className={isToday ? 'today' : ''}>
                  <dt>{weekdayLong(DAY_INDEX[g.from], locale)}{g.to !== g.from ? ` – ${weekdayLong(DAY_INDEX[g.to], locale)}` : ''}</dt>
                  <dd className={g.hours.length ? 'num' : undefined}>{g.hours.length ? g.hours.map(([a, b]) => `${time(a)} – ${time(b)}`).join(', ') : t('show.closed')}</dd>
                </div>
              )
            })}
          </dl>
        </div>
        <div className="stack" style={{ gap: 8 }}>
          <span className="eyebrow">{t('show.where')}</span>
          <p>{run.venue.name}</p>
          <p className="muted small">{run.venue.address}</p>
        </div>
        <div className="stack" style={{ gap: 8 }}>
          <span className="eyebrow">{t('show.needToKnow')}</span>
          <Fact icon="users">{tl(run.ages)}</Fact>
          <Fact icon="clock">{t('show.duration', { minutes: run.duration_minutes })}</Fact>
          <Fact icon="refresh">{run.reschedule_cutoff_hours == null ? t('show.moveStaff') : n('show.move', run.reschedule_cutoff_hours)}</Fact>
        </div>
      </div>
    </aside>
  )
  return (
    <article className="store-show" style={tint(run.tint)}>
      <section className="store-hero show">
        <div className="store-hero-pic"><Picture src={run.art.hero} tall={run.art.tall} eager /></div>
        <div className="wrap store-hero-in">
          <BackLink to="/">{t('show.all')}</BackLink>
          <div className="row wrapping" style={{ gap: 8 }}>
            {run.state === 'soon' ? <Badge tone="warn">{t('run.opens', { date: date(run.starts_on, 'medium') })}</Badge> : null}
            {run.state === 'ended' ? <Badge tone="off">{t('run.ended')}</Badge> : null}
            {run.coming ? <Badge tone="warn">{t('soon.badge')}</Badge> : !run.on_sale ? <Badge tone="off">{t('run.paused')}</Badge> : null}
          </div>
          <Title>{run.name}</Title>
          <p className="store-hero-tag">{tl(run.tagline)}</p>
          <div className="store-facts">
            <Fact icon="pin">{run.venue.name} · {run.venue.city}</Fact>
            <Fact icon="calendar">{date(run.starts_on, 'medium')} – {date(run.ends_on, 'medium')}</Fact>
            <Fact icon="clock">{t('show.duration', { minutes: run.duration_minutes })}</Fact>
            <Example run={run} />
          </div>
        </div>
      </section>

      <div className="wrap store-show-cols">
        {run.coming ? side : null}
        <div className="store-show-main">
          <section className="store-block">
            <h2>{t('show.about')}</h2>
            {tl(run.description).split(/\n{2,}/).map((p, i) => <p key={i} className="store-prose">{p}</p>)}
          </section>

          {run.highlights.length ? (
            <section className="store-block">
              <h2>{t('show.highlights')}</h2>
              <ul className="store-ticks">{run.highlights.map((h, i) => <li key={i}><Icon name="check" size={18} />{tl(h)}</li>)}</ul>
            </section>
          ) : null}

        </div>

        {run.coming ? null : side}

        <div className="store-show-main rest">
          {run.coming ? null : <section className="store-block" id="prices">
            <h2>{t('show.tickets')}</h2>
            <div className="store-prices">
              {run.tickets.map(ty => {
                const [low, high] = priceRange(ty)
                return (
                  <div key={ty.id} className="store-price">
                    <div className="grow">
                      <div className="row wrapping" style={{ gap: '4px 8px' }}>
                        <span className="strong">{tl(ty.name)}</span>
                        {ty.access !== 'timed' ? <Badge line><Icon name={ACCESS_ICON[ty.access]} size={13} />{t(ty.access === 'day' ? 'access.day' : 'access.open')}</Badge> : null}
                      </div>
                      {ty.description ? <p className="muted small">{tl(ty.description)}</p> : null}
                      <ComesWith includes={ty.includes} />
                    </div>
                    <span className="strong num keep-line">{low === high ? m(low) : t('common.from', { price: m(low) })}</span>
                  </div>
                )
              })}
            </div>
            <p className="faint small">
              {run.tickets.some(ty => ty.weekend_price != null || ty.peak_price != null) ? <>{t('show.priceVaries')} </> : null}
              {run.fee.per_ticket > 0 ? <>{run.fee.display === 'added' ? tx('show.feeAdded', { fee: <Num>{m(run.fee.per_ticket)}</Num> }) : t('show.feeIncluded')} </> : null}
              {run.tax.mode === 'added' ? t('show.taxAdded', { label: tl(run.tax.label), rate }) : run.tax.mode === 'included' ? t('show.taxIncluded', { label: tl(run.tax.label) }) : null}
            </p>
          </section>}

          {run.addons.length ? (
            <section className="store-block">
              <h2>{t('show.extras')}</h2>
              <div className="store-prices">
                {[...photo, ...others].map(a => (
                  <div key={a.id} className="store-price">
                    <span className="store-price-icon"><Icon name={a.kind === 'photo_package' ? 'camera' : 'plus'} size={20} /></span>
                    <div className="grow">
                      <span className="strong">{tl(a.name)}</span>
                      <p className="muted small">{tl(a.description)}</p>
                    </div>
                    <span className="strong num keep-line">{m(a.price)}</span>
                  </div>
                ))}
              </div>
              <p className="faint small">{t('show.extrasNote')}</p>
            </section>
          ) : null}

          {run.good_to_know.length ? (
            <section className="store-block">
              <h2>{t('show.goodToKnow')}</h2>
              <ul className="store-ticks plain">{run.good_to_know.map((g, i) => <li key={i}><Icon name="info" size={18} />{tl(g)}</li>)}</ul>
            </section>
          ) : null}

          {run.faq.length ? (
            <section className="store-block">
              <h2>{t('show.faq')}</h2>
              <div className="store-faq">
                {run.faq.map((f, i) => (
                  <details key={i}>
                    <summary>{tl(f.q)}<Icon name="chevron-down" size={18} /></summary>
                    <p className="muted">{tl(f.a)}</p>
                  </details>
                ))}
              </div>
            </section>
          ) : null}

          {run.programmes.length ? (
            <section className="store-block" id="groups">
              <h2>{t('show.groups')}</h2>
              <div className="store-prices">
                {run.programmes.map(p => (
                  <div key={p.id} className="store-price">
                    <span className="store-price-icon"><Icon name={p.kind === 'school' ? 'building' : 'users'} size={20} /></span>
                    <div className="grow">
                      <span className="strong">{tl(p.name)}</span>
                      <p className="muted small">{tl(p.description)}</p>
                      <p className="faint small">{tx('show.groupTerms', { price: <Num>{m(p.price_per_head)}</Num>, min: p.min_size })}</p>
                    </div>
                  </div>
                ))}
              </div>
              <div><Link to={`/e/${run.slug}/groups`} className="btn ghost">{t('show.groupAsk')}</Link></div>
            </section>
          ) : null}

          {run.voucher ? (
            <section className="store-block">
              <h2>{t('show.gift')}</h2>
              <Link to={`/e/${run.slug}/gift`} className="store-giftcard">
                <Picture src={run.art.voucher} />
                <div className="store-giftcard-in">
                  <span className="eyebrow">{t('gift.voucher')}</span>
                  <span className="store-giftcard-title">{tl(run.voucher.title)}</span>
                  <span className="muted small">{tl(run.voucher.blurb)}</span>
                </div>
              </Link>
            </section>
          ) : null}
        </div>

      </div>

      {canBook ? (
        <div className="store-bar no-print">
          <div className="store-bar-in">
            <div className="stack" style={{ gap: 0 }}>
              <FromPrice run={run} className="strong" />
              <span className="faint tiny">{run.venue.city}</span>
            </div>
            <Link to={`/e/${run.slug}/book`} first={pressed} className="btn primary">{t('show.book')}</Link>
          </div>
        </div>
      ) : null}
    </article>
  )
}
