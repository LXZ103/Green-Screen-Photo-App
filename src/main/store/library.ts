import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import type { BackgroundScene, Exhibit, FrameOverlay, ImageData64, PrintLayout, RemovedPack, SceneCrop } from '@shared/types'
import { FRONT_EXT, GENERAL_EXHIBIT, IMAGE_EXT, MANIFEST_FILE, exhibitOf, frontNameFor, manifestFor, parseManifest, sceneForImage, slugify, type ExhibitManifest, type ManifestScene } from '@shared/exhibits'
import { detectTrim } from '@core/compose/trim'
import { Mutex, parseDataUrl, readJson, toDataUrl, writeJsonAtomic } from '../util'
import { unzip, zip, type ZipEntry } from '../zip'
import { SEED_FRAMES, SEED_LAYOUTS, SEED_SCENES, renderSeedFrame, renderSeedScene, seedSceneMeta } from './seed'
import sharp from 'sharp'

interface LibraryFile { scenes: BackgroundScene[]; frames: FrameOverlay[]; layouts: PrintLayout[]; exhibits: Exhibit[]
  /** pack folders the staff removed: not re-imported on the next scan */
  removedFolders?: string[]
  /** pack images (exhibits/<folder>/<file>) the staff deleted: not re-imported */
  removedFiles?: string[]
  /** built-in backdrops as they were when added (scene id -> the pack's settings, and the scene they made), so an app
   *  update can improve placement on scenes the staff have not changed themselves */
  packDefaults?: Record<string, { entry: string; sig: string }>
  /** the first-run cartoon scenes were switched off once photo backdrops arrived */
  seedRetired?: boolean }
/** a pack folder on disk: the venue's own (<data>/exhibits/) or one that came with the app (resources/exhibits/) */
interface PackSource { folder: string; dir: string; builtIn: boolean }
const picsIn = async (dir: string): Promise<string[]> => (await readdir(dir).catch(() => [] as string[])).filter(f => IMAGE_EXT.test(f) && !f.startsWith('.')).sort()
/** the settings of a scene that a pack decides, in a fixed order, to tell "the staff changed this" from "the pack changed" */
const sig = (s: BackgroundScene): string => JSON.stringify([s.name, s.enabled, s.orientation ?? null, [s.anchor.x, s.anchor.y, s.anchor.scale],
  s.crop ? [s.crop.left, s.crop.right, s.crop.top, s.crop.bottom] : null, s.focus ? [s.focus.x, s.focus.y] : null,
  s.look ? [s.look.shadow ?? null, s.look.wall ?? null, s.look.wrap ?? null, s.look.match ?? null] : null])
