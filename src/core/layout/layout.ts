import type { PrintLayout, PrintSize } from '../../shared/types'
import type { RGBAImage } from '../keying/chromaKey'
import { renderText } from './text'
import { hexRgb, isDark, type RGB } from './brand'

/** Exact output pixel sizes at 300 dpi (portrait). For 2x6-strip the sheet is 4x6 holding two 2x6 strips. */
export const PRINT_PX: Record<PrintSize, { w: number; h: number }> = {
  '4x6': { w: 1200, h: 1800 },
  '5x7': { w: 1500, h: 2100 },
  '6x8': { w: 1800, h: 2400 },
  '2x6-strip': { w: 1200, h: 1800 },
}

export interface LayoutOpts {
  logo?: RGBAImage
  footerText?: string
  /** small second line: the ticket number in staff mode */
  ticket?: string
  qr?: boolean[][]
  /** landscape photos: the sheet is laid out sideways (the print path rotates it onto the paper). Strips stay upright. */
  landscape?: boolean
  /** decoded artwork of `layout.template` */
  template?: RGBAImage
}

export interface Rect { x: number; y: number; w: number; h: number }
export interface PanelPlan { rect: Rect; photos: Rect[]; foot?: Rect; qr?: Rect }
export interface SheetPlan { w: number; h: number; panels: PanelPlan[] }
/** what will be printed next to the photos; it decides how much room is left for them */
export interface PlanFlags { landscape?: boolean; logo?: boolean; text?: boolean; qr?: boolean }

const PAPER: RGB = [255, 255, 255]
const INK: RGB = [24, 24, 24]
const usesTemplate = (l: PrintLayout) => !!(l.template && l.windows?.length)
const isFull = (l: PrintLayout) => l.style === 'full' && !usesTemplate(l)
/** colour of the text and the logo: whatever reads on this paper, unless the layout names one */
export const inkOf = (l: PrintLayout): RGB => hexRgb(l.ink, isFull(l) || isDark(hexRgb(l.paper, PAPER)) ? [255, 255, 255] : INK)

/** 1 inside a rounded rectangle, 0 outside, soft on the curve */
function cornerCover(x: number, y: number, w: number, h: number, rad: number): number {
  const dx = Math.max(rad - x, x - (w - rad), 0), dy = Math.max(rad - y, y - (h - rad), 0)
  if (!dx || !dy) return 1
  return Math.min(1, Math.max(0, rad - Math.hypot(dx, dy) + 0.5))
}

/** stretch src over the rectangle, alpha-over (designer artwork is made for the whole sheet) */
function blitExact(dest: Uint8ClampedArray, dw: number, src: RGBAImage, r: Rect): void {
  const { data, width: sw, height: sh } = src
  for (let y = 0; y < r.h; y++) {
    const fy = Math.min(sh - 1, Math.max(0, (y + 0.5) * sh / r.h - 0.5)), iy = fy | 0, jy = Math.min(sh - 1, iy + 1), ty = fy - iy
    for (let x = 0; x < r.w; x++) {
      const fx = Math.min(sw - 1, Math.max(0, (x + 0.5) * sw / r.w - 0.5)), ix = fx | 0, jx = Math.min(sw - 1, ix + 1), tx = fx - ix
      let cr = 0, cg = 0, cb = 0, ca = 0
      for (const [i, w] of [[(iy * sw + ix) * 4, (1 - tx) * (1 - ty)], [(iy * sw + jx) * 4, tx * (1 - ty)], [(jy * sw + ix) * 4, (1 - tx) * ty], [(jy * sw + jx) * 4, tx * ty]] as const) {
        const a = data[i + 3] * w
        cr += data[i] * a; cg += data[i + 1] * a; cb += data[i + 2] * a; ca += a
      }
      if (ca <= 0) continue
      const a = ca / 255, j = ((r.y + y) * dw + r.x + x) * 4
      dest[j] = cr / ca * a + dest[j] * (1 - a); dest[j + 1] = cg / ca * a + dest[j + 1] * (1 - a); dest[j + 2] = cb / ca * a + dest[j + 2] * (1 - a)
    }
  }
}

