/**
 * What a scanner or a person gives us, turned into the code itself:
 * a bare code, a code with spaces, or a whole link such as https://…/t/ABCD (the last part of the path is the code).
 */
export function codeFromScan(input: string): string {
  let s = input.trim()
  if (s.includes('/')) {
    s = s.split(/[?#]/)[0].replace(/\/+$/, '')
    s = s.slice(s.lastIndexOf('/') + 1)
  }
  return s.replace(/\s+/g, '').toUpperCase()
}

/** order numbers are written 7K4Q-9XWD; people leave the dash out */
export const orderNumberFrom = (code: string): string | null => {
  const s = code.replace(/-/g, '')
  return /^[A-Z0-9]{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4)}` : null
}
