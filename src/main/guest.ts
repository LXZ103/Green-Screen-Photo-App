// Who is in front once the guest screen is open. Kept apart from index.ts, which starts the app when it is loaded, so this can be tested.
import type { BrowserWindow } from 'electron'

/**
 * With a second screen the staff window takes the keyboard back. With only one that would cover the guest screen at once, so there it
 * stays in front until the attendant comes back: escape, a click on the staff window, or closing it.
 */
export function guestInFront(guest: BrowserWindow, staff: () => BrowserWindow | undefined, oneScreen: boolean): void {
  const back = () => { const s = staff(); if (s && !s.isDestroyed()) s.focus() }
  guest.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return
    if (input.key === 'F11') { e.preventDefault(); guest.setFullScreen(!guest.isFullScreen()) }
    if (input.key !== 'Escape') return
    if (guest.isFullScreen()) { e.preventDefault(); guest.setFullScreen(false) }
    else if (oneScreen) { e.preventDefault(); back() }
  })
  if (!oneScreen) setTimeout(back, 400)
}

/** A second screen was plugged in. A guest screen that had to share the only one closes first, so that `open` can put it on the new one. */
export function guestToNewScreen(guest: BrowserWindow | undefined, shared: boolean, open: (wasOpen: boolean) => void): void {
  if (!guest || guest.isDestroyed()) open(false)
  else if (shared) { guest.once('closed', () => open(true)); guest.close() }
}
