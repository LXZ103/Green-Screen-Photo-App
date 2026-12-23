import { describe, it, expect } from 'vitest'
import { cutBy, placeSubject, subjectBox, type RGBAImage } from '../../src/core'
import type { SubjectBox } from '../../src/core/compose/fit'

/** a keyed camera frame: everything see-through except the given rectangles (people) */
const keyed = (w: number, h: number, people: [number, number, number, number][]): RGBAImage => {
  const data = new Uint8ClampedArray(w * h * 4)
  for (const [x0, y0, x1, y1] of people) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data[(y * w + x) * 4 + 3] = 255
  return { data, width: w, height: h }
}

describe('finding the group in the camera frame', () => {
  it('gives the outline of the people as fractions of the frame', () => {
    const b = subjectBox(keyed(600, 400, [[240, 80, 360, 360]]))!
    expect(b.x0).toBeCloseTo(0.4, 2); expect(b.x1).toBeCloseTo(0.6, 2); expect(b.y0).toBeCloseTo(0.2, 2); expect(b.y1).toBeCloseTo(0.9, 2)
  })
  it('takes in everybody, and ignores specks and small leftovers of the screen', () => {
    const one = subjectBox(keyed(600, 400, [[240, 80, 360, 360]]))!
    const withJunk = subjectBox(keyed(600, 400, [[240, 80, 360, 360], [50, 50, 53, 53], [20, 300, 40, 320]]))!
    expect(withJunk).toEqual(one)
    const two = subjectBox(keyed(600, 400, [[240, 80, 360, 360], [420, 110, 520, 360]]))!
    expect(two.x0).toBeCloseTo(0.4, 2); expect(two.x1).toBeCloseTo(520 / 600, 2); expect(two.y0).toBeCloseTo(0.2, 2)
  })
  it('says nobody is there for an empty stage, a stray scrap, or a frame where nothing was removed', () => {
    expect(subjectBox(keyed(600, 400, []))).toBeUndefined()
    expect(subjectBox(keyed(600, 400, [[20, 300, 40, 320]]))).toBeUndefined()
    expect(subjectBox(keyed(600, 400, [[0, 0, 600, 400]]))).toBeUndefined()
  })
  it('knows when the camera itself cut somebody off', () => {
    expect(cutBy({ x0: 0.3, y0: 0.1, x1: 0.7, y1: 0.95 })).toEqual({ left: false, right: false, top: false, bottom: false })
    expect(cutBy({ x0: 0, y0: 0, x1: 1, y1: 1 })).toEqual({ left: true, right: true, top: true, bottom: true })
    expect(cutBy({ x0: 0.3, y0: 0.1, x1: 0.7, y1: 0.99 }).bottom).toBe(true)
  })
})

