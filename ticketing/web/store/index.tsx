import { useEffect, useMemo, useRef } from 'react'
import type { PublicConfig } from '../../shared/api'
import { api } from '../lib/api'
import { useLoad } from '../lib/hooks'
import { LocaleProvider, useI18n } from '../lib/i18n'
import { Link, matchPath, usePath } from '../lib/router'
import { Icon, Safely, Wordmark } from '../ui/kit'
import { configArrived } from './arrival'
import { Ask } from './Ask'
import Book from './Book'
import Exhibition from './Exhibition'
import Find from './Find'
import { Gift, GiftBuy } from './Gift'
import Groups from './Groups'
import Home from './Home'
import { News } from './News'
import Order from './Order'
import { ConfigState, Message, NO_CONFIG, StoreConfig, useNewScreen, useTitle } from './parts'
import { Privacy } from './Privacy'
import { Thanks } from './Thanks'
import Ticket from './Ticket'
import { startTrackers } from './trackers'
import './store.css'

// The store guests buy from. The address decides the page:
//   /                 every exhibition
//   /e/:slug          one show, or one city of it: the same page with that city chosen
//   /e/:slug/book     choosing and buying tickets, always for one city
//   /e/:slug/gift     its gift voucher        /e/:slug/groups  asking about a school or group visit
//   /o/:token         an order: paying for it, then the tickets
//   /t/:code          one ticket (what its QR code opens)
//   /gift  /find      gift vouchers · find my tickets
//   /privacy          what this visitor lets us remember
//   /thanks           between paying and the tickets, only when an ad's company is told of the sale (trackers.ts)
//   /n/:token         news and waiting lists: what the links in emails open

export default function Store() {
  return <LocaleProvider><Shell /></LocaleProvider>
}

/** pages on which nobody is asked about privacy: an order, a ticket, what a link in an email opens, and the page that asks it better */
const NOT_ASKED = ['/o/:token', '/t/:code', '/n/:token', '/thanks', '/privacy']

function Shell() {
  const path = usePath()
  const { t } = useI18n()
  const config = useLoad(() => api.get<PublicConfig>('/api/config'), [])
  const value = config.data ?? NO_CONFIG
  // a try that failed is an answer too: while they are asked for again a page stays as it is, with the focus on its button, and tickets stay on the screen
  const tried = useRef(false)
  if (config.data || config.error) tried.current = true
  const here = tried.current
  const state = useMemo(() => ({ here, reload: config.reload }), [here, config.reload])
  const started = useRef(false)
  useEffect(() => {
    if (!config.data) return
    configArrived(config.data, config.reload)
    if (!started.current) { started.current = true; startTrackers(config.data) }
  }, [config.data, config.reload])
  // without the settings nothing is asked and nothing offered: after a try that failed they are asked for again, soon and when the connection is back
  const { data: settings, error: missed, reload: again } = config
  useEffect(() => {
    if (settings || !missed) return
    const id = setTimeout(again, 5000)
    window.addEventListener('online', again)
    return () => { clearTimeout(id); window.removeEventListener('online', again) }
  }, [settings, missed, again])
  const screen = screenOf(path)
  useNewScreen(screen, true)
  // a ticket is shown on its own, with nothing around it to press by mistake at the door
  const bare = !!matchPath('/t/:code', path)
  return (
    <StoreConfig.Provider value={value}><ConfigState.Provider value={state}>
      <div className="store">
        <a className="store-skip" href="#content">{t('nav.skip')}</a>
        {config.data?.practice ? <div className="practice no-print"><b>{t('practice.title')}</b> · {t(config.data.mail ? 'practice.text' : 'practice.textNoMail')}</div> : null}
        {bare ? null : <Header />}
        <main id="content" key={screen} className="store-main"><Safely instead={<Broken />}>{page(path)}</Safely></main>
        {NOT_ASKED.some(p => matchPath(p, path)) ? null : <Safely instead={null}><Ask /></Safely>}
        {bare ? null : <Footer practice={value.practice} />}
      </div>
    </ConfigState.Provider></StoreConfig.Provider>
  )
}

