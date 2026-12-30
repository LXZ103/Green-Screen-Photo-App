import { Fragment, useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { Me, Role } from '../../shared/api-staff'
import { Button, Field, Loading, Note, Sheet, TextInput, Wordmark } from '../ui/kit'
import { api, ApiFailure, staffSession } from './api'
import { useStaffSession } from './hooks'

const LEVEL: Record<Role, number> = { door: 1, box_office: 2, manager: 3, owner: 4 }
export const atLeast = (me: Pick<Me, 'role'>, role: Role): boolean => LEVEL[me.role] >= LEVEL[role]

/**
 * who is signed in on this device: undefined while asking, null when nobody is.
 * gone: the server does not know this person any more. All tabs of a browser share one session, so signing out in one of them, or starting a kiosk there, ends it in the others.
 */
export function useSession() {
  const [me, setMe] = useState<Me | null | undefined>(undefined)
  const [gone, setGone] = useState(false)
  const known = useRef({ me, gone })
  known.current = { me, gone }
  const arrive = useCallback((next: Me) => {
    const was = known.current
    if (JSON.stringify(next) !== JSON.stringify(was.me)) setMe(next)
    setGone(false)
    if (was.gone && was.me?.id === next.id) staffSession.dispatchEvent(new Event('back'))
  }, [])
  useStaffSession('gone', () => setGone(true))
  useEffect(() => {
    api.get<Me>('/api/auth/me').then(arrive, () => setMe(null))
    const look = () => { api.get<Me>('/api/auth/me').then(arrive, () => {}) }
    // somebody may have signed out or in while another tab was looked at
    const seen = () => { if (document.visibilityState === 'visible') look() }
    // a file is fetched by the browser itself: when nobody is signed in any more none comes, and nothing here would say why
    const press = (e: MouseEvent) => { if ((e.target as Element).closest('a[download]')) look() }
    document.addEventListener('visibilitychange', seen); document.addEventListener('click', press)
    return () => { document.removeEventListener('visibilitychange', seen); document.removeEventListener('click', press) }
  }, [arrive])
  return {
    me, gone,
    signIn: async (email: string, password: string) => arrive(await api.post<Me>('/api/auth/login', { email, password })),
    signOut: async () => { await api.post('/api/auth/logout').catch(() => {}); setMe(null) },
  }
}
type Session = ReturnType<typeof useSession>

/** who: the email address of whoever was signed in here, so that only the password has to be typed. id: the password field's */
function Fields({ who = '', id, onSignIn }: { who?: string; id?: string; onSignIn: Session['signIn'] }) {
  const [email, setEmail] = useState(who)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    // a handheld scanner types what it reads into the field that has the focus: a web address. The server counts wrong passwords and stops listening after a few
    if (/^https?:\/\//i.test(password.trim())) { setPassword(''); setError('that was a scanned code, not a password. sign in first, then scan it again.'); return }
    setBusy(true); setError('')
    try { await onSignIn(email, password) } catch (err) { setError(err instanceof ApiFailure ? err.message : 'that did not work: try again') } finally { setBusy(false) }
  }
  return (
    <form className="stack" style={{ gap: 18 }} onSubmit={submit}>
      <Field label="email"><TextInput type="email" name="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} autoFocus={!who} /></Field>
      <Field label="password"><TextInput id={id} type="password" name="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} /></Field>
      {error ? <Note tone="bad">{error}</Note> : null}
      <Button type="submit" variant="primary" block busy={busy}>sign in</Button>
    </form>
  )
}

export function SignIn({ title, onSignIn }: { title: string; onSignIn: Session['signIn'] }) {
  return (
    <div className="center" style={{ minHeight: '100dvh' }}>
      <div className="card pad stack" style={{ width: 'min(420px, 100%)', gap: 18, padding: 28, textAlign: 'left' }}>
        <div className="stack" style={{ gap: 6 }}>
          <Wordmark size={24} />
          <h1 style={{ fontSize: 26 }}>{title}</h1>
        </div>
        <Fields onSignIn={onSignIn} />
      </div>
    </div>
  )
}

function SignedOut({ me, onSignIn }: { me: Me; onSignIn: Session['signIn'] }) {
  const id = useId()
  // the panel takes the focus when it opens: hand it on to the one field that is still empty
  useEffect(() => { document.getElementById(id)?.focus() }, [id])
  return (
    <Sheet open title="you are signed out">
      <div className="stack" style={{ gap: 18 }}>
        <p className="muted">sign in again to go on where you were. if somebody else signs in, this page starts from the beginning.</p>
        <Fields who={me.email} id={id} onSignIn={onSignIn} />
      </div>
    </Sheet>
  )
}

/**
 * The page of whoever is signed in. When nobody is any more, the sign-in form comes up over it by itself and the page waits behind it as it was:
 * the same person goes on where they were, for somebody else it starts from the beginning.
 */
export const SignedIn = ({ me, gone, signIn, children }: Pick<Session, 'gone' | 'signIn'> & { me: Me; children: ReactNode }) => (
  <Fragment key={me.id}>
    {children}
    {gone ? <SignedOut me={me} onSignIn={signIn} /> : null}
  </Fragment>
)

/** shows what is inside only to signed-in staff of at least a role; otherwise the sign-in form or a plain "not for your account" */
export function StaffOnly({ min, title, children }: { min: Role; title: string; children: (me: Me, signOut: () => Promise<void>) => ReactNode }) {
  const { me, gone, signIn, signOut } = useSession()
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
  return <SignedIn me={me} gone={gone} signIn={signIn}>{children(me, signOut)}</SignedIn>
}

/** what practice mode means for staff. With a sending service emails really leave in practice mode too, so nothing is said about them then. */
export const PracticeStrip = ({ mail }: Pick<Me, 'mail'>) => (
  <div className="practice no-print"><b>practice mode</b> · payments are pretend{mail ? '' : ' and emails stay in the back office'}</div>
)