/** Blit src into dest rect, cover-fit (centre crop) or contain-fit, bilinear, alpha-over onto opaque dest. */
function blit(dest: Uint8ClampedArray, dw: number, src: RGBAImage, r: Rect, mode: 'cover' | 'contain' | 'fill', round = 0): void {
  if (mode === 'fill') { blitExact(dest, dw, src, r); return }
  const s = mode === 'cover' ? Math.max(r.w / src.width, r.h / src.height) : Math.min(r.w / src.width, r.h / src.height)
  const rw = src.width * s, rh = src.height * s
  const ox = r.x + (r.w - rw) / 2, oy = r.y + (r.h - rh) / 2
  const x0 = Math.max(r.x, Math.floor(ox)), x1 = Math.min(r.x + r.w, Math.ceil(ox + rw))
  const y0 = Math.max(r.y, Math.floor(oy)), y1 = Math.min(r.y + r.h, Math.ceil(oy + rh))
  const { data, width: sw, height: sh } = src
  // For downscales use a small box average to avoid aliasing
  const step = 1 / s
  const taps = step > 1.5 ? Math.min(4, Math.ceil(step / 1.5)) : 1
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      let ar = 0, ag = 0, ab = 0, aa = 0
      for (let ty = 0; ty < taps; ty++) {
        for (let tx = 0; tx < taps; tx++) {
          let fx = (x + (tx + 0.5) / taps - ox) * step - 0.5
          let fy = (y + (ty + 0.5) / taps - oy) * step - 0.5
          fx = fx < 0 ? 0 : fx > sw - 1 ? sw - 1 : fx
          fy = fy < 0 ? 0 : fy > sh - 1 ? sh - 1 : fy
          const ix = fx | 0, iy = fy | 0
          const jx = ix + 1 < sw ? ix + 1 : ix, jy = iy + 1 < sh ? iy + 1 : iy
          const tX = fx - ix, tY = fy - iy
          const i00 = (iy * sw + ix) * 4, i10 = (iy * sw + jx) * 4, i01 = (jy * sw + ix) * 4, i11 = (jy * sw + jx) * 4
          const w00 = (1 - tX) * (1 - tY), w10 = tX * (1 - tY), w01 = (1 - tX) * tY, w11 = tX * tY
          const a00 = data[i00 + 3] * w00, a10 = data[i10 + 3] * w10, a01 = data[i01 + 3] * w01, a11 = data[i11 + 3] * w11
          const a = a00 + a10 + a01 + a11
          ar += data[i00] * a00 + data[i10] * a10 + data[i01] * a01 + data[i11] * a11
          ag += data[i00 + 1] * a00 + data[i10 + 1] * a10 + data[i01 + 1] * a01 + data[i11 + 1] * a11
          ab += data[i00 + 2] * a00 + data[i10 + 2] * a10 + data[i01 + 2] * a01 + data[i11 + 2] * a11
          aa += a
        }
      }
      const n = taps * taps
      if (aa <= 0) continue
      let alpha = aa / n / 255
      if (round > 0) alpha *= cornerCover(x + 0.5 - r.x, y + 0.5 - r.y, r.w, r.h, round)
      const j = (y * dw + x) * 4
      dest[j] = ar / aa * alpha + dest[j] * (1 - alpha)
      dest[j + 1] = ag / aa * alpha + dest[j + 1] * (1 - alpha)
      dest[j + 2] = ab / aa * alpha + dest[j + 2] * (1 - alpha)
    }
  }
}

/** QR on a white card inside `box`, as large as whole modules allow; returns the square it used */
function drawQr(dest: Uint8ClampedArray, dw: number, qr: boolean[][], box: Rect, align: 'right' | 'center' = 'right'): Rect {
  const n = qr.length, quiet = 2
  const mod = Math.max(1, Math.floor(Math.min(box.w, box.h) / (n + quiet * 2)))
  const size = mod * (n + quiet * 2)
  const ox = align === 'right' ? box.x + box.w - size : box.x + Math.floor((box.w - size) / 2), oy = box.y + Math.floor((box.h - size) / 2)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const mx = Math.floor(x / mod) - quiet, my = Math.floor(y / mod) - quiet
    const dark = mx >= 0 && my >= 0 && mx < n && my < n && qr[my][mx]
    const j = ((oy + y) * dw + ox + x) * 4, v = dark ? 0 : 255
    dest[j] = v; dest[j + 1] = v; dest[j + 2] = v; dest[j + 3] = 255
  }
  return { x: ox, y: oy, w: size, h: size }
}

/** Grid for N photos in a panel: 1 -> 1x1, 2 -> 1 col x 2 rows, 3 -> 1x3, 4 -> 2x2 (strip panels are always a single column). */
function gridFor(n: number, singleColumn: boolean): { cols: number; rows: number } {
  if (n <= 1) return { cols: 1, rows: 1 }
  if (n === 4 && !singleColumn) return { cols: 2, rows: 2 }
  return { cols: 1, rows: n }
}

/** Where everything goes on the sheet, before anything is drawn. */
export function planSheet(layout: PrintLayout, f: PlanFlags = {}): SheetPlan {
  const px = PRINT_PX[layout.size], strip = layout.size === '2x6-strip'
  const turn = !strip && (layout.template ? !!layout.wide : !!f.landscape)
  const w = turn ? px.h : px.w, h = turn ? px.w : px.h
  const rects: Rect[] = strip ? [{ x: 0, y: 0, w: w / 2, h }, { x: w / 2, y: 0, w: w / 2, h }] : [{ x: 0, y: 0, w, h }]
  return { w, h, panels: rects.map(r => planPanel(r, layout, f, strip)) }
}

