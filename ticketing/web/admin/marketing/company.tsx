import { useState } from 'react'
import type { CompanyField, CompanyPage, CompanySettings } from '../../../shared/api-marketing'
import { api } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Button, Field, Note, TextArea, TextInput, useToast } from '../../ui/kit'
import { Says, Section, Switch, useForm, Waiting } from '../parts/parts'
import './marketing.css'

const MISSING: Record<CompanyField, string> = { postal_address: 'the postal address', support_email: 'a support email', privacy_url: 'the privacy page' }

/**
 * The last part of the settings, with an address and a save of its own: these three stand on the store's pages.
 * supportEmail is the one saved in the form above. It is one of the things guests see here, so a new one is looked at again.
 */
export function CompanySection({ practice, supportEmail }: { practice: boolean; supportEmail: string | null }) {
  const company = useLoad(() => api.get<CompanyPage>('/api/admin/marketing/company'), [supportEmail])
  return (
    <Section title="what guests see about the company">
      <Waiting of={company}>{c => <Loaded company={c} practice={practice} onSaved={company.set} />}</Waiting>
    </Section>
  )
}

function Loaded({ company: c, practice, onSaved }: { company: CompanyPage; practice: boolean; onSaved: (c: CompanyPage) => void }) {
  const [f, setF] = useState<CompanySettings>({ postal_address: c.postal_address, privacy_url: c.privacy_url, remember_until_no: c.remember_until_no })
  const form = useForm()
  const toast = useToast()
  const set = (change: Partial<CompanySettings>) => setF(v => ({ ...v, ...change }))
  const changed = f.postal_address.trim() !== c.postal_address || f.privacy_url.trim() !== c.privacy_url || f.remember_until_no !== c.remember_until_no
  const save = () => form.run(async () => {
    const saved = await api.put<CompanyPage>('/api/admin/marketing/company', f)
    onSaved(saved); setF({ postal_address: saved.postal_address, privacy_url: saved.privacy_url, remember_until_no: saved.remember_until_no })
    toast('saved')
  })
  return (
    <>
      {!c.missing.length ? null : practice ? <Note>{c.missing.every(m => m === 'support_email') ? 'practice mode: guests see an example support email until you fill it in above.' : 'practice mode: guests see an example address until you fill this in.'}</Note>
        : <Note tone="warn">news, waiting lists and ad trackers are off: {c.missing.map(m => MISSING[m]).join(', ').replace(/, (?=[^,]*$)/, ' and ')} {c.missing.length === 1 ? 'is' : 'are'} missing.</Note>}
      {c.can_change ? null : <Note>only an owner can change this.</Note>}
      <div className="admin-form">
        <Field label="postal address" error={form.say('postal_address')} hint="shown under the news box and in emails that ask for news. the law asks for it in many countries.">
          <TextArea rows={2} value={f.postal_address} maxLength={300} disabled={!c.can_change} onChange={e => set({ postal_address: e.target.value })} />
        </Field>
        <Field label="privacy page" error={form.say('privacy_url')} hint="the address of the page that says what you do with people's data. for real guests, news, waiting lists and ad trackers stay off until it is there.">
          <TextInput type="url" value={f.privacy_url} bad={!!form.err('privacy_url')} maxLength={500} disabled={!c.can_change} placeholder="https://" onChange={e => set({ privacy_url: e.target.value })} />
        </Field>
      </div>
      <Switch on={f.remember_until_no} disabled={!c.can_change} onChange={remember_until_no => set({ remember_until_no })} label="remember where a guest came from until they say no"
        hint="only for shows in the united states, australia and mexico. ask your lawyer first. guests can always say no." />
      {/* not red: the red save of this page belongs to the form above */}
      {c.can_change ? <div className="mk-foot"><Says form={form} idle={changed ? 'not saved yet' : undefined} /><Button onClick={() => void save()} busy={form.busy} disabled={!changed}>save</Button></div> : null}
    </>
  )
}
