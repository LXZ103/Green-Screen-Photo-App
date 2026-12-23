import type { KeyParams } from '../../shared/types'

export interface RGBAImage { data: Uint8ClampedArray; width: number; height: number }

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Screen key (colour-difference keyer with a measured screen).
//
// Why not "distance from the key colour"? Real green screens are never evenly lit: corners fall off, wrinkles and the guests'
// own shadows darken the cloth. A darker green sits closer to grey/black, so a distance keyer that is tight enough for the
// corners also eats dark hair, navy jackets and black shoes. This keyer works the way broadcast keyers do:
//   1. find the screen pixels with a BRIGHTNESS-FREE test (how saturated toward green they are, not how bright),
//   2. measure the screen colour everywhere (a smooth field filled in behind the guests), so a shadowed corner is compared
//      with the shadowed screen around it,
//   3. alpha from the colour difference (green minus the larger of red/blue) relative to that local screen: this is linear in
//      coverage, so hair and soft edges keep their real transparency,
//   4. unmix: subtract the screen colour that shows through semi-transparent edges (no green fringe), then remove spill
//      (green light bounced onto people) while keeping the colour of green clothing that is not part of the screen.
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

// BT.601 full-range chroma of a colour (kept for callers that show chroma maths).
export function rgbToCbCr(r: number, g: number, b: number): [number, number] {
  return [
    128 - 0.168736 * r - 0.331264 * g + 0.5 * b,
    128 + 0.5 * r - 0.418688 * g - 0.081312 * b,
  ]
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/** Which channel the screen is ("primary": green = 1, blue = 2) and the other two. */
export interface KeyChannels { p: number; a: number; b: number }
export function keyChannels(key: readonly number[]): KeyChannels {
  const [r, g, b] = key
  if (b > g && b - Math.max(r, g) >= 12) return { p: 2, a: 0, b: 1 } // blue screen
  return { p: 1, a: 0, b: 2 }                                            // green screen (default)
}

/** colour difference of the key: primary minus the larger of the other two (0..255) */
export function keyDiff(key: readonly number[], ch = keyChannels(key)): number {
  return key[ch.p] - Math.max(key[ch.a], key[ch.b])
}

/** brightness-free "how green" of the key: difference / primary channel (1 = pure primary, 0 = grey) */
export function keySaturation(key: readonly number[], ch = keyChannels(key)): number {
  return Math.max(0.15, keyDiff(key, ch) / Math.max(1, key[ch.p]))
}

/** Per-pixel "this looks like the screen" test that does not care how brightly the screen is lit. */
export function screenTest(key: readonly number[], leniency = 0.6) {
  const ch = keyChannels(key)
  const minSat = keySaturation(key, ch) * leniency
  return (data: ArrayLike<number>, j: number): boolean => {
    const pv = data[j + ch.p]
    if (pv < 20) return false
    const x = data[j + ch.a], y = data[j + ch.b]
    const d = pv - (x > y ? x : y)
    return d >= 10 && d >= minSat * pv
  }
}

export interface KeyThresholds {
  /** a pixel whose colour difference is below tau x the local screen's is solid subject */
  tau: number
  /** soft alpha below clipLo -> 0 (backdrop noise, wrinkles), above clipHi -> 1 */
  clipLo: number
  clipHi: number
  /** spill removal strength 0..1 */
  spill: number
}

/** The admin sliders -> keyer thresholds. Shared by the CPU keyer and the GLSL live preview. */
export function matteThresholds(p: KeyParams): KeyThresholds {
  const sim = clamp01(Number.isFinite(p.similarity) ? p.similarity : 0.4)
  const sm = clamp01(Number.isFinite(p.smoothness) ? p.smoothness : 0.1)
  return {
    tau: Math.min(0.9, Math.max(0.2, 0.85 - sim * 0.75)),
    clipLo: Math.max(0.02, 0.09 - sm * 0.1),
    clipHi: Math.min(0.99, 0.8 + sm * 0.2),
    spill: Math.min(1, Math.max(0, p.spill) * 2),
  }
}

// ─── small image helpers ─────────────────────────────────────────────────────────────────────────────────────────────────

/** Square-kernel erosion (min filter), separable. radius in whole pixels. */
function erode(a: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return a
  const tmp = new Uint8Array(a.length)
  for (let y = 0; y < h; y++) {
    const row = y * w
    for (let x = 0; x < w; x++) {
      const x0 = x - r < 0 ? 0 : x - r, x1 = x + r >= w ? w - 1 : x + r
      let m = 255
      for (let k = x0; k <= x1; k++) { const v = a[row + k]; if (v < m) m = v }
      tmp[row + x] = m
    }
  }
  const out = new Uint8Array(a.length)
  for (let y = 0; y < h; y++) {
    const y0 = y - r < 0 ? 0 : y - r, y1 = y + r >= h ? h - 1 : y + r
    for (let x = 0; x < w; x++) {
      let m = 255
      for (let k = y0; k <= y1; k++) { const v = tmp[k * w + x]; if (v < m) m = v }
      out[y * w + x] = m
    }
  }
  return out
}

/**
 * Chessboard distance from each set pixel of a mask to the nearest unset one (capped at 255; 0 for unset pixels). Outside
 * the picture counts as set, so the frame edge does not erode. A pixel survives a square erosion of radius r exactly when
 * its distance is > r, so one pass pair gives every erosion radius at once. Two-pass 3x3 chamfer (exact for this metric).
 * With `inv`, the roles swap: the distance from each unset pixel to the nearest set one ("is it within r of the matte").
 */
function chessDist(m: Uint8Array, w: number, h: number, inv = false): Uint8Array {
  const d = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0, i = y * w; x < w; x++, i++) {
      if ((m[i] === 0) !== inv) continue
      let v = 254
      if (x > 0 && d[i - 1] < v) v = d[i - 1]
      if (y > 0) {
        const u = i - w
        if (d[u] < v) v = d[u]
        if (x > 0 && d[u - 1] < v) v = d[u - 1]
        if (x < w - 1 && d[u + 1] < v) v = d[u + 1]
      }
      d[i] = v + 1
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1, i = y * w + x; x >= 0; x--, i--) {
      const cur = d[i]
      if (cur <= 1) continue
      let v = 254
      if (x < w - 1 && d[i + 1] < v) v = d[i + 1]
      if (y < h - 1) {
        const u = i + w
        if (d[u] < v) v = d[u]
        if (x < w - 1 && d[u + 1] < v) v = d[u + 1]
        if (x > 0 && d[u - 1] < v) v = d[u - 1]
      }
      if (v + 1 < cur) d[i] = v + 1
    }
  }
  return d
}

