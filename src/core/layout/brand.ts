import type { RGBAImage } from '../keying/chromaKey'

export type RGB = [number, number, number]

/** The imagine logo is one colour, except the second i: that is only a red dot with a small red dash. Both sit alone in this slice of the width. */
export const LOGO_ACCENT: readonly [number, number] = [491 / 792, 531 / 792]

/** '#b80021' or '#b02' -> [184, 0, 33]; anything else -> fallback */
export function hexRgb(hex: string | undefined, fallback: RGB): RGB {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex?.trim() ?? '')
  if (!m) return fallback
  const h = m[1].length === 3 ? [...m[1]].map(c => c + c).join('') : m[1]
  return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)) as RGB
}
export const isDark = ([r, g, b]: RGB): boolean => 0.299 * r + 0.587 * g + 0.114 * b < 128

/** the imagine logo in any ink colour, with its red dot and dash */
export function tintLogo(logo: RGBAImage, ink: RGB, accent: RGB): RGBAImage {
  const data = new Uint8ClampedArray(logo.data)
  const a = LOGO_ACCENT[0] * logo.width, b = LOGO_ACCENT[1] * logo.width
  for (let y = 0; y < logo.height; y++) for (let x = 0; x < logo.width; x++) {
    const i = (y * logo.width + x) * 4, c = x >= a && x < b ? accent : ink
    data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]
  }
  return { data, width: logo.width, height: logo.height }
}
