import type { PublicConfig } from '../../shared/api'
import { api } from '../lib/api'
import { useLoad } from '../lib/hooks'
import { LocaleProvider, useI18n } from '../lib/i18n'
import { Link, matchPath, usePath } from '../lib/router'
import { Icon, Safely, Wordmark } from '../ui/kit'
import Book from './Book'
import Exhibition from './Exhibition'
import Find from './Find'
import { Gift, GiftBuy } from './Gift'
import Groups from './Groups'
import Home from './Home'
import Order from './Order'
import { Message, StoreConfig, useNewScreen, useTitle } from './parts'
import Ticket from './Ticket'
import './store.css'

// The store guests buy from. The address decides the page:
//   /                 every exhibition
//   /e/:slug          one exhibition          /e/:slug/book    choosing and buying tickets
//   /e/:slug/gift     its gift voucher        /e/:slug/groups  asking about a school or group visit
//   /o/:token         an order: paying for it, then the tickets
//   /t/:code          one ticket (what its QR code opens)
//   /gift  /find      gift vouchers · find my tickets

export default function Store() {
  return <LocaleProvider><Shell /></LocaleProvider>
}

function Shell() {
  const path = usePath()
  const { t } = useI18n()
  const config = useLoad(() => api.get<PublicConfig>('/api/config'), [])
  const value = config.data ?? { org: '', practice: true, mail: false, hold_minutes: 10 }
  useNewScreen(path, true)
  // a ticket is shown on its own, with nothing around it to press by mistake at the door
  const bare = !!matchPath('/t/:code', path)
  return (
    <StoreConfig.Provider value={value}>
      <div className="store">
        <a className="store-skip" href="#content">{t('nav.skip')}</a>
        {config.data?.practice ? <div className="practice no-print"><b>{t('practice.title')}</b> · {t(config.data.mail ? 'practice.text' : 'practice.textNoMail')}</div> : null}
        {bare ? null : <Header />}
        <main id="content" key={path} className="store-main"><Safely instead={<Broken />}>{page(path)}</Safely></main>
        {bare ? null : <Footer practice={value.practice} />}
      </div>
    </StoreConfig.Provider>
  )
}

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
