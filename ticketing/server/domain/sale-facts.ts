import type { Pricing } from '../../shared/api'
import type { SaleFacts, TrackerMaker } from '../../shared/api-marketing'
import { plainMoney } from '../../shared/money'

/** all an ad tracker is told about a sale; null when no new money came in. by_voucher: the part a gift voucher paid, which was told when the voucher was sold, or never */
export function saleFacts(o: { number: string; currency: string; promo_code: string | null; pricing: Pricing; by_voucher: number; show: string }): SaleFacts | null {
  const { total, tax, lines } = o.pricing
  if (total <= 0) return null
  const part = (n: number) => Math.round((n * (total - o.by_voucher)) / total)
  const value = part(total - tax)   // total holds the tax either way: inside the price or added to it
  return value <= 0 ? null : {
    order: o.number, value: plainMoney(value, o.currency), tax: plainMoney(part(tax), o.currency), currency: o.currency, promo: o.promo_code, show: o.show,
    items: lines.flatMap(l => (l.kind === 'voucher' ? [] : [{ id: l.id, name: l.name.en, kind: l.kind, price: plainMoney(l.unit, o.currency), qty: l.qty }])),
  }
}

// tiktok's always has a letter in it: a long number alone is meta's, pasted into the wrong field
const SHAPES: Record<TrackerMaker, RegExp> = { google: /\bG-[A-Z0-9]{4,16}\b/, google_ads: /\bAW-\d{6,14}\/[A-Za-z0-9_-]{6,60}/, meta: /\b\d{12,19}\b/, tiktok: /\b(?=\d*[A-Z])[A-Z0-9]{16,24}\b/ }
/** the id out of whatever was pasted: the id alone or the whole piece of code. '' = left empty · 'container' = a tag manager code, which could load anything · null = no id found */
export function trackerId(maker: TrackerMaker, pasted: string): string | 'container' | null {
  const text = pasted.trim()
  if (!text) return ''
  const id = SHAPES[maker].exec(text)?.[0]
  return id ?? (/\bGT(M)?-[A-Z0-9]+/i.test(text) ? 'container' : null)
}
