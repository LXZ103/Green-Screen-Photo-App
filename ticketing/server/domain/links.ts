import QRCode from 'qrcode'
import type { LinkChange, LinkMoney, LinkRow, LinksPage, LinkView } from '../../shared/api-marketing'
import { sql, type Db } from '../db/index'
import { bad, notFound, type Ctx } from '../lib/http'
import { todayIn } from '../lib/tz'
import { audit } from './audit'
import { staffFromRequest } from './auth'
import { allRuns, guestsMayKnow, runState, type RunRow } from './catalog'
import { longAddress, promoForLink, shortAddress, type LinkForAddress } from './link-maker'
import { countTry } from './ratelimit'
import { currenciesOf } from './reports'
import { visitDay } from './source'
import { LINK_FACTS, LINK_PLACE, linkVisits, sourceParts, straightToFever, whichSales, type LinkFacts, type Which } from './sources'

// Named links: what happens when somebody opens one, and what the back office shows about them.

/** what the address of a link is made of, and whether guests may open its exhibition's page yet */
type ForGuests = LinkForAddress & Pick<RunRow, 'announced' | 'status' | 'starts_on' | 'ends_on' | 'timezone'>
const FOR_GUESTS = sql`l.source, l.medium, l.campaign, l.content, l.fever_url, r.slug, r.announced, r.status, r.starts_on, r.ends_on, v.timezone`
/** an exhibition guests may not know of yet has no page: its links open the front page until then */
const hidden = (l: ForGuests, now: Date): boolean => l.slug !== null && !guestsMayKnow(l, now)

// ---- somebody opens a link ----

/** programs that look at an address before a person does, or instead of one: among them the ones that show a link as a card. (Many are some "bot", telegram's too; a person who taps a link inside telegram is a visit) */
const ONLY_LOOKS = /bot|crawl|spider|slurp|preview|facebookexternalhit|meta-external|whatsapp|skype|slack|discord|cardyb|mastodon|embedly|iframely|vkshare|snippet|curl|wget|python|headless/i
const VISITS = { name: 'visit', max: 60, windowSec: 600 }

/** whether this was a person who wanted to see the page, as far as anybody can tell. Staff who are signed in do not count, nor does more than anybody could open in ten minutes */
async function isVisit(c: Ctx): Promise<boolean> {
  const says = (name: string): string => c.req.headers.get(name) ?? ''
  if (c.req.method === 'HEAD' || /prefetch/i.test(says('sec-purpose') + says('purpose')) || ONLY_LOOKS.test(says('user-agent'))) return false
  return !await staffFromRequest(c.db, c.req) && await countTry(c.db, VISITS, c.ip) <= VISITS.max
}

/** counts a visit and sends the guest on, also when the counting goes wrong. Where to is never up to the request */
export async function openLink(c: Ctx, code: string, page: 'own' | 'fever'): Promise<Response> {
  const to = (location: string) => new Response(null, { status: 302, headers: { location, 'cache-control': 'no-store' } })
  const link = await c.db.one<ForGuests & { id: string }>(sql`select l.id, l.own_page, ${FOR_GUESTS} from ${LINK_PLACE} where l.org_id = ${c.orgId} and l.code = ${code.toUpperCase()}`)
  if (!link) return to('/')
  const at = page === 'fever' ? (link.fever_url ? 'fever' : 'own') : link.own_page ? 'own' : 'fever'
  try {
    // fever sells for real, also while this shop is only practising
    if (await isVisit(c)) await c.db.run(sql`insert into link_days (link_id, org_id, page, day, practice, visits)
      values (${link.id}, ${c.orgId}, ${at}, ${link.slug ? todayIn(link.timezone, c.now) : visitDay(c.now)}, ${c.config.practice && at === 'own'}, 1)
      on conflict (link_id, page, day, practice) do update set visits = link_days.visits + 1`)
  } catch (e) { console.error('a visit was not counted:', e instanceof Error ? e.message : 'unknown') }
  return to(longAddress({ ...link, slug: hidden(link, c.now) ? null : link.slug }, at, c.baseUrl, c.url.searchParams))
}

// ---- the back office ----


interface Row extends LinkFacts, ForGuests {
  detail: string | null; code: string; promo: string | null; active: boolean; is_example: boolean; created_at: Date
  run_name: string | null; city: string | null; by: string | null
}
const ROWS = sql`select ${LINK_FACTS}, l.detail, l.code, l.promo, l.active, l.is_example, l.created_at, ${FOR_GUESTS}, e.name as run_name, v.city, m.name as by
  from ${LINK_PLACE} left join exhibitions e on e.id = r.exhibition_id left join staff m on m.id = l.staff_id and m.org_id = l.org_id`
