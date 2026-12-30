import { useId } from 'react'
import type { OrderView } from '../../shared/api'
import { useI18n } from '../lib/i18n'
import { Link } from '../lib/router'
import { useConfig } from './parts'
import './news.css'

// A news text is four lines: the label, the small print, the words of the link to the privacy page, and its address. They are shown exactly
// as they came, and nothing is added to them: the same words are kept as proof of what somebody said yes to.

export const newsLabel = (text: string): string => text.split('\n')[0]
/** what stands under the label, with the way to the privacy page */
export function NewsSmall({ text, id }: { text: string; id?: string }) {
  const [, small, words, href] = text.split('\n')
  return <p id={id} className="store-news-small keep">{small}{href ? <> <a className="link" href={href} target="_blank" rel="noreferrer">{words}</a></> : null}</p>
}

/** the news box: empty until a guest ticks it, and nothing else on the page depends on it */
export function NewsTick({ ticked, onTick }: { ticked: boolean; onTick: (on: boolean) => void }) {
  const { locale } = useI18n()
  const words = useConfig().news?.[locale], small = useId()
  if (!words) return null
  return (
    <div className="store-news">
      <label className="check">
        <input type="checkbox" checked={ticked} onChange={e => onTick(e.target.checked)} aria-describedby={small} />
        <span className="keep">{newsLabel(words.text)}</span>
      </label>
      <NewsSmall text={words.text} id={small} />
    </div>
  )
}

/** under the tickets: this buyer is on the news list, and can leave it */
export function OnNews({ order }: { order: OrderView }) {
  const { t, tx } = useI18n()
  const company = useConfig().company.name, says = useId()
  if (!order.news || !company) return null
  return (
    <div className="row wrapping narrow-pad no-print store-on-news">
      <p id={says} className="muted small">{tx('news.on', { company: <span className="keep">{company}</span> })}</p>
      <Link to={`/n/${order.news}`} className="btn ghost small" aria-describedby={says}>{t('news.stop')}</Link>
    </div>
  )
}
