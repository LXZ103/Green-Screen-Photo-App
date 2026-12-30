import type { Locale } from '../../shared/api'
import type { WaitingRow } from '../../shared/api-marketing'
import { sql, type Db } from '../db/index'
import { conflict, HttpError, notFound, type Ctx } from '../lib/http'
import { newId, newOrderToken } from '../lib/ids'
import { actorOf, audit } from './audit'
import { allRuns, isComing, publicRun, runById, runState, type RunRow } from './catalog'
import { queueEmails, sends, sendUnnoticed, sendWaiting, ticketsOnSale } from './emails'
import { makeLink, shortAddress } from './link-maker'
import { companyFacts, guestCompany } from './marketing'
import { newsWhileWaiting, ourWords, wordsOld } from './news'
import { lockRun } from './places'
import { blurred } from './ratelimit'

// Who wants to hear when tickets for a show go on sale. Each of them gets one email, when staff say so, and then the address is gone:
// from the list the moment that email is written, and from the email the moment it is sent. The row stays, so that nobody is told twice.

/** more than this many days of emails is more than anybody should wait, and what has not gone after sixty is dropped (sweepMarketing). Also in web/admin/marketing/news.tsx */
const MOST_DAYS = 14
/** somebody who is still to be told. An example has an invented address, and none is ever written to */
const WAITS = sql`w.told_at is null and w.stopped_at is null and w.email <> ''`
/** what the store sells today */
const onSale = (run: RunRow, now: Date): boolean => run.status === 'on_sale' && runState(run, now) !== 'ended'

/**
 * Somebody wants to hear when tickets go on sale. The answer is the same for a new address, one that is on the list and one that left it, so nobody can find out
 * who is on it. run: its address name · words, news: which texts were on the screen
 */
export async function joinWaiting(c: Ctx, input: { run: string; email: string; locale: Locale; words: string; news?: string }): Promise<{ ok: true }> {
  const run = await publicRun(c, input.run, { coming: true })
  if (c.device || !isComing(run, c.now)) throw notFound('there is no exhibition at that address')
  const words = await ourWords(c.db, c.orgId, 'waiting', input.words), news = input.news === undefined ? null : await ourWords(c.db, c.orgId, 'news', input.news)
  const { missing } = guestCompany(await companyFacts(c.db, c.orgId), c.config.practice)
  if (!words || news === undefined || (missing.length && !c.config.practice)) throw wordsOld()

  const email = input.email.trim().toLowerCase()
  // whoever left the list, or whose address was let go after a year, is on it again. Every other row stays as it is: a second try changes nothing, and nobody is told
  // twice about the same show. It is written either way, so that the time an answer takes says nothing
  const again = sql`w.told_at is null and (w.stopped_at is not null or w.email = '')`
  const renewed = ['email', 'locale', 'words_id', 'token', 'created_at', 'stopped_at'].map(name => sql`${sql.raw(name)} = case when ${again} then excluded.${sql.raw(name)} else w.${sql.raw(name)} end`)
  await c.db.run(sql`insert into waiting as w (id, org_id, run_id, email, email_key, locale, words_id, token, practice, created_at)
    values (${newId('wai')}, ${c.orgId}, ${run.id}, ${email}, ${await blurred(c.db, email)}, ${words.locale}, ${words.id}, ${newOrderToken()}, ${c.config.practice}, ${c.now})
    on conflict (run_id, email_key, practice) do update set ${sql.join(renewed, sql`, `)}`)
  if (news) await sendUnnoticed(c.db, c.config, () => newsWhileWaiting(c, { runId: run.id, email, words: news }))
  return { ok: true }
}

/** the waiting lists as staff see them: of every show that has one or is shown as coming soon, until it is over */
export async function waitingLists(c: Ctx): Promise<WaitingRow[]> {
  const lists = await c.db.query<{ run_id: string; waiting: number; told: number; sent: number; to_send: number }>(sql`
    select w.run_id, count(*) filter (where ${WAITS})::int as waiting, count(w.told_at)::int as told,
           count(*) filter (where m.status = 'sent')::int as sent, count(*) filter (where m.status = 'outbox' and m.send_after is not null)::int as to_send
    from waiting w left join emails m on m.order_id = w.id and m.org_id = w.org_id and m.kind = 'on_sale'
    where w.org_id = ${c.orgId} and w.practice = ${c.config.practice} group by w.run_id`)
  const pages = await c.db.query<{ run_id: string; fever_url: string }>(sql`select distinct on (run_id) run_id, fever_url from links
    where org_id = ${c.orgId} and run_id is not null and fever_url is not null and not is_example order by run_id, created_at desc, id`)
  return (await allRuns(c.db, c.orgId)).flatMap((run): WaitingRow[] => {
    const l = lists.find(x => x.run_id === run.id)
    if (runState(run, c.now) === 'ended' || !(isComing(run, c.now) || l?.waiting || l?.told)) return []
    return [{
      run_id: run.id, exhibition: run.short, city: run.city, country: run.country, on_sale: onSale(run, c.now), waiting: l?.waiting ?? 0, sent: l?.sent ?? 0, to_send: l?.to_send ?? 0,
      fever_url: pages.find(p => p.run_id === run.id)?.fever_url ?? null, a_day: c.config.email.bulkADay,
    }]
  })
}

