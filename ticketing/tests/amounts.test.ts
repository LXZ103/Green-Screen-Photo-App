// Amounts as people type them at the box office, and as the store writes them.
import { describe, expect, it } from 'vitest'
import { formatMoney, parseMoney } from '../shared/money'

const read = (currency: string, ...typed: string[]) => typed.map(t => parseMoney(t, currency))

// The screens write "¥2,800" and "COP 42,000", so that is what gets typed back: it must never be read as three yen,
// and an amount that can mean two things is asked for again.
describe('typed amounts', () => {
  it('may have their thousands marked, as the screens write them', () => {
    expect(read('JPY', '2,800', '2.800', '12,000', '1,250,000')).toEqual([2800, 2800, 12000, 1250000])
    expect(read('USD', '1,250', '1,250.00', '12,345.5', '1,250,000')).toEqual([125000, 125000, 1234550, 125000000])
    expect(read('EUR', '1,250', '1.250,50', '1.250.000', '1 250,50')).toEqual([125000, 125050, 125000000, 125050])
    // peso cents are not in use, so a point before three digits marks thousands, as it does in Colombia
    expect(read('COP', '42.000', '42,000', '42000', '1.260.000', '42.000,50')).toEqual([4200000, 4200000, 4200000, 126000000, 4200050])
    expect(read('KWD', '1,250.500', '1.250.000')).toEqual([1250500, 1250000000])
  })
  it('are asked for again when they have more decimals than the currency, instead of being rounded', () => {
    expect(read('USD', '12.345', '1.250', '0,125', '1250.000')).toEqual([null, null, null, null])
    expect(read('EUR', '1.250')).toEqual([null])            // a thousand in Madrid, a slip in Dublin
    expect(read('JPY', '3.5', '2800.00')).toEqual([null, null])
    expect(read('KWD', '1,250')).toEqual([null])            // twelve hundred and fifty, or one and a quarter
  })
  it('are asked for again when the marks make no sense', () => {
    expect(read('USD', '1,25,000', '1.250.00', '1,250,00', '1,250,5', '1,,250', '0,000', ',5', '5.', '1.2.3')).toEqual(Array(9).fill(null))
  })
  it('are read as before when nothing is unusual', () => {
    expect(read('USD', '32.90', '32,9', '15', ' 7.5 ', '0.05', '12345.67')).toEqual([3290, 3290, 1500, 750, 5, 1234567])
    expect(read('KWD', '1.250', '0,125', '12.5')).toEqual([1250, 125, 12500])
    expect(read('USD', '', '-5', 'abc', '1e5', '99999999999999999')).toEqual([null, null, null, null, null])
  })
})

describe('prices for a screen that shows the currency beside them', () => {
  const both = (amount: number, currency: string, lang: string, country: string) => [formatMoney(amount, currency, lang, country), formatMoney(amount, currency, lang, country, true)].map(t => t.replace(/\s/g, ' '))
  it('have the currency\'s sign instead of its letters, where there is one', () => {
    expect(both(2900000, 'COP', 'en', 'CO')).toEqual(['COP 29,000', '$29,000'])
    expect(both(6900, 'CLP', 'en', 'CL')).toEqual(['CLP 6,900', '$6,900'])
    expect(both(26000, 'MXN', 'en', 'MX')).toEqual(['MX$260', '$260'])
    expect(both(1250, 'GBP', 'es', 'GB')).toEqual(['12,50 GBP', '12,50 £'])
    expect(both(1900, 'JPY', 'es', 'JP')).toEqual(['1900 JPY', '1900 ¥'])
  })
  it('stay as they are where the sign was there already, or does not exist', () => {
    expect(both(3290, 'USD', 'en', 'US')).toEqual(['$32.90', '$32.90'])
    expect(both(1890, 'EUR', 'es', 'ES')).toEqual(['18,90 €', '18,90 €'])
    expect(both(6500, 'AED', 'en', 'AE')).toEqual(['AED 65', 'AED 65'])
  })
})
