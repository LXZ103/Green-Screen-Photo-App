import { useState } from 'react'
import { api, ApiFailure } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Button, useToast } from '../../ui/kit'

// What a run sells is kept in short lists: ticket types, add-ons, programmes, promo codes.
// Each list is loaded once and then changed in place, so switching one thing on or off never reloads the page.

export interface Items<T extends { id: string }> {
  data: T[] | undefined
  error: ApiFailure | null
  reload: () => void
  /** puts a saved thing into the list: in its place when it is already there, at the end when it is new */
  put: (item: T) => void
  /** saves one thing with a change, and says so when the server refuses */
  change: (item: T, change: Partial<T>) => Promise<void>
  /** moves one thing up or down and keeps the new order */
  move: (item: T, by: -1 | 1) => Promise<void>
  /** the id of the thing being saved right now */
  busy: string | null
}

export function useItems<T extends { id: string }>(path: string, sort?: { path: string; what: 'ticket_types' | 'addons' }): Items<T> {
  const list = useLoad(() => api.get<T[]>(path), [path])
  const [busy, setBusy] = useState<string | null>(null)
  const toast = useToast()
  const rows = list.data ?? []
  const put = (item: T) => list.set(rows.some(x => x.id === item.id) ? rows.map(x => (x.id === item.id ? item : x)) : [...rows, item])
  return {
    data: list.data, error: list.error, reload: list.reload, put, busy,
    async change(item, change) {
      setBusy(item.id)
      try { put(await api.put<T>(`${path}/${item.id}`, { ...item, ...change })) }
      catch (e) { toast(e instanceof ApiFailure ? e.message : 'that could not be saved', true) }
      finally { setBusy(null) }
    },
    async move(item, by) {
      if (!sort) return
      const from = rows.findIndex(x => x.id === item.id)
      const to = from + by
      if (from < 0 || to < 0 || to >= rows.length) return
      const next = [...rows]
      next.splice(to, 0, next.splice(from, 1)[0])
      list.set(next)
      try { await api.post(sort.path, { what: sort.what, ids: next.map(x => x.id) }) }
      catch (e) { toast(e instanceof ApiFailure ? e.message : 'the order could not be saved', true); list.reload() }
    },
  }
}

/** the two arrows that move a row up or down */
export function Mover({ first, last, onMove, name }: { first: boolean; last: boolean; onMove: (by: -1 | 1) => void; name: string }) {
  return (
    <span className="bo-mover">
      <Button size="small" variant="ghost" icon="chevron-down" className="bo-flip" aria-label={`move ${name} up`} disabled={first} onClick={() => onMove(-1)} />
      <Button size="small" variant="ghost" icon="chevron-down" aria-label={`move ${name} down`} disabled={last} onClick={() => onMove(1)} />
    </span>
  )
}
