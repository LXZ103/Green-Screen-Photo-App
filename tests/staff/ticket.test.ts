// imagination station in the staff console: the ticket key, and when a prepaid package may be used for a photo.
import { describe, expect, it } from 'vitest'
import { actionForKey, PREPAID_BLOCK, prepaidBlock, prepaidLink, withPackage } from '../../src/renderer/staff/staffLogic'
import type { TicketLookup, TicketPackage } from '../../src/shared/tickets'

const pack = (o: Partial<TicketPackage> = {}): TicketPackage => ({ id: 'ent_1', label: 'family photo pack', prints: 2, digital: true, qty: 3, used: 1, remaining: 2, ...o })
const paid = { status: 'paid' as const }

describe('the ticket key', () => {
  it('k opens the ticket panel, in either case', () => {
    expect(actionForKey('k', ' ', false)).toEqual({ type: 'ticket' })
    expect(actionForKey('K', ' ', false)).toEqual({ type: 'ticket' })
  })
  it('not while typing, so a code with a k in it can be typed', () => {
    expect(actionForKey('k', ' ', true)).toBeNull(); expect(actionForKey('K', ' ', true)).toBeNull()
  })
  it('a booth that already takes photos with k keeps doing that', () => {
    expect(actionForKey('k', 'k', false)).toEqual({ type: 'capture' })
  })
  it('the keys the console had before still do what they did', () => {
    expect(actionForKey('p', ' ', false)).toEqual({ type: 'print' }); expect(actionForKey('t', ' ', false)).toEqual({ type: 'today' })
    expect(actionForKey('b', ' ', false)).toEqual({ type: 'check' }); expect(actionForKey('f', ' ', false)).toEqual({ type: 'focusSearch' })
    expect(actionForKey('j', ' ', false)).toBeNull(); expect(actionForKey('l', ' ', false)).toBeNull()
  })
})

describe('using a prepaid package for a photo', () => {
  it('is possible for a selected, real photo that has none yet, while the package has some left', () => {
    expect(prepaidBlock({}, paid, pack())).toBeNull()
    expect(prepaidBlock({ practice: false, prepaid: undefined }, paid, pack({ remaining: 1 }))).toBeNull()
  })
  it('the order comes first: refunded, cancelled or used up means no, whatever is selected', () => {
    for (const photo of [undefined, {}, { practice: true }, { prepaid: {} }]) {
      expect(prepaidBlock(photo, { status: 'refunded' }, pack())).toBe('refunded')
      expect(prepaidBlock(photo, { status: 'cancelled' }, pack())).toBe('cancelled')
      expect(prepaidBlock(photo, paid, pack({ remaining: 0 }))).toBe('none-left')
    }
    expect(prepaidBlock({}, paid, pack({ remaining: -1 }))).toBe('none-left')
    expect(prepaidBlock({}, paid, pack({ remaining: NaN }))).toBe('none-left')
  })
  it('then the photo: one has to be selected, it cannot be a practice photo, and it can only have one', () => {
    expect(prepaidBlock(undefined, paid, pack())).toBe('no-photo'); expect(prepaidBlock(null, paid, pack())).toBe('no-photo')
    expect(prepaidBlock({ practice: true }, paid, pack())).toBe('practice')
    expect(prepaidBlock({ prepaid: { redemptionId: 'red_0' } }, paid, pack())).toBe('has-one')
  })
  it('every reason has a few plain words', () => {
    for (const [k, words] of Object.entries(PREPAID_BLOCK)) { expect(words.length, k).toBeGreaterThan(5); expect(words).toBe(words.toLowerCase()); expect(words).not.toMatch(/error|null|undefined/) }
    expect(Object.keys(PREPAID_BLOCK).sort()).toEqual(['cancelled', 'has-one', 'no-photo', 'none-left', 'practice', 'refunded'])
  })
  it('what goes on the photo’s record: the order’s number and the ids, nothing about the buyer', () => {
    const after = pack({ used: 2, remaining: 1 })
    const link = prepaidLink({ number: '7K4Q-9XWD' }, pack(), { redemptionId: 'red_1', package: after }, 1234)
    expect(link).toEqual({ order: '7K4Q-9XWD', entitlementId: 'ent_1', redemptionId: 'red_1', label: 'family photo pack', prints: 2, digital: true, at: 1234 })
    // the id is the one that was asked for, and the label falls back to what was on screen
    expect(prepaidLink({ number: 'N' }, pack({ id: 'asked', label: 'shown' }), { redemptionId: 'r', package: pack({ id: 'other', label: '' }) })).toMatchObject({ entitlementId: 'asked', label: 'shown' })
    expect(prepaidLink({ number: 'N' }, pack(), { redemptionId: 'r', package: after }).at).toBeGreaterThan(1_700_000_000_000)
    const whole = { number: 'N', buyerName: 'Sam Example', buyerEmail: 'sam@example.com' }
    expect(JSON.stringify(prepaidLink(whole, pack(), { redemptionId: 'r', package: after }))).not.toMatch(/sam/i)
  })
  it('after a use or a take-back the order shows the package as tickets now has it', () => {
    const l: TicketLookup = {
      order: { number: 'N', buyerName: null, buyerEmail: null, locale: 'en', exhibition: '', venue: '', visit: { date: null, time: null }, tickets: { total: 1, used: 0 }, status: 'paid' },
      packages: [pack(), pack({ id: 'ent_2', label: 'single print', remaining: 1 })]
    }
    const next = withPackage(l, pack({ used: 2, remaining: 1 }))
    expect(next.packages.map(p => [p.id, p.remaining])).toEqual([['ent_1', 1], ['ent_2', 1]])
    expect(l.packages[0].remaining).toBe(2)             // the old one is not changed in place
    expect(next.order).toBe(l.order)
    expect(withPackage(l, pack({ id: 'elsewhere' })).packages).toEqual(l.packages)   // a package of another order changes nothing here
  })
})