/**
 * Remove tiny opaque islands and fill tiny interior holes (in place). Connected parts (4-connected) are found on runs of
 * equal pixels with union-find, far cheaper than a per-pixel flood fill.
 */
function cleanup(a: Uint8Array, w: number, h: number): void {
  const n = w * h
  const minIsland = Math.max(64, Math.round(n * 0.0004))
  const minHole = Math.max(32, Math.round(n * 0.0001))
  let cap = 4096
  let rs = new Int32Array(cap), re = new Int32Array(cap), rv = new Uint8Array(cap)
  const rowStart = new Int32Array(h + 1)
  let nr = 0
  for (let y = 0; y < h; y++) {
    rowStart[y] = nr
    const row = y * w
    let x = 0
    while (x < w) {
      const v = a[row + x] >= 128 ? 1 : 0
      let e = x + 1
      if (v) { while (e < w && a[row + e] >= 128) e++ } else { while (e < w && a[row + e] < 128) e++ }
      if (nr === cap) {
        cap *= 2
        const s2 = new Int32Array(cap), e2 = new Int32Array(cap), v2 = new Uint8Array(cap)
        s2.set(rs); e2.set(re); v2.set(rv); rs = s2; re = e2; rv = v2
      }
      rs[nr] = x; re[nr] = e; rv[nr] = v; nr++
      x = e
    }
  }
  rowStart[h] = nr
  const parent = new Int32Array(nr)
  for (let k = 0; k < nr; k++) parent[k] = k
  const find = (k: number) => { while (parent[k] !== k) { parent[k] = parent[parent[k]]; k = parent[k] } return k }
  for (let y = 1; y < h; y++) {
    let p = rowStart[y - 1]
    const pEnd = rowStart[y]
    for (let k = rowStart[y]; k < rowStart[y + 1]; k++) {
      while (p < pEnd && re[p] <= rs[k]) p++
      for (let q = p; q < pEnd && rs[q] < re[k]; q++) {
        if (rv[q] !== rv[k]) continue
        const r1 = find(q), r2 = find(k)
        if (r1 !== r2) { if (r1 < r2) parent[r2] = r1; else parent[r1] = r2 }
      }
    }
  }
  const size = new Int32Array(nr), border = new Uint8Array(nr)
  for (let y = 0; y < h; y++) for (let k = rowStart[y]; k < rowStart[y + 1]; k++) {
    const r = find(k)
    size[r] += re[k] - rs[k]
    if (y === 0 || y === h - 1 || rs[k] === 0 || re[k] === w) border[r] = 1
  }
  for (let y = 0; y < h; y++) for (let k = rowStart[y]; k < rowStart[y + 1]; k++) {
    const r = find(k)
    if (rv[k]) { if (size[r] < minIsland) a.fill(0, y * w + rs[k], y * w + re[k]) }
    else if (!border[r] && size[r] < minHole) a.fill(255, y * w + rs[k], y * w + re[k])
  }
}

/**
 * Take away small, see-through leftovers that are nowhere near anybody: the dark fold where the cloth meets the floor, a
 * crease, a shadow in a corner of the screen. People and the things they hold are solid; these are thin and half
 * transparent, and each would show in the print as a grey stroke beside the group (and pull the group off centre).
 * Kept: every part that is solid and of visible size, every large part, and whatever lies close to one of those (wisps of
 * hair, a soft shadow at the feet). Works in place on the finished matte.
 */
