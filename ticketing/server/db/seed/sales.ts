import type { Access, L, Locale, PriceLine, Pricing } from '../../../shared/api'
import { computePricing, priceOn, type PromoRule } from '../../../shared/pricing'
import { allRuns, capacityOf, hoursOn, INCLUDES, slotTimesOn, type AddonRow, type RunRow, type TicketTypeRow } from '../../domain/catalog'
import { photoPackages } from '../../domain/orders'
import { newId, newOrderNumber, newOrderToken, newTicketCode, newVoucherCode } from '../../lib/ids'
import { addDays, minutesOf, timeOf, todayIn, utcToZoned, weekdayOf, zonedToUtc } from '../../lib/tz'
import { sql, type Db, type Sql } from '../index'

// Fills the example runs with invented sales, so reports, the door and the capacity bars have something to show.
// Everything is worked out in memory with the same sums the real order code uses (priceOn, computePricing),
// then written in a few large inserts. Nothing is written when the company already has an order.
// The numbers come from a seeded generator: the same day and the same catalogue give the same shape of sales every time.

const MIN = 60_000
const HOUR = 60 * MIN
const DAYS_BACK = 21
const DAYS_AHEAD = 10

/** a small repeatable random generator (mulberry32) started from a text */
function seeded(seed: string): () => number {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619) }
  let a = h >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Provider = 'practice' | 'cash' | 'card_terminal' | 'comp' | 'invoice' | 'voucher'
type Channel = 'online' | 'box_office' | 'kiosk'
interface PromoRow { id: string; run_id: string | null; code: string; label: L; kind: 'percent' | 'amount'; value: number }
interface SlotAcc { id: string; run_id: string; kind: 'slot' | 'day' | 'open'; date: string; time: string; capacity: number; closed: boolean; /** places already taken by something else */ before: number; /** places these example sales take */ sold: number; touched: boolean }
interface GenItem { id: string; line: PriceLine; meta: unknown }
interface GenPayment { kind: 'charge' | 'refund'; provider: Provider; amount: number; reference: string | null; detail: unknown; at: Date }
interface GenTicket { id: string; item: GenItem; code: string; status: 'valid' | 'used' | 'void'; used_at: Date | null }
interface GenPackage { id: string; item: GenItem; addon_id: string | null; label: L; qty: number; prints: number; digital: boolean; used: number; status: 'active' | 'void'; redeemed: Date[] }
interface GenOrder {
  id: string; run: RunRow; kind: 'tickets' | 'voucher'; status: 'paid' | 'refunded'; channel: Channel; locale: Locale
  buyer_name: string; buyer_email: string; marketing: boolean
  access: Access | null; slot: SlotAcc | null; visit_date: string | null; visit_time: string | null
  pricing: Pricing; promo: PromoRow | null; refunded: number
  created_at: Date; paid_at: Date; closed_at: Date | null
  /** when the guests walk in, or would have */
  visit_at: Date | null
  items: GenItem[]; payments: GenPayment[]; tickets: GenTicket[]; packages: GenPackage[]
}
interface GenVoucher { id: string; code: string; currency: string; initial: number; balance: number; design: string | null; order: GenOrder; recipient_name: string; recipient_email: string; message: string | null; tx: { kind: 'issue' | 'spend'; amount: number; order_id: string; at: Date }[] }

const REFUND_REASONS = ['cannot come that day', 'booked the wrong date', 'one of the party is unwell']
const COMP_REASONS = ['press visit', 'competition winner', 'guest of the venue']
const GIFT_MESSAGES = ['Happy birthday! Pick a day and enjoy.', 'Thank you for everything. Have a great visit.', null]

async function insertAll(db: Db, into: Sql, rows: unknown[][], perStatement: number, after: Sql = sql``): Promise<void> {
  for (let i = 0; i < rows.length; i += perStatement) await db.run(sql`${into} values ${sql.rows(rows.slice(i, i + perStatement))} ${after}`)
}

