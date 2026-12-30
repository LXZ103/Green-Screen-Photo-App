import type { FeverFileInput, FeverOrderIn, FeverTicketIn } from '../../../shared/api-marketing'
import { parseCsv } from '../../../shared/csv'
import { mediumDate } from '../../../shared/format'
import { holdsAddress } from '../../../shared/link-words'
import { currencyDigits } from '../../../shared/money'

// A list of orders from fever's partner site, read here in the browser. What fever calls its columns is not public: the app guesses, staff say, and the next file
// remembers. Only the columns staff have matched leave this computer. A row that cannot be read is left out and named, and never stops the others.

/** the longest file, in rows and in bytes */
export const MOST_ROWS = 20_000, MOST_BYTES = 60_000_000
/** what goes to the server in one request: so many orders, so many signs, so many left-out rows */
const MOST_IN_ONE = 500, MOST_SIGNS = 1_500_000
/** a column with more than this in it is another one than it was taken for */
const MOST_EVENTS = 100, MOST_NAMES = 200, MOST_WORDS = 12
/** the largest whole number the database takes · the most tickets in one row */
const MOST_AMOUNT = 2_147_483_647, MOST_QTY = 10_000

// ---- what a column can be ----

/** in the order of the page. need: without it nothing can be read */
export const FIELDS = [
  { key: 'order', label: 'order number', need: true }, { key: 'sold', label: 'day it was sold', need: true },
  { key: 'sold_time', label: 'time it was sold' }, { key: 'event_ref', label: 'event number' }, { key: 'event', label: 'event' }, { key: 'city', label: 'city of the event' },
  { key: 'ticket', label: 'ticket' }, { key: 'qty', label: 'how many' }, { key: 'visit_date', label: 'visit day' }, { key: 'visit_time', label: 'visit time' },
  { key: 'price', label: 'price' }, { key: 'fee', label: 'fever\'s fee' }, { key: 'discount', label: 'discount' }, { key: 'total', label: 'paid for the whole order' }, { key: 'currency', label: 'currency' },
  { key: 'state', label: 'state' }, { key: 'back', label: 'paid back' }, { key: 'back_at', label: 'day it was paid back' }, { key: 'code', label: 'code on the ticket' },
  { key: 'promo', label: 'promo code' }, { key: 'campaign', label: 'campaign' }, { key: 'source', label: 'source' }, { key: 'medium', label: 'medium' }, { key: 'content', label: 'content' }, { key: 'term', label: 'term' },
  { key: 'site', label: 'website they came from' }, { key: 'channel', label: 'sold where' }, { key: 'news', label: 'wants news' },
] as const satisfies readonly { key: string; label: string; need?: true }[]
export type Field = (typeof FIELDS)[number]['key']
/** which column holds what, by its place */
export type Matched = Partial<Record<Field, number>>

/** a heading as it is compared: small letters, no accents, words apart, "orderId" as two */
export const heading = (v: string): string => fold(v.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const fold = (v: string): string => v.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

const SHOW = 'event|plan|experience|exhibition|evento|experiencia|exposicion|exhibicion|veranstaltung|evenement', ORDER = 'order|booking|purchase|transaction|pedido|reserva|orden|compra|bestellung|buchung|commande|ordine|encomenda'
const NUMBER = 'id|ids|no|nr|num|number|numero|ref|reference|referencia|code|codigo|locator|localizador', OF = '(?:de |del |of |d )?(?:la |el |the )?'
const FEE = 'fee|fees|surcharge|surcharges|gastos|comision|cargos?|service charge|recargo|gebuhr|gebuhren|frais|commissione|taxa'
/** what a guess has to hold, so that a heading alone does not mislead: "ticket" can be a name, a number or how many */
type Holds = 'number' | 'day' | 'clock' | 'amount' | 'count' | 'name' | 'state' | 'currency' | 'yes' | 'codes' | 'any'
const guess = (field: Field, holds: Holds, ...tries: (RegExp | string)[]) => ({ field, holds, tries: tries.map(t => new RegExp(t)) })
/** English and Spanish, and what is most usual in German, French, Italian and Portuguese. What is said clearly comes first in both lists, so that "refund date" is not taken for the day of sale */
const SURE = [
  guess('back_at', 'day', /\b(refund|refunded|reembolso|reembolsado|devolucion|paid back)\b.*\b(date|day|at|on|time|fecha|dia)\b/, /\b(date|day|fecha|dia)\b.*\b(refund|refunded|reembolso|devolucion)\b/),
  guess('back', 'amount', /^(total |amount |importe )?(refund|refunded|refunds|reembolso|reembolsado|reembolsos|devolucion|devoluciones|devuelto|paid back)( (amount|total|value|importe))?$/, /^(amount|importe|total) (refunded|reembolsado|devuelto)$/),
  guess('visit_date', 'day', `\\b(visit|session|start|entry|slot|show|visita|sesion|inicio|${SHOW})\\b.*\\b(date|day|datetime|fecha|dia|starts?|at)\\b`, `\\b(date|day|fecha|dia)\\b.*\\b(visit|session|start|entry|visita|sesion|inicio|entrada|${SHOW})\\b`),
  guess('visit_time', 'clock', `\\b(visit|session|start|entry|slot|visita|sesion|inicio|entrada|${SHOW})\\b.*\\b(time|hour|hora)\\b`, `\\b(time|hour|hora)\\b.*\\b(visit|session|start|entry|slot|visita|sesion|inicio|entrada|${SHOW})\\b`, /^(time ?slot|slot|horario|franja horaria)$/),
  guess('sold_time', 'clock', `^(${ORDER}|sale|sold|created|venta) (time|hour|hora)$`, `^(time|hour|hora) ${OF}(${ORDER}|sale|venta)$`),
  guess('sold', 'day', `\\b(${ORDER}|purchased|ordered|booked|sale|sold|payment|created|creation|venta|creacion|creado)\\b.*\\b(date|day|datetime|time|at|on|fecha|dia)\\b`,
    `\\b(date|day|fecha|dia|data)\\b.*\\b(${ORDER}|purchased|ordered|booked|sale|sold|payment|created|creation|venta|creacion|achat|acquisto|ordine|compra)\\b`, /^(created|purchased|ordered|sold|bestelldatum|kaufdatum|buchungsdatum)$/),
  guess('order', 'number', `^(fever |the )?(${ORDER})( (${NUMBER}))?$`, `^(${NUMBER}) ${OF}(${ORDER})$`, /^(bestellnummer|buchungsnummer|auftragsnummer|numero (de )?commande)$/),
  guess('event_ref', 'number', `^(${SHOW}) (${NUMBER})$`, `^(${NUMBER}) ${OF}(${SHOW})$`),
  guess('event', 'name', `^(${SHOW})( (name|title|nombre|titulo))?$`, `^(name|title|nombre|titulo|nom) ${OF}(l )?(${SHOW})$`),
  guess('qty', 'count', /^(qty|quantity|cantidad|tickets|entradas|units|unidades|pax|guests|menge|anzahl|quantite|quantita|quantidade)$/, /^(number|no|num|numero|n|count|total|cantidad|quantity|qty) (of |de )?(tickets?|entradas?|items?|people|guests|personas|pax|places)$/, /^(tickets?|entradas?|items?) (sold|qty|quantity|count|vendidas?|cantidad|number)$/),
  guess('currency', 'currency', /^(order |payment )?(currency|moneda|divisa|wahrung|devise|valuta|moeda)( (code|codigo))?$/),
  guess('state', 'state', /^(ticket|entrada) (status|state|estado)$/, /^(order |booking |purchase )?(status|state|estado|situacion|statut|stato)$/, `^(estado|status|state) ${OF}(ticket|entrada|${ORDER})$`),
  guess('promo', 'any', /^(?!.*\b(amount|value|importe|total)\b).*\b(coupon|coupons|cupon|promo|promotion|promotional|promocion|promocional|voucher)\b/, /\b(discount|descuento) (code|codigo)\b/, /\b(code|codigo) (de |of )?(discount|descuento)\b/),
  guess('campaign', 'any', /^(utm |marketing |ad )?(campaign|campana)( (name|nombre))?$/), guess('source', 'any', /^utm source$/, /^(traffic |marketing )?source$/, /^fuente$/), guess('medium', 'any', /^(utm |traffic |marketing )?(medium|medio)$/),
  guess('content', 'any', /^(utm )?(content|contenido)$/), guess('term', 'any', /^(utm )?(term|termino|keyword)$/),
  guess('fee', 'amount', `^(?!.*\\b(price|precio|revenue|ingresos|(without|sin|incl\\w*|with|con) (\\w+ )*(${FEE}))\\b).*\\b(${FEE})\\b`),
  guess('discount', 'amount', /^(?!.*\b(price|precio|code|codigo)\b).*\b(discount|discounts|discounted|descuento|descuentos|rabatt|remise|sconto|desconto)\b/),
  guess('code', 'codes', /^(ticket |entry |entrada )?(bar ?codes?|qr|qr ?code|scan code)$/, /^(ticket|entry|entrada) (code|number|no|id|codigo)$/, /^(codigo|numero|id) (de |del )?(la )?(barras|qr|entrada|ticket)$/),
  guess('total', 'amount', `^(${ORDER}|grand|basket|cart) (total|amount|value|price|importe)$`, `^(total|importe|amount|importe total|total amount|total price) ${OF}(${ORDER})$`, /^(total|amount|importe) (paid|pagado|cobrado|charged)$/, /^(paid|pagado|gross total|total|gesamtbetrag|importe total|total amount)$/),
  guess('price', 'amount', /^(ticket |unit |item |base |face |list |original |gross |net )?(price|precio|preis|prix|prezzo|preco)$/, /^(price|precio) (per |por |de |del |of )?(la |the )?(ticket|unit|unitario|entrada|item|base|each)$/, /^(face|ticket) value$/, /^(einzelpreis|prix unitaire|prezzo unitario|preco unitario)$/),
  guess('ticket', 'name', /^(ticket|entrada|session|product|item|tarifa|rate|pass|sesion|producto) (type|types|name|category|tier|tipo|nombre|label|title)$/, /^(type|tipo|nombre|name|clase|categoria|category) (de |del |of )?(la |the )?(ticket|entrada|billet|biglietto|session|sesion|tarifa|producto|product|item)$/, /^(ticketart|kartenart|tarif)$/),
  guess('site', 'name', /^(referrer|referer|referral|referring (site|website|domain)|website|web|sitio web)$/), guess('channel', 'any', /^(sales |purchase |selling |booking )?channel$/, /^canal( de (venta|compra))?$/, /^(point of sale|punto de venta|sold (at|via|through|where|by)|purchase location)$/),
  guess('news', 'yes', /\b(marketing|newsletter|opt in|optin|consent|consentimiento|boletin)\b/),
]
const LOOSE = [
  guess('sold', 'day', /^(date|fecha|datum|data|datetime|date time|timestamp|fecha y hora)$/), guess('visit_date', 'day', /^(date|fecha|datum|data|session|sesion|slot|day|dia)$/), guess('visit_time', 'clock', /^(time|hora|hour|uhrzeit|heure|ora)$/),
  guess('order', 'number', /^(id|ref|reference|referencia|localizador|locator|number|numero)$/), guess('event', 'name', /^(show|attraction|title|titulo|product|producto)$/), guess('event_ref', 'number', `^(${SHOW})$`),
  guess('ticket', 'name', /^(tickets?|entradas?|type|tipo|category|categoria|rate|tarifa|session|sesion|(line |order )?items?|products?|productos?|description|descripcion|concepto)$/), guess('qty', 'count', /^(number|numero|count|ticket|entrada)$/),
  guess('price', 'amount', /\b(price|precio|preis|prix|prezzo|preco|importe|amount|monto|revenue|ingresos|subtotal|value|valor|betrag|montant)\b/), guess('total', 'amount', /\b(total|paid|pagado)\b/),
  guess('fee', 'amount', /^(handling|processing|service|servicio)( (charges?|costs?))?$/), guess('code', 'codes', /^(code|codigo)$/), guess('promo', 'any', /^(code|codigo)$/), guess('state', 'state', /^(is )?(refunded|cancelled|canceled|reembolsado|devuelto|cancelado|anulado)$/),
  guess('campaign', 'any', /\b(campaign|campana)\b/), guess('source', 'any', /\bsource\b/, /^origen$/), guess('medium', 'any', /\bmedium\b/), guess('site', 'name', /\b(referrer|referer|website)\b/), guess('channel', 'any', /\b(channel|canal)\b/),
]
/**
 * What each column seems to be, by its heading, and by what is in it when fits can tell. Only a first choice: staff see an example of every column and can say otherwise.
 * A column called just "name" is never guessed, because it can be a guest's. Beside one about guests it is not even offered.
 */
export function guessColumns(header: string[], fits: (holds: Holds, column: number) => boolean = (_, i) => !personalHeading(heading(header[i]))): Matched {
  const names = header.map(heading), out: Matched = {}, taken = new Set<number>()
  for (const { field, holds, tries } of [...SURE, ...LOOSE]) for (const t of tries) {
    if (out[field] !== undefined) break
    const i = names.findIndex((n, k) => !taken.has(k) && t.test(n) && fits(holds, k))
    if (i >= 0) { out[field] = i; taken.add(i) }
  }
  return out
}

/** columns about a guest. They are not offered, so that nobody can send one along by mistake */
const PERSONAL = new RegExp(`\\b(${['e ?mails?|mails?|correo|phone|telephone|tel|telefono|telefon|handy|mobile|movil|celular|birth\\w*|dob|nacimiento|cumpleanos|geburts\\w*|naissance|nascita|nascimento|first ?name|last ?name|surname|forename|family name|given name|full ?name',
  'apellidos?|vorname|nachname|prenom|cognome|sobrenome|customers?|buyers?|purchasers?|guest|holders?|clients?|clientes?|comprador\\w*|titular|asistente|attendees?|visitor|visitante|recipient|kunde\\w*|contacts?|contacto|users?|usuarios?|username|passenger',
  'address|direccion|domicilio|adresse|anschrift|street|calle|zip|postal|postcode|plz|passport|pasaporte|dni|nif|nie|gender|sexo|genero|age|edad|ip|iban|card|tarjeta'].join('|')})\\b`)
/** the same words where they do not mean one person: "customer type", "guest fee" */
const ABOUT_THE_SALE = /\b(type|category|segment|count|number of|numero de|tipo|categoria|age group|grupo de edad|fee|fees|price|amount|total|paid|importe|precio|discount|descuento|refund|refunded|reembolso|surcharge|gastos)\b/
const personalHeading = (name: string): boolean => PERSONAL.test(name) && !ABOUT_THE_SALE.test(name)
const JUST_A_NAME = /^(name|nombre|nom|nome|first|last)( \d+)?$/
/** "customer wants emails: yes" is about a guest too, but says nothing about who it is */
const CONSENT = /\b(marketing|newsletter|opt in|optin|consent\w*|accepts?|acepta|wants?|quiere|subscri\w*|boletin)\b/

// ---- what a cell says ----

/** the same as the server does with a stranger's text: control signs, signs that turn a line around and halves of an emoji out, one space between words */
const clean = (v: string): string => v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]|\p{Cs}/gu, '').replace(/\s+/g, ' ').trim()
/** cut to what the server takes, never in the middle of an emoji */
const cut = (s: string, most: number): string => (s.length <= most ? s : s.slice(0, /[\ud800-\udbff]/.test(s[most - 1]) ? most - 1 : most).trim())
/** a cell's text. Some programs write ="7001" or '7001, so that a table program leaves the number alone, or '=… so that it does not calculate */
const cell = (v: string | undefined): string => { const s = clean(v ?? ''); return (/^="([^"]*)"$/.exec(s)?.[1] ?? s).replace(/^'(?=[\d=+@-])/, '').trim() }

