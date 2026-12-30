import { useContext, useEffect, useRef, useState } from 'react'
import type { RunCard } from '../../shared/api'
import { api, ApiFailure } from '../lib/api'
import { useAction } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { Button, Failed, Field, Note, TextInput } from '../ui/kit'
import { NewsTick } from './NewsTick'
import { ConfigState, NO_CONFIG, fieldProblem, focusFirstProblem, isEmail, useConfig, useErrorText, useProblem } from './parts'
import './news.css'

/**
 * in place of "book" on a show that is not on sale yet: leave an address, and get one email when tickets are.
 * city: which one, where the show has others. There its tickets may be on sale already, and "this exhibition" alone would be untrue
 */
export function ComingSoon({ run, city }: { run: Pick<RunCard, 'slug'>; city?: string }) {
  const { t, locale } = useI18n()
  const config = useConfig(), { here, reload } = useContext(ConfigState), errorText = useErrorText()
  const [email, setEmail] = useState(''), [bad, setBad] = useState(false), [news, setNews] = useState(false)
  const [done, setDone] = useState<{ email: string; news: boolean } | null>(null)
  // a yes to news given here needs a press in an email, and a site without a sending service sends none (in practice mode it lies in the back office)
  const words = config.waiting?.[locale], newsWords = config.mail || config.practice ? config.news?.[locale] : undefined
  const send = useAction(async () => {
    const to = email.trim()
    if (!words) return
    if (!isEmail(to)) { setBad(true); focusFirstProblem(); return }
    setBad(false)
    const ticked = news && !!newsWords
    try { await api.post('/api/waiting', { run: run.slug, email: to, locale, words: words.id, ...(ticked ? { news: newsWords.id } : {}) }) }
    catch (e) {
      if (e instanceof ApiFailure && e.code === 'words_old') reload()   // the texts beside the button and the box have changed: show the new ones, for the next press
      throw e
    }
    setDone({ email: to, news: ticked })
  })
  useProblem(send.error)

  if (done) return <Done {...done} />
  if (!here) return null
  // the settings did not come: that is not the same as a shop without a waiting list
  if (config === NO_CONFIG) return <Failed error={new Error(t('err.server'))} retry={reload} label={t('common.tryAgain')} />
  if (!words) return <p className="note">{city ? t('city.later', { city }) : t('soon.later')}</p>
  const [promise, small] = words.text.split('\n')
  const problem = bad ? t('form.emailNeeded') : fieldProblem(send.error?.fields, 'email', t)
  return (
    <form className="stack store-soon" noValidate onSubmit={e => { e.preventDefault(); void send.run() }}>
      {city ? <p className="note">{t('city.later', { city })}</p> : null}
      <p className="strong keep">{promise}</p>
      <Field label={t('soon.email')} error={problem}>
        <TextInput type="email" name="email" autoComplete="email" inputMode="email" autoCapitalize="none" value={email} bad={!!problem} onChange={e => { setEmail(e.target.value); setBad(false); send.clear() }} maxLength={200} required />
      </Field>
      <Button type="submit" variant="primary" block busy={send.busy}>{t('soon.go')}</Button>
      {/* not found: it is on sale by now, or not shown any more. The guest has an old page before them */}
      {send.error && !problem ? <Note tone="bad">{send.error.status === 404 ? t('err.words_old') : errorText(send.error)}</Note> : null}
      <p className="store-news-small keep">{small}</p>
      {newsWords ? <NewsTick ticked={news} onTick={setNews} /> : null}
    </form>
  )
}

/** the same words whether or not the address was on the list before. An email is promised only where emails go out. The focus comes here from the button that is gone */
function Done({ email, news }: { email: string; news: boolean }) {
  const { t, tx } = useI18n()
  const { mail, practice } = useConfig()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => ref.current?.focus(), [])
  return (
    <div ref={ref} tabIndex={-1} className="stack store-soon-done">
      <p className="strong">{tx(mail ? 'soon.done' : 'soon.listed', { email: <span className="keep">{email}</span> })}</p>
      {!mail && practice ? <p className="muted">{t('mail.practice')}</p> : mail && news ? <p className="muted">{t('soon.check')}</p> : null}
    </div>
  )
}
