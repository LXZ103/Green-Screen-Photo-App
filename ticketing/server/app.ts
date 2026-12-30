import type { Config } from './config'
import type { Db } from './db/index'
import { migrate } from './db/schema'
import { seedExampleCities } from './db/seed/cities'
import { seedExamples } from './db/seed/index'
import { seedExampleMarketing } from './db/seed/marketing'
import { seedExampleSales } from './db/seed/sales'
import { bootstrap, deviceFromRequest, staffFromRequest } from './domain/auth'
import { freePracticePlaces } from './domain/orders'
import { checkLimit, forgetAddresses, oneVisitor } from './domain/ratelimit'
import { bad, compileRoutes, decoded, errorResponse, forbidden, forLog, HttpError, json, notFound, readBody, ROLE_LEVEL, unauthorized, type Ctx, type Role, type Route } from './lib/http'
import { adminRoutes } from './routes/admin'
import { adminFeverRoutes } from './routes/admin-fever'
import { adminLinkRoutes } from './routes/admin-links'
import { adminNewsRoutes } from './routes/admin-news'
import { adminOpsRoutes } from './routes/admin-ops'
import { adminPlaceRoutes } from './routes/admin-places'
import { adminTrackerRoutes } from './routes/admin-trackers'
import { authRoutes } from './routes/auth'
import { boothRoutes } from './routes/booth'
import { doorRoutes } from './routes/door'
import { kioskRoutes } from './routes/kiosk'
import { marketingPublicRoutes } from './routes/marketing-public'
import { publicRoutes } from './routes/public'
import { staffRoutes } from './routes/staff'
import { staffCoreRoutes } from './routes/staff-core'

export interface App {
  /** answers one request to /api/… or /go/…. What is known about the sender comes from toRequest (lib/nodehttp.ts). */
  fetch(req: Request, info?: { ip?: string; local?: boolean }): Promise<Response>
  /** makes the tables, the company and the first owner, and loads the examples into an empty database */
  ready(): Promise<string>
  db: Db
  config: Config
}

/** every address the API answers, each with who may call it */
export const ROUTES: Route[] = [
  ...publicRoutes, ...marketingPublicRoutes, ...authRoutes, ...staffCoreRoutes, ...staffRoutes, ...adminRoutes, ...adminOpsRoutes,
  ...adminLinkRoutes, ...adminFeverRoutes, ...adminPlaceRoutes, ...adminNewsRoutes, ...adminTrackerRoutes, ...doorRoutes, ...kioskRoutes, ...boothRoutes,
]

