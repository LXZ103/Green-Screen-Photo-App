import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomBytes } from 'node:crypto'
import type { PrinterDevice, PrinterDriver, PrintSize } from '@shared/types'
import { prepareForPrint, twoStrips } from './image'
import { MEDIA_NAME, PRINT_INCHES, printMicrons } from './sizes'
import { watchWinPrinters, withWinState } from './winstate'

export interface HostPrinterInfo { name: string; displayName?: string; isDefault?: boolean; status?: number; options?: Record<string, unknown> }
export interface PrintOptions {
  silent: true; deviceName: string; copies: number; printBackground: true
  margins: { marginType: 'none' }; pageSize: { width: number; height: number }; landscape: false
}
/** Abstraction over Electron so the printer logic is unit-testable without Electron. */
export interface PrintHost {
  getPrinters(): Promise<HostPrinterInfo[]>
  /** Load the local HTML file in a hidden window sized `inW x inH` inches and print it silently with `opts`. */
  printHtmlFile(htmlFile: string, html: string, inW: number, inH: number, opts: PrintOptions): Promise<void>
}

/** HTML for one exactly-sized page: @page margin 0, image fills page. */
export function buildPrintHtml(imageUrl: string, size: PrintSize): string {
  const { w, h } = PRINT_INCHES[size]
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@page { size: ${w}in ${h}in; margin: 0 }
html,body { margin:0; padding:0; width:${w}in; height:${h}in; overflow:hidden; background:#fff }
img { display:block; width:${w}in; height:${h}in; object-fit:cover }
</style></head><body><img src="${imageUrl}"></body></html>`
}

// Windows: PRINTER_INFO_2 status bits (winspool.h). Many photo-printer drivers set none of them, so "ready" only means "nothing reported".
// Electron 36 and later no longer pass `status` (or `isDefault`) for a printer. On Windows the print host below fills both in from Windows
// itself (winstate.ts); when that question cannot be asked, status stays undefined and readStatus answers 'unknown'. On macOS and Linux the
// state is read from the CUPS options below.
const WIN_TROUBLE: [number, string][] = [
  [0x8, 'the paper is jammed'], [0x10, 'it is out of paper'], [0x40000, 'the ribbon or ink has run out'], [0x400000, 'a cover is open'],
  [0x40, 'there is a problem with the paper'], [0x800, 'the output tray is full'], [0x100000, 'it is asking for help on its own display'],
  [0x1, 'printing is paused. open its queue in windows and press resume'], [0x2, 'it reports an error. check its display']
]
const WIN_BUSY = 0x100 | 0x200 | 0x400 | 0x2000 | 0x4000 | 0x8000 | 0x10000
// macOS / Linux: CUPS says why in printer-state-reasons
const CUPS_TROUBLE: [RegExp, string][] = [
  [/media-jam/, 'the paper is jammed'], [/media-empty|media-needed|input-tray-missing/, 'it is out of paper'],
  [/marker-supply-empty|toner-empty|marker-waste-full/, 'the ribbon or ink has run out'], [/cover-open|door-open|interlock-open/, 'a cover is open'],
  [/output-area-full|output-tray-missing/, 'the output tray is full'], [/(^|,)paused/, 'printing is paused. open its queue and press resume']
]

/** What the operating system says about a printer, in words staff can act on. */
export function readStatus(p: Pick<HostPrinterInfo, 'status' | 'options'>, platform: string = process.platform): Pick<PrinterDevice, 'status' | 'detail'> {
  const s = p.status
  if (platform === 'win32') {
    if (s === undefined) return { status: 'unknown' }
    if (s & (0x80 | 0x1000)) return { status: 'offline' }
    const t = WIN_TROUBLE.find(([bit]) => s & bit)
    if (t) return { status: 'attention', detail: t[1] }
    if (s & WIN_BUSY) return { status: 'busy' }
    return { status: 'ready' }
  }
  const reasons = String(p.options?.['printer-state-reasons'] ?? '').toLowerCase()
  if (/offline|connecting-to-device|timed-out|shutdown/.test(reasons)) return { status: 'offline' }
  const t = CUPS_TROUBLE.find(([re]) => re.test(reasons.split(',').filter(r => !r.trim().endsWith('-report')).join(',')))
  if (t) return { status: 'attention', detail: t[1] }
  const state = s ?? (Number(p.options?.['printer-state']) || undefined)
  if (state === undefined) return { status: 'unknown' }
  if (state === 5) return { status: 'attention', detail: 'printing is stopped. open its queue and press resume' }
  return { status: state === 4 ? 'busy' : state === 0 || state === 3 ? 'ready' : 'unknown' }
}

export class ElectronPrinter implements PrinterDriver {
  constructor(private readonly host: PrintHost, private readonly tmpRoot: string = tmpdir(), private readonly platform: string = process.platform) {}

  async list(): Promise<PrinterDevice[]> {
    const ps = await this.host.getPrinters()
    return ps.map(p => ({ name: p.name, displayName: p.displayName || p.name, isDefault: !!p.isDefault, ...readStatus(p, this.platform) }))
  }

  async print(opts: { printer: string; file: string; size: PrintSize; copies: number }): Promise<{ jobId: string; sheets: number }> {
    const jobId = `print-${Date.now().toString(36)}-${randomBytes(2).toString('hex')}`
    const dir = await mkdtemp(join(this.tmpRoot, 'booth-print-'))
    try {
      // photo printers have no 2x6 paper: strips go two side by side on a 4x6 sheet, then the printer (or scissors) cuts down the middle
      const strips = opts.size === '2x6-strip'
      const size: PrintSize = strips ? '4x6' : opts.size
      const copies = Math.max(1, Math.floor(opts.copies)), sheets = strips ? Math.ceil(copies / 2) : copies
      const imgFile = join(dir, 'page.png')
      await writeFile(imgFile, strips ? await twoStrips(opts.file) : (await prepareForPrint(opts.file, size)).png)
      const html = buildPrintHtml(pathToFileURL(imgFile).href, size)
      const htmlFile = join(dir, 'page.html')
      await writeFile(htmlFile, html)
      const { w, h } = PRINT_INCHES[size]
      await this.host.printHtmlFile(htmlFile, html, w, h, {
        silent: true, deviceName: opts.printer, copies: sheets, printBackground: true,
        margins: { marginType: 'none' }, pageSize: printMicrons(size), landscape: false
      })
      return { jobId, sheets }
    } finally { await rm(dir, { recursive: true, force: true }).catch(() => undefined) }
  }
  mediaFor(size: PrintSize): string { return MEDIA_NAME[size] }
}

/** The parts of a window needed to ask about printers. */
interface AskWindow { isDestroyed(): boolean; webContents: { getPrintersAsync(): Promise<unknown[]> } }

/**
 * Real Electron-backed host. Imports electron lazily so tests never load it.
 * `mainWindow` answers printer questions, so checking the printer every few seconds costs nothing; before it exists a hidden window is used.
 */
export async function createElectronPrintHost(mainWindow: () => AskWindow | undefined = () => undefined): Promise<PrintHost> {
  const { BrowserWindow } = await import('electron')
  const winState = process.platform === 'win32' ? watchWinPrinters() : undefined
  const ask = async (): Promise<HostPrinterInfo[]> => {
    const main = mainWindow()
    if (main && !main.isDestroyed()) return (await main.webContents.getPrintersAsync()) as HostPrinterInfo[]
    const win = new BrowserWindow({ show: false, width: 800, height: 600, webPreferences: { sandbox: true, javascript: false } })
    try { return (await win.webContents.getPrintersAsync()) as unknown as HostPrinterInfo[] } finally { win.destroy() }
  }
  return {
    async getPrinters() {
      if (!winState) return ask()
      const [list, states] = await Promise.all([ask(), winState.get()])
      return withWinState(list, states)
    },
    async printHtmlFile(htmlFile, _html, inW, inH, opts) {
      const dpi = 96
      const win = new BrowserWindow({ show: false, useContentSize: true, width: Math.round(inW * dpi), height: Math.round(inH * dpi), webPreferences: { sandbox: true } })
      try {
        await win.loadFile(htmlFile)
        await win.webContents.executeJavaScript('Promise.all([...document.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r })))')
        await new Promise<void>((resolve, reject) => win.webContents.print(opts, (ok, reason) => ok ? resolve() : reject(new Error(`the printer refused the job (${reason}). check it, then print again.`))))
      } finally { setTimeout(() => { if (!win.isDestroyed()) win.destroy() }, 3000) } // some drivers are still reading the page when they report success
    }
  }
}
