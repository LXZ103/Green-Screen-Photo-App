import type { ApiError } from '../../shared/api'

/** the server said no, or could not be reached. message is written for people. */
export class ApiFailure extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly fields?: Record<string, string>) { super(message) }
}

let deviceToken: string | null = null
/** a kiosk sends its key with every request */
export const setDeviceToken = (token: string | null): void => { deviceToken = token }

/** how long a request may take before the screen stops waiting for it: a little longer than the server ever takes to answer */
export const API_TIMEOUT_MS = 35_000

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response
  let data: unknown = null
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
    throw new ApiFailure(res.status, err?.code ?? 'server', err?.message ?? 'something went wrong: try again', err?.fields)
  }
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
