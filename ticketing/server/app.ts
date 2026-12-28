import type { Config } from './config'
import type { Db } from './db/index'
import { migrate } from './db/schema'
import { seedExamples } from './db/seed/index'
import { seedExampleSales } from './db/seed/sales'
import { bootstrap, deviceFromRequest, staffFromRequest } from './domain/auth'
import { checkLimit, sweepLimits } from './domain/ratelimit'
import { compileRoutes, errorResponse, forbidden, HttpError, json, readBody, ROLE_LEVEL, unauthorized, type Ctx, type Role, type Route } from './lib/http'
import { adminRoutes } from './routes/admin'
import { adminOpsRoutes } from './routes/admin-ops'
import { authRoutes } from './routes/auth'
import { boothRoutes } from './routes/booth'
import { doorRoutes } from './routes/door'
import { kioskRoutes } from './routes/kiosk'
import { publicRoutes } from './routes/public'
import { staffRoutes } from './routes/staff'
import { staffCoreRoutes } from './routes/staff-core'

export interface App {
  /** answers one request to /api/… */
  fetch(req: Request, info?: { ip?: string }): Promise<Response>
  /** makes the tables, the company and the first owner, and loads the examples into an empty database */
  ready(): Promise<string>
  db: Db
  config: Config
}

/** every address the API answers, each with who may call it */
export const ROUTES: Route[] = [...publicRoutes, ...authRoutes, ...staffCoreRoutes, ...staffRoutes, ...adminRoutes, ...adminOpsRoutes, ...doorRoutes, ...kioskRoutes, ...boothRoutes]

export function createApp(db: Db, config: Config, opts: { now?: () => Date } = {}): App {
  const routes = compileRoutes(ROUTES)
  const clock = opts.now ?? (() => new Date())
  let starting: Promise<string> | null = null
  const ready = () => (starting ??= (async () => {
    await migrate(db)
    const orgId = await bootstrap(db, config)
    if (config.seedExamples) await seedExamples(db, orgId, clock())
    if (config.seedExamples && config.seedSales) await seedExampleSales(db, orgId, clock())
    await sweepLimits(db)
    return orgId
  })().catch(e => { starting = null; throw e }))

  async function handle(req: Request, info: { ip?: string } = {}): Promise<Response> {
    const url = new URL(req.url)
    const setHeaders = new Headers()
    try {
      const method = req.method.toUpperCase()
      const found = routes.find(r => r.method === method && r.re.test(url.pathname))
      if (!found) throw new HttpError(routes.some(r => r.re.test(url.pathname)) ? 405 : 404, 'not_found', 'there is nothing at that address')
      // anything that changes data must come from this site's own pages
      const origin = req.headers.get('origin')
      if (method !== 'GET' && origin && origin !== 'null' && new URL(origin).host !== url.host) throw forbidden('that request came from another site')

      const defaultOrg = await ready()
      const ip = info.ip || 'unknown'
      let staff = null, device = null, orgId = defaultOrg
      if (found.access === 'public') {
        // a kiosk sends its key with the same requests guests make. A key of ours that no longer works is told so:
        // a kiosk that was switched off must stop, not carry on quietly as an ordinary guest.
        const shown = /^Bearer\s+isd_/i.test(req.headers.get('authorization') || '')
        device = shown ? await deviceFromRequest(db, req) : null
        if (shown && !device) throw unauthorized('this device is not set up: check its key')
        if (device && device.kind !== 'kiosk') device = null
        if (device) orgId = device.org_id
      } else if (found.access === 'booth' || found.access === 'kiosk') {
        device = await deviceFromRequest(db, req)
        if (!device || device.kind !== found.access) throw unauthorized('this device is not set up: check its key')
        orgId = device.org_id
      } else {
        staff = await staffFromRequest(db, req)
        if (!staff) throw unauthorized()
        if (ROLE_LEVEL[staff.role] < ROLE_LEVEL[found.access as Role]) throw forbidden()
        orgId = staff.org_id
      }
      if (found.limit) await checkLimit(db, found.limit, device ? `device:${device.id}` : staff ? `staff:${staff.id}` : ip)

      const match = found.re.exec(url.pathname)!
      const params: Record<string, string> = {}
      found.keys.forEach((k, i) => { params[k] = decodeURIComponent(match[i + 1]) })
      const ctx: Ctx = {
        req, url, params, db, config, now: clock(), ip, orgId, staff, device, setHeaders,
        baseUrl: config.publicUrl || `${url.protocol}//${url.host}`,
        body: schema => readBody(req, schema),
        query: name => url.searchParams.get(name) ?? undefined,
      }
      const out = await found.handler(ctx)
      if (out instanceof Response) {
        setHeaders.forEach((v, k) => out.headers.append(k, v))
        return out
      }
      return json(out ?? { ok: true }, 200, setHeaders)
    } catch (e) {
      if (e instanceof HttpError) return errorResponse(e, setHeaders)
      // the database refusing a duplicate (an email, a code) is the caller's mistake, not a crash
      if ((e as { code?: string })?.code === '23505') return errorResponse(new HttpError(409, 'duplicate', 'that already exists'), setHeaders)
      console.error('[api]', req.method, url.pathname, e)
      return json({ error: { code: 'server', message: 'something went wrong on our side' } }, 500)
    }
  }
  return { fetch: handle, ready, db, config }
}
