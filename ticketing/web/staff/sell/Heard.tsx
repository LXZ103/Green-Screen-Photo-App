import { useRef, useState } from 'react'
import { HEARD, HEARD_LABELS, type Heard as Answer } from '../../../shared/api-marketing'
import { api } from '../../lib/api'
import { Button } from '../../ui/kit'

/**
 * One tap is an answer, a second tap on it takes it back. For the desk, the store and the kiosk.
 * marked moves at once and goes back when it could not be saved; kept is what the server has. However fast somebody taps, the last tap wins
 */
export function useHeard(token: string, before: Answer | null = null): { marked: Answer | null; kept: Answer | null; failed: boolean; tap: (a: Answer) => void } {
  const [marked, setMarked] = useState(before), [kept, setKept] = useState(before), [failed, setFailed] = useState(false)
  const want = useRef(before), has = useRef(before), going = useRef(false)
  const save = async () => {
    going.current = true
    while (want.current !== has.current) {
      const heard = want.current
      try {
        await api.post(`/api/orders/${encodeURIComponent(token)}/heard`, { heard })
        has.current = heard
        setKept(heard)
      } catch {
        if (want.current !== heard) continue   // tapped again meanwhile: that one gets its own try
        want.current = has.current
        setMarked(has.current)
        setFailed(true)
      }
    }
    going.current = false
  }
  const tap = (a: Answer) => {
    want.current = want.current === a ? null : a
    setMarked(want.current)
    setFailed(false)
    if (!going.current) void save()
  }
  return { marked, kept, failed, tap }
}

/** what a guest is asked, and a thank you in its place once there is an answer. Both keep their room, so that no button moves away under a finger */
export const AskOrThank = ({ ask, thanks, thanked, className }: { ask: string; thanks: string; thanked: boolean; className?: string }) => (
  <p className={className} role="status" style={{ display: 'grid' }}>
    <span style={{ gridArea: '1 / 1', visibility: thanked ? 'hidden' : undefined }}>{ask}</span>
    <span style={{ gridArea: '1 / 1', visibility: thanked ? undefined : 'hidden' }}>{thanks}</span>
  </p>
)

/** "how did they hear about us?", after a sale at the desk */
export function Heard({ token }: { token: string }) {
  const { marked, kept, failed, tap } = useHeard(token)
  return (
    <section className="card pad stack" aria-label="how did they hear about us?">
      <div className="row wrapping between" style={{ gap: '2px 16px' }}>
        <span className="strong">how did they hear about us? <span className="muted">ask if you like.</span></span>
        <span className="small muted" role="status">{failed ? 'not saved. tap it again.' : kept ? 'saved.' : '\u00a0'}</span>
      </div>
      <div className="row wrapping" style={{ gap: 8 }}>
        {/* "next guest" keeps the focus, so Enter still means the next guest */}
        {HEARD.map(h => <Button key={h} size="small" variant={marked === h ? 'white' : 'quiet'} aria-pressed={marked === h} onMouseDown={e => e.preventDefault()} onClick={() => tap(h)}>{HEARD_LABELS[h]}</Button>)}
      </div>
    </section>
  )
}