/** a guest who chooses another city of a show stays on the same page: nothing on it begins anew, and the keyboard stays where it was */
export const screenOf = (path: string): string => (matchPath('/e/:slug', path) ? '/e' : path)

function page(path: string) {
  let m: Record<string, string> | null
  if (path === '/') return <Home />
  if ((m = matchPath('/e/:slug', path))) return <Exhibition slug={m.slug} />
  if ((m = matchPath('/e/:slug/book', path))) return <Book slug={m.slug} />
  if ((m = matchPath('/e/:slug/gift', path))) return <GiftBuy slug={m.slug} />
  if ((m = matchPath('/e/:slug/groups', path))) return <Groups slug={m.slug} />
  if ((m = matchPath('/o/:token', path))) return <Order token={m.token} />
  if ((m = matchPath('/t/:code', path))) return <Ticket code={m.code} />
  if (path === '/gift') return <Gift />
  if (path === '/find') return <Find />
  if (matchPath('/privacy', path)) return <Privacy />
  if (matchPath('/thanks', path)) return <Thanks />
  if ((m = matchPath('/n/:token', path))) return <News token={m.token} />
  return <NotFound />
}

function Header() {
  const { t, locale, setLocale } = useI18n()
  return (
    <header className="store-top no-print">
      <Link to="/" className="store-brand" aria-label={t('nav.home')}><Wordmark size={21} /><span>{t('app.tickets')}</span></Link>
      <nav className="store-nav" aria-label={t('nav.label')}>
        <Link to="/gift" className="store-navlink"><Icon name="gift" size={18} /><span>{t('nav.gift')}</span></Link>
        <Link to="/find" className="store-navlink"><Icon name="ticket" size={18} /><span>{t('nav.find')}</span></Link>
        <div className="seg store-lang" role="group" aria-label={t('lang.label')}>
          <button type="button" aria-pressed={locale === 'en'} onClick={() => setLocale('en')} lang="en" aria-label="English">en</button>
          <button type="button" aria-pressed={locale === 'es'} onClick={() => setLocale('es')} lang="es" aria-label="Español">es</button>
        </div>
      </nav>
    </header>
  )
}

function Footer({ practice }: { practice: boolean }) {
  const { t } = useI18n()
  return (
    <footer className="store-foot no-print">
      <div className="wrap store-foot-in">
        <div className="stack" style={{ gap: 10 }}>
          <span className="row" style={{ gap: 8 }}><Wordmark size={20} /><span className="muted strong">{t('app.tickets')}</span></span>
          {practice ? <p className="faint small" style={{ maxWidth: 460 }}>{t('footer.examples')}</p> : null}
        </div>
        <nav className="store-foot-links" aria-label={t('footer.label')}>
          <Link to="/">{t('nav.exhibitions')}</Link>
          <Link to="/gift">{t('nav.gift')}</Link>
          <Link to="/find">{t('footer.find')}</Link>
          {/* the law of some american states names this link, capitals and all */}
          <Link to="/privacy" className="keep">{t('footer.privacy')}</Link>
          <Link to="/staff">{t('footer.staff')}</Link>
        </nav>
      </div>
    </footer>
  )
}

/** a page that could not be drawn: say so and offer the way home, instead of nothing at all */
function Broken() {
  const { t } = useI18n()
  return <Message icon="info" title={t('err.server')}><Link to="/" className="btn">{t('missing.home')}</Link></Message>
}

function NotFound() {
  const { t } = useI18n()
  useTitle(t('missing.title'))
  return <Message icon="search" title={t('missing.title')}><p className="muted">{t('missing.text')}</p><Link to="/" className="btn">{t('missing.home')}</Link></Message>
}