const ID = /^[A-Za-z0-9_-]+$/
/** Exhibit packs live here: <data>/exhibits/<folder>/{*.jpg,*.png,exhibit.json}, and the built-in ones in resources/exhibits/ */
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
      if (existing) { this.cache = { scenes: existing.scenes ?? [], frames: existing.frames ?? [], layouts: existing.layouts ?? [], exhibits: existing.exhibits ?? [], removedFolders: existing.removedFolders, removedFiles: existing.removedFiles, packDefaults: existing.packDefaults, seedRetired: existing.seedRetired }; return this.cache }
      // photo backdrops that came with the app replace the drawn placeholder scenes
      const lib: LibraryFile = { scenes: (await this.hasBuiltInGeneral()) ? [] : seedSceneMeta(), frames: SEED_FRAMES.map(f => ({ ...f })), layouts: SEED_LAYOUTS.map(l => ({ ...l })), exhibits: [] }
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

  private synced = false
  /** All backdrops. The first call also registers the packs, so a new booth has its backdrops straight away. */
  async scenes(): Promise<BackgroundScene[]> {
    const lib = await this.load()
    if (!this.synced) await this.syncFolders(lib)
    return structuredClone(lib.scenes)
  }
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
        const src = imageDataUrl ? parseDataUrl(imageDataUrl).buf : await readFile(this.find(scene.file) ?? this.safePath(scene.file))
        scene.thumb = `backgrounds/${s.id}.thumb.jpg`
        await this.writeRel(scene.thumb, await thumbOf(src, scene.crop))
      } catch { /* image missing: leave the thumb as it was */ }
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

  async deleteFrame(id: string): Promise<void> {
    const lib = await this.load()
    await this.mutex.run(async () => {
      const gone = lib.frames.find(x => x.id === id)
      if (!gone) return
      lib.frames = lib.frames.filter(x => x.id !== id)
      await this.persist(lib)
      await this.dropFile(gone.file)
    })
  }
  async deleteLayout(id: string): Promise<void> {
    const lib = await this.load()
    await this.mutex.run(async () => {
      const gone = lib.layouts.find(x => x.id === id)
      if (!gone) return
      if (lib.layouts.length < 2) throw new Error('keep at least one print layout')
      lib.layouts = lib.layouts.filter(x => x.id !== id)
      await this.persist(lib)
      if (gone.template) await this.dropFile(gone.template)
    })
  }
  /** remove a file this app made; bundled pictures and exhibit folders are left alone */
  private async dropFile(rel: string): Promise<void> {
    if (/^(backgrounds|frames|foregrounds|templates|logos)\//.test(rel)) await rm(this.safePath(rel), { force: true }).catch(() => undefined)
  }

  /** Store a picture that belongs to a scene, a layout or the brand. A new name each time, so no screen keeps showing the old one. */
  async saveAsset(kind: 'foreground' | 'template' | 'logo', id: string, dataUrl: ImageData64): Promise<string> {
    if (!ID.test(id)) throw new Error('invalid id')
    const dir = ({ foreground: 'foregrounds', template: 'templates', logo: 'logos' } as const)[kind]
    if (!dir) throw new Error('unknown picture kind')
    const max = kind === 'logo' ? 1600 : 3600
    const png = await sharp(parseDataUrl(dataUrl).buf).rotate().resize(max, max, { fit: 'inside', withoutEnlargement: true }).ensureAlpha().png().toBuffer()
    const rel = `${dir}/${id}-${Date.now().toString(36)}.png`
    await this.writeRel(rel, png)
    // older versions of the same picture
    for (const f of await readdir(this.safePath(dir)).catch(() => [] as string[])) {
      if (new RegExp(`^${id}-[0-9a-z]+\\.png$`).test(f) && `${dir}/${f}` !== rel) await rm(this.safePath(`${dir}/${f}`), { force: true }).catch(() => undefined)
    }
    return rel
  }

  /** One zip with everything another booth needs: the pictures, what stands in front of guests, names and placement. */
  async exportExhibit(id: string): Promise<{ name: string; data: Buffer }> {
    const ex = (await this.exhibits()).find(e => e.id === id)
    if (!ex) throw new Error('unknown exhibit')
    const scenes = (await this.load()).scenes.filter(s => exhibitOf(s) === id)
    if (!scenes.length) throw new Error('this exhibit has no backdrops yet')
    const entries: ZipEntry[] = [], names = new Map<string, string>(), used = new Set<string>()
    for (const s of scenes) {
      let buf: Buffer
      try { buf = parseDataUrl(await this.imageUrl(s.file)).buf } catch { continue } // picture missing on this booth
      const ext = s.file.split('.').pop()!.toLowerCase()
      const base = (s.source ?? s.name).replace(IMAGE_EXT, '').replace(/[^\p{L}\p{N} _.-]+/gu, '').trim().slice(0, 60) || s.id
      let name = `${base}.${ext}`
      for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base}-${n}.${ext}`
      used.add(name.toLowerCase()); names.set(s.id, name)
      entries.push({ name, data: buf })
      if (s.foreground) { try { entries.push({ name: frontNameFor(name), data: parseDataUrl(await this.imageUrl(s.foreground)).buf }) } catch { /* front layer missing */ } }
    }
    const manifest = manifestFor(ex, scenes.filter(s => names.has(s.id)), s => names.get(s.id)!)
    entries.unshift({ name: MANIFEST_FILE, data: Buffer.from(JSON.stringify(manifest, null, 2)) })
    return { name: `${slugify(ex.name)}.zip`, data: zip(entries) }
  }

  /** Add an exhibit from a zip made by exportExhibit, or from a plain zip of pictures. Lands in its own folder like a dropped-in pack. */
  async importExhibit(data: Buffer, fileName = 'exhibit.zip'): Promise<Exhibit> {
    const base = (n: string) => n.split(/[\\/]/).pop()!
    const files = unzip(data, n => !/(^|\/)(__MACOSX|\.)/.test(n) && (IMAGE_EXT.test(n) || base(n) === MANIFEST_FILE))
    const pics = files.filter(f => IMAGE_EXT.test(f.name))
    if (!pics.some(f => !FRONT_EXT.test(f.name))) throw new Error('there are no pictures in this zip. it needs jpg or png backdrops')
    let manifest = parseManifest(undefined), raw: Record<string, unknown> = {}
    const m = files.find(f => base(f.name) === MANIFEST_FILE)
    if (m) { try { raw = JSON.parse(m.data.toString('utf8')) as Record<string, unknown>; manifest = parseManifest(raw) } catch { raw = {} } }
    const lib = await this.load()
    const wanted = manifest.name ?? fileName.replace(/\.zip$/i, '').replace(/[_-]+/g, ' ').trim()
    let name = wanted
    for (let n = 2; lib.exhibits.some(e => e.name.toLowerCase() === name.toLowerCase()); n++) name = `${wanted} (${n})`
    const root = this.safePath(EXHIBITS_DIR)
    let folder = slugify(name)
    const taken = new Set((await this.packSources()).map(p => p.folder.toLowerCase()))
    for (let n = 2; existsSync(join(root, folder)) || taken.has(folder) || lib.removedFolders?.includes(folder); n++) folder = `${slugify(name)}-${n}`
    for (const f of pics) await this.writeRel(`${EXHIBITS_DIR}/${folder}/${base(f.name).replace(/[<>:"|?*]/g, '_')}`, f.data)
    await this.writeRel(`${EXHIBITS_DIR}/${folder}/${MANIFEST_FILE}`, Buffer.from(JSON.stringify({ ...raw, name }, null, 2)))
    const ex = (await this.exhibits()).find(e => e.folder === folder)
    if (!ex) throw new Error('none of the pictures in this zip could be read')
    return ex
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
      const next: Exhibit = { id: e.id, name: name.slice(0, 80), ...(e.location?.trim() ? { location: e.location.trim().slice(0, 120) } : {}), ...(i >= 0 && lib.exhibits[i].folder ? { folder: lib.exhibits[i].folder } : {}), ...(i >= 0 && lib.exhibits[i].builtIn ? { builtIn: true } : {}) }
      if (i >= 0) lib.exhibits[i] = next; else lib.exhibits.push(next)
      await this.persist(lib)
    })
  }

  /** Remove an exhibit and its backdrops. Pack folders are left on disk but will not be re-imported (built-in ones can be brought back). */
  async deleteExhibit(id: string): Promise<void> {
    const lib = await this.load()
    if (id === GENERAL_EXHIBIT.id) throw new Error('the general set cannot be removed')
    // every pack folder that feeds this exhibit
    const folders = new Set<string>()
    for (const p of await this.packSources()) if (slugify((await this.manifestOf(p.dir)).name ?? p.folder) === id) folders.add(p.folder)
    await this.mutex.run(async () => {
      const i = lib.exhibits.findIndex(x => x.id === id)
      if (i < 0) return
      const [gone] = lib.exhibits.splice(i, 1)
      const scenes = lib.scenes.filter(s => exhibitOf(s) === id)
      lib.scenes = lib.scenes.filter(s => exhibitOf(s) !== id)
      if (gone.folder) folders.add(gone.folder)
      // a backdrop that was moved in from another pack (a general one put into this exhibit): only that picture is marked
      // removed. marking its folder would hide the whole pack it came from, and every backdrop an update adds to it.
      const strays: string[] = []
      for (const s of scenes) {
        const m = /^exhibits\/([^/]+)\//.exec(s.file)
        if (m && !folders.has(m[1])) strays.push(s.file)
        if (lib.packDefaults) delete lib.packDefaults[s.id]
      }
      if (folders.size) lib.removedFolders = [...new Set([...(lib.removedFolders ?? []), ...folders])]
      if (strays.length) lib.removedFiles = [...new Set([...(lib.removedFiles ?? []), ...strays])]
      await this.persist(lib)
      // files we made (uploads, thumbnails) go; images inside a pack folder belong to the pack
      for (const s of scenes) for (const f of [s.file, s.thumb, s.foreground]) if (f) await this.dropFile(f)
    })
  }

  /** Every pack folder: the ones that came with the app first, so a venue's own folder for the same exhibit joins it. */
  private async packSources(): Promise<PackSource[]> {
    const out: PackSource[] = []
    for (const [i, root] of [this.dataDir, ...this.extraRoots].entries()) {
      const base = join(root, EXHIBITS_DIR)
      const dirs = await readdir(base, { withFileTypes: true }).catch(() => [])
      for (const d of dirs) if (d.isDirectory() && !d.name.startsWith('.')) out.push({ folder: d.name, dir: join(base, d.name), builtIn: i > 0 })
    }
    return out.sort((x, y) => Number(y.builtIn) - Number(x.builtIn) || x.folder.localeCompare(y.folder))
  }
  private async manifestOf(dir: string): Promise<ExhibitManifest> {
    try { return parseManifest(JSON.parse(await readFile(join(dir, MANIFEST_FILE), 'utf8'))) } catch { return parseManifest(undefined) } // no or bad manifest: defaults
  }
  private async hasBuiltInGeneral(): Promise<boolean> {
    for (const p of await this.packSources()) {
      if (p.builtIn && slugify((await this.manifestOf(p.dir)).name ?? p.folder) === GENERAL_EXHIBIT.id && (await picsIn(p.dir)).some(f => !FRONT_EXT.test(f))) return true
    }
    return false
  }
  /** absolute path of a library file, in the data folder or in what came with the app */
  private find(rel: string): string | undefined {
    for (const root of [this.dataDir, ...this.extraRoots]) {
      try { const abs = this.safePath(rel, root); if (existsSync(abs)) return abs } catch { /* outside this root */ }
    }
    return undefined
  }

  /**
   * Register pack folders and any new images in them. Pack images are used in place (not copied).
   * A folder joins the exhibit of the same name if there is one (so a venue's own "Banksy" pictures sit next to the
   * built-in ones); a folder called "general" adds to the general set.
   */
  private async syncFolders(lib: LibraryFile): Promise<void> {
    this.synced = true
    const removed = new Set(lib.removedFolders ?? [])
    const sources = (await this.packSources()).filter(p => !removed.has(p.folder))
    if (!sources.length) return
    await this.mutex.run(async () => {
      let changed = false, newGeneral = false
      for (const src of sources) {
        const folder = src.folder, manifest = await this.manifestOf(src.dir)
        const all = await picsIn(src.dir)
        // a venue's own folder shows in file-name order (01_, 02_ ...); a pack that came with the app in the order its
        // exhibit.json lists the pictures, best one first, so its file names never have to change
        const listed = src.builtIn ? Object.keys(manifest.scenes) : [], rank = (f: string) => { const i = listed.indexOf(f); return i < 0 ? listed.length : i }
        const files = all.filter(f => !FRONT_EXT.test(f)).sort((x, y) => rank(x) - rank(y)), fronts = new Map(all.filter(f => FRONT_EXT.test(f)).map(f => [f.toLowerCase(), f]))
        if (!files.length) continue
        const id0 = slugify(manifest.name ?? folder), general = id0 === GENERAL_EXHIBIT.id
        let ex = general ? undefined : lib.exhibits.find(e => e.folder === folder) ?? lib.exhibits.find(e => e.id === id0)
        if (ex && src.builtIn && !ex.builtIn) { ex.builtIn = true; changed = true }
        /** the exhibit these pictures belong to, made when the first one is added */
        const home = (): string => {
          if (general) return GENERAL_EXHIBIT.id
          if (!ex) {
            ex = { id: id0, name: manifest.name ?? folder, ...(manifest.location ? { location: manifest.location } : {}), folder, ...(src.builtIn ? { builtIn: true } : {}) }
            lib.exhibits.push(ex); changed = true
          }
          return ex.id
        }
        for (const f of files) {
          const rel = `${EXHIBITS_DIR}/${folder}/${f}`, abs = join(src.dir, f), entry = manifest.scenes[f]
          const front = fronts.get(frontNameFor(f).toLowerCase()), foreground = front && `${EXHIBITS_DIR}/${folder}/${front}`
          const known = lib.scenes.find(s => s.file === rel)
          if (known) {
            if (foreground && !known.foreground) { known.foreground = foreground; changed = true }
            if (src.builtIn && await this.refreshFromPack(lib, known, entry, abs)) changed = true
            continue
          }
          if (lib.removedFiles?.includes(rel)) continue
          try {
            // pictures that came with the app are clean and carry their own small copy: nothing to decode
            const own = src.builtIn ? `${EXHIBITS_DIR}/${folder}/thumbs/${f.replace(IMAGE_EXT, '')}.jpg` : undefined
            const ready = !!own && existsSync(join(src.dir, 'thumbs', `${f.replace(IMAGE_EXT, '')}.jpg`))
            const buf = ready ? undefined : await readFile(abs)
            const meta = await sharp(buf ?? abs).metadata()
            const detected = src.builtIn || entry?.crop ? null : await detectImageTrim(buf!)
            const exId = home()
            let id = `${exId}-${slugify(f.replace(IMAGE_EXT, ''))}`, n = 2
            while (lib.scenes.some(s => s.id === id)) id = `${exId}-${slugify(f.replace(IMAGE_EXT, ''))}-${n++}`
            const swap = (meta.orientation ?? 1) >= 5 // EXIF rotated 90deg
            const w = (swap ? meta.height : meta.width) ?? 1, h = (swap ? meta.width : meta.height) ?? 1
            const scene = sceneForImage({ id, exhibitId: exId, fileName: f, file: rel, thumb: ready ? own : `backgrounds/${id}.thumb.jpg`, width: w, height: h, detectedCrop: detected, entry, foreground })
            if (general) delete scene.exhibitId
            if (!ready) await this.writeRel(scene.thumb!, await thumbOf(buf!, scene.crop))
            lib.scenes.push(scene); changed = true
            if (src.builtIn) { (lib.packDefaults ??= {})[id] = { entry: JSON.stringify(entry ?? null), sig: sig(scene) }; if (general) newGeneral = true }
          } catch { /* unreadable image: skip it, try again next time */ }
        }
      }
      if (newGeneral && !lib.seedRetired) {
        // the drawn placeholders step aside for the photo backdrops; they stay in admin and can be switched back on
        for (const s of lib.scenes) if (SEED_SCENES.some(x => x.id === s.id) && !s.exhibitId && s.file === `backgrounds/${s.id}.jpg`) s.enabled = false
        lib.seedRetired = true; changed = true
      }
      if (changed) await this.persist(lib)
    })
  }

  /** A newer version of the app may ship better placement: take it for scenes the staff have not changed. */
  private async refreshFromPack(lib: LibraryFile, known: BackgroundScene, entry: ManifestScene | undefined, abs: string): Promise<boolean> {
    const now = JSON.stringify(entry ?? null), was = lib.packDefaults?.[known.id]
    if (!was) { (lib.packDefaults ??= {})[known.id] = { entry: now, sig: sig(known) }; return true }
    if (was.entry === now) return false
    was.entry = now
    if (sig(known) !== was.sig) return true // changed on this booth: theirs stays
    try {
      const meta = await sharp(abs).metadata(), swap = (meta.orientation ?? 1) >= 5
      const fresh = sceneForImage({ id: known.id, exhibitId: exhibitOf(known), fileName: known.source ?? abs, file: known.file, width: (swap ? meta.height : meta.width) ?? 1, height: (swap ? meta.width : meta.height) ?? 1, entry })
      known.name = fresh.name; known.enabled = fresh.enabled; known.orientation = fresh.orientation; known.anchor = fresh.anchor
      for (const k of ['crop', 'focus', 'look'] as const) { if (fresh[k]) (known as unknown as Record<string, unknown>)[k] = fresh[k]; else delete known[k] }
      was.sig = sig(known)
    } catch { /* picture unreadable: leave the scene as it is */ }
    return true
  }

  /**
   * Backdrops this booth has removed whose pictures are still on this computer, by pack, so the admin can offer them back:
   * the packs that came with the app, and the venue's own exhibit folders (`own`). A picture that was only ever in the
   * booth's library (added in admin) is deleted with its scene and is never listed.
   */
  async removedBuiltIn(): Promise<RemovedPack[]> {
    const lib = await this.load(), out: RemovedPack[] = []
    const gone = new Set(lib.removedFolders ?? []), files = new Set(lib.removedFiles ?? []), have = new Set(lib.scenes.map(s => s.file))
    for (const p of await this.packSources()) {
      const pics = (await picsIn(p.dir)).filter(f => !FRONT_EXT.test(f)), rel = (f: string) => `${EXHIBITS_DIR}/${p.folder}/${f}`
      // a removed folder: every picture of it the booth does not show. otherwise: the pictures removed one by one
      const n = pics.filter(f => (gone.has(p.folder) ? !have.has(rel(f)) : files.has(rel(f)))).length
      if (n) out.push({ folder: p.folder, name: (await this.manifestOf(p.dir)).name ?? p.folder, scenes: n, ...(p.builtIn ? {} : { own: true }) })
    }
    return out
  }
  /** Bring removed backdrops back: one pack folder (built-in or the venue's own), or every pack that has some removed. They come back as the pack has them. */
  async restoreBuiltIn(folder?: string): Promise<void> {
    const lib = await this.load()
    const names = new Set((await this.packSources()).filter(p => !folder || p.folder === folder).map(p => p.folder))
    if (!names.size) return
    await this.mutex.run(async () => {
      lib.removedFolders = (lib.removedFolders ?? []).filter(f => !names.has(f))
      lib.removedFiles = (lib.removedFiles ?? []).filter(f => !names.has(f.split('/')[1]))
      await this.persist(lib)
    })
    await this.syncFolders(lib)
  }

  async deleteScene(id: string): Promise<void> {
    const lib = await this.load()
    await this.mutex.run(async () => {
      const i = lib.scenes.findIndex(x => x.id === id)
      if (i < 0) return
      const [gone] = lib.scenes.splice(i, 1)
      if (lib.packDefaults) delete lib.packDefaults[gone.id]
      if (gone.file.startsWith(EXHIBITS_DIR + '/')) lib.removedFiles = [...new Set([...(lib.removedFiles ?? []), gone.file])]
      await this.persist(lib)
      for (const f of [gone.file, gone.thumb, gone.foreground]) if (f && !f.startsWith(EXHIBITS_DIR + '/')) await rm(this.safePath(f), { force: true }).catch(() => undefined)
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
