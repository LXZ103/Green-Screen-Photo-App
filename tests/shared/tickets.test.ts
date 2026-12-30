import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  keyEnding, MAX_TICKET_CODE, noAnswer, normalizeTicketCode, packageContents, packageLeft, parseLookup, parsePackage, parsePing, parseRedemption, parseUnredeemed,
  pingSentence, SCANNER_GAP_MS, scannerKeys, ticketsAddress, ticketsFailureOf, ticketsLine, ticketsMessage, ticketsSetup, visitLabel, visitLine, type TicketsAction, type TicketsFailure
} from '../../src/shared/tickets'

describe('what a scanner or a person types becomes one code', () => {
  it('a bare code and an order number pass as they are, case and dashes included', () => {
    expect(normalizeTicketCode('ABCD1234')).toBe('ABCD1234')
    expect(normalizeTicketCode('7K4Q-9XWD')).toBe('7K4Q-9XWD')
    expect(normalizeTicketCode('7k4q9xwd')).toBe('7k4q9xwd')
  })
  it('spaces, the scanner’s return or tab, and marks nobody can see are dropped', () => {
    expect(normalizeTicketCode('  7K4Q-9XWD \r\n')).toBe('7K4Q-9XWD')
    expect(normalizeTicketCode('7K4Q 9XWD\t')).toBe('7K4Q9XWD')
    expect(normalizeTicketCode('\ufeffAB\u200bCD\u0000')).toBe('ABCD')
  })
  it('a whole link gives its last path part', () => {
    expect(normalizeTicketCode('https://example.com/t/ABCD1234')).toBe('ABCD1234')
    expect(normalizeTicketCode('https://example.com/o/7K4Q-9XWD')).toBe('7K4Q-9XWD')
    expect(normalizeTicketCode('https://tickets.example.com/en/t/ABCD/')).toBe('ABCD')
    expect(normalizeTicketCode('https://example.com/t/ABCD?utm=door#top')).toBe('ABCD')
    expect(normalizeTicketCode('HTTPS://EXAMPLE.COM/t/AbCd')).toBe('AbCd')
    expect(normalizeTicketCode('example.com/t/ABCD')).toBe('ABCD')
    expect(normalizeTicketCode('https://example.com/t/AB%2DCD')).toBe('AB-CD')
    // a link that is not properly encoded is used as it stands, not thrown away
    expect(normalizeTicketCode('https://example.com/t/AB%ZZ')).toBe('AB%ZZ')
  })
  it('nothing usable is refused', () => {
    for (const v of ['', '   ', '\n', 'https://example.com', 'https://example.com/', '///', '#', undefined, null, 42, {}, ['A']]) expect(normalizeTicketCode(v), String(v)).toBeNull()
    expect(normalizeTicketCode('A'.repeat(MAX_TICKET_CODE))).toHaveLength(MAX_TICKET_CODE)
    expect(normalizeTicketCode('A'.repeat(MAX_TICKET_CODE + 1))).toBeNull()
  })
  it('a leading # from a printed order number is dropped', () => {
    expect(normalizeTicketCode('#7K4Q-9XWD')).toBe('7K4Q-9XWD')
  })
})

