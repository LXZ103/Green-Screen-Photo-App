import { AD_COMPANIES, AD_MARKS, type AdCompany, type Arrival, type ArrivalInput, type PrivacyAnswer, type TrackerMaker, type VisitInput } from '../../shared/api-marketing'
import { holdsAddress, MOST_CLICK, MOST_QUERY, MOST_WORD } from '../../shared/link-words'
import { sql, type Db } from '../db/index'
import { cookie, parseCookies, type Ctx } from '../lib/http'
import { daysBetween, isDate } from '../lib/tz'
import { guestsMayKnow, type RunRow } from './catalog'
import { companyFacts, makersInUse } from './marketing'

// Where a buyer came from: what is read, who may be remembered, and how it gets onto the order.
// Two cookies hold it until then. Only our server writes them and no script can read them.

export const OK_COOKIE = 'is_ok', FROM_COOKIE = 'is_from'
export const OK_YES_DAYS = 182, OK_NO_DAYS = 365, FROM_DAYS = 30
const MOST_COOKIE = 3000
/** what tools write when they have nothing to say */
const NOTHING = new Set(['', '-', 'direct', '(direct)', '(none)', '(not set)', 'null', 'undefined'])
export const NO_ARRIVAL: Arrival = { source: null, medium: null, campaign: null, content: null, term: null, ad: null, ad_click: null, site: null }

/**
 * one campaign word: control signs and halves of an emoji out, small letters, cut by whole signs, because the database takes no half ones.
 * A word that holds an email address is thrown away: some mail tools put the reader's there
 */
