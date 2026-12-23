import type { RGBAImage } from '../keying/chromaKey'
import { cutBy, placeSubject, subjectBox, type SubjectBox } from './fit'

/** how the group is blended into the backdrop, each 0..1 */
export interface ComposeLook { shadow?: number; wall?: number; wrap?: number; match?: number }
export const DEFAULT_LOOK: Required<ComposeLook> = { shadow: 0.5, wall: 0, wrap: 0.35, match: 0.35 }

export interface ComposeOpts {
  /** keyed subject (straight alpha) */
  subject: RGBAImage
  scene: RGBAImage
  /** x: horizontal centre 0..1 of canvas; y: bottom (feet) 0..1 of canvas; scale: height of the whole camera frame as fraction of canvas height */
  anchor: { x: number; y: number; scale: number }
  /** centre the group and keep it a similar size, wherever it stood. A box can be passed in when it is already known. */
  autoSize?: boolean | SubjectBox
  /** picture with transparency that belongs to the scene and goes in front of the group (same framing as the scene) */
  foreground?: RGBAImage
  look?: ComposeLook
  /** optional overlay with straight alpha, stretched to the canvas */
  frame?: RGBAImage
  /** fraction trimmed off each edge of the scene first (print borders, crop marks) */
  crop?: { left: number; right: number; top: number; bottom: number }
  /** point of the trimmed scene (0..1) kept in shot when it is cropped to the canvas shape; default centre */
  focus?: { x: number; y: number }
  outW: number
  outH: number
}

/** Bilinear sample (straight alpha) -> out[4]; coordinates in source pixels (pixel centres at +0.5). */
function sampleBilinear(src: RGBAImage, fx: number, fy: number, out: number[]): void {
  const { data, width: w, height: h } = src
  let x = fx - 0.5, y = fy - 0.5
  if (x < 0) x = 0; else if (x > w - 1) x = w - 1
  if (y < 0) y = 0; else if (y > h - 1) y = h - 1
  const x0 = x | 0, y0 = y | 0
  const x1 = x0 + 1 < w ? x0 + 1 : x0, y1 = y0 + 1 < h ? y0 + 1 : y0
  const tx = x - x0, ty = y - y0
  const i00 = (y0 * w + x0) * 4, i10 = (y0 * w + x1) * 4, i01 = (y1 * w + x0) * 4, i11 = (y1 * w + x1) * 4
  const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty
  // premultiplied interpolation so transparent pixels do not bleed colour
  const a00 = data[i00 + 3] * w00, a10 = data[i10 + 3] * w10, a01 = data[i01 + 3] * w01, a11 = data[i11 + 3] * w11
  const a = a00 + a10 + a01 + a11
  if (a <= 0) { out[0] = out[1] = out[2] = out[3] = 0; return }
  for (let c = 0; c < 3; c++) {
    out[c] = (data[i00 + c] * a00 + data[i10 + c] * a10 + data[i01 + c] * a01 + data[i11 + c] * a11) / a
  }
  out[3] = a
}

const c01 = (v: number | undefined, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d)

/** Source rectangle (in scene pixels) that fills a w*h canvas: trim, then cover-fit, panned toward `focus`. */
export function sceneSourceRect(sw: number, sh: number, w: number, h: number, crop?: ComposeOpts['crop'], focus?: ComposeOpts['focus']) {
  const cl = Math.min(0.45, c01(crop?.left, 0)), cr = Math.min(0.45, c01(crop?.right, 0))
  const ct = Math.min(0.45, c01(crop?.top, 0)), cb = Math.min(0.45, c01(crop?.bottom, 0))
  const tx = sw * cl, ty = sh * ct, tw = sw * (1 - cl - cr), th = sh * (1 - ct - cb)
  const s = Math.max(w / tw, h / th) // out px per source px
  const vw = w / s, vh = h / s       // visible source size
  const fx = c01(focus?.x, 0.5), fy = c01(focus?.y, 0.5)
  return { x: tx + (tw - vw) * fx, y: ty + (th - vh) * fy, w: vw, h: vh, s }
}

/** Resample src (trim + cover-fit) into a w*h opaque image. */
function coverFit(src: RGBAImage, w: number, h: number, crop?: ComposeOpts['crop'], focus?: ComposeOpts['focus']): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4)
  const r = sceneSourceRect(src.width, src.height, w, h, crop, focus)
  const px = [0, 0, 0, 0]
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      sampleBilinear(src, r.x + (x + 0.5) / r.s, r.y + (y + 0.5) / r.s, px)
      const j = (y * w + x) * 4
      out[j] = px[0]; out[j + 1] = px[1]; out[j + 2] = px[2]; out[j + 3] = 255
    }
  }
  return out
}

