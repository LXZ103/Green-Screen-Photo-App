import { setTimeout as sleep } from 'node:timers/promises'
import type { L, Locale, Pricing } from '../../shared/api'
import { clock, escapeHtml as h, longDate, tl } from '../../shared/format'
import { formatMoney } from '../../shared/money'
import type { Config } from '../config'
import { sql, type Db } from '../db/index'
import { newId } from '../lib/ids'

// Every email is written into the emails table first. Without a sending service (EMAIL_PROVIDER) that is where it stays, to be read
// in the back office, and setting one up later does not send it either. With one set up, flushEmails hands the waiting ones over.

/** how long a request waits for the sending service, for all of its emails together: a guest who has just paid is waiting for the answer */
const WAIT_MS = 2_000
/** how many emails one request hands over, side by side */
const AT_ONCE = 5
/** an email being sent belongs to one request for this long. If that request was cut off, the email is simply waiting again afterwards. */
const CLAIM_SEC = 3 * 60
/** how long a refused email waits before it is tried again. When the last of these tries is refused too, it is marked failed. */
const RETRY_SEC = [30, 5 * 60, 30 * 60, 2 * 3600]
/** the service's answers that say this very email can never go out: trying it again would only hide that from staff */
const NEVER = [400, 422]

export interface Mail {
  to: string; subject: string; html: string; text: string; kind: string; order_id?: string | null
  /** stays in the back office and is never sent, whatever is set up */
  keep?: boolean
}

/**
 * emails m that staff should know about: refused for good, or refused at least once and waiting for the next try.
 * Not any more when a newer one got through instead: about the same order, or a copy of the same email.
 */
export const REFUSED = sql`(m.status = 'failed' or (m.status = 'outbox' and m.error is not null))
  and not exists (select 1 from emails n where n.org_id = m.org_id and n.kind = m.kind and n.status = 'sent' and n.created_at > m.created_at
    and (n.order_id = m.order_id or (m.order_id is null and n.to_email = m.to_email and n.subject = m.subject)))`

export async function queueEmail(db: Db, orgId: string, mail: Mail): Promise<string> {
  const id = newId('eml')
  // due since the beginning of time: the next flushEmails either sends it or, without a sending service, marks it as kept
  await db.run(sql`insert into emails (id, org_id, to_email, subject, html, body_text, kind, order_id, send_after)
    values (${id}, ${orgId}, ${mail.to}, ${mail.subject}, ${mail.html}, ${mail.text}, ${mail.kind}, ${mail.order_id ?? null}, ${mail.keep ? null : new Date(0)})`)
  return id
}

const sends = (config: Config) => config.email.provider === 'resend' && !!config.email.resendKey

/**
 * Sends a handful of what is waiting, when a sending service is set up; otherwise everything stays in the outbox for good.
 * An email is claimed before it is sent, so two requests that overlap never send the same one: send_after says when it may be handed
 * over next, and until then nobody else takes it. This is the platform's one queue, so it is on purpose not narrowed to one company.
 * Answers whether it is worth going on at once: there may be more waiting, and the service takes them.
 */