export function dropStrays(a: Uint8Array, w: number, h: number, visibleFloor = 48): void {
  const n = w * h, T = 16
  let cap = 4096
  let rs = new Int32Array(cap), re = new Int32Array(cap), ra = new Int32Array(cap)
  const rowStart = new Int32Array(h + 1)
  let nr = 0
  for (let y = 0; y < h; y++) {
    rowStart[y] = nr
    const row = y * w
    for (let x = 0; x < w; x++) {
      if (a[row + x] < T) continue
      let e = x, sum = 0
      while (e < w && a[row + e] >= T) sum += a[row + e++]
      if (nr === cap) {
        cap *= 2
        const s2 = new Int32Array(cap), e2 = new Int32Array(cap), a2 = new Int32Array(cap)
        s2.set(rs); e2.set(re); a2.set(ra); rs = s2; re = e2; ra = a2
      }
      rs[nr] = x; re[nr] = e; ra[nr] = sum; nr++
      x = e
    }
  }
  rowStart[h] = nr
  if (!nr) return
  const parent = new Int32Array(nr)
  for (let k = 0; k < nr; k++) parent[k] = k
  const find = (k: number) => { while (parent[k] !== k) { parent[k] = parent[parent[k]]; k = parent[k] } return k }
  // parts touch when their runs overlap or meet corner to corner (a thin diagonal line stays one part)
  for (let y = 1; y < h; y++) {
    let p = rowStart[y - 1]
    const pEnd = rowStart[y]
    for (let k = rowStart[y]; k < rowStart[y + 1]; k++) {
      while (p < pEnd && re[p] < rs[k]) p++
      for (let q = p; q < pEnd && rs[q] <= re[k]; q++) {
        const r1 = find(q), r2 = find(k)
        if (r1 !== r2) { if (r1 < r2) parent[r2] = r1; else parent[r1] = r2 }
      }
    }
  }
  const size = new Int32Array(nr), sum = new Float64Array(nr)
  const x0 = new Int32Array(nr).fill(w), x1 = new Int32Array(nr), y0 = new Int32Array(nr).fill(h), y1 = new Int32Array(nr)
  for (let y = 0; y < h; y++) for (let k = rowStart[y]; k < rowStart[y + 1]; k++) {
    const r = find(k)
    size[r] += re[k] - rs[k]; sum[r] += ra[k]
    if (rs[k] < x0[r]) x0[r] = rs[k]
    if (re[k] > x1[r]) x1[r] = re[k]
    if (y < y0[r]) y0[r] = y
    y1[r] = y + 1
  }
  const large = n * 0.015, visible = Math.max(visibleFloor, n * 0.0002)
  // 1 = somebody or something real, 0 = a leftover unless it is close to one. A real thing is large, or it is solid and
  // has some body to it: a fold or a seam is a long thin line however dark it is.
  const real = new Uint8Array(nr)
  let doubt = false
  for (let k = 0; k < nr; k++) {
    if (parent[k] !== k) continue
    const long = Math.max(x1[k] - x0[k], y1[k] - y0[k])
    if (size[k] >= large || (size[k] >= visible && sum[k] >= size[k] * 180 && size[k] >= long * long * 0.1)) real[k] = 1; else doubt = true
  }
  if (!doubt) return
  const cell = Math.max(8, Math.round(Math.max(w, h) * 0.02))
  const gw = Math.ceil(w / cell), gh = Math.ceil(h / cell)
  const occupied = new Uint8Array(gw * gh)
  for (let y = 0; y < h; y++) {
    const gy = ((y / cell) | 0) * gw
    for (let k = rowStart[y]; k < rowStart[y + 1]; k++) {
      if (!real[find(k)]) continue
      for (let c = (rs[k] / cell) | 0, c1 = ((re[k] - 1) / cell) | 0; c <= c1; c++) occupied[gy + c] = 1
    }
  }
  const near = new Uint8Array(gw * gh)
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    if (!occupied[y * gw + x]) continue
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy
      if (xx >= 0 && yy >= 0 && xx < gw && yy < gh) near[yy * gw + xx] = 1
    }
  }
  for (let y = 0; y < h; y++) {
    const gy = ((y / cell) | 0) * gw
    for (let k = rowStart[y]; k < rowStart[y + 1]; k++) {
      const r = find(k)
      if (real[r]) continue
      for (let c = (rs[k] / cell) | 0, c1 = ((re[k] - 1) / cell) | 0; c <= c1; c++) if (near[gy + c]) { real[r] = 2; break }
    }
  }
  for (let y = 0; y < h; y++) for (let k = rowStart[y]; k < rowStart[y + 1]; k++) {
    if (!real[find(k)]) a.fill(0, y * w + rs[k], y * w + re[k])
  }
}

/**
 * For the live preview, which cannot afford dropStrays on every frame: given a small copy of the matte (each cell the
 * strongest alpha of the pixels under it), say where the leftovers are that the finished photo will not have.
 * 255 = show, 0 = hide. Hidden cells are grown by one so the soft rim of a stroke goes too, and a place hidden last time
 * (`before`) stays hidden until something real stands there, so a faint fold does not flicker in and out. Nothing is ever
 * hidden on, or right next to, a part that is kept. Undefined when there is nothing to hide.
 */
export function strayMask(a: Uint8Array, w: number, h: number, before?: Uint8Array): Uint8Array | undefined {
  const kept = a.slice()
  // a cell here stands for several pixels of the frame, so "of visible size" starts lower than on the full picture
  dropStrays(kept, w, h, 16)
  const out = new Uint8Array(w * h).fill(255)
  let any = false
  const around = (i: number, hit: (j: number) => void) => {
    const x = i % w, y = (i - x) / w
    for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++) for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) hit(yy * w + xx)
  }
  for (let i = 0; i < kept.length; i++) if (a[i] >= 16 && kept[i] < 16) around(i, j => { if (kept[j] < 16) { out[j] = 0; any = true } })
  if (before && before.length === out.length) {
    const taken = new Uint8Array(w * h)
    for (let i = 0; i < kept.length; i++) if (kept[i] >= 16) around(i, j => { taken[j] = 1 })
    for (let i = 0; i < out.length; i++) if (!before[i] && !taken[i]) { out[i] = 0; any = true }
  }
  return any ? out : undefined
}

/** Zero the matte outside the 'stage' rectangle (everything the camera sees beyond the green screen). */
export function applyStage(a: Uint8Array, w: number, h: number, st: KeyParams['stage']): void {
  if (!st) return
  const c = (v: number) => Math.max(0, Math.min(0.45, Number.isFinite(v) ? v : 0))
  const x0 = Math.round(c(st.left) * w), x1 = w - Math.round(c(st.right) * w)
  const y0 = Math.round(c(st.top) * h), y1 = h - Math.round(c(st.bottom) * h)
  if (x0 === 0 && y0 === 0 && x1 === w && y1 === h) return
  for (let y = 0; y < h; y++) {
    const row = y * w
    if (y < y0 || y >= y1) { a.fill(0, row, row + w); continue }
    if (x0 > 0) a.fill(0, row, row + x0)
    if (x1 < w) a.fill(0, row + x1, row + w)
  }
}

