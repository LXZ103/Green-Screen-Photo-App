import { useEffect, useState } from 'react'
import type { AdminDevice, NewDeviceKey } from '../../../shared/api-admin'
import { api, ApiFailure } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Button, Field, Note, TextInput, useToast } from '../../ui/kit'
import { Confirm, CopyButton, Dialog, DialogFoot, Empty, MainButton, Page, Switch, useForm, Waiting } from '../parts/parts'
import { ago } from '../parts/words'

const KIND: Record<AdminDevice['kind'], string> = { booth: 'photo booth', kiosk: 'kiosk' }

/** a kiosk that was stopped on its own screen has forgotten its key: the switch alone does not bring it back, and nobody can tell from here */
export const switchedWords = (d: Pick<AdminDevice, 'name' | 'kind'>, active: boolean): string =>
  !active ? `${d.name} is switched off` : d.kind === 'kiosk' ? `${d.name} is switched on. if it was stopped on its own screen, set it up there again.` : `${d.name} works again`

/** the machines that talk to this system with a key of their own: photo booths and kiosks */
export default function Devices() {
  const list = useLoad(() => api.get<AdminDevice[]>('/api/admin/devices'), [])
  const [making, setMaking] = useState(false)
  const [off, setOff] = useState<AdminDevice | null>(null)
  const [busy, setBusy] = useState('')
  const [failed, setFailed] = useState<string | null>(null)
  const toast = useToast()
  const put = (d: AdminDevice) => list.set((list.data ?? []).some(x => x.id === d.id) ? (list.data ?? []).map(x => (x.id === d.id ? d : x)) : [d, ...(list.data ?? [])])

  const setActive = async (d: AdminDevice, active: boolean): Promise<boolean> => {
    setBusy(d.id); setFailed(null)
    try { put(await api.patch<AdminDevice>(`/api/admin/devices/${d.id}`, { active })); toast(switchedWords(d, active)); return true }
    catch (e) { const said = e instanceof ApiFailure ? e.message : 'that could not be saved'; setFailed(said); if (active) toast(said, true); return false }
    finally { setBusy('') }
  }

  return (
    <Page title="devices" sub="photo booths and kiosks: each has a key of its own, so one can be switched off without touching the others"
      actions={<MainButton icon="plus" onClick={() => setMaking(true)}>make a key for a photo booth</MainButton>}>
      <Waiting of={list}>{rows => (!rows.length ? <Empty>no devices yet. make a key for a photo booth to connect the first one.</Empty> : (
        <div className="bo-table-card scroll-x">
          <table className="table">
            <thead><tr><th>device</th><th>kind</th><th>last seen</th><th className="bo-wide-only">key ends in</th><th>works</th></tr></thead>
            <tbody>
              {rows.map(d => (
                <tr key={d.id} className={d.active ? '' : 'bo-off'}>
                  <td><div className="bo-two-line"><span className="strong keep">{d.name}</span>{d.run_name ? <small>for {d.run_name}</small> : null}</div></td>
                  <td>{KIND[d.kind]}</td>
                  <td className="bo-nowrap">{ago(d.last_seen_at)}</td>
                  <td className="bo-wide-only mono">…{d.key_hint}</td>
                  <td><Switch on={d.active} disabled={busy === d.id} label={<span className="sr">{d.name} works</span>} onChange={on => { if (on) void setActive(d, true); else { setFailed(null); setOff(d) } }} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}</Waiting>
      <p className="bo-help">a kiosk gets its key on the kiosk itself, when a manager sets it up. it is listed here so it can be switched off. a key is never stored or shown again: only its last four characters are kept, to tell keys apart.</p>

      <MakeKey open={making} onClose={() => setMaking(false)} onMade={put} />
      <Confirm open={!!off} onClose={() => setOff(null)} busy={!!busy} error={failed} title={off ? `switch off ${off.name}?` : ''} label="switch off"
        onYes={async () => { if (off && await setActive(off, false)) setOff(null) }}>
        <p>its key stops working at once. {off?.kind === 'booth' ? 'the booth can no longer look up tickets or photo packages' : 'the kiosk can no longer sell'} until you switch it back on{off?.kind === 'booth' ? ' or give it a new key' : ''}.</p>
        <p>use this when a machine is lost, sold or replaced.</p>
      </Confirm>
    </Page>
  )
}

function MakeKey({ open, onClose, onMade }: { open: boolean; onClose: () => void; onMade: (d: AdminDevice) => void }) {
  const [name, setName] = useState('')
  const [made, setMade] = useState<NewDeviceKey | null>(null)
  const [copied, setCopied] = useState(false)
  const [warned, setWarned] = useState(false)
  const form = useForm()
  useEffect(() => { if (open) { setName(''); setMade(null); setCopied(false); setWarned(false); form.clear() } }, [open])   // eslint-disable-line react-hooks/exhaustive-deps

  const make = () => form.run(async (problems, check) => {
    if (!name.trim()) problems.name = 'needed'
    check()
    const answer = await api.post<NewDeviceKey>('/api/admin/devices', { name: name.trim() })
    setMade(answer); onMade(answer.device)
  })
  // the key is gone for good once this closes, so the first try to close without copying it only warns
  const close = () => {
    if (made && !copied && !warned) { setWarned(true); return }
    setMade(null); onClose()
  }

  return (
    <Dialog open={open} onClose={close} title={made ? 'the key for this booth' : 'make a key for a photo booth'} wide={!!made}>
      {!made ? (
        <>
          <Field label="which booth is it" error={form.say('name')} hint="a name you will recognise in this list, like booth by the exit">
            <TextInput value={name} bad={!!form.err('name')} autoFocus onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void make() }} />
          </Field>
          <p className="bo-help">the key lets one photo booth look up tickets and count the photos a guest has paid for. it is shown once, on the next step.</p>
          <DialogFoot form={form} label="make the key" onSave={make} onCancel={onClose} />
        </>
      ) : (
        <>
          <Note tone="warn">this is the only time the key is shown. copy it now: it cannot be shown again.</Note>
          <div className="bo-key" aria-label="the key" onCopy={() => { setCopied(true); setWarned(false) }}>{made.key}</div>
          <div><CopyButton white text={made.key} label="copy the key" onCopied={() => { setCopied(true); setWarned(false) }} /></div>
          <div className="stack" style={{ gap: 8 }}>
            <span className="bo-group-label">where it goes</span>
            <ol className="bo-steps">
              <li>on the booth's computer, open the booth app's admin settings.</li>
              <li>paste it into the box called "this booth's key", and save.</li>
              <li>the booth then appears here as <span className="keep strong">{made.device.name}</span>, with the time it was last seen.</li>
            </ol>
          </div>
          <p className="bo-help">if the key is lost before it reaches the booth, switch this device off in the list and make a new key.</p>
          {warned && !copied ? <Note tone="bad">you have not copied the key yet, and once this closes it is gone for good. copy it, or close again to leave without it.</Note> : null}
          <div className="bo-dialog-foot">
            <span className="bo-says" />
            <MainButton onClick={() => { setMade(null); onClose() }}>{copied ? 'done' : 'i have copied it'}</MainButton>
          </div>
        </>
      )}
    </Dialog>
  )
}
