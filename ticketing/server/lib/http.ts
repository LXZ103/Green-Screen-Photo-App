import { z } from 'zod'
import type { Config } from '../config'
import type { Db } from '../db/index'
import { isDate } from './tz'

/** an answer that is not a success: the code is for programs, the message is for people */
export class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly fields?: Record<string, string>) { super(message) }
}
export const bad = (code: string, message: string, fields?: Record<string, string>) => new HttpError(400, code, message, fields)
export const unauthorized = (message = 'sign in first') => new HttpError(401, 'unauthorized', message)
export const forbidden = (message = 'your account cannot do that') => new HttpError(403, 'forbidden', message)
export const notFound = (message = 'not found') => new HttpError(404, 'not_found', message)
export const conflict = (code: string, message: string) => new HttpError(409, code, message)
export const tooMany = (message = 'too many tries: wait a little and try again') => new HttpError(429, 'slow_down', message)

export type Role = 'door' | 'box_office' | 'manager' | 'owner'
export const ROLE_LEVEL: Record<Role, number> = { door: 1, box_office: 2, manager: 3, owner: 4 }
/**
 * who may call a route. Every route names one; there is no default.
 * public: anyone · door, box_office, manager, owner: signed-in staff of at least that role · booth, kiosk: a device with its key
 */
export type AccessLevel = 'public' | Role | 'booth' | 'kiosk'

export interface StaffUser { id: string; org_id: string; email: string; name: string; role: Role }
export interface Device { id: string; org_id: string; kind: 'booth' | 'kiosk'; name: string; run_id: string | null }

export interface Ctx {
  req: Request
  url: URL
  params: Record<string, string>
  db: Db
  config: Config
  now: Date
  /** the visitor's address, to count tries by */
  ip: string
  /** the request comes from the computer the server runs on, and no proxy or tunnel passed it on */
  local: boolean
  /** the company this request is about: the signed-in person's, the device's, or the store's own */
  orgId: string
  staff: StaffUser | null
  device: Device | null
  /** the site's own address, for links: PUBLIC_URL, never what a request says, except on a server that answers its own computer only */
  baseUrl: string
  /** the request's JSON, checked against a shape; a wrong shape answers 400 with the fields that are wrong */
  body<T>(schema: z.ZodType<T>): Promise<T>
  query(name: string): string | undefined
  /** headers to add to the answer (cookies) */
  setHeaders: Headers
}

export type Handler = (c: Ctx) => Promise<unknown>
export interface Limit { name: string; max: number; windowSec: number }
export interface Route { method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; path: string; access: AccessLevel; limit?: Limit; handler: Handler }

export const route = (method: Route['method'], path: string, access: AccessLevel, handler: Handler, limit?: Limit): Route => ({ method, path, access, handler, limit })

export interface CompiledRoute extends Route { re: RegExp; keys: string[] }
export function compileRoutes(routes: Route[]): CompiledRoute[] {
  const seen = new Set<string>()
  return routes.map(r => {
    const keys: string[] = []
    const pattern = r.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:([a-z_]+)/g, (_m, k) => { keys.push(k); return '([^/]+)' })
    const id = `${r.method} ${pattern}`
    if (seen.has(id)) throw new Error(`two routes answer ${r.method} ${r.path}`)
    seen.add(id)
    return { ...r, re: new RegExp(`^${pattern}$`), keys }
  })
}

export function json(data: unknown, status = 200, headers?: Headers): Response {
  const h = new Headers(headers)
  h.set('content-type', 'application/json; charset=utf-8')
  h.set('cache-control', 'no-store')
  h.set('x-content-type-options', 'nosniff')
  return new Response(JSON.stringify(data), { status, headers: h })
}

/** a list to save as a file */
export const csvAnswer = (file: { filename: string; text: string }): Response => new Response(file.text, {
  headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${file.filename}"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
})

export const errorResponse = (e: HttpError, headers?: Headers) => json({ error: { code: e.code, message: e.message, ...(e.fields ? { fields: e.fields } : {}) } }, e.status, headers)

/**
 * An error the way a log may have it: what broke, and where. Not what was being written at that moment, which the built-in database hands back with
 * its errors: guests' names, addresses and personal links would stay in the log
 */
export const forLog = (e: unknown): string => {
  if (!(e instanceof Error)) return String(e)
  const { code, cause } = e as { code?: unknown; cause?: unknown }
  return [e.stack ?? e.message, code && `(${String(code)})`, cause && `because of ${forLog(cause)}`].filter(Boolean).join(' ')
}

/** in no text anybody typed: a NUL, which the database takes nowhere, and half of an emoji, which is left when a longer text is cut off in the middle of one */
const NO_TEXT = /[\0\p{Cs}]/u

export async function readBody<T>(req: Request, schema: z.ZodType<T>): Promise<T> {
  const type = req.headers.get('content-type') || ''
  // only JSON is taken: a form on another site cannot send JSON without the browser asking this server first
  if (!type.toLowerCase().startsWith('application/json')) throw new HttpError(415, 'json_only', 'send JSON')
  let raw: unknown
  try {
    const text = await req.text()
    if (text.length > 2_000_000) throw new HttpError(413, 'too_big', 'that is too much to send at once')
    raw = text ? JSON.parse(text, (key, value) => {
      if (NO_TEXT.test(key) || (typeof value === 'string' && NO_TEXT.test(value))) throw bad('bad_text', 'there is a character in that which cannot be saved: type it again')
      return value
    }) : {}
  } catch (e) {
    if (e instanceof HttpError) throw e
    throw bad('bad_json', 'that is not valid JSON')
  }
  const out = schema.safeParse(raw)
  if (!out.success) {
    const fields: Record<string, string> = {}
    for (const issue of out.error.issues) fields[issue.path.join('.') || '_'] ??= issue.message
    throw bad('invalid', 'some of that is missing or wrong', fields)
  }
  return out.data
}

/** the text behind %-codes, or undefined when they are broken */
export const decoded = (raw: string): string | undefined => { try { return decodeURIComponent(raw) } catch { return undefined } }

export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of (header || '').split(';')) {
    const i = part.indexOf('=')
    if (i <= 0) continue
    // other sites on the same domain set cookies too, and the browser sends those as well: "50%" is a fine value for one of them
    const value = part.slice(i + 1).trim()
    out[part.slice(0, i).trim()] = decoded(value) ?? value
  }
  return out
}

/** path: which addresses the browser sends it to; all of them when left out */
export function cookie(name: string, value: string, opts: { maxAgeSec: number; secure: boolean; path?: string }): string {
  return `${name}=${encodeURIComponent(value)}; Path=${opts.path ?? '/'}; HttpOnly; SameSite=Lax; Max-Age=${opts.maxAgeSec}${opts.secure ? '; Secure' : ''}`
}

/** small helpers for the shapes routes check */
export const zId = z.string().min(1).max(64)
export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use a date like 2027-01-15').refine(isDate, 'there is no such date')
export const zTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'use a time like 14:30')
export const zEmail = z.string().trim().toLowerCase().min(3).max(200).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'that does not look like an email address')
export const zName = z.string().trim().min(1, 'needed').max(120)
export const zLocale = z.enum(['en', 'es'])
export const zL = z.object({ en: z.string().max(4000), es: z.string().max(4000) })
export { z }
