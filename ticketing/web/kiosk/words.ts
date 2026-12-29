import type { L, Locale } from '../../shared/api'
import { clock, longDate, tl } from '../../shared/format'
import { formatMoney } from '../../shared/money'

// Everything the kiosk says to guests, in both languages. Write normal sentences: the page does the lowercasing.
// {name} marks a place a value goes; keys ending .one / .other are picked by a number.

const en = {
  'lang.en': 'English',
  'lang.es': 'Español',
  'lang.label': 'language',
  'practice': 'practice mode · no real tickets or payments',
  'again': 'start again',
  'back': 'back',
  'continue': 'continue',
  'total': 'total',
  'total.feeTax': 'with booking fee and tax',
  'total.fee': 'with booking fee',
  'total.tax': 'with tax',
  'step': 'step {n} of {of}',
  'step.when': 'when',
  'step.who': 'who',
  'step.extras': 'extras',
  'step.email': 'your tickets',
  'step.pay': 'pay',

  'welcome.eyebrow': 'buy your tickets for today here',
  'welcome.from': 'tickets from {price}',
  'welcome.begin': 'touch to begin',
  'welcome.loading': 'one moment…',
  'welcome.example': 'example exhibition: dates and prices are invented',

  'when.title': 'when would you like to go in?',
  'when.today': 'today · {date}',
  'when.now': 'go in now',
  'when.nowSub': 'entry time {time}',
  'when.next': 'next entry: {time}',
  'when.in.one': 'in 1 minute',
  'when.in.other': 'in {n} minutes',
  'when.inHours': 'in {h} h {m} min',
  'when.other': 'other times today',
  'when.earlier': 'earlier',
  'when.later': 'later',
  'when.pages': '{page} of {pages}',
  'when.day': 'day ticket',
  'when.daySub': 'come in at any time today. last entry {time}.',
  'when.open': 'flexible ticket',
  'when.openSub': 'no entry time to keep: go in whenever you like, today or another day we are open.',
  'when.from': 'from {price}',
  'when.need.one': 'times with room for 1 person are shown first',
  'when.need.other': 'times with room for {n} people are shown first',
  'left.one': '1 place left',
  'left.other': '{n} places left',
  'few.one': '1 left',
  'few.other': '{n} left',
  'soldout': 'sold out',
  'shut': 'closed',
  'notenough.one': 'only 1 place',
  'notenough.other': 'only {n} places',

  'none.paused': 'tickets are not on sale right now',
  'none.soon': 'this exhibition has not opened yet',
  'none.ended': 'this exhibition has ended',
  'none.closed': 'we are closed today',
  'none.last': 'last entry for today has passed',
  'none.soldout': 'today is sold out',
  'none.nothing': 'there are no more tickets for today',
  'none.opens': 'it opens on {date} at {time}',
  'none.next': 'we open again on {date} at {time}',
  'none.tomorrow': 'we open again tomorrow at {time}',
  'none.ask': 'this kiosk sells tickets for today only. for another day, please ask at the box office.',

  'who.title': 'who is coming?',
  'who.timed': 'today at {time}',
  'who.day': 'today, at any time',
  'who.open': 'today or any day we are open',
  'who.admits': 'lets {n} people in',
  'who.with': 'comes with: {what}',
  'who.fewer': 'one fewer: {name}',
  'who.more': 'one more: {name}',
  'who.full': 'that is every place left for this time',
  'who.fullDay': 'that is every place left',
  'who.over.one': 'only 1 place is left for this time. take some tickets off, or go back and choose another time.',
  'who.over.other': 'only {n} places are left for this time. take some tickets off, or go back and choose another time.',
  'who.most': 'one order is for up to {n} people. for a bigger group, please ask at the box office.',
  'who.choose': 'choose your tickets',
  'who.people.one': '1 person',
  'who.people.other': '{n} people',

  'extras.title': 'would you like anything extra?',
  'extras.sub': 'you can add these now and pick them up on your visit.',
  'extras.skip': 'continue without extras',
  'extras.pages': '{page} of {pages}',
  'more': 'more',
  'previous': 'previous',

  'email.title': 'where shall we send your tickets?',
  'email.label': 'your email address',
  'email.hint': 'we only use it to send you these tickets.',
  'email.bad': 'that does not look like an email address',
  'email.go': 'continue to payment',
  'email.or': 'or',
  'email.skip': 'skip: show my tickets on this screen',
  'email.skipHint': 'you can take a photo of them with your phone.',
  'email.holding': 'holding your places…',

  'pay.title': 'check and pay',
  'pay.hold': 'we are holding your places for {time}',
  'pay.fee': 'booking fee',
  'pay.includes': 'includes {amount} {label}',
  'pay.card': 'tap or insert your card on the reader',
  'pay.practiceNote': 'practice mode: no card reader is connected and nothing is charged.',
  'pay.approve': 'practice: approve payment',
  'pay.decline': 'practice: try a declined card',
  'pay.declined': 'that card was declined and nothing was charged. try again, or use another card.',
  'pay.expired': 'you ran out of time, so those places went back on sale. choose a time again: your tickets and extras are still here.',
  'pay.gone': 'those places have just been taken. choose another time: your tickets and extras are still here.',
  'pay.past': 'that entry time has just passed. choose another time: your tickets and extras are still here.',
  'pay.changed': 'something changed while you were choosing. please choose your time again.',

  'done.title': 'you are all set',
  'done.show.one': 'show this code at the door',
  'done.show.other': 'show these codes at the door',
  'done.emailed.one': 'we have emailed it to {email}',
  'done.emailed.other': 'we have emailed them to {email}',
  'done.photo.one': 'take a photo of your code',
  'done.photo.other': 'take a photo of your codes',
  'done.photoWhy.one': 'this screen is the only place it is shown.',
  'done.photoWhy.other': 'this screen is the only place they are shown.',
  'done.order': 'order {number}',
  'done.ticket': 'ticket {n} of {of}',
  'done.extras': 'your extras are paid for: show any code here, or your order number, to pick them up.',
  'done.photos': 'your photos are paid for: show any code here at the photo booth.',
  'done.button': 'done',
  'done.clears.one': 'this screen clears in 1 second',
  'done.clears.other': 'this screen clears in {n} seconds',
  'done.codes': '{from} to {to} of {of}',
  'done.qr': 'ticket code',

  'idle.title': 'are you still there?',
  'idle.sub.one': 'this screen starts again in 1 second',
  'idle.sub.other': 'this screen starts again in {n} seconds',
  'idle.yes': 'yes, keep going',

  'closed.title': 'this kiosk is closed',
  'closed.sub': 'please ask at the box office',
  'offline.title': 'this kiosk is not working right now',
  'offline.sub': 'please ask at the box office',

  'err.offline': 'no connection. please try again.',
  'err.slow': 'that was a lot of tries. wait a little and try again.',
  'err.generic': 'something went wrong. please try again, or ask at the box office.',
} as const