describe('a scanner on a screen where single letters are shortcuts', () => {
  let heard: string[] = [], at = 0
  const keys = scannerKeys({ person: k => heard.push(`key ${k}`), scan: t => heard.push(`scan ${t}`) })
  /** press these keys `gap` ms apart. says which of them the screen is told to leave alone */
  const press = (what: string[], gap: number) => what.map(k => { vi.advanceTimersByTime(gap); at += gap; return keys.press(k, at) })
  const wait = (ms: number) => { vi.advanceTimersByTime(ms); at += ms }
  beforeEach(() => { vi.useFakeTimers(); heard = []; at += 10_000 })
  afterEach(() => { wait(1000); vi.useRealTimers() })

  it('a scanned link is one scan: none of its letters is a shortcut, and nor is the enter at its end', () => {
    for (const gap of [0, 4, 20, 45, 70, 110]) {
      heard = []
      const link = 'https://tickets.example.com/t/7K4QM9XWDHB2NCVZ'
      expect(press([...link, 'Enter'], gap).every(Boolean), `${gap} ms apart`).toBe(true)
      wait(1000)
      expect(heard, `${gap} ms apart`).toEqual([`scan ${link}`])
    }
    // the shift key a scanner holds for capitals, a tab at the end instead of enter, and a stutter in the middle change nothing
    heard = []
    press(['Shift', '7', 'K', 'Shift', '4', 'Q'], 5); wait(200); press(['-', '9', 'X', 'W', 'D', 'Tab'], 5)
    expect(heard).toEqual(['scan 7K4Q-9XWD'])
  })
  it('a person’s key does what it always did, a moment later', () => {
    expect(press(['p'], 0)).toEqual([true])
    expect(heard).toEqual([])
    wait(SCANNER_GAP_MS)
    expect(heard).toEqual(['key p'])
    press(['r', '1', 'k', 'k'], 150); wait(SCANNER_GAP_MS)
    expect(heard).toEqual(['key p', 'key r', 'key 1', 'key k', 'key k'])
    // also when the screen was busy, and the second key is looked at before the first one's time was up
    heard = []; keys.press('p', at); keys.press('t', at + 150)
    expect(heard).toEqual(['key p'])
    wait(SCANNER_GAP_MS)
    expect(heard).toEqual(['key p', 'key t'])
  })
  it('keys that are never part of a code are left to the screen at once: space, enter, esc, arrows, a clicker', () => {
    expect(press([' ', 'Enter', 'Tab', 'Escape', 'ArrowRight', 'PageDown', 'Shift'], 5).some(Boolean)).toBe(false)
    expect(heard).toEqual([])
    // right after a letter too: the letter was a person's
    expect(press(['p', 'Enter'], 5)).toEqual([true, false])
    expect(press(['p', ' '], 5)).toEqual([true, false])
    wait(1000)
    expect(heard).toEqual(['key p', 'key p'])
  })
  it('a run that is no code does nothing at all: too short, or cut off before its enter', () => {
    press([...'pr12', 'Enter'], 5); wait(1000)
    press([...'https://tickets.exam'], 5); wait(1000)
    expect(heard).toEqual([])
    press(['p'], 5); wait(SCANNER_GAP_MS)
    expect(heard).toEqual(['key p'])
  })
})

describe('the tickets address', () => {
  it('takes https, and plain http only on this computer', () => {
    expect(ticketsAddress('https://tickets.example.com')).toEqual({ ok: true, base: 'https://tickets.example.com', origin: 'https://tickets.example.com', staffUrl: 'https://tickets.example.com/staff' })
    expect(ticketsAddress('http://localhost:3000')).toEqual({ ok: true, base: 'http://localhost:3000', origin: 'http://localhost:3000', staffUrl: 'http://localhost:3000/staff' })
    expect(ticketsAddress('http://127.0.0.1:8787/')).toMatchObject({ ok: true, base: 'http://127.0.0.1:8787' })
    expect(ticketsAddress('https://localhost:8443')).toMatchObject({ ok: true })
  })
  it('is tidied: no slash at the end, lower-case host, a path in front is kept', () => {
    expect(ticketsAddress('  https://Tickets.Example.com/// ')).toMatchObject({ ok: true, base: 'https://tickets.example.com' })
    expect(ticketsAddress('https://example.com/tickets/')).toEqual({ ok: true, base: 'https://example.com/tickets', origin: 'https://example.com', staffUrl: 'https://example.com/tickets/staff' })
  })
  it('copied from the browser with a page of the site open, it is the site that counts', () => {
    for (const page of ['staff', 'staff/', 'staff/sell', 'staff/door?run=run_1#top', 'admin', 'admin/devices', 'kiosk', 'gift', 'find', 'e/titanic', 'e/titanic/book', 'o/0123456789abcdef0123456789abcdef', 't/7K4QM9XWDHB2NCVZ'])
      for (const site of ['https://tickets.example.com', 'http://localhost:5173', 'https://example.com/tickets'])
        expect(ticketsAddress(`${site}/${page}`), `${site}/${page}`).toMatchObject({ ok: true, base: site, staffUrl: `${site}/staff` })
    expect(ticketsAddress('tickets.example.com/staff/sell')).toMatchObject({ ok: true, base: 'https://tickets.example.com' })
    // a path that only looks a little like one of them is a path in front
    for (const own of ['staffing', 'administration', 'e', 'events', 'box']) expect(ticketsAddress(`https://example.com/${own}`), own).toMatchObject({ ok: true, base: `https://example.com/${own}` })
  })
  it('typed without https:// in front still works', () => {
    expect(ticketsAddress('tickets.example.com')).toMatchObject({ ok: true, base: 'https://tickets.example.com' })
    expect(ticketsAddress('localhost:3000')).toMatchObject({ ok: true, base: 'http://localhost:3000' })
    expect(ticketsAddress('127.0.0.1:3000/')).toMatchObject({ ok: true, base: 'http://127.0.0.1:3000' })
  })
  it('refuses everything else, and is not fooled by a name that only starts like this computer', () => {
    expect(ticketsAddress('')).toEqual({ ok: false, reason: 'empty' })
    expect(ticketsAddress('   ')).toEqual({ ok: false, reason: 'empty' })
    expect(ticketsAddress(undefined)).toEqual({ ok: false, reason: 'empty' })
    for (const bad of [
      'http://tickets.example.com', 'http://localhost.example.com', 'http://localhost@example.com', 'http://127.0.0.1.example.com', 'http://[::1]:3000', 'http://192.168.1.20:3000',
      'https://user:pw@tickets.example.com', 'https://user@tickets.example.com', 'javascript://x', 'file:///etc/hosts', 'ftp://example.com', 'data://text/html,hi', 'https://', 'https:// bad host'
    ]) expect(ticketsAddress(bad), bad).toEqual({ ok: false, reason: 'bad' })
    // without a scheme these become https addresses, never something that runs
    expect(ticketsAddress('localhost.example.com')).toMatchObject({ ok: true, base: 'https://localhost.example.com' })
    expect(ticketsAddress('javascript:alert(1)').ok).toBe(false)
  })
  it('says whether the booth can talk to tickets', () => {
    expect(ticketsSetup()).toBe('no-address'); expect(ticketsSetup(null)).toBe('no-address'); expect(ticketsSetup({ url: '', deviceToken: 'k' })).toBe('no-address')
    expect(ticketsSetup({ url: 'http://example.com', deviceToken: 'k' })).toBe('bad-address')
    expect(ticketsSetup({ url: 'https://example.com', deviceToken: '  ' })).toBe('no-key')
    expect(ticketsSetup({ url: 'https://example.com', deviceToken: 'bk_test_0123456789' })).toBe('ready')
  })
  it('shows only the end of a key, and nothing of a short one', () => {
    expect(keyEnding('bk_test_0123456789')).toBe('6789')
    expect(keyEnding('  bk_test_0123456789\n')).toBe('6789')
    expect(keyEnding('short-key')).toBe(''); expect(keyEnding('')).toBe(''); expect(keyEnding(undefined)).toBe(''); expect(keyEnding(null)).toBe('')
  })
})