function planPanel(rect: Rect, layout: PrintLayout, f: PlanFlags, strip: boolean): PanelPlan {
  const count = Math.max(1, Math.min(4, layout.photosPerSheet))
  if (usesTemplate(layout)) {
    let wins: Rect[] = layout.windows!.map(v => {
      const x = Math.round(rect.x + v.x * rect.w), y = Math.round(rect.y + v.y * rect.h)
      return { x, y, w: Math.max(8, Math.min(rect.x + rect.w, Math.round(rect.x + (v.x + v.w) * rect.w)) - x), h: Math.max(8, Math.min(rect.y + rect.h, Math.round(rect.y + (v.y + v.h) * rect.h)) - y) }
    })
    // a small square window next to the photo windows is the designer's place for the QR code
    let qr: Rect | undefined
    if (f.qr && wins.length > 1) {
      const area = (r: Rect) => r.w * r.h, small = wins.reduce((a, b) => (area(b) < area(a) ? b : a)), big = wins.reduce((a, b) => (area(b) > area(a) ? b : a))
      if (area(small) < area(big) * 0.4 && small.w / small.h > 0.78 && small.w / small.h < 1.28) { qr = small; wins = wins.filter(r => r !== small) }
    }
    return { rect, photos: wins, qr }
  }
  const full = layout.style === 'full'
  const { cols, rows } = gridFor(count, strip)
  const margin = Math.round(Math.min(rect.w, rect.h) * 0.045)
  const narrow = rect.w < 800
  const foot = f.logo || f.text || f.qr
  const footH = foot ? Math.round(rect.h * (narrow ? (f.qr ? 0.115 : 0.105) : f.landscape ? (f.qr ? 0.15 : 0.12) : f.qr ? 0.108 : 0.08)) : 0
  const gap = full ? Math.max(2, Math.round(margin * 0.18)) : Math.max(2, Math.round(margin * 0.55))
  const area: Rect = full ? { ...rect } : { x: rect.x + margin, y: rect.y + margin, w: rect.w - margin * 2, h: rect.h - margin * 2 - (footH ? footH + Math.round(margin * 0.55) : 0) }
  const cw = Math.floor((area.w - gap * (cols - 1)) / cols), ch = Math.floor((area.h - gap * (rows - 1)) / rows)
  const photos = Array.from({ length: count }, (_, i) => ({ x: area.x + (i % cols) * (cw + gap), y: area.y + Math.floor(i / cols) * (ch + gap), w: cw, h: ch }))
  return { rect, photos, foot: footH ? { x: rect.x + margin, y: rect.y + rect.h - margin - footH, w: rect.w - margin * 2, h: footH } : undefined }
}

/** Pixel size of the (first) photo on this sheet. Pictures are composed at exactly this size, so nothing is cropped or resampled later. */
export function photoPx(layout: PrintLayout, f: PlanFlags = {}): [number, number] {
  const r = planSheet(layout, f).panels[0].photos[0]
  return [r.w, r.h]
}

function drawFooter(dest: Uint8ClampedArray, dw: number, foot: Rect, o: { logo?: RGBAImage; lines: { text: string; weight: number; alpha: number; h: number }[]; qr?: boolean[][]; ink: RGB; narrow: boolean }): void {
  let left = foot.x, right = foot.x + foot.w
  const gap = Math.round(foot.h * 0.16)
  if (o.qr) right = drawQr(dest, dw, o.qr, { x: foot.x + Math.floor(foot.w * 0.45), y: foot.y, w: foot.w - Math.floor(foot.w * 0.45), h: foot.h }).x - gap
  const text = (t: { text: string; weight: number; alpha: number }, w: number, h: number) => renderText(t.text, Math.max(8, w), h, `rgba(${o.ink.join(',')},${t.alpha})`, t.weight)
  if (o.narrow) {
    // stacked: logo over text, centred (left of the QR when there is one)
    const w = right - left, lines = o.lines, logoH = o.logo ? Math.round(foot.h * (lines.length ? 0.52 : 0.8)) : 0
    const bmps = lines.map(t => text(t, w, Math.round(foot.h * (o.logo ? 0.24 : 0.4) * t.h))).filter((b): b is RGBAImage => !!b)
    let y = foot.y + Math.round((foot.h - logoH - bmps.reduce((n, b) => n + b.height, 0)) / 2)
    const at = (bw: number) => (o.qr ? left : left + Math.round((w - bw) / 2))
    if (o.logo) { const lw = Math.min(w, Math.round(logoH * o.logo.width / o.logo.height)); blit(dest, dw, o.logo, { x: at(lw), y, w: lw, h: logoH }, 'contain'); y += logoH }
    for (const b of bmps) { blit(dest, dw, b, { x: at(b.width), y, w: b.width, h: b.height }, 'contain'); y += b.height }
    return
  }
  if (o.logo) {
    const lh = Math.round(foot.h * (o.qr ? 0.62 : 0.8)), lw = Math.min(Math.round(foot.w * 0.36), Math.round(lh * (o.logo.width / o.logo.height)))
    blit(dest, dw, o.logo, { x: left, y: foot.y + Math.round((foot.h - lh) / 2), w: lw, h: lh }, 'contain')
    left += lw + gap * 2
  }
  const avail = right - left
  if (avail < 40 || !o.lines.length) return
  const unit = foot.h * (o.qr ? 0.34 : 0.42)
  const bmps = o.lines.map(t => text(t, avail, Math.round(unit * t.h))).filter((b): b is RGBAImage => !!b)
  let y = foot.y + Math.round((foot.h - bmps.reduce((n, b) => n + b.height, 0)) / 2)
  // against the logo on the left the text sits at the right edge; on its own it is centred
  for (const b of bmps) { blit(dest, dw, b, { x: o.logo || o.qr ? right - b.width : left + Math.round((avail - b.width) / 2), y, w: b.width, h: b.height }, 'contain'); y += b.height }
}