export type Word = keyof typeof en

const es: Record<Word, string> = {
  'lang.en': 'English',
  'lang.es': 'Español',
  'lang.label': 'idioma',
  'practice': 'modo de práctica · sin entradas ni pagos reales',
  'again': 'empezar de nuevo',
  'back': 'atrás',
  'continue': 'continuar',
  'total': 'total',
  'total.feeTax': 'con cargo por servicio e impuestos',
  'total.fee': 'con cargo por servicio',
  'total.tax': 'con impuestos',
  'step': 'paso {n} de {of}',
  'step.when': 'cuándo',
  'step.who': 'quiénes',
  'step.extras': 'extras',
  'step.email': 'tus entradas',
  'step.pay': 'pago',

  'welcome.eyebrow': 'compra aquí tus entradas para hoy',
  'welcome.from': 'entradas desde {price}',
  'welcome.begin': 'toca para empezar',
  'welcome.loading': 'un momento…',
  'welcome.example': 'exposición de ejemplo: las fechas y los precios son inventados',

  'when.title': '¿cuándo quieres entrar?',
  'when.today': 'hoy · {date}',
  'when.now': 'entra ahora',
  'when.nowSub': 'hora de entrada: {time}',
  'when.next': 'próxima entrada: {time}',
  'when.in.one': 'en 1 minuto',
  'when.in.other': 'en {n} minutos',
  'when.inHours': 'en {h} h {m} min',
  'when.other': 'otros horarios de hoy',
  'when.earlier': 'antes',
  'when.later': 'después',
  'when.pages': '{page} de {pages}',
  'when.day': 'entrada de día',
  'when.daySub': 'entra a cualquier hora de hoy. último acceso: {time}.',
  'when.open': 'entrada flexible',
  'when.openSub': 'sin hora de entrada: entra cuando quieras, hoy u otro día que estemos abiertos.',
  'when.from': 'desde {price}',
  'when.need.one': 'primero se muestran los horarios con sitio para 1 persona',
  'when.need.other': 'primero se muestran los horarios con sitio para {n} personas',
  'left.one': 'queda 1 lugar',
  'left.other': 'quedan {n} lugares',
  'few.one': 'queda 1',
  'few.other': 'quedan {n}',
  'soldout': 'agotado',
  'shut': 'cerrado',
  'notenough.one': 'solo 1 lugar',
  'notenough.other': 'solo {n} lugares',

  'none.paused': 'ahora mismo no hay entradas a la venta',
  'none.soon': 'esta exposición todavía no ha abierto',
  'none.ended': 'esta exposición ha terminado',
  'none.closed': 'hoy estamos cerrados',
  'none.last': 'ya pasó el último acceso de hoy',
  'none.soldout': 'hoy está agotado',
  'none.nothing': 'no quedan entradas para hoy',
  'none.opens': 'abre el {date} a las {time}',
  'none.next': 'volvemos a abrir el {date} a las {time}',
  'none.tomorrow': 'volvemos a abrir mañana a las {time}',
  'none.ask': 'este quiosco solo vende entradas para hoy. para otro día, pregunta en la taquilla.',

  'who.title': '¿quiénes vienen?',
  'who.timed': 'hoy a las {time}',
  'who.day': 'hoy, a cualquier hora',
  'who.open': 'hoy o cualquier día que estemos abiertos',
  'who.admits': 'entran {n} personas',
  'who.with': 'incluye: {what}',
  'who.fewer': 'una menos: {name}',
  'who.more': 'una más: {name}',
  'who.full': 'esos son todos los lugares que quedan para esta hora',
  'who.fullDay': 'esos son todos los lugares que quedan',
  'who.over.one': 'solo queda 1 lugar para esta hora. quita algunas entradas, o vuelve atrás y elige otra hora.',
  'who.over.other': 'solo quedan {n} lugares para esta hora. quita algunas entradas, o vuelve atrás y elige otra hora.',
  'who.most': 'un pedido admite hasta {n} personas. para un grupo más grande, pregunta en la taquilla.',
  'who.choose': 'elige tus entradas',
  'who.people.one': '1 persona',
  'who.people.other': '{n} personas',

  'extras.title': '¿quieres añadir algo más?',
  'extras.sub': 'puedes añadirlo ahora y recogerlo durante tu visita.',
  'extras.skip': 'continuar sin extras',
  'extras.pages': '{page} de {pages}',
  'more': 'más',
  'previous': 'anteriores',

  'email.title': '¿a dónde enviamos tus entradas?',
  'email.label': 'tu correo electrónico',
  'email.hint': 'solo lo usamos para enviarte estas entradas.',
  'email.bad': 'eso no parece un correo electrónico',
  'email.go': 'continuar al pago',
  'email.or': 'o',
  'email.skip': 'omitir: ver mis entradas en esta pantalla',
  'email.skipHint': 'podrás hacerles una foto con tu teléfono.',
  'email.holding': 'reservando tus lugares…',

  'pay.title': 'revisa y paga',
  'pay.hold': 'te guardamos los lugares durante {time}',
  'pay.fee': 'cargo por servicio',
  'pay.includes': 'incluye {amount} de {label}',
  'pay.card': 'acerca o inserta tu tarjeta en el lector',
  'pay.practiceNote': 'modo de práctica: no hay lector de tarjetas conectado y no se cobra nada.',
  'pay.approve': 'práctica: aprobar el pago',
  'pay.decline': 'práctica: probar una tarjeta rechazada',
  'pay.declined': 'la tarjeta fue rechazada y no se cobró nada. inténtalo de nuevo o usa otra tarjeta.',
  'pay.expired': 'se acabó el tiempo y esos lugares volvieron a la venta. elige la hora otra vez: tus entradas y extras siguen aquí.',
  'pay.gone': 'esos lugares se acaban de ocupar. elige otra hora: tus entradas y extras siguen aquí.',
  'pay.past': 'esa hora de entrada acaba de pasar. elige otra hora: tus entradas y extras siguen aquí.',
  'pay.changed': 'algo cambió mientras elegías. por favor, elige la hora otra vez.',

  'done.title': 'todo listo',
  'done.show.one': 'muestra este código en la puerta',
  'done.show.other': 'muestra estos códigos en la puerta',
  'done.emailed.one': 'te la hemos enviado a {email}',
  'done.emailed.other': 'te las hemos enviado a {email}',
  'done.photo.one': 'haz una foto de tu código',
  'done.photo.other': 'haz una foto de tus códigos',
  'done.photoWhy.one': 'solo se muestra en esta pantalla.',
  'done.photoWhy.other': 'solo se muestran en esta pantalla.',
  'done.order': 'pedido {number}',
  'done.ticket': 'entrada {n} de {of}',
  'done.extras': 'tus extras ya están pagados: muestra cualquiera de estos códigos, o tu número de pedido, para recogerlos.',
  'done.photos': 'tus fotos ya están pagadas: muestra cualquiera de estos códigos en la cabina de fotos.',
  'done.button': 'listo',
  'done.clears.one': 'esta pantalla se borra en 1 segundo',
  'done.clears.other': 'esta pantalla se borra en {n} segundos',
  'done.codes': '{from} a {to} de {of}',
  'done.qr': 'código de la entrada',

  'idle.title': '¿sigues ahí?',
  'idle.sub.one': 'esta pantalla empezará de nuevo en 1 segundo',
  'idle.sub.other': 'esta pantalla empezará de nuevo en {n} segundos',
  'idle.yes': 'sí, continuar',

  'closed.title': 'este quiosco está cerrado',
  'closed.sub': 'por favor, pregunta en la taquilla',
  'offline.title': 'este quiosco no funciona en este momento',
  'offline.sub': 'por favor, pregunta en la taquilla',

  'err.offline': 'sin conexión. inténtalo de nuevo.',
  'err.slow': 'han sido muchos intentos. espera un momento e inténtalo de nuevo.',
  'err.generic': 'algo salió mal. inténtalo de nuevo o pregunta en la taquilla.',
}

