import { describe, it, expect } from 'vitest'
import { chromaKey, autoCalibrate, keyQuality } from '../../src/core'
import { DEFAULT_KEY } from '../../src/shared/types'
import { measureScreen } from '../../src/core/keying/chromaKey'
import { synth, px, paint, GREEN, SKIN } from './helpers'

const P = { ...DEFAULT_KEY, keyColor: GREEN }

describe('chromaKey', () => {
  const s = synth(400, 300)
  const out = chromaKey(s.img, P)
  it('keeps shape', () => {
    expect(out.width).toBe(400); expect(out.height).toBe(300)
    expect(out.data.length).toBe(400 * 300 * 4)
  })
  it('background alpha ~ 0', () => {
    for (const [x, y] of [[5, 5], [390, 10], [20, 290], [300, 150]]) expect(px(out, x, y)[3]).toBeLessThan(5)
  })
  it('subject alpha ~ 255 incl. near-green clothing', () => {
    expect(px(out, s.cx, s.cy)[3]).toBeGreaterThan(250)
    expect(px(out, 200, 240)[3]).toBeGreaterThan(250)
  })
  it('soft edge yields partial alpha somewhere', () => {
    let semi = 0
    for (let i = 3; i < out.data.length; i += 4) if (out.data[i] > 20 && out.data[i] < 235) semi++
    expect(semi).toBeGreaterThan(0)
  })
  it('soft edges get partial alpha that follows the real coverage', () => {
    // the skin circle's edge is a 4px ramp: coverage 0.75 / 0.5 / 0.25 at 1px steps outward from d = rad - 1
    const y = Math.round(s.cy), x0 = Math.round(s.cx + s.rad)
    const a = (dx: number) => px(out, x0 + dx, y)[3] / 255
    expect(a(2)).toBeLessThan(0.03)
    expect(Math.abs(a(1) - 0.25)).toBeLessThan(0.2)
    expect(Math.abs(a(0) - 0.5)).toBeLessThan(0.2)
    expect(Math.abs(a(-1) - 0.75)).toBeLessThan(0.2)
    expect(a(-3)).toBeGreaterThan(0.98)
    expect(a(1)).toBeLessThan(a(0)); expect(a(0)).toBeLessThan(a(-1))
  })
  it('soft edges blend into a new background without a green fringe', () => {
    const y = Math.round(s.cy), x0 = Math.round(s.cx + s.rad)
    for (const dx of [-1, 0, 1]) {
      const [r, g, b, al] = px(out, x0 + dx, y), t = al / 255
      const over = [r * t + 128 * (1 - t), g * t + 128 * (1 - t), b * t + 128 * (1 - t)] // over neutral grey
      expect(over[1] - Math.max(over[0], over[2])).toBeLessThan(3)
    }
  })
  it('removes green spill from the rim of a neutral subject', () => {
    // grey subject whose outer 6px picked up green light bounced off the screen
    const W = 400, H = 300, cx = 200, cy = 150, rad = 90
    const img = paint(W, H, (x, y) => {
      const d = Math.hypot(x - cx, y - cy)
      return d >= rad ? GREEN : d > rad - 6 ? [175, 205, 170] : [180, 180, 180]
    })
    const o = chromaKey(img, P)
    const ex = (p: number[]) => p[1] - Math.max(p[0], p[2])
    for (const [x, y] of [[cx + rad - 3, cy], [cx, cy - rad + 3], [cx - rad + 2, cy]]) {
      expect(ex(px(img, x, y))).toBe(30)
      expect(px(o, x, y)[3]).toBeGreaterThan(200)
      expect(ex(px(o, x, y))).toBeLessThan(30 * 0.25)
    }
    expect(px(o, cx, cy).slice(0, 3)).toEqual([180, 180, 180]) // the subject itself is untouched
  })
  it('keeps the colour of green clothing (a sage patch is not spill)', () => {
    const [x, y] = [Math.round((s.sage.x0 + s.sage.x1) / 2), Math.round((s.sage.y0 + s.sage.y1) / 2)]
    const before = px(s.img, x, y), after = px(out, x, y)
    const ex = (p: number[]) => p[1] - Math.max(p[0], p[2])
    expect(ex(before)).toBe(40)
    expect(after[3]).toBeGreaterThan(250)
    expect(ex(after)).toBeGreaterThan(ex(before) * 0.8)
  })
  it('keeps dark clothing and hair when the screen is unevenly lit, and keys out cast shadows', () => {
    // light falls off from 100% (top left) to 45% (bottom right); the guest's shadow darkens the screen by half
    const W = 480, H = 320
    const shade = (x: number, y: number) => {
      const inside = Math.min(x - 200, 290 - x, y - 150) / 10 // soft-edged shadow box, 10px penumbra
      return 1 - 0.5 * Math.max(0, Math.min(1, inside))
    }
    const img = paint(W, H, (x, y) => {
      if (x >= 300 && x < 420 && y >= 200) return [26, 30, 44] // navy jacket
      if (Math.hypot(x - 360, y - 150) < 45) return [42, 32, 28] // dark brown hair
      const f = (1 - 0.55 * (x / W + y / H) / 2) * shade(x, y)
      return [GREEN[0] * f, GREEN[1] * f, GREEN[2] * f]
    })
    const o = chromaKey(img, P)
    expect(px(o, 360, 260)[3]).toBeGreaterThan(250) // jacket
    expect(px(o, 360, 150)[3]).toBeGreaterThan(250) // hair
    expect(px(o, 465, 305)[3]).toBeLessThan(5)      // darkest corner of the screen
    for (const [x, y] of [[245, 260], [205, 260], [285, 260], [245, 155]]) expect(px(o, x, y)[3]).toBeLessThan(5) // shadow
    expect(px(o, 360, 260).slice(0, 3)).toEqual([26, 30, 44]) // and the jacket keeps its colour
  })
  it('keys a blue screen too', () => {
    const BLUE: [number, number, number] = [20, 60, 200]
    const img = paint(200, 150, (x, y) => (Math.hypot(x - 100, y - 75) < 40 ? SKIN : BLUE))
    const o = chromaKey(img, { ...P, keyColor: BLUE })
    expect(px(o, 5, 5)[3]).toBeLessThan(5)
    expect(px(o, 100, 75)[3]).toBeGreaterThan(250)
    expect(px(o, 100, 75).slice(0, 3)).toEqual(SKIN)
  })
  it('edge shrink erodes the matte', () => {
    const a = (r: number) => { const o = chromaKey(s.img, { ...P, edgeShrink: r }); let n = 0; for (let i = 3; i < o.data.length; i += 4) n += o.data[i]; return n }
    expect(a(3)).toBeLessThan(a(0))
  })
  it('removes isolated specks and fills tiny holes', () => {
    const t = synth(400, 300)
    const set = (x: number, y: number, c: number[]) => { const j = (y * 400 + x) * 4; t.img.data[j] = c[0]; t.img.data[j + 1] = c[1]; t.img.data[j + 2] = c[2] }
    for (let y = 20; y < 23; y++) for (let x = 20; x < 23; x++) set(x, y, [224, 172, 140]) // speck in bg
    for (let y = 100; y < 102; y++) for (let x = 200; x < 202; x++) set(x, y, [0, 177, 64]) // hole in face
    const o = chromaKey(t.img, { ...P, edgeShrink: 0 })
    expect(px(o, 21, 21)[3]).toBe(0)
    expect(px(o, 200, 100)[3]).toBe(255)
  })
  it('does not mutate input', () => {
    const c = synth(40, 30); const copy = new Uint8ClampedArray(c.img.data)
    chromaKey(c.img, P)
    expect(c.img.data).toEqual(copy)
  })
})

