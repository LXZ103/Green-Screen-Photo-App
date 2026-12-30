import type { ReactElement, ReactNode } from 'react'
import { vi } from 'vitest'
import type { PublicConfig, RunCard, RunDetail, ShowCard, ShowDetail } from '../shared/api'
import type { PrivacyView } from '../shared/api-marketing'

// A browser tab small enough for these tests: an address bar, a history, storage and scripts that are written down but never loaded.
// A page load that the store asks for is not followed by itself: go() does it, so that a test sees every step.

interface Opened { url: string; how: 'assign' | 'replace' | 'reload' }
export interface Tab {
  /** opens an address as a new page load. from: the website before it */
  open: (url: string, o?: { from?: string; how?: 'navigate' | 'reload' }) => void
  /** follows the page load the store asked for */
  go: () => string
  asked: Opened[]
  /** what the store sent to our own server */
  sent: { method: string; path: string; body: unknown }[]
  /** what our server answers, by "GET /api/config", or by the whole address with its question where the answers differ */
  answers: Record<string, unknown>
  /** and with which status when it cannot: 503, 429, or 0 for no connection at all */
  status: Record<string, number>
  /** script addresses on this page */
  scripts: string[]
  address: () => string
  session: Map<string, string>
  local: Map<string, string>
  cookies: string[]
  /** steps back or forward inside the loaded page */
  pop: (path: string) => void
}

const store = (kept: Map<string, string>) => new Proxy({
  getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, String(v)) }, removeItem: (k: string) => { kept.delete(k) }, clear: () => kept.clear(),
}, { ownKeys: () => [...kept.keys()], getOwnPropertyDescriptor: (_t, k) => (kept.has(String(k)) ? { enumerable: true, configurable: true, value: kept.get(String(k)) } : undefined) })

export function newTab(host = 'shop.example'): Tab {
  const session = new Map<string, string>(), local = new Map<string, string>()
  const tab = { asked: [], sent: [], answers: {}, status: {}, scripts: [], cookies: [], session, local } as unknown as Tab
  let url = new URL(`https://${host}/`)
  tab.address = () => url.pathname + url.search + url.hash
  tab.open = (to, o = {}) => {
    vi.resetModules()
    url = new URL(to, url)
    tab.asked.length = 0
    tab.scripts.length = 0
    const pops: ((e: unknown) => void)[] = []
    const ask = (how: Opened['how']) => (next = url.href) => { tab.asked.push({ url: new URL(next, url).href, how }) }
    const location = { assign: ask('assign'), replace: ask('replace'), reload: () => ask('reload')(), get href() { return url.href }, get pathname() { return url.pathname }, get search() { return url.search }, get hash() { return url.hash }, get host() { return url.host }, get hostname() { return url.hostname }, get origin() { return url.origin } }
    const history = { state: null as unknown, pushState(s: unknown, _t: string, to?: string) { this.state = s; if (to) url = new URL(to, url) }, replaceState(s: unknown, _t: string, to?: string) { this.state = s; if (to) url = new URL(to, url) } }
    const document = {
      title: 'tickets', referrer: o.from ?? '', get cookie() { return tab.cookies.filter(c => !/Max-Age=0/.test(c)).join('; ') }, set cookie(c: string) { tab.cookies.push(c) },
      createElement: () => ({ src: '', async: false }), head: { appendChild: (s: { src: string }) => { tab.scripts.push(s.src) } },
    }
    const window = { location, history, document, scrollTo: () => undefined, addEventListener: (name: string, f: (e: unknown) => void) => { if (name === 'popstate') pops.push(f) } }
    for (const [k, v] of Object.entries({ window, location, history, document, sessionStorage: store(session), localStorage: store(local) })) vi.stubGlobal(k, v)
    vi.stubGlobal('performance', { now: () => Date.now(), getEntriesByType: () => [{ type: o.how ?? 'navigate' }] })
    vi.stubGlobal('fetch', async (path: string, init: { method: string; body?: string }) => {
      tab.sent.push({ method: init.method, path, body: init.body ? JSON.parse(init.body) : null })
      const what = `${init.method} ${path.split('?')[0]}`, status = tab.status[what] ?? 200
      if (!status) throw new TypeError('no connection')
      return new Response(JSON.stringify(status < 400 ? tab.answers[`${init.method} ${path}`] ?? tab.answers[what] ?? { ok: true } : { error: { code: 'x', message: 'not now' } }), { status, headers: { 'content-type': 'application/json' } })
    })
    tab.pop = path => { url = new URL(path, url); pops.forEach(f => f({})) }
  }
  tab.go = () => {
    const next = tab.asked.at(-1)
    if (!next) throw new Error('the store asked for no page load')
    tab.open(next.url, { how: next.how === 'reload' ? 'reload' : 'navigate' })
    return tab.address()
  }
  return tab
}

