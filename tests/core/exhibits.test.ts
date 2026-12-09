import { describe, it, expect } from 'vitest'
import { composeScene, detectTrim, layoutSheet, sceneSourceRect } from '../../src/core'
import type { RGBAImage } from '../../src/core'
import { solid, px } from './helpers'
import {
  GENERAL_EXHIBIT, manifestFor, nameFromFile, orientationFor, parseManifest, photoSize, sceneForImage, scenesForExhibit, slugify
} from '../../src/shared/exhibits'
import type { BackgroundScene } from '../../src/shared/types'

/** white page with an artwork panel and (optionally) printer's crop marks around it */
function printFile(W: number, H: number, box: { l: number; t: number; r: number; b: number }, o: { marks?: boolean; panel?: [number, number, number] } = {}): RGBAImage {
  const img = solid(W, H, [255, 255, 255, 255])
  const set = (x: number, y: number, c: [number, number, number]) => { const i = (y * W + x) * 4; img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2] }
  if (o.panel) for (let y = box.t; y < box.b; y++) for (let x = box.l; x < box.r; x++) set(x, y, o.panel)
  else for (let y = box.t + 40; y < box.t + 70; y++) for (let x = box.l + 40; x < box.l + 90; x++) set(x, y, [200, 20, 30]) // small motif
  if (o.marks) {
    const k: [number, number, number] = [0, 0, 0], L = 20, gap = 8
    for (const y of [box.t, box.b - 1]) for (let x = 0; x < L; x++) { set(box.l - gap - L + x, y, k); set(box.r + gap + x, y, k) }
    for (const x of [box.l, box.r - 1]) for (let y = 0; y < L; y++) { set(x, box.t - gap - L + y, k); set(x, box.b + gap + y, k) }
  }
  return img
}

