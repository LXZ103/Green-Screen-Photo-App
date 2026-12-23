// Heavy image work for staff mode: decode -> chroma key -> compose -> print sheet -> JPEG.
// Runs inside a Web Worker (engine.worker.ts) so the operator UI never stalls; the same code is the
// main-thread fallback (engineClient.ts) if workers are unavailable. DOM-free: OffscreenCanvas + createImageBitmap only.
import { aiAssist, chromaKey, keyQuality, subjectBox } from '@core/index'
import type { KeyParams, PrintLayout } from '../../shared/types'
import { analyzeBackdrop, combineGarbage, effectiveKey, type BackdropReport } from '../keying/autoKey'
import { buildSheet, type BrandLogo, type Img, type SceneLookInfo } from '../print/sheet'
import { loadPrintFonts } from '../print/fonts'

export type { Img }
export interface FileRef { file: string; url: string }
export interface SceneRef extends FileRef, SceneLookInfo { foreground?: FileRef }
export interface ShotRef { cacheKey: string; url?: string }
export interface ComposeMsg {
  shots: ShotRef[]; key: KeyParams; keyMaxDim: number
  scene: SceneRef; frame?: FileRef
  layout: PrintLayout; template?: FileRef
  footerText?: string; ticket?: string; qr?: boolean[][]; autoSize?: boolean
}
export interface ComposeResult { sheetUrl: string; photoUrl?: string; thumbUrl: string; ms: { key: number; compose: number; encode: number } }
/** `turned`: the picture lay on its side and was put upright, so the camera's own file must not be saved as it is */
export interface IngestResult { width: number; height: number; keyMs: number; readMs: number; turned: boolean; report?: BackdropReport }
export interface RawResult { rawUrl: string; thumbUrl: string }
export interface HealthResult { coverage: number; edgeNoise: number; greenFrac: number }

export const NEEDRAW = 'NEEDRAW:'

const KEYED_MAX = 8, ART_MAX = 14
const keyed = new Map<string, Img>()
const held = new Map<string, ImageBitmap>()
/** the picture and key settings each recent frame was keyed with (the ai safety net needs both) */
const sources = new Map<string, { px: Img; key: KeyParams }>()
const scenes = new Map<string, Img>()
let logo: BrandLogo | undefined

const touch = <V,>(m: Map<string, V>, k: string, v: V, max: number) => {
  m.delete(k); m.set(k, v)
  while (m.size > max) m.delete(m.keys().next().value as string)
}

async function decodeUrl(url: string): Promise<ImageBitmap> {
  const blob = await (await fetch(url)).blob()
  return createImageBitmap(blob)
}

/** a camera mounted on its side: turn the picture upright, unless the camera already did */
async function upright(bmp: ImageBitmap, turn?: number): Promise<ImageBitmap> {
  if (!turn || bmp.height >= bmp.width) return bmp
  const oc = new OffscreenCanvas(bmp.height, bmp.width), c = oc.getContext('2d')!
  c.translate(oc.width / 2, oc.height / 2); c.rotate(turn * Math.PI / 180); c.drawImage(bmp, -bmp.width / 2, -bmp.height / 2)
  bmp.close()
  return oc.transferToImageBitmap()
}
const canvasOf = (px: Img): OffscreenCanvas => {
  const oc = new OffscreenCanvas(px.width, px.height)
  oc.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(px.data), px.width, px.height), 0, 0)
  return oc
}

function pixelsOf(bmp: ImageBitmap, maxDim = 0): Img {
  let w = bmp.width, h = bmp.height
  if (maxDim && Math.max(w, h) > maxDim) { const k = maxDim / Math.max(w, h); w = Math.round(w * k); h = Math.round(h * k) }
  const oc = new OffscreenCanvas(w, h)
  const ctx = oc.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bmp, 0, 0, w, h)
  const d = ctx.getImageData(0, 0, w, h)
  return { data: d.data, width: w, height: h }
}

function blobToDataUrl(b: Blob): Promise<string> {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result as string); r.onerror = () => rej(r.error); r.readAsDataURL(b) })
}
async function jpeg(src: OffscreenCanvas, q: number): Promise<string> {
  return blobToDataUrl(await src.convertToBlob({ type: 'image/jpeg', quality: q }))
}
async function thumbOf(src: ImageBitmap | OffscreenCanvas, maxSide: number, q = 0.7): Promise<string> {
  const k = Math.min(1, maxSide / Math.max(src.width, src.height))
  const oc = new OffscreenCanvas(Math.max(1, Math.round(src.width * k)), Math.max(1, Math.round(src.height * k)))
  oc.getContext('2d')!.drawImage(src as CanvasImageSource, 0, 0, oc.width, oc.height)
  return jpeg(oc, q)
}

