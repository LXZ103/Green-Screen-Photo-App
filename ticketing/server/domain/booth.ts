import { codeFromScan, orderNumberFrom } from '../../shared/codes'
import type { L } from '../../shared/api'
import { sql, type Db } from '../db/index'
import { conflict, notFound } from '../lib/http'
import { audit } from './audit'
import { newId } from '../lib/ids'
import { runById } from './catalog'
import type { OrderRow } from './orders'

// What the photo booth asks: whose ticket is this, what have they already paid for, and "I have just used one".
// Using a package and giving it back are both written to the activity log, with the booth that did it.

/** which booth is asking: its row and its name as the activity log shows it ("booth: by the exit") */
export interface Booth { orgId: string; deviceId: string | null; actor: string }

interface Ent { id: string; label: L; prints: number; digital: boolean; qty: number; used: number }
const pack = (e: Ent, locale: 'en' | 'es') => ({ id: e.id, label: e.label[locale] || e.label.en, prints: e.prints, digital: e.digital, qty: e.qty, used: e.used, remaining: Math.max(0, e.qty - e.used) })

export async function boothLookup(db: Db, orgId: string, raw: string) {
  const code = codeFromScan(raw)
  if (!code) throw notFound('nothing was scanned')
  const number = orderNumberFrom(code)
  const order = await db.one<OrderRow>(sql`
    select o.* from orders o where o.org_id = ${orgId} and o.status in ('paid','refunded') and (
      o.id = (select order_id from tickets where org_id = ${orgId} and code = ${code})
      or o.number = ${number ?? ''} or o.token = ${code.toLowerCase()})
    limit 1`)
  if (!order) throw notFound('no paid order matches that code')
  const run = await runById(db, orgId, order.run_id)
  const tickets = await db.one<{ total: number; used: number }>(sql`select count(*)::int as total, (count(*) filter (where status = 'used'))::int as used from tickets where order_id = ${order.id} and status <> 'void'`)
  const ents = order.status === 'paid' ? await db.query<Ent>(sql`select id, label, prints, digital, qty, used from entitlements where order_id = ${order.id} and status = 'active' order by created_at`) : []
  return {
    order: {
      number: order.number, buyerName: order.buyer_name, buyerEmail: order.buyer_email, locale: order.locale,
      exhibition: run.name, venue: `${run.venue_name}, ${run.city}`, visit: { date: order.visit_date, time: order.visit_time },
      tickets: { total: tickets?.total ?? 0, used: tickets?.used ?? 0 }, status: order.status === 'paid' ? 'paid' as const : 'refunded' as const,
    },
    packages: ents.map(e => pack(e, order.locale)),
  }
}

export async function boothRedeem(db: Db, booth: Booth, entitlementId: string, reference?: string) {
  const orgId = booth.orgId
  return db.tx(async tx => {
    const e = await tx.one<Ent & { locale: 'en' | 'es'; order_id: string; number: string }>(sql`
      update entitlements e set used = e.used + 1 from orders o
      where e.id = ${entitlementId} and e.org_id = ${orgId} and o.id = e.order_id and o.status = 'paid' and e.status = 'active' and e.used < e.qty
      returning e.id, e.label, e.prints, e.digital, e.qty, e.used, o.locale, o.id as order_id, o.number`)
    if (!e) {
      // say why in words the booth can show to staff as they are
      const why = await tx.one<{ order_status: string; ent_status: string }>(sql`
        select o.status as order_status, e.status as ent_status from entitlements e join orders o on o.id = e.order_id where e.id = ${entitlementId} and e.org_id = ${orgId}`)
      if (!why) throw notFound('that photo package does not exist')
      if (why.order_status === 'refunded') throw conflict('order_refunded', 'that order was refunded, so its photo package can no longer be used')
      if (why.order_status !== 'paid') throw conflict('order_not_paid', 'that order is not paid, so its photo package cannot be used')
      if (why.ent_status !== 'active') throw conflict('package_removed', 'that photo package was taken off the order')
      throw conflict('none_left', 'every photo in that package has been used')
    }
    const id = newId('rdm')
    const photo = reference?.trim().slice(0, 120) || null
    await tx.run(sql`insert into redemptions (id, entitlement_id, device_id, reference) values (${id}, ${e.id}, ${booth.deviceId}, ${photo})`)
    await audit(tx, { orgId, actor: booth.actor }, 'photos.used', 'order', e.order_id, { number: e.number, package: e.label.en, ...(photo ? { photo } : {}), left: Math.max(0, e.qty - e.used) })
    return { redemptionId: id, package: pack(e, e.locale) }
  })
}

export async function boothUnredeem(db: Db, booth: Booth, redemptionId: string) {
  const orgId = booth.orgId
  return db.tx(async tx => {
    const r = await tx.one<{ entitlement_id: string; reference: string | null }>(sql`
      update redemptions r set undone_at = now() from entitlements e
      where r.id = ${redemptionId} and r.undone_at is null and e.id = r.entitlement_id and e.org_id = ${orgId} returning r.entitlement_id, r.reference`)
    if (!r) throw notFound('there is nothing to undo')
    const e = await tx.one<Ent & { locale: 'en' | 'es'; order_id: string; number: string }>(sql`
      update entitlements e set used = greatest(0, e.used - 1) from orders o where e.id = ${r.entitlement_id} and o.id = e.order_id
      returning e.id, e.label, e.prints, e.digital, e.qty, e.used, o.locale, o.id as order_id, o.number`)
    await audit(tx, { orgId, actor: booth.actor }, 'photos.given_back', 'order', e!.order_id, { number: e!.number, package: e!.label.en, ...(r.reference ? { photo: r.reference } : {}), left: Math.max(0, e!.qty - e!.used) })
    return { package: pack(e!, e!.locale) }
  })
}
