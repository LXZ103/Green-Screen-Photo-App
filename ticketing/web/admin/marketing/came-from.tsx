import { HEARD_LABELS, type OrderCameFrom } from '../../../shared/api-marketing'
import { api } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Link } from '../../lib/router'

const NEWS: Record<NonNullable<OrderCameFrom['news']>, string> = {
  on: 'on the news list', waiting: 'waiting for their yes', stopped: 'stopped the news', ticked: 'said yes to news, before the words were kept',
}

/** two lines for an order's list of facts: "came from" and "news". They load by themselves, and while there is no answer the order is shown without them */
export function CameFrom({ orderId }: { orderId: string }) {
  const { data } = useLoad(() => api.get<OrderCameFrom | undefined>(`/api/admin/marketing/orders/${encodeURIComponent(orderId)}/source`), [orderId])
  const from = data?.source
  if (!from) return null
  return (
    <>
      <dt>came from</dt>
      <dd>
        {from.link_id ? <Link className="keep" to={`/admin/links/${from.link_id}`}>{from.label}</Link> : from.label}
        {from.heard && from.kind !== 'heard' ? <> · they said: {HEARD_LABELS[from.heard]}</> : null}
      </dd>
      {data.news ? <><dt>news</dt><dd>{NEWS[data.news]}</dd></> : null}
    </>
  )
}