describe('plain words when tickets cannot help', () => {
  const kinds: TicketsFailure[] = ['no-address', 'bad-address', 'no-key', 'bad-code', 'offline', 'unauthorized', 'not-found', 'none-left', 'moved', 'not-tickets', 'unreadable', 'refused', 'server']
  const doings: (TicketsAction | undefined)[] = [undefined, 'open', 'ping', 'lookup', 'redeem', 'unredeem']
  it('every message is a lowercase sentence that says what to do, with no codes in it', () => {
    for (const k of kinds) for (const doing of doings) for (const detail of [undefined, 'https://other.example.com']) {
      const m = ticketsMessage(k, { doing, detail })
      expect(m.length, m).toBeGreaterThan(30)
      expect(m.endsWith('.'), m).toBe(true)
      expect(m, m).not.toMatch(/error|exception|undefined|null|ENOENT|\b[45]\d\d\b|\{|\}/i)
      expect(m, m).toBe(m.toLowerCase())
    }
  })
  it('says the thing that happened', () => {
    expect(ticketsMessage('offline')).toMatch(/can’t reach tickets/)
    expect(ticketsMessage('unauthorized')).toMatch(/did not accept this booth’s key/)
    expect(ticketsMessage('no-address')).toMatch(/no tickets address yet.*admin, settings/)
    expect(ticketsMessage('no-key')).toMatch(/no key for tickets yet/)
    expect(ticketsMessage('not-found', { doing: 'lookup' })).toMatch(/no ticket, order or photo pass with that code/)
    expect(ticketsMessage('not-found', { doing: 'redeem' })).toMatch(/no longer has that package/)
    expect(ticketsMessage('not-found', { doing: 'unredeem' })).toMatch(/can’t find that to take back/)
    expect(ticketsMessage('none-left')).toMatch(/none left/)
    expect(ticketsMessage('server')).toMatch(/having trouble/)
    expect(ticketsMessage('moved', { detail: 'https://www.example.com' })).toMatch(/passes the booth on to https:\/\/www\.example\.com/)
  })
  it('tells "no answer" from "no": only after no answer may the press have counted all the same', () => {
    expect(kinds.filter(k => noAnswer(ticketsMessage(k, { doing: 'redeem' })))).toEqual(['offline', 'unreadable', 'server'])
    expect(noAnswer('')).toBe(false); expect(noAnswer('that package could not be used. try again.')).toBe(false)
  })
  it('the server’s own words are shortened and tidied before they are shown', () => {
    expect(ticketsMessage('refused', { detail: '  this pass is for another venue.  ' })).toBe('tickets said no: this pass is for another venue.')
    expect(ticketsMessage('refused', { detail: 'line one\n\nline two!!' })).toBe('tickets said no: line one line two.')
    expect(ticketsMessage('refused', { detail: 'x'.repeat(500) }).length).toBeLessThan(200)
    expect(ticketsMessage('refused')).toMatch(/tickets said no to that/)
  })
  it('reads an answer that is not a yes', () => {
    const e = (code: string, message = 'm') => ({ error: { code, message } })
    expect(ticketsFailureOf(401, e('unauthorized'))).toEqual({ kind: 'unauthorized' })
    expect(ticketsFailureOf(401, undefined)).toEqual({ kind: 'unauthorized' })
    expect(ticketsFailureOf(403, '<html>')).toEqual({ kind: 'unauthorized' })
    expect(ticketsFailureOf(404, e('not_found'))).toEqual({ kind: 'not-found' })
    expect(ticketsFailureOf(409, e('none_left'))).toEqual({ kind: 'none-left' })
    expect(ticketsFailureOf(500, e('boom'))).toEqual({ kind: 'server' })
    expect(ticketsFailureOf(503, undefined)).toEqual({ kind: 'server' })
    expect(ticketsFailureOf(429, e('slow_down'))).toEqual({ kind: 'server' })
    expect(ticketsFailureOf(302, undefined)).toEqual({ kind: 'moved' })
    expect(ticketsFailureOf(308, undefined)).toEqual({ kind: 'moved' })
    // a "no" in the server's format that this version has no words for: its own message is used
    expect(ticketsFailureOf(422, e('wrong_venue', 'this pass is for another venue'))).toEqual({ kind: 'refused', detail: 'this pass is for another venue' })
    // a plain 404 page is some other website, not "ticket not found"
    expect(ticketsFailureOf(404, undefined)).toEqual({ kind: 'not-tickets' })
    expect(ticketsFailureOf(404, { message: 'Not Found' })).toEqual({ kind: 'not-tickets' })
    expect(ticketsFailureOf(400, { error: 'bad' })).toEqual({ kind: 'not-tickets' })
  })
})

