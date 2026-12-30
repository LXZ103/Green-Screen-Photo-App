import type { Locale } from '../../shared/api'
import type { NewsTokenView } from '../../shared/api-marketing'
import { sql, type Db } from '../db/index'
import { bad, notFound, type Ctx } from '../lib/http'
import { newId, newOrderToken } from '../lib/ids'
import { newsConfirm, queueEmail } from './emails'
import { companyFacts, guestCompany } from './marketing'
import { blurred, mayWriteTo } from './ratelimit'

// The news list. A row is one yes, or one question that is still open, and never a person: an address is on the list while it has a row that
// was confirmed and not stopped. Which words were said yes to, where and when stays with each row, as proof. What was said in practice mode
// and what is real never count for each other. Only a stop holds for everything, because nobody who has stopped may hear from us again.

interface NewsRow {
  id: string; org_id: string; email: string; email_key: string; locale: Locale; run_id: string | null; order_id: string | null; place: 'online' | 'waiting'
  words_id: string; token: string; practice: boolean; confirmed_at: Date | null; stopped_at: Date | null
}

const small = (email: string): string => email.trim().toLowerCase()
/** where a tick alone is no proof that the address belongs to whoever typed it: there an email asks first */
const asksFirst = (country: string): boolean => country === 'DE'

/** one after the other for an address, or a stop and a yes of the same moment would miss each other. Always in the same order: two lists of addresses could wait for each other */
const oneAtATime = (tx: Db, orgId: string, keys: string[]) => tx.run(sql`select pg_advisory_xact_lock(h) from (
  select distinct hashtext(${`news:${orgId}:`} || k) as h from (values ${sql.rows(keys.map(k => [k]))}) as t(k) order by h) x`)

export interface OurWords { id: string; locale: Locale }
/** one of the texts we have shown for this purpose, and its language; undefined when these words were never ours */
export const ourWords = (db: Db, orgId: string, kind: 'news' | 'waiting', id: string) =>
  db.one<OurWords>(sql`select id, locale from guest_words where id = ${id} and org_id = ${orgId} and kind = ${kind}`)
/** the words that come back are none of ours, or may not be shown any more: the browser holds an old page */
export const wordsOld = () => bad('words_old', 'this page is no longer up to date: load it again and try once more')

// ---- getting onto the list ----

/** a buyer ticked the news box. In the transaction that makes the order; wordsId is one of our own texts */
export async function newsWithOrder(tx: Db, o: { orgId: string; orderId: string; runId: string; email: string; locale: Locale; wordsId: string; practice: boolean }): Promise<void> {
  const email = small(o.email), words = await ourWords(tx, o.orgId, 'news', o.wordsId)
  const order = await tx.one<{ total: number; held_from: string | null; country: string }>(sql`select o.total, o.held_from, v.country
    from orders o join runs r on r.id = o.run_id join venues v on v.id = r.venue_id where o.id = ${o.orderId} and o.org_id = ${o.orgId} and o.channel = 'online'`)
  if (!order || !words) return
  // an order nobody pays for can be had in anybody's name, and there the question goes out by email: only so many people a day from one visitor
  if (((asksFirst(order.country) && o.practice) || order.total === 0) && order.held_from && !await mayWriteTo(tx, `news:${order.held_from}`, email)) return
  await tx.run(sql`insert into news (id, org_id, email, email_key, locale, run_id, order_id, place, words_id, token, practice)
    values (${newId('nws')}, ${o.orgId}, ${email}, ${await blurred(tx, email)}, ${words.locale}, ${o.runId}, ${o.orderId}, 'online', ${words.id}, ${newOrderToken()}, ${o.practice})`)
}

/** the order is paid: the yes counts, or, where a tick is not enough, the buyer is asked by email. In the transaction that settles it, which may be run again */
export async function newsPaid(tx: Db, orderId: string, o: { baseUrl: string; practice: boolean; now: Date }): Promise<void> {
  const row = await tx.one<NewsRow & { country: string; total: number }>(sql`select n.*, v.country, o.total from news n join orders o on o.id = n.order_id join runs r on r.id = o.run_id join venues v on v.id = r.venue_id
    where n.order_id = ${orderId} and n.confirmed_at is null and n.stopped_at is null`)
  if (!row) return
  await oneAtATime(tx, row.org_id, [row.email_key])
  const asks = asksFirst(row.country) || row.total === 0
  // whoever stopped the news between ordering and paying meant this order's tick too
  const open = await tx.run(sql`update news set practice = ${o.practice} ${asks ? sql`` : sql`, confirmed_at = ${o.now}, confirmed_by = 'order'`}
    where id = ${row.id} and confirmed_at is null and stopped_at is null`)
  if (open && asks && await mayAsk(tx, { ...row, practice: o.practice }, o.practice || row.total === 0)) await ask(tx, row, o)
}

