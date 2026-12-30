import { describe, expect, it, vi } from 'vitest'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import type { PrinterDriver, Session } from '../../src/shared/types'
import { VirtualPdfPrinter, VIRTUAL_PRINTER } from '../../src/main/printer/virtual'
import { ElectronPrinter, buildPrintHtml, readStatus, type PrintHost } from '../../src/main/printer/electron'
import { testPage } from '../../src/main/printer/testpage'
import { PrintQueue, type PrintJobEvent } from '../../src/main/printer/queue'
import { printMicrons, printPixels } from '../../src/main/printer/sizes'
import { createServices, sizeFromDims } from '../../src/main/services'
import { tmp, cleanupTmp, pngDataUrl } from './helpers'
cleanupTmp()

describe('sizes', () => {
  it('exact px and microns', () => {
    expect(printPixels('4x6')).toEqual({ w: 1200, h: 1800 })
    expect(printPixels('2x6-strip')).toEqual({ w: 600, h: 1800 })
    expect(printMicrons('4x6')).toEqual({ width: 101600, height: 152400 })
    expect(printMicrons('5x7')).toEqual({ width: 127000, height: 177800 })
  })
  it('sizeFromDims picks by aspect, either orientation', () => {
    expect(sizeFromDims(1200, 1800, '5x7')).toBe('4x6')
    expect(sizeFromDims(1800, 1200, '5x7')).toBe('4x6')
    expect(sizeFromDims(1500, 2100, '4x6')).toBe('5x7')
    expect(sizeFromDims(1800, 2400, '4x6')).toBe('6x8')
    expect(sizeFromDims(600, 1800, '4x6')).toBe('2x6-strip')
    expect(sizeFromDims(1000, 1000, '5x7')).toBe('5x7')
  })
})

describe('VirtualPdfPrinter', () => {
  it('writes PNG at paper pixels and a valid PDF', async () => {
    const d = await tmp()
    const f = join(d, 'in.png'); const { writeFile } = await import('node:fs/promises')
    await writeFile(f, Buffer.from((await pngDataUrl(1800, 1200)).split(',')[1], 'base64'))
    const p = new VirtualPdfPrinter(join(d, 'prints'))
    const { jobId } = await p.print({ printer: VIRTUAL_PRINTER, file: f, size: '4x6', copies: 1 })
    const files = await readdir(join(d, 'prints'))
    expect(files.sort()).toEqual([`${jobId}.pdf`, `${jobId}.png`])
    const m = await sharp(join(d, 'prints', `${jobId}.png`)).metadata()
    expect([m.width, m.height]).toEqual([1200, 1800]) // landscape input rotated
    const pdf = (await readFile(join(d, 'prints', `${jobId}.pdf`))).toString('latin1')
    expect(pdf.startsWith('%PDF-1.4')).toBe(true)
    expect(pdf).toContain('/MediaBox [0 0 288 432]')
    expect(pdf).toContain('%%EOF')
  })
})

describe('old pdf files', () => {
  it('go after as many days as the photos; 0 keeps them; files the booth did not write stay', async () => {
    const dir = join(await tmp(), 'prints'), day = 86_400_000, now = Date.now(), p = new VirtualPdfPrinter(dir)
    expect(await p.purgeOlderThan(30)).toBe(0) // nothing was ever printed: there is no folder yet
    await mkdir(dir)
    const job = (days: number) => `vpdf-${Math.round(now - days * day).toString(36)}-0a1b`
    const own = ['menu.pdf', 'vpdf-notes.txt', `${job(90)}.docx`]
    const fresh = [`${job(29)}.png`, `${job(29)}.pdf`], old = [`${job(31)}.png`, `${job(31)}.pdf`, `${job(31)}.copies.txt`]
    for (const n of [...own, ...fresh, ...old]) await writeFile(join(dir, n), 'x')
    expect(await p.purgeOlderThan(0, now)).toBe(0)
    expect(await p.purgeOlderThan(30, now)).toBe(3)
    expect((await readdir(dir)).sort()).toEqual([...own, ...fresh].sort())
  })
  it('knows the names the printer really writes', async () => {
    const d = await tmp(), file = join(d, 'sheet.png'), p = new VirtualPdfPrinter(join(d, 'prints'))
    await writeFile(file, Buffer.from((await pngDataUrl()).split(',')[1], 'base64'))
    await p.print({ printer: VIRTUAL_PRINTER, file, size: '4x6', copies: 2 })
    expect(await p.purgeOlderThan(1)).toBe(0)
    expect(await p.purgeOlderThan(1, Date.now() + 2 * 86_400_000)).toBe(3)
    expect(await readdir(join(d, 'prints'))).toEqual([])
  })
})

