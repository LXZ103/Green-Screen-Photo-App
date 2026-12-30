import type { StaffRun } from '../../shared/api-staff'
import { allRuns, isComing, runState } from '../domain/catalog'
import { todayIn } from '../lib/tz'
import { route, type Route } from '../lib/http'

/** what every staff screen needs first: which exhibitions there are to work on */
export const staffCoreRoutes: Route[] = [
  route('GET', '/api/staff/runs', 'door', async (c): Promise<StaffRun[]> => {
    const runs = await allRuns(c.db, c.orgId)
    return runs.filter(r => r.status !== 'ended').map(r => ({
      id: r.id, slug: r.slug, name: r.name, short: r.short, tint: r.tint, venue: r.venue_name, city: r.city, country: r.country, currency: r.currency, timezone: r.timezone,
      today: todayIn(r.timezone, c.now), state: runState(r, c.now), status: r.status, coming: isComing(r, c.now), starts_on: r.starts_on, ends_on: r.ends_on, is_example: r.is_example,
    })).filter(r => r.state !== 'ended')
  }),
]
