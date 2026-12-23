import type { LayoutWindow } from '../../shared/types'
import type { RGBAImage } from '../keying/chromaKey'

/** Find the see-through windows of a designer's print artwork (a PNG as big as the sheet): that is where the photos go. */
export function detectWindows(t: RGBAImage, max = 8): LayoutWindow[] {
  const k = Math.min(1, 260 / Math.max(t.width, t.height))
  const gw = Math.max(1, Math.round(t.width * k)), gh = Math.max(1, Math.round(t.height * k))
  const open = new Uint8Array(gw * gh)
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const sx = Math.min(t.width - 1, Math.floor((x + 0.5) * t.width / gw)), sy = Math.min(t.height - 1, Math.floor((y + 0.5) * t.height / gh))
    if (t.data[(sy * t.width + sx) * 4 + 3] < 48) open[y * gw + x] = 1
  }
  const out: LayoutWindow[] = [], stack: number[] = []
  for (let s = 0; s < open.length; s++) {
    if (open[s] !== 1) continue
    let n = 0, x0 = gw, x1 = 0, y0 = gh, y1 = 0
    open[s] = 2; stack.push(s)
    while (stack.length) {
      const c = stack.pop()!, x = c % gw, y = (c - x) / gw
      n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y
      for (const [d, ok] of [[-1, x > 0], [1, x < gw - 1], [-gw, y > 0], [gw, y < gh - 1]] as const) if (ok && open[c + d] === 1) { open[c + d] = 2; stack.push(c + d) }
    }
    if (n < gw * gh * 0.012 || n < (x1 - x0 + 1) * (y1 - y0 + 1) * 0.35) continue // specks and see-through swirls are decoration
    // a little larger than the hole, so the photo always reaches under the artwork's edge
    const p = 1.2, a = Math.max(0, (x0 - p) / gw), b = Math.max(0, (y0 - p) / gh)
    const r = (v: number) => Math.round(v * 1e4) / 1e4
    out.push({ x: r(a), y: r(b), w: r(Math.min(1, (x1 + 1 + p) / gw) - a), h: r(Math.min(1, (y1 + 1 + p) / gh) - b) })
  }
  // reading order: rows from the top, then left to right
  return out.sort((a, b) => (Math.abs(a.y + a.h / 2 - b.y - b.h / 2) > 0.08 ? a.y - b.y : a.x - b.x)).slice(0, max)
}
