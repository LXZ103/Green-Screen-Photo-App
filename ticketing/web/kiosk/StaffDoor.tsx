import { useEffect, useRef } from 'react'
import { api, ApiFailure, setDeviceToken } from '../lib/api'
import { useAction } from '../lib/hooks'
import { atLeast, SignIn, useSession } from '../lib/session'
import { Button, Loading, Note, Wordmark } from '../ui/kit'
import { clearDevice, type StoredDevice } from './device'
import { useQuiet } from './lock'

// The way out for staff, behind the top-left corner: sign in, then stop the kiosk. Guests never see it unless they hold the corner
// for three seconds, and then all they find is a sign-in and a way back.

/** seconds nobody touches the panel before it locks itself again */
const LOCK_AFTER = 60

export function StaffDoor({ device, sells, state, onBack, onStopped }: {
  device: StoredDevice
  /** the exhibition this kiosk sells, when known */
  sells: string | null
  state: 'selling' | 'closed' | 'trouble'
  onBack: () => void
  onStopped: () => void
}) {
  const { me, signIn, signOut } = useSession()
  const { quiet } = useQuiet(true)
  const left = useRef(false)

  /** back to the kiosk, never leaving a staff session behind on a screen guests use */
  const leave = async () => {
    if (left.current) return
    left.current = true
    await signOut()
    onBack()
  }
  // staff walked away: lock up
  useEffect(() => { if (quiet >= LOCK_AFTER) void leave() })

  const stop = useAction(async () => {
    try { await api.post(`/api/kiosk/devices/${device.id}/revoke`) }
    catch (e) { if (!(e instanceof ApiFailure && e.status === 404)) throw e }   // already gone from the back office: still clear this screen
    clearDevice()
    setDeviceToken(null)
    left.current = true
    await signOut()
    onStopped()
  })

  const facts = (
    <dl className="kiosk-staff-facts">
      <dt>kiosk</dt><dd className="keep">{device.name || 'no name'}</dd>
      {sells ? <><dt>sells</dt><dd className="keep">{sells}</dd></> : null}
      <dt>right now</dt><dd>{state === 'selling' ? 'selling tickets for today' : state === 'closed' ? 'closed: its key has been switched off' : 'cannot reach the server'}</dd>
    </dl>
  )

  return (
    <div className="kiosk-staff">
      {me === undefined ? <Loading /> : me === null ? (
        <>
          <SignIn title="staff: sign in to stop this kiosk" onSignIn={signIn} />
          <Button onClick={leave}>back to the kiosk</Button>
        </>
      ) : (
        <div className="card kiosk-staff-card">
          <div className="stack" style={{ gap: 6 }}>
            <Wordmark size={24} />
            <h1>this kiosk</h1>
            <p className="muted small">signed in as <span className="keep">{me.name}</span>. this panel closes by itself after a minute.</p>
          </div>
          {facts}
          {atLeast(me, 'manager') ? (
            <>
              <Note>stopping switches this kiosk's key off for good and clears it from this screen. to sell here again, set the kiosk up again.</Note>
              {stop.error ? <Note tone="bad">{stop.error.message}</Note> : null}
              <Button variant="primary" size="big" block busy={stop.busy} onClick={() => stop.run()}>stop this kiosk</Button>
            </>
          ) : <Note tone="warn">your account cannot stop a kiosk. ask a manager.</Note>}
          <Button block disabled={stop.busy} onClick={leave}>sign out and go back to the kiosk</Button>
        </div>
      )}
    </div>
  )
}