describe('autoCalibrate / keyQuality', () => {
  it('finds the green', () => {
    const s = synth(400, 300)
    const [r, g, b] = autoCalibrate(s.img)
    expect(Math.abs(r - 0)).toBeLessThan(6); expect(Math.abs(g - 177)).toBeLessThan(6); expect(Math.abs(b - 64)).toBeLessThan(6)
  })
  it('falls back on non-green image', () => {
    expect(autoCalibrate({ data: new Uint8ClampedArray(16 * 16 * 4).fill(128), width: 16, height: 16 })).toEqual([0, 177, 64])
  })
  it('good key is ok, bad key has tips', () => {
    const s = synth(400, 300)
    const good = keyQuality(s.img, { ...P, smoothness: 0.2 })
    expect(good.coverage).toBeGreaterThan(0.5)
    const bad = keyQuality(s.img, { ...P, keyColor: [200, 40, 40] })
    expect(bad.ok).toBe(false)
    expect(bad.tips.length).toBeGreaterThan(0)
    expect(typeof bad.tips[0]).toBe('string')
  })
})

describe('measureScreen', () => {
  it('follows the real screen colour across a falloff and fills in behind the subject', () => {
    const W = 480, H = 320
    const img = paint(W, H, (x, y) => {
      if (Math.hypot(x - 240, y - 160) < 60) return SKIN
      const f = 1 - 0.5 * x / W
      return [0, 177 * f, 64 * f]
    })
    const m = measureScreen(img, GREEN)
    expect(m.found).toBeGreaterThan(0.5)
    const g = (x: number, y: number) => m.g[Math.floor(y / m.cs) * m.gw + Math.floor(x / m.cs)]
    expect(Math.abs(g(10, 10) - 177 * (1 - 0.5 * 10 / W))).toBeLessThan(6)
    expect(Math.abs(g(470, 300) - 177 * (1 - 0.5 * 470 / W))).toBeLessThan(6)
    expect(Math.abs(g(240, 160) - 177 * 0.75)).toBeLessThan(12) // behind the subject: filled in from around it
  })
  it('reports no screen on a picture without one', () => {
    expect(measureScreen(paint(64, 64, () => [128, 128, 128]), GREEN).found).toBe(0)
  })
})