export async function flushEmails(db: Db, config: Config, now = new Date()): Promise<boolean> {
  if (!sends(config)) {
    await db.run(sql`update emails set send_after = null where status = 'outbox' and send_after is not null`)
    return false
  }
  const later = (seconds: number) => new Date(now.getTime() + seconds * 1000)
  // new emails before those that were refused, so a backlog never holds up the guest who has just paid
  const mine = await db.query<{ id: string; to_email: string; subject: string; html: string; body_text: string; attempts: number }>(sql`
    with due as (select id from emails where status = 'outbox' and send_after <= ${now} order by attempts, created_at limit ${AT_ONCE} for update skip locked)
    update emails e set attempts = e.attempts + 1, send_after = ${later(CLAIM_SEC)} from due where e.id = due.id
    returning e.id, e.to_email, e.subject, e.html, e.body_text, e.attempts`)
  const signal = AbortSignal.timeout(WAIT_MS)
  const went = await Promise.all(mine.map(async m => {
    let never = false
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        // the email's own id goes along: when the answer to an earlier try got lost, the service sees that it has had this one
        headers: { authorization: `Bearer ${config.email.resendKey}`, 'content-type': 'application/json', 'idempotency-key': m.id },
        body: JSON.stringify({ from: config.email.from, to: [m.to_email], subject: m.subject, html: m.html, text: m.body_text }),
        signal,
      })
      never = NEVER.includes(res.status)
      if (!res.ok) throw new Error(`the sending service answered ${res.status}`)
      await db.run(sql`update emails set status = 'sent', sent_at = now(), error = null where id = ${m.id}`)
      return true
    } catch (e) {
      const why = signal.aborted ? 'the sending service did not answer in time' : String((e as Error).message).slice(0, 300)
      const wait = never ? undefined : RETRY_SEC[m.attempts - 1]
      await db.run(sql`update emails set error = ${why}, ${wait === undefined ? sql`status = 'failed'` : sql`send_after = ${later(wait)}`} where id = ${m.id} and status = 'outbox'`)
      return false
    }
  }))
  return mine.length === AT_ONCE && went.includes(true)
}

/** sends all that is waiting, one handful a second (a sending service takes only so many), until nothing is left, none gets through or time is up */
export async function sendWaiting(db: Db, config: Config, until: AbortSignal): Promise<void> {
  while (!until.aborted && await flushEmails(db, config)) await sleep(1_000)
}

/**
 * Sends what is waiting now, and again every minute for as long as the server runs: a refused email would otherwise wait until somebody
 * else causes one, and after the last sale of the day that is the next morning. Answers what ends it.
 */
export function keepSending(db: Db, config: Config, everyMs = 60_000): () => Promise<void> {
  const end = new AbortController()
  let round: Promise<void> | null = null
  const go = () => { round ??= sendWaiting(db, config, end.signal).catch(e => console.error('[emails]', e)).finally(() => { round = null }) }
  go()
  const timer = sends(config) ? setInterval(go, everyMs).unref() : undefined   // (without a sending service nothing is ever waiting)
  return async () => { end.abort(); clearInterval(timer); await round }
}

// ---- words ----