/** Fill invalid cells of a small grid from their neighbours, coarse to fine ("push-pull"). planes are edited in place. */
function pushPull(planes: Float32Array[], wt: Float32Array, gw: number, gh: number): void {
  if (gw <= 1 && gh <= 1) return
  const cw = Math.ceil(gw / 2), chh = Math.ceil(gh / 2)
  const cPlanes = planes.map(() => new Float32Array(cw * chh))
  const cWt = new Float32Array(cw * chh)
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const i = y * gw + x, wv = wt[i]
    if (wv <= 0) continue
    const c = (y >> 1) * cw + (x >> 1)
    cWt[c] += wv
    for (let k = 0; k < planes.length; k++) cPlanes[k][c] += planes[k][i] * wv
  }
  for (let c = 0; c < cWt.length; c++) if (cWt[c] > 0) for (let k = 0; k < planes.length; k++) cPlanes[k][c] /= cWt[c]
  for (let c = 0; c < cWt.length; c++) cWt[c] = Math.min(1, cWt[c])
  pushPull(cPlanes, cWt, cw, chh)
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const i = y * gw + x, wv = Math.min(1, wt[i])
    if (wv >= 1) continue
    const c = (y >> 1) * cw + (x >> 1)
    for (let k = 0; k < planes.length; k++) planes[k][i] = planes[k][i] * wv + cPlanes[k][c] * (1 - wv)
  }
}

/** [1 2 1] blur of a grid plane, in place. */
function smoothGrid(p: Float32Array, gw: number, gh: number, passes = 2): void {
  const t = new Float32Array(p.length)
  for (let s = 0; s < passes; s++) {
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const i = y * gw + x
      t[i] = (p[x > 0 ? i - 1 : i] + 2 * p[i] + p[x < gw - 1 ? i + 1 : i]) * 0.25
    }
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const i = y * gw + x
      p[i] = (t[y > 0 ? i - gw : i] + 2 * t[i] + t[y < gh - 1 ? i + gw : i]) * 0.25
    }
  }
}

/** Bilinear lookup tables mapping full-resolution columns/rows onto a grid with cells of `cs` pixels. */
function lerpTable(len: number, cs: number, cells: number) {
  const i0 = new Int32Array(len), i1 = new Int32Array(len), f = new Float32Array(len)
  for (let x = 0; x < len; x++) {
    let g = (x + 0.5) / cs - 0.5
    if (g < 0) g = 0; else if (g > cells - 1) g = cells - 1
    const a = Math.floor(g)
    i0[x] = a; i1[x] = a + 1 < cells ? a + 1 : a; f[x] = g - a
  }
  return { i0, i1, f }
}

export interface ScreenField {
  /** grid cell size in pixels and grid size */
  cs: number; gw: number; gh: number
  r: Float32Array; g: Float32Array; b: Float32Array
  /** share of the picture that was measured as clean screen (0..1). 0 = no screen found: the key colour is used everywhere */
  found: number
}

/**
 * Measure the screen colour across the whole picture: a coarse grid of the screen's real colour (falloff, wrinkles and
 * shadows included), filled in behind the guests from the screen around them.
 */
export function measureScreen(img: RGBAImage, key: readonly number[]): ScreenField {
  const { data, width: w, height: h } = img
  const cs = Math.max(2, Math.ceil(Math.max(w, h) / 240))
  const gw = Math.ceil(w / cs), gh = Math.ceil(h / cs), gn = gw * gh
  const sr = new Float32Array(gn), sg = new Float32Array(gn), sb = new Float32Array(gn)
  const cnt = new Uint32Array(gn)
  const ch = keyChannels(key)
  const P = ch.p, A = ch.a, B = ch.b
  const minSat = keySaturation(key, ch) * 0.6
  const cellX = new Int32Array(w)
  for (let x = 0; x < w; x++) cellX[x] = (x / cs) | 0
  // cells of 4+ pixels are measured on every other pixel in both directions: still 4+ samples per cell, 4x less work
  const step = cs >= 4 ? 2 : 1
  const seen = new Uint32Array(gn)
  for (let y = 0; y < h; y += step) {
    const crow = ((y / cs) | 0) * gw
    for (let x = 0, j = y * w * 4; x < w; x += step, j += 4 * step) {
      const c = crow + cellX[x]
      seen[c]++
      const pv = data[j + P]
      if (pv < 20) continue
      const av = data[j + A], bv = data[j + B]
      const d = pv - (av > bv ? av : bv)
      if (d < 10 || d < minSat * pv) continue
      cnt[c]++; sr[c] += data[j]; sg[c] += data[j + 1]; sb[c] += data[j + 2]
    }
  }
  // a cell counts only when it is (almost) all screen, and not next to anything that is not: keeps hair and skin out
  const full = new Uint8Array(gn)
  for (let c = 0; c < gn; c++) full[c] = seen[c] > 0 && cnt[c] >= 0.85 * seen[c] ? 1 : 0
  const wt = new Float32Array(gn)
  let valid = 0
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const c = y * gw + x
    if (!full[c]) continue
    let ok = 1
    for (let dy = -1; dy <= 1 && ok; dy++) for (let dx = -1; dx <= 1; dx++) {
      const yy = y + dy, xx = x + dx
      if (yy < 0 || xx < 0 || yy >= gh || xx >= gw) continue
      if (!full[yy * gw + xx]) { ok = 0; break }
    }
    if (!ok) continue
    wt[c] = 1; valid++
    sr[c] /= cnt[c]; sg[c] /= cnt[c]; sb[c] /= cnt[c]
  }
  const found = valid / gn
  if (valid < Math.max(4, gn * 0.01)) {
    sr.fill(key[0]); sg.fill(key[1]); sb.fill(key[2])
    return { cs, gw, gh, r: sr, g: sg, b: sb, found: 0 }
  }
  for (let c = 0; c < gn; c++) if (!wt[c]) { sr[c] = 0; sg[c] = 0; sb[c] = 0 }
  pushPull([sr, sg, sb], wt, gw, gh)
  smoothGrid(sr, gw, gh); smoothGrid(sg, gw, gh); smoothGrid(sb, gw, gh)
  return { cs, gw, gh, r: sr, g: sg, b: sb, found }
}

/** One full-resolution row of a grid plane, interpolated vertically (horizontal interpolation is done per pixel). */
function gridRow(plane: Float32Array, gw: number, rows: ReturnType<typeof lerpTable>, y: number, out: Float32Array): void {
  const r0 = rows.i0[y] * gw, r1 = rows.i1[y] * gw, fy = rows.f[y], gy = 1 - fy
  for (let c = 0; c < gw; c++) out[c] = plane[r0 + c] * gy + plane[r1 + c] * fy
}