export function cleanWord(v: string | null | undefined): string | null {
  const s = (v ?? '').replace(/[\u0000-\u001f\u007f\p{Cs}]/gu, '').trim().toLowerCase()
  return NOTHING.has(s) || holdsAddress(s) ? null : [...s].slice(0, MOST_WORD).join('')
}
/** what stands behind an ad's mark is one plain word that holds nobody's email address. Anything else is neither kept nor passed on */
export const plainMark = (v: string): boolean => v.length <= MOST_CLICK && /^[\x21-\x7e]+$/.test(v) && !holdsAddress(v)
/** an ad's mark, "gclid=Cj0K…": as it came, or not at all */
const cleanClick = (name: string, v: string): string | null => (plainMark(v) ? `${name}=${v}` : null)
/** "https://www.Example.com/x" → "example.com"; our own address counts as none */
export function cleanSite(v: string | null | undefined, own: string): string | null {
  const host = (v ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').split(/[/?#:]/)[0].replace(/^www\./, '')
  return /^[a-z0-9._-]+\.[a-z0-9-]{2,}$/.test(host) && host.length <= MOST_WORD && host !== own.toLowerCase().replace(/^www\./, '').split(':')[0] ? host : null
}
/** as much of an address as is read. It ends between two words, because half an ad's mark would pass for a whole one */
const readable = (query: string): string => (query.length <= MOST_QUERY ? query : query.slice(0, Math.max(0, query.lastIndexOf('&', MOST_QUERY))))
/** what an address and the website before it say; null when there is nothing worth keeping */
export function arrivalFrom(input: ArrivalInput, own: string): Arrival | null {
  const q = new URLSearchParams(readable(input.query))
  const mark = AD_MARKS.find(([name]) => q.get(name))
  const a: Arrival = {
    source: cleanWord(q.get('utm_source')), medium: cleanWord(q.get('utm_medium')), campaign: cleanWord(q.get('utm_campaign')), content: cleanWord(q.get('utm_content')), term: cleanWord(q.get('utm_term')),
    ad: mark?.[1] ?? null, ad_click: mark ? cleanClick(mark[0], q.get(mark[0])!) : null, site: cleanSite(input.site, own),
  }
  return worth(a) ? a : null
}
const worth = (a: Arrival): boolean => marked(a) || !!a.site
const marked = (a: Arrival): boolean => !!(a.source || a.medium || a.campaign || a.ad)

/** what this browser answered, from its cookie: "1.<link>.<stats>.<ads>.<makers joined by +>.<yyyymmdd>" */
export function readAnswer(cookie: string | undefined): (PrivacyAnswer & { makers: string[]; day: string }) | null {
  const m = /^1\.([01])\.([01])\.([01])\.([a-z_+]*)\.(\d{8})$/.exec(cookie ?? '')
  return m ? { link: m[1] === '1', stats: m[2] === '1', ads: m[3] === '1', makers: m[4] ? m[4].split('+') : [], day: m[5] } : null
}
export const writeAnswer = (a: PrivacyAnswer, makers: TrackerMaker[], day: string): string => `1.${+a.link}.${+a.stats}.${+a.ads}.${[...makers].sort().join('+')}.${day.replaceAll('-', '')}`
/** a yes to trackers holds for the companies that were named when it was given. When one has come since, the visitor is asked again and until then only the yes to the link holds */
export const coversMakers = (a: { makers: string[]; stats: boolean; ads: boolean }, now: TrackerMaker[]): boolean => now.every(m => a.makers.includes(m))

/** the countries whose rules allow keeping the words of a link until somebody says no */
export const UNTIL_NO = ['US', 'AU', 'MX']
export type MayKeep = 'all' | 'words' | 'nothing'
/** words = the campaign words and the website, but no ad's mark */
export function mayKeepSource(o: { answer: PrivacyAnswer | null; signal: boolean; country: string | null; untilNo: boolean }): MayKeep {
  if (o.signal) return 'nothing'
  if (o.answer) return !o.answer.link ? 'nothing' : o.answer.ads ? 'all' : 'words'
  return o.untilNo && o.country !== null && UNTIL_NO.includes(o.country) ? 'words' : 'nothing'
}

/** the visit kept in this browser: short names, so that it fits */
export interface KeptArrival extends Arrival { day: string }
const KEYS = { source: 's', medium: 'm', campaign: 'c', content: 'n', term: 't', ad: 'a', ad_click: 'k', site: 'w', day: 'd' } as const
/** what the cookie holds, null when that cannot be. A visitor can write anything into it, so everything is cleaned once more: a word the database refuses would stop the sale */
export function readArrival(cookie: string | undefined, today: string): KeptArrival | null {
  try {
    const o = JSON.parse(cookie ?? '') as Record<string, unknown>
    const get = (k: keyof typeof KEYS) => { const v = o[KEYS[k]]; return typeof v === 'string' && v && v.length <= MOST_CLICK + 20 ? v : null }
    const day = get('day') ?? '', age = isDate(day) ? daysBetween(day, today) : NaN
    if (!(age >= -1 && age <= FROM_DAYS)) return null
    const ad = AD_COMPANIES.find(c => c === get('ad')) ?? null, [mark, ...click] = (get('ad_click') ?? '').split('=')
    const a: Arrival = {
      source: cleanWord(get('source')), medium: cleanWord(get('medium')), campaign: cleanWord(get('campaign')), content: cleanWord(get('content')), term: cleanWord(get('term')),
      ad, ad_click: AD_MARKS.some(([name, whose]) => name === mark && whose === ad) ? cleanClick(mark, click.join('=')) : null, site: cleanSite(get('site'), ''),
    }
    return worth(a) ? { ...a, day } : null
  } catch { return null }
}
/** what is kept after a new visit: a marked link or an ad takes the place of anything older, an ordinary website only of nothing or another website */
export function newerArrival(kept: KeptArrival | null, came: Arrival | null, may: MayKeep, today: string): KeptArrival | null {
  if (may === 'nothing') return null
  const next = came && (marked(came) || !kept || !marked(kept)) ? { ...came, day: today } : kept
  return next && may === 'words' ? { ...next, ad_click: null } : next
}
/** as the cookie holds it. Over the limit the least useful parts go first */
export function writeArrival(a: KeptArrival): string {
  const text = (x: KeptArrival): string => JSON.stringify(Object.fromEntries(Object.entries(KEYS).flatMap(([k, short]) => { const v = x[k as keyof typeof KEYS]; return v ? [[short, v]] : [] })))
  const x = { ...a }
  for (const drop of ['term', 'content', 'ad_click'] as const) { if (encodeURIComponent(text(x)).length <= MOST_COOKIE) break; x[drop] = null }
  return text(x)
}

/** what is written with an order. came: we know how the visitor came; with every word empty that means straight to us */
export interface OrderFrom extends Arrival { came: boolean; arrived_on: string | null; tell: string | null }
export const NOT_KNOWN: OrderFrom = { ...NO_ARRIVAL, came: false, arrived_on: null, tell: null }
export async function writeSource(tx: Db, orgId: string, orderId: string, from: OrderFrom): Promise<void> {
  await tx.run(sql`insert into order_sources (order_id, org_id, came, source, medium, campaign, content, term, ad, ad_click, site, arrived_on, tell)
    values (${orderId}, ${orgId}, ${from.came}, ${from.source}, ${from.medium}, ${from.campaign}, ${from.content}, ${from.term}, ${from.ad}, ${from.ad_click}, ${from.site}, ${from.arrived_on}, ${from.tell}) on conflict (order_id) do nothing`)
}

// ---- one visitor's request ----

/** what this browser sends about itself: its answer to the question, whether it asks not to be tracked (global privacy control, or the older "do not track"), and the visit it keeps for us */
export function visitorOf(c: Ctx): { answer: ReturnType<typeof readAnswer>; signal: boolean; from: string | undefined } {
  const cookies = parseCookies(c.req.headers.get('cookie'))
  return { answer: readAnswer(cookies[OK_COOKIE]), signal: ['sec-gpc', 'dnt'].some(name => c.req.headers.get(name) === '1'), from: cookies[FROM_COOKIE] || undefined }
}
/** the day a visit is dated by. In UTC: it belongs to no venue */
export const visitDay = (now: Date): string => now.toISOString().slice(0, 10)
/** keeps a visit in the browser, or takes it away. Only our own addresses under /api get to see it: no page, no picture, no script */
export function keepVisit(c: Ctx, a: KeptArrival | null): void {
  const days = a ? Math.max(1, FROM_DAYS - daysBetween(a.day, visitDay(c.now))) : 0   // counted from the visit, however often it is written again
  c.setHeaders.append('set-cookie', cookie(FROM_COOKIE, a ? writeArrival(a) : '', { maxAgeSec: days * 86_400, secure: c.url.protocol === 'https:', path: '/api' }))
}

/**
 * takes the kept visit away from somebody who said no, or whose browser asks not to be tracked. true: this is somebody like that. Asked with the store's settings too:
 * the answer to POST /api/from can be slow, and then its cookie arrives after the no
 */
export function forgetVisit(c: Ctx): boolean {
  const { answer, signal, from } = visitorOf(c), no = signal || (!!answer && !answer.link)
  if (no && from) keepVisit(c, null)
  return no
}

/** a visitor came through a link, an ad or another website. It is kept as far as he or she may be remembered, and the answer is the same either way */
export async function rememberVisit(c: Ctx, input: ArrivalInput & { run?: string }): Promise<{ ok: true }> {
  const { answer, signal, from } = visitorOf(c), today = visitDay(c.now)
  if (c.device || forgetVisit(c)) return { ok: true }
  const run = input.run ? await c.db.one<Pick<RunRow, 'status' | 'announced' | 'starts_on' | 'ends_on' | 'timezone' | 'country'>>(sql`
    select r.status, r.announced, r.starts_on, r.ends_on, v.timezone, v.country from runs r join venues v on v.id = r.venue_id where r.org_id = ${c.orgId} and r.slug = ${input.run}`) : undefined
  // a show that is still a secret counts like one that is not there: a cookie that comes back for it alone would give its name away
  const country = run && guestsMayKnow(run, c.now) ? run.country : null
  const may = mayKeepSource({ answer, signal, country, untilNo: (await companyFacts(c.db, c.orgId)).remember_until_no })
  const next = newerArrival(readArrival(from, today), arrivalFrom(input, new URL(c.baseUrl).host), may, today)
  if (next && writeArrival(next) !== from) keepVisit(c, next)
  return { ok: true }
}

/** what to write with an order of this visitor. Kiosks get NOT_KNOWN. A cookie that cannot be read never stops a sale. visit: what the store says about it with the order */
export async function sourceForOrder(c: Ctx, country: string, visit: VisitInput): Promise<OrderFrom> {
  if (c.device) return NOT_KNOWN
  const { answer, signal, from } = visitorOf(c), facts = await companyFacts(c.db, c.orgId), today = visitDay(c.now)
  const may = mayKeepSource({ answer, signal, country, untilNo: facts.remember_until_no })
  // whom the sale may be told to, for the companies that were named when the answer was given
  const agreed = answer && !signal ? (['stats', 'ads'] as const).filter(k => answer[k]) : []
  const tell = answer && agreed.length && coversMakers(answer, await makersInUse(c.db, c.orgId, facts, c.config.adTrackers)) ? agreed.join(',') : null
  // a visit we have not heard of before comes with the order, and counts as if we had
  const kept = newerArrival(readArrival(from, today), visit.arrival ? arrivalFrom(visit.arrival, new URL(c.baseUrl).host) : null, may, today)
  if (kept) { const { day, ...words } = kept; return { ...words, came: true, arrived_on: day, tell } }
  // after a yes with nothing to keep we know it as well. Something that cannot be read is no such thing: then we do not know
  return { ...NOT_KNOWN, came: !signal && (answer ? answer.link && (!!visit.straight || !from) : !!visit.straight), tell }
}
