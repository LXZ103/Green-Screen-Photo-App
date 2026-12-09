import type { KeyParams } from '../../shared/types'
import { keyChannels, measureScreen, type RGBAImage } from './chromaKey'

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// AI safety net for the green-screen key.
//
// A colour key can't tell a green sweater (or a blue shirt in front of a blue screen, a lime lanyard, a dark green top) from
// the screen behind it: it removes them. And when the camera sees past the screen, the stage trim that removes the wall
// also cuts off a head that reaches up into it. A person-cutout model gets both right but is soft on hair. So the green key
// stays in charge of every edge and the ai only ADDS what the key wrongly removed:
//   - inside the person (well away from every ai edge), anything the key removed that is NOT clean screen comes back
//     (a real gap between an arm and the body shows the screen's own colour, so it stays see-through even if the ai
//     filled it in);
//   - outside the stage (the wall/ceiling the camera sees past the screen), the ai cutout is used instead of nothing.
// Nothing the key kept is ever removed here (leftover clutter is the separate garbage-matte step).
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface AssistResult {
  image: RGBAImage
  /** share of the picture brought back inside the person (clothing that matched the screen) */
  filled: number
  /** share of the picture brought back outside the stage (a head reaching past the screen) */
  restored: number
}

/** Binary erosion (square, radius r) of a 0/1 mask via running counts: O(n) whatever r is. Outside counts as unset. */
function erodeMask(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return m
  const t = new Uint8Array(m.length), o = new Uint8Array(m.length)
  for (let y = 0; y < h; y++) {
    const row = y * w
    let run = 0
    // run = number of consecutive set pixels ending at x
    const left = new Int32Array(w)
    for (let x = 0; x < w; x++) { run = m[row + x] ? run + 1 : 0; left[x] = run }
    run = 0
    for (let x = w - 1; x >= 0; x--) {
      run = m[row + x] ? run + 1 : 0
      t[row + x] = left[x] > r && run > r ? 1 : 0
    }
  }
  const up = new Int32Array(w * h)
  for (let x = 0; x < w; x++) { let run = 0; for (let y = 0; y < h; y++) { const i = y * w + x; run = t[i] ? run + 1 : 0; up[i] = run } }
  for (let x = 0; x < w; x++) { let run = 0; for (let y = h - 1; y >= 0; y--) { const i = y * w + x; run = t[i] ? run + 1 : 0; o[i] = up[i] > r && run > r ? 1 : 0 } }
  return o
}

/** Binary dilation (square, radius r) of a 0/1 mask. */
function dilateMask(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const inv = new Uint8Array(m.length)
  for (let i = 0; i < m.length; i++) inv[i] = m[i] ? 0 : 1
  // pad: erosion treats outside as unset, which for the inverse would grow the mask from the frame edge; undo that below
  const e = erodeMask(inv, w, h, r)
  const o = new Uint8Array(m.length)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x
    if (!e[i]) {
      // near the frame edge the eroded inverse is 0 just because of the border: check the real neighbourhood there
      if (x <= r || y <= r || x >= w - 1 - r || y >= h - 1 - r) {
        let hit = 0
        for (let yy = Math.max(0, y - r); yy <= Math.min(h - 1, y + r) && !hit; yy++)
          for (let xx = Math.max(0, x - r); xx <= Math.min(w - 1, x + r); xx++) if (m[yy * w + xx]) { hit = 1; break }
        o[i] = hit
      } else o[i] = 1
    }
  }
  return o
}

