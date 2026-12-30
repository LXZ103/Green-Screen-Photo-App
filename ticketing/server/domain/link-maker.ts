import { AD_MARKS, type LinkInput, type LinkPlace } from '../../shared/api-marketing'
import { holdsAddress } from '../../shared/link-words'
import { sql, type Db } from '../db/index'
import { bad, notFound } from '../lib/http'
import { newId, randomCode } from '../lib/ids'
import { audit } from './audit'
import { plainMark } from './source'

// Making a named link, and the addresses it stands for. The words in an address never change once the link is made: printed codes carry them.

const MOST_LETTERS = 100, MOST_CAMPAIGN = 80, MOST_URL = 1000, MOST_ADDRESS = 2000

/** "Straßenbahn, März 2027!" → "stra-enbahn-marz-2027". Empty when there is no letter or digit in it that an address takes */
const word = (s: string, most = MOST_LETTERS): string =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-/, '').slice(0, most).replace(/-$/, '')

export interface LinkWords { source: string; medium: string; content: string | null }
export function wordsFor(place: LinkPlace, detail: string | null): LinkWords {
  const said = word(detail ?? '')
  switch (place) {
    case 'poster': return { source: 'poster', medium: 'print', content: said || null }
    case 'newsletter': return { source: 'newsletter', medium: 'email', content: null }
    case 'social': return { source: said || 'social', medium: 'social', content: null }
    case 'ad': return { source: said || 'ad', medium: said === 'google' ? 'cpc' : 'paid_social', content: null }
    case 'partner': return { source: said || 'partner', medium: 'referral', content: null }
    case 'other': return { source: said || 'other', medium: 'other', content: null }
  }
}
export const campaignFor = (slug: string | null, name: string): string => word(`${slug ?? 'all'}-${word(name) || 'link'}`, MOST_CAMPAIGN)

/**
 * the address of a page at fever, as staff copied it. Our server never opens it. Words and ad marks of the visit it was copied from are taken out, or every guest would
 * seem to come from there, and so is an email address: copied from a newsletter, that is the reader's own, and every guest would get to see it
 */
