import { useEffect, useState } from 'react'
import type { OrderView, RunCard, RunDetail } from '../../shared/api'
import { api, ApiFailure } from '../lib/api'
import { useAction, useLoad } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { Link, navigate } from '../lib/router'
import { Button, Failed, Field, Note, TextArea, TextInput } from '../ui/kit'
import { visit } from './arrival'
import { loadGift, rememberGift, saveGift } from './cart'
import { BackLink, Cur, Example, fieldProblem, focusFirstProblem, isEmail, Loading, Message, mixed, moveInGroup, Num, Picture, tint, Title, useConfig, useErrorText, useNoMail, useProblem, useTitle } from './parts'

// Gift vouchers. Every exhibition has its own design; a voucher can be spent on any exhibition priced in the same currency.

export function Gift() {
  const { t } = useI18n()
  const errorText = useErrorText()
  const runs = useLoad(() => api.get<RunCard[]>('/api/runs'), [])
  const [code, setCode] = useState('')
  const [found, setFound] = useState<{ code: string; currency: string; balance: number } | null>(null)
  useTitle(t('nav.gift'))
  const check = useAction(async () => { setFound(null); setFound(await api.post<{ code: string; currency: string; balance: number }>('/api/vouchers/check', { code: code.trim().toUpperCase() })) })
  if (runs.error && !runs.data) return <Failed error={new Error(errorText(runs.error))} retry={runs.reload} label={t('common.tryAgain')} />
  if (!runs.data) return <Loading />
  const list = runs.data.filter(r => r.gift && r.on_sale)
  const letters = mixed(list)
  return (
    <div className="wrap store-section" style={{ paddingTop: 32 }}>
      <div className="stack" style={{ gap: 8, maxWidth: 640 }}>
        <Title>{t('gift.title')}</Title>
        <p className="muted">{t('gift.text')}</p>
      </div>
      {list.length ? (
        <div className="store-grid gifts">
          {list.map(r => (
            <Link key={r.slug} to={`/e/${r.slug}/gift`} className="store-giftcard" style={tint(r.tint)}>
              <Picture src={r.art.voucher} />
              <div className="store-giftcard-in">
                <span className="eyebrow">{t('gift.voucher')}{letters ? ` · ${r.currency}` : ''}{r.is_example ? ` · ${t('run.example')}` : ''}</span>
                <span className="store-giftcard-title">{r.short}</span>
                <span className="muted small">{r.venue.city}</span>
              </div>
            </Link>
          ))}
        </div>
      ) : <p className="muted store-empty">{t('gift.none')}</p>}

      <section className="card pad stack" style={{ maxWidth: 560 }}>
        <h2>{t('gift.checkTitle')}</h2>
        <form className="row wrapping" onSubmit={e => { e.preventDefault(); void check.run() }}>
          <TextInput className="store-code keep" aria-label={t('pay.voucherCode')} placeholder="GIFT-XXXX-XXXX-XXXX" value={code} onChange={e => { setCode(e.target.value); check.clear() }} autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={40} />
          <Button type="submit" busy={check.busy} disabled={code.trim().length < 4}>{t('gift.check')}</Button>
        </form>
        {check.error ? <p className="small store-bad">{errorText(check.error)}</p> : null}
        {found ? <Balance voucher={found} runs={runs.data} /> : null}
      </section>
    </div>
  )
}

/** what is left on a voucher, written the way the exhibitions with its currency write their prices */
export function Balance({ voucher, runs }: { voucher: { code: string; currency: string; balance: number }; runs: RunCard[] }) {
  const { tx, money } = useI18n()
  const amount = money(voucher.balance, voucher.currency, runs.find(r => r.currency === voucher.currency)?.venue.country)
  return <Note tone="ok"><span className="mono">{voucher.code}</span> · {tx('gift.balance', { amount: <Num>{amount}</Num> })} {mixed([...runs, voucher]) ? <Cur code={voucher.currency} beside={amount} /> : null}</Note>
}

