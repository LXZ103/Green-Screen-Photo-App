import { useEffect, useRef } from 'react'
import type { RunCard, RunDetail, TicketTypeView, Weekday } from '../../shared/api'
import { weekdayLong, wholeAddress } from '../../shared/format'
import { useI18n } from '../lib/i18n'
import { Link, navigate } from '../lib/router'
import { Badge, Button, Failed, Icon } from '../ui/kit'
import { showOpened } from './arrival'
import { cheapest, CityChoice, toCities, useCityNames, useShow } from './Cities'
import { ComingSoon } from './ComingSoon'
import { ACCESS_ICON, BackLink, ComesWith, Example, Fact, FromPrice, Loading, Message, Num, Picture, RunDates, tint, Title, useErrorText, useTitle } from './parts'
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

/** the page of a show with all its cities. With several of them a guest chooses one, and the address says which: it can be opened, sent on and printed */
export default function Exhibition({ slug }: { slug: string }) {
  const { t, tx, n, tl, money, date, time, locale, suggest } = useI18n()
  const errorText = useErrorText(), names = useCityNames()
  const load = useShow(slug)
  // a city that has ended is in the answer only while the address names it. Once on the screen it stays there: nothing jumps, and the keyboard keeps its place, when the guest goes on to another one
  const over = useRef<RunCard[]>([])
  const cities = load.data ? [...load.data.cities, ...over.current.filter(o => o.exhibition === load.data!.slug && !load.data!.cities.some(c => c.slug === o.slug))] : []
  over.current = cities.filter(c => c.state === 'ended')
  // while another city of it is on its way the show stays on the screen
  const show = load.data && (load.data.slug === slug || cities.some(c => c.slug === slug)) ? load.data : undefined
  const several = cities.length > 1
  /** the city this is about, undefined while the guest has not chosen one · all about it, a moment later */
  const city = cities.find(c => c.slug === slug) ?? (several ? undefined : cities[0])
  const run = city && show?.chosen?.slug === city.slug ? show.chosen : undefined
  useTitle(show ? (several && city ? `${show.name} · ${city.venue.city}` : show.name) : load.error ? undefined : null)
  // as long as no city is chosen, what holds for all of them holds here
  const languages = [...new Set((city ? [city] : cities).map(c => c.locale))], language = languages.length === 1 ? languages[0] : undefined
  useEffect(() => { if (language) suggest(language) }, [language, suggest])
  // the first time this city, or the show without one, is on the screen, not when the same one is loaded again
  const seen = useRef(new Set<string>()), about = city?.slug ?? show?.slug
  useEffect(() => {
    if (!show || !about) return
    showOpened(about, ...(city ? [city] : cities).map(c => c.venue.country))
    if (city && !seen.current.has(about)) { seen.current.add(about); showSeen(city) }
  }, [about])   // eslint-disable-line react-hooks/exhaustive-deps

  // not found, also when staff took it off the site while the page was open: what is still on the screen can be bought no more
  if (load.error && (!show || load.error.status === 404)) {
    if (load.error.status === 404) return <Message icon="search" title={t('missing.exhibition')}><Link to="/" className="btn">{t('missing.home')}</Link></Message>
    return <Failed error={new Error(errorText(load.error))} retry={load.reload} label={t('common.tryAgain')} />
  }
  if (!show) return <Loading />

  const lowest = cheapest(city ? [city] : cities)
  // the cities the lowest price stands for: one that is only coming sells nothing yet
  const selling = cities.filter(c => c.can_buy), inCities = [...new Set((selling.length ? selling : cities).map(c => c.venue.city))]
  /** the trackers hear that somebody wants to book, before this page is left */
  const pressed = city && (() => bookPressed(city))
  const book = city && t(several ? 'city.book' : 'show.book', { city: city.venue.city })
  const m = (amount: number) => money(amount, run?.currency ?? '', run?.venue.country)
  const rate = `${Number(((run?.tax.rate_bps ?? 0) / 100).toFixed(3))}%`
  // before the first day and after the last one today's hours are nobody's
  const todayKey = run?.state === 'open' && ORDER[(new Date(`${run.today}T00:00:00Z`).getUTCDay() + 6) % 7]
  const photo = run?.addons.filter(a => a.kind === 'photo_package') ?? []
  const others = run?.addons.filter(a => a.kind !== 'photo_package') ?? []

  // beside the page, or on a narrow screen a part of it: after what there is to see, but first where nothing can be bought, so that a guest who has just chosen that city reads why
  const sideFirst = !!city && (city.coming || (several && !city.can_buy))
  const side = (
    <aside className="store-show-side">
      <div className="card pad stack" style={{ gap: 18 }}>
        {city ? (
          <div className="stack" style={{ gap: 4 }}>
            {several ? <span className="eyebrow store-city-over">{city.venue.city}</span> : null}
            {several && !city.can_buy ? null : <FromPrice run={city} className="store-side-price" />}
            {city.state === 'ended' ? null : <span className="muted small">{city.state === 'soon' ? t('run.opens', { date: date(city.starts_on, 'long') }) : t('run.until', { date: date(city.ends_on, 'long') })}</span>}
            {/* the show says it above only when every city of it is an example. Beside a real one, the invented city says it for itself, as its booking and the preview of its link do */}
            {show.is_example ? null : <Example run={city} />}
          </div>
        ) : lowest ? <FromPrice run={lowest} className="store-side-price" /> : null}
        {!city ? <Button variant="primary" size="big" block className="store-side-book" onClick={toCities}>{t('city.choose')}</Button>
          : city.coming ? <ComingSoon key={city.slug} run={city} city={several ? city.venue.city : undefined} />
          : city.can_buy ? <Link to={`/e/${city.slug}/book`} first={pressed} className="btn primary big block store-side-book store-bar-long">{book}</Link>
          : several ? (
            <>
              <p className="note">{t(city.state === 'ended' ? 'city.ended' : 'city.paused', { city: city.venue.city })}</p>
              <Button block onClick={toCities}>{t('city.others')}</Button>
            </>
          ) : <p className="note">{city.state === 'ended' ? t('show.ended') : t('show.paused')}</p>}
        <hr className="store-rule" />
        {run ? <>
        <div className="stack" style={{ gap: 8 }}>
          <span className="eyebrow">{t('show.hours')}</span>
          <dl className="store-hours">
            {hoursByDay(run.weekly).map(g => {
              const isToday = !!todayKey && ORDER.indexOf(todayKey) >= ORDER.indexOf(g.from) && ORDER.indexOf(todayKey) <= ORDER.indexOf(g.to)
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
          <p className="muted small">{wholeAddress(run.venue)}</p>
        </div>
        </> : !city ? null : load.error ? <Failed error={new Error(errorText(load.error))} retry={load.reload} label={t('common.tryAgain')} /> : <Loading />}
        <div className="stack" style={{ gap: 8 }}>
          <span className="eyebrow">{t('show.needToKnow')}</span>
          <Fact icon="users">{tl(show.ages)}</Fact>
          <Fact icon="clock">{t('show.duration', { minutes: show.duration_minutes })}</Fact>
          {run ? <Fact icon="refresh">{run.reschedule_cutoff_hours == null ? t('show.moveStaff') : n('show.move', run.reschedule_cutoff_hours)}</Fact> : null}
        </div>
      </div>
    </aside>
  )
  return (
    <article className="store-show" style={tint(show.tint)}>
      <section className="store-hero show">
        <div className="store-hero-pic"><Picture src={show.art.hero} tall={show.art.tall} eager /></div>
        <div className="wrap store-hero-in">
          <BackLink to="/">{t('show.all')}</BackLink>
          {city && !several ? (
            <div className="row wrapping" style={{ gap: 8 }}>
              {city.state === 'soon' ? <Badge tone="warn">{t('run.opens', { date: date(city.starts_on, 'medium') })}</Badge> : null}
              {city.state === 'ended' ? <Badge tone="off">{t('run.ended')}</Badge> : null}
              {city.coming ? <Badge tone="warn">{t('soon.badge')}</Badge> : !city.on_sale ? <Badge tone="off">{t('run.paused')}</Badge> : null}
            </div>
          ) : null}
          <Title>{show.name}</Title>
          <p className="store-hero-tag">{tl(show.tagline)}</p>
          {/* with several cities the same whichever is chosen: what counts in one stands in the choice below, and nothing moves under the guest's finger */}
          <div className="store-facts">
            {city && !several ? <>
              <Fact icon="pin">{city.venue.name} · {city.venue.city}</Fact>
              <Fact icon="calendar">{date(city.starts_on, 'medium')} – {date(city.ends_on, 'medium')}</Fact>
            </> : <Fact icon="pin">{names(cities.filter(c => c.state !== 'ended'))}</Fact>}
            <Fact icon="clock">{t('show.duration', { minutes: show.duration_minutes })}</Fact>
            <Example run={show} />
          </div>
        </div>
      </section>

      {several ? <CityChoice cities={cities} chosen={city?.slug} onChoose={c => navigate(`/e/${c.slug}`, { replace: true, keepScroll: true })} /> : null}

      <div className="wrap store-show-cols">
        {sideFirst ? side : null}
        <div className="store-show-main">
          <section className="store-block">
            <h2>{t('show.about')}</h2>
            {tl(show.description).split(/\n{2,}/).map((p, i) => <p key={i} className="store-prose">{p}</p>)}
          </section>

          {show.highlights.length ? (
            <section className="store-block">
              <h2>{t('show.highlights')}</h2>
              <ul className="store-ticks">{show.highlights.map((h, i) => <li key={i}><Icon name="check" size={18} />{tl(h)}</li>)}</ul>
            </section>
          ) : null}

        </div>

        {sideFirst ? null : side}

        <div className="store-show-main rest">
          {!run || run.coming ? null : <section className="store-block" id="prices">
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

          {run?.addons.length ? (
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

          {show.good_to_know.length ? (
            <section className="store-block">
              <h2>{t('show.goodToKnow')}</h2>
              <ul className="store-ticks plain">{show.good_to_know.map((g, i) => <li key={i}><Icon name="info" size={18} />{tl(g)}</li>)}</ul>
            </section>
          ) : null}

          {show.faq.length ? (
            <section className="store-block">
              <h2>{t('show.faq')}</h2>
              <div className="store-faq">
                {show.faq.map((f, i) => (
                  <details key={i}>
                    <summary>{tl(f.q)}<Icon name="chevron-down" size={18} /></summary>
                    <p className="muted">{tl(f.a)}</p>
                  </details>
                ))}
              </div>
            </section>
          ) : null}

          {run?.can_buy && run.programmes.length ? (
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

          {run?.can_buy && run.voucher ? (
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

      {!city || city.can_buy ? (
        <div className="store-bar no-print">
          <div className="store-bar-in">
            <div className="stack" style={{ gap: 0 }}>
              {lowest ? <FromPrice run={lowest} className="strong" /> : null}
              <span className="faint tiny">{!city ? (inCities.length > 1 ? t('city.many', { n: inCities.length }) : inCities[0]) : several ? <RunDates run={city} /> : city.venue.city}</span>
            </div>
            {city ? <Link to={`/e/${city.slug}/book`} first={pressed} className={`btn primary${several ? ' store-bar-long' : ''}`}>{book}</Link>
              : <Button variant="primary" onClick={toCities}>{t('city.choose')}</Button>}
          </div>
        </div>
      ) : null}
    </article>
  )
}