/** Key a green (or blue) screen out of `img`. Returns a new RGBA image (straight alpha). Never mutates the input. */
export function chromaKey(img: RGBAImage, p: KeyParams): RGBAImage {
  const { data, width: w, height: h } = img
  const n = w * h
  const key = p.keyColor
  const ch = keyChannels(key)
  const P = ch.p, A = ch.a, B = ch.b
  const dKey = Math.max(20, keyDiff(key, ch))
  const dMin = Math.max(10, dKey * 0.25)
  const th = matteThresholds(p)
  const field = measureScreen(img, key)
  const { cs, gw, gh } = field
  const gn = gw * gh
  const cols = lerpTable(w, cs, gw), rows = lerpTable(h, cs, gh)
  const ci0 = cols.i0, ci1 = cols.i1, cf = cols.f
  // the screen field by role: primary channel and the other two (so the hot loops have no colour branches)
  const fP = P === 1 ? field.g : field.b, fO1 = field.r, fO2 = P === 1 ? field.b : field.g
  // the local screen's colour difference in both forms. The max-form (primary minus the larger other) is the safer test
  // for "is this subject at all"; the average-form (primary minus the mean of the other two) is exactly linear in
  // coverage, so it gives the true transparency of hair and soft edges whatever their colour.
  const gD = new Float32Array(gn), gA = new Float32Array(gn)
  for (let c = 0; c < gn; c++) {
    const s1 = fO1[c], s2 = fO2[c]
    gD[c] = Math.max(dMin, fP[c] - (s1 > s2 ? s1 : s2))
    gA[c] = Math.max(dMin, fP[c] - (s1 + s2) * 0.5)
  }
  const rD = new Float32Array(gw), rA = new Float32Array(gw)
  const scale = Math.max(w, h) / 1600

  // 1) solid matte: colour difference well below the local screen's
  const dI = new Int16Array(n) // each pixel's colour difference (max-form)
  const hard = new Uint8Array(n)
  const tau = th.tau
  for (let y = 0; y < h; y++) {
    gridRow(gD, gw, rows, y, rD)
    for (let x = 0, i = y * w, j = i * 4; x < w; x++, i++, j += 4) {
      const c0 = ci0[x]
      const sd = rD[c0] + (rD[ci1[x]] - rD[c0]) * cf[x]
      const av = data[j + A], bv = data[j + B]
      const d = data[j + P] - (av > bv ? av : bv)
      dI[i] = d
      if (d < tau * sd) hard[i] = 255
    }
  }
  applyStage(hard, w, h, p.stage)
  const hardRaw = hard.slice()
  cleanup(hard, w, h)

  // 2) solid core: inside the subject AND evenly coloured (a shirt, a face). Dense hair is "inside" too, but it is strands
  //    with screen between them (uneven), so it keeps its real transparency instead of being forced solid.
  const rs = Math.max(1, Math.round(2 * scale))
  const qual = new Uint8Array(n)
  for (let y = 0; y < h; y++) {
    const y0 = y - rs < 0 ? y : y - rs, y1 = y + rs >= h ? y : y + rs
    let ready = false
    for (let x = 0, i = y * w; x < w; x++, i++) {
      if (!hard[i]) continue
      if (!hardRaw[i]) { qual[i] = 255; continue }
      if (!ready) { gridRow(gD, gw, rows, y, rD); ready = true }
      const c0 = ci0[x]
      const sd = rD[c0] + (rD[ci1[x]] - rD[c0]) * cf[x]
      if (dI[i] < 0.15 * sd) { qual[i] = 255; continue }
      // evenness from 9 taps spread over the window (a 3x3 grid with rs spacing): as telling as every pixel, far cheaper
      const x0 = x - rs < 0 ? x : x - rs, x1 = x + rs >= w ? x : x + rs
      let m1 = 0, m2 = 0
      for (let t = 0; t < 3; t++) {
        const r = (t === 0 ? y0 : t === 1 ? y : y1) * w
        const v0 = dI[r + x0], v1 = dI[r + x], v2 = dI[r + x1]
        m1 += v0 + v1 + v2; m2 += v0 * v0 + v1 * v1 + v2 * v2
      }
      m1 /= 9; m2 /= 9
      const lim = 0.1 * sd
      if (m2 - m1 * m1 < lim * lim) qual[i] = 255
    }
  }
  // core = qual eroded by rc; deep core = eroded further, well away from every edge, so spill (strongest at the
  // silhouette) does not count as the subject's own colour
  const qd = chessDist(qual, w, h)
  const rc = Math.max(1, Math.round(2 * scale))
  const rDeep = rc + Math.max(1, Math.round(5 * scale))

  // 3) the subject's own colour difference near each edge: how green it really is (green clothes that survived the key keep
  //    their colour when despilling) and its average-form value (the far end of the transparency scale)
  const fgD = new Float32Array(gn), fgN = new Float32Array(gn), fgA = new Float32Array(gn)
  let allA = 0, allN = 0
  for (let y = 0; y < h; y++) {
    const crow = ((y / cs) | 0) * gw
    for (let x = 0, i = y * w; x < w; x++, i++) {
      if (qd[i] <= rDeep) continue
      const c = crow + ((x / cs) | 0), j = i * 4
      const d = dI[i], a = data[j + P] - (data[j + A] + data[j + B]) * 0.5
      fgN[c]++; fgD[c] += d > 0 ? d : 0; fgA[c] += a
      allA += a; allN++
    }
  }
  const sumD = boxGrid(fgD, gw, gh, 3), sumN = boxGrid(fgN, gw, gh, 3), sumA = boxGrid(fgA, gw, gh, 3)
  const fgGreen = new Float32Array(gn), fgAvg = new Float32Array(gn)
  const typical = allN ? allA / allN : 0 // the subject's usual value, for edges with no solid subject nearby
  for (let c = 0; c < gn; c++) {
    fgGreen[c] = sumN[c] > 0 ? sumD[c] / sumN[c] : 0
    fgAvg[c] = sumN[c] > 0 ? sumA[c] / sumN[c] : typical
  }

  // 4) alpha: solid core, plus soft alpha in the edge band (only pixels near the solid matte can be partly transparent:
  //    hair, blur, soft edges)
  const R = Math.min(254, Math.max(4, Math.round(36 * scale)))
  const toHard = chessDist(hard, w, h, true) // distance to the nearest solid pixel
  const alpha = new Uint8Array(n)
  const rFA = new Float32Array(gw), aO1 = new Float32Array(gw), aO2 = new Float32Array(gw)
  const lo = th.clipLo, span = th.clipHi - th.clipLo
  for (let y = 0; y < h; y++) {
    let ready = false, readyO = false
    for (let x = 0, i = y * w, j = i * 4; x < w; x++, i++, j += 4) {
      if (toHard[i] > R) continue
      if (qd[i] > rc || (hard[i] && !hardRaw[i])) { alpha[i] = 255; continue } // core, or a tiny hole the cleanup filled
      if (!ready) { gridRow(gA, gw, rows, y, rA); gridRow(fgAvg, gw, rows, y, rFA); gridRow(gD, gw, rows, y, rD); ready = true }
      const c0 = ci0[x], c1 = ci1[x], fx = cf[x]
      const as = rA[c0] + (rA[c1] - rA[c0]) * fx
      const fa = rFA[c0] + (rFA[c1] - rFA[c0]) * fx
      const fA = fa < as * 0.6 ? fa : as * 0.6
      const den = as - fA > as * 0.3 ? as - fA : as * 0.3
      const ai = data[j + P] - (data[j + A] + data[j + B]) * 0.5
      let v = ((as - ai) / den - lo) / span
      // the max-form difference says the same for neutral subjects (hair, skin, dark clothes) but sees through less on
      // yellow-green and cyan ones (a lime lanyard, a hi-vis vest, a teal top), which the average form half keys out
      // (only where the two other channels are far apart compared with the screen's: a mix of the screen with a neutral
      // or warm subject keeps them close, so hair edges are untouched)
      if (v < 1) {
        if (!readyO) { gridRow(fO1, gw, rows, y, aO1); gridRow(fO2, gw, rows, y, aO2); readyO = true }
        const so = (aO1[c0] + (aO1[c1] - aO1[c0]) * fx) - (aO2[c0] + (aO2[c1] - aO2[c0]) * fx)
        const po = data[j + A] - data[j + B]
        const asym = (po > 0 ? po : -po) - (so > 0 ? so : -so)
        if (asym > 25) {
          const sd = rD[c0] + (rD[c1] - rD[c0]) * fx
          const vm = (1 - dI[i] / sd - lo) / span
          if (vm > v) { const wv = asym >= 60 ? 1 : (asym - 25) / 35; v += (vm - v) * wv }
        }
      }
      v = v < 0 ? 0 : v > 1 ? 1 : v
      alpha[i] = (v * 255 + 0.5) | 0
    }
  }
  applyStage(alpha, w, h, p.stage)
  dropStrays(alpha, w, h)

  // optional choke (admin "edge shrink")
  let a: Uint8Array = alpha
  const shrink = Math.max(0, Math.min(4, Number.isFinite(p.edgeShrink) ? p.edgeShrink : 0))
  const rInt = Math.floor(shrink), frac = shrink - rInt
  if (shrink > 0) {
    const e1 = erode(a, w, h, rInt)
    if (frac > 0.01) {
      const e2 = erode(a, w, h, rInt + 1)
      const mixed = new Uint8Array(n)
      for (let i = 0; i < n; i++) mixed[i] = e1[i] + (e2[i] - e1[i]) * frac
      a = mixed
    } else a = e1
  }

  // 5) colour: unmix the screen showing through semi-transparent edges, then remove spill
  const out = new Uint8ClampedArray(data)
  const k = th.spill
  const rFG = new Float32Array(gw), rP = new Float32Array(gw), rO1 = new Float32Array(gw), rO2 = new Float32Array(gw)
  const px = [0, 0, 0]
  for (let y = 0; y < h; y++) {
    let readyS = false, readyG = false
    for (let x = 0, i = y * w, j = i * 4; x < w; x++, i++, j += 4) {
      const al = a[i]
      out[j + 3] = al
      if (al === 0) continue
      const c0 = ci0[x], c1 = ci1[x], fx = cf[x]
      if (al < 255) {
        // observed = t * subject + (1 - t) * screen  ->  subject = (observed - (1 - t) * screen) / t
        // (t is floored so near-invisible pixels cannot blow up; their colour hardly matters)
        if (!readyS) { gridRow(fP, gw, rows, y, rP); gridRow(fO1, gw, rows, y, rO1); gridRow(fO2, gw, rows, y, rO2); readyS = true }
        const t = al / 255, u = 1 - t, tt = t > 0.15 ? t : 0.15
        px[P] = (data[j + P] - u * (rP[c0] + (rP[c1] - rP[c0]) * fx)) / tt
        px[A] = (data[j + A] - u * (rO1[c0] + (rO1[c1] - rO1[c0]) * fx)) / tt
        px[B] = (data[j + B] - u * (rO2[c0] + (rO2[c1] - rO2[c0]) * fx)) / tt
      } else { px[0] = data[j]; px[1] = data[j + 1]; px[2] = data[j + 2] }
      if (k > 0) {
        const pa = px[A], pb = px[B]
        const dd = px[P] - (pa > pb ? pa : pb)
        if (dd > 0) {
          if (!readyG) { gridRow(fgGreen, gw, rows, y, rFG); gridRow(gD, gw, rows, y, rD); readyG = true }
          // clearly green clothing (well above spill levels) keeps its own greenness; anything less is treated as spill
          const g = rFG[c0] + (rFG[c1] - rFG[c0]) * fx
          let allow = g <= 18 ? 0 : g >= 32 ? g : g * ((g - 18) / 14)
          const cap = (rD[c0] + (rD[c1] - rD[c0]) * fx) * 0.6
          if (allow > cap) allow = cap
          const excess = dd - allow
          if (excess > 0) {
            const cut = excess * k
            px[P] -= cut
            // give back some of the light so despilled edges do not turn grey or magenta
            px[A] += cut * 0.22; px[B] += cut * 0.22
          }
        }
      }
      out[j] = px[0]; out[j + 1] = px[1]; out[j + 2] = px[2]
    }
  }
  colourFromInside(out, a, qd, toHard, w, h, scale, colourBlur(data, dI, hard, w, h))
  return { data: out, width: w, height: h }
}