/** soft dark fade at the bottom of a full-bleed photo so the logo and text stay readable on any picture */
function fade(dest: Uint8ClampedArray, dw: number, r: Rect, h: number, to: RGB): void {
  for (let y = Math.max(0, r.y + r.h - h); y < r.y + r.h; y++) {
    const t = (y - (r.y + r.h - h)) / h, a = 0.66 * t * t * (3 - 2 * t)
    for (let x = r.x; x < r.x + r.w; x++) { const j = (y * dw + x) * 4; dest[j] += (to[0] - dest[j]) * a; dest[j + 1] += (to[1] - dest[j + 1]) * a; dest[j + 2] += (to[2] - dest[j + 2]) * a }
  }
}

/**
 * Lay composites out on a print sheet of exactly PRINT_PX[layout.size] pixels.
 * For '2x6-strip' the sheet holds two identical 600x1800 strips side by side.
 * With opts.landscape (not strips) the sheet is the same paper turned sideways: h x w.
 */
export function layoutSheet(layout: PrintLayout, composites: RGBAImage[], opts: LayoutOpts = {}): RGBAImage {
  const footerText = opts.footerText ?? layout.footerText
  const lines = [
    ...(footerText ? [{ text: footerText, weight: 600, alpha: 1, h: 1 }] : []),
    ...(opts.ticket ? [{ text: opts.ticket, weight: 500, alpha: 0.62, h: footerText ? 0.78 : 1 }] : [])
  ]
  const logo = layout.showLogo ? opts.logo : undefined, qr = layout.qrCode ? opts.qr : undefined
  const plan = planSheet(layout, { landscape: opts.landscape, logo: !!logo, text: lines.length > 0, qr: !!qr })
  const { w, h } = plan
  const paper = hexRgb(layout.paper, PAPER), full = isFull(layout), ink = inkOf(layout)
  const data = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < data.length; i += 4) { data[i] = paper[0]; data[i + 1] = paper[1]; data[i + 2] = paper[2]; data[i + 3] = 255 }
  for (const p of plan.panels) {
    const templated = usesTemplate(layout)
    const round = full || templated ? 0 : Math.round(Math.min(p.rect.w, p.rect.h) * 0.022)
    if (composites.length) p.photos.forEach((r, i) => blit(data, w, composites[i % composites.length], r, 'cover', round))
    if (templated) {
      if (opts.template) blit(data, w, opts.template, p.rect, 'fill')
      if (qr && p.qr) drawQr(data, w, qr, p.qr, 'center')
      if (opts.ticket) { // tiny, out of the way of the artwork
        const b = renderText(opts.ticket, Math.round(p.rect.w * 0.3), Math.round(p.rect.h * 0.022), `rgba(${ink.join(',')},0.8)`, 600)
        if (b) blit(data, w, b, { x: p.rect.x + p.rect.w - Math.round(p.rect.w * 0.045) - b.width, y: p.rect.y + p.rect.h - Math.round(p.rect.h * 0.03) - b.height, w: b.width, h: b.height }, 'contain')
      }
      continue
    }
    if (!p.foot) continue
    if (full) fade(data, w, p.rect, Math.round(p.foot.h * 2.6), isDark(ink) ? [255, 255, 255] : [0, 0, 0])
    drawFooter(data, w, p.foot, { logo, lines, qr, ink, narrow: p.rect.w < 800 })
  }
  return { data, width: w, height: h }
}