describe('reading what tickets answers', () => {
  const order = { number: '7K4Q-9XWD', buyerName: 'Sam Example', buyerEmail: 'sam@example.com', locale: 'en', exhibition: 'titanic', venue: 'museum of light', visit: { date: '2026-12-27', time: '14:30' }, tickets: { total: 3, used: 1 }, status: 'paid' }
  const pack = { id: 'ent_1', label: 'family photo pack', prints: 2, digital: true, qty: 3, used: 1, remaining: 2 }
  it('an order with its packages', () => {
    expect(parseLookup({ order, packages: [pack] })).toEqual({ order, packages: [pack] })
    expect(parseLookup({ order: { ...order, buyerName: null, buyerEmail: null, visit: { date: null, time: null } }, packages: [] }))
      .toMatchObject({ order: { buyerName: null, buyerEmail: null, visit: { date: null, time: null } }, packages: [] })
  })
  it('missing or odd parts become safe values, never a broken screen', () => {
    const r = parseLookup({ order: { number: ' 7K4Q ', status: 'paid', buyerEmail: '', tickets: { total: '3', used: -2 } }, packages: [pack, null, { label: 'no id' }, { id: 'ent_2', qty: 2, used: 5 }] })!
    expect(r.order).toEqual({ number: '7K4Q', buyerName: null, buyerEmail: null, locale: '', exhibition: '', venue: '', visit: { date: null, time: null }, tickets: { total: 0, used: 0 }, status: 'paid' })
    expect(r.packages).toEqual([pack, { id: 'ent_2', label: 'photo package', prints: 0, digital: false, qty: 2, used: 5, remaining: 0 }])
    expect(parsePackage({ id: 'a', qty: 3, used: 1 })).toMatchObject({ remaining: 2 })
    expect(parsePackage({ id: 'a', qty: 3, used: 1, remaining: 1.9 })).toMatchObject({ remaining: 1 })
    expect(parsePackage({ id: 'a', digital: 'yes', prints: 2.7 })).toMatchObject({ digital: false, prints: 2 })
  })
  it('an answer that is not an order is refused whole', () => {
    for (const v of [null, undefined, 'ok', [], {}, { order }, { order: {}, packages: [] }, { order: { ...order, number: '' }, packages: [] }, { order, packages: 'none' }]) expect(parseLookup(v), JSON.stringify(v)).toBeNull()
    // a state this version has no words for is never treated as paid
    expect(parseLookup({ order: { ...order, status: 'pending' }, packages: [pack] })).toBeNull()
    expect(parseLookup({ order: { ...order, status: undefined }, packages: [pack] })).toBeNull()
    expect(parseLookup({ order: { ...order, status: 'refunded' }, packages: [pack] })?.order.status).toBe('refunded')
  })
  it('a ping, a use and a take-back', () => {
    const ping = { ok: true, org: 'imagine exhibitions', device: { id: 'dev_1', name: 'booth 1' }, time: '2026-12-27T14:30:00Z' }
    expect(parsePing(ping)).toEqual(ping)
    for (const v of [{ ...ping, ok: false }, { ...ping, ok: 'true' }, { ...ping, org: 5 }, { ...ping, device: null }, { ...ping, device: {} }, '<html>', null]) expect(parsePing(v), JSON.stringify(v)).toBeNull()
    expect(pingSentence(parsePing(ping)!)).toBe('connected to imagine exhibitions as booth 1.')
    expect(pingSentence({ ok: true, org: '', device: { id: '', name: '' }, time: '' })).toBe('connected to tickets as this booth.')
    expect(parseRedemption({ redemptionId: 'red_1', package: pack })).toEqual({ redemptionId: 'red_1', package: pack })
    expect(parseRedemption({ package: pack })).toBeNull(); expect(parseRedemption({ redemptionId: 'red_1' })).toBeNull(); expect(parseRedemption({ redemptionId: '', package: pack })).toBeNull()
    expect(parseUnredeemed({ package: pack })).toEqual({ package: pack })
    expect(parseUnredeemed({})).toBeNull(); expect(parseUnredeemed(null)).toBeNull()
  })
})

