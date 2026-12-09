import { describe, it, expect } from 'vitest'
import { aiAssist, chromaKey, detectScreen, autoCalibrate } from '../../src/core'
import { DEFAULT_KEY } from '../../src/shared/types'
import { paint, px, SKIN } from './helpers'

const SCREEN: [number, number, number] = [20, 170, 70]
const WALL: [number, number, number] = [180, 170, 150]
const SHIRT: [number, number, number] = [60, 110, 50]   // dark green top: the key removes it completely
const W = 400, H = 500

const inBody = (x: number, y: number) => Math.hypot((x - 200) / 90, (y - 320) / 175) < 1
const inHead = (x: number, y: number) => Math.hypot(x - 200, y - 110) < 42
const inShirt = (x: number, y: number) => x > 150 && x < 250 && y > 250 && y < 380
const inGap = (x: number, y: number) => x > 185 && x < 215 && y > 400 && y < 450 // screen seen through a real gap

function scene(opts: { wall?: boolean } = {}) {
  return paint(W, H, (x, y) => {
    let c: readonly number[] = opts.wall && y < 100 ? WALL : SCREEN
    if (inBody(x, y) || inHead(x, y)) c = SKIN
    if (inShirt(x, y)) c = SHIRT
    if (inGap(x, y)) c = SCREEN
    return c
  })
}
/** what a person-cutout model returns: the whole person (gap included, slightly fattened), soft-free */
function aiPlane() {
  const a = new Uint8Array(W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (Math.hypot((x - 200) / 94, (y - 320) / 179) < 1 || Math.hypot(x - 200, y - 110) < 45) a[y * W + x] = 255
  }
  return a
}
const key = { ...DEFAULT_KEY, keyColor: SCREEN }

describe('detectScreen', () => {
  const backdrop = (bg: readonly number[]) => paint(300, 400, (x, y) => (Math.hypot((x - 150) / 60, (y - 230) / 150) < 1 ? SKIN : bg))
  it('finds a green screen and its colour', () => {
    const s = detectScreen(backdrop([30, 160, 80]))!
    expect(s.kind).toBe('green')
    expect(Math.abs(s.color[1] - 160)).toBeLessThan(6); expect(Math.abs(s.color[0] - 30)).toBeLessThan(6)
    expect(s.share).toBeGreaterThan(0.5)
  })
  it('finds a blue screen', () => {
    const s = detectScreen(backdrop([25, 70, 200]))!
    expect(s.kind).toBe('blue'); expect(Math.abs(s.color[2] - 200)).toBeLessThan(6)
  })
  it('finds a dull, badly lit green screen', () => {
    const s = detectScreen(backdrop([95, 130, 100]))!
    expect(s.kind).toBe('green'); expect(Math.abs(s.color[1] - 130)).toBeLessThan(6)
  })
  it('picks the screen, not green clothing, from the frame border', () => {
    const f = paint(300, 400, (x, y) => (Math.hypot((x - 150) / 110, (y - 230) / 160) < 1 ? [40, 200, 40] : [30, 150, 90]))
    expect(Math.abs(detectScreen(f)!.color[2] - 90)).toBeLessThan(6)
  })
  it('reports nothing when there is no screen, and calibration falls back to standard green', () => {
    const room = backdrop([205, 200, 190])
    expect(detectScreen(room)).toBeUndefined()
    expect(autoCalibrate(room)).toEqual([0, 177, 64])
  })
})

describe('aiAssist (ai safety net on a green key)', () => {
  const src = scene()
  const keyed = chromaKey(src, key)
  const ai = aiPlane()
  const r = aiAssist(src, keyed, ai, key)
  it('the key alone loses the dark green top', () => {
    expect(px(keyed, 200, 320)[3]).toBeLessThan(200)
  })
  it('brings the green top back, in its own colour', () => {
    let solid = 0, tot = 0
    for (let y = 262; y < 368; y += 3) for (let x = 162; x < 238; x += 3) { tot++; if (px(r.image, x, y)[3] >= 250) solid++ }
    expect(solid / tot).toBeGreaterThan(0.97)
    const c = px(r.image, 200, 320)
    expect(Math.abs(c[1] - SHIRT[1])).toBeLessThan(4); expect(Math.abs(c[0] - SHIRT[0])).toBeLessThan(4)
    expect(r.filled).toBeGreaterThan(0.01)
  })
  it('known limit: a top in exactly the screen\'s hue, only darker, looks like a shadow on the screen and stays keyed', () => {
    const s = paint(W, H, (x, y) => (inShirt(x, y) ? [13, 110, 45] : inBody(x, y) || inHead(x, y) ? SKIN : SCREEN))
    const kd = chromaKey(s, key)
    expect(px(aiAssist(s, kd, ai, key).image, 200, 320)[3]).toBeLessThan(128)
  })
  it('a real gap that shows the screen stays see-through even though the ai filled it', () => {
    expect(px(r.image, 200, 425)[3]).toBe(0)
  })
  it('never removes anything the key kept, and leaves the screen alone', () => {
    for (let i = 3; i < keyed.data.length; i += 4) if (r.image.data[i] < keyed.data[i]) throw new Error(`alpha lowered at ${(i - 3) / 4}`)
    expect(px(r.image, 20, 20)[3]).toBe(0); expect(px(r.image, 380, 480)[3]).toBe(0)
  })
  it('accepts the ai result as rgba too', () => {
    const rgba = new Uint8ClampedArray(W * H * 4)
    for (let i = 0; i < W * H; i++) rgba[i * 4 + 3] = ai[i]
    expect(aiAssist(src, keyed, rgba, key).filled).toBeCloseTo(r.filled, 5)
  })
  it('an ai that sees nobody changes nothing', () => {
    const none = aiAssist(src, keyed, new Uint8Array(W * H), key)
    expect(none.filled).toBe(0); expect(none.restored).toBe(0)
    expect(Buffer.from(none.image.data).equals(Buffer.from(keyed.data))).toBe(true)
  })
  it('a head reaching past the top of the screen comes back; the wall beside it does not', () => {
    const s = scene({ wall: true }), k = { ...key, stage: { left: 0, right: 0, top: 0.2, bottom: 0 } }
    const kd = chromaKey(s, k)
    expect(px(kd, 200, 85)[3]).toBe(0) // the stage trim cut the top of the head off
    const res = aiAssist(s, kd, ai, k)
    expect(px(res.image, 200, 85)[3]).toBe(255)
    expect(px(res.image, 40, 50)[3]).toBe(0)
    expect(res.restored).toBeGreaterThan(0.001)
  })
})