/** how much tighter a soft edge next to a solid part is made, and how far it moves in (measured against drawn people with exact edges) */
export const CRISP_GAIN = 1.5, CRISP_IN = 0.12

/**
 * How much blurrier the picture's colour is than its brightness, 0..1, measured along the outline: about 1 for webcams and
 * video dongles (colour at half resolution), 0 for a big camera photo scaled down, or where the outline itself is soft.
 */
function colourBlur(data: ArrayLike<number>, dI: Int16Array, hard: Uint8Array, w: number, h: number): number {
  let sc = 0, sy = 0, m = 0
  const step = Math.max(1, Math.floor(h / 540))
  const Y = (j: number) => 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2]
  for (let y = 0; y < h; y += step) for (let x = 3, i = y * w + 3; x < w - 4; x++, i++) {
    if (hard[i] === hard[i + 1]) continue
    const c = Math.abs(dI[i + 3] - dI[i - 3]); if (c < 40) continue
    const j = i * 4, l = Math.abs(Y(j + 12) - Y(j - 12)); if (l < 30) continue
    sc += Math.min(1, Math.abs(dI[i + 1] - dI[i - 1]) / c); sy += Math.min(1, Math.abs(Y(j + 4) - Y(j - 4)) / l); m++
  }
  return m < 24 ? 0 : clamp01((sy - sc) / m / 0.18)
}