/**
 * Staff corrected a mistyped address on a paid order: the yes was the buyer's, so it goes along to the right address, and the wrong one, which may be somebody else's, is off
 * the list. A question that is still open is asked again there, behind a new link: the old one lies in a stranger's mailbox. In the transaction that corrects the order
 */
export async function newsFollows(tx: Db, order: { id: string; total: number }, address: string, o: { baseUrl: string; practice: boolean; now: Date }): Promise<void> {
  const email = small(address), key = await blurred(tx, email)
  // (whoever pressed yes in an email has that very address, and keeps it)
  const moves = sql`stopped_at is null and (confirmed_at is null or confirmed_by = 'order')`
  const row = await tx.one<NewsRow & { asked_at: Date }>(sql`select * from news where order_id = ${order.id} and email_key <> ${key} and ${moves}`)
  if (!row) return
  await oneAtATime(tx, row.org_id, [row.email_key, key])
  // whoever has the right address and stopped the news since this order meant its tick too
  const stop = await tx.one<{ stopped_at: Date; stopped_by: string }>(sql`select stopped_at, stopped_by from news where org_id = ${row.org_id} and email_key = ${key} and stopped_at > ${row.asked_at} order by stopped_at desc limit 1`)
  const open = !row.confirmed_at, asks = open && !stop && await mayAsk(tx, { ...row, email_key: key }, row.practice || order.total === 0), token = open ? newOrderToken() : row.token
  if (!await tx.run(sql`update news set email = ${email}, email_key = ${key}, token = ${token}, asked_at = ${open ? o.now : row.asked_at}, stopped_at = ${stop?.stopped_at ?? null}, stopped_by = ${stop?.stopped_by ?? null}
    where id = ${row.id} and ${moves}`)) return
  if (open) await tx.run(sql`delete from emails where org_id = ${row.org_id} and kind = 'news_confirm' and order_id = ${row.id} and status <> 'sent'`)
  if (asks) await ask(tx, { ...row, email, token }, { baseUrl: o.baseUrl, practice: o.practice || row.practice })
}

/** somebody who wants to hear when tickets go on sale ticked the news box as well. Nobody knows yet whose address that is, so an email asks. Says nothing about what it did */
export async function newsWhileWaiting(c: Ctx, o: { runId: string; email: string; words: OurWords }): Promise<void> {
  if (!await mayWriteTo(c.db, `news:${await blurred(c.db, c.ip)}`, o.email)) return
  const email = small(o.email), row = { id: newId('nws'), org_id: c.orgId, email, email_key: await blurred(c.db, email), locale: o.words.locale, token: newOrderToken(), practice: c.config.practice }
  await c.db.tx(async tx => {
    await oneAtATime(tx, row.org_id, [row.email_key])
    if (!await mayAsk(tx, row, true)) return
    await tx.run(sql`insert into news (id, org_id, email, email_key, locale, run_id, place, words_id, token, practice, asked_at)
      values (${row.id}, ${row.org_id}, ${email}, ${row.email_key}, ${row.locale}, ${o.runId}, 'waiting', ${o.words.id}, ${row.token}, ${row.practice}, ${c.now})`)
    await ask(tx, row, { baseUrl: c.baseUrl, practice: row.practice })
  })
}

/**
 * whether the question may go to this address: not when it is on the list, and not while an earlier question is open.
 * typed: anybody can cause this email for nothing, so somebody who has stopped is not asked either
 */
