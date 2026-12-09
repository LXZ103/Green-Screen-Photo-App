import { describe, expect, it } from 'vitest'
import { readFile, readdir, stat, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { DEFAULT_SETTINGS } from '../../src/shared/types'
import { SettingsStore } from '../../src/main/store/settings'
import { SessionStore } from '../../src/main/store/sessions'
import { LibraryStore } from '../../src/main/store/library'
import { writeJsonAtomic, readJson } from '../../src/main/util'
import { tmp, cleanupTmp, pngDataUrl } from './helpers'
cleanupTmp()

describe('atomic json', () => {
  it('writes atomically, no tmp left, corrupt -> fallback + .corrupt copy', async () => {
    const d = await tmp(); const f = join(d, 'a.json')
    await writeJsonAtomic(f, { a: 1 })
    expect(await readJson(f, null)).toEqual({ a: 1 })
    expect((await readdir(d)).filter(n => n.endsWith('.tmp'))).toEqual([])
    const { writeFile } = await import('node:fs/promises')
    await writeFile(f, '{bad')
    expect(await readJson(f, { z: 1 })).toEqual({ z: 1 })
    expect((await readdir(d)).some(n => n.includes('.corrupt-'))).toBe(true)
  })
})

describe('settings', () => {
  it('merges defaults, nested key/brand, persists', async () => {
    const d = await tmp()
    const s = new SettingsStore(d)
    expect((await s.get()).venueName).toBe(DEFAULT_SETTINGS.venueName)
    const out = await s.set({ venueName: 'Franklin', key: { similarity: 0.7 } as never, brand: { accent: '#000' } })
    expect(out.key.keyColor).toEqual(DEFAULT_SETTINGS.key.keyColor)
    expect(out.key.similarity).toBe(0.7)
    const again = await new SettingsStore(d).get()
    expect(again.venueName).toBe('Franklin')
    expect(again.retentionDays).toBe(30)
  })
  it('old partial file is merged with new defaults', async () => {
    const d = await tmp()
    await writeJsonAtomic(join(d, 'settings.json'), { venueName: 'Old' })
    const s = await new SettingsStore(d).get()
    expect(s.venueName).toBe('Old'); expect(s.maxPrintsPerSession).toBe(2)
  })
})

describe('sessions', () => {
  it('start/saveShot/saveComposite/list/stats', async () => {
    const d = await tmp()
    const st = new SessionStore(d)
    const s = await st.start()
    const s2 = await st.saveShot(s.id, await pngDataUrl())
    expect(s2.shots).toHaveLength(1)
    await stat(join(d, s2.shots[0].raw))
    await st.saveKeyed(s.id, 0, await pngDataUrl())
    const s3 = await st.saveComposite(s.id, await pngDataUrl())
    await stat(join(d, s3.composite!))
    await st.patch(s.id, { sceneId: 'space' })
    await st.update(s.id, x => { x.printed += 2 })
    const sum = await st.stats()
    expect(sum.sessions).toBe(1); expect(sum.prints).toBe(2); expect(sum.byScene).toEqual({ space: 1 })
    expect(Object.values(sum.byDay)).toEqual([1])
    expect((await st.list(5))[0].id).toBe(s.id)
    expect(await st.get('../etc')).toBeUndefined()
  })
  it('purges old session files but keeps stats', async () => {
    const d = await tmp()
    let now = Date.now() - 40 * 86_400_000
    const st = new SessionStore(d, () => now)
    const old = await st.start(); await st.saveShot(old.id, await pngDataUrl()); await st.patch(old.id, { sceneId: 'ocean' })
    now = Date.now()
    const fresh = await st.start(); await st.saveShot(fresh.id, await pngDataUrl())
    expect(await st.purgeOlderThan(0)).toBe(0)
    expect(await st.purgeOlderThan(30)).toBe(1)
    expect(await readdir(join(d, 'sessions', old.id))).toEqual(['session.json'])
    expect((await st.get(fresh.id))!.shots).toHaveLength(1)
    expect((await st.stats()).byScene).toEqual({ ocean: 1 })
    void utimes
  })
})

describe('library', () => {
  it('seeds 4 layouts, 6 scenes with real images, 1 frame', async () => {
    const d = await tmp()
    const lib = new LibraryStore(d)
    expect((await lib.layouts()).map(l => l.id)).toEqual(['classic-4x6', 'strip-2x6', 'grid-4up-5x7', 'wide-6x8'])
    const scenes = await lib.scenes()
    expect(scenes.map(s => s.id)).toEqual(['dinosaurs', 'space', 'ancient-egypt', 'ocean', 'art-gallery', 'city-skyline'])
    for (const s of scenes) {
      const url = await lib.imageUrl(s.file)
      const meta = await sharp(Buffer.from(url.split(',')[1], 'base64')).metadata()
      expect(meta.width).toBe(1800)
    }
    expect((await lib.frames())).toHaveLength(1)
    expect(await lib.imageUrl('space.thumb.jpg')).toMatch(/^data:image\/jpeg/)
  })
  it('does not reseed after persisted; save/delete scene; traversal blocked', async () => {
    const d = await tmp()
    const lib = new LibraryStore(d)
    const base = (await lib.scenes())[0]
    await lib.saveScene({ ...base, id: 'mine', name: 'Mine' }, await pngDataUrl(800, 500))
    expect((await new LibraryStore(d).scenes())).toHaveLength(7)
    await lib.deleteScene('mine')
    const lib2 = new LibraryStore(d)
    expect(await lib2.scenes()).toHaveLength(6)
    await expect(lib2.imageUrl('backgrounds/mine.jpg')).rejects.toThrow()
    await expect(lib2.imageUrl('../../etc/passwd')).rejects.toThrow()
    expect(await readFile(join(d, 'library.json'), 'utf8')).toContain('classic-4x6')
  })
})

describe('exhibits', () => {
  /** an exhibit pack as staff would copy it onto a booth: <data>/exhibits/<folder>/ */
  async function pack(d: string, folder: string, manifest?: unknown) {
    const { mkdir, writeFile } = await import('node:fs/promises')
    const dir = join(d, 'exhibits', folder); await mkdir(dir, { recursive: true })
    await sharp({ create: { width: 300, height: 400, channels: 3, background: '#887766' } }).jpeg().toFile(join(dir, '01_tall-one.jpg'))
    await sharp({ create: { width: 600, height: 400, channels: 3, background: '#334455' } }).png().toFile(join(dir, 'wide.png'))
    await writeFile(join(dir, 'readme.txt'), 'not an image')
    if (manifest) await writeFile(join(dir, 'exhibit.json'), JSON.stringify(manifest))
    return dir
  }
  it('general always exists; saveExhibit/deleteExhibit; scenes need a known exhibit', async () => {
    const d = await tmp(); const lib = new LibraryStore(d)
    expect((await lib.exhibits()).map(e => e.id)).toEqual(['general'])
    await expect(lib.saveExhibit({ id: 'general', name: 'x' })).rejects.toThrow()
    await expect(lib.saveExhibit({ id: 'bad id', name: 'x' })).rejects.toThrow()
    await expect(lib.saveExhibit({ id: 'ok', name: '  ' })).rejects.toThrow()
    const base = (await lib.scenes())[0]
    await expect(lib.saveScene({ ...base, id: 'x1', exhibitId: 'nope' })).rejects.toThrow('unknown exhibit')
    await lib.saveExhibit({ id: 'dino', name: 'Dinosaurs', location: 'Denver' })
    await lib.saveScene({ ...base, id: 'x1', exhibitId: 'dino' }, await pngDataUrl(900, 600))
    const again = new LibraryStore(d)
    expect((await again.exhibits()).map(e => e.name)).toEqual(['General', 'Dinosaurs'])
    expect((await again.scenes()).find(s => s.id === 'x1')?.exhibitId).toBe('dino')
    await again.deleteExhibit('dino')
    expect((await again.scenes()).some(s => s.id === 'x1')).toBe(false)
    await expect(again.imageUrl('backgrounds/x1.jpg')).rejects.toThrow()
    await expect(again.deleteExhibit('general')).rejects.toThrow()
  })
  it('a dropped-in folder becomes an exhibit; manifest settings apply; images used in place; rescans add only new files', async () => {
    const d = await tmp(); const lib = new LibraryStore(d)
    await lib.scenes() // seed first, like a running booth
    const dir = await pack(d, 'Banksy Chicago', { name: 'Banksy', location: 'Chicago', scenes: { 'wide.png': { name: 'flower thrower', anchor: { x: 0.75, y: 0.93, scale: 0.7 } } } })
    const ex = await lib.exhibits()
    expect(ex.map(e => [e.id, e.name, e.folder])).toEqual([['general', 'General', undefined], ['banksy', 'Banksy', 'Banksy Chicago']])
    const mine = (await lib.scenes()).filter(s => s.exhibitId === 'banksy')
    expect(mine.map(s => [s.name, s.orientation, s.file])).toEqual([
      ['tall one', 'portrait', 'exhibits/Banksy Chicago/01_tall-one.jpg'],
      ['flower thrower', 'landscape', 'exhibits/Banksy Chicago/wide.png']
    ])
    expect(mine[1].anchor).toEqual({ x: 0.75, y: 0.93, scale: 0.7 })
    expect(await lib.imageUrl(mine[0].thumb!)).toMatch(/^data:image\/jpeg/)
    expect(await lib.imageUrl(mine[1].file)).toMatch(/^data:image\/png/)
    // staff tweak survives a rescan; a new file is added
    await lib.saveScene({ ...mine[0], name: 'renamed' })
    await sharp({ create: { width: 400, height: 400, channels: 3, background: '#000' } }).jpeg().toFile(join(dir, 'new.jpg'))
    await lib.exhibits()
    const after = (await new LibraryStore(d).scenes()).filter(s => s.exhibitId === 'banksy')
    expect(after.map(s => s.name)).toEqual(['renamed', 'flower thrower', 'new'])
    // deleting a pack image or the pack keeps the files on disk and does not re-import them
    await lib.deleteScene(after[2].id); await lib.exhibits()
    expect((await lib.scenes()).filter(s => s.exhibitId === 'banksy')).toHaveLength(2)
    await lib.deleteExhibit('banksy'); await lib.exhibits()
    expect((await lib.exhibits()).map(e => e.id)).toEqual(['general'])
    expect((await readdir(dir)).sort()).toEqual(['01_tall-one.jpg', 'exhibit.json', 'new.jpg', 'readme.txt', 'wide.png'])
  })
  it('crop marks in a pack image are trimmed automatically', async () => {
    const d = await tmp(); const lib = new LibraryStore(d)
    const { mkdir } = await import('node:fs/promises')
    const dir = join(d, 'exhibits', 'prints'); await mkdir(dir, { recursive: true })
    // white page 800x1000, art box (100,100)-(700,900) with corner crop marks
    const W = 800, H = 1000, raw = Buffer.alloc(W * H * 3, 255)
    const ink = (x: number, y: number) => { const i = (y * W + x) * 3; raw[i] = raw[i + 1] = raw[i + 2] = 0 }
    for (let x = 0; x < 30; x++) for (const y of [100, 899]) { ink(60 + x, y); ink(710 + x, y) }
    for (let y = 0; y < 30; y++) for (const x of [100, 699]) { ink(x, 60 + y); ink(x, 910 + y) }
    for (let y = 300; y < 400; y++) for (let x = 300; x < 500; x++) { const i = (y * W + x) * 3; raw[i] = 200; raw[i + 1] = 20; raw[i + 2] = 30 }
    await sharp(raw, { raw: { width: W, height: H, channels: 3 } }).png().toFile(join(dir, 'art.png'))
    await lib.exhibits()
    const s = (await lib.scenes()).find(x => x.exhibitId === 'prints')!
    expect(s.crop!.left).toBeGreaterThan(0.12); expect(s.crop!.left).toBeLessThan(0.14)
    expect(s.crop!.top).toBeGreaterThan(0.1); expect(s.crop!.top).toBeLessThan(0.11)
  })
})

