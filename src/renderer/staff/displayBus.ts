// Operator window -> guest-facing display (second screen / projector) over BroadcastChannel('imagine-display').
// Frames are small ImageBitmaps (~15 fps) plus tiny events. Works across windows of the same origin, in Electron and in a plain browser.
export const DISPLAY_CHANNEL = 'imagine-display'
export const DISPLAY_FPS = 15
/** how long guests see their finished photo before the live picture comes back */
export const PHOTO_MS = 9000

export type DisplayMsg =
  | { type: 'frame'; bitmap: ImageBitmap }
  | { type: 'countdown'; n: number }          // 0 = hide
  | { type: 'flash' }
  | { type: 'scene'; name: string }
  | { type: 'next'; text: string }            // 'next please', '' to clear
  /** the finished photo, with the number on the guest's slip. ms 0 = until something else happens */
  | { type: 'photo'; url: string; ticket?: string; link?: string; ms?: number }
  | { type: 'live' }                          // back to the live picture
  | { type: 'look'; mirror: boolean; accent?: string }
  | { type: 'hello' }                         // display -> operator: i'm open, please send state + frames
  | { type: 'bye' }

const hasBC = () => typeof BroadcastChannel !== 'undefined'

/** operator side. Frames are only produced while a display is listening (it says hello every 2s). */
export function createDisplayPublisher() {
  const ch = hasBC() ? new BroadcastChannel(DISPLAY_CHANNEL) : null
  let lastHello = 0
  let onHello: () => void = () => {}
  if (ch) ch.onmessage = e => {
    const m = e.data as DisplayMsg
    if (m?.type === 'hello') { const fresh = Date.now() - lastHello > 5000; lastHello = Date.now(); if (fresh) onHello() } else if (m?.type === 'bye') lastHello = 0
  }
  return {
    get listening() { return !!ch && Date.now() - lastHello < 5000 },
    /** a display (re)connected and knows nothing yet */
    set onHello(f: () => void) { onHello = f },
    send(m: DisplayMsg) { try { ch?.postMessage(m) } catch { /* bitmap detached or channel closed */ } },
    close() { try { ch?.close() } catch { /* noop */ } }
  }
}

/** display side */
export function createDisplayReceiver(on: (m: DisplayMsg) => void) {
  const ch = hasBC() ? new BroadcastChannel(DISPLAY_CHANNEL) : null
  if (ch) ch.onmessage = e => on(e.data as DisplayMsg)
  const hello = () => { try { ch?.postMessage({ type: 'hello' } satisfies DisplayMsg) } catch { /* noop */ } }
  hello()
  const t = window.setInterval(hello, 2000)
  const bye = () => { try { ch?.postMessage({ type: 'bye' } satisfies DisplayMsg) } catch { /* noop */ } }
  window.addEventListener('pagehide', bye)
  return { close() { window.clearInterval(t); window.removeEventListener('pagehide', bye); bye(); try { ch?.close() } catch { /* noop */ } } }
}
