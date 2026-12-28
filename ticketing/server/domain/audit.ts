import { sql, type Db } from '../db/index'
import { newId } from '../lib/ids'
import type { Ctx } from '../lib/http'

/**
 * Who did what: written for everything staff change and for money moving.
 * Each entry's time is later than the one before it, even for two things done in the same instant or in one go,
 * so the log always reads in the order things happened.
 */
export async function audit(db: Db, who: { orgId: string; staffId?: string | null; actor: string }, action: string, entity?: string, entityId?: string, detail?: unknown): Promise<void> {
  await db.run(sql`insert into audit_log (id, org_id, actor, staff_id, action, entity, entity_id, detail, at)
    values (${newId('aud')}, ${who.orgId}, ${who.actor}, ${who.staffId ?? null}, ${action}, ${entity ?? null}, ${entityId ?? null}, ${sql.json(detail ?? null)},
      greatest(clock_timestamp(), (select max(at) + interval '1 microsecond' from audit_log where org_id = ${who.orgId})))`)
}

export const actorOf = (c: Ctx): { orgId: string; staffId: string | null; actor: string } =>
  ({ orgId: c.orgId, staffId: c.staff?.id ?? null, actor: c.staff ? c.staff.name : c.device ? `${c.device.kind}: ${c.device.name}` : 'guest' })
