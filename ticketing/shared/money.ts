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
/**
 * "$32.90", "£20", "18,90 €", "¥2,800": written the way people in that country expect, without empty decimals.
 * short: with the bare sign where the usual way is letters ("COP 29,000" becomes "$29,000"). Only for a screen that shows the currency's code beside the price,
 * or that knows just one currency.
 */
export function formatMoney(amount: number, currency: string, lang: string, country?: string, short = false): string {
  const tag = country ? `${lang}-${country}` : lang
  const key = `${tag}|${currency}|${short}`
  const digits = currencyDigits(currency)
  let f = formatters.get(key)
  if (!f) {
    // the decimals are said out loud so the device's own idea of the currency never comes into it
    const base = { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits } as const
    try { f = new Intl.NumberFormat(tag, { ...base, ...(short ? { currencyDisplay: 'narrowSymbol' } : {}), trailingZeroDisplay: 'stripIfInteger' } as Intl.NumberFormatOptions) }
    catch { f = new Intl.NumberFormat(lang, base) }
    formatters.set(key, f)
  }
  return f.format(amount / 10 ** digits)
}

/**
 * "32.90" → 3290 for a form field; null when it is not a sensible amount, so that the field asks again.
 * Thousands may be marked, as the screens mark them: "¥2,800", "1,250.50". More decimals than the currency has are never rounded away:
 * "1.250" dollars can be a slip or a thousand, and a guess would be wrong by a factor of a thousand.
 */
export function parseMoney(input: string, currency: string): number | null {
  const digits = currencyDigits(currency)
  let s = input.replace(/\s/g, '')
  // one mark before every three digits, and only the other mark for decimals
  const mark = /^[1-9]\d{0,2}([.,])\d{3}(?:\1\d{3})*(?:(?!\1)[.,]\d+)?$/.exec(s)?.[1]
  if (mark) {
    // with nothing else in it, "1,250" has a comma as the screens do; a point marks thousands only where there are no decimals in use (nobody counts peso cents)
    const alone = /^\d+[.,]\d{3}$/.test(s)
    if (!alone || digits === 0 || (digits === 2 && (mark === ',' || currency.toUpperCase() === 'COP'))) s = s.replaceAll(mark, '')
    else if (mark === ',') return null   // three decimals, as in Kuwait: it can be either
  }
  const decimals = /^\d+(?:[.,](\d+))?$/.exec(s)
  if (!decimals || (decimals[1]?.length ?? 0) > digits) return null
  const n = Math.round(Number(s.replace(',', '.')) * 10 ** digits)
  return Number.isSafeInteger(n) ? n : null
}

/** 3290 → "32.90" for a form field or a CSV */
export function plainMoney(amount: number, currency: string): string {
  const d = currencyDigits(currency)
  return (amount / 10 ** d).toFixed(d)
}
