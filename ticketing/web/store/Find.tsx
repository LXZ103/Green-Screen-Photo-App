import { useState } from 'react'
import { api } from '../lib/api'
import { useAction } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { Button, Field, Note, TextInput } from '../ui/kit'
import { focusFirstProblem, isEmail, Message, Title, useConfig, useErrorText, useNoMail, useTitle } from './parts'

/** lost the email? we send the links again. The page never says whether an address has bookings. */
export default function Find() {
  const { t, locale } = useI18n()
  const { practice } = useConfig(), noMail = useNoMail()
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
  // a shop that sends no emails has nothing to offer here. In practice mode it can be tried all the same
  if (noMail && !practice) return <Message icon="mail" title={t('find.title')}><p className="muted">{noMail}</p></Message>
  if (sent) {
    return (
      <Message icon="mail" title={t(noMail ? 'find.done' : 'find.sentTitle')}>
        <p className="muted">{noMail ?? <>{t('find.sentText')} <span className="keep strong">{sent}</span></>}</p>
        {noMail ? null : <p className="faint small">{t('find.sentHint')}</p>}
        <Button onClick={() => { setSent(''); setEmail('') }}>{t('find.another')}</Button>
      </Message>
    )
  }
  return (
    <div className="narrow store-form-page">
      <div className="stack" style={{ gap: 8 }}>
        <Title>{t('find.title')}</Title>
        <p className="muted">{t('find.text')} {noMail ?? t('find.again')}</p>
      </div>
      <form className="stack" style={{ gap: 16 }} noValidate onSubmit={e => { e.preventDefault(); void send.run() }}>
        <Field label={t('form.email')} error={bad ? t('form.emailNeeded') : undefined}>
          <TextInput type="email" name="email" autoComplete="email" inputMode="email" autoCapitalize="none" value={email} bad={bad} onChange={e => { setEmail(e.target.value); setBad(false) }} maxLength={200} required />
        </Field>
        {send.error ? <Note tone="bad">{errorText(send.error)}</Note> : null}
        <div><Button type="submit" variant="primary" busy={send.busy}>{t('find.send')}</Button></div>
      </form>
    </div>
  )
}
