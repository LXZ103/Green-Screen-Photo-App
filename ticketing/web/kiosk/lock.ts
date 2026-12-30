import { useEffect, useRef, useState } from 'react'

// Keeps a guest on the kiosk, as far as a web page can: no menus, no selecting text, no zooming, no pulling the page down to reload,
// no going back to whatever was open before. The browser's own kiosk mode has to do the rest (the address bar, other apps).

const ZOOM_KEYS = new Set(['+', '-', '=', '_', '0'])

export function useLockdown(on: boolean): void {
  useEffect(() => {
    if (!on) return
    const root = document.documentElement
    root.classList.add('kiosk-locked')
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')
    const metaBefore = meta?.getAttribute('content') ?? null
    meta?.setAttribute('content', 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover')

    const typing = (e: Event) => e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement
    const stop = (e: Event) => e.preventDefault()
    const stopUnlessTyping = (e: Event) => { if (!typing(e)) e.preventDefault() }
    const twoFingers = (e: TouchEvent) => { if (e.touches.length > 1) e.preventDefault() }
    const zoomWheel = (e: WheelEvent) => { if (e.ctrlKey || e.metaKey) e.preventDefault() }
    const zoomKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && ZOOM_KEYS.has(e.key)) e.preventDefault() }
    // "back" leaves the kiosk for whatever page was open before it: put the kiosk straight back
    const stay = () => history.pushState({ kiosk: true }, '')
    stay()

    const opts: AddEventListenerOptions = { passive: false, capture: true }
    document.addEventListener('contextmenu', stop, opts)
    document.addEventListener('selectstart', stopUnlessTyping, opts)
    document.addEventListener('dragstart', stop, opts)
    document.addEventListener('gesturestart', stop, opts)    // pinching, on Safari
    document.addEventListener('gesturechange', stop, opts)
    document.addEventListener('touchmove', twoFingers, opts)
    document.addEventListener('wheel', zoomWheel, opts)
    document.addEventListener('keydown', zoomKey, opts)
    window.addEventListener('popstate', stay)
    return () => {
      root.classList.remove('kiosk-locked')
      if (meta && metaBefore !== null) meta.setAttribute('content', metaBefore)
      document.removeEventListener('contextmenu', stop, opts)
      document.removeEventListener('selectstart', stopUnlessTyping, opts)
      document.removeEventListener('dragstart', stop, opts)
      document.removeEventListener('gesturestart', stop, opts)
      document.removeEventListener('gesturechange', stop, opts)
      document.removeEventListener('touchmove', twoFingers, opts)
      document.removeEventListener('wheel', zoomWheel, opts)
      document.removeEventListener('keydown', zoomKey, opts)
      window.removeEventListener('popstate', stay)
    }
  }, [on])
}

const TOUCHES = ['pointerdown', 'keydown', 'touchstart', 'wheel'] as const

/**
 * Counts the seconds since anyone last touched the screen.
 * Gives back how many whole seconds it has been quiet, and a way to say "someone is here" (for a countdown's own button).
 */
export function useQuiet(on: boolean): { quiet: number; touch: () => void } {
  const last = useRef(Date.now())
  const [quiet, setQuiet] = useState(0)
  useEffect(() => {
    if (!on) return
    last.current = Date.now()
    setQuiet(0)
    const touched = () => { last.current = Date.now(); setQuiet(q => (q === 0 ? q : 0)) }
    for (const type of TOUCHES) document.addEventListener(type, touched, { capture: true, passive: true })
    const tick = setInterval(() => setQuiet(Math.floor((Date.now() - last.current) / 1000)), 250)
    return () => {
      for (const type of TOUCHES) document.removeEventListener(type, touched, { capture: true })
      clearInterval(tick)
      // the count belongs to this stretch of watching: left standing, the next stretch would begin with it,
      // and "yes, keep going" would be answered with the same question again
      setQuiet(0)
    }
  }, [on])
  return { quiet: on ? quiet : 0, touch: () => { last.current = Date.now(); setQuiet(0) } }
}

/** runs something once a finger has stayed down on an element for a while: the staff's hidden way in */
export function useHold(ms: number, then: () => void): { onPointerDown: () => void; onPointerUp: () => void; onPointerLeave: () => void; onPointerCancel: () => void } {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latest = useRef(then)
  latest.current = then
  const stop = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null } }
  useEffect(() => stop, [])
  return {
    onPointerDown: () => { stop(); timer.current = setTimeout(() => { timer.current = null; latest.current() }, ms) },
    onPointerUp: stop, onPointerLeave: stop, onPointerCancel: stop,
  }
}