describe('ElectronPrinter', () => {
  it('lists + builds exact-inch html and silent options', async () => {
    const d = await tmp()
    const { writeFile } = await import('node:fs/promises')
    const f = join(d, 'in.png'); await writeFile(f, Buffer.from((await pngDataUrl(1200, 1800)).split(',')[1], 'base64'))
    const printHtmlFile = vi.fn(async (_f: string, _h: string, _w: number, _i: number, _o: unknown) => undefined)
    const host: PrintHost = { getPrinters: async () => [{ name: 'DP-QW410', displayName: 'DNP QW410', isDefault: true, status: 0 }], printHtmlFile }
    const ep = new ElectronPrinter(host, d)
    expect(await ep.list()).toEqual([{ name: 'DP-QW410', displayName: 'DNP QW410', isDefault: true, status: 'ready' }])
    await ep.print({ printer: 'DP-QW410', file: f, size: '5x7', copies: 2 })
    const [, html, w, h, opts] = printHtmlFile.mock.calls[0]
    expect([w, h]).toEqual([5, 7])
    expect(html).toContain('@page { size: 5in 7in; margin: 0 }')
    expect(opts).toMatchObject({ silent: true, deviceName: 'DP-QW410', copies: 2, margins: { marginType: 'none' }, pageSize: { width: 127000, height: 177800 } })
    expect(buildPrintHtml('file:///x.png', '2x6-strip')).toContain('width:2in')
  })
  it('says what is wrong with a printer in words, on windows and on mac/linux', () => {
    const win = (status?: number) => readStatus({ status }, 'win32')
    expect(win(undefined)).toEqual({ status: 'unknown' }); expect(win(0)).toEqual({ status: 'ready' })
    expect(win(0x80)).toEqual({ status: 'offline' }); expect(win(0x400)).toEqual({ status: 'busy' })
    expect(win(0x10 | 0x400)).toEqual({ status: 'attention', detail: 'it is out of paper' })
    expect(win(0x20000)).toEqual({ status: 'ready' }) // running low is not a reason to stop
    const mac = (status: number, reasons = 'none') => readStatus({ status, options: { 'printer-state-reasons': reasons } }, 'darwin')
    expect(mac(3)).toEqual({ status: 'ready' }); expect(mac(4)).toEqual({ status: 'busy' })
    expect(mac(3, 'offline-report').status).toBe('offline')
    expect(mac(3, 'marker-supply-low-report,media-empty-error')).toEqual({ status: 'attention', detail: 'it is out of paper' })
    expect(mac(5).status).toBe('attention')
  })
  it('strips go two on a 4x6 sheet', async () => {
    const d = await tmp(); const { writeFile } = await import('node:fs/promises')
    const f = join(d, 'in.png'); await writeFile(f, Buffer.from((await pngDataUrl(600, 1800, '#b80021')).split(',')[1], 'base64'))
    let page: { width?: number; height?: number } = {}
    const printHtmlFile = vi.fn(async (htmlFile: string, _h: string, _w: number, _i: number, _o: unknown) => { page = await sharp(join(htmlFile, '..', 'page.png')).metadata() })
    const ep = new ElectronPrinter({ getPrinters: async () => [], printHtmlFile }, d)
    expect(await ep.print({ printer: 'P', file: f, size: '2x6-strip', copies: 3 })).toMatchObject({ sheets: 2 })
    expect([page.width, page.height]).toEqual([1200, 1800])
    expect(printHtmlFile.mock.calls[0][4]).toMatchObject({ copies: 2, pageSize: { width: 101600, height: 152400 } })
  })
  it('test page is exactly the paper size', async () => {
    const m = await sharp(await testPage({ size: '4x6', printer: 'DNP <1> & co', venue: 'x', when: new Date(0) })).metadata()
    expect([m.width, m.height]).toEqual([1200, 1800])
  })
})

