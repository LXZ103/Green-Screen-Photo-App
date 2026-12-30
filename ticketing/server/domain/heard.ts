import type { Heard } from '../../shared/api-marketing'
import { sql, type Db } from '../db/index'
import { bad, conflict, type Ctx } from '../lib/http'
import { orderByToken } from './orders'

// "How did you hear about this exhibition?" One question for the store, the kiosk and the desk. It is asked after paying, nobody has to answer,
// and a link or an ad that we know of always counts for more than the answer.

const OPEN_HOURS = 24
/** a gift voucher is bought for somebody else's visit, and a group comes through the person who arranges it */
const isAsked = (o: { channel: string; kind: string }): boolean => o.kind !== 'voucher' && o.channel !== 'group'
const isOpen = (paidAt: Date | null, now: Date): boolean => !!paidAt && now.getTime() - paidAt.getTime() < OPEN_HOURS * 3_600_000

/** what a buyer answers; null takes the answer back. Whoever holds the order's address may answer: the guest, the kiosk that sold it, the person at the desk */
export async function saveHeard(c: Ctx, token: string, heard: Heard | null): Promise<{ heard: Heard | null }> {
  const order = await orderByToken(c.db, c.orgId, token)
  if (order.status !== 'paid' || !isAsked(order)) throw bad('not_asked', 'this order is not asked that')
  if (!isOpen(order.paid_at, c.now)) throw conflict('heard_closed', `this can be answered for ${OPEN_HOURS} hours after paying`)
  // an order from the desk or a kiosk has no line about where it came from until somebody answers. The words of a link, where there are any, stay as they are
  if (heard) {
    await c.db.run(sql`insert into order_sources (order_id, org_id, heard, heard_at) values (${order.id}, ${c.orgId}, ${heard}, ${c.now})
      on conflict (order_id) do update set heard = excluded.heard, heard_at = excluded.heard_at`)
  } else await c.db.run(sql`update order_sources set heard = null, heard_at = null where order_id = ${order.id} and org_id = ${c.orgId}`)
  return { heard }
}

/** whether to put the question to the buyer of this order: bought online, paid today, no answer yet, and neither a link nor a code that belongs to one (as in sources.ts) says what brought him or her */
export async function askHeard(db: Db, order: { id: string; org_id: string; channel: string; kind: string; paid_at: Date | null }, now: Date): Promise<boolean> {
  if (order.channel !== 'online' || !isAsked(order) || !isOpen(order.paid_at, now)) return false
  return !await db.one(sql`select 1 as ok from orders o left join order_sources s on s.order_id = o.id and s.org_id = o.org_id
    where o.id = ${order.id} and o.org_id = ${order.org_id} and (coalesce(s.heard, s.source, s.medium, s.campaign, s.ad, s.site) is not null
      or exists (select 1 from links p where p.org_id = o.org_id and p.promo = upper(o.promo_code) and (o.practice or not p.is_example)))`)
}
