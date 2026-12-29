import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import type { Me, Role } from '../../shared/api-staff'
import { api, ApiFailure } from './api'
import { Button, Field, Loading, Note, TextInput, Wordmark } from '../ui/kit'

const LEVEL: Record<Role, number> = { door: 1, box_office: 2, manager: 3, owner: 4 }
export const atLeast = (me: Pick<Me, 'role'>, role: Role): boolean => LEVEL[me.role] >= LEVEL[role]

/** who is signed in on this device: undefined while asking, null when nobody is */
export function useSession() {
  const [me, setMe] = useState<Me | null | undefined>(undefined)
  useEffect(() => { api.get<Me>('/api/auth/me').then(setMe, () => setMe(null)) }, [])
  return {
    me,
    signIn: async (email: string, password: string) => { setMe(await api.post<Me>('/api/auth/login', { email, password })) },
    signOut: async () => { await api.post('/api/auth/logout').catch(() => {}); setMe(null) },
  }
}

export function SignIn({ title, onSignIn }: { title: string; onSignIn: (email: string, password: string) => Promise<void> }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setError('')
    try { await onSignIn(email, password) } catch (err) { setError(err instanceof ApiFailure ? err.message : 'that did not work: try again') } finally { setBusy(false) }
  }
  return (
    <div className="center" style={{ minHeight: '100dvh' }}>
      <form className="card pad stack" style={{ width: 'min(420px, 100%)', gap: 18, padding: 28, textAlign: 'left' }} onSubmit={submit}>
        <div className="stack" style={{ gap: 6 }}>
          <Wordmark size={24} />
          <h1 style={{ fontSize: 26 }}>{title}</h1>
        </div>
        <Field label="email"><TextInput type="email" name="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} autoFocus /></Field>
        <Field label="password"><TextInput type="password" name="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} /></Field>
        {error ? <Note tone="bad">{error}</Note> : null}
        <Button type="submit" variant="primary" block busy={busy}>sign in</Button>
      </form>
    </div>
  )
}

/** shows what is inside only to signed-in staff of at least a role; otherwise the sign-in form or a plain "not for your account" */
export function StaffOnly({ min, title, children }: { min: Role; title: string; children: (me: Me, signOut: () => Promise<void>) => ReactNode }) {
  const { me, signIn, signOut } = useSession()
  if (me === undefined) return <Loading />
  if (me === null) return <SignIn title={title} onSignIn={signIn} />
  if (!atLeast(me, min)) {
    return (
      <div className="center" style={{ minHeight: '100dvh' }}>
        <p className="strong">your account cannot open this part.</p>
        <p className="muted">ask a manager, or sign in with another account.</p>
        <Button onClick={signOut}>sign out</Button>
      </div>
    )
  }
  return <>{children(me, signOut)}</>
}

/** what practice mode means for staff. With a sending service emails really leave in practice mode too, so nothing is said about them then. */
export const PracticeStrip = ({ mail }: Pick<Me, 'mail'>) => (
  <div className="practice no-print"><b>practice mode</b> · payments are pretend{mail ? '' : ' and emails stay in the back office'}</div>
)