const W = {
  practice: { en: 'Practice mode: this is an example. No real ticket was sold and no money moved.', es: 'Modo de práctica: esto es un ejemplo. No se vendió ninguna entrada real ni se movió dinero.' },
  order: { en: 'Order', es: 'Pedido' },
  view: { en: 'View your tickets', es: 'Ver tus entradas' },
  viewOrder: { en: 'View your order', es: 'Ver tu pedido' },
  when: { en: 'When', es: 'Cuándo' },
  where: { en: 'Where', es: 'Dónde' },
  anyDay: { en: 'Any open day', es: 'Cualquier día de apertura' },
  anyTime: { en: 'any time that day', es: 'a cualquier hora ese día' },
  entry: { en: 'entry at', es: 'entrada a las' },
  admits: { en: 'admits', es: 'válido para' },
  subtotal: { en: 'Subtotal', es: 'Subtotal' },
  discount: { en: 'Discount', es: 'Descuento' },
  fees: { en: 'Booking fee', es: 'Gastos de gestión' },
  total: { en: 'Total', es: 'Total' },
  includes: { en: 'includes', es: 'incluye' },
  comesWith: { en: 'Comes with', es: 'Incluye' },
  show: { en: 'Show each code at the door, on your phone or printed.', es: 'Muestra cada código en la puerta, en tu móvil o impreso.' },
  photos: { en: 'Your photo package is paid for. Show any ticket at the photo booth.', es: 'Tu paquete de fotos ya está pagado. Muestra cualquier entrada en el fotomatón.' },
  photosOnly: { en: 'Your photo package is paid for. Show this code at the photo booth.', es: 'Tu paquete de fotos ya está pagado. Muestra este código en el fotomatón.' },
  move: { en: 'Need a different time? You can move your booking from the same page.', es: '¿Necesitas otro horario? Puedes cambiar tu reserva desde la misma página.' },
  confirmS: { en: 'Your tickets for', es: 'Tus entradas para' },
  confirmH: { en: 'You are going to', es: 'Vas a ver' },
  movedS: { en: 'Your new time for', es: 'Tu nuevo horario para' },
  movedH: { en: 'Your visit has moved', es: 'Tu visita ha cambiado' },
  movedP: { en: 'Your tickets are the same; only the time has changed.', es: 'Tus entradas son las mismas; solo ha cambiado el horario.' },
  refundS: { en: 'Your refund for', es: 'Tu reembolso de' },
  refundH: { en: 'We have refunded', es: 'Hemos reembolsado' },
  refundP: { en: 'It goes back the way you paid. Banks can take a few days to show it.', es: 'Vuelve por el mismo medio de pago. Los bancos pueden tardar unos días en mostrarlo.' },
  cancelS: { en: 'Your cancelled tickets for', es: 'Tus entradas canceladas para' },
  cancelH: { en: 'Tickets on your order have been cancelled', es: 'Se han cancelado entradas de tu pedido' },
  refundVoid: { en: 'The tickets on this order can no longer be used.', es: 'Las entradas de este pedido ya no se pueden usar.' },
  findS: { en: 'Your tickets', es: 'Tus entradas' },
  findH: { en: 'Here are your bookings', es: 'Estas son tus reservas' },
  findNone: { en: 'We found no bookings for this email address. Check the address you used when you booked.', es: 'No encontramos reservas con este correo. Comprueba la dirección que usaste al reservar.' },
  giftS: { en: 'A gift for you', es: 'Un regalo para ti' },
  giftH: { en: 'has sent you a gift voucher', es: 'te ha enviado una tarjeta de regalo' },
  giftCode: { en: 'Your voucher code', es: 'El código de tu tarjeta de regalo' },
  giftUse: { en: 'Enter it when you pay for tickets. Whatever you do not spend stays on the voucher.', es: 'Introdúcelo al pagar tus entradas. Lo que no gastes se queda en la tarjeta.' },
  giftReceiptS: { en: 'Your gift voucher is ready', es: 'Tu tarjeta de regalo está lista' },
  giftReceiptH: { en: 'Your gift voucher for', es: 'Tu tarjeta de regalo para' },
  groupS: { en: 'We have your group request', es: 'Hemos recibido tu solicitud de grupo' },
  groupH: { en: 'Thank you. We will reply within two working days.', es: 'Gracias. Te responderemos en dos días laborables.' },
  groupRef: { en: 'Your reference', es: 'Tu referencia' },
  people: { en: 'people', es: 'personas' },
} satisfies Record<string, L>

const t = (key: keyof typeof W, locale: Locale) => W[key][locale]

function layout(o: { locale: Locale; heading: string; body: string; practice: boolean; button?: { label: string; href: string } }): string {
  const button = o.button ? `<p style="margin:28px 0 8px"><a href="${h(o.button.href)}" style="background:#B80021;color:#fff;text-decoration:none;padding:14px 28px;border-radius:999px;font-weight:600;display:inline-block">${h(o.button.label)}</a></p>` : ''
  return `<!doctype html><html lang="${o.locale}"><body style="margin:0;background:#f2f2f2;font-family:Poppins,'Helvetica Neue',Arial,sans-serif;color:#181818">
<div style="max-width:560px;margin:0 auto;padding:24px 16px">
${o.practice ? `<p style="background:#fff3cd;border-radius:12px;padding:10px 14px;font-size:13px;margin:0 0 12px">${h(t('practice', o.locale))}</p>` : ''}
<div style="background:#181818;color:#fff;border-radius:20px 20px 0 0;padding:20px 28px;font-weight:700;font-size:18px;letter-spacing:.02em">imagination station<span style="color:#e0153b">.</span> <span style="font-weight:400;opacity:.7">tickets</span></div>
<div style="background:#fff;border-radius:0 0 20px 20px;padding:28px">
<h1 style="font-size:22px;line-height:1.25;margin:0 0 16px">${o.heading}</h1>
${o.body}${button}
</div></div></body></html>`
}