/** a day, and the clock time when there is one. ahead: how many minutes its clock is ahead of utc, when the cell says so */
export interface Day { date: string; time: string | null; ahead: number | null }
let calendar: { months: Map<string, number>; days: Set<string> } | null = null
/** the names of months and days, long and short, in the languages a list is likely to be in */
function names(): { months: Map<string, number>; days: Set<string> } {
  if (calendar) return calendar
  const months = new Map([['sept', 9], ['set', 9]]), days = new Set<string>(), bare = (v: string) => fold(v).replace(/[^a-z]/g, '')
  for (const lang of ['en', 'es', 'de', 'fr', 'it', 'pt']) for (const width of ['long', 'short'] as const) {
    const month = new Intl.DateTimeFormat(lang, { month: width, timeZone: 'UTC' }), day = new Intl.DateTimeFormat(lang, { weekday: width, timeZone: 'UTC' })
    for (let i = 0; i < 12; i++) months.set(bare(month.format(Date.UTC(2027, i, 15))), i + 1)
    for (let i = 1; i < 8; i++) days.add(bare(day.format(Date.UTC(2027, 2, i))))
  }
  return calendar = { months, days }
}
/** sales, visits and refunds are from these years. Anything else in the column is a birthday, or no date at all */
const YEARS = { from: 2000, to: 2050 }, fullYear = (y: string): number => +y + (y.length === 2 ? 2000 : 0)
const two = (n: number | string): string => String(n).padStart(2, '0')
const NUMBERS = /^(\d{1,2}) ?[-/.] ?(\d{1,2}) ?[-/.] ?(\d{4}|\d{2})(?!\d)/
/** "18:40", "18:40:05+01:00", "6:40 pm", "18h40", "14:00 - 15:00". sure: a minus behind it can be a time zone, and not only the end of an hour */
function clockOf(s: string, sure = false): { time: string; ahead: number | null } | null {
  const m = /^(\d{1,2})(?:[:.h](\d{2}))?(?:[:.](\d{2})(?:[.,]\d+)?)? ?(?:(h|hs|hrs|uhr)\b\.?)? ?(?:([ap])\.? ?m\b\.?)?/.exec(s)
  if (!m || (m[2] === undefined && !m[4] && !m[5])) return null
  const rest = s.slice(m[0].length).trim(), hour = m[5] && +m[1] <= 12 ? +m[1] % 12 + (m[5] === 'p' ? 12 : 0) : +m[1]
  if (hour > 23 || +(m[2] ?? 0) > 59) return null
  const time = `${two(hour)}:${m[2] ?? '00'}`, zone = /^(?:z|utc|gmt)?(?:([+-])(\d{1,2})(?::?(\d{2}))?)?(?: ?[([].*)?$/.exec(rest)
  if (!rest) return { time, ahead: null }
  if (zone && (zone[1] !== '-' || sure || m[3]) && +(zone[2] ?? 0) <= 14) return { time, ahead: zone[1] ? (zone[1] === '-' ? -1 : 1) * (+zone[2] * 60 + +(zone[3] ?? 0)) : 0 }
  return /^(?:[-–]|to |a |bis ) ?\d{1,2}(?:[:.h]\d{2})?/.test(rest) || /^[a-z]{2,5}$/.test(rest) ? { time, ahead: null } : null   // "CET" says too little: staff are asked about the clock
}
/** the day a cell names; null when it is none. dates: how 3/4/2027 is meant */
export function dayIn(v: string, dates: 'dmy' | 'mdy'): Day | null {
  const s = fold(v).replace(/\s+/g, ' ').trim(), { months, days } = names()
  const read = (t: string): { y: number; m: number; d: number; end: number } | null => {
    const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/.exec(t) ?? /^(20\d\d)(\d\d)(\d\d)(?!\d)/.exec(t), n = NUMBERS.exec(t)
    if (iso) return { y: +iso[1], m: +iso[2], d: +iso[3], end: iso[0].length }
    if (n) return { y: fullYear(n[3]), m: +n[dates === 'dmy' ? 2 : 1], d: +n[dates === 'dmy' ? 1 : 2], end: n[0].length }
    const word = /^(\d{1,2})(?:st|nd|rd|th|er|\.)?[ -]?(?:de |of )?([a-z]+)\.?,?[ -]?(?:de |del )?(\d{4}|\d{2})(?![\d:])/.exec(t), first = /^([a-z]+)\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})(?!\d)/.exec(t)
    if (word && months.has(word[2])) return { y: fullYear(word[3]), m: months.get(word[2])!, d: +word[1], end: word[0].length }
    return first && months.has(first[1]) ? { y: +first[3], m: months.get(first[1])!, d: +first[2], end: first[0].length } : null
  }
  let t = s, at = read(t)
  const weekday = /^([a-z]+)\.?,? /.exec(s)
  if (!at && weekday && days.has(weekday[1])) { t = s.slice(weekday[0].length); at = read(t) }
  if (!at || at.y < YEARS.from || at.y > YEARS.to) return null
  const date = `${at.y}-${two(at.m)}-${two(at.d)}`
  if (new Date(Date.UTC(at.y, at.m - 1, at.d)).toISOString().slice(0, 10) !== date) return null   // 31 february is no day
  const tail = t.slice(at.end), joined = /^(?:t|[ ,]*(?:at |a las? |um |alle |as |[-–] ?)?)/.exec(tail)![0], rest = tail.slice(joined.length)
  if (!rest) return { date, time: null, ahead: null }
  const clock = clockOf(rest, joined === 't')
  return clock && { date, ...clock }
}
/** "03/04/2027" can be meant both ways, "13/04/2027" and "2027-04-03" only one */
function wayOf(v: string): 'dmy' | 'mdy' | 'both' | null {
  const n = NUMBERS.exec(v), year = n ? fullYear(n[3]) : 0
  return !n || year < YEARS.from || year > YEARS.to || +n[1] === +n[2] || (+n[1] > 12 && +n[2] > 12) ? null : +n[1] > 12 ? 'dmy' : +n[2] > 12 ? 'mdy' : 'both'
}