function session(printed = 0): Session & { pdfs?: number } { return { id: 's1', createdAt: 1, shots: [], printed, composite: 'c.png' } }

describe('PrintQueue', () => {
  function mk(over: { realFails?: number; max?: number; status?: 'ready' | 'offline' | 'attention' } = {}) {
    let s = session()
    const calls: string[] = []
    let fails = over.realFails ?? 0
    const real: PrinterDriver = {
      list: async () => [{ name: 'Real', displayName: 'Real', isDefault: true, status: over.status ?? 'ready', ...(over.status === 'attention' ? { detail: 'it is out of paper' } : {}) }],
      print: async o => { calls.push(`real:${o.copies}:${o.size}`); if (fails-- > 0) throw new Error('jam'); return { jobId: 'r' } }
    }
    const virtual: PrinterDriver = { list: async () => [{ name: VIRTUAL_PRINTER, displayName: 'v', isDefault: false, status: 'ready' }], print: async o => { calls.push(`virtual:${o.copies}`); return { jobId: 'v' } } }
    let printer: string | undefined = 'Real', paper = 100
    const q = new PrintQueue({
      real, virtual,
      getSettings: async () => ({ printerName: printer, maxPrintsPerSession: over.max ?? 2, defaultLayoutId: 'classic-4x6' }),
      getSession: async () => s,
      addPrinted: async (_id, n, virtual) => { s = { ...s, printed: s.printed + n, ...(virtual ? { pdfs: (s.pdfs ?? 0) + n } : {}) }; return s },
      usePaper: async n => { paper -= n },
      compositePath: x => x.composite, sizeFor: async () => '4x6', retryDelayMs: 1, sleep: async () => undefined
    })
    const events: PrintJobEvent[] = []
    q.on('status', e => events.push(e))
    return { q, calls, events, get s() { return s }, get paper() { return paper }, setPrinter: (p?: string) => { printer = p } }
  }
  it('prints, increments printed, emits status', async () => {
    const t = mk(); await t.q.enqueue('s1', 2); await t.q.idle()
    expect(t.calls).toEqual(['real:2:4x6']); expect(t.s.printed).toBe(2)
    expect(t.events.map(e => e.status)).toEqual(['queued', 'printing', 'done'])
  })
  it('retries 3x then fails without incrementing', async () => {
    const t = mk({ realFails: 99 }); await t.q.enqueue('s1', 1); await t.q.idle()
    expect(t.calls).toHaveLength(3); expect(t.s.printed).toBe(0)
    expect(t.events.map(e => e.status)).toEqual(['queued', 'printing', 'retrying', 'retrying', 'failed'])
    expect(t.events.at(-1)!.error).toBe('jam')
  })
  it('succeeds on 3rd attempt', async () => {
    const t = mk({ realFails: 2 }); await t.q.enqueue('s1', 1); await t.q.idle()
    expect(t.events.at(-1)!.status).toBe('done'); expect(t.s.printed).toBe(1)
  })
  it('enforces maxPrintsPerSession incl. in-flight', async () => {
    const t = mk()
    await t.q.enqueue('s1', 1); await t.q.enqueue('s1', 1)
    await expect(t.q.enqueue('s1', 1)).rejects.toThrow(/limit/)
    await t.q.idle()
    await expect(t.q.enqueue('s1', 1)).rejects.toThrow(/limit/)
    await expect(t.q.enqueue('s1', 0)).rejects.toThrow()
  })
  it('a chosen printer that is not there fails at once with a reason; nothing is counted as printed', async () => {
    const t = mk(); t.setPrinter('DNP DS620')
    await t.q.enqueue('s1', 2, { staff: true }); await t.q.idle()
    expect(t.calls).toEqual([]); expect(t.s.printed).toBe(0); expect(t.paper).toBe(100)
    expect(t.events.map(e => e.status)).toEqual(['queued', 'printing', 'failed'])
    expect(t.events.at(-1)).toMatchObject({ code: 'printer-missing' }); expect(t.events.at(-1)!.error).toContain('dnp ds620')
    expect(await t.q.health()).toMatchObject({ state: 'missing', name: 'DNP DS620' })
  })
  it('an offline printer stops the job unless staff insist', async () => {
    const t = mk({ status: 'offline' })
    await t.q.enqueue('s1', 1, { staff: true }); await t.q.idle()
    expect(t.events.at(-1)).toMatchObject({ status: 'failed', code: 'printer-offline' }); expect(t.calls).toEqual([])
    await t.q.enqueue('s1', 1, { staff: true, force: true }); await t.q.idle()
    expect(t.events.at(-1)).toMatchObject({ status: 'done', printer: 'Real', virtual: false }); expect(t.paper).toBe(99)
  })
  it('staff are not held to the guest limit; the paper counter follows', async () => {
    const t = mk({ max: 2 })
    await t.q.enqueue('s1', 5, { staff: true }); await t.q.enqueue('s1', 3, { staff: true }); await t.q.idle()
    expect(t.s.printed).toBe(8); expect(t.paper).toBe(92)
    await expect(t.q.enqueue('s1', 1)).rejects.toThrow(/limit/)
  })
  it('a waiting job can be taken back; practice uses nothing', async () => {
    const t = mk()
    const a = await t.q.enqueue('s1', 1, { staff: true }), b = await t.q.enqueue('s1', 4, { staff: true })
    expect(t.q.waiting).toBe(5); expect(t.q.cancel(b.jobId)).toBe(true); expect(t.q.cancel(b.jobId)).toBe(false)
    await t.q.idle(); expect(t.q.cancel(a.jobId)).toBe(false)
    expect(t.s.printed).toBe(1); expect(t.events.some(e => e.status === 'cancelled' && e.jobId === b.jobId)).toBe(true)
    await t.q.enqueue('s1', 2, { staff: true, practice: true }); await t.q.idle()
    expect(t.events.at(-1)).toMatchObject({ status: 'done', virtual: true }); expect(t.s.printed).toBe(1); expect(t.paper).toBe(99)
  })
  it('health: ready, needs a hand, pdf', async () => {
    expect(await mk().q.health()).toMatchObject({ state: 'ready', label: 'Real', waiting: 0 })
    expect((await mk({ status: 'attention' }).q.health()).message).toContain('out of paper')
    const t = mk(); t.setPrinter(undefined); expect(await t.q.health()).toMatchObject({ state: 'pdf' })
  })
  it('saves a pdf when no printer is chosen, and says so; lists both', async () => {
    const t = mk(); t.setPrinter(undefined)
    await t.q.enqueue('s1', 1); await t.q.idle()
    expect(t.calls).toEqual(['virtual:1']); expect(t.events.at(-1)).toMatchObject({ status: 'done', virtual: true })
    expect(t.s).toMatchObject({ printed: 1, pdfs: 1 }); expect(t.paper).toBe(100)
    expect((await t.q.listPrinters()).map(p => p.name)).toEqual(['Real', VIRTUAL_PRINTER])
  })
})

describe('services end-to-end (virtual printer)', () => {
  it('session -> composite -> print writes pdf, printed++', async () => {
    const d = await tmp()
    const sv = createServices({ dataDir: d, dslr: [], printRetryDelayMs: 1 })
    try {
      const s = await sv.sessions.start()
      await sv.sessions.saveComposite(s.id, await pngDataUrl(1200, 1800))
      await sv.printQueue.enqueue(s.id, 1); await sv.printQueue.idle()
      expect((await sv.sessions.get(s.id))!.printed).toBe(1)
      expect((await readdir(join(d, 'prints'))).some(n => n.endsWith('.pdf'))).toBe(true)
    } finally { sv.stopCleanup() }
  })
})