const row = (label: string, value: string) => `<tr><td style="padding:4px 16px 4px 0;color:#666;vertical-align:top">${h(label)}</td><td style="padding:4px 0;font-weight:600">${value}</td></tr>`

export interface MailOrder {
  number: string; token: string; locale: Locale; currency: string; country: string; kind: string
  buyer_name: string | null; buyer_email: string | null
  exhibition: string; venue: string; city: string; address: string
  access: string | null; visit_date: string | null; visit_time: string | null
  pricing: Pricing
  tickets: { code: string; label: L; admits: number }[]
  has_photos: boolean
  can_move: boolean
}

function whenText(o: MailOrder): string {
  if (!o.visit_date) return t('anyDay', o.locale)
  return `${longDate(o.visit_date, o.locale)}, ${o.visit_time ? `${t('entry', o.locale)} ${clock(o.visit_time, o.locale)}` : t('anyTime', o.locale)}`
}

function moneyTable(o: MailOrder): string {
  const m = (n: number) => h(formatMoney(n, o.currency, o.locale, o.country))
  const p = o.pricing
  const lines = p.lines.map(l => `<tr><td style="padding:3px 0">${l.qty} × ${h(tl(l.name, o.locale))}${l.includes?.length ? `<br><span style="color:#666;font-size:12px">${h(t('comesWith', o.locale))}: ${h(l.includes.map(x => tl(x, o.locale)).join(', '))}</span>` : ''}</td><td style="padding:3px 0;text-align:right;vertical-align:top">${m(l.total)}</td></tr>`).join('')
  const extra = [
    p.discount ? `<tr><td>${h(t('discount', o.locale))}${p.promo ? ` (${h(p.promo.code)})` : ''}</td><td style="text-align:right">−${m(p.discount)}</td></tr>` : '',
    p.fees ? `<tr><td>${h(t('fees', o.locale))}</td><td style="text-align:right">${m(p.fees)}</td></tr>` : '',
    p.tax && p.tax_mode === 'added' ? `<tr><td>${h(tl(p.tax_label, o.locale))}</td><td style="text-align:right">${m(p.tax)}</td></tr>` : '',
  ].join('')
  const incl = p.tax && p.tax_mode === 'included' ? `<tr><td colspan="2" style="color:#666;font-size:12px">${h(t('includes', o.locale))} ${m(p.tax)} ${h(tl(p.tax_label, o.locale))}</td></tr>` : ''
  return `<table style="width:100%;border-collapse:collapse;font-size:14px;margin:20px 0 0;border-top:1px solid #eee;padding-top:8px">${lines}${extra}
<tr><td style="padding:8px 0 0;font-weight:700">${h(t('total', o.locale))}</td><td style="padding:8px 0 0;text-align:right;font-weight:700">${m(p.total)}</td></tr>${incl}</table>`
}

