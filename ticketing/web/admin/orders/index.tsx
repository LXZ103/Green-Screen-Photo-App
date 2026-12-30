import { matchPath } from '../../lib/router'
import type { AdminPageProps } from '../types'
import OrderDetail from './detail'
import OrderList from './list'

/** /admin/orders is the list; /admin/orders/<id> is one order */
export default function Orders({ me, rest }: AdminPageProps) {
  const id = matchPath('/:id/*', rest)?.id
  return id ? <OrderDetail key={id} id={id} me={me} /> : <OrderList />
}
