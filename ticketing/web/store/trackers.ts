import type { OrderView, PublicConfig, RunCard } from '../../shared/api'
import { AD_MARKS, TRACKER_MAKERS, type SaleFacts, type SaleTold, type TrackersToRun } from '../../shared/api-marketing'
import { isOpenPage } from '../../shared/pages'
import { api, qs } from '../lib/api'
import { matchPath } from '../lib/router'
import { bareAddress, loadAgain } from './arrival'

// Google, Meta and TikTok. This is the only file that starts them, and it starts them once while a page loads, or when a city is chosen on the page of a show, never later:
// only on the pages in shared/pages.ts, only after a yes, and only where nothing personal can be read. They are told which exhibition was opened, that
// "book" was pressed, and each sale once. Never a name, an address, a phone number, a ticket code or the address of an order.

type Call = (...a: unknown[]) => void
interface Fbq extends Call { callMethod?: Call; queue: unknown[]; push: unknown; loaded: boolean; version: string; disablePushState: boolean }
type Queue = unknown[] & Record<string, Call>
type Ttq = Queue & {
  methods: string[]; setAndDefer: (to: Queue, name: string) => void; instance: (code: string) => Queue; load: (code: string, options?: object) => void
  _i: Record<string, unknown[]>; _t: Record<string, number>; _o: Record<string, object>
}
declare global { interface Window { dataLayer?: unknown[]; fbq?: Fbq; _fbq?: Fbq; ttq?: Ttq; TiktokAnalyticsObject?: string } }

const TTQ_METHODS = ['page', 'track', 'identify', 'instances', 'debug', 'on', 'off', 'once', 'ready', 'alias', 'group', 'enableCookie', 'disableCookie', 'holdConsent', 'revokeConsent', 'grantConsent']
/** Meta sends a long message in a way our header blocks, so a sale names ten lines at most */
const MOST_LINES = 10
const wait = (ms: number): Promise<void> => new Promise(done => setTimeout(done, ms))

/** each script this page asked for: true once it runs, false when something keeps it out */
const scripts: Promise<boolean>[] = []
function script(src: string): void {
  const s = document.createElement('script')
  scripts.push(new Promise(done => { s.onload = () => done(true); s.onerror = () => done(false) }))
  s.async = true
  s.src = src
  document.head.appendChild(s)
}

// ---- what lies in this browser ----

const SALE = 'is_sale', NO = 'is_no'
/** a key of ours that an outsider may not read: a kiosk's, a till's, an order that waits to be paid, and whatever is added one day */
const personal = (key: string): boolean => key.startsWith('is_') && ![SALE, NO, 'is_locale'].includes(key)
/** no text in it but a promo code */
const wordless = (v: unknown, field = ''): boolean =>
  typeof v === 'string' ? !v || field === 'promo' : !v || typeof v !== 'object' || Object.entries(v).every(([name, inside]) => wordless(inside, name))
