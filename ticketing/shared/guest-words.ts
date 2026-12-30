import type { Locale } from './api'
import type { GuestCompany, TrackerMaker } from './api-marketing'

// Every text a guest says yes or no to. The server fills in the company and keeps each finished text, so that what was shown and what is
// stored as proof are the same words. A text is several lines; the screens split it at the line breaks and never add words of their own.
// Changing anything here makes a new version by itself. Written as the store shows it: in small letters, but names as they are.

export const MAKER_NAMES: Record<TrackerMaker, string> = { google: 'google', google_ads: 'google', meta: 'meta', tiktok: 'tiktok' }
/** how many months the longest code of each lasts */
const MONTHS: Record<TrackerMaker, number> = { google: 24, google_ads: 24, meta: 3, tiktok: 13 }

const list = (names: string[], locale: Locale): string => {
  const all = [...new Set(names)], last = all.pop() ?? ''
  return all.length ? `${all.join(', ')} ${locale === 'es' ? 'y' : 'and'} ${last}` : last
}
export const makersIn = (makers: TrackerMaker[], locale: Locale): string => list(makers.map(m => MAKER_NAMES[m]), locale)
const longest = (makers: TrackerMaker[], locale: Locale): string => {
  const months = Math.max(...makers.map(m => MONTHS[m]))
  if (months === 24) return locale === 'es' ? '2 años' : '2 years'
  return `${months} ${locale === 'es' ? 'meses' : 'months'}`
}

/** the question at the foot of the store's pages. makers: what is set up, empty on the first day */
export function askText(locale: Locale, company: string, makers: TrackerMaker[]): string {
  const es = locale === 'es', stats = makers.includes('google'), ads = makers.some(m => m !== 'google')
  if (!makers.length) return es
    ? `¿podemos recordar qué enlace te trajo aquí? así ${company} sabe qué funciona: un cartel, un boletín, un anuncio. lo guardamos 30 días en tu dispositivo, y con tu pedido, y no se lo damos a nadie. puedes comprar entradas con cualquier respuesta.`
    : `may we remember which link brought you here? it tells ${company} what works: a poster, a newsletter, an ad. we keep it for 30 days on your device, and with your order, and give it to nobody. you can buy tickets either way.`
  const what = es ? [stats && 'contadores de visitas', ads && 'rastreadores de publicidad'].filter(Boolean).join(' y ') : [stats && 'visit counters', ads && 'ad trackers'].filter(Boolean).join(' and ')
  const who = makersIn(makers, locale), one = new Set(makers.map(m => MAKER_NAMES[m])).size === 1, time = longest(makers, locale)
  if (es) return `¿podemos usar ${what}? le dicen a ${company} qué enlace o anuncio te trajo aquí; lo guardamos 30 días en tu dispositivo, y con tu pedido. ${who} ${one ? 'guarda' : 'guardan'} un código en tu navegador durante un máximo de ${time} y ${one ? 've' : 'ven'} qué miras y qué compras aquí${ads ? `. ${one ? 'puede' : 'pueden'} unirlo a lo que ${one ? 'sabe' : 'saben'} de otras páginas y usarlo para elegir los anuncios que ves (anuncios personalizados)` : ''}. puedes comprar entradas con cualquier respuesta y cambiarla al final de cualquier página.`
  return `can we use ${what}? they tell ${company} which link or ad brought you here; we keep that for 30 days on your device, and with your order. ${who} ${one ? 'saves' : 'save'} a code in your browser for up to ${time} and ${one ? 'sees' : 'see'} what you look at and buy here${ads ? `. ${one ? 'it' : 'they'} may join it with what ${one ? 'it knows' : 'they know'} from other sites, and use it to choose the ads you see (personalized ads)` : ''}. you can buy tickets either way, and change your answer at the bottom of any page.`
}

/**
 * the question while the link is remembered already, because the owner allows that until somebody says no: then we do not ask whether we may.
 * Where trackers are set up it is askText all the same: they never start before a yes
 */
