import { useEffect, useState, type FormEvent } from 'react'
import type { KioskDeviceCreated } from '../../shared/api-kiosk'
import type { Me, StaffRun } from '../../shared/api-staff'
import { mediumDate } from '../../shared/format'
import { api, ApiFailure } from '../lib/api'
import { useLoad } from '../lib/hooks'
import { atLeast, SignedIn, SignIn, useSession } from '../lib/session'
import { Button, Failed, Field, Loading, Note, Select, TextInput, Wordmark } from '../ui/kit'
import { saveDevice, type StoredDevice } from './device'

// Turning a screen into a kiosk. Staff do this once, standing at the screen: sign in, pick the exhibition, name the kiosk, start.
// The kiosk's key goes straight into this screen's own storage and is shown to nobody.

export function Setup({ onStart }: { onStart: (device: StoredDevice) => void }) {
  // the same holder as the staff door: staff screens drawn larger on a large screen, since staff stand at it too
  return <div className="kiosk-staff"><Staff onStart={onStart} /></div>
}

function Staff({ onStart }: { onStart: (device: StoredDevice) => void }) {
  const { me, gone, signIn, signOut } = useSession()
  if (me === undefined) return <Loading />
  if (me === null) return <SignIn title="set up this kiosk" onSignIn={signIn} />
  if (!atLeast(me, 'manager')) {
    return (
      <div className="kiosk-setup">
        <div className="card kiosk-staff-card">
          <Wordmark size={24} />
          <h1>set up this kiosk</h1>
          <p className="strong">your account cannot set up a kiosk.</p>
          <p className="muted">ask a manager, or sign in with another account.</p>
          <Button onClick={signOut}>sign out</Button>
        </div>
      </div>
    )
  }
  return <SignedIn me={me} gone={gone} signIn={signIn}><SetupForm me={me} signOut={signOut} onStart={onStart} /></SignedIn>
}

// the list says the exhibition and its city; the line under it says the rest for the one chosen, so nothing is cut short in the list
const about = (r: StaffRun): string => `${r.name} · ${r.city}`
const more = (r: StaffRun): string =>
  `${r.venue}, ${r.city}${r.state === 'soon' ? ` · opens ${mediumDate(r.starts_on, 'en')}` : ''}${r.state === 'ended' ? ' · this exhibition has ended' : ''}${r.status === 'paused' ? ' · sales paused' : ''}${r.is_example ? ' · example' : ''}`

function SetupForm({ me, signOut, onStart }: { me: Me; signOut: () => Promise<void>; onStart: (device: StoredDevice) => void }) {
  // a draft has no tickets to sell yet: a kiosk for it would only ever say "closed"
  const runs = useLoad(async () => (await api.get<StaffRun[]>('/api/staff/runs')).filter(r => r.status !== 'draft'), [])
  const [runId, setRunId] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiFailure | null>(null)
  useEffect(() => { if (!runId && runs.data?.length) setRunId((runs.data.find(r => r.state === 'open' && r.status === 'on_sale') ?? runs.data[0]).id) }, [runs.data, runId])

  const start = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true); setError(null)
    try {
      const made = await api.post<KioskDeviceCreated>('/api/kiosk/devices', { name: name.trim(), run_id: runId })
      const device: StoredDevice = { id: made.id, token: made.token, name: name.trim() }
      if (!saveDevice(device)) {
        // a kiosk that forgets its key when the browser restarts is no use: take the key back and say why
        await api.post(`/api/kiosk/devices/${made.id}/revoke`).catch(() => {})
        throw new ApiFailure(0, 'storage', 'this browser will not keep the kiosk\'s key. leave private browsing, then try again.')
      }
      await signOut()   // from here on this screen belongs to guests: no staff session stays on it
      onStart(device)
    } catch (err) {
      setError(err instanceof ApiFailure ? err : new ApiFailure(0, 'error', 'that did not work: try again'))
      setBusy(false)
    }
  }

  if (runs.loading && !runs.data) return <Loading />
  if (runs.error && !runs.data) return <Failed error={runs.error} retry={runs.reload} />
  const list = runs.data ?? []
  const chosen = list.find(r => r.id === runId)
  return (
    <div className="kiosk-setup">
      <form className="card kiosk-staff-card" onSubmit={start}>
        <div className="stack" style={{ gap: 6 }}>
          <Wordmark size={24} />
          <h1>set up this kiosk</h1>
          <p className="muted small">this screen will sell tickets for today to guests, on its own. signed in as <span className="keep">{me.name}</span>.</p>
        </div>
        {list.length ? (
          <>
            <Field label="exhibition" hint={chosen ? <span className="keep">{more(chosen)}</span> : undefined}>
              <Select name="run" value={runId} onChange={e => setRunId(e.target.value)} required>
                {list.map(r => <option key={r.id} value={r.id}>{about(r)}</option>)}
              </Select>
            </Field>
            <Field label="name of this kiosk" hint="where it stands, so you can tell kiosks apart: foyer left" error={error?.fields?.name}>
              <TextInput name="name" value={name} onChange={e => setName(e.target.value)} placeholder="foyer left" maxLength={60} required autoComplete="off" bad={!!error?.fields?.name} />
            </Field>
            {error && !error.fields?.name ? <Note tone="bad">{error.message}</Note> : null}
            <Note>when it starts you are signed out, so guests can never reach the staff pages. to stop the kiosk later, press and hold the top-left corner of the screen for three seconds and sign in.</Note>
            <Button type="submit" variant="primary" size="big" block busy={busy} disabled={!runId || !name.trim()}>start this kiosk</Button>
          </>
        ) : <Note tone="warn">there is no exhibition to sell yet. add one in the back office first.</Note>}
        <Button onClick={signOut} disabled={busy}>sign out</Button>
      </form>
    </div>
  )
}
