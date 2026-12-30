import { describe, it, expect } from 'vitest'
import {
  actionForKey, boothAlerts, filterItems, formatTicket, healthFromQuality, itemStatus, itemTicket, keyLabel, lastTicket, localDay, money,
  nextTicketNumber, nextVariant, normalizeStaff, notPrinted, parseTicketQuery, pictureName, saleOf, sceneCategories, stepIndex,
  todaysSessions, typesInto, viewItems, visibleScenes, type StatusInput
} from '../../src/renderer/staff/staffLogic'
import type { BackgroundScene, Session } from '../../src/shared/types'

describe('tickets', () => {
  it('formats with prefix and padding', () => {
    expect(formatTicket('A', 1)).toBe('A001'); expect(formatTicket('KB', 42)).toBe('KB042'); expect(formatTicket('A', 1234)).toBe('A1234')
  })
  it('continues the day from the highest seen number', () => {
    expect(nextTicketNumber(0, [])).toBe(1)
    expect(nextTicketNumber(5, [2, undefined, 7])).toBe(8)
    expect(nextTicketNumber(9, [2])).toBe(10)
  })
  it('parses what staff type at the exit', () => {
    expect(parseTicketQuery('a12')).toBe(12); expect(parseTicketQuery('A012')).toBe(12); expect(parseTicketQuery('12')).toBe(12); expect(parseTicketQuery('#7')).toBe(7)
    expect(parseTicketQuery('b12')).toBeNull(); expect(parseTicketQuery('smith')).toBeNull(); expect(parseTicketQuery('')).toBeNull()
    expect(parseTicketQuery('b12', 'B')).toBe(12)
  })
  it('local day key is stable', () => { expect(localDay(new Date(2026, 10, 8, 23, 59))).toBe('2026-11-08') })
  it('filters by ticket (exact + prefix) or label', () => {
    const items = [{ ticket: 1 }, { ticket: 12, label: 'Smith family' }, { ticket: 120 }, { ticket: 3, label: 'class 5b' }]
    expect(filterItems(items, '12').map(i => i.ticket)).toEqual([12, 120])
    expect(filterItems(items, 'a1').map(i => i.ticket)).toEqual([1, 12, 120])
    expect(filterItems(items, 'smith').map(i => i.ticket)).toEqual([12])
    expect(filterItems(items, '  ').length).toBe(4)
  })
  it('writes on the slip what the guest will ask for: a second scene gets -2, a trial run says so', () => {
    expect(itemTicket({ ticket: 12 })).toBe('A012')
    expect(itemTicket({ ticket: 12, variant: 1 })).toBe('A012')
    expect(itemTicket({ ticket: 12, variant: 2 })).toBe('A012-2')
    expect(itemTicket({ ticket: 7 }, 'KB')).toBe('KB007')
    expect(itemTicket({ ticket: 3, practice: true })).toBe('practice')
    expect(itemTicket({})).toBe('—')
  })
  it('numbers one more scene of the same group after the ones it already has', () => {
    expect(nextVariant([{ sessionId: 'root' }], 'root')).toBe(2)
    expect(nextVariant([{ sessionId: 'root' }, { variantOf: 'root', variant: 2 }, { variantOf: 'someone-else', variant: 5 }], 'root')).toBe(3)
    expect(nextVariant([], 'root')).toBe(2)
  })
})

describe('staff settings', () => {
  it('fills and clamps', () => {
    expect(normalizeStaff(undefined)).toMatchObject({ autoPrint: false, copies: 1, ticketPrefix: 'A', captureKey: ' ', countdownSec: 3 })
    const n = normalizeStaff({ copies: 99, countdownSec: -4, ticketPrefix: 'ab!cd', captureKey: '', autoPrint: true })
    expect(n).toMatchObject({ copies: 10, countdownSec: 0, ticketPrefix: 'ABC', captureKey: ' ', autoPrint: true })
  })
})

