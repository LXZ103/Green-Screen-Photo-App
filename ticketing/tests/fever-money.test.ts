// What a booking at fever brought in. Fever makes a new order when a guest changes the day, and nobody has seen yet which of the two then carries the money.
// So every way it could be written down has to come out the same.
import { describe, expect, it } from 'vitest'
import { bookingMoney, moneyOrder, saysNoAmount, saysNoFee, type KeptTicket, type MoneyOrder, type MoneyTicket } from '../server/domain/fever-money'

const ticket = (price: number, fee = 0, over: Partial<MoneyTicket> = {}): MoneyTicket => ({ price, discount: 0, fee, qty: 1, state: 'valid', ...over })
const ADULT = ticket(3200, 491), CHILD = ticket(2200, 350)
const order = (over: Partial<MoneyOrder> = {}): MoneyOrder => ({ id: 'a', ref: '1', parent_ref: null, day: 100, paid: null, back: [], tickets: [], ...over })
/** the order that took the place of the first one */
const later = (over: Partial<MoneyOrder> = {}): MoneyOrder => order({ id: 'b', ref: '2', parent_ref: '1', day: 110, ...over })
const moved = (l: MoneyTicket[]): MoneyTicket[] => l.map(t => ({ ...t, state: 'moved' })), ended = (l: MoneyTicket[]): MoneyTicket[] => l.map(t => ({ ...t, state: 'cancelled' }))

describe('one order', () => {
  it('brings the price less the discount, and fever\'s fee stands apart', () => {
    const right = { taken: 8940, fee: 1332, back: [], differs: false }
    expect(bookingMoney([order({ paid: 10272, tickets: [ticket(3200, 491, { discount: 320 }), ticket(3200, 491, { discount: 320 }), ticket(2200, 350, { discount: 220 }), ticket(1200)] })])).toEqual(right)
    expect(bookingMoney([order({ paid: 10272, tickets: [ticket(3200, 491, { discount: 320, qty: 2 }), ticket(2200, 350, { discount: 220 }), ticket(1200)] })])).toEqual(right)
  })

  it('is right about one cent of rounding, and says when more is missing', () => {
    expect([3690, 3692, 3689, 3691 + 5000].map(paid => bookingMoney([order({ paid, tickets: [ADULT] })]).differs)).toEqual([false, false, true, true])
    expect(bookingMoney([order({ paid: null, tickets: [ADULT] })])).toEqual({ taken: 3200, fee: 491, back: [], differs: false })   // not told is not wrong
  })

  it('keeps the money of a cancelled ticket that nobody paid back', () => {
    expect(bookingMoney([order({ paid: 7382, tickets: [ADULT, ...ended([ADULT])] })])).toEqual({ taken: 6400, fee: 982, back: [], differs: false })
  })

  it('counts a refund on its own day, and never fever\'s fee in it', () => {
    const half = order({ paid: 7382, tickets: [ADULT, ...ended([ADULT])] })
    expect(bookingMoney([{ ...half, back: [{ day: 103, amount: 3200 }] }]).back).toEqual([{ day: 103, amount: 3200 }])
    expect(bookingMoney([{ ...half, back: [{ day: 103, amount: 3691 }] }]).back).toEqual([{ day: 103, amount: 3200 }])
    expect(bookingMoney([{ ...half, back: [{ day: 103, amount: 3200 }, { day: 105, amount: 491 }] }]).back).toEqual([{ day: 103, amount: 3200 }])
    expect(bookingMoney([{ ...half, back: [{ day: 105, amount: 1200 }, { day: 103, amount: 2000 }] }]).back).toEqual([{ day: 103, amount: 2000 }, { day: 105, amount: 1200 }])
  })

  it('counts a favour as well, but never more than was taken', () => {
    const whole = order({ paid: 7382, tickets: [ADULT, ADULT] })
    expect(bookingMoney([{ ...whole, back: [{ day: 104, amount: 1000 }] }]).back).toEqual([{ day: 104, amount: 1000 }])
    expect(bookingMoney([{ ...whole, back: [{ day: 104, amount: 9900 }] }]).back).toEqual([{ day: 104, amount: 6400 }])
  })

  it('takes a price that a coupon paid in full as nothing, never as less', () => {
    // fever's fee is off as well when the coupon is worth more than the ticket
    expect(bookingMoney([order({ paid: 0, tickets: [ticket(3200, 491, { discount: 3691 })] })])).toEqual({ taken: 0, fee: 0, back: [], differs: false })
    expect(bookingMoney([order({ paid: 191, tickets: [ticket(3200, 491, { discount: 3500 })] })])).toEqual({ taken: 0, fee: 191, back: [], differs: false })
    expect(bookingMoney([order({ paid: 0, tickets: [ticket(3200, 491, { discount: 9999 })] })])).toEqual({ taken: 0, fee: 0, back: [], differs: false })
  })
})