/** the screen that is held and drawn just now: what it remembers, and what waits until it stands */
let now: { slots: unknown[]; at: number; after: (() => unknown)[] } | null = null
/**
 * React for tests that draw a screen as plain html. There nothing keeps what a screen remembers from one drawing to the next, and nothing that waits until it stands ever runs.
 * For a screen that is held (below) both happen: vi.mock('react', async original => (await import('./browser')).reactThatHolds(await original()))
 */
export function reactThatHolds(real: typeof import('react')) {
  const slot = (first: () => unknown) => { const { slots } = now!, i = now!.at++; if (!(i in slots)) slots[i] = first(); return [slots, i] as const }
  const waits = (effect: typeof real.useEffect) => (run: () => void, deps?: unknown[]) => { if (now) now.after.push(run); else effect(run, deps) }
  return {
    ...real,
    useState: (first: unknown) => {
      if (!now) return real.useState(first)
      const [slots, i] = slot(() => (typeof first === 'function' ? first() : first))
      return [slots[i], (v: unknown) => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }]
    },
    useRef: (first: unknown) => { if (!now) return real.useRef(first); const [slots, i] = slot(() => ({ current: first })); return slots[i] },
    useEffect: waits(real.useEffect), useLayoutEffect: waits(real.useLayoutEffect),
  }
}
export type Part = ReactElement<Record<string, any>> & { ref?: { current: unknown } | null }
/** holds a screen from one drawing to the next. draw: draws `Held` with whatever belongs around it. What a screen changes is seen in the next drawing */
export function hold(Screen: () => ReactNode, draw: (Held: () => ReactElement) => string) {
  const slots: unknown[] = []
  let tree: ReactNode = null, after: (() => unknown)[] = []
  const Held = () => {
    const around = now   // for the words of a warning, React calls a component once more while it is being drawn
    try {
      now = { slots, at: 0, after: [] }
      tree = Screen()
      after = now.after
      return tree as ReactElement
    } finally { now = around }
  }
  const parts = (node: ReactNode = (draw(Held), tree)): Part[] =>
    Array.isArray(node) ? node.flatMap(n => parts(n)) : node && typeof node === 'object' && 'props' in node ? [node as Part, ...parts((node as Part).props.children ?? null)] : []
  return {
    draw: () => draw(Held),
    /** every element the screen itself puts on the page, from the top down */
    parts,
    /** runs what waits until the screen stands */
    stands: () => { draw(Held); for (const run of after) run() },
  }
}

const TEXT = { id: 'gw_1', text: '' }, BOTH = { en: TEXT, es: TEXT }
/** the store's settings of a company with trackers, and what this visitor answered */
export const configWith = (privacy: Partial<PrivacyView>, practice = false): PublicConfig => ({
  org: 'x', practice, mail: false, hold_minutes: 10, company: { name: 'x', postal_address: '', support_email: '', privacy_url: '' }, news: null, waiting: null,
  privacy: { answer: null, signal: false, ask: 'yes', stats: true, ads: ['Google', 'Meta'], until_no: [], kept: false, words: BOTH, choices: BOTH, ...privacy },
})

// ---- shows ----

const showCard = (cities: RunCard[]): ShowCard => { const { exhibition: slug, name, short, tagline, tint, art, is_example } = cities[0]; return { slug, name, short, tagline, tint, art, is_example, cities } }
/** cities as the front page gets them: each show once, with its own */
export const showsOf = (cities: RunCard[]): ShowCard[] => [...new Set(cities.map(c => c.exhibition))].map(slug => showCard(cities.filter(c => c.exhibition === slug)))
/** a show as its page gets it. chosen: the city its address names, or its only one */
export function showWith(all: RunDetail, cities: RunCard[] = [all], chosen: RunDetail | null = all): ShowDetail {
  const { description, highlights, ages, duration_minutes, good_to_know, faq } = all
  return { ...showCard(cities), description, highlights, ages, duration_minutes, good_to_know, faq, chosen }
}