/** how far the clock of a place is ahead of utc, in minutes. Kept by the hour: asking the browser for every row of a long file takes seconds */
const aheads = new Map<string, number>(), clocks = new Map<string, Intl.DateTimeFormat>()
function aheadOf(ms: number, zone: string): number {
  const key = `${zone} ${Math.floor(ms / 3_600_000)}`, was = aheads.get(key)
  if (was !== undefined) return was
  const f = clocks.get(zone) ?? new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
  clocks.set(zone, f)
  const p = Object.fromEntries(f.formatToParts(ms).map(x => [x.type, Number(x.value)])), out = Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - ms) / 60_000)
  aheads.set(key, out)
  return out
}
const utcOf = (date: string, time: string): number => Date.parse(`${date}T${time}:00Z`)
const atPlace = (date: string, time: string, zone: string): number => { const at = utcOf(date, time), once = at - aheadOf(at, zone) * 60_000; return at - aheadOf(once, zone) * 60_000 }
const clockAt = (ms: number, zone: string): { date: string; time: string } => { const s = new Date(ms + aheadOf(ms, zone) * 60_000).toISOString(); return { date: s.slice(0, 10), time: s.slice(11, 16) } }
/** the moment of a sale. Without a clock time it counts as noon at the venue, which is the right day in every report */
const momentOf = (d: Day, clock: 'venue' | 'utc', zone: string): number =>
  d.ahead !== null ? utcOf(d.date, d.time!) - d.ahead * 60_000 : d.time === null ? atPlace(d.date, '12:00', zone) : clock === 'utc' ? utcOf(d.date, d.time) : atPlace(d.date, d.time, zone)

