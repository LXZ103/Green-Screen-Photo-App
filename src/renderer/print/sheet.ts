// Builds the finished print from cut-out people and artwork. One version for the staff console (in its worker), the kiosk and
// the admin previews, so every screen shows exactly what the printer gets. No DOM in here.
import { composeScene, inkOf, isDark, layoutSheet, photoPx, planSheet, tintLogo, type PlanFlags } from '@core/index'
import type { BackgroundScene, PrintLayout } from '../../shared/types'

export interface Img { data: Uint8ClampedArray; width: number; height: number }
/** `builtin`: the imagine logo, recoloured to suit the paper. A venue's own logo is printed as it is. */
export interface BrandLogo { img: Img; builtin: boolean }
export type SceneLookInfo = Pick<BackgroundScene, 'anchor' | 'crop' | 'focus' | 'look' | 'orientation'>
export interface SheetInput {
  /** cut-out pictures, the chosen one first */
  subjects: Img[]
  scene: Img
  sceneInfo: SceneLookInfo
  foreground?: Img
  frame?: Img
  layout: PrintLayout
  template?: Img
  logo?: BrandLogo
  footerText?: string
  ticket?: string
  qr?: boolean[][]
  autoSize?: boolean
}

export interface SheetText { footerText?: string; ticket?: string }
export const sheetFlags = (l: PrintLayout, scene: Pick<BackgroundScene, 'orientation'> | undefined, o: SheetText & { logo?: boolean; qr?: boolean }): PlanFlags => ({
  landscape: scene?.orientation === 'landscape', logo: l.showLogo && o.logo !== false, text: !!(o.footerText || o.ticket), qr: l.qrCode && !!o.qr
})
/** The shape of the guest's picture on this print, for a live preview that matches it. */
export const photoShape = (l: PrintLayout, scene: Pick<BackgroundScene, 'orientation'> | undefined, o: SheetText & { logo?: boolean; qr?: boolean }): [number, number] => photoPx(l, sheetFlags(l, scene, o))

const RED: [number, number, number] = [184, 0, 33], RED_ON_DARK: [number, number, number] = [226, 26, 62]
export function logoFor(layout: PrintLayout, logo?: BrandLogo): Img | undefined {
  if (!layout.showLogo || !logo) return undefined
  if (!logo.builtin) return logo.img
  const ink = inkOf(layout)
  return tintLogo(logo.img, ink, isDark(ink) ? RED : RED_ON_DARK) as Img
}

export function buildSheet(i: SheetInput): { sheet: Img; photo?: Img; photoSize: [number, number] } {
  if (!i.subjects.length) throw new Error('there is no picture yet')
  const logo = logoFor(i.layout, i.logo)
  const flags = sheetFlags(i.layout, i.sceneInfo, { footerText: i.footerText, ticket: i.ticket, logo: !!logo, qr: !!i.qr })
  const rects = planSheet(i.layout, flags).panels[0].photos
  const compose = (n: number, w: number, h: number): Img => composeScene({
    subject: i.subjects[n], scene: i.scene, foreground: i.foreground, frame: i.frame, anchor: i.sceneInfo.anchor, crop: i.sceneInfo.crop, focus: i.sceneInfo.focus,
    look: i.sceneInfo.look, autoSize: i.autoSize, outW: w, outH: h
  }) as Img
  // every photo is made at exactly the size of its place on the sheet: nothing is cropped or scaled again afterwards
  const done = new Map<string, Img>()
  const photos = rects.map((r, k) => {
    const n = k % i.subjects.length, id = `${n}@${r.w}x${r.h}`
    if (!done.has(id)) done.set(id, compose(n, r.w, r.h))
    return done.get(id)!
  })
  const sheet = layoutSheet(i.layout, photos, { logo, qr: i.qr, footerText: i.footerText ?? '', ticket: i.ticket, landscape: flags.landscape, template: i.template }) as Img
  const photoSize: [number, number] = [rects[0].w, rects[0].h]
  // what guests download: the picture itself, one strip of a strip sheet, or (several photos, designer artwork) the sheet
  let photo: Img | undefined
  if (i.layout.size === '2x6-strip') photo = leftHalf(sheet)
  else if (rects.length === 1 && !i.template) photo = Math.min(...photoSize) >= 1000 ? photos[0] : compose(0, ...(flags.landscape ? [1800, 1200] : [1200, 1800]) as [number, number])
  return { sheet, photo, photoSize }
}

function leftHalf(s: Img): Img {
  const w = s.width >> 1, data = new Uint8ClampedArray(w * s.height * 4)
  for (let y = 0; y < s.height; y++) data.set(s.data.subarray(y * s.width * 4, (y * s.width + w) * 4), y * w * 4)
  return { data, width: w, height: s.height }
}
