// Pictures for the admin's previews, built with the same code the booth prints with (src/renderer/print/sheet.ts), so a preview
// here is what comes out of the printer. No booth settings are read or written in this file.
import { qrMatrix } from '@core/index'
import { buildSheet, type BrandLogo, type Img } from '../print/sheet'
import { brandLogo } from '../print/brand'
import { dataUrlToImageData, loadImage } from '../kiosk/imaging'
import { libImage } from './ui'
import { makeCanvas } from './imgutil'
import type { BackgroundScene, PrintLayout, VenueSettings } from '../../shared/types'

export type { Img }

/** One drawn person: feet at (cx, bottom), `h` tall. Plain shapes with a little shading so shadows and light show on them. */
function person(g: CanvasRenderingContext2D, cx: number, bottom: number, h: number, skin: string, top: string, legs: string) {
  const head = h * 0.075, y0 = bottom - h
  g.fillStyle = legs
  g.beginPath(); g.roundRect(cx - h * 0.1, y0 + h * 0.5, h * 0.09, h * 0.5, h * 0.03); g.roundRect(cx + h * 0.01, y0 + h * 0.5, h * 0.09, h * 0.5, h * 0.03); g.fill()
  g.fillStyle = top
  g.beginPath(); g.roundRect(cx - h * 0.15, y0 + head * 2.25, h * 0.3, h * 0.4, h * 0.07); g.fill()
  g.beginPath(); g.roundRect(cx - h * 0.21, y0 + head * 2.5, h * 0.07, h * 0.36, h * 0.035); g.roundRect(cx + h * 0.14, y0 + head * 2.5, h * 0.07, h * 0.36, h * 0.035); g.fill()
  g.fillStyle = skin
  g.beginPath(); g.arc(cx, y0 + head, head, 0, Math.PI * 2); g.fill()
  g.fillRect(cx - head * 0.35, y0 + head * 1.8, head * 0.7, head * 0.6)
}
let drawn: Img | undefined
/** A drawn group of three, already cut out, standing as a group would on the green screen. Used wherever a preview needs people. */
export function standIn(): Img {
  if (drawn) return drawn
  const w = 1200, h = 800, c = makeCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true })!
  person(g, w * 0.36, h * 0.985, h * 0.8, '#c98f6b', '#2f6fb0', '#2b2f3a')
  person(g, w * 0.62, h * 0.985, h * 0.74, '#e8bf9c', '#c9483f', '#3b3f52')
  person(g, w * 0.49, h * 0.985, h * 0.5, '#8d5a3b', '#e8c04a', '#394a6d')
  drawn = g.getImageData(0, 0, w, h)
  return drawn
}

const pixels = new Map<string, Promise<Img>>()
/** a picture from the library as pixels, no bigger than `maxDim` on its long side (kept for the session) */
export function libPixels(file: string, maxDim = 1600): Promise<Img> {
  const k = `${file}@${maxDim}`
  let p = pixels.get(k)
  if (!p) { p = libImage(file).then(url => dataUrlToImageData(url, maxDim)); p.catch(() => pixels.delete(k)); pixels.set(k, p) }
  return p
}
export function forgetPixels(file?: string) { if (!file) return; for (const k of [...pixels.keys()]) if (k.startsWith(file + '@')) pixels.delete(k) }
/** any picture (a data url) as pixels */
export const urlPixels = (url: string, maxDim = 0): Promise<Img> => dataUrlToImageData(url, maxDim)
/** A photo as pixels. A camera mounted on its side gives pictures lying down: `turn` puts them upright, the way the booth does. */
export async function photoPixels(url: string, maxDim = 0, turn = 0): Promise<Img> {
  const img = await loadImage(url)
  const k = maxDim && Math.max(img.naturalWidth, img.naturalHeight) > maxDim ? maxDim / Math.max(img.naturalWidth, img.naturalHeight) : 1
  const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k))
  const lying = !!turn && w > h
  const c = makeCanvas(lying ? h : w, lying ? w : h), g = c.getContext('2d', { willReadFrequently: true })!
  if (lying) { g.translate(c.width / 2, c.height / 2); g.rotate(turn * Math.PI / 180); g.drawImage(img, -w / 2, -h / 2, w, h); g.setTransform(1, 0, 0, 1, 0, 0) }
  else g.drawImage(img, 0, 0, w, h)
  return g.getImageData(0, 0, c.width, c.height)
}
/** the current picture of a playing video as pixels, no bigger than `maxDim` on its long side; null while it has none */
export function videoPixels(v: HTMLVideoElement | null, maxDim: number, work: HTMLCanvasElement): Img | null {
  if (!v || v.readyState < 2 || !v.videoWidth || !v.videoHeight) return null
  const k = Math.min(1, maxDim / Math.max(v.videoWidth, v.videoHeight)), w = Math.max(1, Math.round(v.videoWidth * k)), h = Math.max(1, Math.round(v.videoHeight * k))
  if (work.width !== w || work.height !== h) { work.width = w; work.height = h }
  const g = work.getContext('2d', { willReadFrequently: true })!
  g.drawImage(v, 0, 0, w, h)
  return g.getImageData(0, 0, w, h)
}