/** true when an outsider may read whatever lies in this browser. A basket and a gift may stay as long as nobody has written anything into them */
function nothingPersonal(): boolean {
  try {
    return [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter(personal).every(k => /^is_(cart|gift)_/.test(k) && wordless(JSON.parse(sessionStorage.getItem(k) ?? '')))
  } catch { return false }
}

// ---- the page after paying ----

interface KeptSale extends SaleTold { sale: SaleFacts; name: string; tries: number }
function keptSale(): KeptSale | null {
  try { const s = JSON.parse(sessionStorage.getItem(SALE) ?? 'null') as KeptSale | null; return s?.sale?.order ? s : null } catch { return null }
}
function keepSale(s: KeptSale | null): boolean {
  try { if (s) sessionStorage.setItem(SALE, JSON.stringify(s)); else sessionStorage.removeItem(SALE); return true } catch { return false }
}
/** the sale this page was opened for, until it is told. Taken out of the storage before anybody is told, so a reload tells nothing */
let sale: KeptSale | null = null
if (matchPath('/thanks', location.pathname)) {
  sale = keptSale()
  keepSale(null)
  if (sale) history.replaceState({ show: sale.name }, '')
}
/** the exhibition's name for the words on /thanks; null when somebody opened that page on its own */
export const thanksFor = (): string | null => (history.state as { show?: string } | null)?.show ?? null

/**
 * An order is paid. When its buyer agreed and nobody has been told about it yet, this takes the guest to /thanks, where the trackers hear of it, and answers true.
 * In every other case the guest simply sees the tickets.
 */
export async function afterPaying(order: OrderView, config: PublicConfig): Promise<boolean> {
  const { answer, signal, stats, ads } = config.privacy
  if (config.practice || order.practice || signal || !answer || order.kind !== 'tickets' || order.channel !== 'online' || !((answer.stats && stats) || (answer.ads && ads.length))) return false
  // the server gives a sale away once, so it is only asked where /thanks may pass it on. Until then the sale waits there
  if (!nothingPersonal()) return false
  const kept = keptSale()
  if (kept?.sale.order === order.number) {
    // the last time it could not be told. Whoever steps back from /thanks wants the tickets, and nobody is sent there for ever
    if ((performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'back_forward') return false
    if (kept.tries < 3) return openThanks(kept)
    keepSale(null)
    return false
  }
  const told = api.post<SaleTold>(`/api/orders/${encodeURIComponent(order.token)}/told`).then(t => t.sale && { ...t, sale: t.sale, name: order.run.short, tries: 0 }, () => null)
  const inTime = await Promise.race([told, wait(2000).then(() => undefined)])
  // an answer that takes too long is kept until this order is opened the next time: the server does not give it twice
  if (inTime === undefined) void told.then(s => s && keepSale(s))
  return !!inTime && openThanks(inTime)
}
/** the ad's own mark stands in the address of /thanks, where its company looks for it */
function openThanks(s: KeptSale): boolean {
  if (!keepSale({ ...s, tries: s.tries + 1 })) return false
  const [mark, ...rest] = (s.click ?? '').split('=')
  location.assign(`/thanks${mark ? `?${new URLSearchParams([[mark, rest.join('=')]])}` : ''}`)
  return true
}
/** over a moment after the last script came, or was kept out */
let said: Promise<unknown> = Promise.resolve()
/** the tickets are one press away on /thanks: scripts that are still on their way get their moment to pass the sale on, and no guest waits longer than this */
export const lastWord = (): Promise<unknown> => Promise.race([running.then(() => said), wait(1500)])

// ---- starting them ----

const gtag: Call = function () {
  // google's script looks for the real "arguments"; a list made with (...a) is skipped
  // eslint-disable-next-line prefer-rest-params
  (window.dataLayer ??= []).push(arguments)
}
function startGoogle(analytics: string | undefined, ads: string | undefined): void {
  const first = analytics ?? ads
  if (!first) return
  const yes = (v: unknown) => (v ? 'granted' : 'denied')
  gtag('consent', 'default', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'denied' })
  gtag('consent', 'update', { ad_storage: yes(ads), ad_user_data: yes(ads), ad_personalization: yes(ads), analytics_storage: yes(analytics) })
  const here = new URL(location.origin + bareAddress())
  // a yes to counting alone: the number of the ad click is left out
  if (!ads) for (const [name] of AD_MARKS) here.searchParams.delete(name)
  gtag('set', { page_location: here.href, page_title: document.title, page_referrer: document.referrer, send_page_view: false, ads_data_redaction: true })
  gtag('js', new Date())
  if (analytics) gtag('config', analytics, { send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false })
  if (ads) gtag('config', ads)
  if (analytics) gtag('event', 'page_view', { send_to: analytics })
  script(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(first)}`)
}
function startMeta(id: string): void {
  // eslint-disable-next-line prefer-rest-params
  const fbq = function () { if (fbq.callMethod) fbq.callMethod.apply(fbq, arguments as unknown as unknown[]); else fbq.queue.push(arguments) } as Fbq
  // no page view of its own when the address changes
  Object.assign(fbq, { queue: [], push: fbq, loaded: true, version: '2.0', disablePushState: true })
  window.fbq = window._fbq = fbq
  fbq('set', 'autoConfig', false, id)   // before init: no clicks and no page details of its own
  fbq('init', id)
  fbq('track', 'PageView')
  script('https://connect.facebook.net/en_US/fbevents.js')
}
function startTiktok(code: string): void {
  // TikTok's own waiting line, part by part
  const ttq = [] as unknown as Ttq
  window.TiktokAnalyticsObject = 'ttq'
  window.ttq = ttq
  ttq.methods = TTQ_METHODS
  ttq.setAndDefer = (to, name) => { to[name] = (...a) => { to.push([name, ...a]) } }
  for (const m of TTQ_METHODS) ttq.setAndDefer(ttq, m)
  ttq.instance = c => { const one = (ttq._i[c] ?? []) as Queue; for (const m of TTQ_METHODS) ttq.setAndDefer(one, m); return one }
  ttq.load = (c, options) => {
    const src = 'https://analytics.tiktok.com/i18n/pixel/events.js'
    ttq._i = { ...ttq._i, [c]: Object.assign([], { _u: src }) }
    ttq._t = { ...ttq._t, [c]: Date.now() }
    ttq._o = { ...ttq._o, [c]: options ?? {} }
    script(`${src}?sdkid=${encodeURIComponent(c)}&lib=ttq`)
  }
  ttq.load(code, { historyObserver: false })   // no page view of its own when the address changes
  ttq.page()
}

/** what runs on this page, {} for nothing. Whoever has something to say waits for it: an exhibition can be there before the settings are */
let begin: (ids: TrackersToRun) => void = () => undefined
let running = new Promise<TrackersToRun>(done => { begin = done })
/** from the moment the server is asked for the ids, this page has to do with outsiders */
let live = false

/** called by the shell once, when the store's settings have arrived */
export function startTrackers(config: PublicConfig): void { settings = config; void start(config, about).then(begin, () => begin({})) }
let settings: PublicConfig | null = null
/** the exhibition whose rule counts for what runs here: the one this page was loaded for, or a city that was chosen on it since */
let about = matchPath('/e/:slug', location.pathname)?.slug
async function start(config: PublicConfig, show: string | undefined): Promise<TrackersToRun> {
  const { answer, signal } = config.privacy
  const stats = !!answer?.stats && config.privacy.stats && sale?.stats !== false
  const ads = !!answer?.ads && config.privacy.ads.length > 0 && sale?.ads !== false
  if (config.practice || signal || !(stats || ads)) {
    sale = null   // nobody may be told, today or tomorrow
    // after a no that holds, what lies here from before goes. A yes that has to be asked for again is none
    if (signal || (config.privacy.ask === 'no' && answer && !answer.stats && !answer.ads)) clear()
    return {}
  }
  if (!isOpenPage(location.pathname) || (matchPath('/thanks', location.pathname) && !sale) || !nothingPersonal()) return {}
  // an address with anything else in it is loaded once more without it: the scripts read the real address
  const odd = !['', '#content', '#exhibitions'].includes(location.hash)
  if (odd) history.replaceState(history.state, '', location.pathname + location.search)
  if (odd || bareAddress() !== location.pathname + location.search) { loadAgain(); return {} }

  live = true
  const ids = await idsFor(sale?.sale.show ?? show, sale ? [1000, 3000, 10_000] : [])
  if (!ids) { live = false; return {} }
  const mine: TrackersToRun = { ...(stats && ids.google ? { google: ids.google } : {}), ...(ads ? { google_ads: ids.google_ads, meta: ids.meta, tiktok: ids.tiktok } : {}) }
  if (!mine.google_ads && !mine.meta && !mine.tiktok) {
    // nobody here asked for the number of the ad click, and a script can read the address bar
    const p = new URLSearchParams(location.search)
    for (const [name] of AD_MARKS) p.delete(name)
    history.replaceState(history.state, '', location.pathname + (p.size ? `?${p}` : ''))
  }
  startGoogle(mine.google, mine.google_ads?.split('/')[0])
  if (mine.meta) startMeta(mine.meta)
  if (mine.tiktok) startTiktok(mine.tiktok)
  if (sale) {
    tell(mine, sale.sale)
    // it is told as soon as one of them runs. A blocker that keeps them all out would do so the next time too
    let left = scripts.length
    if (!left) sale = null
    for (const s of scripts) void s.then(runs => { left--; if (runs || !left) sale = null })
  }
  said = Promise.all(scripts).then(() => scripts.length ? wait(300) : undefined)
  live = scripts.length > 0
  return mine
}
/** what this page may start; null when the server does not say. After a sale it is asked again a few times, after so many milliseconds */
async function idsFor(run: string | undefined, again: number[]): Promise<TrackersToRun | null> {
  try { return await api.get<TrackersToRun>(`/api/trackers${qs({ run })}`) } catch {
    if (!again.length) return null
    await wait(again[0])
    return idsFor(run, again.slice(1))
  }
}

// ---- a page that is left ----

// With the back button a page comes back alive as it was, its trackers too. By then a name can lie in this tab, or the key of an order that waits to be paid,
// or the visitor has said no. So a page with trackers on it that comes back is shut before any of them can act, and loaded again.

/** nothing goes from this page to an outsider any more, whatever its scripts still try */
function shut(): void {
  const m = document.createElement('meta')
  m.httpEquiv = 'content-security-policy'
  m.content = "script-src 'self'; img-src 'self' data: blob:; connect-src 'self'; frame-src 'none'"
  document.head.appendChild(m)
}
let away = false
window.addEventListener('pagehide', e => {
  away = (e as PageTransitionEvent).persisted
  if (sale) keepSale(sale)   // it was not told yet: this order's page brings it here again
}, true)
function back(e: Event): void {
  // (chrome says "resume" before anything else, while the page still counts as hidden)
  const shown = e.type === 'pageshow', again = shown ? (e as PageTransitionEvent).persisted : away && (e.type === 'resume' || document.visibilityState !== 'hidden')
  if (shown) away = false
  if (!again || !(live || sale)) return
  e.stopImmediatePropagation()
  shut()
  if (shown) location.reload()
}
// browsers do not agree on which of them comes first
for (const what of ['resume', 'visibilitychange', 'pageshow']) window.addEventListener(what, back, true)
// in another tab somebody pressed no, set up a kiosk or opened a till
window.addEventListener('storage', e => { if (live && e.key && e.newValue && (e.key === NO || personal(e.key))) { shut(); location.reload() } })

// ---- what they are told ----

function tell(ids: TrackersToRun, s: SaleFacts): void {
  const value = Number(s.value), currency = s.currency, lines = s.items.slice(0, MOST_LINES)
  if (ids.google) {
    gtag('event', 'purchase', {
      send_to: ids.google, transaction_id: s.order, value, tax: Number(s.tax), currency, ...(s.promo ? { coupon: s.promo } : {}),
      items: s.items.map(i => ({ item_id: i.id, item_name: i.name, item_category: i.kind, price: Number(i.price), quantity: i.qty })),
    })
  }
  if (ids.google_ads) gtag('event', 'conversion', { send_to: ids.google_ads, transaction_id: s.order, value, currency })
  if (ids.meta) {
    window.fbq?.('track', 'Purchase', {
      value, currency, content_type: 'product', content_ids: lines.map(i => i.id), contents: lines.map(i => ({ id: i.id, quantity: i.qty })), num_items: s.items.reduce((n, i) => n + i.qty, 0),
    }, { eventID: s.order })
  }
  if (ids.tiktok) {
    window.ttq?.track('Purchase', {
      value, currency, content_type: 'product', contents: lines.map(i => ({ content_id: i.id, content_name: i.name, content_category: i.kind, price: Number(i.price), quantity: i.qty })),
    }, { event_id: s.order })
  }
}
/** all that a tracker hears about a show */
type Seen = Pick<RunCard, 'slug' | 'name'>
const elsewhere = new Map<string, Promise<TrackersToRun>>()
/** who may hear of a city that is chosen on this page */
async function listening(slug: string): Promise<TrackersToRun> {
  let asked = running, ids = await asked
  while (asked !== running) ids = await (asked = running)   // another city was chosen in the meantime, and they start only once
  if (slug === about) return ids
  // nothing runs here, perhaps because one of the show's other cities does not allow it. From now on only the chosen one counts
  if (!Object.values(ids).some(Boolean)) {
    if (!settings) return ids
    about = slug
    return running = start(settings, slug).catch(() => ({}))
  }
  // whoever runs already hears of it only if they count there too
  if (!elsewhere.has(slug)) elsewhere.set(slug, idsFor(slug, []).then(there => there ?? {}))
  const there = await elsewhere.get(slug)!
  return Object.fromEntries(TRACKER_MAKERS.filter(m => ids[m] && ids[m] === there[m]).map(m => [m, ids[m]]))
}
function step(ids: TrackersToRun, run: Seen, google: string, others: string): void {
  if (ids.google) { gtag('set', { page_title: document.title }); gtag('event', google, { send_to: ids.google, items: [{ item_id: run.slug, item_name: run.name }] }) }
  if (ids.meta) window.fbq?.('track', others, { content_type: 'product', content_ids: [run.slug] })
  if (ids.tiktok) window.ttq?.track(others, { content_type: 'product', contents: [{ content_id: run.slug, content_name: run.name }] })
}
/** an exhibition's page is shown. Called by that page once for each city that is chosen on it, when it is there */
export const showSeen = (run: Seen): void => { void listening(run.slug).then(ids => step(ids, run, 'view_item', 'ViewContent')) }
/** "book" was pressed: a moment for the scripts to say so, then the page may go. No wait at all when nothing runs */
export async function bookPressed(run: Seen): Promise<void> {
  const ids = await Promise.race([listening(run.slug), wait(50).then((): TrackersToRun => ({}))])
  if (!Object.values(ids).some(Boolean)) return
  step(ids, run, 'begin_checkout', 'InitiateCheckout')
  await wait(300)
}

// ---- a no after a yes ----

const THEIRS = /^(_ga|_ga_.+|_gcl_.+|_gac_.+|_fbp|_fbc|_fbleid|_ttp|_tt_enable_cookie|ttcsid|ttcsid_.*|ttclid)$/
/** takes away what the makers left on this address: their cookies, and everything in the storage that is not ours */
function clear(): void {
  const parts = location.hostname.split('.')
  // they put them on the widest address that the browser allows, so every one is tried
  const wide = parts.map((_, i) => parts.slice(i).join('.')).filter(d => d.includes('.')).map(d => `; Domain=.${d}`)
  for (const name of document.cookie.split('; ').map(c => c.split('=')[0]).filter(n => THEIRS.test(n))) {
    for (const domain of ['', ...wide]) document.cookie = `${name}=; Max-Age=0; Path=/${domain}`
  }
  try { for (const kept of [localStorage, sessionStorage]) for (const k of Object.keys(kept)) if (!k.startsWith('is_')) kept.removeItem(k) } catch { /* no storage: nothing was kept */ }
}
/** a no after a yes, here and in every other tab. This page is loaded again afterwards, so nothing keeps running */
export function forgetTrackers(): void {
  clear()
  keepSale(null)
  try { localStorage.setItem(NO, '1'); localStorage.removeItem(NO) } catch { /* no storage: then no tab hears of it */ }
}