describe('status chips', () => {
  const base: StatusInput = { busy: null, failed: null, printed: 0 }
  it('says where a photo is on its way to the guest', () => {
    expect(itemStatus(base).key).toBe('ready')
    expect(itemStatus({ ...base, busy: 'processing' }).key).toBe('processing')
    expect(itemStatus({ ...base, busy: 'processing', status: 'cutting out' }).label).toBe('cutting out')
    expect(itemStatus({ ...base, print: { copies: 1, phase: 'queued' } })).toMatchObject({ key: 'waiting', label: 'waiting to print', tone: 'busy' })
    expect(itemStatus({ ...base, print: { copies: 3, phase: 'printing' } })).toMatchObject({ key: 'printing', label: 'printing ×3' })
    expect(itemStatus({ ...base, print: { copies: 1, phase: 'retrying' } })).toMatchObject({ key: 'retrying', label: 'printer trying again' })
    expect(itemStatus({ ...base, printed: 2 })).toMatchObject({ key: 'printed', label: 'printed ×2', tone: 'ok' })
    expect(itemStatus({ ...base, printed: 1, sharing: true }).key).toBe('printed')
    // a practice print used no paper, so it never reads as printed
    expect(itemStatus({ ...base, printed: 1, practice: true })).toMatchObject({ key: 'ready', label: 'print practised', tone: 'idle' })
    expect(itemStatus({ ...base, practice: true }).label).toBe('ready')
    expect(itemStatus({ ...base, sharing: true }).key).toBe('uploading')
  })
  it('a failure wins over everything else, in words that say what to do', () => {
    expect(itemStatus({ ...base, print: { copies: 1, phase: 'printing' }, failed: { stage: 'print' } })).toMatchObject({ key: 'failed-print', label: 'didn’t print', tone: 'bad' })
    expect(itemStatus({ ...base, printed: 2, failed: { stage: 'process' } })).toMatchObject({ key: 'failed-process', label: 'needs a retry' })
  })
  it('never calls a pdf a print: nothing came out of the printer', () => {
    expect(itemStatus({ ...base, printed: 1, pdfs: 1 })).toMatchObject({ key: 'pdf', label: 'saved as pdf', tone: 'warn' })
    expect(itemStatus({ ...base, printed: 2, pdfs: 2 }).label).toBe('saved as pdf ×2')
    // one pdf while the printer was unplugged, then two real copies
    expect(itemStatus({ ...base, printed: 3, pdfs: 1 })).toMatchObject({ key: 'printed', label: 'printed ×2' })
  })
  it('“not printed” lists finished photos nobody has printed yet, and nothing else', () => {
    const done = { ...base, compositePath: 'a.jpg' }
    expect(notPrinted(done)).toBe(true)
    expect(notPrinted({ ...done, printed: 1 })).toBe(false)
    expect(notPrinted({ ...done, practice: true })).toBe(false)
    expect(notPrinted({ ...done, print: { copies: 1, phase: 'queued' } })).toBe(false)
    expect(notPrinted({ ...done, failed: { stage: 'print' } })).toBe(false)
    expect(notPrinted({ ...done, busy: 'processing' })).toBe(false)
    expect(notPrinted({ ...base })).toBe(false) // no picture yet
    const items = [{ id: 'a', ...done }, { id: 'b', ...done, printed: 1 }, { id: 'c', ...done, failed: { stage: 'print' as const } }]
    expect(viewItems(items, 'all').map(i => i.id)).toEqual(['a', 'b', 'c'])
    expect(viewItems(items, 'todo').map(i => i.id)).toEqual(['a'])
    expect(viewItems(items, 'problems').map(i => i.id)).toEqual(['c'])
  })
})

describe('what needs a hand', () => {
  it('says nothing while everything works, or while the camera is still starting', () => {
    expect(boothAlerts({ camera: { state: 'ready' } })).toEqual([])
    expect(boothAlerts({ camera: { state: 'starting' }, printer: { state: 'ready', waiting: 0 }, paper: { capacity: 400, left: 300, warnAt: 25 }, freeGb: 120 })).toEqual([])
    expect(boothAlerts({ camera: { state: 'ready' }, printer: { state: 'busy', waiting: 2 } })).toEqual([])
    expect(boothAlerts({ camera: { state: 'ready' }, printer: { state: 'unknown', waiting: 0 } })).toEqual([])
  })
  it('puts what stops the line first: camera, printer, paper, disk', () => {
    const all = boothAlerts({
      camera: { state: 'problem', message: 'no camera found.' }, printer: { state: 'offline', message: '“dnp” says it is offline.', waiting: 0 },
      paper: { capacity: 400, left: 0, warnAt: 25 }, freeGb: 0.4
    })
    expect(all.map(a => [a.id, a.tone])).toEqual([['camera', 'bad'], ['printer-offline', 'bad'], ['paper-out', 'bad'], ['disk', 'bad']])
    expect(all[0]).toMatchObject({ text: 'no camera found.', action: 'retry-camera', label: 'try again' })
    expect(all[1]).toMatchObject({ text: '“dnp” says it is offline.', action: 'check' })
    expect(all[2]).toMatchObject({ action: 'new-roll', label: 'new roll is in' })
    expect(all[3].text).toMatch(/only a little space is left/)
    expect(boothAlerts({ camera: { state: 'ready' }, freeGb: 1.7 })[0].text).toMatch(/only 1 gb of space is left/)
    expect(boothAlerts({ camera: { state: 'ready' }, printer: { state: 'missing', waiting: 0 } })[0]).toMatchObject({ id: 'printer-missing', text: 'the printer needs a hand.' })
    expect(boothAlerts({ camera: { state: 'problem' } })[0].text).toBe('the camera isn’t answering.')
  })
  it('then what will need a hand soon, as a quieter warning', () => {
    const soon = boothAlerts({
      camera: { state: 'ready', hint: 'the live picture comes from the webcam.' }, printer: { state: 'pdf', waiting: 0 },
      paper: { capacity: 400, left: 1, warnAt: 25 }, freeGb: 50
    })
    expect(soon.map(a => [a.id, a.tone])).toEqual([['paper-low', 'warn'], ['camera-hint', 'warn'], ['pdf', 'warn']])
    expect(soon[0].text).toMatch(/about 1 print left/)
    expect(soon[2]).toMatchObject({ text: 'no printer is chosen, so prints are saved as pdf files.', label: 'choose a printer' })
    expect(boothAlerts({ camera: { state: 'ready' }, paper: { capacity: 400, left: 25, warnAt: 25 } })[0].text).toMatch(/about 25 prints left/)
    expect(boothAlerts({ camera: { state: 'ready' }, paper: { capacity: 400, left: 26, warnAt: 25 } })).toEqual([])
    // a hint about the live picture is not shown on top of a camera that is not working at all
    expect(boothAlerts({ camera: { state: 'problem', hint: 'the live picture comes from the webcam.' } }).map(a => a.id)).toEqual(['camera'])
  })
})

