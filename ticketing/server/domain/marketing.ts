import type { Locale } from '../../shared/api'
import { COMPANY_FIELDS, TRACKER_MAKERS, type CompanyField, type GuestCompany, type GuestMarketing, type GuestText, type PrivacyAnswer, type RunTrackers, type TrackerMaker, type TrackerSet } from '../../shared/api-marketing'
import { askText, choicesText, keptText, MAKER_NAMES, newsText, waitingText } from '../../shared/guest-words'
import { sql, type Db } from '../db/index'
import { sha256 } from '../lib/crypto'
import type { TrackerCompany } from '../lib/headers'
import type { Ctx } from '../lib/http'
import { coversMakers, UNTIL_NO, visitDay, visitorOf } from './source'

// What the company has filled in about itself, and what its guests are asked and told because of it.

export interface CompanyFacts { name: string; postal_address: string; support_email: string; privacy_url: string; remember_until_no: boolean; trackers: TrackerSet }
export async function companyFacts(db: Db, orgId: string): Promise<CompanyFacts> {
  const org = await db.one<{ name: string; settings: Record<string, unknown> | null }>(sql`select name, settings from orgs where id = ${orgId}`)
  const s = org?.settings ?? {}, text = (key: string): string => (typeof s[key] === 'string' ? s[key] : '')
  return {
    name: org?.name ?? '', postal_address: text('postal_address'), support_email: text('support_email'), privacy_url: text('privacy_url'),
    remember_until_no: s.remember_until_no === true, trackers: (s.trackers ?? {}) as TrackerSet,
  }
}

const EXAMPLE: Pick<GuestCompany, CompanyField> = { postal_address: '1 Example Street, Exampleville', support_email: 'hello@example.com', privacy_url: 'https://example.com/privacy' }
/** what guests read. In practice mode a missing part is filled with an example, which is never saved */
export function guestCompany(f: CompanyFacts, practice: boolean): { company: GuestCompany; missing: CompanyField[] } {
  const part = (k: CompanyField): string => f[k] || (practice ? EXAMPLE[k] : '')
  return { company: { name: f.name, postal_address: part('postal_address'), support_email: part('support_email'), privacy_url: part('privacy_url') }, missing: COMPANY_FIELDS.filter(k => !f[k]) }
}

/** whose script each maker is, as AD_TRACKERS names them */
export const MAKER_COMPANY: Record<TrackerMaker, TrackerCompany> = { google: 'google', google_ads: 'google', meta: 'meta', tiktok: 'tiktok' }
/** the makers any page of the store could start now: the company's set and every run's own, as far as AD_TRACKERS lets them in */
export async function makersInUse(db: Db, orgId: string, f: CompanyFacts, allowed: TrackerCompany[]): Promise<TrackerMaker[]> {
  if (!allowed.length) return []
  // an example, and a run that is not on sale, never start one
  const runs = await db.query<{ trackers: RunTrackers }>(sql`select trackers from runs where org_id = ${orgId} and trackers is not null and status = 'on_sale' and not is_example`)
  const sets: TrackerSet[] = [f.trackers, ...runs.map(r => (r.trackers && !('off' in r.trackers) ? r.trackers : {}))]
  return TRACKER_MAKERS.filter(m => allowed.includes(MAKER_COMPANY[m]) && sets.some(s => s[m]))
}

/** the texts that are known to be kept, so that an ordinary page view writes nothing. For each database, because tests open many */
const kept = new WeakMap<Db, Set<string>>()
/**
 * keeps a text before it is first shown. id = "gw_" + the first 24 signs of sha256 over org, kind, language and text: other words, another id.
 * Never call it in a transaction: one that is undone would leave this file believing that the text is there.
 */
export async function keepWords(db: Db, orgId: string, kind: 'ask' | 'news' | 'waiting', locale: Locale, text: string): Promise<GuestText> {
  const id = `gw_${sha256([orgId, kind, locale, text].join('\n')).slice(0, 24)}`
  if (!kept.has(db)) kept.set(db, new Set())
  if (!kept.get(db)!.has(id)) {
    await db.run(sql`insert into guest_words (id, org_id, kind, locale, body) values (${id}, ${orgId}, ${kind}, ${locale}, ${text}) on conflict (id) do nothing`)
    kept.get(db)!.add(id)
  }
  return { id, text }
}
/** whether these words were ever ours, for this purpose */
export async function wordsKnown(db: Db, orgId: string, kind: string, id: string): Promise<boolean> {
  return !!await db.one(sql`select 1 as ok from guest_words where id = ${id} and org_id = ${orgId} and kind = ${kind}`)
}