/** Separable box blur on a float plane (two passes ~ gaussian-ish). Beyond the edges counts as empty unless `extend`. */
function blurPlane(src: Float32Array, w: number, h: number, rx: number, ry = rx, extend = true): Float32Array {
  let a = src
  for (let pass = 0; pass < 2; pass++) {
    if (rx >= 1) {
      const out = new Float32Array(w * h), win = 2 * rx + 1
      for (let y = 0; y < h; y++) {
        const row = y * w
        const at = (x: number) => (x < 0 ? (extend ? a[row] : 0) : x >= w ? (extend ? a[row + w - 1] : 0) : a[row + x])
        let sum = 0
        for (let x = -rx; x <= rx; x++) sum += at(x)
        for (let x = 0; x < w; x++) { out[row + x] = sum / win; sum += at(x + rx + 1) - at(x - rx) }
      }
      a = out
    }
    if (ry >= 1) {
      const out = new Float32Array(w * h), win = 2 * ry + 1
      for (let x = 0; x < w; x++) {
        const at = (y: number) => (y < 0 ? (extend ? a[x] : 0) : y >= h ? (extend ? a[(h - 1) * w + x] : 0) : a[y * w + x])
        let sum = 0
        for (let y = -ry; y <= ry; y++) sum += at(y)
        for (let y = 0; y < h; y++) { out[y * w + x] = sum / win; sum += at(y + ry + 1) - at(y - ry) }
      }
      a = out
    }
  }
  return a
}

const lum = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/**
 * Gentle pull toward the backdrop's light: its tint, and part of the way to its brightness. The numbers are small on purpose:
 * guests must still look like themselves, just not lit by a different world.
 */
export function matchGains(sceneMean: readonly number[], subjectMean: readonly number[], amount: number): [number, number, number] {
  if (amount <= 0) return [1, 1, 1]
  const L = Math.max(10, lum(sceneMean[0], sceneMean[1], sceneMean[2])), S = Math.max(10, lum(subjectMean[0], subjectMean[1], subjectMean[2]))
  const g = [0, 1, 2].map(c => 1 + amount * 0.3 * (clamp(sceneMean[c] / L, 0.45, 1.7) - 1))
  const keep = lum(g[0], g[1], g[2])
  const light = 1 + amount * 0.3 * clamp(Math.log2(L / S), -1.1, 0.9)
  return [g[0] / keep * light, g[1] / keep * light, g[2] / keep * light]
}

function drawOver(out: Uint8ClampedArray, W: number, H: number, src: RGBAImage, map: (x: number, y: number) => [number, number]): void {
  const p = [0, 0, 0, 0]
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [sx, sy] = map(x + 0.5, y + 0.5)
    sampleBilinear(src, sx, sy, p)
    const a = p[3] / 255
    if (a <= 0) continue
    const j = (y * W + x) * 4
    out[j] = p[0] * a + out[j] * (1 - a)
    out[j + 1] = p[1] * a + out[j + 1] * (1 - a)
    out[j + 2] = p[2] * a + out[j + 2] * (1 - a)
  }
}