/** backdrops, foregrounds, frames and templates, decoded once */
async function art(ref: FileRef | undefined): Promise<Img | undefined> {
  if (!ref?.url) return undefined
  const hit = scenes.get(ref.file)
  if (hit) { touch(scenes, ref.file, hit, ART_MAX); return hit }
  const bmp = await decodeUrl(ref.url)
  const px = pixelsOf(bmp, 2400); bmp.close()
  touch(scenes, ref.file, px, ART_MAX)
  return px
}

type Op = (m: any) => Promise<unknown>
const ops: Record<string, Op> = {
  async init(m: { logo?: BrandLogo }) { if (m.logo) logo = m.logo; await loadPrintFonts(); return true },

  /** key a new frame (from a transferred ImageBitmap, or a url for reloads). The bitmap is kept for encodeRaw when `hold`. */
  async ingest(m: { cacheKey: string; bitmap?: ImageBitmap; url?: string; key: KeyParams; maxDim: number; hold?: boolean; turn?: number }): Promise<IngestResult> {
    const src = m.bitmap ?? await decodeUrl(m.url!), wide = src.width > src.height
    const bmp = await upright(src, m.turn)
    const t0 = performance.now()
    const px = pixelsOf(bmp, m.maxDim)
    const t1 = performance.now()
    // the screen colour is measured on this picture; auto mode also finds the stage (what the camera sees past the screen)
    const eff = effectiveKey(px, m.key)
    touch(keyed, m.cacheKey, chromaKey(px, eff) as Img, KEYED_MAX)
    if (m.hold) touch(sources, m.cacheKey, { px, key: eff }, 4)
    const r: IngestResult = { width: bmp.width, height: bmp.height, readMs: t1 - t0, keyMs: performance.now() - t1, turned: wide && bmp.height > bmp.width }
    // is ai needed? (cheap: analysed on a ~320px copy; only for auto mode, so the green-screen path pays almost nothing)
    if (m.key.mode === 'auto') { try { r.report = analyzeBackdrop(px, m.key) } catch { /* decide on green */ } }
    if (m.hold) held.set(m.cacheKey, bmp); else bmp.close()
    return r
  },

  /** a held frame as a (smaller) jpeg for the ai cutout, which runs on the main thread / main process, not in this worker */
  async rawForAi(m: { cacheKey: string; maxDim: number }): Promise<{ url: string }> {
    const bmp = held.get(m.cacheKey); if (!bmp) throw new Error('frame is gone')
    const k = Math.min(1, m.maxDim / Math.max(bmp.width, bmp.height))
    const oc = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k))
    oc.getContext('2d')!.drawImage(bmp, 0, 0, oc.width, oc.height)
    return { url: await jpeg(oc, 0.9) }
  },

  /**
   * take the person's alpha from an ai cutout PNG:
   *  - 'ai'     : replace the matte (no green screen in the picture)
   *  - 'assist' : green key stays, the ai only brings back what the key wrongly removed (clothing the screen's colour, a head
   *               reaching past the screen)
   *  - 'hybrid' : assist, then the ai also removes clutter the key kept at the frame edges
   */
  async applyMatte(m: { cacheKey: string; matteUrl: string; mode: 'ai' | 'assist' | 'hybrid' }): Promise<{ filled: number; restored: number }> {
    const cur = keyed.get(m.cacheKey); if (!cur) throw new Error('frame is gone')
    const bmp = await decodeUrl(m.matteUrl)
    const oc = new OffscreenCanvas(cur.width, cur.height)
    const ctx = oc.getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(bmp, 0, 0, cur.width, cur.height); bmp.close()
    const ai = ctx.getImageData(0, 0, cur.width, cur.height)
    if (m.mode === 'ai') {
      const out = new Uint8ClampedArray(cur.data)
      for (let i = 3; i < out.length; i += 4) out[i] = ai.data[i]
      touch(keyed, m.cacheKey, { data: out, width: cur.width, height: cur.height }, KEYED_MAX)
      return { filled: 0, restored: 0 }
    }
    const src = sources.get(m.cacheKey)
    let img: Img = cur, filled = 0, restored = 0
    if (src && src.px.width === cur.width && src.px.height === cur.height) {
      const r = aiAssist(src.px, cur, ai.data, src.key)
      img = r.image as Img; filled = r.filled; restored = r.restored
    }
    if (m.mode === 'hybrid') img = combineGarbage(img, ai)
    touch(keyed, m.cacheKey, img, KEYED_MAX)
    return { filled, restored }
  },

  /** full-resolution JPEG of a held frame (for saving the raw shot); releases the bitmap. `thumbOnly`: the camera's own file is kept instead */
  async encodeRaw(m: { cacheKey: string; thumbOnly?: boolean }): Promise<RawResult> {
    const bmp = held.get(m.cacheKey); if (!bmp) throw new Error('frame is gone')
    held.delete(m.cacheKey)
    const thumbUrl = await thumbOf(bmp, 360)
    if (m.thumbOnly) { bmp.close(); return { rawUrl: '', thumbUrl } }
    const oc = new OffscreenCanvas(bmp.width, bmp.height)
    oc.getContext('2d')!.drawImage(bmp, 0, 0); bmp.close()
    return { rawUrl: await jpeg(oc, 0.94), thumbUrl }
  },

  async compose(m: ComposeMsg): Promise<ComposeResult> {
    const t0 = performance.now()
    // re-key any frame that fell out of the cache (reloaded sessions, old items)
    for (const s of m.shots) {
      if (keyed.has(s.cacheKey)) { touch(keyed, s.cacheKey, keyed.get(s.cacheKey)!, KEYED_MAX); continue }
      if (!s.url) throw new Error(NEEDRAW + s.cacheKey)
      const bmp = await decodeUrl(s.url)
      const kp = pixelsOf(bmp, m.keyMaxDim); touch(keyed, s.cacheKey, chromaKey(kp, effectiveKey(kp, m.key)) as Img, KEYED_MAX); bmp.close()
    }
    const t1 = performance.now()
    const [scene, foreground, frame, template] = await Promise.all([art(m.scene), art(m.scene.foreground), art(m.frame), art(m.template)])
    if (!scene) throw new Error('the backdrop picture is missing. pick another one.')
    const { sheet, photo } = buildSheet({
      subjects: m.shots.map(s => keyed.get(s.cacheKey)!), scene, sceneInfo: m.scene, foreground, frame, layout: m.layout, template, logo,
      footerText: m.footerText, ticket: m.ticket, qr: m.qr, autoSize: m.autoSize
    })
    const t2 = performance.now()
    const oc = canvasOf(sheet)
    const [sheetUrl, thumbUrl, photoUrl] = await Promise.all([jpeg(oc, 0.93), thumbOf(oc, 640, 0.78), photo ? jpeg(canvasOf(photo), 0.92) : undefined])
    return { sheetUrl, thumbUrl, photoUrl, ms: { key: t1 - t0, compose: t2 - t1, encode: performance.now() - t2 } }
  },

  /** the people on their own, on a transparent background */
  async cutout(m: { cacheKey: string }): Promise<string> {
    const px = keyed.get(m.cacheKey); if (!px) throw new Error(NEEDRAW + m.cacheKey)
    const b = subjectBox(px), pad = Math.round(px.width * 0.02)
    const x0 = b ? Math.max(0, Math.floor(b.x0 * px.width) - pad) : 0, y0 = b ? Math.max(0, Math.floor(b.y0 * px.height) - pad) : 0
    const x1 = b ? Math.min(px.width, Math.ceil(b.x1 * px.width) + pad) : px.width, y1 = b ? Math.min(px.height, Math.ceil(b.y1 * px.height) + pad) : px.height
    const oc = new OffscreenCanvas(x1 - x0, y1 - y0)
    oc.getContext('2d')!.drawImage(canvasOf(px), -x0, -y0)
    return blobToDataUrl(await oc.convertToBlob({ type: 'image/png' }))
  },

  /** green-screen quality of a small live frame */
  async health(m: { bitmap: ImageBitmap; key: KeyParams }): Promise<HealthResult> {
    const px = pixelsOf(m.bitmap, 320); m.bitmap.close()
    const q = keyQuality(px, effectiveKey(px, m.key))
    return { coverage: q.coverage, edgeNoise: q.edgeNoise, greenFrac: q.tips.some(t => /green is left/i.test(t)) ? 0.02 : 0 }
  },

  /** small jpeg preview of any image url (reloaded sessions) */
  async thumb(m: { url: string; max: number }): Promise<string> {
    const bmp = await decodeUrl(m.url)
    try { return await thumbOf(bmp, m.max) } finally { bmp.close() }
  },

  /** artwork may have been changed in admin */
  async clearArt() { scenes.clear(); return true },

  async release(m: { cacheKey: string }) { const b = held.get(m.cacheKey); if (b) { b.close(); held.delete(m.cacheKey) } return true },

  async forget(m: { prefix: string }) {
    for (const k of [...keyed.keys()]) if (k.startsWith(m.prefix)) keyed.delete(k)
    for (const k of [...sources.keys()]) if (k.startsWith(m.prefix)) sources.delete(k)
    for (const [k, b] of [...held]) if (k.startsWith(m.prefix)) { b.close(); held.delete(k) }
    return true
  }
}

// operations run strictly in arrival order, so callers can fire ingest -> compose -> encodeRaw without awaiting each
let chain: Promise<unknown> = Promise.resolve()
export function handle(op: string, msg: unknown): Promise<unknown> {
  const run = () => { const f = ops[op]; if (!f) throw new Error('unknown op ' + op); return f(msg) }
  const p = chain.then(run, run)
  chain = p.catch(() => undefined)
  return p
}
