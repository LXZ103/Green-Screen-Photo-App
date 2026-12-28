import { useEffect, useState } from 'react'
import type { L } from '../../../shared/api'
import type { AdminProgramme, AdminRun, ProgrammeInput } from '../../../shared/api-admin'
import { api } from '../../lib/api'
import { Button, Failed, Field, Loading, Segmented, TextInput, useToast } from '../../ui/kit'
import { Both, Dialog, DialogFoot, Empty, MainButton, NumberField, Section, SpanishNote, Switch, useForm, wholeFrom } from '../parts/parts'
import { money, moneyFrom, MoneyField, moneyText, people, plural } from '../parts/words'
import { useItems } from './items'

type Kind = ProgrammeInput['kind']
interface Fields { code: string; kind: Kind; name: L; description: L; price: string; min_size: string; active: boolean }
const blank = (): Fields => ({ code: '', kind: 'school', name: { en: '', es: '' }, description: { en: '', es: '' }, price: '', min_size: '10', active: true })
const from = (p: AdminProgramme, currency: string): Fields => ({ code: p.code, kind: p.kind, name: p.name, description: p.description, price: moneyText(p.price_per_head, currency), min_size: String(p.min_size), active: p.active })
const KIND: Record<Kind, string> = { school: 'school', group: 'group' }

/** what schools and groups can ask for: a price for each person and the smallest group it is for */
export default function RunProgrammes({ run }: { run: AdminRun }) {
  const items = useItems<AdminProgramme>(`/api/admin/runs/${run.id}/programmes`)
  const [editing, setEditing] = useState<AdminProgramme | 'new' | null>(null)
  const rows = items.data
  return (
    <Section title="school and group programmes" hint="shown on the store's groups page. a school or group sends a request; the team answers with a quote from this price for each person."
      actions={<MainButton icon="plus" onClick={() => setEditing('new')}>add a programme</MainButton>}>
      {!rows ? (items.error ? <Failed error={items.error} retry={items.reload} /> : <Loading />) : !rows.length ? (
        <Empty>no programmes yet, so schools and groups cannot send a request for this run.</Empty>
      ) : (
        <div className="bo-table-card scroll-x">
          <table className="table">
            <thead><tr><th>programme</th><th>for</th><th className="right">each person</th><th className="right bo-wide-only">requests</th><th>offered</th><th aria-label="edit" /></tr></thead>
            <tbody>
              {rows.map(p => (
                <tr key={p.id} className={p.active ? '' : 'bo-off'}>
                  <td><div className="bo-two-line"><span className="strong">{p.name.en}</span><small className="mono">{p.code}</small></div></td>
                  <td><div className="bo-two-line"><span>{KIND[p.kind]}s</span><small>{people(p.min_size)} or more</small></div></td>
                  <td className="right num strong bo-nowrap">{money(p.price_per_head, run.currency, run.country)}</td>
                  <td className="right num bo-wide-only">{p.requests}</td>
                  <td><Switch on={p.active} disabled={items.busy === p.id} label={<span className="sr">{p.name.en} offered</span>} onChange={active => items.change(p, { active })} /></td>
                  <td className="right"><Button size="small" icon="edit" onClick={() => setEditing(p)}>edit</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ProgrammeDialog run={run} editing={editing} onClose={() => setEditing(null)} onSaved={items.put} />
    </Section>
  )
}

function ProgrammeDialog({ run, editing, onClose, onSaved }: { run: AdminRun; editing: AdminProgramme | 'new' | null; onClose: () => void; onSaved: (p: AdminProgramme) => void }) {
  const [f, setF] = useState<Fields>(blank)
  const set = (change: Partial<Fields>) => setF(now => ({ ...now, ...change }))
  const form = useForm()
  const toast = useToast()
  const existing = editing && editing !== 'new' ? editing : null
  useEffect(() => { if (editing) { setF(existing ? from(existing, run.currency) : blank()); form.clear() } }, [editing])   // eslint-disable-line react-hooks/exhaustive-deps

  const save = () => form.run(async (problems, check) => {
    if (!f.name.en.trim()) problems['name.en'] = 'needed'
    if (!f.description.en.trim()) problems['description.en'] = 'needed: say what the visit includes'
    if (!f.code.trim()) problems.code = 'needed'
    const body: ProgrammeInput = {
      code: f.code.trim(), kind: f.kind, name: f.name, description: f.description,
      price_per_head: moneyFrom(f.price, run.currency, 'price_per_head', problems) ?? 0, min_size: wholeFrom(f.min_size, 'min_size', problems, { min: 1, max: 2000 }) ?? 1, active: f.active,
    }
    check()
    const base = `/api/admin/runs/${run.id}/programmes`
    onSaved(existing ? await api.put<AdminProgramme>(`${base}/${existing.id}`, body) : await api.post<AdminProgramme>(base, body))
    toast('saved')
    onClose()
  })

  return (
    <Dialog open={!!editing} onClose={onClose} title={existing ? `edit ${existing.name.en}` : 'add a programme'} wide>
      <div className="admin-form">
        <div className="stack" style={{ gap: 6 }}>
          <span className="label small muted" style={{ fontWeight: 500 }}>for</span>
          <div><Segmented<Kind> label="who it is for" value={f.kind} onChange={kind => set({ kind })} options={[{ value: 'school', label: 'schools' }, { value: 'group', label: 'groups' }]} /></div>
        </div>
        <Field label="code" error={form.say('code')} hint="a short name for reports, like school or group-20">
          <TextInput value={f.code} bad={!!form.err('code')} onChange={e => set({ code: e.target.value })} />
        </Field>
        <Both label="name" value={f.name} onChange={name => set({ name })} error={form.say('name')} />
        <Both label="what the visit includes" area rows={3} value={f.description} onChange={description => set({ description })} error={form.say('description')} />
        <SpanishNote />
        <MoneyField label="price for each person" currency={run.currency} value={f.price} onChange={price => set({ price })} error={form.say('price_per_head')} hint="the starting point for a quote: the team can change it for one request" />
        <NumberField label="smallest group" unit="people" value={f.min_size} onChange={min_size => set({ min_size })} error={form.say('min_size')} />
        <Switch on={f.active} onChange={active => set({ active })} label="offered" hint={f.active ? 'on the store\'s groups page' : 'switched off: nobody can ask for it'} />
        {existing && existing.requests > 0 ? <p className="bo-help">{plural(existing.requests, 'request')} so far. a change here does not alter a quote already sent.</p> : null}
      </div>
      <DialogFoot form={form} label={existing ? 'save' : 'add programme'} onSave={save} onCancel={onClose} />
    </Dialog>
  )
}