describe('where the group goes in the photo', () => {
  // a 16:9 camera, a landscape 6x4 photo, and a scene whose guests stand on a line 96% of the way down
  const FW = 1920, FH = 1080, W = 1800, H = 1200
  const anchor = { x: 0.5, y: 0.96, scale: 0.67 }
  const ground = anchor.y * H
  const onTheMark: SubjectBox = { x0: 0.4, y0: 0.1, x1: 0.6, y1: 0.96 }
  const feet = (p: { top: number; h: number }, b: SubjectBox) => p.top + b.y1 * p.h
  const head = (p: { top: number; h: number }, b: SubjectBox) => p.top + b.y0 * p.h
  const middle = (p: { left: number; w: number }, b: SubjectBox) => p.left + (b.x0 + b.x1) / 2 * p.w
  const tall = (p: { h: number }, b: SubjectBox) => (b.y1 - b.y0) * p.h

  it('without knowing where the group is, the scene alone decides (feet on its line, centred on its mark)', () => {
    const r = placeSubject({ x: 0.5, y: 1, scale: 0.78 }, 1920, 1080, 1200, 1800)
    expect(r.h).toBeCloseTo(1404); expect(r.top + r.h).toBeCloseTo(1800); expect(r.left + r.w / 2).toBeCloseTo(600)
    expect(r.w / r.h).toBeCloseTo(16 / 9, 5)
  })

  it('stands the group on the scene’s ground line and centres it on the scene’s mark', () => {
    const p = placeSubject(anchor, FW, FH, W, H, onTheMark)
    expect(feet(p, onTheMark)).toBeCloseTo(ground, 1)
    expect(middle(p, onTheMark)).toBeCloseTo(anchor.x * W, 1)
    expect(p.w / p.h).toBeCloseTo(FW / FH, 5) // never stretched
  })

  it('wherever they stood left or right of the camera, they end up on the mark', () => {
    for (const shift of [-0.3, -0.1, 0.2, 0.35]) {
      const b = { ...onTheMark, x0: onTheMark.x0 + shift, x1: onTheMark.x1 + shift }
      expect(middle(placeSubject(anchor, FW, FH, W, H, b), b)).toBeCloseTo(anchor.x * W, 1)
    }
    const offCentre = { ...anchor, x: 0.28 }
    expect(middle(placeSubject(offCentre, FW, FH, W, H, onTheMark), onTheMark)).toBeCloseTo(0.28 * W, 1)
  })

  it('draws a group that stood two steps back, or a step too close, as tall as one on the mark', () => {
    const mark = tall(placeSubject(anchor, FW, FH, W, H, onTheMark), onTheMark)
    const back: SubjectBox = { x0: 0.42, y0: 0.2, x1: 0.58, y1: 0.95 }
    const close: SubjectBox = { x0: 0.38, y0: 0.02, x1: 0.62, y1: 0.97 }
    for (const b of [back, close]) {
      const p = placeSubject(anchor, FW, FH, W, H, b)
      expect(tall(p, b)).toBeCloseTo(mark, 0)
      expect(feet(p, b)).toBeCloseTo(ground, 1)
    }
  })

  it('does not blow up a far-away group by more than a quarter (it would print soft)', () => {
    const far: SubjectBox = { x0: 0.45, y0: 0.4, x1: 0.55, y1: 0.9 }
    const p = placeSubject(anchor, FW, FH, W, H, far)
    expect(p.h).toBeCloseTo(anchor.scale * H * 1.25, 1)
    expect(feet(p, far)).toBeCloseTo(ground, 1)
  })

  it('keeps heads inside the photo however large the scene wants its guests', () => {
    const big = { ...anchor, scale: 1.1 }
    const p = placeSubject(big, FW, FH, W, H, onTheMark)
    expect(head(p, onTheMark)).toBeGreaterThanOrEqual(0.03 * H - 0.01)
    expect(feet(p, onTheMark)).toBeCloseTo(ground, 1)
  })

  it('shrinks a wide group to fit a tall photo, with a little room at both ends', () => {
    const PW = 1200, PH = 1800
    const wide: SubjectBox = { x0: 0.05, y0: 0.1, x1: 0.95, y1: 0.96 }
    const p = placeSubject(anchor, FW, FH, PW, PH, wide)
    expect(p.left + wide.x0 * p.w).toBeGreaterThanOrEqual(0.03 * PW - 0.01)
    expect(p.left + wide.x1 * p.w).toBeLessThanOrEqual(0.97 * PW + 0.01)
    expect(feet(p, wide)).toBeCloseTo(anchor.y * PH, 1)
  })

  it('moves a wide group off an off-centre mark rather than cutting somebody at the photo’s edge', () => {
    const wide: SubjectBox = { x0: 0.15, y0: 0.1, x1: 0.85, y1: 0.96 }
    const p = placeSubject({ ...anchor, x: 0.28 }, FW, FH, W, H, wide)
    expect(p.left + wide.x0 * p.w).toBeCloseTo(0.03 * W, 1)
  })

  it('a child jumping stays in the air; a small gap under the feet is just the camera angle', () => {
    const gap: SubjectBox = { x0: 0.4, y0: 0.14, x1: 0.6, y1: 0.92 }
    expect(feet(placeSubject(anchor, FW, FH, W, H, gap), gap)).toBeCloseTo(ground, 1)
    const jump: SubjectBox = { x0: 0.4, y0: 0.05, x1: 0.6, y1: 0.7 }
    const p = placeSubject(anchor, FW, FH, W, H, jump)
    expect(feet(p, jump)).toBeLessThan(ground - 0.1 * p.h)
  })

  it('when the camera cut the legs off, the cut sits on the bottom edge of the photo, not in mid-air', () => {
    const noLegs: SubjectBox = { x0: 0.35, y0: 0.15, x1: 0.65, y1: 1 }
    const p = placeSubject(anchor, FW, FH, W, H, noLegs)
    expect(p.top + p.h).toBeGreaterThanOrEqual(H - 0.01)
    expect(middle(p, noLegs)).toBeCloseTo(anchor.x * W, 1)
  })

  it('when the camera cut somebody off at a side, that straight cut stays outside the photo', () => {
    const atLeft: SubjectBox = { x0: 0, y0: 0.1, x1: 0.3, y1: 0.96 }
    expect(placeSubject(anchor, FW, FH, W, H, atLeft).left).toBeLessThanOrEqual(0)
    const atRight: SubjectBox = { x0: 0.7, y0: 0.1, x1: 1, y1: 0.96 }
    const r = placeSubject(anchor, FW, FH, W, H, atRight)
    expect(r.left + r.w).toBeGreaterThanOrEqual(W)
    const both: SubjectBox = { x0: 0, y0: 0.1, x1: 1, y1: 0.96 }
    const b = placeSubject(anchor, FW, FH, W, H, both)
    expect(b.left).toBeLessThanOrEqual(0.01); expect(b.left + b.w).toBeGreaterThanOrEqual(W - 0.01)
  })

  it('never makes people tiny to squeeze them in', () => {
    const wide: SubjectBox = { x0: 0.05, y0: 0.1, x1: 0.95, y1: 0.96 }
    const huge = { ...anchor, scale: 1.2 }
    expect(placeSubject(huge, FW, FH, 1200, 1800, wide).h).toBeGreaterThanOrEqual(0.4 * huge.scale * 1800 - 0.01)
  })

  it('the small live picture and the full-size photo get the same placement, so what staff see is what prints', () => {
    for (const b of [onTheMark, { x0: 0, y0: 0.1, x1: 0.3, y1: 0.96 }, { x0: 0.05, y0: 0.1, x1: 0.95, y1: 1 }]) {
      const full = placeSubject(anchor, FW, FH, W, H, b), small = placeSubject(anchor, FW / 3, FH / 3, W / 3, H / 3, b)
      expect(small.left * 3).toBeCloseTo(full.left, 3); expect(small.top * 3).toBeCloseTo(full.top, 3)
      expect(small.w * 3).toBeCloseTo(full.w, 3); expect(small.h * 3).toBeCloseTo(full.h, 3)
    }
  })
})