describe('a booking that was changed', () => {
  // first two tickets for 54.00 and 8.41 of fee, 62.41 in all
  const first = order({ paid: 6241, tickets: moved([ADULT, CHILD]) })

  it('counts the new tickets, whoever carries the money', () => {
    const same = { taken: 5400, fee: 841, back: [], differs: false }
    expect(bookingMoney([first, later({ paid: 0, tickets: [ADULT, CHILD] })]), 'the old order keeps the payment').toEqual(same)
    expect(bookingMoney([{ ...first, back: [{ day: 110, amount: 6241 }] }, later({ paid: 6241, tickets: [ADULT, CHILD] })]), 'paid back and paid again').toEqual(same)
    expect(bookingMoney([{ ...first, back: [{ day: 111, amount: 5400 }] }, later({ paid: 5400, tickets: [ADULT, CHILD] })]), 'only the price went back and came again').toEqual(same)
    expect(bookingMoney([first, later({ paid: 0, tickets: [ticket(3200, 491, { discount: 3691 }), ticket(2200, 350, { discount: 2550 })] })]), 'the old money is a coupon').toEqual(same)
  })

  it('that became dearer', () => {
    // three tickets for 76.00 and 11.91 of fee: 25.50 more
    const same = { taken: 7600, fee: 1191, back: [], differs: false }
    expect(bookingMoney([first, later({ paid: 2550, tickets: [ADULT, CHILD, CHILD] })])).toEqual(same)
    expect(bookingMoney([{ ...first, back: [{ day: 110, amount: 6241 }] }, later({ paid: 8791, tickets: [ADULT, CHILD, CHILD] })])).toEqual(same)
    expect(bookingMoney([first, later({ paid: 2550, tickets: [ticket(3200, 491, { discount: 2628 }), ticket(2200, 350, { discount: 1807 }), ticket(2200, 350, { discount: 1806 })] })])).toEqual(same)
  })

  it('that became cheaper', () => {
    // one adult less: 32.00 and 4.91 go back
    const same = { taken: 2200, fee: 350, back: [], differs: false }
    expect(bookingMoney([{ ...first, back: [{ day: 110, amount: 3691 }] }, later({ paid: 0, tickets: [CHILD] })]), 'the rest goes back').toEqual(same)
    expect(bookingMoney([{ ...first, back: [{ day: 110, amount: 6241 }] }, later({ paid: 2550, tickets: [CHILD] })]), 'all goes back, and is paid again').toEqual(same)
    expect(bookingMoney([{ ...first, back: [{ day: 109, amount: 3691 }] }, later({ paid: 0, tickets: [ticket(2200, 350, { discount: 2550 })] })]), 'a coupon').toEqual(same)
  })

  it('knows a real discount on the new order from the old money', () => {
    // 10 percent off, paid again in full: 48.60 and 8.41
    expect(bookingMoney([{ ...first, back: [{ day: 110, amount: 6241 }] }, later({ paid: 5701, tickets: [ticket(3200, 491, { discount: 320 }), ticket(2200, 350, { discount: 220 })] })])).toEqual({ taken: 4860, fee: 841, back: [], differs: false })
  })

  it('counts a refund after the change, on the old and on the new order', () => {
    const half = later({ paid: 0, tickets: [ADULT, ...ended([CHILD])] })
    expect(bookingMoney([first, { ...half, back: [{ day: 120, amount: 2200 }] }])).toEqual({ taken: 5400, fee: 841, back: [{ day: 120, amount: 2200 }], differs: false })
    expect(bookingMoney([{ ...first, back: [{ day: 120, amount: 2550 }] }, half]).back).toEqual([{ day: 120, amount: 2200 }])
    // the old money is a coupon, and the ticket it paid for goes back: that is money like any other
    expect(bookingMoney([first, later({ paid: 0, back: [{ day: 120, amount: 2200 }], tickets: [ticket(3200, 491, { discount: 3691 }), ticket(2200, 350, { discount: 2550, state: 'cancelled' })] })]).back).toEqual([{ day: 120, amount: 2200 }])
  })

  it('takes no refund for a change when it came days later', () => {
    expect(bookingMoney([{ ...first, back: [{ day: 112, amount: 3200 }] }, later({ paid: 0, tickets: [ADULT, CHILD] })]).back).toEqual([{ day: 112, amount: 3200 }])
    expect(bookingMoney([{ ...first, back: [{ day: 111, amount: 3200 }] }, later({ paid: 3200, tickets: [ADULT, CHILD] })]).back).toEqual([])
  })

  it('goes on through a second change', () => {
    const second = later({ paid: 0, tickets: moved([ADULT, CHILD]) }), third = order({ id: 'c', ref: '3', parent_ref: '2', day: 130, paid: 2550, tickets: [ADULT, CHILD, CHILD] })
    expect(bookingMoney([first, second, third])).toEqual({ taken: 7600, fee: 1191, back: [], differs: false })
    // the first order of the three has not come in: its money is not told by the others, so the prices stand
    expect(bookingMoney([second, third])).toEqual({ taken: 7600, fee: 1191, back: [], differs: true })
  })
})

