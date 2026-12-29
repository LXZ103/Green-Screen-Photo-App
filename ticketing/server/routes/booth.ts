import { actorOf } from '../domain/audit'
import { boothLookup, boothRedeem, boothUnredeem, type Booth } from '../domain/booth'
import { sql } from '../db/index'
import { route, z, zId, type Ctx, type Route } from '../lib/http'

const boothOf = (c: Ctx): Booth => ({ orgId: c.orgId, deviceId: c.device?.id ?? null, actor: actorOf(c).actor, practice: c.config.practice })

/** the photo booth's side door: a booth computer signs in with its own key */
export const boothRoutes: Route[] = [
  route('GET', '/api/booth/ping', 'booth', async c => {
    const org = await c.db.one<{ name: string }>(sql`select name from orgs where id = ${c.orgId}`)
    return { ok: true, org: org?.name ?? '', device: { id: c.device!.id, name: c.device!.name }, time: c.now.toISOString() }
  }),
  route('POST', '/api/booth/lookup', 'booth', async c => {
    const { code } = await c.body(z.object({ code: z.string().min(1).max(300) }))
    return boothLookup(c.db, c.orgId, code, c.config.practice)
  }, { name: 'booth-lookup', max: 120, windowSec: 60 }),
  route('POST', '/api/booth/redeem', 'booth', async c => {
    const b = await c.body(z.object({ entitlementId: zId, reference: z.string().max(120).optional(), requestId: zId.optional() }))
    return boothRedeem(c.db, boothOf(c), b.entitlementId, b.reference, b.requestId)
  }),
  route('POST', '/api/booth/unredeem', 'booth', async c => {
    const b = await c.body(z.object({ redemptionId: zId, requestId: zId.optional() }))
    return boothUnredeem(c.db, boothOf(c), b.redemptionId, b.requestId)
  }),
]