async function rowOf(db: Db, orgId: string, id: string): Promise<Row> {
  const row = await db.one<Row>(sql`${ROWS} where l.org_id = ${orgId} and l.id = ${id}`)
  if (!row) throw notFound('that link does not exist')
  return row
}

interface Sold { visits: number; ours: number; fever: number; tickets: number; money: (LinkMoney & { orders: number })[] }
/** what came of every link, on all days there are. It is asked where the report asks, so the two can never disagree */
async function soldByLink(db: Db, orgId: string, practice: boolean): Promise<(id: string) => Sold> {
  const all = { orgId, runId: null, days: null, practice, seller: 'all', since: null } as const
  const [parts, visits, countries] = await Promise.all([sourceParts(db, all, true), linkVisits(db, all), currenciesOf(db, orgId)])
  const found = new Map<string, Sold>()
  const of = (id: string): Sold => { let s = found.get(id); if (!s) found.set(id, s = { visits: 0, ours: 0, fever: 0, tickets: 0, money: [] }); return s }
  for (const v of visits) of(v.link_id).visits += v.visits
  for (const p of parts) {
    const s = of(p.key)
    s[p.seller] += p.orders; s.tickets += p.tickets
    let m = s.money.find(x => x.currency === p.currency)
    if (!m) s.money.push(m = { currency: p.currency, country: countries.find(c => c.currency === p.currency)?.country ?? null, stays: 0, orders: 0 })
    m.stays += p.taken - p.back; m.orders += p.orders
  }
  return of
}

function line(row: Row, s: Sold, practiceMode: boolean): LinkRow {
  // its own currency first, then the one it sold most often in
  const money = [...s.money].sort((a, b) => +(b.currency === row.currency) - +(a.currency === row.currency) || b.orders - a.orders || a.currency.localeCompare(b.currency))
  return {
    id: row.id, name: row.name, place: row.place, detail: row.detail, run_id: row.run_id, run: row.run_name ? `${row.run_name}, ${row.city}` : 'the front page',
    active: row.active, is_example: row.is_example, created_at: row.created_at.toISOString(), visits: s.visits, orders: s.ours + s.fever, tickets: s.tickets,
    money: money.map(({ currency, country, stays }) => ({ currency, country, stays })), uncounted: straightToFever(row, practiceMode, s.fever > 0),
  }
}

/** run: null = every link, "front" = the ones to the front page. away: also those that were put away */
export async function linksPage(c: Ctx, o: { run: string | null; away: boolean; which?: Which }): Promise<LinksPage> {
  const { which, both } = await whichSales(c.db, c.orgId, c.config.practice, o.which)
  const [found, sold, runs, used] = await Promise.all([
    c.db.query<Row>(sql`${ROWS} where l.org_id = ${c.orgId} ${which === 'real' ? sql`and not l.is_example` : sql``}
      ${o.run === null ? sql`` : o.run === 'front' ? sql`and l.run_id is null` : sql`and l.run_id = ${o.run}`} order by l.created_at desc, l.ctid desc`),
    soldByLink(c.db, c.orgId, which === 'practice'),
    allRuns(c.db, c.orgId),
    c.db.query<{ run_id: string; fever_url: string }>(sql`select distinct on (run_id) run_id, fever_url from links
      where org_id = ${c.orgId} and run_id is not null and fever_url is not null and not is_example order by run_id, created_at desc, ctid desc`),
  ])
  return {
    rows: found.filter(r => o.away || r.active).map(r => line(r, sold(r.id), c.config.practice)), put_away: found.filter(r => !r.active).length, which, both, practice: c.config.practice,
    runs: runs.map(r => ({ id: r.id, name: r.name, city: r.city, slug: r.slug, fever_url: used.find(u => u.run_id === r.id)?.fever_url ?? null, ended: r.status === 'ended' || runState(r, c.now) === 'ended' })),
  }
}

