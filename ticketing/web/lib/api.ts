import type { ApiError } from '../../shared/api'

/** the server said no, or could not be reached. message is written for people. */
export class ApiFailure extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly fields?: Record<string, string>) { super(message) }
}

let deviceToken: string | null = null
/** a kiosk sends its key with every request */
export const setDeviceToken = (token: string | null): void => { deviceToken = token }

/** tells the pages of staff 'gone' when the server says that nobody is signed in any more, and 'back' when the same person is again (session.tsx) */
export const staffSession = new EventTarget()
/** goes up with every sign-in: the answer to something that was asked before it says nothing about now */
let signIns = 0

/** how long a request may take before the screen stops waiting for it: a little longer than the server ever takes to answer */
export const API_TIMEOUT_MS = 35_000

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response
  let data: unknown = null
  const before = signIns
  // a request that never comes back (a train tunnel, a venue's wifi dropping) must not leave the screen waiting for ever
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), API_TIMEOUT_MS)
  try {
    res = await fetch(path, {
      method, credentials: 'same-origin', signal: stop.signal,
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(deviceToken ? { authorization: `Bearer ${deviceToken}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const type = res.headers.get('content-type') || ''
    data = type.includes('json') ? await res.json().catch(() => null) : null
    if (stop.signal.aborted) throw new Error('stopped while the answer was still arriving')
  } catch {
    if (stop.signal.aborted) throw new ApiFailure(0, 'timeout', 'that took too long: check the connection and try again')
    throw new ApiFailure(0, 'offline', 'no connection: check the internet and try again')
  } finally {
    clearTimeout(timer)
  }
  if (!res.ok) {
    const err = (data as ApiError | null)?.error
    // a kiosk has a key instead of a session, and a wrong password ends nothing. The words are read once the person is signed in again
    if (res.status === 401 && !deviceToken && path !== '/api/auth/login') {
      if (before === signIns) staffSession.dispatchEvent(new Event('gone'))
      throw new ApiFailure(401, 'signed_out', 'you were signed out, so that was not done. try it again')
    }
    throw new ApiFailure(res.status, err?.code ?? 'server', err?.message ?? 'something went wrong: try again', err?.fields)
  }
  if (path === '/api/auth/login') signIns++
  return data as T
}

export const api = {
  get: <T>(path: string) => call<T>('GET', path),
  post: <T>(path: string, body: unknown = {}) => call<T>('POST', path, body),
  put: <T>(path: string, body: unknown = {}) => call<T>('PUT', path, body),
  patch: <T>(path: string, body: unknown = {}) => call<T>('PATCH', path, body),
  del: <T>(path: string) => call<T>('DELETE', path),
}

/** a query string from the values that are set */
export const qs = (params: Record<string, string | number | boolean | null | undefined>): string => {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v))
  const s = p.toString()
  return s ? `?${s}` : ''
}
