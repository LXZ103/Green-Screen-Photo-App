import { describe, expect, it } from 'vitest'
import { readFile, readdir, stat, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { DEFAULT_SETTINGS } from '../../src/shared/types'
import { dayKey, dayReport } from '../../src/shared/report'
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
  it('prints are sheets of paper, pdf files are counted on their own, a second scene is not a second group: the same numbers as the day', async () => {
    const st = new SessionStore(await tmp())
    const a = await st.start(); await st.saveShot(a.id, await pngDataUrl()); await st.update(a.id, x => { x.printed = 3; x.pdfs = 1 })
    const b = await st.duplicate(a.id); await st.update(b.id, x => { x.printed = 1; x.pdfs = 1 })
    const c = await st.start(); await st.saveShot(c.id, await pngDataUrl()); await st.update(c.id, x => { x.printed = 2; x.pdfs = 2 })
    const all = await st.stats(), day = dayReport(dayKey(a.createdAt), await st.list())
    expect(all).toMatchObject({ sessions: 2, prints: 2, pdfs: 4 }); expect(Object.values(all.byDay)).toEqual([2])
    expect({ sessions: day.groups, prints: day.prints, pdfs: day.pdfs }).toEqual({ sessions: all.sessions, prints: all.prints, pdfs: all.pdfs })
  })
  it('purges old session files but keeps stats', async () => {
    const d = await tmp()
    let now = Date.now() - 40 * 86_400_000
    const st = new SessionStore(d, () => now)
    const old = await st.start(); await st.saveShot(old.id, await pngDataUrl()); await st.patch(old.id, { sceneId: 'ocean' })
    const empty = await st.start() // the picture never reached the disk
    const numbers = async () => { const all = await st.stats(), day = dayReport(dayKey(old.createdAt), await st.onDay(dayKey(old.createdAt))); return [all.byDay[dayKey(old.createdAt)], day.groups] }
    expect(await numbers()).toEqual([1, 1])
    now = Date.now()
    const fresh = await st.start(); await st.saveShot(fresh.id, await pngDataUrl())
    expect(await st.purgeOlderThan(0)).toBe(0)
    expect(await st.purgeOlderThan(30)).toBe(2)
    expect(await readdir(join(d, 'sessions', old.id))).toEqual(['session.json']); expect(await numbers()).toEqual([1, 1]); expect((await st.get(empty.id))!.removed).toBe(true)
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

describe('built-in exhibit packs', () => {
  /** resources/exhibits/<folder>/ as it ships with the app: pictures, small copies in thumbs/, exhibit.json */
  async function builtIn(res: string, folder: string, manifest: unknown, files: [string, number, number][], thumbs = true) {
    const { mkdir, writeFile } = await import('node:fs/promises')
    const dir = join(res, 'exhibits', folder); await mkdir(join(dir, 'thumbs'), { recursive: true })
    for (const [f, w, h] of files) {
      await sharp({ create: { width: w, height: h, channels: 3, background: '#446688' } }).jpeg().toFile(join(dir, f))
      if (thumbs) await sharp({ create: { width: 360, height: 240, channels: 3, background: '#446688' } }).jpeg().toFile(join(dir, 'thumbs', f))
    }
    await writeFile(join(dir, 'exhibit.json'), JSON.stringify(manifest))
    return dir
  }
  const titanic = { name: 'Titanic', scenes: { 'grand-staircase.jpg': { name: 'grand staircase', orientation: 'landscape', anchor: { x: 0.5, y: 0.95, scale: 0.67 } }, 'bow.jpg': { name: 'bow at sunset', orientation: 'landscape', anchor: { x: 0.5, y: 0.95, scale: 0.8 } } } }
  const general = { name: 'General', scenes: { 'great-hall.jpg': { name: 'great hall', orientation: 'landscape', anchor: { x: 0.5, y: 0.95, scale: 0.67 } } } }

  it('a new booth starts with the photo backdrops instead of the drawn ones, ready on the first call', async () => {
    const d = await tmp(), res = await tmp()
    await builtIn(res, 'general', general, [['great-hall.jpg', 600, 400]])
    await builtIn(res, 'titanic', titanic, [['grand-staircase.jpg', 600, 400], ['bow.jpg', 600, 400]])
    const lib = new LibraryStore(d, [res])
    const scenes = await lib.scenes()
    expect(scenes.map(s => [s.id, s.exhibitId, s.name, s.orientation])).toEqual([
      ['general-great-hall', undefined, 'great hall', 'landscape'],
      // in the order the pack lists them (its best picture first), not by file name
      ['titanic-grand-staircase', 'titanic', 'grand staircase', 'landscape'],
      ['titanic-bow', 'titanic', 'bow at sunset', 'landscape']
    ])
    expect(scenes[2].anchor).toEqual({ x: 0.5, y: 0.95, scale: 0.8 })
    expect((await lib.exhibits()).map(e => [e.id, e.name, e.folder, e.builtIn])).toEqual([['general', 'General', undefined, undefined], ['titanic', 'Titanic', 'titanic', true]])
    // used in place, with the small copy that shipped: nothing is written to the booth's own folders
    expect(scenes[2].file).toBe('exhibits/titanic/bow.jpg'); expect(scenes[2].thumb).toBe('exhibits/titanic/thumbs/bow.jpg')
    expect(await lib.imageUrl(scenes[1].file)).toMatch(/^data:image\/jpeg/)
    expect(await lib.imageUrl(scenes[1].thumb!)).toMatch(/^data:image\/jpeg/)
    expect(await readdir(d)).not.toContain('exhibits')
    // renaming the exhibit keeps it built in; a restart changes nothing
    await lib.saveExhibit({ id: 'titanic', name: 'Titanic Chicago' })
    const again = new LibraryStore(d, [res])
    expect((await again.exhibits())[1]).toEqual({ id: 'titanic', name: 'Titanic Chicago', folder: 'titanic', builtIn: true })
    expect(await again.scenes()).toHaveLength(3)
  })

  it('without small copies it makes its own; without a general pack the drawn scenes stay', async () => {
    const d = await tmp(), res = await tmp()
    await builtIn(res, 'titanic', titanic, [['bow.jpg', 600, 400]], false)
    const lib = new LibraryStore(d, [res])
    const scenes = await lib.scenes()
    expect(scenes.filter(s => !s.exhibitId)).toHaveLength(6)
    const bow = scenes.find(s => s.id === 'titanic-bow')!
    expect(bow.thumb).toBe('backgrounds/titanic-bow.thumb.jpg')
    expect(await lib.imageUrl(bow.thumb!)).toMatch(/^data:image\/jpeg/)
  })

  it('a booth that already ran gets the photo backdrops and its drawn scenes are switched off once', async () => {
    const d = await tmp(), res = await tmp()
    const old = new LibraryStore(d); expect((await old.scenes()).every(s => s.enabled)).toBe(true)
    await builtIn(res, 'general', general, [['great-hall.jpg', 600, 400]])
    const lib = new LibraryStore(d, [res])
    const scenes = await lib.scenes()
    expect(scenes.filter(s => s.enabled).map(s => s.id)).toEqual(['general-great-hall'])
    expect(scenes).toHaveLength(7)
    // staff switch one back on: it stays on
    await lib.saveScene({ ...scenes.find(s => s.id === 'space')!, enabled: true })
    const again = new LibraryStore(d, [res]); await again.exhibits()
    expect((await again.scenes()).filter(s => s.enabled).map(s => s.id).sort()).toEqual(['general-great-hall', 'space'])
  })

  it("a venue's own folder for the same exhibit joins the built-in one; removing and bringing back", async () => {
    const d = await tmp(), res = await tmp()
    await builtIn(res, 'titanic', titanic, [['grand-staircase.jpg', 600, 400], ['bow.jpg', 600, 400]])
    const { mkdir, writeFile } = await import('node:fs/promises')
    const own = join(d, 'exhibits', 'Titanic licensed'); await mkdir(own, { recursive: true })
    await sharp({ create: { width: 400, height: 600, channels: 3, background: '#221100' } }).jpeg().toFile(join(own, 'poster.jpg'))
    await writeFile(join(own, 'exhibit.json'), JSON.stringify({ name: 'Titanic' }))
    const lib = new LibraryStore(d, [res])
    expect((await lib.exhibits()).map(e => e.id)).toEqual(['general', 'titanic'])
    expect((await lib.scenes()).filter(s => s.exhibitId === 'titanic').map(s => s.file).sort()).toEqual(['exhibits/Titanic licensed/poster.jpg', 'exhibits/titanic/bow.jpg', 'exhibits/titanic/grand-staircase.jpg'])
    expect(await lib.removedBuiltIn()).toEqual([])
    // one built-in picture removed
    await lib.deleteScene('titanic-bow'); await lib.exhibits()
    expect((await lib.scenes()).some(s => s.id === 'titanic-bow')).toBe(false)
    expect(await lib.removedBuiltIn()).toEqual([{ folder: 'titanic', name: 'Titanic', scenes: 1 }])
    await lib.restoreBuiltIn('titanic')
    expect((await lib.scenes()).some(s => s.id === 'titanic-bow')).toBe(true)
    expect(await lib.removedBuiltIn()).toEqual([])
    // the whole exhibit removed: neither folder comes back on its own
    await lib.deleteExhibit('titanic'); await lib.exhibits()
    expect((await lib.exhibits()).map(e => e.id)).toEqual(['general'])
    expect((await lib.scenes()).some(s => s.exhibitId === 'titanic')).toBe(false)
    // both are offered back: the set that came with the app, and the venue's own folder (its files never left this computer)
    expect(await lib.removedBuiltIn()).toEqual([{ folder: 'titanic', name: 'Titanic', scenes: 2 }, { folder: 'Titanic licensed', name: 'Titanic', scenes: 1, own: true }])
    await lib.restoreBuiltIn('titanic')
    expect((await lib.exhibits()).map(e => [e.id, e.builtIn])).toEqual([['general', undefined], ['titanic', true]])
    expect((await lib.scenes()).filter(s => s.exhibitId === 'titanic').map(s => s.id).sort()).toEqual(['titanic-bow', 'titanic-grand-staircase'])
    expect((await readdir(own)).sort()).toEqual(['exhibit.json', 'poster.jpg'])
    expect(await lib.removedBuiltIn()).toEqual([{ folder: 'Titanic licensed', name: 'Titanic', scenes: 1, own: true }])
    // a restart does not bring the venue's folder back by itself; the button does
    const later = new LibraryStore(d, [res]); await later.exhibits()
    expect((await later.scenes()).some(s => s.file === 'exhibits/Titanic licensed/poster.jpg')).toBe(false)
    await later.restoreBuiltIn('Titanic licensed')
    expect((await later.scenes()).filter(s => s.exhibitId === 'titanic').map(s => s.file).sort()).toEqual(['exhibits/Titanic licensed/poster.jpg', 'exhibits/titanic/bow.jpg', 'exhibits/titanic/grand-staircase.jpg'])
    expect(await later.removedBuiltIn()).toEqual([])
  })

  it("a venue's own exhibit folder that was removed can be brought back, one scene or the whole exhibit", async () => {
    const d = await tmp()
    const { mkdir, writeFile } = await import('node:fs/promises')
    const own = join(d, 'exhibits', 'harbour'); await mkdir(own, { recursive: true })
    for (const f of ['01_quay.jpg', '02_lighthouse.jpg']) await sharp({ create: { width: 600, height: 400, channels: 3, background: '#113355' } }).jpeg().toFile(join(own, f))
    await writeFile(join(own, 'exhibit.json'), JSON.stringify({ name: 'Harbour Stories' }))
    const lib = new LibraryStore(d)
    const mine = async () => (await lib.scenes()).filter(s => s.exhibitId === 'harbour-stories').map(s => s.file).sort()
    expect(await mine()).toEqual(['exhibits/harbour/01_quay.jpg', 'exhibits/harbour/02_lighthouse.jpg'])
    // one scene
    await lib.deleteScene((await lib.scenes()).find(s => s.file.endsWith('02_lighthouse.jpg'))!.id); await lib.exhibits()
    expect(await mine()).toEqual(['exhibits/harbour/01_quay.jpg'])
    expect(await lib.removedBuiltIn()).toEqual([{ folder: 'harbour', name: 'Harbour Stories', scenes: 1, own: true }])
    await lib.restoreBuiltIn('harbour')
    expect(await mine()).toHaveLength(2); expect(await lib.removedBuiltIn()).toEqual([])
    // the whole exhibit
    await lib.deleteExhibit('harbour-stories'); await lib.exhibits()
    expect((await lib.exhibits()).map(e => e.id)).toEqual(['general']); expect(await mine()).toEqual([])
    expect(await lib.removedBuiltIn()).toEqual([{ folder: 'harbour', name: 'Harbour Stories', scenes: 2, own: true }])
    expect((await readdir(own)).sort()).toEqual(['01_quay.jpg', '02_lighthouse.jpg', 'exhibit.json'])
    await lib.restoreBuiltIn()
    expect((await lib.exhibits()).map(e => e.id)).toEqual(['general', 'harbour-stories']); expect(await mine()).toHaveLength(2)
    expect(await lib.removedBuiltIn()).toEqual([])
  })

  it('removing an exhibit that holds a backdrop moved in from another set removes that one backdrop, not the set it came from', async () => {
    const d = await tmp(), res = await tmp()
    await builtIn(res, 'general', general, [['great-hall.jpg', 600, 400], ['beach.jpg', 600, 400]])
    await builtIn(res, 'titanic', titanic, [['bow.jpg', 600, 400]])
    const lib = new LibraryStore(d, [res])
    // staff move the general beach into the titanic exhibit, then the titanic exhibit is removed
    const beach = (await lib.scenes()).find(s => s.file === 'exhibits/general/beach.jpg')!
    await lib.saveScene({ ...beach, exhibitId: 'titanic', category: 'titanic' })
    await lib.deleteExhibit('titanic'); await lib.exhibits()
    // the other general backdrop is still on the booth, and only what is really gone is offered back
    expect((await lib.scenes()).some(s => s.file === 'exhibits/general/great-hall.jpg')).toBe(true)
    expect(await lib.removedBuiltIn()).toEqual([{ folder: 'general', name: 'General', scenes: 1 }, { folder: 'titanic', name: 'Titanic', scenes: 1 }])
    // an update that adds a general backdrop still reaches this booth
    await sharp({ create: { width: 600, height: 400, channels: 3, background: '#224466' } }).jpeg().toFile(join(res, 'exhibits', 'general', 'forest.jpg'))
    const updated = new LibraryStore(d, [res]); await updated.exhibits()
    expect((await updated.scenes()).some(s => s.file === 'exhibits/general/forest.jpg')).toBe(true)
    expect((await updated.scenes()).some(s => s.file === 'exhibits/general/beach.jpg')).toBe(false)
    // bringing the beach back puts it where it came from
    await updated.restoreBuiltIn('general')
    const back = (await updated.scenes()).find(s => s.file === 'exhibits/general/beach.jpg')!
    expect(back).toBeTruthy(); expect(back.exhibitId).toBeUndefined()
    expect(await updated.removedBuiltIn()).toEqual([{ folder: 'titanic', name: 'Titanic', scenes: 1 }])
  })

  it('an app update with better placement reaches scenes the staff have not changed, and only those', async () => {
    const d = await tmp(), res = await tmp()
    const dir = await builtIn(res, 'titanic', titanic, [['grand-staircase.jpg', 600, 400], ['bow.jpg', 600, 400]])
    const lib = new LibraryStore(d, [res])
    const before = await lib.scenes()
    await lib.saveScene({ ...before.find(s => s.id === 'titanic-bow')!, anchor: { x: 0.3, y: 0.9, scale: 0.7 } })
    const { writeFile } = await import('node:fs/promises')
    const next = structuredClone(titanic)
    next.scenes['grand-staircase.jpg'].anchor = { x: 0.5, y: 0.93, scale: 0.6 }; next.scenes['grand-staircase.jpg'].name = 'the grand staircase'
    next.scenes['bow.jpg'].anchor = { x: 0.6, y: 0.95, scale: 0.75 }
    await writeFile(join(dir, 'exhibit.json'), JSON.stringify(next))
    const updated = new LibraryStore(d, [res])
    const after = await updated.scenes()
    expect(after.find(s => s.id === 'titanic-grand-staircase')).toMatchObject({ name: 'the grand staircase', anchor: { x: 0.5, y: 0.93, scale: 0.6 } })
    expect(after.find(s => s.id === 'titanic-bow')!.anchor).toEqual({ x: 0.3, y: 0.9, scale: 0.7 })
    // and it settles: nothing more to write on the next start
    const stamp = await readFile(join(d, 'library.json'), 'utf8')
    await new LibraryStore(d, [res]).exhibits()
    expect(await readFile(join(d, 'library.json'), 'utf8')).toBe(stamp)
  })

  it('an imported zip never lands in a built-in folder name', async () => {
    const d = await tmp(), res = await tmp()
    await builtIn(res, 'titanic', titanic, [['bow.jpg', 600, 400]])
    const lib = new LibraryStore(d, [res]); await lib.exhibits()
    const { zip } = await import('../../src/main/zip')
    const pic = await sharp({ create: { width: 300, height: 400, channels: 3, background: '#abc' } }).jpeg().toBuffer()
    const ex = await lib.importExhibit(zip([{ name: 'a.jpg', data: pic }]), 'titanic.zip')
    expect(ex.name).toBe('titanic (2)'); expect(ex.folder).toBe('titanic-2'); expect(ex.builtIn).toBeUndefined()
    expect((await lib.scenes()).filter(s => s.exhibitId === ex.id)).toHaveLength(1)
  })
})
