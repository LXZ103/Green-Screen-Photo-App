import type { ActivityList } from '../../../shared/api-admin'
import { api, qs } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Link, navigate, useQuery } from '../../lib/router'
import { Button, Failed, Field, Loading, Select, TextInput } from '../../ui/kit'
import { actionWords, Detail, linkFor } from '../parts/log'
import { Empty, Page, Pager } from '../parts/parts'
import { atHere, hereZone } from '../parts/words'

const ABOUT: Record<string, string> = {
  order: 'orders', run: 'runs', exhibition: 'exhibitions', venue: 'venues', ticket_type: 'ticket types', addon: 'add-ons', programme: 'programmes', promo: 'promo codes', capacity: 'capacity and closures',
  staff: 'staff accounts', device: 'devices', email: 'emails', settings: 'settings', voucher: 'gift vouchers', group: 'groups', ticket: 'tickets', session: 'signing in', partner: 'partner sellers', kiosk: 'kiosks',
}

/** who did what, and when: every change made here, at the box office, at the door and by guests */
export default function Activity() {
  const query = useQuery()
  const now = { who: query.get('who') ?? '', what: query.get('what') ?? '', from: query.get('from') ?? '', to: query.get('to') ?? '' }
  const page = Math.max(0, Number(query.get('page')) || 0)
  // the days asked for are days on the reader's own clock
  const asked = qs({ ...now, tz: now.from || now.to ? hereZone : undefined, page: page || undefined })
  const list = useLoad(() => api.get<ActivityList>(`/api/admin/activity${asked}`), [asked])
  const go = (change: Partial<typeof now> & { page?: number }) => navigate(`/admin/activity${qs({ ...now, ...change, page: change.page || undefined })}`, { replace: true, keepScroll: true })
  const filtered = !!(now.who || now.what || now.from || now.to)
  const data = list.data
  // "order." means everything about orders; the groups come from the actions that have actually happened
  const groups = [...new Set((data?.actions ?? []).map(a => a.split('.')[0]))].sort()

  return (
    <Page title="activity" sub="who did what, and when. nothing here can be changed or removed.">
      <div className="bo-filters">
        <Field label="who">
          <Select className="small" value={now.who} onChange={e => go({ who: e.target.value })}>
            <option value="">everyone</option>
            {(data?.actors ?? (now.who ? [now.who] : [])).map(a => <option key={a} value={a}>{a}</option>)}
          </Select>
        </Field>
        <Field label="what">
          <Select className="small" value={now.what} onChange={e => go({ what: e.target.value })}>
            <option value="">everything</option>
            {groups.length ? <optgroup label="everything about">{groups.map(g => <option key={g} value={`${g}.`}>{ABOUT[g] ?? g.replace(/_/g, ' ')}</option>)}</optgroup> : null}
            <optgroup label="exactly">{(data?.actions ?? (now.what && !now.what.endsWith('.') ? [now.what] : [])).map(a => <option key={a} value={a}>{actionWords(a)}</option>)}</optgroup>
          </Select>
        </Field>
        <Field label="from"><TextInput className="small" type="date" value={now.from} max={now.to || undefined} onChange={e => go({ from: e.target.value })} /></Field>
        <Field label="until"><TextInput className="small" type="date" value={now.to} min={now.from || undefined} onChange={e => go({ to: e.target.value })} /></Field>
        {filtered ? <Button size="small" variant="ghost" icon="x" onClick={() => navigate('/admin/activity', { replace: true, keepScroll: true })}>clear</Button> : null}
      </div>

      {!data ? (list.error ? <Failed error={list.error} retry={list.reload} /> : <Loading />) : !data.rows.length ? (
        <Empty>{filtered || page ? 'nothing matches that.' : 'nothing has happened yet.'}</Empty>
      ) : (
        <>
          <div className="bo-table-card scroll-x" style={{ opacity: list.loading ? .6 : 1 }}>
            <table className="table">
              <thead><tr><th>when</th><th>who</th><th>what</th><th>the detail</th></tr></thead>
              <tbody>
                {data.rows.map(a => {
                  const to = linkFor(a)
                  return (
                    <tr key={a.id}>
                      <td className="bo-nowrap" style={{ verticalAlign: 'top' }}>{atHere(a.at)}</td>
                      <td className="keep" style={{ verticalAlign: 'top' }}>{a.actor}</td>
                      <td style={{ verticalAlign: 'top' }}><div className="bo-two-line"><span className="strong">{actionWords(a.action, a.detail)}</span>{to ? <small><Link to={to}>open the {(a.entity ?? '').replace(/_/g, ' ')}</Link></small> : null}</div></td>
                      <td style={{ verticalAlign: 'top', minWidth: 220 }}><Detail action={a.action} detail={a.detail} currency={a.currency} run={a.run} /></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <Pager list={data} what="entries" onPage={p => { go({ page: p }); window.scrollTo(0, 0) }} />
          <span className="faint small">times are on your own clock ({hereZone.replace(/_/g, ' ')}).</span>
        </>
      )}
    </Page>
  )
}
