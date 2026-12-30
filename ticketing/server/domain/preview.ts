import type { Art } from '../../shared/api'
import { mediumDate, tl } from '../../shared/format'
import { translate, type Key } from '../../shared/i18n/index'
import type { Preview, ShareCard } from '../../shared/share'
import { sql, type Db } from '../db/index'
import { CARD_SIZE, cut, oneLine, ONLY_LOOKS, SHOP, SHOW_PAGES, signs } from '../lib/head'
import { decoded, forLog, notFound, type Ctx } from '../lib/http'
import { allRuns, isComing, isOver, runById, runState, showAt, type RunRow } from './catalog'

// What a link to a show looks like when somebody shares it: its name, its city, what it is about, when and where, and its picture. The pages get it for the programs
// that make such cards (server/node.ts, server/vercel.ts), and staff see the same in the back office.

export const SHOW_PAGE = new RegExp(SHOW_PAGES, 'i')
/** the show or the city an address is about; null when it is about something else */
export function showIn(path: string): string | null {
  const name = decoded(SHOW_PAGE.exec(path)?.[1] ?? '')
  return name && /^[a-z0-9-]+$/.test(name) ? name : null
}
/** a show's address typed off a poster with capitals in it, or put together with a slash too many: where its page is. The pages know small letters only. null: it is right as it is, or about something else */
export function tidied(url: string): string | null {
  const [path, ...query] = url.split('?'), clean = decoded(path)?.toLowerCase().replace(/\/+/g, '/')
  return clean && clean !== path && showIn(clean) ? [clean, ...query].join('?') : null
}

/** whether there is such a picture. Only who starts the server knows: the files lie beside our own, and at Vercel a list of them does */
let there = (_path: string): boolean => true
export const knowPictures = (has: (path: string) => boolean): void => { there = has }
/** the one made for this, which lies beside the show's wide picture; without it the wide one, and without that the shop's own */
function pictureOf(art: Art): Pick<Preview, 'picture' | 'size'> {
  const made = art.hero && art.hero.replace(/[^/]*$/, 'share.jpg')
  return made && there(made) ? { picture: made, size: CARD_SIZE } : art.hero && there(art.hero) ? { picture: art.hero, size: null } : { picture: SHOP.picture, size: SHOP.size }
}

const MOST_TITLE = 65, MOST_TEXT = 200, MOST_FACTS = 140
/** rows and chosen as showAt answers them. No rows: a show without a city yet, which only staff see */
export function showPreview(show: Pick<RunRow, 'name' | 'content' | 'art'>, rows: RunRow[], chosen: RunRow | null, now: Date): Preview {
  // in the language of the city, or of all its cities. A program that asks for a page does not say which one its people speak
  const locale = chosen?.locale ?? (new Set(rows.map(r => r.locale)).size === 1 ? rows[0].locale : 'en')
  const t = (key: Key, date?: string): string => translate(locale, key, date ? { date: mediumDate(date, locale) } : undefined)
  const when = (r: RunRow): string => (runState(r, now) === 'soon' ? t('run.opens', r.starts_on) : isComing(r, now) ? t('soon.badge') : t('run.until', r.ends_on))
  const live = (r: RunRow): boolean => !isOver(r, now)
  /** in the order of the store: where tickets are sold, then what is not on sale right now, and last what is only coming */
  const turn = (r: RunRow): number => (isComing(r, now) ? 2 : r.status === 'on_sale' ? 0 : 1)
  /** "Chicago until 15 May 2027 · Boston opens 1 Jun 2027", or the names alone when that gets too long */
  const cities = (list: RunRow[]): string => {
    const sorted = [...list].sort((a, b) => turn(a) - turn(b) || a.starts_on.localeCompare(b.starts_on) || a.city.localeCompare(b.city))
    const long = sorted.map(r => `${oneLine(r.city)} ${when(r)[0].toLowerCase()}${when(r).slice(1)}`).join(' · ')
    return signs(long) <= MOST_FACTS ? long : [...new Set(sorted.map(r => oneLine(r.city)))].join(' · ')
  }
  const name = oneLine(show.name), city = chosen && cut(oneLine(chosen.city), 30), over = chosen && !live(chosen)
  const others = rows.filter(r => r !== chosen && live(r)), place = chosen && oneLine(`${chosen.venue_name}, ${chosen.city}`)
  // a city says it for itself, whatever the others are
  const example = chosen ? chosen.is_example : rows.length > 0 && rows.every(r => r.is_example)
  const facts = [...(!chosen || over && others.length ? [cities(others)] : over ? [place] : [when(chosen), place]), example ? t('run.example') : ''].filter(Boolean).join(' · ')
  const end = cut(facts, MOST_FACTS), said = cut(over ? t('show.ended') : oneLine(tl(show.content.tagline, locale)), MOST_TEXT - signs(end) - 2)
  return {
    title: city ? `${cut(name, MOST_TITLE - signs(city) - 3)} · ${city}` : cut(name, MOST_TITLE),
    text: [said && !/[.!?…]["'”’»)]*$/.test(said) ? `${said}.` : said, end].filter(Boolean).join(' '), locale,
    ...pictureOf(show.art), alt: cut(name, 100),
  }
}
/** null: there is no such show, as far as guests are concerned */
export async function previewAt(db: Db, orgId: string, slug: string, now: Date): Promise<Preview | null> {
  const at = await showAt(db, orgId, slug, now)
  return at && showPreview(at.rows[0], at.rows, at.chosen, now)
}

/** a person is not kept waiting for what only the name of the tab shows. A program that has come for the card waits for a database that was asleep: with the shop's own card, the link would look like that for good */
const WAIT_MS = 1_500, CARD_WAIT_MS = 6_000
/** the card for a page, null for the shop's own. `agent`: what the one who asks says it is. It never fails and never takes long: the page has to go out whatever the database does */
export async function previewFor(path: string, agent: string | undefined, look: (slug: string) => Promise<Preview | null>): Promise<Preview | null> {
  const slug = showIn(path)
  if (!slug) return null
  let clock: NodeJS.Timeout | undefined
  const late = new Promise<null>(done => { clock = setTimeout(() => { console.error('[page] the database takes too long'); done(null) }, ONLY_LOOKS.test(agent ?? '') ? CARD_WAIT_MS : WAIT_MS) })
  try { return await Promise.race([look(slug), late]) }
  catch (e) { console.error('[page]', forLog(e)); return null }
  finally { clearTimeout(clock) }
}

/** the same card for staff: of one city, of a whole exhibition, or of the front page. One that guests may not know of yet is shown as it will look */
export async function shareCard(c: Ctx, of: { run: string | null; exhibition: string | null }): Promise<ShareCard> {
  const site = new URL(c.baseUrl).host
  if (!of.run && !of.exhibition) return { ...SHOP, site, seen: true }
  const run = of.run ? await runById(c.db, c.orgId, of.run) : null
  const show = run ?? await c.db.one<Pick<RunRow, 'slug' | 'name' | 'content' | 'art'>>(sql`select slug, name, content, art from exhibitions where org_id = ${c.orgId} and id = ${of.exhibition}`)
  if (!show) throw notFound('that exhibition does not exist')
  const seen = await previewAt(c.db, c.orgId, show.slug, c.now)
  if (seen) return { ...seen, site, seen: true }
  const cities = run ? [run] : (await allRuns(c.db, c.orgId)).filter(r => r.exhibition_id === of.exhibition)
  return { ...showPreview(show, cities, cities.length === 1 ? cities[0] : null, c.now), site, seen: false }
}
