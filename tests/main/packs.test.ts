// The exhibit packs that ship with the app (resources/exhibits/): every picture has to load, sit where its
// exhibit.json says, and reach a brand-new booth without anybody touching the admin.
import { describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { FRONT_EXT, GENERAL_EXHIBIT, IMAGE_EXT, MANIFEST_FILE, exhibitOf, parseManifest, scenesForExhibit, slugify } from '../../src/shared/exhibits'
import { LibraryStore } from '../../src/main/store/library'
import { tmp, cleanupTmp } from './helpers'
cleanupTmp()

const RESOURCES = join(__dirname, '..', '..', 'resources')
const ROOT = join(RESOURCES, 'exhibits')
const folders = existsSync(ROOT) ? (await readdir(ROOT, { withFileTypes: true })).filter(d => d.isDirectory() && !d.name.startsWith('.')).map(d => d.name).sort() : []
const picsOf = async (folder: string): Promise<string[]> => (await readdir(join(ROOT, folder))).filter(f => IMAGE_EXT.test(f) && !FRONT_EXT.test(f)).sort()

describe('exhibit packs that ship with the app', () => {
  it('has the two headline exhibits, a general set and plenty more', () => {
    expect(folders).toEqual(expect.arrayContaining(['titanic', 'banksy', 'general']))
    expect(folders.length).toBeGreaterThanOrEqual(8)
  })

  it('every pack: a manifest that names it, and exactly one entry and one small copy per picture', async () => {
    const ids = new Set<string>()
    for (const folder of folders) {
      const m = parseManifest(JSON.parse(await readFile(join(ROOT, folder, MANIFEST_FILE), 'utf8')))
      expect(m.name, folder).toBeTruthy()
      const id = slugify(m.name!)
      expect(ids.has(id), `two packs called ${m.name}`).toBe(false)
      ids.add(id)
      const pics = await picsOf(folder)
      expect(pics.length, folder).toBeGreaterThan(0)
      expect(Object.keys(m.scenes).sort(), folder).toEqual(pics)
      for (const f of pics) expect(existsSync(join(ROOT, folder, 'thumbs', f.replace(IMAGE_EXT, '') + '.jpg')), `${folder}/thumbs/${f}`).toBe(true)
      // every pack opens on at least one scene the staff can use straight away
      expect(Object.values(m.scenes).some(s => s.enabled !== false), folder).toBe(true)
    }
  })

  it('every picture: print-sized, the shape its entry says, with the guests placed inside the frame', async () => {
    for (const folder of folders) {
      const m = parseManifest(JSON.parse(await readFile(join(ROOT, folder, MANIFEST_FILE), 'utf8')))
      for (const f of await picsOf(folder)) {
        const where = `${folder}/${f}`, e = m.scenes[f], meta = await sharp(join(ROOT, folder, f)).metadata()
        const w = meta.width!, h = meta.height!
        expect(meta.format, where).toBe('jpeg')
        // a 6x4 print at 300 dpi is 1800x1200: nothing smaller than that goes out, nothing needlessly huge either
        expect(Math.max(w, h), where).toBeGreaterThanOrEqual(2000)
        expect(Math.max(w, h), where).toBeLessThanOrEqual(2600)
        expect(e.orientation, where).toBe(w > h ? 'landscape' : 'portrait')
        expect(Math.max(w, h) / Math.min(w, h), where).toBeCloseTo(1.5, 2)
        expect(e.name, where).toBeTruthy()
        expect(e.name, where).toBe(e.name!.toLowerCase())
        expect(e.anchor, where).toBeTruthy()
        expect(e.anchor!.x!, where).toBeGreaterThanOrEqual(0.2)
        expect(e.anchor!.x!, where).toBeLessThanOrEqual(0.8)
        expect(e.anchor!.y!, where).toBeGreaterThanOrEqual(0.9)
        expect(e.anchor!.y!, where).toBeLessThanOrEqual(1)
        expect(e.anchor!.scale!, where).toBeGreaterThanOrEqual(0.5)
        expect(e.anchor!.scale!, where).toBeLessThanOrEqual(0.9)
        const t = await sharp(join(ROOT, folder, 'thumbs', f.replace(IMAGE_EXT, '') + '.jpg')).metadata()
        expect([t.width, t.height], where).toEqual([360, 240])
      }
    }
  })

  it('a brand-new booth has all of them: one exhibit per pack, the general set as photos, nothing copied', async () => {
    const d = await tmp()
    const lib = new LibraryStore(d, [RESOURCES])
    const scenes = await lib.scenes(), exhibits = await lib.exhibits()
    let pictures = 0
    for (const folder of folders) pictures += (await picsOf(folder)).length
    const shipped = scenes.filter(s => s.file.startsWith('exhibits/'))
    expect(shipped).toHaveLength(pictures)
    expect(new Set(scenes.map(s => s.id)).size).toBe(scenes.length)
    expect(exhibits.filter(e => e.builtIn)).toHaveLength(folders.filter(f => f !== 'general').length)
    for (const e of exhibits.filter(x => x.builtIn)) expect(scenes.some(s => s.enabled && exhibitOf(s) === e.id), e.name).toBe(true)
    // what staff see before anyone picks an exhibit: the general photos, not the drawn placeholders
    const first = scenesForExhibit(scenes)
    expect(first.length).toBeGreaterThanOrEqual(5)
    expect(first.every(s => s.file.startsWith('exhibits/general/'))).toBe(true)
    expect(first.every(s => exhibitOf(s) === GENERAL_EXHIBIT.id)).toBe(true)
    // pictures are read where they are, with the small copies that came with them
    expect(existsSync(join(d, 'exhibits'))).toBe(false)
    for (const s of [shipped[0], shipped[shipped.length - 1]]) {
      expect(await lib.imageUrl(s.file)).toMatch(/^data:image\/jpeg;base64,/)
      expect(s.thumb).toMatch(/^exhibits\/.+\/thumbs\/.+\.jpg$/)
      expect(await lib.imageUrl(s.thumb!)).toMatch(/^data:image\/jpeg;base64,/)
    }
  }, 60_000)
})
