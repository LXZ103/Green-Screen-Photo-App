import type { ShareCard } from '../../../shared/share'
import { api, qs } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Note } from '../../ui/kit'
import { Section, Waiting } from './parts'
import './share.css'

/** the card a chat or a post makes of a link, with the same words and the same picture. saved: what the page holds, so that the card follows when it is saved */
export function WhenShared({ run, exhibition, saved }: { run?: string | null; exhibition?: string; saved?: unknown }) {
  const card = useLoad(() => api.get<ShareCard>(`/api/admin/marketing/preview${qs({ run, exhibition })}`), [run, exhibition, saved])
  return (
    <Section title="how it looks when somebody shares it"
      hint={`apps like whatsapp, messages, facebook and slack show a link like this, some of them without the text. an app that already knows the link can keep the old words for a while.${exhibition ? ' this card changes when you save.' : ''}`}>
      {/* (saved, but not loaded again: the old card must not stand there as if it were the new one) */}
      <Waiting of={card.error ? { ...card, data: undefined } : card}>{c => <>
        <figure className="bo-shared">
          <img src={c.picture} alt={c.alt} />
          <figcaption className="keep"><strong>{c.title}</strong><span className="muted">{c.text}</span><span className="faint">{c.site}</span></figcaption>
        </figure>
        {c.seen ? null : <Note>this is how it will look. until guests can see this exhibition, a shared link looks like the front page.</Note>}
      </>}</Waiting>
    </Section>
  )
}
