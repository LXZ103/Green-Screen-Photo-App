// The bridge between Node's own request and response and the standard ones the app speaks.
// Used by the self-hosted server (server/node.ts) and by the Vercel function (server/vercel.ts).
import type { IncomingMessage, ServerResponse } from 'node:http'
import { bad, HttpError } from './http'

export const SECURITY_HEADERS: Record<string, string> = {
  'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; media-src 'self' blob:; frame-ancestors 'self'; base-uri 'self'; form-action 'self'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'permissions-policy': 'camera=(self), microphone=(), geolocation=()',
}

/** the most one request may send; the app itself takes a little less */
const MOST = 2_500_000
/** what a proxy or a tunnel leaves on a request it passes on */
const PASSED_ON = ['forwarded', 'x-forwarded-for', 'via', 'x-real-ip']
const OWN_ADDRESS = /^((::ffff:)?127\.[\d.]+|::1)$/
const OWN_NAME = /^(localhost|[^:]+\.localhost|127\.[\d.]+|\[::1\])(:\d+)?$/i

/**
 * Turns Node's request into the standard one the app speaks, and says who sent it.
 * `proxies` is how many stand in front of the server (0: none). Each adds the address it was called from to the end of x-forwarded-for,
 * so the visitor's is that many places from the end; whatever comes before it was typed by the visitor and is never believed.
 */
export async function toRequest(req: IncomingMessage, proxies: number): Promise<{ request: Request; ip: string; local: boolean }> {
  const told = (name: string): string => {
    const all = proxies ? String(req.headers[name] || '').split(',').map(v => v.trim()).filter(Boolean) : []
    return all[Math.max(0, all.length - proxies)] ?? ''
  }
  const from = req.socket.remoteAddress || ''
  const host = req.headers.host || 'localhost'
  const headers = new Headers()
  for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v)
  let body: Buffer | undefined
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const chunks: Buffer[] = []
    let size = 0, tooBig = Number(req.headers['content-length']) > MOST
    for await (const chunk of req) {
      size += chunk.length
      tooBig ||= size > MOST
      if (!tooBig) chunks.push(chunk as Buffer)
      // the rest is read and thrown away: a sender who is cut off in the middle never sees why. Not without end, though
      else if (size > 10 * MOST) break
    }
    if (tooBig) throw new HttpError(413, 'too_big', 'that is too much to send at once')
    body = Buffer.concat(chunks)
  }
  let request: Request
  try { request = new Request(`${told('x-forwarded-proto') === 'https' ? 'https' : 'http'}://${host}${req.url}`, { method: req.method, headers, body: body?.length ? new Uint8Array(body) : undefined }) }
  catch { throw bad('bad_request', 'that request cannot be read') }   // a Host that is no name, a method nobody uses
  // This computer itself: called from here, by a name for here, and not passed on. (An nginx that was told nothing but where to go adds no header; it speaks HTTP/1.0.)
  const local = OWN_ADDRESS.test(from) && OWN_NAME.test(host) && req.httpVersion !== '1.0' && !PASSED_ON.some(h => h in req.headers)
  return { request, ip: told('x-forwarded-for') || from || 'unknown', local }
}

export async function sendResponse(res: ServerResponse, response: Response): Promise<void> {
  const cookies = response.headers.getSetCookie?.() ?? []
  response.headers.forEach((v, k) => { if (k !== 'set-cookie') res.setHeader(k, v) })
  if (cookies.length) res.setHeader('set-cookie', cookies)
  res.statusCode = response.status
  res.end(Buffer.from(await response.arrayBuffer()))
}
