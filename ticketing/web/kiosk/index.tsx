import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import type { KioskMe, KioskRun } from '../../shared/api-kiosk'
import { api, ApiFailure, setDeviceToken } from '../lib/api'
import { Safely } from '../ui/kit'
import { loadDevice, type StoredDevice } from './device'
import { Guest } from './Guest'
import './kiosk.css'
import { useHold, useLockdown } from './lock'
import { Setup } from './Setup'
import { StaffDoor } from './StaffDoor'
import { rightNow, type Closed, type Nothing } from './today'
import { say } from './words'

// The self-serve kiosk: a touch screen in the foyer where guests buy their own tickets for today.
// A screen with no key yet is set up by staff. A screen with a key belongs to guests: it is locked down, no staff session stays on it,
// and the only way out is the hidden corner (press and hold the top left for three seconds), which asks staff to sign in.

export default function Kiosk() {
  const [device, setDevice] = useState<StoredDevice | null>(() => loadDevice())
  return device ? <Running key={device.id} device={device} onStopped={() => setDevice(null)} /> : <Setup onStart={setDevice} />
}

type Mode =
  | { is: 'starting' }
  | { is: 'selling'; rules: KioskRun; practice: boolean; skew: number }
  /** the key was switched off, the exhibition was taken down, or there is no way to take a card: calm, not an error */
  | { is: 'closed'; why: Closed }
  /** the server cannot be reached */
  | { is: 'trouble' }

const LOOK_EVERY = 30_000
const RETRY_EVERY = 10_000
const HOLD_CORNER_MS = 3000

function Running({ device, onStopped }: { device: StoredDevice; onStopped: () => void }) {
  const [mode, setMode] = useState<Mode>({ is: 'starting' })
  const [door, setDoor] = useState(false)
  /** in guest mode, but with nothing to sell today: why */
  const [shut, setShut] = useState<Nothing | null>(null)
  const doorOpen = useRef(false)
  doorOpen.current = door
  const sells = useRef<string | null>(null)
  useLockdown(true)

  /** asks the server about this kiosk. closed = the key no longer works; offline = no answer. */
  const look = useCallback(async (): Promise<'ok' | 'closed' | 'offline'> => {
    setDeviceToken(device.token)
    const asked = Date.now()
    try {
      const me = await api.get<KioskMe>('/api/kiosk/me')
      const skew = Date.parse(me.now) - (asked + Date.now()) / 2
      const rules = me.run
      if (!rules || !me.practice) { setMode({ is: 'closed', why: rules ? 'card' : 'run' }); return 'closed' }   // nothing to sell, or (until a card reader is connected) no way to be paid
      sells.current = `${rules.name} · ${rules.city}`
      setMode(m => (m.is === 'selling' && m.practice === me.practice && JSON.stringify(m.rules) === JSON.stringify(rules) && Math.abs(m.skew - skew) < 2000 ? m : { is: 'selling', rules, practice: me.practice, skew }))
      return 'ok'
    } catch (e) {
      if (e instanceof ApiFailure && e.status === 401) { setMode({ is: 'closed', why: 'key' }); return 'closed' }
      return 'offline'
    }
  }, [device.token])

  // Starting, and starting again after trouble: first make sure no staff session is left on this screen, then ask about the kiosk.
  const start = useCallback(async (alive: () => boolean) => {
    setDeviceToken(device.token)
    if (doorOpen.current) return   // staff are at the panel right now: they sign themselves out when they leave it
    for (let tries = 0; tries < 2; tries++) {
      await api.post('/api/auth/logout').catch(() => {})
      try { await api.get('/api/auth/me') }                                      // an answer means somebody is still signed in
      catch (e) {
        if (!alive()) return
        if (e instanceof ApiFailure && e.status === 401) { if ((await look()) === 'offline' && alive()) setMode({ is: 'trouble' }); return }
        break
      }
    }
    if (alive()) setMode({ is: 'trouble' })
  }, [device.token, look])

  const starting = mode.is === 'starting' || mode.is === 'trouble'
  useEffect(() => {
    let alive = true
    if (starting) {
      void start(() => alive)
      const id = setInterval(() => void start(() => alive), RETRY_EVERY)
      return () => { alive = false; clearInterval(id) }
    }
    // selling or closed: keep looking. A key switched off in the back office closes the kiosk; switched on again, it opens.
    let missed = 0
    const id = setInterval(async () => {
      const seen = await look()
      if (!alive) return
      missed = seen === 'offline' ? missed + 1 : 0
      if (missed >= 2) setMode({ is: 'trouble' })   // one missed look is a blip, two is a kiosk that cannot sell
    }, LOOK_EVERY)
    return () => { alive = false; clearInterval(id) }
  }, [starting, start, look])
  useEffect(() => () => setDeviceToken(null), [])

  const onClosed = useCallback((why: Closed) => setMode({ is: 'closed', why }), [])
  const onTrouble = useCallback(() => setMode({ is: 'trouble' }), [])
  const corner = useHold(HOLD_CORNER_MS, () => setDoor(true))

  return (
    <div className="kiosk">
      {mode.is === 'selling'
        ? <Safely instead={<Broken wait={door} />}><Guest rules={mode.rules} practice={mode.practice} skew={mode.skew} paused={door} check={look} onShut={setShut} onClosed={onClosed} onTrouble={onTrouble} /></Safely>
        : mode.is === 'starting' ? <div className="kiosk-shut"><span className="spinner" role="status" aria-label="starting" /></div>
          : <Shut trouble={mode.is === 'trouble'} />}
      <div className="kiosk-corner" {...corner} />
      {door ? <StaffDoor device={device} sells={sells.current} now={rightNow(mode.is === 'selling' ? shut : mode.is === 'closed' ? mode.why : 'trouble')} onBack={() => setDoor(false)} onStopped={onStopped} /> : null}
    </div>
  )
}

/** a screen that could not be drawn: nobody stands here to reload the page, so it says so and starts afresh by itself. wait = staff have their panel open. */
function Broken({ wait }: { wait: boolean }) {
  useEffect(() => {
    if (wait) return
    const id = setTimeout(() => location.reload(), RETRY_EVERY)
    return () => clearTimeout(id)
  }, [wait])
  return <Shut trouble />
}

/** closed, or not working: said calmly, in both languages, because nobody has chosen one yet */
function Shut({ trouble }: { trouble: boolean }) {
  const what = trouble ? 'offline' : 'closed'
  return (
    <div className="kiosk-shut" role="status">
      <div className="kiosk-shut-in">
        <span className="wordmark" role="img" aria-label="imagine" />
        {(['en', 'es'] as const).map((locale, i) => (
          <Fragment key={locale}>
            {i ? <span className="kiosk-shut-rule" /> : null}
            <div className="kiosk-shut-say" lang={locale}>
              <h1>{say(locale, `${what}.title`)}</h1>
              <p>{say(locale, `${what}.sub`)}</p>
            </div>
          </Fragment>
        ))}
      </div>
    </div>
  )
}
