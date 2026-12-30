// The headers of every page, in one place: server/node.ts sends them, and scripts/build-vercel.mjs writes the same ones into the hosted rules.
// Outside scripts may run on three kinds of page only (shared/pages.ts). An order's or a ticket's own address never lets one in.
import { isOpenPage } from '../../shared/pages'
export { CLOSED_PAGES, isOpenPage, OPEN_PAGES } from '../../shared/pages'

export const TRACKER_COMPANIES = ['google', 'meta', 'tiktok'] as const
export type TrackerCompany = (typeof TRACKER_COMPANIES)[number]
/** the setting AD_TRACKERS as it is written, "google, meta"; null when there is another word in it */
export function trackerCompanies(setting: string | undefined): TrackerCompany[] | null {
  const words = (setting ?? '').toLowerCase().split(',').map(w => w.trim()).filter(Boolean)
  return words.every(w => TRACKER_COMPANIES.includes(w as TrackerCompany)) ? TRACKER_COMPANIES.filter(c => words.includes(c)) : null
}

// google sends some measurements to the google site of the visitor's own country, and a header has to name each of them
const GOOGLE_SITES = ['com', 'ae', 'com.au', 'ca', 'cl', 'com.co', 'de', 'es', 'fr', 'co.uk', 'co.jp', 'com.mx', 'com.sg'].map(c => `https://www.google.${c}`)   // the countries we have venues in
interface Hosts { script: string[]; img: string[]; connect: string[]; frame: string[] }
const HOSTS: Record<TrackerCompany, Hosts> = {
  google: {
    script: ['https://www.googletagmanager.com', 'https://www.googleadservices.com', 'https://www.google.com'],
    img: ['https://www.googletagmanager.com', 'https://*.google-analytics.com', 'https://www.googleadservices.com', 'https://googleads.g.doubleclick.net', 'https://pagead2.googlesyndication.com', ...GOOGLE_SITES],
    connect: ['https://www.googletagmanager.com', 'https://*.google-analytics.com', 'https://*.google.com', 'https://www.googleadservices.com', 'https://*.g.doubleclick.net', 'https://ad.doubleclick.net', 'https://pagead2.googlesyndication.com', ...GOOGLE_SITES],
    frame: ['https://www.googletagmanager.com'],
  },
  meta: { script: ['https://connect.facebook.net'], img: ['https://www.facebook.com'], connect: ['https://www.facebook.com'], frame: [] },
  tiktok: (h => ({ script: h, img: h, connect: h, frame: ['bytedance:', 'sslocal:'] }))(['https://analytics.tiktok.com', 'https://analytics-ipv6.tiktokw.us', 'https://ads.tiktok.com']),
}

function policy(companies: readonly TrackerCompany[]): string {
  const of = (kind: keyof Hosts): string => [...new Set(companies.flatMap(c => HOSTS[c][kind]))].map(h => ` ${h}`).join('')
  return [
    "default-src 'self'", ...(companies.length ? [`script-src 'self'${of('script')}`] : []), `img-src 'self' data: blob:${of('img')}`, "style-src 'self' 'unsafe-inline'", "font-src 'self'",
    `connect-src 'self'${of('connect')}`, ...(of('frame') ? [`frame-src 'self'${of('frame')}`] : []), "media-src 'self' blob:", "frame-ancestors 'self'", "base-uri 'self'", "form-action 'self'",
  ].join('; ')
}

/** what stands on every answer: nosniff and the rest, as before, and no-referrer, so that no page can ever ask where a visitor was before */
export const SECURITY_HEADERS: Record<string, string> = {
  'content-security-policy': policy([]),
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(self), microphone=(), geolocation=()',
}
/** the headers of one page. companies: what AD_TRACKERS lets in; empty = the same header everywhere */
export const pageHeaders = (path: string, companies: readonly TrackerCompany[]): Record<string, string> =>
  isOpenPage(path) ? { ...SECURITY_HEADERS, 'content-security-policy': policy(companies) } : SECURITY_HEADERS
