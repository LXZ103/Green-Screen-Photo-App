import { useEffect, useMemo, useState } from 'react'
import type { RunCard, ShowCard } from '../../shared/api'
import { api } from '../lib/api'
import { useLoad } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { Link } from '../lib/router'
import { Badge, Failed, Icon, Segmented, Select } from '../ui/kit'
import { cheapest, useCityNames } from './Cities'
import { Example, Fact, FromPrice, Loading, Message, mixed, Picture, RunDates, tint, Title, useErrorText, useTitle } from './parts'

type When = 'all' | 'open' | 'soon'
/** a show that is not on sale yet is coming, whatever its dates say */
const isSoon = (r: RunCard): boolean => r.coming || r.state === 'soon'
const isOpen = (r: RunCard): boolean => r.can_buy && r.state === 'open'
/** a place in the choice "where": a country, or one city in it */
const inPlace = (r: RunCard, place: string): boolean => !place || place === r.venue.country || place === placeOf(r)
const placeOf = (r: RunCard): string => `${r.venue.country} ${r.venue.city}`

/** the front page as the guest left it. With the back button it stands there at once, so the browser finds the place again */
const left: { shows?: ShowCard[]; when: When; place: string } = { when: 'all', place: '' }

export default function Home() {
  const { t, tl, locale } = useI18n()
  const errorText = useErrorText()
  const load = useLoad(() => api.get<ShowCard[]>('/api/shows'), []), shows = { ...load, data: load.data ?? left.shows }
  const [when, setWhen] = useState<When>(left.when)
  const [chosen, setPlace] = useState(left.place)
  useEffect(() => { Object.assign(left, { shows: shows.data, when, place: chosen }) }, [shows.data, when, chosen])
  useTitle(undefined)
  const countries = useMemo(() => {
    const names = new Intl.DisplayNames([locale], { type: 'region' }), found = new Map<string, Map<string, string>>()
    for (const c of (shows.data ?? []).flatMap(s => s.cities)) found.set(c.venue.country, (found.get(c.venue.country) ?? new Map()).set(placeOf(c), c.venue.city))
    return [...found].map(([code, cities]) => ({ code, name: names.of(code) ?? code, cities: [...cities].sort((a, b) => a[1].localeCompare(b[1], locale)) })).sort((a, b) => a.name.localeCompare(b.name, locale))
  }, [shows.data, locale])

  if (shows.error && !shows.data) return <Failed error={new Error(errorText(shows.error))} retry={shows.reload} label={t('common.tryAgain')} />
  if (!shows.data) return <Loading />
  const all = shows.data, cities = all.flatMap(s => s.cities)
  if (!all.length) return <Message icon="calendar" title={t('home.none')}><p className="muted">{t('home.noneText')}</p></Message>

  const feature = all.find(s => s.cities.some(isOpen)) ?? all.find(s => s.cities.some(c => c.can_buy)) ?? all[0], open = feature.cities.filter(isOpen), lowest = cheapest(feature.cities)
  // a place that is no longer in the list counts as none
  const place = countries.some(c => (chosen === c.code && c.cities.length > 1) || c.cities.some(([value]) => value === chosen)) ? chosen : ''
  const shown = all.map(show => ({ show, cities: show.cities.filter(c => (when === 'all' || (when === 'soon' ? isSoon(c) : !isSoon(c))) && inPlace(c, place)) })).filter(s => s.cities.length)
  /** the show's page, where the city is chosen. A guest who has named the place, or has no choice, is taken to the city */
  const to = (show: ShowCard, fit: RunCard[]): string => `/e/${fit.length === 1 && (place || show.cities.length === 1) ? fit[0].slug : show.slug}`
  const anySoon = cities.some(isSoon)
  const letters = mixed(cities)

  return (
    <>
      <section className="store-hero" style={tint(feature.tint)}>
        <div className="store-hero-pic"><Picture src={feature.art.hero} tall={feature.art.tall} eager /></div>
        <div className="wrap store-hero-in">
          <span className="eyebrow">{open.length ? <NowIn cities={open} /> : t('home.soonIn', { city: (feature.cities.find(c => c.can_buy || c.coming) ?? feature.cities[0]).venue.city })}</span>
          <Title>{feature.name}</Title>
          <p className="store-hero-tag">{tl(feature.tagline)}</p>
          <Example run={feature} />
          <div className="row wrapping" style={{ gap: 14 }}>
            <Link to={`/e/${feature.cities.length === 1 ? feature.cities[0].slug : feature.slug}`} className="btn primary big">{feature.cities.some(c => c.can_buy) ? t('home.getTickets') : t('paid.about', { name: feature.short })}</Link>
            {lowest ? <FromPrice run={lowest} letters={letters} className="store-hero-price" /> : null}
          </div>
        </div>
      </section>

      <section className="wrap store-section" id="exhibitions">
        <div className="store-section-head">
          <h2>{t('home.all')}</h2>
          <div className="row wrapping" style={{ gap: 10 }}>
            {anySoon ? (
              <Segmented<When> label={t('home.filter')} value={when} onChange={setWhen}
                options={[{ value: 'all', label: t('home.showAll') }, { value: 'open', label: t('home.showOpen') }, { value: 'soon', label: t('home.showSoon') }]} />
            ) : null}
            {countries.length > 1 || countries[0].cities.length > 1 ? (
              <Select className="small store-where" aria-label={t('home.where')} value={place} onChange={e => setPlace(e.target.value)}>
                <option value="">{t('home.everywhere')}</option>
                {countries.map(c => (
                  <optgroup key={c.code} label={c.name}>
                    {c.cities.length > 1 ? <option value={c.code}>{t('home.wholeCountry', { country: c.name })}</option> : null}
                    {c.cities.map(([value, city]) => <option key={value} value={value}>{city}</option>)}
                  </optgroup>
                ))}
              </Select>
            ) : null}
          </div>
        </div>
        {shown.length ? (
          <div className="store-grid">{shown.map(s => <ShowTile key={s.show.slug} {...s} to={to(s.show, s.cities)} letters={letters} />)}</div>
        ) : (
          <p className="muted store-empty">{t('home.nothingHere')}</p>
        )}
      </section>

      <section className="wrap store-section">
        <div className="store-bands">
          <Link to="/gift" className="store-band">
            <Icon name="gift" size={30} />
            <div className="stack" style={{ gap: 4 }}>
              <h3>{t('home.giftTitle')}</h3>
              <p className="muted">{t('home.giftText')}</p>
            </div>
            <Icon name="arrow-right" />
          </Link>
          <a href="#exhibitions" className="store-band">
            <Icon name="users" size={30} />
            <div className="stack" style={{ gap: 4 }}>
              <h3>{t('home.groupsTitle')}</h3>
              <p className="muted">{t('home.groupsText')}</p>
            </div>
            <Icon name="arrow-right" />
          </a>
          <Link to="/find" className="store-band">
            <Icon name="ticket" size={30} />
            <div className="stack" style={{ gap: 4 }}>
              <h3>{t('home.findTitle')}</h3>
              <p className="muted">{t('home.findText')}</p>
            </div>
            <Icon name="arrow-right" />
          </Link>
        </div>
      </section>
    </>
  )
}

