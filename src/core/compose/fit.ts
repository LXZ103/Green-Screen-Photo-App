// Where the people are in the camera frame, and where that puts them in the photo.
// The live preview and the finished picture both use placeSubject, so what staff see is what prints.
import type { RGBAImage } from '../keying/chromaKey'

/** the group's outline in the camera frame, as fractions 0..1 */
export interface SubjectBox { x0: number; y0: number; x1: number; y1: number }
export interface Anchor { x: number; y: number; scale: number }
export interface Placement { left: number; top: number; w: number; h: number }

const GRID = 120

/** Outline of everyone in a keyed picture. Specks and small leftovers are ignored. undefined = nobody, or nothing was removed. */
export function subjectBox(img: RGBAImage): SubjectBox | undefined {
  const { data, width, height } = img
  const k = Math.min(1, GRID / Math.max(width, height))
  const gw = Math.max(1, Math.round(width * k)), gh = Math.max(1, Math.round(height * k))
  const on = new Uint8Array(gw * gh)
  const P = 3 // sample points per cell side
  let solid = 0
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    let a = 0
    for (let j = 0; j < P; j++) for (let i = 0; i < P; i++) {
      const x = Math.min(width - 1, Math.floor((gx + (i + 0.5) / P) * width / gw)), y = Math.min(height - 1, Math.floor((gy + (j + 0.5) / P) * height / gh))
      a += data[(y * width + x) * 4 + 3]
    }
    if (a > 127 * P * P) { on[gy * gw + gx] = 1; solid++ }
  }
  if (!solid || solid > gw * gh * 0.93) return undefined
  // connected groups of cells
  const parts: { n: number; x0: number; y0: number; x1: number; y1: number }[] = []
  const stack: number[] = []
  for (let s = 0; s < on.length; s++) {
    if (on[s] !== 1) continue
    const p = { n: 0, x0: gw, y0: gh, x1: 0, y1: 0 }
    on[s] = 2; stack.push(s)
    while (stack.length) {
      const c = stack.pop()!, x = c % gw, y = (c - x) / gw
      p.n++; if (x < p.x0) p.x0 = x; if (x > p.x1) p.x1 = x; if (y < p.y0) p.y0 = y; if (y > p.y1) p.y1 = y
      if (x > 0 && on[c - 1] === 1) { on[c - 1] = 2; stack.push(c - 1) }
      if (x < gw - 1 && on[c + 1] === 1) { on[c + 1] = 2; stack.push(c + 1) }
      if (y > 0 && on[c - gw] === 1) { on[c - gw] = 2; stack.push(c - gw) }
      if (y < gh - 1 && on[c + gw] === 1) { on[c + gw] = 2; stack.push(c + gw) }
    }
    parts.push(p)
  }
  const biggest = Math.max(...parts.map(p => p.n))
  if (biggest < gw * gh * 0.004) return undefined
  const keep = parts.filter(p => p.n >= biggest * 0.06)
  const b = keep.reduce((a, p) => ({ n: 0, x0: Math.min(a.x0, p.x0), y0: Math.min(a.y0, p.y0), x1: Math.max(a.x1, p.x1), y1: Math.max(a.y1, p.y1) }))
  return { x0: b.x0 / gw, y0: b.y0 / gh, x1: (b.x1 + 1) / gw, y1: (b.y1 + 1) / gh }
}

/** how close to the frame's edge counts as cut off by it */
export const EDGE = 0.012
export const cutBy = (b: SubjectBox) => ({ left: b.x0 < EDGE, right: b.x1 > 1 - EDGE, top: b.y0 < EDGE, bottom: b.y1 > 1 - EDGE * 1.6 })

const SIDE = 0.03      // free space kept at the photo's left and right
const BODY = 0.86      // a group this tall in the camera frame is drawn exactly as the backdrop was set up
const MAX_UP = 1.25    // never blow a distant group up further than this (it would print soft)
const LIFT = 0.12      // free floor under the feet that is taken out; a bigger gap is somebody jumping

/**
 * The rectangle the whole camera frame is drawn into on a W x H photo.
 * Without a box: the backdrop's anchor alone. With one, the group is centred on the anchor, kept a similar size wherever they
 * stood, made to fit between the photo's edges, and stands on the ground line (or runs out of the bottom when their legs are cut).
 */
export function placeSubject(anchor: Anchor, fw: number, fh: number, W: number, H: number, box?: SubjectBox): Placement {
  const h0 = Math.max(1, anchor.scale * H), w0 = h0 * (fw / fh)
  if (!box) return { left: anchor.x * W - w0 / 2, top: anchor.y * H - h0, w: w0, h: h0 }
  const cut = cutBy(box), bw = Math.max(0.01, box.x1 - box.x0), bh = Math.max(0.01, box.y1 - box.y0)
  const ground = cut.bottom ? Math.max(H, anchor.y * H) : anchor.y * H
  const lift = cut.bottom ? 0 : Math.min(1 - box.y1, LIFT)
  let k = Math.min(MAX_UP, Math.max(0.9, BODY / bh))
  k = Math.min(k, (ground - 0.03 * H) / ((1 - lift - box.y0) * h0)) // heads stay in the picture
  k = Math.min(k, (1 - 2 * SIDE) * W / (bw * w0))                   // so does everybody at the ends
  k = Math.max(k, 0.4)
  if (cut.left && cut.right) k = Math.max(k, W / w0)
  const w = w0 * k, h = h0 * k
  let left = anchor.x * W - (box.x0 + box.x1) / 2 * w
  const l = left + box.x0 * w, r = left + box.x1 * w, lo = SIDE * W, hi = W - lo
  if (r - l <= hi - lo) { if (l < lo) left += lo - l; else if (r > hi) left -= r - hi }
  // where the camera itself cut somebody off, that straight cut stays outside the photo
  if (cut.left && cut.right) left = (W - w) / 2
  else if (cut.left) left = Math.min(left, 0)
  else if (cut.right) left = Math.max(left, W - w)
  return { left, top: ground - h * (1 - lift), w, h }
}