/** Box sum of a 0/1 mask over a (2r+1)^2 window (clipped at the frame edge). */
function boxSum(m: Uint8Array, w: number, h: number, r: number): Uint16Array {
  const t = new Uint16Array(m.length), o = new Uint16Array(m.length)
  for (let y = 0; y < h; y++) {
    const row = y * w
    let s = 0
    for (let x = 0; x <= Math.min(r, w - 1); x++) s += m[row + x]
    for (let x = 0; x < w; x++) {
      t[row + x] = s
      const add = x + r + 1, sub = x - r
      if (add < w) s += m[row + add]
      if (sub >= 0) s -= m[row + sub]
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0
    for (let y = 0; y <= Math.min(r, h - 1); y++) s += t[y * w + x]
    for (let y = 0; y < h; y++) {
      o[y * w + x] = s
      const add = y + r + 1, sub = y - r
      if (add < h) s += t[add * w + x]
      if (sub >= 0) s -= t[sub * w + x]
    }
  }
  return o
}

/**
 * Merge an ai person matte into a green-screen key.
 * @param src   the camera picture the key was made from
 * @param keyed the green-screen key of `src` (same size, straight alpha)
 * @param ai    the ai's person alpha (same size; one byte per pixel, or RGBA with the alpha in every 4th byte)
 * @param key   the key settings the green key used (measured key colour and stage included)
 */
export function aiAssist(src: RGBAImage, keyed: RGBAImage, ai: ArrayLike<number>, key: KeyParams): AssistResult {
  const { width: w, height: h } = src
  const n = w * h
  const stride = ai.length >= n * 4 ? 4 : 1, off = stride === 4 ? 3 : 0
  const A = (i: number) => ai[i * stride + off]
  const out = new Uint8ClampedArray(keyed.data)
  const scale = Math.max(w, h) / 1600

  // 1) inside the person: the ai's confident core, pulled well in from its (soft, low-resolution) edges
  const core = new Uint8Array(n)
  for (let i = 0; i < n; i++) core[i] = A(i) >= 245 ? 1 : 0 // bodies and clothes are ~255; hair masses ~230
  const inner = erodeMask(core, w, h, Math.max(3, Math.round(10 * scale)))

  // the screen's colour around every pixel (falloff and shadows included), to recognise real gaps in the person
  const field = measureScreen(src, key.keyColor)
  const ch = keyChannels(key.keyColor)
  const P = ch.p, O1 = ch.a, O2 = ch.b
  const fP = P === 1 ? field.g : field.b, fO1 = field.r, fO2 = P === 1 ? field.b : field.g
  const { cs, gw, gh } = field
  const sample = (plane: Float32Array, x: number, y: number) => {
    let gx = (x + 0.5) / cs - 0.5, gy = (y + 0.5) / cs - 0.5
    gx = gx < 0 ? 0 : gx > gw - 1 ? gw - 1 : gx; gy = gy < 0 ? 0 : gy > gh - 1 ? gh - 1 : gy
    const x0 = Math.floor(gx), y0 = Math.floor(gy), x1 = Math.min(gw - 1, x0 + 1), y1 = Math.min(gh - 1, y0 + 1), fx = gx - x0, fy = gy - y0
    const a = plane[y0 * gw + x0] * (1 - fx) + plane[y0 * gw + x1] * fx
    const b = plane[y1 * gw + x0] * (1 - fx) + plane[y1 * gw + x1] * fx
    return a * (1 - fy) + b * fy
  }
  const d = src.data
  const kP = Math.max(1, key.keyColor[P]), k1 = key.keyColor[O1] / kP, k2 = key.keyColor[O2] / kP
  /** is this pixel the screen itself (its hue, its saturation and at least ~half its brightness)? */
  const isScreen = (x: number, y: number, j: number): boolean => {
    if (field.found <= 0) return false
    const pv = d[j + P], o1 = d[j + O1], o2 = d[j + O2]
    const sP = sample(fP, x, y), s1 = sample(fO1, x, y), s2 = sample(fO2, x, y)
    if (pv <= 8 || sP <= 8) return false
    const sD = sP - Math.max(s1, s2), dd = pv - Math.max(o1, o2)
    // the hue must match the screen's overall hue too: a large green top is itself measured as "screen" locally
    return Math.abs(o1 / pv - s1 / sP) < 0.12 && Math.abs(o2 / pv - s2 / sP) < 0.12 &&
      Math.abs(o1 / pv - k1) < 0.15 && Math.abs(o2 / pv - k2) < 0.15 &&
      dd >= 0.6 * sD && pv >= 0.45 * sP
  }
  // what the key removed or thinned inside the person, which of it is clean screen, and which was removed completely
  const cand = new Uint8Array(n), scr = new Uint8Array(n), full = new Uint8Array(n), fullNotS = new Uint8Array(n)
  let nCand = 0
  for (let y = 0; y < h; y++) for (let x = 0, i = y * w; x < w; x++, i++) {
    if (!inner[i]) continue
    const ka = keyed.data[i * 4 + 3]
    if (ka >= 250) continue
    cand[i] = 1; nCand++
    const s = isScreen(x, y, i * 4)
    if (s) scr[i] = 1
    if (ka < 16) { full[i] = 1; if (!s) fullNotS[i] = 1 }
  }
  // decide by area, not pixel by pixel. Wispy hair always has clean screen between its strands and must stay exactly as
  // keyed; a real gap between an arm and the body is clean screen too. Clothing is either
  //   A) nothing like the screen anywhere around (a dark or off-colour green top the key thinned or removed), or
  //   B) removed outright but only partly "clean screen" (a shirt the screen's own colour: folds, shading and print differ)
  const fill = new Uint8Array(n)
  if (nCand) {
    const rb = Math.max(3, Math.round(8 * scale))
    const sC = boxSum(cand, w, h, rb), sS = boxSum(scr, w, h, rb), sF = boxSum(full, w, h, rb), sFN = boxSum(fullNotS, w, h, rb)
    for (let i = 0; i < n; i++) {
      if (!cand[i]) continue
      if (sS[i] <= 0.08 * sC[i] || (full[i] && sFN[i] >= 0.4 * sF[i])) fill[i] = 1
    }
  }
  // opening: drop thin rings (the soft border of a real gap is a mix of screen and person, not clean screen, but it is thin)
  let filled = 0
  if (nCand) {
    const r = Math.max(2, Math.round(3 * scale))
    const open = dilateMask(erodeMask(fill, w, h, r), w, h, r)
    // the pixels the key only thinned inside such an area (print, folds) belong to it too
    const grow = dilateMask(open, w, h, r)
    for (let i = 0; i < n; i++) {
      if (!grow[i] || !cand[i] || (!open[i] && scr[i])) continue
      const j = i * 4
      out[j] = d[j]; out[j + 1] = d[j + 1]; out[j + 2] = d[j + 2]; out[j + 3] = 255
      filled++
    }
    // the same clothing out to the person's outline: there the ai's own soft edge is the best guess, with the screen that
    // shows through it taken back out of the colour
    if (filled) {
      const near = dilateMask(open, w, h, Math.max(4, Math.round(14 * scale)))
      for (let y = 0; y < h; y++) for (let x = 0, i = y * w; x < w; x++, i++) {
        if (!near[i] || open[i] || inner[i]) continue
        const j = i * 4, a = A(i)
        if (a <= out[j + 3] + 8 || isScreen(x, y, j)) continue
        const t = a / 255, u = 1 - t, tt = t > 0.15 ? t : 0.15
        const sc = [0, 0, 0]
        sc[P] = sample(fP, x, y); sc[O1] = sample(fO1, x, y); sc[O2] = sample(fO2, x, y)
        for (let c = 0; c < 3; c++) out[j + c] = (d[j + c] - u * sc[c]) / tt
        out[j + 3] = a
        filled++
      }
    }
  }

  // green things the key kept but "despilled" to grey/navy (a dark green top): inside the person they are not spill
  for (let i = 0; i < n; i++) {
    if (!inner[i]) continue
    const j = i * 4
    if (out[j + 3] < 250) continue
    const pv = d[j + P], dd = pv - Math.max(d[j + O1], d[j + O2])
    if (dd >= 8 && dd >= 0.25 * pv && pv - out[j + P] >= Math.max(6, 0.3 * dd)) { out[j] = d[j]; out[j + 1] = d[j + 1]; out[j + 2] = d[j + 2]; filled++ }
  }

  // 2) outside the stage: the key removed everything there; use the ai cutout instead (a head reaching up past the screen)
  let restored = 0
  const st = key.stage
  if (st) {
    const c = (v: number) => Math.max(0, Math.min(0.45, Number.isFinite(v) ? v : 0))
    const x0 = Math.round(c(st.left) * w), x1 = w - Math.round(c(st.right) * w)
    const y0 = Math.round(c(st.top) * h), y1 = h - Math.round(c(st.bottom) * h)
    for (let y = 0; y < h; y++) for (let x = 0, i = y * w; x < w; x++, i++) {
      if (x >= x0 && x < x1 && y >= y0 && y < y1) continue
      // the ai's faint haze over the wall is clipped; its confident part keeps its soft edge
      const a0 = A(i), a = a0 <= 40 ? 0 : a0 >= 215 ? 255 : Math.round((a0 - 40) * 255 / 175)
      if (a === 0) continue
      const j = i * 4
      out[j] = d[j]; out[j + 1] = d[j + 1]; out[j + 2] = d[j + 2]; out[j + 3] = a
      if (a >= 128) restored++
    }
  }
  return { image: { data: out, width: w, height: h }, filled: filled / n, restored: restored / n }
}
