import type { AdminPageProps } from '../types'
import OrderDetail from './detail'
import OrderList from './list'

/** /admin/orders is the list; /admin/orders/<id> is one order */
export default function Orders({ me, rest }: AdminPageProps) {
  const id = rest.split('/').filter(Boolean)[0]
  return id ? <OrderDetail key={id} id={decodeURIComponent(id)} me={me} /> : <OrderList />
}