describe('detectTrim', () => {
  it('finds the trim box from crop marks on a white page', () => {
    const t = detectTrim(printFile(400, 600, { l: 60, t: 80, r: 340, b: 520 }, { marks: true }))!
    expect(t).not.toBeNull()
    expect(t.left * 400).toBeGreaterThan(60); expect(t.left * 400).toBeLessThan(66)
    expect(t.top * 600).toBeGreaterThan(80); expect(t.top * 600).toBeLessThan(86)
    expect(t.right * 400).toBeGreaterThan(60); expect(t.right * 400).toBeLessThan(66)
    expect(t.bottom * 600).toBeGreaterThan(80); expect(t.bottom * 600).toBeLessThan(86)
  })
  it('finds the trim line when the marks run on into a dark bleed (marks inside the panel, white halo)', () => {
    const W = 500, H = 400, img = solid(W, H, [255, 255, 255, 255])
    const set = (x: number, y: number, v: number) => { const i = (y * W + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = v }
    for (let y = 20; y < 380; y++) for (let x = 20; x < 480; x++) set(x, y, 30) // panel incl. 20px bleed; trim box (40,40)-(460,360)
    const tl = 40, br = [459, 359]
    for (const y of [tl, br[1]]) for (let x = 0; x < 60; x++) { for (const d of [-2, 2]) { if (x >= 20) { set(x, y + d, 255); set(W - 1 - x, y + d, 255) } } set(x, y, 0); set(W - 1 - x, y, 0) }
    for (const x of [tl, br[0]]) for (let y = 0; y < 60; y++) { for (const d of [-2, 2]) { if (y >= 20) { set(x + d, y, 255); set(x + d, H - 1 - y, 255) } } set(x, y, 0); set(x, H - 1 - y, 0) }
    const t = detectTrim(img)!
    expect(t.left * W).toBeGreaterThan(40); expect(t.left * W).toBeLessThan(46)
    expect(t.top * H).toBeGreaterThan(40); expect(t.top * H).toBeLessThan(46)
    expect(t.bottom * H).toBeGreaterThan(40); expect(t.bottom * H).toBeLessThan(46)
  })
  it('trims a plain margin around a solid panel', () => {
    const t = detectTrim(printFile(500, 400, { l: 25, t: 30, r: 475, b: 370 }, { panel: [20, 20, 20] }))!
    expect(t.left * 500).toBeCloseTo(26.5, 0); expect(t.top * 400).toBeCloseTo(31.2, 0)
  })
  it('leaves full-bleed art and art that merely sits on a white page alone', () => {
    expect(detectTrim(solid(300, 300, [200, 200, 210, 255]))).toBeNull()
    expect(detectTrim(printFile(400, 600, { l: 60, t: 80, r: 340, b: 520 }))).toBeNull() // small motif, no marks
  })
})

describe('scene framing', () => {
  it('sceneSourceRect trims, then cover-fits, panning to focus', () => {
    const r = sceneSourceRect(1000, 1000, 100, 200, { left: 0.1, right: 0.1, top: 0, bottom: 0 }, { x: 0, y: 0.5 })
    expect(r.h).toBeCloseTo(1000); expect(r.w).toBeCloseTo(500); expect(r.x).toBeCloseTo(100) // left edge of the trimmed area
    const c = sceneSourceRect(1000, 1000, 100, 200, undefined, { x: 1, y: 0.5 })
    expect(c.x + c.w).toBeCloseTo(1000)
  })
  it('composeScene honours crop: trimmed border never shows', () => {
    const scene = solid(200, 300, [255, 255, 255, 255])
    for (let y = 30; y < 270; y++) for (let x = 20; x < 180; x++) { const i = (y * 200 + x) * 4; scene.data[i] = 10; scene.data[i + 1] = 10; scene.data[i + 2] = 10 }
    const out = composeScene({ subject: solid(2, 2, [0, 0, 0, 0]), scene, anchor: { x: 0.5, y: 1, scale: 0.01 }, outW: 160, outH: 240, crop: { left: 0.1, right: 0.1, top: 0.1, bottom: 0.1 } })
    for (const [x, y] of [[1, 1], [158, 1], [1, 238], [158, 120]]) expect(px(out, x, y)[0]).toBeLessThan(40)
  })
  it('landscape sheets are the paper turned sideways; strips stay upright', () => {
    const photo = solid(180, 120, [50, 50, 50, 255])
    const L = { id: 'x', name: 'x', size: '4x6' as const, photosPerSheet: 1 as const, showLogo: false, qrCode: false }
    const s = layoutSheet(L, [photo], { landscape: true })
    expect([s.width, s.height]).toEqual([1800, 1200])
    const strip = layoutSheet({ ...L, size: '2x6-strip', photosPerSheet: 3 }, [photo], { landscape: true })
    expect([strip.width, strip.height]).toEqual([1200, 1800])
  })
})

describe('exhibit helpers', () => {
  const sc = (id: string, exhibitId?: string, enabled = true): BackgroundScene => ({ id, name: id, category: 'x', file: id, anchor: { x: 0.5, y: 1, scale: 0.8 }, enabled, exhibitId })
  const all = [sc('a'), sc('b', 'banksy'), sc('c', 'banksy', false), sc('d', 'dino')]
  it('scenesForExhibit shows only the active exhibit; general when unset; general fallback when empty', () => {
    expect(scenesForExhibit(all, 'banksy').map(s => s.id)).toEqual(['b'])
    expect(scenesForExhibit(all).map(s => s.id)).toEqual(['a'])
    expect(scenesForExhibit(all, GENERAL_EXHIBIT.id).map(s => s.id)).toEqual(['a'])
    expect(scenesForExhibit(all, 'gone').map(s => s.id)).toEqual(['a'])
  })
  it('photoSize follows the backdrop shape', () => {
    expect(photoSize(undefined, 1)).toEqual([1200, 1800])
    expect(photoSize({ orientation: 'landscape' }, 1)).toEqual([1800, 1200])
    expect(photoSize({ orientation: 'landscape' }, 4)).toEqual([1200, 800])
  })
  it('names and ids from files', () => {
    expect(slugify('Banksy — Chicago 2027')).toBe('banksy-chicago-2027')
    expect(slugify('Café Müller')).toBe('cafe-muller')
    expect(nameFromFile('02_girl-with-balloon.JPG')).toBe('girl with balloon')
    expect(nameFromFile('3.jpg')).toBe('3')
  })
  it('orientation from trimmed aspect', () => {
    expect(orientationFor(2000, 1500)).toBe('landscape')
    expect(orientationFor(1500, 2000)).toBe('portrait')
    expect(orientationFor(1000, 1000, { left: 0, right: 0, top: 0.2, bottom: 0.2 })).toBe('landscape')
  })
  it('parseManifest is tolerant and clamps', () => {
    const m = parseManifest({ name: ' Banksy ', scenes: { '3.jpg': { name: 'flower thrower', orientation: 'landscape', anchor: { x: 2, y: 0.9, scale: 'big' }, crop: { left: 0.9 } }, 'notes.txt': {}, '4.jpg': 'nope' } })
    expect(m.name).toBe('Banksy')
    expect(Object.keys(m.scenes)).toEqual(['3.jpg'])
    expect(m.scenes['3.jpg'].anchor).toEqual({ x: 1, y: 0.9, scale: 0.8 })
    expect(m.scenes['3.jpg'].crop).toEqual({ left: 0.45, right: 0, top: 0, bottom: 0 })
    expect(parseManifest('garbage')).toEqual({ name: undefined, location: undefined, scenes: {} })
  })
  it('sceneForImage: manifest wins, then detected trim, then defaults; manifestFor round-trips', () => {
    const auto = sceneForImage({ id: 'b-5', exhibitId: 'b', fileName: '5.jpg', file: 'exhibits/b/5.jpg', width: 1349, height: 1011, detectedCrop: { left: 0.04, right: 0.04, top: 0.05, bottom: 0.05 } })
    expect(auto.orientation).toBe('landscape'); expect(auto.crop?.left).toBe(0.04); expect(auto.enabled).toBe(true)
    const tuned = sceneForImage({ id: 'b-4', exhibitId: 'b', fileName: '4.jpg', file: 'exhibits/b/4.jpg', width: 1500, height: 2000, entry: { name: 'girl with balloon', anchor: { x: 0.7, y: 0.95, scale: 0.7 } } })
    expect(tuned.name).toBe('girl with balloon'); expect(tuned.anchor).toEqual({ x: 0.7, y: 0.95, scale: 0.7 }); expect(tuned.orientation).toBe('portrait')
    const m = manifestFor({ id: 'b', name: 'B' }, [auto, tuned, sc('z')], s => s.file.split('/').pop()!)
    expect(Object.keys(m.scenes)).toEqual(['5.jpg', '4.jpg'])
    const again = sceneForImage({ id: 'x', exhibitId: 'b', fileName: '4.jpg', file: 'f', width: 1500, height: 2000, entry: parseManifest(JSON.parse(JSON.stringify(m))).scenes['4.jpg'] })
    expect(again.anchor).toEqual(tuned.anchor); expect(again.name).toBe(tuned.name)
  })
})
