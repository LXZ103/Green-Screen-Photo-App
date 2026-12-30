import { useContext, useEffect, useState } from 'react'
import type { NewsTokenView } from '../../shared/api-marketing'
import type { Key } from '../../shared/i18n/index'
import { api, ApiFailure } from '../lib/api'
import { useAction, useLoad } from '../lib/hooks'
import { localeWasChosen, useI18n } from '../lib/i18n'
import { Link } from '../lib/router'
import { Button, Failed, Note } from '../ui/kit'
import { newsLabel, NewsSmall } from './NewsTick'
import { ConfigState, Loading, Message, NO_CONFIG, useConfig, useErrorText, useTitle } from './parts'
import './news.css'

/** /n/:token, behind the links in emails: say yes to news, stop it, or stop waiting for a show. Opening it changes nothing, because mail programs open links on their own */
export function News({ token }: { token: string }) {
  const { t, tx, locale, setLocale } = useI18n()
  const config = useConfig(), { here, reload } = useContext(ConfigState), errorText = useErrorText()
  const at = `/api/news/${encodeURIComponent(token)}`
  const load = useLoad(() => api.get<NewsTokenView>(at), [at]), view = load.data
  const [justNow, setJustNow] = useState(false), [back, setBack] = useState(false)
  // in the language of the words that were said yes to, unless this browser keeps a language its guest has chosen
  useEffect(() => { if (view && !localeWasChosen()) setLocale(view.locale, false) }, [!view])   // eslint-disable-line react-hooks/exhaustive-deps

  const words = config.news?.[locale]
  const answer = useAction(async (yes: boolean) => {
    if (yes && !words) return
    try { load.set(await api.post<NewsTokenView>(at, yes ? { yes, words: words!.id } : { yes })) }
    catch (e) {
      if (e instanceof ApiFailure && e.code === 'words_old') reload()   // the text above the button has changed: show the new one, for the next press
      throw e
    }
    setJustNow(yes); setBack(false)
  })

  const waits = view?.kind === 'waiting', on = view?.state === 'on', asks = !!view && !waits && (view.state === 'ask' || back)
  // a question whose words may not be shown any more is no question
  const gone = load.error?.status === 404 || answer.error?.status === 404 || (asks && here && config !== NO_CONFIG && !words)
  const says: Key = gone ? 'news.badLink' : asks ? 'news.more' : waits ? (on ? 'wait.stopAsk' : 'wait.stopped') : on ? (justNow ? 'news.done' : 'news.on') : 'news.stopped'
  const company = view?.company ?? '', show = view?.show ?? ''
  useTitle(view || gone ? t(says, { company, show }) : undefined)

  if (gone) return <Message icon="info" title={t(says)}><Link to="/" className="btn">{t('missing.home')}</Link></Message>
  if (!view) return load.error ? <Failed error={new Error(errorText(load.error))} retry={load.reload} label={t('common.tryAgain')} /> : <Loading />
  if (asks && !words) return here ? <Failed error={new Error(t('err.server'))} retry={reload} label={t('common.tryAgain')} /> : <Loading />
  return (
    // (each answer is a message of its own, so the focus goes from the button that was pressed to the new heading)
    <Message key={says} icon={asks || (on && !justNow) ? 'mail' : 'check'} title={<span className="store-news-title">{tx(says, { company: <span className="keep">{company}</span>, show })}</span>}>
      {asks ? <>
        <div className="stack store-news-words"><p className="keep">{newsLabel(words!.text)}</p><NewsSmall text={words!.text} /></div>
        <Button variant="primary" busy={answer.busy} onClick={() => void answer.run(true)}>{t('news.yes')}</Button>
      </> : on ? <Button variant={justNow ? 'quiet' : 'primary'} busy={answer.busy} onClick={() => void answer.run(false)}>{t(waits ? 'wait.stop' : 'news.stop')}</Button>
        : !waits && words ? <Button onClick={() => { answer.clear(); setBack(true) }}>{t('news.back')}</Button> : null}
      {answer.error ? <Note tone="bad">{errorText(answer.error)}</Note> : null}
    </Message>
  )
}
