import type { Pricing } from '../../shared/api'
import { TRACKER_MAKERS, type RunTrackers, type SaleFacts, type TrackerMaker, type TrackerSet, type TrackersPage } from '../../shared/api-marketing'
import { sql } from '../db/index'
import { actorOf, audit } from '../domain/audit'
import { allRuns, runById, runState } from '../domain/catalog'
import { companyFacts, guestCompany } from '../domain/marketing'
import { saleFacts, trackerId } from '../domain/sale-facts'
import { bad, route, z, type Ctx, type Route } from '../lib/http'

// The back office's page "ad trackers": whose ids run in the store, for all exhibitions and for one, and what would be told about a sale.
// Managers read it. Only an owner decides who may look over a visitor's shoulder.

/** as the activity list names them */
const MAKER_WORDS: Record<TrackerMaker, string> = { google: 'google analytics', google_ads: 'google ads', meta: 'meta', tiktok: 'tiktok' }
const inWords = (t: RunTrackers): string[] | string => {
  if (!t) return 'the same as the company'
  const makers = 'off' in t ? [] : TRACKER_MAKERS.filter(m => t[m]).map(m => MAKER_WORDS[m])
  return makers.length ? makers : 'none'
}
/** two choices as texts that can be compared: the database hands the ids back in its own order */
const asText = (t: RunTrackers): string => JSON.stringify(t && ('off' in t ? 'none' : TRACKER_MAKERS.map(m => t[m] ?? '')))

/** what somebody pasted: an id, or the whole piece of code around it */
const zPasted = z.string().max(20_000, 'that is too long: paste only the id')
const zFour = z.object({ google: zPasted, google_ads: zPasted, meta: zPasted, tiktok: zPasted })
const zOfRun = z.union([z.object({ use: z.enum(['company', 'none']) }), zFour.extend({ use: z.literal('own') })])

/** the ids out of the four texts, or all that is wrong with them at once */
function idsIn(pasted: Record<TrackerMaker, string>): TrackerSet {
  const ids: TrackerSet = {}, wrong: Record<string, string> = {}
  for (const m of TRACKER_MAKERS) {
    const id = trackerId(m, pasted[m])
    if (id === 'container' && (m === 'google' || m === 'google_ads')) {
      wrong[m] = /\bGTM-/i.test(pasted[m])
        ? 'that starts with GTM-. such a code lets anyone who can edit it change this site, the pay page too. ask for the one that starts with G- or AW-.'
        : 'that starts with GT-. ask for the one that starts with G- or AW-.'
    } else if (id === null || id === 'container') wrong[m] = m === 'google_ads' && /\bAW-\d{6,14}\b/.test(pasted[m]) ? 'the label after the slash is missing. it looks like AW-123456789/AbCdEf.' : 'we cannot find an id in that.'
    else if (id) ids[m] = id
  }
  if (Object.keys(wrong).length) throw bad('no_id', Object.values(wrong)[0], wrong)
  return ids
}

/** what would be told about the last sale: the newest one with any new money in it. In practice mode a pretend sale and an example show it just as well */
async function lastSale(c: Ctx): Promise<SaleFacts | null> {
  const sold = await c.db.query<{ number: string; currency: string; promo_code: string | null; pricing: Pricing; show: string; by_voucher: number }>(sql`
    select o.number, o.currency, o.promo_code, o.pricing, r.slug as show,
      (select coalesce(sum(p.amount), 0)::float8 from payments p where p.org_id = o.org_id and p.order_id = o.id and p.kind = 'charge' and p.provider = 'voucher' and p.status = 'succeeded') as by_voucher
    from orders o join runs r on r.id = o.run_id
    where o.org_id = ${c.orgId} and o.status = 'paid' and o.kind = 'tickets' and o.channel = 'online' and o.paid_at is not null ${c.config.practice ? sql`` : sql`and not o.practice and not r.is_example`}
    order by o.paid_at desc, o.id desc limit 20`)
  for (const o of sold) { const facts = saleFacts(o); if (facts) return facts }
  return null
}

async function trackersPage(c: Ctx): Promise<TrackersPage> {
  const facts = await companyFacts(c.db, c.orgId)
  const [runs, answers, last_sale] = await Promise.all([
    allRuns(c.db, c.orgId),
    c.db.one<TrackersPage['answers']>(sql`
      select count(*)::int as "all", (count(*) filter (where link))::int as link, (count(*) filter (where stats))::int as stats, (count(*) filter (where ads))::int as ads
      from privacy_answers where org_id = ${c.orgId} and practice = ${c.config.practice} and at > ${c.now}::timestamptz - interval '30 days'`),
    lastSale(c),
  ])
  return {
    practice: c.config.practice, missing: guestCompany(facts, false).missing, allowed: c.config.adTrackers, company: facts.trackers,
    // one that is over goes from the list, unless it still has a choice of its own to take back
    runs: runs.filter(r => r.trackers || (r.status !== 'ended' && runState(r, c.now) !== 'ended')).map(r => ({ id: r.id, name: r.name, city: r.city, is_example: r.is_example, trackers: r.trackers })),
    answers: answers!, last_sale,
  }
}

export const adminTrackerRoutes: Route[] = [
  route('GET', '/api/admin/marketing/trackers', 'manager', trackersPage),

  route('PUT', '/api/admin/marketing/trackers', 'owner', async (c): Promise<TrackersPage> => {
    const ids = idsIn(await c.body(zFour))
    await c.db.tx(async tx => {
      // one at a time, so that what the log says was there before was there
      await tx.run(sql`select 1 from orgs where id = ${c.orgId} for update`)
      if (asText((await companyFacts(tx, c.orgId)).trackers) === asText(ids)) return
      await tx.run(sql`update orgs set settings = coalesce(settings, '{}'::jsonb) || ${sql.json({ trackers: ids })} where id = ${c.orgId}`)
      await audit(tx, actorOf(c), 'trackers.changed', 'trackers', c.orgId, { for: 'every exhibition', makers: inWords(ids) })
    })
    return trackersPage(c)
  }),

  route('PUT', '/api/admin/marketing/trackers/:run', 'owner', async (c): Promise<TrackersPage> => {
    const input = await c.body(zOfRun)
    const next: RunTrackers = input.use === 'own' ? idsIn(input) : input.use === 'none' ? { off: true } : null
    if (next && !Object.keys(next).length) throw bad('no_id', 'fill in one of the four, or choose none')
    await c.db.tx(async tx => {
      await tx.run(sql`select 1 from runs where id = ${c.params.run} and org_id = ${c.orgId} for update`)
      const run = await runById(tx, c.orgId, c.params.run)
      if (asText(run.trackers) === asText(next)) return
      await tx.run(sql`update runs set trackers = ${next ? sql.json(next) : sql`null`} where id = ${run.id} and org_id = ${c.orgId}`)
      await audit(tx, actorOf(c), 'trackers.changed', 'trackers', run.id, { for: `${run.name}, ${run.city}`, makers: inWords(next) })
    })
    return trackersPage(c)
  }),
]