async function mayAsk(tx: Db, row: Pick<NewsRow, 'id' | 'org_id' | 'email_key' | 'practice'>, typed: boolean): Promise<boolean> {
  const has = await tx.one<{ is_on: boolean; asked: boolean; stopped: boolean }>(sql`
    select coalesce(bool_or(n.practice = ${row.practice} and n.confirmed_at is not null and n.stopped_at is null), false) as is_on,
           coalesce(bool_or(n.practice = ${row.practice} and n.confirmed_at is null and n.stopped_at is null
             and exists (select 1 from emails m where m.org_id = n.org_id and m.order_id = n.id and m.kind = 'news_confirm' and m.status <> 'failed')), false) as asked,
           coalesce(bool_or(n.stopped_at is not null), false) as stopped
    from news n where n.org_id = ${row.org_id} and n.email_key = ${row.email_key}`)
  return !has!.is_on && !has!.asked && !(typed && has!.stopped)
}
async function ask(tx: Db, row: Pick<NewsRow, 'id' | 'org_id' | 'email' | 'locale' | 'token'>, o: { baseUrl: string; practice: boolean }): Promise<void> {
  const { company, missing } = guestCompany(await companyFacts(tx, row.org_id), o.practice)
  if (missing.length && !o.practice) return   // (no such email without a postal address under it. The row stays open and goes after 30 days)
  await queueEmail(tx, row.org_id, { ...newsConfirm(row, company, o.baseUrl, o.practice), order_id: row.id })
}

/** the token with which the buyer of this order can stop the news; undefined when he or she is not on the list. Another yes of the same address is nobody's business here: anybody can order in anybody's name */
export async function newsOfOrder(db: Db, order: { id: string; org_id: string }): Promise<string | undefined> {
  return (await db.one<{ token: string }>(sql`select token from news where order_id = ${order.id} and org_id = ${order.org_id} and confirmed_at is not null and stopped_at is null limit 1`))?.token
}

// ---- the page behind the links in emails ----

type Found = { kind: 'news'; row: NewsRow } | { kind: 'waiting'; row: { id: string; email_key: string; locale: Locale } }
async function byToken(c: Ctx, token: string): Promise<Found> {
  const news = await c.db.one<NewsRow>(sql`select * from news where token = ${token} and org_id = ${c.orgId}`)
  if (news) return { kind: 'news', row: news }
  const waiting = await c.db.one<{ id: string; email_key: string; locale: Locale }>(sql`select id, email_key, locale from waiting where token = ${token} and org_id = ${c.orgId}`)
  if (!waiting) throw notFound('this link does not work any more')
  return { kind: 'waiting', row: waiting }
}
/** practice: only what was said in that mode; left out, any yes */
const isOn = async (db: Db, orgId: string, key: string, practice?: boolean): Promise<boolean> =>
  !!await db.one(sql`select 1 as x from news where org_id = ${orgId} and email_key = ${key} and confirmed_at is not null and stopped_at is null ${practice === undefined ? sql`` : sql`and practice = ${practice}`} limit 1`)

/**
 * What the page behind a link shows. Looking changes nothing: mail programs open links on their own.
 * It is about the address and not about one row, so that the link in an old email still stops what came after it. Practice or not makes no difference to a stop
 */
export async function newsByToken(c: Ctx, token: string): Promise<NewsTokenView> {
  const { kind, row } = await byToken(c, token), company = (await companyFacts(c.db, c.orgId)).name
  if (kind === 'news') {
    const state = !row.confirmed_at && !row.stopped_at ? 'ask' : await isOn(c.db, c.orgId, row.email_key) ? 'on' : 'stopped'
    return { kind, company, state, show: null, locale: row.locale }
  }
  // the email about one exhibition may have gone while the same address still waits for another one
  const shows = await c.db.query<{ id: string; name: string }>(sql`select w.id, e.name || ' (' || v.city || ')' as name from waiting w join runs r on r.id = w.run_id join exhibitions e on e.id = r.exhibition_id join venues v on v.id = r.venue_id
    where w.org_id = ${c.orgId} and w.email_key = ${row.email_key} and w.stopped_at is null and ((w.told_at is null and w.email <> '')
      or exists (select 1 from emails m where m.org_id = w.org_id and m.kind = 'on_sale' and m.order_id = w.id and m.status = 'outbox' and m.send_after is not null)) order by w.id = ${row.id} desc, w.created_at, w.id`)
  if (!shows.length && await isOn(c.db, c.orgId, row.email_key)) return { kind: 'news', company, state: 'on', show: null, locale: row.locale }
  return { kind, company, state: shows.length ? 'on' : 'stopped', show: shows.length ? [...new Set(shows.map(s => s.name))].join(', ') : null, locale: row.locale }
}

