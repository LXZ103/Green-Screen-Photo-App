import { useCallback, useEffect, useRef, useState } from 'react'
import type { FeverStep } from '../../../shared/api-marketing'
import { api } from '../../lib/api'

/** a page asks this often at most: whoever keeps it open all day must not go on for ever */
const MOST_STEPS = 40
/** at least so long from one question to the next. While somebody else is asking fever, or fever told us to wait a minute, the answer comes at once, and the forty would be gone in a second */
const APART_MS = 5_000

/**
 * Brings fever's sales up to date, step by step, as long as there is more. words is what the last step said.
 * It begins when `when` turns true, and with again(), the button, whatever `when` says: figures from ten minutes ago can be asked for as well, and after fever has
 * refused our password only a press tries once more. It goes on to its end even when `when` turns false on the way, because the page has newer figures by then.
 * A step that fails ends it in silence. The page shows what is known, and the fever page says what is wrong.
 */
export function useFeverLatest(when: boolean): { busy: boolean; words: string; again: () => void } {
  const [now, setNow] = useState({ busy: false, words: '' })
  /** the page is still there · what is going on, one at a time: a press in the middle counts from the next step on */
  const here = useRef(false), round = useRef<{ pressed: boolean } | null>(null)
  const go = useCallback(async (pressed: boolean): Promise<void> => {
    if (round.current) { round.current.pressed ||= pressed; return }
    const mine = round.current = { pressed }, say = (busy: boolean, words: string) => { if (here.current) setNow({ busy, words }) }
    let last = ''
    say(true, 'asking fever…')
    try {
      for (let n = 0, more = true; more && here.current && n < MOST_STEPS; n++) {
        const began = Date.now()
        const step = await api.post<FeverStep>('/api/admin/marketing/fever/latest', mine.pressed ? { pressed: true } : {})
        more = step.more
        last = more ? '' : step.words   // "page 3 of 8…" must not stay behind when nobody goes on
        say(true, step.words)
        if (more) await new Promise(done => setTimeout(done, Math.max(0, began + APART_MS - Date.now())))
      }
    } catch { last = '' }
    round.current = null
    say(false, last)
  }, [])
  useEffect(() => { here.current = true; return () => { here.current = false } }, [])
  useEffect(() => { if (when) void go(false) }, [when, go])
  return { ...now, again: useCallback(() => { void go(true) }, [go]) }
}
