// The bridge between Node's own request and response and the standard ones the app speaks.
// Used by the self-hosted server (server/node.ts) and by the Vercel function (server/vercel.ts).
import type { IncomingMessage, ServerResponse } from 'node:http'

export const SECURITY_HEADERS: Record<string, string> = {
  'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; media-src 'self' blob:; frame-ancestors 'self'; base-uri 'self'; form-action 'self'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'permissions-policy': 'camera=(self), microphone=(), geolocation=()',
}

/** turns Node's request into the standard one the app speaks */
export async function toRequest(req: IncomingMessage, trustProxy: boolean): Promise<{ request: Request; ip: string }> {
  const fwd = (name: string) => (trustProxy ? String(req.headers[name] || '').split(',')[0].trim() : '')
  const proto = fwd('x-forwarded-proto') || 'http'
  const host = fwd('x-forwarded-host') || req.headers.host || 'localhost'
  const headers = new Headers()
  for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v)
  let body: Buffer | undefined
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of req) { size += chunk.length; if (size > 2_500_000) throw new Error('too big'); chunks.push(chunk as Buffer) }
    body = Buffer.concat(chunks)
  }
  const request = new Request(`${proto}://${host}${req.url}`, { method: req.method, headers, body: body?.length ? new Uint8Array(body) : undefined })
  return { request, ip: fwd('x-forwarded-for') || req.socket.remoteAddress || 'unknown' }
}

export async function sendResponse(res: ServerResponse, response: Response): Promise<void> {
  const cookies = response.headers.getSetCookie?.() ?? []
  response.headers.forEach((v, k) => { if (k !== 'set-cookie') res.setHeader(k, v) })
  if (cookies.length) res.setHeader('set-cookie', cookies)
  res.statusCode = response.status
  res.end(Buffer.from(await response.arrayBuffer()))
}
