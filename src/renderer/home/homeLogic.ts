// imagination station's home screen: the parts of it that are plain decisions, kept apart from the screen so they can be tested.
import { ticketsAddress } from '../../shared/tickets'
import type { VenueSettings } from '../../shared/types'

/**
 * Does the app open on the home screen? Never in the web demo, never when the address forces a mode (?mode=, #/kiosk, #/staff),
 * never on the guest screen: those start exactly as they always have. `resumed`: the booth was already chosen in this window,
 * so a reload in the middle of the day comes back to the booth and not to the home screen.
 * `selfServe`: a booth left alone with guests always opens on the booth, whatever "start on" says, so that a restart or an
 * update never puts the home screen in front of a guest. Staff still reach it from admin, behind the PIN.
 */
export function startsOnHome(o: { demo: boolean; forced: boolean; display: boolean; selfServe?: boolean; startOn?: string | null; resumed?: boolean }): boolean {
  if (o.demo || o.forced || o.display || o.resumed || o.selfServe) return false
  return o.startOn !== 'booth'
}

/** where the window remembers that the booth was chosen (sessionStorage: gone when the app is closed, so the next start is the home screen again) */
export const SUITE_AT = 'imagine.suite.at'

export type HomeTileId = 'booth' | 'tickets'
export interface HomeTile {
  id: HomeTileId
  /** the key that opens it */
  key: string
  title: string
  /** the second line: for the booth, the way it runs today */
  line: string
  /** only when it cannot be opened yet: where to set it up */
  more?: string
  /** false: choosing it opens nothing. the tile says what is missing and where to add it */
  ready: boolean
}

/** The two tiles, in the order of their keys. Tickets needs only the address to open: staff sign in on the tickets page itself. */
export function homeTiles(s?: Pick<VenueSettings, 'mode' | 'tickets'> | null): HomeTile[] {
  const a = ticketsAddress(s?.tickets?.url)
  const tickets: HomeTile = a.ok
    ? { id: 'tickets', key: '2', title: 'tickets', line: 'sell, scan and look up tickets', ready: true }
    : a.reason === 'empty'
      ? { id: 'tickets', key: '2', title: 'tickets', line: 'not set up yet', more: 'add the tickets address in admin, settings.', ready: false }
      : { id: 'tickets', key: '2', title: 'tickets', line: 'the tickets address can’t be used', more: 'change it in admin, settings.', ready: false }
  return [
    { id: 'booth', key: '1', title: 'photo booth', line: s?.mode === 'kiosk' ? 'self-serve booth' : 'staff console', ready: true },
    tickets
  ]
}

export type HomeKeyAction = { type: 'open'; index: number } | { type: 'focus'; index: number }
/**
 * What a key does on the home screen. `focus` is the tile that has the focus now, -1 when none has.
 * 1 and 2 open a tile, the arrow keys move the focus (the first press lands on the first tile, and it stops at either end),
 * enter opens the tile in focus. Everything else is left alone, so tab, space and the admin button work as on any page.
 */
export function homeKey(key: string, focus: number, count = 2): HomeKeyAction | null {
  if (/^[1-9]$/.test(key)) { const i = Number(key) - 1; return i < count ? { type: 'open', index: i } : null }
  const has = Number.isInteger(focus) && focus >= 0 && focus < count
  if (count <= 0) return null
  if (key === 'ArrowRight' || key === 'ArrowDown') return { type: 'focus', index: has ? Math.min(count - 1, focus + 1) : 0 }
  if (key === 'ArrowLeft' || key === 'ArrowUp') return { type: 'focus', index: has ? Math.max(0, focus - 1) : 0 }
  if (key === 'Enter') return has ? { type: 'open', index: focus } : null
  return null
}
