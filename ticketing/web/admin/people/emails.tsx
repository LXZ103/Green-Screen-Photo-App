import { useState } from 'react'
import type { AdminEmail, AdminEmailList, AdminEmailRow } from '../../../shared/api-admin'
import type { Me } from '../../../shared/api-staff'
import { api, ApiFailure, qs } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { mailState, mailWords, type MailState } from '../../lib/mail'
import { Link, matchPath, navigate, useQuery } from '../../lib/router'
import { Button, Failed, Field, Loading, Note, Segmented, Select, useToast } from '../../ui/kit'
import { Confirm, Empty, findIn, Page, Pager, SearchBox, useSearch, Waiting } from '../parts/parts'
import { atHere, emailKind, hereZone, Status } from '../parts/words'
import type { AdminPageProps } from '../types'

/** /admin/emails is every email this system has written · /admin/emails/<id> is one of them */
export default function Emails({ me, rest }: AdminPageProps) {
  const id = matchPath('/:id/*', rest)?.id
  return id ? <OneEmail key={id} id={id} me={me} /> : <EmailList me={me} />
}

/** who really gets emails here. With a sending service they leave in practice mode too. */
const WhoGetsThem = ({ me }: { me: Me }) => !me.mail ? <Note>no sending service is set up, so emails are kept here instead of being sent. nobody receives anything.</Note>
  : me.practice ? <Note>practice mode: emails really are sent. a gift voucher for somebody other than its buyer is kept here instead.</Note>
  : null

/** an email to a waiting list forgets its address and its text when it has gone */
const GONE = 'deleted after sending'
/** these promise to be the only one of their kind: the same email is tried again as long as it has not gone, and there is never a copy (onlyOnce in server/domain/emails.ts) */
const goesOnce = (kind: string): boolean => kind === 'on_sale' || kind === 'news_confirm'
/** one to a waiting list that nobody has refused: only so many of them go out in a day, and after all others. Nobody can hurry it */
const itsTurn = (m: AdminEmailRow, now: MailState): boolean => m.kind === 'on_sale' && !!now.next && !m.error

