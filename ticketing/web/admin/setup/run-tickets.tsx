import { useEffect, useState } from 'react'
import type { Access, L } from '../../../shared/api'
import type { AdminAddon, AdminRun, AdminTicketType, TicketTypeInput } from '../../../shared/api-admin'
import { api } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Badge, Button, Failed, Field, Loading, Segmented, TextInput, useToast } from '../../ui/kit'
import { Both, Dialog, DialogFoot, Empty, MainButton, NumberField, Problem, Section, SpanishNote, Switch, useForm, wholeFrom } from '../parts/parts'
import { ACCESS, ACCESS_MEANS, ADDON_KIND, money, moneyFrom, MoneyField, moneyText, people } from '../parts/words'
import { Mover, useItems } from './items'

interface Fields { code: string; name: L; description: L; access: Access; price: string; weekend: string; peak: string; admits: string; online: boolean; active: boolean; includes: string[] }
const blank = (): Fields => ({ code: '', name: { en: '', es: '' }, description: { en: '', es: '' }, access: 'timed', price: '', weekend: '', peak: '', admits: '1', online: true, active: true, includes: [] })
const from = (t: AdminTicketType, currency: string): Fields => ({
  code: t.code, name: t.name, description: t.description ?? { en: '', es: '' }, access: t.access, price: moneyText(t.price, currency), weekend: moneyText(t.weekend_price, currency), peak: moneyText(t.peak_price, currency),
  admits: String(t.admits), online: t.online, active: t.active, includes: t.includes,
})

