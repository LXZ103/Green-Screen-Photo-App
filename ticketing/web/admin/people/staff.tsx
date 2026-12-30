import { useEffect, useState, type ReactNode } from 'react'
import type { AdminStaff, NewStaffInput } from '../../../shared/api-admin'
import { STAFF_ROLES } from '../../../shared/api-admin'
import type { Role } from '../../../shared/api-staff'
import { api, ApiFailure } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Badge, Button, Field, TextInput, useToast } from '../../ui/kit'
import { Confirm, Dialog, DialogFoot, MainButton, Page, Problem, Switch, useForm, Waiting, type Form } from '../parts/parts'
import { ago, plural, ROLE } from '../parts/words'

/** who can sign in, and as what. Owners only. */
export default function Staff() {
  const list = useLoad(() => api.get<AdminStaff[]>('/api/admin/staff'), [])
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<AdminStaff | null>(null)
  const [password, setPassword] = useState<AdminStaff | null>(null)
  const [off, setOff] = useState<AdminStaff | null>(null)
  const [busy, setBusy] = useState('')
  const [failed, setFailed] = useState<string | null>(null)
  const toast = useToast()
  const put = (s: AdminStaff) => list.set((list.data ?? []).some(x => x.id === s.id) ? (list.data ?? []).map(x => (x.id === s.id ? s : x)) : [...(list.data ?? []), s])

  const setActive = async (s: AdminStaff, active: boolean): Promise<boolean> => {
    setBusy(s.id); setFailed(null)
    try { put(await api.patch<AdminStaff>(`/api/admin/staff/${s.id}`, { active })); toast(active ? `${s.name} can sign in again` : `${s.name} is switched off and signed out everywhere`); return true }
    catch (e) { const said = e instanceof ApiFailure ? e.message : 'that could not be saved'; setFailed(said); if (active) toast(said, true); return false }
    finally { setBusy('') }
  }

  return (
    <Page title="staff" sub="everyone who can sign in, and what each of them may do"
      actions={<MainButton icon="plus" onClick={() => setAdding(true)}>add a person</MainButton>}>
      <Waiting of={list}>{rows => (
        <div className="bo-table-card scroll-x">
          <table className="table">
            <thead><tr><th>person</th><th>role</th><th className="bo-wide-only">last signed in</th><th>can sign in</th><th aria-label="actions" /></tr></thead>
            <tbody>
              {rows.map(s => (
                <tr key={s.id} className={s.active ? '' : 'bo-off'}>
                  <td><div className="bo-two-line"><span className="strong keep">{s.name}{s.you ? <span className="faint" style={{ fontWeight: 400 }}> · you</span> : null}</span><small className="keep">{s.email}</small></div></td>
                  <td><div className="bo-two-line"><span>{ROLE[s.role].label}</span></div></td>
                  <td className="bo-wide-only"><div className="bo-two-line"><span>{ago(s.last_login_at)}</span>{s.sessions ? <small>signed in on {plural(s.sessions, 'device')}</small> : null}</div></td>
                  <td>
                    {s.you ? <Badge tone="ok">on</Badge>
                      : <Switch on={s.active} disabled={busy === s.id} label={<span className="sr">{s.name} can sign in</span>} onChange={on => { if (on) void setActive(s, true); else { setFailed(null); setOff(s) } }} />}
                  </td>
                  <td className="right bo-nowrap">
                    <span className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
                      <Button size="small" icon="edit" onClick={() => setEditing(s)}>edit</Button>
                      <Button size="small" icon="lock" onClick={() => setPassword(s)}>password</Button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}</Waiting>
      <p className="bo-help">an account is never deleted, so the activity log keeps its names: switch it off instead. there is always at least one owner.</p>

      <AddDialog open={adding} onClose={() => setAdding(false)} onSaved={put} />
      <EditDialog person={editing} onClose={() => setEditing(null)} onSaved={put} />
      <PasswordDialog person={password} onClose={() => setPassword(null)} onDone={list.reload} />
      <Confirm open={!!off} onClose={() => setOff(null)} busy={!!busy} error={failed} title={off ? `switch off ${off.name}?` : ''} label="switch off"
        onYes={async () => { if (off && await setActive(off, false)) setOff(null) }}>
        <p>they are signed out everywhere at once{off?.sessions ? ` (${plural(off.sessions, 'device')} right now)` : ''} and cannot sign in again until you switch the account back on.</p>
        <p>nothing they did is removed: their sales and the activity log stay as they are.</p>
      </Confirm>
    </Page>
  )
}

function RolePicker({ value, onChange, disabled, form }: { value: Role; onChange: (r: Role) => void; disabled?: boolean; form: Form }) {
  return (
    <div className="stack bo-field" style={{ gap: 8 }}>
      <span className="bo-group-label">role</span>
      <div className="bo-pick" role="radiogroup" aria-label="role">
        {[...STAFF_ROLES].reverse().map(r => (
          <label key={r}>
            <input type="radio" name="bo-role" checked={value === r} disabled={disabled} onChange={() => onChange(r)} />
            <span className="grow"><span className="strong">{ROLE[r].label}</span><span className="muted small">{ROLE[r].can}</span></span>
          </label>
        ))}
      </div>
      <Problem>{form.say('role')}</Problem>
    </div>
  )
}

function PasswordField({ value, onChange, error, label }: { value: string; onChange: (v: string) => void; error?: ReactNode; label: string }) {
  const [shown, setShown] = useState(false)
  return (
    <div className="stack" style={{ gap: 6 }}>
      <Field label={label} error={error} hint="at least 10 characters. tell it to them yourself: it is never shown again, and nobody is emailed.">
        <TextInput type={shown ? 'text' : 'password'} autoComplete="new-password" value={value} bad={!!error} onChange={e => onChange(e.target.value)} />
      </Field>
      <div><Button size="small" variant="ghost" onClick={() => setShown(s => !s)}>{shown ? 'hide what i typed' : 'show what i typed'}</Button></div>
    </div>
  )
}

function AddDialog({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (s: AdminStaff) => void }) {
  const [f, setF] = useState<NewStaffInput>({ name: '', email: '', role: 'box_office', password: '' })
  const set = (change: Partial<NewStaffInput>) => setF(now => ({ ...now, ...change }))
  const form = useForm()
  const toast = useToast()
  useEffect(() => { if (open) { setF({ name: '', email: '', role: 'box_office', password: '' }); form.clear() } }, [open])   // eslint-disable-line react-hooks/exhaustive-deps
  const save = () => form.run(async (problems, check) => {
    if (!f.name.trim()) problems.name = 'needed'
    if (!f.email.trim()) problems.email = 'needed'
    if (f.password.length < 10) problems.password = 'use at least 10 characters'
    check()
    const made = await api.post<AdminStaff>('/api/admin/staff', { ...f, name: f.name.trim(), email: f.email.trim() })
    onSaved(made)
    toast(`${made.name} can now sign in`)
    onClose()
  })
  return (
    <Dialog open={open} onClose={onClose} title="add a person" wide>
      <div className="admin-form">
        <Field label="name" error={form.say('name')}><TextInput value={f.name} bad={!!form.err('name')} autoComplete="off" onChange={e => set({ name: e.target.value })} /></Field>
        <Field label="email" error={form.say('email')} hint="what they sign in with"><TextInput type="email" value={f.email} bad={!!form.err('email')} autoComplete="off" onChange={e => set({ email: e.target.value })} /></Field>
      </div>
      <RolePicker value={f.role} onChange={role => set({ role })} form={form} />
      <PasswordField label="first password" value={f.password} onChange={password => set({ password })} error={form.say('password')} />
      <DialogFoot form={form} label="add person" onSave={save} onCancel={onClose} />
    </Dialog>
  )
}

function EditDialog({ person, onClose, onSaved }: { person: AdminStaff | null; onClose: () => void; onSaved: (s: AdminStaff) => void }) {
  const [name, setName] = useState('')
  const [role, setRole] = useState<Role>('door')
  const form = useForm()
  const toast = useToast()
  useEffect(() => { if (person) { setName(person.name); setRole(person.role); form.clear() } }, [person])   // eslint-disable-line react-hooks/exhaustive-deps
  const save = () => form.run(async (problems, check) => {
    if (!person) return
    if (!name.trim()) problems.name = 'needed'
    check()
    onSaved(await api.patch<AdminStaff>(`/api/admin/staff/${person.id}`, { name: name.trim(), ...(role !== person.role ? { role } : {}) }))
    toast('saved')
    onClose()
  })
  return (
    <Dialog open={!!person} onClose={onClose} title={person ? <>edit <span className="keep">{person.name}</span></> : ''} wide>
      <Field label="name" error={form.say('name')}><TextInput value={name} bad={!!form.err('name')} onChange={e => setName(e.target.value)} /></Field>
      <RolePicker value={role} onChange={setRole} disabled={person?.you} form={form} />
      {person?.you ? <p className="bo-help">you cannot change your own role: ask another owner.</p>
        : person && role !== person.role ? <p className="bo-help">the new role applies at once: they do not need to sign in again.</p> : null}
      <DialogFoot form={form} label="save" onSave={save} onCancel={onClose} />
    </Dialog>
  )
}

function PasswordDialog({ person, onClose, onDone }: { person: AdminStaff | null; onClose: () => void; onDone: () => void }) {
  const [password, setPassword] = useState('')
  const form = useForm()
  const toast = useToast()
  useEffect(() => { if (person) { setPassword(''); form.clear() } }, [person])   // eslint-disable-line react-hooks/exhaustive-deps
  const save = () => form.run(async (problems, check) => {
    if (!person) return
    if (password.length < 10) problems.password = 'use at least 10 characters'
    check()
    const done = await api.post<{ ok: boolean; signed_out: 'everywhere' | 'other_devices' }>(`/api/admin/staff/${person.id}/password`, { password })
    setPassword('')
    toast(done.signed_out === 'everywhere' ? `new password set: ${person.name} is signed out everywhere` : 'new password set: your other devices are signed out')
    onDone()
    onClose()
  })
  return (
    <Dialog open={!!person} onClose={onClose} title={person ? <>new password for <span className="keep">{person.name}</span></> : ''}>
      <PasswordField label="new password" value={password} onChange={setPassword} error={form.say('password')} />
      <p className="bo-help">{person?.you ? 'your other devices are signed out at once. this one stays signed in.' : 'they are signed out everywhere at once, and sign in again with the new password.'}</p>
      <DialogFoot form={form} label="set password" onSave={save} onCancel={onClose} />
    </Dialog>
  )
}