describe('the counter', () => {
  it('writes money the way a price tag does', () => {
    expect(money(20, 'USD', 'en-US')).toBe('$20')
    expect(money(17.5, 'USD', 'en-US')).toBe('$17.50')
    expect(money(12, 'EUR', 'en-US')).toBe('€12')
    expect(money(5, undefined, 'en-US')).toBe('$5')
    expect(money(5, 'not money', 'en-US')).toBe('not money 5') // a currency code somebody mistyped in admin still shows a price
  })
  it('remembers what was sold, at the price it had then', () => {
    expect(saleOf({ id: 'p2', name: '2 prints + digital', price: 20, prints: 2, digital: true }, 1234)).toEqual({ packageId: 'p2', name: '2 prints + digital', price: 20, at: 1234 })
  })
  it('names a saved picture so it can be found again, with nothing a computer refuses in a file name', () => {
    expect(pictureName('A012', 'Smith family', '')).toBe('A012 Smith family')
    expect(pictureName('A012-2', '', 'print')).toBe('A012-2 print')
    expect(pictureName('—', '', '')).toBe('photo')
    expect(pictureName('A003', 'a/b: c*?"<>|', '')).toBe('A003 ab c')
    expect(pictureName('A004', 'Familie Müller & Søn', '')).toBe('A004 Familie Müller Søn')
    expect(pictureName('A005', 'x'.repeat(200), '')).toHaveLength(80)
  })
})

