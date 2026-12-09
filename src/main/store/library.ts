import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import type { BackgroundScene, Exhibit, FrameOverlay, ImageData64, PrintLayout, SceneCrop } from '@shared/types'
import { GENERAL_EXHIBIT, IMAGE_EXT, MANIFEST_FILE, exhibitOf, parseManifest, sceneForImage, slugify } from '@shared/exhibits'
import { detectTrim } from '@core/compose/trim'
import { Mutex, parseDataUrl, readJson, toDataUrl, writeJsonAtomic } from '../util'
import { SEED_FRAMES, SEED_LAYOUTS, renderSeedFrame, renderSeedScene, seedSceneMeta } from './seed'
import sharp from 'sharp'

interface LibraryFile { scenes: BackgroundScene[]; frames: FrameOverlay[]; layouts: PrintLayout[]; exhibits: Exhibit[]
  /** pack folders the staff removed: not re-imported on the next scan */
  removedFolders?: string[]
  /** pack images (exhibits/<folder>/<file>) the staff deleted: not re-imported */
  removedFiles?: string[] }
const ID = /^[A-Za-z0-9_-]+$/
/** Drop-in exhibit packs live here: <data>/exhibits/<folder>/{*.jpg,*.png,exhibit.json} */
export const EXHIBITS_DIR = 'exhibits'

/** Trim (crop marks / plain margin) detected on a downscaled copy: fractions are scale-free and this keeps it fast. */
export async function detectImageTrim(buf: Buffer): Promise<SceneCrop | null> {
  const { data, info } = await sharp(buf).rotate().resize(1400, 1400, { fit: 'inside', withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return detectTrim({ data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), width: info.width, height: info.height })
}
/** 360x240 thumbnail of the part of the image guests will see (after trim). */
async function thumbOf(buf: Buffer, crop?: SceneCrop): Promise<Buffer> {
  let img = sharp(buf).rotate()
  if (crop) {
    const m = await sharp(buf).rotate().toBuffer({ resolveWithObject: true })
    const W = m.info.width, H = m.info.height
    const left = Math.round(W * crop.left), top = Math.round(H * crop.top)
    img = sharp(m.data).extract({ left, top, width: Math.max(1, Math.round(W * (1 - crop.left - crop.right))), height: Math.max(1, Math.round(H * (1 - crop.top - crop.bottom))) })
  }
  return img.resize(360, 240, { fit: 'cover' }).jpeg({ quality: 78 }).toBuffer()
}
const MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }

export class LibraryStore {
  private readonly mutex = new Mutex()
  private cache?: LibraryFile
  private readonly file: string
  /** extraRoots: read-only fallback dirs for imageUrl (e.g. packaged resources/). */
  constructor(private readonly dataDir: string, private readonly extraRoots: string[] = []) { this.file = join(dataDir, 'library.json') }

  /** Load library.json, seeding layouts/scenes/frame (and their image files) on first run. */
  private load(): Promise<LibraryFile> {
    return this.mutex.run(async () => {
      if (this.cache) return this.cache
      const existing = await readJson<LibraryFile | undefined>(this.file, undefined)
      if (existing) { this.cache = { scenes: existing.scenes ?? [], frames: existing.frames ?? [], layouts: existing.layouts ?? [], exhibits: existing.exhibits ?? [], removedFolders: existing.removedFolders, removedFiles: existing.removedFiles }; return this.cache }
      const lib: LibraryFile = { scenes: seedSceneMeta(), frames: SEED_FRAMES.map(f => ({ ...f })), layouts: SEED_LAYOUTS.map(l => ({ ...l })), exhibits: [] }
      for (const s of lib.scenes) {
        const { full, thumb } = await renderSeedScene(s.id)
        await this.writeRel(s.file, full)
        if (s.thumb) await this.writeRel(s.thumb, thumb)
      }
      await this.writeRel(lib.frames[0].file, await renderSeedFrame())
      await writeJsonAtomic(this.file, lib)
      this.cache = lib
      return lib
    })
  }
  private async writeRel(rel: string, buf: Buffer): Promise<void> {
    const abs = this.safePath(rel)
    await mkdir(dirname(abs), { recursive: true })
    await writeFile(abs, buf)
  }
  private persist(lib: LibraryFile): Promise<void> { return writeJsonAtomic(this.file, lib) }

  /** Resolve a relative path inside dataDir; rejects traversal. */
  private safePath(rel: string, root = this.dataDir): string {
    const abs = resolve(root, rel)
    if (abs !== resolve(root) && !abs.startsWith(resolve(root) + sep)) throw new Error('path escapes data dir')
    return abs
  }

  async scenes(): Promise<BackgroundScene[]> { return structuredClone((await this.load()).scenes) }
  async frames(): Promise<FrameOverlay[]> { return structuredClone((await this.load()).frames) }
  async layouts(): Promise<PrintLayout[]> { return structuredClone((await this.load()).layouts) }

