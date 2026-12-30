import { Suspense, lazy, useEffect, useRef, useState, Component, type ReactNode } from 'react'
import KioskApp from './kiosk/KioskApp'
import PinPad from './kiosk/PinPad'
import Wordmark from './kiosk/Wordmark'
import StaffApp from './staff/StaffApp'
import DisplayView from './staff/DisplayView'
import DemoGallery, { galleryIdFromHash } from './DemoGallery'
import Home, { type AdminStart } from './home/Home'
import { startsOnHome, SUITE_AT } from './home/homeLogic'
import './staff/staff.css'

type Screen = 'main' | 'pin' | 'admin'
type Which = 'staff' | 'kiosk'
/** imagination station: the home screen with its two tiles, or the photo booth itself. null until the settings say which */
type Where = 'home' | 'booth'
interface AdminProps { onExit(): void; onHome?(): void; start?: AdminStart }

const AdminApp = lazy(async () => {
  try {
    // the admin module is written separately; a missing/broken module must never take the kiosk down
    return await import('./admin/AdminApp') as { default: (p: AdminProps) => ReactNode } as never
  } catch {
    return { default: ({ onExit }: AdminProps) => (
      <div className="err-card"><h2>admin isn't available</h2><p>the admin screen could not be loaded.</p>
        <button className="im-btn" onClick={onExit}>back</button></div>
    ) } as never
  }
})

class Boundary extends Component<{ onExit(): void; children: ReactNode }, { err: boolean }> {
  state = { err: false }
  static getDerivedStateFromError() { return { err: true } }
  render() {
    return this.state.err
      ? <div className="err-card"><h2>admin hit a snag</h2><button className="im-btn" onClick={this.props.onExit}>back</button></div>
      : this.props.children
  }
}

