import type { BoothAPI, BackgroundScene, Exhibit, FrameOverlay, ImageData64, PrintLayout, PrintRequest, SessionPatch, SystemFolder, TicketsSettings, VenueSettings } from '@shared/types'
import { cameraMessage } from '@shared/friendly'
import { CH } from './channels'
import { CameraError } from './camera/exec'
import type { Services } from './services'
import { toDataUrl } from './util'
import { log } from './logger'

type Handler = (...args: any[]) => Promise<unknown> // eslint-disable-line @typescript-eslint/no-explicit-any

/** Pure channel -> handler map (no electron import) so it is unit-testable. */
export function buildHandlers(sv: Services): Record<string, Handler> {
  /** camera trouble reaches the screen as something staff can act on; the technical reason goes to the log */
  const camera = async <T>(fn: () => Promise<T>): Promise<T> => {
    try { return await fn() } catch (e) {
      if (!(e instanceof CameraError)) throw e
      log.warn(`camera: ${e.code}`, e)
      const s = sv.cameras.status()
      throw new Error(cameraMessage(e.code, { platform: process.platform, kind: s.kind, label: s.label }))
    }
  }
  return {
    [CH.cameraList]: () => sv.cameras.list(),
    [CH.cameraConnect]: (id: string) => camera(() => sv.cameras.connect(id)),
    [CH.cameraCapture]: () => camera(async () => toDataUrl(await sv.cameras.capture(), 'image/jpeg')),
    [CH.cameraStatus]: async () => sv.cameras.status(),
    [CH.cameraRetry]: () => sv.cameras.retry(),
    [CH.cameraStartLive]: () => sv.cameras.startLive(),
    [CH.cameraStopLive]: () => sv.cameras.stopLive(),
    [CH.printerList]: () => sv.printQueue.listPrinters(),
    [CH.printerPrint]: (sessionId: string, copies: number, opts?: PrintRequest) => sv.printQueue.enqueue(sessionId, copies, opts),
    [CH.printerCancel]: async (jobId: string) => sv.printQueue.cancel(jobId),
    [CH.printerHealth]: () => sv.printQueue.health(),
    [CH.printerTestPage]: (printer?: string) => sv.tools.testPage(printer),
    [CH.sessionStart]: () => sv.sessions.start(),
    [CH.sessionSaveShot]: (id: string, d: ImageData64) => sv.sessions.saveShot(id, d),
    [CH.sessionSaveComposite]: async (id: string, d: ImageData64, photo?: ImageData64) => {
      const s = await sv.sessions.saveComposite(id, d, photo)
      await sv.share.onComposite(s).catch(e => log.error('share enqueue failed', e)) // never blocks printing
      return s
    },
    [CH.sessionGet]: (id: string) => sv.sessions.get(id),
    [CH.sessionList]: (limit?: number) => sv.sessions.list(limit),
    [CH.sessionUpdate]: (id: string, p: SessionPatch) => sv.sessions.patch(id, p ?? {}),
    [CH.sessionDuplicate]: (id: string) => sv.sessions.duplicate(id),
    [CH.sessionRemove]: (id: string) => sv.tools.removeSession(id),
    [CH.sessionSaveKeyed]: (id: string, index: number, d: ImageData64) => sv.sessions.saveKeyed(id, index, d),
    [CH.libraryScenes]: () => sv.library.scenes(),
    [CH.librarySaveScene]: (s: BackgroundScene, img?: ImageData64) => sv.library.saveScene(s, img),
    [CH.libraryDeleteScene]: (id: string) => sv.library.deleteScene(id),
    [CH.libraryExhibits]: () => sv.library.exhibits(),
    [CH.librarySaveExhibit]: (e: Exhibit) => sv.library.saveExhibit(e),
    [CH.libraryDeleteExhibit]: (id: string) => sv.library.deleteExhibit(id),
    [CH.libraryExportExhibit]: (id: string) => sv.tools.exportExhibit(id),
    [CH.libraryImportExhibit]: () => sv.tools.importExhibit(),
    [CH.libraryRemovedBuiltIn]: () => sv.library.removedBuiltIn(),
    [CH.libraryRestoreBuiltIn]: (folder?: string) => sv.library.restoreBuiltIn(typeof folder === 'string' ? folder : undefined),
    [CH.libraryFrames]: () => sv.library.frames(),
    [CH.libraryDeleteFrame]: (id: string) => sv.library.deleteFrame(id),
    [CH.libraryLayouts]: () => sv.library.layouts(),
    [CH.libraryDeleteLayout]: (id: string) => sv.library.deleteLayout(id),
    [CH.librarySaveAsset]: (kind: 'foreground' | 'template' | 'logo', id: string, d: ImageData64) => sv.library.saveAsset(kind, id, d),
    [CH.libraryImageUrl]: (file: string) => sv.library.imageUrl(file),
    [CH.settingsGet]: () => sv.settings.get(),
    [CH.settingsSet]: async (p: Partial<VenueSettings>) => {
      const before = await sv.settings.get()
      const next = await sv.settings.set(p)
      // a new camera or photo folder takes effect at once, without a restart
      if (next.cameraId !== before.cameraId || next.hotFolder !== before.hotFolder) void sv.applyCamera()
      // sharing switched off stops uploads right now, not at the next photo
      if (JSON.stringify(next.share) !== JSON.stringify(before.share)) await sv.share.settingsChanged().catch(e => log.error('share settings', e))
      return next
    },
    [CH.statsSummary]: () => sv.sessions.stats(),
    [CH.statsDay]: (day?: string) => sv.tools.day(day),
    [CH.statsSaveDay]: (day?: string) => sv.tools.saveDay(day),
    [CH.aiCutout]: (d: ImageData64) => sv.cutout.cutout(d),
    [CH.librarySaveFrame]: (f: FrameOverlay, img?: ImageData64) => sv.library.saveFrame(f, img),
    [CH.librarySaveLayout]: (l: PrintLayout) => sv.library.saveLayout(l),
    [CH.shareEnabled]: () => sv.share.enabled(),
    [CH.shareReserve]: (sessionId: string) => sv.share.reserve(sessionId),
    [CH.shareEmail]: (shareId: string, email: string, consent: boolean, marketing: boolean) => sv.share.email(shareId, email, consent, marketing),
    [CH.shareStatus]: async () => sv.share.status(),
    [CH.systemInfo]: () => sv.tools.info(),
    [CH.systemOpenFolder]: (which: SystemFolder) => sv.tools.openFolder(which),
    [CH.systemPickFolder]: (title?: string) => sv.tools.pickFolder(title),
    [CH.systemSavePicture]: (name: string, d: ImageData64) => sv.tools.savePicture(name, d),
    [CH.systemAutoStart]: (on?: boolean) => sv.tools.autoStart(on),
    // imagination station. whatever goes wrong is thrown as plain words (see @shared/tickets), so the screen can show it as it is
    [CH.ticketsOpen]: () => sv.tools.openTickets(),
    [CH.ticketsPing]: (draft?: Partial<TicketsSettings>) => sv.tickets.ping(draft && typeof draft === 'object' ? draft : undefined),
    [CH.ticketsLookup]: (code: string) => sv.tickets.lookup(code),
    [CH.ticketsRedeem]: (entitlementId: string, reference?: string) => sv.tickets.redeem(entitlementId, reference),
    [CH.ticketsUnredeem]: (redemptionId: string) => sv.tickets.unredeem(redemptionId)
  }
}

interface IpcMainLike { handle(ch: string, fn: (e: unknown, ...a: any[]) => unknown): void } // eslint-disable-line @typescript-eslint/no-explicit-any
interface WinLike { isDestroyed(): boolean; webContents: { send(ch: string, ...a: unknown[]): void } }

export function registerIpc(ipcMain: IpcMainLike, sv: Services, getWindow: () => WinLike | undefined): void {
  for (const [ch, fn] of Object.entries(buildHandlers(sv))) {
    ipcMain.handle(ch, async (_e, ...args) => {
      try { return await fn(...args) } catch (e) { log.error(`ipc ${ch} failed`, e); throw e }
    })
  }
  const send = (ch: string, ...a: unknown[]) => { const w = getWindow(); if (w && !w.isDestroyed()) w.webContents.send(ch, ...a) }
  sv.printQueue.on('status', evt => send(CH.printerStatus, evt))
  sv.cameras.on('status', s => send(CH.cameraChanged, s))
  sv.cameras.on('frame', f => send(CH.cameraFrame, f))
  sv.cameras.on('photo', p => send(CH.cameraPhoto, { dataUrl: toDataUrl(p.jpeg, 'image/jpeg'), name: p.name }))
}

export type { BoothAPI }
