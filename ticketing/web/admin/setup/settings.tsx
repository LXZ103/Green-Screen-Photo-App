import { useState } from 'react'
import type { OrgSettings } from '../../../shared/api-admin'
import { api } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { atLeast } from '../../lib/session'
import { Field, Note, TextInput, useToast } from '../../ui/kit'
import { CompanySection } from '../marketing/company'
import { Page, SaveBar, Section, Switch, useForm, Waiting } from '../parts/parts'
import type { AdminPageProps } from '../types'

/** the few things that hold for the whole company */
export default function Settings({ me }: AdminPageProps) {
  const settings = useLoad(() => api.get<OrgSettings>('/api/admin/settings'), [])
  return (
    <Page title="settings" sub="the few things that hold for the whole company">
      <Waiting of={settings}>{s => <><Loaded settings={s} owner={atLeast(me, 'owner')} onSaved={settings.set} /><CompanySection practice={me.practice} supportEmail={s.support_email} /></>}</Waiting>
    </Page>
  )
}

function Loaded({ settings, owner, onSaved }: { settings: OrgSettings; owner: boolean; onSaved: (s: OrgSettings) => void }) {
  const [name, setName] = useState(settings.name)
  const [refunds, setRefunds] = useState(settings.box_office_refunds)
  const [email, setEmail] = useState(settings.support_email ?? '')
  const form = useForm()
  const toast = useToast()
  const changed = name !== settings.name || refunds !== settings.box_office_refunds || email.trim() !== (settings.support_email ?? '')

  const save = () => form.run(async (problems, check) => {
    if (!name.trim()) problems.name = 'needed'
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) problems.support_email = 'that does not look like an email address'
    check()
    const saved = await api.put<OrgSettings>('/api/admin/settings', { name: name.trim(), box_office_refunds: refunds, support_email: email.trim() || null })
    onSaved(saved); setName(saved.name); setRefunds(saved.box_office_refunds); setEmail(saved.support_email ?? '')
    toast('saved')
  })

  return (
    <>
      {owner ? null : <Note>only an owner can change these. you can read them.</Note>}
      <Section title="the company">
        <div className="admin-form">
          <Field label="company name" error={form.say('name')} hint="the name of the company that runs these exhibitions">
            <TextInput value={name} bad={!!form.err('name')} disabled={!owner} onChange={e => setName(e.target.value)} />
          </Field>
          <Field label="support email" error={form.say('support_email')} hint="guests see it under the news box and in emails that ask for news. for real guests, news, waiting lists and ad trackers stay off until it is there.">
            <TextInput type="email" value={email} bad={!!form.err('support_email')} disabled={!owner} placeholder="help@example.com" onChange={e => setEmail(e.target.value)} />
          </Field>
        </div>
      </Section>
      <Section title="refunds at the box office" hint="managers and owners can always refund from the back office.">
        <Switch on={refunds} disabled={!owner} onChange={setRefunds} label="box-office accounts may give refunds"
          hint={refunds ? 'anyone signed in at the box office can refund an order there' : 'off: at the box office, a refund needs a manager'} />
      </Section>
      {owner ? <SaveBar form={form} onSave={save} disabled={!changed} idle={changed ? 'not saved yet' : undefined} /> : null}
    </>
  )
}
