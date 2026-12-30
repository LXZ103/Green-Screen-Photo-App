import { useState, type FormEvent, type ReactNode } from 'react'
import type { DayView } from '../../../shared/api'
import { GROUP_STATUSES, GROUP_TENDERS, PROVIDER_LABELS, type GroupConfirmInput, type GroupQuoteInput, type GroupStatus, type GroupTender, type OpsGroup, type OpsGroupList } from '../../../shared/api-ops'
import { cityOf, momentThere } from '../../../shared/format'
import { computePricing } from '../../../shared/pricing'
import { api, qs } from '../../lib/api'
import { useAction, useLoad } from '../../lib/hooks'
import { Link, matchPath, navigate, useQuery } from '../../lib/router'
import { Badge, Button, Field, Loading, Note, TextArea, TextInput, useToast } from '../../ui/kit'
import type { AdminPageProps } from '../types'
import { atShort, Chips, day, dayLong, Empty, Facts, LinkButton, mailed, money, MoneyField, moneyFrom, moneyText, OpsPage, orderHref, people, plural, TableCard, time, useProblems, Waiting } from './ui'

// Group and school bookings: /admin/groups lists the requests, /admin/groups/<id> is one, and its quote, confirm, decline and cancel
// steps each have their own address, so every step is a page with one thing to press.

export default function Groups({ me, rest }: AdminPageProps) {
  const id = matchPath('/:id/*', rest)?.id
  return id ? <Group key={id} id={id} step={matchPath('/:id/:step/*', rest)?.step ?? ''} mail={me.mail} /> : <List />
}

const STATUS: Record<GroupStatus, { label: string; tone: 'ok' | 'warn' | 'off'; line?: boolean }> = {
  requested: { label: 'new request', tone: 'warn' }, quoted: { label: 'quoted', tone: 'off' }, confirmed: { label: 'confirmed', tone: 'ok' },
  declined: { label: 'declined', tone: 'off', line: true }, cancelled: { label: 'cancelled', tone: 'off', line: true },
}
const State = ({ status }: { status: GroupStatus }) => <Badge tone={STATUS[status].tone} line={STATUS[status].line}>{STATUS[status].label}</Badge>
const kindOf = (g: { kind: 'school' | 'group' }) => (g.kind === 'school' ? 'school visit' : 'group')
const wanted = (g: { preferred_date: string | null; preferred_time: string | null }): string => (g.preferred_date ? `${day(g.preferred_date)}${g.preferred_time ? ` · ${time(g.preferred_time)}` : ''}` : 'any day')

// ---- the list ----

