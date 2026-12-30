import { mkdir, mkdtemp, readFile, rm, statfs, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import sharp from 'sharp'
import { DEFAULT_PAPER, type CameraDriver, type DayReport, type PrinterDriver, type PrintSize, type Session, type SystemFolder, type SystemInfo } from '@shared/types'
import { dayCsv, dayKey, dayReport } from '@shared/report'
import { ticketsAddress, ticketsMessage } from '@shared/tickets'
import { CameraManager } from './camera/manager'
import { SimulatedCamera } from './camera/simulated'
import { GPhoto2Camera } from './camera/gphoto2'
import { DigiCamControlCamera } from './camera/digicam'
import { FolderCamera } from './camera/folder'
import { PrintQueue } from './printer/queue'
import { VirtualPdfPrinter } from './printer/virtual'
import { PRINT_INCHES } from './printer/sizes'
import { testPage } from './printer/testpage'
import { SettingsStore } from './store/settings'
import { SessionStore, scheduleDaily } from './store/sessions'
import { EXHIBITS_DIR, LibraryStore } from './store/library'
import { AiCutout } from './ai/cutout'
import { ShareService } from './shareService'
import { TicketsClient, type TicketsFetch } from './tickets/client'
import { parseDataUrl } from './util'
import { log } from './logger'

/** What only the desktop shell can do. Tests and headless runs get the quiet default: every dialog is "cancelled". */
export interface DesktopHost {
  saveDialog(o: { title: string; defaultName: string; ext: string }): Promise<string | null>
  openDialog(o: { title: string; ext?: string[]; folder?: boolean }): Promise<string | null>
  openPath(path: string): Promise<void>
  autoStart(on?: boolean): boolean
  info(): { version: string; screens: number; displayOpen: boolean }
  /** show the ticketing server's staff page in its own window (the caller has checked the address). A shell without windows leaves it out. */
  openTickets?(to: { url: string; origin: string }): Promise<void>
}
const NO_DESKTOP: DesktopHost = {
  saveDialog: async () => null, openDialog: async () => null, openPath: async () => undefined, autoStart: () => false, info: () => ({ version: '0', screens: 1, displayOpen: false })
}

export interface ServiceOptions {
  dataDir: string
  /** Directory with bundled resources (resources/ in dev, process.resourcesPath in prod). */
  resourcesDir?: string
  realPrinter?: PrinterDriver
  dslr?: CameraDriver[]
  simulated?: CameraDriver
  printRetryDelayMs?: number
  host?: DesktopHost
  /** tests talk to a stand-in ticketing server through this */
  ticketsFetch?: TicketsFetch
}
export interface Services {
  settings: SettingsStore; sessions: SessionStore; library: LibraryStore
  cameras: CameraManager; printQueue: PrintQueue; cutout: AiCutout; share: ShareService
  /** imagination station: the ticketing server named in the settings */
  tickets: TicketsClient
  tools: Tools
  /** connect the camera the venue chose; call again after its settings changed */
  applyCamera(): Promise<void>
  stopCleanup(): void
}
/** The booth's own actions that touch several stores at once. */
export interface Tools {
  day(day?: string): Promise<DayReport>
  saveDay(day?: string): Promise<string | null>
  exportExhibit(id: string): Promise<string | null>
  importExhibit(): Promise<import('@shared/types').Exhibit | null>
  testPage(printer?: string): Promise<{ printer: string; virtual: boolean }>
  info(): Promise<SystemInfo>
  openFolder(which: SystemFolder): Promise<void>
  pickFolder(title?: string): Promise<string | null>
  savePicture(name: string, dataUrl: string): Promise<string | null>
  removeSession(id: string): Promise<void>
  autoStart(on?: boolean): Promise<boolean>
  /** open the ticketing window. Says in plain words when there is no address yet, or one that cannot be used. */
  openTickets(): Promise<void>
}

/** Pick the paper size whose aspect matches the composite (either orientation); else the default layout's size. */
export function sizeFromDims(w: number, h: number, fallback: PrintSize): PrintSize {
  const r = Math.min(w, h) / Math.max(w, h)
  let best: PrintSize | undefined, bestDiff = 0.02
  for (const [k, v] of Object.entries(PRINT_INCHES) as [PrintSize, { w: number; h: number }][]) {
    const d = Math.abs(r - v.w / v.h)
    if (d < bestDiff) { best = k; bestDiff = d }
  }
  return best ?? fallback
}

export function createServices(o: ServiceOptions): Services {
  const host = o.host ?? NO_DESKTOP
  const settings = new SettingsStore(o.dataDir)
  const sessions = new SessionStore(o.dataDir)
  const library = new LibraryStore(o.dataDir, o.resourcesDir ? [o.resourcesDir] : [])
  const printsDir = join(o.dataDir, 'prints')

  // photos other camera software saves for us
  const defaultHot = join(o.dataDir, 'incoming')
  const hotFolder = async () => (await settings.get()).hotFolder?.trim() || defaultHot
  const folder = new FolderCamera({ dir: hotFolder, create: async () => (await hotFolder()) === defaultHot })
  const useDigicam = process.platform === 'win32' || !!process.env.DIGICAMCONTROL_URL
  const dslr = o.dslr ?? (useDigicam ? [new DigiCamControlCamera()] : [new GPhoto2Camera()])
  const cameras = new CameraManager({ simulated: o.simulated ?? new SimulatedCamera(), dslr, folder })

  const fallbackSize = async (): Promise<PrintSize> => {
    const [layouts, st] = [await library.layouts(), await settings.get()]
    return layouts.find(l => l.id === st.defaultLayoutId)?.size ?? '4x6'
  }
  const pdfPrinter = new VirtualPdfPrinter(printsDir)
  const printQueue = new PrintQueue({
    real: o.realPrinter,
    virtual: pdfPrinter,
    getSettings: () => settings.get(),
    getSession: id => sessions.get(id),
    addPrinted: (id, n, virtual) => sessions.update(id, s => { s.printed += n; if (virtual) s.pdfs = (s.pdfs ?? 0) + n }),
    usePaper: async sheets => { await settings.update(s => (s.paper ? { paper: { ...s.paper, left: Math.max(0, s.paper.left - sheets) } } : undefined)) },
    compositePath: (s: Session) => (s.composite ? join(o.dataDir, s.composite) : undefined),
    sizeFor: async s => {
      const fallback = await fallbackSize()
      try { const m = await sharp(join(o.dataDir, s.composite!)).metadata(); return sizeFromDims(m.width ?? 0, m.height ?? 0, fallback) } catch { return fallback }
    },
    retryDelayMs: o.printRetryDelayMs
  })
  const cutout = new AiCutout([join(o.dataDir, 'models'), ...(o.resourcesDir ? [join(o.resourcesDir, 'models')] : [])])
  const stopCleanup = scheduleDaily(async () => {
    const days = (await settings.get()).retentionDays ?? 30
    const n = await sessions.purgeOlderThan(days), files = await pdfPrinter.purgeOlderThan(days)
    if (n || files) log.info(`retention: purged files of ${n} sessions and ${files} files of the pdf printer older than ${days}d`)
  }, e => log.error('retention cleanup failed', e))
  const share = new ShareService({ dataDir: o.dataDir, settings, sessions })
  const tickets = new TicketsClient(async () => (await settings.get()).tickets, o.ticketsFetch)

  const today = (d?: string) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : dayKey(Date.now()))
  const dirs: Record<SystemFolder, () => Promise<string>> = {
    data: async () => o.dataDir, prints: async () => printsDir, exhibits: async () => join(o.dataDir, EXHIBITS_DIR),
    photos: async () => join(o.dataDir, 'sessions'), logs: async () => join(o.dataDir, 'logs'), hot: hotFolder
  }
  const tools: Tools = {
    day: async d => dayReport(today(d), await sessions.onDay(today(d)), await library.scenes()),
    async saveDay(d) {
      const day = today(d)
      const file = await host.saveDialog({ title: 'save the day’s list', defaultName: `imagine-booth-${day}.csv`, ext: 'csv' })
      if (!file) return null
      await writeFile(file, dayCsv(await sessions.onDay(day), await library.scenes(), (await settings.get()).staff?.ticketPrefix), 'utf8')
      return file
    },
    async exportExhibit(id) {
      const { name, data } = await library.exportExhibit(id)
      const file = await host.saveDialog({ title: 'save this exhibit', defaultName: name, ext: 'zip' })
      if (!file) return null
      await writeFile(file, data)
      return file
    },
    async importExhibit() {
      const file = await host.openDialog({ title: 'choose an exhibit zip', ext: ['zip'] })
      return file ? library.importExhibit(await readFile(file), basename(file)) : null
    },
    async testPage(printer) {
      const size = await fallbackSize(), st = await settings.get()
      const dir = await mkdtemp(join(tmpdir(), 'booth-test-'))
      try {
        const file = join(dir, 'test.png')
        const label = (await printQueue.listPrinters()).find(p => p.name === (printer ?? st.printerName))?.displayName ?? 'saved as pdf'
        await writeFile(file, await testPage({ size, printer: label, venue: st.venueName, when: new Date() }))
        return await printQueue.printFile(file, size, printer)
      } finally { await rm(dir, { recursive: true, force: true }).catch(() => undefined) }
    },
    async info() {
      let freeGb: number | undefined
      try { const f = await statfs(o.dataDir); freeGb = Math.round(f.bavail * f.bsize / 1e8) / 10 } catch { /* not on this system */ }
      return { ...host.info(), platform: process.platform, freeGb, dataDir: o.dataDir, hotFolder: await hotFolder() }
    },
    async openFolder(which) {
      const dir = await dirs[which]?.()
      if (!dir) throw new Error('unknown folder')
      if (dir.startsWith(o.dataDir)) await mkdir(dir, { recursive: true })
      await host.openPath(dir)
    },
    pickFolder: title => host.openDialog({ title: title || 'choose a folder', folder: true }),
    async savePicture(name, dataUrl) {
      const { buf, ext } = parseDataUrl(dataUrl)
      const file = await host.saveDialog({ title: 'save this picture', defaultName: `${name.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80) || 'photo'}.${ext}`, ext })
      if (!file) return null
      await writeFile(file, buf)
      return file
    },
    autoStart: async on => host.autoStart(on),
    async openTickets() {
      const a = ticketsAddress((await settings.get()).tickets?.url)
      if (!a.ok) throw new Error(ticketsMessage(a.reason === 'empty' ? 'no-address' : 'bad-address', { doing: 'open' }))
      await host.openTickets?.({ url: a.staffUrl, origin: a.origin })
    },
    async removeSession(id) {
      const gone = await sessions.remove(id)
      if (gone) await share.onRemove(gone).catch(e => log.error('could not queue the online copy for deletion', e))
    }
  }
  return {
    settings, sessions, library, cameras, printQueue, cutout, share, tickets, tools,
    applyCamera: async () => cameras.use((await settings.get()).cameraId),
    stopCleanup: () => { stopCleanup(); void cameras.stop() }
  }
}