describe('performance', () => {
  it('keys 1920x1280 in < 400ms', () => {
    const s = synth(1920, 1280)
    chromaKey(synth(200, 150).img, P) // warm up
    const t = performance.now()
    chromaKey(s.img, P)
    const ms = performance.now() - t
    console.log('key 1920x1280 ms', Math.round(ms))
    expect(ms).toBeLessThan(400)
  })
})

describe('stage (garbage matte)', () => {
  // a frame whose left third is NOT green (a wall the camera sees past the screen edge) and the rest is green
  const W = 60, H = 40
  const wall = (x: number) => x < 20
  const img = () => {
    const d = new Uint8ClampedArray(W * H * 4)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const j = (y * W + x) * 4
      if (wall(x)) { d[j] = 170; d[j + 1] = 165; d[j + 2] = 160 } else { d[j] = 0; d[j + 1] = 177; d[j + 2] = 64 }
      d[j + 3] = 255
    }
    return { data: d, width: W, height: H }
  }
  const alphaAt = (o: { data: Uint8ClampedArray }, x: number, y: number) => o.data[(y * W + x) * 4 + 3]
  it('without a stage the wall survives; with the stage it is removed', async () => {
    const { chromaKey } = await import('../../src/core/keying/chromaKey')
    const { DEFAULT_KEY } = await import('../../src/shared/types')
    const base = chromaKey(img(), { ...DEFAULT_KEY, edgeShrink: 0 })
    expect(alphaAt(base, 5, 20)).toBeGreaterThan(200) // wall kept (bug the testers saw)
    const staged = chromaKey(img(), { ...DEFAULT_KEY, edgeShrink: 0, stage: { left: 0.4, right: 0, top: 0, bottom: 0 } })
    expect(alphaAt(staged, 5, 20)).toBe(0)
    expect(alphaAt(staged, 45, 20)).toBe(0) // green still keyed out
  })
  it('clamps absurd values and ignores NaN', async () => {
    const { applyStage } = await import('../../src/core/keying/chromaKey')
    const a = new Uint8Array(100 * 100).fill(255)
    applyStage(a, 100, 100, { left: 5, right: Number.NaN, top: -1, bottom: 0 })
    expect(a[50 * 100 + 44]).toBe(0)   // left clamped to 45%
    expect(a[50 * 100 + 46]).toBe(255) // centre kept
  })
})

