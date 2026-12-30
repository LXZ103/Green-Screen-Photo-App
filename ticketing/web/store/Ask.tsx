import { useEffect, useRef, useState } from 'react'
import type { PublicConfig } from '../../shared/api'
import { isOpenPage } from '../../shared/pages'
import { ApiFailure } from '../lib/api'
import { useAction } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { Link } from '../lib/router'
import { Button, Note } from '../ui/kit'
import { answerPrivacy, arrived, loadAgain } from './arrival'
import { useConfig, useErrorText, useReloadConfig } from './parts'
import './privacy.css'
import { forgetTrackers } from './trackers'

/**
 * at the foot of the store's pages: whether we may remember which link brought this visitor here, and use visit counters and ad trackers.
 * Part of the page: it lies over nothing and stops nobody, and as long as nobody answers the answer is no. Only the link may be remembered before that, when the owner allows it:
 * then the question says so, and is whether that is all right. The words come from the server, which keeps them as proof of what was asked
 */
export function Ask() {
  const { t, locale } = useI18n()
  const config = useConfig(), reload = useReloadConfig(), errorText = useErrorText()
  const { ask, stats, ads, words } = config.privacy
  const latest = useRef(config), told = useRef<HTMLParagraphElement>(null)
  latest.current = config
  /** the page on which it was answered, and the settings under which. There it says what became of it, as soon as later settings tell. After that nobody is asked again, also where these do not come or the browser keeps nothing */
  const [answered, setAnswered] = useState<{ path: string; under: PublicConfig } | null>(null)
  const outcome = !answered || config === answered.under ? null : config.privacy.answer ? 'privacy.saved' : 'privacy.notKept'
  useEffect(() => { if (outcome && document.activeElement === document.body) told.current?.focus({ preventScroll: true }) }, [outcome])
  /** the settings under which an answer was refused: new words need no word about the old ones */
  const [refused, setRefused] = useState<PublicConfig | null>(null)
  // a page that comes back with the back button: the answer may have been given on the next one
  useEffect(() => {
    const back = (e: PageTransitionEvent) => { if (e.persisted) reload() }
    window.addEventListener('pageshow', back)
    return () => window.removeEventListener('pageshow', back)
  }, [reload])
  const say = useAction(async (yes: boolean) => {
    const trackers = yes && (stats || ads.length > 0)
    try { await answerPrivacy({ link: yes, stats: yes && stats, ads: yes && ads.length > 0 }, words[locale].id) } catch (e) {
      setRefused(config)
      if (e instanceof ApiFailure && e.code === 'words_old') reload()
      throw e
    }
    setAnswered({ path: location.pathname, under: latest.current })
    if (!yes) forgetTrackers()
    if (trackers && !config.practice && isOpenPage(location.pathname)) loadAgain()
    else reload()
  })
  if (answered) return outcome && answered.path === location.pathname ? <section className="store-ask no-print" aria-label={t('ask.label')}><div className="wrap store-ask-in"><p ref={told} tabIndex={-1}>{t(outcome)}</p></div></section> : null
  if (ask === 'no' || (ask === 'arrived' && !arrived())) return null
  return (
    <section className="store-ask no-print" aria-label={t('ask.label')}>
      <div className="wrap store-ask-in">
        <p className="keep">{words[locale].text}</p>
        <div className="store-ask-do">
          <div className="store-ask-answers">
            <Button disabled={say.busy} onClick={() => void say.run(false)}>{t(ask === 'kept' ? 'ask.forget' : 'ask.no')}</Button>
            <Button disabled={say.busy} onClick={() => void say.run(true)}>{t(ask === 'kept' ? 'ask.fine' : 'ask.yes')}</Button>
          </div>
          <Link to="/privacy" className="link small">{t('ask.choose')}</Link>
        </div>
        {config.practice && (stats || ads.length > 0) ? <p className="faint small">{t('ask.practice')}</p> : null}
        {say.error && refused === config ? <Note tone="bad">{errorText(say.error)}</Note> : null}
      </div>
    </section>
  )
}
