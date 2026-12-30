import { randomBytes } from 'node:crypto'

/** 31 characters that cannot be mistaken for each other when read aloud or typed: no I, L, O, 0 or 1 */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

/** a random code of `len` characters, every character equally likely */
export function randomCode(len: number): string {
  let out = ''
  while (out.length < len) {
    for (const b of randomBytes(len * 2)) {
      if (b >= 248) continue   // 248 = 8 x 31: drop the top values so no character is favoured
      out += ALPHABET[b % 31]
      if (out.length === len) break
    }
  }
  return out
}

/** row ids: a short prefix that says what the row is, then 20 random characters */
export const newId = (prefix: string): string => `${prefix}_${randomCode(20).toLowerCase()}`

/** what staff and guests read out: 7K4Q-9XWD */
export const newOrderNumber = (): string => { const s = randomCode(8); return `${s.slice(0, 4)}-${s.slice(4)}` }

/** the secret in a guest's order link */
export const newOrderToken = (): string => randomCode(32).toLowerCase()

/** what the QR code on a ticket carries */
export const newTicketCode = (): string => randomCode(16)

export const newVoucherCode = (): string => { const s = randomCode(12); return `GIFT-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}` }

/** a sign-in key for a booth computer or a kiosk; shown once */
export const newDeviceToken = (): string => `isd_${randomCode(40).toLowerCase()}`

/** codes as people type them: upper case, no spaces */
export const tidyCode = (s: string): string => s.trim().toUpperCase().replace(/\s+/g, '')

/**
 * a gift voucher code however it was typed: small letters, spaces for dashes, no dashes at all, or without the word GIFT.
 * Anything that is not one of our own codes is only tidied, so a code brought in from elsewhere still matches as written.
 */
export const voucherCodeFrom = (s: string): string => {
  const bare = s.toUpperCase().replace(/[^A-Z0-9]/g, '')
  const body = /^GIFT[A-Z0-9]{12}$/.test(bare) ? bare.slice(4) : /^[A-Z0-9]{12}$/.test(bare) ? bare : null
  return body ? `GIFT-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8)}` : tidyCode(s)
}