export const keptText = (locale: Locale): string => (locale === 'es'
  ? 'recordamos qué enlace o anuncio te trajo aquí, para saber qué publicidad funciona: 30 días en tu dispositivo, y con tu pedido. ¿te parece bien?'
  : 'we remember which link or ad brought you here, to see which of our ads work: for 30 days on your device, and with your order. is that all right?')

/** the page "your privacy choices": two lines for each switch, the name and what it means */
export function choicesText(locale: Locale, company: string, makers: TrackerMaker[]): string {
  const es = locale === 'es', ads = makers.filter(m => m !== 'google'), who = makersIn(ads, locale), one = new Set(ads.map(m => MAKER_NAMES[m])).size === 1
  // while trackers are set up the link stands in the address that their companies read, so "nobody" would not be true
  const seen = makers.length ? (es ? 'las empresas que permitas más abajo también pueden verlo.' : 'the companies you allow below can see it too.') : es ? 'no se lo damos a nadie.' : 'we give it to nobody.'
  const lines = es
    ? ['recordar qué enlace te trajo aquí', `un cartel, un boletín, un anuncio. lo guardamos 30 días en tu dispositivo, y con tu pedido. ${seen}`]
    : ['remember which link brought you here', `a poster, a newsletter, an ad. we keep it for 30 days on your device, and with your order. ${seen}`]
  if (makers.includes('google')) lines.push(...(es
    ? ['contadores de visitas', `google analytics cuenta las visitas y las ventas para ${company}. google recibe las páginas que abres aquí, tu dirección de internet y un código en tu navegador que dura hasta 2 años.`]
    : ['visit counters', `google analytics counts visits and sales for ${company}. google gets the pages you open here, your internet address and a code in your browser that lasts up to 2 years.`]))
  if (ads.length) lines.push(...(es
    ? ['anuncios, con venta y cesión de tus datos', `${who} ${one ? 'sabe' : 'saben'} qué miras y qué compras aquí. ${one ? 'puede' : 'pueden'} unirlo a lo que ${one ? 'sabe' : 'saben'} de otras páginas y usarlo para elegir los anuncios que ves.${ads.includes('google_ads') ? ' google también usa tu dirección de internet para esto.' : ''} los códigos duran hasta ${longest(ads, locale)}.`]
    : ['ads, with sale and sharing of your data', `${who} ${one ? 'learns' : 'learn'} what you look at and buy here. ${one ? 'it' : 'they'} may join it with what ${one ? 'it knows' : 'they know'} from other sites, and use it to choose the ads you see.${ads.includes('google_ads') ? ' google also uses your internet address for this.' : ''} the codes last up to ${longest(ads, locale)}.`]))
  return lines.join('\n')
}

/** the news box: its label, the small print, and the words of the link to the privacy page with its address */
export function newsText(locale: Locale, c: GuestCompany): string {
  return (locale === 'es'
    ? [`quiero recibir noticias y ofertas de ${c.name} por correo electrónico.`, `opcional, solo para adultos. puedes dejar de recibirlas cuando quieras. ${c.name}, ${c.postal_address}, ${c.support_email}.`, 'cómo usamos tu correo', c.privacy_url]
    : [`email me news and offers from ${c.name}.`, `optional, for adults. you can stop at any time. ${c.name}, ${c.postal_address}, ${c.support_email}.`, 'how we use your email', c.privacy_url]).join('\n')
}

/** the box on a show that is not on sale yet: the promise, and the small print */
export function waitingText(locale: Locale, c: GuestCompany): string {
  return (locale === 'es'
    ? ['avísame por correo electrónico una sola vez cuando salgan a la venta las entradas de esta exposición.', `usamos tu correo solo para esto y después lo borramos. ${c.name}, ${c.postal_address}, ${c.support_email}.`]
    : ['email me once when tickets for this exhibition go on sale.', `we use your address only for this, then delete it. ${c.name}, ${c.postal_address}, ${c.support_email}.`]).join('\n')
}