  async saveScene(s: BackgroundScene, imageDataUrl?: ImageData64): Promise<void> {
    const lib = await this.load()
    if (!ID.test(s.id)) throw new Error('invalid scene id')
    if (s.exhibitId && s.exhibitId !== GENERAL_EXHIBIT.id && !lib.exhibits.some(e => e.id === s.exhibitId)) throw new Error('unknown exhibit')
    const scene = { ...s }
    if (scene.exhibitId === GENERAL_EXHIBIT.id) delete scene.exhibitId
    const prev = lib.scenes.find(x => x.id === s.id)
    if (imageDataUrl) {
      const { buf } = parseDataUrl(imageDataUrl)
      scene.file = `backgrounds/${s.id}.jpg`
      await this.writeRel(scene.file, await sharp(buf).rotate().jpeg({ quality: 92 }).toBuffer())
    }
    // keep the thumbnail in step with the image and its trim
    if (imageDataUrl || JSON.stringify(prev?.crop) !== JSON.stringify(scene.crop) || !scene.thumb) {
      try {
        const src = imageDataUrl ? parseDataUrl(imageDataUrl).buf : await readFile(this.safePath(scene.file))
        scene.thumb = `backgrounds/${s.id}.thumb.jpg`
        await this.writeRel(scene.thumb, await thumbOf(src, scene.crop))
      } catch { /* image missing (e.g. bundled resource): leave the thumb as it was */ }
    }
    await this.mutex.run(async () => {
      const i = lib.scenes.findIndex(x => x.id === s.id)
      if (i >= 0) lib.scenes[i] = scene; else lib.scenes.push(scene)
      await this.persist(lib)
    })
  }

  async saveFrame(f: FrameOverlay, imageDataUrl?: ImageData64): Promise<void> {
    const lib = await this.load()
    if (!/^[A-Za-z0-9_-]+$/.test(f.id)) throw new Error('invalid frame id')
    const frame = { ...f }
    if (imageDataUrl) {
      const { buf } = parseDataUrl(imageDataUrl)
      frame.file = `frames/${f.id}.png`
      await this.writeRel(frame.file, await sharp(buf).png().toBuffer())
    }
    await this.mutex.run(async () => {
      const i = lib.frames.findIndex(x => x.id === f.id)
      if (i >= 0) lib.frames[i] = frame; else lib.frames.push(frame)
      await this.persist(lib)
    })
  }

  async saveLayout(l: PrintLayout): Promise<void> {
    const lib = await this.load()
    if (!/^[A-Za-z0-9_-]+$/.test(l.id)) throw new Error('invalid layout id')
    if (![1, 2, 3, 4].includes(l.photosPerSheet)) throw new Error('photosPerSheet must be 1-4')
    await this.mutex.run(async () => {
      const i = lib.layouts.findIndex(x => x.id === l.id)
      if (i >= 0) lib.layouts[i] = { ...l }; else lib.layouts.push({ ...l })
      await this.persist(lib)
    })
  }

  /** All exhibits ('general' first). Picks up packs dropped into <data>/exhibits/ since the last call. */
  async exhibits(): Promise<Exhibit[]> {
    const lib = await this.load()
    await this.syncFolders(lib)
    return [{ ...GENERAL_EXHIBIT }, ...structuredClone(lib.exhibits)]
  }

  async saveExhibit(e: Exhibit): Promise<void> {
    const lib = await this.load()
    if (!ID.test(e.id) || e.id === GENERAL_EXHIBIT.id) throw new Error('invalid exhibit id')
    const name = String(e.name ?? '').trim()
    if (!name) throw new Error('exhibit needs a name')
    await this.mutex.run(async () => {
      const i = lib.exhibits.findIndex(x => x.id === e.id)
      const next: Exhibit = { id: e.id, name: name.slice(0, 80), ...(e.location?.trim() ? { location: e.location.trim().slice(0, 120) } : {}), ...(i >= 0 && lib.exhibits[i].folder ? { folder: lib.exhibits[i].folder } : {}) }
      if (i >= 0) lib.exhibits[i] = next; else lib.exhibits.push(next)
      await this.persist(lib)
    })
  }

  /** Remove an exhibit and its backdrops. A drop-in pack's own folder is left on disk but will not be re-imported. */
  async deleteExhibit(id: string): Promise<void> {
    const lib = await this.load()
    if (id === GENERAL_EXHIBIT.id) throw new Error('the general set cannot be removed')
    await this.mutex.run(async () => {
      const i = lib.exhibits.findIndex(x => x.id === id)
      if (i < 0) return
      const [gone] = lib.exhibits.splice(i, 1)
      const scenes = lib.scenes.filter(s => exhibitOf(s) === id)
      lib.scenes = lib.scenes.filter(s => exhibitOf(s) !== id)
      if (gone.folder) lib.removedFolders = [...new Set([...(lib.removedFolders ?? []), gone.folder])]
      await this.persist(lib)
      // files we made (uploads, thumbnails) go; images inside a pack folder belong to the pack
      for (const s of scenes) for (const f of [s.file, s.thumb]) if (f?.startsWith('backgrounds/')) await rm(this.safePath(f), { force: true }).catch(() => undefined)
    })
  }

