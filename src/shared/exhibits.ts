// Exhibit packs: pure helpers shared by the main process (folder sync) and the renderer (import, filtering).
import type { BackgroundScene, Exhibit, SceneCrop, SceneLook } from './types'

/** Scenes without an exhibitId belong to this built-in set. It always exists and cannot be deleted. */
export const GENERAL_EXHIBIT: Exhibit = { id: 'general', name: 'General' }
export const MANIFEST_FILE = 'exhibit.json'
export const IMAGE_EXT = /\.(jpe?g|png|webp)$/i
/** 'wall.front.png' next to 'wall.jpg' = the part of that backdrop that goes in front of the guests */
export const FRONT_EXT = /\.front\.png$/i
export const frontNameFor = (file: string): string => file.replace(IMAGE_EXT, '') + '.front.png'

export const exhibitOf = (s: Pick<BackgroundScene, 'exhibitId'>): string => s.exhibitId || GENERAL_EXHIBIT.id

/**
 * The backdrops guests can pick: enabled scenes of the active exhibit.
 * If that exhibit has none switched on, fall back to the general set so a booth is never left without backdrops.
 */
export function scenesForExhibit(scenes: BackgroundScene[], activeExhibitId?: string): BackgroundScene[] {
  const id = activeExhibitId || GENERAL_EXHIBIT.id
  const mine = scenes.filter(s => s.enabled && exhibitOf(s) === id)
  if (mine.length || id === GENERAL_EXHIBIT.id) return mine
  return scenes.filter(s => s.enabled && exhibitOf(s) === GENERAL_EXHIBIT.id)
}

/** Pixel size of one composited photo: 2:3 portrait by default, 3:2 for landscape backdrops. */
export function photoSize(scene: Pick<BackgroundScene, 'orientation'> | undefined, photosPerSheet: number): [number, number] {
  const [a, b] = photosPerSheet === 1 ? [1200, 1800] : [800, 1200]
  return scene?.orientation === 'landscape' ? [b, a] : [a, b]
}

/** 'Banksy — Chicago 2027' -> 'banksy-chicago-2027' (ids are used in file names). */
export function slugify(name: string): string {
  return name.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'exhibit'
}

/** '02_girl-with-balloon.jpg' -> 'girl with balloon' */
export function nameFromFile(file: string): string {
  const base = file.split(/[\\/]/).pop()!.replace(IMAGE_EXT, '')
  const words = base.replace(/^\d+[\s._-]*/, '').replace(/[_.-]+/g, ' ').replace(/\s+/g, ' ').trim()
  return (words || base).toLowerCase()
}

const clamp = (v: unknown, lo: number, hi: number, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d)

export function sanitizeCrop(c: unknown): SceneCrop | undefined {
  if (!c || typeof c !== 'object') return undefined
  const o = c as Record<string, unknown>
  const r = { left: clamp(o.left, 0, 0.45, 0), right: clamp(o.right, 0, 0.45, 0), top: clamp(o.top, 0, 0.45, 0), bottom: clamp(o.bottom, 0, 0.45, 0) }
  return r.left || r.right || r.top || r.bottom ? r : undefined
}

/** each 0..1; nothing set = the booth's defaults */
export function sanitizeLook(v: unknown): SceneLook | undefined {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>, r: SceneLook = {}
  for (const k of ['shadow', 'wall', 'wrap', 'match'] as const) if (typeof o[k] === 'number' && Number.isFinite(o[k])) r[k] = clamp(o[k], 0, 1, 0)
  return Object.keys(r).length ? r : undefined
}

/** Per-image settings an exhibit.json may carry, so placement tuned once ships to every site running the exhibit. */
export interface ManifestScene {
  name?: string
  enabled?: boolean
  orientation?: 'portrait' | 'landscape'
  anchor?: { x?: number; y?: number; scale?: number }
  crop?: SceneCrop
  focus?: { x?: number; y?: number }
  look?: SceneLook
}
export interface ExhibitManifest { name?: string; location?: string; scenes: Record<string, ManifestScene> }