/** one text in both languages, kept before it goes out */
export const inBoth = async (c: Ctx, kind: 'ask' | 'news' | 'waiting', text: (locale: Locale) => string): Promise<{ en: GuestText; es: GuestText }> =>
  ({ en: await keepWords(c.db, c.orgId, kind, 'en', text('en')), es: await keepWords(c.db, c.orgId, kind, 'es', text('es')) })

/** what the store shows this visitor about news, waiting lists and being remembered */
export async function guestMarketing(c: Ctx): Promise<GuestMarketing> {
  const f = await companyFacts(c.db, c.orgId), { company, missing } = guestCompany(f, c.config.practice)
  const makers = await makersInUse(c.db, c.orgId, f, c.config.adTrackers)

  const { answer: said, signal, from } = visitorOf(c)
  // the owner may allow that a link is remembered before anybody has answered
  const kept = f.remember_until_no && !said && !signal && !!from
  // a yes given before a company was added still holds for the link, and for nothing else; a no to everything always holds
  const covers = !!said && coversMakers(said, makers), holds = !!said && (covers || !(said.link || said.stats || said.ads))
  const answer: PrivacyAnswer | null = said && !signal ? { link: said.link, stats: covers && said.stats, ads: covers && said.ads } : null
  const ready = c.config.practice || !missing.length
  return {
    company,
    privacy: {
      answer, signal, ask: signal || holds ? 'no' : makers.length ? 'yes' : kept ? 'kept' : 'arrived',
      stats: makers.includes('google'), ads: [...new Set(makers.filter(m => m !== 'google').map(m => MAKER_NAMES[m]))], until_no: f.remember_until_no ? UNTIL_NO : [], kept,
      words: await inBoth(c, 'ask', l => (kept && !makers.length ? keptText(l) : askText(l, company.name, makers))), choices: await inBoth(c, 'ask', l => choicesText(l, company.name, makers)),
    },
    news: ready ? await inBoth(c, 'news', l => newsText(l, company)) : null,
    waiting: ready ? await inBoth(c, 'waiting', l => waitingText(l, company)) : null,
  }
}

/** once a day: what need not be kept any longer goes. For every company in the database */
export async function sweepMarketing(db: Db, now: Date): Promise<void> {
  const before = (time: string) => sql`${now}::timestamptz - ${time}::interval`
  const MARK_DAYS = 90
  // who asked for news and never confirmed it; who stopped it, once nobody can doubt it any more
  await db.run(sql`delete from news where (confirmed_at is null and stopped_at is null and asked_at < ${before('30 days')}) or stopped_at < ${before('3 years')}`)
  await db.run(sql`delete from emails m where m.kind = 'news_confirm' and not exists (select 1 from news n where n.id = m.order_id)`)
  await db.run(sql`delete from privacy_answers where at < ${before('2 years')}`)
  // the ad's own mark on an order and on a group's request, and whom a sale may still be told to
  await db.run(sql`update order_sources s set ad_click = null from orders o where o.id = s.order_id and s.ad_click is not null
    and (o.created_at < ${before(`${MARK_DAYS} days`)} or s.arrived_on < ${visitDay(new Date(now.getTime() - MARK_DAYS * 864e5))})`)
  await db.run(sql`update group_bookings set came_from = came_from || '{"ad_click": null}'::jsonb where came_from->>'ad_click' is not null and created_at < ${before(`${MARK_DAYS} days`)}`)
  await db.run(sql`update order_sources s set tell = null from orders o where o.id = s.order_id and s.tell is not null and o.created_at < ${before('2 days')}`)
  // addresses that waited for a show: the row stays, so that it can still be counted
  await db.run(sql`update waiting set email = '' where email <> '' and created_at < ${before('1 year')}`)
  await db.run(sql`delete from emails where kind = 'on_sale' and status <> 'sent' and created_at < ${before('60 days')}`)
}
