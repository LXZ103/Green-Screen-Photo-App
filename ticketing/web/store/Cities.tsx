import { useEffect, useMemo } from 'react'
import type { RunCard, RunDetail, ShowDetail } from '../../shared/api'
import { api } from '../lib/api'
import { useLoad } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { Link, navigate } from '../lib/router'
import { Icon } from '../ui/kit'
import { Fact, FromPrice, Message, mixed, moveInGroup } from './parts'
import './cities.css'

// A show has one page, and it can be in several cities. Which one the guest means is never decided for them: they choose, and from there on the city stays in sight.

/** a show by its own address, or by the address of one of its cities */
export const useShow = (slug: string) => useLoad(() => api.get<ShowDetail>(`/api/shows/${encodeURIComponent(slug)}`), [slug])

/**
 * the city whose tickets, gift voucher or group visit an address is about. One that names only the show goes on to its one city, or to the show's page, where the city is chosen.
 * several: there is another city to go to
 */
export function useCity(slug: string, page: 'book' | 'gift' | 'groups') {
  const load = useShow(slug), show = load.data, chosen = show?.chosen
  const to = !show ? null : !chosen ? `/e/${show.slug}` : chosen.slug !== slug ? `/e/${chosen.slug}/${page}` : null
  useEffect(() => { if (to) navigate(to + location.search, { replace: true }) }, [to])
  return { ...load, run: to || !chosen ? undefined : chosen as RunDetail, several: (show?.cities.length ?? 0) > 1 }
}

/** the city with the lowest price, when all of them that sell have one currency: amounts in different ones cannot be compared */
export function cheapest(cities: RunCard[]): RunCard | null {
  const on = cities.filter(c => c.can_buy && c.from_price != null)
  return on.length && !mixed(on) ? on.reduce((a, b) => (b.from_price! < a.from_price! ? b : a)) : null
}

/** "houston · denver", and from four on "houston, denver and 3 more" */
export function useCityNames(): (cities: RunCard[]) => string {
  const { t, locale } = useI18n()
  return cities => {
    const names = [...new Set(cities.map(c => c.venue.city))]
    if (names.length < 4) return names.join(' · ')
    return new Intl.ListFormat(locale === 'en' ? 'en-GB' : locale).format([...names.slice(0, 2), t('city.more', { n: names.length - 2 })])
  }
}

/** what counts in a city right now */
function useSays(): (c: RunCard) => string {
  const { t, date } = useI18n()
  return c => c.state === 'ended' ? t('city.over') : c.coming ? (c.state === 'soon' ? t('city.coming', { date: date(c.starts_on, 'medium') }) : t('soon.badge')) : !c.can_buy ? t('run.paused')
    : c.state === 'soon' ? t('run.opens', { date: date(c.starts_on, 'medium') }) : t('city.now', { date: date(c.ends_on, 'medium') })
}

/** the choice itself: a group of radio buttons in which nothing is chosen before the guest has done so */
export function CityChoice({ cities, chosen, onChoose }: { cities: RunCard[]; chosen: string | undefined; onChoose: (city: RunCard) => void }) {
  const { t, locale } = useI18n(), says = useSays()
  const countries = useMemo(() => new Intl.DisplayNames([locale], { type: 'region' }), [locale])
  const letters = mixed(cities.filter(c => c.can_buy))
  return (
    <section className="wrap store-cities">
      <h2 id="city-title">{t('city.choose')}</h2>
      <div id="cities" className="store-city-grid" role="radiogroup" aria-labelledby="city-title" onKeyDown={moveInGroup}>
        {cities.map((c, i) => (
          <button key={c.slug} type="button" role="radio" aria-checked={c.slug === chosen} tabIndex={(chosen ? c.slug === chosen : i === 0) ? 0 : -1} className="store-city" onClick={() => onChoose(c)}>
            <span className="store-city-mark" aria-hidden="true">{c.slug === chosen ? <Icon name="check" size={16} /> : null}</span>
            <span className="store-city-text">
              <span className="store-city-top">
                <span className="store-city-name">{c.venue.city} </span>
                {c.can_buy ? <FromPrice run={c} letters={letters} className="store-city-price" /> : null}
              </span>
              <span className="muted small">{[c.venue.region === c.venue.city ? null : c.venue.region, countries.of(c.venue.country)].filter(Boolean).join(', ')} </span>
              <span className="muted small">{c.venue.name} </span>
              <span className={`small store-city-says ${c.can_buy ? c.state : ''}`}>{says(c)}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  )
}
/** brings a guest who pressed "choose your city" further down to the choice, and the keyboard with them */
export function toCities(): void {
  const group = document.getElementById('cities')
  group?.querySelector<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true })
  group?.parentElement?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
}

/** where the guest is buying, on every step of it, and the way to another city */
export function CityLine({ run, several }: { run: RunCard; several?: boolean }) {
  const { t } = useI18n()
  return (
    <div className="store-city-line small">
      <Fact icon="pin"><span><span className="strong">{run.venue.city}</span> · {run.venue.name}</span></Fact>
      {several ? <Link to={`/e/${run.exhibition}`} className="store-city-other">{t('city.another')}</Link> : null}
    </div>
  )
}

/** the address of a city where nothing can be bought: why, and the way on */
export function NotHere({ run, several }: { run: RunCard; several: boolean }) {
  const { t, date } = useI18n(), city = run.venue.city, ended = run.state === 'ended'
  return (
    <Message icon="calendar" title={t(ended ? 'city.ended' : run.coming ? 'city.later' : 'city.paused', { city })}>
      <p className="muted">{run.name}{run.state === 'soon' ? ` · ${t('run.opens', { date: date(run.starts_on, 'long') })}` : ''}</p>
      {several && ended ? null : <Link to={`/e/${run.slug}`} className="btn">{t('paid.about', { name: several ? `${run.short} · ${city}` : run.short })}</Link>}
      {several ? <Link to={`/e/${run.exhibition}`} className="btn">{t('city.others')}</Link> : null}
    </Message>
  )
}
/** what the server says to a page that was open since before the sale was stopped. Then what counts now is loaded, and the page says it */
export const saleStopped = (e: unknown): boolean => ['not_on_sale', 'past', 'not_found'].includes((e as { code?: string } | null)?.code ?? '')
