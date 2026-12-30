import { useAction } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { Link, navigate } from '../lib/router'
import { Button } from '../ui/kit'
import { Message, useNoMail, useTitle } from './parts'
import { lastWord, thanksFor } from './trackers'

/** /thanks: where the trackers hear of a sale, on a page without a name or a secret address. The order is the page before this one, so a step back is the way to the tickets */
export function Thanks() {
  const { t } = useI18n(), show = thanksFor(), noMail = useNoMail()
  useTitle(t('thanks.title'))
  const see = useAction(async () => {
    await lastWord()
    if (history.length > 1) history.back()
    else navigate('/find')
  })
  if (!show) return <Message icon="ticket" title={t('thanks.title')}><p className="muted">{noMail ?? t('thanks.alone')}</p><Link to="/find" className="btn">{t('thanks.find')}</Link></Message>
  return <Message icon="ticket" title={t('thanks.title')}><p className="muted">{t('thanks.ready', { show })}</p><Button variant="primary" size="big" busy={see.busy} onClick={() => void see.run()}>{t('thanks.see')}</Button></Message>
}
