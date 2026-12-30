// Shapes for the door: the screen staff hold at the entrance, and the routes under /api/door/.
// Scanning itself speaks ScanInput and ScanResult from api-staff.ts.
import type { Access, L, OrderView } from './api'
import type { ScanTicket } from './api-staff'

/** people: how many hold a ticket, and how many of them have gone in */
export interface DoorCount { booked: number; inside: number }
/** one entry time, "14:30" on the venue's clock */
export interface DoorSlot extends DoorCount { time: string }

/** one line of the door's own log: every scan, whether it let someone in or not */
export interface DoorScan {
  id: string
  /** the exact moment, and the same moment as the venue's own date and clock time */
  at: string; date: string; time: string
  /**
   * admitted · admitted_wrong_day, admitted_early, admitted_late (let in anyway) · wrong_day, early, late (staff were asked)
   * already_used, void, not_found, order_code, wrong_exhibition (refused) · undone
   */
  result: string
  /** what was read, only when it was not one of our tickets */
  code: string | null
  ticket_id: string | null
  label: L | null
  admits: number | null
  order_number: string | null
  /** the ticket as it is now: a scan can only be undone while the ticket is still used */
  ticket_status: ScanTicket['status'] | null
  /** who scanned */
  staff: string | null
}

/** what the door needs to see for one day at one run */
export interface DoorBoard {
  run_id: string
  /** the day shown, and today at the venue */
  date: string; today: string
  /** the server's own time now: the exact moment, and the venue's clock ("14:05") */
  at: string; clock: string
  slot_minutes: number
  /** every entry time of the day; booked = people with a ticket for it that is not cancelled, inside = those whose ticket is used */
  slots: DoorSlot[]
  /** day tickets for this date; null when the run has none */
  day: DoorCount | null
  /** people let in this day on open tickets, which belong to no date; null when the run has none */
  open: { inside: number } | null
  /** people let in this day on a ticket for another day, because staff said so */
  other: { inside: number }
  /** inside = everyone let in on this date, whatever their ticket · booked = everyone with a ticket for this date, and whoever came in on an open one or one for another day */
  total: DoorCount
  /** the entry time going on now; before the first one, the next; after the last one, the last. null on other days. */
  current: { time: string; state: 'now' | 'next' | 'last' } | null
  /** the last 25 scans at this run, newest first */
  scans: DoorScan[]
}

/** an order found for a guest with no code to show; number and status are null for a partner's ticket, which has no order */
export interface DoorFoundOrder {
  id: string | null
  number: string | null
  status: OrderView['status'] | null
  buyer_name: string | null
  /** enough of the email to tell two guests apart, never all of it: "g•••@example.com" */
  email_hint: string | null
  access: Access | null
  visit_date: string | null
  visit_time: string | null
  tickets: ScanTicket[]
}
export interface DoorFind {
  orders: DoorFoundOrder[]
  /** there were more than the 20 shown: ask for something narrower */
  more: boolean
}

export interface DoorUndoInput { ticket_id: string }
export interface DoorUndone { ticket: ScanTicket }