/**
 * Edge colour, from the inside out. Cameras store colour at half (or a quarter of) the resolution of brightness, so a rim a
 * few pixels wide carries some of the screen's colour even where the subject is solid: a thin teal line around a blue
 * shirt. Each rim pixel keeps its own brightness (that part is sharp) and takes its colour from the nearest pixel well
 * inside the subject.
 */
function colourFromInside(out: Uint8ClampedArray, a: Uint8Array, qd: Uint8Array, toHard: Uint8Array, w: number, h: number, scale: number, tighten: number): void {
  const n = w * h
  const inside = Math.max(2, Math.round(4 * scale)), full = Math.max(1, 1.5 * scale), reach = Math.min(250, Math.max(6, Math.round(26 * scale))), crisp = inside + Math.max(2, Math.round(4 * scale))
  const near = new Int32Array(n).fill(-1), dist = new Uint8Array(n).fill(255)
  const go = (i: number, k: number) => { if (near[k] >= 0 && dist[k] + 1 < dist[i]) { dist[i] = dist[k] + 1; near[i] = near[k] } }
  for (let y = 0; y < h; y++) for (let x = 0, i = y * w; x < w; x++, i++) {
    if (qd[i] > inside) { near[i] = i; dist[i] = 0; continue }
    if (toHard[i] > reach) continue
    if (x > 0) go(i, i - 1)
    if (y > 0) { go(i, i - w); if (x > 0) go(i, i - w - 1); if (x < w - 1) go(i, i - w + 1) }
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1, i = y * w + x; x >= 0; x--, i--) {
    if (dist[i] === 0 || toHard[i] > reach) continue
    if (x < w - 1) go(i, i + 1)
    if (y < h - 1) { go(i, i + w); if (x < w - 1) go(i, i + w + 1); if (x > 0) go(i, i + w - 1) }
    const d = dist[i]
    if (a[i] === 0 || near[i] < 0 || d > reach) continue
    // next to a solid part the soft edge is then wider than the real one too: tighten it. Hair is further out.
    let al = a[i]
    if (tighten > 0 && al < 255 && d <= crisp) {
      const s = (d <= inside ? 1 : 1 - (d - inside) / (crisp - inside + 1)) * tighten
      const v = (al / 255 - 0.5) * CRISP_GAIN + 0.5 - CRISP_IN
      al = Math.max(0, Math.min(255, Math.round(al + ((v < 0 ? 0 : v > 1 ? 1 : v) * 255 - al) * s)))
      out[i * 4 + 3] = al
      if (al === 0) continue
    }
    const j = i * 4, c = near[i] * 4
    const r = out[c], g = out[c + 1], b = out[c + 2]
    const yc = 0.299 * r + 0.587 * g + 0.114 * b, yp = 0.299 * out[j] + 0.587 * out[j + 1] + 0.114 * out[j + 2]
    // the thinner the pixel, the less its unmixed brightness can be trusted
    const t = al / 255, want = yc + (yp - yc) * (0.25 + 0.75 * t)
    const mul = want < yc && yc > 1 ? want / yc : 1, add = want > yc ? want - yc : 0
    const k = (d < full ? d / full : 1) * (d > reach * 0.5 ? 1 - (d - reach * 0.5) / (reach * 0.5) : 1)
    out[j] += (r * mul + add - out[j]) * k; out[j + 1] += (g * mul + add - out[j + 1]) * k; out[j + 2] += (b * mul + add - out[j + 2]) * k
  }
}

