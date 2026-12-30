import { useState, type FormEvent } from 'react'
import type { Locale } from '../../../shared/api'
import type { AdjustVoucherInput, IssueVoucherInput, OpsCurrency, OpsVoucher, OpsVoucherList, OpsVoucherRow, OpsVoucherTx } from '../../../shared/api-ops'
import type { Me } from '../../../shared/api-staff'
import { api, qs } from '../../lib/api'
import { useAction, useLoad } from '../../lib/hooks'
import { Link, matchPath, navigate, useQuery } from '../../lib/router'
import { Badge, Button, Field, Note, Select, Sheet, TextArea, TextInput, useToast } from '../../ui/kit'
import { findIn, SearchBox, useSearch } from '../parts/parts'
import type { AdminPageProps } from '../types'
import { atHere, Chips, count, Empty, Facts, Kpis, LinkButton, mailed, money, MoneyField, moneyFrom, OpsPage, orderHref, Share, TableCard, useProblems, Waiting, yourClock } from './ui'

// Gift vouchers: /admin/vouchers is the list, /admin/vouchers/new gives one without a sale, /admin/vouchers/<id> is one voucher.

export default function Vouchers({ me, rest }: AdminPageProps) {
  const id = matchPath('/:id/*', rest)?.id
  return id === 'new' ? <Issue me={me} /> : id ? <One key={id} id={id} /> : <List />
}

const KIND: Record<OpsVoucherTx['kind'], string> = { issue: 'put on the voucher', spend: 'spent on an order', refund: 'put back by a refund', adjust: 'changed by hand' }
/** refunding the order that bought the voucher takes money off it too: that is no change by hand, the buyer has it back */
const givenBack = (h: Pick<OpsVoucherTx, 'kind' | 'order_id'>) => h.kind === 'adjust' && !!h.order_id

function State({ v }: { v: Pick<OpsVoucherRow, 'status' | 'balance' | 'practice_over'> }) {
  return v.practice_over ? <Badge tone="off" line>only practice</Badge> : v.status === 'void' ? <Badge tone="off" line>switched off</Badge> : v.balance > 0 ? <Badge tone="ok">can be spent</Badge> : <Badge tone="off">all spent</Badge>
}

/** the currency where an amount does not say it: "$25" is one of many dollars, "COP 25,000" says it itself */
const unsaid = (v: OpsVoucherRow): string => (/[a-z]{3}/i.test(money(v.initial, v.currency, v.country)) ? '' : v.currency)

// ---- the list ----