export function GiftBuy({ slug }: { slug: string }) {
  const { t, tx, tl, money, locale, suggest } = useI18n()
  const { practice, mail } = useConfig(), noMail = useNoMail()
  const errorText = useErrorText()
  const load = useLoad(() => api.get<RunDetail>(`/api/runs/${encodeURIComponent(slug)}`), [slug])
  const run = load.data
  const [f, setF] = useState(() => loadGift(slug))
  useEffect(() => saveGift(slug, f), [slug, f])
  const amounts = run?.voucher?.amounts ?? []
  const amount = f.amount != null && amounts.includes(f.amount) ? f.amount : amounts[Math.min(1, amounts.length - 1)] ?? null
  const [problems, setProblems] = useState<Record<string, string | undefined>>({})
  useTitle(run ? `${t('gift.voucher')} · ${run.short}` : undefined)
  useEffect(() => { if (run) suggest(run.locale) }, [run, suggest])

  const buy = useAction(async () => {
    const p: Record<string, string | undefined> = {}
    if (!f.recipient_name.trim()) p.recipient_name = t('form.nameNeeded')
    if (!isEmail(f.recipient_email)) p.recipient_email = t('form.emailNeeded')
    if (!f.name.trim()) p.name = t('form.nameNeeded')
    if (!isEmail(f.email)) p.email = t('form.emailNeeded')
    setProblems(p)
    if (Object.values(p).some(Boolean) || amount == null) { focusFirstProblem(); return }
    try {
      const order = await api.post<OrderView>('/api/voucher-orders', {
        run: slug, amount, locale, recipient_name: f.recipient_name.trim(), recipient_email: f.recipient_email.trim(), ...(f.message.trim() ? { message: f.message.trim() } : {}),
        buyer: { name: f.name.trim(), email: f.email.trim() }, ...visit(),
      })
      rememberGift(slug, order.token)   // what is filled in stays until the voucher is paid for, for a guest who comes back
      navigate(`/o/${order.token}`)
    } catch (e) {
      if (e instanceof ApiFailure && ['amount', 'no_vouchers'].includes(e.code)) load.reload()   // the amounts have changed since the page was opened
      if (e instanceof ApiFailure && e.fields) setProblems({ recipient_name: fieldProblem(e.fields, 'recipient_name', t), recipient_email: fieldProblem(e.fields, 'recipient_email', t), name: fieldProblem(e.fields, 'name', t), email: fieldProblem(e.fields, 'email', t) })
      throw e
    }
  })
  useProblem(buy.error)

  if (load.error && !run) {
    if (load.error.status === 404) return <Message icon="search" title={t('missing.exhibition')}><Link to="/gift" className="btn">{t('nav.gift')}</Link></Message>
    return <Failed error={new Error(errorText(load.error))} retry={load.reload} label={t('common.tryAgain')} />
  }
  if (!run) return <Loading />
  if (!run.voucher || !run.on_sale) return <Message icon="gift" title={t('gift.noneHere')}><Link to="/gift" className="btn">{t('gift.others')}</Link></Message>
  const m = (a: number) => money(a, run.currency, run.venue.country)
  /** practice mode writes to nobody but the buyer */
  const kept = practice && !(mail && isEmail(f.email) && f.recipient_email.trim().toLowerCase() === f.email.trim().toLowerCase())
  const set = (k: 'recipient_name' | 'recipient_email' | 'message' | 'name' | 'email') => (e: { target: { value: string } }) => { setF(prev => ({ ...prev, [k]: e.target.value })); setProblems(p => (p[k] ? { ...p, [k]: undefined } : p)); if (buy.error?.fields) buy.clear() }

  return (
    <div className="wrap store-gift" style={tint(run.tint)}>
      <BackLink to="/gift">{t('nav.gift')}</BackLink>
      <div className="store-gift-cols">
        <div className="stack" style={{ gap: 14 }}>
          <div className="store-voucher">
            <Picture src={run.art.voucher} eager />
            <div className="store-voucher-in">
              <span className="eyebrow">{t('gift.voucher')} · {run.short}</span>
              <span className="store-voucher-amount num">{amount != null ? m(amount) : ''}</span>
              <span className="strong">{tl(run.voucher.title)}</span>
              {f.recipient_name.trim() ? <span className="small">{t('gift.for', { name: f.recipient_name.trim() })}</span> : null}
              {f.message.trim() ? <span className="small muted keep store-clamp">“{f.message.trim()}”</span> : null}
            </div>
          </div>
          <p className="muted">{tl(run.voucher.blurb)}</p>
          <p className="faint small">{tx('gift.terms', { currency: <span className="keep">{run.currency}</span> })}</p>
          <Example run={run} />
        </div>

        <form className="stack" style={{ gap: 18 }} noValidate onSubmit={e => { e.preventDefault(); void buy.run() }}>
          <Title>{t('gift.buyTitle')}</Title>
          <div className="stack" style={{ gap: 8 }}>
            <span className="eyebrow">{t('gift.amount')}</span>
            <div className="store-amounts" role="radiogroup" aria-label={t('gift.amount')} onKeyDown={moveInGroup}>
              {run.voucher.amounts.map(a => <button key={a} type="button" role="radio" aria-checked={a === amount} tabIndex={a === amount ? 0 : -1} className="store-amount num" onClick={() => setF(prev => ({ ...prev, amount: a }))}>{m(a)}</button>)}
            </div>
          </div>
          <div className="stack" style={{ gap: 14 }}>
            <span className="eyebrow">{t('gift.who')}</span>
            <Field label={t('gift.theirName')} error={problems.recipient_name}><TextInput value={f.recipient_name} bad={!!problems.recipient_name} onChange={set('recipient_name')} maxLength={120} autoComplete="off" /></Field>
            <Field label={t('gift.theirEmail')} hint={t(kept ? 'gift.theirEmailKept' : noMail ? 'gift.theirEmailNone' : 'gift.theirEmailHint')} error={problems.recipient_email}><TextInput type="email" inputMode="email" autoCapitalize="none" value={f.recipient_email} bad={!!problems.recipient_email} onChange={set('recipient_email')} maxLength={200} autoComplete="off" /></Field>
            <Field label={t('gift.message')} hint={`${f.message.length} / 500`}><TextArea value={f.message} onChange={set('message')} maxLength={500} rows={3} /></Field>
          </div>
          <div className="stack" style={{ gap: 14 }}>
            <span className="eyebrow">{t('gift.you')}</span>
            <Field label={t('form.name')} error={problems.name}><TextInput name="name" autoComplete="name" value={f.name} bad={!!problems.name} onChange={set('name')} maxLength={120} /></Field>
            <Field label={t('form.email')} hint={noMail ?? t('gift.yourEmailHint')} error={problems.email}><TextInput type="email" name="email" autoComplete="email" inputMode="email" autoCapitalize="none" value={f.email} bad={!!problems.email} onChange={set('email')} maxLength={200} /></Field>
          </div>
          {buy.error ? <Note tone="bad">{errorText(buy.error)}</Note> : null}
          <Button type="submit" variant="primary" size="big" block busy={buy.busy} disabled={amount == null}>{amount != null ? <span>{tx('gift.toPay', { amount: <Num>{m(amount)}</Num> })}</span> : t('common.continue')}</Button>
        </form>
      </div>
    </div>
  )
}