/** a plain grey backdrop for when there is no scene to show */
export function plainScene(landscape = false): Img {
  const [w, h] = landscape ? [900, 600] : [600, 900], c = makeCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true })!
  const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#5a6472'); gr.addColorStop(0.72, '#8b939e'); gr.addColorStop(0.73, '#6d6a66'); gr.addColorStop(1, '#4a4744')
  g.fillStyle = gr; g.fillRect(0, 0, w, h)
  return g.getImageData(0, 0, w, h)
}
const PLAIN: Pick<BackgroundScene, 'anchor' | 'crop' | 'focus' | 'look' | 'orientation'> = { anchor: { x: 0.5, y: 0.97, scale: 0.85 } }

export interface SheetPreview {
  layout: PrintLayout
  settings: Pick<VenueSettings, 'venueName' | 'brand' | 'autoSize' | 'staff'>
  /** the scene behind the people; left out = a plain grey one */
  scene?: BackgroundScene
  /** the people, cut out; left out = the drawn group */
  subject?: Img
  /** artwork that is not saved yet (a data url), instead of layout.template */
  templateUrl?: string
  /** a logo that is not saved yet; null = imagine's own */
  logo?: BrandLogo
  /** print the code for the guest's phone (only happens for real when sharing is on) */
  withCode?: boolean
  /** words in place of a ticket number */
  ticket?: string
}
/** The print as the booth would make it right now, at full print size. */
export async function previewSheet(o: SheetPreview): Promise<Img> {
  const { layout, settings } = o
  const sceneImg = o.scene ? await libPixels(o.scene.file, 2400) : plainScene()
  const foreground = o.scene?.foreground ? await libPixels(o.scene.foreground, 2400).catch(() => undefined) : undefined
  const template = o.templateUrl ? await urlPixels(o.templateUrl) : layout.template ? await libPixels(layout.template, 0).catch(() => undefined) : undefined
  const logo = o.logo ?? await brandLogo(settings)
  const prefix = settings.staff?.ticketPrefix || 'A'
  return buildSheet({
    subjects: [o.subject ?? standIn()], scene: sceneImg, sceneInfo: o.scene ?? PLAIN, foreground, layout, template, logo,
    footerText: layout.footerText ?? settings.venueName,
    ticket: layout.showTicket === false ? undefined : o.ticket ?? `${prefix}001`,
    qr: layout.qrCode && o.withCode !== false ? qrMatrix('https://example.com/your-photo') : undefined,
    autoSize: settings.autoSize !== false
  }).sheet
}
/** draw pixels into a canvas element (resizing it to fit) */
export function paint(canvas: HTMLCanvasElement | null, img: Img): void {
  if (!canvas) return
  if (canvas.width !== img.width || canvas.height !== img.height) { canvas.width = img.width; canvas.height = img.height }
  canvas.getContext('2d')!.putImageData(img instanceof ImageData ? img : new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0)
}