function List() {
  const query = useQuery(), [q, show] = useSearch('q')
  const now = { status: query.get('status') ?? '', offset: Math.max(0, Number(query.get('offset')) || 0) }
  const asked = qs({ status: now.status, offset: now.offset || undefined })
  const list = useLoad(() => findIn<OpsVoucherList>('/api/admin/ops/vouchers', asked, { q }), [asked, q])
  const go = (change: Partial<typeof now>, word = q) => show(`/admin/vouchers${qs({ status: now.status, ...change })}`, word)
  const currencies = useLoad(() => api.get<OpsCurrency[]>('/api/admin/ops/currencies'), [])
  // (a search can leave those of one currency alone. "$25" would then look like the dollars staff see most)
  const data = list.data, several = new Set([...currencies.data ?? [], ...data?.rows ?? []].map(x => x.currency)).size > 1
  return (
    <OpsPage title="gift vouchers" sub="every voucher sold in the store or given by staff, and what is left on each" actions={<LinkButton to="/admin/vouchers/new" variant="primary" icon="plus">give a voucher</LinkButton>}>
      <div className="stack" style={{ gap: 12 }}>
        <SearchBox value={q} onChange={word => go({}, word)} label="search vouchers" placeholder="code, or the name or email of who bought it or who it is for" />
        <Chips label="which vouchers" value={now.status} onChange={status => go({ status })} options={[{ value: '', label: 'all' }, { value: 'active', label: 'switched on' }, { value: 'void', label: 'switched off' }]} />
      </div>
      <Waiting of={list}>
        {() => !data || !data.rows.length ? (
          <Empty>{q || now.status ? 'no voucher matches that.' : 'no gift vouchers yet. they appear here when one is bought in the store, or when you give one.'}</Empty>
        ) : (
          <>
            <TableCard dim={list.loading}>
              <table className="table admin-ops-list">
                <thead><tr><th>code</th><th>for</th><th className="admin-ops-wide">from</th><th className="right">left</th><th /><th>state</th><th className="admin-ops-wide">made (your clock)</th></tr></thead>
                <tbody>
                  {data.rows.map(v => (
                    <tr key={v.id} className="click" onClick={() => navigate(`/admin/vouchers/${v.id}`)}>
                      <td><Link to={`/admin/vouchers/${v.id}`} className="mono strong" onClick={e => e.stopPropagation()}>{v.code}</Link></td>
                      <td><div className="admin-ops-two"><span className="keep">{v.recipient_name || <span className="admin-ops-zero">no name</span>}</span><small className="keep">{v.recipient_email}</small></div></td>
                      <td className="admin-ops-wide">
                        {v.source === 'issued' ? <span className="muted">given by staff</span> : <div className="admin-ops-two"><span className="keep">{v.purchaser_name || 'a guest'}</span><small>order <span className="mono">{v.order_number}</span></small></div>}
                      </td>
                      <td className="right num"><div className="admin-ops-two"><span className="strong">{money(v.balance, v.currency, v.country)}</span><small>of {money(v.initial, v.currency, v.country)}{several && unsaid(v) ? <span className="keep"> · {v.currency}</span> : null}</small></div></td>
                      <td style={{ width: '14%' }}><Share part={v.initial ? v.balance / v.initial : 0} label={`${money(v.balance, v.currency, v.country)} left of ${money(v.initial, v.currency, v.country)}`} /></td>
                      <td><State v={v} /></td>
                      <td className="admin-ops-wide">{atHere(v.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableCard>
            <div className="row between wrapping muted small">
              <span>{now.offset + 1} to {now.offset + data.rows.length} of {count(data.total)}</span>
              <span className="row">
                {now.offset > 0 ? <Button variant="ghost" icon="chevron-left" onClick={() => { go({ offset: Math.max(0, now.offset - 100) }); window.scrollTo(0, 0) }}>newer</Button> : null}
                {now.offset + data.rows.length < data.total ? <Button variant="ghost" onClick={() => { go({ offset: now.offset + 100 }); window.scrollTo(0, 0) }}>older</Button> : null}
              </span>
            </div>
          </>
        )}
      </Waiting>
    </OpsPage>
  )
}

// ---- give one without a sale ----

function Issue({ me }: { me: Me }) {
  const toast = useToast()
  const emailed = me.mail && !me.practice   // practice mode sends no voucher to somebody who did not buy it
  const currencies = useLoad(() => api.get<OpsCurrency[]>('/api/admin/ops/currencies'), [])
  const [f, setF] = useState({ amount: '', currency: '', recipient_name: '', recipient_email: '', reason: '', message: '', locale: 'en' as Locale })
  const currency = f.currency || currencies.data?.[0]?.currency || ''
  const send = useAction(async (input: IssueVoucherInput) => {
    const v = await api.post<OpsVoucher>('/api/admin/ops/vouchers', input)
    navigate(`/admin/vouchers/${v.id}`)
    toast(emailed ? `voucher made · ${await mailed(input.recipient_email)}` : 'voucher made: its email is kept, not sent, so give them the code yourself')
  })
  const problems = useProblems(send.error, ['amount', 'currency', 'recipient_name', 'recipient_email', 'reason', 'message'])
  const set = (change: Partial<typeof f>) => { setF(v => ({ ...v, ...change })); problems.touch(...Object.keys(change), ...(change.currency ? ['amount'] : [])) }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const found: Record<string, string> = {}
    const amount = moneyFrom(f.amount, currency)
    if (amount.problem) found.amount = amount.problem
    else if (!amount.amount) found.amount = 'more than zero'
    if (!f.recipient_name.trim()) found.recipient_name = 'needed'
    if (!/^\S+@\S+\.\S+$/.test(f.recipient_email.trim())) found.recipient_email = 'an email address is needed'
    if (f.reason.trim().length < 3) found.reason = 'say why, in a few words'
    if (!problems.check(found) || amount.amount === undefined) return
    void send.run({ amount: amount.amount, currency, recipient_name: f.recipient_name.trim(), recipient_email: f.recipient_email.trim(), reason: f.reason.trim(), message: f.message.trim() || undefined, locale: f.locale })
  }
  const err = problems.of
  const says = problems.says
  return (
    <OpsPage title="give a voucher" sub={`for goodwill or a prize: no sale, no payment. ${emailed ? 'the person gets it by email straight away.' : ''}`} crumb={{ to: '/admin/vouchers', label: 'gift vouchers' }}>
      <Waiting of={currencies}>
        {list => !list.length ? <Empty>add a venue first: a voucher is in one of the currencies your venues use.</Empty> : (
          <form className="admin-ops-card admin-ops-form" onSubmit={submit} noValidate>
            <div className="admin-form">
              <MoneyField label="amount" value={f.amount} onChange={amount => set({ amount })} currency={currency} error={err('amount')} autoFocus />
              <Field label="currency" hint="the currencies your venues use" error={err('currency')}>
                <Select value={currency} onChange={e => set({ currency: e.target.value })}>
                  {list.map(c => <option key={c.currency} value={c.currency}>{c.currency}</option>)}
                </Select>
              </Field>
              <Field label="who it is for" error={err('recipient_name')}><TextInput value={f.recipient_name} bad={!!err('recipient_name')} autoComplete="off" onChange={e => set({ recipient_name: e.target.value })} /></Field>
              <Field label="their email" error={err('recipient_email')}><TextInput type="email" value={f.recipient_email} bad={!!err('recipient_email')} autoComplete="off" onChange={e => set({ recipient_email: e.target.value })} /></Field>
              <div className="full">
                <Field label="why" hint="kept in the activity log with your name. the person does not see it." error={err('reason')}>
                  <TextInput value={f.reason} bad={!!err('reason')} placeholder="their visit was cut short" onChange={e => set({ reason: e.target.value })} />
                </Field>
              </div>
              <div className="full">
                <Field label="a message for them (optional)" hint="printed in the email, above the code" error={err('message')}><TextArea value={f.message} maxLength={500} onChange={e => set({ message: e.target.value })} /></Field>
              </div>
              <div className="full stack" style={{ gap: 6 }}>
                <span className="small muted" style={{ fontWeight: 500 }}>language of the email</span>
                <Chips label="language of the email" value={f.locale} onChange={locale => set({ locale })} options={[{ value: 'en', label: 'english' }, { value: 'es', label: 'spanish' }]} />
              </div>
            </div>
            {emailed ? null : <Note tone="warn">{me.mail ? 'practice mode sends no voucher to somebody who did not buy it' : 'no sending service is set up'}: the email is kept under emails, and the person gets nothing. give them the code yourself.</Note>}
            {says ? <Note tone="bad">{says}</Note> : null}
            <div className="admin-ops-foot">
              <LinkButton to="/admin/vouchers" variant="ghost">cancel</LinkButton>
              <Button type="submit" variant="primary" busy={send.busy} icon={emailed ? 'mail' : undefined}>{emailed ? 'make it and email it' : 'make it'}</Button>
            </div>
          </form>
        )}
      </Waiting>
    </OpsPage>
  )
}

// ---- one voucher ----

function One({ id }: { id: string }) {
  const toast = useToast()
  const voucher = useLoad(() => api.get<OpsVoucher>(`/api/admin/ops/vouchers/${encodeURIComponent(id)}`), [id])
  const [open, setOpen] = useState<'adjust' | 'off' | null>(null)
  const on = useAction(async () => { voucher.set(await api.post<OpsVoucher>(`/api/admin/ops/vouchers/${encodeURIComponent(id)}/status`, { status: 'active' })); toast('switched back on: it can be spent again') })
  return (
    <Waiting of={voucher}>
      {v => {
        const m = (n: number) => money(n, v.currency, v.country)
        const sum = (of: (h: OpsVoucherTx) => boolean) => v.history.filter(of).reduce((n, h) => n + h.change, 0)
        // "0 -" and not "-": nothing at all would be written "-$0"
        const spent = 0 - sum(h => h.kind === 'spend' || h.kind === 'refund')   // what orders took, less what refunds put back
        const back = 0 - sum(givenBack)
        const byHand = sum(h => h.kind === 'adjust' && !givenBack(h))
        return (
          <OpsPage
            title={<span className="mono">{v.code}</span>}
            sub={<span className="row wrapping" style={{ gap: 10 }}><span>gift voucher{unsaid(v) ? <> in <span className="keep">{v.currency}</span></> : null} · {v.source === 'issued' ? 'given by staff' : 'bought by a guest'}</span><State v={v} /></span>}
            crumb={{ to: '/admin/vouchers', label: 'gift vouchers' }}
            actions={<>
              <Button icon="edit" onClick={() => setOpen('adjust')}>change the balance</Button>
              {v.status === 'active' ? <Button variant="ghost" onClick={() => setOpen('off')}>switch off</Button> : <Button variant="ghost" busy={on.busy} onClick={() => void on.run()}>switch back on</Button>}
            </>}
          >
            {on.error ? <Note tone="bad">{on.error.message}</Note> : null}
            {v.status === 'void' ? (
              <Note tone="warn">
                this voucher is switched off: it cannot be spent. the <span className="num">{m(v.balance)}</span> on it stays where it is.
                {v.switched_off ? <> switched off by <span className="keep">{v.switched_off.by ?? 'staff'}</span> on {yourClock(v.switched_off.at)}{v.switched_off.reason ? <>: <span className="keep">{v.switched_off.reason}</span></> : null}.</> : null}
              </Note>
            ) : null}
            <Kpis items={[
              { label: 'left to spend', value: m(v.balance), lead: true }, { label: 'started with', value: m(v.initial), lead: true }, { label: 'spent on orders', value: m(spent), lead: true },
              ...(back ? [{ label: 'given back to the buyer', value: m(back), lead: true }] : []),
              ...(byHand ? [{ label: byHand > 0 ? 'put on by hand' : 'taken off by hand', value: m(Math.abs(byHand)), lead: true }] : []),
            ]} />
            <div className="admin-ops-split">
              <div className="admin-ops-card">
                <h2>who it is for</h2>
                <Facts rows={[
                  ['name', <span className="keep">{v.recipient_name || '–'}</span>],
                  ['email', <span className="keep">{v.recipient_email || '–'}</span>],
                  ['message', v.message ? <span className="admin-ops-words">{v.message}</span> : '–'],
                  ['made', yourClock(v.created_at)],
                  ...(v.expires_on ? [['runs out', v.expires_on] as [string, string]] : []),
                ]} />
              </div>
              <div className="admin-ops-card">
                <h2>where it came from</h2>
                {v.order ? (
                  <Facts rows={[
                    ['order', <Link to={orderHref(v.order)} className="mono strong">{v.order.number}</Link>],
                    ['bought by', <span className="keep">{v.order.buyer_name || v.purchaser_name || '–'}</span>],
                    ['their email', <span className="keep">{v.order.buyer_email || v.purchaser_email || '–'}</span>],
                    ['paid', <><span className="num">{money(v.order.total, v.currency, v.country)}</span>{v.order.paid_at ? <> on {yourClock(v.order.paid_at)}</> : null}</>],
                    ['with', v.order.exhibition],
                  ]} />
                ) : (
                  <Facts rows={[
                    ['given by', <span className="keep">{v.history.find(h => h.kind === 'issue')?.by ?? 'staff'}</span>],
                    ['why', <span className="keep">{v.history.find(h => h.kind === 'issue')?.reason ?? '–'}</span>],
                    ['sale', 'none: no order, no payment'],
                  ]} />
                )}
              </div>
            </div>
            <section className="admin-section">
              <h2>history</h2>
              <TableCard>
                <table className="table">
                  <thead><tr><th>when (your clock)</th><th>what</th><th className="right">change</th><th>order</th><th>by</th><th>why</th></tr></thead>
                  <tbody>
                    {v.history.map(h => (
                      <tr key={h.id}>
                        <td>{atHere(h.at)}</td>
                        <td>{givenBack(h) ? 'given back to the buyer' : KIND[h.kind]}</td>
                        <td className="right num strong">{h.change > 0 ? '+' : '−'}{m(Math.abs(h.change))}</td>
                        <td>{h.order_id && h.order_token ? <Link to={orderHref({ id: h.order_id, token: h.order_token })} className="mono">{h.order_number}</Link> : <span className="admin-ops-zero">–</span>}</td>
                        <td className="keep">{h.by ?? <span className="admin-ops-zero">–</span>}</td>
                        <td className="wrap keep">{h.reason ?? <span className="admin-ops-zero">–</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableCard>
              <p className="admin-ops-help">spending and refunds happen on orders. here you can only put money on, take it off, or switch the voucher off, each with a reason that is kept in the activity log.</p>
            </section>
            <Adjust v={v} open={open === 'adjust'} onClose={() => setOpen(null)} done={next => { voucher.set(next); setOpen(null); toast('balance changed') }} />
            <SwitchOff v={v} open={open === 'off'} onClose={() => setOpen(null)} done={next => { voucher.set(next); setOpen(null); toast('switched off: it cannot be spent') }} />
          </OpsPage>
        )
      }}
    </Waiting>
  )
}

function Adjust({ v, open, onClose, done }: { v: OpsVoucher; open: boolean; onClose: () => void; done: (v: OpsVoucher) => void }) {
  const [way, setWay] = useState<'add' | 'take'>('add')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const send = useAction(async (input: AdjustVoucherInput) => { done(await api.post<OpsVoucher>(`/api/admin/ops/vouchers/${v.id}/adjust`, input)); setAmount(''); setReason('') })
  const problems = useProblems(send.error, ['amount', 'reason'])
  const parsed = moneyFrom(amount, v.currency)
  const after = parsed.amount === undefined ? null : v.balance + (way === 'add' ? parsed.amount : -parsed.amount)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const found: Record<string, string> = {}
    if (parsed.problem) found.amount = parsed.problem
    else if (!parsed.amount) found.amount = 'more than zero'
    else if (after !== null && after < 0) found.amount = `there is only ${money(v.balance, v.currency, v.country)} on it`
    if (reason.trim().length < 3) found.reason = 'say why, in a few words'
    if (!problems.check(found) || parsed.amount === undefined) return
    void send.run({ amount: way === 'add' ? parsed.amount : -parsed.amount, reason: reason.trim() })
  }
  const says = problems.says
  return (
    <Sheet open={open} onClose={() => { send.clear(); onClose() }} title="change the balance">
      <form className="stack" style={{ gap: 16 }} onSubmit={submit} noValidate>
        <Chips label="which way" value={way} onChange={w => { setWay(w); problems.touch('amount') }} options={[{ value: 'add', label: 'put money on' }, { value: 'take', label: 'take money off' }]} />
        <MoneyField label="how much" value={amount} onChange={a => { setAmount(a); problems.touch('amount') }} currency={v.currency} error={problems.of('amount')} autoFocus />
        <Field label="why" hint="kept in the activity log with your name" error={problems.of('reason')}><TextInput value={reason} bad={!!problems.of('reason')} onChange={e => { setReason(e.target.value); problems.touch('reason') }} /></Field>
        <div className="admin-ops-sum">
          <div><span>on it now</span><span className="num">{money(v.balance, v.currency, v.country)}</span></div>
          <div className="total"><span>after this</span><span className="num">{after === null ? '–' : after < 0 ? 'less than nothing' : money(after, v.currency, v.country)}</span></div>
        </div>
        {says ? <Note tone="bad">{says}</Note> : null}
        <div className="admin-ops-foot"><Button variant="ghost" onClick={onClose}>cancel</Button><Button type="submit" variant="primary" busy={send.busy}>{way === 'add' ? 'put it on' : 'take it off'}</Button></div>
      </form>
    </Sheet>
  )
}

function SwitchOff({ v, open, onClose, done }: { v: OpsVoucher; open: boolean; onClose: () => void; done: (v: OpsVoucher) => void }) {
  const [reason, setReason] = useState('')
  const send = useAction(async () => { done(await api.post<OpsVoucher>(`/api/admin/ops/vouchers/${v.id}/status`, { status: 'void', reason: reason.trim() || undefined })); setReason('') })
  return (
    <Sheet open={open} onClose={onClose} title="switch this voucher off?">
      <form className="stack" style={{ gap: 16 }} onSubmit={e => { e.preventDefault(); void send.run() }}>
        <p className="muted">while it is off, <span className="mono">{v.code}</span> cannot be spent. the <span className="num">{money(v.balance, v.currency, v.country)}</span> on it stays, and you can switch it back on at any time.</p>
        <Field label="why (optional)" hint="kept in the activity log with your name"><TextInput value={reason} maxLength={300} placeholder="sent to the wrong person" onChange={e => setReason(e.target.value)} autoFocus /></Field>
        {send.error ? <Note tone="bad">{send.error.message}</Note> : null}
        <div className="admin-ops-foot"><Button variant="ghost" onClick={onClose}>keep it on</Button><Button type="submit" variant="primary" busy={send.busy}>switch it off</Button></div>
      </form>
    </Sheet>
  )
}