export function createApp(db: Db, config: Config, opts: { now?: () => Date } = {}): App {
  const routes = compileRoutes(ROUTES)
  const clock = opts.now ?? (() => new Date())
  let starting: Promise<string> | null = null
  const ready = () => (starting ??= (async () => {
    await migrate(db, config.practice)
    const orgId = await bootstrap(db, config)
    if (config.seedExamples) await seedExamples(db, orgId, clock())
    if (config.seedExamples && config.seedSales) await seedExampleSales(db, orgId, clock())
    if (config.practice && config.seedExamples && config.seedSales) await seedExampleMarketing(db, orgId, clock())
    // last, so that what the two lines above make for the first cities stays the same
    if (config.practice && config.seedExamples) await seedExampleCities(db, orgId, clock(), config.seedSales)
    if (!config.practice) await freePracticePlaces(db)
    await forgetAddresses(db, clock())
    return orgId
  })().catch(e => { starting = null; throw e }))

  const site = config.publicUrl ? new URL(config.publicUrl).host : undefined
  let hinted = false

  async function handle(req: Request, info: { ip?: string; local?: boolean } = {}): Promise<Response> {
    const url = new URL(req.url)
    const setHeaders = new Headers()
    // Printed codes and links in emails lead to /go/…. Programs that check the links of a newsletter ask with HEAD: only here that is answered, like GET and without a body.
    // A person must never end at a line of raw text there: a slash too many or capitals, as on a poster, do no harm, and whatever cannot be answered leads to the front page.
    const link = /^\/go\//i.test(url.pathname) && ['GET', 'HEAD'].includes(req.method.toUpperCase())
    const method = link ? 'GET' : req.method.toUpperCase()
    const path = link ? url.pathname.replace(/\/+$/, '').replace(/^\/go(?=\/|$)/i, '/go').replace(/\/fever$/i, '/fever') : url.pathname
    const found = routes.find(r => r.method === method && r.re.test(path))
    // the log gets the route as it stands in the code (/api/orders/:token): whoever has the address itself has somebody's tickets
    const broke = (e: unknown) => console.error('[api]', req.method, found?.path, forLog(e))
    try {
      if (!found) throw new HttpError(routes.some(r => r.re.test(path)) ? 405 : 404, 'not_found', 'there is nothing at that address')
      // Anything that changes data must come from this site's own pages: from the address the request was sent to, or from the one the
      // site is known by, because a proxy in front may ask for the server by another name.
      const origin = req.headers.get('origin')
      if (method !== 'GET' && origin && origin !== 'null') {
        const page = URL.canParse(origin) ? new URL(origin) : null
        if (!page || ![url.host, site].includes(page.host)) {
          if (page && !hinted) console.warn(`[api] refused a request from a page at ${page.origin}: this site is at ${config.publicUrl || url.origin}. If that page is this site's own, set PUBLIC_URL to its address and have the proxy in front pass the Host header on. (This is said once.)`)
          hinted ||= !!page
          throw forbidden('that request came from another site')
        }
        if (page.protocol === 'https:') url.protocol = 'https:'   // the page knows, also when a proxy forgot to say so: the session cookie is then for HTTPS only
      }

      const defaultOrg = await ready()
      const ip = oneVisitor(info.ip || 'unknown')
      let staff = null, device = null, orgId = defaultOrg
      if (found.access === 'public') {
        // a kiosk sends its key with the same requests guests make. A key of ours that no longer works is told so:
        // a kiosk that was switched off must stop, not carry on quietly as an ordinary guest.
        // Signing in and out is for people, not devices: staff must still get in at such a kiosk, to clear it or set it up again.
        const shown = /^Bearer\s+isd_/i.test(req.headers.get('authorization') || '')
        device = shown ? await deviceFromRequest(db, req) : null
        if (shown && !device && !url.pathname.startsWith('/api/auth/')) throw unauthorized('this device is not set up: check its key')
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

      const match = found.re.exec(path)!
      const params: Record<string, string> = {}
      for (const [i, k] of found.keys.entries()) {
        const part = decoded(match[i + 1])
        if (part === undefined || part.includes('\0')) throw notFound('there is nothing at that address')
        params[k] = part
      }
      const ctx: Ctx = {
        req, url, params, db, config, now: clock(), ip, local: !!info.local, orgId, staff, device, setHeaders,
        baseUrl: config.publicUrl || `${url.protocol}//${url.host}`,
        body: schema => readBody(req, schema),
        query: name => url.searchParams.get(name) ?? undefined,
      }
      const out = await found.handler(ctx)
      if (out instanceof Response) {
        setHeaders.forEach((v, k) => out.headers.append(k, v))
        return req.method.toUpperCase() === 'HEAD' ? new Response(null, { status: out.status, headers: out.headers }) : out
      }
      return json(out ?? { ok: true }, 200, setHeaders)
    } catch (e) {
      if (link) {
        if (!(e instanceof HttpError)) broke(e)
        return new Response(null, { status: 302, headers: { location: '/', 'cache-control': 'no-store' } })
      }
      if (e instanceof HttpError) return errorResponse(e, setHeaders)
      // the database refusing a duplicate (an email, a code) is the caller's mistake, not a crash; so is a character it cannot keep
      const code = (e as { code?: string })?.code
      if (code === '23505') return errorResponse(new HttpError(409, 'duplicate', 'that already exists'), setHeaders)
      if (code === '22021' || code === '22P05') return errorResponse(bad('bad_text', 'there is a character in that which cannot be used here'), setHeaders)
      if (code === '22003') return errorResponse(bad('too_much', 'that is a bigger number than can be kept here'), setHeaders)
      broke(e)
      return json({ error: { code: 'server', message: 'something went wrong on our side' } }, 500)
    }
  }
  return { fetch: handle, ready, db, config }
}
