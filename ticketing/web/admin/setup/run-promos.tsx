import { useEffect, useState } from 'react'
import type { L } from '../../../shared/api'
import type { AdminPromo, AdminRun, PromoInput } from '../../../shared/api-admin'
import { api } from '../../lib/api'
import { Button, Failed, Field, Loading, Segmented, TextInput, useToast } from '../../ui/kit'
import { Both, Dialog, DialogFoot, Empty, MainButton, NumberField, Problem, Section, SpanishNote, Switch, useForm, wholeFrom } from '../parts/parts'
import { day, money, moneyFrom, MoneyField, moneyText } from '../parts/words'
import { useItems } from './items'

interface Fields { code: string; label: L; kind: PromoInput['kind']; percent: string; amount: string; max_uses: string; starts_on: string; ends_on: string; scope: PromoInput['scope']; active: boolean }
const blank = (): Fields => ({ code: '', label: { en: '', es: '' }, kind: 'percent', percent: '10', amount: '', max_uses: '', starts_on: '', ends_on: '', scope: 'run', active: true })
/** an amount off in another currency than this run's takes nothing off here: it shows as off, and an amount saved here would be a different one */
const foreign = (p: AdminPromo, run: AdminRun): boolean => !!p.currency && p.currency !== run.currency
const from = (p: AdminPromo, run: AdminRun): Fields => ({
  code: p.code, label: p.label, kind: p.kind, percent: p.kind === 'percent' ? String(p.value) : '10', amount: p.kind === 'amount' && !foreign(p, run) ? moneyText(p.value, run.currency) : '',
  max_uses: p.max_uses == null ? '' : String(p.max_uses), starts_on: p.starts_on ?? '', ends_on: p.ends_on ?? '', scope: p.scope, active: p.active,
})
const whenWords = (p: AdminPromo): string => (p.starts_on && p.ends_on ? `${day(p.starts_on)} to ${day(p.ends_on)}` : p.starts_on ? `from ${day(p.starts_on)}` : p.ends_on ? `until ${day(p.ends_on)}` : 'any time')