const isDisplayHash = () => /^#\/display\b/.test(location.hash)
/** ?mode=kiosk|staff, or #/kiosk | #/staff */
function urlMode(): Which | null {
  try {
    const q = new URLSearchParams(location.search).get('mode')
    if (q === 'kiosk' || q === 'staff') return q
  } catch { /* ignore */ }
  const m = location.hash.match(/^#\/(kiosk|staff)\b/)
  return m ? (m[1] as Which) : null
}
const rememberMode = (w: Which) => {
  try { const u = new URL(location.href); u.searchParams.set('mode', w); history.replaceState(null, '', u.toString()) } catch { /* ignore */ }
}
/** the booth was chosen in this window: a reload comes back to it. forgotten when the app is closed, and when staff go back to the home screen */
const boothChosen = {
  get() { try { return sessionStorage.getItem(SUITE_AT) === 'booth' } catch { return false } },
  set(v: boolean) { try { if (v) sessionStorage.setItem(SUITE_AT, 'booth'); else sessionStorage.removeItem(SUITE_AT) } catch { /* ignore */ } }
}

function ModeChooser({ onPick }: { onPick(w: Which): void }) {
  return (
    <main className="mode-pick">
      <Wordmark size={72} />
      <h1>how will you run the booth today?</h1>
      <div className="cards">
        <button className="mode-card primary" onClick={() => onPick('staff')} autoFocus>
          <b>staff mode</b>
          <span>an attendant lines each group up in front of the green screen and presses capture. fast, one picture per party, line after line.</span>
          <small>RECOMMENDED · LAPTOP OR TABLET</small>
        </button>
        <button className="mode-card" onClick={() => onPick('kiosk')}>
          <b>self-serve booth</b>
          <span>guests walk up, tap, pose, pick a scene and print on their own. no attendant needed.</span>
          <small>TOUCH KIOSK</small>
        </button>
      </div>
      <p className="note">demo mode · nothing is uploaded or emailed · you can switch any time from the corner</p>
    </main>
  )
}

function DemoSwitch({ which, onPick }: { which: Which; onPick(w: Which): void }) {
  // kiosk: the badge is a real footer strip (the kiosk shrinks to make room), so it can never cover a button on a phone
  useEffect(() => {
    if (which !== 'kiosk') return
    document.documentElement.classList.add('demo-foot')
    return () => document.documentElement.classList.remove('demo-foot')
  }, [which])
  return (
    <div className={`demo-switch${which === 'staff' ? ' top' : ' foot'}`} role="group" aria-label="demo mode" title="demo mode · nothing is uploaded or emailed">
      <span>{which === 'staff' ? 'demo' : 'demo · nothing is uploaded'}</span>
      <button aria-pressed={which === 'staff'} onClick={() => onPick('staff')}>staff</button>
      <button aria-pressed={which === 'kiosk'} onClick={() => onPick('kiosk')}>self-serve</button>
    </div>
  )
}

export default function App({ demo = false }: { demo?: boolean }) {
  const forced = useRef(urlMode())
  const [which, setWhich] = useState<Which | null>(forced.current)
  const [screen, setScreen] = useState<Screen>('main')
  // the web demo and an address that forces a mode never see the home screen: they start on the booth, as they always have
  const [where, setWhere] = useState<Where | null>(demo || forced.current ? 'booth' : null)
  const [adminStart, setAdminStart] = useState<AdminStart>()
  const [display, setDisplay] = useState(isDisplayHash)
  const taps = useRef<number[]>([])
  const [galleryId, setGalleryId] = useState<string | null>(() => (demo ? galleryIdFromHash(location.hash) : null))
  useEffect(() => {
    const on = () => { setDisplay(isDisplayHash()); if (demo) setGalleryId(galleryIdFromHash(location.hash)) }
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [demo])

  // Electron: settings.mode picks the console ('staff' by default); a ?mode= override wins.
  // The same read says where to start: on imagination station's home screen, or straight on the booth. If the settings
  // cannot be read the booth opens, as it always has.
  const readMode = () => window.booth.settings.get()
    .then(s => {
      setWhich(s.mode === 'kiosk' ? 'kiosk' : 'staff')
      setWhere(w => w ?? (startsOnHome({ demo, forced: !!forced.current, display, selfServe: s.mode === 'kiosk', startOn: s.suite?.startOn, resumed: boothChosen.get() }) ? 'home' : 'booth'))
    })
    .catch(() => { setWhich('staff'); setWhere(w => w ?? 'booth') })
  useEffect(() => { if (!demo && !display && which === null) void readMode() }, [demo, display, which])  // eslint-disable-line react-hooks/exhaustive-deps

  // hidden entry for the self-serve kiosk: 5 taps in the top-left corner within 3 seconds
  const tap = () => {
    const now = Date.now()
    taps.current = [...taps.current.filter(t => now - t < 3000), now]
    if (taps.current.length >= 5) { taps.current = []; setScreen('pin') }
  }
  useEffect(() => { if (screen === 'main') taps.current = [] }, [screen])

  const pick = (w: Which) => { setWhich(w); setScreen('main'); if (demo) rememberMode(w) }
  // the home screen exists only in the desktop app, and only when the address does not force a mode
  const suite = !demo && !forced.current
  const toBooth = () => { if (suite) boothChosen.set(true); setWhere('booth') }
  const openAdmin = (start?: AdminStart) => { setAdminStart(start); setScreen('admin') }
  /** "back to the booth": always the booth, also when admin was opened from the home screen */
  const exitAdmin = () => {
    setScreen('main'); toBooth()
    // settings may have changed the operating mode (not in demo, where the corner switcher decides, nor with a ?mode= override)
    if (suite) void readMode()
  }
  /** imagination station's home screen, from admin or from the staff console's header */
  const goHome = () => {
    boothChosen.set(false); setScreen('main'); setWhere('home')
    void readMode() // the tile says which way the booth runs, and admin may just have changed that
  }

  if (display) return <DisplayView />
  if (galleryId) return <DemoGallery id={galleryId} />
  if (screen === 'admin') {
    return (
      <Boundary onExit={exitAdmin}>
        <Suspense fallback={<div className="err-card"><p>loading admin...</p></div>}>
          <AdminApp onExit={exitAdmin} onHome={suite ? goHome : undefined} start={adminStart} />
        </Suspense>
      </Boundary>
    )
  }
  if (which === null || where === null) return demo ? <ModeChooser onPick={pick} /> : <div style={{ position: 'fixed', inset: 0, background: '#181818' }} />
  if (where === 'home') return <Home onBooth={toBooth} onAdmin={openAdmin} />

  if (which === 'staff') {
    return (
      <StaffApp onAdmin={() => openAdmin()} onHome={suite ? goHome : undefined} onSwitchToKiosk={() => pick('kiosk')} demoSwitch={demo ? <DemoSwitch which="staff" onPick={pick} /> : undefined} />
    )
  }
  return (
    <>
      <KioskApp />
      <button className="hot-corner" aria-label="" tabIndex={-1} onPointerDown={tap} />
      {screen === 'pin' && <PinPad onCancel={() => setScreen('main')} onOk={() => openAdmin()} />}
      {demo && <DemoSwitch which="kiosk" onPick={pick} />}
    </>
  )
}