function EmailList({ me }: { me: Me }) {
  const query = useQuery(), [to, show] = useSearch('to')
  const now = { kind: query.get('kind') ?? '', status: query.get('status') ?? '' }
  const page = Math.max(0, Number(query.get('page')) || 0)
  const asked = qs({ ...now, page: page || undefined })
  const list = useLoad(() => findIn<AdminEmailList>('/api/admin/emails', asked, { to }), [asked, to])
  const go = (change: Partial<typeof now> & { page?: number }, word = to) => show(`/admin/emails${qs({ ...now, ...change, page: change.page || undefined })}`, word)
  const filtered = !!(now.kind || now.status || to)
  const data = list.data
  return (
    <Page title="emails" sub="every email written to guests, newest first">
      <WhoGetsThem me={me} />
      <div className="stack" style={{ gap: 14 }}>
        <SearchBox value={to} onChange={word => go({}, word)} label="find by address" placeholder="find by email address" />
        <div className="bo-filters">
          <Field label="kind">
            <Select className="small" value={now.kind} onChange={e => go({ kind: e.target.value })}>
              <option value="">every kind</option>
              {(data?.kinds ?? (now.kind ? [now.kind] : [])).map(k => <option key={k} value={k}>{emailKind(k)}</option>)}
            </Select>
          </Field>
          <Field label="status">
            <Select className="small" value={now.status} onChange={e => go({ status: e.target.value })}>
              <option value="">any</option>
              <option value="sent">sent</option>
              <option value="outbox">{me.mail ? 'waiting or kept' : 'kept, not sent'}</option>
              <option value="failed">refused</option>
            </Select>
          </Field>
          {filtered ? <Button size="small" variant="ghost" icon="x" onClick={() => show('/admin/emails', '')}>clear</Button> : null}
        </div>
      </div>
      {!data ? (list.error ? <Failed error={list.error} retry={list.reload} /> : <Loading />) : !data.rows.length ? (
        <Empty>{filtered || page ? 'no emails match that.' : 'no emails yet. the first is written when someone buys a ticket.'}</Empty>
      ) : (
        <>
          <div className="bo-table-card scroll-x" style={{ opacity: list.loading ? .6 : 1 }}>
            <table className="table">
              <thead><tr><th>to</th><th>email</th><th>status</th><th className="bo-wide-only">order</th><th>written</th></tr></thead>
              <tbody>
                {data.rows.map(m => {
                  const now = mailState(m, me.mail, hereZone)
                  return (
                    <tr key={m.id} className="click" onClick={() => navigate(`/admin/emails/${m.id}`)}>
                      <td className="keep" style={{ overflowWrap: 'break-word', minWidth: 170 }}>{m.to_email || <span className="faint">{GONE}</span>}</td>
                      <td><div className="bo-two-line"><Link to={`/admin/emails/${m.id}`} className="strong keep" onClick={e => e.stopPropagation()}>{m.subject}</Link><small>{emailKind(m.kind)}{m.error ? <> · <span className="keep">{m.error}</span></> : null}</small></div></td>
                      <td><div className="bo-two-line"><span><Status of={now} /></span>{now.next ? <small className="bo-nowrap">{itsTurn(m, now) ? 'waits for its turn' : now.next}</small> : null}</div></td>
                      <td className="bo-wide-only">{m.order_id && m.order_number ? <Link to={`/admin/orders/${m.order_id}`} className="mono bo-nowrap" onClick={e => e.stopPropagation()}>{m.order_number}</Link> : <span className="faint">—</span>}</td>
                      <td className="bo-nowrap">{atHere(m.created_at)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <Pager list={data} what="emails" onPage={p => { go({ page: p }); window.scrollTo(0, 0) }} />
          <span className="faint small">times are on your own clock ({hereZone.replace(/_/g, ' ')}).</span>
        </>
      )}
    </Page>
  )
}

/** why a copy of an email of this kind would only be kept here, or null when it really goes out */
export const copyStays = (kind: string, me: Me): string | null =>
  !me.mail ? 'no sending service is set up: the copy is kept here and nobody receives it.'
    : me.practice && kind === 'voucher' ? 'in practice mode a gift voucher for somebody other than its buyer is kept here, and nobody receives it.' : null

function OneEmail({ id, me }: { id: string; me: Me }) {
  const email = useLoad(() => api.get<AdminEmail>(`/api/admin/emails/${encodeURIComponent(id)}`), [id])
  const [view, setView] = useState<'page' | 'text'>('page')
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const toast = useToast()
  const again = async () => {
    setBusy(true); setFailed(null)
    try {
      const goes = await api.post<AdminEmailRow>(`/api/admin/emails/${encodeURIComponent(id)}/requeue`)
      setAsking(false)
      const words = itsTurn(goes, mailState(goes, me.mail, hereZone)) ? 'waits for its turn' : mailWords(goes, me.mail, hereZone)
      toast(!goes.to_email ? 'sent' : goes.status === 'sent' ? `sent to ${goes.to_email}` : `email to ${goes.to_email}: ${words}`, goes.status === 'failed')
      if (goes.id === id) email.reload()   // it was still waiting, so it went itself and no copy was made
      else navigate(`/admin/emails/${goes.id}`)
    } catch (e) { setFailed(e instanceof ApiFailure ? e.message : 'that could not be queued') }
    finally { setBusy(false) }
  }
  return (
    <Waiting of={email}>{m => {
      const now = mailState(m, me.mail, hereZone)
      const stays = copyStays(m.kind, me)
      const gone = !m.to_email, turn = itsTurn(m, now), once = goesOnce(m.kind), itself = !!now.next || once   // itself: this very email goes, and no copy
      const goAgain = m.kind === 'on_sale' ? 'try it again' : 'try it now'
      return (
        <Page crumb={{ to: '/admin/emails', label: 'emails' }} title={<span className="keep">{m.subject}</span>}
          sub={<span className="row wrapping" style={{ gap: 10 }}><Status of={now} /><span>{emailKind(m.kind)} · {gone ? `the address was ${GONE}` : <>to <span className="keep">{m.to_email}</span></>}</span></span>}
          actions={gone ? null : <>
            <Segmented label="how to show the email" value={view} onChange={setView} options={[{ value: 'page', label: 'as the guest sees it' }, { value: 'text', label: 'plain text' }]} />
            {once && (m.status === 'sent' || !me.mail || turn) ? null : <Button size="small" icon="refresh" onClick={() => { setFailed(null); setAsking(true) }}>{itself ? goAgain : 'queue it again'}</Button>}
          </>}>
          <WhoGetsThem me={me} />
          {m.status === 'failed' ? <Note tone="bad">this email could not be sent{m.error ? <>: <span className="keep">{m.error}</span></> : ''}.{!once ? ' check the address, then queue it again.' : me.mail ? ' it can be tried once more.' : ''}</Note>
            : turn ? <Note>this email is waiting for its turn: only so many go to waiting lists in a day, and after all other emails. it goes out by itself.</Note>
            : now.next ? <Note tone="warn">{m.error ? <>this email was refused: <span className="keep">{m.error}</span>. it</> : 'this email is still waiting. it'} {now.next}, by itself.</Note> : null}
          <dl className="bo-facts">
            <dt>written</dt><dd>{atHere(m.created_at)} <span className="faint">(your clock)</span></dd>
            {m.sent_at ? <><dt>sent</dt><dd>{atHere(m.sent_at)}</dd></> : null}
            {m.order_id && m.order_number ? <><dt>order</dt><dd><Link to={`/admin/orders/${m.order_id}`} className="mono">{m.order_number}</Link></dd></> : null}
          </dl>
          {gone ? <Empty>this email promised to forget the address. its text went too: the links in it were that person's own.</Empty> : view === 'page'
            // The email is shown in a frame that may run no script, send no form and take no other page into it. In practice mode its buttons open a new tab, to be looked at.
            // Those of a real email are the guest's own: with them, staff who only want to see what happens could stop somebody's news
            ? <>
              {me.practice || !/<a\s/.test(m.html) ? null : <span className="muted small">the buttons in here do nothing: only the guest can press them.</span>}
              <iframe className="bo-mail" title={`the email: ${m.subject}`} sandbox={me.practice ? 'allow-popups allow-popups-to-escape-sandbox' : ''} srcDoc={`<base target="_blank">${m.html}`} referrerPolicy="no-referrer" />
            </>
            : <pre className="bo-mail-text">{m.body_text || 'this email has no plain-text version.'}</pre>}

          <Confirm open={asking} onClose={() => setAsking(false)} busy={busy} error={failed} title={itself ? goAgain.replace('it', 'this email') + '?' : 'queue this email again?'} label={itself ? goAgain : stays ? 'queue a copy' : 'send it again'} onYes={again}>
            {itself ? <p>it goes to <span className="keep strong">{m.to_email}</span> {m.kind === 'on_sale' ? 'when it is its turn, after all other emails' : now.next ? 'now instead of at its next try' : 'now'}.{once ? ' nobody gets it twice.' : ''}</p>
              : <p>a fresh copy goes to <span className="keep strong">{m.to_email}</span>, exactly as it was written the first time. this one stays here as a record.</p>}
            {once ? null : <p>{stays ?? 'if the address was wrong, correct it on the order first and send the tickets again from there.'}</p>}
          </Confirm>
        </Page>
      )
    }}</Waiting>
  )
}
