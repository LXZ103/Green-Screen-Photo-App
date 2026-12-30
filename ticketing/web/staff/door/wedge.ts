import { useEffect, useRef } from 'react'

// A handheld scanner that is plugged in or paired as a keyboard "types" what it reads very fast and then presses Enter.
// This catches that anywhere on the screen, as long as nobody is typing in a field: a field keeps its own keys,
// and its form decides what to do with them.

/** a longer pause than this between two keys starts again: it was a person, or the next scan */
const KEY_GAP = 300
/** Enter has to follow the last key this soon */
const ENTER_GAP = 600
/** nothing shorter than this is a code */
const SHORTEST = 6
/** some scanners end with two Enters: the second one must not press whatever has the focus */
const SECOND_ENTER = 150

const NOT_TYPED_IN = ['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'file', 'image', 'color']
function typingIn(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true
  return target instanceof HTMLInputElement && !NOT_TYPED_IN.includes(target.type)
}

export function useWedge(onScan: (text: string) => void): void {
  const latest = useRef(onScan)
  latest.current = onScan
  useEffect(() => {
    let text = '', lastKey = 0, lastScan = 0
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return
      if (typingIn(e.target)) { text = ''; return }
      const now = performance.now()
      if (e.key === 'Enter') {
        const got = now - lastKey <= ENTER_GAP ? text : ''
        text = ''
        if (got.length >= SHORTEST) {
          e.preventDefault(); e.stopPropagation()   // or Enter would also press the button that has the focus
          lastScan = now
          latest.current(got)
        } else if (now - lastScan <= SECOND_ENTER) {
          e.preventDefault(); e.stopPropagation()
        }
        return
      }
      if (e.key.length !== 1) return   // Shift and friends: a scanner holds Shift for capitals
      if (text && now - lastKey > KEY_GAP) text = ''
      if (text) e.preventDefault()   // in the middle of a code, "/" or a space must not do anything to the page
      text += e.key
      lastKey = now
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [])
}
