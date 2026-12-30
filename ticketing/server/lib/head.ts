// What stands in the head of a page for the programs that show a link as a card: WhatsApp, iMessage, Facebook, Slack, X, LinkedIn. They run no scripts, so the words
// and the picture have to be in the page itself. web/index.html marks the place; what comes in there is written here, for our own server, for the function at Vercel
// and for the plain page (scripts/build-vercel.mjs reads this file by itself, so nothing here may need the database).
import type { Locale } from '../../shared/api'
import { escapeHtml as h } from '../../shared/format'
import { translate } from '../../shared/i18n/index'
import type { Preview } from '../../shared/share'

/** the pages that are about one show, also with a slash too many somewhere: the app shows them all the same. The hosted rules use this pattern as it is */
export const SHOW_PAGES = '^/+e/+([^/]+)(?:/+(?:book|gift|groups))?/*$'
/** programs that look at an address before a person does, or instead of one: among them the ones that show a link as a card. (Many are some "bot", telegram's too; a person who taps a link inside telegram is a visit) */
export const ONLY_LOOKS = /bot|crawl|spider|slurp|preview|facebookexternalhit|meta-external|whatsapp|skype|slack|discord|cardyb|mastodon|embedly|iframely|vkshare|snippet|curl|wget|python|headless/i

/** what the shop calls itself, the same as in the tab of its own pages (web/store/parts.tsx) */
const brandIn = (locale: Locale): string => `imagine ${translate(locale, 'app.tickets')}`
/** the size scripts/art.mjs makes the pictures for shared links */
export const CARD_SIZE = { width: 1200, height: 630 }
/** every page that is not about a show, in both languages, because nobody knows who will read it. An order, a ticket or a staff page says no more about itself than this */
export const SHOP: Preview = { title: brandIn('en'), text: 'Tickets for Imagine exhibitions · Entradas para las exposiciones de Imagine', locale: 'en', picture: '/exhibits/shop.jpg', size: CARD_SIZE, alt: brandIn('en') }

/** as somebody typed it, but in one line */
export const oneLine = (s: string): string => s.replace(/[\s\p{Cc}]+/gu, ' ').trim()
export const signs = (s: string): number => [...s].length
/** no longer than this, and cut between two words */
export function cut(s: string, most: number): string {
  if (signs(s) <= most) return s
  const start = [...s].slice(0, most), space = start.lastIndexOf(' ')
  return start.slice(0, space > most / 2 ? space : most - 1).join('').replace(/[\s.,:;·–—-]+$/u, '') + '…'
}

/**
 * base: the address of the site, because a picture needs its whole address there.
 * There is no og:url on purpose. Facebook leads people to that address instead of the one that was shared, so the words that say which poster or post sold a ticket
 * would be lost, and an order's own address must never stand in a page.
 */
function tags(p: Preview, base: string): string {
  const own = p.title === SHOP.title, brand = brandIn(p.locale), at = base + p.picture, picture = URL.canParse(at) ? new URL(at).href : null
  const meta: ['name' | 'property', string, string | number | null | undefined][] = [
    ['name', 'description', p.text],
    ['property', 'og:type', 'website'], ['property', 'og:site_name', own ? null : brand], ['property', 'og:title', p.title], ['property', 'og:description', p.text],
    ['property', 'og:image', picture], ['property', 'og:image:width', picture && p.size?.width], ['property', 'og:image:height', picture && p.size?.height], ['property', 'og:image:alt', picture && p.alt],
    ['name', 'twitter:card', picture ? 'summary_large_image' : 'summary'], ['name', 'twitter:title', p.title], ['name', 'twitter:description', p.text],
    ['name', 'twitter:image', picture], ['name', 'twitter:image:alt', picture && p.alt],
  ]
  return [`<title>${h(own ? brand : `${p.title} · ${brand}`)}</title>`, ...meta.filter(([, , value]) => value).map(([kind, name, value]) => `<meta ${kind}="${name}" content="${h(String(value))}" />`)].join('\n    ')
}

const FROM = '<!--share-->', TO = '<!--/share-->'
/** the page with these words in the marked place. (Put together from its two ends: in a replacement text "$&" would mean something) */
export function withPreview(html: string, p: Preview, base: string): string {
  const from = html.indexOf(FROM), to = html.indexOf(TO)
  return from < 0 || to < from ? html : `${html.slice(0, from + FROM.length)}\n    ${tags(p, base)}\n    ${html.slice(to)}`
}