describe('green screen health', () => {
  it('speaks plain english', () => {
    expect(healthFromQuality({ coverage: 0.5, edgeNoise: 0.05 }).level).toBe('good')
    expect(healthFromQuality({ coverage: 0.02, edgeNoise: 0 }).text).toMatch(/can't see the green/)
    expect(healthFromQuality({ coverage: 0.95, edgeNoise: 0 }).text).toMatch(/wearing green/)
    expect(healthFromQuality({ coverage: 0.5, edgeNoise: 0.5 })).toMatchObject({ level: 'warn' })
    expect(healthFromQuality({ coverage: 0.5, edgeNoise: 0.5 }).text).toMatch(/2 steps forward/)
    expect(healthFromQuality({ coverage: 0.5, edgeNoise: 0, greenFrac: 0.05 }).text).toMatch(/green is showing/)
  })
})

describe('hotkeys', () => {
  it('maps keys', () => {
    expect(actionForKey(' ', ' ', false)).toEqual({ type: 'capture' })
    expect(actionForKey('PageDown', 'PageDown', false)).toEqual({ type: 'capture' })
    expect(actionForKey('3', ' ', false)).toEqual({ type: 'scene', index: 2 })
    expect(actionForKey('0', ' ', false)).toBeNull()
    expect(actionForKey('ArrowRight', ' ', false)).toEqual({ type: 'sceneStep', dir: 1 })
    expect(actionForKey('p', ' ', false)).toEqual({ type: 'print' }); expect(actionForKey('R', ' ', false)).toEqual({ type: 'retake' })
    expect(actionForKey('[', ' ', false)).toEqual({ type: 'queueStep', dir: -1 }); expect(actionForKey(']', ' ', false)).toEqual({ type: 'queueStep', dir: 1 })
    expect(actionForKey('f', ' ', false)).toEqual({ type: 'focusSearch' }); expect(actionForKey('?', ' ', false)).toEqual({ type: 'help' })
    expect(actionForKey('b', ' ', false)).toEqual({ type: 'check' }); expect(actionForKey('B', ' ', false)).toEqual({ type: 'check' })
    expect(actionForKey('t', ' ', false)).toEqual({ type: 'today' }); expect(actionForKey('T', ' ', false)).toEqual({ type: 'today' })
    expect(actionForKey('x', ' ', false)).toBeNull()
  })
  it('only escape works while typing', () => {
    expect(actionForKey(' ', ' ', true)).toBeNull(); expect(actionForKey('1', ' ', true)).toBeNull(); expect(actionForKey('b', ' ', true)).toBeNull()
    expect(actionForKey('Escape', ' ', true)).toEqual({ type: 'escape' })
  })
  it('a list that keeps the focus after a choice never holds the capture key back; other fields keep every key', () => {
    const press = (tagName: string, key: string, capture = ' ') => actionForKey(key, capture, typesInto({ tagName }, key, capture))
    expect(press('SELECT', ' ')).toEqual({ type: 'capture' }); expect(press('SELECT', 'Enter', 'Enter')).toEqual({ type: 'capture' })
    expect(press('SELECT', 'p')).toBeNull(); expect(press('SELECT', 'ArrowRight')).toBeNull(); expect(press('SELECT', ' ', 'Enter')).toBeNull() // these move through the list
    expect(press('INPUT', ' ')).toBeNull(); expect(press('TEXTAREA', ' ')).toBeNull(); expect(press('BUTTON', ' ')).toEqual({ type: 'capture' })
    expect(typesInto({ tagName: 'DIV', isContentEditable: true }, ' ', ' ')).toBe(true); expect(typesInto(null, ' ', ' ')).toBe(false)
    expect(typesInto({ tagName: 'SELECT' }, ' ', undefined)).toBe(true) // in a dialog no key takes a photo, so the list has them all
  })
  it('names keys', () => { expect(keyLabel(' ')).toBe('space'); expect(keyLabel('PageDown')).toBe('page down'); expect(keyLabel('B')).toBe('b') })
})

describe('scenes', () => {
  const sc = (id: string, category: string) => ({ id, name: id, category, file: id, anchor: { x: 0.5, y: 1, scale: 0.78 }, enabled: true }) as BackgroundScene
  const scenes = [sc('a', 'space'), sc('b', 'dino'), sc('c', 'space')]
  it('categories + filter', () => {
    expect(sceneCategories(scenes)).toEqual(['space', 'dino'])
    expect(visibleScenes(scenes, 'all')).toHaveLength(3); expect(visibleScenes(scenes, 'space').map(s => s.id)).toEqual(['a', 'c'])
  })
  it('wraps stepping', () => {
    expect(stepIndex(3, 2, 1)).toBe(0); expect(stepIndex(3, 0, -1)).toBe(2); expect(stepIndex(3, -1, 1)).toBe(0); expect(stepIndex(0, 0, 1)).toBe(-1)
  })
})

describe('todays sessions', () => {
  const now = new Date(2026, 10, 8, 12).getTime()
  const s = (id: string, t: number, extra: Partial<Session> = {}): Session => ({ id, createdAt: t, shots: [{ raw: 'raw.jpg' }], printed: 0, ...extra })
  it('keeps today only, drops practice shots, retaken ones and ones that never got a picture; newest first', () => {
    const list = [
      s('old', now - 2 * 86400_000), s('a', now - 3600_000), s('practice', now - 1000, { test: true }), s('retaken', now - 500, { removed: true }),
      s('empty', now - 400, { shots: [] }), s('sheet-only', now - 300, { shots: [], composite: 'c.jpg' }), s('b', now - 60_000)
    ]
    expect(todaysSessions(list, now).map(x => x.id)).toEqual(['sheet-only', 'b', 'a'])
  })
  it('never hands out a ticket number twice in a day, even for a photo that was retaken', () => {
    const list = [
      s('a', now - 3600_000, { ticket: 4 }), s('retaken', now - 500, { ticket: 9, removed: true }),
      s('practice', now - 400, { ticket: 30, test: true }), s('yesterday', now - 86400_000, { ticket: 77 })
    ]
    expect(lastTicket(list, now)).toBe(9)
    expect(lastTicket([], now)).toBe(0)
  })
})