describe('words on the ticket panel', () => {
  it('how many are left, and what one use gives', () => {
    expect(packageLeft({ qty: 3, remaining: 2 })).toBe('2 of 3 left')
    expect(packageLeft({ qty: 1, remaining: 1 })).toBe('1 left')
    expect(packageLeft({ qty: 2, remaining: 0 })).toBe('none left')
    expect(packageContents({ prints: 2, digital: true })).toBe('2 prints + digital copy')
    expect(packageContents({ prints: 1, digital: false })).toBe('1 print')
    expect(packageContents({ prints: 0, digital: true })).toBe('digital copy')
    expect(packageContents({ prints: 0, digital: false })).toBe('')
  })
  it('the visit and the tickets', () => {
    expect(visitLabel({ date: '2026-12-27', time: '14:30' })).toBe('sun 27 dec 2026, 14:30')
    expect(visitLabel({ date: '2027-01-02', time: '09:05:00' })).toBe('sat 2 jan 2027, 09:05')
    expect(visitLabel({ date: '2026-12-27', time: null })).toBe('sun 27 dec 2026')
    expect(visitLabel({ date: null, time: null })).toBe('')
    // whatever is not a plain date or time is shown the way the server wrote it
    expect(visitLabel({ date: '2026-02-30', time: 'afternoon' })).toBe('2026-02-30, afternoon')
    expect(visitLabel({ date: 'any day in december', time: null })).toBe('any day in december')
    // flex and vip tickets have no date: any day is fine. "no date" is only said where there is no ticket at all (photos sold on their own)
    expect(visitLine({ visit: { date: '2026-12-27', time: '14:30' }, tickets: { total: 2, used: 0 } })).toBe('sun 27 dec 2026, 14:30')
    expect(visitLine({ visit: { date: null, time: null }, tickets: { total: 1, used: 0 } })).toBe('any day')
    expect(visitLine({ visit: { date: null, time: null }, tickets: { total: 2, used: 2 } })).toBe('any day')
    expect(visitLine({ visit: { date: null, time: null }, tickets: { total: 0, used: 0 } })).toBe('no date booked')
    expect(ticketsLine({ total: 3, used: 1 })).toBe('3 tickets, 1 used')
    expect(ticketsLine({ total: 1, used: 0 })).toBe('1 ticket')
    expect(ticketsLine({ total: 2, used: 2 })).toBe('2 tickets, all used')
    expect(ticketsLine({ total: 1, used: 3 })).toBe('1 ticket, all used')
  })
})
