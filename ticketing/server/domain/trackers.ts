import type { Pricing } from '../../shared/api'
import { AD_MARKS, TRACKER_MAKERS, type RunTrackers, type SaleTold, type TrackerMaker, type TrackerSet, type TrackersToRun } from '../../shared/api-marketing'
import { sql } from '../db/index'
import { parseCookies, type Ctx } from '../lib/http'
import { SESSION_COOKIE } from './auth'
import { showAt } from './catalog'
import { companyFacts, guestCompany, MAKER_COMPANY, makersInUse } from './marketing'
import { orderByToken } from './orders'
import { saleFacts } from './sale-facts'
import { coversMakers, visitorOf } from './source'

// Which ad trackers a page of the store may start, and what they are told about a sale. Without a clear yes the answer to both is "nothing".

type Purpose = 'stats' | 'ads'
/** which of a visitor's choices lets a maker in: google analytics counts visits, the others are there for ads */
const PURPOSE: Record<TrackerMaker, Purpose> = { google: 'stats', google_ads: 'ads', meta: 'ads', tiktok: 'ads' }

/** what this visitor's page may start. slug: the exhibition the page is about, or the show as long as no city of it is chosen, none on the front page */
export async function trackersFor(c: Ctx, slug: string | undefined): Promise<TrackersToRun> {
  const allowed = c.config.adTrackers
  if (c.config.practice) return {}
  // somebody works in this browser: a script on this page could read the back office with the same cookie. Whether the cookie or the key is still good makes no difference
  if (c.device || c.req.headers.get('authorization') || SESSION_COOKIE in parseCookies(c.req.headers.get('cookie'))) return {}
  const { answer, signal } = visitorOf(c)
  if (signal || !answer || !(answer.stats || answer.ads)) return {}
  const facts = await companyFacts(c.db, c.orgId)
  if (guestCompany(facts, false).missing.length || !coversMakers(answer, await makersInUse(c.db, c.orgId, facts, allowed))) return {}
  let set: TrackerSet = facts.trackers
  if (slug !== undefined) {
    const at = await showAt(c.db, c.orgId, slug, c.now), runs = at?.chosen ? [at.chosen] : at?.rows ?? []
    // without a chosen city only what holds in every one of them
    if (!runs.length || runs.some(r => r.status !== 'on_sale' || r.is_example) || new Set(runs.map(r => JSON.stringify(r.trackers))).size > 1) return {}
    const own: RunTrackers = runs[0].trackers
    if (own) set = 'off' in own ? {} : own
  }
  return Object.fromEntries(TRACKER_MAKERS.filter(m => set[m] && allowed.includes(MAKER_COMPANY[m]) && answer[PURPOSE[m]]).map(m => [m, set[m]]))
}

const NOBODY: SaleTold = { sale: null, stats: false, ads: false, click: null }
/**
 * What may be told about a sale: once, and never again. It takes a yes of the buyer, written down when the order was made, and a yes of the browser that asks now.
 * Until there are both nothing is used up: a buyer who opens the order from the email a day later still counts.
 */
export async function tellSale(c: Ctx, token: string): Promise<SaleTold> {
  const order = await orderByToken(c.db, c.orgId, token)
  const show = (await c.db.one<{ slug: string }>(sql`select slug from runs where id = ${order.run_id} and org_id = ${c.orgId}`))!.slug
  const ids = await trackersFor(c, show)
  const may = [...new Set(TRACKER_MAKERS.filter(m => ids[m]).map(m => PURPOSE[m]))]
  if (!may.length) return NOBODY
  // one statement reads and empties it, so a second tab at the same moment, a reload, or a friend who was sent the address gets nothing
  const mine = await c.db.one<{ order_id: string; tell: string; ad_click: string | null; number: string; currency: string; promo_code: string | null; pricing: Pricing }>(sql`
    with mine as (
      select s.order_id, s.tell, s.ad_click, o.number, o.currency, o.promo_code, o.pricing from order_sources s join orders o on o.id = s.order_id
      where o.org_id = ${c.orgId} and o.token = ${token} and o.status = 'paid' and o.kind = 'tickets' and o.channel = 'online' and not o.practice
        and (${sql.join(may.map(p => sql`s.tell like ${`%${p}%`}`), sql` or `)})
      for update of s)
    update order_sources s set tell = null from mine where s.order_id = mine.order_id
    returning mine.order_id, mine.tell, mine.ad_click, mine.number, mine.currency, mine.promo_code, mine.pricing`)
  if (!mine) return NOBODY
  const { by_voucher } = (await c.db.one<{ by_voucher: number }>(sql`
    select coalesce(sum(amount), 0)::float8 as by_voucher from payments where org_id = ${c.orgId} and order_id = ${mine.order_id} and kind = 'charge' and provider = 'voucher' and status = 'succeeded'`))!
  const sale = saleFacts({ ...mine, by_voucher, show })
  if (!sale) return NOBODY
  const told = (p: Purpose): boolean => may.includes(p) && mine.tell.split(',').includes(p)
  // an ad's own mark goes to nobody but the company whose ad it was
  const whose = AD_MARKS.find(([name]) => name === mine.ad_click?.split('=')[0])?.[1]
  const itsOwn = whose === 'google' ? ids.google_ads : whose === 'meta' ? ids.meta : whose === 'tiktok' ? ids.tiktok : undefined
  return { sale, stats: told('stats'), ads: told('ads'), click: told('ads') && itsOwn ? mine.ad_click : null }
}