describe('an order as it is kept', () => {
  const kept = (over: Partial<KeptTicket> = {}): KeptTicket => ({ price: 3200, discount: 0, fee: 491, qty: 1, state: 'valid', kind: 'ticket', free: false, ...over })
  const money = (paid: number | null, tickets: KeptTicket[]) => { const { tickets: _, ...o } = order({ paid }); return bookingMoney([moneyOrder(o, tickets)]) }

  it('has free tickets that bring nothing, and charges of fever\'s own that are only fee', () => {
    expect(money(3691, [kept(), kept({ free: true, price: 3200 }), kept({ free: true, price: null, fee: null })])).toEqual({ taken: 3200, fee: 491, back: [], differs: false })
    expect(money(4691, [kept(), kept({ kind: 'extra', price: 1000, fee: null })])).toEqual({ taken: 4200, fee: 491, back: [], differs: false })
    expect(money(4091, [kept(), kept({ kind: 'fee', price: 0, fee: 400 })])).toEqual({ taken: 3200, fee: 891, back: [], differs: false })
  })

  it('works with prices only, with payments only, and with nothing', () => {
    expect(money(null, [kept({ fee: null, qty: 2 })])).toEqual({ taken: 6400, fee: 0, back: [], differs: false })
    expect(money(10000, [kept({ price: null, fee: null, qty: 3 })])).toEqual({ taken: 10000, fee: 0, back: [], differs: false })   // no cent gets lost
    expect(money(10000, [kept({ price: null, fee: 100 }), kept({ price: null, fee: 100 }), kept({ price: null, fee: null })])).toEqual({ taken: 9800, fee: 200, back: [], differs: false })
    expect(money(null, [kept({ price: null, fee: null })])).toEqual({ taken: 0, fee: 0, back: [], differs: false })
    expect(money(50, [kept({ price: null, fee: 491 })])).toEqual({ taken: 0, fee: 491, back: [], differs: true })
    // one line has a price: then the prices count, and the payments show that something is missing
    expect(money(9000, [kept(), kept({ price: null })])).toEqual({ taken: 3200, fee: 982, back: [], differs: true })
  })

  it('gives each piece its share when only a total is known, so that a refund of one is right', () => {
    const { tickets: _, ...o } = order({ paid: 10000, back: [{ day: 105, amount: 3333 }] })
    expect(bookingMoney([moneyOrder(o, [kept({ price: null, fee: null, qty: 2 }), kept({ price: null, fee: null, state: 'cancelled' })])])).toEqual({ taken: 10000, fee: 0, back: [{ day: 105, amount: 3333 }], differs: false })
    expect(moneyOrder(o, [kept({ price: null, fee: null, qty: 3 })]).tickets.map(t => t.price)).toEqual([3333, 3334, 3333])
  })

  it('knows when nobody said an amount, or a fee', () => {
    expect([saysNoAmount(null, [kept({ price: null })]), saysNoAmount(null, [kept({ price: null }), kept()]), saysNoAmount(0, [kept({ price: null })]), saysNoAmount(null, [kept({ price: null }), kept({ free: true }), kept({ kind: 'fee', price: 0 })])]).toEqual([true, false, false, true])
    expect([saysNoFee([kept({ fee: null })]), saysNoFee([kept({ fee: null }), kept({ fee: 0 })])]).toEqual([true, false])
  })
})

