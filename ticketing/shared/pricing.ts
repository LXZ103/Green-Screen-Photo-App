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
