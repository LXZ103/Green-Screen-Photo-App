import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiFailure } from './api'

export interface Loaded<T> { data: T | undefined; error: ApiFailure | null; loading: boolean; reload: () => void; set: (value: T) => void }

/** loads something when the page opens and again whenever deps change; an answer that arrives too late is dropped */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]): Loaded<T> {
  const [state, setState] = useState<{ data: T | undefined; error: ApiFailure | null; loading: boolean }>({ data: undefined, error: null, loading: true })
  const [turn, setTurn] = useState(0)
  const latest = useRef(0)
  useEffect(() => {
    const mine = ++latest.current
    setState(s => ({ ...s, loading: true, error: null }))
    load().then(
      data => { if (mine === latest.current) setState({ data, error: null, loading: false }) },
      e => { if (mine === latest.current) setState(s => ({ data: s.data, error: e instanceof ApiFailure ? e : new ApiFailure(0, 'error', String(e?.message ?? e)), loading: false })) },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, turn])
  return { ...state, reload: useCallback(() => setTurn(t => t + 1), []), set: useCallback((data: T) => setState({ data, error: null, loading: false }), []) }
}

/** runs something when a button is pressed: says when it is busy and what went wrong */
export function useAction<A extends unknown[], R>(run: (...args: A) => Promise<R>): { run: (...args: A) => Promise<R | undefined>; busy: boolean; error: ApiFailure | null; clear: () => void } {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiFailure | null>(null)
  const going = useRef(false)
  const go = async (...args: A) => {
    if (going.current) return undefined   // a second press while the first is still going does nothing
    going.current = true; setBusy(true); setError(null)
    try { return await run(...args) }
    catch (e) { setError(e instanceof ApiFailure ? e : new ApiFailure(0, 'error', String((e as Error)?.message ?? e))); return undefined }
    finally { going.current = false; setBusy(false) }
  }
  return { run: go, busy, error, clear: () => setError(null) }
}

/** the current time, ticking; for countdowns */
export function useNow(everyMs = 1000): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), everyMs); return () => clearInterval(id) }, [everyMs])
  return now
}

export function useStored<T>(key: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => { try { const raw = localStorage.getItem(key); return raw === null ? initial : (JSON.parse(raw) as T) } catch { return initial } })
  return [value, v => { setValue(v); try { localStorage.setItem(key, JSON.stringify(v)) } catch { /* private mode: keep it for this visit only */ } }]
}
