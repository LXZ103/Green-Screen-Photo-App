import { matchPath, navigate } from '../../lib/router'
import type { StaffAreaProps } from '../types'
import { Detail } from './Detail'
import { Search } from './Search'
import './orders.css'

// Finding an order: one search box, then everything about the order and what can be done with it.
// The order being looked at is in the address (/staff/orders/<id>) so the page can be reloaded. What was searched for never is.
export default function Orders({ me, run, onExit, rest }: StaffAreaProps) {
  const id = matchPath('/:id/*', rest)?.id
  return id
    ? <Detail key={id} me={me} run={run} id={id} onBack={() => navigate('/staff/orders')} />
    : <Search me={me} run={run} onExit={onExit} />
}