export function composeScene(o: ComposeOpts): RGBAImage {
  const { subject, scene, anchor, frame, outW: W, outH: H } = o
  const look = { ...DEFAULT_LOOK, ...Object.fromEntries(Object.entries(o.look ?? {}).filter(([, v]) => typeof v === 'number')) } as Required<ComposeLook>
  const out = coverFit(scene, W, H, o.crop, o.focus)

  const box = o.autoSize ? (o.autoSize === true ? subjectBox(subject) : o.autoSize) : undefined
  const { left, top, w: sw, h: sh } = placeSubject(anchor, subject.width, subject.height, W, H, box)
  const k = subject.width / sw // source px per out px

  // Everything below works on the part of the photo the group (and its shadow) touches, not the whole sheet.
  const pad = Math.ceil(H * 0.07)
  const rx0 = Math.max(0, Math.floor(left) - pad), rx1 = Math.min(W, Math.ceil(left + sw) + pad)
  const ry0 = Math.max(0, Math.floor(top) - pad), ry1 = Math.min(H, Math.ceil(top + sh) + pad)
  const rw = rx1 - rx0, rh = ry1 - ry0
  if (rw > 0 && rh > 0) {
    // rasterise the subject (straight RGB + alpha)
    const A = new Float32Array(rw * rh), RGB = new Uint8ClampedArray(rw * rh * 3)
    const px = [0, 0, 0, 0]
    const x0 = Math.max(rx0, Math.floor(left)), x1 = Math.min(rx1, Math.ceil(left + sw)), y0 = Math.max(ry0, Math.floor(top)), y1 = Math.min(ry1, Math.ceil(top + sh))
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      sampleBilinear(subject, (x + 0.5 - left) * k, (y + 0.5 - top) * k, px)
      if (px[3] <= 0) continue
      const i = (y - ry0) * rw + (x - rx0)
      A[i] = px[3] / 255; RGB[i * 3] = px[0]; RGB[i * 3 + 1] = px[1]; RGB[i * 3 + 2] = px[2]
    }
    const bg = new Uint8ClampedArray(rw * rh * 3) // untouched backdrop, for the light wrap
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
      const j = ((y + ry0) * W + x + rx0) * 4, i = (y * rw + x) * 3
      bg[i] = out[j]; bg[i + 1] = out[j + 1]; bg[i + 2] = out[j + 2]
    }

    // shadow where the feet meet the ground: a tight dark core and a wide soft one. None when the legs run out of the picture.
    const feet = top + (box ? box.y1 : 1) * sh
    let ground: Float32Array | undefined, core: Float32Array | undefined
    if (look.shadow > 0 && feet < H - 1 && !(box && cutBy(box).bottom)) {
      const src = new Float32Array(rw * rh), from = Math.max(0, Math.round(feet - Math.max(4, sh * 0.06)) - ry0), to = Math.min(rh - 1, Math.round(feet) - ry0)
      for (let i = from * rw; i < (to + 1) * rw; i++) src[i] = A[i]
      core = blurPlane(src, rw, rh, Math.max(2, Math.round(H * 0.011)), Math.max(1, Math.round(H * 0.008)), false)
      ground = blurPlane(src, rw, rh, Math.max(3, Math.round(H * 0.034)), Math.max(2, Math.round(H * 0.014)), false)
    }
    const drop = Math.max(1, Math.round(H * 0.005))
    // shadow on a wall right behind the group (murals, brick)
    const wall = look.wall > 0 ? blurPlane(A, rw, rh, Math.max(2, Math.round(H * 0.011)), undefined, false) : undefined
    const wdx = Math.round(H * 0.017), wdy = Math.round(H * 0.012)

    // how much open backdrop is around each point of the group: its light spills over the edges
    const wrapR = Math.max(2, Math.round(H * 0.006))
    const inv = new Float32Array(rw * rh)
    for (let i = 0; i < inv.length; i++) inv[i] = 1 - A[i]
    const open = look.wrap > 0 ? blurPlane(inv, rw, rh, wrapR) : undefined

    let gains: [number, number, number] = [1, 1, 1]
    if (look.match > 0) {
      const sm = [0, 0, 0], gm = [0, 0, 0]; let sn = 0, gn = 0
      for (let y = 2; y < H; y += 5) for (let x = 2; x < W; x += 5) { const j = (y * W + x) * 4; sm[0] += out[j]; sm[1] += out[j + 1]; sm[2] += out[j + 2]; sn++ }
      for (let i = 0; i < A.length; i += 7) if (A[i] > 0.95) { gm[0] += RGB[i * 3]; gm[1] += RGB[i * 3 + 1]; gm[2] += RGB[i * 3 + 2]; gn++ }
      if (sn && gn > 20) gains = matchGains(sm.map(v => v / sn), gm.map(v => v / gn), look.match)
    }

    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
      const i = y * rw + x, j = ((y + ry0) * W + x + rx0) * 4, a = A[i]
      let dark = 0
      if (a < 1) {
        if (wall) { const wx = x - wdx, wy = y - wdy; if (wx >= 0 && wy >= 0) dark = wall[wy * rw + wx] * 0.62 * look.wall }
        if (core && y >= drop) { const s = (y - drop) * rw + x; dark = 1 - (1 - dark) * (1 - core[s] * 0.8 * look.shadow) * (1 - Math.min(1, ground![s] * 1.5) * 0.45 * look.shadow) }
      }
      if (dark > 0) { const f = 1 - dark; out[j] *= f; out[j + 1] *= f; out[j + 2] *= f }
      if (a <= 0) continue
      let r = Math.min(255, RGB[i * 3] * gains[0]), g = Math.min(255, RGB[i * 3 + 1] * gains[1]), b = Math.min(255, RGB[i * 3 + 2] * gains[2])
      if (open) {
        const wrap = Math.min(1, Math.max(0, (open[i] - 0.15) * 1.2)) * look.wrap * a
        if (wrap > 0) { r += (bg[i * 3] - r) * wrap; g += (bg[i * 3 + 1] - g) * wrap; b += (bg[i * 3 + 2] - b) * wrap }
      }
      out[j] = r * a + out[j] * (1 - a)
      out[j + 1] = g * a + out[j + 1] * (1 - a)
      out[j + 2] = b * a + out[j + 2] * (1 - a)
      out[j + 3] = 255
    }
  }

  if (o.foreground) {
    const f = o.foreground, r = sceneSourceRect(f.width, f.height, W, H, o.crop, o.focus)
    drawOver(out, W, H, f, (x, y) => [r.x + x / r.s, r.y + y / r.s])
  }
  if (frame) drawOver(out, W, H, frame, (x, y) => [x * frame.width / W, y * frame.height / H])
  return { data: out, width: W, height: H }
}
