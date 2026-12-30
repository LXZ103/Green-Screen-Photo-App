import type { Locale } from '../../shared/api'
import type { NewsPageView, NewsPerson } from '../../shared/api-marketing'
import { sql, type Db, type Sql } from '../db/index'
import { escLike } from '../domain/admin'
import { actorOf, audit } from '../domain/audit'
import { companyFacts, guestCompany } from '../domain/marketing'
import { stopNews } from '../domain/news'
import { countedOrders } from '../domain/orders'
import { addressKey } from '../domain/ratelimit'
import { toCsv, type Cell } from '../domain/reports'
import { tellWaiting, waitingLists } from '../domain/waiting'
import { keyedHash } from '../lib/crypto'
import { csvAnswer, route, z, type Ctx, type Route } from '../lib/http'

// "news and waiting lists" in the back office. An address stands in the page and in the two files, never in the address of a page, in the activity list or in a log.

/** how many people the page shows at once: the newest, or the first that were found */
const SHOWN = 50

interface Person {
  id: string; email: string; state: NewsPerson['state']; since: Date; locale: Locale; words: string | null; token: string; is_example: boolean
  place: 'online' | 'waiting'; asked_at: Date; confirmed_at: Date | null; confirmed_by: 'order' | 'email' | null; stopped_at: Date | null; stopped_by: 'guest' | 'staff' | null
  exhibition: string | null; name: string | null; city: string | null; country: string | null
}
/**
 * The people behind the rows of the news list, one line for each address: on the list with the yes that came first, else stopped, else still to answer the email.
 * Whoever has stopped stays so until a new yes is complete. An order nobody has paid for says nothing yet. Rows of practice mode and real ones never meet
 */
const people = (c: Ctx): Sql => sql`(select distinct on (n.email_key) n.id, n.email, n.locale, n.token, n.is_example, n.place, n.asked_at, n.confirmed_at, n.confirmed_by, n.stopped_at, n.stopped_by,
    case when n.stopped_at is not null then 'stopped' when n.confirmed_at is not null then 'on' else 'waiting' end as state,
    coalesce(n.stopped_at, n.confirmed_at, n.asked_at) as since, w.body as words, e.short as exhibition, e.name, v.city, v.country
  from news n join guest_words w on w.id = n.words_id left join runs r on r.id = n.run_id left join exhibitions e on e.id = r.exhibition_id left join venues v on v.id = r.venue_id
  where n.org_id = ${c.orgId} and n.practice = ${c.config.practice}
    and (n.confirmed_at is not null or n.stopped_at is not null or n.order_id is null or exists (select 1 from orders o where o.id = n.order_id and o.status in ('paid', 'refunded')))
  order by n.email_key, case when n.stopped_at is not null then 1 when n.confirmed_at is not null then 0 else 2 end,
    case when n.stopped_at is null then n.confirmed_at end, coalesce(n.stopped_at, n.asked_at) desc, n.confirmed_at desc nulls last, n.id) p`

/** where somebody said yes, in words that go on after "on the list since …" */
function how(p: Person): string {
  const show = p.exhibition ? `${p.exhibition}, ${p.city}` : 'an exhibition'
  if (!p.confirmed_at || p.confirmed_by === 'order') return p.place === 'online' ? `while buying tickets for ${show}` : `while joining the waiting list for ${show}`
  // asked and answered in one moment: somebody who had stopped and pressed "put me back"
  if (p.asked_at.getTime() === p.confirmed_at.getTime()) return 'after stopping, on the page behind the stop link'
  return `with the button in our email, after ${p.place === 'online' ? 'buying tickets' : 'joining the waiting list'} for ${show}`
}
// (somebody who stopped before ever saying yes has agreed to nothing)
const personView = (p: Person): NewsPerson => ({
  id: p.id, email: p.email, state: p.state, since: p.since.toISOString(), how: how(p), locale: p.locale, words: p.stopped_at && !p.confirmed_at ? '' : p.words ?? '', is_example: p.is_example,
})