const dicts: Record<Locale, Record<Word, string>> = { en, es }

/** the part before .one / .other of the words that come in a singular and a plural */
export type Counted = { [K in Word]: K extends `${infer B}.one` ? B : never }[Word]
type Vars = Record<string, string | number>

export function say(locale: Locale, key: Word, vars?: Vars): string {
  let s: string = dicts[locale][key] ?? en[key]
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v))
  return s
}

/** everything a kiosk screen needs to speak one language */
export interface Words {
  locale: Locale
  t(key: Word, vars?: Vars): string
  /** picks the .one or .other wording by a number */
  n(base: Counted, count: number, vars?: Vars): string
  /** a text the server sends in both languages */
  tl(text: L | null | undefined): string
  money(amount: number): string
  time(time: string): string
  date(date: string): string
}

/** money is written short, with the currency's own sign: a kiosk sells one exhibition, in one currency. Dates and times the way shared/format.ts writes them. */
export function wordsFor(locale: Locale, currency: string, country: string): Words {
  return {
    locale,
    t: (key, vars) => say(locale, key, vars),
    n: (base, count, vars) => say(locale, `${base}.${count === 1 ? 'one' : 'other'}` as Word, { n: count, ...vars }),
    tl: text => tl(text, locale),
    money: amount => formatMoney(amount, currency, locale, country, true),
    time: time => clock(time, locale),
    date: date => longDate(date, locale),
  }
}

export const LANGUAGES: { locale: Locale; name: Word }[] = [{ locale: 'en', name: 'lang.en' }, { locale: 'es', name: 'lang.es' }]
