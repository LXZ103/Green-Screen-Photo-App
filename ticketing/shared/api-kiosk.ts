// Shapes for the self-serve kiosk: setting one up, and what a kiosk asks about itself.
// A kiosk buys tickets with the guest shapes in api.ts; its key on those requests is what makes them kiosk sales.

export interface KioskDeviceInput {
  /** what staff call this screen: "foyer left" */
  name: string
  /** the run it sells tickets for */
  run_id: string
}

/** the key is handed over once, to the screen that becomes the kiosk. It is never shown to a person and never stored by the server. */
export interface KioskDeviceCreated { id: string; token: string }

/** the exhibition a kiosk sells, with the door's rules it needs to say "go in now" and "last entry" truthfully */
export interface KioskRun {
  slug: string
  name: string
  /** a show can be in several: this kiosk sells for this one */
  city: string
  /** how many minutes before an entry time the door starts letting people in */
  early_minutes: number
  /** the last entry of a day is this many minutes before closing */
  last_entry_minutes: number
  /** how far apart entry times are */
  slot_minutes: number
}

export interface KioskMe {
  id: string
  name: string
  /** null when there is nothing for this kiosk to sell: the run is gone or not yet shown to guests */
  run: KioskRun | null
  /** true while payments are pretend */
  practice: boolean
  hold_minutes: number
  /** the server's clock, so countdowns are right even when the screen's own clock is not */
  now: string
}