/** the addresses of a link. direct: why the long one to fever is the one to use */
function addresses(row: Row, c: Ctx): Pick<LinkView, 'own' | 'own_long' | 'fever_page' | 'fever_long' | 'fever_site' | 'direct'> {
  return {
    own: row.own_page ? shortAddress(c.baseUrl, row.code, 'own') : null, own_long: row.own_page ? longAddress(row, 'own', c.baseUrl) : null,
    fever_page: row.fever_url ? shortAddress(c.baseUrl, row.code, 'fever') : null, fever_long: row.fever_url ? longAddress(row, 'fever', c.baseUrl) : null,
    fever_site: row.fever_url ? new URL(row.fever_url).hostname.replace(/^www\./, '') : null,
    direct: !row.fever_url ? null : row.place === 'ad' ? 'ad' : c.config.practice ? 'practice' : null,
  }
}
/** what the code of a page holds: the address the screen shows beside it */
const codeText = (a: ReturnType<typeof addresses>, page: 'own' | 'fever'): string | null => (page === 'own' ? a.own : a.direct ? a.fever_long : a.fever_page)

/** which = what the page wants to see. An example link has only invented sales, whatever is asked for */
export async function linkPage(c: Ctx, id: string, asked?: Which): Promise<LinkView> {
  const row = await rowOf(c.db, c.orgId, id)
  const { which, both } = row.is_example ? { which: 'practice' as const, both: false } : await whichSales(c.db, c.orgId, c.config.practice, asked)
  const s = (await soldByLink(c.db, c.orgId, which === 'practice'))(id), a = addresses(row, c)
  const width = (page: 'own' | 'fever') => { const text = codeText(a, page); return text ? widthInCm(text) : null }
  return { ...line(row, s, c.config.practice), by: row.by, promo: row.promo, ours: s.ours, fever: s.fever, ...a, own_cm: width('own'), fever_cm: width('fever'), not_yet: hidden(row, c.now), which, both, practice: c.config.practice }
}

/** changes what may change. The words in its address never do, because printed codes carry them */
export async function changeLink(c: Ctx, who: { orgId: string; staffId: string | null; actor: string }, id: string, change: LinkChange): Promise<void> {
  await c.db.tx(async tx => {
    // the lock the link maker takes too, so that two people cannot give away the same name or code
    await tx.run(sql`select pg_advisory_xact_lock(hashtext(${`links:${c.orgId}`}))`)
    const old = await rowOf(tx, c.orgId, id), name = change.name?.trim() ?? old.name
    if (name !== old.name && !old.is_example && await tx.one(sql`select 1 as x from links
      where org_id = ${c.orgId} and id <> ${id} and run_id is not distinct from ${old.run_id} and lower(name) = lower(${name}) and not is_example`)) {
      const taken = 'there is a link with that name already. choose another one'
      throw bad('name_taken', taken, { name: taken })
    }
    const promo = change.promo === undefined ? old.promo : await promoForLink(tx, c.orgId, id, change.promo, old.is_example), active = change.active ?? old.active
    await tx.run(sql`update links set name = ${name}, promo = ${promo}, active = ${active} where id = ${id} and org_id = ${c.orgId}`)
    if (name !== old.name || promo !== old.promo) await audit(tx, who, 'link.changed', 'link', id, { name })
    if (active !== old.active) await audit(tx, who, active ? 'link.brought_back' : 'link.put_away', 'link', id, { name })
  })
}

// ---- qr codes ----

/** Q: the code is still read when a quarter of it is dirty or torn. margin: its white border, as wide as so many of its squares */
const KIND = { errorCorrectionLevel: 'Q', margin: 4 } as const
/** how wide the code for an address has to be printed so that a phone can tell its squares apart: 0.4 mm for each, which makes 2 cm for the smallest code there is. null: the address is too long for a code */
function widthInCm(text: string): number | null {
  try { return Math.ceil(0.04 * (QRCode.create(text, KIND).modules.size + 2 * KIND.margin)) } catch { return null }
}

/** the code to print, as a picture, and a name for the file: "december-newsletter.png", "december-newsletter-fever.png" */
export async function linkCode(c: Ctx, id: string, page: 'own' | 'fever'): Promise<{ filename: string; png: Uint8Array<ArrayBuffer> }> {
  const row = await rowOf(c.db, c.orgId, id), text = codeText(addresses(row, c), page)
  if (!text) throw notFound('that link does not open that page')
  if (widthInCm(text) === null) throw bad('too_long', 'that address is too long for a qr code')
  const png = await QRCode.toBuffer(text, { ...KIND, type: 'png', width: 1200 })
  const name = row.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-|-$/g, '')
  return { filename: `${name || 'qr-code'}${page === 'fever' ? '-fever' : ''}.png`, png: new Uint8Array(png) }
}
