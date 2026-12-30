import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from 'react'

// A very small router: the address bar is the state. Pages are matched with patterns like /e/:slug/book.

const listeners = new Set<() => void>()
const emit = () => listeners.forEach(l => l())

/** the store sets this (arrival.ts): the address to load as a whole page instead of moving inside the loaded one, or null to move as usual */
let whole: (from: string, to: string) => string | null = () => null
export const setWhole = (f: typeof whole): void => { whole = f }
/** the page shown now, to compare a step back or forward with */
let here = location.pathname
window.addEventListener('popstate', () => {
  const from = here
  here = location.pathname
  if (whole(from, location.pathname + location.search) === null) emit()
  else location.reload()
})

export function navigate(to: string, opts: { replace?: boolean; keepScroll?: boolean } = {}): void {
  if (to === location.pathname + location.search) return
  const load = whole(location.pathname, to)
  if (load !== null) return location[opts.replace ? 'replace' : 'assign'](load)
  history[opts.replace ? 'replaceState' : 'pushState'](opts.replace ? null : { inside: true }, '', to)
  here = location.pathname
  emit()
  if (!opts.keepScroll) window.scrollTo(0, 0)
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
/** the path and query in the address bar; the component re-renders when it changes */
export const useLocation = (): string => useSyncExternalStore(subscribe, () => location.pathname + location.search)
export const usePath = (): string => useLocation().split('?')[0]
export const useQuery = (): URLSearchParams => new URLSearchParams(useLocation().split('?')[1] ?? '')

/** matchPath('/e/:slug/book', '/e/titanic/book') → { slug: 'titanic' }. A pattern ending in /* also matches anything below it. */
export function matchPath(pattern: string, path: string): Record<string, string> | null {
  const open = pattern.endsWith('/*')
  const want = (open ? pattern.slice(0, -2) : pattern).split('/').filter(Boolean)
  const have = path.split('?')[0].split('/').filter(Boolean)
  if (have.length < want.length || (!open && have.length !== want.length)) return null
  let plain: string[]
  // a mangled address (a stray %, anywhere in it) belongs to no page: it gets "that page is not here", not an empty screen
  try { plain = have.map(decodeURIComponent) } catch { return null }
  const out: Record<string, string> = {}
  for (const [i, part] of want.entries()) {
    if (part.startsWith(':')) out[part.slice(1)] = plain[i]
    else if (part !== have[i]) return null
  }
  return out
}

/** first: something to finish before the page is left, such as telling a tracker that "book" was pressed */
export function Link({ to, first, onClick, ...rest }: { to: string; first?: () => Promise<void> } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  const click = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e)
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    if (first) void first().finally(() => navigate(to))
    else navigate(to)
  }
  return <a href={to} onClick={click} {...rest} />
}
