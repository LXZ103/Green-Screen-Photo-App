import { describe, expect, it } from 'vitest'
import { homeKey, homeTiles, startsOnHome, SUITE_AT } from '../../src/renderer/home/homeLogic'

describe('where the app starts', () => {
  const desktop = { demo: false, forced: false, display: false }
  it('on the home screen, unless the booth is set to start on the photo booth', () => {
    expect(startsOnHome({ ...desktop, startOn: 'home' })).toBe(true)
    expect(startsOnHome({ ...desktop, startOn: 'booth' })).toBe(false)
    // a settings file from before this existed, or one edited into something else, counts as the default
    for (const startOn of [undefined, null, '', 'HOME', 'tickets']) expect(startsOnHome({ ...desktop, startOn }), String(startOn)).toBe(true)
  })
  it('never in the web demo, never when the address forces a mode, never on the guest screen', () => {
    for (const startOn of ['home', 'booth', undefined]) {
      expect(startsOnHome({ ...desktop, demo: true, startOn })).toBe(false)
      expect(startsOnHome({ ...desktop, forced: true, startOn })).toBe(false)
      expect(startsOnHome({ ...desktop, display: true, startOn })).toBe(false)
    }
  })
  it('a self-serve booth always opens on the booth, so a restart never shows guests the home screen', () => {
    for (const startOn of ['home', 'booth', undefined, null]) expect(startsOnHome({ ...desktop, selfServe: true, startOn }), String(startOn)).toBe(false)
    expect(startsOnHome({ ...desktop, selfServe: false, startOn: 'home' })).toBe(true)
  })
  it('a reload after the booth was chosen comes back to the booth', () => {
    expect(startsOnHome({ ...desktop, startOn: 'home', resumed: true })).toBe(false)
    expect(startsOnHome({ ...desktop, startOn: 'home', resumed: false })).toBe(true)
    expect(SUITE_AT).toBe('imagine.suite.at')
  })
})

describe('the two tiles', () => {
  it('photo booth says which way it runs today', () => {
    expect(homeTiles({ mode: 'staff' })[0]).toEqual({ id: 'booth', key: '1', title: 'photo booth', line: 'staff console', ready: true })
    expect(homeTiles({ mode: 'kiosk' })[0]).toMatchObject({ title: 'photo booth', line: 'self-serve booth', ready: true })
    // nothing chosen yet (an old settings file), or no settings at all: the booth runs with staff
    expect(homeTiles({})[0].line).toBe('staff console'); expect(homeTiles(null)[0].line).toBe('staff console'); expect(homeTiles()[0].line).toBe('staff console')
  })
  it('tickets opens once there is an address; a key is not needed for that', () => {
    expect(homeTiles({ tickets: { url: 'https://tickets.example.com', deviceToken: '' } })[1]).toEqual({ id: 'tickets', key: '2', title: 'tickets', line: 'sell, scan and look up tickets', ready: true })
    expect(homeTiles({ tickets: { url: 'localhost:3000', deviceToken: 'k' } })[1].ready).toBe(true)
  })
  it('without an address the tile says so and points to admin, settings', () => {
    for (const s of [undefined, null, {}, { tickets: undefined }, { tickets: { url: '', deviceToken: 'bk_test_0123456789' } }, { tickets: { url: '   ', deviceToken: '' } }]) {
      const t = homeTiles(s as never)[1]
      expect(t).toEqual({ id: 'tickets', key: '2', title: 'tickets', line: 'not set up yet', more: 'add the tickets address in admin, settings.', ready: false })
    }
    const bad = homeTiles({ tickets: { url: 'http://tickets.example.com', deviceToken: '' } })[1]
    expect(bad.ready).toBe(false); expect(bad.line).toBe('the tickets address can’t be used'); expect(bad.more).toMatch(/admin, settings/)
  })
  it('there are always two, in the order of their keys, in lowercase', () => {
    for (const s of [undefined, { mode: 'kiosk' as const, tickets: { url: 'https://x.example.com', deviceToken: '' } }]) {
      const tiles = homeTiles(s)
      expect(tiles.map(t => [t.id, t.key])).toEqual([['booth', '1'], ['tickets', '2']])
      for (const t of tiles) for (const text of [t.title, t.line, t.more ?? '']) expect(text).toBe(text.toLowerCase())
    }
  })
})

describe('keys on the home screen', () => {
  it('1 and 2 open the tiles, whatever has the focus', () => {
    for (const focus of [-1, 0, 1]) {
      expect(homeKey('1', focus)).toEqual({ type: 'open', index: 0 })
      expect(homeKey('2', focus)).toEqual({ type: 'open', index: 1 })
      expect(homeKey('3', focus)).toBeNull(); expect(homeKey('0', focus)).toBeNull(); expect(homeKey('9', focus)).toBeNull()
    }
  })
  it('the arrow keys move the focus and stop at either end', () => {
    expect(homeKey('ArrowRight', 0)).toEqual({ type: 'focus', index: 1 })
    expect(homeKey('ArrowDown', 0)).toEqual({ type: 'focus', index: 1 })
    expect(homeKey('ArrowRight', 1)).toEqual({ type: 'focus', index: 1 })
    expect(homeKey('ArrowLeft', 1)).toEqual({ type: 'focus', index: 0 })
    expect(homeKey('ArrowUp', 1)).toEqual({ type: 'focus', index: 0 })
    expect(homeKey('ArrowLeft', 0)).toEqual({ type: 'focus', index: 0 })
  })
  it('the first arrow press lands on the first tile', () => {
    for (const k of ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown']) for (const focus of [-1, 7, NaN]) expect(homeKey(k, focus), k).toEqual({ type: 'focus', index: 0 })
  })
  it('enter opens the tile in focus, and does nothing when no tile has it', () => {
    expect(homeKey('Enter', 0)).toEqual({ type: 'open', index: 0 })
    expect(homeKey('Enter', 1)).toEqual({ type: 'open', index: 1 })
    expect(homeKey('Enter', -1)).toBeNull()   // e.g. the focus is on the admin button: enter presses that, as on any page
    expect(homeKey('Enter', 2)).toBeNull()
  })
  it('every other key is left alone', () => {
    for (const k of [' ', 'Tab', 'Escape', 'a', 'k', 'F5', 'Home', 'End', 'Backspace', '']) for (const focus of [-1, 0, 1]) expect(homeKey(k, focus), k).toBeNull()
  })
  it('works for another number of tiles, and for none', () => {
    expect(homeKey('3', 0, 3)).toEqual({ type: 'open', index: 2 })
    expect(homeKey('ArrowRight', 1, 3)).toEqual({ type: 'focus', index: 2 })
    expect(homeKey('2', -1, 1)).toBeNull()
    for (const k of ['1', 'ArrowRight', 'Enter']) expect(homeKey(k, 0, 0)).toBeNull()
  })
})