/** what a price is written with, and the currencies that use it */
const SIGNS: Record<string, string[]> = {
  '€': ['EUR'], '£': ['GBP'], '¥': ['JPY', 'CNY'], '₹': ['INR'], $: ['USD', 'CAD', 'AUD', 'NZD', 'MXN', 'COP', 'CLP', 'ARS', 'SGD', 'HKD'], us$: ['USD'], ca$: ['CAD'], c$: ['CAD'], a$: ['AUD'], au$: ['AUD'], nz$: ['NZD'], mx$: ['MXN'], r$: ['BRL'],
  kr: ['SEK', 'NOK', 'DKK'], zł: ['PLN'], fr: ['CHF'], euro: ['EUR'], euros: ['EUR'],
}
/** the currencies a reason may quote: three other letters before a number can be a street */
const QUOTED = new Set(Object.values(SIGNS).flat())
const currenciesOf = (v: string): string[] | null => { const s = v.toLowerCase().replace(/[\s.]/g, ''), code = /^\p{Sc}?([a-z]{3})\p{Sc}?$/u.exec(s)?.[1]; return SIGNS[s] ?? (code ? [code.toUpperCase()] : null) }
/** a number with its marks, what stands around it, and whether it is below nought: "-1.234,50 €", "(32.00)", "US$ 32" */
function partsOf(v: string): { digits: string; sign: string; minus: boolean } | null {
  let s = v.normalize('NFKC').replace(/(\d)[\s'’](?=\d{3}(?!\d))/g, '$1')
  if (/\d[\s'’]+\d/.test(s)) return null   // "1 234,50" is an amount, "555 0100" is somebody's telephone
  s = s.replace(/\s/g, '')
  const brackets = /^\((.+)\)$/.exec(s)
  if (brackets) s = brackets[1]
  const m = /^([-−+]?)([^\d.,+−-]*)([-−+]?)(\d[\d.,]*|[.,]\d+)([^\d.,+−-]*)([-−]?)$/.exec(s)
  return m && { digits: m[4].replace(/[.,]$/, ''), sign: m[2] + m[5], minus: !!brackets || /[-−]/.test(m[1] + m[3] + m[6]) }
}
/** which sign these amounts have for the decimals, when one of them shows it. "29.995" beside "32.00" is just under thirty, and alone it is nearly thirty thousand */
export function decimalIn(amounts: string[]): '.' | ',' | null {
  let point = false, comma = false
  for (const v of amounts) {
    const d = partsOf(v)?.digits ?? ''
    if (/\.(\d{1,2}|\d{4,})$|,\d{3}\.\d+$/.test(d)) point = true
    if (/,(\d{1,2}|\d{4,})$|\.\d{3},\d+$/.test(d)) comma = true
  }
  return point === comma ? null : point ? '.' : ','
}
/** an amount in whole minor units, with a minus when it is below nought; null when it is none. The last sign with one or two digits behind it is the decimal sign */
export function amountIn(v: string, currency: string, decimal: '.' | ',' | null = null): number | null {
  if (/^(free|gratis|gratuito|gratuit|kostenlos)$/.test(fold(v))) return 0
  const p = partsOf(v)
  if (!p || (p.sign && !currenciesOf(p.sign)?.includes(currency))) return null
  const d = p.digits, last = Math.max(d.lastIndexOf('.'), d.lastIndexOf(',')), mark = d[last], behind = d.length - last - 1, most = currencyDigits(currency)
  const both = d.includes('.') && d.includes(','), hasDecimals = last >= 0 && (decimal ? mark === decimal : both || behind !== 3 || (most === 3 && d.indexOf(mark) === last))
  const whole = hasDecimals ? d.slice(0, last) : d, part = hasDecimals ? d.slice(last + 1) : ''
  if (!/^\d*$/.test(whole) && !/^\d{1,3}(?:([.,])\d{3})(?:\1\d{3})*$/.test(whole)) return null
  if (hasDecimals && whole.includes(mark)) return null   // "1,234,56" can be anything
  const n = Number(`${whole.replace(/\D/g, '') || '0'}.${part || '0'}`), out = Math.round(n * 10 ** most)
  if ((most === 0 && !Number.isInteger(n)) || out > MOST_AMOUNT) return null
  return p.minus && out ? -out : out
}

const list = (words: string): string[] => words.split('|')
const YES = new Set(list('yes|y|true|1|si|s|oui|ja|x|opted in|opt in|granted|accepted|aceptado|subscribed')), NO = new Set(list('no|n|false|0|non|nein|opted out|opt out|denied|rejected|rechazado|unsubscribed|none'))
/** what fever's word for the state of a ticket means. gone: nobody ever paid for it. "cancelled" is not here, because it does not say what happened to the money: staff are asked */
const STATES = new Map<string, 'back' | 'valid' | 'used' | 'gone'>([
  ...list('refunded|refund|fully refunded|reembolsado|reembolsada|reembolso|devuelto|devuelta|paid back|rembourse|rimborsato|erstattet').map(w => [w, 'back'] as const),
  ...list('active|valid|confirmed|paid|purchased|transferred|completed|complete|issued|success|successful|booked|sold|activo|activa|valido|valida|pagado|pagada|confirmado|confirmada|comprado|comprada|completado|completada|emitido|emitida|transferido|vendido|vendida').map(w => [w, 'valid'] as const),
  ...list('used|redeemed|validated|scanned|checked in|attended|usado|usada|validado|validada|canjeado|canjeada|escaneado|escaneada').map(w => [w, 'used'] as const),
  ...list('failed|payment failed|declined|unpaid|pending|pending payment|payment pending|abandoned|fallido|fallida|rechazado|rechazada|impagado|pendiente|pendiente de pago').map(w => [w, 'gone'] as const),
])
export const stateWord = (v: string): string => cut(heading(v), 60)
/** why this is no order number; null when it is one */
function noNumber(v: string): string | null {
  if (!v) return 'there is no order number'
  if (/^\d([.,]\d+)?e\+?\d+$/i.test(v)) return `a table program has shortened the order number to “${v}”`
  return v.length > 64 || /\s/.test(v) || holdsAddress(v) ? 'what stands there is not an order number' : null
}
/** "#7001" and "7001.0" are 7001 */
const numberIn = (v: string): string => cell(v).replace(/^#(?=\w)/, '').replace(/^(\d+)\.0$/, '$1')

// ---- from the file to a table ----

export interface Table {
  /** the names of the columns, each only once */
  header: string[]
  /** columns about a guest: never offered */
  personal: boolean[]
  rows: { row: number; cells: string[] }[]
  /** rows that could not even be cut into cells */
  broken: { row: number; reason: string }[]
}
/** the whole file cannot be read, with the sentence for staff */
export class Unreadable extends Error {}

const EXCEL = 'this is an excel file. open it, save it as csv, and choose that one.'
/** the text of the file, whatever program has written it */
function textOf(b: Uint8Array): string {
  const starts = (...first: number[]): boolean => first.every((x, i) => b[i] === x), nought = (odd: number): number => b.subarray(0, 400).filter((x, i) => x === 0 && i % 2 === odd).length, some = Math.min(b.length, 400) / 5
  if (starts(0x50, 0x4b, 3, 4) || starts(0xd0, 0xcf, 0x11, 0xe0)) throw new Unreadable(EXCEL)
  if (starts(0xff, 0xfe) || nought(1) > some) return new TextDecoder('utf-16le').decode(b)
  if (starts(0xfe, 0xff) || nought(0) > some) return new TextDecoder('utf-16be').decode(b)
  const text = new TextDecoder('utf-8').decode(b), lost = text.match(/\ufffd/g)?.length ?? 0
  // one broken sign does not make it another alphabet: only when more is lost than read
  return lost && lost >= (text.match(/[\u0080-\ufffc]/g)?.length ?? 0) ? new TextDecoder('windows-1252').decode(b) : text
}
/** whether a line ends inside a quoted cell, which then goes on in the next line. The same rule as parseCsv, which reads the cells afterwards */
function endsOpen(line: string, separator: string, open: boolean): boolean {
  let start = !open
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (open) { if (c === '"') { if (line[i + 1] === '"') i++; else open = false } }
    else if (c === separator) start = true
    else if (c === '"' && start) { open = true; start = false }
    else if (c.trim()) start = false
  }
  return open
}
/**
 * Rows with their numbers, as a table program counts them. cells null: a quote that is never closed. It costs its own line only, and does not swallow what follows.
 * width: how many cells the heading has. Two stray quotes in two rows look like one long cell, but then there are whole rows in it.
 */
function rowsOf(lines: string[], separator: string, width = 0): { row: number; cells: string[] | null }[] {
  const out: { row: number; cells: string[] | null }[] = []
  const isRow = (line: string): boolean => (line.includes('"') && !endsOpen(line, separator, false) ? parseCsv(line, separator)[0]?.length : line.split(separator).length) === width
  for (let i = 0; i < lines.length; i++) {
    let last = i, open = lines[i].includes('"') && endsOpen(lines[i], separator, false)
    while (open && last - i < 50 && last + 1 < lines.length) open = endsOpen(lines[++last], separator, true)
    let cells = open ? null : last > i || lines[i].includes('"') ? parseCsv(lines.slice(i, last + 1).join('\n'), separator)[0] ?? [''] : lines[i].split(separator).map(c => c.trim())
    if (cells && last > i && width && (cells.length !== width || lines.slice(i + 1, last).some(isRow) || (isRow(lines[i]) && isRow(lines[last])))) cells = null
    out.push({ row: out.length + 1, cells })
    if (cells) i = last
  }
  return out
}
const filled = (cells: string[]): number => cells.filter(c => c.trim()).length
/** how many cells most rows have */
function widthOf(rows: { cells: string[] | null }[]): { width: number; rows: number } {
  const count = new Map<number, number>()
  for (const { cells } of rows) if (cells && cells.length > 1 && filled(cells)) count.set(cells.length, (count.get(cells.length) ?? 0) + 1)
  const [width, n] = [...count].sort((a, b) => b[0] * b[1] - a[0] * a[1])[0] ?? [0, 0]
  return { width, rows: n }
}
/** a heading names things: no day and no number stands in it */
const onlyNames = (cells: string[]): boolean => cells.every(c => !/\d/.test(c) || (!partsOf(c) && !dayIn(c, 'dmy') && !dayIn(c, 'mdy')))

/** the file as a table: any alphabet, commas, semicolons, tabs or bars, with or without lines above the heading. Throws Unreadable with the sentence for staff */
export function openFile(bytes: Uint8Array): Table {
  const text = textOf(bytes)
  if (/^\s*<(\?xml|!doctype|html|table)/i.test(text)) throw new Unreadable(EXCEL)
  if (text.startsWith('%PDF')) throw new Unreadable('this is not a list. choose the list of orders, saved as csv.')
  const lines = text.split(/\r\n|\r|\n/)
  while (lines.length && !lines.at(-1)!.trim()) lines.pop()
  if (!lines.length) throw new Unreadable('there is nothing in that file.')
  const said = /^\s*"?sep=(.)"?\s*$/i.exec(lines[0])?.[1]   // a line for excel, which does not show it
  if (said) lines.shift()
  const head = lines.slice(0, 200), separator = said ?? [',', ';', '\t', '|'].map(s => ({ s, ...widthOf(rowsOf(head, s)) })).sort((a, b) => b.width * b.rows - a.width * a.rows)[0].s
  const top = rowsOf(head, separator), { width } = widthOf(top), at = top.findIndex(r => r.cells && filled(r.cells) >= Math.max(2, width / 2) && onlyNames(r.cells))
  if (width < 2) throw new Unreadable('that file has only one column. choose the list of orders, saved as csv.')
  if (at < 0) throw new Unreadable('the names of the columns are missing in that file. its first row has to say what is in each column.')
  const used = new Map<string, number>(), header = top[at].cells!.map((c, i) => {
    const name = cut(cell(c), 180) || `column ${i + 1}`, n = (used.get(name) ?? 0) + 1
    used.set(name, n)
    return n > 1 ? `${name} (${n})` : name
  })
  const all = rowsOf(lines, separator, header.length), rows: Table['rows'] = [], broken: Table['broken'] = [], same = JSON.stringify(top[at].cells)
  for (const { row, cells } of all.slice(all.findIndex(r => JSON.stringify(r.cells) === same) + 1)) {
    if (!cells) broken.push({ row, reason: 'a quotation mark in it is never closed' })
    else if (!filled(cells)) continue
    else if (cells.slice(header.length).some(c => c.trim())) broken.push({ row, reason: 'it has more columns than the heading' })
    else rows.push({ row, cells })
  }
  const count = rows.length + broken.length
  if (!count) throw new Unreadable('there are no orders in that file, only the names of the columns.')
  if (count > MOST_ROWS) throw new Unreadable(`that file has ${count.toLocaleString('en')} rows. ${MOST_ROWS.toLocaleString('en')} is the most: choose fewer days.`)
  const personal = header.map((h, i) => aboutGuests(heading(h), rows, i))
  // a "name" beside an email address is the guest's
  return { header, personal: header.map((h, i) => personal[i] || (JUST_A_NAME.test(heading(h)) && !!(personal[i - 1] || personal[i + 1]))), rows, broken }
}
const samples = (rows: Table['rows'], column: number, most = 200): string[] => { const out: string[] = []; for (const r of rows) { const v = cell(r.cells[column]); if (v && out.push(v) >= most) break } return out }
const share = (values: string[], is: (v: string) => boolean): number => (values.length ? values.filter(is).length / values.length : 0)
const ADDRESS = /[^\s@]@[^\s@]+\.[^\s@]/, PHONE = /^(\+|00)\d[\d ().-]{7,}$/
const yesOrNo = (v: string): boolean => YES.has(fold(v)) || NO.has(fold(v))
/** by its name or by what is in it */
function aboutGuests(name: string, rows: Table['rows'], column: number): boolean {
  const values = samples(rows, column, 2000)
  if (share(values, v => ADDRESS.test(v)) > .1 || share(values, v => PHONE.test(v)) > .5) return true
  return personalHeading(name) && !(CONSENT.test(name) && values.length > 0 && values.every(yesOrNo))
}
/** the columns staff can choose from: none about a guest, and none that has neither a name nor anything in it */
export const offeredIn = (t: Table): number[] => t.header.flatMap((name, i) => (t.personal[i] || (name === `column ${i + 1}` && !samples(t.rows, i, 1).length) ? [] : [i]))
/** a few different values of a column, to show staff what is in it. A column about guests shows none */
export function examplesOf(t: Table, column: number): string[] {
  return t.personal[column] ? [] : [...new Set(samples(t.rows, column).filter(v => !ADDRESS.test(v)))].slice(0, 2).map(v => (v.length > 40 ? `${cut(v, 39)}…` : v))
}
/** whether a column holds what its heading promises */
export function fitsIn(t: Table): (holds: Holds, column: number) => boolean {
  const kept = new Map<number, string[]>()
  return (holds, column) => {
    const v = kept.get(column) ?? samples(t.rows, column)
    kept.set(column, v)
    if (t.personal[column]) return false
    if (!v.length || holds === 'any') return true   // an empty column brings nothing today, and something in the next file
    const most = (is: (v: string) => boolean): boolean => share(v, is) >= .5, day = (x: string): boolean => !!(dayIn(x, 'dmy') ?? dayIn(x, 'mdy')), distinct = new Set(v).size
    switch (holds) {
      case 'number': return most(x => !noNumber(numberIn(x)) && !dayIn(x, 'dmy'))
      case 'day': return most(day)
      case 'clock': return most(x => !!clockOf(fold(x)))
      case 'amount': return most(x => { const p = partsOf(x); return !!p && (!p.sign || !!currenciesOf(p.sign)) && !day(x) })
      case 'count': return most(x => /^-?\d{1,3}([.,]0+)?$/.test(x))
      case 'name': return most(x => /\p{L}/u.test(x) && !day(x))
      case 'state': return distinct <= 30 && most(x => /\p{L}/u.test(x) && !day(x))
      case 'currency': return most(x => !!currenciesOf(x))
      case 'yes': return most(yesOrNo)
      // each ticket has its own. A row that comes once more further down, because two lists were put together, says nothing against it
      case 'codes': { const rows = t.rows.filter(r => cell(r.cells[column])).slice(0, v.length).map(r => r.cells.join('\n')); return distinct >= rows.filter((r, i) => rows.indexOf(r) === i || rows[i - 1] === r).length * .8 }
    }
  }
}

// ---- what staff have said ----

/** what the price holds already. none: the discount still comes off, and fever's fee comes on top */
export type PriceHolds = 'none' | Extra | 'both'
export interface Said {
  /** by the event's number or name: the exhibition it is, or null when it is not one of ours */
  runs: Record<string, string | null>
  words: Record<string, 'back' | 'cancelled' | 'valid'>
  dates: 'dmy' | 'mdy' | null; zone: 'venue' | 'utc' | null; price_is: 'each' | 'row' | null
  /** whether fever's fee and the discount are in the price already */
  holds: Partial<Record<Extra, 'yes' | 'no'>>
  /** the heading of the amount for which staff have said whether it is for the row or for the whole order */
  whole: string | null
  /** the same for fever's fee and for the discount: one ticket or the row · the row or, the same in every row, the whole order */
  each: Partial<Record<Extra, 'each' | 'row'>>; all: Partial<Record<Extra, 'order' | 'row'>>
}
/** the amounts beside the price */
export type Extra = 'fee' | 'discount'
const EXTRAS: Extra[] = ['fee', 'discount']
export interface FileRun { id: string; name: string; city: string; currency: string; timezone: string; ended: boolean }
type Settings = Pick<FeverFileInput, 'columns' | 'words' | 'zone' | 'dates' | 'price_is'>
export const NOTHING_SAID: Said = { runs: {}, words: {}, dates: null, zone: null, price_is: null, holds: {}, whole: null, each: {}, all: {} }

/** the guess for this very file. A column that is called just "city" can be the guest's: it is taken for the event's only when our exhibitions are in these cities */
function guessFor(t: Table, runs: FileRun[]): Matched {
  const out = guessColumns(t.header, fitsIn(t)), cities = new Set(runs.map(r => heading(r.city)))
  const city = t.header.findIndex((n, i) => !t.personal[i] && (/^(event|venue|plan) city$|^ciudad (del )?(evento|plan|recinto)$/.test(heading(n)) || (/^(city|ciudad|stadt|ville|citta|cidade)$/.test(heading(n)) && share(samples(t.rows, i), v => cities.has(heading(v))) > .9)))
  return city < 0 ? out : { ...out, city }
}
/** the first choice for a file: what was matched the last time wins over a guess, also when staff said that a column is of no use */
export function firstChoice(t: Table, last: Settings | null, shows: { ref?: string; run_id: string | null; ignored: boolean }[], runs: FileRun[]): { matched: Matched; said: Said } {
  const matched = guessFor(t, runs), kept = last?.columns ?? {}, names = t.header.map(heading)
  const again: Matched = {}
  for (const { key } of FIELDS) if (kept[key]) { const at = names.findIndex((n, i) => n === heading(kept[key]) && !t.personal[i]); if (at >= 0) again[key] = at }
  // what staff have matched with one thing is not guessed to be another
  for (const { key } of FIELDS) if (kept[key] === '' || Object.values(again).some(at => at === matched[key])) delete matched[key]
  Object.assign(matched, again)
  // an answer goes with its column: what was said about "amount" says nothing about "net price"
  const same = (...keys: Field[]): boolean => keys.some(k => matched[k] !== undefined && names[matched[k]!] === heading(kept[k] ?? ''))
  /** what was said the last time and is still an answer */
  const said = <V extends string>(ending: string, answers: V[]): Partial<Record<Extra, V>> => Object.fromEntries(EXTRAS.flatMap(f => { const v = same(f) && answers.find(a => a === kept[f + ending]); return v ? [[f, v]] : [] }))
  return {
    matched, said: {
      runs: Object.fromEntries(shows.flatMap(w => (w.ref && (w.run_id || w.ignored) ? [[w.ref, w.run_id]] : []))), words: { ...last?.words }, dates: last?.dates ?? null, zone: last && kept.zone_said && same('sold') ? last.zone : null, price_is: last && same('price') ? last.price_is : null,
      holds: same('price', 'total') ? said('_in', ['yes', 'no']) : {}, whole: kept.whole || null, each: said('_is', ['each', 'row']), all: said('_all', ['order', 'row']),
    },
  }
}
/** another column for something, or none. What was said about the one before does not hold for it */
export function columnFor(m: Matched, said: Said, key: Field, column: number | null): { matched: Matched; said: Said } {
  const { [key]: _, ...matched } = m, without = <V,>(of: Partial<Record<Extra, V>>): Partial<Record<Extra, V>> => Object.fromEntries(Object.entries(of).filter(([f]) => f !== key)) as Partial<Record<Extra, V>>
  if (column !== null) (matched as Matched)[key] = column
  const amount = key === 'price' || key === 'total', clock = key === 'sold' || key === 'sold_time'
  return { matched, said: { ...said, each: without(said.each), all: without(said.all), holds: amount ? {} : without(said.holds), price_is: amount ? null : said.price_is, whole: amount ? null : said.whole, zone: clock ? null : said.zone } }
}
/**
 * What the next file remembers. Some answers have no place of their own in the settings and stand with the columns.
 * last: what was remembered so far. A file without any discount does not make us forget what staff have said about discounts.
 */
export function settingsOf(t: Table, m: Matched, r: Reading, said: Said, runs: FileRun[], last: Settings | null = null): Settings {
  const offered = guessFor(t, runs), asks = (kind: Ask['kind'], of?: string): boolean => r.asks.some(a => a.kind === kind && (!of || ('of' in a && a.of === of) || ('parts' in a && a.parts.some(p => p === of))))
  // a column in use for something else was not called of no use: the next file can have a total of another name
  const columns: Record<string, string> = Object.fromEntries(FIELDS.flatMap(({ key }) => (m[key] !== undefined ? [[key, t.header[m[key]!]]] : offered[key] !== undefined && !Object.values(m).includes(offered[key]) ? [[key, '']] : [])))
  const keep = (name: string, asked: boolean, now: string | null | undefined, ...of: Field[]): void => {
    const v = asked ? now : of.some(k => columns[k] && heading(columns[k]) === heading(last?.columns[k] ?? '')) ? last?.columns[name] : null
    if (v) columns[name] = cut(v, 200)
  }
  keep('zone_said', asks('zone'), said.zone && 'yes', 'sold')
  keep('whole', asks('whole', 'price'), said.whole, 'price', 'total')
  for (const f of EXTRAS) { keep(`${f}_in`, asks('holds', f), said.holds[f], f); keep(`${f}_is`, asks(f), said.each[f], f); keep(`${f}_all`, asks('whole', f), said.all[f], f) }
  return { columns, words: Object.fromEntries(Object.entries(said.words).slice(-60)), zone: said.zone ?? 'venue', dates: r.dates ?? said.dates, price_is: r.price_is ?? said.price_is }
}

// ---- from the table to orders ----

/** a question that only staff can answer, with an order of the file as the example. Amounts in whole minor units */
export type Ask =
  | { kind: 'dates'; text: string; dmy: string; mdy: string; said: Said['dates'] }
  | { kind: 'zone'; ref: string; city: string; file: { date: string; time: string }; utc: { date: string; time: string }; said: Said['zone'] }
  | { kind: 'price' | Extra; ref: string; tickets: number; /** when the order has others too: which */ name: string | null; row: number; each: number; currency: string; said: 'each' | 'row' | null }
  | { kind: 'whole'; of: 'price' | Extra; ref: string; rows: number; once: number; sum: number; currency: string; said: 'order' | 'row' | null }
  | { kind: 'holds'; ref: string; tickets: number; /** the price of its tickets, or the one amount the file has for the order */ of: 'price' | 'total'; /** which of the two are not known */ parts: Extra[]; price: number; discount: number; fee: number; choices: { value: PriceHolds; paid: number }[]; currency: string; said: PriceHolds | null }
  | { kind: 'word'; word: string; rows: number; said: 'back' | 'cancelled' | 'valid' | null }
export interface Reading {
  orders: FeverOrderIn[]; shows: FeverFileInput['shows']; left_out: { row: number; reason: string }[]
  /** rows of events that are not ours · sales that count without their visit day, because it could not be read */
  not_ours: number; no_visit_day: { row: number; reason: string }[]
  /** currency: what the file has it in, when that is not what the exhibition chosen for it is priced in */
  events: { ref: string; name: string; rows: number; currency: string | null }[]
  /** rows that stand in the file a second time. once: with the code of the same ticket, so they are left out · twice: without one, so they count */
  once: number; twice: number
  asks: Ask[]
  /** what has to be said before the file can be loaded */
  open: string[]
  /** a column that cannot be what it was taken for */
  wrong: Partial<Record<Field, string>>
  /**
   * what the file adds up to, for each currency, so that staff can compare it with fever's own report. Tickets that were paid back later count too, as in our reports.
   * back_fee: how much of what went back was fever's fee. Our reports leave that out
   */
  sums: { currency: string; orders: number; tickets: number; paid: number; fee: number; back: number; back_fee: number }[]
  /** the first and the last day of sale of these orders, as the file has them */
  days: { from: string; to: string } | null
  dates: Said['dates']; price_is: Said['price_is']
}
class Left extends Error {}
/** the exhibition of a file without a column for the event */
export const WHOLE_FILE = 'file'

interface Line {
  /** text: all of the row */
  row: number; text: string; ref: string; show: { ref: string; name: string }; sold: Day; currency: string; qty: number
  /** its ticket as the file has it · its tickets: one kind, or those of a list like "2 x adult, 1 x child" */
  name: string; kinds: Counted[]
  /** as they stand in the file, for one ticket, for the row or for the whole order */
  price: number | null; discount: number; fee: number | null; total: number | null; back: number; back_at: Day | null
  /** the row is money going back, not a sale */
  minus: boolean
  state: 'valid' | 'used' | 'cancelled' | 'back' | null
  visit: { date: string; time: string | null } | null; code: string | null; words: Pick<FeverOrderIn, 'source' | 'medium' | 'campaign' | 'content' | 'term' | 'site' | 'channel' | 'promo' | 'news'>
}
interface Counted { name: string; qty: number }
/** whom an amount in a row is for: one ticket, the tickets of the row, or, the same in every row, the whole order */
type Basis = 'each' | 'row' | 'order'
/** off: the discount still comes off the price · on: fever's fee comes on top of it */
interface Meaning { price_is: 'each' | 'row'; fee: Basis; discount: Basis; off: boolean; on: boolean; total_is: 'order' | 'row' }
const BASES = ['row', 'each', 'order'] as const, BOTH = [true, false]
/** every way the amounts of a row can be meant */
const MEANINGS: Meaning[] = (['each', 'row'] as const).flatMap(price_is => BASES.flatMap(fee => BASES.flatMap(discount => BOTH.flatMap(off => BOTH.flatMap(on => (['order', 'row'] as const).map(total_is => ({ price_is, fee, discount, off, on, total_is })))))))
export const holdsIt = (h: PriceHolds, f: Extra): boolean => h === 'both' || h === f
interface Amounts { price: number | null; discount: number; fee: number | null }
/** what the guest paid, when the amounts mean this */
const paidFor = (a: Amounts, m: Pick<Meaning, 'off' | 'on'>): number => (a.price ?? 0) - (m.off ? a.discount : 0) + (m.on ? a.fee ?? 0 : 0)
const sum = <T>(of: T[], n: (x: T) => number): number => of.reduce((all, x) => all + n(x), 0)
const groupBy = <T>(of: T[], key: (x: T) => string): T[][] => { const m = new Map<string, T[]>(); for (const x of of) { const k = key(x), l = m.get(k); if (l) l.push(x); else m.set(k, [x]) } return [...m.values()] }

/** quoted only when it is a try at what should stand there: a guest's name or birthday in the wrong column must not get into a list that is kept */
const notDay = (v: string): string => { const d = /^(20[2-4]\d[./-]\d{1,2}[./-]\d{1,2}|\d{1,2}[./-]\d{1,2}[./-]20[2-4]\d)(?!\d)/.exec(v)?.[0]; return d ? `“${d}” is not a day` : 'what stands there is not a day' }
const notAmount = (v: string): string => (/^[^\p{L}@]{1,8}$/u.test(v) && /^\D*(\d\D*){1,6}$/.test(v) ? `“${v}” is not an amount` : 'what stands there is not an amount')

/**
 * Reads the whole file with what is known so far, again after every answer. The orders are complete only when nothing is open any more;
 * until then the first way of reading stands in, so that the questions have an example.
 */
export function readOrders(t: Table, m: Matched, said: Said, runs: FileRun[], now: Date): Reading {
  const all = (...fields: Field[]): string[] => fields.flatMap(f => (m[f] === undefined ? [] : t.rows.map(r => cell(r.cells[m[f]!]))))
  const run = (ref: string): FileRun | undefined => runs.find(r => r.id === said.runs[ref])
  const asks: Ask[] = [], wrong: Reading['wrong'] = {}, left_out = [...t.broken], no_visit_day: Reading['no_visit_day'] = []
  const decimal = decimalIn(all('price', 'total', 'fee', 'discount', 'back'))
  const ways = new Map(all('sold', 'visit_date', 'back_at').map(v => [wayOf(v), v])), found = ways.has('dmy') === ways.has('mdy') ? null : ways.has('dmy') ? 'dmy' : 'mdy', unsure = !found && ways.get('both')
  const dates = found ?? (unsure ? said.dates : null), way = dates ?? 'dmy'
  if (unsure) asks.push({ kind: 'dates', text: NUMBERS.exec(unsure)![0], dmy: dayIn(NUMBERS.exec(unsure)![0], 'dmy')!.date, mdy: dayIn(NUMBERS.exec(unsure)![0], 'mdy')!.date, said: said.dates })
  const lists = share(all('ticket').filter(Boolean), v => !!countedIn(v)) >= .9
  // "2027-03-01 00:00:00" in every row is a day and no time
  const midnight = all('sold').every(v => (dayIn(v, way)?.time ?? '00:00') === '00:00'), latest = new Date(+now + 86_400_000).toISOString().slice(0, 10)
  const words = new Map<string, number>(), events = new Map<string, Reading['events'][number]>(), first = new Map<string, Line>(), read: Line[] = []

  for (const { row, cells } of t.rows) {
    // somebody's address does not leave this computer, in whatever column it stands
    const get = (f: Field): string => (m[f] === undefined ? '' : cell(cells[m[f]!])), word = (f: Field, most = 300): string | null => { const v = get(f); return holdsAddress(v.replace(/\s@|@\s/g, ' ')) ? null : cut(v, most) || null }
    const day = (f: Field): Day | null => { const v = get(f), d = v ? dayIn(v, way) : null; if (v && !d) throw new Left(notDay(v)); return d }
    try {
      const ref = numberIn(get('order')), bad = m.order === undefined ? 'nobody has said which column holds the order number' : noNumber(ref)
      if (bad) throw new Left(bad)
      const before = first.get(ref)   // some lists say the day and the event only in the first row of an order
      const show = showIn(m, get) ?? before?.show
      if (!show) throw new Left('it does not say which event it is')
      const event = events.get(show.ref) ?? { ...show, rows: 0, currency: null }
      event.rows++
      events.set(show.ref, event)
      const sold = day('sold') ?? before?.sold
      if (!sold) throw new Left('there is no day of sale')
      if (sold.date > latest) throw new Left(`${mediumDate(sold.date, 'en')} has not come yet`)
      if (midnight && sold.ahead === null) sold.time = null
      const later = m.sold_time !== undefined && get('sold_time') ? clockOf(fold(get('sold_time'))) : null
      const list = lists ? countedIn(word('ticket', 1000) ?? '') : null, listed = list?.filter(k => !FEE_ROW.test(heading(k.name))) ?? [], name = listed.length || !list ? word('ticket', 200) ?? 'ticket' : list[0].name
      const count = get('qty'), n = count ? /^(-?)(\d{1,6})(?:[.,]0+)?$/.exec(count) : null, qty = listed.length ? sum(listed, k => k.qty) : n ? +n[2] : 1
      if (count && !n) throw new Left('what stands there is not a number of tickets')
      if (!qty) throw new Left('there is no ticket in it')
      if (qty > MOST_QTY) throw new Left(`${qty.toLocaleString('en')} tickets in one row are too many`)
      const named = get('currency'), theirs = run(show.ref)?.currency, known = named ? currenciesOf(named) : null
      if (named && !known) throw new Left('what stands there is not a currency')
      const inPrice = named ? null : currenciesOf(partsOf(get('price') || get('total'))?.sign ?? '')
      const currency = known ? (theirs && known.includes(theirs) ? theirs : known[0]) : theirs ?? before?.currency ?? inPrice?.[0] ?? 'USD'
      const amount = (f: Field): number | null => { const v = get(f); if (!v || /^[-–—]$/.test(v)) return null; const a = amountIn(v, currency, decimal); if (a === null) { const other = currenciesOf(partsOf(v)?.sign ?? ''); throw new Left(other?.some(c => QUOTED.has(c)) && !other.includes(currency) ? `“${cut(v, 20)}” is not in ${currency}` : notAmount(v)) } return a }
      const price = amount('price'), total = amount('total'), fee = amount('fee'), state = stateWord(get('state'))
      if (holdsAddress(get('state'))) throw new Left('what stands there is not a state')   // it would be asked about, and kept for the next file
      const means = state ? (said.words[state] as Said['words'][string] | undefined) ?? STATES.get(state) : undefined
      if (means === 'gone') throw new Left(`nobody has paid for it: its state is “${state}”`)
      if (state && !STATES.has(state)) words.set(state, (words.get(state) ?? 0) + 1)
      if (state && !means) throw new Left('nobody has said what its state means')   // the word itself could be a guest's name, when the wrong column was chosen
      let visit: Line['visit'] = null
      try {
        const v = day('visit_date'), at = v?.ahead != null ? clockAt(utcOf(v.date, v.time!) - v.ahead * 60_000, run(show.ref)?.timezone ?? 'UTC') : v, own = get('visit_time') ? clockOf(fold(get('visit_time'))) ?? dayIn(get('visit_time'), way) : null
        // midnight is what a list prints when there is no entry time
        if (at) visit = { date: at.date, time: [own?.time, at.time].find(x => x && x !== '00:00') ?? null }
      } catch (e) { if (!(e instanceof Left)) throw e; no_visit_day.push({ row, reason: e.message }) }
      const line: Line = {
        row, text: cells.join('\n'), ref, show, sold: later && sold.ahead === null ? { ...sold, ...later } : sold, currency, name, kinds: listed.length ? listed : [{ name, qty }], qty, price: price && Math.abs(price), discount: Math.abs(amount('discount') ?? 0), fee: fee && Math.abs(fee), total,
        back: Math.abs(amount('back') ?? 0), back_at: day('back_at'), minus: !!n?.[1] || (price ?? total ?? 0) < 0, state: means ?? null, visit, code: word('code'),
        words: { source: word('source'), medium: word('medium'), campaign: word('campaign'), content: word('content'), term: word('term'), site: word('site'), channel: word('channel')?.toLowerCase().replace(/[\s_-]+/g, '-') ?? null, promo: word('promo'), news: YES.has(fold(get('news'))) ? true : NO.has(fold(get('news'))) ? false : null },
      }
      if (!before) first.set(ref, line)
      read.push(line)
    } catch (e) { if (!(e instanceof Left)) throw e; left_out.push({ row, reason: e.message }) }
  }

  // ---- what only staff can say ----
  const { lines, once, twice } = onceEach(read, ref => !!run(ref)), sales = lines.filter(l => !l.minus), groups = groupBy(sales, l => l.ref), many = groups.filter(g => g.length > 1)
  const clockLine = sales.find(l => { const r = run(l.show.ref); return l.sold.time && l.sold.ahead === null && r && aheadOf(utcOf(l.sold.date, l.sold.time), r.timezone) !== 0 }), place = clockLine && run(clockLine.show.ref)!
  if (clockLine && place) asks.push({ kind: 'zone', ref: clockLine.ref, city: place.city, file: { date: clockLine.sold.date, time: clockLine.sold.time! }, utc: clockAt(utcOf(clockLine.sold.date, clockLine.sold.time!), place.timezone), said: said.zone })
  // "3" in each of three rows is how many tickets the order has, and each row is one of them
  if (many.some(g => new Set(g.map(l => l.name)).size < g.length) && many.length > 1 && groups.filter(g => g.every(l => l.qty === g.length)).length >= groups.length * .95)
    for (const l of many.flat()) if (l.kinds.length === 1) { l.qty = 1; l.kinds = [{ name: l.name, qty: 1 }] }

  // the ways of reading the amounts that go with the totals in the file, and with what staff have said. Only what they do not have in common is asked
  let fits = m.price !== undefined && m.total !== undefined ? fitting(groups) : MEANINGS
  const common = <K extends keyof Meaning>(k: K): Meaning[K] | undefined => (fits.every(w => w[k] === fits[0][k]) ? fits[0][k] : undefined)
  const only = (is: (w: Meaning) => boolean): void => { const left = fits.filter(is); if (left.length) fits = left }
  /** the order for a question: one of a single row, when there is one, so that what stands there is all of it */
  const example = (is: (l: Line) => unknown): Line | undefined => groups.find(g => g.length === 1 && is(g[0]))?.[0] ?? sales.find(is)
  /**
   * an amount that stands the same in every row of an order can be the whole order's: counted once for each row, three tickets would bring three times the money.
   * A total is asked about as soon as one order has it so: two adults have the same one beside them too where it is each row's own. And what was said about a fee holds for a list of adults
   */
  const inAll = (f: 'price' | 'total' | Extra): Line[] | null => {
    const of = many.filter(g => g.some(l => l[f])), same = of.filter(g => g.every(l => l[f] === g[0][f])), differ = same.filter(g => g.some(l => l.name !== g[0].name || l.qty !== g[0].qty || l.price !== g[0].price)), odd = differ.find(g => g.every(l => l.qty === 1)) ?? differ[0]
    return same.length && (f === 'total' || (same.length === of.length && (odd || (f !== 'price' && said.all[f]) || /\b(total|order|pedido|amount|importe|paid|pagado|revenue|ingresos)\b/.test(heading(t.header[m[f]!]))))) ? odd ?? same[0] : null
  }
  const whole = (of: 'price' | Extra, f: 'price' | 'total' | Extra, g: Line[], said: 'order' | 'row' | null): void => { asks.push({ kind: 'whole', of, ref: g[0].ref, rows: g.length, once: g[0][f]!, sum: g[0][f]! * g.length, currency: g[0].currency, said }) }
  const forTwo = (kind: 'price' | Extra, l: Line, said: 'each' | 'row' | null): void => { asks.push({ kind, ref: l.ref, tickets: l.qty, name: many.some(g => g[0].ref === l.ref) ? l.name : null, row: l[kind]!, each: l[kind]! * l.qty, currency: l.currency, said }) }

  const key = m.price !== undefined && m.total === undefined ? 'price' : m.total !== undefined && m.price === undefined ? 'total' : null, inEach = key && inAll(key)
  if (inEach) whole('price', key, inEach, said.whole === t.header[m[key]!] ? (key === 'total' ? 'order' : 'row') : null)
  const several = example(l => l.qty > 1 && l.price), told = common('price_is'), price_is = !several ? null : told ?? said.price_is
  if (several && !told) forTwo('price', several, said.price_is)
  if (price_is) only(w => w.price_is === price_is)
  const basis: Record<Extra, Basis> = { fee: 'row', discount: 'row' }
  for (const f of EXTRAS) {
    // a discount that is off the price already changes no sum, whomever it was for
    if (f === 'discount' && (key === 'total' || (common('off') ?? said.holds.discount !== 'yes') === false)) continue
    const can = (b: Basis): boolean => fits.some(w => w[f] === b), all = can('order') && (can('row') || can('each')) ? inAll(f) : null
    if (all) whole(f, f, all, said.all[f] ?? null)
    if (can('order') && (all ? said.all[f] === 'order' : !can('row') && !can('each'))) basis[f] = 'order'
    else {
      const few = can('row') && can('each') ? example(l => l.qty > 1 && l[f]) : undefined, ask = few && !doubled(groups, f)
      if (ask) forTwo(f, few, said.each[f] ?? null)
      basis[f] = ask ? said.each[f] ?? 'row' : can('row') || !can('each') ? 'row' : 'each'
    }
    only(w => w[f] === basis[f])
  }
  // is the discount off already, and is fever's fee in it? Where only the whole order's amount is known, a discount is off
  // A total that comes out without the fee can mean two things: the fee is in both, or in neither
  const off = key === 'total' || !sales.some(l => l.discount) ? true : common('off'), on = !sales.some(l => l.fee) ? true : common('on') || undefined
  const meaning: Meaning = { price_is: price_is ?? 'row', ...basis, off: off ?? true, on: on ?? key !== 'total', total_is: common('total_is') ?? 'order' }
  if (off === undefined || on === undefined) {
    const inOrder = (g: Line[]): { price: number; discount: number; fee: number } => { const all = amountsOf(g, meaning); return { price: key === 'total' ? totalOf(g, 'order') ?? 0 : sum(all, a => a.price ?? 0), discount: key === 'total' ? 0 : sum(all, a => a.discount), fee: sum(all, a => a.fee ?? 0) } }
    // the best example has both, not the same amount of them, and is one ticket
    const telling = (g: Line[]): number => {
      const a = inOrder(g), asked = [...(off === undefined ? [a.discount] : []), ...(on === undefined ? [a.fee] : [])].filter(Boolean).length
      return !a.price || !asked ? 0 : asked * 8 + (a.discount !== a.fee ? 4 : 0) + (g.length === 1 ? (g[0].qty === 1 ? 3 : 2) : 0)
    }
    const [best] = groups.reduce<[Line[] | null, number]>((b, g) => { const n = telling(g); return n > b[1] ? [g, n] : b }, [null, 0])
    if (best) {
      const a = inOrder(best), parts = EXTRAS.filter(f => (f === 'fee' ? on : off) === undefined), choices = (['none', 'discount', 'fee', 'both'] as const)
        .map(value => ({ value, paid: paidFor(a, { off: off ?? !holdsIt(value, 'discount'), on: on ?? !holdsIt(value, 'fee') }) })).filter((c, i, l) => c.paid >= 0 && l.findIndex(x => x.paid === c.paid) === i)
      const mine = { off: off ?? said.holds.discount !== 'yes', on: on ?? said.holds.fee !== 'yes' }, answer = (parts.every(f => said.holds[f]) && choices.find(c => c.paid === paidFor(a, mine))?.value) || null
      asks.push({ kind: 'holds', ref: best[0].ref, tickets: sum(best, l => l.qty), of: key === 'total' ? 'total' : 'price', parts, ...a, choices, currency: best[0].currency, said: answer })
      if (answer) Object.assign(meaning, mine)
    }
  }
  for (const [word, rows] of [...words].slice(0, MOST_WORDS)) asks.push({ kind: 'word', word, rows, said: said.words[word] ?? null })

  if (words.size > MOST_WORDS) wrong.state = `that column holds ${words.size} different words: choose another one`
  if (events.size > MOST_EVENTS) wrong[m.event !== undefined ? 'event' : 'event_ref'] = `that column holds ${events.size.toLocaleString('en')} different events: choose another one`
  const kinds = new Set(lines.flatMap(l => l.kinds.map(k => k.name))).size
  if (kinds > MOST_NAMES) wrong.ticket = `that column holds ${kinds.toLocaleString('en')} different tickets: choose another one`

  // ---- the orders ----
  // a total that is something else than what these amounts come to in most of the orders is not what was paid: it can be without the fee
  const known = m.price === undefined ? [] : groups.filter(g => g.some(l => l.total) && g.some(l => l.price)), trusted = known.filter(g => addsUp(g, meaning)).length >= known.length / 2
  const orders: FeverOrderIn[] = []
  const soldOn: string[] = []
  let not_ours = 0
  // one number, two events of ours: two orders. The number stays with the event that comes first in the alphabet, whatever the order of the rows
  const shared = new Map<string, string[]>()
  for (const l of lines) if (run(l.show.ref)) { const s = shared.get(l.ref); if (!s) shared.set(l.ref, [l.show.ref]); else if (!s.includes(l.show.ref)) s.push(l.show.ref) }
  for (const g of groupBy(lines, l => `${l.ref}\n${l.show.ref}`)) {
    const [{ ref, show }] = g, ours = run(show.ref)
    if (said.runs[show.ref] === null) { not_ours += g.length; continue }
    if (!ours) { left_out.push(...g.map(l => ({ row: l.row, reason: `nobody has said which exhibition “${cut(show.name, 80)}” is` }))); continue }
    const n = shared.get(ref)!.sort().indexOf(show.ref), order = orderOf(g, n ? `${ref}+${n + 1}` : ref, meaning, trusted, said.zone ?? 'venue', ours)
    if (typeof order === 'string') { left_out.push({ row: g[0].row, reason: order }); continue }
    orders.push(order)
    soldOn.push(g[0].sold.date)
  }
  // the server refuses a file whose money is not the exhibition's
  for (const e of events.values()) {
    const ours = run(e.ref), most = ours && groupBy(orders.filter(o => o.show.ref === showRef(e.ref, ours.id)), o => o.currency).sort((a, b) => b.length - a.length)[0]?.[0].currency
    if (most && most !== ours.currency) e.currency = most
  }
  // what keeps staff from going on, from the top of the page to its end
  const questions = asks.filter(a => a.kind !== 'word' && a.said === null).length, open = [
    events.size && !runs.some(r => [...events.keys()].some(ref => said.runs[ref] === r.id)) ? 'say which exhibition it is' : '',
    [...events.values()].some(e => e.currency) ? 'one exhibition is priced in another currency than the file' : '',
    m.order === undefined ? 'say which column holds the order number' : '', m.sold === undefined ? 'say which column holds the day it was sold' : '',
    Object.keys(wrong).length ? 'one column cannot be what it was taken for' : '',
    questions ? (questions === 1 ? 'one question is still open' : `${questions} questions are still open`) : '',
  ].filter(Boolean)
  left_out.sort((a, b) => a.row - b.row)
  soldOn.sort()
  const sums = groupBy(orders, o => o.currency).map(of => ({
    currency: of[0].currency, orders: of.length, tickets: sum(of, o => sum(o.tickets, x => (x.kind === 'fee' ? 0 : x.qty))),
    paid: sum(of, o => (o.tickets.some(x => x.price !== null) ? sum(o.tickets, x => ((x.price ?? 0) - x.discount) * x.qty) : Math.max(0, (o.paid ?? 0) - sum(o.tickets, x => (x.fee ?? 0) * x.qty)))),
    fee: sum(of, o => sum(o.tickets, x => (x.fee ?? 0) * x.qty)), back: sum(of, o => sum(o.paid_back, b => b.amount)), back_fee: sum(of, feeBack),
  })).sort((a, b) => b.orders - a.orders)
  const inFile = [...events.values()].sort((a, b) => b.rows - a.rows)
  return {
    orders, shows: inFile.flatMap(e => (said.runs[e.ref] === undefined ? [] : [{ ref: e.ref, name: showName(e, run(e.ref)), run_id: said.runs[e.ref] }])), left_out, not_ours, no_visit_day,
    events: inFile, once, twice, asks, open, wrong, sums, days: soldOn.length ? { from: soldOn[0], to: soldOn.at(-1)! } : null, dates, price_is: several ? price_is : null,
  }
}
/** the answer to whether an amount is the row's or the whole order's: its column goes where such an amount belongs */
export function wholeSaid(t: Table, { price, total, ...rest }: Matched, said: Said, answer: 'order' | 'row'): { matched: Matched; said: Said } {
  const at = (price ?? total)!
  return { matched: { ...rest, [answer === 'order' ? 'total' : 'price']: at }, said: { ...said, whole: t.header[at] } }
}
/** the event of a row: its number, or its name in small letters, with the city when that has a column. Without any column all of the file is one exhibition */
function showIn(m: Matched, get: (f: Field) => string): { ref: string; name: string } | null {
  if (m.event === undefined && m.event_ref === undefined) return { ref: WHOLE_FILE, name: '' }
  const number = numberIn(get('event_ref')), name = [get('event'), get('city')].filter(Boolean).join(', ')
  if (number && number.length <= 64 && !holdsAddress(number)) return { ref: number, name: holdsAddress(name) || !name ? number : cut(name, 200) }
  if (!get('event')) return null
  if (holdsAddress(name.replace(/\s@|@\s/g, ' '))) throw new Left('the name of its event cannot be read')
  return { ref: `n:${cut(name.toLowerCase(), 200)}`, name: cut(name, 200) }
}
/** the row says that its ticket went back */
const wentBack = (l: Line): boolean => l.back > 0 || l.state === 'back' || l.state === 'cancelled'
/**
 * Two lists with some days in common, put together, hold the same rows twice. Where each ticket has a code of its own, the second row is the same ticket in its later state. Where it has
 * none, two equal rows can be two tickets: they all count, and those with other orders between them are numbered, so that somebody can look. ours: whether an event is one of ours
 */
function onceEach(read: Line[], ours: (event: string) => boolean): { lines: Line[]; once: number; twice: number } {
  // two equal tickets of one order have two codes: only then a code is a ticket's own. It can be the order's, that of all who come at one time, or stand beside two kinds of tickets
  const coded = read.filter(l => l.code && !FEE_ROW.test(heading(l.name)))
  const own = groupBy(coded, l => [l.ref, l.show.ref, l.name, l.visit?.date, l.visit?.time].join('\n')).some(g => g.some(l => l.code !== g[0].code))
    && !groupBy(coded, l => [l.ref, l.show.ref, l.code].join('\n')).some(g => g.some(l => l.name !== g[0].name))
  const lines: Line[] = [], tickets = new Map<string, number>(), rows = new Map<string, number>()
  let once = 0, twice = 0, part = 0
  read.forEach((l, i) => {
    if (l.ref !== read[i - 1]?.ref) part++
    const key = `${l.ref}\n${l.show.ref}\n${l.code}\n${l.name}\n${l.minus}`, was = own && l.code ? tickets.get(key) : undefined, seen = rows.get(l.text) ?? part
    // whichever of the two lists stands first: a ticket that went back does not come alive again
    if (was !== undefined) { if (ours(l.show.ref)) once++; if (wentBack(l) || !wentBack(lines[was])) lines[was] = l; return }
    tickets.set(key, lines.length)
    rows.set(l.text, seen)
    if (seen < part && ours(l.show.ref)) twice++
    lines.push(l)
  })
  return { lines, once, twice }
}
const showName = (e: { ref: string; name: string }, r: FileRun | undefined): string => (e.ref === WHOLE_FILE && r ? `${r.name}, ${r.city}` : e.name)
/** an event without a name of its own is known by the exhibition staff have chosen for the file */
export const showRef = (ref: string, run_id: string | null): string => (ref === WHOLE_FILE ? `run:${run_id}` : ref)

/** "2 x adult, 1 x child", or "adult x2, child x1": all tickets of an order in one cell */
function countedIn(v: string): Counted[] | null {
  if (v.length > 1000) return null
  for (const [form, name, qty] of [
    [/[,;|+\s]*(\d{1,3})\s*(?:x\s|×)\s*([^\d\s].*?)\s*(?=[,;|+\s]\s*\d{1,3}\s*(?:x\s|×)|$)/iy, 2, 1],
    [/[,;|+\s]*(\p{L}.*?)(?:\s+x|\s*×)\s*(\d{1,3})(?=\s*[,;|+]|\s+\p{L}|\s*$)\s*/iuy, 1, 2],
  ] as const) {
    const out: Counted[] = []
    form.lastIndex = 0
    for (let m; form.lastIndex < v.length && (m = form.exec(v)); ) { if (+m[qty]) out.push({ name: cut(m[name], 200), qty: +m[qty] }); if (form.lastIndex === v.length) return out.length ? out : null }
  }
  return null
}
/** what the amounts of an order's rows come to, each for all the tickets of its row */
function amountsOf(g: Line[], m: Meaning): Amounts[] {
  // the same amount in every row stands there once for all of them; different ones are the rows' own
  const once = (f: 'price' | Extra, is: Basis): boolean => is === 'order' && g.every(l => l[f] === g[0][f])
  const of = (f: 'price' | Extra, is: Basis): (number | null)[] => g.map((l, i) => (l[f] === null ? null : is === 'each' ? l[f] * l.qty : i && once(f, is) ? 0 : l[f]))
  const price = of('price', m.price_is), fee = of('fee', m.fee), discount = of('discount', m.discount)
  // more off the whole order than its first row costs comes off the next one
  if (once('discount', m.discount)) for (let i = 0, rest = g[0].discount; i < g.length; i++) { discount[i] = i < g.length - 1 ? Math.min(rest, price[i] ?? 0) : rest; rest -= discount[i]! }
  return g.map((_, i) => ({ price: price[i], discount: discount[i] ?? 0, fee: fee[i] }))
}
const addsUp = (g: Line[], m: Meaning): boolean => Math.abs(sum(amountsOf(g, m), a => paidFor(a, m)) - totalOf(g, m.total_is)!) <= 1
/** the ways of reading the amounts in which they come to the totals of the file. All ways, when none does in most of the orders */
function fitting(groups: Line[][]): Meaning[] {
  // the orders that tell the most come first: those with several tickets, a discount and a fee
  const telling = (g: Line[]): number => (g.length > 1 ? 4 : g[0].qty > 1 ? 3 : 0) + (g.some(l => l.discount) ? 2 : 0) + (g.some(l => l.fee) ? 1 : 0)
  const known = groups.filter(g => g.some(l => l.total) && g.some(l => l.price)).sort((a, b) => telling(b) - telling(a)).slice(0, 300)
  const tried = MEANINGS.map(m => ({ m, n: known.filter(g => addsUp(g, m)).length })), most = Math.max(...tried.map(x => x.n))
  return !known.length || most < known.length * .8 ? MEANINGS : tried.filter(x => x.n === most).map(x => x.m)
}
/** The same ticket at the same price, sold alone and in twos, with twice the amount beside it: so that amount is for the row, and nobody has to be asked */
function doubled(groups: Line[][], f: Extra): boolean {
  const cost = (l: Line): number => l.price ?? l.total ?? 0, key = (l: Line, price: number): string => `${l.name}\n${price}`, alone = new Map<string, number[]>()
  for (const [l, more] of groups) if (!more && l.qty === 1 && l[f]) { const k = key(l, cost(l)), of = alone.get(k) ?? []; if (!of.includes(l[f])) alone.set(k, [...of, l[f]]) }
  let yes = 0, no = 0
  for (const l of groups.flat()) {
    const a = l[f]
    if (l.qty < 2 || !a) continue
    const one = [...alone.get(key(l, cost(l))) ?? [], ...alone.get(key(l, cost(l) / l.qty)) ?? []], times = one.some(x => Math.abs(x * l.qty - a) <= l.qty), same = one.includes(a)
    if (times && !same) yes++
    if (same && !times) no++
  }
  return yes > 0 && no <= yes * .05
}
/** what was paid for the whole order. The same amount in every row stands there once for all of them; different ones are the rows' own */
function totalOf(g: Line[], total_is: 'order' | 'row'): number | null {
  const told = g.flatMap(l => (l.total === null ? [] : [Math.abs(l.total)]))
  return !told.length ? null : total_is === 'order' && told.every(x => x === told[0]) ? told[0] : sum(told, x => x)
}
/** how much of what went back for an order is fever's fee: what is left of it after the price of the tickets that ended, as the reports count it (server/domain/fever-money.ts) */
function feeBack(o: FeverOrderIn): number {
  const fee = (list: FeverTicketIn[]): number => sum(list, x => (x.fee ?? 0) * x.qty), sold = o.tickets.filter(x => x.kind !== 'fee'), gone = o.tickets.filter(x => x.state === 'cancelled')
  // where only the whole order's amount is known, each ticket cost the same
  const each = sold.every(x => x.price === null) ? Math.max(0, (o.paid ?? 0) - fee(o.tickets)) / sum(sold, x => x.qty) : null
  const price = sum(gone, x => (x.kind === 'fee' ? 0 : each ?? Math.max(0, (x.price ?? 0) - x.discount)) * x.qty)
  return Math.max(0, Math.min(Math.round(sum(o.paid_back, b => b.amount) - price), fee(gone)))
}
/** some lists have fever's fee in a row of its own */
const FEE_ROW = /^((booking|service|handling|transaction|processing|order|fever) )?fees?$|^gastos( de (gestion|servicio|reserva))?$/
/** one order out of its rows; a sentence when there is no ticket in it. trusted: the total is what was paid */
function orderOf(g: Line[], ref: string, m: Meaning, trusted: boolean, clock: 'venue' | 'utc', run: FileRun): FeverOrderIn | string {
  const sales = g.filter(l => !l.minus), [head] = sales, at = (d: Day | null): string | null => d && new Date(momentOf(d, clock, run.timezone)).toISOString(), tickets: FeverTicketIn[] = []
  if (!head) return 'only money that went back, without its sale. if another file brought that, it still counts in full: load one list that holds both'
  const paid_back: { at: string | null; amount: number }[] = [], goesBack = (day: string | null, amount: number): void => { const same = paid_back.find(b => b.at === day); if (same) same.amount += amount; else if (amount > 0) paid_back.push({ at: day, amount }) }
  // what a row comes to with fever's fee, and what its tickets cost without it
  const amounts = amountsOf(sales, m), fees = sum(amounts, a => a.fee ?? 0), withFee = sum(amounts, a => paidFor(a, m)), cost = (a: Amounts): number => paidFor(a, m) - (a.fee ?? 0)
  // where only the whole order's amount is known, fever's fee can come on top of it, and each ticket cost the same
  const totals = sales.every(l => l.price === null), total = trusted ? totalOf(sales, m.total_is) : null, paid = total === null ? null : total + (totals && m.on ? fees : 0), oneTotal = totals && sales.every(l => l.total === head.total)
  const nets = amounts.map((a, i) => (!totals ? cost(a) : oneTotal ? Math.round(Math.max(0, (paid ?? 0) - fees) * sales[i].qty / sum(sales, l => l.qty)) : Math.abs(sales[i].total ?? 0) - (m.on ? 0 : a.fee ?? 0)))
  // the same refund in every row, and more of it than was ever paid: it stands there for the whole order. Where only that amount is known it does too, but for tickets that all went back and
  // together brought just what was paid
  const refunds = sum(sales, l => l.back), each = sales.every(l => l.state === 'back' || l.state === 'cancelled') && (refunds === paid || refunds === (paid ?? 0) - fees)
  const once = sales.length > 1 && head.back > 0 && sales.every(l => l.back === head.back) && (totals ? oneTotal && !each : refunds > withFee), allBack = once && head.back >= sum(nets, n => n)
  for (const [i, l] of sales.entries()) {
    const a = amounts[i], net = nets[i], back = l.back && !(once && i) ? l.back : l.state === 'back' && !l.back ? net : 0
    goesBack(at(l.back_at), back)
    const state = l.state === 'back' ? 'cancelled' : l.state ?? ((once ? allBack : net > 0 && l.back >= net) ? 'cancelled' : 'valid')
    if (FEE_ROW.test(heading(l.name))) { tickets.push({ ref: String(tickets.length + 1), name: l.name, kind: 'fee', free: false, qty: 1, price: 0, discount: 0, fee: oneTotal && sales.length > 1 ? null : Math.max(0, net), visit_date: null, visit_time: null, state, door_code: null }); continue }
    // the price before the discount and without the fee, as fever's own answers have it
    const price = a.price === null ? null : a.price + (m.off ? 0 : a.discount) - (m.on ? 0 : a.fee ?? 0), kinds = l.kinds.map(k => ({ ...k }))
    for (const part of forOne(l.qty, [price, a.discount, a.fee]))
      for (let left = part.qty; left > 0; ) {
        const [k] = kinds, qty = Math.min(left, k.qty)
        tickets.push({ ref: String(tickets.length + 1), name: k.name, kind: 'ticket', free: false, qty, price: part.of[0] === null ? null : Math.max(0, part.of[0]), discount: part.of[1]!, fee: part.of[2], visit_date: l.visit?.date ?? null, visit_time: l.visit?.time ?? null, state, door_code: l.code })
        left -= qty; k.qty -= qty
        if (!k.qty) kinds.shift()
      }
  }
  if (tickets.every(x => x.kind === 'fee')) return 'there is no ticket in it'
  for (const l of g.filter(l => l.minus)) {
    const [a] = amountsOf([l], m)
    // such a row mostly repeats the day of the sale. Then it does not say when the money went back
    goesBack(at(l.back_at) ?? (at(l.sold) === at(head.sold) ? null : at(l.sold)), l.back || (l.price === null ? Math.abs(l.total ?? 0) : cost(a)))
    // some of a row's tickets can go back, and the others still come. The same ticket is the one with this code, or for this day, or as many as these
    for (const k of l.kinds) for (let left = k.qty; left > 0; ) {
      const like = (x: FeverTicketIn): number => (l.code && x.door_code === l.code ? 4 : 0) + (l.visit && x.visit_date === l.visit.date && x.visit_time === l.visit.time ? 2 : 0) + (x.qty === left ? 1 : 0)
      const [gone] = tickets.filter(x => x.state !== 'cancelled' && x.name === k.name).sort((a, b) => like(b) - like(a))
      if (!gone) break
      if (gone.qty > left) { tickets.push({ ...gone, ref: String(tickets.length + 1), qty: gone.qty - left }); gone.qty = left }
      gone.state = 'cancelled'
      left -= gone.qty
    }
  }
  if (tickets.length > 2000) return `${tickets.length.toLocaleString('en')} rows are too many for one order`
  const word = <K extends keyof Line['words']>(k: K): Line['words'][K] => g.find(l => l.words[k] !== null)?.words[k] ?? null
  return {
    ref: cut(ref, 64), parent_ref: null, show: { ref: showRef(head.show.ref, run.id), name: showName(head.show, run), city: null, timezone: null }, sold_at: at(head.sold)!, currency: head.currency, paid, paid_back: paid_back.slice(0, 200),
    source: word('source'), medium: word('medium'), campaign: word('campaign'), content: word('content'), term: word('term'), site: word('site'), channel: word('channel'), own_shop: word('channel') === 'fever-marketplace', promo: word('promo'), news: word('news'), changed_at: null, tickets,
  }
}
/** amounts for a row, for one ticket each. 10.00 for three is one of 3.34 and two of 3.33, so that no cent gets lost */
function forOne(qty: number, amounts: (number | null)[]): { qty: number; of: (number | null)[] }[] {
  const rest = amounts.map(a => (a ?? 0) % qty), steps = [...new Set([0, ...rest, qty])].sort((a, b) => a - b)
  return steps.slice(1).map((to, i) => ({ qty: to - steps[i], of: amounts.map((a, k) => (a === null ? null : Math.floor(a / qty) + (steps[i] < rest[k] ? 1 : 0))) }))
}

// ---- to the server ----

/** the file in parts the server takes, the first with the exhibitions chosen. Nothing in them but what was matched */
export function filePartsOf(r: Reading, filename: string, rows: number, settings: Settings): FeverFileInput[] {
  const parts: FeverOrderIn[][] = [[]]
  let signs = 0
  for (const o of r.orders) {
    const n = JSON.stringify(o).length
    if (parts.at(-1)!.length >= MOST_IN_ONE || signs + n > MOST_SIGNS) { parts.push([]); signs = 0 }
    parts.at(-1)!.push(o)
    signs += n
  }
  const count = Math.max(parts.length, Math.ceil(r.left_out.length / MOST_IN_ONE)), shows = r.shows.filter(s => s.ref !== WHOLE_FILE || s.run_id).map(s => ({ ...s, ref: showRef(s.ref, s.run_id) }))
  return Array.from({ length: count }, (_, i) => ({
    ...settings, filename: cut(clean(filename), 300) || 'a file', rows, last: i === count - 1, shows: i ? [] : shows, orders: parts[i] ?? [],
    left_out: r.left_out.slice(i * MOST_IN_ONE, (i + 1) * MOST_IN_ONE).map(p => ({ row: p.row, reason: cut(p.reason, 300) })),
  }))
}
