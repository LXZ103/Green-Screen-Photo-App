import type { RGBAImage } from '../keying/chromaKey'

export interface Trim { left: number; right: number; top: number; bottom: number }

/**
 * Find the artwork inside a print-ready file, as fractions to trim off each edge, or null when the image is
 * already edge-to-edge. Handles the two things exhibit files usually carry:
 *  1. printer's crop marks: short thin lines in the margin, in line with the trim edges (left+right marks
 *     on the same row give a horizontal trim line, top+bottom marks on the same column a vertical one);
 *  2. a plain margin around a solid panel (no marks).
 * Artwork that merely sits on a white page (lots of white around a small motif) is left alone.
 */
export function detectTrim(img: RGBAImage): Trim | null {
  const { data, width: W, height: H } = img
  if (W < 32 || H < 32) return null
  // border colour = mean of the four corner patches; they must agree, else there is no uniform margin
  const corner = (cx: number, cy: number) => {
    let r = 0, g = 0, b = 0, n = 0
    for (let y = cy; y < cy + 4; y++) for (let x = cx; x < cx + 4; x++) { const i = (y * W + x) * 4; r += data[i]; g += data[i + 1]; b += data[i + 2]; n++ }
    return [r / n, g / n, b / n]
  }
  const cs = [corner(0, 0), corner(W - 4, 0), corner(0, H - 4), corner(W - 4, H - 4)]
  const bg = [0, 1, 2].map(c => cs.reduce((a, v) => a + v[c], 0) / 4)
  if (cs.some(v => Math.max(...v.map((x, c) => Math.abs(x - bg[c]))) > 40)) return null

  const ink = new Uint8Array(W * H)
  for (let p = 0, i = 0; p < W * H; p++, i += 4) {
    ink[p] = Math.max(Math.abs(data[i] - bg[0]), Math.abs(data[i + 1] - bg[1]), Math.abs(data[i + 2] - bg[2])) > 64 ? 1 : 0
  }
  const inset = 0.003 // step just inside the detected edge so no hairline of mark or margin survives resampling
  const finish = (l: number, r: number, t: number, b: number): Trim | null => {
    const out = { left: Math.min(0.45, l / W + inset), right: Math.min(0.45, r / W + inset), top: Math.min(0.45, t / H + inset), bottom: Math.min(0.45, b / H + inset) }
    return out.left + out.right + out.top + out.bottom > 0.02 ? out : null
  }
  return fromCropMarks(ink, W, H, finish) ?? fromMargin(ink, W, H, finish)
}

type Finish = (l: number, r: number, t: number, b: number) => Trim | null

/** Lines (row y or column x) on which thin short marks sit in BOTH outer bands. */
function markLines(ink: Uint8Array, W: number, H: number, horizontal: boolean): number[] {
  const len = horizontal ? W : H, across = horizontal ? H : W
  const at = (i: number, j: number) => (horizontal ? ink[j * W + i] : ink[i * W + j]) // i along the line, j across
  const band = len * 0.25, minRun = Math.max(6, len * 0.008), maxRun = len * 0.2
  const lines: { j: number; lo: boolean; hi: boolean }[] = []
  for (let j = 5; j < across - 5; j++) {
    let lo = false, hi = false
    // a thin pixel: ink here, clear 5px to either side across the line
    const thin = (k: number) => at(k, j) && !at(k, j - 5) && !at(k, j + 5)
    for (let i = 0; i < len;) {
      if (!at(i, j)) { i++; continue }
      const s = i; while (i < len && at(i, j)) i++
      const e = i - 1
      // Measure only the thin part at the run's outer end: marks often run on into a bleed (dark artwork past
      // the trim line), where they merge with the artwork and are no longer thin.
      if (s < band) { let k = s; while (k <= e && thin(k)) k++; const n = k - s; if (n >= minRun && n <= maxRun) lo = true }
      if (e > len - band) { let k = e; while (k >= s && thin(k)) k--; const n = e - k; if (n >= minRun && n <= maxRun) hi = true }
    }
    if (lo || hi) {
      const prev = lines[lines.length - 1]
      if (prev && j - prev.j <= 3) { prev.lo ||= lo; prev.hi ||= hi } else lines.push({ j, lo, hi })
    }
  }
  return lines.filter(l => l.lo && l.hi).map(l => l.j)
}

function fromCropMarks(ink: Uint8Array, W: number, H: number, finish: Finish): Trim | null {
  const rows = markLines(ink, W, H, true), cols = markLines(ink, W, H, false)
  const top = rows.filter(y => y < H / 2), bottom = rows.filter(y => y > H / 2)
  const left = cols.filter(x => x < W / 2), right = cols.filter(x => x > W / 2)
  if (!top.length || !bottom.length || !left.length || !right.length) return null
  // marks are 1-3px thick: trim to their far side
  const t = Math.max(...top) + 2, b = H - Math.min(...bottom) + 2, l = Math.max(...left) + 2, r = W - Math.min(...right) + 2
  if ((W - l - r) < W * 0.3 || (H - t - b) < H * 0.3) return null
  return finish(l, r, t, b)
}

function fromMargin(ink: Uint8Array, W: number, H: number, finish: Finish): Trim | null {
  const rowF = new Float32Array(H), colF = new Float32Array(W)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (ink[y * W + x]) { rowF[y]++; colF[x]++ }
  for (let y = 0; y < H; y++) rowF[y] /= W
  for (let x = 0; x < W; x++) colF[x] /= H
  const first = (f: Float32Array) => f.findIndex(v => v > 0.5)
  const last = (f: Float32Array) => { for (let i = f.length - 1; i >= 0; i--) if (f[i] > 0.5) return i; return -1 }
  const t = first(rowF), b = last(rowF), l = first(colF), r = last(colF)
  if (t < 0 || l < 0 || b - t < H * 0.4 || r - l < W * 0.4) return null
  // the margin must be (nearly) empty: a solid panel on a plain page, not artwork that bleeds off
  const quiet = (f: Float32Array, a: number, z: number) => { for (let i = a; i < z; i++) if (f[i] > 0.1) return false; return true }
  if (!quiet(rowF, 0, t) || !quiet(rowF, b + 1, H) || !quiet(colF, 0, l) || !quiet(colF, r + 1, W)) return null
  return finish(l, W - 1 - r, t, H - 1 - b)
}
