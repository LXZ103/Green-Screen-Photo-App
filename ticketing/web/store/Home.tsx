import { useEffect, useMemo, useState } from 'react'
import type { RunCard } from '../../shared/api'
import { api } from '../lib/api'
import { useLoad } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { Link } from '../lib/router'
import { Badge, Failed, Icon, Segmented, Select } from '../ui/kit'
import { Example, Fact, FromPrice, Loading, Message, mixed, Picture, RunDates, tint, Title, useErrorText, useTitle } from './parts'

type Show = 'all' | 'open' | 'soon'
/** a show that is not on sale yet is coming, whatever its dates say */
const isSoon = (r: RunCard): boolean => r.coming || r.state === 'soon'

/** the front page as the guest left it. With the back button it stands there at once, so the browser finds the place again */
const left: { runs?: RunCard[]; show: Show; country: string } = { show: 'all', country: '' }

export default function Home() {
  const { t, tl, locale } = useI18n()
  const errorText = useErrorText()
  const load = useLoad(() => api.get<RunCard[]>('/api/runs'), []), runs = { ...load, data: load.data ?? left.runs }
  const [show, setShow] = useState<Show>(left.show)
  const [country, setCountry] = useState(left.country)
  useEffect(() => { Object.assign(left, { runs: runs.data, show, country }) }, [runs.data, show, country])
  useTitle(undefined)
  const places = useMemo(() => {
    const names = new Intl.DisplayNames([locale], { type: 'region' })
    const codes = [...new Set((runs.data ?? []).map(r => r.venue.country))]
    return codes.map(code => ({ code, name: names.of(code) ?? code })).sort((a, b) => a.name.localeCompare(b.name, locale))
  }, [runs.data, locale])

  if (runs.error && !runs.data) return <Failed error={new Error(errorText(runs.error))} retry={runs.reload} label={t('common.tryAgain')} />
  if (!runs.data) return <Loading />
  const all = runs.data
  if (!all.length) return <Message icon="calendar" title={t('home.none')}><p className="muted">{t('home.noneText')}</p></Message>

  const feature = all[0]
  const shown = all.filter(r => (show === 'all' || isSoon(r) === (show === 'soon')) && (!country || r.venue.country === country))
  const anySoon = all.some(isSoon)
  const letters = mixed(all)

  return (
    <>
      <section className="store-hero" style={tint(feature.tint)}>
        <div className="store-hero-pic"><Picture src={feature.art.hero} tall={feature.art.tall} eager /></div>
        <div className="wrap store-hero-in">
          <span className="eyebrow">{isSoon(feature) ? t('home.soonIn', { city: feature.venue.city }) : t('home.nowIn', { city: feature.venue.city })}</span>
          <Title>{feature.name}</Title>
          <p className="store-hero-tag">{tl(feature.tagline)}</p>
          <Example run={feature} />
          <div className="row wrapping" style={{ gap: 14 }}>
            <Link to={`/e/${feature.slug}`} className="btn primary big">{feature.coming ? t('paid.about', { name: feature.short }) : t('home.getTickets')}</Link>
            <FromPrice run={feature} letters={letters} className="store-hero-price" />
          </div>
        </div>
      </section>

      <section className="wrap store-section" id="exhibitions">
        <div className="store-section-head">
          <h2>{t('home.all')}</h2>
          <div className="row wrapping" style={{ gap: 10 }}>
            {anySoon ? (
              <Segmented<Show> label={t('home.filter')} value={show} onChange={setShow}
                options={[{ value: 'all', label: t('home.showAll') }, { value: 'open', label: t('home.showOpen') }, { value: 'soon', label: t('home.showSoon') }]} />
            ) : null}
            {places.length > 1 ? (
              <Select className="small store-where" aria-label={t('home.where')} value={country} onChange={e => setCountry(e.target.value)}>
                <option value="">{t('home.everywhere')}</option>
                {places.map(p => <option key={p.code} value={p.code}>{p.name}</option>)}
              </Select>
            ) : null}
          </div>
        </div>
        {shown.length ? (
          <div className="store-grid">{shown.map(r => <RunTile key={r.slug} run={r} letters={letters} />)}</div>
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

export function RunTile({ run, letters }: { run: RunCard; letters: boolean }) {
  const { t, tl, date } = useI18n()
  return (
    <Link to={`/e/${run.slug}`} className="store-tile" style={tint(run.tint)}>
      <div className="store-tile-pic">
        <Picture src={run.art.card} />
        {run.coming ? <span className="store-tile-flag"><Badge tone="warn">{t('soon.badge')}</Badge></span>
          : run.state === 'soon' ? <span className="store-tile-flag"><Badge tone="warn">{t('run.opens', { date: date(run.starts_on, 'short') })}</Badge></span> : null}
      </div>
      <div className="store-tile-body">
        <h3>{run.name}</h3>
        <p className="muted small store-clamp">{tl(run.tagline)}</p>
        <div className="store-tile-meta">
          <Fact icon="pin">{run.venue.city}</Fact>
          <Fact icon="calendar"><RunDates run={run} /></Fact>
        </div>
        <div className="store-tile-foot">
          <FromPrice run={run} letters={letters} className="strong" />
          {run.is_example ? <Badge line>{t('run.example')}</Badge> : null}
          <span className="store-tile-go" aria-hidden="true"><Icon name="arrow-right" size={18} /></span>
        </div>
      </div>
    </Link>
  )
}
