import { describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { access, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import type { Session } from '../../src/shared/types'
import { allTime, csvCell, dayCsv, dayKey, dayReport, paperPrints, ticketText } from '../../src/shared/report'
import { cameraMessage, cleanError, printerMessage } from '../../src/shared/friendly'
import { SessionStore } from '../../src/main/store/sessions'
import { LibraryStore } from '../../src/main/store/library'
import { createServices, type DesktopHost } from '../../src/main/services'
import { crc32, unzip, zip } from '../../src/main/zip'
import { cleanupTmp, pngDataUrl, tmp } from './helpers'
cleanupTmp()
const gone = (p: string) => access(p).then(() => false, () => true)

describe('day report', () => {
  const at = (h: number) => new Date(2026, 11, 22, h, 5).getTime()
  const s = (o: Partial<Session>): Session => ({ id: 'x', createdAt: at(10), shots: [{ raw: 'r' }], printed: 0, ...o })
  const list = [
    s({ id: 'a', ticket: 1, sceneId: 'v', printed: 3, sale: { name: '2 prints', price: 20, at: 1 }, emailed: 'someone@example.com', label: '=cmd' }),
    s({ id: 'b', ticket: 1, variant: 2, variantOf: 'a', sceneId: 'w', printed: 1 }),
    s({ id: 'c', ticket: 2, createdAt: at(15), sceneId: 'v', printed: 2, pdfs: 2, sale: { name: '2 prints', price: 20.1, at: 1 }, label: 'smith, party of 4' }),
    s({ id: 'd', test: true, printed: 9 }), s({ id: 'e', removed: true, printed: 1 }), s({ id: 'f', shots: [] })
  ]
  it('counts groups once, paper only, leaves out practice and retakes', () => {
    const r = dayReport('2026-12-22', list, [{ id: 'v', name: 'volcano' }])
    expect(r).toMatchObject({ groups: 2, prints: 4, pdfs: 2, emailed: 1, revenue: 40.1, firstAt: at(10), lastAt: at(15) })
    expect(r.byScene).toEqual([{ id: 'v', name: 'volcano', groups: 2, prints: 3 }, { id: 'w', name: 'w', groups: 1, prints: 1 }])
    expect(r.sales).toEqual([{ name: '2 prints', count: 2, amount: 40.1 }]); expect([r.byHour[10], r.byHour[15]]).toEqual([1, 1])
    expect(paperPrints(list[2])).toBe(0)
  })
  it('a party stays one group when its first scene is deleted, or taken again', () => {
    const second = s({ id: 'b', ticket: 1, variant: 2, variantOf: 'a', printed: 1 }), retaken = s({ id: 'a', ticket: 1, removed: true }), again = s({ id: 'n', ticket: 1, createdAt: at(11) })
    for (const l of [[second], [retaken, second], [retaken, second, again]]) { expect(dayReport('2026-12-22', l)).toMatchObject({ groups: 1, prints: 1 }); expect(allTime(l)).toMatchObject({ sessions: 1, prints: 1, byDay: { '2026-12-22': 1 } }) }
    // self-serve gives no numbers: every photo is a group of its own; the same number on another day is another group
    expect(allTime([s({ id: 'p' }), s({ id: 'q' }), s({ id: 'r', ticket: 1 }), s({ id: 't', ticket: 1, createdAt: at(10) + 86_400_000 })])).toMatchObject({ sessions: 4, byDay: { '2026-12-22': 3, '2026-12-23': 1 } })
  })
  it('spreadsheet: tickets, quoting, no formulas, no email addresses', () => {
    const csv = dayCsv(list, [{ id: 'v', name: 'volcano' }], 'B')
    const rows = csv.replace('\uFEFF', '').trim().split('\r\n')
    expect(rows).toHaveLength(4) // header, a, b, c: the same photos that the report counts
    expect(rows[1]).toBe("B001,2026-12-22,10:05,'=cmd,volcano,3,0,2 prints,20,yes")
    expect(rows[2].startsWith('B001-2,')).toBe(true); expect(rows[3]).toContain('"smith, party of 4"')
    expect(csv).not.toContain('example.com')
    expect(csvCell('say "hi"')).toBe('"say ""hi"""'); expect(ticketText({ ticket: 1234 })).toBe('A1234')
  })
})

describe('plain words', () => {
  it('strips the machinery off errors', () => {
    expect(cleanError(new Error("Error invoking remote method 'booth:printer:print': Error: print limit reached"))).toBe('print limit reached')
    expect(cleanError(new Error("Error invoking remote method 'x': TypeError: boom"))).toBe('boom')
    expect(cleanError(undefined)).toContain('try again')
  })
  it('never shouts, always says what to do', () => {
    for (const p of ['win32', 'darwin']) for (const c of ['no-device', 'busy', 'timeout', 'not-installed', 'failed', 'not-connected', 'no-photo', 'raw-only'] as const) {
      const m = cameraMessage(c, { platform: p }); expect(m.length).toBeGreaterThan(30); expect(m[0]).toBe(m[0].toLowerCase())
    }
    expect(printerMessage('attention', 'DNP', 'it is out of paper')).toBe('“dnp” needs a hand: it is out of paper.')
  })
})

describe('sessions', () => {
  it('same photo on a second backdrop is its own copy; deleting one leaves the other', async () => {
    const d = await tmp(), st = new SessionStore(d)
    const a = await st.start(); await st.saveShot(a.id, await pngDataUrl()); await st.saveKeyed(a.id, 0, await pngDataUrl())
    await st.patch(a.id, { ticket: 12, label: 'smith' })
    const b = await st.duplicate(a.id), c = await st.duplicate(b.id)
    expect(b).toMatchObject({ variantOf: a.id, ticket: 12, label: 'smith', printed: 0 }); expect(c.variantOf).toBe(a.id)
    expect(b.shots[0].raw).not.toBe(a.shots[0]?.raw)
    await st.remove(a.id)
    expect(await st.get(a.id)).toBeUndefined(); expect(await gone(join(d, 'sessions', a.id))).toBe(true)
    await access(join(d, b.shots[0].raw)); await access(join(d, b.shots[0].keyed!))
    await expect(st.duplicate(a.id)).rejects.toThrow(/no longer/)
  })
  it('sheet and clean photo; day list; removed and sale; old names are wiped with the pictures', async () => {
    const d = await tmp(); let now = new Date(2026, 11, 20, 9).getTime()
    const st = new SessionStore(d, () => now)
    const a = await st.start(); await st.saveShot(a.id, await pngDataUrl())
    const c = await st.saveComposite(a.id, await pngDataUrl(), await pngDataUrl())
    expect(c.photo).toContain('photo'); expect((await st.saveComposite(a.id, await pngDataUrl())).photo).toBeUndefined()
    await st.saveComposite(a.id, await pngDataUrl(), await pngDataUrl())
    await st.patch(a.id, { label: 'the smiths', emailed: 'x@y.z', sale: { name: 'x', price: 12, at: 0 } })
    now += 86_400_000
    const b = await st.start(); await st.patch(b.id, { removed: true })
    expect((await st.onDay('2026-12-20')).map(s => s.id)).toEqual([a.id]); expect((await st.list(1)).map(s => s.id)).toEqual([b.id])
    expect((await st.stats()).sessions).toBe(1)
    expect((await st.patch(b.id, { removed: false })).removed).toBeUndefined()
    now += 40 * 86_400_000; await st.purgeOlderThan(30)
    const old = await st.get(a.id)
    expect(old).toMatchObject({ emailed: 'yes', sale: { price: 12 } }); expect(old!.label).toBeUndefined(); expect(old!.photo).toBeUndefined()
    expect((await st.patch(a.id, { sale: null })).sale).toBeUndefined()
  })
})

describe('zip', () => {
  it('round trip; damaged, locked and wrong files say so', () => {
    const files = [{ name: 'exhibit.json', data: Buffer.from('{"name":"é"}'.repeat(50)) }, { name: 'ünï/a.jpg', data: Buffer.from([1, 2, 3, 4]) }]
    const z = zip(files)
    expect(unzip(z)).toEqual(files); expect(unzip(z, n => n.endsWith('.jpg')).map(e => e.name)).toEqual(['ünï/a.jpg'])
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926)
    expect(() => unzip(Buffer.from('hello'))).toThrow(/not a zip/)
    const bad = Buffer.from(z); bad[z.indexOf(Buffer.from([1, 2, 3, 4]))] = 9
    expect(() => unzip(bad)).toThrow(/damaged/); expect(() => unzip(z, undefined, { file: 10, total: 10 })).toThrow(/too large/)
  })
  it('reads a zip made by the system’s own tool', async () => {
    const d = await tmp(); await mkdir(join(d, 'pack')); await writeFile(join(d, 'pack', 'note.txt'), 'hello '.repeat(200))
    try { execFileSync('zip', ['-qr', 'p.zip', 'pack'], { cwd: d }) } catch { return } // no zip tool here
    expect(unzip(await readFile(join(d, 'p.zip'))).map(e => [e.name, e.data.toString().slice(0, 5)])).toEqual([['pack/note.txt', 'hello']])
  })
})

describe('exhibits travel as one zip', () => {
  const img = (w: number, h: number, c = '#456') => sharp({ create: { width: w, height: h, channels: 3, background: c } })
  it('pictures, front layers, names, placement and blending arrive on the other booth', async () => {
    const a = await tmp(), lib = new LibraryStore(a), pack = join(a, 'exhibits', 'Street Art')
    await mkdir(pack, { recursive: true })
    await writeFile(join(pack, '01_wall.jpg'), await img(600, 900).jpeg().toBuffer())
    await writeFile(join(pack, '01_wall.front.png'), await sharp({ create: { width: 600, height: 900, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer())
    await writeFile(join(pack, 'exhibit.json'), JSON.stringify({ name: 'Street Art', location: 'Chicago', scenes: { '01_wall.jpg': { name: 'the wall', anchor: { x: 0.4, y: 0.9, scale: 0.7 }, look: { wall: 0.5, shadow: 9 } } } }))
    const ex = (await lib.exhibits()).find(e => e.name === 'Street Art')!
    const mine = (await lib.scenes()).filter(s => s.exhibitId === ex.id)
    expect(mine).toHaveLength(1); expect(mine[0]).toMatchObject({ name: 'the wall', foreground: 'exhibits/Street Art/01_wall.front.png', look: { wall: 0.5, shadow: 1 } })
    const { name, data } = await lib.exportExhibit(ex.id)
    expect(name).toBe('street-art.zip'); expect(unzip(data).map(e => e.name)).toEqual(['exhibit.json', '01_wall.jpg', '01_wall.front.png'])

    const b = await tmp(), other = new LibraryStore(b)
    const got = await other.importExhibit(data, name)
    expect(got).toMatchObject({ name: 'Street Art', location: 'Chicago' })
    const there = (await other.scenes()).filter(s => s.exhibitId === got.id)
    expect(there).toHaveLength(1); expect(there[0]).toMatchObject({ name: 'the wall', anchor: { x: 0.4, y: 0.9, scale: 0.7 }, look: { wall: 0.5, shadow: 1 } })
    expect(await other.imageUrl(there[0].foreground!)).toMatch(/^data:image\/png/)
    expect((await other.importExhibit(data, name)).name).toBe('Street Art (2)') // the first one is left alone
  })
  it('a plain zip of pictures works too, and nothing can be written outside the folder', async () => {
    const d = await tmp(), lib = new LibraryStore(d)
    const pic = await img(300, 200).jpeg().toBuffer()
    const z = zip([{ name: 'my pack/moon.jpg', data: pic }, { name: '../../evil.jpg', data: pic }, { name: '__MACOSX/._x.jpg', data: Buffer.from('x') }])
    const ex = await lib.importExhibit(z, 'space_week.zip')
    expect(ex.name).toBe('space week'); expect(await readdir(join(d, 'exhibits', 'space-week'))).toEqual(['exhibit.json', 'moon.jpg'])
    expect(await gone(join(d, 'evil.jpg'))).toBe(true); expect(await gone(join(d, '..', 'evil.jpg'))).toBe(true)
    await expect(lib.importExhibit(zip([{ name: 'a.txt', data: Buffer.from('a') }]))).rejects.toThrow(/no pictures/)
  })
  it('assets get a fresh name and replace the old file; the last layout stays', async () => {
    const d = await tmp(), lib = new LibraryStore(d)
    const one = await lib.saveAsset('logo', 'venue', await pngDataUrl(3000, 300)); await new Promise(r => setTimeout(r, 3))
    const two = await lib.saveAsset('logo', 'venue', await pngDataUrl(20, 20))
    expect(two).not.toBe(one); expect(await gone(join(d, one))).toBe(true); expect(await lib.imageUrl(two)).toMatch(/^data:image\/png/)
    await expect(lib.saveAsset('logo', '../x', await pngDataUrl())).rejects.toThrow()
    for (const l of (await lib.layouts()).slice(1)) await lib.deleteLayout(l.id)
    await expect(lib.deleteLayout((await lib.layouts())[0].id)).rejects.toThrow(/at least one/)
    const f = (await lib.frames())[0]; await lib.deleteFrame(f.id); expect(await lib.frames()).toEqual([])
  })
})

describe('booth tools', () => {
  it('test page, paper count, day file, folders, online copy goes with the photo', async () => {
    const d = await tmp(), out = join(d, 'out'); await mkdir(out)
    const host: DesktopHost = { saveDialog: async o => join(out, o.defaultName), openDialog: async () => null, openPath: vi.fn(async () => undefined), autoStart: () => false, info: () => ({ version: '1', screens: 2, displayOpen: false }) }
    const print = vi.fn(async () => ({ jobId: 'x', sheets: 1 }))
    const sv = createServices({ dataDir: d, dslr: [], host, realPrinter: { list: async () => [{ name: 'P', displayName: 'Photo printer', isDefault: true, status: 'ready' }], print } })
    try {
      await sv.settings.set({ printerName: 'P', paper: { capacity: 400, left: 1, warnAt: 25 } })
      expect(await sv.tools.testPage()).toEqual({ printer: 'Photo printer', virtual: false }); await sv.tools.testPage()
      expect(print).toHaveBeenCalledTimes(2); expect((await sv.settings.get()).paper!.left).toBe(0)
      const s = await sv.sessions.start(); await sv.sessions.saveShot(s.id, await pngDataUrl()); await sv.sessions.patch(s.id, { ticket: 1 })
      expect((await sv.tools.day()).groups).toBe(1)
      const file = (await sv.tools.saveDay())!
      expect(file).toContain(dayKey(Date.now())); expect(await readFile(file, 'utf8')).toContain('A001')
      await sv.tools.openFolder('hot'); expect(host.openPath).toHaveBeenCalledWith(join(d, 'incoming')); await access(join(d, 'incoming'))
      expect(await sv.tools.info()).toMatchObject({ version: '1', screens: 2, hotFolder: join(d, 'incoming') })
      expect(await sv.tools.savePicture('A001: smith/party', await pngDataUrl())).toBe(join(out, 'A001- smith-party.png'))
      await sv.tools.removeSession(s.id); expect(await sv.sessions.get(s.id)).toBeUndefined()
    } finally { sv.stopCleanup() }
  })
})
