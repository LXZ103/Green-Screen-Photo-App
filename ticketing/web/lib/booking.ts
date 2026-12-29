/** what both order screens know about a ticket */
interface Ticket { status: 'valid' | 'used' | 'void'; admits: number; visit_date: string | null; visit_time: string | null }

/**
 * The unused tickets that are not for that date and time: the ones a move there takes along. The tickets of one booking can be for different times
 * (one was scanned, the rest were moved, the scan was undone), so a booking can also be moved to its own time. The server counts the same way (moveOrder).
 */
export const elsewhere = <T extends Ticket>(tickets: T[], date: string | null, time: string | null): T[] =>
  tickets.filter(t => t.status === 'valid' && (t.visit_date !== date || t.visit_time !== time))

export const placesOf = (tickets: Ticket[]): number => tickets.reduce((n, t) => n + t.admits, 0)

/** about an order from practice mode, once that is off */
export const onlyPractice = (kind: 'tickets' | 'photos' | 'voucher'): string => 'made in practice mode: nobody paid for this. ' + {
  tickets: 'the door and the photo booth refuse it, and a refund only cancels the tickets.', photos: 'the photo booth refuses it.', voucher: 'the gift voucher cannot be spent.',
}[kind]
