import { useEffect, useState } from 'react'
import type { L } from '../../../shared/api'
import type { AddonInput, AddonKind, AdminAddon, AdminRun } from '../../../shared/api-admin'
import { ADDON_KINDS } from '../../../shared/api-admin'
import { api } from '../../lib/api'
import { Button, Failed, Field, Loading, Select, TextInput, useToast } from '../../ui/kit'
import { Both, Dialog, DialogFoot, Empty, MainButton, NumberField, Section, SpanishNote, Switch, useForm, wholeFrom } from '../parts/parts'
import { ADDON_KIND, money, moneyFrom, MoneyField, moneyText, plural } from '../parts/words'
import { Mover, useItems } from './items'

interface Fields { code: string; kind: AddonKind; name: L; description: L; price: string; prints: string; digital: boolean; active: boolean }
const blank = (): Fields => ({ code: '', kind: 'photo_package', name: { en: '', es: '' }, description: { en: '', es: '' }, price: '', prints: '2', digital: true, active: true })
const from = (a: AdminAddon, currency: string): Fields => ({
  code: a.code, kind: a.kind, name: a.name, description: a.description, price: moneyText(a.price, currency), prints: String(a.photo?.prints ?? 2), digital: a.photo?.digital ?? true, active: a.active,
})
const photoWords = (a: AdminAddon): string => (a.photo ? [a.photo.prints ? plural(a.photo.prints, 'print') : '', a.photo.digital ? 'digital copy' : ''].filter(Boolean).join(' + ') : '')

/** what can be added to a ticket: photo packages for the booth, audio guides, parking and the like */
export default function RunAddons({ run }: { run: AdminRun }) {
  const items = useItems<AdminAddon>(`/api/admin/runs/${run.id}/addons`, { path: `/api/admin/runs/${run.id}/sort`, what: 'addons' })
  const [editing, setEditing] = useState<AdminAddon | 'new' | null>(null)
  const fmt = (n: number) => money(n, run.currency, run.country)
  const rows = items.data
  return (
    <Section title="add-ons" hint="offered beside the tickets, in this order. a photo package is what the photo booth looks for when a guest scans their ticket."
      actions={<MainButton icon="plus" onClick={() => setEditing('new')}>add an add-on</MainButton>}>
      {!rows ? (items.error ? <Failed error={items.error} retry={items.reload} /> : <Loading />) : !rows.length ? (
        <Empty>no add-ons yet. a photo package is a good first one.</Empty>
      ) : (
        <div className="bo-table-card scroll-x">
          <table className="table">
            <thead><tr><th aria-label="order" /><th>add-on</th><th>kind</th><th className="right">price</th><th className="right bo-wide-only">sold</th><th>on sale</th><th aria-label="edit" /></tr></thead>
            <tbody>
              {rows.map((a, i) => (
                <tr key={a.id} className={a.active ? '' : 'bo-off'}>
                  <td style={{ width: 1 }}><Mover name={a.name.en} first={i === 0} last={i === rows.length - 1} onMove={by => items.move(a, by)} /></td>
                  <td><div className="bo-two-line"><span className="strong">{a.name.en}</span><small className="mono">{a.code}</small></div></td>
                  <td><div className="bo-two-line"><span>{ADDON_KIND[a.kind]}</span>{a.photo ? <small>{photoWords(a)}</small> : null}</div></td>
                  <td className="right num strong bo-nowrap">{fmt(a.price)}</td>
                  <td className="right num bo-wide-only">{a.sold}</td>
                  <td><Switch on={a.active} disabled={items.busy === a.id} label={<span className="sr">{a.name.en} on sale</span>} onChange={active => items.change(a, { active })} /></td>
                  <td className="right"><Button size="small" icon="edit" onClick={() => setEditing(a)}>edit</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <AddonDialog run={run} editing={editing} onClose={() => setEditing(null)} onSaved={items.put} />
    </Section>
  )
}

function AddonDialog({ run, editing, onClose, onSaved }: { run: AdminRun; editing: AdminAddon | 'new' | null; onClose: () => void; onSaved: (a: AdminAddon) => void }) {
  const [f, setF] = useState<Fields>(blank)
  const set = (change: Partial<Fields>) => setF(now => ({ ...now, ...change }))
  const form = useForm()
  const toast = useToast()
  const existing = editing && editing !== 'new' ? editing : null
  useEffect(() => { if (editing) { setF(existing ? from(existing, run.currency) : blank()); form.clear() } }, [editing])   // eslint-disable-line react-hooks/exhaustive-deps
  const photo = f.kind === 'photo_package'

  const save = () => form.run(async (problems, check) => {
    if (!f.name.en.trim()) problems['name.en'] = 'needed'
    if (!f.description.en.trim()) problems['description.en'] = 'needed: say what the guest gets'
    if (!f.code.trim()) problems.code = 'needed'
    const prints = photo ? wholeFrom(f.prints, 'photo.prints', problems, { min: 0, max: 20 }) ?? 0 : 0
    if (photo && prints === 0 && !f.digital && !problems['photo.prints']) problems['photo.prints'] = 'a photo package gives at least one print or a digital copy'
    const body: AddonInput = {
      code: f.code.trim(), kind: f.kind, name: f.name, description: f.description, price: moneyFrom(f.price, run.currency, 'price', problems) ?? 0,
      photo: photo ? { prints, digital: f.digital } : null, active: f.active,
    }
    check()
    const base = `/api/admin/runs/${run.id}/addons`
    onSaved(existing ? await api.put<AdminAddon>(`${base}/${existing.id}`, body) : await api.post<AdminAddon>(base, body))
    toast('saved')
    onClose()
  })

  return (
    <Dialog open={!!editing} onClose={onClose} title={existing ? `edit ${existing.name.en}` : 'add an add-on'} wide>
      <div className="admin-form">
        <Field label="kind" error={form.say('kind')}>
          <Select value={f.kind} onChange={e => set({ kind: e.target.value as AddonKind })}>{ADDON_KINDS.map(k => <option key={k} value={k}>{ADDON_KIND[k]}</option>)}</Select>
        </Field>
        <Field label="code" error={form.say('code')} hint="a short name for reports, like photo-2 or audio">
          <TextInput value={f.code} bad={!!form.err('code')} onChange={e => set({ code: e.target.value })} />
        </Field>
        <Both label="name" value={f.name} onChange={name => set({ name })} error={form.say('name')} />
        <Both label="what the guest gets" area rows={2} value={f.description} onChange={description => set({ description })} error={form.say('description')} />
        <SpanishNote />
        <MoneyField label="price" currency={run.currency} value={f.price} onChange={price => set({ price })} error={form.say('price')} hint={existing && existing.sold > 0 ? `a new price applies to new orders only; ${existing.sold} already sold` : undefined} />
        <Switch on={f.active} onChange={active => set({ active })} label="on sale" hint={f.active ? 'offered with the tickets' : 'switched off: not offered'} />
        {photo ? (
          <>
            <NumberField label="prints for each photo" unit="prints" value={f.prints} onChange={prints => set({ prints })} error={form.say('photo')} hint="what the booth prints each time; 0 for digital only" />
            <Switch on={f.digital} onChange={digital => set({ digital })} label="digital copy included" hint={f.digital ? 'the guest can also download the photo' : 'prints only'} />
            {existing && existing.sold > 0 ? <p className="bo-help full">packages already sold keep the prints and digital copy they were sold with.</p> : null}
          </>
        ) : null}
      </div>
      <DialogFoot form={form} label={existing ? 'save' : 'add add-on'} onSave={save} onCancel={onClose} />
    </Dialog>
  )
}