/** the tickets a run sells: what each is called, what it costs and when, and where it is sold */
export default function RunTickets({ run, onChanged }: { run: AdminRun; onChanged: () => void }) {
  const items = useItems<AdminTicketType>(`/api/admin/runs/${run.id}/ticket-types`, { path: `/api/admin/runs/${run.id}/sort`, what: 'ticket_types' })
  const extras = useLoad(() => api.get<AdminAddon[]>(`/api/admin/runs/${run.id}/addons`), [run.id])
  const [editing, setEditing] = useState<AdminTicketType | 'new' | null>(null)
  const fmt = (n: number) => money(n, run.currency, run.country)
  const comesWith = (t: AdminTicketType) => (extras.data ?? []).filter(a => t.includes.includes(a.id)).map(a => a.name.en).join(', ')
  const rows = items.data
  return (
    <Section title="ticket types" hint="guests see them in this order. a ticket type that has been sold can be switched off but not removed, so old orders keep their meaning."
      actions={<MainButton icon="plus" onClick={() => setEditing('new')}>add a ticket type</MainButton>}>
      {!rows ? (items.error ? <Failed error={items.error} retry={items.reload} /> : <Loading />) : !rows.length ? (
        <Empty>this run has no ticket types yet, so there is nothing to buy. add the first one.</Empty>
      ) : (
        <div className="bo-table-card scroll-x">
          <table className="table">
            <thead><tr><th aria-label="order" /><th>ticket</th><th>kind</th><th className="right">price</th><th className="right bo-wide-only">sold</th><th>on sale</th><th aria-label="edit" /></tr></thead>
            <tbody>
              {rows.map((t, i) => (
                <tr key={t.id} className={t.active ? '' : 'bo-off'}>
                  <td style={{ width: 1 }}><Mover name={t.name.en} first={i === 0} last={i === rows.length - 1} onMove={by => items.move(t, by)} /></td>
                  <td>
                    <div className="bo-two-line">
                      <span className="strong">{t.name.en}</span>
                      <small><span className="mono">{t.code}</span>{t.online ? '' : ' · box office only'}{comesWith(t) ? ` · comes with ${comesWith(t)}` : ''}</small>
                    </div>
                  </td>
                  <td><div className="bo-two-line"><span>{ACCESS[t.access]}</span><small>admits {people(t.admits)}</small></div></td>
                  <td className="right num bo-nowrap">
                    <div className="bo-two-line">
                      <span className="strong">{fmt(t.price)}</span>
                      {t.weekend_price != null || t.peak_price != null ? <small>{[t.weekend_price != null ? `weekends ${fmt(t.weekend_price)}` : '', t.peak_price != null ? `peak ${fmt(t.peak_price)}` : ''].filter(Boolean).join(' · ')}</small> : null}
                    </div>
                  </td>
                  <td className="right num bo-wide-only">{t.sold}</td>
                  <td><Switch on={t.active} disabled={items.busy === t.id} label={<span className="sr">{t.name.en} on sale</span>} onChange={active => items.change(t, { active }).then(onChanged)} /></td>
                  <td className="right"><Button size="small" icon="edit" onClick={() => setEditing(t)}>edit</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {run.status === 'on_sale' && rows && !rows.some(t => t.active && t.online) ? <p className="bo-help"><Badge tone="warn">nothing to buy online</Badge> this run is on sale but no ticket type is both on and sold online.</p> : null}
      <TicketDialog run={run} extras={extras.data ?? []} editing={editing} onClose={() => setEditing(null)} onSaved={t => { items.put(t); onChanged() }} />
    </Section>
  )
}

function TicketDialog({ run, extras, editing, onClose, onSaved }: { run: AdminRun; extras: AdminAddon[]; editing: AdminTicketType | 'new' | null; onClose: () => void; onSaved: (t: AdminTicketType) => void }) {
  const [f, setF] = useState<Fields>(blank)
  const set = (change: Partial<Fields>) => setF(now => ({ ...now, ...change }))
  const form = useForm()
  const toast = useToast()
  const existing = editing && editing !== 'new' ? editing : null
  useEffect(() => { if (editing) { setF(existing ? from(existing, run.currency) : blank()); form.clear() } }, [editing])   // eslint-disable-line react-hooks/exhaustive-deps
  const noPool = f.access === 'day' ? run.day_capacity == null : f.access === 'open' ? run.open_capacity == null : false

  const save = () => form.run(async (problems, check) => {
    if (!f.name.en.trim()) problems['name.en'] = 'needed'
    if (!f.code.trim()) problems.code = 'needed'
    const body: TicketTypeInput = {
      code: f.code.trim(), name: f.name, description: f.description.en.trim() || f.description.es.trim() ? f.description : null, access: f.access,
      price: moneyFrom(f.price, run.currency, 'price', problems) ?? 0,
      weekend_price: f.access === 'open' ? null : moneyFrom(f.weekend, run.currency, 'weekend_price', problems, { empty: 'null' }),
      peak_price: f.access === 'open' ? null : moneyFrom(f.peak, run.currency, 'peak_price', problems, { empty: 'null' }),
      admits: wholeFrom(f.admits, 'admits', problems, { min: 1, max: 50 }) ?? 1, online: f.online, active: f.active, includes: f.includes,
    }
    check()
    const base = `/api/admin/runs/${run.id}/ticket-types`
    onSaved(existing ? await api.put<AdminTicketType>(`${base}/${existing.id}`, body) : await api.post<AdminTicketType>(base, body))
    toast('saved')
    onClose()
  })

  return (
    <Dialog open={!!editing} onClose={onClose} title={existing ? `edit ${existing.name.en}` : 'add a ticket type'} wide>
      <div className="admin-form">
        <Both label="name" value={f.name} onChange={name => set({ name })} error={form.say('name')} />
        <SpanishNote />
        <Field label="code" error={form.say('code')} hint="a short name for reports and links, like adult or family-4">
          <TextInput value={f.code} bad={!!form.err('code')} onChange={e => set({ code: e.target.value })} />
        </Field>
        <NumberField label="admits" unit="people" value={f.admits} onChange={admits => set({ admits })} error={form.say('admits')} hint="how many people one ticket lets in" />
        <div className="full stack bo-field" style={{ gap: 8 }}>
          <span className="bo-group-label">kind</span>
          <div><Segmented<Access> label="kind of ticket" value={f.access} onChange={access => set({ access })} options={(['timed', 'day', 'open'] as Access[]).map(a => ({ value: a, label: ACCESS[a] }))} /></div>
          <span className="bo-help">{ACCESS_MEANS[f.access]}.{existing && existing.sold > 0 && f.access !== existing.access ? ' tickets already sold keep the kind they were sold as.' : ''}</span>
          {form.err('access') ? <Problem>{form.say('access')}</Problem>
            : noPool ? <span className="bo-help" style={{ color: 'var(--im-warn)' }}>this run has no {f.access === 'day' ? 'day' : 'open'} tickets yet: set how many there are under the run's details first.</span> : null}
        </div>
      </div>
      <div className="bo-three">
        <MoneyField label="price" currency={run.currency} value={f.price} onChange={price => set({ price })} error={form.say('price')} />
        {f.access === 'open' ? <span className="bo-help" style={{ gridColumn: 'span 2', alignSelf: 'center' }}>an open ticket has one price: it is not tied to a date.</span> : (
          <>
            <MoneyField label="weekend price" currency={run.currency} placeholder="same" value={f.weekend} onChange={weekend => set({ weekend })} error={form.say('weekend_price')} hint="saturdays and sundays" />
            <MoneyField label="peak price" currency={run.currency} placeholder="same" value={f.peak} onChange={peak => set({ peak })} error={form.say('peak_price')} hint="on the run's peak dates; beats the weekend price" />
          </>
        )}
      </div>
      {existing && existing.sold > 0 ? <p className="bo-help">a new price applies to new orders only. the {existing.sold} already sold keep what was paid.</p> : null}
      {extras.length ? (
        <div className="stack bo-field" style={{ gap: 8 }} role="group" aria-label="what comes with it">
          <span className="bo-group-label">comes with</span>
          <span className="bo-help">an add-on ticked here is part of the ticket: one for each ticket sold, at no extra price. a photo package then works at the photo booth like one bought on its own.</span>
          <div className="bo-pick">
            {extras.map(a => (
              <label key={a.id}>
                <input type="checkbox" checked={f.includes.includes(a.id)} onChange={e => set({ includes: e.target.checked ? [...f.includes, a.id] : f.includes.filter(id => id !== a.id) })} />
                <span className="grow"><span className="strong">{a.name.en}</span><span className="faint tiny">{ADDON_KIND[a.kind]} · <span className="num">{money(a.price, run.currency, run.country)}</span> on its own{a.active ? '' : ' · not on sale now'}</span></span>
              </label>
            ))}
          </div>
          {form.err('includes') ? <Problem>{form.say('includes')}</Problem> : null}
          {existing && existing.sold > 0 ? <span className="bo-help">tickets already sold keep what they came with.</span> : null}
        </div>
      ) : null}
      <div className="admin-form">
        <Both label="description" optional area rows={2} value={f.description} onChange={description => set({ description })} error={form.say('description')} />
        <Switch on={f.online} onChange={online => set({ online })} label="sold online" hint={f.online ? 'in the store, at kiosks and at the box office' : 'only staff at the box office can sell it'} />
        <Switch on={f.active} onChange={active => set({ active })} label="on sale" hint={f.active ? 'can be bought' : 'switched off: nobody can buy it'} />
      </div>
      <DialogFoot form={form} label={existing ? 'save' : 'add ticket type'} onSave={save} onCancel={onClose} />
    </Dialog>
  )
}