/** a press on that page */
export async function answerNews(c: Ctx, token: string, input: { yes: true; words: string } | { yes: false }): Promise<NewsTokenView> {
  const { kind, row } = await byToken(c, token)
  if (!input.yes) await c.db.tx(tx => stopNews(tx, c.orgId, [row.email_key], 'guest', c.now))
  else if (kind === 'news') {
    const words = await ourWords(c.db, c.orgId, 'news', input.words), { missing } = guestCompany(await companyFacts(c.db, c.orgId), c.config.practice)
    if (!words || (missing.length && !c.config.practice)) throw wordsOld()
    await c.db.tx(async tx => {
      await oneAtATime(tx, c.orgId, [row.email_key])
      // the words that count are the ones beside the button, not those of the day the question was asked
      if (await tx.run(sql`update news set confirmed_at = ${c.now}, confirmed_by = 'email', words_id = ${words.id}, locale = ${words.locale} where id = ${row.id} and confirmed_at is null and stopped_at is null`)) return
      if (await isOn(tx, c.orgId, row.email_key, row.practice)) return
      // back after a stop: a new yes. The old one stays as it was, stopped
      await tx.run(sql`insert into news (id, org_id, email, email_key, locale, run_id, order_id, place, words_id, token, practice, is_example, asked_at, confirmed_at, confirmed_by)
        select ${newId('nws')}, org_id, email, email_key, ${words.locale}, run_id, order_id, place, ${words.id}, ${newOrderToken()}, practice, is_example, ${c.now}, ${c.now}, 'email' from news where id = ${row.id}`)
    })
  }
  return newsByToken(c, token)
}

// ---- stopping ----

interface Off { email_key: string; practice: boolean }
/**
 * Takes addresses off: every yes and every open question of each, and all waiting lists. In whichever mode they came there, so that a link always works.
 * An email that was written to them because of it and has not gone yet goes too. keys: the hashed addresses.
 * Answers the rows that were stopped, one or more for an address, and the exhibitions whose waiting list was left
 */
export async function stopNews(tx: Db, orgId: string, keys: string[], by: 'guest' | 'staff', now: Date): Promise<{ stopped: Off[]; waiting: (Off & { exhibition: string; city: string })[] }> {
  if (!keys.length) return { stopped: [], waiting: [] }
  await oneAtATime(tx, orgId, keys)
  const stopped = await tx.query<Off & { id: string }>(sql`update news set stopped_at = ${now}, stopped_by = ${by}
    where org_id = ${orgId} and email_key in ${sql.in(keys)} and stopped_at is null returning id, email_key, practice`)
  if (stopped.length) await tx.run(sql`delete from emails where org_id = ${orgId} and kind = 'news_confirm' and status <> 'sent' and order_id in ${sql.in(stopped.map(r => r.id))}`)

  const lists = await tx.query<Off & { id: string; email: string; told_at: Date | null; exhibition: string; city: string }>(sql`select w.id, w.email, w.email_key, w.practice, w.told_at, e.short as exhibition, v.city
    from waiting w join runs r on r.id = w.run_id join exhibitions e on e.id = r.exhibition_id join venues v on v.id = r.venue_id
    where w.org_id = ${orgId} and w.email_key in ${sql.in(keys)} and w.stopped_at is null order by e.short, v.city, w.id for update of w`)
  if (!lists.length) return { stopped, waiting: [] }
  const unsent = await tx.query<{ order_id: string }>(sql`delete from emails where org_id = ${orgId} and kind = 'on_sale' and status <> 'sent' and order_id in ${sql.in(lists.map(l => l.id))} returning order_id`)
  const left = lists.filter(l => (l.told_at ? unsent.some(m => m.order_id === l.id) : l.email !== ''))
  // told_at goes with the email that never went: whoever asks again later is told after all
  if (left.length) await tx.run(sql`update waiting set stopped_at = ${now}, told_at = null, email = '' where id in ${sql.in(left.map(l => l.id))}`)
  return { stopped, waiting: left }
}
