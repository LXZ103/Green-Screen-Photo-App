import type { FeeRule, L, PriceLine, Pricing, TaxRule } from './api'

/** the price of one ticket on a date: peak beats weekend beats the normal price */
export function priceOn(type: { price: number; weekend_price: number | null; peak_price: number | null }, date: string | undefined | null, peakDates: readonly string[]): number {
  if (!date) return type.price
  if (type.peak_price != null && peakDates.includes(date)) return type.peak_price
  if (type.weekend_price != null) {
    const [y, m, d] = date.split('-').map(Number)
    const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
    if (wd === 0 || wd === 6) return type.weekend_price
  }
  return type.price
}

export interface PromoRule { code: string; label: L; kind: 'percent' | 'amount'; value: number }

/** the most one order can come to, in the smallest unit of its currency: the money columns hold a 32-bit whole number */
export const MOST_MONEY = 2_147_483_647

/**
 * Adds an order up. One place decides every total, so the store, the box office and the receipts can never disagree.
 * - a promo code takes money off tickets only, never add-ons, fees or vouchers
 * - a booking fee is charged per ticket when the run adds it on top (and only on the channels that charge it)
 * - tax is worked out once on the whole order, so rounding happens once
 * - gift vouchers bought here carry no fee and no tax: tax is paid when the voucher is spent
 */
export function computePricing(input: {
  currency: string
  lines: PriceLine[]
  promo: PromoRule | null
  fee: FeeRule
  chargeFee: boolean
  tax: TaxRule
}): Pricing {
  const sum = (kind: PriceLine['kind']) => input.lines.filter(l => l.kind === kind).reduce((n, l) => n + l.total, 0)
  const tickets = sum('ticket')
  const addons = sum('addon')
  const vouchers = sum('voucher')
  const ticketCount = input.lines.filter(l => l.kind === 'ticket').reduce((n, l) => n + l.qty, 0)
  const places = input.lines.filter(l => l.kind === 'ticket').reduce((n, l) => n + l.qty * l.admits, 0)

  let discount = 0
  if (input.promo && tickets > 0) {
    discount = input.promo.kind === 'percent' ? Math.round((tickets * Math.min(100, input.promo.value)) / 100) : Math.min(input.promo.value, tickets)
  }
  const fees = input.chargeFee && input.fee.display === 'added' ? input.fee.per_ticket * ticketCount : 0
  const taxable = tickets + addons - discount + fees
  const bps = input.tax.mode === 'none' ? 0 : input.tax.rate_bps
  const tax = input.tax.mode === 'added' ? Math.round((taxable * bps) / 10000)
    : input.tax.mode === 'included' ? Math.round((taxable * bps) / (10000 + bps))
    : 0
  const subtotal = tickets + addons + vouchers
  return {
    currency: input.currency,
    lines: input.lines,
    subtotal,
    discount,
    promo: discount > 0 && input.promo ? { code: input.promo.code, label: input.promo.label } : null,
    fees,
    tax,
    tax_mode: input.tax.mode,
    tax_rate_bps: bps,
    tax_label: input.tax.label,
    total: subtotal - discount + fees + (input.tax.mode === 'added' ? tax : 0),
    places,
  }
}

/**
 * What each ticket of an order gives back when it is refunded on its own; units = the price of every ticket, always listed in the same order.
 * It is what was really paid for that ticket: its price less its part of the promo code, plus its booking fee, plus the tax when tax was added on top.
 * What was paid for add-ons is in no ticket's share. The shares add up to exactly what the tickets cost together:
 * each one is the step a running total takes, so rounding never loses or invents a unit.
 */
export function ticketShares(pricing: Pricing, units: number[]): number[] {
  const tickets = units.reduce((n, unit) => n + unit, 0)
  const addons = pricing.lines.filter(l => l.kind === 'addon').reduce((n, l) => n + l.total, 0)
  const paid = pricing.total - addons - (pricing.tax_mode === 'added' ? Math.round((addons * pricing.tax_rate_bps) / 10000) : 0)
  // in whole numbers all the way: price x (tickets less discount) / tickets, plus an equal part of the fees, with both divisions multiplied out
  let weights = units.map(unit => BigInt(unit) * BigInt(tickets - pricing.discount) * BigInt(units.length) + BigInt(pricing.fees) * BigInt(tickets))
  if (weights.every(w => w === 0n)) weights = units.map(() => 1n)   // free tickets: what little there is (a fee) is the same for each
  const all = weights.reduce((n, w) => n + w, 0n)
  let seen = 0n, given = 0n
  return weights.map(w => {
    seen += w
    const upTo = (BigInt(paid) * seen) / all, share = upTo - given
    given = upTo
    return Number(share)
  })
}