describe('leftovers far from the group', () => {
  // a 400 x 300 matte: one solid person in the middle, and things around them
  const W = 400, H = 300
  const matte = () => {
    const a = new Uint8Array(W * H)
    const box = (x0: number, y0: number, x1: number, y1: number, v: number) => { for (let y = y0; y < y1; y++) a.fill(v, y * W + x0, y * W + x1) }
    box(170, 60, 230, 280, 255) // the person
    return { a, box, at: (x: number, y: number) => a[y * W + x] }
  }

  it('removes a faint crease in the cloth that is nowhere near anybody', async () => {
    const { dropStrays } = await import('../../src/core/keying/chromaKey')
    const m = matte()
    for (let i = 0; i < 60; i++) m.box(20 + i, 200 + i, 23 + i, 201 + i, 110) // thin diagonal stroke, half transparent
    dropStrays(m.a, W, H)
    expect(m.at(50, 230)).toBe(0)
    expect(m.at(200, 150)).toBe(255)
  })

  it('keeps soft parts close to somebody (hair, a shadow at the feet) and solid things further away (a ball, a hat)', async () => {
    const { dropStrays } = await import('../../src/core/keying/chromaKey')
    const m = matte()
    m.box(233, 70, 237, 74, 90)      // a wisp just beside the head
    m.box(40, 40, 52, 52, 250)       // a ball in the air
    m.box(330, 20, 390, 120, 120)    // something large and see-through
    m.box(300, 250, 302, 252, 255)   // a speck too small to be a thing
    dropStrays(m.a, W, H)
    expect(m.at(234, 71)).toBe(90)
    expect(m.at(45, 45)).toBe(250)
    expect(m.at(350, 60)).toBe(120)
    expect(m.at(300, 250)).toBe(0)
  })

  it('leaves an empty stage empty and a matte without leftovers untouched', async () => {
    const { dropStrays } = await import('../../src/core/keying/chromaKey')
    const empty = new Uint8Array(W * H)
    dropStrays(empty, W, H)
    expect(empty.some(v => v > 0)).toBe(false)
    const m = matte(), before = m.a.slice()
    dropStrays(m.a, W, H)
    expect(Buffer.from(m.a).equals(Buffer.from(before))).toBe(true)
  })

  it('a dark fold on the screen does not end up in the cut-out', () => {
    // green screen with a person, and a thin, nearly black fold far to the left (cloth meeting the floor)
    const s = synth(480, 320)
    for (let i = 0; i < 70; i++) for (let t = 0; t < 3; t++) s.img.data.set([14, 34, 18, 255], ((210 + i) * 480 + 24 + Math.round(i * 0.5) + t) * 4)
    const o = chromaKey(s.img, { ...P, edgeShrink: 0 })
    let left = 0
    for (let y = 200; y < 290; y++) for (let x = 10; x < 80; x++) left += o.data[(y * 480 + x) * 4 + 3]
    expect(left).toBe(0)
  })

  describe('in the live preview (a small copy of the matte, looked at a few times a second)', () => {
    it('hides the crease and its rim, never the person, and says nothing when there is nothing to hide', async () => {
      const { strayMask } = await import('../../src/core/keying/chromaKey')
      expect(strayMask(matte().a, W, H)).toBeUndefined()
      expect(strayMask(new Uint8Array(W * H), W, H)).toBeUndefined()
      const m = matte()
      for (let i = 0; i < 60; i++) m.box(20 + i, 200 + i, 23 + i, 201 + i, 110)
      const before = m.a.slice(), k = strayMask(m.a, W, H)!
      expect(Buffer.from(m.a).equals(Buffer.from(before))).toBe(true) // the matte it was given is not changed
      expect(k[230 * W + 50]).toBe(0)   // on the stroke
      expect(k[229 * W + 50]).toBe(0)   // one cell beside it: the soft rim
      expect(k[225 * W + 50]).toBe(255) // further off
      for (let y = 60; y < 280; y++) for (let x = 169; x < 231; x++) expect(k[y * W + x]).toBe(255)
    })

    it('a small solid thing away from the group shows, as it will in the photo', async () => {
      const { strayMask } = await import('../../src/core/keying/chromaKey')
      const m = matte()
      m.box(40, 40, 46, 46, 250) // a ball: 36 cells here, a few hundred pixels of the frame
      for (let i = 0; i < 60; i++) m.box(20 + i, 200 + i, 23 + i, 201 + i, 110)
      const k = strayMask(m.a, W, H)!
      expect(k[43 * W + 43]).toBe(255)
      expect(k[230 * W + 50]).toBe(0)
    })

    it('a place hidden last time stays hidden while nothing is there, and shows at once when somebody steps into it', async () => {
      const { strayMask } = await import('../../src/core/keying/chromaKey')
      const m = matte()
      for (let i = 0; i < 60; i++) m.box(20 + i, 200 + i, 23 + i, 201 + i, 110)
      const first = strayMask(m.a, W, H)!
      // the next look misses the faint stroke altogether (camera noise): it must not pop back in
      const second = strayMask(matte().a, W, H, first)!
      expect(second[230 * W + 50]).toBe(0)
      // somebody now stands where the stroke was
      const moved = matte()
      moved.box(30, 150, 90, 290, 255)
      const third = strayMask(moved.a, W, H, second)
      for (let y = 150; y < 290; y++) for (let x = 29; x < 91; x++) expect(third?.[y * W + x] ?? 255).toBe(255)
    })
  })
})
