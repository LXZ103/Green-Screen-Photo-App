import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { OrderView } from '../../shared/api'
import { HEARD, type Heard as Answer } from '../../shared/api-marketing'
import { AskOrThank, useHeard } from '../staff/sell/Heard'
import '../store/privacy.css'
import { KButton, Over } from './parts'
import type { Words } from './words'

/**
 * what the room left over under the codes is enough for: the question with all its answers, one button that opens them, or nothing.
 * A screen lower than 700 px is for the codes alone
 */
export const fits = (screen: number, room: number, codes: number, question: number, button: number): 'all' | 'button' | 'nothing' =>
  screen < 700 ? 'nothing' : codes + question <= room ? 'all' : codes + button <= room ? 'button' : 'nothing'

interface Asked { w: Words; marked: Answer | null; kept: Answer | null; tap: (a: Answer) => void }
const Ways = ({ w, marked, tap }: Omit<Asked, 'kept'>) => (
  <div className="kiosk-heard-ways">
    {HEARD.map(h => <KButton key={h} className="kiosk-small" variant={marked === h ? 'white' : 'quiet'} aria-pressed={marked === h} onClick={() => tap(h)}>{w.t(`heard.${h}`)}</KButton>)}
  </div>
)

/** for a tablet: one button in the place of nine. It opens them over the screen, one tap answers and closes them again. over: where the panel is drawn, outside of the part that scrolls */
export function OneButton({ w, marked, kept, tap, over }: Asked & { over: Element | null }) {
  const [open, setOpen] = useState(false)
  const panel = open ? (
    <Over>
      <h2>{w.t('heard.ask')}</h2>
      <Ways w={w} marked={marked} tap={h => { tap(h); setOpen(false) }} />
      <KButton onClick={() => setOpen(false)}>{w.t('back')}</KButton>
    </Over>
  ) : null
  return (
    <>
      {/* the thank you takes the button's place and its room, so that the codes above do not move while somebody takes a photo of them */}
      <div className="kiosk-heard-one">
        <KButton className="kiosk-small" style={kept ? { visibility: 'hidden' } : undefined} onClick={() => setOpen(true)}>{w.t('heard.ask')}</KButton>
        <p role="status">{kept ? w.t('heard.thanks') : null}</p>
      </div>
      {panel && over ? createPortal(panel, over) : panel}
    </>
  )
}

/**
 * "how did you hear about us?", at the foot of the last screen. The codes are sized by what stands beside them, so this stands outside of their column,
 * and only where the screen has room left over: as one button when that is all there is room for, and not at all when the codes need everything.
 * Under the codes of somebody who has bought photos stands a line that says so: there the one button goes beside that line
 */
export function Heard({ w, order }: { w: Words; order: OrderView }) {
  const here = useRef<HTMLElement>(null), box = useRef<HTMLDivElement>(null), small = useRef<HTMLDivElement>(null)
  const [body, setBody] = useState<HTMLElement | null>(null), [room, setRoom] = useState<ReturnType<typeof fits>>('nothing')
  const beside = body?.querySelector<HTMLElement>('.kiosk-done-more') ?? null
  const { marked, kept, tap } = useHeard(order.token, order.heard), asked = { w, marked, kept, tap }
  useLayoutEffect(() => setBody(here.current?.closest<HTMLElement>('.kiosk-body') ?? null), [])
  useLayoutEffect(() => {
    const codes = here.current?.closest<HTMLElement>('.kiosk-col'), me = box.current, one = small.current
    if (!body || !codes || !me || !one) return
    const measure = () => {
      const { paddingTop, paddingBottom } = getComputedStyle(body)
      // beside that line the button costs no height, only one more line of words where they no longer fit beside it. Once it stands there, that is in the height of the codes' column
      const button = (was: typeof room) => (!beside ? one.offsetHeight : was === 'button' ? 0 : parseFloat(getComputedStyle(beside).lineHeight))
      setRoom(was => fits(window.innerHeight, body.clientHeight - parseFloat(paddingTop) - parseFloat(paddingBottom), codes.offsetHeight, me.offsetHeight, button(was)))
    }
    measure()
    const watch = new ResizeObserver(measure)
    for (const el of [body, codes, me, one]) watch.observe(el)
    return () => watch.disconnect()
  }, [body, beside])
  return (
    <>
      <i hidden ref={here} />
      {/* both are always there to be measured, and the one that fits is shown */}
      {body ? createPortal(
        <div className={`kiosk-heard ${room === 'all' ? '' : 'away'}`}>
          <div className="kiosk-heard-in" ref={box}>
            <AskOrThank ask={w.t('heard.ask')} thanks={w.t('heard.thanks')} thanked={!!kept} />
            <Ways {...asked} />
          </div>
        </div>, body) : null}
      {body ? createPortal(
        <div className={`kiosk-heard ${room === 'button' ? '' : 'away'}`}>
          <div ref={small}><OneButton {...asked} over={body.closest('.kiosk-frame')?.parentElement ?? null} /></div>
        </div>, beside ?? body) : null}
    </>
  )
}