/** Tolerant parse of exhibit.json: unknown keys are ignored, bad values fall back to defaults. Never throws. */
export function parseManifest(raw: unknown): ExhibitManifest {
  const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 120) : undefined)
  const scenes: Record<string, ManifestScene> = {}
  const src = o.scenes && typeof o.scenes === 'object' ? o.scenes as Record<string, unknown> : {}
  for (const [file, v] of Object.entries(src)) {
    if (!IMAGE_EXT.test(file) || FRONT_EXT.test(file) || !v || typeof v !== 'object') continue
    const e = v as Record<string, unknown>
    const a = e.anchor && typeof e.anchor === 'object' ? e.anchor as Record<string, unknown> : undefined
    const f = e.focus && typeof e.focus === 'object' ? e.focus as Record<string, unknown> : undefined
    scenes[file.split(/[\\/]/).pop()!] = {
      name: str(e.name),
      enabled: typeof e.enabled === 'boolean' ? e.enabled : undefined,
      orientation: e.orientation === 'landscape' || e.orientation === 'portrait' ? e.orientation : undefined,
      anchor: a ? { x: clamp(a.x, 0, 1, 0.5), y: clamp(a.y, 0.2, 1, 0.97), scale: clamp(a.scale, 0.2, 1.2, 0.8) } : undefined,
      crop: sanitizeCrop(e.crop),
      focus: f ? { x: clamp(f.x, 0, 1, 0.5), y: clamp(f.y, 0, 1, 0.5) } : undefined,
      look: sanitizeLook(e.look)
    }
  }
  return { name: str(o.name), location: str(o.location), scenes }
}

/** Shape that suits an image once trimmed: clearly wider than tall -> landscape. */
export function orientationFor(width: number, height: number, crop?: SceneCrop): 'portrait' | 'landscape' {
  const w = width * (1 - (crop?.left ?? 0) - (crop?.right ?? 0)), h = height * (1 - (crop?.top ?? 0) - (crop?.bottom ?? 0))
  return w > h * 1.1 ? 'landscape' : 'portrait'
}

/** Build the scene record for one exhibit image. Manifest values win; then the detected trim; then defaults. */
export function sceneForImage(o: {
  id: string; exhibitId: string; fileName: string; file: string; thumb?: string; foreground?: string
  width: number; height: number; detectedCrop?: SceneCrop | null; entry?: ManifestScene
}): BackgroundScene {
  const e = o.entry ?? {}
  const crop = e.crop ?? o.detectedCrop ?? undefined
  return {
    id: o.id, exhibitId: o.exhibitId,
    name: e.name ?? nameFromFile(o.fileName),
    category: o.exhibitId,
    file: o.file, ...(o.thumb ? { thumb: o.thumb } : {}), source: o.fileName.split(/[\\/]/).pop()!,
    anchor: { x: e.anchor?.x ?? 0.5, y: e.anchor?.y ?? 0.97, scale: e.anchor?.scale ?? 0.8 },
    enabled: e.enabled ?? true,
    orientation: e.orientation ?? orientationFor(o.width, o.height, crop),
    ...(crop ? { crop } : {}),
    ...(e.focus ? { focus: { x: e.focus.x ?? 0.5, y: e.focus.y ?? 0.5 } } : {}),
    ...(o.foreground ? { foreground: o.foreground } : {}),
    ...(e.look ? { look: e.look } : {})
  }
}

/** The exhibit.json that reproduces an exhibit's current backdrops (for copying a tuned pack to another site). */
export function manifestFor(ex: Exhibit, scenes: BackgroundScene[], fileNameOf: (s: BackgroundScene) => string = s => s.source ?? s.file.split('/').pop()!): ExhibitManifest {
  const out: ExhibitManifest = { name: ex.name, ...(ex.location ? { location: ex.location } : {}), scenes: {} }
  for (const s of scenes) {
    if (exhibitOf(s) !== ex.id) continue
    out.scenes[fileNameOf(s)] = {
      name: s.name, enabled: s.enabled, orientation: s.orientation ?? 'portrait', anchor: { ...s.anchor },
      ...(s.crop ? { crop: { ...s.crop } } : {}), ...(s.focus ? { focus: { ...s.focus } } : {}), ...(s.look ? { look: { ...s.look } } : {})
    }
  }
  return out
}
