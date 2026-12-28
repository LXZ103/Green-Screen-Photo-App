// Money reads the same on every device: the number of decimals comes from our own list, never from the browser.
import { describe, expect, it } from 'vitest'
import { currencyDigits, formatMoney, parseMoney, plainMoney } from '../shared/money'
import { EXHIBITIONS } from '../server/db/seed/content/index'

/** the digits of a formatted price, whatever spaces and separators the country uses */
const digitsOf = (s: string) => s.replace(/[^\d]/g, '')

describe('how many decimals a currency has', () => {
  it('is our own fixed list, the same everywhere', () => {
    expect(['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'MXN', 'COP', 'SGD', 'AED', 'HUF', 'IDR', 'TWD'].map(currencyDigits)).toEqual(new Array(12).fill(2))
    expect(['JPY', 'CLP', 'KRW', 'VND', 'ISK'].map(currencyDigits)).toEqual([0, 0, 0, 0, 0])
    expect(['KWD', 'BHD', 'OMR'].map(currencyDigits)).toEqual([3, 3, 3])
    expect(currencyDigits('cop')).toBe(2)
  })

  it('keeps the Colombian peso right whatever the device thinks of it', () => {
    // 4200000 is forty-two thousand pesos. A device whose own tables give the peso no decimals would otherwise show 4,200,000.
    expect(formatMoney(4200000, 'COP', 'en', 'CO')).toMatch(/42,000$/)
    expect(digitsOf(formatMoney(4200000, 'COP', 'es', 'CO'))).toBe('42000')
    expect(digitsOf(formatMoney(4250050, 'COP', 'es', 'CO'))).toBe('4250050')
  })
})

describe('writing money', () => {
  it('leaves out empty decimals and keeps real ones', () => {
    expect(formatMoney(2500, 'USD', 'en', 'US')).toBe('$25')
    expect(formatMoney(3290, 'USD', 'en', 'US')).toBe('$32.90')
    expect(formatMoney(2800, 'JPY', 'en', 'JP')).toBe('¥2,800')
    expect(formatMoney(9900, 'CLP', 'es', 'CL')).toMatch(/9\.900/)
    expect(digitsOf(formatMoney(1890, 'EUR', 'es', 'ES'))).toBe('1890')
    expect(formatMoney(1890, 'EUR', 'es', 'ES')).toMatch(/18,90/)
    expect(formatMoney(12345, 'KWD', 'en', 'KW')).toMatch(/12\.345/)
    expect(formatMoney(-500, 'GBP', 'en', 'GB')).toBe('-£5')
    expect(formatMoney(0, 'AUD', 'en', 'AU')).toBe('$0')
  })

  it('reads an amount back from a form field', () => {
    expect(parseMoney('32.90', 'USD')).toBe(3290)
    expect(parseMoney('32,9', 'EUR')).toBe(3290)
    expect(parseMoney('42000', 'COP')).toBe(4200000)
    expect(parseMoney('2800', 'JPY')).toBe(2800)
    expect(parseMoney(' 15 ', 'GBP')).toBe(1500)
    expect(parseMoney('', 'USD')).toBeNull()
    expect(parseMoney('-5', 'USD')).toBeNull()
    expect(parseMoney('abc', 'USD')).toBeNull()
    expect(plainMoney(3290, 'USD')).toBe('32.90')
    expect(plainMoney(2800, 'JPY')).toBe('2800')
    expect(plainMoney(4200000, 'COP')).toBe('42000.00')
  })
})

describe('the example prices', () => {
  it('are sensible amounts in every currency: an adult ticket is not a hundred times too dear or too cheap', () => {
    // roughly what one US dollar buys of each currency, only to catch a price typed with the wrong number of decimals
    const perDollar: Record<string, number> = { USD: 1, CAD: 1.4, AUD: 1.5, SGD: 1.35, GBP: 0.8, EUR: 0.92, MXN: 18, JPY: 150, COP: 4100, CLP: 950, AED: 3.67 }
    for (const ex of EXHIBITIONS) {
      const currency = ex.venue.currency
      expect(perDollar[currency], `${ex.slug}: add ${currency} to this test`).toBeGreaterThan(0)
      const prices = ex.tickets.filter(t => t.price > 0).map(t => t.price / 10 ** currencyDigits(currency) / perDollar[currency])
      expect(prices.length, ex.slug).toBeGreaterThan(0)
      for (const dollars of prices) {
        expect(dollars, `${ex.slug} (${currency})`).toBeGreaterThan(3)
        expect(dollars, `${ex.slug} (${currency})`).toBeLessThan(400)
      }
    }
  })
})