function List() {
  const status = (useQuery().get('status') ?? '') as GroupStatus | ''
  const list = useLoad(() => api.get<OpsGroupList>(`/api/admin/ops/groups${qs({ status })}`), [status])
  const counts = list.data?.counts
  const all = counts ? GROUP_STATUSES.reduce((n, s) => n + counts[s], 0) : undefined
  return (
    <OpsPage title="groups and schools" sub="requests sent from the store. quote a price, then confirm: confirming makes the order and the tickets.">
      <Chips label="which requests" value={status} onChange={s => navigate(`/admin/groups${qs({ status: s })}`, { replace: true, keepScroll: true })}
        options={[{ value: '' as GroupStatus | '', label: 'all', note: all }, ...GROUP_STATUSES.map(s => ({ value: s as GroupStatus | '', label: STATUS[s].label, note: counts?.[s] }))]} />
      <Waiting of={list}>
        {data => !data.rows.length ? (
          <Empty>{status ? 'nothing with that status.' : 'no requests yet. they arrive here when a group or a school asks from an exhibition’s page in the store.'}</Empty>
        ) : (
          <TableCard dim={list.loading}>
            <table className="table admin-ops-list">
              <thead><tr><th>group</th><th className="admin-ops-wide">contact</th><th>exhibition</th><th className="right">people</th><th>would like</th><th className="right admin-ops-wide">each</th><th>status</th><th className="admin-ops-wide">asked</th></tr></thead>
              <tbody>
                {data.rows.map(g => (
                  <tr key={g.id} className="click" onClick={() => navigate(`/admin/groups/${g.id}`)}>
                    <td className="wrap"><div className="admin-ops-two"><Link to={`/admin/groups/${g.id}`} className="strong keep" onClick={e => e.stopPropagation()}>{g.group_name}</Link><small>{kindOf(g)} · <span className="mono">{g.reference}</span></small></div></td>
                    <td className="admin-ops-wide"><div className="admin-ops-two"><span className="keep">{g.contact_name}</span><small className="keep">{g.contact_email}</small></div></td>
                    <td className="wrap"><div className="admin-ops-two"><span>{g.run}</span><small>{g.city}</small></div></td>
                    <td className="right num">{g.size}</td>
                    <td>{g.preferred_date ? <div className="admin-ops-two"><span>{day(g.preferred_date)}</span>{g.preferred_time ? <small>{time(g.preferred_time)}</small> : null}</div> : 'any day'}</td>
                    <td className="right num admin-ops-wide">{g.price_per_head == null ? <span className="admin-ops-zero">–</span> : money(g.price_per_head, g.currency, g.country)}</td>
                    <td><State status={g.status} /></td>
                    <td className="admin-ops-wide"><div className="admin-ops-two"><span>{atShort(g.created_at, g.timezone)}</span><small>{cityOf(g.timezone)} time</small></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableCard>
        )}
      </Waiting>
    </OpsPage>
  )
}

// ---- one request, and its steps ----

function Group({ id, step, mail }: { id: string; step: string; mail: boolean }) {
  const group = useLoad(() => api.get<OpsGroup>(`/api/admin/ops/groups/${encodeURIComponent(id)}`), [id])
  const home = `/admin/groups/${encodeURIComponent(id)}`
  const done = (g: OpsGroup) => { group.set(g); navigate(home) }
  return (
    <Waiting of={group}>
      {g => step === 'quote' ? <Quote g={g} home={home} mail={mail} done={done} />
        : step === 'confirm' ? <Confirm g={g} home={home} mail={mail} done={done} />
        : step === 'decline' || step === 'cancel' ? <Close g={g} home={home} to={step === 'decline' ? 'declined' : 'cancelled'} done={done} />
        : <Detail g={g} home={home} />}
    </Waiting>
  )
}

const open = (g: OpsGroup) => g.status === 'requested' || g.status === 'quoted'
const head = (g: OpsGroup): ReactNode => <span className="row wrapping" style={{ gap: 10 }}><span><span className="mono">{g.reference}</span> · {kindOf(g)} · {g.run}, {g.city}</span><State status={g.status} /></span>

/** what the group pays: people times the price each, with the venue's tax */
function Sum({ g, size, each }: { g: OpsGroup; size: number; each: number | null }) {
  if (each == null || !(size > 0)) return null
  const p = computePricing({
    currency: g.currency, promo: null, fee: { per_ticket: 0, display: 'included' }, chargeFee: false, tax: g.tax,
    lines: [{ kind: 'ticket', id: 'group', code: 'group', name: { en: 'group', es: 'grupo' }, qty: size, unit: each, total: size * each, admits: 1 }],
  })
  const m = (n: number) => money(n, g.currency, g.country)
  return (
    <div className="admin-ops-sum">
      <div><span className="num">{people(size)} × {m(each)}</span><span className="num">{m(p.subtotal)}</span></div>
      {p.tax && p.tax_mode === 'added' ? <div><span>{p.tax_label.en}</span><span className="num">{m(p.tax)}</span></div> : null}
      <div className="total"><span>total</span><span className="num">{m(p.total)}</span></div>
      {p.tax && p.tax_mode === 'included' ? <div className="muted"><span>includes {p.tax_label.en}</span><span className="num">{m(p.tax)}</span></div> : null}
    </div>
  )
}

function Detail({ g, home }: { g: OpsGroup; home: string }) {
  const m = (n: number) => money(n, g.currency, g.country)
  return (
    <OpsPage
      title={<span className="keep">{g.group_name}</span>} sub={head(g)} crumb={{ to: '/admin/groups', label: 'groups and schools' }}
      actions={g.status === 'requested' ? <><LinkButton to={`${home}/decline`} variant="ghost">decline</LinkButton><LinkButton to={`${home}/confirm`}>confirm the booking</LinkButton><LinkButton to={`${home}/quote`} variant="primary" icon="mail">send a quote</LinkButton></>
        : g.status === 'quoted' ? <><LinkButton to={`${home}/decline`} variant="ghost">decline</LinkButton><LinkButton to={`${home}/quote`} icon="mail">send a new quote</LinkButton><LinkButton to={`${home}/confirm`} variant="primary" icon="check">confirm the booking</LinkButton></>
        : g.status === 'confirmed' ? <LinkButton to={`${home}/cancel`} variant="ghost">cancel the booking</LinkButton> : null}
    >
      {g.status === 'requested' ? <Note tone="warn">nothing is booked yet. send a quote to agree the price, or confirm straight away at {g.price_per_head == null ? 'a price you set in a quote' : <><span className="num">{m(g.price_per_head)}</span> a person</>}.</Note> : null}
      {g.status === 'quoted' ? <Note>quoted at <span className="num">{g.price_per_head == null ? '–' : m(g.price_per_head)}</span> a person. nothing is booked until you confirm it.</Note> : null}
      {g.status === 'cancelled' && g.order && g.order.status === 'paid' ? (
        <Note tone="warn">this booking was cancelled, but its order <Link className="link mono" to={orderHref(g.order)}>{g.order.number}</Link> is still paid and its {g.order.tickets} tickets still work. refund the order if the money should go back and the places should be free again.</Note>
      ) : null}
      <div className="admin-ops-split">
        <div className="admin-ops-card">
          <h2>what they asked for</h2>
          <Facts rows={[
            ['people', people(g.size)],
            ['would like', g.preferred_date ? `${dayLong(g.preferred_date)}${g.preferred_time ? ` · ${time(g.preferred_time)}` : ''}` : 'any day'],
            ['exhibition', `${g.run} · ${g.venue}, ${g.city}`],
            ['programme', g.programme ? <>{g.programme.name.en} · <span className="num">{m(g.programme.price_per_head)}</span> a person, from {people(g.programme.min_size)}</> : 'none chosen'],
            ['their notes', g.notes ? <span className="admin-ops-words">{g.notes}</span> : '–'],
          ]} />
        </div>
        <div className="admin-ops-card">
          <h2>who asked</h2>
          <Facts rows={[
            ['name', <span className="keep">{g.contact_name}</span>],
            ['email', <a className="link keep" href={`mailto:${g.contact_email}`}>{g.contact_email}</a>],
            ['phone', g.contact_phone ? <span className="keep">{g.contact_phone}</span> : '–'],
            ['writes in', g.locale === 'es' ? 'spanish' : 'english'],
            ['asked on', momentThere(g.created_at, g.timezone)],
          ]} />
        </div>
      </div>
      <div className="admin-ops-split">
        <div className="admin-ops-card">
          <h2>price</h2>
          {g.price_per_head == null ? <p className="muted">no price yet: send a quote to set the price per person.</p> : <Sum g={g} size={g.size} each={g.price_per_head} />}
          <p className="admin-ops-help">{g.booking ? <>a group is booked on the “{g.booking.ticket.en}” ticket, one for each person, at the price agreed here whatever that ticket normally costs.</> : 'this exhibition has no ticket for one person on sale, so a group cannot be booked yet: add one first.'}</p>
        </div>
        {g.order ? (
          <div className="admin-ops-card">
            <h2>the order</h2>
            <Facts rows={[
              ['order', <Link to={orderHref(g.order)} className="mono strong">{g.order.number}</Link>],
              ['status', g.order.status === 'paid' ? 'paid' : g.order.status],
              ['total', <span className="num">{m(g.order.total)}{g.order.refunded ? <> · {m(g.order.refunded)} given back</> : null}</span>],
              ['paid by', g.order.provider ? PROVIDER_LABELS[g.order.provider] ?? g.order.provider.replace(/_/g, ' ') : '–'],
              ['tickets', `${g.order.tickets}`],
              ['visit', g.order.visit_date ? `${dayLong(g.order.visit_date)}${g.order.visit_time ? ` · ${time(g.order.visit_time)}` : ''}` : 'open tickets: any open day'],
            ]} />
            <p className="admin-ops-help">open the order to move or refund it, to see whether the email with every ticket was sent, or to send it again.</p>
          </div>
        ) : null}
      </div>
      {g.staff_notes ? <div className="admin-ops-card"><h2>staff notes</h2><p className="admin-ops-words">{g.staff_notes}</p></div> : null}
    </OpsPage>
  )
}

const Settled = ({ g, home }: { g: OpsGroup; home: string }) => (
  <OpsPage title={<span className="keep">{g.group_name}</span>} sub={head(g)} crumb={{ to: home, label: 'back to the request' }}>
    <Empty>this request is {STATUS[g.status].label}: there is nothing more to do here. <Link className="link" to={home}>back to the request</Link></Empty>
  </OpsPage>
)

// ---- quote ----

/** what stands beside the button of a step that writes to the contact while no sending service is set up */
const Kept = ({ what }: { what: string }) => <Note tone="warn">no sending service is set up: the email is kept under emails, and the contact gets nothing. {what}</Note>

function Quote({ g, home, mail, done }: { g: OpsGroup; home: string; mail: boolean; done: (g: OpsGroup) => void }) {
  const toast = useToast()
  const [price, setPrice] = useState(moneyText(g.price_per_head, g.currency))
  const [message, setMessage] = useState('')
  const [notes, setNotes] = useState('')
  const send = useAction(async (input: GroupQuoteInput) => {
    done(await api.post<OpsGroup>(`/api/admin/ops/groups/${g.id}/quote`, input))
    toast(mail ? `price saved · ${await mailed(g.contact_email)}` : 'price saved: the email with it is kept, not sent')
  })
  const problems = useProblems(send.error, ['price_per_head', 'message', 'staff_notes'])
  if (!open(g)) return <Settled g={g} home={home} />
  const parsed = moneyFrom(price, g.currency)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!problems.check(parsed.problem ? { price_per_head: parsed.problem } : {}) || parsed.amount === undefined) return
    void send.run({ price_per_head: parsed.amount, message: message.trim() || undefined, staff_notes: notes.trim() || undefined })
  }
  const says = problems.says
  return (
    <OpsPage title="send a quote" sub={<><span className="keep">{g.group_name}</span> · {people(g.size)} · {wanted(g)}</>} crumb={{ to: home, label: 'back to the request' }}>
      <form className="admin-ops-card admin-ops-form" onSubmit={submit} noValidate>
        <MoneyField label="price for each person" hint={g.programme ? `the programme “${g.programme.name.en}” is ${money(g.programme.price_per_head, g.currency, g.country)} a person` : undefined} value={price} onChange={v => { setPrice(v); problems.touch('price_per_head') }} currency={g.currency} error={problems.of('price_per_head')} autoFocus />
        <Sum g={g} size={g.size} each={parsed.amount ?? null} />
        <Field label="a message for them (optional)" hint={`goes in the email, which is written in ${g.locale === 'es' ? 'spanish' : 'english'}: write it in that language`} error={problems.of('message')}>
          <TextArea value={message} maxLength={1000} onChange={e => { setMessage(e.target.value); problems.touch('message') }} />
        </Field>
        <Field label="staff notes (optional)" hint="only staff see these. they are kept with the request." error={problems.of('staff_notes')}>
          <TextArea value={notes} maxLength={1000} style={{ minHeight: 80 }} onChange={e => { setNotes(e.target.value); problems.touch('staff_notes') }} />
        </Field>
        {mail ? null : <Kept what="tell them the price yourself." />}
        {says ? <Note tone="bad">{says}</Note> : null}
        <div className="admin-ops-foot">
          <span className="says">{mail ? <>emails <span className="keep">{g.contact_email}</span> the price, the total and how to go ahead. </> : null}nothing is booked yet.</span>
          <LinkButton to={home} variant="ghost">cancel</LinkButton>
          <Button type="submit" variant="primary" icon="mail" busy={send.busy}>send the quote</Button>
        </div>
      </form>
    </OpsPage>
  )
}

// ---- confirm ----

function Confirm({ g, home, mail, done }: { g: OpsGroup; home: string; mail: boolean; done: (g: OpsGroup) => void }) {
  const toast = useToast()
  const access = g.booking?.access
  const first = g.today > g.starts_on ? g.today : g.starts_on
  const [date, setDate] = useState(g.preferred_date && g.preferred_date >= first && g.preferred_date <= g.ends_on ? g.preferred_date : '')
  const [at, setAt] = useState(g.preferred_time ?? '')
  const [size, setSize] = useState(String(g.size))
  const [pay, setPay] = useState<GroupTender>('invoice')
  const [reference, setReference] = useState('')
  const dated = !!access && access !== 'open'
  const places = useLoad<DayView | null>(() => (dated && date ? api.get<DayView>(`/api/admin/ops/groups/${g.id}/day${qs({ date })}`) : Promise.resolve(null)), [date, dated])
  const send = useAction(async (input: GroupConfirmInput) => {
    const next = await api.post<OpsGroup>(`/api/admin/ops/groups/${g.id}/confirm`, input)
    done(next)
    toast(mail ? `confirmed: the order is made · ${await mailed(g.contact_email)}` : 'confirmed: the order is made. its email is kept, not sent')
    return true
  })
  const problems = useProblems(send.error, ['size', 'date', 'time'])
  if (!open(g)) return <Settled g={g} home={home} />
  const crumb = { to: home, label: 'back to the request' }
  if (!g.booking) return <OpsPage title="confirm the booking" crumb={crumb}><Empty>this exhibition has no ticket for one person on sale, so a group cannot be booked on it yet. add one in the exhibition’s tickets first.</Empty></OpsPage>
  if (g.price_per_head == null) return <OpsPage title="confirm the booking" crumb={crumb}><Empty>there is no price yet. <Link className="link" to={`${home}/quote`}>send a quote</Link> to set the price for each person first.</Empty></OpsPage>

  const n = /^\d+$/.test(size.trim()) ? Number(size) : NaN
  const free = places.error || places.loading ? null : places.data
  const slots = free?.slots ?? []
  const fits = (left: number) => !(n > 0) || left >= n
  const takes = (s: { state: string; left: number }) => s.state !== 'past' && s.state !== 'closed' && fits(s.left)
  const picked = slots.find(s => s.time === at)   // the entry time chosen, or asked for: it only counts while it can take the group
  const changed = (...names: string[]) => { problems.touch(...names); send.clear() }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const found: Record<string, string> = {}
    if (!(n >= 1 && n <= 600)) found.size = 'from 1 to 600 people'
    if (dated && !date) found.date = 'choose the date'
    if (access === 'timed' && date && !(picked && takes(picked))) found.time = 'choose the entry time'
    if (!problems.check(found)) return
    const made = await send.run({ date: dated ? date : undefined, time: access === 'timed' ? at : undefined, size: n, pay, reference: reference.trim() || undefined })
    if (!made) places.reload()   // refused: show what is free now
  }
  const says = problems.says
  return (
    <OpsPage title="confirm the booking" sub={<><span className="keep">{g.group_name}</span> · asked for {people(g.size)} · {wanted(g)}</>} crumb={crumb}>
      <form className="admin-ops-card admin-ops-form" onSubmit={e => void submit(e)} noValidate>
        <div className="admin-form">
          <Field label="how many people" hint={g.programme && n > 0 && n < g.programme.min_size ? `the programme “${g.programme.name.en}” is meant for ${g.programme.min_size} or more` : 'one ticket is made for each person'} error={problems.of('size')}>
            <TextInput inputMode="numeric" value={size} bad={!!problems.of('size')} onChange={e => { setSize(e.target.value); changed('size') }} />
          </Field>
          {dated ? (
            <Field label="date of the visit" hint={`${g.city}’s own date. they would like ${wanted(g)}.`} error={problems.of('date')}>
              <TextInput type="date" value={date} min={first} max={g.ends_on} bad={!!problems.of('date')} onChange={e => { setDate(e.target.value); changed('date', 'time') }} />
            </Field>
          ) : <Field label="date of the visit"><TextInput value="open tickets: any open day" disabled readOnly /></Field>}
        </div>

        {access === 'timed' ? (
          <div className="stack" style={{ gap: 8 }}>
            <span className="small muted" style={{ fontWeight: 500 }}>entry time{date ? ` on ${dayLong(date)}` : ''}</span>
            {!date ? <p className="admin-ops-help">choose the date to see what is free.</p>
              : places.loading ? <Loading />
              : places.error ? <Note tone="bad">{places.error.message}</Note>
              : !slots.length ? <Note tone="warn">the exhibition is closed that day: choose another date.</Note>
              : (
                <div className="admin-ops-times" role="group" aria-label="entry time">
                  {slots.map(s => (
                    <button key={s.time} type="button" className="admin-ops-time" aria-pressed={at === s.time && takes(s)} disabled={!takes(s)} onClick={() => { setAt(s.time); changed('time') }}>
                      {time(s.time)}<small>{s.state === 'past' ? 'gone' : s.state === 'closed' ? 'closed' : `${s.left} left`}</small>
                    </button>
                  ))}
                </div>
              )}
            {problems.of('time') ? <span className="small" style={{ color: 'var(--im-bad)' }} role="alert">{problems.of('time')}</span> : null}
            {date && slots.length && n > 0 && !slots.some(takes) ? <Note tone="warn">no entry time that day has room for {people(n)}. choose another date or a smaller number.</Note>
              : at && slots.length && !picked ? <Note tone="warn">there is no entry at {time(at)} that day: choose one of these.</Note>
              : picked && !takes(picked) ? <Note tone="warn">{time(at)} {picked.state === 'past' ? 'has already gone' : picked.state === 'closed' ? 'is closed' : `has ${picked.left === 0 ? 'no places' : plural(picked.left, 'place')} left, not enough for ${people(n)}`}: choose another entry time.</Note>
              : null}
          </div>
        ) : null}
        {access === 'day' && date ? (
          places.loading ? <Loading /> : places.error ? <Note tone="bad">{places.error.message}</Note>
            : free?.day ? <Note tone={fits(free.day.left) ? undefined : 'warn'}>{free.day.left} day tickets are left on {dayLong(date)}{fits(free.day.left) ? '.' : `: not enough for ${people(n)}.`}</Note>
            : <Note tone="warn">the exhibition is closed that day: choose another date.</Note>
        ) : null}

        <div className="stack" style={{ gap: 8 }}>
          <span className="small muted" style={{ fontWeight: 500 }}>how they pay</span>
          <Chips label="how they pay" value={pay} onChange={v => { setPay(v); send.clear() }} options={GROUP_TENDERS.map(t => ({ value: t, label: PROVIDER_LABELS[t] }))} />
          <p className="admin-ops-help">
            {pay === 'invoice' ? 'the order is recorded as paid by invoice: send the invoice yourself and chase it outside this system.'
              : pay === 'cash' ? 'the order is recorded as paid in cash, in full.'
              : pay === 'card_terminal' ? 'take the payment on the card machine first: the order is recorded as paid there, in full.'
              : 'nothing is charged: the order is recorded as free of charge.'}
          </p>
        </div>
        <Field label="reference (optional)" hint="an invoice or purchase order number, kept with the payment"><TextInput value={reference} maxLength={80} onChange={e => setReference(e.target.value)} /></Field>
        <Sum g={g} size={n} each={g.price_per_head} />
        {mail ? null : <Kept what="open the order as the guest sees it to print the tickets, or to send them its link." />}
        {says ? <Note tone="bad">{says}</Note> : null}
        <div className="admin-ops-foot">
          <span className="says">makes a paid order with {n > 0 ? plural(n, 'ticket') : 'a ticket for each person'} on the “{g.booking.ticket.en}” ticket{mail ? <> and emails them to <span className="keep">{g.contact_email}</span></> : null}.</span>
          <LinkButton to={home} variant="ghost">not yet</LinkButton>
          <Button type="submit" variant="primary" icon="check" busy={send.busy}>confirm and make the order</Button>
        </div>
      </form>
    </OpsPage>
  )
}

