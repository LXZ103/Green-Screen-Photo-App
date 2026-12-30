// imagination station's home screen: what this computer opens on when it runs the photo booth and tickets side by side.
// Two tiles and nothing red: red is "the one thing to press", and here there are two things. Focus is white.
import { useEffect, useRef, useState } from 'react'
import { cleanError } from '../../shared/friendly'
import type { VenueSettings } from '../../shared/types'
import PinPad from '../kiosk/PinPad'
import Wordmark from '../kiosk/Wordmark'
import { Icon, type IconName } from '../theme/Icon'
import { homeKey, homeTiles, type HomeTile, type HomeTileId } from './homeLogic'
import './home.css'

/** where admin opens when it is reached from here */
export interface AdminStart { tab: string; section?: string }
const ICONS: Record<HomeTileId, IconName> = { booth: 'camera', tickets: 'ticket' }

export default function Home({ onBooth, onAdmin }: { onBooth(): void; onAdmin(start?: AdminStart): void }) {
  /** undefined: still reading. null: the settings could not be read, so the tiles show what a new booth would */
  const [settings, setSettings] = useState<VenueSettings | null>()
  /** the pin pad is up, and where admin opens once the pin is right */
  const [pin, setPin] = useState<'admin' | 'setup' | null>(null)
  const [opening, setOpening] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const tiles = settings === undefined ? [] : homeTiles(settings)
  /** one tile has a third line (where to set it up): the other keeps the room for one, so the two names stay level */
  const third = tiles.some(t => t.more)
  const refs = useRef<(HTMLButtonElement | null)[]>([])

  useEffect(() => {
    document.title = 'imagination station'
    let live = true
    window.booth.settings.get().then(s => { if (live) setSettings(s) }).catch(() => { if (live) setSettings(null) })
    return () => { live = false }
  }, [])

  const open = (t: HomeTile | undefined) => {
    if (!t) return
    setNote(null)
    if (t.id === 'booth') { onBooth(); return }
    // no address yet: nothing is opened. the way to add one is behind the pin, like the rest of admin
    if (!t.ready) { setPin('setup'); return }
    if (opening) return
    setOpening(true)
    window.booth.tickets.open()
      .then(() => setNote({ ok: true, text: 'tickets is open in its own window.' }))
      .catch(e => setNote({ ok: false, text: cleanError(e, 'tickets did not open. try again.') }))
      .finally(() => setOpening(false))
  }

  // 1 and 2 open a tile, the arrows move the focus, enter opens. the pin pad takes the keyboard while it is up
  const live = useRef({ tiles, pin, open })
  live.current = { tiles, pin, open }
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const now = live.current
      if (now.pin || e.ctrlKey || e.metaKey || e.altKey) return
      const a = homeKey(e.key, refs.current.findIndex(r => !!r && r === document.activeElement), now.tiles.length)
      if (!a) return
      e.preventDefault()
      if (a.type === 'focus') refs.current[a.index]?.focus()
      else if (!e.repeat) now.open(now.tiles[a.index])
    }
    window.addEventListener('keydown', down)
    return () => window.removeEventListener('keydown', down)
  }, [])

  return (
    <div className="hm">
      <main className="hm-main">
        <header className="hm-brand">
          <Wordmark size={56} />
          <h1>imagination station</h1>
        </header>
        <div className="hm-tiles" role="group" aria-label="what to open">
          {tiles.map((t, i) => (
            <button key={t.id} type="button" ref={el => { refs.current[i] = el }} className={`hm-tile${t.ready ? '' : ' off'}`} onClick={() => open(t)}
              aria-keyshortcuts={t.key} aria-busy={t.id === 'tickets' && opening ? true : undefined}>
              <span className="hm-ico"><Icon name={ICONS[t.id]} size={34} /></span>
              <kbd aria-hidden="true">{t.key}</kbd>
              <b>{t.title}</b>
              <span className="hm-line">{!t.ready && <i aria-hidden="true" />}{t.id === 'tickets' && opening ? 'opening…' : t.line}</span>
              {t.more ? <span className="hm-more">{t.more}</span> : third && <span className="hm-more" aria-hidden="true">{'\u00a0'}</span>}
            </button>
          ))}
        </div>
        <p className={`hm-note${note && !note.ok ? ' bad' : ''}`} role="status" aria-live="polite">{note?.text ?? ''}</p>
      </main>
      <footer className="hm-foot">
        <span className="hm-venue">{settings?.venueName ?? ''}</span>
        <span className="hm-keys">press <kbd>1</kbd> or <kbd>2</kbd>, or use the arrow keys and <kbd>enter</kbd></span>
        <span className="hm-foot-end"><button type="button" className="hm-quiet" onClick={() => setPin('admin')} title="admin (needs the pin)"><Icon name="lock" size={18} /> admin</button></span>
      </footer>
      {pin && <PinPad onCancel={() => setPin(null)} onOk={() => { const to = pin; setPin(null); onAdmin(to === 'setup' ? { tab: 'settings', section: 'ad-suite' } : undefined) }} />}
    </div>
  )
}