/**
 * Tells everybody who waits for a show that tickets are on sale. Only ever because staff press a button. Two who press at the same moment send one email
 * to each person: the second finds nobody left. page: which page the button in the email opens
 */
export async function tellWaiting(c: Ctx, runId: string, input: { page: 'own' | 'fever'; fever_url?: string }): Promise<{ told: number; examples: number }> {
  const practice = c.config.practice, really = sends(c.config), a_day = c.config.email.bulkADay
  const { company, missing } = guestCompany(await companyFacts(c.db, c.orgId), practice)
  if (missing.length && !practice) throw conflict('company_missing', 'that email needs your postal address, a support email and the address of your privacy page')
  // in practice mode emails are written all the same, and stay in the list of emails
  if (!really && !practice) throw conflict('no_mail', 'this site cannot send emails yet. ask the person who runs it first.')
  if (really && !a_day) throw conflict('no_mail', 'this site is set to send no emails to waiting lists. ask the person who runs it first.')

  const done = await c.db.tx(async tx => {
    await lockRun(tx, { id: runId, org_id: c.orgId })
    const run = await runById(tx, c.orgId, runId), state = runState(run, c.now), who = run.short.toLowerCase()
    if (state === 'ended') throw conflict('ended', `${who} is over: there is nothing left to tell.`)
    if (input.page === 'own' && !onSale(run, c.now)) throw conflict('not_on_sale', `tickets for ${who} are not on sale here yet.`)
    const of = sql`w.org_id = ${c.orgId} and w.run_id = ${run.id} and w.practice = ${practice} and ${WAITS}`

    if (really) {
      const n = (await tx.one<{ before: number; now: number }>(sql`select (select count(*)::int from emails where kind = 'on_sale' and status = 'outbox' and send_after is not null) as before,
        (select count(*)::int from waiting w where ${of} and not w.is_example) as now`))!
      const days = Math.ceil((n.before + n.now) / a_day)
      if (n.now && days > MOST_DAYS) throw conflict('too_many', `that takes ${days} days. ask the person who runs this site for a bigger plan of the email service first.`)
    }
    // the address goes in the same step in which it is taken for the email
    const people = await tx.query<{ id: string; email: string; locale: Locale; token: string; is_example: boolean }>(sql`
      with waits as (select w.id, w.email, w.locale, w.token, w.is_example from waiting w where ${of} for update)
      update waiting set told_at = ${c.now}, email = '' from waits where waiting.id = waits.id returning waits.id, waits.email, waits.locale, waits.token, waits.is_example`)
    const real = people.filter(p => !p.is_example), examples = people.length - real.length
    // (for invented people alone only to refuse what is no address of a page)
    if (real.length || (examples && input.page === 'fever')) {
      const href = await linkFor(tx, c, run, input)
      const o = { show: run.name, opens: state === 'soon' ? run.starts_on : null, venue: run.venue_name, city: run.city, company, href }
      await queueEmails(tx, c.orgId, real.map(p => ({ ...ticketsOnSale(p, o, c.baseUrl, practice), order_id: p.id })))
    }
    if (people.length) await audit(tx, actorOf(c), 'waiting.told', 'run', run.id, { run: `${run.short}, ${run.city}`, people: real.length, ...(examples ? { invented: examples } : {}), page: input.page === 'own' ? 'our own' : 'fever' })
    return { told: real.length, examples }
  })
  // the first ones go out at once, behind whatever else is waiting. The daily call, or the server's own round every minute, sends the rest
  if (done.told) await sendWaiting(c.db, c.config, AbortSignal.timeout(15_000))
  return done
}

/** the short address in the email: a link of its own for each show, so that the report can say what a waiting list sold. The one from last time when it opens the same page */
async function linkFor(tx: Db, c: Ctx, run: RunRow, input: { page: 'own' | 'fever'; fever_url?: string }): Promise<string> {
  const WORDS = { source: 'waiting-list', medium: 'email', content: null }, typed = input.fever_url?.trim() ?? '', own = input.page === 'own'
  const code = async (which: string) => (await tx.one<{ code: string }>(sql`select code from links where id = ${which} and org_id = ${c.orgId}`))!.code
  const has = await tx.one<{ code: string }>(sql`select code from links where org_id = ${c.orgId} and run_id = ${run.id} and source = ${WORDS.source} and active and not is_example
    and ${own ? sql`own_page` : sql`fever_url = ${typed}`} order by created_at, id limit 1`)
  if (has) return shortAddress(c.baseUrl, has.code, input.page)
  for (let n = 1; ; n++) {
    try {
      const id = await makeLink(tx, actorOf(c), { run_id: run.id, name: n === 1 ? 'waiting list' : `waiting list ${n}`, place: 'newsletter', detail: null, opens: input.page, fever_url: own ? null : typed, promo: null }, { words: WORDS })
      return shortAddress(c.baseUrl, await code(id), input.page)
    } catch (e) {
      // staff may have made one of that name themselves, or put the last one away. It is refused before anything is written, so the transaction goes on
      if (!(e instanceof HttpError && e.code === 'name_taken')) throw e
    }
  }
}
