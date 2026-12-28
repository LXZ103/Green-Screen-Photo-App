import { useState } from 'react'
import type { AdminEmail, AdminEmailList, AdminEmailRow } from '../../../shared/api-admin'
import type { Me } from '../../../shared/api-staff'
import { api, ApiFailure, qs } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Link, navigate, useQuery } from '../../lib/router'
import { Button, Failed, Field, Loading, Note, Segmented, Select, useToast } from '../../ui/kit'
import { Confirm, Empty, Page, Pager, SearchBox, Waiting } from '../parts/parts'
import { atHere, EMAIL_STATUS, emailKind, hereZone, Status } from '../parts/words'
import type { AdminPageProps } from '../types'

/** /admin/emails is every email this system has written · /admin/emails/<id> is one of them */
export default function Emails({ me, rest }: AdminPageProps) {
  const [id] = rest.split('/').filter(Boolean)
  return id ? <OneEmail key={id} id={decodeURIComponent(id)} me={me} /> : <EmailList me={me} />
}

/** in practice mode nothing is sent, so an email that is "waiting" is simply kept */
const statusOf = (m: Pick<AdminEmailRow, 'status'>, me: Me) => (me.practice && m.status === 'outbox' ? { label: 'kept, not sent', tone: 'off' as const } : EMAIL_STATUS[m.status])
const PracticeNote = () => <Note>practice mode: emails are kept here instead of being sent. nobody receives anything.</Note>

function EmailList({ me }: { me: Me }) {
  const query = useQuery()
  const now = { kind: query.get('kind') ?? '', status: query.get('status') ?? '', to: query.get('to') ?? '' }
  const page = Math.max(0, Number(query.get('page')) || 0)
  const asked = qs({ ...now, page: page || undefined })
  const list = useLoad(() => api.get<AdminEmailList>(`/api/admin/emails${asked}`), [asked])
  const go = (change: Partial<typeof now> & { page?: number }) => navigate(`/admin/emails${qs({ ...now, ...change, page: change.page || undefined })}`, { replace: true, keepScroll: true })
  const filtered = !!(now.kind || now.status || now.to)
  const data = list.data
  return (
    <Page title="emails" sub="every email written to guests, newest first">
      {me.practice ? <PracticeNote /> : null}
      <div className="stack" style={{ gap: 14 }}>
        <SearchBox value={now.to} onChange={to => go({ to })} label="find by address" placeholder="find by email address" />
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
              <option value="outbox">{me.practice ? 'kept, not sent' : 'waiting'}</option>
              <option value="failed">failed</option>
            </Select>
          </Field>
          {filtered ? <Button size="small" variant="ghost" icon="x" onClick={() => navigate('/admin/emails', { replace: true, keepScroll: true })}>clear</Button> : null}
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
                {data.rows.map(m => (
                  <tr key={m.id} className="click" onClick={() => navigate(`/admin/emails/${m.id}`)}>
                    <td className="keep" style={{ overflowWrap: 'anywhere' }}>{m.to_email}</td>
                    <td><div className="bo-two-line"><Link to={`/admin/emails/${m.id}`} className="strong keep" onClick={e => e.stopPropagation()}>{m.subject}</Link><small>{emailKind(m.kind)}{m.error ? <> · <span className="keep">{m.error}</span></> : null}</small></div></td>
                    <td><Status of={statusOf(m, me)} /></td>
                    <td className="bo-wide-only">{m.order_id && m.order_number ? <Link to={`/admin/orders/${m.order_id}`} className="mono" onClick={e => e.stopPropagation()}>{m.order_number}</Link> : <span className="faint">—</span>}</td>
                    <td className="bo-nowrap">{atHere(m.created_at)}</td>
                  </tr>
                ))}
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
      const copy = await api.post<AdminEmailRow>(`/api/admin/emails/${encodeURIComponent(id)}/requeue`)
      setAsking(false)
      toast(me.practice ? 'a fresh copy is kept under emails' : copy.status === 'sent' ? `sent again to ${copy.to_email}` : copy.status === 'failed' ? 'queued, but sending failed: open the new copy to see why' : 'queued: it goes out with the next batch', copy.status === 'failed')
      navigate(`/admin/emails/${copy.id}`)
    } catch (e) { setFailed(e instanceof ApiFailure ? e.message : 'that could not be queued') }
    finally { setBusy(false) }
  }
  return (
    <Waiting of={email}>{m => (
      <Page crumb={{ to: '/admin/emails', label: 'emails' }} title={<span className="keep">{m.subject}</span>}
        sub={<span className="row wrapping" style={{ gap: 10 }}><Status of={statusOf(m, me)} /><span>{emailKind(m.kind)} · to <span className="keep">{m.to_email}</span></span></span>}
        actions={<>
          <Segmented label="how to show the email" value={view} onChange={setView} options={[{ value: 'page', label: 'as the guest sees it' }, { value: 'text', label: 'plain text' }]} />
          <Button size="small" icon="refresh" onClick={() => { setFailed(null); setAsking(true) }}>queue it again</Button>
        </>}>
        {me.practice ? <PracticeNote /> : null}
        {m.status === 'failed' ? <Note tone="bad">this email could not be sent{m.error ? <>: <span className="keep">{m.error}</span></> : ''}. check the address, then queue it again.</Note> : null}
        <dl className="bo-facts">
          <dt>written</dt><dd>{atHere(m.created_at)} <span className="faint">(your clock)</span></dd>
          {m.sent_at ? <><dt>sent</dt><dd>{atHere(m.sent_at)}</dd></> : null}
          {m.order_id && m.order_number ? <><dt>order</dt><dd><Link to={`/admin/orders/${m.order_id}`} className="mono">{m.order_number}</Link></dd></> : null}
        </dl>
        {view === 'page'
          // the email is shown in a frame that may run no script, send no form and reach nothing outside itself
          ? <iframe className="bo-mail" title={`the email: ${m.subject}`} sandbox="" srcDoc={m.html} referrerPolicy="no-referrer" />
          : <pre className="bo-mail-text">{m.body_text || 'this email has no plain-text version.'}</pre>}

        <Confirm open={asking} onClose={() => setAsking(false)} busy={busy} error={failed} title="queue this email again?" label={me.practice ? 'queue a copy' : 'send it again'} onYes={again}>
          <p>a fresh copy goes to <span className="keep strong">{m.to_email}</span>, exactly as it was written the first time. this one stays here as a record.</p>
          <p>{me.practice ? 'in practice mode the copy is kept here and nobody receives it.' : 'if the address was wrong, correct it on the order first and send the tickets again from there.'}</p>
        </Confirm>
      </Page>
    )}</Waiting>
  )
}