function feverPage(typed: string | null): string {
  const text = (typed ?? '').trim(), wrong = 'that is not a web address. it starts with https://'
  let url: URL
  try { url = new URL(text) } catch { throw bad('not_an_address', wrong, { fever_url: wrong }) }
  if (!/^https:\/\//i.test(text) || text.length > MOST_URL || url.username || url.password || !url.hostname.includes('.')) throw bad('not_an_address', wrong, { fever_url: wrong })
  const theirs = [...url.searchParams].filter(([k, v]) => /^utm_/i.test(k) || AD_MARKS.some(([name]) => name === k) || holdsAddress(k + v))
  for (const [k] of theirs) url.searchParams.delete(k)
  if (holdsAddress(url.hash)) url.hash = ''
  return url.toString()
}

/** one change of a company's links at a time, so that two people cannot give away the same name, word or code */
const oneAtATime = (tx: Db, orgId: string) => tx.run(sql`select pg_advisory_xact_lock(hashtext(${`links:${orgId}`}))`)

/**
 * a promo code as a link keeps it: trimmed, in capitals. It belongs to one link: "that code already belongs to “tram poster”". An example never keeps
 * one from a real link: it loses it, and does without when a real link has it. It need not be a code of ours: it may be one at fever.
 * linkId: the link that is being changed; null for a new one. Inside the transaction that then writes it
 */
export async function promoForLink(tx: Db, orgId: string, linkId: string | null, typed: string | null, example = false): Promise<string | null> {
  const promo = typed?.trim().toUpperCase() || null
  if (!promo) return null
  await oneAtATime(tx, orgId)
  const has = await tx.one<{ id: string; name: string; is_example: boolean }>(sql`select id, name, is_example from links where org_id = ${orgId} and promo = ${promo} and id <> ${linkId ?? ''}`)
  if (!has) return promo
  if (example) return null
  if (!has.is_example) { const taken = `that code already belongs to “${has.name}”`; throw bad('promo_taken', taken, { promo: taken }) }
  await tx.run(sql`update links set promo = null where id = ${has.id} and org_id = ${orgId}`)
  return promo
}

/** makes a link and answers its id. Inside a transaction. words: for links the app makes by itself. example: invented data, which leaves no trace in the activity list */
export async function makeLink(tx: Db, who: { orgId: string; staffId: string | null; actor: string }, input: LinkInput, o: { words?: LinkWords; example?: boolean } = {}): Promise<string> {
  const name = input.name.trim(), detail = input.detail?.trim() || null, example = o.example === true
  if (!detail && !o.words && input.place !== 'poster' && input.place !== 'newsletter') throw bad('detail_needed', 'say where people will see it', { detail: 'say where people will see it' })
  const fever_url = input.opens === 'own' ? null : feverPage(input.fever_url)
  const run = input.run_id ? await tx.one<{ slug: string }>(sql`select slug from runs where id = ${input.run_id} and org_id = ${who.orgId}`) : null
  if (run === undefined) throw notFound('that exhibition does not exist')

  await oneAtATime(tx, who.orgId)
  if (!example && await tx.one(sql`select 1 as x from links where org_id = ${who.orgId} and run_id is not distinct from ${input.run_id} and lower(name) = lower(${name}) and not is_example`)) {
    const taken = 'there is a link with that name already. choose another one'
    throw bad('name_taken', taken, { name: taken })
  }
  const promo = await promoForLink(tx, who.orgId, null, input.promo, example)
  const words = o.words ?? wordsFor(input.place, detail), first = campaignFor(run?.slug ?? null, name)
  const free = async (campaign: string) => !await tx.one(sql`select 1 as x from links where org_id = ${who.orgId} and campaign = ${campaign}`)
  let campaign = first
  for (let n = 2; !await free(campaign); n++) campaign = `${first.slice(0, MOST_CAMPAIGN - `-${n}`.length)}-${n}`

  const id = newId('lnk')
  // a code belongs to the whole database, not to one company, so another company may be writing the same one now
  while (!await tx.run(sql`insert into links (id, org_id, run_id, name, place, detail, source, medium, campaign, content, code, own_page, fever_url, promo, is_example, staff_id)
    values (${id}, ${who.orgId}, ${input.run_id}, ${name}, ${input.place}, ${detail}, ${words.source}, ${words.medium}, ${campaign}, ${words.content}, ${randomCode(6)}, ${input.opens !== 'fever'}, ${fever_url}, ${promo}, ${example}, ${who.staffId})
    on conflict (code) do nothing`)) { /* once in many million tries: another code */ }
  if (!example) await audit(tx, who, 'link.made', 'link', id, { name, place: input.place })
  return id
}

/** what an address needs to know of a link: its row, and the run's address name as it is now (null = the front page) */
export interface LinkForAddress { slug: string | null; own_page: boolean; fever_url: string | null; source: string; medium: string; campaign: string; content: string | null }
/** "https://…/go/K7QM2X", or with "/fever" */
export const shortAddress = (baseUrl: string, code: string, page: 'own' | 'fever'): string => `${baseUrl}/go/${code}${page === 'fever' ? '/fever' : ''}`
/**
 * the page with the words in it, built from our own address or from the one that is kept, never from the request: /go/ can send nobody elsewhere.
 * carry: what else the visit had in its address. Only an ad's mark goes along. Everything else stays behind, because mail tools put the reader's own address or number there
 */
export function longAddress(link: LinkForAddress, page: 'own' | 'fever', baseUrl: string, carry?: URLSearchParams): string {
  const url = new URL(page === 'fever' && link.fever_url ? link.fever_url : `${baseUrl}/${link.slug ? `e/${link.slug}` : ''}`)
  const words = { utm_source: link.source, utm_medium: link.medium, utm_campaign: link.campaign, utm_content: link.content }
  for (const [k, v] of Object.entries(words)) if (v) url.searchParams.set(k, v)
  for (const [name] of AD_MARKS) {
    const mark = carry?.get(name)
    if (!mark || !plainMark(mark)) continue
    const before = url.search
    url.searchParams.set(name, mark)
    if (url.toString().length >= MOST_ADDRESS) url.search = before
  }
  return url.toString()
}
