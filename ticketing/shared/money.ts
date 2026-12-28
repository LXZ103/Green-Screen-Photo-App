// Money is always a whole number in the currency's smallest unit: 3290 = $32.90, 2800 = ¥2,800.

// How many decimal places each currency is kept with. This is ISO 4217's own list, written out here on purpose:
// a browser's built-in tables differ from one version to the next (some give the Colombian peso two decimals, some none),
// and a price must never read a hundred times too high on one phone and right on another.
const NO_DECIMALS = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF', 'UGX', 'UYI', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'])
const THREE_DECIMALS = new Set(['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND'])

/** how many decimal places a currency is kept with: 2 for USD, 0 for JPY, 3 for KWD. The same answer on every device. */
export function currencyDigits(currency: string): number {
  const c = currency.toUpperCase()
  return NO_DECIMALS.has(c) ? 0 : THREE_DECIMALS.has(c) ? 3 : 2
}

const formatters = new Map<string, Intl.NumberFormat>()
/** "$32.90", "£20", "18,90 €", "¥2,800": written the way people in that country expect, without empty decimals */
export function formatMoney(amount: number, currency: string, lang: string, country?: string): string {
  const tag = country ? `${lang}-${country}` : lang
  const key = `${tag}|${currency}`
  const digits = currencyDigits(currency)
  let f = formatters.get(key)
  if (!f) {
    // the decimals are said out loud so the device's own idea of the currency never comes into it
    const base = { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits } as const
    try { f = new Intl.NumberFormat(tag, { ...base, trailingZeroDisplay: 'stripIfInteger' } as Intl.NumberFormatOptions) }
    catch { f = new Intl.NumberFormat(lang, base) }
    formatters.set(key, f)
  }
  return f.format(amount / 10 ** digits)
}

/** "32.90" → 3290 for a form field; null when it is not a sensible amount */
export function parseMoney(input: string, currency: string): number | null {
  const s = input.trim().replace(/\s/g, '').replace(',', '.')
  if (!/^\d+(\.\d+)?$/.test(s)) return null
  const n = Math.round(Number(s) * 10 ** currencyDigits(currency))
  return Number.isSafeInteger(n) ? n : null
}

/** 3290 → "32.90" for a form field or a CSV */
export function plainMoney(amount: number, currency: string): string {
  const d = currencyDigits(currency)
  return (amount / 10 ** d).toFixed(d)
}
