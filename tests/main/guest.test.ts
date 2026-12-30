// Which window is in front once the guest screen is open, with one screen and with two.
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import { guestInFront, guestToNewScreen } from '../../src/main/guest'

function fakeWindow() {
  let full = false, gone = false
  const own = new EventEmitter()
  const w = {
    webContents: new EventEmitter(), focus: vi.fn(), isDestroyed: () => gone, isFullScreen: () => full, setFullScreen: vi.fn((v: boolean) => { full = v }),
    /** the window is gone a moment after close() was asked for */
    once: own.once.bind(own), close: vi.fn(), gone: () => { gone = true; own.emit('closed') },
    /** a key pressed in this window; true = the page never sees it */
    press(key: string, type = 'keyDown') { const e = { preventDefault: vi.fn() }; w.webContents.emit('before-input-event', e, { type, key }); return e.preventDefault.mock.calls.length > 0 }
  }
  return w
}
const as = (w: ReturnType<typeof fakeWindow> | undefined) => w as unknown as BrowserWindow

describe('the guest screen and the staff window', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('two screens: the staff window takes the keyboard back at once; escape only leaves full screen', () => {
    const guest = fakeWindow(), staff = fakeWindow()
    guestInFront(as(guest), () => as(staff), false)
    vi.advanceTimersByTime(399); expect(staff.focus).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1); expect(staff.focus).toHaveBeenCalledTimes(1)
    guest.setFullScreen(true)
    expect(guest.press('Escape')).toBe(true); expect(guest.isFullScreen()).toBe(false)
    expect(guest.press('Escape')).toBe(false); expect(staff.focus).toHaveBeenCalledTimes(1)
  })
  it('one screen: it stays in front, and escape leads back to the staff window (from full screen first to the window)', () => {
    const guest = fakeWindow(), staff = fakeWindow()
    guestInFront(as(guest), () => as(staff), true)
    vi.advanceTimersByTime(60_000); expect(staff.focus).not.toHaveBeenCalled()
    guest.setFullScreen(true)
    expect(guest.press('Escape')).toBe(true); expect(guest.isFullScreen()).toBe(false); expect(staff.focus).not.toHaveBeenCalled()
    expect(guest.press('Escape', 'keyUp')).toBe(false); expect(staff.focus).not.toHaveBeenCalled()
    expect(guest.press('Escape')).toBe(true); expect(staff.focus).toHaveBeenCalledTimes(1)
    expect(guest.press('a')).toBe(false); expect(staff.focus).toHaveBeenCalledTimes(1)
  })
  it('f11 fills the screen and back, with one screen and with two', () => {
    for (const one of [true, false]) {
      const guest = fakeWindow(); guestInFront(as(guest), () => undefined, one)
      expect(guest.press('F11')).toBe(true); expect(guest.isFullScreen()).toBe(true)
      guest.press('F11'); expect(guest.isFullScreen()).toBe(false)
    }
  })
  it('a second screen is plugged in: a guest screen that shared the only one closes, and only then opens on the new one', () => {
    const open = vi.fn(), guest = fakeWindow()
    guestToNewScreen(as(guest), true, open); expect(guest.close).toHaveBeenCalledTimes(1); expect(open).not.toHaveBeenCalled()
    guest.gone(); expect(open.mock.calls).toEqual([[true]]) // it was open, so it opens again even where it does not open by itself
    guestToNewScreen(as(guest), true, open); guestToNewScreen(undefined, false, open); expect(open.mock.calls).toEqual([[true], [false], [false]]) // none is open
  })
  it('a guest screen that has a screen of its own stays where it is when one more is plugged in', () => {
    const open = vi.fn(), guest = fakeWindow()
    guestToNewScreen(as(guest), false, open); expect(guest.close).not.toHaveBeenCalled(); expect(open).not.toHaveBeenCalled()
  })
  it('a staff window that is closed or not there is left alone', () => {
    const guest = fakeWindow(), staff = fakeWindow(); staff.gone()
    guestInFront(as(guest), () => as(staff), true); guest.press('Escape'); expect(staff.focus).not.toHaveBeenCalled()
    guestInFront(as(fakeWindow()), () => undefined, false); expect(() => vi.advanceTimersByTime(1000)).not.toThrow()
  })
})
