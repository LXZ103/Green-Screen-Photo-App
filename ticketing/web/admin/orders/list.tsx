import type { AdminOrderList, AdminRunRow } from '../../../shared/api-admin'
import { ORDER_CHANNELS, ORDER_STATUSES } from '../../../shared/api-admin'
import { api, qs } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Link, navigate, useQuery } from '../../lib/router'
import { Button, Failed, Field, Loading, Select, TextInput } from '../../ui/kit'
import { Empty, findIn, Page, Pager, SearchBox, useSearch } from '../parts/parts'
import { ACCESS, at, CHANNEL, cityOf, day, money, ONLY_PRACTICE, ORDER_STATUS, people, Status, time } from '../parts/words'

const FILTERS = ['run', 'status', 'channel', 'visit_from', 'visit_to', 'bought_from', 'bought_to'] as const
type Filter = typeof FILTERS[number]

/** every order, newest first. The filters live in the address, so coming back from an order finds the list as it was; the search word does it another way (useSearch) */
export default function OrderList() {
  const query = useQuery(), [q, show] = useSearch('q')
  const now = Object.fromEntries(FILTERS.map(name => [name, query.get(name) ?? ''])) as Record<Filter, string>
  const page = Math.max(0, Number(query.get('page')) || 0)
  const asked = qs({ ...now, page: page || undefined })
  const list = useLoad(() => findIn<AdminOrderList>('/api/admin/orders', asked, { q }), [asked, q])
  const runs = useLoad(() => api.get<AdminRunRow[]>('/api/admin/runs'), [])
  const go = (change: Partial<Record<Filter, string>> & { page?: number }, word = q) => show(`/admin/orders${qs({ ...now, ...change, page: change.page || undefined })}`, word)
  const filtered = !!q || FILTERS.some(name => now[name])
  const data = list.data

  return (
    <Page title="orders" sub="every order from the store, the box office, kiosks and groups">
      <div className="stack" style={{ gap: 14 }}>
        <SearchBox value={q} onChange={word => go({}, word)} label="search orders" placeholder="order number, email, name or ticket code" />
        <div className="bo-filters">
          <Field label="exhibition">
            <Select className="small" value={now.run} onChange={e => go({ run: e.target.value })}>
              <option value="">every run</option>
              {(runs.data ?? []).map(r => <option key={r.id} value={r.id}>{r.exhibition} · {r.city}{r.is_example ? ' · example' : ''}</option>)}
            </Select>
          </Field>
          <Field label="status">
            <Select className="small" value={now.status} onChange={e => go({ status: e.target.value })}>
              <option value="">any</option>
              {ORDER_STATUSES.map(s => <option key={s} value={s}>{ORDER_STATUS[s].label}</option>)}
            </Select>
          </Field>
          <Field label="sold through">
            <Select className="small" value={now.channel} onChange={e => go({ channel: e.target.value })}>
              <option value="">anywhere</option>
              {ORDER_CHANNELS.map(c => <option key={c} value={c}>{CHANNEL[c]}</option>)}
            </Select>
          </Field>
          <Field label="visiting from"><TextInput className="small" type="date" value={now.visit_from} max={now.visit_to || undefined} onChange={e => go({ visit_from: e.target.value })} /></Field>
          <Field label="visiting until"><TextInput className="small" type="date" value={now.visit_to} min={now.visit_from || undefined} onChange={e => go({ visit_to: e.target.value })} /></Field>
          <Field label="bought from"><TextInput className="small" type="date" value={now.bought_from} max={now.bought_to || undefined} onChange={e => go({ bought_from: e.target.value })} /></Field>
          <Field label="bought until"><TextInput className="small" type="date" value={now.bought_to} min={now.bought_from || undefined} onChange={e => go({ bought_to: e.target.value })} /></Field>
          {filtered ? <Button size="small" variant="ghost" icon="x" onClick={() => show('/admin/orders', '')}>clear</Button> : null}
        </div>
      </div>

      {!data ? (list.error ? <Failed error={list.error} retry={list.reload} /> : <Loading />) : !data.rows.length ? (
        <Empty>{filtered || page ? 'no orders match that.' : 'no orders yet. they appear here the moment someone starts to buy.'}</Empty>
      ) : (
        <>
          <div className="bo-table-card scroll-x bo-orders" style={{ opacity: list.loading ? .6 : 1 }}>
            <table className="table">
              <thead><tr><th>order</th><th>guest</th><th>for</th><th>visit</th><th className="right">total</th><th>status</th><th className="bo-wide-only">bought</th></tr></thead>
              <tbody>
                {data.rows.map(o => (
                  <tr key={o.id} className="click" onClick={() => navigate(`/admin/orders/${o.id}`)}>
                    <td><div className="bo-two-line"><Link to={`/admin/orders/${o.id}`} className="mono strong bo-nowrap" onClick={e => e.stopPropagation()}>{o.number}</Link><small>{CHANNEL[o.channel]}</small></div></td>
                    <td><div className="bo-two-line"><span className="keep">{o.buyer_name || <span className="faint">no name</span>}</span><small className="keep">{o.buyer_email}</small></div></td>
                    <td><div className="bo-two-line"><span>{o.run_short}</span><small>{o.city}</small></div></td>
                    <td className="bo-nowrap">
                      <div className="bo-two-line">
                        <span>{o.kind === 'voucher' ? 'gift voucher' : o.kind === 'photos' ? 'photos only' : o.visit_date ? `${day(o.visit_date)}${o.visit_time ? ` · ${time(o.visit_time)}` : ''}` : o.access ? ACCESS[o.access] : '—'}</span>
                        {o.places ? <small>{people(o.places)}</small> : null}
                      </div>
                    </td>
                    <td className="right num"><div className="bo-two-line"><span className="strong bo-nowrap">{money(o.total, o.currency, o.country)}</span>{o.free ? <small>free of charge</small> : o.refunded ? <small>{money(o.refunded, o.currency, o.country)} given back</small> : null}</div></td>
                    <td><Status of={o.practice_over ? ONLY_PRACTICE : ORDER_STATUS[o.status]} /></td>
                    <td className="bo-wide-only bo-nowrap"><div className="bo-two-line"><span>{at(o.created_at, o.timezone)}</span><small>{cityOf(o.timezone)} time</small></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager list={data} what="orders" onPage={p => { go({ page: p }); window.scrollTo(0, 0) }} />
        </>
      )}
    </Page>
  )
}
