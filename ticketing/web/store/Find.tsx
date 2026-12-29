import { useState } from 'react'
import { api } from '../lib/api'
import { useAction } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { Button, Field, Note, TextInput } from '../ui/kit'
import { focusFirstProblem, isEmail, Message, Title, useErrorText, useTitle } from './parts'

/** lost the email? we send the links again. The page never says whether an address has bookings. */
export default function Find() {
  const { t, locale } = useI18n()
  const errorText = useErrorText()
  const [email, setEmail] = useState('')
  const [bad, setBad] = useState(false)
  const [sent, setSent] = useState('')
  useTitle(t('find.title'))
  const send = useAction(async () => {
    if (!isEmail(email)) { setBad(true); focusFirstProblem(); return }
    setBad(false)
    await api.post('/api/find', { email: email.trim(), locale })
    setSent(email.trim())
  })
  if (sent) {
    return (
      <Message icon="mail" title={t('find.sentTitle')}>
        <p className="muted">{t('find.sentText')} <span className="keep strong">{sent}</span></p>
        <p className="faint small">{t('find.sentHint')}</p>
        <Button onClick={() => { setSent(''); setEmail('') }}>{t('find.another')}</Button>
      </Message>
    )
  }
  return (
    <div className="narrow store-form-page">
      <div className="stack" style={{ gap: 8 }}>
        <Title>{t('find.title')}</Title>
        <p className="muted">{t('find.text')}</p>
      </div>
      <form className="stack" style={{ gap: 16 }} noValidate onSubmit={e => { e.preventDefault(); void send.run() }}>
        <Field label={t('form.email')} error={bad ? t('form.emailNeeded') : undefined}>
          <TextInput type="email" name="email" autoComplete="email" inputMode="email" autoCapitalize="none" value={email} bad={bad} onChange={e => setEmail(e.target.value)} maxLength={200} required />
        </Field>
        {send.error ? <Note tone="bad">{errorText(send.error)}</Note> : null}
        <div><Button type="submit" variant="primary" busy={send.busy}>{t('find.send')}</Button></div>
      </form>
    </div>
  )
}
