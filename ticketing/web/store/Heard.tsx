import type { OrderView } from '../../shared/api'
import { HEARD } from '../../shared/api-marketing'
import { useI18n } from '../lib/i18n'
import { AskOrThank, useHeard } from '../staff/sell/Heard'
import { Button } from '../ui/kit'

/** "how did you hear about us?", under the tickets. Nobody has to answer, and when an answer cannot be saved nobody is bothered with it */
export function Heard({ order }: { order: OrderView }) {
  const { t } = useI18n()
  const { marked, kept, tap } = useHeard(order.token, order.heard)
  return (
    <section className="card pad stack no-print" aria-label={t('heard.ask')}>
      <AskOrThank className="strong" ask={t('heard.ask')} thanks={t('heard.thanks')} thanked={!!kept} />
      <div className="row wrapping" style={{ gap: 8 }}>
        {HEARD.map(h => <Button key={h} size="small" variant={marked === h ? 'white' : 'quiet'} aria-pressed={marked === h} onClick={() => tap(h)}>{t(`heard.${h}`)}</Button>)}
      </div>
    </section>
  )
}