/** Box sum over a small grid (radius r cells). */
function boxGrid(src: Float32Array, gw: number, gh: number, r: number): Float32Array {
  const t = new Float32Array(src.length), o = new Float32Array(src.length)
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    let s = 0
    for (let k = Math.max(0, x - r); k <= Math.min(gw - 1, x + r); k++) s += src[y * gw + k]
    t[y * gw + x] = s
  }
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    let s = 0
    for (let k = Math.max(0, y - r); k <= Math.min(gh - 1, y + r); k++) s += t[k * gw + x]
    o[y * gw + x] = s
  }
  return o
}

export interface ScreenColor {
  /** the screen's typical colour (median of clean screen pixels) */
  color: [number, number, number]
  kind: 'green' | 'blue'
  /** share of the picture's outer border that is this screen (0..1) */
  share: number
}

/**
 * Find the backdrop in a picture: green or blue, bright or dull, whatever the camera's white balance did to it. Votes on
 * the outer border (where the screen is), then takes the median of the pixels that match the winner's hue, so clothing or
 * a plant at the edge does not drag the colour. undefined = no credible screen in this picture.
 */
export function detectScreen(img: RGBAImage): ScreenColor | undefined {
  const { data, width: w, height: h } = img
  if (w < 4 || h < 4) return undefined
  const bx = Math.max(1, Math.round(w * 0.08)), by = Math.max(1, Math.round(h * 0.08))
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 40000)))
  const cand: number[][][] = [[[], [], []], [[], [], []]] // [green|blue][r|g|b][]
  const border = [0, 0], all = [0, 0]
  const isB: number[][] = [[], []]
  let nBorder = 0, nAll = 0
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const j = (y * w + x) * 4
      const r = data[j], g = data[j + 1], b = data[j + 2]
      const onBorder = x < bx || y < by || x >= w - bx || y >= h - by
      nAll++; if (onBorder) nBorder++
      for (let k = 0; k < 2; k++) {
        const pv = k === 0 ? g : b, o = k === 0 ? (r > b ? r : b) : (r > g ? r : g)
        const d = pv - o
        if (pv < 25 || d < 12 || d < 0.12 * pv) continue
        all[k]++; if (onBorder) border[k]++
        cand[k][0].push(r); cand[k][1].push(g); cand[k][2].push(b); isB[k].push(onBorder ? 1 : 0)
      }
    }
  }
  const useBorder = border[0] + border[1] >= 30
  const k = useBorder ? (border[1] > border[0] ? 1 : 0) : (all[1] > all[0] ? 1 : 0)
  const n = cand[k][0].length
  if (n < 12) return undefined
  const med = (arr: number[]) => { const a = arr.slice().sort((x, y) => x - y); return a[a.length >> 1] }
  const pick = (keep: (i: number) => boolean): [number, number, number] | undefined => {
    const cs: number[][] = [[], [], []]
    for (let i = 0; i < n; i++) if (keep(i)) for (let c = 0; c < 3; c++) cs[c].push(cand[k][c][i])
    return cs[0].length ? [med(cs[0]), med(cs[1]), med(cs[2])] : undefined
  }
  const first = pick(i => !useBorder || isB[k][i] === 1)
  if (!first) return undefined
  // keep only pixels of the same hue (brightness-free ratios of the other two channels to the screen's channel)
  const P = k === 0 ? 1 : 2, O1 = 0, O2 = k === 0 ? 2 : 1
  const m1 = first[O1] / Math.max(1, first[P]), m2 = first[O2] / Math.max(1, first[P])
  const same = (i: number) => {
    const pv = Math.max(1, cand[k][P][i])
    return Math.abs(cand[k][O1][i] / pv - m1) < 0.15 && Math.abs(cand[k][O2][i] / pv - m2) < 0.15
  }
  let bSame = 0, aSame = 0
  for (let i = 0; i < n; i++) if (same(i)) { aSame++; if (isB[k][i]) bSame++ }
  const share = useBorder ? bSame / Math.max(1, nBorder) : aSame / Math.max(1, nAll)
  if (share < 0.08) return undefined
  const color = pick(i => same(i) && (!useBorder || isB[k][i] === 1)) ?? first
  return { color, kind: k === 0 ? 'green' : 'blue', share }
}

/** Estimate the screen colour (green or blue). Brightness-free, so a dim or washed-out screen works. Default chroma green when none is found. */
export function autoCalibrate(img: RGBAImage): [number, number, number] {
  return detectScreen(img)?.color ?? [0, 177, 64]
}

export interface KeyQuality { coverage: number; edgeNoise: number; ok: boolean; tips: string[] }

/** Diagnostics for the admin screen. Tips are plain english. */
export function keyQuality(img: RGBAImage, p: KeyParams): KeyQuality {
  const out = chromaKey(img, p)
  const n = out.width * out.height
  let bg = 0, semi = 0, greenLeft = 0, opaque = 0
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const a = out.data[j + 3]
    if (a < 16) bg++
    else if (a < 240) semi++
    else {
      opaque++
      const r = out.data[j], g = out.data[j + 1], b = out.data[j + 2]
      if (g - (r > b ? r : b) > 40) greenLeft++
    }
  }
  const coverage = bg / n
  const edgeNoise = semi / Math.max(1, bg + semi)
  const greenFrac = opaque ? greenLeft / opaque : 0
  const tips: string[] = []
  if (coverage < 0.1) tips.push('Very little green was removed. Click "sample green" on an empty part of the screen or raise Similarity.')
  if (coverage > 0.9) tips.push('Almost the whole picture was removed. Lower Similarity, and check the guest is not wearing green.')
  if (greenFrac > 0.01) tips.push('Some green is left in the picture. Raise Similarity a little, or light the screen more evenly.')
  if (edgeNoise > 0.3) tips.push('Edges look fuzzy. Light the screen evenly, move guests away from it, or lower Smoothness.')
  if (edgeNoise < 0.01 && coverage > 0.1 && coverage <= 0.9) tips.push('Edges are very hard. Raise Smoothness slightly for a more natural look.')
  return { coverage, edgeNoise, ok: tips.length === 0, tips }
}

export { clamp01 }