async function newsPage(c: Ctx, find?: string): Promise<NewsPageView> {
  const { missing } = guestCompany(await companyFacts(c.db, c.orgId), c.config.practice)
  const n = (await c.db.one<{ on_list: number; waiting: number; stopped: number }>(sql`select count(*) filter (where p.state = 'on')::int as on_list,
    count(*) filter (where p.state = 'waiting')::int as waiting, count(*) filter (where p.state = 'stopped')::int as stopped from ${people(c)}`))!
  const shown = await c.db.query<Person>(sql`select p.* from ${people(c)} ${find ? sql`where p.email like ${`%${escLike(find)}%`}` : sql``} order by p.since desc, p.id desc limit ${SHOWN}`)
  // yeses from before the words were kept. sources_since is the moment this began
  const old = await c.db.one<{ n: number }>(sql`select count(*)::int as n from orders o where o.org_id = ${c.orgId} and o.marketing and o.status in ('paid', 'refunded') ${countedOrders(c.config.practice)}
    and o.created_at < (select (value #>> '{}')::timestamptz from meta where key = 'sources_since') and not exists (select 1 from news n where n.order_id = o.id)`)
  // whole bookings that sold something, as the report counts them
  const fever = (await c.db.one<{ yes: number; of: number }>(sql`select count(*) filter (where s.news)::int as yes, count(*)::int as of from fever_orders s
    where s.org_id = ${c.orgId} and s.is_example = ${c.config.practice} and s.first_id is null and s.lines > 0 and s.news is not null`))!
  return { missing, practice: c.config.practice, on: n.on_list, waiting: n.waiting, stopped: n.stopped, old_ticks: old?.n ?? 0, fever: fever.of ? fever : null, people: shown.map(personView) }
}

// ---- the two files ----

/** "2026-12-12 14:02 UTC": as proof a moment has to mean the same everywhere */
const moment = (at: Date | null): string => (at ? `${at.toISOString().slice(0, 16).replace('T', ' ')} UTC` : '')
const download = async (c: Ctx, action: string, name: string, header: string[], rows: Cell[][]): Promise<Response> => {
  await audit(c.db, actorOf(c), action, 'news', 'list', { people: rows.length })
  return csvAnswer({ filename: `${c.config.practice ? 'practice-' : ''}${name}_${c.now.toISOString().slice(0, 10)}.csv`, text: toCsv(header, rows) })
}
const all = (c: Ctx, state: NewsPerson['state']) => c.db.query<Person>(sql`select p.* from ${people(c)} where p.state = ${state} order by p.since desc, p.id desc`)

export const adminNewsRoutes: Route[] = [
  route('GET', '/api/admin/marketing/news', 'manager', c => newsPage(c)),
  // part of an address is looked for, so it comes in the body: servers keep the addresses of pages in their logs
  route('POST', '/api/admin/marketing/news/find', 'manager', async c => newsPage(c, (await c.body(z.object({ find: z.string().trim().toLowerCase().min(3, 'type 3 letters at least').max(200) }))).find)),
  route('GET', '/api/admin/marketing/news/people.csv', 'manager', async c => download(c, 'news.downloaded', 'news-list',
    ['email', 'language', 'exhibition', 'city', 'country', 'where', 'said yes on', 'exact words', 'confirmed on', 'stop link'],
    (await all(c, 'on')).map(p => [p.email, p.locale, p.name, p.city, p.country, how(p), moment(p.asked_at), p.words, moment(p.confirmed_at), `${c.baseUrl}/n/${p.token}`]))),
  route('GET', '/api/admin/marketing/news/stopped.csv', 'manager', async c => download(c, 'news.stopped_downloaded', 'who-has-stopped',
    ['email', 'stopped on', 'by'], (await all(c, 'stopped')).map(p => [p.email, moment(p.stopped_at), p.stopped_by]))),

  /** one person, or the list from a newsletter program. Anything that is no address of ours counts as not on the list */
  route('POST', '/api/admin/marketing/news/stop', 'manager', async (c): Promise<{ stopped: number; unknown: number; waiting: string[] }> => {
    const { emails } = await c.body(z.object({ emails: z.array(z.string().max(1000)).min(1).max(500, '500 addresses at a time') }))
    const secret = await addressKey(c.db), keys = [...new Set(emails.map(e => e.trim().toLowerCase()).filter(Boolean))].map(e => keyedHash(secret, e))
    return c.db.tx(async tx => {
      const done = await stopNews(tx, c.orgId, keys, 'staff', c.now), here = (r: { practice: boolean }) => r.practice === c.config.practice
      const stopped = new Set(done.stopped.filter(here).map(r => r.email_key)), waiting = done.waiting.filter(here), all = new Set([...stopped, ...waiting.map(w => w.email_key)])
      if (all.size) await audit(tx, actorOf(c), 'news.taken_off', 'news', 'list', { people: all.size })
      return { stopped: stopped.size, unknown: keys.length - stopped.size, waiting: [...new Set(waiting.map(w => `${w.exhibition}, ${w.city}`))] }
    })
  }),

  route('GET', '/api/admin/marketing/waiting', 'manager', waitingLists),
  route('POST', '/api/admin/marketing/waiting/:run/tell', 'manager', async c =>
    tellWaiting(c, c.params.run, await c.body(z.object({ page: z.enum(['own', 'fever']), fever_url: z.string().max(4000).optional() })))),
]
