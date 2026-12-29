// The booth's side of the conversation with the ticketing server (imagination station).
// The address rule, the reading of answers and the words for staff are in @shared/tickets; this file only does the asking.
import { randomUUID } from 'node:crypto'
import {
  normalizeTicketCode, parseLookup, parsePing, parseRedemption, parseUnredeemed, ticketsAddress, ticketsFailureOf, ticketsMessage,
  type TicketLookup, type TicketRedemption, type TicketsAction, type TicketsFailure, type TicketsPing, type TicketUnredeemed
} from '@shared/tickets'
import type { TicketsSettings } from '@shared/types'

/** a guest is standing at the counter: after this long the booth says it cannot reach tickets */
export const TICKETS_TIMEOUT_MS = 8000

/** What went wrong: `message` is already the plain words for the screen, `kind` is for code that wants to tell cases apart. */
export class TicketsError extends Error {
  constructor(readonly kind: TicketsFailure, readonly doing: TicketsAction, detail?: string) {
    super(ticketsMessage(kind, { doing, detail }))
    this.name = 'TicketsError'
  }
}

export type TicketsFetch = (input: string, init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal; redirect: 'manual' }) => Promise<{
  ok: boolean; status: number; headers: { get(n: string): string | null }; text(): Promise<string>
}>
type Config = () => TicketsSettings | undefined | Promise<TicketsSettings | undefined>

/** Tickets itself said no: that press is over. After anything else it may have done the work all the same, and only its answer got lost. */
const SAID_NO: readonly TicketsFailure[] = ['none-left', 'not-found', 'refused']

export class TicketsClient {
  private readonly fetchImpl: TicketsFetch
  /** the presses of "use" and "undo" that have had no answer yet, each with the id it was sent under */
  private readonly unanswered = new Map<string, string>()
  constructor(private readonly cfg: Config, fetchImpl?: TicketsFetch, private readonly timeoutMs = TICKETS_TIMEOUT_MS) {
    this.fetchImpl = fetchImpl ?? ((u, i) => (globalThis.fetch as unknown as TicketsFetch)(u, i))
  }

  /** `draft`: an address or a key that is typed in admin but not saved yet. What is left out comes from the saved settings. */
  ping(draft?: Partial<TicketsSettings>): Promise<TicketsPing> { return this.call('ping', 'GET', '/api/booth/ping', undefined, parsePing, draft) }

  lookup(input: string): Promise<TicketLookup> {
    const code = normalizeTicketCode(input)
    if (!code) return Promise.reject(new TicketsError('bad-code', 'lookup'))
    return this.call('lookup', 'POST', '/api/booth/lookup', { code }, parseLookup)
  }

  /** One photo of one package. `reference` is the booth's own name for the photo, so the office can match the two lists. */
  redeem(entitlementId: string, reference?: string): Promise<TicketRedemption> {
    const id = typeof entitlementId === 'string' ? entitlementId.trim() : ''
    if (!id) return Promise.reject(new TicketsError('not-found', 'redeem'))
    const ref = typeof reference === 'string' ? reference.trim().slice(0, 120) : ''
    return this.press(`use ${id} ${ref}`, requestId => this.call('redeem', 'POST', '/api/booth/redeem', { entitlementId: id, ...(ref ? { reference: ref } : {}), requestId }, parseRedemption))
  }

  unredeem(redemptionId: string): Promise<TicketUnredeemed> {
    const id = typeof redemptionId === 'string' ? redemptionId.trim() : ''
    if (!id) return Promise.reject(new TicketsError('not-found', 'unredeem'))
    return this.press(`undo ${id}`, requestId => this.call('unredeem', 'POST', '/api/booth/unredeem', { redemptionId: id, requestId }, parseUnredeemed))
  }

  /**
   * One press of "use" or "undo" gets one id and keeps it until tickets answers. When the answer got lost on the way and staff press again,
   * the same id goes out again, and tickets counts the photo once.
   */
  private async press<T>(what: string, ask: (requestId: string) => Promise<T>): Promise<T> {
    const requestId = this.unanswered.get(what) ?? randomUUID()
    this.unanswered.set(what, requestId)
    try {
      const out = await ask(requestId)
      this.unanswered.delete(what)
      return out
    } catch (e) {
      if (e instanceof TicketsError && SAID_NO.includes(e.kind)) this.unanswered.delete(what)
      throw e
    }
  }

  private async call<T>(doing: TicketsAction, method: 'GET' | 'POST', path: string, body: object | undefined, read: (v: unknown) => T | null, draft?: Partial<TicketsSettings>): Promise<T> {
    const saved = await this.cfg()
    const addr = ticketsAddress(typeof draft?.url === 'string' ? draft.url : saved?.url)
    if (!addr.ok) throw new TicketsError(addr.reason === 'empty' ? 'no-address' : 'bad-address', doing)
    // the saved key was given out by the saved address and is only ever sent there: an address that is typed but not saved yet,
    // on another site, is tried with a key typed for it, or not at all
    const home = ticketsAddress(saved?.url)
    const savedKey = home.ok && home.origin === addr.origin ? saved?.deviceToken : ''
    const key = String((typeof draft?.deviceToken === 'string' ? draft.deviceToken : savedKey) ?? '').trim()
    if (!key) throw new TicketsError('no-key', doing)
    // a key with a line break or a letter that cannot travel in a header was pasted wrong; it is not sent at all
    if (!/^[\x21-\x7e]+$/.test(key)) throw new TicketsError('unauthorized', doing)

    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs)
    let ok = false, status = 0, raw = '', location: string | null = null
    try {
      // redirect 'manual': the key goes to the address in the settings and nowhere else, wherever that address points
      const res = await this.fetchImpl(addr.base + path, {
        method, signal: ctrl.signal, redirect: 'manual',
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {})
      })
      ok = res.ok; status = res.status; location = res.headers.get('location')
      raw = await res.text() // still inside the time limit: a server that starts to answer and then stalls counts as no answer
    } catch {
      // no answer, or not in time. the reason is left out on purpose: it would name the address and say nothing staff can act on
      throw new TicketsError('offline', doing)
    } finally { clearTimeout(timer) }

    let json: unknown
    try { json = raw ? JSON.parse(raw) : undefined } catch { json = undefined }
    if (ok) {
      if (json === undefined) throw new TicketsError('not-tickets', doing)
      const out = read(json)
      // a ping that comes back as something else is some other website; an order that does is tickets in a newer shape
      if (out === null) throw new TicketsError(doing === 'ping' ? 'not-tickets' : 'unreadable', doing)
      return out
    }
    const f = ticketsFailureOf(status, json)
    if (f.kind === 'moved') {
      let to = ''
      try { to = location ? new URL(location, addr.base).origin : '' } catch { /* an address that cannot be read is not shown */ }
      throw new TicketsError('moved', doing, to && to !== addr.origin ? to : undefined)
    }
    throw new TicketsError(f.kind, doing, f.detail)
  }
}
