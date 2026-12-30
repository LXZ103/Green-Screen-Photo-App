import type { PublicConfig } from '../../shared/api'
import { AD_MARKS, type ArrivalInput, type PrivacyAnswer, type VisitInput } from '../../shared/api-marketing'
import { holdsAddress, MOST_CLICK, MOST_QUERY, MOST_WORD } from '../../shared/link-words'
import { isOpenPage } from '../../shared/pages'
import { api } from '../lib/api'
import { setWhole } from '../lib/router'

// How this visitor came to the store, for as long as this page stays loaded. Nothing here is written on the device: when the visitor agrees,
// the server keeps it in a cookie of its own.
//
// While ad trackers are set up, every step that starts or ends on a page where one may run (shared/pages.ts) loads the new page as a whole. So a
// tracker's script is gone before a page with a name, a payment or a secret address starts. What would get lost that way travels along in the address:
// the words of the link after the question mark, and behind the # how the visit began. The next page takes that mark out again at once.

const MARKS = AD_MARKS.map(([name]) => name)
const WORDS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', ...MARKS]
/** what goes first when all of it is too long. The other three always fit */
const LEAST_USEFUL = ['utm_term', 'utm_content', ...[...MARKS].reverse()]
const MARK = /^#(in|straight|from=([a-z0-9._-]{1,253}))$/

/**
 * only the words of a link; everything else in the address is nobody's business. Some mail tools put the reader's email address into a word: that one goes.
 * They are as long as the server keeps them, so it refuses none. Read once more they stay as they are: a page is loaded again until its address is made of nothing else
 */
function wordsOf(search: string): string {
  const all = new URLSearchParams(search), out = new URLSearchParams()
  for (const w of WORDS) {
    const v = all.get(w)
    if (!v || holdsAddress(v)) continue
    if (!MARKS.includes(w)) out.set(w, [...v].slice(0, MOST_WORD).join(''))
    else if (v.length <= MOST_CLICK) out.set(w, v)
  }
  for (const w of LEAST_USEFUL) { if (out.toString().length <= MOST_QUERY) break; out.delete(w) }
  return out.toString()
}
/** this page's address with nothing in it but the words of a link. Trackers read the real address, so they start only where the two are the same */
export const bareAddress = (): string => { const words = wordsOf(location.search); return location.pathname + (words ? `?${words}` : '') }
/** the website before this one, without its page; null when there was none or it was our own */
function siteBefore(): string | null {
  try { const u = new URL(document.referrer); return u.host === location.host ? null : u.hostname } catch { return null }
}

const mark = MARK.exec(location.hash)
// the page before this one is ours too: it can offer the way back, as after a step inside the loaded page (router.tsx)
if (mark) history.replaceState({ ...history.state, inside: true }, '', location.pathname + location.search)
const site = mark ? mark[2] ?? null : siteBefore()
/** the page after paying gets the ad's mark in its address for the trackers. That is no new visit */
const thanks = /^\/thanks\/?$/.test(location.pathname)
let came: ArrivalInput | null = !thanks && (wordsOf(location.search) || site) ? { query: wordsOf(location.search), site } : null
/** typed in, opened from a bookmark or from an app that says nothing: a new visit without anything to go by */
const fresh = !came && !thanks && (mark ? mark[1] === 'straight' : (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'navigate')

let config: PublicConfig | null = null
/** asks the server for the store's settings once more */
let askAgain = (): void => {}
let show: { slug: string; countries: string[] } | null = null
/** does the server have it? null: it is on its way there */
let known: boolean | null = false

/** what to put behind the # so that the next page knows it is no new visit */
const begun = (): string => (fresh ? '#straight' : came?.site ? `#from=${came.site}` : '#in')
/** the same address with the words of the link in it */
function withWords(to: string): string {
  if (!came?.query) return to
  const [path, query] = to.split('?')
  const p = new URLSearchParams(query)
  for (const [k, v] of new URLSearchParams(came.query)) p.set(k, v)
  return `${path}?${p.toString()}`
}

const isShow = (path: string): boolean => /^\/e\/[^/]+\/?$/.test(path)
setWhole((from, to) => {
  // until the server has said whether there are trackers we act as if there were
  const trackers = !config || config.privacy.stats || config.privacy.ads.length > 0
  const path = to.split(/[?#]/)[0]
  // from one city of a show to the next the page stays as it is. trackers.ts asks what counts there before it tells anybody
  if (isShow(from) && isShow(path)) return null
  return trackers && path !== from && (isOpenPage(from) || isOpenPage(path)) ? withWords(to) + begun() : null
})

/** when the server could not take the visit it is asked again after so many seconds. Then this page gives up, and the next one begins anew */
const AGAIN = [5, 15, 45, 120]
let failed = 0

/**
 * hands the visit to the server when this visitor may be remembered, and forgets it when not. After a yes it is forgotten only once the server has it: a page that is left
 * before takes it along, or an order would say "straight to us"
 */
function settle(): void {
  if (!config || !came) return
  const { answer, signal, until_no } = config.privacy
  if (signal || (answer && !answer.link)) { came = null; return }
  if (known !== false || !(answer || (show && show.countries.every(c => until_no.includes(c))))) return
  known = null
  void api.post('/api/from', { ...came, run: answer ? undefined : show?.slug }).then(() => {
    known = true
    if (answer) came = null
    // it is remembered now without a yes: from here on the page asks whether that is all right, and no longer whether we may
    else if (!config?.privacy.kept) askAgain()
  }, () => {
    known = false
    if (failed < AGAIN.length) setTimeout(settle, AGAIN[failed++] * 1000)
  })
}

/** called by the shell whenever the store's settings have arrived. again: loads them once more */
export function configArrived(c: PublicConfig, again = askAgain): void { config = c; askAgain = again; settle() }
/** called by an exhibition's page: its country decides whether a link may be remembered before anybody has answered. As long as no city is chosen, each of them has to allow it */
export function showOpened(slug: string, ...countries: string[]): void { show = { slug, countries }; settle() }
/** this visitor brought something along that is worth asking about */
export const arrived = (): boolean => came !== null
/** this visit began without a link, an ad or another website */
export const straight = (): boolean => fresh
/** what goes with an order, a gift order and a group request. The server decides what it may keep of it. A visit it has not got goes along, or after a yes the order would say "straight to us" */
export const visit = (): VisitInput => ({ straight: straight(), ...(came && !known ? { arrival: came } : {}) })
/** the answer to the question, with what this visit brought along. Afterwards the store's settings are loaded again */
export async function answerPrivacy(answer: PrivacyAnswer, words: string): Promise<void> {
  await api.post('/api/privacy', { ...answer, words, ...(came ? { arrival: came } : {}) })
  known = true
  if (!answer.link) came = null
}
/** loads this page once more with the words of the link in its address and nothing else, so that a tracker which may start now sees how the visitor came */
export function loadAgain(): void {
  const to = withWords(bareAddress())
  if (to === location.pathname + location.search) location.reload()
  else location.replace(to + begun())
}