// ---- decline, cancel ----

function Close({ g, home, to, done }: { g: OpsGroup; home: string; to: 'declined' | 'cancelled'; done: (g: OpsGroup) => void }) {
  const toast = useToast()
  const [note, setNote] = useState('')
  const send = useAction(async () => { const next = await api.post<OpsGroup>(`/api/admin/ops/groups/${g.id}/${to === 'declined' ? 'decline' : 'cancel'}`, { note: note.trim() }); toast(to === 'declined' ? 'request declined' : 'booking cancelled'); done(next) })
  const problems = useProblems(send.error, ['note'], true)
  const can = to === 'declined' ? open(g) : open(g) || g.status === 'confirmed'
  if (!can) return <Settled g={g} home={home} />
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (problems.check(note.trim().length < 3 ? { note: 'say why, in a few words' } : {})) void send.run()
  }
  const says = problems.says
  const confirmed = g.status === 'confirmed'
  return (
    <OpsPage title={to === 'declined' ? 'decline the request' : confirmed ? 'cancel the booking' : 'cancel the request'} sub={<><span className="keep">{g.group_name}</span> · {people(g.size)} · {wanted(g)}</>} crumb={{ to: home, label: 'back to the request' }}>
      <form className="admin-ops-card admin-ops-form" onSubmit={submit} noValidate>
        {open(g) ? (
          <Chips label="what happened" value={to} onChange={v => navigate(`${home}/${v === 'declined' ? 'decline' : 'cancel'}`, { replace: true, keepScroll: true })}
            options={[{ value: 'declined', label: 'we cannot take them' }, { value: 'cancelled', label: 'they changed their mind' }]} />
        ) : null}
        {confirmed && g.order ? (
          <Note tone="warn">
            cancelling the booking does not refund the order. order <Link className="link mono" to={orderHref(g.order)}>{g.order.number}</Link> stays paid (<span className="num">{money(g.order.total, g.currency, g.country)}</span>) and its {g.order.tickets} tickets still work.
            to give the money back and free the places, refund the order on its own page.
          </Note>
        ) : null}
        <Field label="why" hint="kept with the request and in the activity log. the contact is not emailed: tell them yourself." error={problems.of('note')}>
          <TextArea value={note} maxLength={300} style={{ minHeight: 90 }} onChange={e => { setNote(e.target.value); problems.touch('note') }} autoFocus />
        </Field>
        {says ? <Note tone="bad">{says}</Note> : null}
        <div className="admin-ops-foot">
          <LinkButton to={home} variant="ghost">keep it</LinkButton>
          <Button type="submit" variant="primary" busy={send.busy}>{to === 'declined' ? 'decline the request' : confirmed ? 'cancel the booking' : 'cancel the request'}</Button>
        </div>
      </form>
    </OpsPage>
  )
}