/**
 * Loads example sales into every example run that is open now: the last three weeks and the next ten days.
 * Answers how many orders it made; 0 when the company already has orders (so calling it twice is safe).
 */
export async function seedExampleSales(db: Db, orgId: string, now: Date): Promise<number> {
  const any = await db.one(sql`select 1 as x from orders where org_id = ${orgId} limit 1`)
  if (any) return 0
  const runs = (await allRuns(db, orgId)).filter(r => { if (!r.is_example) return false; const today = todayIn(r.timezone, now); return today >= r.starts_on && today <= r.ends_on })
  if (!runs.length) return 0
  const runIds = runs.map(r => r.id)
  const [types, addons, promos, slotRows] = await Promise.all([
    db.query<TicketTypeRow>(sql`select t.id, t.run_id, t.code, t.name, t.description, t.access, t.price, t.weekend_price, t.peak_price, t.admits, t.online, t.active, t.sort, ${INCLUDES} as includes
      from ticket_types t where t.org_id = ${orgId} and t.run_id in ${sql.in(runIds)} and t.active order by t.sort, t.price desc`),
    db.query<AddonRow>(sql`select id, run_id, code, kind, name, description, price, photo, active, sort from addons where org_id = ${orgId} and run_id in ${sql.in(runIds)} and active order by sort, price`),
    db.query<PromoRow>(sql`select id, run_id, code, label, kind, value from promo_codes
      where org_id = ${orgId} and run_id in ${sql.in(runIds)} and active and max_uses is null and starts_at is null and ends_at is null order by code`),
    db.query<{ id: string; run_id: string; kind: SlotAcc['kind']; date: string; time: string; capacity_override: number | null; sold: number; held: number; closed: boolean }>(
      sql`select id, run_id, kind, date, time, capacity_override, sold, held, closed from slots where run_id in ${sql.in(runIds)}`),
  ])

  const slots = new Map<string, SlotAcc>()
  const runOf = new Map(runs.map(r => [r.id, r]))
  for (const s of slotRows) {
    slots.set(`${s.run_id}|${s.kind}|${s.date}|${s.time}`, { id: s.id, run_id: s.run_id, kind: s.kind, date: s.date, time: s.time, capacity: s.capacity_override ?? capacityOf(runOf.get(s.run_id)!, s.kind), closed: s.closed, before: s.sold + s.held, sold: 0, touched: false })
  }
  const slotFor = (run: RunRow, kind: SlotAcc['kind'], date: string, time: string): SlotAcc => {
    const key = `${run.id}|${kind}|${date}|${time}`
    let s = slots.get(key)
    if (!s) { s = { id: newId('slt'), run_id: run.id, kind, date, time, capacity: capacityOf(run, kind), closed: false, before: 0, sold: 0, touched: false }; slots.set(key, s) }
    return s
  }

  const orders: GenOrder[] = []
  const vouchers: GenVoucher[] = []
  let guest = 0
  const nextGuest = () => { guest++; return { name: `Example Guest ${guest}`, email: `guest${guest}@example.com` } }

  for (const run of runs) {
    const r = seeded(`example-sales:${run.slug}`)
    const int = (min: number, max: number) => min + Math.floor(r() * (max - min + 1))
    const pick = <T>(list: readonly T[]): T => list[Math.floor(r() * list.length)]
    const weighted = <T>(list: readonly (readonly [T, number])[]): T => {
      let at = r() * list.reduce((n, [, w]) => n + w, 0)
      for (const [item, w] of list) { at -= w; if (at < 0) return item }
      return list[list.length - 1][0]
    }
    const here = utcToZoned(now, run.timezone)
    const myTypes = types.filter(t => t.run_id === run.id)
    const myAddons = addons.filter(a => a.run_id === run.id)
    const myPromos = promos.filter(p => p.run_id === run.id)
    const kinds = (['timed', 'day', 'open'] as Access[]).filter(a => myTypes.some(t => t.access === a) && (a === 'timed' || capacityOf(run, a) > 0))
    if (!kinds.length) continue
    const mine: GenOrder[] = []
    /** how busy this exhibition is: orders on an ordinary weekday */
    const busy = 2.1 + r() * 2.6

    /** the tickets of one order: one to five, of one kind */
    const chooseTickets = (access: Access): { type: TicketTypeRow; qty: number }[] => {
      const all = myTypes.filter(t => t.access === access)
      const best = all.find(t => t.includes.length > 0)
      const singles = all.filter(t => t.admits === 1 && t !== best)
      const families = all.filter(t => t.admits > 1)
      const want = weighted([[1, 14], [2, 42], [3, 20], [4, 16], [5, 8]] as const)
      // a ticket with extras in it is bought by a whole party, and not often
      if (best && r() < 0.12) return [{ type: best, qty: Math.min(2, want) }]
      if (!singles.length || (families.length && want >= 3 && r() < 0.4)) {
        const lines = [{ type: pick(families.length ? families : all), qty: 1 }]
        if (singles.length && r() < 0.2) lines.push({ type: singles[0], qty: 1 })
        return lines
      }
      // the first single ticket is the adult one; children never come alone
      const counts = new Map<TicketTypeRow, number>([[singles[0], 1]])
      for (let i = 1; i < want; i++) {
        const type = weighted(singles.map((t, n) => [t, n === 0 ? 50 : n === 1 ? 30 : 10] as const))
        counts.set(type, (counts.get(type) ?? 0) + 1)
      }
      return [...counts].map(([type, qty]) => ({ type, qty }))
    }

    const makeOrder = (date: string, ahead: number): GenOrder | null => {
      const access = weighted(kinds.map(k => [k, k === 'timed' ? 85 : k === 'day' ? (kinds.includes('timed') ? 12 : 85) : (kinds.length > 1 ? 9 : 85)] as const))
      let channel: Channel = ahead > 0 ? 'online' : weighted([['online', 72], ['box_office', 18], ['kiosk', 10]] as const)
      const wanted = chooseTickets(access)
      const places = wanted.reduce((n, w) => n + w.qty * w.type.admits, 0)
      const people = Math.min(5, places)
      const hours = hoursOn(run, date)
      const nowMin = minutesOf(here.time)
      const today = ahead === 0

      // when they come: an entry time for timed tickets, any moment the doors are open otherwise
      let time: string | null = null
      let arrive: number
      if (access === 'timed') {
        let times = slotTimesOn(run, date)
        if (today && channel !== 'online') { const earlier = times.filter(t => minutesOf(t) <= nowMin); if (earlier.length) times = earlier; else channel = 'online' }
        // late morning and early afternoon are the busy times
        const busyAt = (t: string) => 1 + 3 * Math.exp(-(((minutesOf(t) - 13 * 60) / 150) ** 2))
        let slot: SlotAcc | null = null
        for (let tries = 0; tries < 6 && !slot; tries++) {
          const t = weighted(times.map(x => [x, busyAt(x)] as const))
          const s = slotFor(run, 'slot', date, t)
          if (!s.closed && s.before + s.sold + places <= s.capacity) { slot = s; time = t }
        }
        if (!slot) return null
        arrive = minutesOf(time!) + int(-8, 18)
      } else {
        const [open, close] = hours[0]
        const first = minutesOf(open), last = Math.max(first, minutesOf(close) - run.last_entry_minutes)
        let latest = last
        if (today && channel !== 'online') { if (nowMin > first + 5) latest = Math.min(last, nowMin - 3); else channel = 'online' }
        arrive = int(first, latest)
      }
      const slot = access === 'timed' ? slotFor(run, 'slot', date, time!) : access === 'day' ? slotFor(run, 'day', date, '') : slotFor(run, 'open', '', '')
      if (slot.closed || slot.before + slot.sold + places > slot.capacity) return null
      const visitAt = zonedToUtc(date, timeOf(Math.max(0, Math.min(1439, arrive))), run.timezone)

      const lines: PriceLine[] = wanted.map(({ type, qty }) => {
        const unit = priceOn(type, access === 'open' ? null : date, run.peak_dates)
        return { kind: 'ticket', id: type.id, code: type.code, name: type.name, qty, unit, total: unit * qty, admits: type.admits, ...(type.includes.length ? { includes: type.includes.map(a => a.name) } : {}) }
      })
      const items: GenItem[] = lines.map((line, i) => ({ id: newId('itm'), line, meta: wanted[i].type.includes.length ? { includes: wanted[i].type.includes } : null }))
      // a few extras: mostly photo packages
      if (myAddons.length && r() < 0.24) {
        const chosen = new Set<AddonRow>([weighted(myAddons.map(a => [a, a.kind === 'photo_package' ? 5 : 2] as const))])
        if (r() < 0.2) chosen.add(pick(myAddons))
        for (const a of chosen) {
          const qty = a.kind === 'photo_package' || a.kind === 'souvenir' ? (r() < 0.2 ? 2 : 1) : people
          const line: PriceLine = { kind: 'addon', id: a.id, code: a.code, name: a.name, qty, unit: a.price, total: a.price * qty, admits: 0 }
          lines.push(line)
          items.push({ id: newId('itm'), line, meta: { addon_kind: a.kind, photo: a.photo } })
        }
      }
      const promo = channel === 'online' && myPromos.length && r() < 0.08 ? pick(myPromos) : null
      const rule: PromoRule | null = promo ? { code: promo.code, label: promo.label, kind: promo.kind, value: promo.value } : null
      const pricing = computePricing({ currency: run.currency, lines, promo: rule, tax: run.tax, fee: { per_ticket: run.fee_per_ticket, display: run.fee_display }, chargeFee: channel !== 'box_office' })

      // when it was paid for: walk-ups a few minutes before going in, online orders hours or days ahead.
      // A visit still to come was booked before now, so its booking is one of the early ones.
      let paidAt: number
      if (channel === 'online') {
        const until = (visitAt.getTime() - now.getTime()) / HOUR
        let lead = weighted([[int(2, 30), 35], [int(24, 144), 40], [int(144, 336), 25]] as const)
        if (lead < until + 0.5) lead = until + 0.5 + r() * Math.max(6, 336 - until)
        paidAt = Math.min(Math.round(visitAt.getTime() - lead * HOUR) - int(0, 59) * MIN, now.getTime() - int(5, 90) * MIN)
      } else {
        paidAt = Math.min(visitAt.getTime() - int(3, 20) * MIN, now.getTime() - 2 * MIN)
      }
      const provider: Provider = channel === 'box_office' ? weighted([['card_terminal', 52], ['cash', 38], ['comp', 6], ['invoice', 4]] as const) : 'practice'
      const reference = provider === 'comp' ? pick(COMP_REASONS) : provider === 'invoice' ? `INV-${int(1000, 9999)}` : null
      const buyer = nextGuest()
      const order: GenOrder = {
        id: newId('ord'), run, kind: 'tickets', status: 'paid', channel, locale: r() < 0.12 ? (run.locale === 'en' ? 'es' : 'en') : run.locale,
        buyer_name: buyer.name, buyer_email: buyer.email, marketing: r() < 0.25,
        access, slot, visit_date: access === 'open' ? null : date, visit_time: time, pricing, promo: pricing.promo ? promo : null, refunded: 0,
        created_at: new Date(paidAt - int(1, 7) * MIN), paid_at: new Date(paidAt), closed_at: null, visit_at: visitAt,
        items, payments: pricing.total > 0 ? [{ kind: 'charge', provider, amount: pricing.total, reference, detail: null, at: new Date(paidAt) }] : [],
        tickets: [], packages: [],
      }
      // most people booked for a moment that has passed came; a few did not
      const cameAt = Math.max(visitAt.getTime(), paidAt + 2 * MIN)
      const came = cameAt < now.getTime() - 2 * MIN && r() < 0.92
      for (const item of items) {
        if (item.line.kind === 'ticket') for (let n = 0; n < item.line.qty; n++) {
          const used = came && r() < 0.97
          order.tickets.push({ id: newId('tkt'), item, code: newTicketCode(), status: used ? 'used' : 'valid', used_at: used ? new Date(cameAt + int(0, 40) * 1000) : null })
        }
        for (const p of photoPackages([{ id: item.id, kind: item.line.kind, ref_id: item.line.id, name: item.line.name, qty: item.line.qty, meta: item.meta }])) {
          const used = came && r() < 0.7 ? p.qty : 0
          const redeemed = Array.from({ length: used }, () => new Date(Math.min(now.getTime() - MIN, cameAt + int(20, 75) * MIN)))
          order.packages.push({ id: newId('ent'), item, addon_id: p.addon_id, label: p.label, qty: p.qty, prints: p.prints, digital: p.digital, used: redeemed.length, status: 'active', redeemed })
        }
      }
      slot.sold += places
      slot.touched = true
      return order
    }

    const today = todayIn(run.timezone, now)
    for (let d = -DAYS_BACK; d <= DAYS_AHEAD; d++) {
      const date = addDays(today, d)
      if (!hoursOn(run, date).length) continue
      const wd = weekdayOf(date)
      const weekend = wd === 0 || wd === 6
      if (!weekend && r() < 0.07) continue   // a quiet day now and then
      let n = busy * (weekend ? 1.75 : wd === 5 ? 1.25 : 1) * (0.75 + r() * 0.55)
      if (d > 0) n *= 1 - d * 0.055   // fewer people have booked the further ahead the day is
      const count = Math.max(2, Math.min(12, Math.round(n)))
      for (let i = 0; i < count; i++) { const o = makeOrder(date, d); if (o) mine.push(o) }
    }

    // one or two refunds: a whole order given back, and sometimes one ticket of another. None of them today: a day that has only just begun would open with money gone and none taken
    const evening = zonedToUtc(addDays(today, -1), '18:00', run.timezone).getTime()
    const giveBack = (o: GenOrder, amount: number, reason: string): Date => {
      const at = new Date(Math.min(evening, o.paid_at.getTime() + int(1, 96) * HOUR))
      const charge = o.payments.find(p => p.kind === 'charge')!
      o.payments.push({ kind: 'refund', provider: charge.provider, amount, reference: null, detail: { reason }, at })
      o.refunded += amount
      return at
    }
    const refundable = mine.filter(o => o.pricing.total > 0 && o.payments.length === 1 && o.payments[0].provider !== 'comp' && o.payments[0].provider !== 'invoice'
      && o.tickets.every(t => t.status === 'valid') && o.paid_at.getTime() < evening - 2 * HOUR)
    const upcoming = refundable.filter(o => o.visit_at!.getTime() > now.getTime())
    const whole = (upcoming.length ? pick(upcoming) : refundable.length ? pick(refundable) : null)
    if (whole) {
      whole.closed_at = giveBack(whole, whole.pricing.total, pick(REFUND_REASONS))
      whole.status = 'refunded'
      for (const t of whole.tickets) t.status = 'void'
      for (const p of whole.packages) p.status = 'void'
      whole.slot!.sold -= whole.pricing.places
    }
    const part = upcoming.filter(o => o !== whole && o.tickets.length >= 2 && o.tickets.some(t => t.item.line.admits === 1))
    if (part.length && r() < 0.6) {
      const o = pick(part)
      const t = o.tickets.find(x => x.item.line.admits === 1)!
      // the same sum the refund code uses: the ticket's share of what was paid
      giveBack(o, Math.min(o.pricing.total, Math.round((o.pricing.total * t.item.line.unit) / o.pricing.subtotal)), pick(REFUND_REASONS))
      t.status = 'void'
      o.slot!.sold -= 1
      // and the photo that ticket came with, if it came with one
      for (const p of o.packages.filter(p => p.item === t.item)) { if (p.qty > 1) p.qty -= 1; else p.status = 'void' }
    }

    // now and then a gift voucher is bought, and later spent on tickets here
    if (run.voucher?.amounts.length && r() < 0.65) {
      const amount = pick(run.voucher.amounts)
      const line: PriceLine = { kind: 'voucher', id: run.exhibition_id, code: 'voucher', name: run.voucher.title, qty: 1, unit: amount, total: amount, admits: 0 }
      const pricing = computePricing({ currency: run.currency, lines: [line], promo: null, fee: { per_ticket: 0, display: 'included' }, chargeFee: false, tax: { ...run.tax, mode: 'none' } })
      const paidAt = now.getTime() - int(2 * 24, 18 * 24) * HOUR - int(0, 59) * MIN
      const buyer = nextGuest(), to = nextGuest()
      const message = pick(GIFT_MESSAGES)
      const order: GenOrder = {
        id: newId('ord'), run, kind: 'voucher', status: 'paid', channel: 'online', locale: run.locale, buyer_name: buyer.name, buyer_email: buyer.email, marketing: false,
        access: null, slot: null, visit_date: null, visit_time: null, pricing, promo: null, refunded: 0,
        created_at: new Date(paidAt - int(1, 7) * MIN), paid_at: new Date(paidAt), closed_at: null, visit_at: null,
        items: [{ id: newId('itm'), line, meta: { recipient_name: to.name, recipient_email: to.email, message, design: run.ex_slug } }],
        payments: [{ kind: 'charge', provider: 'practice', amount, reference: null, detail: null, at: new Date(paidAt) }], tickets: [], packages: [],
      }
      const voucher: GenVoucher = { id: newId('vch'), code: newVoucherCode(), currency: run.currency, initial: amount, balance: amount, design: run.ex_slug, order, recipient_name: to.name, recipient_email: to.email, message,
        tx: [{ kind: 'issue', amount, order_id: order.id, at: new Date(paidAt) }] }
      const spendOn = mine.filter(o => o.channel === 'online' && o.status === 'paid' && !o.refunded && o.pricing.total > 0 && o.paid_at.getTime() > paidAt + HOUR)
      if (spendOn.length && r() < 0.6) {
        // on a visit that cost less than the voucher, when there is one: then something is left on it, to look at and to try
        const cheaper = spendOn.filter(o => o.pricing.total < amount), o = pick(cheaper.length ? cheaper : spendOn)
        const take = Math.min(voucher.balance, o.pricing.total)
        const at = o.paid_at
        o.buyer_name = to.name; o.buyer_email = to.email
        o.payments = [{ kind: 'charge', provider: 'voucher', amount: take, reference: voucher.code, detail: null, at }]
        if (o.pricing.total > take) o.payments.push({ kind: 'charge', provider: 'practice', amount: o.pricing.total - take, reference: null, detail: null, at })
        voucher.balance -= take
        voucher.tx.push({ kind: 'spend', amount: take, order_id: o.id, at })
      }
      mine.push(order)
      vouchers.push(voucher)
    }
    orders.push(...mine)
  }
  if (!orders.length) return 0

  // ---- write it all down ----
  const j = sql.json
  const promoUses = new Map<string, number>()
  const orderRows: unknown[][] = [], itemRows: unknown[][] = [], paymentRows: unknown[][] = [], ticketRows: unknown[][] = [], checkinRows: unknown[][] = [], packageRows: unknown[][] = [], redemptionRows: unknown[][] = []
  for (const o of orders) {
    const p = o.pricing
    if (o.promo) promoUses.set(o.promo.id, (promoUses.get(o.promo.id) ?? 0) + 1)
    orderRows.push([o.id, orgId, o.run.id, newOrderNumber(), newOrderToken(), o.kind, o.status, o.channel, o.locale, o.run.currency, o.buyer_name, o.buyer_email, o.marketing,
      o.access, o.slot?.id ?? null, o.visit_date, o.visit_time, p.places, p.subtotal, p.discount, p.fees, p.tax, p.total, j(p), o.promo?.id ?? null, o.promo?.code ?? null,
      p.total, o.refunded, o.created_at, o.paid_at, o.closed_at])
    for (const it of o.items) itemRows.push([it.id, o.id, it.line.kind, it.line.id, it.line.code, j(it.line.name), it.line.qty, it.line.unit, it.line.total, it.line.admits, j(it.meta)])
    for (const pay of o.payments) paymentRows.push([newId('pay'), orgId, o.id, pay.kind, pay.provider, pay.amount, o.run.currency, pay.reference, j(pay.detail), pay.at])
    for (const t of o.tickets) {
      ticketRows.push([t.id, orgId, o.run.id, o.id, t.item.id, t.item.line.id, t.code, j(t.item.line.name), t.item.line.admits, o.access, o.slot?.id ?? null, o.visit_date, o.visit_time, t.status, o.buyer_name, t.used_at, o.paid_at])
      if (t.used_at) checkinRows.push([newId('chk'), orgId, o.run.id, t.id, t.code, 'admitted', t.used_at])
    }
    for (const pk of o.packages) {
      packageRows.push([pk.id, orgId, o.run.id, o.id, pk.item.id, pk.addon_id, j(pk.label), pk.prints, pk.digital, pk.qty, pk.used, pk.status, o.paid_at])
      for (const at of pk.redeemed) redemptionRows.push([newId('rdm'), pk.id, at])
    }
  }
  const slotRows2 = [...slots.values()].filter(s => s.touched).map(s => [s.id, s.run_id, s.kind, s.date, s.time, s.sold])

  const written = await db.tx(async tx => {
    // someone may have sold a ticket while the numbers were being worked out: then nothing is written
    if (await tx.one(sql`select 1 as x from orders where org_id = ${orgId} limit 1`)) return false
    await insertAll(tx, sql`insert into slots (id, run_id, kind, date, time, sold)`, slotRows2, 500, sql`on conflict (run_id, kind, date, time) do update set sold = slots.sold + excluded.sold`)
    await insertAll(tx, sql`insert into orders (id, org_id, run_id, number, token, kind, status, channel, locale, currency, buyer_name, buyer_email, marketing,
      access, slot_id, visit_date, visit_time, places, subtotal, discount, fees, tax, total, pricing, promo_code_id, promo_code, paid, refunded, created_at, paid_at, closed_at)`, orderRows, 200)
    await insertAll(tx, sql`insert into order_items (id, order_id, kind, ref_id, code, name, qty, unit_price, total, admits, meta)`, itemRows, 400)
    await insertAll(tx, sql`insert into payments (id, org_id, order_id, kind, provider, amount, currency, reference, detail, created_at)`, paymentRows, 400)
    await insertAll(tx, sql`insert into tickets (id, org_id, run_id, order_id, order_item_id, ticket_type_id, code, label, admits, access, slot_id, visit_date, visit_time, status, holder_name, used_at, created_at)`, ticketRows, 300)
    await insertAll(tx, sql`insert into checkins (id, org_id, run_id, ticket_id, code, result, at)`, checkinRows, 500)
    await insertAll(tx, sql`insert into entitlements (id, org_id, run_id, order_id, order_item_id, addon_id, label, prints, digital, qty, used, status, created_at)`, packageRows, 400)
    await insertAll(tx, sql`insert into redemptions (id, entitlement_id, created_at)`, redemptionRows, 500)
    await insertAll(tx, sql`insert into vouchers (id, org_id, code, currency, initial, balance, design, order_id, purchaser_name, purchaser_email, recipient_name, recipient_email, message, created_at)`,
      vouchers.map(v => [v.id, orgId, v.code, v.currency, v.initial, v.balance, v.design, v.order.id, v.order.buyer_name, v.order.buyer_email, v.recipient_name, v.recipient_email, v.message, v.order.paid_at]), 400)
    await insertAll(tx, sql`insert into voucher_tx (id, voucher_id, order_id, kind, amount, created_at)`, vouchers.flatMap(v => v.tx.map(t => [newId('vtx'), v.id, t.order_id, t.kind, t.amount, t.at])), 400)
    for (const [id, uses] of promoUses) await tx.run(sql`update promo_codes set used = used + ${uses} where id = ${id} and org_id = ${orgId}`)
    return true
  })
  return written ? orders.length : 0
}