export function orderConfirmation(o: MailOrder, baseUrl: string, practice: boolean): Mail {
  const L = o.locale
  const link = `${baseUrl}/o/${o.token}`
  const tickets = o.tickets.map(k => `<td style="padding:8px;text-align:center;vertical-align:top;width:150px">
<img src="${h(baseUrl)}/api/tickets/${h(k.code)}/qr.png" width="132" height="132" alt="${h(k.code)}" style="display:block;margin:0 auto 6px;border-radius:10px">
<div style="font-size:13px;font-weight:600">${h(tl(k.label, L))}${k.admits > 1 ? ` · ${h(t('admits', L))} ${k.admits}` : ''}</div>
<div style="font-size:11px;color:#666;font-family:monospace">${h(k.code)}</div></td>`)
  const grid: string[] = []
  for (let i = 0; i < tickets.length; i += 3) grid.push(`<tr>${tickets.slice(i, i + 3).join('')}</tr>`)
  const body = `<table style="font-size:15px;border-collapse:collapse">
${row(t('when', L), h(whenText(o)))}${row(t('where', L), `${h(o.venue)}<br><span style="font-weight:400">${h(o.address)}</span>`)}${row(t('order', L), h(o.number))}</table>
${tickets.length ? `<table style="margin:20px -8px 0;border-collapse:collapse">${grid.join('')}</table><p style="font-size:13px;color:#666;margin:8px 0 0">${h(t('show', L))}</p>` : ''}
${o.has_photos ? `<p style="font-size:14px;margin:16px 0 0">${h(t(tickets.length ? 'photos' : 'photosOnly', L))}</p>` : ''}
${moneyTable(o)}
${o.can_move ? `<p style="font-size:13px;color:#666;margin:16px 0 0">${h(t('move', L))}</p>` : ''}`
  const text = [`${t('confirmH', L)} ${o.exhibition}`, `${t('when', L)}: ${whenText(o)}`, `${t('where', L)}: ${o.venue}, ${o.address}`, `${t('order', L)}: ${o.number}`,
    ...o.tickets.map(k => `${tl(k.label, L)}: ${k.code}`), `${t('total', L)}: ${formatMoney(o.pricing.total, o.currency, L, o.country)}`, link].join('\n')
  return {
    to: o.buyer_email!, kind: 'confirmation', subject: `${t('confirmS', L)} ${o.exhibition} · ${o.number}`, text,
    html: layout({ locale: L, practice, heading: `${h(t('confirmH', L))} ${h(o.exhibition)}`, body, button: { label: t(tickets.length ? 'view' : 'viewOrder', L), href: link } }),
  }
}

export function orderMoved(o: MailOrder, baseUrl: string, practice: boolean): Mail {
  const L = o.locale
  const body = `<p style="font-size:16px;font-weight:600;margin:0 0 8px">${h(whenText(o))}</p><p style="margin:0">${h(o.venue)} · ${h(t('order', L))} ${h(o.number)}</p><p style="color:#666;font-size:14px">${h(t('movedP', L))}</p>`
  return { to: o.buyer_email!, kind: 'moved', subject: `${t('movedS', L)} ${o.exhibition} · ${o.number}`, text: `${t('movedH', L)}: ${whenText(o)}\n${baseUrl}/o/${o.token}`,
    html: layout({ locale: L, practice, heading: h(t('movedH', L)), body, button: { label: t('view', L), href: `${baseUrl}/o/${o.token}` } }) }
}

export function orderRefunded(o: MailOrder, amount: number, voided: boolean, baseUrl: string, practice: boolean): Mail {
  const L = o.locale
  // tickets nobody paid for are only cancelled: no money is on its way then
  const [subject, what] = amount > 0 ? [t('refundS', L), `${t('refundH', L)} ${formatMoney(amount, o.currency, L, o.country)}`] : [t('cancelS', L), t('cancelH', L)]
  const then = [amount > 0 && t('refundP', L), voided && t('refundVoid', L)].filter(Boolean).join(' ')
  const body = `<p style="margin:0 0 8px">${h(t('order', L))} ${h(o.number)} · ${h(o.exhibition)}</p><p style="color:#666;font-size:14px">${h(then)}</p>`
  return { to: o.buyer_email!, kind: 'refund', subject: `${subject} ${o.exhibition} · ${o.number}`, text: `${[what, then].filter(Boolean).join('. ')}\n${baseUrl}/o/${o.token}`,
    html: layout({ locale: L, practice, heading: h(what), body, button: { label: t('viewOrder', L), href: `${baseUrl}/o/${o.token}` } }) }
}