/** the same numbers each time */
function dice(seed: number): (upTo: number) => number {
  let a = seed
  return upTo => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % upTo }
}
const add = (l: MoneyTicket[], of: (t: MoneyTicket) => number): number => l.reduce((n, t) => n + of(t), 0)

describe('five thousand invented bookings', () => {
  // Nothing tells a real discount from old money when both stand in one number. What was taken is right even then, because the payments say it;
  // what went back for one of the tickets can be off by a part of fever's fee on it
  it('come out right, however fever writes a change down', () => {
    const roll = dice(20270301), wrong: string[] = []
    let changed = 0, refunded = 0, off = 0
    for (let n = 0; n < 5000; n++) {
      const some = (): MoneyTicket[] => Array.from({ length: 1 + roll(4) }, () => { const price = 500 + 50 * roll(90); return ticket(price, roll(3) ? Math.round(price * 0.12) : 0, { discount: roll(4) ? 0 : Math.round(price / 10) }) })
      const total = (l: MoneyTicket[]): number => add(l, t => t.price - t.discount + t.fee)
      let day = 100, now = some(), mixed = false
      const orders = [order({ id: '0', ref: '0', day, paid: total(now), tickets: now })]
      for (let c = 1; c <= roll(4); c++) {
        const old = orders[orders.length - 1], had = total(now), next = some(), costs = total(next), way = roll(3)
        day += 3 + roll(20); changed++
        old.tickets = moved(old.tickets)
        mixed = way === 1 && next.some(t => t.discount)
        const o = order({ id: String(c), ref: String(c), parent_ref: old.ref, day, tickets: next })
        const back = (amount: number): void => { if (amount > 0) old.back.push({ day: day + roll(2), amount }) }
        if (way === 0) { back(had); o.paid = costs }   // all paid back, all paid again
        else {
          back(had - costs); o.paid = Math.max(0, costs - had)
          // the old money stands on the new tickets as a discount, spread by what each of them costs
          if (way === 1) {
            let left = Math.min(had, costs)
            o.tickets = next.map((t, i) => { const each = t.price - t.discount + t.fee, n = i === next.length - 1 ? left : Math.min(left, Math.round(Math.min(had, costs) * each / costs)); left -= n; return { ...t, discount: t.discount + n } })
          }
        }
        now = next
        orders.push(o)
      }
      // some tickets of what is left are cancelled, days later. The refund stands on any order of the booking, with fever's fee in it or without
      const last = orders[orders.length - 1], fee = roll(2), out = now.map(() => !roll(4)), gone = now.filter((_, i) => out[i])
      last.tickets = last.tickets.map((t, i) => (out[i] ? { ...t, state: 'cancelled' } : t))
      const price = add(gone, t => t.price - t.discount), amount = price + (fee ? add(gone, t => t.fee) : 0), when = day + 5 + roll(10)
      if (amount) { refunded++; orders[roll(orders.length)].back.push({ day: when, amount }) }
      const got = bookingMoney(orders), want = { taken: add(now, t => t.price - t.discount), fee: add(now, t => t.fee), back: price ? [{ day: when, amount: price }] : [], differs: false }
      if (JSON.stringify(got) === JSON.stringify(want)) continue
      const near = mixed && got.back.length === 1 && got.back[0].day === when && Math.abs(got.back[0].amount - price) <= add(gone, t => t.fee)
      if (near && JSON.stringify({ ...got, back: want.back }) === JSON.stringify(want)) off++
      else wrong.push(`${n}: ${JSON.stringify({ got, want, orders })}`)
    }
    expect([changed > 5000, refunded > 1500, off < 5000 * 0.04], `${changed} ${refunded} ${off}`).toEqual([true, true, true])
    expect(wrong.length, wrong.slice(0, 3).join('\n')).toBe(0)
  })
})