/** one card for a show. cities: those of it that fit what the guest is looking for, the most important one first */
function ShowTile({ show, cities, to, letters }: { show: ShowCard; cities: RunCard[]; to: string; letters: boolean }) {
  const { t, tl, date } = useI18n(), names = useCityNames()
  const first = cities[0], open = cities.filter(isOpen), lowest = cheapest(cities)
  return (
    <Link to={to} className="store-tile" style={tint(show.tint)}>
      <div className="store-tile-pic">
        <Picture src={show.art.card} />
        {open.length ? null : <span className="store-tile-flag">
          {first.coming ? <Badge tone="warn">{t('soon.badge')}</Badge> : !first.can_buy ? <Badge tone="off">{t('run.paused')}</Badge> : <Badge tone="warn">{t('run.opens', { date: date(first.starts_on, 'short') })}</Badge>}
        </span>}
      </div>
      <div className="store-tile-body">
        <h3>{show.name}</h3>
        <p className="muted small store-clamp">{tl(show.tagline)}</p>
        <div className="store-tile-meta">
          <Fact icon="pin">{names(cities)}</Fact>
          <Fact icon="calendar">{cities.length > 1 && open.length ? <NowIn cities={open} /> : <>{cities.length > 1 ? `${first.venue.city}: ` : ''}<RunDates run={first} /></>}</Fact>
        </div>
        <div className="store-tile-foot">
          {lowest ? <FromPrice run={lowest} letters={letters} className="strong" /> : null}
          {show.is_example ? <Badge line>{t('run.example')}</Badge> : null}
          <span className="store-tile-go" aria-hidden="true"><Icon name="arrow-right" size={18} /></span>
        </div>
      </div>
    </Link>
  )
}
function NowIn({ cities }: { cities: RunCard[] }) {
  const { t } = useI18n(), names = [...new Set(cities.map(c => c.venue.city))]   // two halls in one city are one city
  return <>{names.length > 1 ? t('home.nowMany', { n: names.length }) : t('home.nowIn', { city: names[0] })}</>
}