export function findTickets(to: string, locale: Locale, orders: { number: string; token: string; exhibition: string; visit_date: string | null }[], baseUrl: string, practice: boolean): Mail {
  const list = orders.map(o => `<p style="margin:0 0 10px"><a href="${h(baseUrl)}/o/${h(o.token)}" style="color:#B80021;font-weight:600">${h(o.exhibition)}</a><br><span style="color:#666;font-size:14px">${h(t('order', locale))} ${h(o.number)}${o.visit_date ? ' · ' + h(longDate(o.visit_date, locale)) : ''}</span></p>`).join('')
  return { to, kind: 'find', subject: t('findS', locale), text: orders.length ? orders.map(o => `${o.exhibition} ${o.number}: ${baseUrl}/o/${o.token}`).join('\n') : t('findNone', locale),
    html: layout({ locale, practice, heading: h(t(orders.length ? 'findH' : 'findS', locale)), body: list || `<p>${h(t('findNone', locale))}</p>` }) }
}

export function voucherGift(v: { code: string; amount: number; currency: string; country: string; locale: Locale; from: string; to_name: string; to_email: string; message: string | null; title: string }, baseUrl: string, practice: boolean): Mail {
  const L = v.locale
  const money = formatMoney(v.amount, v.currency, L, v.country)
  const body = `<p style="font-size:34px;font-weight:800;margin:0 0 4px">${h(money)}</p><p style="margin:0 0 16px;color:#666">${h(v.title)}</p>
${v.message ? `<p style="background:#f6f6f6;border-radius:14px;padding:14px 16px;font-style:italic">${h(v.message)}</p>` : ''}
<p style="margin:16px 0 4px;color:#666;font-size:13px">${h(t('giftCode', L))}</p><p style="font-family:monospace;font-size:20px;font-weight:700;letter-spacing:.06em;margin:0 0 12px">${h(v.code)}</p>
<p style="color:#666;font-size:14px">${h(t('giftUse', L))}</p>`
  return { to: v.to_email, kind: 'voucher', subject: `${t('giftS', L)}: ${money}`, text: `${v.from} ${t('giftH', L)}: ${money}\n${t('giftCode', L)}: ${v.code}\n${baseUrl}`,
    html: layout({ locale: L, practice, heading: `${h(v.from)} ${h(t('giftH', L))}`, body, button: { label: L === 'en' ? 'Choose an exhibition' : 'Elegir una exposición', href: baseUrl } }) }
}

export function voucherReceipt(o: MailOrder, recipient: string, baseUrl: string, practice: boolean): Mail {
  const L = o.locale
  return { to: o.buyer_email!, kind: 'voucher_receipt', subject: `${t('giftReceiptS', L)} · ${o.number}`, text: `${t('giftReceiptH', L)} ${recipient}\n${baseUrl}/o/${o.token}`,
    html: layout({ locale: L, practice, heading: `${h(t('giftReceiptH', L))} ${h(recipient)}`, body: moneyTable(o), button: { label: t('viewOrder', L), href: `${baseUrl}/o/${o.token}` } }) }
}

export function groupReceived(g: { reference: string; contact_email: string; locale: Locale; exhibition: string; size: number; group_name: string }, practice: boolean): Mail {
  const L = g.locale
  const body = `<table style="font-size:15px;border-collapse:collapse">${row(t('groupRef', L), h(g.reference))}${row(g.group_name, `${g.size} ${h(t('people', L))}`)}${row(L === 'en' ? 'Exhibition' : 'Exposición', h(g.exhibition))}</table>`
  return { to: g.contact_email, kind: 'group', subject: `${t('groupS', L)} · ${g.reference}`, text: `${t('groupH', L)}\n${t('groupRef', L)}: ${g.reference}`,
    html: layout({ locale: L, practice, heading: h(t('groupH', L)), body }) }
}