/** codes that take money off tickets: for this run, or for every run */
export default function RunPromos({ run }: { run: AdminRun }) {
  const items = useItems<AdminPromo>(`/api/admin/runs/${run.id}/promos`)
  const [editing, setEditing] = useState<AdminPromo | 'new' | null>(null)
  const rows = items.data
  return (
    <Section title="promo codes" hint="a code takes money off the tickets in an order, never off add-ons or fees. codes for every run are listed here too."
      actions={<MainButton icon="plus" onClick={() => setEditing('new')}>add a promo code</MainButton>}>
      {!rows ? (items.error ? <Failed error={items.error} retry={items.reload} /> : <Loading />) : !rows.length ? (
        <Empty>no promo codes work for this run yet.</Empty>
      ) : (
        <div className="bo-table-card scroll-x">
          <table className="table">
            <thead><tr><th>code</th><th>takes off</th><th className="bo-wide-only">works</th><th className="right">used</th><th>on</th><th aria-label="edit" /></tr></thead>
            <tbody>
              {rows.map(p => (
                <tr key={p.id} className={p.active ? '' : 'bo-off'}>
                  <td><div className="bo-two-line"><span className="mono strong">{p.code}</span><small>{p.label.en}</small></div></td>
                  <td><div className="bo-two-line"><span className="strong num">{p.kind === 'percent' ? `${p.value}%` : foreign(p, run) ? money(p.value, p.currency!) : money(p.value, run.currency, run.country)}</span><small>{p.scope === 'all' ? 'every run' : 'this run'}{foreign(p, run) ? <> · off here, where prices are in <span className="keep">{run.currency}</span></> : null}</small></div></td>
                  <td className="bo-wide-only">{whenWords(p)}</td>
                  <td className="right num bo-nowrap">{p.used}{p.max_uses != null ? ` of ${p.max_uses}` : ''}</td>
                  <td><Switch on={p.active} disabled={items.busy === p.id || foreign(p, run)} label={<span className="sr">{p.code} on</span>} onChange={active => items.change(p, { active })} /></td>
                  <td className="right"><Button size="small" icon="edit" onClick={() => setEditing(p)}>edit</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <PromoDialog run={run} editing={editing} onClose={() => setEditing(null)} onSaved={items.put} />
    </Section>
  )
}

function PromoDialog({ run, editing, onClose, onSaved }: { run: AdminRun; editing: AdminPromo | 'new' | null; onClose: () => void; onSaved: (p: AdminPromo) => void }) {
  const [f, setF] = useState<Fields>(blank)
  const set = (change: Partial<Fields>) => setF(now => ({ ...now, ...change }))
  const form = useForm()
  const toast = useToast()
  const existing = editing && editing !== 'new' ? editing : null
  useEffect(() => { if (editing) { setF(existing ? from(existing, run) : blank()); form.clear() } }, [editing])   // eslint-disable-line react-hooks/exhaustive-deps

  const save = () => form.run(async (problems, check) => {
    if (!f.code.trim()) problems.code = 'needed'
    if (!f.label.en.trim()) problems['label.en'] = 'needed: guests see this beside the discount'
    if (f.starts_on && f.ends_on && f.ends_on < f.starts_on) problems.ends_on = 'the last day cannot be before the first day'
    const body: PromoInput = {
      code: f.code.trim(), label: f.label, kind: f.kind,
      value: (f.kind === 'percent' ? wholeFrom(f.percent, 'value', problems, { min: 1, max: 100 }) : moneyFrom(f.amount, run.currency, 'value', problems, { min: 1 })) ?? 0,
      max_uses: wholeFrom(f.max_uses, 'max_uses', problems, { min: 1, empty: 'null' }), starts_on: f.starts_on || null, ends_on: f.ends_on || null, scope: f.scope, active: f.active,
    }
    check()
    const base = `/api/admin/runs/${run.id}/promos`
    onSaved(existing ? await api.put<AdminPromo>(`${base}/${existing.id}`, body) : await api.post<AdminPromo>(base, body))
    toast('saved')
    onClose()
  })

  return (
    <Dialog open={!!editing} onClose={onClose} title={existing ? <>edit <span className="mono">{existing.code}</span></> : 'add a promo code'} wide>
      <div className="admin-form">
        <Field label="code" error={form.say('code')} hint="what the guest types: 3 to 24 letters and numbers, like SPRING10">
          <TextInput value={f.code} bad={!!form.err('code')} style={{ textTransform: 'uppercase' }} autoCapitalize="characters" onChange={e => set({ code: e.target.value })} />
        </Field>
        <div className="stack bo-field" style={{ gap: 6 }}>
          <span className="label small muted" style={{ fontWeight: 500 }}>works for</span>
          <div><Segmented label="where the code works" value={f.scope} onChange={scope => set({ scope })} options={[{ value: 'run', label: 'this run' }, { value: 'all', label: 'every run' }]} /></div>
          {form.err('scope') ? <Problem>{form.say('scope')}</Problem>
            : existing?.scope === 'all' ? <span className="bo-help">this code works on every run: a change here changes it everywhere.</span> : null}
        </div>
        <Both label="what guests see" value={f.label} onChange={label => set({ label })} error={form.say('label')} hint="shown beside the discount, like spring offer" />
        <SpanishNote />
        <div className="stack" style={{ gap: 6 }}>
          <span className="label small muted" style={{ fontWeight: 500 }}>takes off</span>
          <div><Segmented label="kind of discount" value={f.kind} onChange={kind => set({ kind })} options={[{ value: 'percent', label: 'a percentage' }, { value: 'amount', label: 'an amount' }]} /></div>
        </div>
        {f.kind === 'percent'
          ? <NumberField label="how much" unit="%" value={f.percent} onChange={percent => set({ percent })} error={form.say('value')} hint="of the tickets in the order" />
          : <MoneyField label="how much" currency={run.currency} value={f.amount} onChange={amount => set({ amount })} error={form.say('value')} hint={existing && foreign(existing, run) ? `now ${money(existing.value, existing.currency!)}. type the amount in ${run.currency} that it takes off here.` : 'off the order, at most the price of its tickets'} />}
        <Field label="first day it works" error={form.say('starts_on')} hint="empty: straight away"><TextInput type="date" value={f.starts_on} max={f.ends_on || undefined} onChange={e => set({ starts_on: e.target.value })} /></Field>
        <Field label="last day it works" error={form.say('ends_on')} hint="empty: no end"><TextInput type="date" value={f.ends_on} min={f.starts_on || undefined} onChange={e => set({ ends_on: e.target.value })} /></Field>
        <NumberField label="most uses" unit="orders" placeholder="no limit" value={f.max_uses} onChange={max_uses => set({ max_uses })} error={form.say('max_uses')}
          hint={existing ? `used ${existing.used} ${existing.used === 1 ? 'time' : 'times'} so far` : 'how many orders may use it'} />
        <Switch on={f.active} onChange={active => set({ active })} label="on" hint={f.active ? 'guests can use it' : 'switched off: the store says it is not valid'} />
      </div>
      <DialogFoot form={form} label={existing ? 'save' : 'add promo code'} onSave={save} onCancel={onClose} />
    </Dialog>
  )
}
