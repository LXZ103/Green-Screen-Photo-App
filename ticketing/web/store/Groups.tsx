import { useEffect, useState } from 'react'
import { api, ApiFailure } from '../lib/api'
import { useAction } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { Link, useQuery } from '../lib/router'
import { Button, Failed, Field, Icon, Note, TextArea, TextInput } from '../ui/kit'
import { visit } from './arrival'
import { CityLine, NotHere, saleStopped, useCity } from './Cities'
import { BackLink, Example, fieldProblem, focusFirstProblem, isEmail, Loading, Message, moveInGroup, Num, tint, Title, useConfig, useErrorText, useNoMail, useProblem, useTitle } from './parts'

/** a school or a group asks about a visit: staff answer with a price and a time, nothing is charged here */
export default function Groups({ slug }: { slug: string }) {
  const { t, tx, tl, money, locale, suggest } = useI18n()
  const errorText = useErrorText()
  const { practice } = useConfig(), noMail = useNoMail()
  const query = useQuery()
  const load = useCity(slug, 'groups'), run = load.run
  const [programme, setProgramme] = useState('')
  const [f, setF] = useState({ group_name: '', contact_name: '', contact_email: '', contact_phone: '', size: '', preferred_date: '', preferred_time: '', notes: '' })
  const [problems, setProblems] = useState<Record<string, string | undefined>>({})
  const [reference, setReference] = useState('')
  useTitle(run ? `${t('show.groups')} · ${run.short}` : load.error ? undefined : null)
  useEffect(() => { if (run) suggest(run.locale) }, [run, suggest])
  useEffect(() => {
    if (!run || programme) return
    const asked = query.get('programme')
    setProgramme((run.programmes.find(p => p.code === asked) ?? run.programmes[0])?.id ?? '')
  }, [run, programme, query])

  const chosen = run?.programmes.find(p => p.id === programme)
  const send = useAction(async () => {
    if (!run || !chosen) return
    const size = Number(f.size)
    const p: Record<string, string | undefined> = {}
    if (!f.group_name.trim()) p.group_name = t('form.needed')
    if (!f.contact_name.trim()) p.contact_name = t('form.nameNeeded')
    if (!isEmail(f.contact_email)) p.contact_email = t('form.emailNeeded')
    if (!Number.isInteger(size) || size < chosen.min_size) p.size = t('groups.sizeNeeded', { min: chosen.min_size })
    setProblems(p)
    if (Object.values(p).some(Boolean)) { focusFirstProblem(); return }
    try {
      const out = await api.post<{ ok: true; reference: string }>('/api/groups', {
        run: run.slug, programme: chosen.id, group_name: f.group_name.trim(), contact_name: f.contact_name.trim(), contact_email: f.contact_email.trim(), locale, size, ...visit(),
        ...(f.contact_phone.trim() ? { contact_phone: f.contact_phone.trim() } : {}), ...(f.preferred_date ? { preferred_date: f.preferred_date } : {}),
        ...(f.preferred_time ? { preferred_time: f.preferred_time.slice(0, 5) } : {}), ...(f.notes.trim() ? { notes: f.notes.trim() } : {}),
      })
      setReference(out.reference)
      window.scrollTo(0, 0)
    } catch (e) {
      if (saleStopped(e)) load.reload()
      if (e instanceof ApiFailure && e.fields) setProblems(Object.fromEntries(Object.keys(f).map(k => [k, fieldProblem(e.fields, k, t)])))
      throw e
    }
  })
  useProblem(send.error)

  if (load.error && (!run || load.error.status === 404)) {
    if (load.error.status === 404) return <Message icon="search" title={t('missing.exhibition')}><Link to="/" className="btn">{t('missing.home')}</Link></Message>
    return <Failed error={new Error(errorText(load.error))} retry={load.reload} label={t('common.tryAgain')} />
  }
  if (!run) return <Loading />
  if (!run.can_buy && !reference) return <NotHere run={run} several={load.several} />
  if (!run.programmes.length) return <Message icon="users" title={t('groups.none')}><Link to={`/e/${run.slug}`} className="btn">{t('book.backTo', { name: run.short })}</Link></Message>
  if (reference) {
    return (
      <Message icon="check" title={t('groups.sentTitle')}>
        <p className="muted">{practice && noMail ? noMail : <>{t('groups.sentText')} <span className="keep strong">{f.contact_email.trim()}</span></>}</p>
        <p>{t('groups.reference')} <span className="mono strong">{reference}</span></p>
        <Link to={`/e/${run.slug}`} className="btn">{t('book.backTo', { name: run.short })}</Link>
      </Message>
    )
  }
  const m = (a: number) => money(a, run.currency, run.venue.country)
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { setF(prev => ({ ...prev, [k]: e.target.value })); setProblems(p => (p[k] ? { ...p, [k]: undefined } : p)); if (send.error?.fields) send.clear() }
  const from = run.today > run.starts_on ? run.today : run.starts_on

  return (
    <div className="narrow store-form-page" style={tint(run.tint)}>
      <BackLink to={`/e/${run.slug}`}>{run.short}</BackLink>
      <CityLine run={run} several={load.several} />
      <div className="stack" style={{ gap: 8 }}>
        <Title>{t('groups.title')}</Title>
        <p className="muted">{t('groups.text')}</p>
        <Example run={run} />
      </div>
      <form className="stack" style={{ gap: 18 }} noValidate onSubmit={e => { e.preventDefault(); void send.run() }}>
        <div className="store-ways" role="radiogroup" aria-label={t('groups.programme')} onKeyDown={moveInGroup}>
          {run.programmes.map(p => (
            <button key={p.id} type="button" role="radio" aria-checked={p.id === programme} tabIndex={p.id === programme ? 0 : -1} className="store-way" onClick={() => setProgramme(p.id)}>
              <Icon name={p.kind === 'school' ? 'building' : 'users'} size={24} />
              <span className="stack grow" style={{ gap: 2 }}>
                <span className="strong">{tl(p.name)}</span>
                <span className="store-way-text small">{tl(p.description)}</span>
                <span className="store-way-text small">{tx('show.groupTerms', { price: <Num>{m(p.price_per_head)}</Num>, min: p.min_size })}</span>
              </span>
            </button>
          ))}
        </div>
        <Field label={t('groups.groupName')} error={problems.group_name}><TextInput value={f.group_name} bad={!!problems.group_name} onChange={set('group_name')} maxLength={120} autoComplete="organization" /></Field>
        <div className="store-two">
          <Field label={t('groups.size')} hint={chosen ? t('groups.sizeHint', { min: chosen.min_size }) : undefined} error={problems.size}><TextInput type="number" inputMode="numeric" min={chosen?.min_size ?? 1} max={2000} value={f.size} bad={!!problems.size} onChange={set('size')} /></Field>
          <Field label={t('groups.date')} error={problems.preferred_date}><TextInput type="date" min={from} max={run.ends_on} value={f.preferred_date} bad={!!problems.preferred_date} onChange={set('preferred_date')} /></Field>
        </div>
        <Field label={t('groups.time')} error={problems.preferred_time}><TextInput type="time" value={f.preferred_time} bad={!!problems.preferred_time} onChange={set('preferred_time')} /></Field>
        <Field label={t('groups.contactName')} error={problems.contact_name}><TextInput name="name" autoComplete="name" value={f.contact_name} bad={!!problems.contact_name} onChange={set('contact_name')} maxLength={120} /></Field>
        <div className="store-two">
          <Field label={t('form.email')} error={problems.contact_email}><TextInput type="email" name="email" autoComplete="email" inputMode="email" autoCapitalize="none" value={f.contact_email} bad={!!problems.contact_email} onChange={set('contact_email')} maxLength={200} /></Field>
          <Field label={t('form.phoneOptional')} error={problems.contact_phone}><TextInput type="tel" name="phone" autoComplete="tel" value={f.contact_phone} bad={!!problems.contact_phone} onChange={set('contact_phone')} maxLength={40} /></Field>
        </div>
        <Field label={t('groups.notes')} hint={t('groups.notesHint')}><TextArea value={f.notes} onChange={set('notes')} maxLength={2000} rows={4} /></Field>
        {send.error ? <Note tone="bad">{errorText(send.error)}</Note> : null}
        <p className="faint small">{t('groups.noCharge')}</p>
        <div><Button type="submit" variant="primary" size="big" busy={send.busy}>{t('groups.send')}</Button></div>
      </form>
    </div>
  )
}