  /** Register exhibit folders and any new images in them. Pack images are used in place (not copied). */
  private async syncFolders(lib: LibraryFile): Promise<void> {
    const root = join(this.dataDir, EXHIBITS_DIR)
    if (!existsSync(root)) return
    const removed = new Set(lib.removedFolders ?? [])
    const dirs = (await readdir(root, { withFileTypes: true })).filter(d => d.isDirectory() && !d.name.startsWith('.') && !removed.has(d.name))
    if (!dirs.length) return
    await this.mutex.run(async () => {
      let changed = false
      for (const d of dirs.sort((a, b) => a.name.localeCompare(b.name))) {
        const folder = d.name
        let ex = lib.exhibits.find(e => e.folder === folder)
        let manifest = parseManifest(undefined)
        try { manifest = parseManifest(JSON.parse(await readFile(join(root, folder, MANIFEST_FILE), 'utf8'))) } catch { /* no or bad manifest: defaults */ }
        const files = (await readdir(join(root, folder))).filter(f => IMAGE_EXT.test(f) && !f.startsWith('.')).sort()
        if (!files.length) continue
        if (!ex) {
          let id = slugify(manifest.name ?? folder), n = 2
          while (id === GENERAL_EXHIBIT.id || lib.exhibits.some(e => e.id === id)) id = `${slugify(manifest.name ?? folder)}-${n++}`
          ex = { id, name: manifest.name ?? folder, ...(manifest.location ? { location: manifest.location } : {}), folder }
          lib.exhibits.push(ex); changed = true
        }
        for (const f of files) {
          const rel = `${EXHIBITS_DIR}/${folder}/${f}`
          if (lib.scenes.some(s => s.file === rel) || lib.removedFiles?.includes(rel)) continue
          try {
            const buf = await readFile(this.safePath(rel))
            const meta = await sharp(buf).metadata()
            const entry = manifest.scenes[f]
            const detected = entry?.crop ? null : await detectImageTrim(buf)
            let id = `${ex.id}-${slugify(f.replace(IMAGE_EXT, ''))}`, n = 2
            while (lib.scenes.some(s => s.id === id)) id = `${ex.id}-${slugify(f.replace(IMAGE_EXT, ''))}-${n++}`
            const swap = (meta.orientation ?? 1) >= 5 // EXIF rotated 90deg
            const w = (swap ? meta.height : meta.width) ?? 1, h = (swap ? meta.width : meta.height) ?? 1
            const scene = sceneForImage({ id, exhibitId: ex.id, fileName: f, file: rel, thumb: `backgrounds/${id}.thumb.jpg`, width: w, height: h, detectedCrop: detected, entry })
            await this.writeRel(scene.thumb!, await thumbOf(buf, scene.crop))
            lib.scenes.push(scene); changed = true
          } catch { /* unreadable image: skip it, try again next time */ }
        }
      }
      if (changed) await this.persist(lib)
    })
  }

  async deleteScene(id: string): Promise<void> {
    const lib = await this.load()
    await this.mutex.run(async () => {
      const i = lib.scenes.findIndex(x => x.id === id)
      if (i < 0) return
      const [gone] = lib.scenes.splice(i, 1)
      if (gone.file.startsWith(EXHIBITS_DIR + '/')) lib.removedFiles = [...new Set([...(lib.removedFiles ?? []), gone.file])]
      await this.persist(lib)
      for (const f of [gone.file, gone.thumb]) if (f && !f.startsWith(EXHIBITS_DIR + '/')) await rm(this.safePath(f), { force: true }).catch(() => undefined)
    })
  }

  /** `file` is relative to the data dir; bare names are looked up in backgrounds/ then frames/ then logos/. */
  async imageUrl(file: string): Promise<ImageData64> {
    await this.load()
    const candidates = [file, `backgrounds/${file}`, `frames/${file}`, `logos/${file}`]
    const roots = [this.dataDir, ...this.extraRoots]
    for (const root of roots) for (const c of candidates) {
      let abs: string
      try { abs = this.safePath(c, root) } catch { continue }
      if (!existsSync(abs)) continue
      const ext = abs.split('.').pop()!.toLowerCase()
      if (!MIME[ext]) continue
      return toDataUrl(await readFile(abs), MIME[ext])
    }
    throw new Error(`image not found: ${file}`)
  }
}
