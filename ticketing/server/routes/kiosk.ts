import type { KioskDeviceCreated, KioskMe } from '../../shared/api-kiosk'
import { sql } from '../db/index'
import { actorOf, audit } from '../domain/audit'
import { createDevice } from '../domain/auth'
import { runById } from '../domain/catalog'
import { conflict, HttpError, notFound, route, z, zId, type Route } from '../lib/http'

// The self-serve kiosk: a touch screen in the foyer that sells tickets for today.
// A manager sets a screen up here and gets its key; the screen then buys through the same routes as guests (routes/public.ts),
// and the key on those requests is what records the order as a kiosk sale. Switching the key off stops that at once.

const zSetup = z.object({ name: z.string().trim().min(1, 'needed').max(60, 'use 60 characters or fewer'), run_id: zId })

export const kioskRoutes: Route[] = [
  // makes a kiosk. The key in the answer goes straight into the screen that asked: it is not shown, logged or kept here.
  route('POST', '/api/kiosk/devices', 'manager', async (c): Promise<KioskDeviceCreated> => {
    const input = await c.body(zSetup)
    const run = await runById(c.db, c.orgId, input.run_id)   // only this company's runs exist as far as this manager is concerned
    if (run.status === 'ended') throw conflict('ended', 'that exhibition has ended: choose another one')
    return c.db.tx(async tx => {
      const made = await createDevice(tx, c.orgId, { kind: 'kiosk', name: input.name, run_id: run.id })
      await audit(tx, actorOf(c), 'kiosk.created', 'device', made.id, { name: input.name, run_id: run.id, run: run.slug })
      return made
    })
  }, { name: 'kiosk-setup', max: 30, windowSec: 3600 }),

  // what a kiosk shows. A key that has been switched off never gets here: the answer is 401.
  route('GET', '/api/kiosk/me', 'kiosk', async (c): Promise<KioskMe> => {
    const device = c.device!
    const run = device.run_id
      ? await runById(c.db, c.orgId, device.run_id).catch(e => { if (e instanceof HttpError && e.status === 404) return null; throw e })
      : null
    return {
      id: device.id, name: device.name,
      // a draft does not exist for guests, so it does not exist for a kiosk either
      run: run && run.status !== 'draft'
        ? { slug: run.slug, name: run.name, city: run.city, early_minutes: run.early_minutes, last_entry_minutes: run.last_entry_minutes, slot_minutes: run.slot_minutes }
        : null,
      practice: c.config.practice, hold_minutes: c.config.holdMinutes, now: c.now.toISOString(),
    }
  }),

  // switches a kiosk off. Its key stops working for good; pressing it twice changes nothing more.
  route('POST', '/api/kiosk/devices/:id/revoke', 'manager', c => c.db.tx(async tx => {
    const device = await tx.one<{ id: string; name: string; active: boolean }>(sql`
      select id, name, active from devices where id = ${c.params.id} and org_id = ${c.orgId} and kind = 'kiosk' for update`)
    if (!device) throw notFound('that kiosk does not exist')
    if (device.active) {
      await tx.run(sql`update devices set active = false where id = ${device.id} and org_id = ${c.orgId}`)
      await audit(tx, actorOf(c), 'kiosk.revoked', 'device', device.id, { name: device.name })
    }
    return { ok: true, id: device.id }
  })),
]
