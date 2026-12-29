import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from 'react'

// A very small router: the address bar is the state. Pages are matched with patterns like /e/:slug/book.

const listeners = new Set<() => void>()
const emit = () => listeners.forEach(l => l())
window.addEventListener('popstate', emit)

export function navigate(to: string, opts: { replace?: boolean; keepScroll?: boolean } = {}): void {
  if (to === location.pathname + location.search) return
  history[opts.replace ? 'replaceState' : 'pushState'](null, '', to)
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

export function Link({ to, onClick, ...rest }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  const click = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e)
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    navigate(to)
  }
  return <a href={to} onClick={click} {...rest} />
}
