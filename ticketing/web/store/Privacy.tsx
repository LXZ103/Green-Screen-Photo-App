import { useContext, useEffect, useRef, useState, type FormEvent } from 'react'
import type { Locale, PublicConfig } from '../../shared/api'
import type { PrivacyAnswer } from '../../shared/api-marketing'
import { ApiFailure } from '../lib/api'
import { useAction } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { Button, Failed, Icon, Note } from '../ui/kit'
import { answerPrivacy } from './arrival'
import { ConfigState, Loading, Title, useConfig, useErrorText, useTitle } from './parts'
import './privacy.css'
import { forgetTrackers } from './trackers'

/** each maker's own page about what it does with this data. Opened and read on 2026-12-29 */
export const MAKER_PAGES: Record<'google' | 'meta' | 'tiktok', Record<Locale, string>> = {
  google: { en: 'https://business.safety.google/privacy/', es: 'https://business.safety.google/intl/es/privacy/' },
  meta: { en: 'https://www.facebook.com/privacy/policy/?locale=en_US', es: 'https://www.facebook.com/privacy/policy/?locale=es_LA' },
  tiktok: { en: 'https://www.tiktok.com/legal/privacy-policy?lang=en', es: 'https://www.tiktok.com/legal/privacy-policy?lang=es' },
}
const NOTHING: PrivacyAnswer = { link: false, stats: false, ads: false }

/** /privacy: the same question, one choice at a time, and what each company does with the data */
export function Privacy() {
  const { t } = useI18n()
  const config = useConfig(), { here, reload } = useContext(ConfigState)
  useTitle(t('privacy.title'))
  if (!here) return <Loading />
  if (!config.privacy.choices.en.id) return <Failed error={new Error(t('err.server'))} retry={reload} label={t('common.tryAgain')} />
  return <Choices />
}

export function Choices() {
  const { t, locale } = useI18n()
  const config = useConfig(), { reload } = useContext(ConfigState), errorText = useErrorText()
  const { company, practice, privacy } = config
  const { answer, signal, stats, ads } = privacy, words = privacy.choices[locale]
  // after a no the page is loaded again. It still says that it was saved, and where that can be seen
  const [saved, setSaved] = useState(() => (history.state as { saved?: boolean } | null)?.saved === true), foot = useRef<HTMLSpanElement>(null)
  /** the settings under which it was saved here. When later ones know of no answer, this browser has not kept it */
  const [under, setUnder] = useState<PublicConfig | null>(null), lost = saved && !answer && config !== under
  /** what was switched by hand. Until then, and where nothing was kept, the switches stand as things are */
  const [picked, setPicked] = useState<PrivacyAnswer | null>(null)
  const on: PrivacyAnswer = (!lost && picked) || (!signal && answer) || { ...NOTHING, link: privacy.kept }
  /** came from another page of the store, in the middle of buying perhaps */
  const [inside] = useState(() => (history.state as { inside?: boolean } | null)?.inside === true)
  useEffect(() => { if (saved) { history.replaceState({ inside }, ''); foot.current?.focus({ preventScroll: true }); foot.current?.scrollIntoView({ block: 'center' }) } }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  const save = useAction(async () => {
    setSaved(false)
    const now: PrivacyAnswer = { link: on.link, stats: stats && on.stats, ads: ads.length > 0 && on.ads }
    try { await answerPrivacy(now, words.id) } catch (e) {
      if (e instanceof ApiFailure && e.code === 'words_old') reload()
      throw e
    }
    if ((answer?.stats && !now.stats) || (answer?.ads && !now.ads) || !(now.stats || now.ads)) {
      forgetTrackers()
      history.replaceState({ saved: true, inside }, '')
      location.reload()
      return
    }
    setUnder(config)
    setSaved(true)
    reload()
  })

  // the words come as pairs of lines, in this order: a choice, and what it means
  const lines = words.text.split('\n')
  const offered: (keyof PrivacyAnswer)[] = ['link', ...(stats ? ['stats' as const] : []), ...(ads.length ? ['ads' as const] : [])]
  const makers = [...new Set([...(stats ? ['google'] : []), ...ads])]
  return (
    <div className="narrow store-form-page">
      <div className="stack" style={{ gap: 8 }}>
        {inside ? <button type="button" className="store-back" onClick={() => history.back()}><Icon name="chevron-left" size={18} />{t('common.back')}</button> : null}
        <Title>{t('privacy.title')}</Title>
        <p className="muted">{t('privacy.first')}</p>
      </div>
      {signal ? <Note>{t('privacy.signal')}</Note> : null}
      <form className="stack" style={{ gap: 20 }} onSubmit={(e: FormEvent) => { e.preventDefault(); void save.run() }}>
        <div className="store-choices">
          {offered.map((what, i) => (
            <label key={what} className="store-choice">
              <span className="keep grow">
                <b>{lines[2 * i]}</b>
                <span>{lines[2 * i + 1]}</span>
              </span>
              <input type="checkbox" role="switch" checked={on[what]} disabled={signal || save.busy} onChange={e => { setSaved(false); setPicked({ ...on, [what]: e.target.checked }) }} />
            </label>
          ))}
        </div>
        {practice && (stats || ads.length > 0) ? <p className="faint small">{t('ask.practice')}</p> : null}
        {save.error ? <Note tone="bad">{errorText(save.error)}</Note> : null}
        {signal ? null : (
          <div className="row wrapping" style={{ gap: '10px 18px' }}>
            <Button type="submit" variant="primary" busy={save.busy}>{t('privacy.save')}</Button>
            <span ref={foot} tabIndex={-1} className="muted small grow" role="status">{saved ? t(lost ? 'privacy.notKept' : 'privacy.saved') : ''}</span>
          </div>
        )}
      </form>
      <div className="store-privacy-links">
        {makers.map(name => {
          const page = MAKER_PAGES[name as keyof typeof MAKER_PAGES]
          return page ? <a key={name} href={page[locale]} target="_blank" rel="noreferrer">{t('privacy.maker', { company: name })}</a> : null
        })}
        {company.privacy_url ? <a href={company.privacy_url} target="_blank" rel="noreferrer">{t('privacy.page', { company: company.name })}</a> : null}
      </div>
    </div>
  )
}
